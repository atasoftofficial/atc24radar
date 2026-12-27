/**
 * ATASOFT ATC24 Radar - the v6.1.8 additions to the scope (src/radarExtras.js)
 *
 * Five things that all read from the live scope rather than re-fetching it:
 *
 *   • Live status tiles  - aircraft, ATC positions and open status records,
 *                          each one a button that opens a small table.
 *   • Live traffic       - the Aircraft panel: urgency ranking, filters kept in
 *                          the URL, stable rows and an empty/stale state.
 *   • Most Tracked Aircraft - the callsigns other controllers are watching,
 *                          with a live viewer count; a callsign click selects
 *                          the aircraft on the map. The panel closes and the
 *                          choice is remembered.
 *   • Replay             - search a callsign, pick a recorded flight, and
 *                          scrub/play it like the live scope.
 *   • Recorder           - while this tab is open, posts compact position
 *                          samples so the replay archive has something to play.
 *
 * It talks to main.js only through window.ATC24RadarBridge, so a change in the
 * radar's internals cannot break it and it cannot break the radar.
 */

import { createReplayPlayer, formatReplayClock, formatReplayStamp } from './replay.js?v=804894396';
import { startReplayScope, stopReplayScope } from './replayScope.js?v=804894396';
import { initV101Tools, rememberV101Replay } from './v101Panel.js?v=804894396';
import AcftTypeMap from './data/AcftTypeMap.js?v=804894396';
import GroundOffsets from './data/GroundOffsets.js?v=804894396';
import AirportInfo from './data/AirportInfo.js?v=804894396';
import RunwayThresholds from './data/RunwayThresholds.js?v=804894396';
import { createRunwayQueue, missingRunwayData } from './runwayQueue.js?v=804894396';
import {
    ALTITUDE_BANDS,
    FLIGHT_KINDS,
    applyTrafficFilters,
    buildTrafficRows,
    filterTraffic,
    formatAltitude,
    formatDistance,
    formatHeading,
    formatRoute,
    formatSpeed,
    formatTrailAge,
    hasTrafficFilters,
    parseTrafficFilters,
    trafficFilterNotice,
} from './trafficList.js?v=804894396';

const TYPE_CODES = new Map(Object.entries(AcftTypeMap));

// One queue engine per browser tab. It remembers each aircraft's runway so a
// later poll cannot make the runway jump; the wind comes from main.js's
// existing field resolver through the read-only bridge above.
const runwayQueue = createRunwayQueue({
    airportInfo: AirportInfo,
    thresholds: RunwayThresholds,
    airports: GroundOffsets,
});
let liveThresholdSignature = '';

// main.js publishes calibration overrides after its own setup. Merge them at
// most once per change; the queue then uses the same threshold that the scope
// and the approach lines draw.
function syncLiveRunwayThresholds() {
    if (typeof window === 'undefined' || typeof window.__atasoftRunwayThresholds !== 'function') return;
    const live = window.__atasoftRunwayThresholds() || {};
    const signature = JSON.stringify(live);
    if (signature === liveThresholdSignature) return;
    liveThresholdSignature = signature;
    const merged = { ...RunwayThresholds };
    for (const [key, value] of Object.entries(live)) {
        if (value && typeof value === 'object') merged[key] = { ...(merged[key] || {}), ...value };
    }
    runwayQueue.refresh(merged);
}

function typeCodeFor(...values) {
    for (const value of values) {
        const raw = String(value || '').trim();
        if (TYPE_CODES.has(raw)) return TYPE_CODES.get(raw);
        if (/^[A-Z0-9]{2,5}$/.test(raw.toUpperCase())) return raw.toUpperCase();
    }
    return '';
}

const TRACKED_POLL_MS = 6000;
const TRACKED_HEARTBEAT_MS = 18000;
const STATUS_POLL_MS = 20000;
const CONTROLLERS_POLL_MS = 30000;
// ATASOFT replay: the server records one snapshot per second from data.php.
// This browser recorder is now only a low-rate safety net, so a field of open
// tabs no longer sends the same aircraft every second. The archive dedupes.
const RECORD_MS = 10000;
// One tab per browser does the recording; the lease lets a closed tab hand
// over to another open tab within a few seconds.
const RECORDER_LEASE_MS = 4000;
const RECORDER_STORAGE_KEY = 'atasoft_replay_recorder';
// The filed route/rules/level are static for a flight. Sending the full route
// on all 3,600 samples an hour would dominate the permanent archive, so they
// go out when they change and once a minute as a checkpoint. The archive
// reads the newest non-empty row for the flight.
const PLAN_CHECKPOINT_TICKS = 6; // one 10 s fallback sample per minute
const planSendState = new Map();
const RECORDER_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const state = {
    feed: null,
    ranking: [],
    watching: 0,
    status: null,
    controllers: null,
    selected: '',
    trackedClosed: false,
    statsClosed: false,
    openTable: '',
    replay: null,
    replayEdit: null,
    lastRecordAt: 0,
    recording: false,
    // ATASOFT v7.0.5: the live Aircraft panel. The list is reconciled against
    // these nodes instead of rebuilding the panel on every feed, so focus,
    // scroll and the entry/exit animations survive a one-second update.
    trafficFilters: null,
    trafficLastFeedAt: 0,
    trafficNodes: new Map(),
    trafficOrder: '',
    trafficHasRendered: false,
    trafficRenderQueued: false,
};

const el = (id) => document.getElementById(id);

function bridge() {
    return window.ATC24RadarBridge || null;
}

function csrf() {
    return String(window.ATASOFT_CSRF || (window.ATASOFT_SESSION && window.ATASOFT_SESSION.csrf) || '');
}

function apiBase() {
    return String(window.ATASOFT_API_BASE || '');
}

/** A guest can open a shared replay link, but not browse or record. */
function hasAccount() {
    const session = window.ATASOFT_SESSION;
    return Boolean(session && !session.guest);
}

function aircraftMap() {
    if (state.feed && typeof state.feed === 'object') return state.feed;
    const b = bridge();
    if (b && typeof b.getAircraft === 'function') return b.getAircraft() || {};
    return {};
}

function aircraftRows() {
    const map = aircraftMap();
    const rows = [];
    for (const [id, info] of Object.entries(map || {})) {
        if (!info || typeof info !== 'object') continue;
        const fp = info.flightPlan && typeof info.flightPlan === 'object' ? info.flightPlan : null;
        // playerName is rendered as HTML in the live panel; the archive stores
        // plain text so searching by pilot is predictable.
        const player = String((fp && fp.robloxName) || info.playerName || '')
            .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
        rows.push({
            id,
            callsign: String(info.callsign || id || '').trim(),
            // ATASOFT v7.0.3: the callsign ATC filed, when this aircraft has a
            // plan. Replay shows this instead of the game's display name.
            fplCallsign: String((fp && fp.callsign) || '').trim(),
            type: String((fp && fp.aircraft) || info.aircraftType || info.type || '').trim(),
            typeCode: typeCodeFor(fp && fp.aircraft, info.aircraftType, info.type),
            altitude: Number(info.altitude || 0),
            groundSpeed: Number(info.groundSpeed || info.speed || 0),
            heading: Number(info.heading || 0),
            ground: Boolean(info.isOnGround || info.isTaxiing),
            x: Number(info.position && info.position.x),
            y: Number(info.position && info.position.y),
            player,
            dep: String((fp && fp.departing) || '').trim().toUpperCase(),
            arr: String((fp && fp.arriving) || '').trim().toUpperCase(),
            fpl: Boolean(fp),
            status: String(info.flightStatus || '').trim(),
            wind: String(info.wind || '').trim(),
            emergency: Boolean(info.isEmergencyOccuring),
            // ATASOFT v7.0.4: the rest of the filed plan and both speed
            // figures, so the replay panel can draw the same flight-plan and
            // instrument blocks as the live radar.
            route: String((fp && fp.route) || '').trim(),
            rules: String((fp && fp.flightrules) || '').trim(),
            level: String((fp && fp.flightlevel) || '').trim(),
            speed: Number(info.speed || 0),
            fpm: Number(info.fpm || 0),
        });
    }
    rows.sort((a, b) => a.callsign.localeCompare(b.callsign));
    return rows;
}

function selectedCallsign() {
    const b = bridge();
    if (b && typeof b.getSelectedId === 'function') {
        const id = b.getSelectedId();
        if (id) return String(id);
    }
    return state.selected;
}

function selectAircraft(callsign) {
    const b = bridge();
    if (!b || typeof b.select !== 'function') return false;
    return b.select(callsign) !== false;
}

function escapeHtml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function fplBadge(filed) {
    return `<span class="replay-fpl ${filed ? 'is-filed' : 'is-none'}">${filed ? 'FPL FILED' : 'NO FPL'}</span>`;
}

/** What replay should call this flight: controller edit, then filed plan callsign. */
function replayLabel(flight) {
    return String((flight && flight.edited_callsign) || (flight && flight.fpl_callsign) || (flight && flight.callsign) || '').trim();
}

/** Runway / edit chips shown in every replay flight list. */
function replayRunwayBadges(row) {
    if (!row) return '';
    const bits = [];
    if (row.dep_runway) {
        bits.push(`<span class="replay-rwy" title="Automatic departure runway record">DEP ${escapeHtml(row.dep_airport || '')} ${escapeHtml(row.dep_runway)}</span>`);
    }
    if (row.arr_runway) {
        bits.push(`<span class="replay-rwy is-arr" title="Automatic arrival runway record">ARR ${escapeHtml(row.arr_airport || '')} ${escapeHtml(row.arr_runway)}</span>`);
    }
    if (row.altitude_offset) {
        bits.push(`<span class="replay-rwy is-edit" title="Controller altitude correction">ALT ${Number(row.altitude_offset) > 0 ? '+' : ''}${Number(row.altitude_offset)} ft</span>`);
    }
    return bits.join('');
}

function replayLocalTz() {
    try {
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (zone) return zone;
    } catch (_) { /* fall through to the fixed local offset */ }
    const offset = -new Date().getTimezoneOffset();
    const sign = offset >= 0 ? '+' : '-';
    const abs = Math.abs(offset);
    return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

function replayTzLabel(tz) {
    try {
        const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, timeZoneName: 'shortOffset' }).formatToParts(new Date());
        const off = parts.find((part) => part.type === 'timeZoneName');
        return `${tz}${off ? ' (' + off.value + ')' : ''}`;
    } catch (_) { return tz; }
}

/** Local-time stamp for the global replay list (timezone is always explicit). */
function replayLocalStamp(ts, tz) {
    const value = Number(ts) || 0;
    if (!value) return '';
    try {
        return new Intl.DateTimeFormat('en-GB', {
            timeZone: tz || replayLocalTz(), day: '2-digit', month: 'short',
            hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
        }).format(new Date(value * 1000));
    } catch (_) { return formatReplayStamp(value); }
}

function ensureReplayV10Style() {
    if (document.getElementById('replay-v10-css')) return;
    const link = document.createElement('link');
    link.id = 'replay-v10-css';
    link.rel = 'stylesheet';
    link.href = `${apiBase()}/public/replay-v10.css?v=804894396`;
    document.head.appendChild(link);
}

function bindReplayFlightList(list) {
    list.querySelectorAll('.replay-flight').forEach((button) => {
        button.addEventListener('click', () => {
            if (button.classList.contains('replay-flight-recent')) {
                loadReplay(button.dataset.callsign);
                return;
            }
            playFlight(button.dataset.callsign, Number(button.dataset.from), Number(button.dataset.to));
        });
    });
    list.querySelectorAll('.replay-share').forEach((button) => {
        button.addEventListener('click', () => {
            shareFlight(button.dataset.shareCall, Number(button.dataset.shareFrom), Number(button.dataset.shareTo), 0);
        });
    });
}

/** The game's callsign stays the archive key used by links and "Locate live". */
function replayLiveCallsign(flight) {
    return String((flight && flight.callsign) || '').trim();
}

function sameCallsign(a, b) {
    return String(a || '').trim().toUpperCase() === String(b || '').trim().toUpperCase();
}

function replayLinkUrl(callsign, from, to, seek) {
    const url = new URL('/replay.php', window.location.origin);
    url.searchParams.set('call', String(callsign || '').trim().toUpperCase());
    if (Number(from) > 0) url.searchParams.set('from', String(Math.round(Number(from))));
    if (Number(to) > 0) url.searchParams.set('to', String(Math.round(Number(to))));
    if (Number(seek) > 0) url.searchParams.set('t', String(Math.round(Number(seek))));
    return url.toString();
}

async function copyToClipboard(value) {
    const text = String(value || '');
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch (_) { /* the fallback below covers an insecure context */ }
    try {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand('copy');
        area.remove();
        return ok;
    } catch (_) {
        return false;
    }
}

async function shareFlight(callsign, from, to, seek) {
    const link = replayLinkUrl(callsign, from, to, seek);
    const copied = await copyToClipboard(link);
    announce(copied ? `Replay link copied: ${link}` : `Replay link: ${link}`);
}

function replayLinkParams() {
    if (!window.ATASOFT_REPLAY_PAGE) return null;
    let params;
    try {
        params = new URLSearchParams(window.location.search || '');
    } catch (_) {
        return null;
    }
    const call = String(params.get('call') || '').trim().toUpperCase();
    if (!call) return null;
    return {
        call,
        from: Number(params.get('from')) || 0,
        to: Number(params.get('to')) || 0,
        t: Math.max(0, Number(params.get('t')) || 0),
    };
}

function minutesAgo(ts) {
    const value = Number(ts);
    if (!Number.isFinite(value) || value <= 0) return '—';
    const delta = Math.max(0, Math.round((Date.now() / 1000) - value));
    if (delta < 60) return `${Math.max(1, delta)}s ago`;
    if (delta < 3600) return `${Math.round(delta / 60)}m ago`;
    return `${Math.round(delta / 3600)}h ago`;
}

/* -------------------------------------------------------------------------
 * Live status tiles
 * ---------------------------------------------------------------------- */

/**
 * The toolbar wraps to two rows at narrow widths and the compact setting
 * changes its height, so the tiles and the tracked panel are placed under the
 * bar's real bottom edge instead of a guessed offset.
 */
function placeUnderTopBar() {
    const bar = document.getElementById('top-bar');
    if (!bar) return;
    const barBottom = Math.round(bar.getBoundingClientRect().bottom);
    // The logo has no plate: it floats directly under the toolbar, and the
    // toolbar itself keeps its original position.
    const logo = el('top-logo');
    let logoBottom = 0;
    if (logo) {
        logo.style.top = `${barBottom + 8}px`;
        logoBottom = logo.getBoundingClientRect().bottom;
    }
    const nodes = [el('scope-stats'), el('tracked-panel')];
    // On narrow screens the tiles start below the logo instead of beside it.
    const top = window.innerWidth <= 900
        ? Math.round(Math.max(barBottom + 10, logoBottom + 10))
        : barBottom + 10;
    nodes.forEach((node) => { if (node) node.style.top = `${top}px`; });
}

function ensureStatsShell() {
    const host = el('scope-stats');
    if (!host || host.dataset.ready === '1') return host;
    host.dataset.ready = '1';
    host.innerHTML = `
        <div class="scope-stats-track" role="group" aria-label="Live radar figures">
            <button type="button" class="scope-stat" data-table="aircraft" title="Aircraft in the live feed - click for the list">
                <span class="scope-stat-value" data-stat="aircraft">—</span>
                <span class="scope-stat-label">Aircraft</span>
            </button>
            <button type="button" class="scope-stat" data-table="atc" title="Online ATCs - click for the list">
                <span class="scope-stat-value" data-stat="atc">—</span>
                <span class="scope-stat-label">Online ATCs</span>
            </button>
            <button type="button" class="scope-stat" data-table="issues" title="Open maintenance and incidents - click for the list">
                <span class="scope-stat-value" data-stat="issues">—</span>
                <span class="scope-stat-label">Issues</span>
            </button>
            <button type="button" class="scope-stats-collapse" title="Hide these tiles" aria-label="Hide live figures">×</button>
        </div>
        <button type="button" class="scope-stats-open" title="Show live figures" aria-label="Show live figures">▣</button>
        <div class="scope-stats-panel" id="scope-stats-panel" role="dialog" aria-label="Live figure details"></div>
    `;
    host.querySelectorAll('[data-table]').forEach((button) => {
        button.addEventListener('click', () => openTable(button.dataset.table));
    });
    host.querySelector('.scope-stats-collapse').addEventListener('click', () => setStatsClosed(true));
    host.querySelector('.scope-stats-open').addEventListener('click', () => setStatsClosed(false));
    try {
        state.statsClosed = window.localStorage.getItem('atasoft_scope_stats_closed') === '1';
    } catch (_) { /* storage unavailable */ }
    setStatsClosed(state.statsClosed, true);
    placeUnderTopBar();
    if (state.topBarPlaced !== true) {
        state.topBarPlaced = true;
        window.addEventListener('resize', placeUnderTopBar);
        window.setInterval(placeUnderTopBar, 2000);
    }
    return host;
}

function setStatsClosed(closed, silent) {
    state.statsClosed = Boolean(closed);
    const host = el('scope-stats');
    if (host) host.classList.toggle('is-collapsed', state.statsClosed);
    if (!silent) {
        try { window.localStorage.setItem('atasoft_scope_stats_closed', state.statsClosed ? '1' : '0'); } catch (_) { /* ignore */ }
    }
    if (state.statsClosed) closeTable();
}

function setStat(name, value) {
    const node = document.querySelector(`#scope-stats [data-stat="${name}"]`);
    if (node) node.textContent = value === null || value === undefined ? '—' : String(value);
}

function closeTable() {
    state.openTable = '';
    document.body.classList.remove('traffic-panel-open');
    state.trafficNodes.clear();
    state.trafficOrder = '';
    state.trafficHasRendered = false;
    const panel = el('scope-stats-panel');
    if (panel) {
        panel.classList.remove('is-open');
        panel.innerHTML = '';
        delete panel.dataset.trafficShell;
    }
    document.querySelectorAll('#scope-stats [data-table]').forEach((button) => button.classList.remove('is-active'));
}

function openTable(kind) {
    const panel = el('scope-stats-panel');
    if (!panel) return;
    if (state.openTable === kind && panel.classList.contains('is-open')) {
        closeTable();
        return;
    }
    state.openTable = kind;
    panel.classList.add('is-open');
    document.body.classList.toggle('traffic-panel-open', kind === 'aircraft');
    document.querySelectorAll('#scope-stats [data-table]').forEach((button) => {
        button.classList.toggle('is-active', button.dataset.table === kind);
    });
    renderTable(kind);
}

function renderTable(kind) {
    const panel = el('scope-stats-panel');
    if (!panel || state.openTable !== kind) return;
    if (kind === 'aircraft') {
        renderTrafficPanel();
        return;
    }
    // The other two tables rebuild their own small body. Release the traffic
    // row cache so a later Aircraft open starts from a clean shell.
    document.body.classList.remove('traffic-panel-open');
    state.trafficNodes.clear();
    state.trafficOrder = '';
    state.trafficHasRendered = false;

    let title = '';
    let body = '';

    if (kind === 'atc') {
        const list = activeControllers();
        title = `Online ATCs · ${list.length}`;
        body = list.length
            ? `<div class="scope-table-wrap"><table class="scope-table">
                 <thead><tr><th>Controller</th><th>Position</th><th>Field</th></tr></thead>
                 <tbody>${list.slice(0, 80).map((item) => `
                   <tr><td>${escapeHtml(item.holder || '—')}</td><td>${escapeHtml(item.position || '—')}</td><td>${escapeHtml(item.airport || '—')}</td></tr>`).join('')}</tbody>
               </table></div>`
            : '<p class="scope-table-empty">No ATC position is claimed on the network right now.</p>';
    } else {
        const data = state.status || {};
        const open = Array.isArray(data.open) ? data.open : [];
        title = `Service status · ${open.length} open`;
        body = `
            <p class="scope-table-lead">
                <span class="scope-status-dot scope-status-${escapeHtml((data.summary && data.summary.tone) || 'ok')}"></span>
                ${escapeHtml((data.summary && data.summary.label) || 'Status unavailable')}
            </p>
            ${open.length
                ? `<ul class="scope-issue-list">${open.map((issue) => `
                    <li>
                      <a href="${escapeHtml(issue.url || '/status')}" target="_blank" rel="noopener">
                        <span class="scope-issue-type">${escapeHtml(issue.type_label || 'Incident')}</span>
                        <strong>${escapeHtml(issue.title || 'Status record')}</strong>
                        <small>${escapeHtml(issue.state_label || 'Ongoing')} · started ${escapeHtml(formatReplayStamp(issue.started_at))}</small>
                        <code>${escapeHtml(issue.id || '')}</code>
                      </a>
                    </li>`).join('')}</ul>`
                : '<p class="scope-table-empty">No maintenance or incident is open. The full history is on the status page.</p>'}
            <a class="scope-table-link" href="/status" target="_blank" rel="noopener">Open the status page ↗</a>`;
    }

    panel.innerHTML = `
        <div class="scope-stats-panel-head">
            <span>${escapeHtml(title)}</span>
            <button type="button" class="scope-stats-panel-close" aria-label="Close this table">×</button>
        </div>
        ${body}
    `;
    panel.querySelector('.scope-stats-panel-close').addEventListener('click', closeTable);
    panel.querySelectorAll('[data-select]').forEach((row) => {
        const go = () => selectAircraft(row.dataset.select);
        row.addEventListener('click', go);
        const button = row.querySelector('.scope-callsign');
        if (button) button.addEventListener('click', (event) => { event.stopPropagation(); go(); });
    });
}

async function refreshStatus() {
    try {
        const response = await fetch(`${apiBase()}/api-status`, { credentials: 'same-origin', cache: 'no-store' });
        if (!response.ok) return;
        const data = await response.json();
        if (!data || !data.ok) return;
        state.status = data;
        setStat('issues', data.open_count ?? 0);
        if (state.openTable === 'issues') renderTable('issues');
    } catch (_) {
        setStat('issues', null);
    }
}

/**
 * The controllers feed lists every position the network knows about - staffed,
 * unstaffed and queued - so its length is not an online count. A position only
 * counts while a real holder is sitting in it.
 */
function activeControllers() {
    const list = Array.isArray(state.controllers) ? state.controllers : [];
    return list.filter((item) => {
        if (!item || typeof item !== 'object') return false;
        const holder = String(item.holder == null ? '' : item.holder).trim();
        const airport = String(item.airport == null ? '' : item.airport).trim();
        if (!holder || !airport) return false;
        const state = String(item.state == null ? '' : item.state).trim().toLowerCase();
        if (state === 'offline' || state === 'closed') return false;
        return !/^(offline|closed|vacant|unstaffed)$/i.test(holder);
    });
}

async function refreshControllers() {
    try {
        const response = await fetch(`${apiBase()}/controllers`, { credentials: 'same-origin', cache: 'no-store' });
        if (!response.ok) return;
        const data = await response.json();
        if (!Array.isArray(data)) return;
        state.controllers = data;
        setStat('atc', activeControllers().length);
        if (state.openTable === 'atc') renderTable('atc');
    } catch (_) {
        setStat('atc', null);
    }
}

function refreshAircraftStats() {
    const rows = aircraftRows();
    setStat('aircraft', rows.length ? rows.filter((row) => !row.ground).length : 0);
    if (state.openTable === 'aircraft' && !document.hidden) scheduleTrafficPanelUpdate();
}

/* -------------------------------------------------------------------------
 * Live traffic - the Aircraft panel
 * ---------------------------------------------------------------------- */

function currentTrafficStation() {
    try {
        if (typeof window.__atasoftMainAirportValue === 'function') {
            const value = String(window.__atasoftMainAirportValue() || '').trim().toUpperCase();
            if (value) return value;
        }
    } catch (_) { /* fall back to the selector below */ }
    const select = el('airport-dropdown');
    return String((select && select.value) || '').trim().toUpperCase();
}

function trafficStationPoint(station) {
    const entry = station ? GroundOffsets[String(station).toUpperCase()] : null;
    return entry ? { x: Number(entry.x), y: Number(entry.y) } : null;
}

function activeTrafficFilters() {
    if (!state.trafficFilters) {
        state.trafficFilters = parseTrafficFilters(window.location.search || '');
    }
    return state.trafficFilters;
}

function filterCount(filters) {
    return [filters.q, filters.airport, filters.altitude, filters.kind].filter(Boolean).length;
}

function persistTrafficFilters(filters) {
    try {
        const url = new URL(window.location.href);
        applyTrafficFilters(url.searchParams, filters);
        const next = `${url.pathname}${url.search}${url.hash}`;
        const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        if (next !== current) window.history.replaceState(window.history.state, '', next);
    } catch (_) { /* a blocked history API must not stop the list */ }
}

function setTrafficFilter(key, value) {
    const next = { ...activeTrafficFilters() };
    next[key] = String(value == null ? '' : value);
    state.trafficFilters = next;
    persistTrafficFilters(next);
    renderTrafficPanel();
}

function resetTrafficFilters() {
    state.trafficFilters = { q: '', airport: '', altitude: '', kind: '' };
    persistTrafficFilters(state.trafficFilters);
    syncTrafficControlValues();
    renderTrafficPanel();
}

function scheduleTrafficPanelUpdate() {
    if (state.trafficRenderQueued) return;
    state.trafficRenderQueued = true;
    const run = () => {
        state.trafficRenderQueued = false;
        if (state.openTable !== 'aircraft' || document.hidden) return;
        renderTrafficPanel();
    };
    if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(run);
    else window.setTimeout(run, 80);
}

function trafficAirportOptions(rows, filters) {
    const station = currentTrafficStation();
    const set = new Set();
    for (const row of rows) {
        if (row.dep) set.add(row.dep);
        if (row.arr) set.add(row.arr);
    }
    if (station) set.add(station);
    if (filters.airport) set.add(filters.airport);
    return [...set].sort((a, b) => {
        if (a === station && b !== station) return -1;
        if (b === station && a !== station) return 1;
        return a.localeCompare(b);
    });
}

function fillTrafficAirportOptions(panel, rows, filters) {
    const select = panel.querySelector('[data-traffic-control="airport"]');
    if (!select) return;
    const airports = trafficAirportOptions(rows, filters);
    const signature = `${airports.join('|')}#${filters.airport}`;
    if (select.dataset.signature !== signature) {
        select.dataset.signature = signature;
        select.innerHTML = '<option value="">All airports</option>'
            + airports.map((code) => `<option value="${escapeHtml(code)}">${escapeHtml(code)}</option>`).join('');
    }
    if (select.value !== (filters.airport || '')) select.value = filters.airport || '';
}

function syncTrafficControlValues() {
    const panel = el('scope-stats-panel');
    if (!panel || state.openTable !== 'aircraft') return;
    const filters = activeTrafficFilters();
    const q = panel.querySelector('[data-traffic-control="q"]');
    if (q && document.activeElement !== q && q.value !== filters.q) q.value = filters.q;
    const altitude = panel.querySelector('[data-traffic-control="altitude"]');
    if (altitude && altitude.value !== filters.altitude) altitude.value = filters.altitude;
    const kind = panel.querySelector('[data-traffic-control="kind"]');
    if (kind && kind.value !== filters.kind) kind.value = filters.kind;
}

function ensureTrafficShell(panel) {
    if (panel.dataset.trafficShell === '1' && panel.querySelector('[data-traffic-list]')) return;
    panel.dataset.trafficShell = '1';
    state.trafficNodes.clear();
    state.trafficOrder = '';
    state.trafficHasRendered = false;
    const filters = activeTrafficFilters();
    panel.innerHTML = `
        <div class="scope-stats-panel-head">
            <h2 class="traffic-title" data-traffic-title>Live traffic</h2>
            <button type="button" class="scope-stats-panel-close" aria-label="Close live traffic">×</button>
        </div>
        <div class="traffic-panel">
            <div class="traffic-filters" role="search" aria-label="Filter live traffic">
                <label class="traffic-filter traffic-search">
                    <span>Callsign</span>
                    <input type="search" data-traffic-control="q" value="${escapeHtml(filters.q)}" placeholder="Search callsign…" autocomplete="off" spellcheck="false" maxlength="24">
                </label>
                <label class="traffic-filter">
                    <span>Airport</span>
                    <select data-traffic-control="airport"><option value="">All airports</option></select>
                </label>
                <label class="traffic-filter">
                    <span>Level</span>
                    <select data-traffic-control="altitude">
                        ${ALTITUDE_BANDS.map((band) => `<option value="${escapeHtml(band.id)}"${band.id === filters.altitude ? ' selected' : ''}>${escapeHtml(band.label)}</option>`).join('')}
                    </select>
                </label>
                <label class="traffic-filter">
                    <span>Type</span>
                    <select data-traffic-control="kind">
                        ${FLIGHT_KINDS.map((kind) => `<option value="${escapeHtml(kind.id)}"${kind.id === filters.kind ? ' selected' : ''}>${escapeHtml(kind.label)}</option>`).join('')}
                    </select>
                </label>
            </div>
            <div class="traffic-livebar">
                <span data-traffic-count role="status" aria-live="polite">Waiting for the live feed…</span>
                <span class="traffic-live" data-traffic-live>WAITING</span>
            </div>
            <p class="traffic-delay" data-traffic-delay hidden></p>
            <ul class="traffic-list" data-traffic-list aria-label="Live traffic, most urgent first"></ul>
            <div class="traffic-empty" data-traffic-empty></div>
            <p class="traffic-note">Ranked by emergency, conflict, approach and descent, then distance. Runway queue is local; a 3 NM / 1,000 ft spacing gap is marked. Uses the radar's existing feed; this panel sends no extra requests.</p>
        </div>
    `;
    panel.querySelector('.scope-stats-panel-close').addEventListener('click', closeTable);
    const search = panel.querySelector('[data-traffic-control="q"]');
    let searchTimer = 0;
    search.addEventListener('input', () => {
        window.clearTimeout(searchTimer);
        searchTimer = window.setTimeout(() => setTrafficFilter('q', search.value), 140);
    });
    panel.querySelectorAll('select[data-traffic-control]').forEach((select) => {
        select.addEventListener('change', () => setTrafficFilter(select.dataset.trafficControl, select.value));
    });
    const empty = panel.querySelector('[data-traffic-empty]');
    empty.addEventListener('click', (event) => {
        if (event.target.closest('[data-traffic-reset]')) resetTrafficFilters();
    });
    const list = panel.querySelector('[data-traffic-list]');
    list.addEventListener('click', (event) => {
        const card = event.target.closest('.traffic-card');
        if (!card || !card.dataset.select) return;
        selectAircraft(card.dataset.select);
    });
    list.addEventListener('keydown', (event) => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        const cards = [...list.querySelectorAll('.traffic-card:not([tabindex="-1"])')];
        if (!cards.length) return;
        const at = cards.indexOf(document.activeElement);
        let next = at;
        if (event.key === 'ArrowDown') next = at < 0 ? 0 : (at + 1) % cards.length;
        else if (event.key === 'ArrowUp') next = at < 0 ? cards.length - 1 : (at - 1 + cards.length) % cards.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = cards.length - 1;
        event.preventDefault();
        cards[next].focus();
    });
    panel.dataset.trafficShell = '1';
}

function trafficStateText(row) {
    const priority = row.priority;
    if (priority.key === 'conflict' && Number.isFinite(priority.seconds)) {
        return `CONFLICT · CPA ${priority.seconds}s`;
    }
    return priority.label;
}

function trafficAriaLabel(row) {
    const bits = [row.callsign];
    if (row.type) bits.push(row.type);
    bits.push(row.priority.key === 'conflict' && Number.isFinite(row.priority.seconds)
        ? `closest approach in ${row.priority.seconds} seconds`
        : row.priority.label.toLowerCase());
    bits.push(row.flightType === 'ARR' ? 'arrival'
        : row.flightType === 'DEP' ? 'departure'
            : row.flightType === 'OVER' ? 'overflight' : 'flight type not filed');
    bits.push(formatRoute(row));
    if (row.rwy && row.runwaySeq) {
        bits.push(`runway ${row.rwy}, number ${row.runwaySeq} of ${row.runwayTotal}`);
    }
    if (row.runwayConflict) bits.push(`runway spacing warning: ${row.runwayConflictReason}`);
    bits.push(`altitude ${row.ground ? 'on ground' : formatAltitude(row)}`);
    bits.push(`speed ${formatSpeed(row)} knots`);
    bits.push(`heading ${formatHeading(row)}`);
    bits.push(`distance ${formatDistance(row)}`);
    bits.push(`trail age ${formatTrailAge(row.trailAgeSec)}`);
    return bits.join(', ');
}

function setNodeText(node, selector, value) {
    const field = node.querySelector(selector);
    if (field && field.textContent !== String(value)) field.textContent = String(value);
}

function createTrafficNode(row) {
    const node = document.createElement('li');
    node.className = 'traffic-item';
    node.dataset.trafficId = row.id;
    node.innerHTML = `
        <button type="button" class="traffic-card" data-select="${escapeHtml(row.id)}">
            <span class="traffic-card-top">
                <span class="traffic-identity">
                    <strong class="traffic-callsign" data-traffic-callsign></strong>
                    <span class="traffic-type" data-traffic-type></span>
                </span>
                <span class="traffic-state" data-traffic-state>
                    <span aria-hidden="true" data-traffic-state-icon></span>
                    <span data-traffic-state-label></span>
                </span>
            </span>
            <span class="traffic-route-line">
                <span class="traffic-kind" data-traffic-kind></span>
                <span class="traffic-route" data-traffic-route></span>
                <span class="traffic-runway" data-traffic-runway hidden></span>
            </span>
            <span class="traffic-metrics">
                <span class="traffic-metric"><small>ALT</small><b data-traffic-alt></b></span>
                <span class="traffic-metric"><small>GS</small><b data-traffic-speed></b></span>
                <span class="traffic-metric"><small>HDG</small><b data-traffic-heading></b></span>
                <span class="traffic-metric"><small>DIST</small><b data-traffic-distance></b></span>
                <span class="traffic-metric"><small>TRL</small><b data-traffic-trail></b></span>
            </span>
        </button>
    `;
    return node;
}

function updateTrafficNode(node, row, selected) {
    const button = node.querySelector('.traffic-card');
    button.dataset.select = row.id;
    button.setAttribute('aria-label', trafficAriaLabel(row));
    button.setAttribute('aria-current', selected ? 'true' : 'false');
    node.classList.toggle('is-selected', selected);
    node.classList.toggle('is-ground', row.ground);
    node.classList.toggle('is-emergency', row.emergency);
    setNodeText(node, '[data-traffic-callsign]', row.callsign || row.id);
    setNodeText(node, '[data-traffic-type]', row.type || '—');
    const stateEl = node.querySelector('[data-traffic-state]');
    if (stateEl) {
        stateEl.className = `traffic-state is-${row.priority.tone}`;
        stateEl.title = row.priority.detail || '';
    }
    setNodeText(node, '[data-traffic-state-icon]', row.priority.icon || '');
    setNodeText(node, '[data-traffic-state-label]', trafficStateText(row));
    const kind = node.querySelector('[data-traffic-kind]');
    if (kind) {
        kind.textContent = row.flightType || '—';
        kind.className = `traffic-kind is-${row.flightType ? row.flightType.toLowerCase() : 'unknown'}`;
        kind.title = row.flightType === 'ARR' ? 'Arrival'
            : row.flightType === 'DEP' ? 'Departure'
                : row.flightType === 'OVER' ? 'Overflight' : 'Flight type not filed';
    }
    setNodeText(node, '[data-traffic-route]', formatRoute(row));
    const runway = node.querySelector('[data-traffic-runway]');
    if (runway) {
        const hasRunway = !!(row.rwy && row.runwaySeq);
        runway.hidden = !hasRunway;
        runway.classList.toggle('is-conflict', !!row.runwayConflict);
        runway.textContent = hasRunway
            ? `RWY ${row.rwy} · #${row.runwaySeq}/${row.runwayTotal}${row.runwayConflict ? ' ⚠' : ''}`
            : '';
        runway.title = row.runwayConflict
            ? (row.runwayConflictReason || 'Runway spacing warning')
            : (hasRunway ? `Runway queue #${row.runwaySeq} of ${row.runwayTotal} at ${row.runwayAirport || row.arr}` : '');
    }
    node.classList.toggle('is-runway-conflict', !!row.runwayConflict);
    setNodeText(node, '[data-traffic-alt]', row.ground ? 'GND' : formatAltitude(row));
    setNodeText(node, '[data-traffic-speed]', formatSpeed(row));
    setNodeText(node, '[data-traffic-heading]', formatHeading(row));
    setNodeText(node, '[data-traffic-distance]', formatDistance(row));
    setNodeText(node, '[data-traffic-trail]', formatTrailAge(row.trailAgeSec));
    const alt = node.querySelector('[data-traffic-alt]');
    if (alt) alt.title = row.ground ? 'On the ground' : 'Altitude';
    const dist = node.querySelector('[data-traffic-distance]');
    if (dist) dist.title = 'Distance to the selected field';
    const trail = node.querySelector('[data-traffic-trail]');
    if (trail) trail.title = 'Approximate age of the oldest server trail point (about 3 s per point)';
}

function beginTrafficLeave(node, id) {
    if (node._leaving) return;
    const button = node.querySelector('.traffic-card');
    // Never hide an element that still holds focus: the browser blocks
    // aria-hidden in that case and a keyboard user loses their place. Move to
    // the next card (or the search field) before the row fades out.
    if (button && node.contains(document.activeElement)) {
        const list = node.parentNode;
        const cards = list ? [...list.querySelectorAll('.traffic-card:not([tabindex="-1"])')] : [];
        const at = cards.indexOf(button);
        const next = cards[at + 1] || cards[at - 1]
            || (list && list.closest('.scope-stats-panel')?.querySelector('[data-traffic-control="q"]'));
        if (next) next.focus({ preventScroll: true });
        else if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    }
    node._leaving = true;
    node.classList.add('is-leaving');
    node.setAttribute('aria-hidden', 'true');
    if (button) button.tabIndex = -1;
    window.clearTimeout(node._leaveTimer);
    node._leaveTimer = window.setTimeout(() => {
        node.remove();
        if (state.trafficNodes.get(id) === node) state.trafficNodes.delete(id);
    }, 320);
}

function cancelTrafficLeave(node) {
    if (!node._leaving) return;
    node._leaving = false;
    window.clearTimeout(node._leaveTimer);
    node.classList.remove('is-leaving');
    node.removeAttribute('aria-hidden');
    const button = node.querySelector('.traffic-card');
    if (button) button.tabIndex = 0;
}

function reorderTrafficNodes(list, rows) {
    const active = rows.map((row) => state.trafficNodes.get(row.id)).filter(Boolean);
    const reduceMotion = typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // FLIP: remember where each settled row was, reorder, then run the visual
    // difference off with a transform. The rows keep their identity and the
    // list settles smoothly instead of swapping places between two frames.
    const before = new Map();
    if (!reduceMotion) {
        for (const node of active) {
            if (!node.classList.contains('is-entering')) before.set(node, node.getBoundingClientRect().top);
        }
    }

    let cursor = list.firstChild;
    for (const node of active) {
        while (cursor && cursor !== node && cursor._leaving) cursor = cursor.nextSibling;
        if (cursor !== node) list.insertBefore(node, cursor || null);
        cursor = node.nextSibling;
    }
    for (const node of state.trafficNodes.values()) {
        if (node._leaving && node.parentNode === list) list.appendChild(node);
    }

    if (!before.size) return;
    const moved = [];
    for (const [node, top] of before) {
        const delta = top - node.getBoundingClientRect().top;
        if (Math.abs(delta) < 0.5) continue;
        node.style.transition = 'none';
        node.style.transform = `translateY(${delta}px)`;
        moved.push(node);
    }
    if (!moved.length) return;
    void list.offsetHeight; // commit the start position before the transition
    for (const node of moved) {
        node.style.transition = '';
        node.style.transform = '';
    }
}

function renderTrafficRows(panel, rows, total, filters) {
    const list = panel.querySelector('[data-traffic-list]');
    const empty = panel.querySelector('[data-traffic-empty]');
    if (!list || !empty) return;
    const selected = selectedCallsign();
    const active = new Set(rows.map((row) => row.id));

    for (const row of rows) {
        let node = state.trafficNodes.get(row.id);
        if (!node) {
            node = createTrafficNode(row);
            state.trafficNodes.set(row.id, node);
            list.appendChild(node);
            if (state.trafficHasRendered) {
                node.classList.add('is-entering');
                window.requestAnimationFrame(() => window.requestAnimationFrame(() => node.classList.remove('is-entering')));
            }
        } else {
            cancelTrafficLeave(node);
        }
        updateTrafficNode(node, row, selected === row.id);
    }

    for (const [id, node] of state.trafficNodes) {
        if (!active.has(id)) beginTrafficLeave(node, id);
    }

    const order = rows.map((row) => row.id).join('|');
    if (order !== state.trafficOrder) {
        state.trafficOrder = order;
        reorderTrafficNodes(list, rows);
    }
    state.trafficHasRendered = true;

    const filterActive = filterCount(filters) > 0;
    const hasFeed = state.trafficLastFeedAt > 0;
    const notice = rows.length ? '' : trafficFilterNotice(filters, currentTrafficStation());
    const signature = `${total}|${rows.length}|${filterActive}|${hasFeed ? 1 : 0}|${notice}`;
    if (empty.dataset.signature !== signature) {
        empty.dataset.signature = signature;
        if (!total && !hasFeed) {
            empty.innerHTML = `
                <span class="traffic-empty-icon" aria-hidden="true">◎</span>
                <strong>Waiting for the live feed</strong>
                <span>The panel will fill automatically with the first radar snapshot. It stays in place rather than going blank.</span>
            `;
        } else if (!total) {
            empty.innerHTML = `
                <span class="traffic-empty-icon" aria-hidden="true">◎</span>
                <strong>No aircraft in the live feed</strong>
                <span>The list will fill automatically when the radar receives traffic. The last update time stays visible above.</span>
            `;
        } else if (!rows.length) {
            empty.innerHTML = `
                <span class="traffic-empty-icon" aria-hidden="true">⌕</span>
                <strong>No aircraft match these filters</strong>
                <span>${notice ? escapeHtml(notice) : 'Try another callsign, airport or level.'}</span>
                <button type="button" class="traffic-reset" data-traffic-reset>Clear filters</button>
            `;
        } else {
            empty.innerHTML = '';
        }
    }
    empty.hidden = rows.length > 0;
}

function updateTrafficClock() {
    if (state.openTable !== 'aircraft' || document.hidden) return;
    const panel = el('scope-stats-panel');
    if (!panel) return;
    const live = panel.querySelector('[data-traffic-live]');
    if (!live) return;
    const last = state.trafficLastFeedAt;
    const age = last ? Math.max(0, Math.floor((Date.now() - last) / 1000)) : null;
    const stamp = last ? `${new Date(last).toISOString().slice(11, 19)}Z` : '—';
    const delayed = age === null || age > 15;
    live.textContent = age === null
        ? 'WAITING'
        : `${delayed ? 'DELAYED' : 'LIVE'} · ${stamp}`;
    live.classList.toggle('is-delayed', delayed);
    live.title = last
        ? `Last radar update ${new Date(last).toLocaleTimeString()} (${age}s ago)`
        : 'No radar snapshot has arrived yet';
    const note = panel.querySelector('[data-traffic-delay]');
    if (note) {
        note.hidden = !delayed;
        note.textContent = age === null
            ? 'Waiting for the first live update. The panel stays in place rather than going blank.'
            : `Live feed delayed. Last update ${age}s ago — showing the last received snapshot.`;
    }
}

function renderTrafficPanel() {
    if (state.openTable !== 'aircraft') return;
    const panel = el('scope-stats-panel');
    if (!panel) return;
    ensureTrafficShell(panel);
    syncLiveRunwayThresholds();
    const filters = activeTrafficFilters();
    const station = filters.airport || currentTrafficStation();
    const all = buildTrafficRows(aircraftMap(), {
        station,
        stationPoint: trafficStationPoint(station),
    });
    // Runway assignment and the airport queue are computed once per snapshot.
    // They read the same rows the list already built, so this adds no request
    // and no server work. Wind is cached per airport for this render.
    const windCache = new Map();
    const queue = runwayQueue.update(all, {
        windFor: (icao) => {
            const key = String(icao || '').toUpperCase();
            if (!windCache.has(key)) {
                const b = bridge();
                windCache.set(key, b && typeof b.getAirportWind === 'function'
                    ? b.getAirportWind(key) : null);
            }
            return windCache.get(key);
        },
    });
    for (const row of all) {
        const assignment = queue.byId.get(row.id);
        if (assignment) Object.assign(row, assignment);
    }
    const runwayGaps = missingRunwayData(runwayQueue.data);
    const note = panel.querySelector('.traffic-note');
    if (note) {
        note.title = runwayGaps.length
            ? `Runway data gaps: ${runwayGaps.map(issue => `${issue.icao}${issue.runway ? `-${issue.runway}` : ''} (${issue.reason})`).join(', ')}`
            : '';
    }
    if (!state.trafficLastFeedAt && all.length) state.trafficLastFeedAt = Date.now();
    const filtered = filterTraffic(all, filters);
    fillTrafficAirportOptions(panel, all, filters);
    syncTrafficControlValues();

    const airborne = all.filter((row) => !row.ground).length;
    const title = panel.querySelector('[data-traffic-title]');
    if (title) title.textContent = all.length ? `Live traffic · ${all.length}` : 'Live traffic';
    panel.setAttribute('aria-label', `Live traffic, ${all.length} aircraft`);
    const count = panel.querySelector('[data-traffic-count]');
    if (count) {
        const summary = filtered.length === all.length
            ? `${all.length} aircraft · ${airborne} airborne`
            : `Showing ${filtered.length} of ${all.length} · ${airborne} airborne`;
        if (count.textContent !== summary) count.textContent = summary;
    }
    renderTrafficRows(panel, filtered, all.length, filters);
    updateTrafficClock();
}

/* -------------------------------------------------------------------------
 * Most Tracked Aircraft
 * ---------------------------------------------------------------------- */

function ensureTrackedShell() {
    const panel = el('tracked-panel');
    if (!panel || panel.dataset.ready === '1') return panel;
    panel.dataset.ready = '1';
    panel.innerHTML = `
        <div class="tracked-head">
            <div>
                <p class="tracked-kicker">Live on the network</p>
                <h2>Most Tracked Aircraft</h2>
            </div>
            <button type="button" class="tracked-close" aria-label="Close Most Tracked Aircraft">×</button>
        </div>
        <p class="tracked-summary"><span data-tracked-total>0</span> controllers watching right now</p>
        <ol class="tracked-list" data-tracked-list></ol>
        <p class="tracked-note">A callsign opens the aircraft on the map. Counts are the distinct signed-in controllers watching it in the last 90 seconds.</p>
    `;
    panel.querySelector('.tracked-close').addEventListener('click', () => setTrackedClosed(true));
    try {
        state.trackedClosed = window.localStorage.getItem('atasoft_tracked_closed') === '1';
    } catch (_) { /* storage unavailable */ }
    setTrackedClosed(state.trackedClosed, true);
    return panel;
}

function setTrackedClosed(closed, silent) {
    state.trackedClosed = Boolean(closed);
    const panel = el('tracked-panel');
    const button = el('tracked-button');
    if (panel) panel.classList.toggle('is-closed', state.trackedClosed);
    if (button) button.classList.toggle('is-active', !state.trackedClosed);
    if (!silent) {
        try { window.localStorage.setItem('atasoft_tracked_closed', state.trackedClosed ? '1' : '0'); } catch (_) { /* ignore */ }
    }
}

function renderTracked() {
    const panel = ensureTrackedShell();
    if (!panel) return;
    const list = panel.querySelector('[data-tracked-list]');
    const total = panel.querySelector('[data-tracked-total]');
    if (total) total.textContent = String(state.watching || 0);
    if (!list) return;

    const live = new Map(aircraftRows().map((row) => [row.id.toUpperCase(), row]));
    if (!state.ranking.length) {
        list.innerHTML = '<li class="tracked-empty">No aircraft is being tracked yet. Select an aircraft and it appears here for everyone.</li>';
        return;
    }
    list.innerHTML = state.ranking.map((entry, index) => {
        const callsign = String(entry.callsign || '');
        const info = live.get(callsign.toUpperCase());
        const detail = info
            ? `${escapeHtml(info.type || 'Aircraft')} · ${info.ground ? 'GND' : Math.round(info.altitude).toLocaleString() + ' ft'}`
            : 'Not currently on the scope';
        return `
            <li class="tracked-row${info ? '' : ' is-offline'}">
                <button type="button" class="tracked-select" data-callsign="${escapeHtml(callsign)}">
                    <span class="tracked-rank">${index + 1}</span>
                    <span class="tracked-body">
                        <span class="tracked-callsign">${escapeHtml(callsign)}</span>
                        <span class="tracked-detail">${detail}</span>
                    </span>
                    <span class="tracked-viewers" title="${Number(entry.viewers) || 0} controllers watching">
                        <span class="tracked-eye" aria-hidden="true">◉</span>
                        <strong>${Number(entry.viewers) || 0}</strong>
                        <small>watching</small>
                    </span>
                </button>
            </li>`;
    }).join('');

    list.querySelectorAll('.tracked-select').forEach((button) => {
        button.addEventListener('click', () => {
            const callsign = button.dataset.callsign;
            if (!selectAircraft(callsign)) {
                announce(`${callsign} is not on the live scope right now.`);
                return;
            }
            state.selected = callsign;
            heartbeat(callsign);
        });
    });
}

async function refreshTracked(heartbeatOnly) {
    try {
        const response = await fetch(`${apiBase()}/api-track`, { credentials: 'same-origin', cache: 'no-store' });
        if (!response.ok) return;
        const data = await response.json();
        if (!data || !data.ok) return;
        state.ranking = Array.isArray(data.ranking) ? data.ranking : [];
        state.watching = Number(data.watching || 0);
        if (!heartbeatOnly) renderTracked();
        else {
            const total = document.querySelector('[data-tracked-total]');
            if (total) total.textContent = String(state.watching || 0);
        }
    } catch (_) { /* the next poll retries */ }
}

async function heartbeat(callsign) {
    const name = String(callsign || '').trim();
    if (!name || !csrf()) return;
    try {
        await fetch(`${apiBase()}/api-track`, {
            method: 'POST',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json', 'X-ATASOFT-CSRF': csrf() },
            body: JSON.stringify({ callsign: name, replace: true }),
        });
        refreshTracked(true);
    } catch (_) { /* presence is best effort */ }
}

function announce(message) {
    try {
        window.dispatchEvent(new CustomEvent('atasoft:notify', {
            detail: {
                eyebrow: 'REPLAY & TRACKING',
                icon: '◉',
                title: 'ATC24 Radar',
                detail: message,
                kind: 'follow',
                ttlMs: 8000,
            },
        }));
    } catch (_) { /* the card is an extra */ }
}

/* -------------------------------------------------------------------------
 * Replay
 * ---------------------------------------------------------------------- */

function ensureReplayShell() {
    const overlay = el('replay-overlay');
    if (!overlay || overlay.dataset.ready === '1') return overlay;
    overlay.dataset.ready = '1';
    ensureReplayV10Style();
    overlay.innerHTML = `
        <button type="button" class="replay-close close-svg" aria-label="Close replay">
            <svg viewBox="0 0 40 40" aria-hidden="true">
                <circle cx="20" cy="20" r="18" fill="#fd5754"></circle>
                <line x1="13" y1="13" x2="27" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round"></line>
                <line x1="27" y1="13" x2="13" y2="27" stroke="#80060d" stroke-width="3" stroke-linecap="round"></line>
            </svg>
        </button>
        <div class="replay-shell" role="dialog" aria-modal="true" aria-labelledby="replay-title">
            <header class="replay-head">
                <div>
                    <p class="replay-kicker">Flight archive · permanent record</p>
                    <h2 id="replay-title">Replay</h2>
                    <p class="replay-sub">Search a callsign, pilot, airport or aircraft type, then play the recorded flight on the live map from takeoff to landing.</p>
                </div>
                <form class="replay-search" autocomplete="off">
                    <input type="search" name="callsign" placeholder="Callsign, pilot, airport or aircraft" maxlength="32" aria-label="Search the replay archive">
                    <button type="submit">Search</button>
                </form>
            </header>
            <div class="replay-columns">
                <div class="replay-results">
                    <div class="replay-results-head">
                        <span data-replay-count>No flight loaded</span>
                        <button type="button" class="replay-recent">Recent</button>
                    </div>
                    <div class="replay-global" data-replay-global>
                        <div class="replay-global-title"><span>GLOBAL REPLAY</span><span class="replay-tz" data-replay-tz></span></div>
                        <div class="replay-global-row">
                            <label>DATE <input type="date" data-global-date aria-label="Replay local date"></label>
                            <label>HOUR <select data-global-hour aria-label="Start hour"></select></label>
                            <label>MIN <select data-global-minute aria-label="Start minute"><option value="0">00</option><option value="15">15</option><option value="30">30</option><option value="45">45</option></select></label>
                            <label>WINDOW <select data-global-window aria-label="Replay window"><option value="60">1 H</option><option value="180">3 H</option><option value="360" selected>6 H</option><option value="720">12 H</option><option value="1440">24 H</option></select></label>
                            <button type="button" class="replay-global-load" data-global-load>Load</button>
                        </div>
                        <p class="replay-global-meta" data-global-meta>Local date, start hour and window. Maximum 24 hours; recordings older than 24 hours are deleted automatically. Ground traffic is included.</p>
                    </div>
                    <form class="replay-edit" data-replay-edit hidden autocomplete="off">
                        <span class="replay-edit-title" data-edit-title>EDIT FLIGHT</span>
                        <input type="text" data-edit-callsign placeholder="Callsign" maxlength="16" aria-label="Edited callsign">
                        <input type="number" data-edit-altitude step="100" placeholder="Alt Δ ft" aria-label="Altitude correction in feet">
                        <button type="submit" class="replay-edit-save">Save</button>
                        <button type="button" class="replay-edit-clear" data-edit-clear>Clear</button>
                        <span class="replay-edit-status" data-edit-status aria-live="polite"></span>
                    </form>
                    <ul class="replay-flights" data-replay-flights>
                        <li class="replay-placeholder">Recorded flights appear here. The archive grows while radar clients are open.</li>
                    </ul>
                </div>
                <div class="replay-stage">
                    <div data-replay-player></div>
                </div>
            </div>
        </div>
    `;

    overlay.querySelector('.replay-close').addEventListener('click', closeReplay);
    overlay.querySelector('.replay-recent').addEventListener('click', () => loadReplay(''));
    overlay.querySelector('.replay-search').addEventListener('submit', (event) => {
        event.preventDefault();
        const input = overlay.querySelector('.replay-search input');
        loadReplay(String(input.value || '').trim());
    });
    // ATASOFT v10.0.0: global replay controls (date / hour / minute / window / timezone).
    const hourSelect = overlay.querySelector('[data-global-hour]');
    if (hourSelect) {
        hourSelect.innerHTML = Array.from({ length: 24 }, (_, h) => `<option value="${h}">${String(h).padStart(2, '0')}</option>`).join('');
    }
    const now = new Date();
    const dateInput = overlay.querySelector('[data-global-date]');
    if (dateInput && !dateInput.value) {
        dateInput.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    }
    if (hourSelect) hourSelect.value = String(now.getHours());
    const tzBadge = overlay.querySelector('[data-replay-tz]');
    if (tzBadge) tzBadge.textContent = replayTzLabel(replayLocalTz());
    const globalLoad = overlay.querySelector('[data-global-load]');
    if (globalLoad) globalLoad.addEventListener('click', () => loadGlobalReplay());
    const editForm = overlay.querySelector('[data-replay-edit]');
    if (editForm) {
        editForm.addEventListener('submit', (event) => {
            event.preventDefault();
            submitReplayEdit(false);
        });
        const clearBtn = editForm.querySelector('[data-edit-clear]');
        if (clearBtn) clearBtn.addEventListener('click', () => submitReplayEdit(true));
    }
    state.replay = createReplayPlayer(overlay.querySelector('[data-replay-player]'), {
        onLocate(callsign) {
            if (selectAircraft(callsign)) {
                closeReplay();
                heartbeat(callsign);
            } else {
                announce(`${callsign} is no longer on the live scope.`);
            }
        },
    });
    return overlay;
}

/** ATASOFT v10.0.0: global replay — flights in one capped window of a local day. */
async function loadGlobalReplay() {
    const overlay = ensureReplayShell();
    if (!overlay) return;
    const list = overlay.querySelector('[data-replay-flights]');
    const count = overlay.querySelector('[data-replay-count]');
    const meta = overlay.querySelector('[data-global-meta]');
    const tz = replayLocalTz();
    const date = overlay.querySelector('[data-global-date]').value;
    const hour = Number(overlay.querySelector('[data-global-hour]').value) || 0;
    const minute = Number(overlay.querySelector('[data-global-minute]').value) || 0;
    const win = Number(overlay.querySelector('[data-global-window]').value) || 60;
    list.innerHTML = '<li class="replay-placeholder">Loading the global replay window…</li>';
    try {
        const params = new URLSearchParams({ global: '1', date, hour: String(hour), minute: String(minute), window: String(win), tz });
        const response = await fetch(`${apiBase()}/api-replay?${params.toString()}`, { credentials: 'same-origin', cache: 'no-store' });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data || !data.ok) throw new Error((data && data.error) || String(response.status));
        const flights = Array.isArray(data.flights) ? data.flights : [];
        const tzOut = data.timezone || tz;
        const offset = Number(data.tz_offset_minutes) || 0;
        if (meta) {
            meta.textContent = `${data.window_start_local} → ${data.window_end_local} (UTC${offset >= 0 ? '+' : ''}${offset} min) · max 24 h · old recordings are deleted after 24 h · ground traffic included`;
        }
        count.textContent = `${flights.length} flight${flights.length === 1 ? '' : 's'} · ${tzOut} · ${data.window_start_local || ''}`;
        if (!flights.length) {
            list.innerHTML = '<li class="replay-placeholder">No recorded flights in this window. The archive keeps the last 24 hours automatically.</li>';
            return;
        }
        list.innerHTML = flights.map((flight) => {
            const label = replayLabel(flight);
            const live = replayLiveCallsign(flight);
            const edited = flight.edited_callsign ? ` · edited from ${escapeHtml(live)}` : '';
            return `
                <li class="replay-flight-row">
                    <button type="button" class="replay-flight replay-flight-global" data-callsign="${escapeHtml(live)}" data-from="${Number(flight.from) || 0}" data-to="${Number(flight.to) || 0}">
                        <span class="replay-flight-main">
                            <strong>${escapeHtml(label)}</strong>
                            <small>${escapeHtml(replayLocalStamp(flight.from, tzOut))} → ${escapeHtml(replayLocalStamp(flight.to, tzOut))}${edited}</small>
                            <span class="replay-rwy-row">${replayRunwayBadges(flight)}${Number(flight.ground) ? '<span class="replay-rwy is-ground">GND</span>' : ''}</span>
                        </span>
                        <span class="replay-flight-meta">
                            <b>${escapeHtml(formatReplayClock(flight.duration || 0))}</b>
                            <small>${Number(flight.samples) || 0} samples${flight.aircraft ? ' · ' + escapeHtml(flight.aircraft) : ''}</small>
                            ${fplBadge(Number(flight.fpl) === 1)}
                        </span>
                    </button>
                    <button type="button" class="replay-share" data-share-call="${escapeHtml(label)}" data-share-from="${Number(flight.from) || 0}" data-share-to="${Number(flight.to) || 0}" title="Copy a link to this flight">Share</button>
                </li>`;
        }).join('');
        bindReplayFlightList(list);
    } catch (error) {
        count.textContent = 'Global replay could not be loaded';
        const message = error && error.message === 'auth_required'
            ? 'Sign in to browse global replay.'
            : 'The global replay window did not answer. Try again shortly.';
        list.innerHTML = `<li class="replay-placeholder">${escapeHtml(message)}</li>`;
    }
}

/** Show the callsign / altitude correction form for the flight on the scope. */
function showReplayEdit(flight) {
    const overlay = ensureReplayShell();
    const form = overlay && overlay.querySelector('[data-replay-edit]');
    if (!form) return;
    if (!flight || !flight.callsign || !flight.from || !flight.to) {
        form.hidden = true;
        state.replayEdit = null;
        return;
    }
    state.replayEdit = { callsign: flight.callsign, from: Number(flight.from), to: Number(flight.to) };
    form.hidden = false;
    const title = form.querySelector('[data-edit-title]');
    if (title) title.textContent = `EDIT ${flight.callsign}`;
    form.querySelector('[data-edit-callsign]').value = (flight.edit && flight.edit.edited_callsign) || '';
    form.querySelector('[data-edit-altitude]').value = Number(flight.altitude_offset) ? String(flight.altitude_offset) : '';
    const status = form.querySelector('[data-edit-status]');
    if (status) status.textContent = flight.edit ? `saved${flight.edit.note ? ' · ' + flight.edit.note : ''}` : '';
}

async function submitReplayEdit(clear) {
    const overlay = ensureReplayShell();
    const form = overlay && overlay.querySelector('[data-replay-edit]');
    const current = state.replayEdit;
    if (!form || !current) return;
    const status = form.querySelector('[data-edit-status]');
    if (!csrf()) {
        if (status) status.textContent = 'Sign in to edit a recording.';
        return;
    }
    const payload = {
        action: 'edit',
        callsign: current.callsign,
        from: current.from,
        to: current.to,
        edited_callsign: clear ? '' : String(form.querySelector('[data-edit-callsign]').value || '').trim().toUpperCase(),
        altitude_offset: clear ? 0 : Math.round(Number(form.querySelector('[data-edit-altitude]').value) || 0),
    };
    if (status) status.textContent = 'Saving…';
    try {
        const response = await fetch(`${apiBase()}/api-replay`, {
            method: 'POST', credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', 'X-ATASOFT-CSRF': csrf() },
            body: JSON.stringify(payload),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data || !data.ok) {
            if (status) status.textContent = (data && data.error) ? `Edit failed: ${data.error}` : 'Edit failed.';
            return;
        }
        await playFlight(current.callsign, current.from, current.to);
    } catch (_) {
        if (status) status.textContent = 'Edit failed. Try again.';
    }
}

async function playLinkedFlight(link) {
    const overlay = ensureReplayShell();
    if (!overlay || !link) return;
    const choices = Array.from(overlay.querySelectorAll('.replay-flight:not(.replay-flight-recent)'));
    if (!choices.length) {
        // A shared link may name the filed callsign while the list carries the
        // in-game archive key. The archive resolves either, so ask it directly.
        await playFlight(link.call, link.from, link.to, link.t);
        return;
    }
    let chosen = choices.find((button) => Number(button.dataset.from) === link.from && Number(button.dataset.to) === link.to);
    if (!chosen && link.from > 0) {
        chosen = choices.find((button) => Number(button.dataset.from) <= (link.to || link.from) && Number(button.dataset.to) >= link.from);
        if (!chosen) {
            // The shared second belongs to a session the result list did not
            // carry (the limit is per search); fetch it by callsign instead.
            await playFlight(link.call, link.from, link.to, link.t);
            return;
        }
    }
    chosen = chosen || choices[0];
    await playFlight(chosen.dataset.callsign, Number(chosen.dataset.from), Number(chosen.dataset.to), link.t);
}

function openReplay() {
    const overlay = ensureReplayShell();
    if (!overlay) return;
    overlay.classList.add('show');
    const input = overlay.querySelector('.replay-search input');
    if (!input) return;
    const link = replayLinkParams();
    if (link) {
        input.value = link.call;
    } else {
        const selected = selectedCallsign();
        if (selected && !input.value) input.value = selected;
    }
    window.setTimeout(() => input.focus(), 40);
    if (link && !overlay.dataset.loaded) {
        overlay.dataset.loaded = '1';
        // ATASOFT: a shared /replay.php?call=... link opens that aircraft's
        // recording and starts at the shared second. The single-flight and
        // traffic reads are public, so a guest needs no account; only the
        // archive browser behind the search box still requires one.
        if (!hasAccount()) {
            playFlight(link.call, link.from, link.to, link.t);
        } else {
            loadReplay(link.call).then(() => playLinkedFlight(link));
        }
    } else if (!overlay.dataset.loaded) {
        overlay.dataset.loaded = '1';
        if (!hasAccount()) {
            const list = overlay.querySelector('[data-replay-flights]');
            const count = overlay.querySelector('[data-replay-count]');
            if (list) list.innerHTML = '<li class="replay-placeholder">A shared replay link opens without an account. Sign in to search the whole archive.</li>';
            if (count) count.textContent = 'Shared replay';
            return;
        }
        const selected = selectedCallsign();
        loadReplay(selected || '');
    }
}

function closeReplay() {
    const overlay = el('replay-overlay');
    if (overlay) overlay.classList.remove('show');
}

async function loadReplay(query) {
    const overlay = ensureReplayShell();
    if (!overlay) return;
    const list = overlay.querySelector('[data-replay-flights]');
    const count = overlay.querySelector('[data-replay-count]');
    list.innerHTML = '<li class="replay-placeholder">Searching the archive…</li>';
    try {
        const url = query ? `${apiBase()}/api-replay?q=${encodeURIComponent(query)}` : `${apiBase()}/api-replay?recent=1`;
        const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
        if (!response.ok) throw new Error(String(response.status));
        const data = await response.json();
        if (!data || !data.ok) throw new Error('bad_response');
        const flights = Array.isArray(data.flights) ? data.flights : [];
        const recent = Array.isArray(data.recent) ? data.recent : [];
        if (query && flights.length) {
            count.textContent = `${flights.length} recorded flight${flights.length === 1 ? '' : 's'} for ${escapeHtml(data.query || query)}`;
            list.innerHTML = flights.map((flight) => {
                const label = replayLabel(flight);
                const live = replayLiveCallsign(flight);
                const liveNote = live && !sameCallsign(live, label) ? ` · in-game ${escapeHtml(live)}` : '';
                return `
                <li class="replay-flight-row">
                    <button type="button" class="replay-flight" data-callsign="${escapeHtml(live)}" data-from="${Number(flight.from) || 0}" data-to="${Number(flight.to) || 0}">
                        <span class="replay-flight-main">
                            <strong>${escapeHtml(label)}</strong>
                            <small>${escapeHtml(formatReplayStamp(flight.from))} → ${escapeHtml(formatReplayStamp(flight.to))}${liveNote}</small>
                            <span class="replay-rwy-row">${replayRunwayBadges(flight)}</span>
                        </span>
                        <span class="replay-flight-meta">
                            <b>${escapeHtml(formatReplayClock(flight.duration || 0))}</b>
                            <small>${Number(flight.samples) || 0} samples${flight.aircraft ? ' · ' + escapeHtml(flight.aircraft) : ''}</small>
                            ${fplBadge(Number(flight.fpl) === 1)}
                        </span>
                    </button>
                    <button type="button" class="replay-share" data-share-call="${escapeHtml(label)}" data-share-from="${Number(flight.from) || 0}" data-share-to="${Number(flight.to) || 0}" title="Copy a link to this flight using its filed callsign">Share</button>
                </li>`;
            }).join('');
        } else if (recent.length) {
            count.textContent = query
                ? `No flight matched ${escapeHtml(data.query || query)} — recently recorded callsigns below`
                : 'Recently recorded callsigns';
            list.innerHTML = recent.map((row) => {
                const label = replayLabel(row);
                const live = replayLiveCallsign(row);
                const liveNote = live && !sameCallsign(live, label) ? ` · in-game ${escapeHtml(live)}` : '';
                return `
                <li class="replay-flight-row">
                    <button type="button" class="replay-flight replay-flight-recent" data-callsign="${escapeHtml(live)}">
                        <span class="replay-flight-main">
                            <strong>${escapeHtml(label)}</strong>
                            <small>last sample ${escapeHtml(minutesAgo(row.last_ts))}${liveNote}</small>
                            <span class="replay-rwy-row">${replayRunwayBadges(row)}</span>
                        </span>
                        <span class="replay-flight-meta">
                            <b>Search</b>
                            <small>${Number(row.samples) || 0} samples recorded</small>
                            ${fplBadge(Number(row.fpl) === 1)}
                        </span>
                    </button>
                    <button type="button" class="replay-share" data-share-call="${escapeHtml(label)}" title="Copy a link to this callsign using its filed callsign">Share</button>
                </li>`;
            }).join('');
        } else {
            count.textContent = query ? `No recorded flight for ${escapeHtml(data.query || query)}` : 'The archive is empty';
            list.innerHTML = '<li class="replay-placeholder">Nothing recorded yet. Flights are added while any radar client is open, so keep the scope open and search again shortly.</li>';
        }

        bindReplayFlightList(list);
        return flights;
    } catch (error) {
        count.textContent = 'The archive could not be read';
        list.innerHTML = '<li class="replay-placeholder">The replay archive did not answer. Try again in a moment.</li>';
        return [];
    }
}

async function playFlight(callsign, from, to, seek = 0) {
    const overlay = ensureReplayShell();
    if (!overlay || !state.replay) return;
    const wantFrom = Number(from) || 0;
    const wantTo = Number(to) || 0;
    overlay.querySelectorAll('.replay-flight').forEach((button) => {
        const same = button.dataset.callsign === callsign
            && (!Number(button.dataset.from) || Number(button.dataset.from) === wantFrom)
            && (!Number(button.dataset.to) || Number(button.dataset.to) === wantTo);
        button.classList.toggle('is-on', same);
    });
    try {
        const url = `${apiBase()}/api-replay?call=${encodeURIComponent(callsign)}&from=${Number(from) || 0}&to=${Number(to) || 0}`;
        const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
        if (!response.ok) throw new Error(String(response.status));
        const data = await response.json();
        if (!data || !data.ok) throw new Error('bad_response');
        const points = Array.isArray(data.points) ? data.points : [];
        // ATASOFT v7.0.3: the panel and map label show the filed plan callsign
        // when there is one; the archive key stays the game callsign and is
        // what Locate live must look for. A share link can name the filed
        // callsign, so take the key the archive resolved, not the request.
        const archiveCallsign = String(data.callsign || callsign).trim() || callsign;
        const label = String(data.display_callsign || data.fpl_callsign || archiveCallsign).trim() || archiveCallsign;
        const replayEvents = Array.isArray(data.events) ? data.events : [];
        rememberV101Replay({ callsign: label, points, events: replayEvents });
        const firstTs = points.length ? Number(points[0].ts) || 0 : 0;
        const lastTs = points.length ? Number(points[points.length - 1].ts) || 0 : 0;
        showReplayEdit({
            callsign: archiveCallsign,
            from: Number(from) || firstTs,
            to: Number(to) || lastTs,
            edit: data.edit || null,
            altitude_offset: Number(data.altitude_offset) || 0,
        });
        // ATASOFT v6.1.9: play the recording on the real radar map, with the
        // live-style aircraft panel, not in the small dialog track.
        closeReplay();
        const controller = await startReplayScope({
            callsign: archiveCallsign,
            displayCallsign: label,
            points,
            events: replayEvents,
            aircraft: data.aircraft || '',
            player: data.player || '',
            dep: data.dep || '',
            arr: data.arr || '',
            fpl: Number(data.fpl) || 0,
            fpl_callsign: data.fpl_callsign || '',
            status: data.status || '',
            wind: data.wind || '',
            emergency: Number(data.emergency) || 0,
            route: data.route || '',
            rules: data.rules || '',
            level: data.level || '',
        });
        if (!controller) {
            overlay.classList.add('show');
            state.replay.load(points, label, archiveCallsign);
            state.replay.play();
        } else if (Number(seek) > 0 && typeof controller.seek === 'function') {
            // A shared link names the second of the flight it points at.
            controller.seek(Number(seek));
        }
        const count = overlay.querySelector('[data-replay-count]');
        if (count) {
            const runwayNote = `${data.dep_runway ? ' · DEP ' + data.dep_runway : ''}${data.arr_runway ? ' · ARR ' + data.arr_runway : ''}${data.edited_callsign ? ' · edited' : ''}`;
            const rangeFrom = Number(from) || firstTs;
            const rangeTo = Number(to) || lastTs;
            count.textContent = `${label} · ${formatReplayStamp(rangeFrom)} → ${formatReplayStamp(rangeTo)}${runwayNote}`;
        }
    } catch (error) {
        announce(`The recording for ${callsign} could not be loaded.`);
    }
}

/* -------------------------------------------------------------------------
 * Recorder
 * ---------------------------------------------------------------------- */

/**
 * One tab per browser records. Several open tabs used to post the same
 * aircraft at the same second; the lease names an owner and expires a few
 * seconds after that tab stops renewing, so another tab takes over.
 */
function claimRecorderLease() {
    const now = Date.now();
    try {
        const raw = window.localStorage.getItem(RECORDER_STORAGE_KEY);
        const lease = raw ? JSON.parse(raw) : null;
        if (lease && lease.id !== RECORDER_ID && Number(lease.until) > now) return false;
        window.localStorage.setItem(RECORDER_STORAGE_KEY, JSON.stringify({ id: RECORDER_ID, until: now + RECORDER_LEASE_MS }));
        return true;
    } catch (_) {
        // No storage (private mode): every tab may record, the archive dedupes.
        return true;
    }
}

// ATASOFT v7.0.8: the recorder must land once in every wall-clock second. A
// plain setInterval drifts: a tick that fires 100 ms early is stamped with the
// previous second (and deduped), and the next one then skips a whole second.
// Anchoring each tick just after the second boundary keeps the archive at a
// clean 1 Hz, which is what the replay's interpolation reads as continuous
// motion.
function startRecordLoop() {
    const wait = RECORD_MS - (Date.now() % RECORD_MS) + 40;
    window.setTimeout(() => {
        recordSamples();
        startRecordLoop();
    }, wait);
}

async function recordSamples(force = false) {
    if (document.hidden || !csrf() || state.recording) return;
    const now = Date.now();
    if (!force && now - state.lastRecordAt < RECORD_MS - 400) return;
    // ATASOFT replay: every aircraft in the feed, every second, with everything
    // the scope knows about it: position, altitude, speed, heading, type, pilot,
    // route, ground state and whether it has a filed FPL. Only positions that
    // are missing or at (0,0) are skipped - nothing is filtered by location.
    const samples = aircraftRows()
        .filter((row) => Number.isFinite(row.x) && Number.isFinite(row.y) && row.x !== 0 && row.y !== 0)
        .slice(0, 300)
        .map((row) => {
            const signature = `${row.route}\u0000${row.rules}\u0000${row.level}`;
            let plan = planSendState.get(row.callsign);
            if (!plan) {
                plan = { signature: null, ticks: 0 };
                planSendState.set(row.callsign, plan);
            }
            plan.ticks += 1;
            const includePlan = plan.signature !== signature || plan.ticks % PLAN_CHECKPOINT_TICKS === 0;
            plan.signature = signature;
            return {
                callsign: row.callsign,
                x: row.x,
                y: row.y,
                altitude: row.altitude,
                groundspeed: row.groundSpeed,
                heading: row.heading,
                aircraft: row.typeCode || row.type,
                player: row.player,
                dep: row.dep,
                arr: row.arr,
                ground: row.ground,
                fpl: row.fpl ? 1 : 0,
                fpl_callsign: row.fplCallsign,
                status: row.status,
                wind: row.wind,
                emergency: row.emergency ? 1 : 0,
                route: includePlan ? row.route : '',
                rules: includePlan ? row.rules : '',
                level: includePlan ? row.level : '',
                speed: row.speed,
                fpm: row.fpm,
                ts: Math.floor(now / 1000),
            };
        });
    // ATASOFT replay: an empty feed must not consume the recording slot. The
    // opening snapshot is taken the moment the first feed actually arrives.
    if (!samples.length) return;
    if (!claimRecorderLease()) return;
    state.lastRecordAt = now;
    state.recording = true;
    try {
        await fetch(`${apiBase()}/api-replay`, {
            method: 'POST',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json', 'X-ATASOFT-CSRF': csrf() },
            body: JSON.stringify({ samples }),
        });
    } catch (_) { /* recording is best effort */ }
    finally {
        state.recording = false;
    }
}

/* -------------------------------------------------------------------------
 * Wiring
 * ---------------------------------------------------------------------- */

function init() {
    initV101Tools();
    ensureStatsShell();
    ensureTrackedShell();
    ensureReplayShell();

    const trackedButton = el('tracked-button');
    if (trackedButton) {
        trackedButton.addEventListener('click', () => {
            setTrackedClosed(!state.trackedClosed);
            if (!state.trackedClosed) refreshTracked(false);
        });
    }
    const replayButton = el('replay-button');
    if (replayButton) replayButton.addEventListener('click', () => {
        stopReplayScope();
        openReplay();
    });

    document.querySelectorAll('#replay-overlay, #scope-stats-panel').forEach((node) => {
        node.addEventListener('click', (event) => {
            if (event.target === node) {
                if (node.id === 'replay-overlay') closeReplay();
                else closeTable();
            }
        });
    });
    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        if (el('replay-overlay') && el('replay-overlay').classList.contains('show')) closeReplay();
        else if (state.openTable) closeTable();
    });

    window.addEventListener('atasoft:feed', (event) => {
        state.feed = event.detail || null;
        state.trafficLastFeedAt = Date.now();
        // ATASOFT replay: this is the opening picture of a freshly loaded
        // scope. Record every aircraft on it right now - waiting for the first
        // RECORD_MS tick lost the positions at the moment the radar opened.
        if (state.lastRecordAt === 0) recordSamples(true);
        refreshAircraftStats();
        const selected = selectedCallsign();
        if (selected && selected !== state.selected) {
            state.selected = selected;
            heartbeat(selected);
        }
    });
    window.addEventListener('atasoft:aircraft-selected', (event) => {
        const callsign = String((event.detail && event.detail.callsign) || event.detail || '');
        if (!callsign) return;
        state.selected = callsign;
        heartbeat(callsign);
        // Keep the row highlight in step with a selection made on the map.
        if (state.openTable === 'aircraft') renderTrafficPanel();
    });
    document.addEventListener('visibilitychange', () => {
        if (document.hidden || state.openTable !== 'aircraft') return;
        // A requestAnimationFrame scheduled just before the tab was hidden can
        // be held by the browser. Clear the guard and paint synchronously so a
        // returning tab never sits on an old snapshot.
        state.trafficRenderQueued = false;
        renderTrafficPanel();
    });
    // The clock is a text update only - it never sends a request. It is paused
    // while the tab is hidden so a background tab stays completely quiet.
    window.setInterval(updateTrafficClock, 1000);

    refreshAircraftStats();
    // A reload keeps the filters (tl_* in the URL); reopen the list they belong
    // to instead of leaving the controller to click Aircraft again.
    if (hasTrafficFilters(window.location.search || '')) openTable('aircraft');
    if (hasAccount()) {
        refreshStatus();
        refreshControllers();
        refreshTracked(false);
        recordSamples(true);

        window.setInterval(refreshStatus, STATUS_POLL_MS);
        window.setInterval(refreshControllers, CONTROLLERS_POLL_MS);
        window.setInterval(() => refreshTracked(true), TRACKED_POLL_MS);
        window.setInterval(() => {
            const selected = selectedCallsign();
            if (selected) heartbeat(selected);
        }, TRACKED_HEARTBEAT_MS);
        startRecordLoop();
    }

    // ATASOFT v6.1.9: /replay and /replay.php open the archive straight away;
    // choosing a flight then plays it on this same map. A guest's shared link
    // goes straight to the public single-flight read instead of the browser.
    if (window.ATASOFT_REPLAY_PAGE) {
        window.setTimeout(openReplay, 700);
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
    init();
}
