#!/usr/bin/env node
// Cross-language check for the shared runway rules. The same fixture goes to
// src/runwayQueue.js and to the native Queue through a small C++ runner; the
// two answer strings must match exactly, including runway, sequence and the
// spacing flag.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRunwayQueue } from '../src/runwayQueue.js';
import { RUNWAY_RULES, URGENCY_RANK } from '../src/trafficRules.js';
import AirportInfo from '../src/data/AirportInfo.js';
import GroundOffsets from '../src/data/GroundOffsets.js';
import RunwayThresholds from '../src/data/RunwayThresholds.js';

const root = path.resolve(import.meta.dirname, '..');
const fixture = fs.readFileSync(path.join(root, 'tools/fixtures/runway-parity.fixture'), 'utf8');
const frames = [{ winds: new Map(), rows: [] }];
let frameIndex = 0;
for (const line of fixture.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const parts = line.trim().split(/\s+/);
    if (parts[0] === 'frame') {
        frameIndex = Math.max(1, Number(parts[1])) - 1;
        frames[frameIndex] ||= { winds: new Map(), rows: [] };
    } else if (parts[0] === 'wind') {
        frames[frameIndex].winds.set(parts[1], { dir: Number(parts[2]), spd: Number(parts[3]) });
    } else if (parts[0] === 'row') {
        const [, id, callsign, arr, x, y, altitude, speed, ground, emergency, conflict, approach, descending] = parts;
        frames[frameIndex].rows.push({
            id, callsign, arr, x: Number(x), y: Number(y),
            altitude: Number(altitude), speed: Number(speed),
            ground: ground === '1', emergency: emergency === '1',
            priority: conflict === '1' ? { key: 'conflict' } : null,
            approach: approach === '1', descending: descending === '1',
        });
    }
}

const queue = createRunwayQueue({
    airportInfo: AirportInfo,
    thresholds: RunwayThresholds,
    airports: GroundOffsets,
});
const webLines = [];
let firstResult = null;
let frameLastResult = null;
for (let frame = 0; frame < frames.length; frame += 1) {
    const result = queue.update(frames[frame].rows, {
        now: 1000000 + frame * 100000,
        windFor: icao => frames[frame].winds.get(icao) || null,
    });
    if (!firstResult) firstResult = result;
    webLines.push(`FRAME|${frame + 1}`);
    for (const airport of [...result.airports.values()].sort((a, b) => a.icao.localeCompare(b.icao))) {
        webLines.push(`AIRPORT|${airport.icao}|${airport.total}`);
        for (const item of airport.queue) {
            webLines.push(`ITEM|${airport.icao}|${item.row.id}|${item.rwy}|${item.seq}|${item.total}|${item.source}|${item.runwayConflict ? 1 : 0}`);
        }
    }
    if (frame === frames.length - 1) frameLastResult = result;
}

const devkit = process.env.W64DEVKIT || 'C:\\tools-temp\\w64devkit';
const gxx = path.join(devkit, 'bin', process.platform === 'win32' ? 'g++.exe' : 'g++');
const exe = path.join(os.tmpdir(), `atc24-runway-parity-${process.pid}.exe`);
const compile = spawnSync(gxx, [
    '-std=c++20', '-O0', `-I${path.join(root, 'desktop/src')}`,
    path.join(root, 'desktop/tests/runway_parity_cli.cpp'),
    path.join(root, 'desktop/src/runway_queue.cpp'),
    '-o', exe,
], { encoding: 'utf8' });
if (compile.status !== 0) {
    console.error(compile.stderr || compile.stdout || `g++ not found at ${gxx}`);
    process.exit(1);
}
const native = spawnSync(exe, [], { input: fixture, encoding: 'utf8' });
fs.rmSync(exe, { force: true });
if (native.status !== 0) {
    console.error(native.stderr || 'native runway parity runner failed');
    process.exit(1);
}
const nativeLines = native.stdout.trim().split(/\r?\n/).filter(Boolean);

let checks = 0;
let failed = 0;
function check(name, condition, detail = '') {
    checks += 1;
    if (!condition) {
        failed += 1;
        console.error(`FAIL ${name}${detail ? `: ${detail}` : ''}`);
    }
}

check('web and C++ output length', webLines.length === nativeLines.length,
    `${webLines.length} vs ${nativeLines.length}`);
const count = Math.min(webLines.length, nativeLines.length);
for (let i = 0; i < count; i += 1) {
    check(`line ${i + 1}`, webLines[i] === nativeLines[i], `${webLines[i]} != ${nativeLines[i]}`);
}

const byId = new Map();
for (const item of firstResult.airports.values()) {
    for (const row of item.queue) byId.set(row.row.id, row);
}
check('IRFD emergency first', byId.get('E1')?.seq === 1);
check('IRFD conflict second', byId.get('C1')?.seq === 2);
check('IRFD spacing pair flagged', byId.get('S1')?.runwayConflict === true
    && byId.get('S2')?.runwayConflict === true);
check('IBTH wind keeps high aircraft on 09', byId.get('W1')?.rwy === '09');
check('IBTH low aircraft on 09', byId.get('L2')?.rwy === '09');
const lastH1 = frameLastResult?.airports.get('IRFD')?.queue.find(item => item.row.id === 'H1');
check('second snapshot applies the wind-driven runway change', Boolean(lastH1) && lastH1.rwy !== byId.get('H1')?.rwy,
    `${byId.get('H1')?.rwy} -> ${lastH1?.rwy}`);

// The generated C++ headers must still carry the JS numbers. This catches a
// stale checked-in header even when the two queue engines agree with each
// other's old values.
const trafficHeader = fs.readFileSync(path.join(root, 'desktop/src/traffic_rules.h'), 'utf8');
const runwayHeader = fs.readFileSync(path.join(root, 'desktop/src/runway_data.h'), 'utf8');
const urgencyNames = {
    emergency: 'URGENCY_EMERGENCY', conflict: 'URGENCY_CONFLICT', approach: 'URGENCY_APPROACH',
    descend: 'URGENCY_DESCEND', normal: 'URGENCY_NORMAL', ground: 'URGENCY_GROUND',
};
for (const [key, name] of Object.entries(urgencyNames)) {
    check(`generated ${name}`, trafficHeader.includes(`constexpr int ${name} = ${URGENCY_RANK[key]};`));
}
const ruleNames = {
    highAltitudeFt: 'RUNWAY_HIGH_ALTITUDE_FT', lowAltitudeFt: 'RUNWAY_LOW_ALTITUDE_FT',
    nearBandNm: 'RUNWAY_NEAR_BAND_NM', farBandNm: 'RUNWAY_FAR_BAND_NM',
    minWindKt: 'RUNWAY_MIN_WIND_KT', headwindToleranceKt: 'RUNWAY_HEADWIND_TOLERANCE_KT',
    switchWindDeltaDeg: 'RUNWAY_SWITCH_WIND_DELTA_DEG',
    switchWindSpeedDeltaKt: 'RUNWAY_SWITCH_WIND_SPEED_DELTA_KT',
    switchHeadwindMarginKt: 'RUNWAY_SWITCH_HEADWIND_MARGIN_KT',
    switchMinDwellMs: 'RUNWAY_SWITCH_MIN_DWELL_MS', separationNm: 'RUNWAY_SEPARATION_NM',
    separationFt: 'RUNWAY_SEPARATION_FT', approachDistanceNm: 'RUNWAY_APPROACH_DISTANCE_NM',
    approachWideDistanceNm: 'RUNWAY_APPROACH_WIDE_DISTANCE_NM',
    approachAltitudeFt: 'RUNWAY_APPROACH_ALTITUDE_FT', minSpeedKt: 'RUNWAY_MIN_SPEED_KT',
    forgetAfterMs: 'RUNWAY_FORGET_AFTER_MS',
};
for (const [key, name] of Object.entries(ruleNames)) {
    check(`generated ${name}`, trafficHeader.includes(` ${name} = ${RUNWAY_RULES[key]};`));
}
const countRows = (header, marker) => {
    const start = header.indexOf(marker);
    const end = header.indexOf('};', start);
    return (header.slice(start, end).match(/^\s*\{"/gm) || []).length;
};
const expectedAirports = new Set([
    ...Object.keys(AirportInfo),
    ...Object.keys(RunwayThresholds).map(key => key.split('-')[0]),
]).size;
const airportRows = countRows(runwayHeader, 'constexpr AirportRunways AIRPORTS[] = {');
const thresholdRows = countRows(runwayHeader, 'constexpr Threshold THRESHOLDS[] = {');
const centreRows = countRows(runwayHeader, 'constexpr Center CENTERS[] = {');
check('generated airport count', airportRows === expectedAirports,
    `${airportRows} vs ${expectedAirports}`);
check('generated threshold count', thresholdRows === Object.keys(RunwayThresholds).length,
    `${thresholdRows} vs ${Object.keys(RunwayThresholds).length}`);
check('generated centre count', centreRows === Object.keys(GroundOffsets).length,
    `${centreRows} vs ${Object.keys(GroundOffsets).length}`);

console.log(`${checks} checks, ${failed} failed`);
console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS');
process.exit(failed ? 1 : 0);
