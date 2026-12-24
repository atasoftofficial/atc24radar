import { radarSourceText } from './radarSource.mjs';
// ATASOFT 9.1.0 - C11 wind / runway change.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    pickRunway, createRunwayChangeWatcher, resequenceForRunway,
    publishedChartRunways, runwayChangeText, RUNWAY_CHANGE_DEFAULTS,
} from '../src/runwayChange.js';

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

const airportInfo = { runways: ['07L', '07R', '25L', '25R', '99'] };
const thresholds = {
    'TEST-07L': { x: 0, y: 0, hdg: 70 },
    'TEST-07R': { x: 1, y: 0, hdg: 70 },
    'TEST-25L': { x: 100, y: 0, hdg: 250 },
    'TEST-25R': { x: 101, y: 0, hdg: 250 },
};
const base = { airport: 'TEST', airportInfoEntry: airportInfo, thresholds };

check('defaults are material wind change thresholds', () => {
    assert.equal(RUNWAY_CHANGE_DEFAULTS.windShiftDeg, 30);
    assert.equal(RUNWAY_CHANGE_DEFAULTS.minWindKt, 3);
    assert.equal(RUNWAY_CHANGE_DEFAULTS.advantageKt, 5);
});

check('only published chart runways with thresholds are candidates', () => {
    const list = publishedChartRunways(airportInfo, thresholds, 'TEST');
    assert.deepEqual(list, ['07L', '07R', '25L', '25R']);
    assert.ok(!list.includes('99'));
});

check('wind 250 picks runway 25L; wind 070 picks runway 07L', () => {
    const a = pickRunway({ ...base, wind: { dir: 250, spd: 15 }, current: '07L' });
    assert.equal(a.runway, '25L');
    assert.equal(a.source, 'wind');
    const b = pickRunway({ ...base, wind: { dir: 70, spd: 15 }, current: '25L' });
    assert.equal(b.runway, '07L');
});

check('ATIS runway is kept when it is within the headwind margin', () => {
    const result = pickRunway({ ...base, wind: { dir: 250, spd: 10 }, atis: { dep: ['25R'], arr: ['25R'] } });
    assert.equal(result.runway, '25R');
    assert.equal(result.source, 'atis');
});

check('ATIS runway is dropped when it would land with a strong tailwind', () => {
    const result = pickRunway({ ...base, wind: { dir: 70, spd: 20 }, atis: { dep: ['25R'], arr: ['25R'] } });
    assert.equal(result.runway, '07L');
    assert.equal(result.source, 'wind');
});

check('calm wind keeps ATIS or current chart runway and invents nothing', () => {
    assert.equal(pickRunway({ ...base, wind: { dir: 0, spd: 1 }, atis: { dep: ['25R'] } }).runway, '25R');
    assert.equal(pickRunway({ ...base, wind: { dir: 0, spd: 1 }, current: '07R' }).runway, '07R');
    const only = pickRunway({ airport: 'TEST', wind: { dir: 70, spd: 10 }, airportInfoEntry: { runways: ['07L', '99'] }, thresholds });
    assert.equal(only.runway, '07L');
});

check('watcher seeds quietly then reports the wind shift and runway change', () => {
    const watcher = createRunwayChangeWatcher();
    const first = watcher.update({ ...base, wind: { dir: 250, spd: 12 } });
    assert.equal(first.seeded, true);
    assert.equal(first.changed, false);
    assert.equal(first.runway, '25L');
    const quiet = watcher.update({ ...base, wind: { dir: 252, spd: 12 } });
    assert.equal(quiet.quiet, true);
    const changed = watcher.update({ ...base, wind: { dir: 70, spd: 14 } });
    assert.equal(changed.changed, true);
    assert.equal(changed.from, '25L');
    assert.equal(changed.runway, '07L');
    assert.match(changed.text, /TEST runway change: 25L to 07L/);
    assert.match(changed.text, /wind 070 at 14 kt/);
});

check('a wind shift that keeps the runway reports a wind-shift notice', () => {
    const watcher = createRunwayChangeWatcher();
    watcher.update({ ...base, wind: { dir: 250, spd: 10 } });
    const e = watcher.update({ ...base, wind: { dir: 280, spd: 10 } });
    assert.equal(e.changed, false);
    assert.equal(e.windShift, true);
    assert.match(e.text, /wind shifted to 280 at 10 kt; runway 25L remains in use/);
});

check('queue is re-ordered for the new runway threshold, all rows get the new runway', () => {
    const queue = [
        { id: 'B', position: { x: 1000, y: 0 }, alt: 3000 },
        { id: 'A', position: { x: 100, y: 0 }, alt: 2000 },
    ];
    const out = resequenceForRunway(queue, '07L', thresholds, 'TEST');
    assert.deepEqual(out.map(x => x.id), ['A', 'B']);
    assert.ok(out.every(x => x.runway === '07L'));
});

check('notification text names airport, old/new runway, wind and reason', () => {
    const text = runwayChangeText({
        airport: 'TEST', from: '25L', runway: '07L', wind: { direction: 70, speedKt: 14 },
        reason: 'wind 070 at 14 kt favours runway 07L',
    });
    assert.match(text, /TEST runway change: 25L to 07L - wind 070 at 14 kt/);
});

check('main.js wires the watcher and announces the change to ATC', () => {
    const main = radarSourceText();
    assert.match(main, /createRunwayChangeWatcher/);
    assert.match(main, /runwayChangeWatcher\.update/);
    assert.match(main, /announceNotice\('surface', .*RUNWAY CHANGE/);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
