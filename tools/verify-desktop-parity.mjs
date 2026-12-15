// ATASOFT 9.1.0 - C++ desktop parity for C11/C12/D16/D17/D18/E21/E22.
//
// The browser modules are the source of truth. This test checks their public
// behaviour and the exact constants/wording the native implementation copies.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pickRunway, createRunwayChangeWatcher, runwayChangeText } from '../src/runwayChange.js';
import { planDensityFlow } from '../src/densityFlow.js';
import { buildShiftReport, shiftReportLines, buildShiftReportPdf } from '../src/shiftReport.js';
import { scorePositionSession } from '../src/positionHistory.js';
import { buildHourlyLoad } from '../src/trafficHeatmap.js';
import { assignTeamRoles, teamRoomCode } from '../src/teamMode.js';
import { createTrainingSession } from '../src/trainingMode.js';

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

const cpp = readFileSync(new URL('../desktop/src/parity_features.cpp', import.meta.url), 'utf8');
const header = readFileSync(new URL('../desktop/src/parity_features.h', import.meta.url), 'utf8');
const app = readFileSync(new URL('../desktop/src/app.cpp', import.meta.url), 'utf8');
const shell = readFileSync(new URL('../desktop/src/shell.cpp', import.meta.url), 'utf8');
const build = readFileSync(new URL('../desktop/build.ps1', import.meta.url), 'utf8');
const main = readFileSync(new URL('../desktop/src/main.cpp', import.meta.url), 'utf8');

check('C11 web pick uses chart runways and ATIS priority', () => {
    const pick = pickRunway({
        wind: { direction: 270, speedKt: 12 },
        current: '09',
        airport: 'TEST',
        airportInfoEntry: { runways: ['09', '27'] },
        thresholds: { 'TEST-09': {}, 'TEST-27': {} },
        atis: { dep: ['27'], arr: ['27'] },
    });
    assert.equal(pick.runway, '27');
    assert.equal(pick.source, 'atis');
    assert.match(pick.reason, /within 5 kt/);
});

check('C11 web watcher emits the same runway-change sentence', () => {
    const watcher = createRunwayChangeWatcher();
    const base = {
        airport: 'TEST',
        airportInfoEntry: { runways: ['09', '27'] },
        thresholds: { 'TEST-09': {}, 'TEST-27': {} },
        atis: { dep: ['27'], arr: ['27'] },
        current: '27',
    };
    watcher.update({ ...base, wind: { direction: 270, speedKt: 10 } });
    const event = watcher.update({ ...base, wind: { direction: 90, speedKt: 12 } });
    assert.equal(event.changed, true);
    assert.equal(event.from, '27');
    assert.equal(event.runway, '09');
    assert.equal(runwayChangeText(event), 'TEST runway change: 27 to 09 - wind 090 at 12 kt; wind 090 at 12 kt favours runway 09.');
});

check('C11 C++ copies the same thresholds and sentence', () => {
    assert.match(header, /windShiftDeg = 30/);
    assert.match(header, /minWindKt = 3/);
    assert.match(header, /advantageKt = 5/);
    assert.match(header, /speedChangeKt = 8/);
    assert.match(cpp, /runway change: /);
    assert.match(cpp, /wind shifted to /);
    assert.match(cpp, /ATIS runway /);
});

check('C12 web busy flow is arrivals, then departures, then others', () => {
    const plan = planDensityFlow({
        aircraft: [
            { id: 'A1', callsign: 'AAL1', phase: 'arrival', etaMin: 1 },
            { id: 'A2', callsign: 'AAL2', phase: 'arrival', etaMin: 2 },
            { id: 'D1', callsign: 'DAL1', phase: 'departure', state: 'ground' },
            { id: 'D2', callsign: 'DAL2', phase: 'departure', state: 'ground' },
            { id: 'O1', callsign: 'N100', phase: 'other', etaMin: 5 },
        ],
        runways: ['27'],
    });
    assert.equal(plan.busy, true);
    assert.equal(plan.stage, 'arrivals');
    assert.equal(plan.sequence[0].action, 'land');
    assert.equal(plan.sequence[2].action, 'hold_ground');
    assert.match(plan.summary, /^Density flow arrivals: 2 arrival\(s\), 2 departure\(s\), 1 other\(s\) on 27\.$/);
});

check('C12 C++ copies the same stages, GND text and summary', () => {
    assert.match(cpp, /Density flow /);
    assert.match(cpp, /Normal flow\./);
    assert.match(cpp, /GND: hold /);
    assert.match(cpp, /GND: taxi /);
    assert.match(cpp, /arrivals in progress/);
    assert.match(cpp, /after arrivals and departures/);
});

check('D16 web report rows and PDF match the native report', () => {
    const report = buildShiftReport({
        station: 'test', controller: 'Doruk', startedAt: 1000, endedAt: 1000 + 3661 * 1000,
        trafficCount: 12, landings: [{}, {}, {}], departures: [{}, {}],
        events: [{ time: 100, type: 'landing', title: 'AAL1 landed', detail: 'Airborne to ground transition.' }],
    });
    const lines = shiftReportLines(report);
    assert.equal(lines[0], 'ATC24 RADAR SHIFT REPORT');
    assert.match(lines[3], /1h 01m 01s/);
    assert.match(lines[5], /Landings: 3/);
    const pdf = Buffer.from(buildShiftReportPdf(report)).toString('latin1');
    assert.match(pdf, /^%PDF-1\.4/);
    assert.match(pdf, /%%EOF/);
});

check('D16 C++ copies the report rows and writes PNG/PDF', () => {
    assert.match(cpp, /ATC24 RADAR SHIFT REPORT/);
    assert.match(cpp, /Station: /);
    assert.match(cpp, /Traffic seen: /);
    assert.match(cpp, /Landings: /);
    assert.match(cpp, /Generated: /);
    assert.match(cpp, /GUID_ContainerFormatPng/);
    assert.match(cpp, /%PDF-1\.4/);
});

check('D17 web rating formula is copied by C++', () => {
    const rating = scorePositionSession({
        station: 'TEST', startedAt: 0, endedAt: 3600 * 1000, trafficCount: 10,
        landings: 2, departures: 1, events: [{ type: 'LANDING' }, { type: 'DEPARTURE' }],
    });
    assert.equal(rating.score, 61);
    assert.equal(rating.grade, 'C');
    assert.match(rating.summary, /score 61 \(C\)/);
    assert.match(cpp, /15 \+ trafficPoints \+ operationPoints \+ durationPoints \+ safetyPoints/);
    assert.match(app, /position_history\.tsv/);
});

check('D18 web hourly load and calmest hour are copied by C++', () => {
    const plan = buildHourlyLoad([
        { ts: 1767225600000, count: 2 },
        { ts: 1767227400000, count: 4 },
        { ts: 1767243600000, count: 1 },
    ]);
    assert.equal(plan.hours[0].average, 3);
    assert.equal(plan.busiestHour, 0);
    assert.equal(plan.calmestHour, 5);
    assert.match(plan.summary, /Busiest hour: 00:00 UTC/);
    assert.match(cpp, /Busiest hour: /);
    assert.match(cpp, /calmest hour: /);
});

check('E21 web roles and room code are copied by C++', () => {
    const roles = assignTeamRoles([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
    assert.equal(roles[0].role, 'TOWER');
    assert.equal(roles[1].role, 'GROUND');
    assert.equal(teamRoomCode('test'), 'TEAM-TEST');
    assert.match(cpp, /TEAM-/);
    assert.match(cpp, /TOWER/);
    assert.match(cpp, /GROUND/);
    assert.match(main, /--team/);
});

check('E22 web training scoring is copied by C++', () => {
    const training = createTrainingSession({ scenario: 0 });
    assert.equal(training.submit('TRN101', 'land').points, 10);
    assert.equal(training.submit('TRN102', 'land').points, -5);
    assert.equal(training.submit('TRN101', 'hold').duplicate, true);
    const summary = training.finish();
    assert.equal(summary.score, 5);
    assert.equal(summary.mistakes, 1);
    assert.match(cpp, /Expected /);
    assert.match(cpp, /Already answered; no double score\./);
    assert.match(cpp, /TRAINING 1 - THE CONFLICT/);
});

check('native SHIFT page and OPS tabs are wired into the build', () => {
    assert.match(shell, /nav:page:23/);
    assert.match(build, /parity_features\.cpp/);
    assert.match(build, /shift_desk\.cpp/);
    assert.match(app, /observeParity\(snap\)/);
    assert.match(app, /FLOW CONTROL/);
});

console.log(`\n${passed} checks passed`);
