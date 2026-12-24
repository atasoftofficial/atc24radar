/**
 * ATASOFT ATC24 Radar - gold theme contract.
 *
 * Imports the browser module directly under Node. The only environment the
 * module touches is `document.body.setAttribute` and `localStorage`; both are
 * supplied as small stand-ins here, so this verifies the real serializer and
 * defaults without a browser or a build step.
 *
 * Run: node tools/verify-radar-theme.mjs
 */
import assert from 'node:assert/strict';
import { cppSource } from './cpp-source.mjs';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const modulePath = join(here, '..', 'src', 'radarTheme.js');
const theme = await import(pathToFileURL(modulePath).href);

assert.equal(theme.DEFAULT_RADAR_MODE, 'transparent', 'Suggested mode must be transparent');
assert.deepEqual(
    theme.RADAR_MODES,
    ['gold-transparent', 'gold', 'full', 'transparent', 'cyan', 'light'],
    'the shipped modes must stay in one order',
);
assert.equal(theme.RADAR_MODE_LABELS.light, 'Light - chart', 'the light mode has its own label');

const attributes = {};
const fakeDocument = {
    body: {
        setAttribute(name, value) {
            attributes[name] = value;
        },
    },
};

const storageData = new Map();
const storage = {
    getItem(key) {
        return storageData.has(key) ? storageData.get(key) : null;
    },
    setItem(key, value) {
        storageData.set(key, String(value));
    },
};

const fresh = theme.loadRadarTheme(storage);
assert.equal(fresh.mode, 'transparent', 'a new browser gets the Suggested mode');
for (const surface of ['map', 'panel', 'chat', 'boards', 'toasts']) {
    assert.equal(fresh.surfaces[surface], 'transparent', `${surface} starts transparent`);
}

theme.applyRadarTheme(fresh, fakeDocument);
assert.equal(attributes['data-radar-mode'], 'transparent');
for (const surface of ['map', 'panel', 'chat', 'boards', 'toasts']) {
    assert.equal(attributes[`data-surface-${surface}`], 'transparent');
}

const gold = theme.setRadarMode('gold', fakeDocument);
assert.equal(gold.mode, 'gold');
for (const surface of ['map', 'panel', 'chat', 'boards', 'toasts']) {
    assert.equal(gold.surfaces[surface], 'gold', 'a mode applies to every surface');
}
theme.saveRadarTheme(gold, storage);
assert.equal(theme.loadRadarTheme(storage).mode, 'gold', 'the chosen mode round-trips');

const cyan = theme.setRadarMode('cyan', fakeDocument);
assert.equal(cyan.mode, 'cyan');
assert.equal(attributes['data-surface-map'], 'cyan');

const light = theme.setRadarMode('light', fakeDocument);
assert.equal(light.mode, 'light');
assert.equal(attributes['data-radar-mode'], 'light');
assert.equal(attributes['data-surface-map'], 'light');

const fallback = theme.loadRadarTheme({
    getItem(key) {
        if (key === 'atasoft_radar_mode') return 'unknown';
        if (key === 'atasoft_surface_map') return 'cyan';
        return null;
    },
});
assert.equal(fallback.mode, 'transparent', 'an unknown saved mode falls back to Suggested');
assert.equal(fallback.surfaces.map, 'cyan', 'a valid per-surface value survives the fallback');

const css = fs.readFileSync(join(here, '..', 'public', 'style.css'), 'utf8');
assert.ok(css.includes('body[data-surface-map="light"]'), 'the light chart has its own surface block');
assert.ok(css.includes('--map-sea: #a9d6f5'), 'the light chart uses blue water');
assert.ok(css.includes('--map-land: #cfe6c3'), 'the light chart uses green land');
assert.ok(!css.includes('atasoft-radar-sweep'), 'the transparent chart must not animate a radar sweep');
assert.ok(!/body\[data-surface-map="transparent"\] #svg-container::after\s*\{/.test(css), 'the transparent chart must not draw a scan overlay');

const core = fs.readFileSync(join(here, '..', 'src', 'radarCore.js'), 'utf8');
assert.ok(core.includes("TRAIL_COLOR_GREEN = '#3ddc84'") && core.includes("TRAIL_COLOR_YELLOW = '#ffd24a'") && core.includes("TRAIL_COLOR_RED = '#ff5a66'") && core.includes("TRAIL_COLOR_NAVY = '#1b2a6b'") && core.includes("TRAIL_COLOR_BLACK = '#000000'"), 'trail colour base constants are missing');
assert.ok(core.includes('export const TRAIL_COLOR_STOPS = [') && core.includes('[20, 255, 210, 74],') && core.includes('[50, 61, 220, 132],') && core.includes('[300, 27, 42, 107],') && core.includes('[500, 0, 0, 0],'), 'web trail gradient stops (FL020-FL050 mix, FL300 navy, FL500+ black) changed');
assert.ok(core.includes('const fl = Math.floor(Math.max(0, feet) / 10 + 0.5) / 10;'), 'web trail colours must be quantised to 0.1 flight level');
const cppRadar = cppSource('radar');
assert.ok(cppRadar.includes('{20, 255, 210, 74},') && cppRadar.includes('{50, 61, 220, 132}, {100, 61, 220, 132}, {160, 139, 92, 246},') && cppRadar.includes('{230, 59, 130, 246}, {300, 27, 42, 107}, {500, 0, 0, 0},'), 'desktop trail gradient stops differ from web');
assert.ok(cppRadar.includes('const double fl = std::floor(std::max(0.0, altitude) / 10.0 + 0.5) / 10.0;'), 'desktop trail colours must be quantised to 0.1 flight level');
assert.ok(cppRadar.includes('pointOverAirport(a4[0], a4[1]) || pointOverAirport(b4[0], b4[1])'), 'desktop airport-over trail segments are not grey/dashed like the web');
const redesignCss = fs.readFileSync(join(here, '..', 'public', 'style-v10-redesign.css'), 'utf8');
assert.ok(!/#map-svg \.trail-segment\s*\{[^}]*stroke\s*:/.test(redesignCss), 'the redesign sheet overrides altitude trail stroke colours');
// Airport-over trail radii in AIRPORTS must equal the browser GroundOffsets.js
// rule clamp(22, 45, 1 / (zoom * 2)), and the draw loops must use the endpoint test.
{
    const offsetsSrc = fs.readFileSync(join(here, '..', 'src', 'data', 'GroundOffsets.js'), 'utf8');
    const dataCpp = fs.readFileSync(join(here, '..', 'desktop', 'src', 'radar_data.cpp'), 'utf8');
    const re = /"([A-Z]{4})":\s*\{\s*zoom:\s*([0-9.eE+-]+)/g;
    let m, checked = 0;
    while ((m = re.exec(offsetsSrc))) {
        const code = m[1];
        const radius = Math.max(22, Math.min(45, 1 / (Number(m[2]) * 2)));
        const row = dataCpp.split('\n').find((line) => line.includes('{"' + code + '"'));
        assert.ok(row, 'desktop AIRPORTS is missing ' + code);
        const nums = row.match(/-?[0-9]+\.[0-9]+f/g) || [];
        const got = Number(nums[nums.length - 1].replace('f', ''));
        assert.ok(Math.abs(got - radius) < 0.0005, 'desktop airport-over radius differs for ' + code + ': ' + got + ' vs ' + radius);
        checked++;
    }
    assert.ok(checked === 20, 'expected 20 GroundOffsets airports, checked ' + checked);
    const traffic = fs.readFileSync(join(here, '..', 'desktop', 'src', 'radar_traffic.cpp'), 'utf8');
    assert.ok((traffic.match(/pointOverAirport\(a4\[0\], a4\[1\]\) \|\| pointOverAirport\(b4\[0\], b4\[1\]\)/g) || []).length >= 2, 'both desktop trail loops must test airport-over on both endpoints');
    const geo = fs.readFileSync(join(here, '..', 'desktop', 'src', 'radar_geo.cpp'), 'utf8');
    assert.ok(geo.includes('AIRPORTS[i].overRadius') && !geo.includes('std::string(airports[i].code)'), 'desktop airport-over check must use numeric AIRPORTS radii');
    const prefs = fs.readFileSync(join(here, '..', 'desktop', 'src', 'app_prefs.cpp'), 'utf8');
    assert.ok(prefs.includes('L"TrailPrefV3"') && prefs.includes('trailSelectedOnly = true;'), 'desktop needs the one-time trail visibility migration');
}

console.log('verify-radar-theme: PASS');
