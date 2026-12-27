// =====================================================================
// ATASOFT ATC24 Radar - Follow Flight page
// ---------------------------------------------------------------------
// One aircraft, one glance, moving continuously. This module reads the session the
// planner stored (the same localStorage key, the same plan fields), matches it
// to the radar's own live feed (data.php, ~1s), and writes:
//
//   * three big boxes: required heading, level, next waypoint
//   * the followed aircraft itself, kept moving between the one-second feed
//     samples along its own reported heading and ground speed, so the map,
//     the distance to the next waypoint and the turn all run live instead of
//     stepping once a second
//   * a traffic advisory for anything close and in front
//   * the radar picture itself, through the planner's own scope module, so the
//     coast, airspace, fixes, runways and aircraft are literally the same
//     drawing - followed closely instead of fitted to the whole world
//
// No new endpoint, no second copy of any record, and no value invented: every
// number comes from navigationSnapshot()/controllerInstruction(), and a value
// the feed cannot measure is shown as unavailable.
// =====================================================================

import airportInfo from './data/AirportInfo.js?v=444292522';
import fixes from './data/fixes.js?v=444292522';
import RunwayThresholds from './data/RunwayThresholds.js?v=444292522';
import { createPlannerScope } from './plannerScope.js?v=444292522';
// Where the followed aircraft is between two position reports: the shared
// module the Sky Art Maker uses as well, so the two pages cannot disagree about
// it (see src/livePosition.js).
import { createLiveTrack, aimTrack, advanceTrack, trackWorld, trackHeading, trackFeed } from './livePosition.js?v=444292522';
import {
    buildLegs,
    advanceCursor,
    navigationSnapshot,
    controllerInstruction,
    clearanceRequest,
    onArrivalLeg,
    trafficAdvisory,
    findAircraftForPlan,
    waitingFor,
    sessionState,
    parseFlightLevel,
    airportFieldValue,
    routeFixesFor,
    WAYPOINT_RADIUS_NM,
} from './flightPlanCore.js?v=444292522';

const apiBase = (typeof window !== 'undefined' && window.ATASOFT_API_HOST && window.ATASOFT_API_HOST.trim())
    ? `${window.location.protocol}//${window.ATASOFT_API_HOST.trim()}`
    : '';

// The feed itself is cached upstream for 1 s (data.php: CACHE_MAX_AGE), so one
// request a second is the fastest rate that can return a NEW sample. The page
// polls at exactly that rate: 250 ms only re-read the same cached body four
// times (240 PHP requests a minute instead of 60) and put the radar's own WAF
// budget under four times the load for no fresher data. Between reports the
// HUD tick below still moves the aircraft and the guidance every 100 ms.
const FEED_POLL_MS = 1000;
const FEED_BACKOFF_MS = 4000;
// How often the boxes are recalculated from the latest sample. The DATA cannot
// be fresher than the feed; the GUIDANCE (required heading, turn, distance,
// level wording) can, and is.
const HUD_TICK_MS = 100;
const SESSION_KEY = 'atasoft_fp_session';
// How the followed aircraft keeps moving between the one-second reports - the
// measured sample interval, the heading/ground-speed prediction, and what
// happens when the feed stalls - lives in src/livePosition.js, shared with the
// Sky Art Maker.
// How close the follow view starts. Each step is 10% of the scope's width, and
// the scope opens fitted to the whole picture: six steps puts roughly 70 NM
// across the box, so the aircraft, the fix ahead and the ground track are all
// readable while the airport it left stays on screen.
const START_ZOOM_STEPS = 6;

const $ = id => document.getElementById(id);
const escapeHtml = value => String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const fixIndex = new Map();
for (const fix of Array.isArray(fixes) ? fixes : []) {
    const id = String(fix && fix.identifier || '').trim().toUpperCase();
    if (id && !fixIndex.has(id)) fixIndex.set(id, fix);
}

function readSession() {
    try {
        const raw = localStorage.getItem(SESSION_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || !parsed.plan || parsed.endedAt) return null;
        return parsed;
    } catch (_) {
        return null;
    }
}

let session = readSession();
let plan = session ? session.plan : null;
let cursor = session ? Math.max(0, Number(session.cursor) || 0) : 0;
let feed = {};
let lastFeedRaw = '';
let lastFeedAt = 0;
let feedFailed = false;
let feedInFlight = false;
let feedTimer = null;
let scope = null;
let lastMatchedKey = '';
let initialZoomDone = false;
let lastRouteSignature = '';
let hudTicks = 0;
// The followed aircraft's glide between reports: where the symbol is at this
// instant, and when that aircraft was last really reported.
let motion = createLiveTrack();

// ---------------------------------------------------------------------
// Small formatters
// ---------------------------------------------------------------------
function fmtNm(value) {
    return Number.isFinite(value) ? `${value.toFixed(1)} NM` : '--';
}

function fmtEta(seconds) {
    if (!Number.isFinite(seconds)) return '--';
    const mins = Math.round(seconds / 60);
    return mins < 1 ? '< 1 min' : `${mins} min`;
}

function fmtFeet(value) {
    if (!Number.isFinite(value)) return '----';
    return `${Math.round(value).toLocaleString('en-US')} FT`;
}

function setText(id, value) {
    const el = $(id);
    if (el) el.textContent = value;
}

function toggleEmpty(id, empty) {
    const el = $(id);
    if (el) el.classList.toggle('ff-tile-empty', !!empty);
}

function setStatus(state, label) {
    const dot = document.querySelector('#ff-status .atasoft-status__dot');
    const text = document.querySelector('#ff-status .atasoft-status__label');
    if (dot) dot.dataset.state = state;
    if (text) text.textContent = label;
}

function feedAgeSeconds() {
    return lastFeedAt ? (Date.now() - lastFeedAt) / 1000 : null;
}

// ---------------------------------------------------------------------
// The followed aircraft between reports (src/livePosition.js)
// ---------------------------------------------------------------------
/** The feed every measurement on this page reads: the radar's own samples, with
 *  the followed aircraft's position replaced by its gliding one. Nothing else
 *  in the feed is touched - the traffic advisory is measured against the same
 *  live positions the radar draws. */
function liveFeed() {
    return trackFeed(motion, feed);
}

/** The frame loop: the symbol, its requirement arrow and - while the view is
 *  following - the map centre move with the dead-reckoned position. Only those
 *  few elements are touched; the route, the fixes and every other aircraft stay
 *  exactly where the last render put them, so this is cheap enough to run on
 *  every frame. */
function animate() {
    requestAnimationFrame(animate);
    if (!motion.glide) return;
    advanceTrack(motion, performance.now());
    const world = trackWorld(motion);
    if (scope && world) scope.moveAircraft(motion.key, world.x, world.y, trackHeading(motion));
}

function persistCursor() {
    if (!session) return;
    session.cursor = cursor;
    try {
        localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch (_) {
        /* storage full or blocked: the page still works, the planner just will
           not see the new cursor until this page advances it again */
    }
}

// ---------------------------------------------------------------------
// Plan + route panels
// ---------------------------------------------------------------------
function airportLabel(icao) {
    if (!icao) return 'not set';
    const full = airportFieldValue(airportInfo, icao, plan && plan.airportNameMode === 'ident' ? 'ident' : 'full');
    return full ? `${full} (${icao})` : icao;
}

function renderPlan() {
    const box = $('ff-plan');
    if (!box || !plan) return;
    const rows = [
        ['In-game callsign', plan.ingameCallsign || 'not set'],
        ['Callsign', plan.callsign || 'not set'],
        ['Roblox name', plan.robloxName || 'not set'],
        ['Aircraft', plan.aircraft || 'not set'],
        ['Rules', plan.flightRules || 'not set'],
        ['Departure', `${airportLabel(plan.depIcao)}${plan.depRunway ? ` · RWY ${plan.depRunway}` : ''}`],
        ['Arrival', `${airportLabel(plan.arrIcao)}${plan.arrRunway ? ` · RWY ${plan.arrRunway}` : ''}`],
        ['Flight level', parseFlightLevel(plan.flightLevel) || 'not set'],
        ['Route', `${(plan.fixes || []).length} waypoint(s)`, 'ff-plan-route'],
    ];
    box.innerHTML = rows.map(([label, value, id]) =>
        `<div class="ff-plan-row"><span class="ff-plan-label">${escapeHtml(label)}</span><span class="ff-plan-value"${id ? ` id="${id}"` : ''} title="${escapeHtml(value)}">${escapeHtml(value)}</span></div>`
    ).join('');
    setText('ff-map-title', `${plan.ingameCallsign || plan.callsign || 'flight'} · ${plan.depIcao || '----'} → ${plan.arrIcao || '----'}`);
}

/** The plan card's route line, kept honest: it counts the waypoints the
 *  guidance is really flying (which may be the flight's filed route rather
 *  than the planner's empty selection). */
function updatePlanRoute(snapshot) {
    const el = $('ff-plan-route');
    if (!el) return;
    const count = snapshot.legs.filter(leg => leg.kind === 'fix').length;
    const value = count
        ? `${count} waypoint(s)${snapshot.routeSource === 'filed' ? ' · filed route' : ''}`
        : 'no waypoints';
    if (el.textContent === value) return;
    el.textContent = value;
    el.title = value;
}

function renderRoute(snapshot) {
    const box = $('ff-route');
    if (!box) return;
    const signature = snapshot.legs.map(l => l.label).join(',') + '|' + snapshot.legIndex + '|' + snapshot.routeSource;
    if (signature === lastRouteSignature) return;
    lastRouteSignature = signature;
    // Where the route came from, when it is not the planner's own selection:
    // the waypoints the pilot filed in-game are the same ones, but saying so
    // keeps "why is this leg on my map" answerable.
    const source = snapshot.routeSource === 'filed'
        ? '<div class="fp-hint">Waypoints from the flight\'s filed plan in the live feed (none were selected in the planner). Re-run the planner to change them.</div>'
        : (snapshot.routeSource === 'none' && (plan.fixes || []).length === 0
            ? '<div class="fp-hint">No waypoints in this plan and none in the flight\'s filed route - the route is the two runway thresholds only.</div>'
            : '');
    box.innerHTML = source + snapshot.legs.map((leg, index) => {
        const cls = index < snapshot.legIndex ? 'done' : (index === snapshot.legIndex ? 'current' : 'upcoming');
        return `<span class="fp-leg fp-leg-${cls}" title="${escapeHtml(leg.world ? 'coordinates available' : 'no coordinates in this build')}">${escapeHtml(leg.label)}</span>`;
    }).join('<span class="fp-token-arrow">&rarr;</span>');
}

// ---------------------------------------------------------------------
// The glance block
// ---------------------------------------------------------------------
function renderHud(snapshot) {
    const ins = snapshot.instruction;
    const nav = snapshot.nav;
    const matched = !!snapshot.match;

    // Heading
    // The value is the REQUIRED heading; the current one is named as such, so
    // the two numbers on screen can never be confused for each other. The turn
    // is written the way it is read out: "R 170" / "L 67".
    const currentHdg = Number.isFinite(nav.heading) ? `${String(Math.round(nav.heading)).padStart(3, '0')}°` : '---';
    const turnChip = $('ff-turn');
    if (Number.isFinite(ins.headingValue)) {
        // The required heading and the turn it takes, together and in the big
        // line: "247° L 58". The sub-line carries only where that came from, so
        // no second heading is left unexplained beside it.
        setText('ff-hdg', `${String(ins.headingValue).padStart(3, '0')}°`);
        const dir = nav.turn && nav.turn.dir;
        const amount = Number.isFinite(nav.headingDiff) ? Math.abs(Math.round(nav.headingDiff)) : null;
        const onCourse = amount === null || dir === '' || dir === null || dir === undefined;
        if (turnChip) {
            // The word matters: a bare "R 67" beside a heading reads as another
            // heading. "TURN R 67°" can only be an instruction.
            turnChip.textContent = onCourse ? 'ON COURSE'
                : (dir === 'right' ? `TURN R ${amount}°` : `TURN L ${amount}°`);
            turnChip.classList.toggle('ff-turn-oncourse', onCourse);
        }
        // Name the target. The required heading is measured to the leg the
        // cursor is on, and that leg is always the waypoint still ahead - a
        // real fix while any fix remains, the arrival runway only after the
        // last one. Printing which one it is stops the value reading as a
        // "direct to the airport" heading when it is not.
        setText('ff-hdg-sub', nav.legKind === 'fix'
            ? `to next waypoint ${nav.leg} · now heading ${currentHdg}`
            : `to ${nav.leg || 'the next leg'} · now heading ${currentHdg}`);
        toggleEmpty('ff-tile-hdg', false);
    } else {
        if (turnChip) {
            turnChip.textContent = '';
            turnChip.classList.remove('ff-turn-oncourse');
        }
        setText('ff-hdg', '---');
        setText('ff-hdg-sub', matched ? 'no live position for a heading' : 'waiting for the aircraft');
        toggleEmpty('ff-tile-hdg', true);
    }


    // Altitude: the filed level is the target, the feed supplies the current
    // altitude; the wording comes from controllerInstruction().
    if (Number.isFinite(ins.targetFeet)) {
        setText('ff-alt', fmtFeet(ins.targetFeet));
        const diff = Number.isFinite(ins.altitudeFeet) ? ins.targetFeet - ins.altitudeFeet : null;
        const wording = diff === null ? 'target level'
            : Math.abs(diff) < 150 ? 'maintain'
                : diff > 0 ? `climb ${Math.round(diff)} ft`
                    : `descend ${Math.abs(Math.round(diff))} ft`;
        setText('ff-alt-sub', diff === null ? 'current altitude unavailable' : `${wording} · now ${fmtFeet(ins.altitudeFeet)}`);
        toggleEmpty('ff-tile-alt', false);
    } else {
        setText('ff-alt', '----');
        setText('ff-alt-sub', 'no level filed');
        toggleEmpty('ff-tile-alt', true);
    }

    // Next waypoint
    if (nav.leg && Number.isFinite(nav.distanceNm)) {
        setText('ff-wp', nav.leg);
        const bits = [fmtNm(nav.distanceNm)];
        if (nav.etaSeconds !== null) bits.push(`ETA ${fmtEta(nav.etaSeconds)}`);
        bits.push(`${nav.progress}% of route`);
        setText('ff-wp-sub', bits.join(' · '));
        toggleEmpty('ff-tile-wp', false);
    } else {
        setText('ff-wp', nav.leg || '---');
        // ATASOFT: no match yet is a state with a name, not a blank: whose
        // callsign is being looked for and how many aircraft are online, so
        // "waiting" reads as working rather than broken.
        let waiting = 'waiting for the aircraft';
        if (!snapshot.hasPosition && !snapshot.match) {
            const who = waitingFor(plan || {}, liveFeed());
            const online = who && Number.isFinite(who.online) ? who.online : Object.keys(liveFeed() || {}).length;
            waiting = `waiting for ${who.label || 'the aircraft'} · ${online} online`;
        }
        setText('ff-wp-sub', !snapshot.hasPosition
            ? (snapshot.match ? 'no live position for this aircraft' : waiting)
            : nav.leg ? 'this leg has no coordinates in this build' : 'no route leg selected');
        toggleEmpty('ff-tile-wp', true);
    }

    // Flight state
    setText('ff-callsign', snapshot.match ? (snapshot.match.key || 'matched') : (plan.ingameCallsign || plan.callsign || 'not matched'));
    const age = feedAgeSeconds();
    const stale = feedFailed || (age !== null && age > 5);
    const speed = Number.isFinite(nav.speed) ? `${Math.round(nav.speed)}kt` : '---';
    const stateText = `${snapshot.state} · now ${currentHdg} ${speed}${stale ? ` · feed ${age === null ? 'no data' : `${age.toFixed(0)}s old`}` : ''}`;
    setText('ff-state', stateText);
    toggleEmpty('ff-tile-state', !snapshot.match || stale);
}

/** The one place a relative bearing becomes a word, used by the warning strip
 *  and the traffic list alike, so the two can never disagree about whether an
 *  aircraft is ahead, behind or abeam. */
function trafficSide(t) {
    if (t.relativeDeg === null) return 'position only';
    if (t.ahead) return 'ahead';
    if (Math.abs(t.relativeDeg) > 135) return 'behind';
    return t.relativeDeg > 0 ? 'right' : 'left';
}

function renderAdvisory(snapshot) {
    const box = $('ff-advisory');
    if (!box) return;
    const traffic = snapshot.traffic;
    // The clearance line comes first: it is the one thing that has to be said
    // out loud before the level is left or reached.
    const requestRow = snapshot.request
        ? `<div class="ff-advisory-row ff-advisory-request">${escapeHtml(snapshot.request.text)} · ${snapshot.request.feetToGo} ft to go</div>`
        : '';
    if (!snapshot.match || !snapshot.hasPosition) {
        box.innerHTML = requestRow + '<div class="ff-advisory-row ff-advisory-clear">Traffic advisory needs a live position for this aircraft.</div>';
        return;
    }
    const close = traffic.filter(t => t.severity !== 'info');
    if (!close.length) {
        box.innerHTML = requestRow + `<div class="ff-advisory-row ff-advisory-clear">No traffic within 5 NM ahead. Nearest: ${traffic.length ? `${escapeHtml(traffic[0].callsign)} at ${fmtNm(traffic[0].distanceNm)}` : 'none in the feed'}.</div>`;
        return;
    }
    box.innerHTML = requestRow + close.map(t => {
        const where = trafficSide(t);
        const level = t.altitudeDiffFt === null ? 'altitude unknown'
            : `${Math.abs(t.altitudeDiffFt)} ft ${t.altitudeDiffFt >= 0 ? 'above' : 'below'}`;
        const tag = t.severity === 'alert' ? 'TRAFFIC ALERT' : 'TRAFFIC';
        return `<div class="ff-advisory-row ff-advisory-${t.severity}"><strong>${escapeHtml(tag)}</strong> ${escapeHtml(t.callsign)} · ${fmtNm(t.distanceNm)} ${escapeHtml(where)} · ${escapeHtml(level)}${t.aircraftType ? ` · ${escapeHtml(t.aircraftType)}` : ''}</div>`;
    }).join('');
}

function renderTraffic(snapshot) {
    const box = $('ff-traffic');
    if (!box) return;
    if (!snapshot.hasPosition) {
        box.innerHTML = '<div class="fp-empty">No live position yet.</div>';
        return;
    }
    if (!snapshot.traffic.length) {
        box.innerHTML = '<div class="fp-empty">No other aircraft with a position in the feed.</div>';
        return;
    }
    box.innerHTML = snapshot.traffic.map(t => {
        const where = t.relativeDeg === null ? '' : trafficSide(t);
        const level = t.altitudeDiffFt === null ? '' : ` · ${t.altitudeDiffFt >= 0 ? '+' : ''}${t.altitudeDiffFt} ft`;
        return `<div class="ff-traffic-row ff-traffic-${t.severity}">
            <span class="ff-traffic-name" title="${escapeHtml(t.callsign)}">${escapeHtml(t.callsign)}</span>
            <span class="ff-traffic-meta">${fmtNm(t.distanceNm)}${where ? ` ${escapeHtml(where)}` : ''}${level}</span>
        </div>`;
    }).join('');
}

// ---------------------------------------------------------------------
// One cycle: match, measure, draw
// ---------------------------------------------------------------------
function snapshotNow() {
    const p = plan || {};
    // The followed aircraft is read from its dead-reckoned position, so the
    // boxes, the next-waypoint distance, the turn and the sequencing all agree
    // with the symbol on the map instead of lagging it by up to a second.
    const live = liveFeed();
    const match = findAircraftForPlan(p, live);
    const info = match ? match.entry : null;
    // The route the guidance follows: the planner's own waypoint list when it
    // has one, otherwise the waypoints the aircraft really filed (the feed's
    // flightPlan.route). A plan filled from the live feed has no waypoint list,
    // and collapsing the route to the two runway thresholds is exactly what
    // turned the required heading into "direct to the arrival airport".
    const selectedFixes = (p.fixes || []).filter(Boolean);
    const routeFixes = routeFixesFor(p, info, { fixIndex });
    const routeSource = selectedFixes.length ? 'plan' : (routeFixes.length ? 'filed' : 'none');
    const legs = buildLegs(Object.assign({ airportInfo }, p, { fixes: routeFixes }), { runwayThresholds: RunwayThresholds, fixIndex });
    const age = feedAgeSeconds();
    const stale = feedFailed || (age !== null && age > 5);
    const legIndex = Math.max(0, Math.min(cursor, Math.max(0, legs.length - 1)));
    const state = sessionState({
        paused: session ? session.paused : false,
        matched: !!match,
        stale,
        info: info || {},
        legs,
        cursor: legIndex,
    });
    const nav = navigationSnapshot({
        info: info || {},
        leg: legs[legIndex] || null,
        plannedFlightLevel: p.flightLevel,
        cursor: legIndex,
        legCount: legs.length,
    });
    const callsign = match ? match.key : (p.ingameCallsign || p.callsign || '');
    const instruction = controllerInstruction({ plan: p, nav, callsign });
    const traffic = info ? trafficAdvisory(info, live, { limit: 5 }) : [];
    // A level change near the end of the route is asked for, not just flown:
    // this is the line the pilot reads out to the controller.
    const request = clearanceRequest({ instruction, onArrivalLeg: onArrivalLeg(legIndex, legs.length) });
    return {
        legs,
        routeSource,
        match,
        info,
        nav,
        instruction,
        request,
        traffic,
        legIndex,
        state,
        stale,
        hasPosition: !!nav.position,
    };
}

/** Everything that is text: the boxes, the clearance/traffic strip and the
 *  panels. Cheap enough to run ten times a second, which is what makes the page
 *  feel live rather than once-a-second. */
function renderPanels(snapshot) {
    renderHud(snapshot);
    updatePlanRoute(snapshot);
    renderAdvisory(snapshot);
    renderTraffic(snapshot);
    renderRoute(snapshot);
}

/** The map: the one thing worth doing only when the feed or the view really
 *  changed, because it rebuilds every symbol, block and label. */
function renderMap(snapshot) {
    if (!scope) return;
    const matchedKey = snapshot.match ? snapshot.match.key : '';
    scope.render({
        feed: liveFeed(),
        plan,
        session: { cursor: snapshot.legIndex, matchedKey },
        selectedKey: matchedKey,
        // ATASOFT: the followed contact is named separately from the selection
        // so the scope can ring it gold - a selected contact and the followed
        // one are different answers to "which one is mine".
        followedKey: matchedKey,
        // The arrow on the map is the same required heading the panel prints.
        requirement: { heading: snapshot.nav.recommendedHeading },
    });
    if (matchedKey && matchedKey !== lastMatchedKey) {
        lastMatchedKey = matchedKey;
        scope.focusAircraft(matchedKey);
        if (!initialZoomDone) {
            initialZoomDone = true;
            for (let i = 0; i < START_ZOOM_STEPS; i++) scope.zoomBy(1);
        }
    }
    // ATASOFT: a manual pan turns following off (plannerScope honours the
    // drag), but tracking must not die with it - if the followed aircraft has
    // left the viewport, re-follow it. A pan that keeps it visible is still
    // respected: no snap-back while the pilot is inspecting around it.
    if (matchedKey && !scope.getFollowAircraft() && !scope.isAircraftVisible(matchedKey)) {
        scope.focusAircraft(matchedKey);
    }
    // The follow button always shows the live state, not the last click.
    const followBtn = document.getElementById('ff-follow');
    if (followBtn) followBtn.classList.toggle('is-on', scope.getFollowAircraft());
}

/** A feed cycle: hand over every waypoint the aircraft has really gone past
 *  (advanceCursor - one waypoint at a time, in route order, on the same shared
 *  rule the planner uses), then redraw everything. */
function render() {
    if (!session || !plan) return;
    const snapshot = snapshotNow();

    if (snapshot.match && snapshot.hasPosition) {
        const next = advanceCursor(cursor, snapshot.legs, snapshot.nav.position, WAYPOINT_RADIUS_NM, snapshot.match.entry);
        if (next !== cursor) {
            cursor = next;
            persistCursor();
            snapshot.legIndex = next;
            snapshot.nav = navigationSnapshot({
                info: snapshot.info || {},
                leg: snapshot.legs[next] || null,
                plannedFlightLevel: plan.flightLevel,
                cursor: next,
                legCount: snapshot.legs.length,
            });
            snapshot.instruction = controllerInstruction({ plan, nav: snapshot.nav, callsign: snapshot.match.key });
            snapshot.request = clearanceRequest({ instruction: snapshot.instruction, onArrivalLeg: onArrivalLeg(next, snapshot.legs.length) });
        }
    }

    renderPanels(snapshot);
    renderMap(snapshot);
}

/** The ten-a-second tick: no fetch, no map rebuild - the same latest sample,
 *  with the followed aircraft at its dead-reckoned position (liveFeed()), so the
 *  heading, turn, distance and the level wording track the symbol on the map
 *  instead of lagging it by up to a second. */
function hudTick() {
    if (!session || !plan) return;
    renderPanels(snapshotNow());
    // A counter of recomputations, on the element itself: it is how the page can
    // be checked (and how the pilot can see) that the boxes are being redrawn
    // ten times a second rather than sitting on a once-a-second snapshot.
    const live = $('ff-live');
    if (live) live.dataset.hudTicks = String(++hudTicks);
}

// ---------------------------------------------------------------------
// Feed
// ---------------------------------------------------------------------
async function pollFeed() {
    if (feedInFlight) return;
    feedInFlight = true;
    let ok = false;
    let fresh = false;
    try {
        // The server renders data.php once per second; let the browser reuse
        // that private one-second body instead of paying another worker.
        const response = await fetch(`${apiBase}/data.php`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const raw = await response.text();
        // data.php is cached upstream for a second, so at 250 ms most polls
        // return the same bytes. Comparing them is how the map rebuild happens
        // only when there is something new to draw; the boxes keep ticking
        // either way.
        if (raw !== lastFeedRaw) {
            const data = JSON.parse(raw);
            if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('unexpected payload');
            lastFeedRaw = raw;
            feed = data;
            fresh = true;
        }
        lastFeedAt = Date.now();
        feedFailed = false;
        ok = true;
        if (fresh && plan) {
            const sampled = findAircraftForPlan(plan, feed);
            if (sampled) aimTrack(motion, sampled.key, sampled.entry, performance.now());
        }
        setStatus('live', 'LIVE');
    } catch (_) {
        feedFailed = true;
        setStatus('reconnecting', 'NO DATA');
    }
    feedInFlight = false;
    if (fresh) render();
    feedTimer = setTimeout(pollFeed, ok ? FEED_POLL_MS : FEED_BACKOFF_MS);
}

// ---------------------------------------------------------------------
// Start-up
// ---------------------------------------------------------------------
function initScope() {
    const svg = $('ff-plan-view');
    if (!svg) return;
    scope = createPlannerScope({
        svg,
        apiBase,
        getRoute: () => (plan && plan.fixes) || [],
        onStatus: message => setText('ff-scope-status', message),
    });
    scope.load();
    scope.setFollowAircraft(true);
}

function bindControls() {
    const on = (id, handler) => {
        const el = $(id);
        if (el) el.addEventListener('click', handler);
    };
    on('ff-zoom-in', () => scope && scope.zoomBy(1));
    on('ff-zoom-out', () => scope && scope.zoomBy(-1));
    on('ff-fit-route', () => { if (scope && !scope.fitToRoute(plan)) setText('ff-scope-status', 'Nothing to fit yet'); });
    on('ff-follow', event => {
        if (!scope) return;
        const button = event.currentTarget;
        const next = !scope.getFollowAircraft();
        scope.setFollowAircraft(next);
        button.classList.toggle('is-on', next);
        if (next && lastMatchedKey) scope.focusAircraft(lastMatchedKey);
    });
}

function showEmpty() {
    const live = $('ff-live');
    const empty = $('ff-empty');
    if (live) live.hidden = true;
    if (empty) empty.hidden = false;
}

function init() {
    if (!session || !plan) {
        showEmpty();
        // Another tab can start a flight while this page is open: pick it up
        // instead of sitting on the empty state until a manual reload.
        window.addEventListener('storage', event => {
            if (event.key === SESSION_KEY && readSession()) window.location.reload();
        });
        return;
    }
    renderPlan();
    initScope();
    bindControls();
    pollFeed();
    setInterval(hudTick, HUD_TICK_MS);
    requestAnimationFrame(animate);
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
