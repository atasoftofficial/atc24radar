// =====================================================================
// ATASOFT ATC24 Radar - Flight Planner page
// ---------------------------------------------------------------------
// One page, three jobs:
//
//   1. BUILD the plan. Airports, runways and names come from the project's
//      own airport records (src/data/AirportInfo.js); the route comes from
//      the project's own Fixes table (src/data/fixes.js, the same records
//      the radar draws); the flight levels are the three-digit form this
//      network's filed plans actually use.
//   2. READ the published ATIS for the two airports (atis-list.php) and
//      RECOMMEND a runway from it - only when the ATIS really names one and
//      the airport's own record really lists it. It never overwrites a
//      runway the pilot picked without a word: the pilot's choice wins.
//   3. TRACK the flight from the radar's own live feed (data.php, the same
//      endpoint and the same ~1s cache the radar polls). A session matches
//      the plan to exactly one aircraft by exact, normalised callsign - it
//      never guesses, and it says "waiting" until it really has a match.
//
// NO new endpoint, NO second waypoint/airport/aircraft list, NO fabricated
// telemetry. Distances and bearings use the real coordinates: fix positions
// through the same transform drawFixes() uses (see flightPlanCore.js
// fixToWorld) and aircraft positions through the same /100 the radar uses.
// =====================================================================

import airportInfo from './data/AirportInfo.js?v=444292522';
import fixes from './data/fixes.js?v=444292522';
import AcftTypeMap from './data/AcftTypeMap.js?v=444292522';
import RunwayThresholds from './data/RunwayThresholds.js?v=444292522';
import { refreshPublishedAtis, getPublishedAtisFor, parsePublishedAtis } from './atisPanel.js?v=444292522';
import { pilotPhrases } from './atcPhrases.js?v=444292522';
// ATASOFT: the planner's map. It is the radar's own picture (its coast
// artwork, airspace, range rings, approach charts, ALL of the Fixes table's
// records, the measured runway thresholds and the live aircraft), in its own
// scope element - see that file's header for why it is not the radar's one.
import { createPlannerScope } from './plannerScope.js?v=444292522';
import {
    flightLevelValues,
    parseFlightLevel,
    airportEntries,
    runwayOptions,
    validateRunway,
    routeTokens,
    filedRouteFixes,
    routeFixesFor,
    validatePlan,
    buildLegs,
    advanceCursor,
    navigationSnapshot,
    controllerInstruction,
    clearanceRequest,
    onArrivalLeg,
    findAircraftForPlan,
    waitingFor,
    sessionState,
    sanitizeDraft,
    setPlanField,
    SESSION_STATES,
    AIRPORT_NAME_MODES,
    WAYPOINT_RADIUS_NM,
} from './flightPlanCore.js?v=444292522';

// ---------------------------------------------------------------------
// Backend (same rule as index.php / main.js)
// ---------------------------------------------------------------------
const apiBase = (typeof window !== 'undefined' && window.ATASOFT_API_HOST && window.ATASOFT_API_HOST.trim())
    ? `${window.location.protocol}//${window.ATASOFT_API_HOST.trim()}`
    : '';

// The radar's own polling cadence (main.js DATA_POLL_SLOW_MS), reused here
// rather than inventing a faster one: data.php caches upstream for ~1s, so a
// faster loop would only re-read the same snapshot.
const FEED_POLL_MS = 1000;
const FEED_BACKOFF_MS = 4000;
const ATIS_POLL_MS = 10000; // same polite cadence centre.js / atisPanel.js use
const DRAFT_KEY = 'atasoft_fp_draft';
const SESSION_KEY = 'atasoft_fp_session';
// The Discord message cap is the real limit on how long a route may get; the
// command is validated against it rather than against an invented fix count.
const COMMAND_MAX_LENGTH = 2000;
const FIX_ROUTE_MAX = 200; // ~200 six-letter tokens plus the fixed fields stays under the cap

// The hand-over between "session filed" and the follow view. Four fixed lines,
// ~1 s each: long enough that the page change is visibly acknowledged, short
// enough that nobody waits on it. The copy is fixed on purpose - these are not
// progress claims, and nothing here reads state to decide what to say.
const HANDOVER_STEPS = [
    { message: 'Loading Your Waypoints...', ms: 1000 },
    { message: 'Cooking Cookies.', ms: 1000 },
    { message: 'Creating Aircraft.', ms: 1000 },
    { message: 'Done!', ms: 1000 },
];
const HANDOVER_NEXT = 'follow-flight.php';
// One timer + one flag for the whole hand-over. The flag is what makes the
// start button idempotent: a double press while the overlay is up must not
// file a second session or queue a second navigation.
let handoverTimer = 0;
let handoverActive = false;

// ---------------------------------------------------------------------
// Real data the page works from
// ---------------------------------------------------------------------
const fixIndex = new Map();
for (const fix of Array.isArray(fixes) ? fixes : []) {
    const id = String(fix && fix.identifier || '').trim().toUpperCase();
    if (id && !fixIndex.has(id)) fixIndex.set(id, fix);
}
const fixIdentifiers = new Set(fixIndex.keys());
const AIRPORTS = airportEntries(airportInfo);

// The aircraft names this build already knows (AcftTypeMap maps the in-game
// name to its code), plus the codes themselves - both are what pilots really
// file in this network's own feed, so the datalist offers the project's list
// and the field still takes a validated free value.
function aircraftSuggestions() {
    const out = new Set();
    for (const name of Object.keys(AcftTypeMap || {})) {
        if (name && name.trim()) out.add(name.trim());
    }
    return [...out].sort((a, b) => a.localeCompare(b));
}

// ---------------------------------------------------------------------
// State
// ---------------------------------------------------------------------
let plan = sanitizeDraft(readJson(DRAFT_KEY, {}), airportInfo);
let session = readJson(SESSION_KEY, null);
let feed = {};
let feedFailed = false;
let feedTimer = null;
let atisTimer = null;
let lastAtisSignature = '';
let cursor = 0;
let lastFeedAt = 0;
let feedInFlight = false;
let dragFixFrom = null;
let scope = null;
let lastFocusKey = null;
// An auto-preselected runway is remembered per airport and per end, so an
// ATIS refresh can offer one ONCE and can never take a runway away from a
// pilot who cleared or changed it afterwards.
const autoPreselected = new Set();

function readJson(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
        return fallback;
    }
}

function writeJson(key, value) {
    try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(value));
    } catch (_) { /* private mode: nothing is remembered */ }
}

function $(id) {
    return document.getElementById(id);
}

function persistDraft() {
    writeJson(DRAFT_KEY, sanitizeDraft(plan, airportInfo));
}

function persistSession() {
    if (!session) { writeJson(SESSION_KEY, null); return; }
    writeJson(SESSION_KEY, {
        plan: sanitizeDraft(session.plan, airportInfo),
        startedAt: session.startedAt,
        paused: !!session.paused,
        cursor: cursor,
        endedAt: session.endedAt || null,
    });
}

// ---------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------
function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function fmtNm(nm) {
    return nm === null || nm === undefined ? 'unavailable' : `${nm.toFixed(1)} NM`;
}

function fmtEta(seconds, clock) {
    if (seconds === null || seconds === undefined) return 'unavailable';
    const mins = Math.round(seconds / 60);
    if (mins < 1) return '< 1 min';
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${h ? `${h}h ` : ''}${m}min${clock ? ` (${clock}z)` : ''}`;
}

function setStatus(state, label) {
    const dot = document.querySelector('#fp-status .atasoft-status__dot');
    const text = document.querySelector('#fp-status .atasoft-status__label');
    if (dot) dot.dataset.state = state;
    if (text) text.textContent = label;
}

/**
 * Clipboard, with a visible failure. Copying is the whole point of the
 * command button, so "it did not copy" must be reported, not swallowed.
 */
async function copyToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch (_) { /* fall through to the legacy path */ }
    }
    try {
        const helper = document.createElement('textarea');
        helper.value = text;
        helper.setAttribute('readonly', 'readonly');
        helper.style.position = 'fixed';
        helper.style.left = '-1000px';
        document.body.appendChild(helper);
        helper.select();
        const ok = document.execCommand('copy');
        helper.remove();
        return ok;
    } catch (_) {
        return false;
    }
}

function flash(element, text, ok) {
    if (!element) return;
    element.textContent = text;
    element.classList.toggle('fp-bad', !ok);
    element.classList.toggle('fp-good', !!ok);
    setTimeout(() => {
        element.textContent = '';
        element.classList.remove('fp-bad', 'fp-good');
    }, 2200);
}

// ---------------------------------------------------------------------
// Form construction
// ---------------------------------------------------------------------
function buildAirportSelects() {
    const options = AIRPORTS
        .map(a => `<option value="${a.icao}">${escapeHtml(a.label)}</option>`)
        .join('');
    for (const select of [$('fp-dep-airport'), $('fp-arr-airport')]) {
        if (!select) continue;
        select.innerHTML = `<option value="">— select airport —</option>${options}`;
    }
    const modeSelect = $('fp-airport-mode');
    if (modeSelect) {
        modeSelect.innerHTML = Object.values(AIRPORT_NAME_MODES)
            .map(m => `<option value="${m.key}">${escapeHtml(m.label)} — ${escapeHtml(m.hint)}</option>`)
            .join('');
    }
    // The everyday levels as suggestions; the field itself takes any three-digit
    // level this network files, which a closed <select> could not (see
    // flightPlanCore.js parseFlightLevel).
    const levelList = $('fp-flight-level-list');
    if (levelList) {
        levelList.innerHTML = flightLevelValues().map(v => `<option value="${v}"></option>`).join('');
    }
    const acSelect = $('fp-aircraft');
    if (acSelect) {
        const current = acSelect.value;
        acSelect.innerHTML = '<option value="">— select aircraft —</option>'
            + aircraftSuggestions().map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
        if (current && !Array.from(acSelect.options).some(option => option.value === current)) {
            const saved = document.createElement('option');
            saved.value = current;
            saved.textContent = current + ' (saved plan)';
            acSelect.appendChild(saved);
        }
        acSelect.value = current;
    }
}

function fillRunwaySelect(select, icao, current) {
    if (!select) return;
    const runways = runwayOptions(airportInfo, icao);
    if (!runways.length) {
        select.innerHTML = `<option value="">— no runway records for ${escapeHtml(icao || 'this airport')} —</option>`;
        select.disabled = true;
        return;
    }
    select.disabled = false;
    select.innerHTML = `<option value="">— select runway —</option>`
        + runways.map(r => `<option value="${r}"${r === current ? ' selected' : ''}>RWY ${r}</option>`).join('');
}

/** Rebuilds the two runway selects from the plan, dropping a runway that the
 *  newly chosen airport does not have (never silently keeping an invalid one). */
function syncRunwaySelects() {
    const depRwy = validateRunway(airportInfo, plan.depIcao, plan.depRunway);
    const arrRwy = validateRunway(airportInfo, plan.arrIcao, plan.arrRunway);
    if (plan.depRunway && !depRwy) plan.depRunway = '';
    if (plan.arrRunway && !arrRwy) plan.arrRunway = '';
    fillRunwaySelect($('fp-dep-runway'), plan.depIcao, plan.depRunway);
    fillRunwaySelect($('fp-arr-runway'), plan.arrIcao, plan.arrRunway);
}

function syncFormFromPlan() {
    const set = (id, value) => {
        const el = $(id);
        if (el && el.value !== value) el.value = value;
    };
    set('fp-ingame-callsign', plan.ingameCallsign || '');
    set('fp-callsign', plan.callsign || '');
    set('fp-roblox-name', plan.robloxName || '');
    const acSelect = $('fp-aircraft');
    if (acSelect && plan.aircraft && !Array.from(acSelect.options).some(option => option.value === plan.aircraft)) {
        const saved = document.createElement('option');
        saved.value = plan.aircraft;
        saved.textContent = plan.aircraft + ' (saved plan)';
        acSelect.appendChild(saved);
    }
    set('fp-aircraft', plan.aircraft || '');
    set('fp-rules', plan.flightRules || 'IFR');
    set('fp-flight-level', parseFlightLevel(plan.flightLevel) || plan.flightLevel || '');
    set('fp-dep-airport', plan.depIcao || '');
    set('fp-arr-airport', plan.arrIcao || '');
    set('fp-airport-mode', plan.airportNameMode || 'full');
    syncRunwaySelects();
}

// ---------------------------------------------------------------------
// Fix search + selected route
// ---------------------------------------------------------------------
function searchFixes(query) {
    const q = String(query || '').trim().toUpperCase();
    if (!q) return [];
    const starts = [];
    const contains = [];
    for (const [id, fix] of fixIndex) {
        if (id.startsWith(q)) starts.push([id, fix]);
        else if (id.includes(q)) contains.push([id, fix]);
    }
    starts.sort((a, b) => a[0].localeCompare(b[0]));
    contains.sort((a, b) => a[0].localeCompare(b[0]));
    return starts.concat(contains).slice(0, 40).map(([id, fix]) => ({ id, fix }));
}

function renderFixSearch() {
    const box = $('fp-fix-results');
    if (!box) return;
    const query = $('fp-fix-search') ? $('fp-fix-search').value : '';
    const results = searchFixes(query);
    if (!query.trim()) {
        box.innerHTML = `<div class="fp-empty">Type to search ${fixIndex.size} real fixes from the project's Fixes table.</div>`;
        return;
    }
    if (!results.length) {
        box.innerHTML = `<div class="fp-empty">No fix in the table matches "${escapeHtml(query)}". Nothing is substituted for it.</div>`;
        return;
    }
    box.innerHTML = results.map(({ id, fix }) => {
        const already = (plan.fixes || []).includes(id);
        return `<button type="button" class="fp-fix-result${already ? ' fp-fix-used' : ''}" data-fix="${escapeHtml(id)}" ${already ? 'disabled' : ''}>
            <span class="fp-fix-id">${escapeHtml(id)}</span>
            <span class="fp-fix-type">${escapeHtml(fix.type || 'fix')}</span>
            <span class="fp-fix-pos">${Math.round(Number(fix.x) / 100)}, ${Math.round(Number(fix.y) / 100)}</span>
        </button>`;
    }).join('');
}

function renderSelectedFixes() {
    const list = $('fp-fix-selected');
    const count = $('fp-fix-count');
    const tokens = $('fp-route-tokens');
    const selected = plan.fixes || [];
    if (count) count.textContent = `${selected.length} of max ${FIX_ROUTE_MAX}`;
    if (list) {
        list.innerHTML = selected.length ? selected.map((id, index) => `
            <li class="fp-fix-item" data-index="${index}" draggable="true">
                <span class="fp-fix-order">${index + 1}</span>
                <span class="fp-fix-id">${escapeHtml(id)}</span>
                <span class="fp-fix-actions">
                    <button type="button" class="fp-mini" data-move="-1" title="Move up" ${index === 0 ? 'disabled' : ''}>&#9650;</button>
                    <button type="button" class="fp-mini" data-move="1" title="Move down" ${index === selected.length - 1 ? 'disabled' : ''}>&#9660;</button>
                    <button type="button" class="fp-mini fp-mini-remove" data-remove="1" title="Remove">&#10005;</button>
                </span>
            </li>`).join('')
            : `<li class="fp-empty">No waypoints selected. The route will be the two runways only.</li>`;
    }
    if (tokens) {
        const all = routeTokens(Object.assign({ airportInfo }, plan));
        tokens.innerHTML = all.map(t => `<span class="fp-token">${escapeHtml(t)}</span>`).join('<span class="fp-token-arrow">&rarr;</span>');
    }
}

// ---------------------------------------------------------------------
// ATIS
// ---------------------------------------------------------------------
function atisHtmlFor(icao) {
    if (!icao) return `<div class="fp-empty">Select an airport to read its published ATIS.</div>`;
    const entry = getPublishedAtisFor(icao);
    if (!entry) {
        return `<div class="fp-empty">No published ATIS for ${escapeHtml(icao)} right now (or it has not loaded yet). Runways stay selectable from this airport's own records.</div>`;
    }
    const parsed = parsePublishedAtis(entry);
    const recommended = recommendedRunway(icao, parsed, 'dep');
    const dep = (parsed.dep || []).join(' ') || 'not published';
    const arr = (parsed.arr || []).join(' ') || 'not published';
    const bits = [
        parsed.wind ? `wind ${escapeHtml(parsed.wind)}` : '',
        parsed.qnhSource ? `QNH ${escapeHtml(parsed.qnhSource)}` : '',
        parsed.transitionLevel ? `transition level ${escapeHtml(parsed.transitionLevel)}` : '',
    ].filter(Boolean).join(' · ');
    return `<div class="fp-atis-head">
            <span class="fp-atis-letter">${escapeHtml(icao)} · ATIS ${escapeHtml(parsed.letter || '?')}</span>
            <span class="fp-atis-editor">${entry.editor ? `by ${escapeHtml(entry.editor)}` : ''}</span>
        </div>
        <div class="fp-atis-body">DEP RWY ${escapeHtml(dep)} &middot; ARR RWY ${escapeHtml(arr)}${bits ? ` &middot; ${bits}` : ''}</div>
        <div class="fp-atis-note">${recommended
            ? `ATIS names runway ${escapeHtml(recommended)} - this build's records for ${escapeHtml(icao)} list it, so it is offered below as the published one.`
            : `The ATIS does not name a runway this build has a record for at ${escapeHtml(icao)} - select from the verified list yourself.`}</div>`;
}

/**
 * The runway the published ATIS names for an airport, but only when this
 * build's own record for that airport really lists it. A name the project has
 * no record of is returned as '' - never substituted with something similar.
 */
function recommendedRunway(icao, parsed, end) {
    if (!parsed) return '';
    const wanted = end === 'arr' && (parsed.arr || []).length ? parsed.arr : (parsed.dep || []);
    for (const rwy of wanted) {
        const ok = validateRunway(airportInfo, icao, rwy);
        if (ok) return ok;
    }
    return '';
}

function renderAtis() {
    const depBox = $('fp-dep-atis');
    const arrBox = $('fp-arr-atis');
    if (depBox) depBox.innerHTML = atisHtmlFor(plan.depIcao);
    if (arrBox) arrBox.innerHTML = atisHtmlFor(plan.arrIcao);

    // Preselect a published runway ONLY when the pilot has not chosen one, and
    // only the first time for that airport/end - so a later ATIS refresh can
    // never clear or replace a runway the pilot set (or deliberately cleared).
    const before = `${plan.depRunway}|${plan.arrRunway}`;
    const seed = (end, icao, current) => {
        if (!icao || current) return '';
        const key = `${end}|${icao}`;
        if (autoPreselected.has(key)) return '';
        const entry = getPublishedAtisFor(icao);
        if (!entry) return '';
        const rec = recommendedRunway(icao, parsePublishedAtis(entry), end);
        autoPreselected.add(key);
        return rec;
    };
    const depSeed = seed('dep', plan.depIcao, plan.depRunway);
    if (depSeed) plan.depRunway = depSeed;
    const arrSeed = seed('arr', plan.arrIcao, plan.arrRunway);
    if (arrSeed) plan.arrRunway = arrSeed;
    if (before !== `${plan.depRunway}|${plan.arrRunway}`) {
        syncRunwaySelects();
        persistDraft();
    }
    renderCommand();
}

async function pollAtis() {
    try {
        await refreshPublishedAtis({ force: true });
    } catch (_) { /* refreshPublishedAtis keeps the last good list */ }
    const signature = AIRPORTS.map(a => {
        const entry = getPublishedAtisFor(a.icao);
        return entry ? `${a.icao}:${entry.letter}:${(entry.lines || []).length}` : `${a.icao}:-`;
    }).join('|');
    if (signature !== lastAtisSignature) {
        lastAtisSignature = signature;
        renderAtis();
    }
    atisTimer = setTimeout(pollAtis, ATIS_POLL_MS);
}

// ---------------------------------------------------------------------
// Command + validation
// ---------------------------------------------------------------------
function renderCommand() {
    const commandBox = $('fp-command');
    const errorBox = $('fp-errors');
    const result = validatePlan(Object.assign({ airportInfo, fixIdentifiers }, plan));
    const tooLong = result.command && result.command.length > COMMAND_MAX_LENGTH;
    if (commandBox) {
        commandBox.textContent = result.command || '/createflightplan (complete the required fields to build the command)';
        commandBox.classList.toggle('fp-command-bad', !result.ok || tooLong);
    }
    if (errorBox) {
        const items = [];
        for (const error of result.errors) items.push(`<div class="fp-error"><strong>${escapeHtml(error.field)}</strong> ${escapeHtml(error.message)}</div>`);
        for (const warning of result.warnings) items.push(`<div class="fp-warning"><strong>${escapeHtml(warning.field)}</strong> ${escapeHtml(warning.message)}</div>`);
        if (tooLong) items.push(`<div class="fp-error"><strong>route</strong> The command is ${result.command.length} characters - over the ${COMMAND_MAX_LENGTH}-character Discord limit. Remove waypoints.</div>`);
        errorBox.innerHTML = items.length ? items.join('') : `<div class="fp-ok">All required fields are valid and every waypoint exists in the Fixes table.</div>`;
    }
    return { result, tooLong };
}

// ---------------------------------------------------------------------
// Live feed
// ---------------------------------------------------------------------
async function pollFeed() {
    if (feedInFlight) return;
    feedInFlight = true;
    let ok = false;
    try {
        // data.php is rendered at most once a second and serves a private
        // one-second cache, so the browser can reuse the same body instead of
        // starting another PHP worker for the same snapshot.
        const response = await fetch(`${apiBase}/data.php`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('unexpected payload');
        feed = data;
        feedFailed = false;
        lastFeedAt = Date.now();
        ok = true;
        setStatus('live', 'LIVE');
    } catch (err) {
        feedFailed = true;
        setStatus('reconnecting', 'NO DATA');
    }
    feedInFlight = false;
    // The ONE place a live cycle advances the route cursor, so a render that
    // happens for any other reason can never move the flight along.
    advanceSessionCursor();
    renderTraffic();
    renderLive();
    feedTimer = setTimeout(pollFeed, ok ? FEED_POLL_MS : FEED_BACKOFF_MS);
}

/** Moves the waypoint cursor at most one leg per feed cycle (see advanceCursor). */
function advanceSessionCursor() {
    if (!session || session.paused || session.endedAt) return;
    const legs = buildLegs(guidancePlan(), { runwayThresholds: RunwayThresholds, fixIndex });
    const match = findAircraftForPlan(session.plan, feed);
    const world = match ? aircraftWorld(match.entry) : null;
    const next = advanceCursor(cursor, legs, world, WAYPOINT_RADIUS_NM, match ? match.entry : null);
    if (next !== cursor) {
        cursor = next;
        persistSession();
    }
}

function aircraftWorld(info) {
    const pos = info && info.position;
    if (!pos) return null;
    const x = Number(pos.x) / 100;
    const y = Number(pos.y) / 100;
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

function feedAgeSeconds() {
    return lastFeedAt ? (Date.now() - lastFeedAt) / 1000 : null;
}

function renderTraffic() {
    const box = $('fp-traffic');
    const meta = $('fp-traffic-meta');
    if (!box) return;
    const keys = Object.keys(feed).sort((a, b) => a.localeCompare(b));
    if (meta) {
        const age = feedAgeSeconds();
        meta.textContent = feedFailed
            ? 'Feed unavailable - showing the last known list.'
            : `${keys.length} aircraft · updated ${age === null ? '--' : `${age.toFixed(0)}s`} ago`;
    }
    if (!keys.length) {
        box.innerHTML = `<div class="fp-empty">No aircraft in the feed right now.</div>`;
        return;
    }
    box.innerHTML = keys.map(key => {
        const info = feed[key] || {};
        const fp = info.flightPlan;
        const label = fp && fp.callsign ? fp.callsign : key;
        const route = fp ? `${fp.departing || '----'} → ${fp.arriving || '----'}` : 'no filed plan';
        const altitude = (info.altitude === null || info.altitude === undefined) ? '' : ` · ${Math.round(info.altitude)} ft`;
        return `<div class="fp-traffic-row">
            <div class="fp-traffic-top">
                <span class="fp-traffic-callsign">${escapeHtml(label)}</span>
                <button type="button" class="fp-mini" data-use="${escapeHtml(key)}" title="Copy this flight's filed plan into the form">USE</button>
            </div>
            <div class="fp-traffic-bottom">
                <span class="fp-traffic-type">${escapeHtml(info.aircraftType || '?')}</span>
                <span class="fp-traffic-status">${escapeHtml(info.flightStatus || '')}${escapeHtml(altitude)}</span>
                <span class="fp-traffic-route">${escapeHtml(route)}</span>
            </div>
        </div>`;
    }).join('');
}

// ---------------------------------------------------------------------
// Session + live navigation
// ---------------------------------------------------------------------
/** Paint one hand-over line. The enter animation is restarted by removing and
 *  re-adding the class with a forced reflow in between - four times per session,
 *  which is cheaper than keeping four elements stacked and fading them. */
function paintHandoverStep(step, index) {
    const message = $('fp-handover-message');
    const stepLabel = $('fp-handover-step');
    if (message) {
        message.textContent = step.message;
        message.classList.remove('is-in');
        void message.offsetWidth;
        message.classList.add('is-in');
    }
    if (stepLabel) {
        stepLabel.textContent = `${String(index + 1).padStart(2, '0')} / ${String(HANDOVER_STEPS.length).padStart(2, '0')}`;
        stepLabel.dataset.state = index === HANDOVER_STEPS.length - 1 ? 'done' : 'running';
    }
}

/** The visible hand-over from the form to the follow view.
 *
 *  Only ever called after persistSession() has written the session, so the
 *  flight exists in storage whether or not this sequence ever finishes. If the
 *  page is torn down mid-sequence (Back, close tab, a manual link) the
 *  pagehide listener clears the timer and nothing is left queued behind a
 *  bfcache restore.
 */
function runHandover() {
    if (handoverActive) return;
    handoverActive = true;

    const layer = $('fp-handover');
    const callsign = $('fp-handover-callsign');
    const plan = session && session.plan;

    if (callsign) callsign.textContent = plan && plan.callsign ? plan.callsign : '';
    if (layer) {
        layer.hidden = false;
        layer.classList.remove('is-done');
    }

    // Every session control is locked for the duration: a second START, a PAUSE
    // or an END pressed on a page that is already leaving would either file a
    // second session or end the one being handed over.
    ['fp-start-flight', 'fp-pause-flight', 'fp-end-flight'].forEach(id => {
        const button = $(id);
        if (!button) return;
        button.disabled = true;
        button.setAttribute('aria-busy', 'true');
    });

    let index = 0;
    const advance = () => {
        if (!handoverActive) return;
        if (index >= HANDOVER_STEPS.length) {
            if (layer) layer.classList.add('is-done');
            window.location.assign(HANDOVER_NEXT);
            return;
        }
        const step = HANDOVER_STEPS[index];
        paintHandoverStep(step, index);
        index += 1;
        handoverTimer = window.setTimeout(advance, step.ms);
    };
    advance();
}

/** Drops the layer and re-enables the controls. Used when a bfcache restore
 *  brings this page back after a cancelled hand-over. */
function resetHandover() {
    window.clearTimeout(handoverTimer);
    handoverActive = false;
    const layer = $('fp-handover');
    if (layer) {
        layer.hidden = true;
        layer.classList.remove('is-done');
    }
    ['fp-start-flight', 'fp-pause-flight', 'fp-end-flight'].forEach(id => {
        const button = $(id);
        if (!button) return;
        button.removeAttribute('aria-busy');
        button.disabled = false;
    });
    renderSession();
}

function startSession() {
    // A press that lands while the hand-over is running is the same press, not a
    // new flight: ignore it rather than filing a second session.
    if (handoverActive) return false;
    const { result, tooLong } = renderCommand();
    if (!result.ok || tooLong) {
        flash($('fp-copy-feedback'), 'Fix the validation errors first', false);
        return false;
    }
    if (session && !session.endedAt) {
        // A second press on an active session: end it and start the new plan
        // in one go, so a repeated click cannot leave two sessions behind.
        endSession('restarted');
    }
    session = {
        plan: sanitizeDraft(Object.assign({}, plan), airportInfo),
        startedAt: Date.now(),
        paused: false,
        endedAt: null,
    };
    cursor = 0;
    persistSession();
    renderSession();
    renderLive();
    // Hand over to the page built to fly it: the plan is filed and the session
    // is running, so the pilot gets the one-glance view instead of keeping a
    // form open beside it. The overlay sits between the two so a slow
    // navigation reads as work being done, not as a dead button.
    runHandover();
    return true;
}

function pauseSession() {
    if (!session) return;
    session.paused = !session.paused;
    persistSession();
    renderSession();
    renderLive();
}

function endSession(reason) {
    if (!session) return;
    session = null;
    cursor = 0;
    writeJson(SESSION_KEY, null);
    renderSession(null, reason);
    renderLive();
}

/** The active plan: the session's own copy while a session is running, so
 *  edits to the form afterwards do not silently re-route a flight in progress. */
function activePlan() {
    return session && !session.endedAt ? session.plan : plan;
}

/** The plan as the guidance sees it: the active plan, with its waypoint list
 *  filled from the flight's own filed route when the planner has none (the USE
 *  button fills the fields, not a waypoint selection). Without this the route
 *  collapses to the two runway thresholds and the required heading becomes a
 *  direct bearing on the arrival airport instead of the next waypoint. */
function guidancePlan() {
    const p = activePlan();
    const match = session && !session.endedAt ? findAircraftForPlan(session.plan, feed) : null;
    const fixesForRoute = routeFixesFor(p, match ? match.entry : null, { fixIndex });
    if (!fixesForRoute.length) return p;
    return Object.assign({}, p, { fixes: fixesForRoute });
}

function renderSession(snapshot, reason) {
    const stateBox = $('fp-session-state');
    const detailBox = $('fp-session-detail');
    const startBtn = $('fp-start-flight');
    const pauseBtn = $('fp-pause-flight');
    const endBtn = $('fp-end-flight');
    const followLink = $('fp-open-follow');
    const active = !!(session && !session.endedAt);

    if (startBtn) {
        startBtn.textContent = active ? 'RESTART FLIGHT' : 'START FLIGHT';
        startBtn.classList.toggle('fp-button-active', active);
        // A render that lands mid-hand-over must not re-enable the button.
        startBtn.disabled = handoverActive;
    }
    if (followLink) followLink.classList.toggle('fp-button-disabled', !active);
    if (pauseBtn) {
        pauseBtn.textContent = session && session.paused ? 'RESUME' : 'PAUSE';
        pauseBtn.disabled = !active;
    }
    if (endBtn) endBtn.disabled = !active;

    if (!stateBox) return;
    if (!session) {
        stateBox.innerHTML = `<span class="fp-state-chip">${escapeHtml(SESSION_STATES.PRE_FLIGHT)}</span>`;
        if (detailBox) detailBox.textContent = reason === 'restarted'
            ? 'Previous session closed; the new plan is ready to start.'
            : 'No session running. Complete the plan and press Start Flight.';
        return;
    }
    const s = snapshot || liveSnapshot();
    stateBox.innerHTML = `<span class="fp-state-chip fp-state-${s.stateKey}">${escapeHtml(s.state)}</span>`;
    if (detailBox) {
        const started = new Date(session.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        // A flight in progress keeps the plan it started with, on purpose. That
        // means an edit made afterwards changes the form but NOT the map, and
        // silence there reads as "the map lost my route". Say it out loud.
        const edited = sessionDiffersFromPlan();
        detailBox.innerHTML = [
            `Started ${escapeHtml(started)}`,
            s.matchedOn ? `matched on ${escapeHtml(s.matchedOn)}: ${escapeHtml(s.matchedKey)}` : waitingLine(s),
            `leg ${s.legIndex + 1} of ${s.legCount}`,
        ].join(' · ') + (s.match ? '' : waitingHint()) + (edited
            ? '<div class="fp-warning fp-session-drift">The map and live navigation follow the plan this flight started with. Your form edits are not part of it - press RESTART FLIGHT to file them.</div>'
            : '');
    }
}

/** "waiting for \"X\" - not among the N aircraft online": the session is not
 *  broken and it is not blind; it is looking for a callsign that is absent.
 *  Saying so is the difference between that and "no aircraft matched yet". */
function waitingLine(s) {
    const who = waitingFor(s && s.plan, feed);
    const label = who.label ? `waiting for "${escapeHtml(who.label)}"` : 'waiting for the in-game callsign';
    return `${label} - not among the ${who.online} aircraft online`;
}

function waitingHint() {
    return '<div class="fp-warning">The radar feed does have aircraft. If the pilot is flying under a different in-game name, pick that aircraft in LIVE TRAFFIC and press USE, then RESTART FLIGHT.</div>';
}

/** True when the form describes something other than the flight in progress. */
function sessionDiffersFromPlan() {
    if (!session || session.endedAt) return false;
    try {
        return JSON.stringify(sanitizeDraft(plan, airportInfo)) !== JSON.stringify(sanitizeDraft(session.plan, airportInfo));
    } catch (_) {
        return false;
    }
}

/**
 * Everything the session knows right now. `matched` is only ever a real feed
 * entry; `stale` is the feed having gone quiet, which is reported instead of
 * the last position being quietly drawn as if it were current.
 */
function liveSnapshot() {
    const p = guidancePlan();
    const legs = buildLegs(p, { runwayThresholds: RunwayThresholds, fixIndex });
    const match = session ? findAircraftForPlan(session.plan, feed) : null;
    const info = match ? match.entry : null;
    const age = feedAgeSeconds();
    const stale = feedFailed || (age !== null && age > 5);
    const usable = aircraftWorld(info);
    // Read-only: the cursor is advanced by advanceSessionCursor() from the feed
    // cycle alone (see pollFeed), never as a side effect of drawing.
    const legIndex = cursor;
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
    return {
        plan: p,
        legs,
        match,
        info,
        nav,
        legIndex,
        legCount: legs.length,
        state,
        stateKey: String(state).toLowerCase().replace(/[^a-z]+/g, '-'),
        matchedKey: match ? match.key : '',
        matchedOn: match ? match.matchedOn : '',
        stale,
        hasPosition: !!usable,
        feedAge: age,
    };
}

function renderLive() {
    const box = $('fp-nav');
    const routeBox = $('fp-nav-route');
    if (!box) return;
    if (!session) {
        box.innerHTML = `<div class="fp-empty">Start a flight to see live guidance. Nothing is tracked before then.</div>`;
        if (routeBox) routeBox.innerHTML = '';
        renderSession(null);
        renderPilotPhrases(null);
        renderInstruction(null);
        renderScope(null);
        return;
    }
    const s = liveSnapshot();
    const nav = s.nav;
    const rows = [
        // `s.info` is null until an aircraft is really matched - every row that
        // reads it says so rather than reading through it (a TypeError here
        // used to leave the whole navigation panel blank).
        ['In-game callsign', s.match
            ? ((s.info.flightPlan && s.info.flightPlan.callsign) || s.matchedKey)
            : `not matched - waiting for ${waitingFor(s.plan, feed).label || 'a callsign'}`],
        ['Aircraft', (s.info && s.info.aircraftType) || 'unavailable'],
        ['Next waypoint', nav.leg],
        ['Distance to next', fmtNm(nav.distanceNm)],
        ['Current heading', nav.heading === null ? 'unavailable' : `${nav.heading}°`],
        ['Recommended heading', nav.recommendedHeading === null ? 'unavailable' : `${nav.recommendedHeading}°`],
        ['Turn', nav.headingDiff === null ? 'unavailable' : `${nav.turn.text}`],
        ['Current altitude', nav.altitude === null ? 'unavailable' : `${nav.altitude} ft`],
        ['Planned level', nav.plannedLevel || (s.plan.flightLevel || 'not set')],
        ['Level advice', nav.levelAdvice || 'unavailable'],
        ['Ground speed', nav.speed === null ? 'unavailable' : `${nav.speed} kt`],
        ['Time to next waypoint', fmtEta(nav.etaSeconds, nav.etaClock)],
        ['Route progress', `${nav.progress}%`],
        ['Feed', s.stale ? `stale (${s.feedAge === null ? 'no data' : `${s.feedAge.toFixed(0)}s`})` : 'live'],
    ];
    box.innerHTML = rows.map(([label, value]) =>
        `<div class="fp-nav-row"><span class="fp-nav-label">${escapeHtml(label)}</span><span class="fp-nav-value">${escapeHtml(value)}</span></div>`
    ).join('');
    if (routeBox) {
        routeBox.innerHTML = `<div class="fp-nav-route-title">Route</div>` + s.legs.map((leg, index) => {
            const cls = index < s.legIndex ? 'done' : (index === s.legIndex ? 'current' : 'upcoming');
            return `<span class="fp-leg fp-leg-${cls}" title="${escapeHtml(leg.world ? 'coordinates available' : 'no coordinates in this build')}">${escapeHtml(leg.label)}</span>`;
        }).join('<span class="fp-token-arrow">&rarr;</span>');
    }
    renderSession(s);
    renderPilotPhrases(s);
    renderInstruction(s);
    renderScope(s);
}

// ---------------------------------------------------------------------
// Live instruction: heading + level, refreshed from the feed every second
// ---------------------------------------------------------------------
/** What the pilot flying this plan needs to be told right now. Rebuilt only
 *  when the values change, so a COPY press or a text selection is not wiped
 *  by the one-second tick; the clock and feed age are updated separately. */
function renderInstruction(s) {
    const box = $('fp-instruction');
    if (!box) return;
    if (!session || !s) {
        if (box.dataset.signature !== 'pre') {
            box.dataset.signature = 'pre';
            box.innerHTML = '<div class="fp-empty">Start a flight to get the current heading and level to issue. Nothing is derived before then.</div>';
        }
        return;
    }
    const plan = s.plan || activePlan();
    const callsign = s.matchedKey || plan.ingameCallsign || plan.callsign || '';
    const ins = controllerInstruction({ plan, nav: s.nav, callsign });
    // Near the end of the route a level change is asked for, not just flown.
    const request = clearanceRequest({ instruction: ins, onArrivalLeg: onArrivalLeg(s.legIndex, s.legCount) });
    const signature = [ins.text, ins.missing.join(','), request ? request.text : ''].join('|');
    // The clock and the feed age are refreshed on every tick even when the
    // clearance itself has not changed: that is what makes "live" visible, and
    // skipping it left the panel showing a frozen timestamp.
    if (box.dataset.signature === signature) {
        updateInstructionNote(s, ins);
        return;
    }
    box.dataset.signature = signature;
    const heading = ins.heading || 'HEADING UNAVAILABLE - NO LIVE POSITION';
    const altitude = ins.altitude || 'LEVEL NOT FILED';
    box.innerHTML = `
        <div class="fp-instruction-pair">
            <div class="fp-instruction-block">
                <div class="fp-instruction-label">Heading</div>
                <div class="fp-instruction-value">${escapeHtml(heading)}</div>
            </div>
            <div class="fp-instruction-block">
                <div class="fp-instruction-label">Altitude</div>
                <div class="fp-instruction-value">${escapeHtml(altitude)}</div>
            </div>
        </div>
        <div class="fp-instruction-command">
            <code>${escapeHtml(ins.text || 'no instruction can be derived yet')}</code>
            <button type="button" class="fp-mini fp-instruction-copy"${ins.text ? '' : ' disabled'}>COPY</button>
        </div>
        ${request ? `<div class="fp-instruction-request">${escapeHtml(request.text)} · ${request.feetToGo} ft to go - ask the controller before leaving the level</div>` : ''}
        <div id="fp-instruction-note" class="fp-instruction-note"></div>`;
    const copy = box.querySelector('.fp-instruction-copy');
    if (copy) {
        copy.addEventListener('click', async () => {
            const text = (box.querySelector('code') || {}).textContent || '';
            if (!text) return;
            const ok = await copyToClipboard(text);
            flash(copy, ok ? 'COPIED' : 'COPY FAILED', ok);
            setTimeout(() => { copy.textContent = 'COPY'; copy.classList.remove('fp-good', 'fp-bad'); }, 1800);
        });
    }
    updateInstructionNote(s, ins);
}

/** The line under the command: where it is pointed, how far, and how fresh the
 *  numbers are. Updated every second, so the panel never looks frozen. */
function updateInstructionNote(s, ins) {
    const note = $('fp-instruction-note');
    const clock = $('fp-instruction-tick');
    const now = new Date();
    if (clock) clock.textContent = now.toTimeString().slice(0, 8);
    if (!note) return;
    const age = feedAgeSeconds();
    const bits = [];
    if (ins.leg) bits.push(`next ${ins.leg}`);
    if (Number.isFinite(s.nav.distanceNm)) bits.push(`${s.nav.distanceNm.toFixed(1)} NM`);
    if (s.nav.etaClock) bits.push(`ETA ${s.nav.etaClock}`);
    if (Number.isFinite(ins.altitudeFeet)) bits.push(`now ${Math.round(ins.altitudeFeet)} ft`);
    bits.push(age === null ? 'feed: no data' : `feed ${age.toFixed(0)}s old`);
    if (ins.missing.length) bits.push(`missing: ${ins.missing.join(', ')}`);
    note.textContent = bits.join(' · ');
}

function instructionTick() {
    if (session && !session.endedAt) {
        renderInstruction(liveSnapshot());
        return;
    }
    const clock = $('fp-instruction-tick');
    if (clock) clock.textContent = new Date().toTimeString().slice(0, 8);
}

// ---------------------------------------------------------------------
// The plan view: the radar's own map (see src/plannerScope.js).
// ---------------------------------------------------------------------
function initScope() {
    const svg = $('fp-plan-view');
    if (!svg) return null;
    scope = createPlannerScope({
        svg,
        apiBase,
        getRoute: () => plan.fixes || [],
        // A click on a fix in the scope IS a click on the route: add it, or
        // take it out if it is already there. Same rule as the list's buttons.
        onToggleFix: (identifier) => {
            const id = String(identifier || '').toUpperCase();
            const index = (plan.fixes || []).indexOf(id);
            if (index >= 0) removeFix(index);
            else addFix(id);
        },
        // A click on an aircraft loads its filed plan - the same action as the
        // USE button in the traffic list, from the map instead.
        onSelectAircraft: (key) => {
            useFeedPlan(key);
            if (scope) scope.focusAircraft(key);
        },
        onStatus: (message) => {
            const box = $('fp-scope-status');
            if (box) box.textContent = message;
        },
    });
    scope.load();
    return scope;
}

function renderScope(s) {
    if (!scope) return;
    scope.render({
        feed,
        plan: s && s.plan ? s.plan : guidancePlan(),
        session: s ? { cursor: s.legIndex, matchedKey: s.matchedKey } : null,
        selectedKey: s && s.match ? s.match.key : '',
        // The same required heading the instruction card prints, drawn as a
        // small arrow on the aircraft that has to fly it.
        requirement: { heading: s ? s.nav.recommendedHeading : null },
    });
    // Follow the flight once, when it is first matched: after that the pilot's
    // own pan/zoom wins (the FOLLOW A/C button turns it back on).
    if (s && s.match && s.matchedKey && s.matchedKey !== lastFocusKey) {
        lastFocusKey = s.matchedKey;
        scope.focusAircraft(s.matchedKey);
    }
}

function bindScopeControls() {
    const on = (id, handler) => {
        const button = $(id);
        if (button) button.addEventListener('click', handler);
    };
    const toggle = (button, getter, setter) => {
        const next = !getter();
        setter(next);
        button.classList.toggle('is-on', next);
    };
    on('fp-zoom-in', () => scope && scope.zoomBy(1));
    on('fp-zoom-out', () => scope && scope.zoomBy(-1));
    on('fp-fit-route', () => {
        if (!scope) return;
        if (!scope.fitToRoute(guidancePlan())) flash($('fp-scope-status'), 'Nothing to fit yet - pick airports, runways or waypoints', false);
    });
    on('fp-fit-world', () => scope && scope.fitToWorld());
    on('fp-follow', event => {
        if (!scope) return;
        const button = event.currentTarget;
        const next = !scope.getFollowAircraft();
        scope.setFollowAircraft(next);
        button.classList.toggle('is-on', next);
        const s = session && !session.endedAt ? liveSnapshot() : null;
        if (next && s && s.matchedKey) scope.focusAircraft(s.matchedKey);
    });
    on('fp-show-fixes', event => {
        if (!scope) return;
        const button = event.currentTarget;
        const next = !button.classList.contains('is-on');
        scope.setFixesVisible(next);
        button.classList.toggle('is-on', next);
    });
    on('fp-show-charts', event => {
        if (!scope) return;
        const button = event.currentTarget;
        const next = !button.classList.contains('is-on');
        scope.setChartsVisible(next);
        button.classList.toggle('is-on', next);
    });
}

// ---------------------------------------------------------------------
// The pilot's own ready-made phrases (clearance request, readback, ...)
// ---------------------------------------------------------------------
function renderPilotPhrases(s) {
    const box = $('fp-pilot-phrases');
    if (!box) return;
    const depAtis = plan.depIcao ? (function () {
        const entry = getPublishedAtisFor(plan.depIcao);
        return entry ? parsePublishedAtis(entry) : null;
    })() : null;
    const arrAtis = plan.arrIcao ? (function () {
        const entry = getPublishedAtisFor(plan.arrIcao);
        return entry ? parsePublishedAtis(entry) : null;
    })() : null;
    const telemetry = s && s.nav ? s.nav : null;
    const phrases = pilotPhrases({
        plan: Object.assign({ airportInfo }, activePlan()),
        airportInfo,
        depAtis,
        arrAtis,
        squawk: '',
        telemetry,
    });
    const signature = phrases.map(p => p.text).join('|');
    if (box.dataset.signature === signature) return;
    box.dataset.signature = signature;
    box.innerHTML = phrases.map(phrase => `
        <div class="fp-phrase ${phrase.ok ? '' : 'fp-phrase-incomplete'}" data-phrase-id="${escapeHtml(phrase.id)}">
            <div class="fp-phrase-cat">${escapeHtml(phrase.category)}</div>
            <textarea class="fp-phrase-text" rows="1" spellcheck="false">${escapeHtml(phrase.text)}</textarea>
            <div class="fp-phrase-actions">
                <button type="button" class="fp-mini fp-phrase-copy">COPY</button>
                <span class="fp-phrase-missing">${phrase.missing.length ? `missing: ${escapeHtml(phrase.missing.join(', '))}` : 'all values known'}</span>
            </div>
        </div>`).join('');
    growAll();
    box.querySelectorAll('.fp-phrase-copy').forEach(button => {
        button.addEventListener('click', async () => {
            const text = button.closest('.fp-phrase').querySelector('.fp-phrase-text').value.trim();
            if (!text) return;
            const ok = await copyToClipboard(text);
            flash(button, ok ? 'COPIED' : 'COPY FAILED', ok);
            const original = button.dataset.original || 'COPY';
            button.dataset.original = original;
            setTimeout(() => { button.textContent = original; button.classList.remove('fp-good', 'fp-bad'); }, 1800);
        });
    });
}

/** A textarea that grows with its own content, so a long phrase is readable
 *  without a scrollbar and a short one does not take three lines.
 *
 *  The height has to be measured with the box already in the document and with
 *  the font that will actually paint it: measuring once, at the instant the
 *  markup is inserted, was capturing the fallback metric (before the mono face
 *  was applied) and leaving every phrase several lines too tall. growAll()
 *  re-runs it after the fonts settle and whenever the column re-wraps. */
function grow(box) {
    box.style.height = 'auto';
    // scrollHeight covers the padding but not the border; the stylesheet paints
    // these with border-box, so the border would otherwise be clipped away.
    const border = Math.max(0, box.offsetHeight - box.clientHeight);
    box.style.height = `${Math.max(30, box.scrollHeight + border)}px`;
}

function growAll() {
    document.querySelectorAll('#fp-pilot-phrases .fp-phrase-text').forEach(grow);
}

if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
    document.fonts.ready.then(growAll).catch(() => {});
}
window.addEventListener('resize', growAll);

// ---------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------
function planChanged() {
    persistDraft();
    renderSelectedFixes();
    renderFixSearch();
    renderCommand();
    renderSession();
    // The route on the map IS the form: every change here repaints it, so a
    // fix added from the list and one added by clicking the map look the same.
    renderScope(session && !session.endedAt ? liveSnapshot() : null);
    renderPilotPhrases(session && !session.endedAt ? liveSnapshot() : null);
}

function bindEvents() {
    const bindInput = (id, field, after) => {
        const el = $(id);
        if (!el) return;
        el.addEventListener('input', () => {
            setPlanField(plan, field, el.value);
            persistDraft();
            renderCommand();
            if (after) after();
        });
        el.addEventListener('change', () => {
            setPlanField(plan, field, el.value);
            planChanged();
        });
    };

    bindInput('fp-ingame-callsign', 'ingameCallsign');
    bindInput('fp-callsign', 'callsign');
    bindInput('fp-roblox-name', 'robloxName');
    bindInput('fp-aircraft', 'aircraft');
    bindInput('fp-rules', 'flightRules', renderCommand);
    bindInput('fp-airport-mode', 'airportNameMode', renderCommand);
    bindInput('fp-flight-level', 'flightLevel');

    for (const [id, field, other] of [
        ['fp-dep-airport', 'depIcao', 'depRunway'],
        ['fp-arr-airport', 'arrIcao', 'arrRunway'],
    ]) {
        const el = $(id);
        if (!el) continue;
        el.addEventListener('change', () => {
            setPlanField(plan, field, el.value);
            // The old runway belonged to the old airport: it is cleared here,
            // explicitly, rather than left selected and quietly unusable.
            setPlanField(plan, other, '');
            syncRunwaySelects();
            renderAtis();
            planChanged();
        });
    }

    for (const [id, field] of [['fp-dep-runway', 'depRunway'], ['fp-arr-runway', 'arrRunway']]) {
        const el = $(id);
        if (!el) continue;
        el.addEventListener('change', () => { setPlanField(plan, field, el.value); planChanged(); });
    }

    const search = $('fp-fix-search');
    if (search) search.addEventListener('input', renderFixSearch);

    const results = $('fp-fix-results');
    if (results) {
        results.addEventListener('click', event => {
            const button = event.target.closest('[data-fix]');
            if (!button) return;
            addFix(button.dataset.fix);
        });
    }

    const selected = $('fp-fix-selected');
    if (selected) {
        selected.addEventListener('click', event => {
            const item = event.target.closest('[data-index]');
            if (!item) return;
            const index = Number(item.dataset.index);
            if (event.target.closest('[data-remove]')) removeFix(index);
            else if (event.target.closest('[data-move]')) moveFix(index, Number(event.target.closest('[data-move]').dataset.move));
        });
        selected.addEventListener('dragstart', event => {
            const item = event.target.closest('[data-index]');
            if (!item) return;
            dragFixFrom = Number(item.dataset.index);
            item.classList.add('fp-dragging');
        });
        selected.addEventListener('dragover', event => {
            event.preventDefault();
            const item = event.target.closest('[data-index]');
            if (!item || dragFixFrom === null) return;
            item.classList.add('fp-drop-target');
        });
        selected.addEventListener('dragleave', event => {
            const item = event.target.closest('[data-index]');
            if (item) item.classList.remove('fp-drop-target');
        });
        selected.addEventListener('drop', event => {
            const item = event.target.closest('[data-index]');
            if (!item || dragFixFrom === null) return;
            event.preventDefault();
            item.classList.remove('fp-drop-target');
            reorderFix(dragFixFrom, Number(item.dataset.index));
            dragFixFrom = null;
        });
        selected.addEventListener('dragend', () => {
            dragFixFrom = null;
            selected.querySelectorAll('.fp-dragging, .fp-drop-target').forEach(el => el.classList.remove('fp-dragging', 'fp-drop-target'));
        });
    }

    const traffic = $('fp-traffic');
    if (traffic) {
        traffic.addEventListener('click', event => {
            const button = event.target.closest('[data-use]');
            if (!button) return;
            useFeedPlan(button.dataset.use);
        });
    }

    const copyBtn = $('fp-copy-command');
    if (copyBtn) {
        copyBtn.addEventListener('click', async () => {
            const { result, tooLong } = renderCommand();
            if (!result.ok) { flash($('fp-copy-feedback'), 'Not copied: fix the errors first', false); return; }
            if (tooLong) { flash($('fp-copy-feedback'), 'Not copied: command is too long', false); return; }
            const ok = await copyToClipboard(result.command);
            flash($('fp-copy-feedback'), ok
                ? 'Copied - paste it into the ATC24 Discord (nothing was filed by this page)'
                : 'Copy failed - select the command text and copy it manually', ok);
        });
    }

    const startBtn = $('fp-start-flight');
    if (startBtn) startBtn.addEventListener('click', () => startSession());

    // A hand-over queues a navigation on a timer. If the page is hidden before
    // it fires (Back, close, another link) that timer must not survive: on a
    // bfcache restore the overlay would otherwise re-appear over a page the
    // user has already left once. pagehide clears, pageshow resets.
    window.addEventListener('pagehide', () => {
        window.clearTimeout(handoverTimer);
    });
    window.addEventListener('pageshow', (event) => {
        if (!event.persisted) return;
        if (handoverActive) resetHandover();
    });
    const pauseBtn = $('fp-pause-flight');
    if (pauseBtn) pauseBtn.addEventListener('click', pauseSession);
    const endBtn = $('fp-end-flight');
    if (endBtn) endBtn.addEventListener('click', () => endSession());

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && !feedTimer) pollFeed();
    });
    window.addEventListener('pagehide', persistDraft);
}

function addFix(id) {
    const clean = String(id || '').trim().toUpperCase();
    if (!fixIndex.has(clean)) return; // only a real record, ever
    if ((plan.fixes || []).includes(clean)) return; // no accidental duplicates
    if ((plan.fixes || []).length >= FIX_ROUTE_MAX) {
        flash($('fp-copy-feedback'), `Route is at its ${FIX_ROUTE_MAX}-waypoint practical limit`, false);
        return;
    }
    plan.fixes = (plan.fixes || []).concat(clean);
    planChanged();
}

function removeFix(index) {
    const list = (plan.fixes || []).slice();
    if (index < 0 || index >= list.length) return;
    list.splice(index, 1);
    plan.fixes = list;
    planChanged();
}

function moveFix(index, delta) {
    const list = (plan.fixes || []).slice();
    const target = index + delta;
    if (target < 0 || target >= list.length) return;
    const [item] = list.splice(index, 1);
    list.splice(target, 0, item);
    plan.fixes = list;
    planChanged();
}

function reorderFix(from, to) {
    const list = (plan.fixes || []).slice();
    if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to) return;
    const [item] = list.splice(from, 1);
    list.splice(to, 0, item);
    plan.fixes = list;
    planChanged();
}

/** Copies a live aircraft's filed plan into the form. Everything it fills is
 *  a field that aircraft really filed; anything it does not have is left. */
function useFeedPlan(key) {
    const info = feed[key];
    if (!info) return;
    const fp = info.flightPlan || null;
    if (!fp) {
        flash($('fp-copy-feedback'), `${key} has no filed plan in the feed`, false);
        return;
    }
    if (fp.callsign) plan.callsign = String(fp.callsign);
    // The feed's own key is the in-game callsign (24data keys aircraft by it);
    // fp.realcallsign is expected to equal it and is only a cross-check.
    plan.ingameCallsign = key;
    if (fp.robloxName) plan.robloxName = String(fp.robloxName);
    if (fp.aircraft) plan.aircraft = String(fp.aircraft);
    if (fp.flightrules) plan.flightRules = String(fp.flightrules).toUpperCase() === 'VFR' ? 'VFR' : 'IFR';
    const level = parseFlightLevel(fp.flightlevel);
    if (level) plan.flightLevel = level;
    if (fp.departing && airportInfo[String(fp.departing).toUpperCase()]) plan.depIcao = String(fp.departing).toUpperCase();
    if (fp.arriving && airportInfo[String(fp.arriving).toUpperCase()]) plan.arrIcao = String(fp.arriving).toUpperCase();
    plan.depRunway = '';
    plan.arrRunway = '';
    // The route is part of the filed plan too. When it names real waypoints,
    // they become the plan's waypoint list - the same list START FLIGHT hands
    // to the follow view, which is what makes the required heading a heading
    // to a waypoint rather than a direct bearing on the airport. A route that
    // names none ("GPS DIRECT", or a SID this build has no records for) leaves
    // the pilot's own selection alone instead of silently emptying it.
    const filedFixes = filedRouteFixes(fp.route, fixIndex, plan.depIcao, plan.arrIcao);
    if (filedFixes.length) plan.fixes = filedFixes;
    syncFormFromPlan();
    syncRunwaySelects();
    renderAtis();
    planChanged();
    flash($('fp-copy-feedback'), `Filled from ${key}'s filed plan`, true);
}

// ---------------------------------------------------------------------
// Start-up
// ---------------------------------------------------------------------
function init() {
    buildAirportSelects();
    syncFormFromPlan();
    // A session saved by an earlier visit: resumed, cursor and all, so a
    // refresh does not silently drop a flight that is in progress.
    if (session && session.endedAt) session = null;
    if (session) {
        cursor = Number(session.cursor) || 0;
    } else {
        cursor = 0;
    }
    // Form defaults only - a value the pilot can change, never a fabricated
    // flight-plan field. Every other field stays empty until it is chosen.
    if (!plan.flightRules) plan.flightRules = 'IFR';
    if (!plan.airportNameMode) plan.airportNameMode = 'full';
    syncFormFromPlan();
    renderFixSearch();
    renderSelectedFixes();
    renderCommand();
    renderSession(null);
    renderLive();
    bindEvents();
    initScope();
    bindScopeControls();
    renderPilotPhrases(null);
    renderAtis();
    pollAtis();
    pollFeed();
    // The panel is a one-second readout, not a snapshot taken at start: the
    // clock ticks even between feed cycles so "live" is visible as such.
    setInterval(instructionTick, 1000);
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
