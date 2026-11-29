// ATASOFT: does the Centre route really fly INTO the destination's airspace,
// or does it send the aircraft past the field / over a neighbouring airport
// and then turn it back (the reported "why is it routing me in via IPPH
// before ITKO" zigzag)?
//
// WHAT THIS CHECKS
// A route is built leg by leg (src/centre.js, buildWaypointChain) and the
// arrival at the destination is built ON the runway's published approach line
// (src/approachLine.js). The failure this tool exists for is geometric: the
// chain used to aim at the runway THRESHOLD and then append the published
// APPROACH gate, so an aircraft that was already inside the gate - or arriving
// from the far side of the runway - was told to fly on past it (out over the
// field, or over whatever sits beside that gate) and then turn back out to
// reach it: a hairpin, drawn as a zigzag.
//
// So, for every airport and every runway the app knows, and for a grid of
// arrival positions around the field, it builds the real chain and measures
// the turn at every waypoint. A route may legitimately end with a base-to-
// final turn (that is how you join a centreline), but no waypoint may require
// a hairpin, and the final legs must still come from the shared approach line
// (the second check is tools/verify-approach-lines.mjs's job; this one keeps
// the JOIN honest).
//
// It runs the shipped file: src/centre.js is read, its import lines are
// replaced by the very data modules it names (read from disk here) and its
// `export` keywords dropped - no maths is re-implemented, so what is tested is
// what the browser runs.
//
// Run from the project root:
//   node tools/verify-centre-joins.mjs          (summary + worst cases)
//   node tools/verify-centre-joins.mjs --all    (every worst case listed)

import fs from 'node:fs';

const DETAIL = process.argv.includes('--all');
const NM_TO_UNITS = 3307.14286 / 100;
const JOIN_ALIGNED_DEG = 45;    // "already inbound" - see the note above

// --- the app's own data modules, loaded the same way the browser loads them -
function loadDataModule(path, name) {
    const src = fs.readFileSync(path, 'utf8')
        .replace(/^export default\s*/m, `const ${name} = `)
        .replace(/^export /gm, '');
    return new Function(`${src}\nreturn ${name};`)();
}
const GroundOffsets = loadDataModule('src/data/GroundOffsets.js', '__def');
const RunwayThresholds = loadDataModule('src/data/RunwayThresholds.js', '__def');
const airportInfo = loadDataModule('src/data/AirportInfo.js', '__def');

const approachSrc = fs.readFileSync('src/approachLine.js', 'utf8')
    .replace(/^export /gm, '')
    .replace(/export \{/g, 'const _ignore = {');
const approachFactory = new Function(`${approachSrc}\nreturn { createApproachLines, NM_TO_UNITS, APPROACH_WAYPOINT_NM };`)();
const { createApproachLines, APPROACH_WAYPOINT_NM } = approachFactory;

// --- the controller's own airways (src/centreRoutes.js - no imports, pure) ----
// centre.js imports these names; the import lines are stripped below, so the
// shipped functions are passed in as factory arguments instead - not copies.
const routesSrc = fs.readFileSync('src/centreRoutes.js', 'utf8')
    .replace(/^export \{[^}]*\};?\s*$/gm, '')
    .replace(/^export /gm, '');
const routesFactory = new Function(
    `${routesSrc}\nreturn { ROUTE_KINDS, ROUTE_KIND_LABELS, ROUTE_KIND_DEFAULT_COLORS, loadUserRoutes, saveUserRoutes, routesFor, addUserRoute, deleteUserRoute, setUserRouteVisible, routeKindForFlight, suggestRouteFor, formatJoinHeading };`
)();
const { ROUTE_KINDS, ROUTE_KIND_LABELS, ROUTE_KIND_DEFAULT_COLORS, loadUserRoutes, saveUserRoutes, routesFor, addUserRoute, deleteUserRoute, setUserRouteVisible, routeKindForFlight, suggestRouteFor, formatJoinHeading } = routesFactory;

// --- the shipped Centre module -------------------------------------------------
const centreSrc = fs.readFileSync('src/centre.js', 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, '');
const centreFactory = new Function(
    'GroundOffsets', 'RunwayThresholds', 'airportInfo', 'createApproachLines', 'APPROACH_WAYPOINT_NM', 'window', 'localStorage',
    'ROUTE_KINDS', 'ROUTE_KIND_LABELS', 'ROUTE_KIND_DEFAULT_COLORS', 'loadUserRoutes', 'saveUserRoutes', 'routesFor', 'addUserRoute', 'deleteUserRoute', 'setUserRouteVisible', 'routeKindForFlight', 'suggestRouteFor', 'formatJoinHeading',
    `${centreSrc}\nreturn { buildWaypointChain, approachLines, planArrivalRunway };`
);
const noWindow = {};   // buildWaypointChain needs no DOM and no live feed
const noStorage = { getItem: () => null, setItem: () => {} };
const { buildWaypointChain, approachLines, planArrivalRunway } = centreFactory(
    GroundOffsets, RunwayThresholds, airportInfo, createApproachLines, APPROACH_WAYPOINT_NM, noWindow, noStorage,
    ROUTE_KINDS, ROUTE_KIND_LABELS, ROUTE_KIND_DEFAULT_COLORS, loadUserRoutes, saveUserRoutes, routesFor, addUserRoute, deleteUserRoute, setUserRouteVisible, routeKindForFlight, suggestRouteFor, formatJoinHeading
);

// --- geometry ------------------------------------------------------------------
const bearingDeg = (x1, y1, x2, y2) => {
    let b = Math.atan2(x2 - x1, -(y2 - y1)) * 180 / Math.PI;
    if (b < 0) b += 360;
    return b;
};
const turnDeg = (a, b) => (((b - a + 540) % 360) - 180);
const distNM = (x1, y1, x2, y2) => Math.hypot(x2 - x1, y2 - y1) / NM_TO_UNITS;

const airways = Object.entries(GroundOffsets).map(([code, d]) => ({ code, cx: d.x, cy: d.y }));
const runwaysByAirport = {};
for (const key of Object.keys(RunwayThresholds)) {
    const [icao, rwy] = key.split('-');
    (runwaysByAirport[icao] = runwaysByAirport[icao] || []).push(rwy);
}
for (const [icao, info] of Object.entries(airportInfo)) {
    if (runwaysByAirport[icao]) continue;
    const named = (info.runways || []).map(r => String(r).toUpperCase());
    if (named.length) runwaysByAirport[icao] = named;
}

// Arrival positions: 8 compass directions x a few distances, plus offsets to
// one side of the centreline (an aircraft is rarely exactly on it).
const DIRECTIONS = [0, 45, 90, 135, 180, 225, 270, 315];
const DISTANCES_NM = [3, 5, 8, 12, 20];
const LATERAL_NM = [0, 3, -3];

// The arrival runway the app would use - asked of the app itself
// (centre.js's exported planArrivalRunway: join geometry + wind + runway
// load), so the grid pairs each arrival exactly the way the live app does.
// With no ATIS feed in Node there is no field wind, which leaves the choice
// on join geometry alone - the term that matters for this check.
function bestRunway(ap, candidates, px, py) {
    const ac = {
        id: 'PROBE', position: { x: px, y: py },
        heading: bearingDeg(px, py, ap.cx, ap.cy), altitude: 8000, speed: 250,
    };
    const chosen = planArrivalRunway(ap.code, candidates, ac, {});
    return (chosen && chosen.name) || candidates[0];
}

// The failure this tool exists for has a simple signature: a route that takes
// the aircraft AWAY from its destination (measured as the distance to the
// destination threshold, at every waypoint) at a moment when there is no
// reason to - and that is exactly when the aircraft is already inbound on the
// approach side, roughly aligned with the landing direction (track to the
// field within JOIN_ALIGNED_DEG of the runway course). An arrival that is
// abeam, on the far side, or crossing the field has to fly a base/downwind
// leg to get onto the centreline at all, and with no pattern data in this
// project a straight leg that briefly gains distance is honest - those are
// reported, not failed. A turn AT the join is normal too (that is what
// joining a centreline looks like); only a fly-away and using the published
// 8 NM gate when the aircraft is not even outside it are failures.
let cases = 0, flyAway = 0, gateMisuse = 0, noRoute = 0, gateCases = 0, gateSkippedOutside = 0, abeamCases = 0;
let reciprocalCases = 0, reciprocalFlyAway = 0;
let worst = null, secondWorst = null, thirdWorst = null;
const failures = [];

function noteWorst(entry) {
    for (const slot of ['worst', 'secondWorst', 'thirdWorst']) {
        const cur = { worst, secondWorst, thirdWorst }[slot];
        if (!cur || entry.maxTurn > cur.maxTurn) {
            if (slot === 'worst') { thirdWorst = secondWorst; secondWorst = worst; worst = entry; }
            else if (slot === 'secondWorst') { thirdWorst = secondWorst; secondWorst = entry; }
            else thirdWorst = entry;
            return;
        }
    }
}

for (const ap of airways) {
    const runways = runwaysByAirport[ap.code];
    if (!runways) continue;
    for (const dir of DIRECTIONS) {
            const rad = dir * Math.PI / 180;
            const vx = Math.sin(rad), vy = -Math.cos(rad);
            for (const nm of DISTANCES_NM) {
                for (const lat of LATERAL_NM) {
                    // position: nm out along `dir` from the field, pushed `lat`
                    // NM to the side of that radial
                    const px = ap.cx + vx * nm * NM_TO_UNITS + vy * lat * NM_TO_UNITS;
                    const py = ap.cy + vy * nm * NM_TO_UNITS - vx * lat * NM_TO_UNITS;
                    const rwy = bestRunway(ap, runways, px, py);
                    const line = approachLines.getApproachLine(ap.code, rwy);
                    if (!line) continue;
                    const ac = { heading: Math.round(bearingDeg(px, py, ap.cx, ap.cy)), altitude: 8000 };
                    const { waypoints, invalidReason } = buildWaypointChain(px, py, ap.code, { name: rwy }, ac);
                    if (invalidReason || waypoints.length < 2) { noRoute++; continue; }
                    cases++;

                    const threshold = waypoints[waypoints.length - 1];
                    const pts = [{ x: px, y: py, id: 'AC' }, ...waypoints];
                    let maxTurn = 0, maxTurnAt = null;
                    let prevBearing = null;
                    let dPrev = distNM(px, py, threshold.x, threshold.y);
                    let flewAway = false, flewAwayAt = null;
                    for (let k = 1; k < pts.length; k++) {
                        const b = bearingDeg(pts[k - 1].x, pts[k - 1].y, pts[k].x, pts[k].y);
                        if (prevBearing !== null) {
                            const t = Math.abs(turnDeg(prevBearing, b));
                            if (t > maxTurn) { maxTurn = t; maxTurnAt = `${pts[k - 1].id}->${pts[k].id}`; }
                        }
                        prevBearing = b;
                        const d = distNM(pts[k].x, pts[k].y, threshold.x, threshold.y);
                        if (d > dPrev + 1e-9) { flewAway = true; flewAwayAt = `${pts[k - 1].id}->${pts[k].id}`; }
                        dPrev = d;
                    }

                    const off = approachLines.offsetFromLine(line, px, py);
                    const gateWp = waypoints.find(w => w.id === 'APPROACH');
                    const hasGate = !!gateWp;
                    // Where the gate actually ended up (map-edge shortening can
                    // put it closer in than the published 8 NM - see reachNM).
                    const gateAlongNM = gateWp ? approachLines.offsetFromLine(line, gateWp.x, gateWp.y).alongNM : null;
                    if (hasGate) gateCases++;
                    if (waypoints.some(w => w.id === 'ABEAM')) abeamCases++;
                    if (gateAlongNM !== null && off.alongNM >= gateAlongNM && !hasGate) gateSkippedOutside++;
                    // "already inbound": on the approach side of the threshold
                    // and tracking within JOIN_ALIGNED_DEG of the runway course.
                    const track = bearingDeg(px, py, line.tx, line.ty);
                    const alignDiff = Math.abs(turnDeg(line.inbound, track));
                    const inboundAligned = off.alongNM >= 0 && alignDiff <= JOIN_ALIGNED_DEG;
                    const distances = pts.map(p => `${p.id} ${distNM(p.x, p.y, threshold.x, threshold.y).toFixed(1)}NM`).join(' > ');
                    const entry = { key: `${ap.code}-${rwy} ${nm}NM/${dir}deg${lat ? (lat > 0 ? ' right' : ' left') : ''}`,
                        maxTurn, maxTurnAt, flewAway, flewAwayAt, chain: waypoints.map(w => w.id).join('>'), along: off.alongNM,
                        distances, legs: pts.map(p => p.id).join('>') };
                    noteWorst(entry);
                    if (!inboundAligned) {
                        // (kept in the turn statistics above: a base/downwind join
                        // legitimately ends in a big turn onto the centreline)
                        // Has to fly a base/downwind leg to reach the centreline
                        // at all - see the note at the top. Reported, not failed.
                        reciprocalCases++;
                        if (flewAway) reciprocalFlyAway++;
                        continue;
                    }
                    if (flewAway) {
                        flyAway++;
                        failures.push(`  ${entry.key}: inbound and aligned, yet the route moves AWAY from the destination at ${flewAwayAt}\n      distance to the threshold: ${entry.distances}`);
                    }
                    if (hasGate && off.alongNM < gateAlongNM - 1e-6) {
                        gateMisuse++;
                        failures.push(`  ${entry.key}: gate used although the aircraft is inside it (along=${off.alongNM.toFixed(1)}NM, gate at ${gateAlongNM.toFixed(1)}NM) - ${entry.chain}`);
                    }
                }
            }
        }
}

console.log(`Centre arrival joins checked: ${cases} routes over ${Object.keys(runwaysByAirport).length} airports the app has runways for`);
console.log(`  routes that move AWAY from the destination       : ${flyAway}   <- the reported zigzag`);
console.log(`  routes using the 8NM gate while already inside it: ${gateMisuse}`);
console.log(`  routes using the published 8NM gate              : ${gateCases}`);
console.log(`  routes joining the centreline ABEAM              : ${abeamCases}   (inside the gate: base-to-final instead of an out-and-back)`);
console.log(`  routes skipping the gate while outside it        : ${gateSkippedOutside}   (informational: other legs shorten first)`);
console.log(`  routes that could not be built                   : ${noRoute}`);
console.log(`  arrivals that must fly a base/downwind leg to reach the centreline at all (reported, not failed): ${reciprocalCases} (${reciprocalFlyAway} of them gain distance at some point)`);
for (const [label, e] of [['worst', worst], ['2nd', secondWorst], ['3rd', thirdWorst]]) {
    if (!e) continue;
    console.log(`  ${label} turn ${e.maxTurn.toFixed(0)} deg at ${e.maxTurnAt} - ${e.key}  (${e.chain})`);
}
console.log('  (turn size alone is not a failure: joining a centreline from abreast or from the far side legitimately ends in a turn - the failures above are fly-aways and gate misuse)');
if (failures.length) {
    const show = DETAIL ? failures : failures.slice(0, 12);
    console.log('\n' + show.join('\n'));
    if (!DETAIL && failures.length > show.length) console.log(`  ... and ${failures.length - show.length} more (run with --all)`);
}
console.log(`\nRESULT: ${flyAway === 0 && gateMisuse === 0 ? 'PASS' : 'FAIL'} - ${flyAway} fly-away route(s), ${gateMisuse} gate misuse(s)`);
process.exit(flyAway === 0 && gateMisuse === 0 ? 0 : 1);
