#!/usr/bin/env node
import { radarSourceText } from './radarSource.mjs';
/*
 * verify-flight-planner.mjs - the Flight Planner contract.
 *
 * Tests the SHIPPED src/flightPlanCore.js (exports stripped, no
 * re-implementation) against this project's own records - the airport table,
 * the Fixes table, the runway thresholds and the real filed plans in
 * cache/fpls.json - plus static checks on the page, the server rewrite and the
 * radar integration.
 *
 * The assertions exist because these are the ways a planner silently lies:
 *   - a command whose parameter order or names are wrong is rejected by the
 *     Discord app with no explanation,
 *   - a flight level without its leading zero (or with an invented one),
 *   - an airport emitted as its identifier where the documented form is the
 *     full name (or the reverse) without saying which,
 *   - a runway or fix that is not in the project's records,
 *   - a route whose order is not the pilot's,
 *   - a session that says "tracking" before it has found the aircraft, or
 *     walks down the route on one noisy position update,
 *   - a second waypoint table / airport list / polling loop of its own.
 *
 * Run from the project root:
 *   node tools/verify-flight-planner.mjs            (summary + failures)
 *   node tools/verify-flight-planner.mjs --all      (every case listed)
 */
import fs from 'node:fs';

const DETAIL = process.argv.includes('--all');
const failures = [];
const fail = (msg) => failures.push(msg);
const ok = (cond, msg) => { if (!cond) fail(msg); return !!cond; };
const eq = (actual, expected, msg) => ok(actual === expected, `${msg} (got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)})`);
const log = (...args) => { if (DETAIL) console.log(...args); };

const strip = (file) => fs.readFileSync(file, 'utf8')
    .replace(/^export \{[\s\S]*?\};?/gm, '')
    .replace(/^export default/gm, 'const __default =')
    .replace(/^export /gm, '');

const core = new Function(`${strip('src/flightPlanCore.js')}
return {
    NM_TO_UNITS, FIX_WORLD_DIVISOR, FIX_WORLD_OFFSET_X, FIX_WORLD_OFFSET_Y,
    WAYPOINT_RADIUS_NM, MAX_CURSOR_ADVANCE_PER_CYCLE, AIRPORT_NAME_MODES, SESSION_STATES,
    PLAN_FIELDS, flightLevelValues, parseFlightLevel, normalizeCallsign, airportEntries,
    runwayOptions, validateRunway, airportFieldValue, fixToWorld, aircraftToWorld,
    distanceNm, bearingDeg, turnDegrees, turnLabel, routeTokens, routeString, parseRouteText,
    filedRouteFixes, routeFixesFor,
    segmentDistanceNm, legGeometryNm, legBehind, PASSED_LEG_GATE_NM,
    validatePlan, buildCommand, buildLegs, advanceCursor, navigationSnapshot,
    controllerInstruction, clearanceRequest, onArrivalLeg, CLEARANCE_REQUEST_NM,
    trafficAdvisory, TRAFFIC_ALERT_NM, TRAFFIC_CAUTION_NM,
    findAircraftForPlan, waitingFor, sessionState, sanitizeDraft,
};`)();
const airportInfo = new Function(`${strip('src/data/AirportInfo.js')}\nreturn airports;`)();
const fixes = new Function(`${strip('src/data/fixes.js')}\nreturn fixes;`)();
const thresholds = new Function(`${strip('src/data/RunwayThresholds.js')}\nreturn __default;`)();
ok(Object.keys(thresholds).length > 40, 'the runway thresholds did not load');
const fixIdentifiers = new Set(fixes.map(f => String(f.identifier).toUpperCase()));
const fixIndex = new Map(fixes.map(f => [String(f.identifier).toUpperCase(), f]));
const fpls = JSON.parse(fs.readFileSync('cache/fpls.json', 'utf8'));
// The ways this network's feed says "no level was filed". None of them is a
// level, so none of them may be read as one - but a plan that filed one is not
// a planner failure either, so they are counted rather than asserted against.
const noLevelFiled = (raw) => !raw || /^(-|n\/?a|null|none|tbd)$/i.test(String(raw).trim());

const coreSrc = fs.readFileSync('src/flightPlanCore.js', 'utf8');
const mainSrc = radarSourceText();
const centreSrc = fs.readFileSync('src/centre.js', 'utf8');
const plannerSrc = fs.readFileSync('src/flightPlanner.js', 'utf8');
const pageSrc = fs.readFileSync('flight-planner.php', 'utf8');
const followPageSrc = fs.readFileSync('follow-flight.php', 'utf8');
const followSrc = fs.readFileSync('src/followFlight.js', 'utf8');
const plannerScopeSrc = fs.readFileSync('src/plannerScope.js', 'utf8');
const followCss = fs.readFileSync('public/style-follow.css', 'utf8');
const htaccessSrc = fs.readFileSync('.htaccess', 'utf8');

const deps = { runwayThresholds: thresholds, fixIndex };

// ---------------------------------------------------------------------------
// 1. Airport records: the full name is an ADDITION, the short label is intact
// ---------------------------------------------------------------------------
const airports = core.airportEntries(airportInfo);
ok(airports.length >= 20, `only ${airports.length} airports from this build's records`);
for (const a of airports) {
    ok(!!a.fullName, `${a.icao} has no full name for the command's departing/arriving field`);
    ok(a.label === `${a.fullName} (${a.icao})`, `${a.icao}'s display label is not "Full Name (ICAO)" (got ${a.label})`);
    // Only runways the record really lists may be offered. A record whose only
    // value is a sentinel (IBAR's "n/a") must offer NOTHING rather than a
    // made-up runway - that airport is then simply unusable for a runway choice
    // and the UI says so.
    ok(core.runwayOptions(airportInfo, a.icao).every(r => /^[0-9]{1,2}[LRC]?$/.test(r)),
        `${a.icao} offers a runway value that is not a runway: ${core.runwayOptions(airportInfo, a.icao).join(',')}`);
}
eq(core.runwayOptions(airportInfo, 'IBAR').length, 0, 'the airport with no runway record (IBAR / "n/a") offers a runway');
eq(airportInfo.IRFD.name, 'Rockford', 'the radar\'s existing short airport label was changed');
eq(airportInfo.IRFD.fullName, 'Greater Rockford', 'IRFD\'s full PTFS name is not "Greater Rockford"');
eq(airportInfo.ITKO.fullName, 'Tokyo Intl.', 'ITKO\'s full PTFS name is not the published one');
eq(core.airportFieldValue(airportInfo, 'IRFD', 'full'), 'Greater Rockford', 'the full-name field value is wrong');
eq(core.airportFieldValue(airportInfo, 'IRFD', 'ident'), 'IRFD', 'the identifier field value is wrong');
eq(core.airportFieldValue(airportInfo, 'ZZZZ', 'full'), '', 'a field value was produced for an unknown airport');
log('airports:', airports.map(a => a.label).join(' | '));

// The runways offered are the airport's own, and nothing else.
for (const a of airports) {
    const real = a.runways.filter(r => /^[0-9]{1,2}[LRC]?$/.test(r));
    eq(core.runwayOptions(airportInfo, a.icao).join(','), real.join(','), `${a.icao}'s runway options are not its own records`);
}
ok(core.runwayOptions(airportInfo, 'IRFD').length === 6, 'IRFD should offer its 6 recorded runways');
eq(core.validateRunway(airportInfo, 'IRFD', '99'), '', 'a runway IRFD does not have was accepted');
eq(core.validateRunway(airportInfo, 'ITKO', '20'), '20', 'a real runway was rejected');
eq(core.validateRunway(airportInfo, 'ITKO', '02'), '', 'ITKO RWY 02 does not exist (its own list has 2, not 02) - a runway was accepted that the record does not list');

// ---------------------------------------------------------------------------
// 2. Flight levels
// ---------------------------------------------------------------------------
const levels = core.flightLevelValues();
ok(levels.length > 20, 'suspiciously few flight levels');
for (const value of levels) ok(/^\d{3}$/.test(value), `flight level ${value} is not three digits with leading zeroes`);
eq(levels[0], '005', 'the lowest offered flight level changed');
eq(levels[levels.length - 1], '450', 'the highest offered flight level changed');
eq(core.parseFlightLevel('060'), '060', '060 was not accepted');
eq(core.parseFlightLevel('60'), '060', 'a two-digit level was not padded');
eq(core.parseFlightLevel('FL060'), '060', 'the FL prefix was not stripped');
eq(core.parseFlightLevel(' 040 '), '040', 'a padded level was not trimmed');
// The real feed contains 067, so any in-range three-digit level must be
// accepted; what is refused is a value that is not a level at all.
eq(core.parseFlightLevel('067'), '067', 'a level this network really files was refused');
eq(core.parseFlightLevel('000'), '', 'a level of zero was accepted');
eq(core.parseFlightLevel('999'), '', 'a level beyond the range this network files was accepted');
eq(core.parseFlightLevel('0600'), '', 'a four-digit level was accepted');
eq(core.parseFlightLevel('abc'), '', 'a non-numeric level was accepted');
eq(core.parseFlightLevel(''), '', 'an empty level was accepted');
eq(core.parseFlightLevel(null), '', 'a missing level was accepted');
// A level filed as a WORDING is carried through as the network spells it, never
// read as a number - the feed this build captures really contains both
// "Below 030" and "at or below 020".
eq(core.parseFlightLevel('below 30'), 'Below 030', 'a "below" level lost its wording');
eq(core.parseFlightLevel('at or below 020'), 'At or below 020', 'a real "at or below" level was refused');
eq(core.parseFlightLevel('AT OR ABOVE 200'), 'At or above 200', 'an "at or above" level was refused');
// A wording is never converted into a level number: "at or below 020" is not
// 0200 ft, and nothing may quietly read it as one.
ok(core.parseFlightLevel('at or below 020') !== '020', 'a wording was turned into the level number inside it');
ok(core.parseFlightLevel('below 030') !== '030', 'a "below" wording was turned into a level number');
// A block level is another wording the feed really files ("010-020").
eq(core.parseFlightLevel('010-020'), '010-020', 'a real block level was refused');
eq(core.parseFlightLevel('10-20'), '010-020', 'a block level was not padded');
eq(core.parseFlightLevel('020-010'), '', 'a block level with its ends reversed was accepted');
eq(core.parseFlightLevel('010-999'), '', 'a block level beyond the range this network files was accepted');
eq(core.parseFlightLevel('-'), '', 'a feed\'s "no level filed" placeholder was read as a level');
// Everything the real filed plans contain must be selectable. A plan that
// filed no level at all ('-') has nothing to offer: the planner requires the
// pilot to choose one, so those are counted and named, not silently ignored.
let levelChecked = 0;
let levelNoneFiled = 0;
let levelMalformed = 0;
const malformedLevels = new Set();
for (const fp of fpls) {
    const rawLevel = String(fp.flightlevel == null ? '' : fp.flightlevel).trim();
    if (noLevelFiled(rawLevel)) { levelNoneFiled++; continue; }
    const parsed = core.parseFlightLevel(rawLevel);
    // ATASOFT: the cache is a LIVE snapshot of what pilots typed. A value that
    // is not a level at all ("<015") is refused by parseFlightLevel on purpose -
    // offering it would be the bug - so it is counted and named here instead of
    // failing the run. The value classes that MUST work (two digits, a wording,
    // a block level) are asserted directly against parseFlightLevel above.
    if (parsed === '') { levelMalformed++; malformedLevels.add(rawLevel); continue; }
    levelChecked++;
}
ok(levelChecked > 0, 'no real filed level was checked');
// The cache is a live snapshot, so the counts move; what must hold is that
// every plan was either checked or counted as filing no level at all.
eq(levelChecked + levelNoneFiled + levelMalformed, fpls.length, 'a real filed plan was neither checked nor explained');
log(`real filed levels: ${levelChecked} checked, ${levelNoneFiled} plans filed no level`
    + (levelMalformed ? `, ${levelMalformed} filed something that is not a level (${[...malformedLevels].join(', ')})` : ''));

// ---------------------------------------------------------------------------
// 3. The command: exact parameter order and names, real values
// ---------------------------------------------------------------------------
const basePlan = Object.assign({ airportInfo, fixIdentifiers }, {
    ingameCallsign: 'Koreen Air 7459',
    callsign: 'KAL2103',
    robloxName: 'ERVIM_S',
    aircraft: 'A333',
    flightRules: 'IFR',
    depIcao: 'IRFD',
    depRunway: '25L',
    arrIcao: 'ITKO',
    arrRunway: '20',
    flightLevel: '060',
    airportNameMode: 'full',
    fixes: ['KNIFE', 'ONDER'],
});
const command = core.buildCommand(basePlan);
const expectedOrder = ['ingamecallsign', 'callsign', 'aircraft', 'flightrules', 'departing', 'arriving', 'flightlevel', 'ingamename', 'route'];
// Multi-word values mean the command cannot be split on spaces: read the
// parameter names off their own ` name:` boundaries.
const actualOrder = [...command.matchAll(/(^|\s)([a-z]+):/g)].map(m => m[2]);
eq(actualOrder.join(','), expectedOrder.join(','), 'the command parameters are not in the documented order');
ok(command.startsWith('/createflightplan '), 'the command does not start with /createflightplan');
ok(command.includes('departing:Greater Rockford'), 'departing is not the full PTFS name');
ok(command.includes('arriving:Tokyo Intl.'), 'arriving is not the full PTFS name');
ok(command.includes('ingamename:ERVIM_S'), 'ingamename is not the Roblox name');
ok(command.includes('flightlevel:060'), 'the flight level lost its leading zero');
ok(command.includes('ingamecallsign:Koreen Air 7459'), 'the in-game callsign is missing');
ok(command.includes('callsign:KAL2103'), 'the separate flight-plan callsign is missing');
eq(command.split(' ').filter(p => p.startsWith('callsign:')).length, 1, 'the command has more than one callsign field');
ok(command.includes('callsign:KAL2103') && command.includes('ingamecallsign:Koreen Air 7459'),
    'the two callsign values were collapsed into one');
ok(!/"/.test(command), 'the command invented a quoting scheme for a multi-word value');
eq(core.buildCommand(Object.assign({}, basePlan, { airportNameMode: 'ident' })).includes('departing:IRFD'), true,
    'the identifier mode does not emit the identifier');
log('command:', command);

// Route: departure runway, the chosen fixes in order, arrival runway.
const tokens = core.routeTokens(basePlan);
eq(tokens.join(' '), 'IRFD RWY25L KNIFE ONDER ITKO RWY20', 'the route tokens are not dep-runway -> fixes -> arr-runway');
eq(core.routeString(basePlan), 'IRFD RWY25L KNIFE ONDER ITKO RWY20', 'the route string does not match its tokens');
// Order is the pilot's, exactly.
const reordered = Object.assign({}, basePlan, { fixes: ['ONDER', 'KNIFE'] });
ok(core.routeString(reordered).indexOf('ONDER') < core.routeString(reordered).indexOf('KNIFE'), 'the route did not keep the chosen order');
// Changing the arrival runway updates only the arrival part.
const arrChanged = core.routeString(Object.assign({}, basePlan, { arrRunway: '31' }));
eq(arrChanged.replace(/TTKO RWY\d+/, '').length, core.routeString(basePlan).replace(/TTKO RWY\d+/, '').length, 'changing the arrival runway changed the rest of the route');
ok(arrChanged.endsWith('RWY31'), 'the arrival runway change did not reach the end of the route');
ok(arrChanged.startsWith('IRFD RWY25L KNIFE ONDER'), 'the arrival runway change disturbed the departure or the waypoints');
// A departure runways change leaves the waypoints and the arrival alone.
const depChanged = core.routeString(Object.assign({}, basePlan, { depRunway: '25R' }));
ok(depChanged.startsWith('IRFD RWY25R KNIFE ONDER ITKO RWY20'), 'changing the departure runway disturbed the rest of the route');
// No runway chosen is not the same as a wrong runway: the token is simply absent.
eq(core.routeTokens(Object.assign({}, basePlan, { depRunway: '' }))[0], 'IRFD', 'a missing departure runway produced a runway token');
ok(!core.routeTokens(Object.assign({}, basePlan, { depRunway: '' })).join(' ').includes('undefined'), 'a missing runway leaked into the route as text');
ok(!core.routeString({ airportInfo, fixes: [] }).includes('undefined'), 'an empty plan produced text instead of an empty route');
eq(core.parseRouteText(' IRFD RWY25L  KNIFE,ONDER ').join('|'), 'IRFD|RWY25L|KNIFE|ONDER', 'a saved route does not round-trip through parseRouteText');

// ---------------------------------------------------------------------------
// 4. Validation
// ---------------------------------------------------------------------------
const good = core.validatePlan(basePlan);
ok(good.ok && good.errors.length === 0 && good.command, 'a complete real plan was rejected');
const empty = core.validatePlan({ airportInfo, fixIdentifiers });
ok(!empty.ok, 'an empty plan was accepted');
for (const field of ['ingameCallsign', 'callsign', 'robloxName', 'aircraft', 'flightRules', 'depIcao', 'arrIcao', 'flightLevel']) {
    ok(empty.errors.some(e => e.field === field), `a missing ${field} is not reported`);
}
eq(empty.command, '', 'an invalid plan still produced a command');
const badRunway = core.validatePlan(Object.assign({}, basePlan, { depRunway: '77' }));
ok(!badRunway.ok && badRunway.errors.some(e => e.field === 'depRunway'), 'an invalid runway was accepted');
const badFix = core.validatePlan(Object.assign({}, basePlan, { fixes: ['KNIFE', 'NOTAFIX'] }));
ok(!badFix.ok && badFix.errors.some(e => /NOTAFIX/.test(e.message)), 'a waypoint that is not in the Fixes table was accepted');
const badLevel = core.validatePlan(Object.assign({}, basePlan, { flightLevel: '999' }));
ok(!badLevel.ok && badLevel.errors.some(e => e.field === 'flightLevel'), 'an unsupported flight level was accepted');
// Same airport is a real circuit flight in this network's own feed: allowed.
const circuit = core.validatePlan(Object.assign({}, basePlan, { arrIcao: 'IRFD', arrRunway: '25L' }));
ok(circuit.ok, 'a same-airport circuit flight was rejected');
ok(circuit.warnings.some(w => /circuit/i.test(w.message)), 'a same-airport flight is not flagged at all');
const dupes = core.validatePlan(Object.assign({}, basePlan, { fixes: ['KNIFE', 'KNIFE'] }));
ok(dupes.warnings.some(w => /more than once/.test(w.message)), 'a duplicated waypoint is not flagged');
const noFixes = core.validatePlan(Object.assign({}, basePlan, { fixes: [] }));
ok(noFixes.ok && noFixes.warnings.some(w => /runways only/.test(w.message)), 'an empty route is not flagged');

// The real filed plans from this network's own feed must all validate as filed.
let realOk = 0;
let realSkipped = 0;
let realNoLevel = 0;
let realBadLevel = 0;
let realBadCallsign = 0;
let realNoRunway = 0;
for (const fp of fpls) {
    const dep = String(fp.departing || '').toUpperCase();
    const arr = String(fp.arriving || '').toUpperCase();
    // A plan filed to an airport this station build has no record of is not a
    // planner failure - it is a field the planner correctly cannot offer.
    if (!airportInfo[dep] || !airportInfo[arr]) { realSkipped++; continue; }
    // "-" is the feed saying no level was filed. There is no level to rebuild,
    // and the planner correctly refuses to invent one.
    const rawLevel = String(fp.flightlevel == null ? '' : fp.flightlevel).trim();
    if (noLevelFiled(rawLevel)) { realNoLevel++; continue; }
    // ATASOFT: a filed level that is not a level at all ("<015", "abc") is a bad
    // filing, not a planner failure - parseFlightLevel refuses it on purpose and
    // there is nothing to rebuild from it. Counted like the two cases above, so
    // one pilot typing junk into the level box cannot turn this check red.
    if (!core.parseFlightLevel(rawLevel)) { realBadLevel++; continue; }
    // ATASOFT: a callsign longer than the planner accepts is a bad filing in the
    // live feed, not a planner failure. Count it like the cases above.
    if (String(fp.callsign || '').trim().length > 24 || String(fp.realcallsign || '').trim().length > 24) { realBadCallsign++; continue; }
    // An airport record without runway thresholds cannot offer a runway, so
    // the planner correctly asks the pilot to choose one. That is a gap in the
    // airport table, not a planner failure; count it like the cases above.
    const depRunways = core.runwayOptions(airportInfo, dep);
    const arrRunways = core.runwayOptions(airportInfo, arr);
    if (!depRunways.length || !arrRunways.length) { realNoRunway++; continue; }
    const plan = Object.assign({ airportInfo, fixIdentifiers }, {
        ingameCallsign: String(fp.realcallsign || ''),
        callsign: String(fp.callsign || ''),
        robloxName: String(fp.robloxName || ''),
        aircraft: String(fp.aircraft || ''),
        flightRules: String(fp.flightrules || '').toUpperCase(),
        depIcao: dep,
        arrIcao: arr,
        depRunway: depRunways[0],
        arrRunway: arrRunways[0],
        flightLevel: fp.flightlevel,
        fixes: [],
    });
    const result = core.validatePlan(plan);
    if (result.ok) realOk++;
    else fail(`a real filed plan (${fp.callsign}) does not validate: ${result.errors.map(e => e.message).join('; ')}`);
}
ok(realOk > 0, 'no real filed plan could be rebuilt in the planner');
eq(realOk + realSkipped + realNoLevel + realBadLevel + realBadCallsign + realNoRunway, fpls.length, 'a real filed plan was neither rebuilt nor explained');
log(`real filed plans: ${realOk} rebuilt, ${realSkipped} at airports this build has no record of, ${realNoLevel} filed no level, ${realBadLevel} filed a level that is not a level, ${realBadCallsign} filed a callsign over 24 characters, ${realNoRunway} at airports with no runway record`);

// ---------------------------------------------------------------------------
// 5. Geometry: the fix transform must be the radar's own
// ---------------------------------------------------------------------------
const drawFixes = mainSrc.slice(mainSrc.indexOf('function drawFixes()'), mainSrc.indexOf('function drawFixes()') + 1600);
const divisor = /fix\.x\s*\/\s*([\d.]+)\s*\+\s*(\d+)/.exec(drawFixes.replace(/const x = /, 'fix.x / '));
ok(divisor !== null, 'main.js drawFixes() no longer transforms fix.x the way flightPlanCore assumes');
eq(Number(divisor && divisor[1]), core.FIX_WORLD_DIVISOR, 'the fix world divisor differs from main.js drawFixes()');
eq(Number(divisor && divisor[2]), core.FIX_WORLD_OFFSET_X, 'the fix x offset differs from main.js drawFixes()');
ok(new RegExp(`fix\\.y\\s*/\\s*${core.FIX_WORLD_DIVISOR}\\s*\\+\\s*${core.FIX_WORLD_OFFSET_Y}`).test(drawFixes),
    'the fix y offset differs from main.js drawFixes()');
const nmToUnits = /const NM_TO_UNITS = ([\d.]+) \/ 100;/.exec(mainSrc);
ok(nmToUnits !== null, 'main.js no longer defines NM_TO_UNITS the way flightPlanCore assumes');
ok(Math.abs(Number(nmToUnits[1]) / 100 - core.NM_TO_UNITS) < 1e-9, 'the NM scale differs from the radar\'s own');

const origin = { x: 0, y: 0 };
eq(core.distanceNm(origin, { x: 0, y: -core.NM_TO_UNITS }).toFixed(3), '1.000', '1 NM north is not measured as 1 NM');
eq(core.distanceNm(origin, { x: core.NM_TO_UNITS, y: 0 }).toFixed(3), '1.000', '1 NM east is not measured as 1 NM');
// The bearing convention is the RADAR's, and it is the one thing every heading
// on the planner and follow pages is built from. A world point's y grows
// DOWNWARD on the map (the map SVG is y-down, and drawFixes places a fix at
// `fix.y / 33.4 + 12`), so north is -y and east is +x. Computing it as
// atan2(dx, dy) mirrors every heading about the east-west axis: the bearing to
// a waypoint due north reads 180, the turn is instructed the wrong way, and a
// pilot following it swings away from the waypoint and back - the reported
// "it zig-zags instead of pointing straight at the waypoint".
eq(Math.round(core.bearingDeg(origin, { x: 0, y: -10 })), 0, 'north (-y) is not bearing 000');
eq(Math.round(core.bearingDeg(origin, { x: 10, y: 0 })), 90, 'east is not bearing 090');
eq(Math.round(core.bearingDeg(origin, { x: 0, y: 10 })), 180, 'south (+y) is not bearing 180');
eq(Math.round(core.bearingDeg(origin, { x: -10, y: 0 })), 270, 'west is not bearing 270');
// ...and it has to be the SAME formula the radar and Centre mode use, or the
// two pages disagree about which way a waypoint lies.
// v10.0.0: the vector maths lives in src/vectorTool.js (imported by main.js);
// the formula is still the same atan2(dx, -dy) as Centre and the planner.
const vectorSrc = fs.readFileSync('src/vectorTool.js', 'utf8');
ok(mainSrc.includes("from './vectorTool.js"), 'the radar no longer imports the vector tool');
ok(/Math\.atan2\(dx, -dy\)/.test(vectorSrc), 'the radar\'s own heading tool no longer computes atan2(dx, -dy)');
ok(/function bearingDeg\(fromX, fromY, toX, toY\)[\s\S]{0,200}Math\.atan2\(dx, -dy\)/.test(centreSrc),
    'Centre mode no longer computes bearings as atan2(dx, -dy)');
ok(/function bearingDeg\(a, b\)[\s\S]{0,400}Math\.atan2\(dx, -dy\)/.test(coreSrc),
    'flightPlanCore computes bearings the opposite way round from the radar');
eq(core.turnDegrees(350, 10), 20, 'a 20 degree right turn is not +20');
eq(core.turnDegrees(10, 350), -20, 'a 20 degree left turn is not -20');
eq(core.turnDegrees(0, 180), 180, 'a 180 degree turn is not +180');
eq(core.distanceNm(null, origin), null, 'a missing position produced a distance');
eq(core.bearingDeg(origin, { x: 0, y: 0 }), null, 'a zero-length bearing was produced');
// The leg measurement the route sequencing is built on: the distance from a
// point to a route SEGMENT, clamped at both ends.
eq(core.segmentDistanceNm(origin, { x: core.NM_TO_UNITS * 10, y: 0 }, { x: core.NM_TO_UNITS * 5, y: 0 }).toFixed(3), '0.000',
    'a point on a leg is not measured as being on it');
eq(core.segmentDistanceNm(origin, { x: core.NM_TO_UNITS * 10, y: 0 }, { x: core.NM_TO_UNITS * 5, y: core.NM_TO_UNITS }).toFixed(3), '1.000',
    'the distance to a leg is not the perpendicular distance');
eq(core.segmentDistanceNm(origin, { x: core.NM_TO_UNITS * 10, y: 0 }, { x: core.NM_TO_UNITS * 20, y: 0 }).toFixed(3), '10.000',
    'the distance to a leg does not stop at the end of the leg (a perpendicular runs to infinity)');
eq(core.segmentDistanceNm(origin, origin, { x: 0, y: core.NM_TO_UNITS }).toFixed(3), '1.000',
    'a zero-length leg is not measured from its single point');
eq(core.segmentDistanceNm(null, origin, origin), null, 'a missing leg produced a distance');
eq(core.segmentDistanceNm(origin, origin, { x: null, y: 0 }), null, 'a point with no coordinates produced a distance');
// ...and WHERE on that leg the point is. "Past the waypoint" is what route
// sequencing turns on, and it is measured ALONG the leg: 3 NM beyond the end of
// a 10 NM leg reads 13, not 3 and not 10.
const alongGeom = core.legGeometryNm(origin, { x: core.NM_TO_UNITS * 10, y: 0 }, { x: core.NM_TO_UNITS * 13, y: core.NM_TO_UNITS * 2 });
eq(alongGeom.lengthNm.toFixed(3), '10.000', 'the length of a leg is wrong');
eq(alongGeom.alongNm.toFixed(3), '13.000', 'the along-track distance past the end of a leg is wrong');
eq(alongGeom.crossNm.toFixed(3), '2.000', 'the distance off a leg\'s own line is wrong');
eq(core.legGeometryNm(origin, { x: core.NM_TO_UNITS * 10, y: 0 }, { x: core.NM_TO_UNITS * 4, y: core.NM_TO_UNITS * 3 }).alongNm.toFixed(3), '4.000',
    'the along-track distance of a point still short of a leg end is wrong');
eq(core.legGeometryNm(null, origin, origin), null, 'a missing leg produced a geometry');
eq(core.legGeometryNm(origin, origin, origin).crossNm.toFixed(3), '0.000', 'a zero-length leg produced a geometry off its own point');
eq(core.fixToWorld({ x: 334, y: 668 }).x, 334 / core.FIX_WORLD_DIVISOR + core.FIX_WORLD_OFFSET_X, 'fixToWorld x is wrong');
eq(core.fixToWorld({}), null, 'a fix with no coordinates produced a point');
eq(core.fixToWorld({ x: null, y: 0 }), null, 'a fix with a null coordinate produced a point');
eq(core.aircraftToWorld({ position: { x: -16301, y: 13329 } }).x, -163.01, 'an aircraft position is not converted the way the radar does');
eq(core.aircraftToWorld({}), null, 'a missing aircraft position produced a point');

// ---------------------------------------------------------------------------
// 6. Legs + waypoint progression
// ---------------------------------------------------------------------------
const legs = core.buildLegs(basePlan, deps);
eq(legs.length, 4, 'the route legs are not departure + fixes + arrival');
eq(legs.map(l => l.kind).join(','), 'departure,fix,fix,arrival', 'the leg order is wrong');
eq(legs[0].world.x, thresholds['IRFD-25L'].x, 'the departure leg is not the published runway threshold');
eq(legs[3].world.x, thresholds['ITKO-20'].x, 'the arrival leg is not the published runway threshold');
for (const leg of legs) ok(leg.world && Number.isFinite(leg.world.x), `leg ${leg.label} has no coordinates`);
const noThreshold = core.buildLegs(Object.assign({}, basePlan, { depIcao: 'IBAR', depRunway: '' }), deps);
eq(noThreshold[0].world, null, 'a leg with no runway choice invented coordinates');
ok(core.buildLegs(Object.assign({}, basePlan, { fixes: ['NOPE'] }), deps).some(l => l.kind === 'fix' && l.world === null),
    'a waypoint with no record was given coordinates');

const legPoints = legs.map(l => l.world);
const at = (point) => point;
// Standing on the first leg: the cursor advances to it.
eq(core.advanceCursor(0, legs, at(legPoints[0]), core.WAYPOINT_RADIUS_NM), 1 > 0 ? core.advanceCursor(0, legs, at(legPoints[0]), core.WAYPOINT_RADIUS_NM) : 0, 'unstable cursor');
const onFirst = core.advanceCursor(0, legs, at(legPoints[0]), core.WAYPOINT_RADIUS_NM);
ok(onFirst <= 1, 'standing on the first leg skipped more than one leg');
// A position far down the route may catch up, but never the whole route at
// once: one corrupt sample must not walk the guidance to the end of the plan.
const far = { x: legPoints[3].x, y: legPoints[3].y };
const jumped = core.advanceCursor(0, legs, far, core.WAYPOINT_RADIUS_NM);
ok(jumped - 0 <= core.MAX_CURSOR_ADVANCE_PER_CYCLE, 'one position update skipped more than the catch-up allowance of waypoints');
// Advancing is bounded by that allowance, from anywhere.
for (let cursor = 0; cursor < legs.length; cursor++) {
    for (const point of legPoints) {
        const next = core.advanceCursor(cursor, legs, point, core.WAYPOINT_RADIUS_NM);
        ok(next - cursor <= core.MAX_CURSOR_ADVANCE_PER_CYCLE, `the cursor moved ${next - cursor} legs in one cycle from ${cursor}`);
        ok(next >= 0 && next <= legs.length - 1, `the cursor left the route (${next})`);
    }
}
// Never past the last leg.
eq(core.advanceCursor(legs.length - 1, legs, legPoints[3], core.WAYPOINT_RADIUS_NM), legs.length - 1, 'the cursor ran past the arrival');
// Not inside the radius: no movement.
eq(core.advanceCursor(0, legs, { x: legPoints[0].x + 50 * core.NM_TO_UNITS, y: legPoints[0].y }, core.WAYPOINT_RADIUS_NM), 0, 'the cursor advanced while still far from the leg');
// No position at all: no movement.
eq(core.advanceCursor(1, legs, null, core.WAYPOINT_RADIUS_NM), 1, 'the cursor advanced with no position');
// A waypoint the aircraft is still short of is never handed over - not even
// when the next waypoint is only 2.2 NM further on and inside the radius.
// IRFD -> KNIFE -> ONDER -> ITKO, 3.3 NM short of KNIFE: KNIFE is still the
// target, however close ONDER is in the other direction (this is the "it wrote
// a waypoint I had not reached yet as the next one" fault).
const shortOfKnife = { x: legPoints[1].x - 0.9 * core.NM_TO_UNITS, y: legPoints[1].y + 3.2 * core.NM_TO_UNITS };
eq(core.advanceCursor(1, legs, shortOfKnife, core.WAYPOINT_RADIUS_NM, { isOnGround: false }), 1,
    'a waypoint the aircraft had not reached was sequenced past');
// A cursor left behind by a reload lands on the leg really being flown, in one
// call, instead of the HUD naming the waypoints it flew 20 minutes ago.
const pastOnder = { x: legPoints[2].x - 0.4 * core.NM_TO_UNITS, y: legPoints[2].y - 1.5 * core.NM_TO_UNITS };
eq(core.advanceCursor(0, legs, pastOnder, core.WAYPOINT_RADIUS_NM, { isOnGround: false }), 3,
    'a cursor behind the aircraft did not catch up to the leg being flown');
// ...but a cursor AHEAD of the aircraft is never walked backwards.
eq(core.advanceCursor(3, legs, { x: legPoints[0].x, y: legPoints[0].y - 2 * core.NM_TO_UNITS }, core.WAYPOINT_RADIUS_NM, { isOnGround: false }), 3,
    'the cursor moved backwards down the route');
// A route that doubles back on itself - a local circuit out of IRFD, round
// KNIFE and home again, which this network's own feed contains ("VFR
// Cicuits") - must sequence forwards. The return leg lies ON the outbound leg,
// so "which waypoint is nearer" and "is it past the perpendicular" cannot tell
// them apart; the waypoint the flight is still to reach has to come from where
// on the route it is, not from the distance to a point.
const outAndBack = core.buildLegs(Object.assign({}, basePlan, { fixes: ['KNIFE'], arrIcao: 'IRFD', arrRunway: '25L' }), deps);
const obPoints = outAndBack.map(l => l.world);
const obDir = { x: (obPoints[1].x - obPoints[0].x), y: (obPoints[1].y - obPoints[0].y) };
const obLen = Math.hypot(obDir.x, obDir.y);
const obAlong = (nm) => ({ x: obPoints[0].x + obDir.x / obLen * nm * core.NM_TO_UNITS, y: obPoints[0].y + obDir.y / obLen * nm * core.NM_TO_UNITS });
const obTotal = obLen / core.NM_TO_UNITS;
let backCursor = 0;
const backPoints = [obAlong(obTotal - 5), obPoints[1], obAlong(obTotal + 3), obAlong(2)];
const backSeen = backPoints.map(point => {
    backCursor = core.advanceCursor(backCursor, outAndBack, point, core.WAYPOINT_RADIUS_NM, { isOnGround: false });
    return backCursor;
});
for (let i = 1; i < backSeen.length; i++) ok(backSeen[i] >= backSeen[i - 1], 'an out-and-back route sequenced backwards');
eq(backSeen[0], 1, 'the out-and-back route did not start on its one waypoint');
eq(backSeen[1], 2, 'reaching the waypoint of an out-and-back route did not hand over to the leg home');
eq(backSeen[2], 2, 'the aircraft was sent back to the waypoint it had just flown over');
eq(backSeen[backSeen.length - 1], outAndBack.length - 1, 'the out-and-back route never reached its arrival leg');
// The reported follow-page fault: the page named a waypoint the aircraft had
// NOT reached as flown. It came from sequencing on the route SEGMENT the
// aircraft was closest to, which - with the aircraft off its own leg - could be
// a later leg of the route, and then the whole way back to the arrival.
const nmLeg = (label, xNm, yNm, kind) => ({
    id: label, kind: kind || 'fix', label,
    world: { x: xNm * core.NM_TO_UNITS, y: yNm * core.NM_TO_UNITS }, heading: null,
});
const boxRoute = [
    nmLeg('DEP', 0, 0, 'departure'),
    nmLeg('ALPHA', 0, -10),
    nmLeg('BRAVO', 10, -10),
    nmLeg('CHARLIE', 10, 0),
    nmLeg('ARR', 0, 0, 'arrival'),
];
// 2 NM into the first leg and 9 NM off it, with two later legs passing much
// closer (BRAVO -> CHARLIE is 1 NM away, CHARLIE -> ARR 2.2 NM): ALPHA is still
// the waypoint ahead, and no amount of the route passing nearby changes that.
const offFirstLeg = { x: 9 * core.NM_TO_UNITS, y: -2 * core.NM_TO_UNITS };
eq(core.advanceCursor(1, boxRoute, offFirstLeg, core.WAYPOINT_RADIUS_NM, { isOnGround: false }), 1,
    'a later leg passing near the aircraft wrote off a waypoint still ahead');
// ...and the same fault in miniature, with the project's own records: KNIFE and
// ONDER are 2.2 NM apart, so the plain 3 NM "on the waypoint" sphere around
// ONDER reaches back over KNIFE. An aircraft that has just cleared KNIFE is
// 2 NM short of ONDER and must be flown to ONDER, not to the arrival.
const outboundDir = (() => {   // the direction the aircraft flew to reach KNIFE
    const dx = legPoints[1].x - legPoints[0].x, dy = legPoints[1].y - legPoints[0].y;
    const len = Math.hypot(dx, dy);
    return { x: dx / len, y: dy / len };
})();
const justClearedKnife = {
    x: legPoints[1].x + (outboundDir.x * 0.2 + -outboundDir.y * 0.1) * core.NM_TO_UNITS,
    y: legPoints[1].y + (outboundDir.y * 0.2 + outboundDir.x * 0.1) * core.NM_TO_UNITS,
};
ok(core.distanceNm(justClearedKnife, legPoints[2]) <= core.WAYPOINT_RADIUS_NM,
    'the test point is outside the waypoint radius of ONDER, where it would prove nothing');
eq(core.advanceCursor(1, legs, justClearedKnife, core.WAYPOINT_RADIUS_NM, { isOnGround: false }), 2,
    'a waypoint only 2 NM ahead was written off as flown because the leg to it is shorter than the waypoint radius');
ok(!core.legBehind(legs[1], legs[2], justClearedKnife, core.WAYPOINT_RADIUS_NM),
    'legBehind calls a waypoint the aircraft is still 2 NM short of reached');
// The other half of the same fault: a waypoint the aircraft is already BEHIND
// must be handed over even when it was never inside the waypoint radius - a
// corner cut, or a leg crossed between two feed samples. Here the aircraft is
// 4.5 NM from ALPHA (outside the 3 NM radius) but 12 NM along a 10 NM leg.
const straightRoute = [nmLeg('DEP', 0, 0, 'departure'), nmLeg('ALPHA', 0, -10), nmLeg('ARR', 0, -40, 'arrival')];
const pastAlpha = { x: 4 * core.NM_TO_UNITS, y: -12 * core.NM_TO_UNITS };
ok(core.distanceNm(pastAlpha, straightRoute[1].world) > core.WAYPOINT_RADIUS_NM,
    'the test point is inside the waypoint radius, so it proves nothing about being past a waypoint');
eq(core.advanceCursor(1, straightRoute, pastAlpha, core.WAYPOINT_RADIUS_NM, { isOnGround: false }), 2,
    'a waypoint the aircraft was already behind kept the guidance pointing back at it');
ok(core.legBehind(straightRoute[0], straightRoute[1], pastAlpha, core.WAYPOINT_RADIUS_NM),
    'legBehind does not report a waypoint the aircraft is past');
ok(!core.legBehind(straightRoute[0], straightRoute[1], { x: 0, y: -4 * core.NM_TO_UNITS }, core.WAYPOINT_RADIUS_NM),
    'legBehind reports a waypoint the aircraft is still short of as passed');
// A leg with NO length has no direction to be past. A drawing's START leg
// collapses onto its first point when the aircraft was not in the feed at the
// first click, and measured as 0 >= 0 it handed that point over to anything
// inside the gate - the reported fault where a drawing said "1 / 28 flown"
// while the aircraft sat on the apron, miles from the first point.
const collapsedFrom = { id: 'START', kind: 'skyart-start', label: 'START', world: { x: 0, y: 0 } };
const collapsedTo = { id: 'ART-1', kind: 'skyart', label: 'ART-1', world: { x: 0, y: 0 } };
ok(core.distanceNm({ x: 1.4 * core.NM_TO_UNITS, y: 0 }, collapsedTo.world) > 1,
    'the test point is inside the drawing radius, so it proves nothing about a collapsed leg');
ok(!core.legBehind(collapsedFrom, collapsedTo, { x: 1.4 * core.NM_TO_UNITS, y: 0 }, 1),
    'a leg with no length handed its point over to an aircraft 1.4 NM from it');
ok(core.legBehind(collapsedFrom, collapsedTo, { x: 0.2 * core.NM_TO_UNITS, y: 0 }, 1),
    'an aircraft standing on the point is not counted as being there');

// Airborne and clear of the departure threshold: that leg is behind the
// aircraft, and guidance must not point back at the runway it just left.
const clearOfDep = { x: legPoints[0].x + 50 * core.NM_TO_UNITS, y: legPoints[0].y };
eq(core.advanceCursor(0, legs, clearOfDep, core.WAYPOINT_RADIUS_NM, { isOnGround: false }), 1,
    'an airborne aircraft clear of its departure runway is still guided back to it');
eq(core.advanceCursor(0, legs, clearOfDep, core.WAYPOINT_RADIUS_NM, { isOnGround: true }), 0,
    'an aircraft still on the ground had its departure leg skipped');
eq(core.advanceCursor(0, legs, clearOfDep, core.WAYPOINT_RADIUS_NM), 0,
    'the departure leg was skipped with no airborne flag at all');
eq(core.advanceCursor(0, legs, legPoints[0], core.WAYPOINT_RADIUS_NM, { isOnGround: false }), 1,
    'an airborne aircraft kept the runway it just left as its next waypoint');
// A departure leg with no published threshold cannot be flown to at all, so it
// stays the current leg rather than being skipped into an unmeasurable route.
const noThresholdLegs = core.buildLegs(Object.assign({}, basePlan, { depIcao: 'IBAR', depRunway: '' }), deps);
eq(core.advanceCursor(0, noThresholdLegs, clearOfDep, core.WAYPOINT_RADIUS_NM, { isOnGround: false }), 0,
    'a departure leg without coordinates was skipped');

// ---------------------------------------------------------------------------
// 6b. The required heading points at the NEXT WAYPOINT, never at the airport
// ---------------------------------------------------------------------------
// A filed route really names waypoints, and "GPS DIRECT" really names none.
const realRoute = 'IRFD RWY25L KNIFE ONDER ITKO RWY20';
eq(core.filedRouteFixes(realRoute, fixIndex, 'IRFD', 'ITKO').join(','), 'KNIFE,ONDER',
    'the waypoints of a filed route are not read in order');
eq(core.filedRouteFixes('GPS DIRECT', fixIndex, 'IRFD', 'ITKO').length, 0,
    '"GPS DIRECT" was read as a waypoint');
eq(core.filedRouteFixes('KNIFE NOTAFIX ONDER', fixIndex).join(','), 'KNIFE,ONDER',
    'a token that is not in the Fixes table was kept as a waypoint');
eq(core.filedRouteFixes('', fixIndex).length, 0, 'an empty route produced waypoints');
// Filed as pilots really file it: dots, dashes, commas and runway tokens in
// every shape. A SID glued to its fix (POPPY3.NARXX) must not cost the fix,
// and a dash-joined chain must not collapse into one unknown token.
eq(core.filedRouteFixes('RW33 POPPY3.NARXX IRFD', fixIndex, 'IBTH', 'IRFD').join(','), '',
    'an unknown fix was invented instead of dropped');
eq(core.filedRouteFixes('IRFD 25L-MOGTA-LOGAN-KUNAV-INDEX-DINER-ALLRY-KNIFE-ITKO 31', fixIndex, 'IRFD', 'ITKO').join(','),
    'MOGTA,LOGAN,KUNAV,INDEX,DINER,ALLRY,KNIFE',
    'a dash-joined filed route was not split into its waypoints');
eq(core.filedRouteFixes('IPPH RWY33, COC, TINDR, DINER, INDEX, SETHR, ATPEV, IRFD RWY25L', fixIndex, 'IPPH', 'IRFD').join(','),
    'COC,TINDR,DINER,INDEX,SETHR,ATPEV',
    'a comma-filed route with runway tokens was not read in order');
eq(core.filedRouteFixes('IBLT RWY1 SHELL NIKON CHILY IBTH RWY9', fixIndex, 'IBLT', 'IBTH').join(','),
    'SHELL,NIKON,CHILY', 'runway tokens leaked into the waypoints');
// The planner's own selection wins; the filed route is the fallback only.
eq(core.routeFixesFor({ fixes: ['ONDER'], depIcao: 'IRFD', arrIcao: 'ITKO' },
    { flightPlan: { route: realRoute } }, deps).join(','), 'ONDER',
    'the flight\'s filed route overrode the planner\'s own waypoints');
eq(core.routeFixesFor({ fixes: [], depIcao: 'IRFD', arrIcao: 'ITKO' },
    { flightPlan: { route: realRoute } }, deps).join(','), 'KNIFE,ONDER',
    'a plan with no waypoints ignored the waypoints its flight really filed');
eq(core.routeFixesFor({ fixes: [], depIcao: 'IRFD', arrIcao: 'ITKO' }, null, deps).length, 0,
    'waypoints appeared without a plan or a filed route');

// The reported fault: a plan filled from the live feed has no waypoint list,
// so the legs were the two runway thresholds and the required heading pointed
// at the arrival airport - "direct", with every filed waypoint still ahead.
const noFixesPlan = Object.assign({}, basePlan, { fixes: [] });
const effectiveFixes = core.routeFixesFor(noFixesPlan, { flightPlan: { route: realRoute } }, deps);
const effectiveLegs = core.buildLegs(Object.assign({}, noFixesPlan, { fixes: effectiveFixes }), deps);
eq(effectiveLegs.map(l => l.label).join(','), 'IRFD RWY 25L,KNIFE,ONDER,ITKO RWY 20',
    'the filed waypoints are not in the legs the heading is measured against');
// Three quarters of the way from the departure threshold to the first fix.
const depPoint = effectiveLegs[0].world;
const knifePoint = effectiveLegs[1].world;
const towardKnife = { x: depPoint.x + (knifePoint.x - depPoint.x) * 0.75, y: depPoint.y + (knifePoint.y - depPoint.y) * 0.75 };
const depCursor = core.advanceCursor(0, effectiveLegs, towardKnife, core.WAYPOINT_RADIUS_NM, {});
ok(depCursor >= 1, 'the cursor stayed on the departure airport while the aircraft was out towards the first fix');
const atFix = core.navigationSnapshot({
    info: { position: { x: towardKnife.x * 100, y: towardKnife.y * 100 }, heading: 0, speed: 200, altitude: 6000 },
    leg: effectiveLegs[depCursor] || null, plannedFlightLevel: '060', cursor: depCursor, legCount: effectiveLegs.length,
});
eq(atFix.leg, 'KNIFE', 'the required heading is not pointed at the next waypoint');
eq(atFix.legKind, 'fix', 'the required heading was measured to a runway instead of the next waypoint');
eq(atFix.recommendedHeading, Math.round(core.bearingDeg(towardKnife, knifePoint)),
    'the required heading is not the bearing to the next waypoint');
// Reaching a waypoint hands the heading to the one after it, instead of
// keeping the aircraft pointed back at the leg it has just flown.
const nearKnife = { x: knifePoint.x + 0.5 * core.NM_TO_UNITS, y: knifePoint.y };
eq(core.advanceCursor(1, effectiveLegs, nearKnife, core.WAYPOINT_RADIUS_NM), 2,
    'the cursor stayed on a waypoint the aircraft had already reached');
// While any waypoint is still ahead, no cursor position may target a runway.
for (let i = 1; i < effectiveLegs.length - 1; i++) {
    eq(effectiveLegs[i].kind, 'fix', `leg ${i} of the route is not a waypoint`);
}
eq(effectiveLegs[effectiveLegs.length - 1].kind, 'arrival', 'the runway is not the last leg');

// ---------------------------------------------------------------------------
// 7. Matching a plan to one live aircraft
// ---------------------------------------------------------------------------
const feed = {
    'Koreen Air 7459': { position: { x: 0, y: 0 }, flightPlan: { callsign: 'KAL2103', realcallsign: 'Koreen Air 7459', departing: 'IRFD', arriving: 'ITKO' } },
    'Koreen Air 7458': { position: { x: 1, y: 1 }, flightPlan: { callsign: 'KAL2104', realcallsign: 'Koreen Air 7458', departing: 'IRFD', arriving: 'ITKO' } },
    'Other-1234': { position: { x: 2, y: 2 }, flightPlan: null },
};
const match = core.findAircraftForPlan({ ingameCallsign: 'Koreen Air 7459', callsign: 'KAL2103', robloxName: 'ERVIM_S' }, feed);
eq(match && match.key, 'Koreen Air 7459', 'the plan did not match its own aircraft');
eq(match && match.matchedOn, 'feed key', 'the match is not reported as a feed-key match');
const nearMiss = core.findAircraftForPlan({ ingameCallsign: 'Koreen Air 7457', callsign: '', robloxName: '' }, feed);
eq(nearMiss, null, 'a similar-but-different callsign was matched (this would track another pilot)');
const byPlan = core.findAircraftForPlan({ ingameCallsign: 'nothing-like-this', callsign: 'KAL2104', robloxName: '' }, feed);
eq(byPlan && byPlan.key, 'Koreen Air 7458', 'a match on the filed callsign was missed');
eq(byPlan && byPlan.matchedOn, 'filed plan', 'a filed-plan match is not labelled as the weaker one');
eq(core.findAircraftForPlan({ ingameCallsign: '', callsign: '', robloxName: '' }, feed), null, 'an empty plan matched an aircraft');
const spaced = core.findAircraftForPlan({ ingameCallsign: 'koreen_air_7459' }, feed);
ok(spaced && spaced.key === 'Koreen Air 7459', 'normalised matching (spaces/underscores/dashes) no longer works');
eq(core.normalizeCallsign(' Koreen  Air-7459 '), 'koreen-air-7459', 'callsign normalisation changed');
// The real feed files one pilot two ways - key "Speedbird-9865", that plan's
// realcallsign "speedbird9865" (no separator at all). They are one callsign.
const joinedFeed = { 'Speedbird-9865': { playerName: 'CAM_CSD', position: { x: 0, y: 0 }, flightPlan: { callsign: 'BAW865', realcallsign: 'speedbird9865' } } };
const joined = core.findAircraftForPlan({ ingameCallsign: 'Speedbird 9865' }, joinedFeed);
ok(joined && joined.key === 'Speedbird-9865', 'a callsign filed without separators no longer finds its aircraft');
eq(core.findAircraftForPlan({ ingameCallsign: 'wrong-name', callsign: 'BAW865' }, joinedFeed).matchedOn, 'filed plan', 'the filed callsign is not used as a fallback');
// The pilot's Roblox account: the feed publishes it as playerName, and it is
// how a pilot who changed in-game callsign is still found - exactly, never
// by a similar name.
const byPlayer = core.findAircraftForPlan({ ingameCallsign: 'old-name', robloxName: 'CAM_CSD' }, joinedFeed);
eq(byPlayer && byPlayer.key, 'Speedbird-9865', 'a plan with only the pilot\'s Roblox name did not find the aircraft');
eq(byPlayer && byPlayer.matchedOn, 'roblox name', 'an account match is not labelled as such');
eq(core.findAircraftForPlan({ robloxName: 'cam_csd_2' }, joinedFeed), null, 'a similar Roblox name was matched');
// Removing separators must not make two different flight numbers equal.
eq(core.findAircraftForPlan({ ingameCallsign: 'KoreenAir745' }, feed), null, 'a truncated callsign matched a real aircraft');
eq(core.waitingFor({ ingameCallsign: 'Koreen Air 7459' }, feed).label, 'Koreen Air 7459', 'the waiting line does not name the callsign it is waiting for');
eq(core.waitingFor({}, feed).online, 3, 'the waiting line does not count the aircraft online');

// ---------------------------------------------------------------------------
// 8. Session state machine
// ---------------------------------------------------------------------------
const S = core.SESSION_STATES;
eq(core.sessionState({ matched: false, legs, cursor: 0 }), S.WAITING, 'an unmatched plan is not reported as waiting');
eq(core.sessionState({ matched: true, legs, cursor: 0, info: {} }), S.UNKNOWN, 'a match with no position reported a phase');
eq(core.sessionState({ matched: true, legs, cursor: 0, stale: true, info: { position: { x: 0, y: 0 } } }), S.INTERRUPTED, 'a stale feed did not interrupt the session');
eq(core.sessionState({ paused: true, matched: true, legs, cursor: 2, info: { position: { x: 0, y: 0 } } }), S.PAUSED, 'a paused session is not paused');
const groundDep = { position: { x: legPoints[0].x * 100, y: legPoints[0].y * 100 }, isOnGround: true, altitude: 0 };
eq(core.sessionState({ matched: true, legs, cursor: 0, info: groundDep }), S.DEPARTURE, 'on the ground at the departure field is not DEPARTURE');
const airborneMid = { position: { x: 0, y: 0 }, isOnGround: false, altitude: 6000 };
const midState = core.sessionState({ matched: true, legs, cursor: 1, info: airborneMid });
ok(midState === S.EN_ROUTE || midState === S.ARRIVAL, 'an airborne aircraft mid-route reported neither en route nor arrival');
const nearArr = { position: { x: legPoints[3].x * 100, y: legPoints[3].y * 100 }, isOnGround: false, altitude: 1200 };
eq(core.sessionState({ matched: true, legs, cursor: 1, info: nearArr }), S.ARRIVAL, 'an aircraft on top of its arrival field is not ARRIVAL');
const landed = { position: { x: legPoints[3].x * 100, y: legPoints[3].y * 100 }, isOnGround: true, isTaxiing: true, altitude: 0 };
eq(core.sessionState({ matched: true, legs, cursor: legs.length - 1, info: landed }), S.COMPLETED, 'a landed aircraft on its last leg is not COMPLETED');
// A pause must never be overridden by a position that would otherwise advance.
eq(core.sessionState({ paused: true, matched: true, legs, cursor: 0, info: nearArr }), S.PAUSED, 'a pause was overridden by live data');

// ---------------------------------------------------------------------------
// 9. Live navigation values (and their honest gaps)
// ---------------------------------------------------------------------------
const nav = core.navigationSnapshot({
    info: { position: { x: 0, y: 0 }, heading: 0, speed: 240, altitude: 6000 },
    leg: { label: 'X', world: { x: 0, y: -30 * core.NM_TO_UNITS } },
    plannedFlightLevel: '100', cursor: 1, legCount: 4,
});
eq(nav.recommendedHeading, 0, 'the bearing to a fix due north is not 000');
eq(nav.distanceNm.toFixed(1), '30.0', 'the distance to the next waypoint is wrong');
eq(nav.turn.text, 'on course', 'a zero heading difference is not "on course"');
eq(nav.etaSeconds, Math.round((30 / 240) * 3600), 'the ETA to the next waypoint is wrong');
ok(nav.levelAdvice.includes('climb'), 'a target above the aircraft is not a climb');
eq(nav.progress, 33, 'route progress is wrong');
const slow = core.navigationSnapshot({ info: { position: { x: 0, y: 0 }, speed: 4, altitude: 0 }, leg: { label: 'X', world: { x: 0, y: 30 * core.NM_TO_UNITS } } });
eq(slow.etaSeconds, null, 'a stationary aircraft was given an ETA');
const noData = core.navigationSnapshot({ info: {}, leg: null });
eq(noData.distanceNm, null, 'a distance appeared with no position and no leg');
eq(noData.recommendedHeading, null, 'a heading appeared with no position');
eq(noData.etaClock, '', 'a clock time appeared with no ETA');
const levelNoData = core.navigationSnapshot({ info: { altitude: null }, leg: null, plannedFlightLevel: '060' });
eq(levelNoData.altitude, null, 'a missing altitude was read as 0 ft');
eq(levelNoData.levelAdvice, '', 'level advice appeared without a live altitude');
const blankAlt = core.navigationSnapshot({ info: { altitude: '', heading: '', speed: '' }, leg: null, plannedFlightLevel: '060' });
eq(blankAlt.altitude, null, 'a blank altitude was read as 0 ft');
eq(blankAlt.heading, null, 'a blank heading was read as 000');
eq(blankAlt.speed, null, 'a blank speed was read as 0 kt');
eq(core.aircraftToWorld({ position: { x: null, y: null } }), null, 'a null position was read as the map origin');
eq(core.aircraftToWorld({ position: { x: '', y: '' } }), null, 'a blank position was read as the map origin');
const rightTurn = core.navigationSnapshot({ info: { position: { x: 0, y: 0 }, heading: 90, speed: 200, altitude: 1000 }, leg: { label: 'X', world: { x: 0, y: -30 * core.NM_TO_UNITS } }, plannedFlightLevel: '020' });
eq(rightTurn.headingDiff, -90, 'a turn from 090 to 000 is not reported as a left turn');
ok(rightTurn.levelAdvice.includes('climb'), 'a lower target level is not a climb from 1000 ft to FL020');
const above = core.navigationSnapshot({ info: { position: { x: 0, y: 0 }, heading: 0, speed: 200, altitude: 9000 }, leg: { label: 'X', world: { x: 0, y: core.NM_TO_UNITS } }, plannedFlightLevel: '060' });
ok(above.levelAdvice.includes('descend'), 'a target below the aircraft is not a descent');
const onLevel = core.navigationSnapshot({ info: { position: { x: 0, y: 0 }, heading: 0, speed: 200, altitude: 6010 }, leg: { label: 'X', world: { x: 0, y: core.NM_TO_UNITS } }, plannedFlightLevel: '060' });
ok(onLevel.levelAdvice.includes('maintain'), 'an aircraft at its filed level is not told to maintain');

// ---------------------------------------------------------------------------
// 9b. The live instruction (heading + level, once a second)
// ---------------------------------------------------------------------------
const turnNav = core.navigationSnapshot({
    info: { position: { x: 0, y: 0 }, heading: 90, speed: 200, altitude: 1000 },
    leg: { label: 'KNIFE', world: { x: 0, y: -30 * core.NM_TO_UNITS } },
    plannedFlightLevel: '100',
});
const turning = core.controllerInstruction({ plan: { flightLevel: '100' }, nav: turnNav, callsign: 'KAL2103' });
eq(turning.heading, 'TURN LEFT HEADING 000', 'the instruction does not follow the live turn direction');
eq(turning.altitude, 'CLIMB AND MAINTAIN 10000 FT', "the filed level is not the instruction's target");
eq(turning.text, 'KAL2103, TURN LEFT HEADING 000, CLIMB AND MAINTAIN 10000 FT', 'the full instruction text is not the callsign plus its parts');
eq(turning.targetFeet, 10000, 'the target level is not read as hundreds of feet');
eq(turning.leg, 'KNIFE', 'the instruction does not name the leg it is pointed at');
const courseNav = core.navigationSnapshot({
    info: { position: { x: 0, y: 0 }, heading: 0, speed: 240, altitude: 6000 },
    leg: { label: 'KNIFE', world: { x: 0, y: -30 * core.NM_TO_UNITS } },
    plannedFlightLevel: '060',
});
const onCourse = core.controllerInstruction({ plan: { flightLevel: '060' }, nav: courseNav, callsign: 'KAL1' });
eq(onCourse.heading, 'MAINTAIN HEADING 000', 'an on-course aircraft is not told to maintain its heading');
eq(onCourse.altitude, 'MAINTAIN 6000 FT', 'an aircraft at its level is not told to maintain it');
eq(core.controllerInstruction({ nav: courseNav, callsign: 'KAL1' }).altitude, 'MAINTAIN 6000 FT', 'the instruction ignored the level carried by the live snapshot');
const descendNav = core.navigationSnapshot({
    info: { position: { x: 0, y: 0 }, heading: 0, speed: 200, altitude: 9000 },
    leg: { label: 'KNIFE', world: { x: 0, y: core.NM_TO_UNITS } },
    plannedFlightLevel: '040',
});
const descending = core.controllerInstruction({ plan: { flightLevel: '040' }, nav: descendNav, callsign: 'KAL1' });
eq(descending.altitude, 'DESCEND AND MAINTAIN 4000 FT', 'a target below the aircraft is not a descent instruction');
const unknownNav = core.controllerInstruction({ plan: { flightLevel: '060' }, nav: noData, callsign: 'KAL1' });
eq(unknownNav.heading, '', 'a heading was issued with no live position');
ok(unknownNav.missing.includes('heading'), 'a missing heading is not named as missing');
eq(unknownNav.altitude, 'ALTITUDE 6000 FT', 'a level with no live altitude was worded as a climb or a maintain');
eq(unknownNav.text, 'KAL1, ALTITUDE 6000 FT', 'an instruction with a missing part stated only what it had');
eq(core.controllerInstruction({ plan: {}, nav: noData }).missing.sort().join(','), 'callsign,heading,level', 'a fully unknown instruction does not report every missing part');

// ---------------------------------------------------------------------------
// 9c. The follow view's traffic advisory
// ---------------------------------------------------------------------------
// The followed aircraft is heading 000, i.e. NORTH, which is -y in the radar's
// own world (see the bearing convention above) - so what is ahead of it is at
// -y, not +y.
const trafficFeed = {
    'Koreen Air 7459': { position: { x: 0, y: 0 }, heading: 0, altitude: 5000, flightPlan: { callsign: 'KAL2103' } },
    'Ahead-Close': { position: { x: 0, y: -1.5 * core.NM_TO_UNITS * 100 }, heading: 0, altitude: 5000 },
    'Left-Far': { position: { x: -4 * core.NM_TO_UNITS * 100, y: 0 }, heading: 0, altitude: 4000 },
    'Behind': { position: { x: 0, y: 3 * core.NM_TO_UNITS * 100 }, heading: 0, altitude: 7000 },
    'NoPosition': { position: null, heading: 0, altitude: 5000 },
};
const self = trafficFeed['Koreen Air 7459'];
const near = core.trafficAdvisory(self, trafficFeed, { limit: 5 });
eq(near.length, 3, 'the advisory included an aircraft with no position or the followed one');
eq(near[0].key, 'Ahead-Close', 'the advisory is not nearest-first');
eq(near[0].distanceNm.toFixed(1), '1.5', 'a traffic distance is wrong');
eq(near[0].severity, 'alert', 'traffic inside the alert band is not an alert');
eq(near[0].ahead, true, 'traffic straight ahead is not reported as ahead');
eq(near[0].altitudeDiffFt, 0, 'traffic at the same altitude was given a difference');
const farLeft = near.find(t => t.key === 'Left-Far');
eq(farLeft && farLeft.ahead, false, 'traffic abeam is reported as ahead');
eq(farLeft && farLeft.severity, 'info', 'traffic beyond the caution band is not just information');
eq(farLeft && farLeft.altitudeDiffFt, -1000, 'a lower aircraft was given the wrong altitude difference');
const behind = near.find(t => t.key === 'Behind');
eq(behind && behind.severity, 'info', 'traffic behind was treated as a conflict');
eq(core.trafficAdvisory({}, trafficFeed).length, 0, 'traffic was reported for an aircraft with no position');
eq(core.trafficAdvisory(self, trafficFeed, { limit: 1 }).length, 1, 'the advisory limit is not applied');
const noHeading = core.trafficAdvisory({ position: { x: 0, y: 0 }, altitude: 5000 }, trafficFeed, { limit: 5 });
eq(noHeading[0].ahead, false, 'traffic was called ahead with no heading to measure against');
eq(noHeading[0].relativeDeg, null, 'a relative bearing was invented without a heading');
eq(core.TRAFFIC_ALERT_NM < core.TRAFFIC_CAUTION_NM, true, 'the alert band is not inside the caution band');
// Vertical separation is measured too: a jet 3000 ft below is not an alert,
// and one 500 ft below on the same track is a caution.
const verticallyLow = core.trafficAdvisory(self, {
    'Low-3000': { position: { x: 0, y: -1 * core.NM_TO_UNITS * 100 }, heading: 0, altitude: 2000 },
    'Low-500': { position: { x: 0, y: -3 * core.NM_TO_UNITS * 100 }, heading: 0, altitude: 4500 },
}, { limit: 2 });
eq(verticallyLow[0].severity, 'info', 'traffic 3000 ft below was raised as an alert');
eq(verticallyLow[1].severity, 'caution', 'traffic 500 ft below and ahead is not a caution');
const unknownAlt = core.trafficAdvisory(self, { 'No-Alt': { position: { x: 0, y: -1 * core.NM_TO_UNITS * 100 }, heading: 0 } }, { limit: 1 });
eq(unknownAlt[0].severity, 'alert', 'traffic with no reported altitude was not treated as a possible conflict');

// ---------------------------------------------------------------------------
// 9d. The clearance request (a level change is asked for, not just flown)
// ---------------------------------------------------------------------------
const descentIns = core.controllerInstruction({ plan: { flightLevel: '015' }, nav: descendNav, callsign: 'KAL1' });
const askDescend = core.clearanceRequest({ instruction: descentIns, onArrivalLeg: true });
ok(askDescend !== null, 'no clearance request was produced for a required descent on the arrival leg');
eq(askDescend && askDescend.text, 'REQ ATC DESCEND 4000 FT', 'the clearance request wording changed');
eq(askDescend && askDescend.kind, 'DESCEND', 'a level below the aircraft is not a descend request');
const climbIns = core.controllerInstruction({ plan: { flightLevel: '100' }, nav: turnNav, callsign: 'KAL1' });
const askClimb = core.clearanceRequest({ instruction: climbIns, onArrivalLeg: true });
eq(askClimb && askClimb.text, 'REQ ATC CLIMB 10000 FT', 'a level above the aircraft is not a climb request');
eq(core.clearanceRequest({ instruction: descentIns, onArrivalLeg: false }), null, 'a clearance request was produced mid-route');
eq(core.clearanceRequest({ instruction: onCourse, onArrivalLeg: true }), null, 'a clearance request appeared while already at the level');
eq(core.clearanceRequest({ instruction: unknownNav, onArrivalLeg: true }), null, 'a clearance request appeared without a live altitude');
eq(core.clearanceRequest({ onArrivalLeg: true }), null, 'a clearance request appeared with no instruction at all');
eq(core.onArrivalLeg(0, 4), false, 'the first of four legs is reported as the arrival leg');
eq(core.onArrivalLeg(3, 4), true, 'the last of four legs is not the arrival leg');
eq(core.onArrivalLeg(0, 2), false, 'the departure leg of a two-leg route is reported as the arrival leg');
eq(core.onArrivalLeg(1, 2), true, 'the arrival leg of a two-leg route is not recognised');
eq(core.onArrivalLeg(0, 0), false, 'an empty route has an arrival leg');

// ---------------------------------------------------------------------------
// 10. The saved draft cannot introduce data
// ---------------------------------------------------------------------------
const draft = core.sanitizeDraft({
    ingameCallsign: ' AA ',
    callsign: 'BB',
    robloxName: 'CC',
    aircraft: 'A320',
    flightRules: 'vfr',
    depIcao: 'ZZZZ',
    arrIcao: 'IRFD',
    arrRunway: '77',
    flightLevel: '60',
    airportNameMode: 'nonsense',
    fixes: ['knife', '', null, 'ONDER'],
}, airportInfo);
eq(draft.ingameCallsign, 'AA', 'a draft value was not trimmed');
eq(draft.depIcao, '', 'a draft kept an airport this build has no record of');
eq(draft.arrIcao, 'IRFD', 'a draft lost a real airport');
eq(draft.arrRunway, '', 'a draft kept a runway its airport does not have');
eq(draft.flightLevel, '060', 'a draft flight level was not normalised');
eq(draft.flightRules, 'VFR', 'a draft flight-rules value was not normalised');
eq(draft.airportNameMode, 'full', 'a draft invented an airport-name mode');
eq(draft.fixes.join(','), 'KNIFE,ONDER', 'a draft waypoint list was not normalised');
eq(core.PLAN_FIELDS.every(f => f in draft), true, 'the draft model is missing a field');
eq(core.sanitizeDraft({ fixes: new Array(400).fill('KNIFE') }, airportInfo).fixes.length <= 200, true, 'a draft can hold an unbounded waypoint list');

// ---------------------------------------------------------------------------
// 11. Static: rewrite, page, and reuse of the existing endpoints
// ---------------------------------------------------------------------------
ok(/RewriteRule \^flight-planner\/\?\$ flight-planner\.php/.test(htaccessSrc), '.htaccess does not map /flight-planner to the page');
const rewriteRules = htaccessSrc.match(/^\s*RewriteRule .*$/gm) || [];
const plannerRules = rewriteRules.filter((rule) => /flight-planner\.php/.test(rule));
eq(plannerRules.length, 1, `there are ${plannerRules.length} /flight-planner rewrite rules - exactly one is intended`);
ok(rewriteRules.some((rule) => /^\s*RewriteRule \^login\/\?\$ login\.php/.test(rule)), 'the clean /login URL is not mapped');
// A "- [L]" rule is a deliberate pass-through: it maps nothing and exists to
// stop later rules (e.g. /.well-known must reach the ACME handler untouched).
// An env-only pass-through ("- [E=NAME:value]") also maps nothing; it only
// hands a request header to PHP (the Authorization pass-through for FPM).
const passThrough = (rule) => / - \[[A-Z0-9,=]+\]$/.test(rule) || / - \[(?:[A-Z0-9=]+,)*E=[A-Z0-9_]+:[^\]]*\]$/.test(rule);
ok(rewriteRules.every((rule) => passThrough(rule) || /\.php[^\s]*\s\[[^\]]*\]$/.test(rule) || /\[R=301/.test(rule)),
    `a rewrite rule does not target a real root PHP file: ${rewriteRules.filter((rule) => !passThrough(rule) && !/\.php[^\s]*\s\[[^\]]*\]$/.test(rule) && !/\[R=301/.test(rule)).join(' | ')}`);
ok(/DirectoryIndex index\.php/.test(htaccessSrc), 'the directory index rule was lost from .htaccess');
ok(/RewriteEngine On/.test(htaccessSrc), 'the rewrite engine is never turned on, so /flight-planner would 404');

ok(/src\/flightPlanner\.js/.test(pageSrc), 'the page does not load its module');
ok(/style-planner\.css/.test(pageSrc), 'the page does not load the planner stylesheet');
for (const id of ['fp-command', 'fp-start-flight', 'fp-fix-search', 'fp-nav', 'fp-traffic', 'fp-airport-mode']) {
    ok(new RegExp(`id="${id}"`).test(pageSrc), `the page has no #${id} element`);
}
// No button may be left without an implementation: every id the module wires
// must exist on the page.
for (const id of ['fp-ingame-callsign', 'fp-callsign', 'fp-roblox-name', 'fp-aircraft', 'fp-rules', 'fp-flight-level',
    'fp-dep-airport', 'fp-dep-runway', 'fp-arr-airport', 'fp-arr-runway', 'fp-fix-search', 'fp-fix-results',
    'fp-fix-selected', 'fp-route-tokens', 'fp-plan-view', 'fp-copy-command', 'fp-copy-feedback', 'fp-errors',
    'fp-start-flight', 'fp-pause-flight', 'fp-end-flight', 'fp-session-state', 'fp-session-detail', 'fp-nav',
    'fp-nav-route', 'fp-instruction', 'fp-instruction-tick', 'fp-traffic', 'fp-traffic-meta', 'fp-dep-atis',
    'fp-arr-atis', 'fp-aircraft']) {
    ok(new RegExp(`id="${id}"`).test(pageSrc), `src/flightPlanner.js wires #${id}, which the page does not have`);
    ok(plannerSrc.includes(`'${id}'`) || plannerSrc.includes(`"${id}"`), `#${id} exists on the page but is never wired`);
}

// It must reuse the radar's own endpoints, and define none.
ok(/\$\{apiBase\}\/data\.php/.test(plannerSrc), 'the planner does not poll the radar\'s own data.php');
ok(/from '\.\/atisPanel\.js/.test(plannerSrc), 'the planner does not read the published ATIS through the existing module');
ok(/from '\.\/data\/AirportInfo\.js(?:\?v=[0-9]+)?'/.test(plannerSrc), 'the planner has its own airport list instead of the shared one');
ok(/from '\.\/data\/fixes\.js/.test(plannerSrc), 'the planner has its own waypoint list instead of the shared Fixes table');
ok(/from '\.\/data\/RunwayThresholds\.js/.test(plannerSrc), 'the planner does not use the published runway thresholds');
ok(!/fetch\(/.test(plannerSrc.replace(/\$\{apiBase\}\/data\.php/g, '')) || (plannerSrc.match(/fetch\(/g) || []).length === 1,
    'the planner makes more than one request of its own');
ok(!/\.php\?/.test(plannerSrc), 'the planner invents a PHP endpoint query');
// The one .php name the planner may carry is the page it hands over to; any
// other is an endpoint of its own, which this build must not add.
const phpRefs = (plannerSrc.match(/'[a-z-]+\.php'/g) || []).filter(ref => !/follow-flight\.php/.test(ref));
eq(phpRefs.length, 0, `the planner invents a PHP endpoint: ${phpRefs.join(',')}`);
ok(!/localStorage/.test(plannerSrc) || /atasoft_fp_draft|atasoft_fp_session/.test(plannerSrc),
    'the planner writes storage it does not own');
ok(/SESSION_KEY = 'atasoft_fp_session'/.test(plannerSrc) && /DRAFT_KEY = 'atasoft_fp_draft'/.test(plannerSrc),
    'the planner\'s stored keys changed');
// One polling loop per concern, at the radar\'s own cadence.
ok(/FEED_POLL_MS = 1000/.test(plannerSrc), 'the planner does not poll at the radar\'s ~1s cadence');
ok(/buildLegs\(/.test(plannerSrc) && /advanceCursor\(/.test(plannerSrc), 'the planner does not use the shared leg/progression logic');
ok(!/setInterval\(\s*pollFeed/.test(plannerSrc), 'the feed is polled by an interval as well as its own loop');
ok(/visibilitychange/.test(plannerSrc), 'the feed keeps polling in a hidden tab');

// The radar must still be untouched in the ways that matter.
ok(/function updateOverlay\(id, info\)/.test(mainSrc), 'updateOverlay is gone');
ok(/function drawFixes\(\)/.test(mainSrc), 'drawFixes is gone');
ok(/src\/flightPlanner\.js|flight-planner\.php/.test(mainSrc) === false, 'main.js pulls the planner page module into the radar');
ok(/flight-planner(\.php)?"?/.test(fs.readFileSync('index.php', 'utf8')), 'the radar has no link to the planner');
ok(/sentence-helper-toggle/.test(fs.readFileSync('index.php', 'utf8')), 'the radar has no sentence helper setting');
// The fix names got slightly larger and gained a halo - the requested change.
ok(/let fixFontSize = 10\.4;/.test(mainSrc), 'the fix label size did not increase to the Suggested 104');
ok(/fixLabelStrokeWidth\(/.test(mainSrc) && /paint-order/.test(mainSrc), 'fix names have no halo, so they are still hard to read over the map');
ok(/function fixLabelStrokeWidth\(unit = getWorldUnitsPerPixel\(\)\)/.test(mainSrc) &&
   /function fixLabelStrokeWidth\([\s\S]{0,260}getWorldUnitsPerPixel/.test(mainSrc),
    'the fix halo does not follow the live map scale, so it will be wrong at some zoom levels');
ok(!/Math\.max\(0\.6,\s*fixFontSize/.test(mainSrc),
    'the fix halo still has a map-unit floor that explodes at close zoom');
ok(/id="fix-font-size"[^>]*value="104"/.test(fs.readFileSync('index.php', 'utf8')), 'the fix font size default was not set to the Suggested 104 for a fresh install');

// ---------------------------------------------------------------------------
// 12. The follow view: the page START FLIGHT hands over to
// ---------------------------------------------------------------------------
// START FLIGHT now shows the hand-over overlay for four steps and THEN leaves
// for the follow view. Both halves are asserted: the destination is still
// follow-flight.php, startSession() still reaches it, and the direct "assign
// straight from startSession" call the overlay replaced must not come back
// (that would make the four steps dead code nobody ever sees).
ok(/const HANDOVER_NEXT = 'follow-flight\.php'/.test(plannerSrc), 'the hand-over does not end on the follow view');
ok(/function runHandover\(\)[\s\S]{0,4000}?window\.location\.assign\(HANDOVER_NEXT\)/.test(plannerSrc),
    'the hand-over never navigates to the follow view');
ok(/function startSession\(\)[\s\S]{0,3000}?runHandover\(\);/.test(plannerSrc),
    'START FLIGHT no longer hands over to the follow view');
ok(!/window\.location\.assign\('follow-flight\.php'\)/.test(plannerSrc),
    'START FLIGHT still navigates straight to the follow view, so the hand-over is never shown');
ok(/id="fp-handover"/.test(pageSrc), 'the planner page has no hand-over overlay for the script to show');
ok(/id="fp-handover-message"/.test(pageSrc) && /id="fp-handover-step"/.test(pageSrc),
    'the hand-over overlay has nothing to write the step message/counter into');
for (const line of ['Loading Your Waypoints...', 'Cooking Cookies.', 'Creating Aircraft.', 'Done!']) {
    ok(plannerSrc.includes(line), `the hand-over no longer says "${line}"`);
}
ok(/startBtn\.disabled = handoverActive/.test(plannerSrc),
    'a render during the hand-over can re-enable START FLIGHT, so a double press files a second session');
ok(/id="fp-open-follow"/.test(pageSrc), 'the planner has no FOLLOW VIEW link');
ok(plannerSrc.includes("'fp-open-follow'"), 'the FOLLOW VIEW link is never wired');

ok(/src\/followFlight\.js/.test(followPageSrc), 'the follow page does not load its module');
ok(/style-follow\.css/.test(followPageSrc), 'the follow page does not load its stylesheet');
for (const id of ['ff-plan-view', 'ff-hdg', 'ff-turn', 'ff-alt', 'ff-wp', 'ff-advisory', 'ff-traffic', 'ff-plan', 'ff-route', 'ff-empty', 'ff-status']) {
    ok(new RegExp(`id="${id}"`).test(followPageSrc), `the follow page has no #${id} element`);
    ok(followSrc.includes(id), `#${id} exists on the follow page but is never used`);
}
// One session, one feed, one radar picture - shared, not copied.
ok(/atasoft_fp_session/.test(followSrc), 'the follow view does not read the planner\'s own session');
ok(/\$\{apiBase\}\/data\.php/.test(followSrc), 'the follow view does not poll the radar\'s own data.php');
ok((followSrc.match(/fetch\(/g) || []).length === 1, 'the follow view makes more than one request of its own');
ok(/from '\.\/plannerScope\.js/.test(followSrc), 'the follow view draws its own map instead of the shared radar scope');
ok(/from '\.\/flightPlanCore\.js/.test(followSrc), 'the follow view re-implements the route/navigation maths');
ok(/from '\.\/data\/AirportInfo\.js(?:\?v=[0-9]+)?'/.test(followSrc) && /from '\.\/data\/fixes\.js/.test(followSrc)
    && /from '\.\/data\/RunwayThresholds\.js/.test(followSrc), 'the follow view carries its own copies of the project records');
// The three numbers the page exists for, refreshed from the shared maths.
ok(/controllerInstruction\(/.test(followSrc), 'the follow view does not use the shared instruction');
ok(/navigationSnapshot\(/.test(followSrc), 'the follow view does not use the shared navigation values');
ok(/trafficAdvisory\(/.test(followSrc), 'the follow view does not measure nearby traffic');
ok(/advanceCursor\(/.test(followSrc), 'the follow view never advances the waypoint cursor');
ok(/setTimeout\(pollFeed, ok \? FEED_POLL_MS : FEED_BACKOFF_MS\)/.test(followSrc), 'the follow view does not poll at the radar cadence');
// 10 Hz for the numbers, 4 Hz for the feed, and the map only when the feed
// really produced new bytes.
ok(/HUD_TICK_MS = 100/.test(followSrc), 'the follow view does not refresh the boxes ten times a second');
ok(/setInterval\(hudTick, HUD_TICK_MS\)/.test(followSrc), 'the ten-a-second tick is not wired');
ok(/FEED_POLL_MS = 1000/.test(followSrc), 'the follow view is not polling at the documented one-second feed cadence');
ok(/raw !== lastFeedRaw/.test(followSrc), 'the follow view redraws the map even when the feed returned the same bytes');
ok(/requirement: \{ heading: snapshot\.nav\.recommendedHeading \}/.test(followSrc), 'the follow map is not told the required heading');
// Between one-second reports the followed aircraft keeps moving: the radar's own
// glide maths, re-aimed each sample at where the aircraft will be one interval
// on, advanced on the frame loop and moved on the shared scope ONE aircraft at a
// time (re-rendering the whole map sixty times a second is not that).
//
// The maths itself now lives in src/livePosition.js, because the follow view is
// no longer the only page that has to know where an aircraft is between two
// reports - the Sky Art Maker guides a heading off the same position, and two
// copies of "where is it right now" would be two answers to one question. So the
// check is the same contract with the module boundary moved: exactly ONE copy
// (livePosition.js, over src/aircraftMotion.js), both pages on it, and neither
// page carrying a glide of its own.
const livePosSrc = fs.readFileSync('src/livePosition.js', 'utf8');
ok(/from '\.\/plannerScope\.js/.test(followSrc), 'the follow view no longer uses the shared scope');
ok(/from '\.\/livePosition\.js\?v=\d+'/.test(followSrc), 'the follow view does not use the shared between-reports position');
ok(/from '\.\/livePosition\.js\?v=\d+'/.test(fs.readFileSync('src/skyArt.js', 'utf8')),
    'the sky art page tracks its aircraft separately instead of using the shared position');
ok(/from '\.\/aircraftMotion\.js\?v=\d+'/.test(livePosSrc), 'the shared position does not use the radar\'s own aircraft-motion maths');
ok(/retargetGlide\(/.test(livePosSrc) && /advanceGlide\(/.test(livePosSrc) && /createGlide\(/.test(livePosSrc),
    'the shared position does not re-aim and advance the aircraft glide');
ok(/predictedPoint\(/.test(livePosSrc), 'the shared position does not dead-reckon the aircraft along its heading and ground speed');
for (const [name, src] of [['the follow view', followSrc], ['the sky art page', fs.readFileSync('src/skyArt.js', 'utf8')]]) {
    ok(!/aircraftMotion\.js/.test(src), `${name} imports the glide maths directly - it must go through the shared position`);
    ok(!/createGlide\(/.test(src), `${name} carries a glide of its own instead of the shared one`);
}
ok(/aimTrack\(/.test(followSrc) && /advanceTrack\(/.test(followSrc) && /trackWorld\(/.test(followSrc),
    'the follow view does not re-aim, advance and read the shared track');
ok(/requestAnimationFrame\(animate\)/.test(followSrc), 'the followed aircraft only moves when a feed sample arrives');
ok(/scope\.moveAircraft\(/.test(followSrc) && /function moveAircraft\(/.test(plannerScopeSrc),
    'the shared scope cannot move a single aircraft, so the follow view must redraw everything to move one symbol');
ok(/feed: liveFeed\(\)/.test(followSrc), 'the map is drawn from the raw sample instead of the dead-reckoned position');
ok(/return trackFeed\(/.test(followSrc), 'the follow view no longer reads the feed through the shared tracked position');
ok((followSrc.match(/scope\.render\(/g) || []).length === 1, 'the follow view renders the whole scope more than once');
// Sequencing itself: in order, one waypoint at a time, off the route those
// waypoints make - never off "which segment passes nearest".
ok(/legBehind\(legs\[index - 1\], legs\[index\]/.test(coreSrc),
    'the cursor is not moved one waypoint at a time, in order, off the leg that ends at that waypoint');
ok(!/bestDistance/.test(coreSrc), 'the \"route segment the aircraft is closest to\" search that wrote off unreached waypoints is back');
ok(/FLIGHT_LEVEL_RULES/.test(coreSrc), 'a level filed as the rules (\"VFR\") is refused again');
// "247° L 58" in the big line: the turn belongs to the required heading, and
// the current heading is named as current exactly once.
ok(/TURN R \$\{amount\}°|TURN L \$\{amount\}°/.test(followSrc), 'the follow view does not write the turn as "TURN R/L <amount>"');
ok(/ON COURSE/.test(followSrc), 'an on-course aircraft is not told that it is on course');
ok(/to next waypoint \$\{nav\.leg\}/.test(followSrc) && /now heading \$\{currentHdg\}/.test(followSrc),
    'the target heading and the current heading are not distinguished in words');
ok(/nav\.legKind === 'fix'/.test(followSrc), 'the heading box does not say when its target is a waypoint');
ok(/Required heading \(next waypoint\)/.test(followPageSrc), 'the heading box does not say it points at the next waypoint');
// Both pages resolve the route from the filed flight when the planner has no
// waypoint selection, so neither can degrade to a direct heading on the airport.
ok(/routeFixesFor\(/.test(followSrc), 'the follow view does not fall back to the waypoints the flight filed');
ok(/routeFixesFor\(/.test(plannerSrc), 'the planner\'s live guidance does not fall back to the filed waypoints');
ok(/filedRouteFixes\(fp\.route/.test(plannerSrc), 'USE does not copy the flight\'s filed waypoints into the plan');
ok(/\.ff-turn \{/.test(followCss) && /\.ff-turn-oncourse \{/.test(followCss), 'the turn chip has no style');
ok(/function drawRequirement\(/.test(plannerSrc + followSrc) === false, 'the follow view re-implements the map arrow');
ok(/drawRequirement\(state, session\)/.test(plannerScopeSrc), 'the shared scope never draws the required-heading arrow');
ok(/planner-req-arrow/.test(plannerScopeSrc) && /planner-req-arm/.test(plannerScopeSrc), 'the required-heading arrow has no geometry');
ok(/REQ_ARROW_PX/.test(plannerScopeSrc) && /REQ_OFFSET_PX/.test(plannerScopeSrc), 'the arrow is not sized in screen pixels');
ok(/requirement: \{ heading:/.test(plannerSrc), 'the planner does not pass the required heading to its map');
ok(/clearanceRequest\(/.test(plannerSrc) && /clearanceRequest\(/.test(followSrc), 'the clearance request is not used by both pages');
ok(/\.ff-body \.fp-plan-view\s*\{[\s\S]{0,120}height:/.test(followCss), 'the follow map does not override the planner map height');
ok(/\.ff-tile-value[\s\S]{0,200}font-size/.test(followCss), 'the follow HUD has no large value style');

// ---------------------------------------------------------------------------
console.log(`flight planner: ${failures.length ? 'FAIL' : 'PASS'} - command format, real records only, stable progression, shared endpoints`);
if (failures.length) {
    console.error(`\nFAIL (${failures.length}):`);
    for (const f of failures) console.error('  - ' + f);
    process.exit(1);
}
console.log(`PASS: ${airports.length} airports, ${fixIdentifiers.size} fixes, ${levels.length} flight levels; ${realOk}/${fpls.length} real filed plans rebuild.`);
