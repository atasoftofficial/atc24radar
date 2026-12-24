#!/usr/bin/env node
import { radarSourceText } from './radarSource.mjs';
/*
 * verify-airspace.mjs - the airspace is the DRAWN sector, not a circle.
 *
 * The scope used to model a controller's airspace as a circle of X NM around
 * the airport, because the project had no sector data. On a busy scope that
 * claimed the sea, other fields' sectors and the whole chart as "your
 * airspace", so the CTR entry/exit alerts fired for traffic nowhere near the
 * sector the chart draws.
 *
 * src/airspace.js turns the chart's own boundary lines (boundaries.svg) into a
 * closed polygon: cast rays from the airport, stop each at the first drawn
 * line, close the gaps between rays that found one. This file tests:
 *
 *   1. the path parser (M/L/H/V/Z, relative, extra implicit linetos, curves);
 *   2. the ray cast - nearest line only, never through the cap;
 *   3. a closed box gives a box, and rays leaving through a gap are closed by
 *      interpolation instead of running to the cap;
 *   4. no drawn boundary => null, so the caller keeps its circle fallback;
 *   5. containment and edge distance agree (no point is both inside and at a
 *      positive distance from the edge);
 *   6. the REAL chart: IRFD/IMLR/IGAR are inside a drawn sector of a few NM
 *      (the old 40 NM circle was several times too big), and a point 30 NM out
 *      is outside the airspace;
 *   7. main.js, centre.js and scopeAlerts.js are actually wired to it.
 *
 *   node tools/verify-airspace.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const NM_TO_UNITS = 3307.14286 / 100;

const airspaceSource = readFileSync(join(root, 'src', 'airspace.js'), 'utf8');
const {
    parseChartPolyline,
    polylineSegments,
    castRay,
    buildAirspaceZone,
    circleZone,
    zoneContains,
    zoneEdgeDistance,
    zonePathData,
    zoneRadiusStats,
    AIRSPACE_STEP_DEG,
} = await import('data:text/javascript;base64,' + Buffer.from(airspaceSource, 'utf8').toString('base64'));

const mainSrc = radarSourceText().replace(/\r/g, '');
const centreSrc = readFileSync(join(root, 'src', 'centre.js'), 'utf8').replace(/\r/g, '');
const alertSrc = readFileSync(join(root, 'src', 'scopeAlerts.js'), 'utf8').replace(/\r/g, '');
const indexSrc = readFileSync(join(root, 'index.php'), 'utf8').replace(/\r/g, '');

const failures = [];
const checks = [];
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
console.log('1) path parser');
// ---------------------------------------------------------------------------
{
    check('absolute polyline', JSON.stringify(parseChartPolyline('M 0,0 L 10,0 L 10,10')) === '[[0,0],[10,0],[10,10]]');
    check('relative lineto', JSON.stringify(parseChartPolyline('m 5,5 l 5,0 l 0,5')) === '[[5,5],[10,5],[10,10]]');
    check('H and V', JSON.stringify(parseChartPolyline('M 0,0 H 20 V 10')) === '[[0,0],[20,0],[20,10]]');
    check('extra coordinate pairs after M are linetos',
        parseChartPolyline('M 1,2 3,4 5,6').length === 3);
    check('negative and decimal numbers',
        JSON.stringify(parseChartPolyline('M -1.5,-2.5 L -3.25,4')) === '[[-1.5,-2.5],[-3.25,4]]');
    // A curve cannot be followed as a boundary; the parser must stop rather
    // than inventing a straight line through the control points.
    const curved = parseChartPolyline('M 0,0 L 5,0 C 10,0 10,5 5,5');
    check('a curve stops the parser instead of inventing an edge',
        curved.length === 2 && curved[1][0] === 5, JSON.stringify(curved));
    check('Z closes the polyline',
        JSON.stringify(parseChartPolyline('M 0,0 L 10,0 L 10,10 Z')) === '[[0,0],[10,0],[10,10],[0,0]]');
    check('empty input is empty output', parseChartPolyline('').length === 0);
    check('segment builder drops zero-length segments',
        polylineSegments([[[0, 0], [0, 0], [5, 0]]]).length === 1);
}

// ---------------------------------------------------------------------------
console.log('\n2) ray cast');
// ---------------------------------------------------------------------------
{
    // A wall at x = 100 from y = -200 to y = 200, one at x = 400 behind it.
    const segments = [
        [[100, -200], [100, 200]],
        [[400, -200], [400, 200]],
    ];
    const east = castRay(segments, 0, 0, 1, 0, 1000);
    check('the nearest line stops the ray', Math.abs(east - 100) < 1e-6, String(east));
    const west = castRay(segments, 0, 0, -1, 0, 1000);
    check('nothing behind the cast uses the cap', west === 1000, String(west));
    const capped = castRay(segments, 0, 0, 1, 0, 50);
    check('a line beyond the cap is not reached', capped === 50, String(capped));
    const parallel = castRay([[[0, -100], [1000, -100]]], 0, 0, 1, 0, 100);
    check('a parallel line is not hit', parallel === 100, String(parallel));
}

// ---------------------------------------------------------------------------
console.log('\n3) polygon from drawn lines');
// ---------------------------------------------------------------------------
{
    // A closed 60x60 unit box around the origin.
    const box = polylineSegments([[[-60, -60], [60, -60], [60, 60], [-60, 60], [-60, -60]]]);
    const zone = buildAirspaceZone({ segments: box, cx: 0, cy: 0, capUnits: 100000 });
    check('a drawn box becomes a zone', !!zone && zone.chartDerived === true);
    const stats = zoneRadiusStats(zone);
    // Every ray should stop on the wall: 60 straight out, 60*sqrt(2) on the
    // diagonal if it lands exactly on a corner - never the cap.
    check('rays stop on the drawn wall', stats.max <= 60 * Math.SQRT2 + 1e-6 && stats.min >= 60 - 1e-6,
        `${stats.min.toFixed(1)}..${stats.max.toFixed(1)}`);
    check('the airport point is inside its own airspace', zoneContains(zone, 0, 0) === true);
    check('a point outside the drawn box is outside', zoneContains(zone, 0, 70) === false);
    check('a point inside the drawn box is inside', zoneContains(zone, 20, -20) === true);
    check('edge distance is 0 on the wall', Math.abs(zoneEdgeDistance(zone, 60, 0)) < 1.0,
        String(zoneEdgeDistance(zone, 60, 0)));
    check('edge distance grows away from the wall',
        Math.abs(zoneEdgeDistance(zone, 70, 0) - 10) < 1.0, String(zoneEdgeDistance(zone, 70, 0)));
    check('path data is a closed polygon', /^M[\d.,-]+.* Z$/.test(zonePathData(zone)),
        zonePathData(zone).slice(0, 40));

    // The same box with one side missing: rays leaving through the gap must be
    // closed from their neighbours, not run to the cap.
    const open = polylineSegments([[[-60, -60], [60, -60], [60, 60], [-60, 60]]]);
    const openZone = buildAirspaceZone({ segments: open, cx: 0, cy: 0, capUnits: 100000 });
    const openStats = zoneRadiusStats(openZone);
    check('a gap in the drawing is closed instead of reaching the cap',
        !!openZone && openStats.max <= 60 * Math.SQRT2 + 1e-6,
        openStats ? openStats.max.toFixed(1) : 'null');

    // No drawn boundary at all: the caller must be told, not handed a map.
    check('no lines -> no zone (caller keeps the circle)',
        buildAirspaceZone({ segments: [], cx: 0, cy: 0, capUnits: 1000 }) === null);
    check('no usable geometry -> no zone',
        buildAirspaceZone({ segments: box, cx: NaN, cy: 0, capUnits: 1000 }) === null);
    // The cap is a SEARCH radius, not the shape (index.php says so too). A
    // sector drawn wider than the setting used to be cut down to a circle of
    // cap points - none of them on a line - which is exactly the "it does not
    // sit on the drawn lines" report. The drawn sector now wins.
    const smallCap = buildAirspaceZone({ segments: box, cx: 0, cy: 0, capUnits: 25 });
    check('a cap smaller than the drawn sector still gives the DRAWN sector',
        !!smallCap && Math.abs(zoneRadiusStats(smallCap).max - Math.SQRT2 * 60) < 1e-6,
        smallCap ? zoneRadiusStats(smallCap).max.toFixed(1) : 'null');
    // ...but the search is still bounded: beyond SEARCH_LIMIT_TIMES the cap the
    // chart is treated as "nothing drawn here" and the caller keeps its circle.
    check('a cap the search cannot reach past falls back to the circle',
        buildAirspaceZone({ segments: box, cx: 0, cy: 0, capUnits: 10 }) === null);
    check('a cap wider than the sector still stops on the sector',
        zoneRadiusStats(buildAirspaceZone({ segments: box, cx: 0, cy: 0, capUnits: 200 })).max <= 60 * Math.SQRT2 + 1e-6);
}

// ---------------------------------------------------------------------------
console.log('\n4) circle fallback');
// ---------------------------------------------------------------------------
{
    const circle = circleZone(0, 0, 40);
    check('circle centre is inside', zoneContains(circle, 0, 0) === true);
    check('circle edge is inside', zoneContains(circle, 40, 0) === true);
    check('past the circle is outside', zoneContains(circle, 41, 0) === false);
    check('circle has no polygon path', zonePathData(circle) === '');
    check('circle edge distance matches the radius maths',
        Math.abs(zoneEdgeDistance(circle, 50, 0) - 10) < 1e-6);
}

// ---------------------------------------------------------------------------
console.log('\n5) the real chart');
// ---------------------------------------------------------------------------
{
    const svgPath = join(root, 'public', 'assets', 'boundaries.svg');
    let svg = '';
    try {
        svg = readFileSync(svgPath, 'utf8');
    } catch (_) {
        svg = '';
    }
    check('boundaries.svg exists', svg.length > 0);

    const layerStart = svg.indexOf('id="layer13"');
    const layer = layerStart >= 0 ? svg.slice(layerStart) : '';
    // Only the boundary paths: `<path ... d="...">`, never the marker defs.
    const pathTags = [...layer.matchAll(/<path\b[^>]*>/g)].map(m => m[0]);
    const boundaryPaths = pathTags.filter(tag => /\sd="/.test(tag));
    check('the boundaries layer draws straight polylines', boundaryPaths.length >= 4,
        `${boundaryPaths.length} paths`);
    const withTransform = boundaryPaths.filter(tag => /transform=/.test(tag));
    check('boundary paths need no per-path transform (read raw)', withTransform.length === 0,
        `${withTransform.length} transformed`);

    const polylines = boundaryPaths.map(tag => parseChartPolyline((tag.match(/\sd="([^"]+)"/) || [])[1]));
    const segments = polylineSegments(polylines);
    check('the chart yields segments', segments.length >= 10, `${segments.length}`);

    // Airport points, straight out of the app's own table so the check cannot
    // drift from what the scope uses.
    const groundSource = readFileSync(join(root, 'src', 'data', 'GroundOffsets.js'), 'utf8');
    const GroundOffsets = (await import('data:text/javascript;base64,' + Buffer.from(groundSource, 'utf8').toString('base64'))).default;
    const cap = 40 * NM_TO_UNITS;

    const report = [];
    let chartZones = 0;
    for (const icao of ['IRFD', 'IMLR', 'IGAR', 'ITRC', 'ISKP', 'IBTH']) {
        const point = GroundOffsets[icao];
        if (!point) continue;
        const zone = buildAirspaceZone({ segments, cx: point.x, cy: point.y, capUnits: cap });
        if (!zone) {
            report.push(`${icao}: none`);
            continue;
        }
        chartZones++;
        const stats = zoneRadiusStats(zone);
        report.push(`${icao}: ${(stats.min / NM_TO_UNITS).toFixed(1)}-${(stats.max / NM_TO_UNITS).toFixed(1)} NM`);
    }
    console.log('      ' + report.join(' | '));
    check('most fields have a drawn sector around them', chartZones >= 5, `${chartZones} of 6`);

    const irfd = GroundOffsets['IRFD'];
    const irfdZone = buildAirspaceZone({ segments, cx: irfd.x, cy: irfd.y, capUnits: cap });
    check('IRFD has a chart airspace', !!irfdZone);
    if (irfdZone) {
        const stats = zoneRadiusStats(irfdZone);
        // The old circle was 40 NM; the drawn sector around IRFD is a few NM
        // across in every direction we measured on the shipped chart.
        check('the IRFD sector is much smaller than the old 40 NM circle',
            stats.max < 25 * NM_TO_UNITS, `${(stats.max / NM_TO_UNITS).toFixed(1)} NM`);
        check('the IRFD sector still reaches several miles out',
            stats.mean > 3 * NM_TO_UNITS, `${(stats.mean / NM_TO_UNITS).toFixed(1)} NM`);
        check('IRFD itself is inside its airspace', zoneContains(irfdZone, irfd.x, irfd.y) === true);
        check('a point 30 NM east of IRFD is NOT in its airspace',
            zoneContains(irfdZone, irfd.x + 30 * NM_TO_UNITS, irfd.y) === false);
        // Vertices come from two places: a ray stopping ON a drawn line, and a
        // gap closed between two such rays. The first kind must sit exactly on
        // the chart; the second must at least stay at the same scale (never run
        // off to the cap).
        const distances = irfdZone.points.map(([x, y]) => {
            let best = Infinity;
            for (const [a, b] of segments) {
                const vx = b[0] - a[0];
                const vy = b[1] - a[1];
                const len2 = vx * vx + vy * vy;
                let t = len2 > 0 ? ((x - a[0]) * vx + (y - a[1]) * vy) / len2 : 0;
                t = Math.max(0, Math.min(1, t));
                const d = Math.hypot(x - (a[0] + t * vx), y - (a[1] + t * vy));
                if (d < best) best = d;
            }
            return best;
        });
        const onLine = distances.filter(d => d < 1.5).length;
        check('most vertices sit exactly on a drawn boundary line',
            onLine >= irfdZone.points.length * 0.75,
            `${onLine}/${irfdZone.points.length} on a line`);
        check('gap vertices stay in the same neighbourhood (no ray ran to the cap)',
            Math.max(...irfdZone.points.map(([x, y]) => Math.hypot(x - irfd.x, y - irfd.y))) < 25 * NM_TO_UNITS);
    }
}

// ---------------------------------------------------------------------------
console.log('\n6) Skopelos merged into Barthelemy (chart edit)');
// ---------------------------------------------------------------------------
{
    const svgText = readFileSync(join(root, 'public', 'assets', 'boundaries.svg'), 'utf8');
    check('no SKOPELOS label is left in the chart', !/SKOPELOS/i.test(svgText));
    const barthelemy = (svgText.match(/BARTHELEMY - 128\.600/g) || []).length;
    check('the old Skopelos labels now read Barthelemy 128.600', barthelemy >= 5, `${barthelemy} labels`);

    const GroundOffsets = (await import('data:text/javascript;base64,' + Buffer.from(
        readFileSync(join(root, 'src', 'data', 'GroundOffsets.js'), 'utf8'), 'utf8').toString('base64'))).default;
    const ibth = GroundOffsets['IBTH'];
    const iskp = GroundOffsets['ISKP'];
    check('both fields still have a map point', !!ibth && !!iskp);

    const layerStart = svgText.indexOf('id="layer13"');
    const layerText = layerStart >= 0 ? svgText.slice(layerStart) : '';
    const polylines = [...layerText.matchAll(/<path\b[^>]*\sd="([^"]+)"/g)].map(m => parseChartPolyline(m[1]));
    const segments = polylineSegments(polylines);

    // No drawn boundary may still run between the two fields: that is the line
    // the request asked to delete, and it is what makes their airspaces one.
    let crossings = 0;
    {
        const [ax, ay] = [ibth.x, ibth.y];
        const [bx, by] = [iskp.x, iskp.y];
        for (const [[x1, y1], [x2, y2]] of segments) {
            const d1x = bx - ax, d1y = by - ay;
            const d2x = x2 - x1, d2y = y2 - y1;
            const den = d1x * d2y - d1y * d2x;
            if (Math.abs(den) < 1e-9) continue;
            const t = ((x1 - ax) * d2y - (y1 - ay) * d2x) / den;
            const u = ((x1 - ax) * d1y - (y1 - ay) * d1x) / den;
            if (t > 0 && t < 1 && u >= 0 && u <= 1) crossings++;
        }
    }
    check('the divider between Barthelemy and Skopelos is gone', crossings === 0, `${crossings} crossings`);

    const cap = 40 * NM_TO_UNITS;
    const ibthZone = buildAirspaceZone({ segments, cx: ibth.x, cy: ibth.y, capUnits: cap });
    const iskpZone = buildAirspaceZone({ segments, cx: iskp.x, cy: iskp.y, capUnits: cap });
    check('Barthelemy and Skopelos now share one airspace',
        !!ibthZone && !!iskpZone
        && zoneContains(ibthZone, iskp.x, iskp.y) === true
        && zoneContains(iskpZone, ibth.x, ibth.y) === true);

    // The IZOL/Larnaca frequency labels sit on a shared edge the chart drew no
    // line for; without it IZOL's sector ran south over the whole Larnaca side.
    // The border runs from the Barthelemy/IZOL corner down to the label, then
    // east along it, so it closes IZOL without moving any Barthelemy line.
    const izol = GroundOffsets['IZOL'];
    check('the IZOL-Larnaca border is drawn in the chart',
        /id="path-larnaca-izol"/.test(svgText));
    const izolZone = buildAirspaceZone({ segments, cx: izol.x, cy: izol.y, capUnits: cap });
    check('IZOL no longer reaches south across the Larnaca border',
        !!izolZone && zoneContains(izolZone, izol.x, 260) === false);
}

// ---------------------------------------------------------------------------
console.log('\n7) the app is wired to it');
// ---------------------------------------------------------------------------
{
    check('main.js imports the airspace module', /from '\.\/airspace\.js\?v=\d+'/.test(mainSrc));
    check('main.js hands it the airport lookup', mainSrc.includes('setAirspaceMapPointResolver('));
    check('main.js asks for the CHART zone for the worked station',
        /getAirspaceZone\(/.test(mainSrc) && /circleZone\(/.test(mainSrc));
    check('main.js passes the polygon test to the watcher', mainSrc.includes('contains: zone ?'));
    check('main.js draws the zone on the scope', mainSrc.includes('airspace-zone-layer'));
    check('the drawn zone is replaced, never stacked',
        /lastScopeZoneKey/.test(mainSrc) && /layer\.textContent = ''/.test(mainSrc));
    check('main.js still falls back to a circle for a field with no drawn boundary',
        mainSrc.includes('|| circleZone('));

    check('centre.js classifies on the drawn boundary', centreSrc.includes('zoneContains(inside, x, y)'));
    check('centre.js buffer is measured from that boundary', centreSrc.includes('zoneEdgeDistance(inside, x, y)'));
    check('centre.js draws the sector polygon', centreSrc.includes("document.createElementNS(NS, 'path')"));
    check('centre.js labels a chart sector as such', centreSrc.includes('CTR (chart boundary)'));

    check('the watcher accepts a contains() test', alertSrc.includes('typeof geometry.contains'));
    check('the watcher still works without one (circle fallback)',
        alertSrc.includes('Math.hypot(x - cx, y - cy) <= radius'));
    check('the old "no sector data" claim is gone from the watcher header',
        !alertSrc.includes('WHY THE AIRSPACE IS A CIRCLE'));

    check('the setting is documented as a cap, not the shape',
        indexSrc.includes('Airspace Range Cap (NM)'));
    check('the settings note explains the drawn sector',
        indexSrc.includes('drawn on the chart') || indexSrc.includes('drawn boundary'));
}

// ---------------------------------------------------------------------------
console.log('\n8) the watcher with a polygon');
// ---------------------------------------------------------------------------
{
    const { createAirspaceWatcher } = await import('data:text/javascript;base64,' + Buffer.from(alertSrc, 'utf8').toString('base64'));
    // A drawn square sector: 5 NM each side of the field.
    const side = 5 * NM_TO_UNITS;
    const segments = polylineSegments([[[-side, -side], [side, -side], [side, side], [-side, side], [-side, -side]]]);
    const zone = buildAirspaceZone({ segments, cx: 0, cy: 0, capUnits: 40 * NM_TO_UNITS });
    const watcher = createAirspaceWatcher();
    watcher.setActive(true);
    // The 40 NM circle is still passed (it is the cap) - the contains() test is
    // what decides, and it must win over the radius.
    const geometry = { cx: 0, cy: 0, radiusUnits: 40 * NM_TO_UNITS, contains: (x, y) => zoneContains(zone, x, y) };
    const units = NM_TO_UNITS * 100; // feed units per NM
    const at = (nm) => ({ position: { x: nm * units, y: 0 } });
    watcher.update({ A: at(0) }, geometry);
    const far = watcher.update({ A: at(0), B: at(20) }, geometry);
    check('an aircraft inside the old circle but outside the drawn sector is NOT reported',
        far.entered.length === 0, JSON.stringify(far.entered));
    const near = watcher.update({ A: at(0), B: at(20), C: at(2) }, geometry);
    check('an aircraft inside the drawn sector is reported once',
        near.entered.length === 1 && near.entered[0] === 'C', JSON.stringify(near.entered));
    const again = watcher.update({ A: at(0), B: at(20), C: at(2) }, geometry);
    check('the same polygon entry is not reported twice', again.entered.length === 0);
    const out = watcher.update({ A: at(0), B: at(20), C: at(9) }, geometry);
    check('leaving the drawn sector is an exit', out.exited.length === 1 && out.exited[0] === 'C',
        JSON.stringify(out.exited));
}

// ---------------------------------------------------------------------------
console.log('\n9) the outline sits ON the drawn lines');
// ---------------------------------------------------------------------------
{
    const { cornerBetween, castRayHit, insideGroundChart } = await import('data:text/javascript;base64,' + Buffer.from(airspaceSource, 'utf8').toString('base64'));

    const across = castRayHit([[[-10, -5], [10, -5]]], 0, 0, 0, -1, 1000);
    check('a ray also reports WHICH line it hit', typeof castRayHit === 'function'
        && across.index === 0 && Math.abs(across.reach - 5) < 1e-9, JSON.stringify(across));

    // The drawing's own corners: a shared vertex, a crossing, and two lines
    // that meet nowhere (those must NOT be joined by an invented corner).
    const a = [[0, 0], [10, 0]];
    const b = [[10, 0], [10, 10]];
    const c = [[5, -5], [5, 5]];
    const d = [[0, 40], [10, 40]];
    check('two segments of one polyline give their shared vertex',
        JSON.stringify(cornerBetween(a, b)) === '[10,0]');
    check('two crossing lines give the crossing point',
        JSON.stringify(cornerBetween(b.map(p => p), [[0, 5], [20, 5]])) === '[10,5]');
    check('lines that meet nowhere do not invent a corner', cornerBetween(a, d) === null);
    check('parallel lines that share no vertex do not invent a corner',
        cornerBetween(a, [[0, 8], [10, 8]]) === null);

    // A closed box: every vertex of the result has to be ON one of the box's
    // sides (the old chord between two rays cut the corner, leaving vertices
    // floating inside the drawing) and the four corners have to be there.
    const side = 5 * NM_TO_UNITS;
    const box = polylineSegments([[[-side, -side], [side, -side], [side, side], [-side, side], [-side, -side]]]);
    const zone = buildAirspaceZone({ segments: box, cx: 0, cy: 0, capUnits: 40 * NM_TO_UNITS, stepDeg: 1 });
    const distToBox = (x, y) => Math.min(...box.map(([[x1, y1], [x2, y2]]) => {
        const vx = x2 - x1, vy = y2 - y1, L = vx * vx + vy * vy;
        let t = L ? ((x - x1) * vx + (y - y1) * vy) / L : 0;
        t = Math.max(0, Math.min(1, t));
        return Math.hypot(x - (x1 + t * vx), y - (y1 + t * vy));
    }));
    const worst = Math.max(...zone.points.map(([x, y]) => distToBox(x, y)));
    check('every zone vertex lies on a drawn line', worst < 1e-6, `worst ${worst.toFixed(4)} units`);
    check('the zone reports how much of it is drawn line', zone.onLineRatio === 1);
    const corners = [[-side, -side], [side, -side], [side, side], [-side, side]];
    const hasAllCorners = corners.every(([cx, cy]) =>
        zone.points.some(([x, y]) => Math.hypot(x - cx, y - cy) < 1e-6));
    check('the polygon turns at the drawing\'s own four corners', hasAllCorners);
    check('the box is still the box (no shrink from the snapping)',
        Math.abs(zoneRadiusStats(zone).max - Math.SQRT2 * side) < 1e-6,
        `${zoneRadiusStats(zone).max.toFixed(3)} vs ${(Math.SQRT2 * side).toFixed(3)}`);

    // The regression that started all this: with every field's ground chart
    // mounted into the same <svg> as the sector lines, every runway/taxiway
    // outline was read as a sector edge, and the zone collapsed onto the field
    // ("IRFD airspace is drawn wrong", "every airport is like this").
    check('the chart reader names the mounted ground charts', airspaceSource.includes('data-ground-chart'));
    check('...including the older single-chart id', airspaceSource.includes('[id^="groundview-svg-"]'));
    check('...and skips them before parsing their paths', airspaceSource.includes('insideGroundChart(path)'));
    check('only the drawing\'s own boundary layer is read',
        airspaceSource.includes('label="boundaries"') && airspaceSource.includes('data-boundary-layer'));
    check('a chart path is recognised as part of a chart', typeof insideGroundChart === 'function'
        && insideGroundChart({ closest: sel => (sel.includes('data-ground-chart') ? {} : null) }) === true);
    check('a sector line is not mistaken for a chart', insideGroundChart({ closest: () => null }) === false);
}

console.log('');
console.log(failures.length === 0 ? `PASS (${checks.length} checks)` : `FAIL (${failures.length} of ${checks.length})`);
for (const failure of failures) console.log(`  - ${failure}`);
process.exit(failures.length === 0 ? 0 : 1);
