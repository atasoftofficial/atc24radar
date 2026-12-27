#!/usr/bin/env node
/*
 * verify-traffic-list.mjs - the live traffic list's pure contract.
 *
 * Run: node tools/verify-traffic-list.mjs
 */
import assert from 'node:assert/strict';
import {
    applyTrafficFilters,
    buildTrafficRows,
    filterTraffic,
    formatAltitude,
    formatDistance,
    formatHeading,
    formatRoute,
    formatSpeed,
    formatTrailAge,
    hasTrafficFilters,
    parseTrafficFilters,
} from '../src/trafficList.js';

let checks = 0;
const ok = (value, message) => {
    assert.ok(value, message);
    checks += 1;
};
const eq = (actual, expected, message) => {
    assert.equal(actual, expected, message);
    checks += 1;
};
const near = (actual, expected, message) => {
    assert.ok(Math.abs(actual - expected) < 1e-6, message);
    checks += 1;
};

const NM = 3307.14286; // feed x/y units for one nautical mile
const station = 'TEST';
const stationPoint = { x: 0, y: 0 };
const feed = {
    APP1: {
        callsign: 'APP1', position: { x: NM * 12, y: 0 }, altitude: 3000,
        groundSpeed: 180, heading: 90, fpm: -300,
        flightPlan: { departing: 'AAAA', arriving: station, aircraft: 'A320' },
        trail: [[0, 0, 0, 0], [1, 1, 0, 0], [2, 2, 0, 0]],
    },
    DEP1: {
        callsign: 'DEP1', position: { x: NM * 2, y: 0 }, altitude: 10000,
        groundSpeed: 250, heading: 270, fpm: -900,
        flightPlan: { departing: station, arriving: 'BBBB', aircraft: 'B738' },
    },
    OVER1: {
        callsign: 'OVER1', position: { x: NM * 1, y: 0 }, altitude: 35000,
        groundSpeed: 460, heading: 180, fpm: 0,
        flightPlan: { departing: 'CCCC', arriving: 'DDDD', aircraft: 'B77W' },
    },
    GND1: {
        callsign: 'GND1', position: { x: NM * 0.1, y: 0 }, altitude: 0,
        groundSpeed: 0, heading: 0, isOnGround: true,
        flightPlan: { departing: station, arriving: 'EEEE' },
    },
};

const rows = buildTrafficRows(feed, { station, stationPoint, conflicts: [] });
eq(rows.length, 4, 'all four aircraft become rows');
eq(rows[0].callsign, 'APP1', 'an arrival on approach ranks above closer airborne traffic');
eq(rows[0].priority.key, 'approach', 'the approach state is explicit');
eq(rows[1].callsign, 'DEP1', 'a descending departure ranks next');
eq(rows[1].priority.key, 'descend', 'descent is not left as a normal row');
eq(rows[2].callsign, 'OVER1', 'normal airborne traffic follows urgency');
eq(rows[3].callsign, 'GND1', 'ground traffic ranks below airborne traffic');
near(rows[0].distanceNm, 12, 'feed position becomes distance in NM');
eq(rows[0].flightType, 'ARR', 'the station makes APP1 an arrival');
eq(rows[1].flightType, 'DEP', 'the station makes DEP1 a departure');
eq(rows[2].flightType, 'OVER', 'neither endpoint makes an overflight');
eq(rows[3].altitudeBand, 'ground', 'ground is its own altitude band');
eq(rows[0].trailAgeSec, 6, 'three server points are about six seconds of trail');

// A conflict outranks approach and descent, and its countdown is carried.
const withConflict = buildTrafficRows(feed, {
    station,
    stationPoint,
    conflicts: [{
        idA: 'DEP1', idB: 'OVER1', callsignA: 'DEP1', callsignB: 'OVER1',
        timeToLossSec: 24, severity: 'warning', horizontalNm: 2.1, verticalFt: 500,
    }],
});
eq(withConflict[0].priority.key, 'conflict', 'a conflict is the highest non-emergency priority');
eq(withConflict[1].priority.key, 'conflict', 'both sides of the pair are marked');
ok(['DEP1', 'OVER1'].includes(withConflict[0].callsign)
    && ['DEP1', 'OVER1'].includes(withConflict[1].callsign), 'the conflict pair is the first two rows');
eq(withConflict[0].priority.seconds, 24, 'the countdown is kept for the card');

// Emergency is the one thing above a conflict.
const emergency = buildTrafficRows({
    MAYDAY: { callsign: 'MAYDAY', position: { x: 0, y: 0 }, altitude: 4000, isEmergencyOccuring: true },
}, { station, stationPoint, conflicts: [] });
eq(emergency[0].priority.key, 'emergency', 'an emergency tops the list');

// Missing readings are null and the formatter prints the em dash.
const sparse = buildTrafficRows({ 'NO DATA': { callsign: 'NO DATA' } }, { conflicts: [] })[0];
eq(sparse.altitude, null, 'missing altitude is null');
eq(sparse.speed, null, 'missing speed is null');
eq(sparse.heading, null, 'missing heading is null');
eq(sparse.distanceNm, null, 'missing position/station is null');
eq(sparse.flightType, '', 'a missing route is unknown, not an overflight');
eq(sparse.trailAgeSec, null, 'a missing trail has no age');
eq(formatAltitude(sparse), '—', 'missing altitude prints the em dash');
eq(formatSpeed(sparse), '—', 'missing speed prints the em dash');
eq(formatHeading(sparse), '—', 'missing heading prints the em dash');
eq(formatDistance(sparse), '—', 'missing distance prints the em dash');
eq(formatRoute(sparse), '—', 'missing route prints the em dash');
eq(formatTrailAge(null), '—', 'missing trail age prints the em dash');
eq(formatAltitude(rows[3]), 'GND', 'ground traffic says GND, not an altitude');
eq(formatTrailAge(75), '1m', 'trail age is short and readable');
eq(formatTrailAge(8), '8s', 'seconds stay seconds');

// Filters ---------------------------------------------------------------
eq(filterTraffic(rows, { q: 'app' }).length, 1, 'callsign search is case-insensitive');
eq(filterTraffic(rows, { airport: station }).length, 4, 'the reference field keeps every flight, including overflights');
eq(filterTraffic(rows, { altitude: 'mid' }).map((row) => row.callsign).join(','), 'DEP1', 'mid band selects 5,000-15,000 ft');
eq(filterTraffic(rows, { altitude: 'ground' }).length, 1, 'ground band is selectable');
eq(filterTraffic(rows, { kind: 'ARR' }).map((row) => row.callsign).join(','), 'APP1', 'ARR means arriving at the station');
eq(filterTraffic(rows, { kind: 'DEP' }).length, 2, 'DEP includes the filed departure and the ground aircraft');
eq(filterTraffic(rows, { kind: 'OVER' }).length, 1, 'OVER is the remaining traffic');
eq(filterTraffic(rows, { airport: 'BBBB', kind: 'ARR' }).length, 1, 'a reference field changes what ARR means');
eq(filterTraffic(rows, { airport: 'TEST', kind: 'OVER' }).map((row) => row.callsign).join(','), 'OVER1', 'OVER lists a flight between two other fields while TEST is selected');
eq(filterTraffic(rows, { q: 'zzzz' }).length, 0, 'no match is an empty result, not an error');
eq(filterTraffic([sparse], { kind: 'OVER' }).length, 0, 'a missing route is not counted as an overflight');

// URL state ------------------------------------------------------------
const parsed = parseTrafficFilters('?tl_q=abc&tl_airport=test&tl_alt=low&tl_kind=arr');
eq(parsed.q, 'abc', 'search survives a reload');
eq(parsed.airport, 'TEST', 'airport is normalized');
eq(parsed.altitude, 'low', 'altitude band survives a reload');
eq(parsed.kind, 'ARR', 'flight type is normalized');
eq(hasTrafficFilters('?tl_q=abc'), true, 'the panel knows the URL carries filters');
eq(hasTrafficFilters('?foo=bar'), false, 'unrelated query keys do not open the panel');
const invalid = parseTrafficFilters('?tl_alt=999&tl_kind=XYZ&tl_airport=<x>');
eq(invalid.altitude, '', 'an unknown band is dropped');
eq(invalid.kind, '', 'an unknown kind is dropped');
eq(invalid.airport, 'X', 'airport input is stripped to safe characters');

const params = new URLSearchParams('foo=bar&tl_q=old&tl_alt=mid');
applyTrafficFilters(params, { q: 'new', airport: 'test', altitude: 'low', kind: 'ARR' });
eq(params.get('foo'), 'bar', 'unrelated URL keys are preserved');
eq(params.get('tl_q'), 'new', 'the search is written');
eq(params.get('tl_airport'), 'TEST', 'the airport is written');
eq(params.get('tl_alt'), 'low', 'the band is written');
eq(params.get('tl_kind'), 'ARR', 'the kind is written');
applyTrafficFilters(params, { q: '', airport: '', altitude: '', kind: '' });
eq(params.get('tl_q'), null, 'clearing a filter removes its URL key');
eq(params.get('tl_alt'), null, 'clearing the band removes its URL key');

// Distance order within the same urgency --------------------------------
const distanceRows = buildTrafficRows({
    FAR: { callsign: 'FAR', position: { x: NM * 8, y: 0 }, altitude: 20000, groundSpeed: 300, fpm: 0 },
    NEAR: { callsign: 'NEAR', position: { x: NM * 3, y: 0 }, altitude: 20000, groundSpeed: 300, fpm: 0 },
}, { station, stationPoint, conflicts: [] });
eq(distanceRows[0].callsign, 'NEAR', 'equal urgency sorts by distance');

// A conflict computed by the shared engine also reaches the row ----------
const pair = {
    EAST: { callsign: 'EAST', position: { x: NM * 10, y: 0 }, altitude: 5000, groundSpeed: 250, heading: 90 },
    WEST: { callsign: 'WEST', position: { x: NM * 13, y: 0 }, altitude: 5100, groundSpeed: 250, heading: 270 },
};
const computed = buildTrafficRows(pair, { station, stationPoint });
ok(computed[0].priority.key === 'conflict' && computed[1].priority.key === 'conflict',
    'the shared conflict engine marks both aircraft in the list');

console.log(`${checks} checks, 0 failed`);
console.log('RESULT: PASS');
