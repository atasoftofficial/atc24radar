// =====================================================================
// ATASOFT ATC24 Radar - Radar Tools panel (v8.8.0)
// ---------------------------------------------------------------------
// The controller-facing side of the eight radar tools:
//   LANDING    next five by ETA, first-to-land call and the runway
//   UNPLANNED  traffic with no filed plan
//   WATCH      callsign/registration watchlist, panel row + robot voice
//   WEATHER    METAR/TAF, wind and the into-wind runway recommendation
//   STATS      today's go-arounds by runway, type and callsign
//   REPLAY     a two-hour archive with a time slider and play/pause
//
// Data comes from the same /api/radar-tools contract as the Windows app.
// A failed fetch leaves the last usable panel on screen; it never throws out
// of a timer and never changes the radar's approach/go-around stage machine.
// =====================================================================
import {
    WATCH_STORAGE_KEY,
    GHOST_STORAGE_KEY,
    RUNWAY_STORAGE_KEY,
    landingRows,
    unplannedRows,
    normalizeWatchlist,
    watchlistMatches,
    normalizeWind,
    parseWindFromMetar,
    weatherRecommendation,
    runwayChange,
    goAroundStats,
    replayBounds,
    projectReplayAircraft,
    replayFrameRange,
    formatEta,
    formatDistance,
    formatAltitude,
    formatSpeed,
} from './radarTools.js?v=444292522';
import { announceNotice } from './voice.js?v=444292522';
import { isTrafficPointInMyArea } from './emergency.js?v=444292522';

const REFRESH_MS = 15000;
const WATCH_MS = 4000;
const REPLAY_CACHE_MS = 60000;
const TOAST_MS = 9000;
const $ = (selector, root = document) => root.querySelector(selector);
const bridge = () => window.ATC24RadarBridge || null;

const apiBase = (() => {
    try {
        const host = window.ATASOFT_API_HOST && String(window.ATASOFT_API_HOST).trim();
        if (host) return `${window.location.protocol}//${host}`.replace(/\/+$/, '');
        const base = window.ATASOFT_API_BASE && String(window.ATASOFT_API_BASE).trim();
        if (base) return base.replace(/\/+$/, '');
    } catch (_) { /* same-origin */ }
    return '';
})();

let panel = null;
let tab = 'landing';
let data = null;
let error = '';
let busy = false;
let lastAirport = '';
let lastUpdated = 0;
let watchMatches = [];
let watchAlerts = [];
let watchSeen = new Set();
let watchSeeded = false;
let watchSignature = '';
let lastRunwayNotice = null;
let replay = null;
let replayBusy = false;
let replayLoadedAt = 0;
let replayIndex = 0;
let replayTimer = null;
let replayPlaying = false;
let refreshTimer = null;
let watchTimer = null;
let mountTimer = null;

function node(tag, className, value) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (value !== undefined && value !== null) el.textContent = String(value);
    return el;
}

function empty(message) {
    return node('p', 'tools-empty', message);
}

function table(headers, rows) {
    const wrap = node('div', 'tools-table-wrap');
    const t = node('table', 'tools-table');
    const thead = node('thead');
    const hr = node('tr');
    for (const header of headers) hr.appendChild(node('th', '', header));
    thead.appendChild(hr);
    t.appendChild(thead);
    const tbody = node('tbody');
    for (const row of rows) {
        const tr = node('tr');
        for (const cell of row) tr.appendChild(cell instanceof Node ? cell : node('td', '', cell));
        tbody.appendChild(tr);
    }
    t.appendChild(tbody);
    wrap.appendChild(t);
    return wrap;
}

function callsignCell(value) {
    return node('td', 'tools-callsign', value || '—');
}

function currentAirport() {
    let value = '';
    try {
        if (typeof window.__atasoftMainAirportValue === 'function') value = window.__atasoftMainAirportValue();
        if (!value) {
            const select = document.getElementById('airport-dropdown');
            if (select) value = select.value;
        }
    } catch (_) { /* fall through */ }
    const clean = String(value || '').trim().toUpperCase();
    return /^[A-Z]{4}$/.test(clean) ? clean : 'IRFD';
}

function setStatus(value, state = '') {
    const status = panel && $('#tools-status', panel);
    if (!status) return;
    status.textContent = value;
    status.dataset.state = state;
}

function setUpdated(stamp) {
    const el = panel && $('#tools-updated', panel);
    if (!el) return;
    el.textContent = stamp ? new Date(stamp * 1000).toLocaleTimeString() : '';
}

async function fetchJson(path, timeoutMs = 9000) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
        const response = await fetch(`${apiBase}${path}`, {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { Accept: 'application/json' },
            signal: controller ? controller.signal : undefined,
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.json();
    } finally {
        if (timer) clearTimeout(timer);
    }
}

function loadWatchlist() {
    try {
        return normalizeWatchlist(localStorage.getItem(WATCH_STORAGE_KEY) || '[]');
    } catch (_) {
        return [];
    }
}

function saveWatchlist(entries) {
    try {
        localStorage.setItem(WATCH_STORAGE_KEY, JSON.stringify(entries));
    } catch (_) { /* private mode: this session still works */ }
}

function toast(title, detail) {
    let host = document.getElementById('tools-toasts');
    if (!host) {
        host = node('div', 'tools-toasts');
        host.id = 'tools-toasts';
        host.setAttribute('aria-live', 'polite');
        document.body.appendChild(host);
    }
    const card = node('div', 'tools-toast');
    card.appendChild(node('strong', '', title));
    if (detail) card.appendChild(node('span', '', detail));
    host.appendChild(card);
    setTimeout(() => card.remove(), TOAST_MS);
}

function watchlistText(match) {
    // Keep the voice sentence free of entry syntax such as a trailing star;
    // the exact entry is on the panel row and the toast.
    return `${match.callsign || match.id} is on the scope and matches the watchlist.`;
}

function syncWatchlist() {
    if (document.hidden) return;
    const entries = loadWatchlist();
    if (!entries.length) {
        watchMatches = [];
        watchSeen.clear();
        watchSeeded = false;
        const typing = document.activeElement && document.activeElement.id === 'tools-watch-input';
        const changed = watchSignature !== '';
        watchSignature = '';
        if (changed && panel && tab === 'watch' && !typing) renderWatch();
        return;
    }
    const api = bridge();
    let live = null;
    try {
        live = api && typeof api.getAircraft === 'function' ? api.getAircraft() : null;
    } catch (_) {
        live = null;
    }
    if (!live) return;

    const matches = watchlistMatches(live, entries);
    const matchInAirspace = (match) => {
        const record = Array.isArray(live)
            ? live.find(item => item && (item.id === match.id || item.callsign === match.id))
            : (live && live[match.id]);
        const pos = record && record.position;
        if (!pos) return false;
        return isTrafficPointInMyArea(Number(pos.x) / 100, Number(pos.y) / 100);
    };
    const liveKeys = new Set();
    let added = 0;
    const seed = !watchSeeded;
    watchSeeded = true;
    for (const match of matches) {
        const inScope = matchInAirspace(match);
        for (const entry of match.entries) {
            const key = `${match.id}|${entry}`;
            liveKeys.add(key);
            if (watchSeen.has(key)) continue;
            watchSeen.add(key);
            // The first scan after opening the page is a baseline. Otherwise
            // every aircraft already on the scope would alert again on reload.
            if (seed) continue;
            added += 1;
            watchAlerts.unshift({
                callsign: match.callsign || match.id,
                entry,
                registration: match.registration,
                at: Date.now(),
            });
            if (watchAlerts.length > 30) watchAlerts.length = 30;
            if (!inScope) continue;
            toast('WATCHLIST', `${match.callsign || match.id} matched ${entry}`);
            try {
                announceNotice('traffic', 'WATCHLIST', watchlistText(match), {
                    key: `watchlist:${match.id}:${entry}`,
                });
            } catch (_) { /* the panel row and toast still work */ }
        }
    }
    for (const key of [...watchSeen]) {
        if (!liveKeys.has(key)) watchSeen.delete(key);
    }
    watchMatches = matches;
    const signature = matches
        .map((match) => `${match.id}:${match.entries.slice().sort().join(',')}`)
        .sort()
        .join('|');
    const changed = signature !== watchSignature;
    watchSignature = signature;
    const typing = document.activeElement && document.activeElement.id === 'tools-watch-input';
    if ((added || changed) && panel && tab === 'watch' && !typing) renderWatch();
}

function runwayNoticeActive() {
    return lastRunwayNotice && Date.now() - lastRunwayNotice.at < 5 * 60 * 1000;
}

function renderRunwayBanner() {
    const banner = panel && $('#tools-banner', panel);
    if (!banner) return;
    if (!runwayNoticeActive()) {
        banner.hidden = true;
        banner.textContent = '';
        return;
    }
    banner.hidden = false;
    banner.textContent = lastRunwayNotice.detail;
}

function noteWeather(weather, airport) {
    if (!weather || weather.available === false || !weather.runway) return;
    let previous = '';
    try {
        previous = localStorage.getItem(RUNWAY_STORAGE_KEY) || '';
    } catch (_) { /* no stored value */ }
    const change = runwayChange(previous, weather, airport);
    if (change && change.key) {
        try {
            localStorage.setItem(RUNWAY_STORAGE_KEY, change.key);
        } catch (_) { /* private mode */ }
    }
    if (!change || !change.changed) return;
    const reason = String(weather.reason || '').trim();
    const detail = `${airport}: runway ${weather.runway} is now into wind.${reason ? ` ${reason}` : ''}`;
    lastRunwayNotice = {
        at: Date.now(),
        airport,
        runway: String(weather.runway || '').toUpperCase(),
        previous: change.previous || '',
        detail,
    };
    toast('RUNWAY CHANGE', detail);
    try {
        announceNotice('handoff', 'RUNWAY CHANGE', detail, {
            key: `runway-change:${airport}:${weather.runway}:${change.previous || ''}`,
        });
    } catch (_) { /* the banner and toast still work */ }
}

function renderLanding() {
    const target = panel && $('#tools-landing', panel);
    if (!target) return;
    target.textContent = '';
    const rows = landingRows(data, 5);
    if (!rows.length) {
        target.appendChild(empty(error && !data
            ? `Radar tools unavailable - ${error}`
            : `No arrival inside 60 NM of ${currentAirport()}.`));
        return;
    }
    const first = rows[0];
    const lead = node('div', 'tools-first');
    lead.appendChild(node('span', 'tools-eyebrow', 'FIRST TO LAND'));
    const strong = node('strong', '', first.callsign || '—');
    lead.appendChild(strong);
    lead.appendChild(node('span', 'tools-first-meta',
        `${first.runway ? `RWY ${first.runway} · ` : ''}${formatDistance(first.distanceNm)} · ETA ${formatEta(first.etaSec)}`));
    target.appendChild(lead);
    target.appendChild(node('p', 'tools-lead',
        `${rows.length} aircraft in the landing sequence. Sorted by direct ETA, not by distance.`));
    target.appendChild(table(
        ['#', 'Callsign', 'Type', 'RWY', 'Distance', 'ETA', 'Altitude'],
        rows.map((row) => [
            String(row.order),
            callsignCell(row.callsign),
            row.type || '—',
            row.runway || '—',
            formatDistance(row.distanceNm),
            formatEta(row.etaSec),
            formatAltitude(row.altitudeFt),
        ]),
    ));
}

function renderUnplanned() {
    const target = panel && $('#tools-unplanned', panel);
    if (!target) return;
    target.textContent = '';
    const rows = unplannedRows(data && data.unplanned, 20);
    if (!rows.length) {
        target.appendChild(empty(error && !data
            ? `Radar tools unavailable - ${error}`
            : 'No unplanned traffic inside 60 NM.'));
        return;
    }
    const withPlan = data && data.unplanned && data.unplanned.length;
    target.appendChild(node('p', 'tools-lead',
        `${withPlan} aircraft with no matching flight plan near ${currentAirport()}.`));
    target.appendChild(table(
        ['Callsign', 'Type', 'Distance', 'Altitude', 'Speed', 'Heading', 'State'],
        rows.map((row) => [
            callsignCell(row.callsign),
            row.type || '—',
            formatDistance(row.distanceNm),
            formatAltitude(row.altitudeFt),
            formatSpeed(row.speedKt),
            row.heading === null ? '—' : `${Math.round(row.heading)}°`,
            row.onGround ? 'ground' : 'airborne',
        ]),
    ));
}

function renderWatch() {
    const target = panel && $('#tools-watch', panel);
    if (!target) return;
    // The 15 s refresh and the 4 s live watch both rebuild this section. Do
    // not throw away half-typed callsign while the controller is entering one.
    const active = document.activeElement;
    const keepInput = active && active.id === 'tools-watch-input'
        ? { value: active.value, start: active.selectionStart, end: active.selectionEnd }
        : null;
    target.textContent = '';
    const entries = loadWatchlist();
    target.appendChild(node('p', 'tools-lead',
        'Add a callsign, a filed callsign or a registration. A trailing * watches a prefix (DAL*). Each new aircraft gets one panel row and one robot-voice call.'));

    const form = node('form', 'tools-watch-form');
    const input = node('input', 'tools-input');
    input.type = 'text';
    input.id = 'tools-watch-input';
    input.maxLength = 24;
    input.placeholder = 'DAL123, N642AT or DAL*';
    input.setAttribute('aria-label', 'Watchlist callsign or registration');
    const add = node('button', 'tools-action', 'ADD');
    add.type = 'submit';
    form.appendChild(input);
    form.appendChild(add);
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        const clean = input.value.trim().toUpperCase().replace(/\s+/g, '');
        if (!clean) return;
        const next = normalizeWatchlist([...entries, clean]);
        saveWatchlist(next);
        input.value = '';
        if (panel && tab === 'watch') renderWatch();
        syncWatchlist();
    });
    target.appendChild(form);
    if (keepInput) {
        input.value = keepInput.value;
        try {
            input.focus({ preventScroll: true });
            if (Number.isInteger(keepInput.start) && Number.isInteger(keepInput.end)) {
                input.setSelectionRange(keepInput.start, keepInput.end);
            }
        } catch (_) { /* focus is a convenience */ }
    }

    const chips = node('div', 'tools-chips');
    if (!entries.length) {
        chips.appendChild(empty('The watchlist is empty.'));
    } else {
        for (const entry of entries) {
            const chip = node('span', 'tools-chip');
            chip.appendChild(node('span', '', entry));
            const remove = node('button', 'tools-chip-remove', '×');
            remove.type = 'button';
            remove.setAttribute('aria-label', `Remove ${entry} from the watchlist`);
            remove.addEventListener('click', () => {
                const next = entries.filter((item) => item !== entry);
                saveWatchlist(next);
                for (const key of [...watchSeen]) {
                    if (key.endsWith(`|${entry}`)) watchSeen.delete(key);
                }
                watchMatches = watchlistMatches(bridge() && bridge().getAircraft ? bridge().getAircraft() : {}, next);
                renderWatch();
            });
            chip.appendChild(remove);
            chips.appendChild(chip);
        }
    }
    target.appendChild(chips);

    const live = node('div', 'tools-watch-live');
    live.appendChild(node('h4', '', 'ON THE SCOPE'));
    if (!watchMatches.length) {
        live.appendChild(empty('No matching traffic right now.'));
    } else {
        live.appendChild(table(
            ['Callsign', 'Matched', 'Registration', 'Type', 'Altitude', 'State'],
            watchMatches.map((match) => [
                callsignCell(match.callsign || match.id),
                match.entry || '—',
                match.registration || '—',
                match.type || '—',
                formatAltitude(match.altitudeFt),
                match.onGround ? 'ground' : 'airborne',
            ]),
        ));
    }
    target.appendChild(live);

    if (watchAlerts.length) {
        const log = node('div', 'tools-watch-log');
        log.appendChild(node('h4', '', 'RECENT ALERTS'));
        for (const alert of watchAlerts.slice(0, 10)) {
            const row = node('div', 'tools-watch-alert');
            row.appendChild(node('strong', '', alert.callsign));
            row.appendChild(node('span', '', `${alert.entry}${alert.registration ? ` · ${alert.registration}` : ''}`));
            row.appendChild(node('time', '', new Date(alert.at).toLocaleTimeString()));
            log.appendChild(row);
        }
        target.appendChild(log);
    }
}

function renderWeather() {
    const target = panel && $('#tools-weather', panel);
    if (!target) return;
    target.textContent = '';
    const airport = currentAirport();
    const weather = data && data.weather;
    if (!weather || weather.available === false) {
        target.appendChild(empty(error && !data
            ? `Weather unavailable - ${error}`
            : `Weather layer is off for ${airport}: no METAR, TAF or ATIS wind is available. The rest of the panel keeps working.`));
        return;
    }
    const wind = normalizeWind(weather.wind) || parseWindFromMetar(weather.metar);
    const runway = String(weather.runway || '').toUpperCase();
    const recommendation = weatherRecommendation(weather, runway ? [runway] : []);
    const direction = wind && wind.direction !== null
        ? String(Math.round(wind.direction)).padStart(3, '0')
        : 'VRB';
    const windText = wind
        ? `${direction} at ${Math.round(wind.speedKt)} kt${wind.gustKt ? ` gusting ${Math.round(wind.gustKt)}` : ''}`
        : 'wind unavailable';

    if (runwayNoticeActive()) {
        const banner = node('div', 'tools-runway-change');
        banner.appendChild(node('strong', '', 'RUNWAY CHANGE'));
        banner.appendChild(node('span', '', lastRunwayNotice.detail));
        target.appendChild(banner);
    }

    const hero = node('div', 'tools-runway-hero');
    const label = node('span', 'tools-eyebrow', 'INTO-WIND RUNWAY');
    hero.appendChild(label);
    hero.appendChild(node('strong', '', runway ? `RWY ${runway}` : 'NO RECOMMENDATION'));
    hero.appendChild(node('span', 'tools-wind', windText));
    target.appendChild(hero);
    target.appendChild(node('p', 'tools-lead',
        String(weather.reason || (recommendation && recommendation.reason) || 'Wind is calm or variable; no runway recommendation.')));
    const station = String(weather.station || '').toUpperCase();
    target.appendChild(node('p', 'tools-source',
        `${weather.source ? `Source ${weather.source}` : 'Source unavailable'} · ${airport}${station && station !== airport ? ` · ${station}` : ''}`));

    if (weather.metar) {
        target.appendChild(node('h4', 'tools-subhead', 'METAR'));
        target.appendChild(node('pre', 'tools-report', weather.metar));
    }
    if (weather.taf) {
        target.appendChild(node('h4', 'tools-subhead', 'TAF'));
        target.appendChild(node('pre', 'tools-report', weather.taf));
    }
    if (weather.atis) {
        target.appendChild(node('h4', 'tools-subhead', 'ATIS'));
        target.appendChild(node('pre', 'tools-report', weather.atis));
    }
    if (!weather.metar && !weather.taf && !weather.atis) {
        target.appendChild(empty('No METAR or TAF for this field. The ATIS wind is still used for the runway recommendation.'));
    }
}

function renderStats() {
    const target = panel && $('#tools-stats', panel);
    if (!target) return;
    target.textContent = '';
    if (error && !data) {
        target.appendChild(empty(`Go-around statistics unavailable - ${error}`));
        return;
    }
    const stats = goAroundStats(data && data.go_arounds);
    const grid = node('div', 'tools-stats');
    const total = node('div', 'tools-stat');
    total.appendChild(node('span', 'tools-stat-value', String(stats.total)));
    total.appendChild(node('span', 'tools-stat-label', 'GO-AROUNDS TODAY'));
    grid.appendChild(total);
    const date = node('div', 'tools-stat');
    date.appendChild(node('span', 'tools-stat-value tools-stat-value--small', stats.date || '—'));
    date.appendChild(node('span', 'tools-stat-label', 'UTC DATE'));
    grid.appendChild(date);
    target.appendChild(grid);

    if (!stats.total) {
        target.appendChild(empty('No go-arounds recorded today. The counter starts with the first event after this update.'));
    }

    const sections = [
        ['BY RUNWAY', ['Runway', 'Count'], stats.by_runway.map((row) => [row.runway, String(row.count)])],
        ['BY AIRCRAFT TYPE', ['Type', 'Count'], stats.by_type.map((row) => [row.type, String(row.count)])],
        ['TOP 5 AIRCRAFT', ['Callsign', 'Count'], stats.top.map((row) => [row.callsign, String(row.count)])],
    ];
    for (const [title, headers, rows] of sections) {
        const section = node('section', 'tools-sequence-section');
        section.appendChild(node('h4', '', title));
        section.appendChild(rows.length ? table(headers, rows) : empty('No data yet.'));
        target.appendChild(section);
    }
}

function stopReplay() {
    if (replayTimer) clearInterval(replayTimer);
    replayTimer = null;
    replayPlaying = false;
    const button = panel && $('#tools-replay-play', panel);
    if (button) {
        button.textContent = 'PLAY';
        button.setAttribute('aria-pressed', 'false');
    }
}

function replayClock(ts) {
    if (!Number.isFinite(Number(ts))) return '—';
    return new Date(Number(ts) * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function drawReplayFrame() {
    if (!panel || !replay || !Array.isArray(replay.frames) || !replay.frames.length) return;
    const svg = $('#tools-replay-map', panel);
    if (!svg) return;
    const index = Math.max(0, Math.min(replay.frames.length - 1, replayIndex));
    replayIndex = index;
    const frame = replay.frames[index];
    if (!frame || typeof frame !== 'object') return;
    const width = 600;
    const height = 300;
    const bounds = replay.bounds;
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    const background = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    background.setAttribute('width', String(width));
    background.setAttribute('height', String(height));
    background.setAttribute('fill', 'rgba(8, 10, 14, 0.9)');
    svg.appendChild(background);
    for (let i = 1; i < 6; i += 1) {
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', String((width / 6) * i));
        line.setAttribute('x2', String((width / 6) * i));
        line.setAttribute('y1', '0');
        line.setAttribute('y2', String(height));
        line.setAttribute('stroke', 'rgba(217, 185, 106, 0.12)');
        line.setAttribute('stroke-width', '0.6');
        svg.appendChild(line);
        const row = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        row.setAttribute('x1', '0');
        row.setAttribute('x2', String(width));
        row.setAttribute('y1', String((height / 6) * i));
        row.setAttribute('y2', String((height / 6) * i));
        row.setAttribute('stroke', 'rgba(217, 185, 106, 0.12)');
        row.setAttribute('stroke-width', '0.6');
        svg.appendChild(row);
    }

    const frameTraffic = Array.isArray(frame.aircraft) ? frame.aircraft : [];
    if (bounds) {
        for (const ac of frameTraffic) {
            const point = projectReplayAircraft(ac, bounds, width, height, 10);
            if (!point) continue;
            const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            dot.setAttribute('cx', point.x.toFixed(2));
            dot.setAttribute('cy', point.y.toFixed(2));
            dot.setAttribute('r', point.ground ? '1.6' : '2.4');
            dot.setAttribute('fill', point.ground ? '#7d8496' : (ac.fpl ? '#d9b96a' : '#78c8ff'));
            dot.setAttribute('fill-opacity', '0.9');
            const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
            title.textContent = `${ac.id || '—'} · ${formatAltitude(point.altitudeFt)}`;
            dot.appendChild(title);
            svg.appendChild(dot);
        }
    }

    const count = $('#tools-replay-count', panel);
    if (count) count.textContent = `${frameTraffic.length} aircraft`;
    const clock = $('#tools-replay-clock', panel);
    if (clock) clock.textContent = replayClock(frame.ts);
    const slider = $('#tools-replay-slider', panel);
    if (slider) slider.value = String(index);
    const position = $('#tools-replay-position', panel);
    if (position) position.textContent = `${index + 1} / ${replay.frames.length}`;
}

function renderReplay() {
    const target = panel && $('#tools-replay', panel);
    if (!target) return;
    const state = $('#tools-replay-state', panel);
    const controls = $('#tools-replay-controls', panel);
    if (!replay) {
        if (state) {
            state.hidden = false;
            state.textContent = replayBusy ? 'Loading the last two hours...' : 'No replay loaded. Open this tab to fetch the archive.';
        }
        if (controls) controls.hidden = true;
        return;
    }
    if (state) {
        state.hidden = Boolean(replay.frames && replay.frames.length);
        state.textContent = replay.error || 'The archive has no frames for this window.';
    }
    if (controls) controls.hidden = !(replay.frames && replay.frames.length);
    const slider = $('#tools-replay-slider', panel);
    if (slider) {
        slider.min = '0';
        slider.max = String(Math.max(0, replay.frames.length - 1));
        slider.value = String(replayIndex);
    }
    const range = replay.range;
    const windowLabel = $('#tools-replay-window', panel);
    if (windowLabel) {
        windowLabel.textContent = range ? `${replayClock(range.from)} – ${replayClock(range.to)}` : '';
    }
    drawReplayFrame();
}

async function loadReplay(force = false) {
    if (replayBusy) return;
    if (!force && replay && Date.now() - replayLoadedAt < REPLAY_CACHE_MS) {
        renderReplay();
        return;
    }
    replayBusy = true;
    if (panel && tab === 'replay') {
        const state = $('#tools-replay-state', panel);
        if (state) {
            state.hidden = false;
            state.textContent = 'Loading the last two hours...';
        }
    }
    const to = Math.floor(Date.now() / 1000);
    const from = to - 7200;
    try {
        const payload = await fetchJson(`/api/radar-replay?from=${from}&to=${to}&step=10`, 15000);
        const frames = Array.isArray(payload && payload.frames) ? payload.frames : [];
        replay = {
            frames,
            bounds: replayBounds(frames),
            range: replayFrameRange(frames) || { from, to },
            error: frames.length ? '' : 'The archive returned no frames.',
        };
        replayLoadedAt = Date.now();
        replayIndex = Math.max(0, frames.length - 1);
        stopReplay();
    } catch (err) {
        replay = { frames: [], bounds: null, range: null, error: `Replay unavailable - ${err && err.message ? err.message : 'request failed'}` };
        replayLoadedAt = Date.now();
        replayIndex = 0;
        stopReplay();
    } finally {
        replayBusy = false;
        renderReplay();
    }
}

function toggleReplay() {
    if (!replay || !replay.frames || !replay.frames.length) {
        loadReplay(true);
        return;
    }
    const button = panel && $('#tools-replay-play', panel);
    if (replayPlaying) {
        stopReplay();
        return;
    }
    if (replayIndex >= replay.frames.length - 1) replayIndex = 0;
    replayPlaying = true;
    if (button) {
        button.textContent = 'PAUSE';
        button.setAttribute('aria-pressed', 'true');
    }
    drawReplayFrame();
    replayTimer = setInterval(() => {
        if (!replay || !replay.frames || !replay.frames.length) {
            stopReplay();
            return;
        }
        if (replayIndex >= replay.frames.length - 1) {
            stopReplay();
            return;
        }
        replayIndex += 1;
        drawReplayFrame();
    }, 250);
}

function renderAll() {
    if (!panel) return;
    // A field change invalidates the old sequence immediately, even before the
    // next fetch resolves.
    if (data && data.airport && String(data.airport).toUpperCase() !== currentAirport()) {
        data = null;
    }
    renderRunwayBanner();
    renderLanding();
    renderUnplanned();
    renderWatch();
    renderWeather();
    renderStats();
    if (tab === 'replay') renderReplay();
    setUpdated(lastUpdated || Math.floor(Date.now() / 1000));
}

async function refresh(force = false) {
    if (busy) return;
    if (!force && document.hidden) return;
    const airport = currentAirport();
    if (airport !== lastAirport) {
        lastAirport = airport;
        data = null;
        error = '';
        replay = null;
        replayLoadedAt = 0;
        stopReplay();
        lastRunwayNotice = null;
        if (panel && tab === 'replay') renderReplay();
    }
    busy = true;
    setStatus('LOADING', 'loading');
    try {
        const payload = await fetchJson(`/api/radar-tools?icao=${encodeURIComponent(airport)}`);
        if (!payload || typeof payload !== 'object') throw new Error('empty response');
        // The controller may have changed field while this request was in
        // flight. Never show the old field's sequence as the new one's.
        if (payload.airport && String(payload.airport).toUpperCase() !== airport) {
            throw new Error('airport changed');
        }
        data = payload;
        error = '';
        lastUpdated = Number(payload.generated_at) || Math.floor(Date.now() / 1000);
        noteWeather(payload.weather, airport);
        setStatus('LIVE');
    } catch (err) {
        error = err && err.message ? err.message : 'request failed';
        setStatus('OFFLINE', 'error');
    } finally {
        busy = false;
        renderAll();
    }
}

function setTab(next) {
    tab = next;
    if (next !== 'replay') stopReplay();
    for (const button of panel ? panel.querySelectorAll('[data-tools-tab]') : []) {
        button.classList.toggle('is-active', button.dataset.toolsTab === next);
    }
    for (const section of panel ? panel.querySelectorAll('[data-tools-panel]') : []) {
        section.hidden = section.dataset.toolsPanel !== next;
    }
    if (next === 'replay') loadReplay();
    if (next === 'watch') {
        syncWatchlist();
        renderWatch();
    }
}

function setGhostButton(on) {
    const button = panel && $('#tools-ghost', panel);
    if (!button) return;
    button.textContent = on ? 'GHOST 30 S: ON' : 'GHOST 30 S: OFF';
    button.setAttribute('aria-pressed', String(on));
    button.classList.toggle('is-active', on);
}

function applyGhost(on, persist = true) {
    const api = bridge();
    if (api && typeof api.setGhostTrack === 'function') {
        api.setGhostTrack(Boolean(on));
    }
    if (persist) {
        try {
            localStorage.setItem(GHOST_STORAGE_KEY, on ? '1' : '0');
        } catch (_) { /* private mode */ }
    }
    setGhostButton(Boolean(on));
}

function buildPanel() {
    if (panel) return;
    panel = node('div', 'tools-overlay');
    panel.id = 'tools-overlay';
    panel.hidden = true;
    panel.innerHTML = `
        <div class="tools-card" role="dialog" aria-label="Radar tools">
            <header class="tools-header">
                <div>
                    <strong>RADAR TOOLS</strong>
                    <span>Sequence · watchlist · weather · replay · go-around</span>
                </div>
                <button type="button" class="tools-close" aria-label="Close Radar Tools">✕</button>
            </header>
            <div class="tools-toolbar">
                <button type="button" class="tools-action tools-ghost" id="tools-ghost" aria-pressed="false">GHOST 30 S: OFF</button>
                <span id="tools-status" class="tools-status">LIVE</span>
                <span id="tools-updated" class="tools-updated"></span>
            </div>
            <div id="tools-banner" class="tools-banner" role="status" hidden></div>
            <nav class="tools-tabs" aria-label="Radar Tools sections">
                <button type="button" data-tools-tab="landing" class="is-active">LANDING</button>
                <button type="button" data-tools-tab="unplanned">UNPLANNED</button>
                <button type="button" data-tools-tab="watch">WATCH</button>
                <button type="button" data-tools-tab="weather">WEATHER</button>
                <button type="button" data-tools-tab="stats">STATS</button>
                <button type="button" data-tools-tab="replay">REPLAY</button>
            </nav>
            <div class="tools-body">
                <section data-tools-panel="landing" id="tools-landing"></section>
                <section data-tools-panel="unplanned" id="tools-unplanned" hidden></section>
                <section data-tools-panel="watch" id="tools-watch" hidden></section>
                <section data-tools-panel="weather" id="tools-weather" hidden></section>
                <section data-tools-panel="stats" id="tools-stats" hidden></section>
                <section data-tools-panel="replay" id="tools-replay" hidden>
                    <p class="tools-lead">The last two hours of radar targets from the flight-track archive. Scrub the time bar or play it back.</p>
                    <div class="tools-replay-frame">
                        <svg id="tools-replay-map" role="img" aria-label="Archived radar targets"></svg>
                    </div>
                    <p id="tools-replay-state" class="tools-empty">No replay loaded.</p>
                    <div id="tools-replay-controls" class="tools-replay-controls" hidden>
                        <button type="button" class="tools-action" id="tools-replay-play" aria-pressed="false">PLAY</button>
                        <input type="range" id="tools-replay-slider" min="0" max="0" value="0" step="1" aria-label="Replay time">
                        <span id="tools-replay-clock" class="tools-mono">—</span>
                        <span id="tools-replay-position" class="tools-mono">0 / 0</span>
                        <span id="tools-replay-count" class="tools-mono"></span>
                    </div>
                    <p id="tools-replay-window" class="tools-updated"></p>
                </section>
            </div>
        </div>`;
    document.body.appendChild(panel);

    $('.tools-close', panel).addEventListener('click', closePanel);
    panel.addEventListener('click', (event) => {
        if (event.target === panel) closePanel();
    });
    for (const button of panel.querySelectorAll('[data-tools-tab]')) {
        button.addEventListener('click', () => setTab(button.dataset.toolsTab));
    }
    const ghost = $('#tools-ghost', panel);
    ghost.addEventListener('click', () => {
        applyGhost(ghost.getAttribute('aria-pressed') !== 'true');
    });
    const play = $('#tools-replay-play', panel);
    play.addEventListener('click', toggleReplay);
    const slider = $('#tools-replay-slider', panel);
    slider.addEventListener('input', () => {
        stopReplay();
        replayIndex = Number(slider.value) || 0;
        drawReplayFrame();
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && panel && !panel.hidden) closePanel();
    });
    try {
        setGhostButton(localStorage.getItem(GHOST_STORAGE_KEY) === '1');
    } catch (_) { /* the toolbar starts OFF */ }
}

function openPanel() {
    if (!panel) buildPanel();
    panel.hidden = false;
    const button = $('#tools-button');
    if (button) button.classList.add('is-active');
    renderAll();
    refresh(true);
    if (tab === 'replay') loadReplay(true);
}

function closePanel() {
    if (!panel) return;
    panel.hidden = true;
    const button = $('#tools-button');
    if (button) button.classList.remove('is-active');
    stopReplay();
}

function mount() {
    if (!bridge()) {
        mountTimer = setTimeout(mount, 150);
        return;
    }
    if ($('#tools-button')) return;
    const button = node('button', 'menu-button', 'TOOLS');
    button.id = 'tools-button';
    button.type = 'button';
    button.title = 'Radar tools - landing sequence, watchlist, weather, replay and go-around stats';
    button.addEventListener('click', () => {
        if (!panel) buildPanel();
        if (panel.hidden) openPanel();
        else closePanel();
    });
    const ops = $('#ops-button');
    if (ops && ops.parentNode) ops.parentNode.insertBefore(button, ops.nextSibling);
    else {
        const replayButton = $('#replay-button');
        if (replayButton && replayButton.parentNode) replayButton.parentNode.insertBefore(button, replayButton.nextSibling);
        else document.body.appendChild(button);
    }

    let ghostOn = false;
    try {
        ghostOn = localStorage.getItem(GHOST_STORAGE_KEY) === '1';
    } catch (_) { /* off */ }
    applyGhost(ghostOn, false);

    if (!refreshTimer) refreshTimer = setInterval(() => refresh(), REFRESH_MS);
    if (!watchTimer) watchTimer = setInterval(syncWatchlist, WATCH_MS);
    setTimeout(syncWatchlist, 800);
    setTimeout(() => refresh(true), 1200);
}

mount();

// A retry timer is cheap; the page can load the panel module before main.js has
// published its bridge. Stop retrying once mounted.
if (mountTimer) {
    setTimeout(() => {
        if ($('#tools-button')) clearTimeout(mountTimer);
    }, 5000);
}
