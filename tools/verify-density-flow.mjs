import { radarSourceText } from './radarSource.mjs';
// ATASOFT 9.1.0 - C12 density flow.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planDensityFlow, DENSITY_FLOW_DEFAULTS } from '../src/densityFlow.js';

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

const base = [
    { id: 'ARR1', callsign: 'AAL1', phase: 'arrival', state: 'air', etaMin: 1 },
    { id: 'ARR2', callsign: 'AAL2', phase: 'arrival', state: 'air', etaMin: 2 },
    { id: 'DEP1', callsign: 'DAL1', phase: 'departure', state: 'ground', readyAt: 1 },
    { id: 'DEP2', callsign: 'DAL2', phase: 'departure', state: 'ground', readyAt: 2 },
    { id: 'OTH1', callsign: 'N100', phase: 'other', state: 'air', etaMin: 5 },
    { id: 'OTH2', callsign: 'N200', phase: 'other', state: 'ground' },
];

check('defaults use busy threshold 4 and strict three stages', () => {
    assert.equal(DENSITY_FLOW_DEFAULTS.busyThreshold, 4);
    assert.deepEqual(DENSITY_FLOW_DEFAULTS.stages, ['arrivals', 'departures', 'others']);
});

check('busy single runway: arrivals land, departures and others are held', () => {
    const plan = planDensityFlow({ aircraft: base, runways: ['27'] });
    assert.equal(plan.busy, true);
    assert.equal(plan.singleRunway, true);
    assert.equal(plan.stage, 'arrivals');
    const byId = Object.fromEntries(plan.sequence.map(row => [row.id, row]));
    assert.equal(byId.ARR1.action, 'land');
    assert.equal(byId.ARR2.action, 'land');
    assert.equal(byId.DEP1.action, 'hold_ground');
    assert.equal(byId.DEP2.action, 'hold_ground');
    assert.equal(byId.OTH1.action, 'hold_air');
    assert.equal(byId.OTH2.action, 'hold_ground');
    assert.ok(plan.sequence.findIndex(r => r.id === 'ARR1') < plan.sequence.findIndex(r => r.id === 'DEP1'));
    assert.ok(plan.sequence.findIndex(r => r.id === 'DEP1') < plan.sequence.findIndex(r => r.id === 'OTH1'));
});

check('after arrivals clear, departures get takeoff first', () => {
    const plan = planDensityFlow({ aircraft: base, runways: ['27'], clearancePhase: true });
    assert.equal(plan.stage, 'departures');
    const byId = Object.fromEntries(plan.sequence.map(row => [row.id, row]));
    assert.equal(byId.DEP1.action, 'takeoff');
    assert.equal(byId.DEP2.action, 'takeoff');
    assert.equal(byId.OTH1.action, 'hold_air');
});

check('when only others remain after clearance, they are sent to land/taxi', () => {
    const aircraft = [
        { id: 'OTH1', callsign: 'N100', phase: 'other', state: 'air', etaMin: 1 },
        { id: 'OTH2', callsign: 'N200', phase: 'other', state: 'ground' },
        { id: 'A1', callsign: 'AAL1', phase: 'arrival', state: 'air' },
        { id: 'D1', callsign: 'DAL1', phase: 'departure', state: 'ground' },
    ];
    const plan = planDensityFlow({ aircraft, runways: ['27'], clearancePhase: true });
    const byId = Object.fromEntries(plan.sequence.map(row => [row.id, row]));
    assert.equal(byId.D1.action, 'takeoff');
    assert.equal(plan.stage, 'departures');
    const plan2 = planDensityFlow({ aircraft: aircraft.filter(a => a.phase === 'other'), runways: ['27'], forceBusy: true, clearancePhase: true });
    assert.equal(plan2.stage, 'others');
    const byId2 = Object.fromEntries(plan2.sequence.map(row => [row.id, row]));
    assert.equal(byId2.OTH1.action, 'land');
    assert.equal(byId2.OTH2.action, 'taxi');
});

check('quiet runway has no holds and keeps normal flow', () => {
    const plan = planDensityFlow({ aircraft: base.slice(0, 2), runways: ['27'] });
    assert.equal(plan.busy, false);
    assert.equal(plan.stage, 'normal');
    assert.ok(plan.sequence.every(row => row.action === 'land'));
});

check('two runways spread arrivals across both and never mix land + takeoff on one runway', () => {
    const aircraft = [
        { id: 'A1', callsign: 'AAL1', phase: 'arrival', state: 'air' },
        { id: 'A2', callsign: 'AAL2', phase: 'arrival', state: 'air' },
        { id: 'A3', callsign: 'AAL3', phase: 'arrival', state: 'air' },
        { id: 'A4', callsign: 'AAL4', phase: 'arrival', state: 'air' },
        { id: 'D1', callsign: 'DAL1', phase: 'departure', state: 'ground', runway: '09L' },
    ];
    const plan = planDensityFlow({ aircraft, runways: ['09L', '09R'], clearancePhase: true });
    // Only D1 remains after the arrival clearance phase: it takes 09L.
    assert.equal(plan.sequence.length, 1);
    assert.equal(plan.sequence[0].action, 'takeoff');
    assert.equal(plan.sequence[0].runway, '09L');

    const planArr = planDensityFlow({ aircraft, runways: ['09L', '09R'] });
    const arrivals = planArr.sequence.filter(row => row.id.startsWith('A'));
    assert.equal(arrivals.length, 4);
    assert.deepEqual(new Set(arrivals.map(row => row.runway)), new Set(['09L', '09R']));
    const used = arrivals.map(row => row.runway);
    // Alternating keeps both runways balanced.
    assert.equal(used.filter(x => x === '09L').length, 2);
    assert.equal(used.filter(x => x === '09R').length, 2);
    // No landing and takeoff on the same runway in the same busy stage.
    const dep = planArr.sequence.find(row => row.id === 'D1');
    assert.ok(dep.action === 'hold_ground' || !arrivals.some(row => row.runway === dep.runway), 'departure shares a runway with arrivals');
});

check('ground help gives hold and taxi sentences for GND', () => {
    const plan = planDensityFlow({ aircraft: base, runways: ['27'] });
    const texts = plan.gndHelp.map(row => row.text);
    assert.ok(texts.some(t => /GND: hold DAL1/.test(t)));
    assert.ok(texts.some(t => /GND: hold N200/.test(t)));
    const after = planDensityFlow({ aircraft: base, runways: ['27'], clearancePhase: true });
    assert.ok(after.gndHelp.some(t => /GND: taxi DAL1 to holding point RWY 27/.test(t.text)));
});

check('main.js exposes the density flow plan for the live feed', () => {
    const main = radarSourceText();
    assert.match(main, /planDensityFlow/);
    assert.match(main, /__atasoftDensityFlow/);
});

console.log(`\n${passed} checks passed, exit=${process.exitCode || 0}`);
