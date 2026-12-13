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

console.log('verify-radar-theme: PASS');
