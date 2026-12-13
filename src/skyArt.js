// =====================================================================
// ATASOFT ATC24 Radar - Sky Art Maker
// ---------------------------------------------------------------------
// Draw a picture in the sky with a temporary route, and fly it.
//
//   * You type your NORMAL callsign (the one the radar shows) - there is no
//     flight plan here and no filed route to read.
//   * You click points on the radar, in the order you want to fly them. Those
//     clicks ARE the route: a list of coordinates, not records from the Fixes
//     table, and they are stored in this browser only.
//   * The page then reads the SAME live feed the radar reads (data.php) and
//     gives you the heading to fly NOW: the bearing from your live position to
//     the next point still ahead - direct, recomputed ten times a second, and
//     carried between the one-second reports by the shared gliding position
//     (src/livePosition.js) so the heading, the distance and the turn move with
//     the aircraft instead of stepping once a second.
//   * Which point is "next" is decided by the SHARED route sequencing
//     (src/flightPlanCore.js: legBehind / advanceCursor), the same rule the
//     planner and the follow page use. A point is marked flown only when the
//     aircraft is really past it - on it inside the waypoint radius, or
//     measurably beyond it along the leg that reaches it - and a point already
//     behind the aircraft is always handed over. A point still ahead is never
//     written off, however close the rest of the drawing passes to you.
//   * When the drawing is done, ROUTE ONLY hides the project's own waypoints and
//     charts so the map shows your route and nothing else, and the drawing can
//     be shared as a link (the points travel in the URL) or as an image of the
//     map (rendered here, in the browser - nothing is uploaded).
//
// Nothing here is filed, and nothing is sent anywhere: no new endpoint, no
// second copy of any project record, and no value the feed cannot measure.
// =====================================================================

import { createPlannerScope } from './plannerScope.js?v=8';
// ATASOFT: versioned stylesheet URLs for the exported picture (see assetUrl).
import { assetUrl } from './assetUrl.js?v=1';
import { createLiveTrack, aimTrack, advanceTrack, trackWorld, trackHeading, trackFeed } from './livePosition.js?v=1';
import {
    aircraftToWorld,
    advanceCursor,
    distanceNm,
    legBehind,
    legGateNm,
    leadPointWorld,
    navigationSnapshot,
    controllerInstruction,
    findAircraftForPlan,
} from './flightPlanCore.js?v=13';

const apiBase = (typeof window !== 'undefined' && window.ATASOFT_API_HOST && window.ATASOFT_API_HOST.trim())
    ? `${window.location.protocol}//${window.ATASOFT_API_HOST.trim()}`
    : '';

// The feed is cached upstream for a second, so one request a second is the
// fastest rate that can return a NEW sample. 250 ms only re-read the same
// cached body four times; the drawing still interpolates every HUD tick.
const FEED_POLL_MS = 1000;
const FEED_BACKOFF_MS = 4000;
// How often the boxes are recalculated. The DATA cannot be fresher than the
// feed; the GUIDANCE (required heading, turn, distance) can be, and is.
const HUD_TICK_MS = 100;
// Where the drawing lives: this browser, and the share link the page builds.
const ART_KEY = 'atasoft_sky_art';
// A feed older than this is named as old instead of being presented as live.
const STALE_S = 5;
// How close the aircraft has to be to a point for the point to count as reached.
// The SHARED sequencing (src/flightPlanCore.js) takes the radius as a parameter,
// and the planner's 3 NM sphere is a route's, not a drawing's: it would turn a
// point flown-by-3-NM-early into "flown" and hand the heading to the next point
// before the aircraft got there, which visibly cuts the corner of the picture.
// 1 NM is still many feed samples wide (a 500 kt aircraft moves ~0.14 NM between
// reports) and it is measured the same way - on the point itself, or
// demonstrably past it along the leg that reaches it - so a point is never
// written off while it is still ahead.
const ART_RADIUS_NM = 1;
// ...and how far off the drawn line the aircraft may be and still have a point
// it is past counted as flown: legGateNm() derives it from the aircraft's own
// turn radius at the speed in the feed (a 96 kt C172 about 0.6 NM, a 460 kt
// airliner about 6 NM), so nothing here is a number picked by eye. With the
// route's flat 20 NM allowance, an aircraft 15 NM to one side of a one-mile
// drawing was handed its first points as flown before it had reached the
// drawing at all.
// Two drawn points whose reach overlaps are ONE place as far as the guidance
// can tell: being close enough to have reached one is close enough to have
// reached the other, so they are handed over together and the counter steps
// over both at once (the reported "3 -> 6"). That is honest - nobody can fly
// two points a hundred metres apart as two - but a number moving without a word
// about it reads as skipped waypoints. So the two halves of the fix are: never
// create one (a click that lands on a point already drawn is refused) and never
// leave one unexplained (the route list marks each such pair, see samePlaceAs).
// The finest picture that can still be sequenced point by point. Two points
// closer than this are one place as far as any guidance can tell, so the
// resolution stops shrinking there instead of collapsing to zero on a doubled
// click (which would make the drawing impossible to fly at all).
const MIN_CELL_NM = 0.2;
// A click this close, in screen pixels, to a point already placed is the same
// click - a double click, or a tap on the pixel it just landed on - and not a
// second waypoint.
const SAME_CLICK_PX = 4;
// Screen constants for the drawing, in pixels - the same scheme the scope uses
// for its own labels (a world point, drawn at a constant screen size).
const POINT_R_PX = 5.5;
const POINT_FONT_PX = 11;
const POINT_LABEL_GAP_PX = 11;
const LINE_PX = 2;
const NS = 'http://www.w3.org/2000/svg';

const $ = id => document.getElementById(id);

// ---------------------------------------------------------------------
// The drawing: what it is, and where it is kept
// ---------------------------------------------------------------------
function emptyArt() {
    return { origin: null, points: [], cursor: 1, callsign: '', finished: false };
}

function readArt() {
    try {
        const raw = localStorage.getItem(ART_KEY);
        if (!raw) return emptyArt();
        const parsed = JSON.parse(raw);
        const art = emptyArt();
        art.origin = worldPoint(parsed && parsed.origin);
        art.points = (Array.isArray(parsed && parsed.points) ? parsed.points : []).map(worldPoint).filter(Boolean);
        // The cursor is deliberately NOT read back. How much of a drawing has
        // been flown is a fact about one flight's position, not about the
        // picture: a drawing left in this browser from an earlier sortie used to
        // open saying "1 / 28 flown" for an aircraft parked on the apron, on the
        // strength of a number saved minutes or days ago. Progress is re-earned
        // from the live position (see artSnapshot).
        art.callsign = String(parsed && parsed.callsign || '');
        art.finished = !!(parsed && parsed.finished);
        return art;
    } catch (_) {
        return emptyArt();
    }
}

/** A stored/typed point, or null. Coordinates are world units (the same units
 *  the radar draws in), and a point that is not a finite pair is dropped rather
 *  than moved to (0,0). */
function worldPoint(value) {
    if (!value) return null;
    const x = Number(value.x);
    const y = Number(value.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y };
}

function writeArt() {
    try {
        // Only the drawing itself is stored - never its progress. The points and
        // the callsign are what the pilot drew; "point 3 is next" is what the
        // aircraft is doing this minute, and it must not outlive the flight.
        localStorage.setItem(ART_KEY, JSON.stringify({
            origin: art.origin,
            points: art.points,
            callsign: art.callsign,
            finished: art.finished,
        }));
    } catch (_) {
        /* storage blocked or full: the drawing still works for this visit */
    }
}

let art = readArt();
let callsign = art.callsign;

// ---------------------------------------------------------------------
// The link: the drawing travels in the URL, so sharing needs no server
// ---------------------------------------------------------------------
/** "x,y;x,y;..." of the START point and then every point, one decimal - about
 *  ten characters per point. The first pair is where the drawing began. */
function encodeArt(source) {
    const a = source || art;
    const list = [];
    if (a.origin) list.push(a.origin);
    for (const point of a.points) list.push(point);
    return list.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(';');
}

/** The read side of encodeArt(): anything that is not a finite pair is dropped,
 *  so a truncated or hand-edited link cannot place a point at (0,0). */
function decodeArt(text) {
    const out = { origin: null, points: [] };
    for (const chunk of String(text || '').split(';')) {
        const [xs, ys] = chunk.split(',');
        const point = worldPoint({ x: xs, y: ys });
        if (!point) continue;
        if (!out.origin) out.origin = point;
        else out.points.push(point);
    }
    return out;
}

function shareLink(state) {
    const src = state || {};
    const drawing = src.art || art;
    const who = String(src.callsign === undefined ? callsign : src.callsign).trim();
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    const encoded = encodeArt(drawing);
    if (encoded) url.searchParams.set('art', encoded);
    if (who) url.searchParams.set('cs', who);
    if (drawing.finished) url.searchParams.set('done', '1');
    return url.toString();
}

/** The drawing in the address bar (a shared link, or this page reloaded from
 *  one) wins over the stored one: opening someone's link must show THEIR art. */
function readArtFromUrl(search) {
    const params = new URLSearchParams(typeof search === 'string' ? search : window.location.search);
    if (!params.has('art')) return false;
    const decoded = decodeArt(params.get('art'));
    if (!decoded.points.length && !decoded.origin) return false;
    art = emptyArt();
    art.origin = decoded.origin;
    art.points = decoded.points;
    art.cursor = 1;
    art.callsign = params.get('cs') || '';
    art.finished = params.get('done') === '1';
    callsign = art.callsign;
    writeArt();
    return true;
}

const sharedLinkLoaded = readArtFromUrl();

// ---------------------------------------------------------------------
// The scope, the feed and the aircraft
// ---------------------------------------------------------------------
let feed = {};
let feedTimer = null;
let lastFeedRaw = '';
let lastFeedAt = 0;
let feedFailed = false;
let feedInFlight = false;
let scope = null;
let track = createLiveTrack();
let lastMatchedKey = '';
let initialFocusDone = false;
let hudTicks = 0;
let directEl = null;       // the dashed "direct to this point" line
let overlayKey = '';       // what the drawn overlay was built from
let routeSignature = '';   // the row states the route list was last built from
const emptyRouteSignature = 'empty';
const noPointsHtml = '<div class="fp-empty">No points yet.</div>';

function setStatus(state, label) {
    const dot = document.querySelector('#sa-status .atasoft-status__dot');
    const text = document.querySelector('#sa-status .atasoft-status__label');
    if (dot) dot.dataset.state = state;
    if (text) text.textContent = label;
}

// The boxes are written ten times a second, and most of those writes say what
// the last one said. Skipping the identical ones keeps the guidance off the
// browser's layout path - and keeps text selection, focus and any scroll
// position inside a box the pilot is reading intact.
function setText(id, value) {
    const el = $(id);
    const text = value == null ? '' : String(value);
    if (el && el.textContent !== text) el.textContent = text;
}

function toggleEmpty(id, empty) {
    const el = $(id);
    if (el) el.classList.toggle('sa-tile-empty', !!empty);
}

function feedAgeSeconds() {
    return lastFeedAt ? (Date.now() - lastFeedAt) / 1000 : null;
}

// ---------------------------------------------------------------------
// The temporary route
// ---------------------------------------------------------------------
/** The drawing as route legs, in the shape the shared sequencing expects: a
 *  START leg (where the drawing began, so the first point has an incoming
 *  direction to be measured against) followed by one leg per point. */
/** The drawing's OWN resolution at one of its points: the distance to the
 *  nearest other point of the drawing. That - not a constant - is what "here"
 *  means on a hand-drawn picture: a drawing whose points are a mile apart is a
 *  mile-accurate instruction, and one whose points are a fifth of a mile apart
 *  is not. Floored at MIN_CELL_NM so a doubled click cannot make the drawing
 *  unflyable. */
function artCellNm(legs, index) {
    const here = legs && legs[index] && legs[index].world;
    if (!here) return ART_RADIUS_NM * 2;
    let nearest = null;
    for (let i = 0; i < legs.length; i++) {
        if (i === index || !legs[i] || !legs[i].world) continue;
        const away = distanceNm(here, legs[i].world);
        if (away === null) continue;
        if (nearest === null || away < nearest) nearest = away;
    }
    if (nearest === null) return ART_RADIUS_NM * 2;
    return Math.max(MIN_CELL_NM, nearest);
}

/** How close the aircraft has to be to this point for it to count as reached:
 *  half the drawing's own resolution there, so the aircraft is nearer to this
 *  point than to any other point of the drawing - capped by ART_RADIUS_NM,
 *  which is what a drawing whose points are far apart gets (a lone point is
 *  reached within a mile, as before).
 *
 *  This replaced one flat 1 NM for every drawing, and the reason is the
 *  reported fault: on a picture drawn with points about a mile apart - or with
 *  two points on top of each other - a 1 NM sphere reaches SEVERAL points at
 *  once, so the counter wrote off a run of them in one go ("it jumped from 10
 *  to 20") and marked points flown that the aircraft had not reached. A
 *  tolerance cannot be wider than the picture it measures. */
function artRadiusNm(legs, index) {
    return Math.min(ART_RADIUS_NM, artCellNm(legs, index) / 2);
}

/** The corridor for believing "the aircraft is past this point": the width the
 *  aircraft's own turn needs at the speed in the feed, but never wider than the
 *  drawing's resolution - beyond that the picture says the aircraft is somewhere
 *  else, and the honest answer is to keep pointing at the point still ahead. */
function artGateNm(legs, index, info, radiusNm) {
    const radius = Number.isFinite(radiusNm) ? radiusNm : artRadiusNm(legs, index);
    return Math.min(legGateNm(info || {}, radius), artCellNm(legs, index));
}

/** The points a drawing is made of, in the order they matter: where it began,
 *  then each click. */
function drawingPoints(source) {
    const a = source || emptyArt();
    const list = [];
    if (a.origin) list.push(a.origin);
    for (const point of a.points) list.push(point);
    return list;
}

/** Which point a new click has LANDED ON, or null.
 *
 *  Two points in the same place cannot be flown as two: the reach of one covers
 *  the other, so a drawing full of double clicks turns one corner into several
 *  "waypoints" that all pass together and the counter steps over them in one go
 *  (the reported "3 -> 6"). The check is made
 *  before a click becomes a point - `SAME_CLICK_PX` screen pixels, so it is the
 *  same click at any zoom, and not a distance picked on the map. Returns the
 *  point that would have been added and the one already there. */
function duplicatePoint(drawing, point, scale) {
    const target = worldPoint(point);
    const a = drawing || emptyArt();
    if (!target) return null;
    const perUnit = Number.isFinite(scale) && scale > 0 ? scale : 0;
    const limit = perUnit ? SAME_CLICK_PX / perUnit : SAME_CLICK_PX;
    const list = drawingPoints(a);
    const hasStart = !!a.origin;
    for (let index = 0; index < list.length; index++) {
        const at = list[index];
        if (!at) continue;
        if (Math.hypot(at.x - target.x, at.y - target.y) > limit) continue;
        return {
            label: `ART-${a.points.length + 1}`,
            on: hasStart
                ? (index === 0 ? 'START' : `ART-${index}`)
                : `ART-${index + 1}`,
        };
    }
    return null;
}

/** The point this one cannot be told apart from - the one before it in the
 *  order clicked - or null. Two points are ONE place when their reach overlaps:
 *  if the aircraft is close enough to this point to have reached it, it is close
 *  enough to the other one too, so the two are handed over together whatever the
 *  pilot does. That is exactly when a counter can step over more than one point
 *  in a single update, so it is exactly when the list has to say so - and on an
 *  evenly spaced drawing it never fires, because there the reach of two
 *  neighbours only touches at their midpoint. */
function samePlaceAs(legs, legIndex) {
    const here = legs && legs[legIndex];
    const before = legs && legs[legIndex - 1];
    if (!here || !before) return null;
    const away = distanceNm(here.world, before.world);
    if (away === null) return null;
    const reach = (Number.isFinite(here.radiusNm) ? here.radiusNm : artRadiusNm(legs, legIndex))
        + (Number.isFinite(before.radiusNm) ? before.radiusNm : artRadiusNm(legs, legIndex - 1));
    return away < reach ? before.label : null;
}

function buildArtLegs(source) {
    const a = source || {};
    const legs = [];
    if (!Array.isArray(a.points)) return legs;
    if (!a.points.length) return legs;
    const start = a.origin || a.points[0];
    legs.push({ id: 'START', kind: 'skyart-start', label: 'START', world: { x: start.x, y: start.y }, heading: null });
    a.points.forEach((point, index) => {
        legs.push({ id: `ART-${index + 1}`, kind: 'skyart', label: `ART-${index + 1}`, world: { x: point.x, y: point.y }, heading: null });
    });
    // Each point carries the drawing's own tolerance at ITSELF, measured once
    // per cycle (one pass over the points), so the sequencing below never has to
    // re-measure the picture to ask "is the aircraft near this one yet?".
    legs.forEach((leg, index) => {
        leg.cellNm = artCellNm(legs, index);
        leg.radiusNm = artRadiusNm(legs, index);
    });
    return legs;
}

/** One cycle: match the callsign, sequence the drawing on the SHARED rule, and
 *  measure the direct heading to the point being flown to. Everything comes
 *  from the feed and the drawn points - nothing is invented. */
/**
 * The whole guidance decision for one cycle, from nothing but the drawing, the
 * callsign and the feed it is handed: which point is next, the heading direct to
 * it, the distance, the turn and how much of the picture is flown.
 *
 * It is a plain function of its arguments - no page state is read inside - so the
 * verifier drives it with a synthetic drawing and a synthetic feed and checks the
 * answers against the shared maths, on the code that actually ships.
 */
function artSnapshot(state) {
    const src = state || {};
    const drawing = src.art || emptyArt();
    const wanted = String(src.callsign || '').trim();
    const live = trackFeed(src.track, src.feed);
    const match = wanted ? findAircraftForPlan({ ingameCallsign: wanted, callsign: wanted, robloxName: wanted }, live) : null;
    const info = match ? match.entry : null;
    const legs = buildArtLegs(drawing);
    const position = info ? aircraftToWorld(info) : null;
    const last = Math.max(0, legs.length - 1);
    let cursor = legs.length ? Math.max(1, Math.min(Number(drawing.cursor) || 1, last)) : 0;
    // A drawing is a FLIGHT path, and an aircraft on the ground has not flown
    // one. Every cycle on the ground therefore starts the walk at the first
    // point again and only moves through the points the position really is
    // behind - so an aircraft parked at the gate reads "0 / 28, ART-1 next"
    // even if the page had already sequenced this drawing on an earlier flight,
    // while one taxiing along the drawing still gets the points it passes.
    // Airborne the cursor stays forward-only from where it was, as it must: a
    // missed sample may never walk a flight back up its own route.
    const onGround = !!info && (info.isOnGround === true || info.isTaxiing === true);
    if (onGround && legs.length > 1) cursor = 1;
    // The tolerance is the DRAWING's, point by point (see artRadiusNm): a flat
    // mile on a picture whose points are a mile apart reaches several of them at
    // once, which is what wrote off a run of points the aircraft never reached.
    const radiusAt = index => (legs[index] ? legs[index].radiusNm : ART_RADIUS_NM);
    const gateAt = index => artGateNm(legs, index, info || {}, radiusAt(index));
    if (position && legs.length > 1) {
        cursor = advanceCursor(cursor, legs, position, radiusAt, info || {}, gateAt);
    }
    // The last point has no leg after it, so the shared sequencing leaves the
    // cursor on it - "still flying to it" - even once it is behind the aircraft.
    // The drawing is complete only when that last point is really past.
    const complete = !!(position && legs.length > 1 && cursor >= last
        && legBehind(legs[last - 1], legs[last], position, radiusAt(last), gateAt(last)));
    // A complete drawing has nowhere left to guide to: the last point is behind
    // the aircraft, so no leg is returned and every derived value (heading,
    // distance, ETA) comes back empty rather than describing a point already
    // flown. The page then reads DONE, not a heading nobody is going to fly.
    const leg = complete ? null : (legs[cursor] || null);
    // The leg being flown to has a course IN (from the point just left) and a
    // course OUT (to the point after it): the difference is the turn the pilot
    // has to start before reaching the point, and the lead distance comes from
    // the aircraft's own speed (navigationSnapshot/turnLeadNm).
    const nav = navigationSnapshot({
        info: info || {},
        leg,
        prevLeg: legs[cursor - 1] || null,
        nextLeg: legs[cursor + 1] || null,
        plannedFlightLevel: '',
        cursor,
        legCount: legs.length,
    });
    // Where that turn has to start, on the leg being flown: a point the map can
    // mark, so "begin turning" is a place and not only a sentence.
    const turnLeadWorld = (nav.turnLeadNm !== null && nav.turnLeadNm > 0 && leg && legs[cursor - 1])
        ? leadPointWorld(legs[cursor - 1].world, leg.world, nav.turnLeadNm)
        : null;
    const instruction = controllerInstruction({ plan: { callsign: wanted }, nav, callsign: wanted });
    const total = drawing.points.length;
    const done = total ? Math.max(0, Math.min(total, cursor - 1 + (complete ? 1 : 0))) : 0;
    return {
        wanted,
        live,
        match,
        info,
        legs,
        cursor,
        leg,
        nav,
        instruction,
        complete,
        turnLeadWorld,
        finished: !!drawing.finished,
        hasOrigin: !!drawing.origin,
        total,
        done,
        hasPosition: !!position,
        position,
    };
}

/** One cycle on THIS page's state, with the feed age this browser can see. */
function snapshotNow() {
    const snap = artSnapshot({ art, callsign, feed, track });
    snap.stale = feedFailed || (feedAgeSeconds() !== null && feedAgeSeconds() > STALE_S);
    return snap;
}

function isPassed(snap, pointIndex) {
    if (snap.complete) return true;
    return pointIndex + 1 < snap.cursor;
}

// ---------------------------------------------------------------------
// The boxes
// ---------------------------------------------------------------------
/** The one-line state, from the snapshot alone - so what the page prints can be
 *  checked without a browser, and "flown" is never said of a point still ahead. */
function stateText(snap) {
    if (!snap.total) return 'NO ROUTE YET';
    if (!snap.wanted) return 'NO CALLSIGN';
    if (!snap.match) return 'WAITING FOR AIRCRAFT';
    if (snap.complete) return 'DRAWING COMPLETE';
    if (snap.finished) return `FLYING · ${snap.leg ? snap.leg.label : ''}`.trim();
    return `DRAWING · ${snap.leg ? snap.leg.label : ''} NEXT`.trim();
}

function renderHud(snap) {
    const nav = snap.nav;
    const currentHdg = Number.isFinite(nav.heading) ? `${String(Math.round(nav.heading)).padStart(3, '0')}°` : '---';
    const turnChip = $('sa-turn');

    if (Number.isFinite(nav.recommendedHeading) && !snap.complete) {
        setText('sa-hdg', `${String(nav.recommendedHeading).padStart(3, '0')}°`);
        const dir = nav.turn && nav.turn.dir;
        const amount = Number.isFinite(nav.headingDiff) ? Math.abs(Math.round(nav.headingDiff)) : null;
        const onCourse = amount === null || !dir;
        // The turn AT the point is what the pilot has to be told about in time:
        // a 96 kt aircraft needs ~0.5 NM to turn 90°, so "turn now" printed
        // overhead is a clearance nobody can fly. The chip says NOW when the
        // lead distance is used up, and the sub-line says how far away the turn
        // is until then; the immediate correction to stay direct keeps the chip
        // when there is no corner coming.
        if (turnChip) {
            if (nav.turnPhase === 'now') {
                turnChip.textContent = nav.turnAdvice;
            } else {
                turnChip.textContent = onCourse ? 'ON COURSE'
                    : (dir === 'right' ? `TURN R ${amount}°` : `TURN L ${amount}°`);
            }
            turnChip.classList.toggle('sa-turn-oncourse', onCourse && nav.turnPhase !== 'now');
        }
        // Direct: the heading is the bearing to THAT point from where the
        // aircraft is now - not a leg of a filed route. A corner ahead is named
        // with the distance at which the turn has to start, so the pilot can
        // begin it early instead of snapping round the point.
        setText('sa-hdg-sub', nav.turnPhase === 'ahead'
            ? `direct to ${nav.leg} · ${nav.turnAdvice.toLowerCase()}`
            : `direct to ${nav.leg} · now heading ${currentHdg}`);
        toggleEmpty('sa-tile-hdg', false);
    } else {
        if (turnChip) {
            turnChip.textContent = snap.complete ? 'COMPLETE' : '';
            turnChip.classList.toggle('sa-turn-oncourse', !!snap.complete);
        }
        setText('sa-hdg', '---');
        setText('sa-hdg-sub', snap.complete ? 'every point is behind the aircraft'
            : (snap.total ? (snap.match ? 'no live position for a heading' : 'waiting for your aircraft') : 'draw a route first'));
        toggleEmpty('sa-tile-hdg', true);
    }

    if (snap.leg && Number.isFinite(nav.distanceNm) && !snap.complete) {
        setText('sa-point', snap.leg.label);
        const bits = [];
        bits.push(`${nav.distanceNm.toFixed(1)} NM`);
        if (nav.etaSeconds !== null) bits.push(`ETA ${nav.etaSeconds < 60 ? '< 1' : Math.round(nav.etaSeconds / 60)} min`);
        bits.push(`point ${snap.cursor} of ${snap.total}`);
        setText('sa-point-sub', bits.join(' · '));
        toggleEmpty('sa-tile-point', false);
    } else {
        setText('sa-point', snap.complete ? 'DONE' : (snap.leg ? snap.leg.label : '---'));
        setText('sa-point-sub', snap.complete ? 'the whole drawing is flown'
            : (snap.total ? 'no live position for a distance' : 'nothing drawn yet'));
        toggleEmpty('sa-tile-point', snap.total === 0);
    }

    const percent = snap.total ? Math.round((snap.done / snap.total) * 100) : 0;
    setText('sa-draw', `${snap.done} / ${snap.total}`);        setText('sa-draw-sub', snap.total
        ? `${percent}% of the drawing flown${snap.finished ? ' · finished' : ''}`
        : 'click the map to place a point');

    setText('sa-flight', snap.match ? (snap.match.key || 'matched') : (snap.wanted || '---'));
    const age = feedAgeSeconds();
    const speed = Number.isFinite(nav.speed) ? `${Math.round(nav.speed)}kt` : '---';
    const stateTextLine = `${stateText(snap)} · now ${currentHdg} ${speed}${snap.stale ? ` · feed ${age === null ? 'no data' : `${age.toFixed(0)}s old`}` : ''}`;
    setText('sa-flight-sub', stateTextLine);
    toggleEmpty('sa-tile-flight', !snap.match || snap.stale);

    setText('sa-match', snap.match
        ? `${snap.match.key} · ${snap.match.matchedOn || 'matched'}`
        : (snap.wanted ? 'NOT IN THE FEED' : 'NO CALLSIGN'));
    const chip = $('sa-match');
    if (chip) chip.classList.toggle('sa-chip-live', !!snap.match);
}

/** The one line that is read out loud: the clearance direct to the next point,
 *  with the distance still to run. Pure, like the state line, so the wording the
 *  pilot flies off can be checked without a browser. */
function advisoryText(snap) {
    if (!snap.total) return { text: 'Click the map to place the first point of the drawing.', kind: 'clear' };
    if (!snap.match || !snap.hasPosition) {
        return {
            kind: 'clear',
            text: snap.wanted
                ? `Waiting for "${snap.wanted}" in the live feed - the heading appears the moment your aircraft is there.`
                : 'Type your callsign to get the live heading to the next point.',
        };
    }
    if (snap.complete) return { text: 'Drawing complete - every point is behind the aircraft.', kind: 'done' };
    const clearance = snap.instruction && snap.instruction.heading ? snap.instruction.heading : '';
    const dist = Number.isFinite(snap.nav.distanceNm) ? `${snap.nav.distanceNm.toFixed(1)} NM` : 'distance unavailable';
    const turnAdvice = snap.nav.turnAdvice || '';
    // A turn to start is the most time-critical line on the page, so it leads
    // when it is due and follows the distance when there is still room.
    const parts = [clearance || 'heading unavailable', `DIRECT ${snap.leg ? snap.leg.label : ''}`.trim(), dist];
    if (turnAdvice) {
        if (snap.nav.turnPhase === 'now') parts.unshift(turnAdvice);
        else parts.push(turnAdvice);
    }
    return { kind: 'live', text: parts.filter(Boolean).join(' · ') };
}

function renderAdvisory(snap) {
    const box = $('sa-advisory');
    if (!box) return;
    const advisory = advisoryText(snap);
    box.className = `sa-advisory sa-advisory-${advisory.kind}`;
    box.textContent = advisory.text;
}

/** The list beside the map, as data: one row per point, in the order it was
 *  placed, each either flown, next or still ahead. This is the answer to "is
 *  anything shown as flown that has not been flown", so it is computed here as
 *  a plain function and only painted by renderRoute(). */
function routeRows(snap) {
    const rows = [{ index: 0, label: 'START', state: 'start', distanceNm: null, sameAs: null }];
    for (let index = 0; index < snap.total; index++) {
        const passed = isPassed(snap, index);
        const current = !passed && !!snap.leg && snap.leg.id === `ART-${index + 1}`;
        rows.push({
            index: index + 1,
            label: `ART-${index + 1}`,
            state: passed ? 'flown' : (current ? 'next' : 'ahead'),
            distanceNm: current && Number.isFinite(snap.nav.distanceNm) ? Number(snap.nav.distanceNm.toFixed(1)) : null,
            // The first point has START as its neighbour, and START is only a
            // place of its own when the aircraft was in the feed at the first
            // click. With no origin, START IS ART-1, and saying so would be
            // noise about a marker rather than about the drawing.
            sameAs: snap.legs && (snap.hasOrigin || index + 1 > 1) ? samePlaceAs(snap.legs, index + 1) : null,
        });
    }
    return rows;
}

function renderRoute(snap) {
    const box = $('sa-route');
    if (!box) return;
    if (!snap.total) {
        // One signature for the empty state, so a cleared drawing followed by the
        // same points again still rebuilds its rows.
        if (routeSignature !== emptyRouteSignature) {
            routeSignature = emptyRouteSignature;
            box.innerHTML = noPointsHtml;
        }
        return;
    }
    const rows = routeRows(snap);
    // Rebuilt only when a row really changed state or distance: the list is on
    // the ten-a-second guidance cycle, and rewriting identical rows ten times a
    // second is work the browser does for nothing (and it throws away a text
    // selection made while reading it).
    const signature = rows.map(row => `${row.index}:${row.state}:${row.distanceNm}:${row.sameAs || ''}`).join('|');
    if (signature === routeSignature) return;
    routeSignature = signature;
    const html = rows.map(row => {
        const cls = row.state === 'start' ? 'sa-route-start'
            : (row.state === 'flown' ? 'sa-route-done' : (row.state === 'next' ? 'sa-route-current' : 'sa-route-upcoming'));
        const number = row.state === 'start' ? 'START' : String(row.index);
        const meta = row.state === 'start' ? 'origin'
            : (row.distanceNm === null ? row.state : `${row.state} · ${row.distanceNm.toFixed(1)} NM`);
        // Two points inside the hand-over radius are one place on the map: the
        // row says which point it is that close to, so a counter that passes
        // both in one step reads as one corner and not as a skipped waypoint.
        const same = row.sameAs
            ? `<span class="sa-route-same" title="as close to ${row.sameAs} as this drawing can resolve - the guidance cannot tell the two apart, so they are passed together">&asymp; ${row.sameAs}</span>`
            : '';
        return `<div class="sa-route-row ${cls}"><span class="sa-route-num">${number}</span>`
            + `<span class="sa-route-name">${row.state === 'start' ? 'where the drawing began' : row.label}</span>`
            + same
            + `<span class="sa-route-state">${meta}</span></div>`;
    });
    box.innerHTML = html.join('');
}

// ---------------------------------------------------------------------
// The map: the radar picture, plus the drawing on top of it
// ---------------------------------------------------------------------
function pxPerUnit() {
    if (!scope) return 0;
    const svg = $('sa-plan-view');
    const ctm = svg && typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
    const scale = ctm ? Math.hypot(ctm.a, ctm.b) : 0;
    return scale > 0 && Number.isFinite(scale) ? scale : 0;
}

function el(name, attrs, text) {
    const node = document.createElementNS(NS, name);
    for (const [key, value] of Object.entries(attrs || {})) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    return node;
}

/** The drawing itself, in its own layer inside the scope's SVG. The scope owns
 *  the radar picture and repaints its own layers; this one is ours, drawn in the
 *  SAME world coordinates (a click's world point is exactly where the point is
 *  drawn), and on top of everything else. Marker sizes are screen pixels, so a
 *  10 NM route zoomed out is still readable. */
function renderOverlay(snap) {
    const svg = $('sa-plan-view');
    if (!svg || !scope) return;
    // The scope makes the layer for us: inside its world group (so world
    // coordinates land where they are drawn) and above its own layers.
    const layer = scope.overlayLayer('sa-art-layer');
    const scale = pxPerUnit();
    // The turn-lead marker slides along the leg as the aircraft closes on the
    // point; it is rebuilt only when it moves a fifth of a mile, so the drawing
    // is not thrown away twenty times a second for a two-pixel move.
    const leadKey = Number.isFinite(snap.nav.turnInNm) ? Math.round(snap.nav.turnInNm / 0.2) : '-';
    const signature = `${art.points.length}|${snap.cursor}|${snap.complete}|${scale.toFixed(3)}|${art.origin ? 1 : 0}|${leadKey}|${snap.nav.turnPhase}`;
    if (signature === overlayKey) return;
    overlayKey = signature;
    layer.textContent = '';
    directEl = null;
    if (!art.points.length || !(scale > 0)) return;

    const start = art.origin || art.points[0];
    const all = [start, ...art.points];
    // The flown part of the line, then the part still to fly: the same colour
    // the route layers use, dimmed behind the aircraft.
    for (let i = 0; i + 1 < all.length; i++) {
        const passed = snap.complete || i + 1 < snap.cursor;
        layer.appendChild(el('line', {
            class: `sa-line ${passed ? 'sa-line-done' : 'sa-line-ahead'}`,
            x1: all[i].x, y1: all[i].y, x2: all[i + 1].x, y2: all[i + 1].y,
            'stroke-width': LINE_PX / scale,
            'vector-effect': 'non-scaling-stroke',
        }));
    }

    // The points, numbered in the order they were placed.
    all.forEach((point, index) => {
        const isStart = index === 0;
        const passed = !isStart && isPassed(snap, index - 1);
        const current = !isStart && !passed && snap.leg && snap.leg.id === `ART-${index}`;
        const cls = isStart ? 'sa-point-start' : (passed ? 'sa-point-done' : (current ? 'sa-point-current' : 'sa-point-ahead'));
        layer.appendChild(el('circle', {
            class: `sa-point ${cls}`,
            cx: point.x, cy: point.y,
            r: (current ? POINT_R_PX * 1.45 : POINT_R_PX) / scale,
            'stroke-width': (current ? 2 : 1.2) / scale,
        }));
        const label = isStart ? 'S' : String(index);
        layer.appendChild(el('text', {
            class: `sa-point-label ${cls}`,
            x: point.x + POINT_LABEL_GAP_PX / scale,
            y: point.y - POINT_LABEL_GAP_PX / scale,
            'font-size': POINT_FONT_PX / scale,
            'stroke-width': 3 / scale,
        }, label));
    });

    // Where the turn onto the next leg has to start. A pilot cannot turn on
    // the point (a 96 kt C172 needs about half a mile), so the place to begin
    // is marked on the leg the aircraft is flying, not left to the moment the
    // waypoint goes overhead.
    if (snap.turnLeadWorld && (snap.nav.turnPhase === 'ahead' || snap.nav.turnPhase === 'now')) {
        const from = snap.leg && snap.cursor > 0 ? snap.legs[snap.cursor - 1] : null;
        const to = snap.leg;
        if (from && from.world && to && to.world) {
            const dx = to.world.x - from.world.x;
            const dy = to.world.y - from.world.y;
            const len = Math.hypot(dx, dy) || 1;
            const tick = 7 / scale;
            layer.appendChild(el('line', {
                class: 'sa-turn-lead-tick',
                x1: snap.turnLeadWorld.x - (dy / len) * tick,
                y1: snap.turnLeadWorld.y + (dx / len) * tick,
                x2: snap.turnLeadWorld.x + (dy / len) * tick,
                y2: snap.turnLeadWorld.y - (dx / len) * tick,
                'stroke-width': 2 / scale,
                'vector-effect': 'non-scaling-stroke',
            }));
            layer.appendChild(el('circle', {
                class: 'sa-turn-lead',
                cx: snap.turnLeadWorld.x,
                cy: snap.turnLeadWorld.y,
                r: 3.5 / scale,
                'stroke-width': 1.6 / scale,
            }));
        }
    }

    // The instruction itself: a dashed line from the aircraft's live position to
    // the point being flown to - the picture of "direct".
    if (snap.position && snap.leg && snap.leg.world && !snap.complete) {
        directEl = el('line', {
            class: 'sa-direct',
            x1: snap.position.x, y1: snap.position.y,
            x2: snap.leg.world.x, y2: snap.leg.world.y,
            'stroke-width': 1.6 / scale,
            'vector-effect': 'non-scaling-stroke',
        });
        layer.appendChild(directEl);
    }
}

function renderMap(snap) {
    if (!scope) return;
    const matchedKey = snap.match ? snap.match.key : '';
    scope.render({
        feed: snap.live,
        plan: { fixes: [] },
        session: { cursor: snap.cursor, matchedKey },
        selectedKey: matchedKey,
        requirement: { heading: snap.nav.recommendedHeading },
    });
    if (matchedKey && matchedKey !== lastMatchedKey) {
        lastMatchedKey = matchedKey;
        scope.focusAircraft(matchedKey);
        if (!initialFocusDone) {
            initialFocusDone = true;
            // Six steps in ~ 70 NM across the box: the scale to draw at.
            for (let i = 0; i < 6; i++) scope.zoomBy(1);
        }
    }
    renderOverlay(snap);
}

// ---------------------------------------------------------------------
// One cycle, one frame, one tick
// ---------------------------------------------------------------------
function render() {
    const snap = snapshotNow();
    if (snap.cursor !== art.cursor && art.points.length) {
        art.cursor = snap.cursor;
        writeArt();
    }
    setText('sa-map-title', art.points.length
        ? `${art.points.length} point${art.points.length === 1 ? '' : 's'}${callsign.trim() ? ` · ${callsign.trim()}` : ''}`
        : 'no points yet');
    renderHud(snap);
    renderAdvisory(snap);
    renderRoute(snap);
    renderMap(snap);
    return snap;
}

/** The frame loop: the followed aircraft and the dashed direct line move with
 *  the gliding position, so the picture runs between the one-second reports.
 *  Only those two elements are touched. */
function animate() {
    requestAnimationFrame(animate);
    if (!track.glide) return;
    advanceTrack(track, performance.now());
    const world = trackWorld(track);
    if (!scope || !world) return;
    scope.moveAircraft(track.key, world.x, world.y, trackHeading(track));
    if (directEl) {
        directEl.setAttribute('x1', world.x.toFixed(2));
        directEl.setAttribute('y1', world.y.toFixed(2));
    }
}

/** Ten times a second, from the newest sample: the boxes are never a second
 *  behind the aircraft they describe. */
function hudTick() {
    const snap = snapshotNow();
    renderHud(snap);
    renderAdvisory(snap);
    renderRoute(snap);
    renderOverlay(snap);
    // A counter of the guidance cycles this page has actually run, for the
    // verifier's live check (and for anyone who wonders whether the boxes are
    // really recomputed between reports).
    document.body.dataset.saTicks = String(++hudTicks);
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
        setStatus('live', 'LIVE');
        if (fresh) {
            const wanted = callsign.trim();
            const sampled = wanted
                ? findAircraftForPlan({ ingameCallsign: wanted, callsign: wanted, robloxName: wanted }, feed)
                : null;
            if (sampled) aimTrack(track, sampled.key, sampled.entry, performance.now());
        }
    } catch (_) {
        feedFailed = true;
        setStatus('reconnecting', 'NO DATA');
    }
    feedInFlight = false;
    if (fresh) render();
    feedTimer = setTimeout(pollFeed, ok ? FEED_POLL_MS : FEED_BACKOFF_MS);
}

// ---------------------------------------------------------------------
// Drawing controls
// ---------------------------------------------------------------------
function addPoint(world) {
    const point = worldPoint(world);
    if (!point) return;
    if (art.finished) {
        note('The drawing is finished - press CONTINUE DRAWING to add more points.', 'warn');
        return;
    }
    // A click on top of a point already drawn is not a second waypoint: the two
    // would be handed over together (they are within a mile of each other), so
    // the drawing would grow a counter that jumps over points nobody flew as
    // points. Refused here, in plain words, instead of silently doubled.
    const repeated = duplicatePoint(art, point, pxPerUnit());
    if (repeated) {
        note(`${repeated.label} lands on ${repeated.on} - not added. Two points in the same place are passed together, so click a little further out.`, 'warn');
        return;
    }
    if (!art.points.length) {
        // Where the drawing begins: the aircraft's live position when the first
        // point is placed. The first point then has an incoming direction, which
        // is what lets the shared sequencing measure "past it" honestly.
        const live = trackFeed(track, feed);
        const wanted = callsign.trim();
        const match = wanted ? findAircraftForPlan({ ingameCallsign: wanted, callsign: wanted, robloxName: wanted }, live) : null;
        const info = match ? match.entry : null;
        art.origin = (info && aircraftToWorld(info)) || null;
        art.cursor = 1;
    }
    art.points.push(point);
    writeArt();
    note(`Point ${art.points.length} placed.`, 'ok');
    render();
}

function note(message, kind) {
    const box = $('sa-share-note');
    if (!box) return;
    box.textContent = message || '';
    box.className = `sa-share-note${kind ? ` sa-note-${kind}` : ''}`;
}

function undoPoint() {
    if (!art.points.length) {
        note('Nothing to undo - no points placed yet.', 'warn');
        return;
    }
    art.points.pop();
    // Never past the last point, and never below the first.
    art.cursor = Math.max(1, Math.min(art.cursor, Math.max(1, art.points.length)));
    if (!art.points.length) art.origin = null;
    writeArt();
    note(`Removed the last point (${art.points.length} left).`, 'ok');
    render();
}

function clearArt() {
    if (!art.points.length) {
        note('The drawing is already empty.', 'warn');
        return;
    }
    const keep = callsign;
    art = emptyArt();
    art.callsign = keep;
    writeArt();
    note('Drawing cleared.', 'ok');
    render();
}

function closeShape() {
    if (art.points.length < 2) {
        note('A shape needs at least two points before it can be closed.', 'warn');
        return;
    }
    const first = art.points[0];
    const lastPoint = art.points[art.points.length - 1];
    if (Math.abs(first.x - lastPoint.x) < 0.5 && Math.abs(first.y - lastPoint.y) < 0.5) {
        note('The shape is already closed.', 'warn');
        return;
    }
    art.points.push({ x: first.x, y: first.y });
    writeArt();
    note('Shape closed: the last point is the first one again.', 'ok');
    render();
}

function toggleFinish() {
    if (!art.points.length) {
        note('Place some points first.', 'warn');
        return;
    }
    art.finished = !art.finished;
    writeArt();
    const button = $('sa-finish');
    if (button) button.textContent = art.finished ? 'CONTINUE DRAWING' : 'FINISH DRAWING';
    note(art.finished ? 'Drawing finished - the route is fixed, clicks no longer add points.' : 'Drawing open again.', 'ok');
    render();
}

function toggleRouteOnly() {
    const button = $('sa-route-only');
    const on = !button.classList.contains('is-on');
    button.classList.toggle('is-on', on);
    button.classList.toggle('is-off', !on);
    if (scope) {
        scope.setFixesVisible(!on);
        scope.setChartsVisible(!on);
    }
    note(on ? 'Route only: the project\'s own waypoints and charts are hidden, your drawing stays.' : 'Waypoints and charts shown again.', 'ok');
    overlayKey = '';
    render();
}

// ---------------------------------------------------------------------
// Sharing: the link (no server needed) and the image (rendered here)
// ---------------------------------------------------------------------
async function copyLink() {
    if (!art.points.length) {
        note('Draw something first - there is no route to share yet.', 'warn');
        return;
    }
    const link = shareLink();
    try {
        await navigator.clipboard.writeText(link);
        note(`Share link copied (${art.points.length} points). It rebuilds this drawing for anyone who opens it.`, 'ok');
    } catch (_) {
        note(`Copying was blocked by the browser. The link is: ${link}`, 'warn');
    }
}

function svgForExport() {
    const svg = $('sa-plan-view');
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const clone = svg.cloneNode(true);
    // Airline badges are external images: they cannot load inside a picture of
    // the map, and a cross-origin one would make the image unreadable anyway.
    // The radar picture, the charts, the traffic symbols and the drawing are all
    // inline SVG, so nothing else is lost.
    clone.querySelectorAll('image').forEach(node => node.remove());
    clone.setAttribute('width', String(Math.max(320, Math.round(rect.width))));
    clone.setAttribute('height', String(Math.max(240, Math.round(rect.height))));
    clone.setAttribute('xmlns', NS);
    clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
    const style = el('style', {});
    style.textContent = exportCss;
    clone.insertBefore(style, clone.firstChild);
    const background = el('rect', {
        x: svg.viewBox.baseVal.x, y: svg.viewBox.baseVal.y,
        width: svg.viewBox.baseVal.width, height: svg.viewBox.baseVal.height,
        fill: '#060814',
    });
    clone.insertBefore(background, style.nextSibling);
    return { xml: new XMLSerializer().serializeToString(clone), width: Number(clone.getAttribute('width')), height: Number(clone.getAttribute('height')) };
}

let exportCss = '';

/** The page's own stylesheet text, so the picture keeps the radar's palette.
 *  Fetched once, same-origin, and cached. */
async function loadExportCss() {
    if (exportCss) return exportCss;
    const files = ['public/style.css', 'public/style-planner.css', 'public/style-skyart.css'];
    const parts = [];
    for (const file of files) {
        try {
            const response = await fetch(assetUrl(file), { cache: 'force-cache' });
            if (response.ok) parts.push(await response.text());
        } catch (_) {
            /* one stylesheet missing is not a reason to fail the export */
        }
    }
    exportCss = parts.join('\n');
    return exportCss;
}

async function drawImage() {
    const source = svgForExport();
    if (!source) throw new Error('no scope');
    const uf = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source.xml)}`;
    const image = new Image();
    image.decoding = 'sync';
    await new Promise((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('the map could not be rendered as an image'));
        image.src = uf;
    });
    const canvas = document.createElement('canvas');
    canvas.width = source.width;
    canvas.height = source.height;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => {
        canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('the image could not be encoded'))), 'image/png');
    });
}

async function copyImage() {
    if (!art.points.length) {
        note('Draw something first - there is no picture to copy yet.', 'warn');
        return;
    }
    note('Rendering the map...');
    try {
        await loadExportCss();
        const blob = await drawImage();
        if (!navigator.clipboard || !window.ClipboardItem) throw new Error('this browser cannot copy images');
        await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
        note('Image copied - paste it wherever you like.', 'ok');
    } catch (err) {
        note(`The image could not be copied (${err.message}). SAVE PNG usually works where this does not.`, 'warn');
    }
}

async function savePng() {
    if (!art.points.length) {
        note('Draw something first - there is no picture to save yet.', 'warn');
        return;
    }
    note('Rendering the map...');
    try {
        await loadExportCss();
        const blob = await drawImage();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `sky-art-${(callsign.trim() || 'drawing').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        note(`Saved ${link.download}.`, 'ok');
    } catch (err) {
        note(`The image could not be saved (${err.message}). The share link still carries the whole drawing.`, 'warn');
    }
}

// ---------------------------------------------------------------------
// Start-up
// ---------------------------------------------------------------------
function initScope() {
    const svg = $('sa-plan-view');
    if (!svg) return;
    scope = createPlannerScope({
        svg,
        apiBase,
        getRoute: () => [],
        onMapClick: point => addPoint(point),
        onSelectAircraft: key => {
            // Clicking your own aircraft fills in the callsign you were about to
            // type - the same match the page then uses.
            const info = feed[key];
            const label = info && info.flightPlan && info.flightPlan.callsign
                ? String(info.flightPlan.callsign)
                : String(key || '');
            if (!label) return;
            setCallsign(label);
            note(`Callsign taken from the aircraft you clicked: ${label}.`, 'ok');
        },
        onStatus: message => setText('sa-scope-status', message),
    });
    scope.load();
    scope.setFollowAircraft(true);
    // The drawing wants the waypoints visible to orient by, but no charts: they
    // are the busiest layer on the scope and this page is about a drawn line.
    scope.setChartsVisible(false);
}

function setCallsign(value) {
    callsign = String(value == null ? '' : value);
    art.callsign = callsign;
    const input = $('sa-callsign');
    if (input && input.value !== callsign) input.value = callsign;
    writeArt();
    overlayKey = '';
    render();
}

function bindControls() {
    const on = (id, handler) => {
        const el = $(id);
        if (el) el.addEventListener('click', handler);
    };
    const input = $('sa-callsign');
    if (input) {
        input.value = callsign;
        input.addEventListener('input', event => {
            callsign = event.target.value;
            art.callsign = callsign;
            writeArt();
        });
        input.addEventListener('change', () => render());
    }
    on('sa-undo', undoPoint);
    on('sa-clear', clearArt);
    on('sa-close', closeShape);
    on('sa-finish', toggleFinish);
    on('sa-route-only', toggleRouteOnly);
    on('sa-copy-link', copyLink);
    on('sa-copy-image', copyImage);
    on('sa-save-png', savePng);
    on('sa-zoom-in', () => scope && scope.zoomBy(1));
    on('sa-zoom-out', () => scope && scope.zoomBy(-1));
    on('sa-fit-art', () => {
        if (!scope || !art.points.length) {
            note('Nothing to fit yet - place some points first.', 'warn');
            return;
        }
        // The drawing itself, in the scope's own fit: the whole route, with a
        // margin, at whatever zoom it needs. Never the whole world - the point
        // of the button is to see the picture you drew.
        const points = [art.origin, ...art.points].filter(Boolean);
        scope.setFollowAircraft(false);
        const button = $('sa-follow');
        if (button) button.classList.remove('is-on');
        if (scope.fitToPoints(points, 8)) note(`Framed the drawing (${art.points.length} points).`, 'ok');
    });
    on('sa-follow', event => {
        if (!scope) return;
        const button = event.currentTarget;
        const next = !scope.getFollowAircraft();
        scope.setFollowAircraft(next);
        button.classList.toggle('is-on', next);
        if (next && lastMatchedKey) scope.focusAircraft(lastMatchedKey);
    });
}

function init() {
    // A shared link says so, and so does a drawing that was already here.
    if (sharedLinkLoaded) note('A shared drawing was loaded from the link in the address bar.', 'ok');
    else if (art.points.length) note(`Your drawing is back (${art.points.length} points).`, 'ok');
    initScope();
    bindControls();
    if (art.finished) {
        const button = $('sa-finish');
        if (button) button.textContent = 'CONTINUE DRAWING';
    }
    setText('sa-map-title', art.points.length ? `${art.points.length} points` : 'no points yet');
    render();
    pollFeed();
    setInterval(hudTick, HUD_TICK_MS);
    requestAnimationFrame(animate);
    window.addEventListener('resize', () => { overlayKey = ''; renderOverlay(snapshotNow()); });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}

// ---------------------------------------------------------------------
// The drawing's logic, exported for tools/verify-sky-art.mjs
// ---------------------------------------------------------------------
// The browser needs none of this: the page is a module script and simply runs.
// The verifier loads this exact file - imports resolved against the same modules
// the page uses, and a stubbed document so nothing touches a real page - and
// drives these with a synthetic drawing and a synthetic feed. So what is checked
// is the shipped code, not a second copy of the same maths written in the test.
export {
    artSnapshot,
    advisoryText,
    routeRows,
    stateText,
    isPassed,
    buildArtLegs,
    encodeArt,
    decodeArt,
    duplicatePoint,
    drawingPoints,
    samePlaceAs,
    artCellNm,
    artRadiusNm,
    artGateNm,
    MIN_CELL_NM,
    readArt,
    readArtFromUrl,
    shareLink,
    ART_RADIUS_NM,
    HUD_TICK_MS,
    FEED_POLL_MS,
};

export { emptyArt, worldPoint };
