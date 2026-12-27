#!/usr/bin/env node
import { cppSource } from './cpp-source.mjs';
import { radarSourceText } from './radarSource.mjs';
/*
 * verify-airspace-exit.mjs - Tokyo / large multi-point airspace exit contract.
 *
 * The reported bug: the Tokyo (ITKO, labelled Tokyo/RJTT on the real chart)
 * airspace boundary is drawn correctly, yet an aircraft inside it raised an
 * "Airspace exit" alert. Two separate causes made membership lie:
 *
 *   1. The entry/exit watcher ANDed the drawn-polygon test with nearest-field
 *      ownership. Tokyo/ITKO and Saba/IDCS are only 3.5 NM apart and their
 *      published sectors overlap, so more than half of Tokyo's drawn sector
 *      was rejected as "closer to IDCS" - a false exit/entry while still
 *      inside the visible Tokyo polygon.
 *   2. The point-in-polygon test was not boundary-inclusive. On a 121-point
 *      sector many vertices and edge midpoints tested as outside, so an
 *      aircraft on the drawn boundary could flip to "exit".
 *
 * This check uses the REAL boundaries.svg, the REAL GroundOffsets table, the
 * REAL polygon builder, and the REAL airspace watcher in Node. It also pins
 * the desktop C++ wiring that applies the same rule.
 *
 *   node tools/verify-airspace-exit.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const read = (relative) => readFileSync(join(root, relative), 'utf8').replace(/\r/g, '');

async function loadSource(relative) {
    const source = read(relative);
    return import('data:text/javascript;base64,' + Buffer.from(source, 'utf8').toString('base64'));
}

const airspace = await loadSource('src/airspace.js');
const {
    parseChartPolyline,
    polylineSegments,
    buildAirspaceZone,
    circleZone,
    zoneContains,
    zoneContainsForStation,
    zoneFingerprint,
} = airspace;
const { createAirspaceWatcher } = await loadSource('src/scopeAlerts.js');
const GroundOffsets = (await loadSource('src/data/GroundOffsets.js')).default;

const NM_TO_UNITS = 3307.14286 / 100;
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

const svg = readFileSync(join(root, 'public/assets/boundaries.svg'), 'utf8');
const layerStart = svg.indexOf('id="layer13"');
const layer = layerStart >= 0 ? svg.slice(layerStart) : '';
const segments = polylineSegments(
    [...layer.matchAll(/<path\b[^>]*\sd="([^"]+)"/g)].map(match => parseChartPolyline(match[1])),
);
const itkoPoint = GroundOffsets.ITKO;
const idcsPoint = GroundOffsets.IDCS;
const capUnits = 40 * NM_TO_UNITS;
const itkoZone = buildAirspaceZone({ segments, cx: itkoPoint.x, cy: itkoPoint.y, capUnits });
const idcsZone = buildAirspaceZone({ segments, cx: idcsPoint.x, cy: idcsPoint.y, capUnits });

// ---------------------------------------------------------------------------
console.log('1) Tokyo polygon is chart-derived, large, and overlaps Saba');
// ---------------------------------------------------------------------------
{
    check('the real chart builds a Tokyo (ITKO) polygon', !!itkoZone && itkoZone.chartDerived === true);
    check('the Tokyo polygon has many vertices (large sector support)',
        !!itkoZone && itkoZone.points.length >= 100, itkoZone ? String(itkoZone.points.length) : 'null');
    check('the Tokyo polygon is mostly drawn boundaries', !!itkoZone && itkoZone.boundedRatio >= 0.5,
        itkoZone ? itkoZone.boundedRatio.toFixed(2) : 'null');
    const gapNm = Math.hypot(idcsPoint.x - itkoPoint.x, idcsPoint.y - itkoPoint.y) / NM_TO_UNITS;
    check('Tokyo and Saba are close neighbours', gapNm < 4, `${gapNm.toFixed(2)} NM`);
    check('Saba center lies inside Tokyo\'s drawn sector',
        zoneContains(itkoZone, idcsPoint.x, idcsPoint.y) === true);
    check('Tokyo center lies inside Saba\'s drawn sector',
        !!idcsZone && zoneContains(idcsZone, itkoPoint.x, itkoPoint.y) === true);

    const dx = idcsPoint.x - itkoPoint.x;
    const dy = idcsPoint.y - itkoPoint.y;
    const gap = Math.hypot(dx, dy);
    const toward = (nm) => ({
        x: itkoPoint.x + (dx / gap) * nm * NM_TO_UNITS,
        y: itkoPoint.y + (dy / gap) * nm * NM_TO_UNITS,
    });
    const nearSaba = toward(2.0); // inside Tokyo, 1.52 NM from Saba, 2 NM from Tokyo
    const farFromSaba = { x: itkoPoint.x, y: itkoPoint.y + 2.0 * NM_TO_UNITS };
    check('the near-Saba test point is inside Tokyo airspace',
        zoneContains(itkoZone, nearSaba.x, nearSaba.y) === true);
    check('...but nearest-field ownership says Saba, not Tokyo',
        Math.hypot(nearSaba.x - idcsPoint.x, nearSaba.y - idcsPoint.y)
            < Math.hypot(nearSaba.x - itkoPoint.x, nearSaba.y - itkoPoint.y));
    check('the south test point is inside Tokyo and nearer Tokyo',
        zoneContains(itkoZone, farFromSaba.x, farFromSaba.y) === true
        && Math.hypot(farFromSaba.x - itkoPoint.x, farFromSaba.y - itkoPoint.y)
            < Math.hypot(farFromSaba.x - idcsPoint.x, farFromSaba.y - idcsPoint.y));

    // The chart polygon is authoritative even when the ownership fallback says
    // no. This is the condition that used to turn an inside-Tokyo aircraft into
    // a false exit as it crossed the Tokyo/Saba bisector.
    check('chart-derived Tokyo membership ignores the nearest-field cutoff',
        zoneContainsForStation(itkoZone, nearSaba.x, nearSaba.y, () => false) === true);
    check('a point outside the Tokyo polygon is still outside',
        zoneContainsForStation(itkoZone, itkoPoint.x + 30 * NM_TO_UNITS, itkoPoint.y, () => true) === false);

    // The circle fallback keeps nearest-field ownership so a wide fallback
    // circle cannot claim a neighbouring field's traffic.
    const circle = circleZone(itkoPoint.x, itkoPoint.y, 40 * NM_TO_UNITS);
    check('fallback circle still rejects a point ownership says is not mine',
        zoneContainsForStation(circle, nearSaba.x, nearSaba.y, () => false) === false);
    check('fallback circle accepts a point ownership says is mine',
        zoneContainsForStation(circle, nearSaba.x, nearSaba.y, () => true) === true);
}

// ---------------------------------------------------------------------------
console.log('\n2) boundary points count as inside on the real Tokyo polygon');
// ---------------------------------------------------------------------------
{
    const points = itkoZone.points;
    let vertexOutside = 0;
    let midpointOutside = 0;
    let justOutsideInside = 0;
    for (let i = 0; i < points.length; i++) {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        if (!zoneContains(itkoZone, a[0], a[1])) vertexOutside++;
        const mx = (a[0] + b[0]) / 2;
        const my = (a[1] + b[1]) / 2;
        if (!zoneContains(itkoZone, mx, my)) midpointOutside++;
        const dx = mx - itkoPoint.x;
        const dy = my - itkoPoint.y;
        const length = Math.hypot(dx, dy) || 1;
        if (zoneContains(itkoZone, mx + (dx / length) * 0.05, my + (dy / length) * 0.05)) {
            justOutsideInside++;
        }
    }
    check('every vertex of the 121-point Tokyo polygon is inside',
        vertexOutside === 0, `${vertexOutside} outside`);
    check('every edge midpoint is inside',
        midpointOutside === 0, `${midpointOutside} outside`);
    check('points just outside every edge stay outside',
        justOutsideInside === 0, `${justOutsideInside} wrongly inside`);
}

// ---------------------------------------------------------------------------
console.log('\n3) the watcher does not report an exit while inside Tokyo');
// ---------------------------------------------------------------------------
{
    const dx = idcsPoint.x - itkoPoint.x;
    const dy = idcsPoint.y - itkoPoint.y;
    const gap = Math.hypot(dx, dy);
    const nearSaba = {
        x: itkoPoint.x + (dx / gap) * 2.0 * NM_TO_UNITS,
        y: itkoPoint.y + (dy / gap) * 2.0 * NM_TO_UNITS,
    };
    const south = { x: itkoPoint.x, y: itkoPoint.y + 2.0 * NM_TO_UNITS };
    const outside = { x: itkoPoint.x + 30 * NM_TO_UNITS, y: itkoPoint.y };
    const feedAt = (point) => ({ position: { x: point.x * 100, y: point.y * 100 } });
    const watcher = createAirspaceWatcher();
    watcher.setActive(true);
    const geometry = {
        cx: itkoPoint.x,
        cy: itkoPoint.y,
        radiusUnits: capUnits,
        key: `ITKO|${zoneFingerprint(itkoZone)}`,
        // Same ownership result the old watcher got near Saba: false. The
        // chart polygon must override it.
        contains: (x, y) => zoneContainsForStation(itkoZone, x, y, () => false),
    };
    const seed = watcher.update({ AAL1: feedAt(south) }, geometry);
    check('arming over Tokyo is silent', seed.entered.length === 0 && seed.exited.length === 0);
    const acrossBisector = watcher.update({ AAL1: feedAt(nearSaba) }, geometry);
    check('crossing Tokyo\'s nearest-field bisector inside the polygon is not an exit',
        acrossBisector.exited.length === 0 && acrossBisector.entered.length === 0,
        JSON.stringify(acrossBisector));
    const backInside = watcher.update({ AAL1: feedAt(south) }, geometry);
    check('moving back across the bisector inside Tokyo is not an entry',
        backInside.entered.length === 0 && backInside.exited.length === 0,
        JSON.stringify(backInside));
    const realExit = watcher.update({ AAL1: feedAt(outside) }, geometry);
    check('leaving the drawn Tokyo polygon is one real exit',
        realExit.exited.length === 1 && realExit.exited[0] === 'AAL1' && realExit.entered.length === 0,
        JSON.stringify(realExit));
    const afterExit = watcher.update({ AAL1: feedAt(outside) }, geometry);
    check('the same exit is not repeated', afterExit.exited.length === 0);
    const gone = watcher.update({}, geometry);
    check('leaving the feed is not an airspace exit', gone.exited.length === 0);

    const shifted = {
        ...itkoZone,
        points: itkoZone.points.map((point, index) => index === 0 ? [point[0] + 1, point[1]] : point),
    };
    check('zoneFingerprint changes when the shape changes with the same vertex count',
        zoneFingerprint(shifted) !== zoneFingerprint(itkoZone));
    check('zoneFingerprint is stable for the same zone',
        zoneFingerprint(itkoZone) === zoneFingerprint({ ...itkoZone, points: itkoZone.points.map(p => [...p]) }));

    // A same-vertex-count shape replacement must re-seed quietly instead of
    // calling every point that fell outside the new shape an exit.
    const shapeWatcher = createAirspaceWatcher();
    shapeWatcher.setActive(true);
    shapeWatcher.update({ AAL1: feedAt(south) }, geometry);
    const sameCountSwap = shapeWatcher.update({ AAL1: feedAt(south) }, {
        ...geometry,
        key: `ITKO|${zoneFingerprint(shifted)}`,
        contains: () => false,
    });
    check('a same-vertex-count shape replacement re-seeds without an exit burst',
        sameCountSwap.entered.length === 0 && sameCountSwap.exited.length === 0,
        JSON.stringify(sameCountSwap));
}

// ---------------------------------------------------------------------------
console.log('\n4) wiring keeps alert scope / traffic rules intact');
// ---------------------------------------------------------------------------
{
    const mainSrc = radarSourceText();
    const appSrc = cppSource('app');
    check('main.js imports the chart-authoritative helper and shape fingerprint from airspace.js?v=2',
        /import \{[^}]*\bzoneContainsForStation\b[^}]*\bzoneFingerprint\b[^}]*\} from '\.\/airspace\.js\?v=[0-9]+'/.test(mainSrc));
    check('the web airspace watcher uses the chart-authoritative membership test',
        mainSrc.includes('contains: zone ? (x, y) => zoneContainsForStation(zone, x, y, isPointInActiveStationArea) : undefined'));
    check('the web watcher key includes the shape fingerprint',
        mainSrc.includes('key: `${station}|${zoneFingerprint(zone)}`'));
    check('traffic alerts still receive the same selected sector',
        /setTrafficArea\(point && holdsAirspace && zone/.test(mainSrc)
        && /setTrafficArea\([\s\S]{0,240}?zoneContains\(zone, x, y\)/.test(mainSrc));
    check('desktop airspace entry/exit uses airspacePointInScope with the chart-derived flag',
        /airspacePointInScope\(ac\.x, ac\.y, airspaceOutline,[\s\S]{0,80}?airspaceChartDerived, scopeFields, airport\)/.test(appSrc));
    check('desktop traffic alerts still go through trafficPointInScope()',
        /trafficPointInScope\(ac\.x, ac\.y, fields, airport, sector, alertScope\)/.test(appSrc));
}

console.log('');
console.log(failures.length === 0 ? `PASS (${checks.length} checks)` : `FAIL (${failures.length} of ${checks.length})`);
for (const failure of failures) console.log(`  - ${failure}`);
process.exit(failures.length === 0 ? 0 : 1);
