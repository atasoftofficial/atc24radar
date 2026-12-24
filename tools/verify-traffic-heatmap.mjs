import { radarSourceText } from './radarSource.mjs';
// ATASOFT 9.1.0 - D18 traffic load heat map.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    createTrafficLoadTracker, buildHourlyLoad, heatmapColor,
} from '../src/trafficHeatmap.js';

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
const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const utc = (hour, minute = 0) => Date.UTC(2026, 0, 1, hour, minute, 0);

check('hourly load groups samples by UTC hour with averages and peaks', () => {
    const plan = buildHourlyLoad([
        { ts: utc(2, 10), count: 2 }, { ts: utc(2, 40), count: 6 },
        { ts: utc(14, 5), count: 10 }, { ts: utc(14, 35), count: 14 },
        { ts: Math.floor(utc(20, 20) / 1000), count: 1 },
    ]);
    assert.equal(plan.hours.length, 24);
    assert.equal(plan.observedHours, 3);
    assert.equal(plan.hours[2].average, 4);
    assert.equal(plan.hours[2].peak, 6);
    assert.equal(plan.hours[14].average, 12);
    assert.equal(plan.hours[20].average, 1);
    assert.equal(plan.maxAverage, 12);
    assert.equal(plan.busiestHour, 14);
    assert.equal(plan.calmestHour, 20);
    assert.equal(plan.busiestLabel, '14');
    assert.equal(plan.calmestLabel, '20');
    assert.equal(plan.hours[14].level, 5);
    assert.ok(plan.hours[20].level < plan.hours[14].level);
    assert.equal(plan.summary, 'Busiest hour: 14:00 UTC (12 aircraft avg) - calmest hour: 20:00 UTC (1 aircraft avg).');
});

check('unobserved hours are not picked as the calmest hour', () => {
    const plan = buildHourlyLoad([{ ts: utc(9), count: 7 }, { ts: utc(15), count: 3 }]);
    assert.equal(plan.calmestHour, 15);
    assert.equal(plan.busiestHour, 9);
    assert.equal(plan.hours[0].samples, 0);
    assert.equal(plan.hours[0].average, 0);
    const empty = buildHourlyLoad([]);
    assert.equal(empty.calmestHour, null);
    assert.equal(empty.busiestHour, null);
    assert.equal(empty.summary, 'No traffic samples recorded yet.');
});

check('live tracker records one sample per minute with the minute average', () => {
    const tracker = createTrafficLoadTracker();
    tracker.observe({ a: {}, b: {} }, utc(2, 10));
    tracker.observe({ a: {}, b: {}, c: {}, d: {} }, utc(2, 10) + 30000);
    tracker.observe({ a: {} }, utc(2, 11));
    const samples = tracker.snapshot();
    assert.equal(samples.length, 2);
    assert.equal(samples[0].count, 3); // (2 + 4) / 2
    assert.equal(samples[1].count, 1);
    const plan = buildHourlyLoad(samples);
    assert.equal(plan.hours[2].average, 2);
    assert.equal(plan.hours[2].peak, 3);
});

check('heat colours scale from grey to red', () => {
    assert.match(heatmapColor(0), /148, 163, 184/);
    assert.match(heatmapColor(3), /251, 191, 36/);
    assert.match(heatmapColor(5), /248, 113, 113/);
});

check('web UI has TRAFFIC LOAD button, 24 cells and calmest highlight; main feeds it', () => {
    const mod = src('../src/trafficHeatmap.js');
    const main = radarSourceText();
    assert.match(mod, /button\.textContent = 'TRAFFIC LOAD'/);
    assert.match(mod, /TRAFFIC LOAD - HOURLY \(UTC\)/);
    assert.match(mod, /const cells = plan\.hours\.map/);
    assert.match(mod, /is-calm/);
    assert.match(mod, /is-busy/);
    assert.match(mod, /traffic-heat-grid/);
    assert.match(main, /initTrafficHeatmapModule\(\{\}\)/);
    assert.match(main, /observeTrafficLoad\(enrichedAircraftMap\)/);
    assert.match(src('../public/style.css'), /\.traffic-heat-grid \{ display: grid; grid-template-columns: repeat\(12/);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
