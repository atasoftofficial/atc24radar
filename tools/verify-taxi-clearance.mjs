import { radarSourceText } from './radarSource.mjs';
// ATASOFT 9.1.0 - C13 taxi clearance text from the ground chart.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    buildTaxiClearance, taxiRouteLabels, thresholdFor, TAXI_CORRIDOR_DEFAULTS,
} from '../src/taxiClearance.js';
import thresholds from '../src/data/RunwayThresholds.js';

let passed = 0;
function check(name, fn) {
    try {
        fn();
        passed++;
        console.log(`  ok  ${name}`);
    } catch (error) {
        console.error(`FAIL  ${name}: ${error.message}`);
        process.exitCode = 1;
    }
}

const NM = 3307.14286 / 100;
const layouts = JSON.parse(readFileSync(new URL('../public/assets/maps/airport-layouts.json', import.meta.url), 'utf8'));
const synthetic = {
    airports: {
        TEST: {
            elements: {
                labels: [
                    { kind: 'stand', text: '1', x: 1, y: 1 },
                    { kind: 'taxiway', text: 'A', x: 2 * NM, y: 0.05 * NM },
                    { kind: 'taxiway', text: 'D', x: 5 * NM, y: 5 * NM },
                    { kind: 'taxiway', text: 'B', x: 6 * NM, y: -0.05 * NM },
                    { kind: 'taxiway', text: 'B', x: 7 * NM, y: 0 },
                ],
            },
        },
    },
};

check('defaults keep a narrow corridor around the direct path', () => {
    assert.equal(TAXI_CORRIDOR_DEFAULTS.corridorNm, 0.35);
});

check('route labels come from chart taxiways in path order, deduplicated', () => {
    const route = taxiRouteLabels(synthetic.airports.TEST, { x: 0, y: 0 }, { x: 10 * NM, y: 0 });
    assert.deepEqual(route, ['A', 'B']);
});

check('clearance wording matches the requested "A, B, runway" sentence', () => {
    const result = buildTaxiClearance({
        callsign: 'TAWJY', position: { x: 0, y: 0 }, runway: '27R', airport: 'TEST',
        layouts: synthetic, thresholds: { 'TEST-27R': { x: 10 * NM, y: 0 } },
    });
    assert.equal(result.text, 'TAWJY, taxi to runway 27R via A, B.');
    assert.deepEqual(result.route, ['A', 'B']);
    assert.equal(result.source, 'ground-chart');
});

check('without chart labels the sentence does not invent a taxi route', () => {
    const result = buildTaxiClearance({
        callsign: 'N56T82', position: { x: 0, y: 0 }, runway: '09', airport: 'TEST',
        layouts: { airports: { TEST: { elements: { labels: [] } } } },
        thresholds: { 'TEST-9': { x: 10 * NM, y: 0 } },
    });
    assert.equal(result.text, 'N56T82, taxi to runway 09.');
    assert.deepEqual(result.route, []);
    assert.equal(result.source, 'none');
});

check('threshold lookup accepts both 7 and 07', () => {
    assert.equal(thresholdFor('TEST', '7', { 'TEST-07': { x: 1, y: 2 } }).x, 1);
    assert.equal(thresholdFor('TEST', '07', { 'TEST-7': { x: 3, y: 4 } }).x, 3);
});

check('real IPPH ground chart produces a chart-backed route to runway 29', () => {
    const layout = layouts.airports.IPPH;
    const stand = layout.elements.labels.find(label => label.kind === 'stand');
    assert.ok(stand);
    const result = buildTaxiClearance({
        callsign: 'TAWJY',
        position: { position: { x: stand.x * 100, y: stand.y * 100 } },
        runway: '29', airport: 'IPPH', layouts, thresholds,
    });
    assert.ok(result.route.length > 0, 'expected at least one chart taxiway label');
    assert.equal(result.source, 'ground-chart');
    assert.equal(result.text, `TAWJY, taxi to runway 29 via ${result.route.join(', ')}.`);
    const chartLabels = new Set(layout.elements.labels.filter(l => l.kind === 'taxiway').map(l => l.text));
    for (const label of result.route) assert.ok(chartLabels.has(label));
});

check('selected-aircraft panel shows the phrase with a COPY button', () => {
    const panel = readFileSync(new URL('../src/taxiClearancePanel.js', import.meta.url), 'utf8');
    const main = radarSourceText();
    const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
    assert.match(panel, /id="taxi-clearance-copy"[^>]*>COPY</);
    assert.ok(!/KOPYALA/.test(panel), 'Turkish button labels must stay out of the UI');
    assert.match(panel, /id="taxi-clearance-text"/);
    assert.match(panel, /navigator\.clipboard\.writeText\(value\)/);
    assert.match(panel, /buildTaxiClearance\(/);
    assert.match(main, /renderTaxiClearancePanel\(id, info/);
    assert.match(css, /\.taxi-clearance-panel\s*\{/);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
