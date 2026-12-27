// =====================================================================
// ATASOFT ATC24 Radar - OPS panel
// ---------------------------------------------------------------------
// One small window for the controller's non-map work:
//   CONFLICTS  pairwise loss-of-separation predictions
//   SEQUENCE   arrivals and departures for the selected station, by ETA
//   HANDOVER   a one-click shift brief with copy-to-clipboard
//   TRAINING   three synthetic scenarios that use the same logic
//
// The pure arithmetic lives in src/opsCore.js. This file only reads the
// bridge main.js publishes, renders DOM, and never touches the radar's own
// aircraft/trail/label code.
// =====================================================================
import {
    normalizeTraffic,
    findConflicts,
    sequenceForAirport,
    handoverSummary,
    trainingScenario,
    TRAINING_SCENARIOS,
} from './opsCore.js?v=804894396';

const $ = (selector, root = document) => root.querySelector(selector);
const bridge = () => window.ATASOFT_OPS || null;

let panel = null;
let tab = 'conflicts';
let training = null;
let busy = false;
let lastQueue = [];

function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
}

function empty(message) {
    return node('p', 'ops-empty', message);
}

function table(headers, rows) {
    const wrap = node('div', 'ops-table-wrap');
    const t = node('table', 'ops-table');
    const thead = node('thead');
    const hr = node('tr');
    for (const h of headers) hr.appendChild(node('th', '', h));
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
    return node('td', 'ops-callsign', value || '—');
}

function statusLine(text) {
    const el = $('#ops-status');
    if (el) el.textContent = text;
}

function liveAirport(snapshot) {
    if (!snapshot) return '';
    if (snapshot.airportPosition) {
        return { ...(snapshot.airportInfo && snapshot.airportInfo[snapshot.airport] ? snapshot.airportInfo[snapshot.airport] : {}), ...snapshot.airportPosition, icao: snapshot.airport };
    }
    return snapshot.airport || '';
}

function snapshotOrNull() {
    const api = bridge();
    if (!api || typeof api.snapshot !== 'function') return null;
    try {
        return api.snapshot();
    } catch (_) {
        return null;
    }
}

function queueFromResponse(data) {
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.controllers)) return data.controllers;
    if (data && data.controllers && typeof data.controllers === 'object') return Object.values(data.controllers);
    if (data && Array.isArray(data.queue)) return data.queue;
    if (data && data.queue && typeof data.queue === 'object') return Object.values(data.queue);
    return [];
}

async function readQueue() {
    const api = bridge();
    if (!api || typeof api.getControllers !== 'function') return [];
    try {
        return queueFromResponse(await api.getControllers());
    } catch (_) {
        return [];
    }
}

function renderConflicts(traffic) {
    const target = $('#ops-conflicts');
    if (!target) return;
    target.textContent = '';
    const list = findConflicts(traffic, { horizonSec: 90, minSepNM: 3, minSepFt: 1000, maxRangeNm: 80 });
    if (!list.length) {
        target.appendChild(empty('No predicted loss of separation inside 3 NM / 1000 ft.'));
        return;
    }
    target.appendChild(table(
        ['A', 'B', 'Now', 'CPA', 'Vertical', 'Time'],
        list.slice(0, 24).map((c) => [
            callsignCell(c.callsignA),
            callsignCell(c.callsignB),
            `${c.currentNm ?? c.horizontalNm} NM`,
            `${c.horizontalNm} NM`,
            `${c.verticalFt} ft`,
            `${c.timeToLossSec} s`,
        ]),
    ));
}

function sequenceBlock(title, rows, kind) {
    const section = node('section', 'ops-sequence-section');
    section.appendChild(node('h4', '', title));
    if (!rows.length) {
        section.appendChild(empty(`No ${kind} within 60 NM.`));
        return section;
    }
    section.appendChild(table(
        ['Callsign', 'Type', 'Alt', 'Speed', 'Distance', 'ETA', 'Phase'],
        rows.slice(0, 18).map((ac) => [
            callsignCell(ac.callsign),
            ac.type || '—',
            ac.altitudeFt === null || ac.altitudeFt === undefined ? '—' : `${Math.round(ac.altitudeFt)} ft`,
            `${Math.round(ac.speedKt || 0)} kt`,
            ac.distanceNm === null ? '—' : `${ac.distanceNm} NM`,
            ac.etaMin === null ? '—' : `${ac.etaMin} min`,
            ac.phase || (ac.onGround ? 'ground' : '—'),
        ]),
    ));
    return section;
}

function renderSequence(traffic, airport) {
    const target = $('#ops-sequence');
    if (!target) return;
    target.textContent = '';
    const seq = sequenceForAirport(traffic, airport, { radiusNm: 60 });
    target.appendChild(sequenceBlock('ARRIVALS', seq.arrivals, 'arrivals'));
    target.appendChild(sequenceBlock('DEPARTURES', seq.departures, 'departures'));
}

function renderHandover(snapshot, traffic, queue, airport, atis, alerts, levels) {
    const target = $('#ops-handover');
    if (!target) return;
    target.textContent = '';
    const summary = handoverSummary({
        aircraft: traffic,
        airport,
        atis,
        queue,
        alerts,
        clearedLevels: levels,
        now: snapshot && snapshot.now,
    });

    const stats = node('div', 'ops-stats');
    const entries = [
        ['Traffic', summary.stats.total],
        ['Airborne', summary.stats.airborne],
        ['Ground', summary.stats.ground],
        ['Arrivals', summary.stats.arrivals],
        ['Departures', summary.stats.departures],
        ['Conflicts', summary.stats.conflicts],
        ['Queue', summary.stats.queue],
        ['Cleared', summary.stats.cleared],
    ];
    for (const [label, value] of entries) {
        const card = node('div', 'ops-stat');
        card.appendChild(node('span', 'ops-stat-value', value));
        card.appendChild(node('span', 'ops-stat-label', label));
        stats.appendChild(card);
    }
    target.appendChild(stats);

    const top = node('div', 'ops-handover-grid');
    const arr = node('div');
    arr.appendChild(node('h4', '', 'Next arrivals'));
    arr.appendChild(summary.arrivals.length
        ? table(['Callsign', 'ETA', 'Distance'], summary.arrivals.slice(0, 5).map((a) => [callsignCell(a.callsign), a.etaMin === null ? '—' : `${a.etaMin} min`, a.distanceNm === null ? '—' : `${a.distanceNm} NM`]))
        : empty('No arrivals in the snapshot.'));
    const dep = node('div');
    dep.appendChild(node('h4', '', 'Departures'));
    dep.appendChild(summary.departures.length
        ? table(['Callsign', 'State', 'Distance'], summary.departures.slice(0, 5).map((d) => [callsignCell(d.callsign), d.phase || '—', d.distanceNm === null ? '—' : `${d.distanceNm} NM`]))
        : empty('No departures in the snapshot.'));
    top.appendChild(arr);
    top.appendChild(dep);
    target.appendChild(top);

    const brief = node('pre', 'ops-brief');
    brief.textContent = summary.text;
    target.appendChild(brief);
    const copy = node('button', 'ops-action', 'COPY BRIEF');
    copy.type = 'button';
    copy.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(summary.text);
            copy.textContent = 'COPIED';
            setTimeout(() => { copy.textContent = 'COPY BRIEF'; }, 1500);
        } catch (_) {
            const range = document.createRange();
            range.selectNodeContents(brief);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
            copy.textContent = 'SELECTED';
        }
    });
    target.appendChild(copy);
}

function renderTrainingHome() {
    const target = $('#ops-training');
    if (!target) return;
    target.textContent = '';
    target.appendChild(node('p', 'ops-lead', 'Synthetic traffic for practice. The live radar is not changed. Choose a scenario, then use the CONFLICTS, SEQUENCE and HANDOVER tabs.'));
    const grid = node('div', 'ops-scenarios');
    for (const key of Object.keys(TRAINING_SCENARIOS)) {
        const scenario = TRAINING_SCENARIOS[key];
        const card = node('button', 'ops-scenario');
        card.type = 'button';
        card.appendChild(node('strong', '', scenario.title));
        card.appendChild(node('span', '', scenario.brief));
        card.addEventListener('click', () => startTraining(key));
        grid.appendChild(card);
    }
    target.appendChild(grid);
    if (training) {
        const back = node('button', 'ops-action', 'BACK TO LIVE DATA');
        back.type = 'button';
        back.addEventListener('click', stopTraining);
        target.appendChild(back);
    }
}

function renderTrainingNotes() {
    const target = $('#ops-training');
    if (!target || !training) return;
    target.textContent = '';
    const header = node('div', 'ops-training-head');
    header.appendChild(node('strong', '', training.title));
    const live = node('button', 'ops-action ops-action--quiet', 'STOP TRAINING');
    live.type = 'button';
    live.addEventListener('click', stopTraining);
    header.appendChild(live);
    target.appendChild(header);
    target.appendChild(node('p', 'ops-lead', training.brief));
    const ul = node('ul', 'ops-notes');
    for (const note of training.notes || []) ul.appendChild(node('li', '', note));
    target.appendChild(ul);
}

function startTraining(id) {
    const scenario = trainingScenario(id);
    if (!scenario) return;
    training = scenario;
    tab = 'conflicts';
    setTab('conflicts');
    statusLine('TRAINING');
    renderAll();
}

function stopTraining() {
    training = null;
    statusLine('LIVE');
    renderAll();
}

function renderAll() {
    const snapshot = snapshotOrNull();
    const liveTraffic = snapshot ? normalizeTraffic(snapshot.aircraft) : [];
    const traffic = training ? normalizeTraffic(training.aircraft) : liveTraffic;
    const airport = training ? training.airport : liveAirport(snapshot);
    const atis = training ? training.atis : (snapshot ? snapshot.atis : null);
    const alerts = training ? training.alerts : (snapshot ? snapshot.alerts : []);
    const levels = training ? training.clearedLevels : (snapshot ? snapshot.clearedLevels : []);
    const queue = training ? training.queue : lastQueue;

    renderConflicts(traffic);
    renderSequence(traffic, airport);
    renderHandover(snapshot, traffic, queue, airport, atis, alerts, levels);
    if (training) renderTrainingNotes();
    else renderTrainingHome();
    const stamp = $('#ops-updated');
    if (stamp) stamp.textContent = new Date().toLocaleTimeString();
}

function setTab(next) {
    tab = next;
    for (const button of panel ? panel.querySelectorAll('[data-ops-tab]') : []) {
        button.classList.toggle('is-active', button.dataset.opsTab === next);
    }
    for (const section of panel ? panel.querySelectorAll('[data-ops-panel]') : []) {
        section.hidden = section.dataset.opsPanel !== next;
    }
}

async function refresh() {
    if (!panel || panel.hidden || busy || document.hidden) return;
    busy = true;
    try {
        if (!training) lastQueue = await readQueue();
        renderAll();
        if (training) statusLine('TRAINING');
    } finally {
        busy = false;
    }
}

function openPanel() {
    if (!panel) return;
    panel.hidden = false;
    const button = $('#ops-button');
    if (button) button.classList.add('is-active');
    refresh();
}

function closePanel() {
    if (!panel) return;
    panel.hidden = true;
    const button = $('#ops-button');
    if (button) button.classList.remove('is-active');
}

function buildPanel() {
    if (panel) return;
    panel = node('div', 'ops-overlay');
    panel.id = 'ops-overlay';
    panel.hidden = true;
    panel.innerHTML = `
        <div class="ops-card" role="dialog" aria-label="Operations assistant">
            <header class="ops-header">
                <div>
                    <strong>OPS</strong>
                    <span>Conflict · sequence · handover · training</span>
                </div>
                <button type="button" class="ops-close" aria-label="Close OPS panel">✕</button>
            </header>
            <div class="ops-toolbar">
                <label class="ops-toggle"><input type="checkbox" id="ops-predicted"> Predicted track</label>
                <label class="ops-minutes">Minutes
                    <select id="ops-predicted-minutes">
                        <option value="1">1</option>
                        <option value="2" selected>2</option>
                        <option value="3">3</option>
                        <option value="5">5</option>
                    </select>
                </label>
                <span id="ops-status" class="ops-status">LIVE</span>
                <span id="ops-updated" class="ops-updated"></span>
            </div>
            <nav class="ops-tabs" aria-label="OPS sections">
                <button type="button" data-ops-tab="conflicts" class="is-active">CONFLICTS</button>
                <button type="button" data-ops-tab="sequence">SEQUENCE</button>
                <button type="button" data-ops-tab="handover">HANDOVER</button>
                <button type="button" data-ops-tab="training">TRAINING</button>
            </nav>
            <div class="ops-body">
                <section data-ops-panel="conflicts" id="ops-conflicts"></section>
                <section data-ops-panel="sequence" id="ops-sequence" hidden></section>
                <section data-ops-panel="handover" id="ops-handover" hidden></section>
                <section data-ops-panel="training" id="ops-training" hidden></section>
            </div>
        </div>`;
    document.body.appendChild(panel);

    $('.ops-close', panel).addEventListener('click', closePanel);
    for (const button of panel.querySelectorAll('[data-ops-tab]')) {
        button.addEventListener('click', () => {
            setTab(button.dataset.opsTab);
            if (button.dataset.opsTab === 'training' && !training) renderTrainingHome();
        });
    }
    const predicted = $('#ops-predicted', panel);
    const minutes = $('#ops-predicted-minutes', panel);
    try {
        predicted.checked = localStorage.getItem('atasoft_ops_predicted') === 'true';
        const saved = parseInt(localStorage.getItem('atasoft_ops_predicted_minutes'), 10);
        if ([1, 2, 3, 5].includes(saved)) minutes.value = String(saved);
    } catch (_) {}
    const applyTrack = () => {
        try {
            localStorage.setItem('atasoft_ops_predicted', predicted.checked ? 'true' : 'false');
            localStorage.setItem('atasoft_ops_predicted_minutes', minutes.value);
        } catch (_) {}
        const api = bridge();
        if (api && typeof api.setPredictedTrack === 'function') {
            api.setPredictedTrack(predicted.checked, Number(minutes.value));
        }
    };
    predicted.addEventListener('change', applyTrack);
    minutes.addEventListener('change', applyTrack);
    applyTrack();
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !panel.hidden) closePanel();
    });
    setInterval(refresh, 1800);
}

function mount() {
    if (!bridge()) {
        setTimeout(mount, 120);
        return;
    }
    if ($('#ops-button')) return;
    const replay = $('#replay-button');
    const button = node('button', 'menu-button', 'OPS');
    button.id = 'ops-button';
    button.type = 'button';
    button.title = 'Operations assistant - conflicts, sequence, shift handover and training';
    button.addEventListener('click', () => {
        if (!panel) buildPanel();
        if (panel.hidden) openPanel();
        else closePanel();
    });
    if (replay && replay.parentNode) replay.parentNode.insertBefore(button, replay.nextSibling);
    else document.body.appendChild(button);
}

mount();
