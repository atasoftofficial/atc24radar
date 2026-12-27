// Module test for src/toast.js (toast/alert feature module split out of src/main.js).
import { webAssetToken } from './asset-token.mjs';
const asset = webAssetToken();
const { ctx } = await import(`../src/radarContext.js?v=${asset}`);
const { showSoundCard, announceEvent, handoffCardTitle } = await import(`../src/toast.js?v=${asset}`);

let checks = 0;
let failed = 0;
function ok(name, cond, detail = '') {
    checks++;
    if (cond) console.log(`  ok   ${name}`);
    else { failed++; console.error(`  FAIL ${name}${detail ? ` :: ${detail}` : ''}`); }
}

const shown = [];
ctx.SOUND_CARD_TITLES = { atis: 'ATIS UPDATE' };
ctx.scopeToasts = {
    show(card) { shown.push(card); return `card-${shown.length}`; },
};
ctx.scopeAlertSettings = { toasts: true };

showSoundCard('atis', 'Runway 27 in use');
ok('showSoundCard pushes a titled card with the supplied detail',
    shown.length === 1 && shown[0].kind === 'atis' && shown[0].title === 'ATIS UPDATE' && shown[0].detail === 'Runway 27 in use');
showSoundCard('not-a-tone', 'ignored');
ok('showSoundCard ignores a tone without a title', shown.length === 1);

const id = announceEvent('traffic', 'Traffic conflict', 'Two aircraft', false, 'traffic', { spoken: false });
ok('announceEvent returns the card id and pushes the card',
    id === 'card-2' && shown.length === 2 && shown[1].kind === 'traffic' && shown[1].title === 'Traffic conflict' && shown[1].detail === 'Two aircraft');
ctx.scopeAlertSettings = { toasts: false };
const silent = announceEvent('traffic', 'Muted', 'Muted detail', false, 'traffic', { spoken: false });
ok('announceEvent stays silent when toasts are off and there is no chime', silent === null && shown.length === 2);
ctx.scopeAlertSettings = { toasts: true };

ok('handoffCardTitle names an offline Tower position',
    handoffCardTitle('tower', 'EGLL', { acting: ['TWR'], positions: [] }) === 'Tower offline - departure - EGLL');
ok('handoffCardTitle names a ready departure when Tower is staffed',
    handoffCardTitle('tower', 'EGLL', { acting: [], positions: ['TWR'] }) === 'Departure ready - EGLL');
ok('handoffCardTitle falls back to a Tower handoff',
    handoffCardTitle('tower', 'EGLL', { acting: [], positions: [] }) === 'Handoff to Tower - EGLL');
ok('handoffCardTitle names offline Ground and generic Centre handoffs',
    handoffCardTitle('ground', 'EGLL', { acting: ['GND'], positions: [] }) === 'Ground offline - taxi - EGLL' &&
    handoffCardTitle('centre', 'LON', null) === 'Handoff to Centre - LON');

console.log(`${failed ? 'FAIL' : 'PASS'} toast module: ${checks - failed}/${checks} checks`);
process.exit(failed ? 1 : 0);
