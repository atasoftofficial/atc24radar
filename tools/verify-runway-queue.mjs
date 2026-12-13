#!/usr/bin/env node
/*
 * verify-runway-queue.mjs - the runway queue's pure contract.
 *
 * Checks the requested rule with a two-runway field and a one-runway field:
 *   * high altitude -> farther threshold, low altitude -> nearer threshold;
 *   * wind gives the headwind runway priority;
 *   * a wind direction change may move the runway, but a normal poll does not;
 *   * the airport queue is ordered by urgency/ETA, with stable numbers;
 *   * two aircraft inside 3 NM and 1,000 ft on one runway get a warning;
 *   * missing runway data is reported, never invented.
 *
 * Run: node tools/verify-runway-queue.mjs
 */
import assert from 'node:assert/strict';
import { buildTrafficRows } from '../src/trafficList.js';
import AirportInfo from '../src/data/AirportInfo.js';
import GroundOffsets from '../src/data/GroundOffsets.js';
import RunwayThresholds from '../src/data/RunwayThresholds.js';
import {
    RUNWAY_QUEUE_DEFAULTS,
    buildRunwayData,
    createRunwayQueue,
    missingRunwayData,
} from '../src/runwayQueue.js';

const NM = 3307.14286 / 100;
let checks = 0;
function ok(value, message) {
    assert.ok(value, message);
    checks += 1;
}
function eq(actual, expected, message) {
    assert.equal(actual, expected, message);
    checks += 1;
}
function near(actual, expected, message, tolerance = 1e-6) {
    assert.ok(Math.abs(actual - expected) <= tolerance, `${message} (${actual} vs ${expected})`);
    checks += 1;
}

const info = {
    TST: { runways: ['09', '27'], noLanding: [] },
    ONE: { runways: ['18'], noLanding: [] },
    GAP: { runways: ['36'], noLanding: [] },
};
const thresholds = {
    'TST-09': { x: 0, y: 0, hdg: 90 },
    'TST-27': { x: 10 * NM, y: 0, hdg: 270 },
    'ONE-18': { x: 0, y: 0, hdg: 180 },
};
const airports = {
    TST: { x: 0, y: 0 },
    ONE: { x: 0, y: 0 },
    GAP: { x: 0, y: 0 },
};
const feedX = nm => nm * NM * 100;

function aircraft(id, { airport = 'TST', eastNm = 2, altitude = 3000, speed = 180, callsign = id } = {}) {
    return {
        id,
        callsign,
        arr: airport,
        x: feedX(eastNm),
        y: 0,
        altitude,
        speed,
        ground: false,
        priority: { rank: 2, key: 'approach' },
        approach: true,
    };
}

function makeQueue(config = {}) {
    return createRunwayQueue({
        airportInfo: info,
        thresholds,
        airports,
        config: { switchMinDwellMs: 0, ...config },
    });
}

// Two runways: high altitude goes to the FAR threshold, low to the NEAR one.
{
    const queue = makeQueue();
    const low = aircraft('LOW', { eastNm: 2, altitude: 3000 });
    const high = aircraft('HIGH', { eastNm: 2, altitude: 20000 });
    const lowResult = queue.update([low], { now: 1000, windFor: () => null });
    const highResult = queue.update([high], { now: 1001, windFor: () => null });
    eq(lowResult.byId.get('LOW').rwy, '09', 'low altitude picks the near runway');
    eq(highResult.byId.get('HIGH').rwy, '27', 'high altitude picks the far runway');
    ok(lowResult.byId.get('LOW').runwaySource === 'low-near', 'low choice reports its source');
    ok(highResult.byId.get('HIGH').runwaySource === 'high-far', 'high choice reports its source');
}

// A single runway always stays that runway.
{
    const queue = makeQueue();
    const low = aircraft('LOW1', { airport: 'ONE', eastNm: 1, altitude: 2000 });
    const high = aircraft('HIGH1', { airport: 'ONE', eastNm: 1, altitude: 24000 });
    eq(queue.update([low], { now: 1100, windFor: () => null }).byId.get('LOW1').rwy, '18',
        'single runway is used at low altitude');
    eq(queue.update([high], { now: 1101, windFor: () => null }).byId.get('HIGH1').rwy, '18',
        'single runway is used at high altitude');
}

// Wind wins over altitude. With 090/10 both are sent to 09; with 270/10 both
// are sent to 27. The second call also proves a real wind change can switch.
{
    const queue = makeQueue({ switchMinDwellMs: 0, switchWindDeltaDeg: 0 });
    const high = aircraft('WIND', { eastNm: 2, altitude: 20000 });
    const first = queue.update([high], { now: 1200, windFor: () => ({ dir: 90, spd: 10 }) });
    eq(first.byId.get('WIND').rwy, '09', 'headwind runway wins over the far-runway rule');
    const second = queue.update([high], { now: 1201, windFor: () => ({ dir: 270, spd: 12 }) });
    eq(second.byId.get('WIND').rwy, '27', 'a wind direction change moves the runway');
}

// A normal position update does not move a runway that is still offered.
{
    const queue = makeQueue();
    const first = aircraft('HOLD', { eastNm: 2, altitude: 3000 });
    const assigned = queue.update([first], { now: 1300, windFor: () => ({ dir: 90, spd: 8 }) }).byId.get('HOLD');
    eq(assigned.rwy, '09', 'the first wind assignment is 09');
    const moved = aircraft('HOLD', { eastNm: 8, altitude: 3000 });
    const kept = queue.update([moved], {
        now: 1301,
        windFor: () => ({ dir: 88, spd: 8 }),
    }).byId.get('HOLD');
    eq(kept.rwy, '09', 'a small wind/position change keeps the assigned runway');
    eq(kept.runwaySeq, 1, 'the kept assignment still has a queue number');
}

// The default dwell holds a runway through a wind shift until the cooling-off
// period ends, then allows the better headwind runway.
{
    const queue = makeQueue({
        switchMinDwellMs: RUNWAY_QUEUE_DEFAULTS.switchMinDwellMs,
        switchWindDeltaDeg: 0,
    });
    const high = aircraft('DWELL', { eastNm: 2, altitude: 20000 });
    queue.update([high], { now: 1250, windFor: () => ({ dir: 90, spd: 10 }) });
    const early = queue.update([high], { now: 1300, windFor: () => ({ dir: 270, spd: 12 }) });
    eq(early.byId.get('DWELL').rwy, '09', 'the default dwell blocks an immediate wind switch');
    const later = queue.update([high], {
        now: 1300 + RUNWAY_QUEUE_DEFAULTS.switchMinDwellMs + 1,
        windFor: () => ({ dir: 270, spd: 12 }),
    });
    eq(later.byId.get('DWELL').rwy, '27', 'the switch is allowed after the dwell');
}

// Queue order and stable numbering: the nearer aircraft is first even when the
// farther one is much faster. Speed is a tie-break, not a way to overtake.
{
    const queue = makeQueue();
    const near = aircraft('NEAR', { eastNm: 2, altitude: 3000, speed: 100 });
    const far = aircraft('FAR', { eastNm: 4, altitude: 3000, speed: 300 });
    const result = queue.update([far, near], { now: 1400, windFor: () => null });
    eq(result.byId.get('NEAR').runwaySeq, 1, 'near slow arrival is number one');
    eq(result.byId.get('FAR').runwaySeq, 2, 'far fast arrival is number two');
    eq(result.byId.get('NEAR').runwayTotal, 2, 'queue total is shared');
    const changed = queue.update([
        { ...near, speed: 80 },
        { ...far, speed: 400 },
    ], { now: 1401, windFor: () => null });
    eq(changed.byId.get('NEAR').runwaySeq, 1, 'sequence stays stable when speed changes');
    eq(changed.byId.get('FAR').runwaySeq, 2, 'the farther aircraft does not overtake on speed');
}

// The live card order and the queue number agree: the nearest arrival is the
// first card and #1, even if a farther aircraft is faster.
{
    const rows = buildTrafficRows({
        A: { callsign: 'A', position: { x: feedX(2), y: 0 }, altitude: 3000, speed: 100, flightPlan: { arriving: 'TST' } },
        B: { callsign: 'B', position: { x: feedX(4), y: 0 }, altitude: 3000, speed: 300, flightPlan: { arriving: 'TST' } },
    }, { station: 'TST', stationPoint: { x: 0, y: 0 }, conflicts: [] });
    const result = makeQueue().update(rows, { now: 1425, windFor: () => null });
    eq(rows[0].callsign, 'A', 'the nearest card is first in the visible list');
    eq(result.byId.get(rows[0].id).runwaySeq, 1, 'the first card carries queue number one');
}

// Queue rank is local to the arrival airport, not the currently selected
// station. A row without the panel's approach flag still ranks as an approach
// when it is close to its own field.
{
    const queue = makeQueue();
    const local = aircraft('LOCAL', { airport: 'ONE', eastNm: 1, altitude: 3000 });
    local.priority = { rank: 4, key: 'normal' };
    local.approach = false;
    const normal = aircraft('NORMAL', { airport: 'ONE', eastNm: 2, altitude: 3000 });
    normal.priority = { rank: 4, key: 'normal' };
    normal.approach = false;
    const result = queue.update([normal, local], { now: 1450, windFor: () => null });
    eq(result.byId.get('LOCAL').runwaySeq, 1, 'an arrival close to its own field ranks as approach');
    eq(result.byId.get('NORMAL').runwaySeq, 2, 'the comparison uses airport distance, not station distance');
}

// 3 NM / 1,000 ft on the same runway is a warning.
{
    const queue = makeQueue();
    const ahead = aircraft('AHEAD', { eastNm: 2, altitude: 3000, speed: 150 });
    const behind = aircraft('BEHIND', { eastNm: 3.5, altitude: 3400, speed: 150 });
    const result = queue.update([ahead, behind], { now: 1500, windFor: () => null });
    const row = result.byId.get('BEHIND');
    ok(row.runwayConflict, 'a 1.5 NM / 400 ft gap warns');
    eq(row.runwayConflictWith, 'AHEAD', 'the warning names the aircraft ahead');
    near(row.runwaySpacingNm, 1.5, 'the horizontal gap is reported');
    eq(row.runwaySpacingFt, 400, 'the vertical gap is reported');
}

// The warning is a 3 NM / 1,000 ft rule, not a blanket close-traffic rule.
{
    const queue = makeQueue();
    const ahead = aircraft('AHEAD2', { eastNm: 2, altitude: 3000, speed: 150 });
    const behind = aircraft('BEHIND2', { eastNm: 3.5, altitude: 4600, speed: 150 });
    const result = queue.update([ahead, behind], { now: 1600, windFor: () => null });
    ok(!result.byId.get('BEHIND2').runwayConflict, 'a 1,600 ft gap is not a 1,000 ft warning');
}

// Missing thresholds are reported and produce no guessed runway.
{
    const data = buildRunwayData({ airportInfo: info, thresholds, airports });
    const gaps = missingRunwayData(data).filter(issue => issue.icao === 'GAP');
    ok(gaps.some(issue => issue.reason === 'threshold missing' && issue.runway === '36'),
        'a missing threshold is reported');
    const queue = makeQueue();
    const result = queue.update([aircraft('GAP1', { airport: 'GAP', eastNm: 1 })], {
        now: 1700, windFor: () => null,
    });
    eq(result.byId.has('GAP1'), false, 'a missing threshold does not invent a runway');
}

// Threshold values are caller-editable: lowering the high band changes which
// runway the same aircraft gets.
{
    const lowQueue = makeQueue({ highAltitudeFt: 10000 });
    const highQueue = makeQueue({ highAltitudeFt: 25000 });
    const plane = aircraft('BAND', { eastNm: 2, altitude: 12000 });
    eq(lowQueue.update([plane], { now: 1800, windFor: () => null }).byId.get('BAND').rwy, '27',
        'a 12,000 ft aircraft is high when the high band is 10,000 ft');
    eq(highQueue.update([plane], { now: 1801, windFor: () => null }).byId.get('BAND').rwy, '09',
        'the same aircraft is not high when the high band is 25,000 ft');
}

// The real chart data is complete for the radar's airports. ITRC has no
// AirportInfo entry but its runway list comes from its published thresholds.
{
    const data = buildRunwayData({
        airportInfo: AirportInfo,
        thresholds: RunwayThresholds,
        airports: GroundOffsets,
    });
    const active = Object.keys(GroundOffsets);
    const thresholdGaps = missingRunwayData(data).filter(issue =>
        active.includes(issue.icao) && issue.reason === 'threshold missing');
    eq(thresholdGaps.length, 0, 'every radar airport has threshold data');
    const itrc = data.airports.ITRC;
    ok(itrc && itrc.runways.some(runway => runway.rwy === '18')
        && itrc.runways.some(runway => runway.rwy === '36'),
        'ITRC runway list is derived from its thresholds');
    const defaultHigh = RUNWAY_QUEUE_DEFAULTS.highAltitudeFt;
    const defaultLow = RUNWAY_QUEUE_DEFAULTS.lowAltitudeFt;
    ok(defaultHigh > defaultLow, 'the default altitude bands are ordered high above low');
}

console.log(`${checks} checks, 0 failed`);
console.log('RESULT: PASS');
