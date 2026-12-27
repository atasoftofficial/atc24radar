import { esc } from './uiShared.js?v=444292522';

export function renderAtis(api) {
    const state = api.state;
    const diff = state.atisDiff;
    const lines = (diff.lines || []).map((line) => `<div class="v101-row ${line.kind === 'added' ? 'v101-ok' : line.kind === 'removed' ? 'v101-danger' : 'v101-dim'}">${line.kind === 'added' ? '+ ' : line.kind === 'removed' ? '- ' : '  '}${esc(line.text)}</div>`).join('');
    return `<div class="v101-card">
<div class="v101-gold v101-row"><b>ATIS DIFFERENCES</b> · old and new report lines are colour coded</div>
<div class="v101-row">WATCHING <b>${esc(state.atisKey || '----')}</b> · ${diff.changed ? `+${diff.added} ADDED / -${diff.removed} REMOVED` : 'NO CHANGE SINCE PREVIOUS REPORT'}</div>
${lines || '<div class="v101-row v101-muted">WAITING FOR THE NEXT ATIS REPORT.</div>'}
</div>`;
}
