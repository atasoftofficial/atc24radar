// ATASOFT 9.1.0 - B8 steep dive ATC warning.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDiveWatcher, diveWarningText, DIVE_ALERT_DEFAULTS } from '../src/diveAlert.js';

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

check('defaults cover fast descent, steep angle and nose-down pitch', () => {
    assert.equal(DIVE_ALERT_DEFAULTS.maxFpm, 3200);
    assert.equal(DIVE_ALERT_DEFAULTS.maxDiveAngleDeg, 12);
    assert.equal(DIVE_ALERT_DEFAULTS.maxPitchDownDeg, -15);
    assert.equal(DIVE_ALERT_DEFAULTS.repeatMs, 20000);
});

check('warning wording names the callsign and the descent rate', () => {
    assert.equal(
        diveWarningText('TAWJY', 4200),
        'TAWJY nose down too steep, descending very fast, 4200 feet per minute',
    );
});

check('4000 fpm over one second raises the warning', () => {
    const watcher = createDiveWatcher();
    assert.equal(watcher.update({ A: { callsign: 'TAWJY', altitude: 10000, speed: 300 } }, 0).length, 0);
    const events = watcher.update({ A: { callsign: 'TAWJY', altitude: 9933.33, speed: 300 } }, 1000);
    // 66.67 ft/s = 4000 fpm
    assert.equal(events.length, 1);
    assert.match(events[0].text, /nose down too steep, descending very fast/);
    assert.equal(events[0].fpm, 4000);
});

check('persisting dive repeats only after 20 s', () => {
    const watcher = createDiveWatcher();
    const eventsAt = [];
    for (let sec = 0; sec <= 21; sec++) {
        const altitude = 20000 - (66.6667 * sec);
        const events = watcher.update({ A: { callsign: 'A', altitude, speed: 300 } }, sec * 1000);
        if (events.length) eventsAt.push(sec);
    }
    assert.deepEqual(eventsAt, [1, 21]);
});

check('level flight and touchdown clear the warning state', () => {
    const watcher = createDiveWatcher();
    assert.equal(watcher.update({ A: { callsign: 'A', altitude: 10000, speed: 300 } }, 0).length, 0);
    assert.equal(watcher.update({ A: { callsign: 'A', altitude: 9933.33, speed: 300 } }, 1000).length, 1);
    assert.equal(watcher.update({ A: { callsign: 'A', altitude: 9933.33, speed: 300 } }, 2000).length, 0);
    assert.equal(watcher.update({ A: { callsign: 'A', altitude: 9766.66, speed: 300 } }, 3000).length, 1);
});

check('reported nose-down pitch alone triggers the warning', () => {
    const watcher = createDiveWatcher();
    assert.equal(watcher.update({ A: { callsign: 'A', altitude: 5000, speed: 200, pitch: -22 } }, 0).length, 0);
    assert.equal(watcher.update({ A: { callsign: 'A', altitude: 4999, speed: 200, pitch: -22 } }, 1000).length, 1);
});

check('web emergency loop announces the dive warning', () => {
    const emergency = readFileSync(new URL('../src/emergency.js', import.meta.url), 'utf8');
    assert.match(emergency, /diveWatcher\.update\(aircraftData, now\)/);
    assert.match(emergency, /dive:\$\{event\.id\}/);
});

check('C++ desktop uses the same dive thresholds and wording', () => {
    const app = readFileSync(new URL('../desktop/src/app.cpp', import.meta.url), 'utf8');
    assert.match(app, /fpm >= 3200\.0 \|\| angle >= 12\.0/);
    assert.match(app, /nowDive - last->second >= 20000ULL/);
    assert.match(app, /nose down too steep, descending very fast, /);
    assert.match(app, /feet per minute/);
    assert.match(app, /std::max\(1\.0, speed \* 101\.27\)/);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
