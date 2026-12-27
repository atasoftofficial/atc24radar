import { replayEventPercent, replayTimelineEvents } from '../events.js?v=444292522';
import { esc, fmtOffset } from './uiShared.js?v=444292522';

const EVENT_COLORS = { emergency: '#ff6b6b', conflict: '#f5a623', landing: '#64d38a', 'go-around': '#6fd6e8' };

export function renderEvents(api) {
    const replay = api.state.lastReplay;
    if (!replay || !Array.isArray(replay.points) || replay.points.length < 2) {
        return '<div class="v101-card"><div class="v101-gold v101-row"><b>REPLAY EVENTS</b></div><div class="v101-row">LOAD A REPLAY FLIGHT FROM THE REPLAY ARCHIVE TO SEE EMERGENCY, CONFLICT, LANDING AND GO-AROUND MARKERS.</div></div>';
    }
    const events = replayTimelineEvents(replay.points, replay.events || []);
    const first = Number(replay.points[0].ts) || 0;
    const last = Number(replay.points[replay.points.length - 1].ts) || 0;
    const markers = events.map((event) => `<span class="v101-marker" style="left:${replayEventPercent(event, first, last)}%;background:${EVENT_COLORS[event.type] || '#f7d36a'}" title="${esc(event.label)}"></span>`).join('');
    const list = events.map((event) => `<div class="v101-row" style="color:${EVENT_COLORS[event.type] || '#f7d36a'}">+${fmtOffset(event.ts - first)} · ${esc(event.label)}</div>`).join('');
    return `<div class="v101-card"><div class="v101-gold v101-row"><b>REPLAY EVENTS - ${esc(replay.callsign || '')}</b> · ${fmtOffset(last - first)} · ${events.length} EVENT(S)</div>
<div class="v101-bar">${markers}</div>${list || '<div class="v101-row v101-muted">NO EVENT IN THIS RECORDING.</div>'}</div>`;
}
