// ATASOFT: does one flight keep ONE runway (and one route) in Centre mode?
//
// WHAT THIS CHECKS (all of it against the shipped src/centre.js, loaded here
// with its import lines swapped for the real data modules - no scoring is
// re-implemented):
//
//   A) STABILITY UNDER NOISE
//      An inbound aircraft is moved, its reported wind is nudged and the queue
//      on its runway changes, cycle after cycle - exactly the jitter the live
//      feed produces. Its runway and its waypoints must not move, and the
//      route must not be rebuilt once. For comparison, the SAME scoring is
//      also asked fresh on every cycle (what the app used to do): the report
//      prints how many times that unlocked answer flipped, which is the
//      "the route keeps changing" report this lock exists for.
//
//   B) HYSTERESIS ON A MARGINAL CHANGE
//      A challenger runway worth less than RUNWAY_LOCK_MARGIN must NOT take
//      the flight over, even with the lock long past its dwell time.
//
//   C) A REAL CHANGE STILL WINS
//      A challenger worth more than the margin, with the lock older than the
//      dwell time, must be taken - a wind reversal is a real change, and the
//      route has to follow it.
//
//   D) A RUNWAY THAT STOPS BEING OFFERED
//      If the locked runway is no longer in the candidate list at all (the
//      published ATIS arrival runway changed, or the operator changed the
//      panel), the flight must be moved immediately - no waiting, no margin.
//
//   E) THE ALTERNATIVES ARE NOT SHOWN
//      Every cycle still scores every candidate and keeps them on the route
//      (route.alternates), but the panel a controller reads must not list the
//      runways that lost: no "not chosen" text, and no alternate runway name
//      next to the chosen one.
//
//   F) OPERATOR FORCE
//      The panel's Regenerate action is the one thing allowed to drop the lock
//      and pick again.
//
// Run from the project root:
//   node tools/verify-runway-lock.mjs            (summary + failures)
//   node tools/verify-runway-lock.mjs --all      (every case listed)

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
const approachFactory = new Function(
    `${approachSrc}\nreturn { createApproachLines, NM_TO_UNITS, APPROACH_WAYPOINT_NM };`
)();
const { createApproachLines, APPROACH_WAYPOINT_NM } = approachFactory;

// --- the shipped Centre module ----------------------------------------------
// The factory also exposes the internals this tool measures directly (the lock
// itself and the decision that reads it), so the checks are about the shipped
// code path and not a copy of it.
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

const centreSrc = fs.readFileSync('src/centre.js', 'utf8')
    .replace(/^import .*$/gm, '')
    .replace(/^export /gm, '')
    .replace(/export \{/g, 'const _ignore = {');
const centreFactory = new Function(
    'GroundOffsets', 'RunwayThresholds', 'airportInfo', 'createApproachLines', 'APPROACH_WAYPOINT_NM',
    'window', 'localStorage', 'document',
    'ROUTE_KINDS', 'ROUTE_KIND_LABELS', 'ROUTE_KIND_DEFAULT_COLORS', 'loadUserRoutes', 'saveUserRoutes', 'routesFor', 'addUserRoute', 'deleteUserRoute', 'setUserRouteVisible', 'routeKindForFlight', 'suggestRouteFor', 'formatJoinHeading',
    `${centreSrc}\nreturn {
        evaluateRunways, decideArrivalRunway, runwayLocks, clearRunwayLock,
        chooseArrivalRunway, resolveDestinationRunway,
        RUNWAY_LOCK_MARGIN, RUNWAY_LOCK_MIN_DWELL_MS,
        requestCentreRoute, getCentreRoute, clearCentreRoute, getCentreRoutePanelHtml,
        evaluateCentreMode, approachLines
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
// Centre Mode's DOM use is all inside guards, so a null-returning stub runs the
// real cycle in Node (same approach as tools/verify-traffic-plan.mjs).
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
const {
    evaluateRunways, decideArrivalRunway, runwayLocks, clearRunwayLock,
    chooseArrivalRunway, resolveDestinationRunway,
    RUNWAY_LOCK_MARGIN, RUNWAY_LOCK_MIN_DWELL_MS,
    requestCentreRoute, getCentreRoute, clearCentreRoute, getCentreRoutePanelHtml,
    evaluateCentreMode, approachLines
} = centre;

// --- geometry ---------------------------------------------------------------
const distNM = (x1, y1, x2, y2) => Math.hypot(x2 - x1, y2 - y1) / NM;
const airports = Object.entries(GroundOffsets).map(([code, d]) => ({ code, cx: d.x, cy: d.y }));
const runwaysByAirport = {};
for (const key of Object.keys(RunwayThresholds)) {
    const [icao, rwy] = key.split('-');
    (runwaysByAirport[icao] = runwaysByAirport[icao] || []).push(rwy);
}
for (const [icao, info] of Object.entries(airportInfo)) {
    if (!runwaysByAirport[icao] && (info.runways || []).length) {
        runwaysByAirport[icao] = info.runways.map(r => String(r).toUpperCase());
    }
}

const failures = [];
let checks = 0;
const fail = (msg) => failures.push(msg);

// Seeded, so a failure can be reproduced exactly.
let seed = 20261015;
const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
};
const jitter = (span) => (rand() * 2 - 1) * span;

// A field wind is needed for the runway scoring to run at all in Node (there is
// no ATIS feed here): it is reported by an aircraft sitting on the ground, just
// as a real ground aircraft does it.
function seedFieldWind(icao, dir, spd) {
    const ap = airports.find(a => a.code === icao);
    if (!ap) return;
    aircraftData.__WIND = {
        id: '__WIND', flightPlan: null,
        position: { x: Math.round((ap.cx + 0.5) * 100), y: Math.round((ap.cy + 0.5) * 100) },
        heading: dir, altitude: 0, speed: 0, groundSpeed: 0,
        wind: `${String(Math.round(dir)).padStart(3, '0').slice(-3)}/${String(Math.round(spd)).padStart(2, '0')}`,
        isOnGround: true, isTaxiing: true,
    };
}

const pointOnLine = (line, nm) => ({ x: line.tx + line.dirX * nm * NM, y: line.ty + line.dirY * nm * NM });

// Where around a field is the SAME scoring most unstable under the noise the
// live feed carries? That is the spot the report came from, and the one the
// stability check below has to be run at - a scenario that could never wobble
// would prove nothing. Searched for real, over the field's own runways.
function findMarginalSpot(icao, runways) {
    const ap = airports.find(a => a.code === icao);
    if (!ap) return null;
    let best = null;
    for (const nm of [4, 6, 8, 11, 15, 20]) {
        for (let dir = 0; dir < 360; dir += 10) {
            const rad = dir * Math.PI / 180;
            const base = { x: ap.cx + Math.sin(rad) * nm * NM, y: ap.cy - Math.cos(rad) * nm * NM };
            const probe = (noisy) => {
                const p = noisy ? { x: base.x + jitter(1.5), y: base.y + jitter(1.5) } : base;
                aircraftData.__PROBE = {
                    id: '__PROBE', flightPlan: { callsign: '__PROBE', arriving: icao, flightrules: 'IFR' },
                    position: { x: Math.round(p.x * 100), y: Math.round(p.y * 100) },
                    heading: dir, altitude: 9000, speed: 220, groundSpeed: 220,
                    wind: '000/00', isOnGround: false, isTaxiing: false,
                };
                seedFieldWind(icao, dir + jitter(40), Math.max(2, 8 + jitter(8)));
                const pick = chooseArrivalRunway(icao, runways, aircraftData.__PROBE, aircraftData);
                return pick.name;
            };
            const first = probe(false);
            let flips = 0, last = first;
            for (let t = 0; t < 10; t++) {
                const pick = probe(true);
                if (pick !== last) { flips++; last = pick; }
            }
            if (flips > 0 && (!best || flips > best.flips)) {
                best = { base, nm, dir, flips, from: first, to: last };
            }
            delete aircraftData.__PROBE;
        }
    }
    return best;
}

// =====================================================================
// A) one flight, many noisy cycles
// =====================================================================
let stability = null;
{
    // ITKO is the field the other Centre tools use, and it has two runways with
    // approach lines, so the choice between them is a real one.
    const icao = 'ITKO';
    const runways = runwaysByAirport[icao] || [];
    const line = approachLines.getApproachLine(icao, runways[0]);
    if (!line || runways.length < 2) {
        fail(`  SETUP: ${icao} needs two runways with approach lines, found ${runways.join('/') || 'none'}`);
    } else {
        const inbound = (line.inbound + 180) % 360;
        seedFieldWind(icao, 200, 8);
        // The arrival is placed at the field's most marginal spot (see
        // findMarginalSpot) instead of on one runway's centreline, because that
        // is the position the old lock-free code kept changing its mind at.
        const marginal = findMarginalSpot(icao, runways);
        const base = marginal ? marginal.base : pointOnLine(line, 14);
        // The whole run happens in the conditions the marginal spot was found
        // in - including its wind - or the two are not the same situation.
        const windDir = marginal ? marginal.dir : 200;
        seedFieldWind(icao, windDir, 8);
        const place = (withNoise) => {
            const p = withNoise
                ? { x: base.x + jitter(1.5), y: base.y + jitter(1.5) }
                : { x: base.x, y: base.y };
            aircraftData.LOCK1 = {
                id: 'LOCK1',
                flightPlan: { callsign: 'LOCK1', departing: 'IRFD', arriving: icao, route: 'RV', flightrules: 'IFR', flightlevel: '090' },
                position: { x: Math.round(p.x * 100), y: Math.round(p.y * 100) },
                heading: Math.round(inbound + jitter(3)), altitude: 7000, speed: 210, groundSpeed: 210,
                wind: `${String(Math.round(windDir)).padStart(3, '0').slice(-3)}/08`, isOnGround: false, isTaxiing: false,
            };
            // The wind the field reports drifts, cycle to cycle.
            seedFieldWind(icao, windDir + jitter(40), Math.max(2, 8 + jitter(8)));
        };
        // A second arrival that keeps landing on whichever runway LOCK1 is NOT
        // on: the load term then pulls the fresh scoring across, one cycle at a
        // time - the instability the lock has to absorb.
        const rivalOnOtherRunway = (route, on) => {
            const other = (runways.find(r => r !== (route && route.runwayInfo && route.runwayInfo.name)) || runways[1]);
            const rline = approachLines.getApproachLine(icao, other);
            if (!rline) return;
            const p = pointOnLine(rline, on ? 5 : -5);
            aircraftData.RIVAL = {
                id: 'RIVAL', flightPlan: { callsign: 'RIVAL', departing: 'IRFD', arriving: icao, flightrules: 'IFR' },
                position: { x: Math.round(p.x * 100), y: Math.round(p.y * 100) },
                heading: Math.round((rline.inbound + 180) % 360), altitude: 4000, speed: 180, groundSpeed: 180,
                wind: `${String(Math.round(windDir)).padStart(3, '0').slice(-3)}/08`, isOnGround: false, isTaxiing: false,
            };
            clearCentreRoute('RIVAL');
            requestCentreRoute('RIVAL');
        };

        place(false);
        clearCentreRoute('LOCK1');
        requestCentreRoute('LOCK1');
        const firstRoute = getCentreRoute('LOCK1');
        if (!firstRoute || !firstRoute.runwayInfo || !firstRoute.runwayInfo.name) {
            fail('  A: no runway could be resolved for the test arrival - nothing to lock');
        } else {
            const lockedRwy = firstRoute.runwayInfo.name;
            if (!marginal) {
                fail(`  A: no position around ${icao} made the scoring unstable, so the stability check below`
                    + ' would not be able to show anything - the premise of this tool is broken');
            }
            const firstShape = JSON.stringify(firstRoute.waypoints.map(w => [Math.round(w.x * 1e4) / 1e4, Math.round(w.y * 1e4) / 1e4]));
            let unlockedFlips = 0;
            let lastUnlocked = lockedRwy;
            let rebuilds = 0;
            let shapes = new Set([firstShape]);
            let alternatesSeen = 0;
            const CYCLES = 25;

            for (let cycle = 0; cycle < CYCLES; cycle++) {
                place(true);
                // Queue noise: the rival lands on the other runway, or goes away.
                if (cycle % 2 === 0 && getCentreRoute('LOCK1')) {
                    rivalOnOtherRunway(getCentreRoute('LOCK1'), cycle % 4 === 0);
                } else {
                    delete aircraftData.RIVAL;
                    clearCentreRoute('RIVAL');
                }

                // What the app does now: the locked decision, then the cycle.
                const decision = resolveDestinationRunway(icao, aircraftData, aircraftData.LOCK1, { id: 'LOCK1' });
                if (decision.name !== lockedRwy) {
                    fail(`  A: cycle ${cycle}: the locked runway changed to ${decision.name} (was ${lockedRwy})`);
                }
                // What the app used to do: the same scoring asked fresh.
                const fresh = chooseArrivalRunway(icao, decision.candidates, aircraftData.LOCK1, aircraftData);
                if (fresh.name !== lastUnlocked) { unlockedFlips++; lastUnlocked = fresh.name; }

                evaluateCentreMode(aircraftData, 'LOCK1', null, 1);
                const route = getCentreRoute('LOCK1');
                if (!route) { fail(`  A: cycle ${cycle}: the route disappeared`); break; }
                rebuilds = route.rebuilds || 0;
                shapes.add(JSON.stringify(route.waypoints.map(w => [Math.round(w.x * 1e4) / 1e4, Math.round(w.y * 1e4) / 1e4])));
                if (Array.isArray(route.alternates) && route.alternates.length) alternatesSeen++;
            }

            // A2: the same noisy cycles with the lock dropped before every pass -
            // i.e. exactly the code path the app had before this fix. It has to
            // show more rebuilds than the locked run, or the checks above prove
            // nothing about the report being fixed.
            const unlockedRun = (() => {
                clearCentreRoute('LOCK1');
                clearRunwayLock('LOCK1');
                place(false);
                requestCentreRoute('LOCK1');
                let unlockedRebuilds = 0;
                for (let cycle = 0; cycle < CYCLES; cycle++) {
                    place(true);
                    const rival = getCentreRoute('RIVAL');
                    if (cycle % 2 === 0) rivalOnOtherRunway(getCentreRoute('LOCK1'), cycle % 4 === 0);
                    else if (rival) { delete aircraftData.RIVAL; clearCentreRoute('RIVAL'); }
                    clearRunwayLock('LOCK1');   // the old behaviour: no memory at all
                    evaluateCentreMode(aircraftData, 'LOCK1', null, 1);
                    const r = getCentreRoute('LOCK1');
                    if (r) unlockedRebuilds = r.rebuilds || unlockedRebuilds;
                }
                return unlockedRebuilds;
            })();

            checks += 7;
            if (rebuilds !== 0) fail(`  A: the route was rebuilt ${rebuilds} time(s) over ${CYCLES} noisy cycles, expected 0`);
            if (unlockedRun <= rebuilds) {
                fail(`  A: the same cycles WITHOUT the lock rebuilt the route ${unlockedRun} time(s)`
                    + ` and therefore do not demonstrate the fix`);
            }
            if (shapes.size !== 1) fail(`  A: the route shape changed ${shapes.size} times over ${CYCLES} cycles, expected 1`);
            if (runwayLocks.get('LOCK1') && runwayLocks.get('LOCK1').rwy !== lockedRwy) {
                fail(`  A: the lock itself moved to ${runwayLocks.get('LOCK1').rwy}`);
            }
            if (alternatesSeen !== CYCLES) {
                fail(`  A: alternatives were scored on ${alternatesSeen}/${CYCLES} cycles - they must be kept up every cycle`);
            }

            // E) what a controller actually reads
            const panel = getCentreRoutePanelHtml('LOCK1');
            const route = getCentreRoute('LOCK1');
            const otherRunways = runways.filter(r => r !== lockedRwy);
            const leaks = [];
            if (/not chosen/i.test(panel)) leaks.push('the words "not chosen"');
            for (const other of otherRunways) {
                if (new RegExp(`\\bRWY\\s*${other}\\b`, 'i').test(panel)) leaks.push(`alternate RWY ${other}`);
            }
            checks++;
            if (leaks.length) {
                fail(`  E: the panel shows the discarded alternatives (${leaks.join(', ')}).\n${panel}`);
            }

            stability = {
                icao, lockedRwy, cycles: CYCLES, rebuilds, unlockedRun,
                spot: marginal ? `${marginal.nm}NM/${marginal.dir}deg (unlocked answer flipped ${marginal.flips}x in 10 noisy probes, ${marginal.from}<->${marginal.to})` : 'no unstable spot found',
                shapeChanges: shapes.size - 1, unlockedFlips, alternatesOn: alternatesSeen,
                panelShowsAlternates: leaks.length === 0 ? 'no' : leaks.join(', '),
                routeAlternates: (route && route.alternates || []).map(a => `${a.rwy}(${a.total})`).join(' '),
            };
        }
    }
}

// =====================================================================
// B/C) the lock's hysteresis, over every multi-runway field
// =====================================================================
let hysteresis = null;
{
    const lines = [];
    let heldCases = 0, heldViolations = 0, takenCases = 0, takenViolations = 0;
    for (const ap of airports) {
        const runways = runwaysByAirport[ap.code];
        if (!runways || runways.length < 2) continue;
        for (const dir of [0, 45, 90, 135, 180, 225, 270, 315]) {
            const rad = dir * Math.PI / 180;
            const px = ap.cx + Math.sin(rad) * 10 * NM, py = ap.cy - Math.cos(rad) * 10 * NM;
            aircraftData.PROBE = {
                id: 'PROBE', flightPlan: { callsign: 'PROBE', departing: 'IRFD', arriving: ap.code, flightrules: 'IFR' },
                position: { x: Math.round(px * 100), y: Math.round(py * 100) },
                heading: dir, altitude: 9000, speed: 250, groundSpeed: 250,
                wind: '000/00', isOnGround: false, isTaxiing: false,
            };
            seedFieldWind(ap.code, dir, 0);
            const ev = evaluateRunways(ap.code, runways, aircraftData.PROBE, aircraftData);
            if (!ev.best || ev.scores.length < 2) continue;
            const best = ev.scores[0], second = ev.scores[1];
            const gap = second.total - best.total;

            // The lock is put on the RUNNER-UP, backdated past the dwell time,
            // and the decision is asked which runway the flight keeps.
            const tryIt = (ageMs, id) => {
                clearRunwayLock(id);
                runwayLocks.set(id, { icao: ap.code, rwy: second.rwy, lockedAt: Date.now() - ageMs, source: 'test' });
                const d = decideArrivalRunway(ap.code, runways, aircraftData.PROBE, aircraftData, { id });
                clearRunwayLock(id);
                return d;
            };

            if (gap < RUNWAY_LOCK_MARGIN) {
                const d = tryIt(RUNWAY_LOCK_MIN_DWELL_MS + 60000, 'PROBE_HOLD');
                heldCases++;
                if (d.name !== second.rwy) {
                    heldViolations++;
                    fail(`  B: ${ap.code} from ${dir}deg: a ${gap.toFixed(1)} pt challenger (margin is ${RUNWAY_LOCK_MARGIN})`
                        + ` took the flight off ${second.rwy} onto ${d.name}`);
                } else if (DETAIL) {
                    lines.push(`  held ${ap.code} ${dir}deg: kept ${second.rwy} against a ${gap.toFixed(1)} pt challenger`);
                }
            } else {
                const d = tryIt(RUNWAY_LOCK_MIN_DWELL_MS + 60000, 'PROBE_MOVE');
                takenCases++;
                if (d.name !== best.rwy) {
                    takenViolations++;
                    fail(`  C: ${ap.code} from ${dir}deg: a ${gap.toFixed(1)} pt challenger did NOT move the flight`
                        + ` (${second.rwy} kept, expected ${best.rwy})`);
                } else if (DETAIL) {
                    lines.push(`  moved ${ap.code} ${dir}deg: ${second.rwy} -> ${best.rwy} on a ${gap.toFixed(1)} pt gain`);
                }
                // ...and the same decision INSIDE the dwell time must refuse it.
                const early = tryIt(1000, 'PROBE_EARLY');
                if (early.name !== second.rwy) {
                    fail(`  C: ${ap.code} from ${dir}deg: the runway changed after only 1 s on it (dwell is`
                        + ` ${RUNWAY_LOCK_MIN_DWELL_MS / 1000} s)`);
                }
            }
        }
    }
    checks += heldCases + takenCases;
    hysteresis = { heldCases, heldViolations, takenCases, takenViolations, lines };
}

// =====================================================================
// D) a runway that stops being offered is dropped immediately
// =====================================================================
let dropped = null;
{
    const icao = 'ITKO';
    const runways = runwaysByAirport[icao] || [];
    if (runways.length >= 2) {
        const line = approachLines.getApproachLine(icao, runways[0]);
        const p = pointOnLine(line, 12);
        aircraftData.DROP1 = {
            id: 'DROP1', flightPlan: { callsign: 'DROP1', departing: 'IRFD', arriving: icao, flightrules: 'IFR' },
            position: { x: Math.round(p.x * 100), y: Math.round(p.y * 100) },
            heading: Math.round((line.inbound + 180) % 360), altitude: 8000, speed: 220, groundSpeed: 220,
            wind: '200/08', isOnGround: false, isTaxiing: false,
        };
        seedFieldWind(icao, 200, 8);
        // Lock the flight onto one runway, fresh...
        clearRunwayLock('DROP1');
        const first = decideArrivalRunway(icao, runways, aircraftData.DROP1, aircraftData, { id: 'DROP1' });
        // ...now that runway is gone from what the field publishes.
        const remaining = runways.filter(r => r !== first.name);
        const after = decideArrivalRunway(icao, remaining, aircraftData.DROP1, aircraftData, { id: 'DROP1' });
        checks += 2;
        if (!first.name) fail('  D: nothing was locked before the runway was withdrawn');
        if (after.name === first.name) {
            fail(`  D: the flight stayed on RWY ${first.name} after it stopped being offered`);
        }
        if (!remaining.includes(after.name)) {
            fail(`  D: the rerouted runway ${after.name} is not one of the offered ${remaining.join('/')}`);
        }
        dropped = { icao, was: first.name, then: after.name, remaining: remaining.join('/') };
    }
}

// =====================================================================
// F) the operator's Regenerate is allowed to pick again
// =====================================================================
let forced = null;
{
    const icao = 'ITKO';
    const runways = runwaysByAirport[icao] || [];
    if (runways.length >= 2) {
        const line = approachLines.getApproachLine(icao, runways[0]);
        const p = pointOnLine(line, 10);
        aircraftData.FORCE1 = {
            id: 'FORCE1', flightPlan: { callsign: 'FORCE1', departing: 'IRFD', arriving: icao, flightrules: 'IFR' },
            position: { x: Math.round(p.x * 100), y: Math.round(p.y * 100) },
            heading: Math.round((line.inbound + 180) % 360), altitude: 8000, speed: 220, groundSpeed: 220,
            wind: '200/08', isOnGround: false, isTaxiing: false,
        };
        seedFieldWind(icao, 200, 8);
        clearCentreRoute('FORCE1');
        requestCentreRoute('FORCE1');
        const before = getCentreRoute('FORCE1');
        const lockBefore = runwayLocks.get('FORCE1');
        // A wind reversal: the field now reports the opposite wind, so the other
        // runway is the landing direction.
        seedFieldWind(icao, 20, 25);
        // A plain rebuild must still keep the lock...
        const kept = requestCentreRoute('FORCE1');
        // ...and Regenerate drops it.
        const regenerated = requestCentreRoute('FORCE1', { force: true });
        checks += 3;
        if (lockBefore && kept && kept.runwayInfo.name !== lockBefore.rwy) {
            fail(`  F: a plain rebuild moved the runway to ${kept.runwayInfo.name} (locked ${lockBefore.rwy})`);
        }
        if (!regenerated) fail('  F: the forced rebuild produced no route');
        else if (regenerated.runwayInfo.name === (lockBefore && lockBefore.rwy) && runways.length >= 2) {
            // Not automatically a failure (the new wind may genuinely favour the
            // same runway), only a note - so this is reported, not failed.
            forced = { note: 'the forced rebuild picked the same runway again (allowed: the wind may still favour it)' };
        }
        forced = { ...(forced || {}), before: before && before.runwayInfo.name, after: regenerated && regenerated.runwayInfo.name, lockDropped: !runwayLocks.get('FORCE1') || runwayLocks.get('FORCE1').rwy === (regenerated && regenerated.runwayInfo.name) };
    }
}

// --- report -----------------------------------------------------------------
console.log('Centre runway lock checked against the shipped src/centre.js');
if (stability) {
    console.log(`  A) one flight, ${stability.cycles} noisy cycles on ${stability.icao} RWY ${stability.lockedRwy}`);
    console.log(`       position                      : ${stability.spot}`);
    console.log(`       route rebuilds                : ${stability.rebuilds}`);
    console.log(`       route shape changes           : ${stability.shapeChanges}`);
    console.log(`       alternatives scored per cycle : ${stability.alternatesOn}/${stability.cycles}  (kept on the route: ${stability.routeAlternates || 'none'})`);
    console.log(`       panel shows the alternatives  : ${stability.panelShowsAlternates}`);
    console.log(`       the SAME scoring, asked fresh : ${stability.unlockedFlips} runway flip(s)`);
    console.log(`       same cycles, lock dropped    : ${stability.unlockedRun} rebuild(s) - what the app used to do`);
}
if (hysteresis) {
    console.log(`  B) marginal challenger (under ${RUNWAY_LOCK_MARGIN} pts): ${hysteresis.heldCases} case(s), lock broken ${hysteresis.heldViolations}`);
    console.log(`  C) real change (over ${RUNWAY_LOCK_MARGIN} pts, past the ${RUNWAY_LOCK_MIN_DWELL_MS / 1000}s dwell): ${hysteresis.takenCases} case(s), missed ${hysteresis.takenViolations}`);
}
if (dropped) console.log(`  D) runway withdrawn: ${dropped.icao} RWY ${dropped.was} -> RWY ${dropped.then} (offered: ${dropped.remaining})`);
if (forced) console.log(`  F) force rebuild: ${forced.before} -> ${forced.after}${forced.note ? ` (${forced.note})` : ''}`);
if (DETAIL && hysteresis && hysteresis.lines.length) {
    console.log('\ncases:\n' + hysteresis.lines.join('\n'));
}
if (failures.length) console.log('\n' + failures.join('\n'));
else console.log('  no failures');
console.log(`\nRESULT: ${failures.length === 0 ? 'PASS' : 'FAIL'} - ${failures.length} problem(s)`);
process.exit(failures.length === 0 ? 0 : 1);
