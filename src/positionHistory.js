// ATASOFT 9.1.0 - D17 ATC position history + rating.
//
// When a session ends (pagehide / beforeunload or the END SESSION button) one
// entry is written to the local position history: station, controller, start
// and end time, duration, traffic count, landings, departures, event count,
// a 0-100 rating, its grade and a one-line summary.
//
// Pure scoring + storage adapter; tools/verify-position-history.mjs tests it.

import { formatShiftDuration } from './shiftReport.js?v=804894396';

export const POSITION_HISTORY_KEY = 'atasoft_position_history_v1';

export function scorePositionSession(session = {}) {
    const traffic = Math.max(0, Number(session.trafficCount) || 0);
    const landings = Math.max(0, Number(session.landings) || 0);
    const departures = Math.max(0, Number(session.departures) || 0);
    const rawSeconds = session.durationSeconds !== undefined && session.durationSeconds !== null
        ? Number(session.durationSeconds)
        : (Number(session.endedAt) - Number(session.startedAt)) / 1000;
    const seconds = Math.max(0, Number.isFinite(rawSeconds) ? rawSeconds : 0);
    const events = Array.isArray(session.events) ? session.events : [];
    // LANDING/DEPARTURE are routine operations already counted above; only
    // the other events (emergency, runway change, flow, incidents) affect the
    // safety part of the rating.
    const safetyEvents = events.filter(e => !['LANDING', 'DEPARTURE'].includes(String((e && e.type) || '').toUpperCase()));
    const operations = landings + departures;
    const breakdown = {
        traffic: Math.min(20, Math.round(traffic)),
        operations: Math.min(25, operations * 2),
        duration: Math.min(15, Math.round((seconds / 3600) * 5)),
        safety: Math.max(0, 25 - safetyEvents.length * 5),
        base: 15,
    };
    const score = Math.max(0, Math.min(100,
        breakdown.base + breakdown.traffic + breakdown.operations + breakdown.duration + breakdown.safety));
    let grade = 'D';
    if (score >= 90) grade = 'A+';
    else if (score >= 80) grade = 'A';
    else if (score >= 70) grade = 'B';
    else if (score >= 60) grade = 'C';
    const durationText = formatShiftDuration(seconds);
    const summary = `${String(session.station || '----').toUpperCase()}: ${traffic} aircraft, ${landings} landings, ${departures} departures, ${safetyEvents.length} event(s) in ${durationText} - score ${score} (${grade}).`;
    return { score, grade, breakdown, summary, safetyEvents: safetyEvents.length };
}

export function createPositionHistory(options = {}) {
    const key = options.storageKey || POSITION_HISTORY_KEY;
    let storage = options.storage;
    if (!storage) {
        try {
            if (typeof localStorage !== 'undefined') storage = localStorage;
        } catch (_) { storage = null; }
    }
    const memory = [];
    const read = () => {
        if (!storage) return memory.slice();
        try {
            const raw = storage.getItem(key);
            const parsed = raw ? JSON.parse(raw) : [];
            return Array.isArray(parsed) ? parsed : [];
        } catch (_) { return memory.slice(); }
    };
    const write = (list) => {
        memory.length = 0;
        memory.push(...list);
        if (!storage) return;
        try { storage.setItem(key, JSON.stringify(list.slice(0, 50))); } catch (_) { /* quota/private mode */ }
    };
    return {
        key,
        list() {
            return read().slice().sort((a, b) => (Number(b.endedAt) || 0) - (Number(a.endedAt) || 0));
        },
        record(session = {}) {
            const rating = scorePositionSession(session);
            const endedAt = Number.isFinite(Number(session.endedAt)) ? Number(session.endedAt) : Date.now();
            const startedAt = Number.isFinite(Number(session.startedAt)) ? Number(session.startedAt) : endedAt;
            const entry = {
                id: `${endedAt}-${String(session.station || '----').toUpperCase()}`,
                station: String(session.station || '----').toUpperCase(),
                controller: String(session.controller || 'Controller'),
                startedAt,
                endedAt,
                durationSeconds: Math.max(0, Math.round((endedAt - startedAt) / 1000)),
                durationText: formatShiftDuration(Math.max(0, Math.round((endedAt - startedAt) / 1000))),
                trafficCount: Math.max(0, Number(session.trafficCount) || 0),
                landings: Math.max(0, Number(session.landings) || 0),
                departures: Math.max(0, Number(session.departures) || 0),
                events: Array.isArray(session.events) ? session.events.length : 0,
                score: rating.score,
                grade: rating.grade,
                breakdown: rating.breakdown,
                summary: rating.summary,
            };
            const list = read();
            const existing = list.findIndex(item => item.id === entry.id);
            if (existing >= 0) list[existing] = entry;
            else list.unshift(entry);
            write(list);
            return entry;
        },
        clear() { write([]); },
    };
}

let moduleOptions = {};
let recordedThisSession = false;
let history = null;

function currentSnapshot() {
    if (typeof moduleOptions.getSession === 'function') return moduleOptions.getSession() || {};
    return {};
}

/** Record the current session once. Safe to call from pagehide/beforeunload. */
export function finishPositionSession() {
    if (recordedThisSession || !history) return null;
    const session = currentSnapshot();
    if (!session || !session.startedAt) return null;
    recordedThisSession = true;
    return history.record(session);
}

/**
 * Adds the POSITION HISTORY button and panel, wires pagehide/beforeunload.
 * opts.getSession() returns the current session snapshot (same fields as
 * scorePositionSession plus startedAt/endedAt).
 */
export function initPositionHistoryModule(opts = {}) {
    moduleOptions = opts || {};
    history = opts.history || createPositionHistory();
    if (typeof document === 'undefined') return { history, finish: finishPositionSession };
    const topBar = document.getElementById('top-bar');
    let button = document.getElementById('position-history-button');
    if (!button && topBar) {
        button = document.createElement('button');
        button.id = 'position-history-button';
        button.type = 'button';
        button.className = 'position-history-button';
        button.textContent = 'POSITION HISTORY';
        topBar.appendChild(button);
    }
    let overlay = document.getElementById('position-history-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'position-history-overlay';
        overlay.className = 'position-history-overlay';
        overlay.innerHTML = `
            <div class="position-history-panel" role="dialog" aria-label="ATC position history">
                <div class="position-history-head">
                    <span>ATC POSITION HISTORY</span>
                    <button type="button" class="position-history-close" aria-label="Close position history">×</button>
                </div>
                <div class="position-history-live"></div>
                <div class="position-history-list"></div>
                <div class="position-history-actions">
                    <button type="button" class="position-history-end">END SESSION &amp; SAVE</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        overlay.addEventListener('click', event => { if (event.target === overlay) overlay.classList.remove('show'); });
        overlay.querySelector('.position-history-close').addEventListener('click', () => overlay.classList.remove('show'));
        overlay.querySelector('.position-history-end').addEventListener('click', () => {
            finishPositionSession();
            renderHistory();
        });
    }
    function renderHistory() {
        const live = currentSnapshot();
        const rating = scorePositionSession({ ...live, endedAt: Date.now() });
        overlay.querySelector('.position-history-live').innerHTML = `
            <div class="position-history-card current">
                <div class="position-history-score">${rating.score}<small>${rating.grade}</small></div>
                <div class="position-history-meta"><strong>CURRENT SESSION</strong><span>${rating.summary}</span></div>
            </div>`;
        const entries = history.list();
        const listEl = overlay.querySelector('.position-history-list');
        listEl.innerHTML = entries.length ? entries.map(entry => `
            <div class="position-history-card">
                <div class="position-history-score">${entry.score}<small>${entry.grade}</small></div>
                <div class="position-history-meta">
                    <strong>${entry.station} · ${entry.durationText} · ${new Date(entry.endedAt).toISOString().slice(0, 16).replace('T', ' ')}Z</strong>
                    <span>${entry.summary}</span>
                </div>
            </div>`).join('') : '<div class="position-history-empty">No finished sessions yet. End a session to save its rating here.</div>';
    }
    function open() {
        renderHistory();
        overlay.classList.add('show');
    }
    if (button) button.addEventListener('click', open);
    if (!initPositionHistoryModule._wired) {
        initPositionHistoryModule._wired = true;
        const finish = () => { finishPositionSession(); };
        if (typeof window !== 'undefined' && window.addEventListener) {
            window.addEventListener('pagehide', finish);
            window.addEventListener('beforeunload', finish);
        }
    }
    return { history, open, finish: finishPositionSession, render: renderHistory };
}
