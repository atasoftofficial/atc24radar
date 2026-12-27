import {
    buildFlightStrips,
    moveStrip,
    parseStrips,
    serializeStrips,
} from '../strips.js?v=444292522';
import { STORE_KEYS, esc } from './uiShared.js?v=444292522';

const BAYS = ['DEP', 'TAXI', 'ARR'];

export function stripBoard(api, list) {
    const rows = list || api.rows();
    const saved = window.localStorage.getItem(STORE_KEYS.strips) || '';
    return saved ? parseStrips(saved, rows, api.station()) : buildFlightStrips(rows, api.station());
}

export function renderStrips(api) {
    const list = api.rows();
    const board = stripBoard(api, list);
    const cols = BAYS.map((bay) => {
        const cards = board[bay].map((strip) => `<div class="v101-strip ${strip.emergency ? 'is-emergency' : ''}" draggable="true" data-strip="${esc(strip.id)}">
<b>${esc(strip.callsign)}</b><br><span class="v101-dim">${esc(strip.type || '----')} · ${strip.altitude} FT${strip.emergency ? ' · EMERGENCY' : ''}</span></div>`).join('') || '<div class="v101-muted">EMPTY BAY</div>';
        return `<div class="v101-bay" data-bay="${bay}"><div class="v101-row ${bay === 'ARR' ? 'v101-ok' : bay === 'TAXI' ? 'v101-cyan' : 'v101-gold'}"><b>${bay} ${board[bay].length}</b></div>${cards}</div>`;
    }).join('');
    return `<div class="v101-card"><div class="v101-gold v101-row"><b>ELECTRONIC FLIGHT STRIPS - ${esc(api.station() || 'FIELD')}</b> · drag a strip card into another bay</div>
<div class="v101-row v101-muted">Departure, taxi and arrival bays stay in step with the live feed; saved in this browser.</div>
<div class="v101-bays">${cols}</div></div>`;
}

export function startStripDrag(event) {
    const strip = event.target.closest('[data-strip]');
    if (!strip) return;
    try {
        event.dataTransfer.setData('text/plain', strip.getAttribute('data-strip'));
        event.dataTransfer.effectAllowed = 'move';
    } catch (_) {
        return;
    }
}

export function dropStrip(api, id, bay) {
    if (!BAYS.includes(bay) || !id) return false;
    const board = stripBoard(api);
    const next = moveStrip(board, id, bay);
    api.writeStore(STORE_KEYS.strips, serializeStrips(next));
    return true;
}
