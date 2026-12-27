import { whatIfVector } from '../whatIf.js?v=444292522';
import { esc } from './uiShared.js?v=444292522';

export function renderWhatIf(api) {
    const list = api.rows();
    const state = api.state;
    const target = api.selectedRow(list);
    if (!target) return '<div class="v101-card">NO LIVE TRAFFIC. SELECT AN AIRCRAFT ON THE SCOPE FIRST.</div>';
    if (state.whatIfFor !== target.id) {
        state.whatIfFor = target.id;
        state.whatIfHeading = target.heading;
    }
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

export function handleWhatIf(api, action, target) {
    const state = api.state;
    const list = api.rows();
    if (action === 'whatif-delta') {
        const row = api.selectedRow(list);
        if (row) {
            const base = state.whatIfHeading === null ? row.heading : state.whatIfHeading;
            state.whatIfHeading = ((base + Number(target.getAttribute('data-delta')) + 360) % 360 + 360) % 360;
        }
    } else if (action === 'whatif-reset') {
        const row = api.selectedRow(list);
        state.whatIfHeading = row ? row.heading : null;
    } else if (action === 'whatif-apply') {
        const row = api.selectedRow(list);
        if (row && state.whatIfHeading !== null) {
            api.state.whatIfTarget = row.id;
            window.dispatchEvent(new CustomEvent('atasoft:v101-hdg', { detail: { heading: state.whatIfHeading, id: row.id } }));
            api.closePanel();
            return true;
        }
    }
    return false;
}
