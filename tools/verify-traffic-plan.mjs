// ATASOFT: does the TRAFFIC PLAN actually plan traffic - on every airport?
//
// WHAT THIS CHECKS (all of it against the shipped src/centre.js, loaded here
// with its import lines swapped for the real data modules - no maths is
// re-implemented):
//
//   A) ARRIVAL RUNWAY ALLOCATION
//      An aircraft must never be given a published arrival runway it would
//      have to OVERFLY the field to join when the other published runway
//      offers a direct join - not even when the wind strongly favours the
//      far-side one. Checked for every airport with two or more known
//      runways, from 8 directions, with a calm and with a 40 kt wind.
//      (This is the reported "everyone was sent to RWY 31 although ATIS also
//      publishes 20" - the old rule compared the aircraft's track with the
//      runway NAME's heading and nothing else.)
//
//   B) SPREAD
//      Across the 8 arrival directions of a multi-runway field, the flow must
//      not be one single runway: at least the directions that sit on the other
//      runway's approach side have to be given it. Reported per airport.
//
//   C) PER-FLIGHT ENTRY POINTS
//      Three arrivals into the same runway, in trail, must get three DIFFERENT
//      entry points (the published gate for the one ahead, one spacing step
//      further out for each aircraft behind it) - not all funnelling through
//      the same point at the same time.
//
//   D) SEQUENCE + GO AROUND
//      Arrivals on the same runway are sequenced with real gaps, and an
//      aircraft ON FINAL gets REQ GO AROUND (not a heading) when the runway is
//      occupied or the landing traffic ahead is inside the spacing minima.
//      Also checked: an aircraft 8 NM out gets no go-around, on the same busy
//      runway, because it is not on final yet.
//
//   E) DEPARTURES
//      A ground aircraft with a flight plan out of the field is predicted onto
//      the wind-favourable runway and counted as traffic on it.
//
// Run from the project root:
//   node tools/verify-traffic-plan.mjs            (summary + failures)
//   node tools/verify-traffic-plan.mjs --all      (every direction listed)

import fs from 'node:fs';

const DETAIL = process.argv.includes('--all');
const NM = 3307.14286 / 100;

// --- the app's own data modules ---------------------------------------------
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
const { createApproachLines, NM_TO_UNITS, APPROACH_WAYPOINT_NM } = new Function(
    `${approachSrc}\nreturn { createApproachLines, NM_TO_UNITS, APPROACH_WAYPOINT_NM };`
)();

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

// --- the shipped Centre module ----------------------------------------------
const centreSrc = fs.readFileSync('src/centre.js', 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, '');
const centreFactory = new Function(
    'GroundOffsets', 'RunwayThresholds', 'airportInfo', 'createApproachLines', 'APPROACH_WAYPOINT_NM',
    'window', 'localStorage', 'document',
    'ROUTE_KINDS', 'ROUTE_KIND_LABELS', 'ROUTE_KIND_DEFAULT_COLORS', 'loadUserRoutes', 'saveUserRoutes', 'routesFor', 'addUserRoute', 'deleteUserRoute', 'setUserRouteVisible', 'routeKindForFlight', 'suggestRouteFor', 'formatJoinHeading',
    `${centreSrc}\nreturn {
        planArrivalRunway, requestCentreRoute, getCentreRoute, clearCentreRoute,
        evaluateCentreMode, getCentreLabelExtra, getCentreRoutePanelHtml, getAirportTrafficPlan,
        approachLines
    };`
);

const aircraftData = {};
const occupancyStub = { current: [] };
const storage = new Map([
    ['atasoft_centre_enabled', 'true'],
    ['atasoft_centre_auto_route', 'true'],
    ['atasoft_centre_airspace', 'ITKO'],
]);
const localStorageStub = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
};
// Centre Mode's DOM use is all inside guards (renderAirspaceList returns when
// the element is missing, the route layer returns when there is no map), so a
// null-returning stub is enough to run the real cycle in Node.
const documentStub = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] };
const windowStub = {
    __atasoftAircraftData: () => aircraftData,
    __atasoftRunwayOccupancy: () => occupancyStub.current,
};

const centre = centreFactory(
    GroundOffsets, RunwayThresholds, airportInfo, createApproachLines, APPROACH_WAYPOINT_NM,
    windowStub, localStorageStub, documentStub,
    ROUTE_KINDS, ROUTE_KIND_LABELS, ROUTE_KIND_DEFAULT_COLORS, loadUserRoutes, saveUserRoutes, routesFor, addUserRoute, deleteUserRoute, setUserRouteVisible, routeKindForFlight, suggestRouteFor, formatJoinHeading
);
const { planArrivalRunway, requestCentreRoute, getCentreRoute, clearCentreRoute,
    evaluateCentreMode, getCentreLabelExtra, getCentreRoutePanelHtml, getAirportTrafficPlan,
    approachLines } = centre;

// --- geometry helpers -------------------------------------------------------
const bearingDeg = (x1, y1, x2, y2) => {
    let b = Math.atan2(x2 - x1, -(y2 - y1)) * 180 / Math.PI;
    if (b < 0) b += 360;
    return b;
};
const distNM = (x1, y1, x2, y2) => Math.hypot(x2 - x1, y2 - y1) / NM;

const airports = Object.entries(GroundOffsets).map(([code, d]) => ({ code, cx: d.x, cy: d.y }));
const runwaysByAirport = {};
for (const key of Object.keys(RunwayThresholds)) {
    const [icao, rwy] = key.split('-');
    (runwaysByAirport[icao] = runwaysByAirport[icao] || []).push(rwy);
}

const failures = [];
let checks = 0;

function fail(msg) { failures.push(msg); }

// The app's runway resolution needs a wind for the field when there is no
// published ATIS (which is the only path available in Node). In the live app
// that wind is either the ATIS wind or, as here, the wind reported by an
// aircraft sitting on the ground at the field - so the tests seed one, exactly
// the way a real ground aircraft does it.
function seedFieldWind(icao, dir, spd) {
    const ap = airports.find(a => a.code === icao);
    if (!ap) return;
    aircraftData.WIND1 = {
        id: 'WIND1', flightPlan: null,
        position: { x: Math.round((ap.cx + 0.5) * 100), y: Math.round((ap.cy + 0.5) * 100) },
        heading: dir, altitude: 0, speed: 0, groundSpeed: 0,
        wind: `${String(dir).padStart(3, '0')}/${String(spd).padStart(2, '0')}`,
        isOnGround: true, isTaxiing: true,
    };
}

// --- A + B: allocation rules -------------------------------------------------
const DIRECTIONS = [0, 45, 90, 135, 180, 225, 270, 315];
let allocCases = 0, allocViolations = 0, windViolations = 0, coverageAirports = 0, singleRunwayFlow = 0;
const spreadReport = [];
const at = (ap, dir, nm) => {
    const rad = dir * Math.PI / 180;
    return { x: ap.cx + Math.sin(rad) * nm * NM, y: ap.cy - Math.cos(rad) * nm * NM };
};

for (const ap of airports) {
    const runways = runwaysByAirport[ap.code];
    if (!runways || runways.length < 2) continue;
    coverageAirports++;
    const pickedByDirection = new Map();
    for (const dir of DIRECTIONS) {
        const p = at(ap, dir, 10);
        const picked = new Map();
        for (const calm of [true, false]) {
            const ac = {
                id: 'PROBE', position: { x: Math.round(p.x * 100), y: Math.round(p.y * 100) },
                heading: Math.round(bearingDeg(p.x, p.y, ap.cx, ap.cy)),
                altitude: 8000, speed: 250,
                wind: calm ? '000/00' : '310/40',   // the strong wind favours 31-style runways
            };
            // every ordered pair of published runways: is the chosen one a
            // NEAR-SIDE one (along >= 0) whenever at least one of the two is?
            for (const a of runways) {
                for (const b of runways) {
                    if (a === b) continue;
                    const lineA = approachLines.getApproachLine(ap.code, a);
                    const lineB = approachLines.getApproachLine(ap.code, b);
                    if (!lineA || !lineB) continue;
                    const offA = approachLines.offsetFromLine(lineA, p.x, p.y);
                    const offB = approachLines.offsetFromLine(lineB, p.x, p.y);
                    const nearSide = [a, b].filter(r => approachLines.offsetFromLine(approachLines.getApproachLine(ap.code, r), p.x, p.y).alongNM >= 0);
                    if (!nearSide.length) continue;   // both far side: any pick is equally unavoidable
                    const chosen = planArrivalRunway(ap.code, [a, b], ac, aircraftData);
                    allocCases++;
                    if (!chosen.name || !nearSide.includes(chosen.name)) {
                        allocViolations++;
                        if (!calm) windViolations++;
                        if (allocViolations <= 8 || DETAIL) {
                            fail(`  ALLOC ${ap.code} from ${dir}deg (${calm ? 'calm' : 'wind 310/40'}): picked RWY ${chosen.name}`
                                + ` while RWY ${nearSide.join('/')} is the near-side one`
                                + ` (along ${a}=${offA.alongNM.toFixed(1)}NM, ${b}=${offB.alongNM.toFixed(1)}NM)`);
                        }
                    } else if (calm && b === runways[runways.length - 1]) {
                        picked.set(a, chosen.name);
                    }
                }
            }
        }
        // with calm air, which runway does this direction get?
        const ac = {
            id: 'PROBE', position: { x: Math.round(p.x * 100), y: Math.round(p.y * 100) },
            heading: Math.round(bearingDeg(p.x, p.y, ap.cx, ap.cy)), altitude: 8000, speed: 250, wind: '000/00',
        };
        const chosen = planArrivalRunway(ap.code, runways, ac, aircraftData);
        if (chosen.name) pickedByDirection.set(dir, chosen.name);
    }
    const used = new Set(pickedByDirection.values());
    spreadReport.push(`  ${ap.code} (${runways.join('/')}): `
        + DIRECTIONS.map(d => `${d}deg->${pickedByDirection.get(d) || '-'}`).join(' '));
    if (used.size === 1 && runways.length >= 2) {
        singleRunwayFlow++;
        fail(`  SPREAD ${ap.code}: from all 8 arrival directions the flow is RWY ${[...used][0]} only`
            + ` (published runways: ${runways.join('/')})`);
    }
}
checks += allocCases;

// --- C: per-flight entry points ---------------------------------------------
const itko = airports.find(a => a.code === 'ITKO');
const line20 = approachLines.getApproachLine('ITKO', '20');
const pointOnLine = (line, nm) => ({ x: line.tx + line.dirX * nm * NM, y: line.ty + line.dirY * nm * NM });

let entryResult = null;
if (itko && line20) {
    // The wind is set so the app's own wind-based runway pick (the path Node
    // takes, with no ATIS feed) resolves to RWY 20 - the runway the allocation
    // would also choose from the north.
    const inbound = (line20.inbound + 180) % 360;
    const makeArrival = (id, nm) => {
        const p = pointOnLine(line20, nm);
        aircraftData[id] = {
            id, flightPlan: { callsign: id, departing: 'IRFD', arriving: 'ITKO', route: 'RV', flightrules: 'IFR', flightlevel: '080' },
            position: { x: Math.round(p.x * 100), y: Math.round(p.y * 100) },
            heading: Math.round(inbound), altitude: 6000, speed: 200, groundSpeed: 200,
            wind: '200/08', isOnGround: false, isTaxiing: false,
        };
        return aircraftData[id];
    };
    seedFieldWind('ITKO', 200, 8);   // RWY 20:
    // closest first, so the ones behind it know how many are in trail ahead
    const order = [['ENTRY1', 9], ['ENTRY2', 10], ['ENTRY3', 12]];
    const entries = [];
    for (const [id, nm] of order) {
        clearCentreRoute(id);
        makeArrival(id, nm);
        requestCentreRoute(id);
        evaluateCentreMode(aircraftData, id, null, 1);
        const route = getCentreRoute(id);
        if (!route || !route.waypoints.length) { fail(`  ENTRY ${id}: no route built`); continue; }
        const rwy = route.runwayInfo && route.runwayInfo.name;
        const line = approachLines.getApproachLine('ITKO', rwy);
        const gate = route.waypoints.find(w => w.id === 'APPROACH' || w.id === 'ABEAM' || w.id === 'FINAL');
        const entryNM = gate && line ? approachLines.offsetFromLine(line, gate.x, gate.y).alongNM : null;
        entries.push({ id, nm, rwy, at: gate && gate.id, entryNM });
    }
    entryResult = entries;
    const values = entries.map(e => e.entryNM).filter(v => v != null);
    checks += entries.length;
    if (entries.some(e => e.rwy !== '20')) {
        fail(`  ENTRY: expected all three arrivals on RWY 20, got ${entries.map(e => e.rwy).join('/')}`);
    }
    if (new Set(values.map(v => v.toFixed(2))).size !== values.length) {
        fail(`  ENTRY: arrivals all enter at the same point (${values.map(v => v.toFixed(2)).join(', ')}) -`
            + ' per-flight entry points are not being staggered');
    }
    // Two things matter here and nothing else: no two flights share an entry
    // point, and every flight's entry is INSIDE its own position (never behind
    // it, which would be an out-and-back - tools/verify-centre-joins.mjs owns
    // the deeper geometry check).
    for (const e of entries) {
        if (e.entryNM != null && e.entryNM > e.nm + 0.01) {
            fail(`  ENTRY ${e.id}: entry at ${e.entryNM.toFixed(1)}NM is BEHIND the aircraft (which is ${e.nm}NM out)`);
        }
    }
}

// --- D: sequence + GO AROUND -------------------------------------------------
let goAroundResult = null;
if (itko && line20) {
    const inbound = (line20.inbound + 180) % 360;
    const place = (id, nm, opts = {}) => {
        const p = pointOnLine(line20, nm);
        aircraftData[id] = {
            id, flightPlan: { callsign: id, departing: 'IRFD', arriving: 'ITKO', route: 'RV', flightrules: 'IFR', flightlevel: '040' },
            position: { x: Math.round(p.x * 100), y: Math.round(p.y * 100) },
            heading: Math.round(inbound), altitude: 1500, speed: 140, groundSpeed: 140,
            wind: '200/08', isOnGround: false, isTaxiing: false, ...opts,
        };
    };
    const reset = () => {
        for (const k of Object.keys(aircraftData)) delete aircraftData[k];
        clearCentreRoute('LEAD');
        clearCentreRoute('FOLLOW');
        occupancyStub.current = [];
        seedFieldWind('ITKO', 200, 8);
    };
    const build = (id) => { clearCentreRoute(id); requestCentreRoute(id); };

    // 1. leader 1.5NM, follower 2.8NM - both on final, 1.3NM apart
    reset();
    place('LEAD', 1.5); place('FOLLOW', 2.8);
    build('LEAD'); build('FOLLOW');
    evaluateCentreMode(aircraftData, 'FOLLOW', null, 1);
    const leadRoute = getCentreRoute('LEAD');
    const followRoute = getCentreRoute('FOLLOW');
    const followLabel = getCentreLabelExtra('FOLLOW');
    const leadLabel = getCentreLabelExtra('LEAD');
    const followPanel = getCentreRoutePanelHtml('FOLLOW');
    goAroundResult = {
      leader: { goAround: leadRoute && leadRoute.goAround, label: leadLabel && leadLabel.text, seq: leadRoute && leadRoute.sequence },
      follower: { goAround: followRoute && followRoute.goAround, label: followLabel && followLabel.text,
        state: followRoute && followRoute.state, seq: followRoute && followRoute.sequence,
        panelHasGoAround: /GO AROUND/.test(followPanel), panelHasSequence: /Sequence/.test(followPanel) },
    };
    checks += 4;
    if (!followRoute || !followRoute.goAround) fail('  GO-AROUND: no go-around advised for the aircraft 1.3NM behind landing traffic on final');
    if (!followLabel || followLabel.text !== 'REQ GO AROUND') fail(`  GO-AROUND: label for the follower is "${followLabel && followLabel.text}", expected REQ GO AROUND`);
    if (followRoute && followRoute.state !== 'GO_AROUND') fail(`  GO-AROUND: route state is ${followRoute.state}, expected GO_AROUND`);
    if (!/GO AROUND/.test(followPanel)) fail('  GO-AROUND: the panel does not mention it');
    if (!leadRoute || !leadRoute.sequence || leadRoute.sequence.seq !== 1 || leadRoute.sequence.total !== 2) {
        fail(`  SEQUENCE: leader should be #1 of 2, got ${leadRoute && JSON.stringify(leadRoute.sequence)}`);
    }
    if (followRoute && followRoute.sequence && followRoute.sequence.behindId !== 'LEAD') {
        fail(`  SEQUENCE: follower should be behind LEAD, got ${followRoute.sequence.behindId}`);
    }
    if (!leadRoute || leadRoute.goAround) fail(`  GO-AROUND: the leader on final with a clear runway was advised to go around (${leadRoute && leadRoute.goAround})`);

    // 2. someone physically on the runway -> the leader must go around too
    occupancyStub.current = [{ icao: 'ITKO', rwy: '20', ids: ['DEP1'], maxSpeedKt: 30 }];
    evaluateCentreMode(aircraftData, 'LEAD', null, 1);
    const leadBusy = getCentreRoute('LEAD');
    const leadBusyLabel = getCentreLabelExtra('LEAD');
    checks += 2;
    if (!leadBusy || !leadBusy.goAround || !/occupied/.test(leadBusy.goAround)) {
        fail(`  GO-AROUND: runway occupancy did not trigger a go-around (${leadBusy && leadBusy.goAround})`);
    }
    if (!leadBusyLabel || leadBusyLabel.text !== 'REQ GO AROUND') fail('  GO-AROUND: occupied-runway label is not REQ GO AROUND');

    // 3. same busy runway, but the aircraft is 8NM out: no go-around, just a heading
    reset();
    occupancyStub.current = [{ icao: 'ITKO', rwy: '20', ids: ['DEP1'], maxSpeedKt: 30 }];
    place('FOLLOW', 8);
    build('FOLLOW');
    evaluateCentreMode(aircraftData, 'FOLLOW', null, 1);
    const farRoute = getCentreRoute('FOLLOW');
    const farLabel = getCentreLabelExtra('FOLLOW');
    checks += 2;
    if (farRoute && farRoute.goAround) fail(`  GO-AROUND: advised 8NM out, before final (${farRoute.goAround})`);
    if (!farLabel || !/^REQ HDG/.test(farLabel.text)) fail(`  GO-AROUND: 8NM out label is "${farLabel && farLabel.text}", expected a heading`);
}

// --- E: departures ------------------------------------------------------------
let depResult = null;
if (itko) {
    for (const k of Object.keys(aircraftData)) delete aircraftData[k];
    clearCentreRoute('ARR1');
    occupancyStub.current = [];
    seedFieldWind('ITKO', 200, 8);
    place_dep();
    function place_dep() {
        const p = pointOnLine(line20, 9);
        aircraftData.ARR1 = {
            id: 'ARR1', flightPlan: { callsign: 'ARR1', departing: 'IRFD', arriving: 'ITKO', route: 'RV', flightrules: 'IFR', flightlevel: '080' },
            position: { x: Math.round(p.x * 100), y: Math.round(p.y * 100) },
            heading: Math.round((line20.inbound + 180) % 360), altitude: 6000, speed: 200, groundSpeed: 200,
            wind: '200/08', isOnGround: false, isTaxiing: false,
        };
        aircraftData.DEP1 = {
            id: 'DEP1', flightPlan: { callsign: 'DEP1', departing: 'ITKO', arriving: 'IRFD', route: 'RV', flightrules: 'IFR', flightlevel: '050' },
            position: { x: Math.round((itko.cx + 3) * 100), y: Math.round((itko.cy + 3) * 100) },
            heading: 200, altitude: 0, speed: 0, groundSpeed: 0, wind: '200/08',
            isOnGround: true, isTaxiing: true,
        };
    }
    requestCentreRoute('ARR1');
    evaluateCentreMode(aircraftData, 'ARR1', null, 1);
    const plan = getAirportTrafficPlan('ITKO');
    const panel = getCentreRoutePanelHtml('ARR1');
    depResult = plan ? {
        departures: plan.departures.map(d => ({ id: d.id, rwy: d.rwy })),
        depRunway: plan.depRunwayRow && plan.depRunwayRow.name,
        depSource: plan.depRunwayRow && plan.depRunwayRow.source,
        arrivals: plan.arrivals.length,
        panelHasDepQueued: /dep queued/.test(panel),
    } : null;
    checks += 2;
    if (!depResult || !depResult.departures.some(d => d.id === 'DEP1')) fail('  DEPARTURES: the ground departure was not counted in the field plan');
    if (!depResult || depResult.depRunway !== '20') fail(`  DEPARTURES: predicted departure runway is ${depResult && depResult.depRunway}, expected the wind-favourable 20`);
    if (!/dep queued/.test(panel)) fail('  DEPARTURES: the panel does not show the departure queue');
}

// --- report -------------------------------------------------------------------
console.log(`traffic-plan checks run: ${checks}`);
console.log(`  A) allocation: ${allocCases} runway-choice cases over ${coverageAirports} multi-runway airports`
    + ` -> wrong (far-side) choice: ${allocViolations} (${windViolations} of them with a 40 kt wind favouring the far-side runway)`);
console.log(`  B) spread   : airports where all 8 arrival directions get one single runway: ${singleRunwayFlow}`);
if (entryResult) {
    console.log('  C) entry points (ITKO RWY 20, arrivals in trail):');
    for (const e of entryResult) console.log(`       ${e.id} at ${e.nm}NM -> ${e.rwy} ${e.at} ${e.entryNM != null ? e.entryNM.toFixed(2) + 'NM' : '?'}`);
}
if (goAroundResult) {
    console.log('  D) sequence / go-around:');
    console.log(`       leader  : seq ${JSON.stringify(goAroundResult.leader.seq)} goAround=${goAroundResult.leader.goAround} label="${goAroundResult.leader.label}"`);
    console.log(`       follower: seq ${JSON.stringify(goAroundResult.follower.seq)} goAround=${goAroundResult.follower.goAround} state=${goAroundResult.follower.state} label="${goAroundResult.follower.label}"`);
}
if (depResult) {
    console.log(`  E) departures: predicted RWY ${depResult.depRunway} (${depResult.depSource}), queued ${depResult.departures.length},`
        + ` panel shows queue: ${depResult.panelHasDepQueued}`);
}
if (DETAIL) console.log('\nspread per airport:\n' + spreadReport.join('\n'));
if (failures.length) {
    console.log('\n' + failures.join('\n'));
} else {
    console.log('  no failures');
}
console.log(`\nRESULT: ${failures.length === 0 ? 'PASS' : 'FAIL'} - ${failures.length} problem(s)`);
process.exit(failures.length === 0 ? 0 : 1);
