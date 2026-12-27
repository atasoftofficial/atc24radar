#!/usr/bin/env node
import { radarSourceText } from './radarSource.mjs';
import { webAssetToken } from './asset-token.mjs';
/*
 * verify-traffic-advisor-scope.mjs - AUTO ALTITUDE / AUTO HEADING correctness.
 *
 * Regression for the false "traffic 2 o'clock ... 4.3 NM" card:
 *   - a pair 4.3 NM away must not produce an AUTO ALTITUDE instruction even
 *     when a 120 s prediction says it could meet later;
 *   - a genuinely close pair inside the selected airspace must produce one,
 *     with the current distance and the right clock position;
 *   - BOTH aircraft must be inside the selected airspace (one outside cannot
 *     borrow the selected station's airspace);
 *   - centre.js must clear stale advice when Centre Mode or the station /
 *     airspace changes, and main.js must dismiss existing cards when Centre
 *     Mode is off.
 *
 *   node tools/verify-traffic-advisor-scope.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
    NM_TO_UNITS, clockPosition, conflictBetween, findNearestConflict,
    planAvoidance, commandLines,
} from '../src/trafficAdvisor.js';
import { TrafficEngine } from '../src/trafficEngine.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const read = (relative) => readFileSync(join(root, relative), 'utf8').replace(/\r/g, '');

let checks = 0;
const failures = [];
function ok(condition, message) {
    checks += 1;
    if (!condition) failures.push(message);
}
function near(actual, expected, tolerance = 0.08) {
    return Number.isFinite(Number(actual)) && Math.abs(Number(actual) - expected) <= tolerance;
}

function ac(id, callsign, x, y, heading, speed, altitude) {
    return {
        id,
        position: { x: x * 100, y: y * 100 },
        heading, speed, groundSpeed: speed, altitude,
        flightPlan: { callsign },
    };
}
function atBearing(origin, bearingDeg, distanceNM) {
    const rad = bearingDeg * Math.PI / 180;
    return {
        x: origin.x + Math.sin(rad) * distanceNM * NM_TO_UNITS,
        y: origin.y - Math.cos(rad) * distanceNM * NM_TO_UNITS,
    };
}

// Screenshot geometry: AAL-1549 heading 170, Emirates-1233 heading 31, seen
// at 2 o'clock (bearing 238) from AAL. Altitudes differ by 946 ft, inside the
// 1000 ft conflict band.
const origin = { x: 0, y: 0 };
const makePair = (distanceNM) => {
    const emiratesPos = atBearing(origin, 238, distanceNM);
    return {
        'AAL-1549': ac('AAL-1549', 'AAL-1549', origin.x, origin.y, 170, 311, 5050),
        'Emirates-1233': ac('Emirates-1233', 'Emirates-1233', emiratesPos.x, emiratesPos.y, 31, 566, 4104),
    };
};
const options = (inArea = () => true) => ({ horizonSec: 120, maxNM: 4, inArea });

// --- Geometry: distance and clock position ---------------------------------
{
    const pair = makePair(1.2);
    const a = pair['AAL-1549'];
    const b = pair['Emirates-1233'];
    const cpa = conflictBetween(a, b, 120);
    ok(cpa && near(cpa.currentDistanceNM, 1.2), 'current distance between the pair is not 1.2 NM');
    ok(cpa && near(cpa.distanceNM, 0.79, 0.15), 'closest approach distance is not calculated from the pair vectors');
    ok(clockPosition(a, b) === 2,
        `Emirates-1233 is not at 2 o'clock of AAL-1549 (got ${clockPosition(a, b)})`);
    ok(clockPosition(b, a) === 1,
        `AAL-1549 is not at 1 o'clock of Emirates-1233 (got ${clockPosition(b, a)})`);
}

// --- The screenshot pair at 4.3 NM must not be an AUTO ALTITUDE card ------
{
    const pair = makePair(4.3);
    ok(conflictBetween(pair['AAL-1549'], pair['Emirates-1233'], 120).conflict === true,
        'the 4.3 NM geometry should still be a future CPA conflict before the range gate');
    ok(findNearestConflict('AAL-1549', pair, options()) === null,
        'a pair 4.3 NM away produced a traffic conflict inside the 4 NM advice range');
    ok(planAvoidance('AAL-1549', pair, options()) === null,
        'a pair 4.3 NM away produced an AUTO ALTITUDE/HEADING instruction');
    ok(planAvoidance('AAL-1549', makePair(10), options()) === null,
        'a pair 10 NM away produced an instruction');
}

// --- A genuinely close pair inside the selected airspace gets advice ------
{
    const pair = makePair(1.2);
    const found = findNearestConflict('AAL-1549', pair, options());
    ok(found && found.otherId === 'Emirates-1233', 'the close pair was not selected');
    ok(found && near(found.currentDistanceNM, 1.2), 'the selected pair reports the wrong distance');
    ok(found && found.clock === 2, `the selected pair reports clock ${found && found.clock}, not 2`);
    const advice = planAvoidance('AAL-1549', pair, options());
    ok(!!advice, 'the close pair did not produce an instruction');
    if (advice) {
        ok(advice.kind === 'ALT', `expected AUTO ALTITUDE for the urgent close pair, got ${advice.kind}`);
        ok(/^AAL-1549 traffic 2 o'clock Emirates-1233, 1\.2 NM - /.test(advice.text),
            `advice text has the wrong callsign/clock/distance: ${advice.text}`);
        ok(advice.commands.every(command => command.id === 'AAL-1549' || command.id === 'Emirates-1233'),
            'an instruction targets an id that is not in the pair');
        ok(commandLines(advice).length === advice.commands.length,
            'the command lines do not match the commands');
        ok(advice.ownCallsign === 'AAL-1549' && advice.otherCallsign === 'Emirates-1233',
            'the advice names the wrong callsigns');
    }
}

// --- Both aircraft must be in the selected airspace ------------------------
{
    const pair = makePair(1.2);
    const onlyOwn = (x, y) => Math.hypot(x, y) < 30; // AAL at origin; Emirates ~39.7 units away
    ok(planAvoidance('AAL-1549', pair, options(onlyOwn)) === null,
        'an aircraft outside the selected airspace still triggered advice');
    ok(planAvoidance('AAL-1549', pair, options(() => false)) === null,
        'advice was produced with an empty airspace predicate');
    const inArea = (x, y) => Math.abs(x) < 100 && Math.abs(y) < 100;
    ok(planAvoidance('AAL-1549', pair, options(inArea)) !== null,
        'advice was suppressed when both aircraft are inside the airspace');
}

// --- TrafficEngine (the shared traffic card engine) requires both in area -
{
    const pair = (x1) => ([
        { id: 'AAL', name: 'AAL', x: 0, y: 0, alt: 5000, spd: 250, hdg: 90, ground: false, emergency: false },
        { id: 'EMI', name: 'EMI', x: x1, y: 0, alt: 5000, spd: 250, hdg: 270, ground: false, emergency: false },
    ]);
    const engine = new TrafficEngine();
    // 0.8 NM apart, opposite headings: within TA range. One aircraft is
    // outside the predicate, so the old midpoint-only test must not card it.
    const enginesOut = [];
    for (const now of [1000, 2000, 3500]) {
        enginesOut.push(...engine.update(pair(0.8 * NM_TO_UNITS), { now, inArea: (x) => x < 10 }));
    }
    ok(enginesOut.length === 0, 'the traffic engine raised a pair with one aircraft outside the airspace');
    const engine2 = new TrafficEngine();
    const insideOut = [];
    for (const now of [1000, 2000, 3500]) {
        insideOut.push(...engine2.update(pair(0.8 * NM_TO_UNITS), { now, inArea: () => true }));
    }
    ok(insideOut.length > 0, 'the traffic engine did not raise a genuinely close pair inside the airspace');
}

// --- Static wiring: centre range/scope/reset and main card cleanup ---------
{
    const centreSrc = read('src/centre.js');
    const mainSrc = radarSourceText();
    const engineSrc = read('src/trafficEngine.js');
    const trafficCpp = read('desktop/src/traffic.cpp');
    const advisorSrc = read('src/trafficAdvisor.js');

    ok(/import \{ isTrafficPointInMyArea, getAlertScope \} from '\.\/emergency\.js\?v=[0-9]+'/.test(centreSrc),
        'centre.js does not use the selected-airspace predicate and Alert Scope from emergency.js?v=32');
    ok(/const CENTRE_TRAFFIC_ADVICE_RANGE_NM = 4;/.test(centreSrc)
        && /maxNM: CENTRE_TRAFFIC_ADVICE_RANGE_NM/.test(centreSrc)
        && /inArea: trafficPointInCentreArea/.test(centreSrc)
        && /centreState\.airspaceIcao/.test(centreSrc),
        'centre.js does not pass the 4 NM range and Centre-airspace predicate to planAvoidance');
    ok(!/TRAFFIC_ADVICE_INTERVAL_MS/.test(centreSrc) && /trafficAdvice\.clear\(\);/.test(centreSrc),
        'centre.js still throttles advice while the live positions move');
    ok(/if \(!centreState\.enabled\) \{[\s\S]{0,120}?resetTrafficAdvice\(\);/.test(centreSrc)
        && /export function resetCentreTrafficAdvice\(\)/.test(centreSrc)
        && /if \(!centreState\.enabled\) return list;/.test(centreSrc)
        && /TRAFFIC_ADVICE_STALE_MS/.test(centreSrc),
        'centre.js does not clear stale advice when Centre Mode is off or the scan stopped');
    ok(/if \(!centreState\.enabled \|\| centreState\.enabled !== previousEnabled \|\| centreState\.airspaceIcao !== previousIcao\) \{[\s\S]{0,100}?resetTrafficAdvice\(\);/.test(centreSrc),
        'changing Centre Mode/airspace does not clear cached advice');
    ok(/toggle\.addEventListener\('change'[\s\S]{0,160}?resetTrafficAdvice\(\)/.test(centreSrc)
        && /select\.addEventListener\('change'[\s\S]{0,120}?resetTrafficAdvice\(\)/.test(centreSrc),
        'the Centre mode/airspace pickers do not clear cached advice');

    ok(/resetCentreTrafficAdvice/.test(mainSrc)
        && /from '\.\/centre\.js\?v=[0-9]+'/.test(mainSrc)
        && /function activateStation\(value\)[\s\S]{0,240}?resetCentreTrafficAdvice\(\)/.test(mainSrc),
        'main.js does not clear Centre advice when the station changes');
    ok(/function reconcileCentreAdviceCards\(\) \{[\s\S]{0,220}?if \(!isCentreModeEnabled\(\)\)/.test(mainSrc),
        'main.js keeps reconciling Centre advice cards while Centre Mode is off');

    ok(/if \(!inArea\(a\.x, a\.y\) \|\| !inArea\(b\.x, b\.y\)\) continue;/.test(engineSrc),
        'the web traffic engine checks only the pair midpoint, not both aircraft');
    ok(/if \(!pointInArea\(a\.x, a\.y, fields, airport, sector, scope\)[\s\S]{0,110}?\| !pointInArea\(b\.x, b\.y, fields, airport, sector, scope\)\) continue;/.test(trafficCpp),
        'the C++ traffic engine checks only the pair midpoint, not both aircraft');
    ok(/const inArea = typeof options\.inArea === 'function' \? options\.inArea : \(\) => true;/.test(advisorSrc)
        && /if \(!ownPos \|\| !inArea\(ownPos\.x, ownPos\.y\)\) return null;/.test(advisorSrc)
        && /if \(!inArea\(otherPos\.x, otherPos\.y\)\) continue;/.test(advisorSrc),
        'trafficAdvisor.findNearestConflict() does not require both aircraft in the selected airspace');
}

// --- Runtime Centre card lifecycle (AUTO ALTITUDE appears/updates/clears) --
{
    const store = new Map();
    const elementStub = () => ({
        style: {}, innerHTML: '', textContent: '', value: '', options: [], checked: false,
        classList: { add() {}, remove() {}, toggle() {} },
        addEventListener() {}, appendChild() {}, setAttribute() {}, removeAttribute() {},
        querySelector() { return null; }, querySelectorAll() { return []; },
        getBoundingClientRect() { return { left: 0, top: 0, width: 1000, height: 1000 }; },
    });
    const mapSvg = elementStub();
    mapSvg.clientWidth = 1000;
    mapSvg.clientHeight = 1000;
    globalThis.localStorage = {
        getItem: (k) => (store.has(String(k)) ? store.get(String(k)) : null),
        setItem: (k, v) => { store.set(String(k), String(v)); },
        removeItem: (k) => { store.delete(String(k)); },
    };
    globalThis.document = {
        getElementById: (id) => (id === 'map-svg' ? mapSvg : null),
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => elementStub(),
        createElementNS: () => elementStub(),
        addEventListener() {},
    };
    globalThis.window = {};
    globalThis.requestAnimationFrame = () => 0;

    const asset = webAssetToken();
    const emergency = await import(`../src/emergency.js?v=${asset}`);
    const centre = await import(`../src/centre.js?v=${asset}`);
    emergency.setAlertScope('station');
    // Main station deliberately differs from the Centre airspace picker: the
    // Centre card must follow the selected Centre airspace (IRFD), not the
    // main airport selector (IBTH).
    emergency.setActiveStation('IBTH');
    centre.applyCentreConfiguration({ enabled: true, airspaceIcao: 'IRFD' });

    const cx = -40.28365707397461, cy = 192.385498046875;
    const aalWorld = { x: cx + 2 * NM_TO_UNITS, y: cy };
    const placePair = (distanceNM) => {
        const ek = atBearing(aalWorld, 238, distanceNM);
        return {
            'AAL-1549': {
                position: { x: aalWorld.x * 100, y: aalWorld.y * 100 },
                altitude: 5050, speed: 311, groundSpeed: 311, heading: 170, isOnGround: false,
                flightPlan: { arriving: 'IRFD', callsign: 'AAL-1549' },
            },
            'Emirates-1233': {
                position: { x: ek.x * 100, y: ek.y * 100 },
                altitude: 4104, speed: 566, groundSpeed: 566, heading: 31, isOnGround: false,
                flightPlan: { arriving: 'IRFD', callsign: 'Emirates-1233' },
            },
        };
    };
    let data = placePair(1.2);
    window.__atasoftAircraftData = () => data;
    const route = centre.requestCentreRoute('AAL-1549', {});
    ok(route && route.state === 'ACTIVE', `Centre runtime route was not generated (${route && route.state})`);
    ok(emergency.isTrafficPointInMyArea(aalWorld.x, aalWorld.y) === false,
        'test setup: emergency.js should see the IRFD pair as outside the selected IBTH station');

    centre.evaluateCentreMode(data, null, mapSvg, 1);
    let summaries = centre.getCentreAdviceSummaries();
    ok(summaries.length === 1, 'close Centre pair did not produce exactly one AUTO ALTITUDE card');
    const card = summaries[0] || {};
    ok(card.kind === 'ALT' && card.title === 'AUTO ALTITUDE - AAL-1549 / Emirates-1233',
        `Centre card has the wrong kind/title: ${card.kind} / ${card.title}`);
    ok(/AAL-1549 traffic 2 o'clock Emirates-1233, 1\.2 NM/.test(card.text || ''),
        `Centre card has the wrong distance/clock: ${card.text}`);
    ok(/CLIMB 6100ft to AAL-1549/.test(card.detail || ''),
        `Centre card has the wrong command: ${card.detail}`);

    // The pair moves out of the 4 NM window: the card must disappear on the
    // very next Centre cycle, with no 5 s stale window.
    data = placePair(4.3);
    centre.evaluateCentreMode(data, null, mapSvg, 1);
    ok(centre.getCentreAdviceSummaries().length === 0,
        'the 4.3 NM pair left a stale AUTO ALTITUDE card after the next cycle');

    // Close again -> card returns; Alert Scope Off silences it; Centre Mode off clears it.
    data = placePair(1.2);
    centre.evaluateCentreMode(data, null, mapSvg, 1);
    ok(centre.getCentreAdviceSummaries().length === 1, 'the card did not return when the pair became close');
    emergency.setAlertScope('off');
    centre.evaluateCentreMode(data, null, mapSvg, 1);
    ok(centre.getCentreAdviceSummaries().length === 0, 'Alert Scope Off did not silence the Centre AUTO ALTITUDE card');
    emergency.setAlertScope('station');
    centre.evaluateCentreMode(data, null, mapSvg, 1);
    ok(centre.getCentreAdviceSummaries().length === 1, 'the card did not return after Alert Scope was restored');
    centre.applyCentreConfiguration({ enabled: false });
    ok(centre.getCentreAdviceSummaries().length === 0, 'switching Centre Mode off left the AUTO ALTITUDE card behind');
    centre.evaluateCentreMode(data, null, mapSvg, 1);
    ok(centre.getCentreAdviceSummaries().length === 0, 'disabled Centre Mode still produced AUTO ALTITUDE cards');
}

if (failures.length) {
    console.error(`FAIL - ${failures.length} of ${checks} checks failed:`);
    for (const message of failures) console.error(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS - ${checks} checks.`);
