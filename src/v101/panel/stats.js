import { personalStatsSummary } from '../stats.js?v=444292522';
import { esc } from './uiShared.js?v=444292522';

export function renderStats(api) {
    const summary = personalStatsSummary(api.state.stats);
    const airports = summary.topAirports.map((item) => `<div class="v101-row">${esc(item.code)} · ${item.count} FLIGHT(S)</div>`).join('') || '<div class="v101-row v101-muted">NO AIRPORT ACTIVITY RECORDED YET.</div>';
    return `<div class="v101-card">
<div class="v101-gold v101-row"><b>PERSONAL STATISTICS</b> · kept in this browser</div>
<div class="v101-row">AIRCRAFT CONTROLLED <b>${summary.controlled}</b></div>
<div class="v101-row">WORK TIME <b>${summary.minutes} MIN</b></div>
<div class="v101-row v101-muted">TOP AIRPORTS</div>${airports}
</div>`;
}
