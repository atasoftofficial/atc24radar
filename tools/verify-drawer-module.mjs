// Module test for src/drawer.js (drawer feature module split out of src/main.js).
import { webAssetToken } from './asset-token.mjs';
const asset = webAssetToken();
const { ctx } = await import(`../src/radarContext.js?v=${asset}`);
const { atcText, fpField, airportNameOf, atcFieldFor, getHighestZIndex, expandCollapse, toggleSettingsPanel } = await import(`../src/drawer.js?v=${asset}`);
import airportInfo from '../src/data/AirportInfo.js';

let checks = 0;
let failed = 0;
function ok(name, cond, detail = '') {
    checks++;
    if (cond) console.log(`  ok   ${name}`);
    else { failed++; console.error(`  FAIL ${name}${detail ? ` :: ${detail}` : ''}`); }
}

ok('atcText escapes HTML special characters', atcText('<b>&"\'') === '&lt;b&gt;&amp;&quot;&#39;');
ok('atcText maps nullish to an empty string', atcText(null) === '' && atcText(undefined) === '' && atcText(0) === '0');

ctx.FP_EMPTY_VALUES = new Set(['', 'none', 'n/a']);
ok('fpField maps empty markers to NONE', fpField(null) === 'NONE' && fpField(' none ') === 'NONE' && fpField('  ') === 'NONE');
ok('fpField keeps a real value and trims it', fpField('  KJFK ') === 'KJFK');

const known = Object.keys(airportInfo);
ok('airportNameOf resolves a known ICAO to its airport name', known.length > 0 && airportNameOf(known[0]) === airportInfo[known[0]].name);
ok('airportNameOf returns empty for an unknown or empty code', airportNameOf('ZZZZ') === '' && airportNameOf('') === '' && airportNameOf(null) === '');

ctx.groundOffsetsMap = new Map([[known[0], {}]]);
ctx.airportSelector = { value: known[0] };
ok('atcFieldFor returns the known field for a known code', atcFieldFor(known[0]) === known[0]);
ok('atcFieldFor uppercases an unknown code', atcFieldFor('zzzz') === 'ZZZZ');

globalThis.window = { getComputedStyle: (el) => ({ zIndex: el.z }) };
globalThis.document = {
    querySelectorAll: () => [{ z: '10' }, { z: '42' }, { z: '7' }, { z: 'none' }],
    getElementById: (id) => (id === 'settings-overlay' ? settingsOverlay : (id === 'settings-top-button' ? settingsButton : null)),
};
ok('getHighestZIndex returns the highest numeric z-index', getHighestZIndex() === 42);

const settingsOverlay = {
    _classes: new Set(),
    style: {},
    classList: {
        contains(c) { return settingsOverlay._classes.has(c); },
        add(c) { settingsOverlay._classes.add(c); },
        remove(c) { settingsOverlay._classes.delete(c); },
    },
};
const settingsButton = { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } };
globalThis.window.innerWidth = 1000;
ctx.sideDisplay = { style: { width: '100vw' } };
ctx.displayButton = { style: {} };
ctx.container = { style: {} };
ctx.resizer = { style: {} };
ctx.fullWideButton = { style: {} };
expandCollapse();
ok('expandCollapse folds the side drawer to half width',
    ctx.sideDisplay.style.width === '50vw' && ctx.container.style.width === '50vw' && ctx.resizer.style.width === '1px' &&
    ctx.displayButton.style.left === '510px' && ctx.fullWideButton.style.display === 'block');
expandCollapse();
ok('expandCollapse restores the full-width side drawer',
    ctx.sideDisplay.style.width === '100vw' && ctx.container.style.width === '0' && ctx.resizer.style.width === '0' &&
    ctx.displayButton.style.left === '960px' && ctx.fullWideButton.style.display === 'none');

toggleSettingsPanel();
ok('toggleSettingsPanel opens the drawer and raises it above other overlays',
    settingsOverlay._classes.has('show') && settingsOverlay.style.zIndex === 43 && settingsButton.attrs['aria-expanded'] === 'true');
toggleSettingsPanel();
ok('toggleSettingsPanel closes the drawer and updates aria-expanded',
    !settingsOverlay._classes.has('show') && settingsButton.attrs['aria-expanded'] === 'false');

console.log(`${failed ? 'FAIL' : 'PASS'} drawer module: ${checks - failed}/${checks} checks`);
process.exit(failed ? 1 : 0);
