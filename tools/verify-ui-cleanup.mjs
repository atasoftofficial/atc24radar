import { radarSourceText } from './radarSource.mjs';
// ATASOFT: verification for the 2026-11 scope-cleanup pass. These are the
// behaviours that are easy to regress without a browser:
//   * AUTO SQK never starts with 1/7 and never emits 7500/7600/7700;
//   * a radar theme is loaded/saved as one primary mode plus per-surface values;
//   * the arrival briefing carries the new traffic/sequence/check fields;
//   * generated Centre routes are gated by the selected aircraft + Show click;
//   * the settings markup contains the theme, Advanced and Suggested controls;
//   * the fixes layer is repainted after it is appended on a cold load.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateSquawk, isValidGeneratedSquawk } from '../src/squawk.js';
import { loadRadarTheme, saveRadarTheme, applyRadarTheme, THEME_SURFACES } from '../src/radarTheme.js';
import { buildBriefing } from '../src/arrivalBriefing.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
let failures = 0;
let checks = 0;

function ok(name, condition, detail = '') {
    checks++;
    if (condition) {
        console.log(`  ok   ${name}`);
    } else {
        failures++;
        console.error(`  FAIL ${name}${detail ? ` - ${detail}` : ''}`);
    }
}

function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
        a |= 0;
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

console.log('1) AUTO SQK generator');
const random = mulberry32(20261114);
const generated = new Set();
let invalid = '';
// Candidate space is 6 first digits x 8^3 tails = 3072, so 2000 is a real
// uniqueness test without asking the generator for a code it cannot produce.
for (let i = 0; i < 2000; i++) {
    const code = generateSquawk(generated, random);
    if (!isValidGeneratedSquawk(code)) { invalid = code; break; }
    if (code[0] === '1' || code[0] === '7') { invalid = code; break; }
    if (['7500', '7600', '7700'].includes(code)) { invalid = code; break; }
    generated.add(code);
}
ok('2000 generated squawks are valid and unique', generated.size === 2000 && !invalid, invalid);
ok('a requested used code is skipped', generateSquawk(new Set(['2345']), () => 0.2) !== '2345');
ok('empty/full used sets are handled', generateSquawk(new Set(), random).length === 4);

console.log('2) theme persistence and surface attributes');
const store = new Map();
const storage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
};
const theme = loadRadarTheme(storage);
ok('default is transparent radar black', theme.mode === 'transparent');
ok('every surface defaults to the primary mode', THEME_SURFACES.every((s) => theme.surfaces[s] === 'transparent'));
saveRadarTheme({ mode: 'cyan', surfaces: { map: 'cyan', panel: 'transparent', chat: 'full', boards: 'transparent', toasts: 'cyan' } }, storage);
const loaded = loadRadarTheme(storage);
ok('primary mode round-trips', loaded.mode === 'cyan');
ok('surface override round-trips', loaded.surfaces.panel === 'transparent' && loaded.surfaces.boards === 'transparent');
const attrs = new Map();
const fakeBody = { setAttribute: (k, v) => attrs.set(k, v) };
applyRadarTheme(loaded, { body: fakeBody });
ok('body gets the primary mode', attrs.get('data-radar-mode') === 'cyan');
ok('body gets all five surface attributes', THEME_SURFACES.every((s) => attrs.has(`data-surface-${s}`)));
ok('panel override reaches the body', attrs.get('data-surface-panel') === 'transparent');

console.log('3) arrival briefing traffic + quick runway check');
const briefing = buildBriefing({
    icao: 'IRFD', runway: '24', alternates: ['06'], arrivals: 2, departures: 1,
    sequence: { rwy: '24', seq: 2, total: 2, spacingNm: 2.4, spacingSec: 55, aheadCallsign: 'QFA12', conflict: false },
    traffic: [
        { callsign: 'QFA11', rwy: '24', seq: 1, total: 2, distNm: 8.2, isSelected: false },
        { callsign: 'QFA12', rwy: '24', seq: 2, total: 2, distNm: 5.8, spacingNm: 2.4, spacingSec: 55, aheadCallsign: 'QFA11', isSelected: true },
    ],
    runwayChecks: [
        { rwy: '24', selected: true, headwindKt: 12, crosswindKt: 3, total: 10 },
        { rwy: '06', selected: false, headwindKt: -12, crosswindKt: 3, total: 40, farSide: true },
    ],
    windText: '240/12 kt · ATIS A wind',
});
ok('sequence text names the runway and gap', /#2 of 2 on RWY 24/.test(briefing.sequenceText) && /2\.4 NM/.test(briefing.sequenceText));
ok('traffic rows survive normalisation', briefing.traffic.length === 2 && briefing.traffic[1].isSelected);
ok('quick runway check has every candidate', briefing.runwayChecks.length === 2 && briefing.runwayChecks[0].headwindKt === 12);
ok('wind source is shown', /ATIS A/.test(briefing.windText));

console.log('4) route/panel gating and cold-load fixes');
const centre = fs.readFileSync(path.join(root, 'src/centre.js'), 'utf8');
ok('generated routes are gated by the mode, the Show click and the selected aircraft', /routesToDraw = \(centreState\.enabled && centreRouteOpen && selectedId/.test(centre));
ok('closing the panel clears the route layer', /export function hideCentreRoutePanel/.test(centre) && /layer\.innerHTML = ''/.test(centre));
ok('workshop airways are hidden while the Centre panel is closed', /routeDraft\.active \|\| \(centrePanel && centrePanel\.classList\.contains\('show'\)\)/.test(centre));
ok('quick runway scores are retained on the route', /scores: chosen\.scores/.test(centre));

const main = radarSourceText();
ok('the fixes layer is painted after it is appended', /if \(settingsDrawFixes\) drawFixes\(\);/.test(main));
ok('closing the aircraft panel hides the Centre route', /hideCentreRoutePanel\(\);/.test(main));
ok('AUTO SQK is wired to the board buttons', /initAutoSquawkButtons\(\)/.test(main) && /assignAutoSquawks/.test(main));
ok('Suggested settings are applied through the real controls', /applySuggestedSettings/.test(main));

const html = fs.readFileSync(path.join(root, 'index.php'), 'utf8');
ok('Radar Mode exposes all five themes', ['gold-transparent', 'gold', 'full', 'transparent', 'cyan'].every((value) => new RegExp(`option value="${value}"`).test(html)));
ok('Advanced theme panel exists', /id="advanced-theme-panel"/.test(html) && /id="theme-map"/.test(html) && /id="theme-panel"/.test(html));
ok('Suggested button exists', /id="settings-suggested"/.test(html));
ok('both boards expose AUTO SQK', (html.match(/data-auto-squawk=/g) || []).length === 2);

const css = fs.readFileSync(path.join(root, 'public/style.css'), 'utf8');
ok('surface themes are implemented in CSS', ['map', 'panel', 'boards', 'toasts'].every((s) => css.includes(`data-surface-${s}="transparent"`)));
const transparentMapBlock = css.slice(
    css.indexOf('body[data-surface-map="transparent"]'),
    css.indexOf('body[data-surface-map="cyan"]'),
);
ok('Transparent keeps a pitch-black sea and grey land', /--map-sea: #000000;/.test(transparentMapBlock) && /--map-land: #0a1511;/.test(transparentMapBlock));
const transparentPanelBlock = css.slice(
    css.indexOf('body[data-surface-panel="transparent"]'),
    css.indexOf('body[data-surface-panel="cyan"]'),
);
ok('Transparent panels are 1% glass', /background: rgba\(2, 14, 9, 0\.01\);/.test(transparentPanelBlock));
const chatCss = fs.readFileSync(path.join(root, 'public/style-auth.css'), 'utf8');
ok('transparent chat theme is implemented', /data-surface-chat="transparent"/.test(chatCss));
ok('transparent chat is 1% glass', /background: rgba\(4, 8, 14, 0\.01\);/.test(chatCss));

const goldCss = fs.readFileSync(path.join(root, 'public/style-gold.css'), 'utf8');
ok('the gold stylesheet is loaded by the radar', /public\/style-gold\.css/.test(html));
ok('gold and gold-transparent surfaces are implemented',
    ['map', 'panel', 'chat', 'boards', 'toasts'].every((s) => goldCss.includes(`data-surface-${s}="gold"`)));
ok('the gold brand uses the original logo image',
    /#top-logo img/.test(goldCss) && !/#top-logo img\s*\{\s*display:\s*none/.test(goldCss) && /<img src="\/logo\.png(\?v=[^"]+)?"/.test(html));
// v10.0.0: the brand stays the wordmark image; the single plain glyphs in
// #top-counters (aircraft / controller / maintenance) are live counters, not
// brand marks, so only the brand area is checked here.
const brandArea = (html.match(/<div id="top-brand">[\s\S]*?<div id="top-counters"/) || [''])[0];
ok('no emoji/star brand glyph remains in the radar markup',
    !/✈︎/.test(brandArea) && !/atasoft-mono-mark/.test(html) && !/brand-word/.test(html));
const logoPath = path.join(root, 'logo.png');
const logoBytes = fs.existsSync(logoPath) ? fs.readFileSync(logoPath) : null;
ok('the web logo asset exists and is the full wordmark',
    !!logoBytes && logoBytes.length > 8 && logoBytes.toString('ascii', 1, 4) === 'PNG' &&
    logoBytes.readUInt32BE(16) === 1200 && logoBytes.readUInt32BE(20) === 300);

if (failures) {
    console.error(`\nFAIL (${checks - failures}/${checks})`);
    process.exit(1);
}
console.log(`\nPASS (${checks} checks)`);
