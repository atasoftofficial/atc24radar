import { radarSourceText } from './radarSource.mjs';
// ATASOFT 9.1.0 - E22 training mode.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    generateTrainingTraffic, createTrainingSession, TRAINING_SCENARIOS, TRAINING_ACTIONS,
} from '../src/trainingMode.js';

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

check('three training scenarios generate artificial traffic with desktop callsigns', () => {
    assert.equal(TRAINING_SCENARIOS.length, 3);
    assert.deepEqual(generateTrainingTraffic(0).map(a => a.callsign), ['TRN101', 'TRN102', 'TRN103']);
    assert.deepEqual(generateTrainingTraffic(1).map(a => a.callsign), ['TRN201', 'TRN202', 'TRN203']);
    assert.deepEqual(generateTrainingTraffic(2).map(a => a.callsign), ['TRN301', 'TRN302', 'TRN303']);
    const seq = generateTrainingTraffic(1);
    assert.equal(seq.find(a => a.callsign === 'TRN203').ground, true);
    assert.equal(seq.find(a => a.callsign === 'TRN203').expected, 'takeoff');
    assert.equal(seq.find(a => a.callsign === 'TRN201').expected, 'land');
    assert.ok(generateTrainingTraffic(9).every(a => a.callsign.startsWith('TRN3')), 'scenario index clamps to the last one');
    for (const ac of generateTrainingTraffic(0)) assert.ok(TRAINING_ACTIONS.includes(ac.expected));
    const cpp = src('../desktop/src/extras.cpp');
    for (const cs of ['TRN101', 'TRN102', 'TRN103', 'TRN201', 'TRN303', 'TRN301']) {
        assert.ok(cpp.includes(`"${cs}"`), `${cs} missing from C++ trainingTraffic`);
    }
});

check('training scenario 2 covers emergency, taxi and landing', () => {
    const traffic = generateTrainingTraffic(2);
    assert.equal(traffic.find(a => a.callsign === 'TRN301').expected, 'emergency');
    assert.equal(traffic.find(a => a.callsign === 'TRN302').expected, 'taxi');
    assert.equal(traffic.find(a => a.callsign === 'TRN303').expected, 'land');
});

check('correct actions score +10, mistakes -5 with a reason, and the summary adds up', () => {
    const session = createTrainingSession({ scenario: 0 });
    const ok = session.submit('TRN101', 'land');
    assert.equal(ok.correct, true);
    assert.equal(ok.points, 10);
    const wrong = session.submit('TRN102', 'land');
    assert.equal(wrong.correct, false);
    assert.equal(wrong.points, -5);
    assert.match(wrong.mistake.reason, /Expected HOLD, got LAND/);
    const dup = session.submit('TRN102', 'hold');
    assert.equal(dup.duplicate, true);
    assert.equal(dup.points, 0);
    const unknown = session.submit('NOPE', 'land');
    assert.equal(unknown.points, -5);
    const score = session.finish();
    assert.equal(score.score, 0); // 10 - 5 - 5
    assert.equal(score.correct, 1);
    assert.equal(score.mistakes, 2);
    assert.equal(score.answered, 2);
    assert.equal(score.total, 3);
    assert.equal(score.grade, 'D');
    assert.match(score.summary, /TRAINING 1 - THE CONFLICT: 1\/3 correct, 2 mistake\(s\), score 0 \(D\)\./);
});

check('a perfect run completes with grade A', () => {
    const session = createTrainingSession({ scenario: 1 });
    assert.equal(session.submit('TRN201', 'land').points, 10);
    assert.equal(session.submit('TRN202', 'hold').points, 10);
    assert.equal(session.submit('TRN203', 'takeoff').points, 10);
    const done = session.finish();
    assert.equal(done.complete, true);
    assert.equal(done.score, 30);
    assert.equal(done.grade, 'A');
    assert.match(done.summary, /3\/3 correct, 0 mistake\(s\), score 30 \(A\)/);
});

check('restarting a scenario clears the score and results', () => {
    const session = createTrainingSession({ scenario: 0 });
    session.submit('TRN101', 'hold');
    session.start(2);
    assert.equal(session.getScenario(), 2);
    assert.equal(session.getScore(), 0);
    assert.equal(session.finish().mistakes, 0);
    assert.equal(session.getTraffic()[0].callsign, 'TRN301');
});

check('training panel has scenario/action buttons, score and mistake list; main starts it', () => {
    const mod = src('../src/trainingMode.js');
    const main = radarSourceText();
    const css = src('../public/style.css');
    assert.match(mod, /button\.textContent = 'TRAINING MODE'/);
    assert.match(mod, /TRAINING MODE - ARTIFICIAL TRAFFIC/);
    assert.match(mod, /data-training-action="\$\{act\}"/);
    assert.match(mod, /SCORE: \$\{snapped\.score\}/);
    assert.match(mod, /MISTAKES/);
    assert.match(main, /initTrainingModeModule\(\{\}\)/);
    assert.match(css, /\.training-mode-overlay\.show \{ display: flex; \}/);
    assert.match(css, /\.training-actions button/);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
