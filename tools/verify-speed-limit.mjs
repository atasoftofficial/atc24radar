// ATASOFT 9.1.0 - A3 250 kts below 3000 ft watcher.
import assert from 'node:assert/strict';
import { createSpeedLimitWatcher } from '../src/speedLimit.js';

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

const fast = { TAWJY: { callsign: 'TAWJY', altitude: 2500, speed: 280 } };

check('first violation speaks the exact sentence', () => {
    const watcher = createSpeedLimitWatcher();
    const events = watcher.update(fast, 1000);
    assert.equal(events.length, 1);
    assert.equal(events[0].text, 'TAWJY passed 250 kts below 3000 ft');
});

check('persisting violation repeats every 20 s, not every tick', () => {
    const watcher = createSpeedLimitWatcher();
    assert.equal(watcher.update(fast, 0).length, 1);
    assert.equal(watcher.update(fast, 5000).length, 0);
    assert.equal(watcher.update(fast, 19999).length, 0);
    assert.equal(watcher.update(fast, 20000).length, 1);
    assert.equal(watcher.update(fast, 39999).length, 0);
    assert.equal(watcher.update(fast, 40000).length, 1);
});

check('leaving the violation clears state and re-entry speaks at once', () => {
    const watcher = createSpeedLimitWatcher();
    assert.equal(watcher.update(fast, 0).length, 1);
    const above = { TAWJY: { callsign: 'TAWJY', altitude: 3200, speed: 280 } };
    assert.equal(watcher.update(above, 1000).length, 0);
    assert.equal(watcher.update(fast, 2000).length, 1);
});

check('ground, exactly 250 kt, exactly 3000 ft and slow targets are not violations', () => {
    const watcher = createSpeedLimitWatcher();
    assert.equal(watcher.update({ A: { callsign: 'A', altitude: 2500, speed: 280, isOnGround: true } }, 0).length, 0);
    assert.equal(watcher.update({ A: { callsign: 'A', altitude: 2500, speed: 250 } }, 0).length, 0);
    assert.equal(watcher.update({ A: { callsign: 'A', altitude: 3000, speed: 280 } }, 0).length, 0);
    assert.equal(watcher.update({ A: { callsign: 'A', altitude: 1200, speed: 180 } }, 0).length, 0);
});

check('custom repeat settings are honoured', () => {
    const watcher = createSpeedLimitWatcher({ repeatMs: 5000, maxKts: 200 });
    const target = { A: { callsign: 'A', altitude: 1000, speed: 220 } };
    assert.equal(watcher.update(target, 0).length, 1);
    assert.equal(watcher.update(target, 4999).length, 0);
    assert.equal(watcher.update(target, 5000).length, 1);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
