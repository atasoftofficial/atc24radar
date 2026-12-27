import { ctx } from './radarContext.js?v=804894396';
import {
    FP_AIRPORTS, FP_WINDOW_INSETS, applyBoardRecordToPlan, clampWindowPos, collectOtherSquawks, editSquawk,
    feedAircraftKey, feedAircraftList, fpListSel, pickDepArr, planToBoardFields, sanitizeFpField,
    seedPlanFromFeed, setFpField,
} from './flightPlanEdit.js?v=804894396';
import { applyFlightPatch, flightKeyFor, getFlightRecord, getLastAmendmentBlock, onFlightBoardChange } from './flightBoard.js?v=804894396';

const WINDOW_W = 330;
const WINDOW_H = 262;
const FIELDS = ['callsign', 'route', 'climb', 'level', 'dep', 'arr', 'squawk'];

const state = {
    openKey: '',
    aircraftId: '',
    plan: null,
    listOpen: '',
    rect: { x: 0, y: 0 },
    drag: null,
    board: null,
    committing: false,
    inited: false,
};

let el = null;

function $(id) { return document.getElementById(id); }

function activeAircraft() {
    const data = ctx.aircraftData || {};
    if (state.aircraftId && data[state.aircraftId]) return data[state.aircraftId];
    for (const [id, ac] of Object.entries(data)) {
        if (ac && feedAircraftKey(id, ac) === state.openKey) return ac;
    }
    return state.openKey && data[state.openKey] ? data[state.openKey] : null;
}

function boardView() {
    return { get: (key) => getFlightRecord(key) };
}

function syncInputs() {
    if (!el || !state.plan) return;
    const p = state.plan;
    el.key.textContent = p.callsign || state.openKey;
    for (const field of FIELDS) {
        if (el.inputs[field].value !== p[field]) el.inputs[field].value = p[field];
    }
    for (const [btn, on] of [[el.typeIfr, p.type === 'IFR'], [el.typeVfr, p.type === 'VFR']]) {
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    const bad = /NEEDS 4 DIGITS/.test(p.note || '');
    el.auto.hidden = !p.autoSquawk;
    if (el.published) {
        el.published.hidden = !p.published;
        el.published.title = p.published ? `Published${p.publishedBy ? ' by ' + p.publishedBy : ''}` : '';
    }
    el.note.textContent = p.note || '';
    el.note.className = `fp-note${p.autoSquawk ? ' is-auto' : ''}${bad ? ' is-error' : ''}`;
    el.squawk.className = `fp-input fp-squawk${p.autoSquawk ? ' is-auto' : ''}${bad ? ' is-error' : ''}`;
    syncListSel();
}

function syncListSel() {
    if (!el || !state.plan) return;
    for (const field of ['dep', 'arr']) {
        const sel = fpListSel(state.plan[field], FP_AIRPORTS);
        for (const btn of el.menu[field].querySelectorAll('.fp-list-item')) {
            const on = btn.dataset.code === sel;
            btn.classList.toggle('is-sel', on);
            btn.setAttribute('aria-selected', on ? 'true' : 'false');
        }
    }
}

function setListOpen(field) {
    state.listOpen = state.listOpen === field ? '' : field;
    for (const f of ['dep', 'arr']) {
        const open = state.listOpen === f;
        el.menu[f].hidden = !open;
        el.listBtn[f].classList.toggle('is-open', open);
        el.listBtn[f].setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    syncListSel();
}

function place(x, y) {
    if (!el) return;
    const vw = window.innerWidth || 1440;
    const vh = window.innerHeight || 900;
    const w = el.root.offsetWidth || WINDOW_W;
    const h = el.root.offsetHeight || WINDOW_H;
    const pos = clampWindowPos(x, y, w, h, vw, vh, undefined, FP_WINDOW_INSETS);
    state.rect = { x: Math.round(pos.x), y: Math.round(pos.y), w, h, vw, vh };
    el.root.style.left = `${state.rect.x}px`;
    el.root.style.top = `${state.rect.y}px`;
}

function openFor(id) {
    if (!el) return;
    const ac = (ctx.aircraftData || {})[id];
    if (!ac) return;
    const key = flightKeyFor(id) || feedAircraftKey(id, ac);
    if (!key) return;
    state.aircraftId = id;
    state.openKey = key;
    state.listOpen = '';
    const record = getFlightRecord(key);
    state.board = recordSnap(record);
    state.plan = applyBoardRecordToPlan(seedPlanFromFeed(id, ac, record, key), record || {});
    const boardSquawk = record && record.squawk ? String(record.squawk).trim() : '';
    const feedSquawk = String(ac.squawk || '').trim().toUpperCase();
    // A PUBLISHED plan with no squawk was cleared by its controller; do not
    // resurrect the feed's automatic squawk over that decision.
    if (!boardSquawk && !(record && record.published === '1') && /^[0-7]{4}$/.test(feedSquawk)) {
        if (!state.plan.squawk) state.plan.squawk = feedSquawk;
        state.plan.autoSquawk = true;
        state.plan.note = `AUTO SQUAWK ${feedSquawk} - EDIT TO SAVE`;
    } else if (record && record.published === '1') {
        state.plan.note = record.publishedBy ? `PUBLISHED BY ${String(record.publishedBy).toUpperCase()}` : 'PUBLISHED';
    }
    el.root.hidden = false;
    el.root.dataset.open = 'true';
    el.root.setAttribute('aria-hidden', 'false');
    syncInputs();
    const vw = window.innerWidth || 1440;
    // First open: sit just left of the docked panel (whole window visible at 1440 px).
    const panel = document.getElementById('info-overlay');
    const pr = panel && getComputedStyle(panel).display !== 'none' ? panel.getBoundingClientRect() : null;
    const defaultX = pr && pr.width > 0 && pr.left > 100 ? Math.round(pr.left - WINDOW_W - 12) : Math.round(vw * 0.5 + 70);
    place(state.rect.w ? state.rect.x : defaultX, state.rect.h ? state.rect.y : 132);
    setListOpen('');
}

function close() {
    if (!el) return;
    state.openKey = '';
    state.aircraftId = '';
    state.plan = null;
    state.listOpen = '';
    state.drag = null;
    el.root.hidden = true;
    el.root.dataset.open = 'false';
    el.root.setAttribute('aria-hidden', 'true');
    setListOpen('');
}

function recordSnap(rec) {
    const r = rec || {};
    return {
        type: typeof r.type === 'string' ? r.type : '',
        callsign: String(r.callsign || ''), route: String(r.route || ''), climb: String(r.climb || ''),
        fl: String(r.fl || ''), dep: String(r.dep || ''), arr: String(r.arr || ''), squawk: String(r.squawk || ''),
        published: r.published === '1' ? '1' : '', publishedBy: String(r.publishedBy || ''),
        publishedAt: String(r.publishedAt == null ? '' : r.publishedAt), fplRev: String(r.fplRev == null ? '' : r.fplRev),
    };
}

// Publishes the whole window as ONE partial patch. Only fields whose value
// actually changed travel to flightboard.php, the server stamps PUBLISHED, and
// every view (this window, right panel, DEP/ARR boards, C++) follows from that
// one record. Pressing SAVE again with identical values is a no-op.
function publishPlan() {
    if (!state.plan || !state.openKey) return false;
    const ok = applyFlightPatch(state.openKey, planToBoardFields(state.plan), {
        force: true, by: 'FPL', publish: true, dep: state.plan.dep, arr: state.plan.arr,
    });
    if (ok) {
        const rec = getFlightRecord(state.openKey) || {};
        state.plan = {
            ...state.plan, saved: true, published: true,
            publishedBy: rec.publishedBy || state.plan.publishedBy || 'FPL',
            publishedAt: Number(rec.publishedAt) || Date.now(), fplRev: Number(rec.fplRev) || 0,
        };
        state.board = recordSnap(rec);
    }
    return ok;
}

function save() {
    if (!state.plan || !state.openKey) return;
    const others = collectOtherSquawks(feedAircraftList(ctx.aircraftData), state.openKey, boardView());
    const res = editSquawk(state.plan.squawk, others, state.openKey);
    if (!res.ok) {
        state.plan = { ...state.plan, squawk: res.value, autoSquawk: res.autoAssigned, note: res.note, saved: false };
        syncInputs();
        return;
    }
    state.plan = { ...state.plan, squawk: res.value, autoSquawk: res.autoAssigned, note: res.note, saved: true };
    if (publishPlan()) {
        state.plan.note = `${res.note} · PUBLISHED`;
        state.plan.autoSquawk = res.autoAssigned;
    }
    syncInputs();
}

function buildMenu(field) {
    const menu = document.createElement('span');
    menu.className = 'fp-list';
    menu.id = `fp-${field}-menu`;
    menu.hidden = true;
    menu.setAttribute('role', 'listbox');
    menu.setAttribute('aria-label', field === 'dep' ? 'Departure airports' : 'Arrival airports');
    for (const code of FP_AIRPORTS) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'fp-list-item';
        b.dataset.code = code;
        b.setAttribute('role', 'option');
        b.setAttribute('aria-selected', 'false');
        b.textContent = code;
        b.addEventListener('click', (e) => {
            e.stopPropagation();
            if (!state.plan) return;
            state.plan = pickDepArr(state.plan, field, code);
            if (state.plan.saved) state.plan.note = `${field.toUpperCase()} SET`;
            setListOpen(field);
            syncInputs();
            if (publishPlan()) syncInputs();
        });
        menu.appendChild(b);
    }
    return menu;
}

function bindDrag() {
    el.head.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || e.target.closest('.fp-x')) return;
        const r = el.root.getBoundingClientRect();
        state.drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
        el.root.classList.add('is-dragging');
        e.preventDefault();
    });
}

function init() {
    if (state.inited || !(el = (() => {
        const root = $('fp-window');
        if (!root) return null;
        return { root, head: $('fp-drag'), key: $('fp-key'), auto: $('fp-auto'), note: $('fp-note'), squawk: $('fp-squawk'),
            published: $('fp-published'), typeIfr: $('fp-type-ifr'), typeVfr: $('fp-type-vfr'), inputs: {}, listBtn: {}, menu: {} };
    })())) return;
    state.inited = true;
    for (const field of FIELDS) {
        const input = $(`fp-${field}`);
        el.inputs[field] = input;
        input.addEventListener('input', () => {
            if (!state.plan) return;
            const v = sanitizeFpField(field, input.value);
            if (input.value !== v) input.value = v;
            setFpField(state.plan, field, v);
            if (state.plan.saved) { state.plan.note = ''; el.note.textContent = ''; }
            syncListSel();
        });
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); save(); }
            else if (e.key === 'Escape') { e.preventDefault(); close(); }
        });
    }
    for (const field of ['dep', 'arr']) {
        el.menu[field] = buildMenu(field);
        el.inputs[field].parentElement.appendChild(el.menu[field]);
        const btn = $(`fp-${field}-list`);
        el.listBtn[field] = btn;
        btn.addEventListener('click', (e) => { e.stopPropagation(); setListOpen(field); });
    }
    const setType = (type) => () => {
        if (!state.plan) return;
        state.plan.type = type;
        syncInputs();
    };
    el.typeIfr.addEventListener('click', setType('IFR'));
    el.typeVfr.addEventListener('click', setType('VFR'));
    $('fp-save').addEventListener('click', (e) => { e.stopPropagation(); save(); });
    $('fp-close').addEventListener('click', (e) => { e.stopPropagation(); close(); });
    $('fp-close-bottom').addEventListener('click', (e) => { e.stopPropagation(); close(); });
    el.root.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    });
    bindDrag();
    window.addEventListener('mousemove', (e) => {
        if (!state.drag) return;
        place(e.clientX - state.drag.dx, e.clientY - state.drag.dy);
    });
    window.addEventListener('mouseup', () => {
        if (!state.drag) return;
        state.drag = null;
        el.root.classList.remove('is-dragging');
    });
    window.addEventListener('resize', () => {
        if (state.openKey) place(state.rect.x, state.rect.y);
    });
    document.addEventListener('click', (e) => {
        const trigger = e.target && e.target.closest ? e.target.closest('#panel-fpl-button, .ac-fpl-btn') : null;
        if (!trigger) return;
        e.preventDefault();
        e.stopPropagation();
        openFor(trigger.getAttribute('data-fpl-id') || ctx.curentAircraftId);
    }, true);
    onFlightBoardChange(() => {
        if (!state.openKey || !state.plan) return;
        const rec = getFlightRecord(state.openKey);
        const next = recordSnap(rec), prev = state.board || recordSnap(null);
        const block = getLastAmendmentBlock();
        if (block && block.key === state.openKey && block.at && (Date.now() - block.at) < 4000) {
            // Refused amendment: keep the typed values, say why, drop PUBLISHED.
            state.board = next;
            state.plan = { ...state.plan, published: false, publishedBy: '', saved: false,
                note: `REFUSED - ${String(block.reason || 'AMENDMENT NOT ALLOWED').toUpperCase()}`.slice(0, 72) };
            syncInputs();
            return;
        }
        if (!rec) {
            // Landing cleanup retired the plan. Clear every field explicitly
            // (the feed poll can still carry the pre-landing plan for a moment,
            // so seeding from it would put the retired plan back).
            if (prev.squawk || prev.fl || prev.callsign || prev.route || prev.dep || prev.arr || prev.published === '1') {
                state.plan = { ...state.plan, callsign: '', route: '', climb: '', level: '', dep: '', arr: '', squawk: '',
                    type: 'IFR', autoSquawk: false, saved: false, published: false, publishedBy: '', publishedAt: 0,
                    fplRev: 0, note: 'FPL CLEARED' };
            }
            state.board = next;
            syncInputs();
            return;
        }
        const patch = {};
        for (const k of ['type', 'callsign', 'route', 'climb', 'fl', 'dep', 'arr', 'squawk']) {
            if (next[k] !== prev[k]) patch[k] = next[k];
        }
        if (Object.keys(patch).length) {
            state.plan = applyBoardRecordToPlan(state.plan, patch);
            if ('squawk' in patch) {
                state.plan.autoSquawk = false;
                state.plan.note = next.squawk ? 'SQUAWK SET' : 'SQUAWK CLEARED';
            }
        }
        if (next.published !== prev.published || next.fplRev !== prev.fplRev || next.publishedBy !== prev.publishedBy) {
            state.plan.published = next.published === '1';
            state.plan.publishedBy = next.publishedBy;
            state.plan.publishedAt = Number(next.publishedAt) || 0;
            state.plan.fplRev = Number(next.fplRev) || 0;
            if (next.published === '1' && next.publishedBy && state.plan.note === 'PUBLISHED') {
                state.plan.note = `PUBLISHED BY ${String(next.publishedBy).toUpperCase()}`;
            }
        }
        state.board = next;
        syncInputs();
    });
}

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
}
