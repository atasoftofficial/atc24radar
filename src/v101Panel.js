import { normalizeTraffic } from './v101/shared.js?v=444292522';
import { DECLUTTER_KEY } from './v101/declutter.js?v=444292522';
import { parseProfileStore } from './v101/profiles.js?v=444292522';
import { atisDiff } from './v101/atis.js?v=444292522';
import { parsePersonalStats, recordPersonalStat, serializePersonalStats } from './v101/stats.js?v=444292522';
import { createTaxiRoute, decodeTaxiRoute, readActiveTaxi } from './v101/taxi.js?v=444292522';
import { assetUrl } from './assetUrl.js?v=444292522';
import { STORE_KEYS, readStore, writeStore } from './v101/panel/uiShared.js?v=444292522';
import { renderWhatIf, handleWhatIf } from './v101/panel/whatIf.js?v=444292522';
import { renderDeclutter, handleDeclutter } from './v101/panel/declutter.js?v=444292522';
import { renderStrips, dropStrip, startStripDrag } from './v101/panel/strips.js?v=444292522';
import { renderProfiles, handleProfiles } from './v101/panel/profiles.js?v=444292522';
import { renderEvents } from './v101/panel/events.js?v=444292522';
import { renderTaxi, handleTaxi, padClick, publishActiveTaxi } from './v101/panel/taxi.js?v=444292522';
import { renderAtis } from './v101/panel/atis.js?v=444292522';
import { renderStats } from './v101/panel/stats.js?v=444292522';
import { renderTraining, handleTraining } from './v101/panel/training.js?v=444292522';

const TABS = ['WHAT-IF', 'DECLUTTER', 'STRIPS', 'PROFILES', 'EVENTS', 'TAXI', 'ATIS DIFF', 'STATS', 'TRAINING'];

const state = {
    open: false,
    tab: 0,
    feed: {},
    whatIfHeading: null,
    whatIfTarget: '',
    whatIfFor: '',
    declutterOn: true,
    profileSlot: 'GND',
    profiles: {},
    stats: { aircraft: {}, airports: {}, minutes: 0, updatedAt: 0 },
    seenAircraft: new Set(),
    taxi: createTaxiRoute('TAXI', ''),
    taxiAirport: '',
    taxiLocked: false,
    shareUrl: '',
    trainingRun: { active: false, step: 0, completed: false, answers: [] },
    atisKey: '',
    atisPrev: {},
    atisDiff: { changed: false, added: 0, removed: 0, lines: [] },
    lastReplay: null,
};

const layouts = { status: 'idle', data: null };

let modal = null;
let lastMinuteAt = 0;

function bridge() {
    return window.ATC24RadarBridge || null;
}

function rows() {
    const b = bridge();
    const data = b && typeof b.getAircraft === 'function' ? b.getAircraft() : state.feed;
    return normalizeTraffic(data || {});
}

function selectedCallsign() {
    const b = bridge();
    return String((b && typeof b.getSelectedId === 'function' && b.getSelectedId()) || '').toUpperCase();
}

function station() {
    const name = document.getElementById('top-station-name');
    const value = String((name && name.textContent) || '').trim().toUpperCase();
    if (value && value !== '----') return value.replace(/[^A-Z0-9]/g, '').slice(0, 6);
    return '';
}

function currentRange() {
    const b = bridge();
    const metrics = b && typeof b.getScopeMetrics === 'function' ? b.getScopeMetrics() : null;
    const zoom = Number(metrics && metrics.zoom);
    if (Number.isFinite(zoom) && zoom > 0) return Math.max(1, Math.min(400, Math.round((20 / zoom) * 10) / 10));
    const value = Number(window.localStorage.getItem(STORE_KEYS.range));
    return Number.isFinite(value) && value > 0 ? value : 20;
}

function applyRadarZoom(targetZoom) {
    const b = bridge();
    if (!b || typeof b.setScopeZoom !== 'function') return false;
    return Boolean(b.setScopeZoom(targetZoom));
}

function selectedRow(list) {
    const wanted = selectedCallsign() || state.whatIfTarget;
    if (wanted) {
        const hit = list.find((row) => row.callsign === wanted || row.id === wanted);
        if (hit) return hit;
    }
    return list.find((row) => !row.ground) || list[0] || null;
}

function ensureLayouts() {
    if (layouts.status !== 'idle') return;
    layouts.status = 'loading';
    fetch(assetUrl('public/assets/maps/airport-layouts.json'))
        .then((response) => {
            if (!response.ok) throw new Error('layout fetch failed');
            return response.json();
        })
        .then((data) => {
            layouts.data = data && typeof data === 'object' ? data : null;
            layouts.status = layouts.data ? 'ready' : 'error';
        })
        .catch(() => {
            layouts.status = 'error';
        })
        .then(() => {
            if (state.open) render();
        });
}

function seekReplayTo(fraction) {
    const scrub = document.querySelector('.rs-scrub');
    if (!scrub) return false;
    scrub.value = String(Math.round(Math.max(0, Math.min(1, Number(fraction) || 0)) * 1000));
    scrub.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
}

const api = {
    state,
    rows,
    station,
    currentRange,
    applyRadarZoom,
    selectedRow,
    selectedCallsign,
    ensureLayouts,
    layouts: () => layouts,
    writeStore,
    refresh,
    closePanel,
    seekReplayTo,
};

const tabRenderers = [renderWhatIf, renderDeclutter, renderStrips, renderProfiles, renderEvents, renderTaxi, renderAtis, renderStats, renderTraining];

function render() {
    if (!modal) return;
    const body = modal.querySelector('.v101-body');
    const tabs = modal.querySelector('.v101-tabs');
    if (tabs) {
        tabs.innerHTML = TABS.map((label, index) =>
            `<button class="v101-tab ${state.tab === index ? 'is-on' : ''}" data-v101="tab" data-index="${index}">${label}</button>`).join('');
    }
    if (!body) return;
    const renderer = tabRenderers[state.tab] || renderTraining;
    body.innerHTML = renderer(api);
}

function refresh() {
    if (!state.open) return;
    publishActiveTaxi(state);
    render();
}

function openPanel(tabIndex) {
    if (typeof tabIndex === 'number') state.tab = Math.max(0, Math.min(TABS.length - 1, tabIndex));
    state.open = true;
    if (!modal) buildModal();
    modal.classList.add('show');
    render();
}

function closePanel() {
    state.open = false;
    if (modal) modal.classList.remove('show');
}

function handleAction(target) {
    const action = target.getAttribute('data-v101');
    if (action === 'tab') {
        state.tab = Number(target.getAttribute('data-index')) || 0;
        render();
        return;
    }
    if (action.startsWith('whatif-')) {
        if (handleWhatIf(api, action, target)) return;
    } else if (action === 'declutter-toggle') {
        handleDeclutter(api, action);
    } else if (action.startsWith('profile-')) {
        handleProfiles(api, action, target);
    } else if (action.startsWith('taxi-')) {
        handleTaxi(api, action);
    } else if (action.startsWith('training-')) {
        handleTraining(api, action, target);
    }
    refresh();
}

function buildModal() {
    modal = document.createElement('div');
    modal.id = 'v101-overlay';
    modal.innerHTML = `<div class="v101-modal" role="dialog" aria-modal="true" aria-label="V10.1 tools">
<div class="v101-head"><h2>ATC24 RADAR · V10.1 TOOLS</h2><button class="v101-close" type="button" data-v101="close">CLOSE</button></div>
<div class="v101-tabs"></div><div class="v101-body"></div></div>`;
    document.body.appendChild(modal);
    modal.addEventListener('click', (event) => {
        if (event.target === modal) {
            closePanel();
            return;
        }
        const close = event.target.closest('[data-v101="close"]');
        if (close) {
            closePanel();
            return;
        }
        const pad = event.target.closest('[data-v101-pad]');
        if (pad) {
            if (padClick(api, pad, event)) refresh();
            return;
        }
        const target = event.target.closest('[data-v101]');
        if (target) handleAction(target);
    });
    modal.addEventListener('dragstart', startStripDrag);
    modal.addEventListener('dragover', (event) => {
        const bay = event.target.closest('[data-bay]');
        if (!bay) return;
        event.preventDefault();
        bay.classList.add('is-over');
    });
    modal.addEventListener('dragleave', (event) => {
        const bay = event.target.closest('[data-bay]');
        if (bay) bay.classList.remove('is-over');
    });
    modal.addEventListener('drop', (event) => {
        const bay = event.target.closest('[data-bay]');
        if (!bay) return;
        event.preventDefault();
        let id = '';
        try { id = event.dataTransfer.getData('text/plain'); } catch (_) { id = ''; }
        if (dropStrip(api, id, bay.getAttribute('data-bay'))) refresh();
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && state.open) closePanel();
    });
}

function recordAtis(entry) {
    if (!entry || typeof entry !== 'object') return;
    const field = String(entry.airport || entry.field || entry.icao || station() || '----').toUpperCase();
    const content = typeof entry.content === 'string' && entry.content.trim()
        ? entry.content
        : (typeof entry.text === 'string' && entry.text.trim() ? entry.text : [
            entry.letter ? `ATIS ${entry.letter}` : '',
            entry.wind ? `WIND ${entry.wind}` : '',
            entry.qnh ? `QNH ${entry.qnh}` : '',
            Array.isArray(entry.dep) ? `DEP ${entry.dep.join(' ')}` : '',
            Array.isArray(entry.arr) ? `ARR ${entry.arr.join(' ')}` : '',
        ].filter(Boolean).join('\n'));
    if (!content) return;
    const previous = state.atisPrev[field];
    if (previous !== undefined && previous !== content) {
        state.atisDiff = atisDiff(previous, content);
    } else if (previous === undefined) {
        state.atisDiff = atisDiff('', content);
    }
    state.atisPrev[field] = content;
    state.atisKey = field;
    refresh();
}

function tickStats() {
    const now = Date.now();
    if (now - lastMinuteAt < 60000) return;
    lastMinuteAt = now;
    if (document.hidden || !document.getElementById('map-svg')) return;
    state.stats = recordPersonalStat(state.stats, { type: 'minute', minutes: 1, ts: now });
    writeStore(STORE_KEYS.stats, serializePersonalStats(state.stats));
}

function readSharedTaxi() {
    try {
        const raw = new URLSearchParams(window.location.search || '').get('taxi') || '';
        if (raw) return decodeTaxiRoute(raw);
    } catch (_) {
        return null;
    }
    return readActiveTaxi();
}

export function rememberV101Replay(flight) {
    if (!flight || !Array.isArray(flight.points) || flight.points.length < 2) return;
    state.lastReplay = {
        callsign: String(flight.callsign || ''),
        points: flight.points.map((point) => ({
            ts: Number(point.ts) || 0,
            x: Number(point.x) || 0,
            y: Number(point.y) || 0,
            alt: Number(point.alt) || 0,
            gs: Number(point.gs) || 0,
            hdg: Number(point.hdg) || 0,
            ground: Number(point.ground) === 1 ? 1 : 0,
            emergency: Number(point.emergency) === 1 ? 1 : 0,
        })),
        events: Array.isArray(flight.events) ? flight.events : [],
    };
    state.trainingRun = { active: false, step: 0, completed: false, answers: [] };
    writeStore(STORE_KEYS.replay, state.lastReplay);
    refresh();
}

export function initV101Tools() {
    state.declutterOn = window.localStorage.getItem(DECLUTTER_KEY) !== '0';
    state.profiles = parseProfileStore(window.localStorage.getItem(STORE_KEYS.profiles) || '');
    state.stats = parsePersonalStats(window.localStorage.getItem(STORE_KEYS.stats) || '');
    state.lastReplay = readStore(STORE_KEYS.replay, null);
    state.seenAircraft = new Set(readStore(STORE_KEYS.seen, []) || []);
    const shared = readSharedTaxi();
    if (shared) {
        state.taxi = shared;
        state.taxiAirport = shared.airport;
        state.taxiLocked = true;
        publishActiveTaxi(state);
    }

    const bar = document.getElementById('top-bar');
    if (bar && !document.getElementById('v101-tools-button')) {
        const button = document.createElement('button');
        button.id = 'v101-tools-button';
        button.type = 'button';
        button.className = 'menu-button';
        button.textContent = 'V10.1';
        button.setAttribute('aria-label', 'V10.1 tools');
        button.addEventListener('click', () => openPanel());
        bar.appendChild(button);
    }
    window.addEventListener('atasoft:feed', (event) => {
        state.feed = event.detail || {};
        const list = rows();
        let changed = false;
        for (const row of list) {
            const key = row.id || row.callsign;
            if (!key || state.seenAircraft.has(key)) continue;
            state.seenAircraft.add(key);
            state.stats = recordPersonalStat(state.stats, { type: 'track', callsign: row.callsign || key, ts: Date.now() });
            const code = row.arr || row.dep;
            if (code) state.stats = recordPersonalStat(state.stats, { type: 'airport', code, ts: Date.now() });
            changed = true;
        }
        if (changed) {
            writeStore(STORE_KEYS.stats, serializePersonalStats(state.stats));
            writeStore(STORE_KEYS.seen, Array.from(state.seenAircraft).slice(-800));
        }
        refresh();
    });
    window.addEventListener('atasoft:aircraft-selected', (event) => {
        const callsign = String((event.detail && event.detail.callsign) || event.detail || '').toUpperCase();
        if (!callsign) return;
        state.whatIfHeading = null;
        refresh();
    });
    window.addEventListener('atasoft:atis', (event) => recordAtis(event.detail));
    window.setInterval(tickStats, 15000);
    tickStats();
}
