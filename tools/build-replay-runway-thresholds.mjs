// ATASOFT v10.0.0 - build the server-side runway threshold table used by the
// automatic departure/arrival runway recorder.
//
// Source of truth: src/data/RunwayThresholds.js (GENERATED from the published
// approach charts) and src/data/AirportInfo.js (published runway list).
// Output: inc/replay-runway-thresholds.php. Run after either source changes:
//     node tools/build-replay-runway-thresholds.mjs
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const source = fs.readFileSync(path.join(root, 'src/data/RunwayThresholds.js'), 'utf8');
const airportsSource = fs.readFileSync(path.join(root, 'src/data/AirportInfo.js'), 'utf8');

const listed = new Map();
const airportRe = /"([A-Z]{4})"\s*:\s*\{([\s\S]*?)"ChartsLinkPath"/g;
let am;
while ((am = airportRe.exec(airportsSource))) {
    const rm = am[2].match(/"runways"\s*:\s*\[([^\]]*)\]/);
    if (!rm) continue;
    const names = [...rm[1].matchAll(/"([^"]+)"/g)].map((m) => m[1].toUpperCase());
    if (names.length) listed.set(am[1], names);
}

const rows = [];
const re = /"([A-Z]{4})-([A-Z0-9]+)"\s*:\s*\{\s*x:\s*(-?[\d.]+)\s*,\s*y:\s*(-?[\d.]+)\s*,\s*hdg:\s*(-?[\d.]+)\s*\}/g;
let m;
while ((m = re.exec(source))) {
    const [, icao, runway, x, y, hdg] = m;
    rows.push({
        key: `${icao}-${runway}`,
        airport: icao,
        runway: runway.toUpperCase(),
        x: Number(x),
        y: Number(y),
        hdg: Number(hdg),
        listed: (listed.get(icao) || []).includes(runway.toUpperCase()) ? 1 : 0,
    });
}
if (rows.length < 30) {
    console.error(`Only ${rows.length} thresholds parsed - refusing to write a partial table.`);
    process.exit(1);
}
rows.sort((a, b) => a.key.localeCompare(b.key));

let php = `<?php
declare(strict_types=1);

/**
 * ATASOFT v10.0.0 - GENERATED FILE, do not hand-edit.
 * Build: node tools/build-replay-runway-thresholds.mjs
 *
 * Runway thresholds in scope world units (position.x / 100), with the inbound
 * course in degrees true, copied from src/data/RunwayThresholds.js. The replay
 * runway recorder compares a takeoff roll start / touchdown sample against
 * these to record the departure and arrival runway automatically.
 *
 * Thresholds: ${rows.length}   Airports: ${new Set(rows.map((r) => r.airport)).size}
 */
return [
`;
for (const row of rows) {
    php += `    '${row.key}' => ['airport' => '${row.airport}', 'runway' => '${row.runway}', 'x' => ${row.x}, 'y' => ${row.y}, 'hdg' => ${row.hdg}, 'listed' => ${row.listed}],\n`;
}
php += `];
`;
fs.writeFileSync(path.join(root, 'inc/replay-runway-thresholds.php'), php);
console.log(`wrote inc/replay-runway-thresholds.php: ${rows.length} thresholds, ${new Set(rows.map((r) => r.airport)).size} airports, ${listed.size} airports in AirportInfo`);
