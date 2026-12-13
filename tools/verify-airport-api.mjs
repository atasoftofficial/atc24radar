#!/usr/bin/env node
// Guard the generated API airport table against its two website sources.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const airportSource = fs.readFileSync(path.join(root, 'src/data/AirportInfo.js'), 'utf8');
const thresholdSource = fs.readFileSync(path.join(root, 'src/data/RunwayThresholds.js'), 'utf8');
const apiFile = path.join(root, 'api/data/airports.json');

const failures = [];
const check = (condition, message) => { if (!condition) failures.push(message); };

const expectedAirports = new Map();
for (const match of airportSource.matchAll(/"([A-Z]{4})"\s*:\s*\{[\s\S]*?"name"\s*:\s*"([^"]*)"[\s\S]*?"runways"\s*:\s*\[([^\]]*)\]/g)) {
    expectedAirports.set(match[1], [...match[3].matchAll(/"([^"]+)"/g)]
        .map(item => item[1].trim().toUpperCase())
        .filter(name => /^\d{1,2}[LCR]?$/.test(name)));
}
const expectedThresholds = new Map();
for (const match of thresholdSource.matchAll(/"([A-Z]{4})-(\d{1,2}[LCR]?)"\s*:\s*\{\s*x:\s*(-?[\d.]+)\s*,\s*y:\s*(-?[\d.]+)\s*,\s*hdg:\s*(-?[\d.]+)/g)) {
    expectedThresholds.set(`${match[1]}-${match[2]}`, {
        x: Number(match[3]),
        y: Number(match[4]),
        heading: Number(match[5]),
    });
}

check(fs.existsSync(apiFile), 'api/data/airports.json is missing; run node tools/build-airport-api.mjs');
if (failures.length === 0) {
    const api = JSON.parse(fs.readFileSync(apiFile, 'utf8'));
    check(Object.keys(api).length === expectedAirports.size,
        `airport count ${Object.keys(api).length} != ${expectedAirports.size}`);
    for (const [icao, runways] of expectedAirports) {
        const entry = api[icao];
        check(!!entry && Array.isArray(entry.runways), `${icao} is missing`);
        if (!entry || !Array.isArray(entry.runways)) continue;
        check(entry.runways.length === runways.length,
            `${icao} has ${entry.runways.length} runways, expected ${runways.length}`);
        for (const runway of runways) {
            const row = entry.runways.find(item => item.name === runway);
            const threshold = expectedThresholds.get(`${icao}-${runway}`);
            check(!!row, `${icao}-${runway} is missing from the API table`);
            if (!row) continue;
            if (!threshold) {
                check(row.x === null && row.y === null, `${icao}-${runway} has no source threshold but is not null`);
                continue;
            }
            check(Number.isFinite(row.x) && Math.abs(row.x - threshold.x) < 0.001,
                `${icao}-${runway} x ${row.x} != ${threshold.x}`);
            check(Number.isFinite(row.y) && Math.abs(row.y - threshold.y) < 0.001,
                `${icao}-${runway} y ${row.y} != ${threshold.y}`);
            check(Number.isFinite(row.heading) && Math.abs(row.heading - threshold.heading) < 0.001,
                `${icao}-${runway} heading ${row.heading} != ${threshold.heading}`);
        }
    }
}

if (failures.length) {
    for (const failure of failures) console.error(`FAIL ${failure}`);
    process.exit(1);
}
console.log(`PASS airport API table: ${expectedAirports.size} airports, ${expectedThresholds.size} chart thresholds`);
