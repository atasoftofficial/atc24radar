import { DECLUTTER_KEY, declutterState, declutterTagLines } from '../declutter.js?v=444292522';
import { esc } from './uiShared.js?v=444292522';

export function renderDeclutter(api) {
    const state = api.state;
    const list = api.rows();
    const computed = declutterState({ rangeNm: api.currentRange(), trafficCount: list.length });
    const effective = state.declutterOn ? computed : { level: 'full', showType: true, showSpeed: true, showAltitude: true, hideTags: false };
    const wanted = api.selectedCallsign();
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
<div class="v101-row">RANGE ${Number(api.currentRange()).toFixed(0)} NM · TRAFFIC ${list.length} · LEVEL <b>${esc(effective.level.toUpperCase())}</b></div>
<div class="v101-row v101-dim">TYPE ${effective.showType ? 'SHOWN' : 'HIDDEN'} · SPEED ${effective.showSpeed ? 'SHOWN' : 'HIDDEN'} · ALTITUDE ${effective.showAltitude ? 'SHOWN' : 'HIDDEN'} · TAG HIDING ${effective.hideTags ? 'ON' : 'OFF'}</div>
<div class="v101-row v101-muted">TAG PREVIEW</div>${preview || '<div class="v101-row v101-muted">NO LIVE TRAFFIC.</div>'}
</div>`;
}

export function handleDeclutter(api, action) {
    if (action !== 'declutter-toggle') return false;
    api.state.declutterOn = !api.state.declutterOn;
    api.writeStore(DECLUTTER_KEY, api.state.declutterOn ? '1' : '0');
    return true;
}
