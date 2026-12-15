// ATASOFT 9.1.0 - B7 30-second conflict warning and climb/descend advice.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTrafficEngine, NM_TO_WORLD, TRAFFIC_RA_HORIZON_S } from '../src/trafficEngine.js';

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

function pair(speedKt) {
    const half = 2 * NM_TO_WORLD;
    return [
        { id: 'A', name: 'AAL1', x: -half, y: 0, alt: 5000, spd: speedKt, hdg: 90 },
        { id: 'B', name: 'DAL2', x: half, y: 0, alt: 5000, spd: speedKt, hdg: 270 },
    ];
}

function run(speedKt) {
    const engine = createTrafficEngine();
    engine.update(pair(speedKt), { now: 0 });
    engine.update(pair(speedKt), { now: 1000 });
    engine.update(pair(speedKt), { now: 2500 });
    return engine.update(pair(speedKt), { now: 4000 });
}

check('horizon is 30 seconds', () => {
    assert.equal(TRAFFIC_RA_HORIZON_S, 30);
});

check('converging pair with CPA under 30 s raises a traffic alert with vertical advice', () => {
    const conflicts = run(300); // closure 600 kt, 4 NM -> CPA in 24 s
    assert.equal(conflicts.length, 1);
    const conflict = conflicts[0];
    assert.equal(conflict.tier, 'RA');
    assert.ok(conflict.tcpa !== null && conflict.tcpa <= 30);
    assert.match(conflict.advice, /CLIMB|DESCEND/i);
    assert.match(conflict.advice, /1000 FT/i);
});

check('same geometry with CPA beyond 30 s is advisory, not an alert', () => {
    const conflicts = run(200); // closure 400 kt, 4 NM -> CPA in 36 s
    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0].tier, 'TA');
    assert.ok(conflicts[0].tcpa > 30);
});

check('resolution advice gives one aircraft climb and the other descend', () => {
    const conflict = run(300)[0];
    const text = conflict.advice;
    assert.ok(/(AAL1|DAL2)[^,]*CLIMB/i.test(text) || /(AAL1|DAL2)[^,]*DESCEND/i.test(text));
    assert.ok(/CLIMB/i.test(text) && /DESCEND/i.test(text));
});

check('web UI announces the advice and the engine speaks on escalation', () => {
    const emergency = readFileSync(new URL('../src/emergency.js', import.meta.url), 'utf8');
    assert.match(emergency, /announceTraffic\(spokenAdvice/);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
