import { radarSourceText } from './radarSource.mjs';
// ATASOFT 9.1.0 - B10 flight-plan route deviation marking.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRouteDeviationWatcher, routeDistanceNm, ROUTE_DEVIATION_DEFAULTS } from '../src/routeDeviation.js';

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

const NM = 33.0714286;
function preview(offsetNm) {
    return new Map([['A', {
        points: [
            { x: 5 * NM, y: offsetNm * NM }, // current aircraft
            { x: 0, y: 0 },
            { x: 10 * NM, y: 0 },
            { x: 20 * NM, y: 0 },
        ],
        nextFix: 'FIX1',
    }]]);
}

check('default threshold is 2 NM and confirmation 10 s', () => {
    assert.equal(ROUTE_DEVIATION_DEFAULTS.thresholdNm, 2);
    assert.equal(ROUTE_DEVIATION_DEFAULTS.confirmMs, 10000);
});

check('distance to the planned polyline is measured in NM', () => {
    assert.ok(Math.abs(routeDistanceNm({ x: 5 * NM, y: 3 * NM }, [{ x: 0, y: 0 }, { x: 10 * NM, y: 0 }]) - 3) < 1e-6);
    assert.ok(Math.abs(routeDistanceNm({ x: 5 * NM, y: 0.5 * NM }, [{ x: 0, y: 0 }, { x: 10 * NM, y: 0 }]) - 0.5) < 1e-6);
});

check('a target more than 2 NM off route is marked after 10 s', () => {
    const watcher = createRouteDeviationWatcher();
    assert.equal(watcher.update(preview(3), 0).deviated.size, 0);
    assert.equal(watcher.update(preview(3), 9999).deviated.size, 0);
    const result = watcher.update(preview(3), 10000);
    assert.equal(result.deviated.size, 1);
    assert.equal(result.events.length, 1);
    assert.equal(result.events[0].type, 'off-route');
    assert.match(result.events[0].text, /off route by 3\.0 nautical miles/);
    assert.equal(watcher.isDeviated('A'), true);
});

check('rejoining the plan clears the marker; a brief excursion never marks', () => {
    const watcher = createRouteDeviationWatcher();
    watcher.update(preview(3), 0);
    assert.equal(watcher.update(preview(0.5), 5000).deviated.size, 0);
    watcher.update(preview(3), 6000);
    assert.equal(watcher.update(preview(3), 15999).deviated.size, 0);
    assert.equal(watcher.update(preview(0.5), 16000).deviated.size, 0);
});

check('routes with fewer than two remaining planned points are ignored', () => {
    const watcher = createRouteDeviationWatcher();
    const short = new Map([['A', { points: [{ x: 5 * NM, y: 9 * NM }, { x: 0, y: 0 }] }]]);
    assert.equal(watcher.update(short, 0).deviated.size, 0);
    assert.equal(watcher.update(short, 20000).deviated.size, 0);
});

check('main.js marks the aircraft symbol and CSS gives it the amber off-route style', () => {
    const main = radarSourceText();
    const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
    assert.match(main, /routeDeviationWatcher\.update\(previews/);
    assert.match(main, /is-off-route/);
    assert.match(main, /routeDeviatedIds/);
    assert.match(css, /\.aircraft-plane-shape\.is-off-route/);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
