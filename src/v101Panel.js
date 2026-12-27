import {
    normalizeTraffic,
    whatIfVector,
    declutterState,
    declutterTagLines,
    parseStrips,
    serializeStrips,
    moveStrip,
    buildFlightStrips,
    controllerProfileSlot,
    saveControllerProfile,
    loadControllerProfile,
    parseProfileStore,
    serializeProfileStore,
    replayTimelineEvents,
    replayEventPercent,
    createTaxiRoute,
    addTaxiPoint,
    undoTaxiPoint,
    taxiRouteLengthNm,
    encodeTaxiRoute,
    decodeTaxiRoute,
    taxiShareUrl,
    atisDiff,
    parsePersonalStats,
    serializePersonalStats,
    recordPersonalStat,
    personalStatsSummary,
    trainingFromReplay,
} from './v101Tools.js?v=804894396';

const TABS = ['WHAT-IF', 'DECLUTTER', 'STRIPS', 'PROFILES', 'EVENTS', 'TAXI', 'ATIS DIFF', 'STATS', 'TRAINING'];
const BAYS = ['DEP', 'TAXI', 'ARR'];
const SLOTS = ['GND', 'TWR', 'CTR'];
const KEYS = {
    profiles: 'atasoft_v101_profiles',
    strips: 'atasoft_v101_strips',
    stats: 'atasoft_v101_stats',
    declutter: 'atasoft_v101_declutter',
    replay: 'atasoft_v101_replay',
    range: 'atasoft_v101_range',
};

const state = {
    open: false,
    tab: 0,
    feed: {},
    whatIfHeading: null,
    whatIfTarget: '',
    declutterOn: true,
    profileSlot: 'GND',
    profiles: {},
    stats: { aircraft: {}, airports: {}, minutes: 0, updatedAt: 0 },
    seenAircraft: new Set(),
    taxi: createTaxiRoute('TAXI', ''),
    taxiAirport: '',
    taxiLocked: false,
    shareUrl: '',
    trainingRun: { active: false, step: 0, completed: false },
    atisKey: '',
    atisPrev: {},
    atisDiff: { changed: false, added: 0, removed: 0, lines: [] },
    lastReplay: null,
};

let modal = null;
let lastMinuteAt = 0;

function esc(value) {
    return String(value === undefined || value === null ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function bridge() {
    return window.ATC24RadarBridge || null;
}

function readStore(key, fallback) {
    try {
        const raw = window.localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
        return fallback;
    }
}

function writeStore(key, value) {
    try {
        window.localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    } catch (_) {
        void 0;
    }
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
    const value = Number(window.localStorage.getItem(KEYS.range));
    return Number.isFinite(value) && value > 0 ? value : 20;
}

function applyRadarZoom(targetZoom) {
    const svg = document.getElementById('map-svg');
    const b = bridge();
    if (!svg || !b || typeof b.getScopeMetrics !== 'function') return false;
    const read = () => Number((b.getScopeMetrics() || {}).zoom) || 0;
    for (let i = 0; i < 80; i += 1) {
        const current = read();
        if (!(current > 0) || Math.abs(current - targetZoom) / targetZoom < 0.03) return true;
        const rect = svg.getBoundingClientRect();
        const point = { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2, bubbles: true, cancelable: true };
        const direction = current < targetZoom ? -1 : 1;
        svg.dispatchEvent(new WheelEvent('wheel', { ...point, deltaY: direction * 100 }));
        if (read() === current) {
            svg.dispatchEvent(new WheelEvent('wheel', { ...point, deltaY: -direction * 100 }));
            if (read() === current) return false;
        }
    }
    return false;
}

function selectedRow(list) {
    const wanted = selectedCallsign() || state.whatIfTarget;
    if (wanted) {
        const hit = list.find((row) => row.callsign === wanted || row.id === wanted);
        if (hit) return hit;
    }
    return list.find((row) => !row.ground) || list[0] || null;
}

function fmtOffset(seconds) {
    const value = Math.max(0, Math.round(seconds));
    const m = Math.floor(value / 60);
    const s = value % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function ensureStyle() {
    if (document.getElementById('v101-style')) return;
    const style = document.createElement('style');
    style.id = 'v101-style';
    style.textContent = `
#v101-tools-button { color: #f7d36a; }
#v101-overlay { position: fixed; inset: 0; z-index: 9500; display: none; align-items: center; justify-content: center; background: rgba(3, 6, 10, 0.78); }
#v101-overlay.show { display: flex; }
#v101-overlay .v101-modal { width: min(940px, 94vw); height: min(700px, 90vh); background: #0b1017; border: 1px solid rgba(247, 211, 106, 0.45); border-radius: 12px; color: #d8e1ea; display: flex; flex-direction: column; font: 13px/1.45 "Segoe UI", sans-serif; box-shadow: 0 18px 60px rgba(0, 0, 0, 0.55); }
#v101-overlay .v101-head { display: flex; align-items: center; justify-content: space-between; padding: 12px 16px; border-bottom: 1px solid rgba(255, 255, 255, 0.08); }
#v101-overlay .v101-head h2 { margin: 0; font-size: 14px; letter-spacing: 0.08em; color: #f7d36a; }
#v101-overlay .v101-close { background: transparent; border: 1px solid rgba(255, 255, 255, 0.18); color: #d8e1ea; border-radius: 6px; padding: 3px 10px; cursor: pointer; }
#v101-overlay .v101-tabs { display: flex; flex-wrap: wrap; gap: 4px; padding: 10px 16px 0; }
#v101-overlay .v101-tab { background: #121a24; border: 1px solid rgba(255, 255, 255, 0.08); color: #93a2b2; border-radius: 6px; padding: 5px 9px; font-size: 11px; letter-spacing: 0.05em; cursor: pointer; }
#v101-overlay .v101-tab.is-on { border-color: #f7d36a; color: #f7d36a; background: rgba(247, 211, 106, 0.12); }
#v101-overlay .v101-body { flex: 1; overflow: auto; padding: 14px 16px 18px; }
#v101-overlay .v101-card { background: #101823; border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 9px; padding: 12px 14px; }
#v101-overlay .v101-btn { background: #131d29; border: 1px solid rgba(255, 255, 255, 0.14); color: #d8e1ea; border-radius: 6px; padding: 5px 10px; font-size: 12px; cursor: pointer; margin: 2px 4px 2px 0; }
#v101-overlay .v101-btn.primary { background: #f7d36a; border-color: #f7d36a; color: #0b1017; font-weight: 600; }
#v101-overlay .v101-btn:disabled { opacity: 0.4; cursor: default; }
#v101-overlay .v101-gold { color: #f7d36a; }
#v101-overlay .v101-cyan { color: #6fd6e8; }
#v101-overlay .v101-ok { color: #64d38a; }
#v101-overlay .v101-warn { color: #f5a623; }
#v101-overlay .v101-danger { color: #ff6b6b; }
#v101-overlay .v101-dim { color: #8fa0b2; }
#v101-overlay .v101-muted { color: #6c7c8d; font-size: 11.5px; }
#v101-overlay .v101-row { margin: 4px 0; }
#v101-overlay .v101-bays { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
#v101-overlay .v101-bay { background: #0d141e; border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 8px; min-height: 340px; padding: 8px; }
#v101-overlay .v101-bay.is-over { border-color: #f7d36a; }
#v101-overlay .v101-strip { background: #142030; border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 6px; padding: 6px 8px; margin-bottom: 6px; cursor: grab; }
#v101-overlay .v101-strip.is-emergency { border-color: #ff6b6b; color: #ff9c9c; }
#v101-overlay .v101-pad { position: relative; width: min(560px, 100%); height: 300px; background: #060b12; border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 8px; background-image: linear-gradient(rgba(255,255,255,0.07) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.07) 1px, transparent 1px); background-size: 10% 16.66%; cursor: crosshair; margin: 8px 0; }
#v101-overlay .v101-pad svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
#v101-overlay .v101-bar { position: relative; height: 8px; background: rgba(255, 255, 255, 0.1); border-radius: 4px; margin: 8px 0 14px; }
#v101-overlay .v101-marker { position: absolute; top: -3px; width: 12px; height: 12px; margin-left: -6px; border-radius: 50%; }
`;
    document.head.appendChild(style);
}

function renderWhatIf(list) {
    const target = selectedRow(list);
    if (!target) return '<div class="v101-card">NO LIVE TRAFFIC. SELECT AN AIRCRAFT ON THE SCOPE FIRST.</div>';
    if (state.whatIfHeading === null) state.whatIfHeading = target.heading;
    const result = whatIfVector(target, list, state.whatIfHeading);
    const chips = [-30, -10, 10, 30].map((delta) =>
        `<button class="v101-btn" data-v101="whatif-delta" data-delta="${delta}">${delta > 0 ? '+' : ''}${delta}</button>`).join('');
    const conflicts = result.conflicts.map((item) => {
        const isNew = result.created.some((created) => created.callsign === item.callsign);
        return `<div class="v101-row ${isNew ? 'v101-danger' : 'v101-warn'}">${isNew ? 'NEW CONFLICT' : 'CONFLICT'} ${esc(item.callsign)} · ${item.nm.toFixed(1)} NM · ${item.seconds} s</div>`;
    }).join('');
    const resolved = result.resolved.map((name) => `<div class="v101-row v101-ok">RESOLVED ${esc(name)} · no longer in conflict with this heading</div>`).join('');
    return `<div class="v101-card">
<div class="v101-gold v101-row"><b>WHAT-IF VECTOR</b> · preview conflicts before the heading is issued</div>
<div class="v101-row">AIRCRAFT <b>${esc(target.callsign)}</b> · ${target.altitude} FT · HDG ${String(target.heading).padStart(3, '0')} · ${target.speed} KT</div>
<div class="v101-row">${chips}<button class="v101-btn" data-v101="whatif-reset">RESET</button>
<button class="v101-btn primary" data-v101="whatif-apply">SET HDG ${String(result.heading).padStart(3, '0')}</button></div>
<div class="v101-row ${result.conflicts.length ? 'v101-warn' : 'v101-ok'}"><b>PROPOSED HDG ${String(result.heading).padStart(3, '0')} · WINDOW 90 S · ${result.conflicts.length ? 'MIN CPA ' + result.minNm.toFixed(1) + ' NM' : 'NO CONFLICT'} · ${result.conflicts.length} CONFLICT(S)</b></div>
${conflicts}${resolved}
${!result.conflicts.length && !result.resolved.length ? '<div class="v101-row v101-dim">This vector creates no conflict in the 90 second window.</div>' : ''}
<div class="v101-row v101-muted">Vector end point (90 s): ${result.path[1].x.toFixed(1)}, ${result.path[1].y.toFixed(1)}</div>
</div>`;
}

function renderDeclutter(list) {
    const computed = declutterState({ rangeNm: currentRange(), trafficCount: list.length });
    const effective = state.declutterOn ? computed : { level: 'full', showType: true, showSpeed: true, showAltitude: true, hideTags: false };
    const wanted = selectedCallsign();
    const preview = list.slice(0, 14).map((row) => {
        const selected = Boolean(wanted) && row.callsign === wanted;
        if (effective.hideTags && !selected) return '';
        const tags = declutterTagLines(row, selected, effective);
        if (!tags.length) return '';
        return `<div class="v101-row ${selected ? 'v101-gold' : 'v101-dim'}">${esc(tags.join(' · '))}</div>`;
    }).join('');
    return `<div class="v101-card">
<div class="v101-gold v101-row"><b>SMART DECLUTTER</b> · tag detail follows zoom range and traffic density</div>
<div class="v101-row"><button class="v101-btn ${state.declutterOn ? 'primary' : ''}" data-v101="declutter-toggle">AUTO: ${state.declutterOn ? 'ON' : 'OFF'}</button></div>
<div class="v101-row">RANGE ${Number(currentRange()).toFixed(0)} NM · TRAFFIC ${list.length} · LEVEL <b>${esc(effective.level.toUpperCase())}</b></div>
<div class="v101-row v101-dim">TYPE ${effective.showType ? 'SHOWN' : 'HIDDEN'} · SPEED ${effective.showSpeed ? 'SHOWN' : 'HIDDEN'} · ALTITUDE ${effective.showAltitude ? 'SHOWN' : 'HIDDEN'} · TAG HIDING ${effective.hideTags ? 'ON' : 'OFF'}</div>
<div class="v101-row v101-muted">TAG PREVIEW</div>${preview || '<div class="v101-row v101-muted">NO LIVE TRAFFIC.</div>'}
</div>`;
}

function stripBoard(list) {
    const saved = window.localStorage.getItem(KEYS.strips) || '';
    let board = parseStrips(saved, list, station());
    if (!saved) board = buildFlightStrips(list, station());
    return board;
}

function renderStrips(list) {
    const board = stripBoard(list);
    const cols = BAYS.map((bay) => {
        const cards = board[bay].map((strip) => `<div class="v101-strip ${strip.emergency ? 'is-emergency' : ''}" draggable="true" data-strip="${esc(strip.id)}">
<b>${esc(strip.callsign)}</b><br><span class="v101-dim">${esc(strip.type || '----')} · ${strip.altitude} FT${strip.emergency ? ' · EMERGENCY' : ''}</span></div>`).join('') || '<div class="v101-muted">EMPTY BAY</div>';
        return `<div class="v101-bay" data-bay="${bay}"><div class="v101-row ${bay === 'ARR' ? 'v101-ok' : bay === 'TAXI' ? 'v101-cyan' : 'v101-gold'}"><b>${bay} ${board[bay].length}</b></div>${cards}</div>`;
    }).join('');
    return `<div class="v101-card"><div class="v101-gold v101-row"><b>ELECTRONIC FLIGHT STRIPS - ${esc(station() || 'FIELD')}</b> · drag a strip card into another bay</div>
<div class="v101-row v101-muted">Departure, taxi and arrival bays stay in step with the live feed; saved in this browser.</div>
<div class="v101-bays">${cols}</div></div>`;
}

function renderProfiles(list) {
    const slot = state.profileSlot;
    const saved = loadControllerProfile(state.profiles, slot);
    const chips = SLOTS.map((name) => `<button class="v101-btn ${slot === name ? 'primary' : ''}" data-v101="profile-slot" data-slot="${name}">${name}</button>`).join('');
    return `<div class="v101-card">
<div class="v101-gold v101-row"><b>CONTROLLER PROFILES</b> · separate radar layout for GND, TWR and CTR</div>
<div class="v101-row">${chips}<button class="v101-btn" data-v101="profile-auto">AUTO SLOT: ${esc(controllerProfileSlot(slot))}</button></div>
<div class="v101-row">SLOT <b>${slot}</b> · CURRENT RANGE ${Number(currentRange()).toFixed(1)} NM</div>
<div class="v101-row ${saved ? 'v101-cyan' : 'v101-muted'}">${saved ? `SAVED RANGE ${saved.range.toFixed(1)} NM` : 'NO SAVED LAYOUT FOR THIS POSITION'}</div>
<div class="v101-row"><button class="v101-btn primary" data-v101="profile-save">SAVE CURRENT LAYOUT</button>
<button class="v101-btn" data-v101="profile-load" ${saved ? '' : 'disabled'}>LOAD SAVED LAYOUT</button></div>
<div class="v101-row v101-muted">A profile stores the radar range and declutter mode for that position; loading applies them to this browser.</div>
</div>`;
}

function renderEvents() {
    const replay = state.lastReplay;
    if (!replay || !Array.isArray(replay.points) || replay.points.length < 2) {
        return '<div class="v101-card"><div class="v101-gold v101-row"><b>REPLAY EVENTS</b></div><div class="v101-row">LOAD A REPLAY FLIGHT FROM THE REPLAY ARCHIVE TO SEE EMERGENCY, CONFLICT, LANDING AND GO-AROUND MARKERS.</div></div>';
    }
    const events = replayTimelineEvents(replay.points, replay.events || []);
    const first = Number(replay.points[0].ts) || 0;
    const last = Number(replay.points[replay.points.length - 1].ts) || 0;
    const colors = { emergency: '#ff6b6b', conflict: '#f5a623', landing: '#64d38a', 'go-around': '#6fd6e8' };
    const markers = events.map((event) => `<span class="v101-marker" style="left:${replayEventPercent(event, first, last)}%;background:${colors[event.type] || '#f7d36a'}" title="${esc(event.label)}"></span>`).join('');
    const list = events.map((event) => `<div class="v101-row" style="color:${colors[event.type] || '#f7d36a'}">+${fmtOffset(event.ts - first)} · ${esc(event.label)}</div>`).join('');
    return `<div class="v101-card"><div class="v101-gold v101-row"><b>REPLAY EVENTS - ${esc(replay.callsign || '')}</b> · ${fmtOffset(last - first)} · ${events.length} EVENT(S)</div>
<div class="v101-bar">${markers}</div>${list || '<div class="v101-row v101-muted">NO EVENT IN THIS RECORDING.</div>'}</div>`;
}

function renderTaxi(list) {
    const target = selectedRow(list);
    const callsign = target ? target.callsign : (selectedCallsign() || 'TAXI');
    const field = station();
    if (!state.taxiLocked && (state.taxi.callsign !== callsign || state.taxiAirport !== field)) {
        state.taxi = createTaxiRoute(callsign, field);
        state.taxiAirport = field;
        state.shareUrl = '';
    }
    const pts = state.taxi.points.map((point) => `${point.x},${point.y}`).join(' ');
    const circles = state.taxi.points.map((point, index) => `<circle cx="${point.x}" cy="${point.y}" r="${index === 0 ? 2.2 : 1.8}" fill="${index === 0 ? '#64d38a' : '#f7d36a'}" />`).join('');
    return `<div class="v101-card">
<div class="v101-gold v101-row"><b>TAXI ROUTE DRAWING</b> · aircraft-specific route for ${esc(state.taxi.callsign)} at ${esc(state.taxi.airport || '----')}</div>
<div class="v101-row">POINTS <b>${state.taxi.points.length}</b> · LENGTH <b>${taxiRouteLengthNm(state.taxi).toFixed(2)} NM</b></div>
<div class="v101-pad" data-v101-pad><svg viewBox="0 0 100 100" preserveAspectRatio="none">${pts ? `<polyline points="${pts}" fill="none" stroke="#f7d36a" stroke-width="1.4" vector-effect="non-scaling-stroke" />` : ''}${circles}</svg></div>
<div class="v101-row"><button class="v101-btn" data-v101="taxi-undo" ${state.taxi.points.length ? '' : 'disabled'}>UNDO</button>
<button class="v101-btn" data-v101="taxi-clear" ${state.taxi.points.length ? '' : 'disabled'}>CLEAR</button>
<button class="v101-btn primary" data-v101="taxi-share" ${state.taxi.points.length ? '' : 'disabled'}>COPY SHARE LINK</button></div>
${state.shareUrl ? `<div class="v101-row v101-cyan" style="word-break:break-all">${esc(state.shareUrl)}</div>` : '<div class="v101-row v101-muted">Click the grid to add route points. The share link carries the callsign, airport and points.</div>'}
</div>`;
}

function renderAtis() {
    const diff = state.atisDiff;
    const lines = (diff.lines || []).map((line) => `<div class="v101-row ${line.kind === 'added' ? 'v101-ok' : line.kind === 'removed' ? 'v101-danger' : 'v101-dim'}">${line.kind === 'added' ? '+ ' : line.kind === 'removed' ? '- ' : '  '}${esc(line.text)}</div>`).join('');
    return `<div class="v101-card">
<div class="v101-gold v101-row"><b>ATIS DIFFERENCES</b> · old and new report lines are colour coded</div>
<div class="v101-row">WATCHING <b>${esc(state.atisKey || '----')}</b> · ${diff.changed ? `+${diff.added} ADDED / -${diff.removed} REMOVED` : 'NO CHANGE SINCE PREVIOUS REPORT'}</div>
${lines || '<div class="v101-row v101-muted">WAITING FOR THE NEXT ATIS REPORT.</div>'}
</div>`;
}

function renderStats() {
    const summary = personalStatsSummary(state.stats);
    const airports = summary.topAirports.map((item) => `<div class="v101-row">${esc(item.code)} · ${item.count} FLIGHT(S)</div>`).join('') || '<div class="v101-row v101-muted">NO AIRPORT ACTIVITY RECORDED YET.</div>';
    return `<div class="v101-card">
<div class="v101-gold v101-row"><b>PERSONAL STATISTICS</b> · kept in this browser</div>
<div class="v101-row">AIRCRAFT CONTROLLED <b>${summary.controlled}</b></div>
<div class="v101-row">WORK TIME <b>${summary.minutes} MIN</b></div>
<div class="v101-row v101-muted">TOP AIRPORTS</div>${airports}
</div>`;
}

function renderTraining() {
    const replay = state.lastReplay;
    const scenario = replay ? trainingFromReplay(replay, replay.points || []) : null;
    if (!scenario) {
        return '<div class="v101-card"><div class="v101-gold v101-row"><b>TRAINING FROM REPLAY</b></div><div class="v101-row">LOAD A REPLAY FLIGHT FIRST; THE RECORDING BECOMES AN INTERACTIVE TRAINING SCENARIO.</div></div>';
    }
    const run = state.trainingRun;
    const activeStep = Math.min(run.step, scenario.steps.length - 1);
    const steps = scenario.steps.map((step, index) => {
        const marker = run.active && index < run.step ? '✓ ' : run.active && index === activeStep && !run.completed ? '▶ ' : '';
        const tone = run.active && index === activeStep && !run.completed ? 'v101-gold' : (run.active && index < run.step ? 'v101-ok' : '');
        return `<div class="v101-row ${tone}">${marker}${index + 1}. ${esc(step.instruction)}</div>`;
    }).join('');
    const progress = run.active
        ? (run.completed
            ? `<div class="v101-row v101-ok"><b>SCENARIO COMPLETE · ${scenario.steps.length}/${scenario.steps.length} STEPS</b></div><button class="v101-btn primary" data-v101="training-restart">RESTART</button>`
            : `<div class="v101-row v101-cyan"><b>STEP ${run.step + 1} OF ${scenario.steps.length}</b></div><button class="v101-btn primary" data-v101="training-next">COMPLETE STEP</button> <button class="v101-btn" data-v101="training-restart">RESTART</button>`)
        : '<div class="v101-row"><button class="v101-btn primary" data-v101="training-start">START TRAINING</button></div>';
    return `<div class="v101-card">
<div class="v101-gold v101-row"><b>${esc(scenario.title)}</b></div>
<div class="v101-row v101-dim">DURATION ${fmtOffset(scenario.durationSec)} · ${scenario.traffic.length} TRAFFIC SAMPLE(S) · ${scenario.events.length} EVENT(S)</div>
<div class="v101-row v101-muted">SCENARIO STEPS</div>${steps}
<div class="v101-row v101-cyan">EVENTS ${esc(scenario.events.join(' · ') || 'NONE')}</div>
${progress}
</div>`;
}

function render() {
    if (!modal) return;
    const body = modal.querySelector('.v101-body');
    const tabs = modal.querySelector('.v101-tabs');
    if (tabs) {
        tabs.innerHTML = TABS.map((label, index) =>
            `<button class="v101-tab ${state.tab === index ? 'is-on' : ''}" data-v101="tab" data-index="${index}">${label}</button>`).join('');
    }
    if (!body) return;
    const list = rows();
    if (state.tab === 0) body.innerHTML = renderWhatIf(list);
    else if (state.tab === 1) body.innerHTML = renderDeclutter(list);
    else if (state.tab === 2) body.innerHTML = renderStrips(list);
    else if (state.tab === 3) body.innerHTML = renderProfiles(list);
    else if (state.tab === 4) body.innerHTML = renderEvents();
    else if (state.tab === 5) body.innerHTML = renderTaxi(list);
    else if (state.tab === 6) body.innerHTML = renderAtis();
    else if (state.tab === 7) body.innerHTML = renderStats();
    else body.innerHTML = renderTraining();
}

function refresh() {
    if (state.open) render();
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

function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).catch(() => {});
    }
}

function handleAction(target) {
    const action = target.getAttribute('data-v101');
    const list = rows();
    if (action === 'tab') {
        state.tab = Number(target.getAttribute('data-index')) || 0;
    } else if (action === 'whatif-delta') {
        const row = selectedRow(list);
        if (row) {
            const base = state.whatIfHeading === null ? row.heading : state.whatIfHeading;
            state.whatIfHeading = ((base + Number(target.getAttribute('data-delta')) + 360) % 360 + 360) % 360;
        }
    } else if (action === 'whatif-reset') {
        const row = selectedRow(list);
        state.whatIfHeading = row ? row.heading : null;
    } else if (action === 'whatif-apply') {
        const row = selectedRow(list);
        if (row && state.whatIfHeading !== null) state.whatIfTarget = row.id;
    } else if (action === 'declutter-toggle') {
        state.declutterOn = !state.declutterOn;
        writeStore(KEYS.declutter, state.declutterOn ? '1' : '0');
    } else if (action === 'profile-slot') {
        state.profileSlot = String(target.getAttribute('data-slot') || 'GND');
    } else if (action === 'profile-auto') {
        state.profileSlot = controllerProfileSlot(selectedCallsign() || state.profileSlot);
    } else if (action === 'profile-save') {
        state.profiles = saveControllerProfile(state.profiles, state.profileSlot, { range: currentRange() });
        writeStore(KEYS.profiles, serializeProfileStore(state.profiles));
    } else if (action === 'profile-load') {
        const saved = loadControllerProfile(state.profiles, state.profileSlot);
        if (saved) {
            writeStore(KEYS.range, String(saved.range));
            state.declutterOn = true;
            writeStore(KEYS.declutter, '1');
            applyRadarZoom(Math.max(0.05, Math.min(20, 20 / saved.range)));
        }
    } else if (action === 'taxi-undo') {
        state.taxi = undoTaxiPoint(state.taxi);
        state.shareUrl = '';
    } else if (action === 'taxi-clear') {
        state.taxi = createTaxiRoute(state.taxi.callsign, state.taxi.airport);
        state.shareUrl = '';
    } else if (action === 'taxi-share') {
        state.shareUrl = taxiShareUrl(window.location.origin + window.location.pathname, state.taxi);
        copyText(state.shareUrl);
    } else if (action === 'training-start') {
        state.trainingRun = { active: true, step: 0, completed: false };
    } else if (action === 'training-next') {
        const replay = state.lastReplay;
        const scenario = replay ? trainingFromReplay(replay, replay.points || []) : null;
        const total = scenario ? scenario.steps.length : 0;
        if (state.trainingRun.active && total > 0) {
            const next = state.trainingRun.step + 1;
            state.trainingRun = { active: true, step: Math.min(total, next), completed: next >= total };
        }
    } else if (action === 'training-restart') {
        state.trainingRun = { active: false, step: 0, completed: false };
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
            const rect = pad.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
                const x = ((event.clientX - rect.left) / rect.width) * 100;
                const y = ((event.clientY - rect.top) / rect.height) * 100;
                state.taxi = addTaxiPoint(state.taxi, x, y);
                state.taxiLocked = true;
                state.shareUrl = '';
                refresh();
            }
            return;
        }
        const target = event.target.closest('[data-v101]');
        if (target) handleAction(target);
        void 0;
    });
    modal.addEventListener('dragstart', (event) => {
        const strip = event.target.closest('[data-strip]');
        if (!strip) return;
        try {
            event.dataTransfer.setData('text/plain', strip.getAttribute('data-strip'));
            event.dataTransfer.effectAllowed = 'move';
        } catch (_) { void 0; }
    });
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
        const board = stripBoard(rows());
        const next = moveStrip(board, id, bay.getAttribute('data-bay'));
        writeStore(KEYS.strips, serializeStrips(next));
        refresh();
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
    writeStore(KEYS.stats, serializePersonalStats(state.stats));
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
    try {
        writeStore(KEYS.replay, state.lastReplay);
    } catch (_) {
        void 0;
    }
    refresh();
}

export function initV101Tools() {
    ensureStyle();
    state.declutterOn = window.localStorage.getItem(KEYS.declutter) !== '0';
    state.profiles = parseProfileStore(window.localStorage.getItem(KEYS.profiles) || '');
    state.stats = parsePersonalStats(window.localStorage.getItem(KEYS.stats) || '');
    state.lastReplay = readStore(KEYS.replay, null);
    try {
        const params = new URLSearchParams(window.location.search || '');
        const shared = decodeTaxiRoute(params.get('taxi') || '');
        if (shared) {
            state.taxi = shared;
            state.taxiAirport = shared.airport;
            state.taxiLocked = true;
        }
    } catch (_) { void 0; }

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
        if (changed) writeStore(KEYS.stats, serializePersonalStats(state.stats));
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
