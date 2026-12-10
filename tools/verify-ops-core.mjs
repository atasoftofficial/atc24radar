#!/usr/bin/env node
/*
 * verify-ops-core.mjs - the OPS panel's pure contract.
 *
 * Run: node tools/verify-ops-core.mjs
 */
import assert from 'node:assert/strict';
import {
    DEFAULT_HORIZONTAL_NM,
    TRAINING_SCENARIOS,
    findConflicts,
    handoverSummary,
    normalizeAircraft,
    normalizeTraffic,
    predictedPoint,
    predictedTrack,
    sequenceForAirport,
    trainingScenario,
} from '../src/opsCore.js';

let checks = 0;
const ok = (value, message) => {
    assert.ok(value, message);
    checks += 1;
};
const eq = (actual, expected, message) => {
    assert.equal(actual, expected, message);
    checks += 1;
};

// --- normalization -------------------------------------------------------
const normalized = normalizeAircraft({
    callsign: 'TST1',
    position: { x: 3307.14286, y: 0 },
    altitude: '5000',
    groundSpeed: '120',
    heading: 90,
    flightPlan: { departing: 'irfd', arriving: 'itko', aircraft: 'a320' },
});
ok(normalized, 'a feed aircraft normalizes');
eq(normalized.callsign, 'TST1', 'callsign survives');
ok(Math.abs(normalized.x - 1) < 1e-6, 'feed x becomes 1 NM');
ok(Math.abs(normalized.y) < 1e-6, 'feed y becomes 0 NM');
eq(normalized.altitudeFt, 5000, 'altitude is a number');
eq(normalized.speedKt, 120, 'speed is a number');
eq(normalized.headingDeg, 90, 'heading survives');
eq(normalized.origin, 'IRFD', 'origin comes from the flight plan');
eq(normalized.destination, 'ITKO', 'destination comes from the flight plan');
eq(normalized.type, 'A320', 'type comes from the flight plan');

const noPosition = normalizeAircraft({ callsign: 'NOPOS', altitude: 2000 });
eq(noPosition.x, null, 'a missing position is null, not zero');
eq(noPosition.y, null, 'a missing position has no y');
const keyed = normalizeTraffic({ TST1: { position: { x: 0, y: 3307.14286 }, altitude: 1000 } });
eq(keyed.length, 1, 'keyed traffic normalizes');
eq(keyed[0].id, 'TST1', 'the object key is the id');

// --- conflicts -----------------------------------------------------------
const a = normalizeAircraft({ callsign: 'OPS101', x: -4, y: 0, altitudeFt: 5000, speedKt: 250, heading: 90, destination: 'ITKO' });
const b = normalizeAircraft({ callsign: 'OPS202', x: 4, y: 0, altitudeFt: 5100, speedKt: 250, heading: 270, origin: 'ITKO' });
const conflicts = findConflicts([a, b]);
eq(conflicts.length, 1, 'head-on traffic with 100 ft vertical separation conflicts');
eq(conflicts[0].callsignA, 'OPS101', 'the first callsign is reported');
ok(conflicts[0].timeToLossSec > 0 && conflicts[0].timeToLossSec <= 60, 'the time to loss is inside the horizon');
eq(conflicts[0].verticalFt, 100, 'the vertical separation is reported');
ok(conflicts[0].horizontalNm < DEFAULT_HORIZONTAL_NM, 'the CPA is below the horizontal minimum');

const high = { ...b, altitudeFt: 7000 };
eq(findConflicts([a, high]).length, 0, '1,900 ft vertical separation clears the pair');
const sameDirection = { ...b, headingDeg: 90 };
eq(findConflicts([a, sameDirection]).length, 0, 'diverging traffic is not a conflict');
eq(findConflicts([a, { ...b, onGround: true }]).length, 0, 'ground traffic is not a conflict by default');
eq(findConflicts([]).length, 0, 'no aircraft means no conflicts');

// --- prediction ----------------------------------------------------------
const east = { x: 0, y: 0, speedKt: 120, headingDeg: 90 };
const p2 = predictedPoint(east, 2);
ok(p2 && Math.abs(p2.x - 4) < 1e-9 && Math.abs(p2.y) < 1e-9, '2 min at 120 kt east is 4 NM east');
const p5 = predictedPoint(east, 5);
ok(p5 && Math.abs(p5.x - 10) < 1e-9, '5 min at 120 kt east is 10 NM east');
eq(predictedPoint({ x: 0, y: 0, speedKt: 0, headingDeg: 90 }, 2), null, 'a stopped aircraft has no predicted point');
eq(predictedPoint({ x: null, y: null, speedKt: 120, headingDeg: 90 }, 2), null, 'a missing position has no predicted point');
eq(predictedTrack(east).length, 6, 'the track is the start plus five minute marks');

// --- sequence ------------------------------------------------------------
const arrivals = [
    normalizeAircraft({ callsign: 'OPS303', x: 10, y: 0, altitudeFt: 3000, speedKt: 120, heading: 270, destination: 'IRFD' }),
    normalizeAircraft({ callsign: 'OPS404', x: 20, y: 0, altitudeFt: 4000, speedKt: 120, heading: 270, destination: 'IRFD' }),
    normalizeAircraft({ callsign: 'OPS505', x: 5, y: 0, altitudeFt: 2000, speedKt: 120, heading: 270, destination: 'ITKO' }),
];
const ground = normalizeAircraft({ callsign: 'OPS606', x: 0, y: 0, altitudeFt: 0, speedKt: 0, heading: 90, origin: 'IRFD', onGround: true });
const sequence = sequenceForAirport([...arrivals, ground], { icao: 'IRFD', x: 0, y: 0 });
eq(sequence.arrivals.length, 2, 'only arrivals for the field are listed');
eq(sequence.arrivals[0].callsign, 'OPS303', 'the nearer arrival comes first');
eq(sequence.arrivals[0].etaMin, 5, '10 NM at 120 kt is 5 min');
eq(sequence.arrivals[0].phase, 'approach', '10 NM is the approach phase');
eq(sequence.departures.length, 1, 'the ground aircraft is a departure');
eq(sequence.departures[0].phase, 'ground', 'a stopped aircraft is on the ground');
const emptySequence = sequenceForAirport([], 'IRFD');
eq(emptySequence.arrivals.length, 0, 'an empty airport has no arrivals');
eq(emptySequence.departures.length, 0, 'an empty airport has no departures');

// --- handover ------------------------------------------------------------
const summary = handoverSummary({
    airport: 'IRFD',
    aircraft: [...arrivals, ground],
    atis: { airport: 'IRFD', letter: 'A' },
    queue: [{ callsign: 'OPS707' }],
    alerts: [{ text: 'TRAFFIC' }],
    clearedLevels: [{ callsign: 'OPS303', level: 'FL060' }],
    now: '2026-12-10T00:00:00Z',
});
eq(summary.stats.total, 4, 'handover counts every aircraft');
eq(summary.stats.airborne, 3, 'handover counts airborne traffic');
eq(summary.stats.ground, 1, 'handover counts ground traffic');
eq(summary.stats.queue, 1, 'handover counts the queue');
eq(summary.stats.cleared, 1, 'handover counts cleared levels');
ok(summary.text.includes('shift handover'), 'the brief names the handover');
ok(summary.text.includes('OPS303'), 'the brief names an arrival');
ok(summary.text.includes('FL060'), 'the brief carries the cleared level');
const emptySummary = handoverSummary({});
eq(emptySummary.stats.total, 0, 'an empty handover is safe');
ok(emptySummary.text.includes('none'), 'an empty handover says ATIS is missing');

// --- training ------------------------------------------------------------
eq(Object.keys(TRAINING_SCENARIOS).length, 3, 'three training scenarios ship');
for (const [id, scenario] of Object.entries(TRAINING_SCENARIOS)) {
    ok(scenario.title && scenario.brief && scenario.notes.length > 0, `${id} has a brief and notes`);
    ok(scenario.aircraft.length >= 2, `${id} has traffic to work`);
    ok(scenario.airport && scenario.airport.icao === 'IRFD', `${id} uses IRFD`);
}
const copy = trainingScenario('conflict');
copy.aircraft[0].callsign = 'CHANGED';
eq(TRAINING_SCENARIOS.conflict.aircraft[0].callsign, 'OPS101', 'a training copy cannot mutate the shipped scenario');
eq(trainingScenario('missing'), null, 'an unknown scenario returns null');

console.log(`verify-ops-core: PASS (${checks} checks)`);
