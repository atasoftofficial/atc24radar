#!/usr/bin/env node
/*
 * verify-boundaries.mjs - the SVG chart and the native map draw the SAME
 * boundary lines.
 *
 * public/assets/boundaries.svg is the source, but desktop/src/map_data.h is a
 * separate generated copy. This check compares every boundary path in the
 * `boundaries` layer with every BOUNDARY_n array used by BOUNDARIES[], so one
 * client cannot silently keep or lose a line the other has.
 *
 * It also pins the Barthelemy/Izolirani cleanup:
 *   - the loose-ended `path58` stub is gone. Its upstream continuation ends
 *     on the Barthelemy edge at 91.600441,108.25083, but that segment crosses
 *     the intentionally merged Barthelemy/Skopelos airspace (verify-airspace
 *     section 6), so restoring it would bring the divider back;
 *   - the added `path-izol-west` helper is gone;
 *   - the real IZOL-Larnaca border stays;
 *   - the merged Barthelemy/Skopelos airspace is not divided again.
 *
 *   node tools/verify-boundaries.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const svgPath = join(root, 'public', 'assets', 'boundaries.svg');
const mapDataPath = join(root, 'desktop', 'src', 'map_data.h');

const svg = readFileSync(svgPath, 'utf8');
const mapData = readFileSync(mapDataPath, 'utf8');

const airspaceSource = readFileSync(join(root, 'src', 'airspace.js'), 'utf8');
const { parseChartPolyline } = await import(
    'data:text/javascript;base64,' + Buffer.from(airspaceSource, 'utf8').toString('base64')
);

const checks = [];
const failures = [];
function check(name, condition, detail) {
    checks.push(name);
    if (condition) {
        console.log(`  ok   ${name}`);
    } else {
        failures.push(name + (detail ? ` (${detail})` : ''));
        console.log(`  FAIL ${name}${detail ? ` (${detail})` : ''}`);
    }
}

// ---------------------------------------------------------------------------
console.log('1) the SVG boundary layer');
// ---------------------------------------------------------------------------
const layerStart = svg.indexOf('id="layer13"');
const layer = layerStart >= 0 ? svg.slice(layerStart) : '';
const svgPaths = [...layer.matchAll(/<path\b[^>]*>/g)]
    .map(match => {
        const tag = match[0];
        const d = (tag.match(/\sd="([^"]+)"/) || [])[1];
        const id = (tag.match(/\sid="([^"]+)"/) || [])[1] || '(no id)';
        return d ? { id, points: parseChartPolyline(d) } : null;
    })
    .filter(Boolean);

check('the boundaries layer exists', layerStart >= 0);
check('every boundary path parses to at least two points',
    svgPaths.every(path => path.points.length >= 2),
    svgPaths.filter(path => path.points.length < 2).map(path => path.id).join(', '));
check('the SVG has 8 boundary paths', svgPaths.length === 8, `${svgPaths.length}`);

const ids = new Set(svgPaths.map(path => path.id));
check('the loose-ended path58 stub is gone', !ids.has('path58'));
check('the path-izol-west helper is gone', !ids.has('path-izol-west'));
check('the real IZOL-Larnaca border stays', ids.has('path-larnaca-izol'));
check('the Barthelemy boundary path59 stays', ids.has('path59'));
check('the eastern sector line path57 stays', ids.has('path57'));

// No path may still be the old 219,-3 -> 330,174 helper.
const hasOldHelper = svgPaths.some(path =>
    path.points.length === 2
    && Math.abs(path.points[0][0] - 219) < 0.001 && Math.abs(path.points[0][1] + 3) < 0.001
    && Math.abs(path.points[1][0] - 330) < 0.001 && Math.abs(path.points[1][1] - 174) < 0.001);
check('no SVG path is the old 219,-3 -> 330,174 helper', !hasOldHelper);

// ---------------------------------------------------------------------------
console.log('\n2) the native map');
// ---------------------------------------------------------------------------
const arrays = new Map();
for (const match of mapData.matchAll(/const MapPoint (BOUNDARY_\d+)\[\]\s*=\s*\{([\s\S]*?)\};/g)) {
    const points = [...match[2].matchAll(/\{(-?[\d.]+)f,\s*(-?[\d.]+)f\}/g)]
        .map(point => [Number(point[1]), Number(point[2])]);
    arrays.set(match[1], points);
}

const shapeBlock = (mapData.match(/const Shape BOUNDARIES\[\]\s*=\s*\{([\s\S]*?)\};/) || [])[1] || '';
const shapeEntries = [...shapeBlock.matchAll(/\{(BOUNDARY_\d+),\s*(\d+)\}/g)]
    .map(match => ({ name: match[1], count: Number(match[2]) }));
const declaredCount = Number((mapData.match(/const int BOUNDARY_COUNT\s*=\s*(\d+);/) || [])[1]);

check('the C++ boundary arrays parse', arrays.size > 0, `${arrays.size}`);
check('the C++ shape table lists every BOUNDARY_n once',
    shapeEntries.length === arrays.size
    && new Set(shapeEntries.map(entry => entry.name)).size === shapeEntries.length,
    `${shapeEntries.length} entries / ${arrays.size} arrays`);
check('BOUNDARY_COUNT matches the shape table',
    declaredCount === shapeEntries.length,
    `${declaredCount} vs ${shapeEntries.length}`);
check('BOUNDARIES[] references every BOUNDARY_n',
    arrays.size === shapeEntries.length
    && shapeEntries.every(entry => arrays.has(entry.name)));
const shapeCountMismatches = shapeEntries.filter(entry =>
    !arrays.has(entry.name) || arrays.get(entry.name).length !== entry.count);
check('every BOUNDARIES[] count matches its array length',
    shapeCountMismatches.length === 0,
    shapeCountMismatches.map(entry => `${entry.name}=${entry.count}`).join(', '));

const hasRemovedHelper = [...arrays.values()].some(points =>
    points.length === 2
    && Math.abs(points[0][0] - 219) < 0.001 && Math.abs(points[0][1] + 3) < 0.001
    && Math.abs(points[1][0] - 330) < 0.001 && Math.abs(points[1][1] - 174) < 0.001);
check('the C++ map has no 219,-3 -> 330,174 helper', !hasRemovedHelper);

// ---------------------------------------------------------------------------
console.log('\n3) SVG and C++ agree');
// ---------------------------------------------------------------------------
check('both sides have the same number of boundary lines',
    svgPaths.length === declaredCount,
    `SVG ${svgPaths.length} / C++ ${declaredCount}`);
check('the SVG paths map one-to-one to BOUNDARY_n',
    svgPaths.every((_, index) => arrays.has(`BOUNDARY_${index}`)));

let coordinateMismatches = 0;
let countMismatches = 0;
for (let index = 0; index < Math.min(svgPaths.length, declaredCount); index += 1) {
    const svgPoints = svgPaths[index].points;
    const cppPoints = arrays.get(`BOUNDARY_${index}`) || [];
    if (svgPoints.length !== cppPoints.length) {
        countMismatches += 1;
        console.log(`       ${svgPaths[index].id}: ${svgPoints.length} SVG points, ${cppPoints.length} C++ points`);
        continue;
    }
    for (let point = 0; point < svgPoints.length; point += 1) {
        if (Math.abs(svgPoints[point][0] - cppPoints[point][0]) > 0.001
            || Math.abs(svgPoints[point][1] - cppPoints[point][1]) > 0.001) {
            coordinateMismatches += 1;
            console.log(`       ${svgPaths[index].id} point ${point}: `
                + `${svgPoints[point].join(',')} SVG / ${cppPoints[point].join(',')} C++`);
            break;
        }
    }
}
check('every boundary has the same point count on both sides',
    countMismatches === 0, `${countMismatches} mismatched`);
check('every boundary coordinate matches within 0.001 map units',
    coordinateMismatches === 0, `${coordinateMismatches} mismatched`);

console.log(`\n${failures.length === 0 ? 'PASS' : 'FAIL'} (${checks.length} checks, ${failures.length} failed)`);
if (failures.length) {
    console.log(failures.map(name => `  - ${name}`).join('\n'));
    process.exitCode = 1;
}
