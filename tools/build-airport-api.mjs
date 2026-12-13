#!/usr/bin/env node
// Generate api/data/airports.json from the two website sources:
//   src/data/AirportInfo.js      - the published runway list
//   src/data/RunwayThresholds.js - chart threshold x/y and inbound heading
// The API uses the same map coordinates as the radar, so landing distance and
// the nearest threshold cannot drift from the browser or the Windows app.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const airportSource = fs.readFileSync(path.join(root, 'src/data/AirportInfo.js'), 'utf8');
const thresholdSource = fs.readFileSync(path.join(root, 'src/data/RunwayThresholds.js'), 'utf8');

const airports = new Map();
const airportPattern = /"([A-Z]{4})"\s*:\s*\{[\s\S]*?"name"\s*:\s*"([^"]*)"[\s\S]*?"runways"\s*:\s*\[([^\]]*)\]/g;
for (const match of airportSource.matchAll(airportPattern)) {
    const runways = [...match[3].matchAll(/"([^"]+)"/g)]
        .map(item => item[1].trim().toUpperCase())
        .filter(name => /^\d{1,2}[LCR]?$/.test(name));
    airports.set(match[1], { name: match[2], runways });
}

const thresholds = new Map();
const thresholdPattern = /"([A-Z]{4})-(\d{1,2}[LCR]?)"\s*:\s*\{\s*x:\s*(-?[\d.]+)\s*,\s*y:\s*(-?[\d.]+)\s*,\s*hdg:\s*(-?[\d.]+)/g;
for (const match of thresholdSource.matchAll(thresholdPattern)) {
    thresholds.set(`${match[1]}-${match[2]}`, {
        x: Number(match[3]),
        y: Number(match[4]),
        heading: Number(match[5]),
    });
}

const designatorHeading = runway => {
    const match = /^(\d{1,2})/.exec(runway);
    return match ? (Number(match[1]) * 10) % 360 : null;
};
const round = value => Math.round(value * 1000) / 1000;

const payload = {};
for (const [icao, airport] of [...airports.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const runways = airport.runways.map(name => {
        const threshold = thresholds.get(`${icao}-${name}`);
        return threshold
            ? { name, x: round(threshold.x), y: round(threshold.y), heading: round(threshold.heading) }
            : { name, x: null, y: null, heading: designatorHeading(name) };
    });
    payload[icao] = { name: airport.name, runways };
}

const target = path.join(root, 'api/data/airports.json');
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, `${JSON.stringify(payload, null, 2)}\n`);
const runwayCount = Object.values(payload).reduce((sum, airport) => sum + airport.runways.length, 0);
console.log(`api/data/airports.json: ${Object.keys(payload).length} airports, ${runwayCount} runways, ${thresholds.size} chart thresholds`);
