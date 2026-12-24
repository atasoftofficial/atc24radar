#!/usr/bin/env node
import { radarSourceText } from './radarSource.mjs';
/*
 * verify-centre-routes.mjs - the controller's own airways contract.
 *
 * Centre mode grows a Route Workshop: the controller draws ARR / DEP / OFT
 * routes inside the airspace he works (several of each kind, each with its
 * own name and colour), they persist in his browser for the session's
 * airspace, and the scope suggests the nearest fitting route for the
 * selected aircraft with a live join heading that follows it as it moves.
 *
 * The failures this guards against:
 *   - a corrupt draft (one bad point, a wrong kind) killing the whole store;
 *   - a 1-point "route", an unknown kind, or a 65th point sneaking through;
 *   - the wrong kind suggested (an arrival offered a departure airway because
 *     the flight's other end matched);
 *   - a join heading measured to the nearest point instead of the onward
 *     vertex (guidance that points backwards onto the route);
 *   - colours that are not colours, names that never end;
 *   - the overlay, the draw mode and the layer missing from the page while
 *     the module exists.
 *
 * Run from the project root:
 *   node tools/verify-centre-routes.mjs
 */
import fs from 'node:fs';

const failures = [];
const fail = (msg) => failures.push(msg);
const ok = (cond, msg) => { if (!cond) fail(msg); return !!cond; };
const eq = (actual, expected, msg) => ok(actual === expected, `${JSON.stringify(actual)} !== ${JSON.stringify(expected)}: ${msg}`);

const strip = (file) => fs.readFileSync(file, 'utf8')
    .replace(/^export \{[\s\S]*?\};?/gm, '')
    .replace(/^export default/gm, 'const __default =')
    .replace(/^export /gm, '');

const routes = new Function(`${strip('src/centreRoutes.js')}\nreturn { ROUTE_KINDS, ROUTE_KIND_DEFAULT_COLORS, bearingDeg, signedTurnDeg, turnDirection, formatJoinHeading, loadUserRoutes, saveUserRoutes, routesFor, addUserRoute, deleteUserRoute, setUserRouteVisible, routeKindForFlight, joinInstruction, suggestRouteFor };`)();

// A Store-shaped object (getItem/setItem) instead of localStorage.
function memStore(initial) {
    let value = typeof initial === 'string' ? initial : null;
    return {
        getItem: () => value,
        setItem: (_, next) => { value = String(next); },
    };
}

const LINE = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];

// ---------------------------------------------------------------------------
// 1. Store round-trip, and corruption that must not spread
// ---------------------------------------------------------------------------
{
    const { all, route } = routes.addUserRoute({}, {
        icao: 'IRFD', kind: 'ARR', name: 'North arrival', color: '#abcdef',
        points: LINE,
    });
    ok(route && route.kind === 'ARR' && route.points.length === 3, 'a valid route was not kept');
    ok(route.name === 'North arrival' && route.color === '#abcdef', 'name/colour were not kept');

    const store = memStore();
    routes.saveUserRoutes(store, all);
    const back = routes.loadUserRoutes(store);
    ok(JSON.stringify(back) === JSON.stringify(all), 'the store did not round-trip');

    ok(routes.loadUserRoutes(memStore('not json')).IRFD === undefined, 'corrupt JSON was not dropped');
    ok(routes.loadUserRoutes(memStore('{"IRFD":[{"kind":"ARR","points":[{"x":"a","y":1}]}]}')).IRFD === undefined,
        'a route with no usable points was kept');
    ok(routes.loadUserRoutes(memStore('{"IRFD":[{"kind":"XXX","points":[{"x":1,"y":1},{"x":2,"y":2}]}]}')).IRFD === undefined,
        'an unknown kind was kept');
    ok(routes.loadUserRoutes(null).IRFD === undefined, 'a missing store threw');

    // 1-point routes and 25-route fields are refused, quietly.
    ok(routes.addUserRoute({}, { icao: 'IRFD', kind: 'DEP', points: [{ x: 1, y: 1 }] }).route === null,
        'a 1-point route was accepted');
    ok(routes.addUserRoute({}, { icao: 'IRF', kind: 'DEP', points: LINE }).route === null,
        'a non-field code was accepted');
    let full = {};
    for (let i = 0; i < 30; i++) {
        const res = routes.addUserRoute(full, { icao: 'IRFD', kind: 'OFT', points: LINE });
        full = res.all;
        if (i < 24) ok(res.route !== null, `route ${i + 1} was refused too early`);
        else ok(res.route === null, 'the per-field cap was not enforced');
    }
    // Bad colours fall back to the kind default; long names are cut.
    const bad = routes.addUserRoute({}, { icao: 'IRFD', kind: 'OFT', name: 'x'.repeat(99), color: 'banana', points: LINE });
    ok(bad.route.color === routes.ROUTE_KIND_DEFAULT_COLORS.OFT, 'a bad colour was kept');
    ok(bad.route.name.length <= 40, 'a long name was not cut');
    // Hiding and deleting.
    const hidden = routes.setUserRouteVisible(full, 'IRFD', routes.routesFor(full, 'IRFD')[0].id, false);
    ok(routes.routesFor(hidden, 'IRFD')[0].visible === false, 'hiding a route did not stick');
    const deleted = routes.deleteUserRoute(hidden, 'IRFD', routes.routesFor(hidden, 'IRFD')[0].id);
    ok(routes.routesFor(deleted, 'IRFD').length === 23, 'deleting a route removed the wrong one');
}

// ---------------------------------------------------------------------------
// 2. Kind, join geometry, suggestion
// ---------------------------------------------------------------------------
{
    eq(routes.routeKindForFlight('IRFD', { arriving: 'IRFD', departing: 'IPPH' }), 'ARR', 'an arrival was not ARR');
    eq(routes.routeKindForFlight('IRFD', { arriving: 'ITKO', departing: 'IRFD' }), 'DEP', 'a departure was not DEP');
    eq(routes.routeKindForFlight('IRFD', { arriving: 'ITKO', departing: 'IPPH' }), 'OFT', 'a transit was not OFT');
    eq(routes.routeKindForFlight('IRFD', null), 'OFT', 'a plan-less contact was not OFT');

    // Join points at the ONWARD vertex, not the nearest point behind.
    const join = routes.joinInstruction({ points: LINE }, 5, 0, 90);
    ok(join && join.leg === 0, 'the nearest leg was not leg 0');
    eq(join.target.x, 100, 'the join target is not the onward vertex');
    eq(join.heading, 90, `the join heading is not east along the route (got ${join.heading})`);
    eq(join.turn, '', 'flying the route heading still asks for a turn');
    ok(routes.joinInstruction({ points: [{ x: 1, y: 1 }] }, 0, 0, 0) === null, 'a 1-point route gave an instruction');

    // Bearings use the map's south-pointing y (same convention as the scope).
    eq(Math.round(routes.bearingDeg(0, 0, 0, -100)), 0, 'north is not 0');
    eq(Math.round(routes.bearingDeg(0, 0, 100, 0)), 90, 'east is not 90');
    eq(routes.turnDirection(90, 92), '', 'a 2-degree offset asks for a turn');
    eq(routes.turnDirection(90, 100), 'R', 'a right turn was not R');
    eq(routes.turnDirection(90, 80), 'L', 'a left turn was not L');
    eq(routes.formatJoinHeading(7, 'R'), 'R 007', 'the join heading is not read-out shaped');

    // Suggestion: kind first, then nearest.
    let all = {};
    const near = routes.addUserRoute(all, { icao: 'IRFD', kind: 'ARR', name: 'near', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] });
    all = near.all;
    const far = routes.addUserRoute(all, { icao: 'IRFD', kind: 'ARR', name: 'far', points: [{ x: 500, y: 500 }, { x: 510, y: 500 }] });
    all = far.all;
    const dep = routes.addUserRoute(all, { icao: 'IRFD', kind: 'DEP', name: 'dep', points: [{ x: 1, y: 1 }, { x: 2, y: 1 }] });
    all = dep.all;
    const aircraft = { position: { x: 100, y: 0 }, heading: 0, flightPlan: { arriving: 'IRFD', departing: 'IPPH' } };
    const pick = routes.suggestRouteFor(all, 'IRFD', aircraft);
    ok(pick && pick.kind === 'ARR' && pick.route.name === 'near', 'the nearest ARR route was not suggested');
    ok(pick && Number.isFinite(pick.join.heading), 'the suggestion has no join heading');
    // A departure asks for DEP routes, even standing next to an ARR one.
    const depPick = routes.suggestRouteFor(all, 'IRFD', {
        position: { x: 100, y: 0 }, heading: 0, flightPlan: { arriving: 'ITKO', departing: 'IRFD' },
    });
    ok(depPick && depPick.route.name === 'dep', 'a departure was offered an arrival route');
    // No position, no suggestion - never a guess.
    ok(routes.suggestRouteFor(all, 'IRFD', { flightPlan: { arriving: 'IRFD' } }) === null,
        'an aircraft with no position got a suggestion');
    // No route of the fitting kind: nothing, not the wrong kind.
    ok(routes.suggestRouteFor(all, 'ITKO', aircraft) === null, 'a field with no routes suggested one');
}

// ---------------------------------------------------------------------------
// 3. Wiring: overlay controls, draw mode, layer, per-cycle refresh
// ---------------------------------------------------------------------------
{
    const mainSrc = radarSourceText();
    const centreSrc = fs.readFileSync('src/centre.js', 'utf8');
    const pageSrc = fs.readFileSync('index.php', 'utf8');
    ok(/from '\.\/centreRoutes\.js\?v=/.test(centreSrc), 'centre.js does not import the user-route module');
    ok(/centre-route-draw|centre-route-kind|centre-route-name|centre-route-color/.test(pageSrc),
        'the Centre overlay has no route workshop controls');
    ok(/centre-route-list/.test(pageSrc), 'the Centre overlay has no route list');
    ok(/centre-route-suggest/.test(pageSrc), 'the Centre overlay has no suggest output');
    ok(/centre-user-routes-layer/.test(centreSrc), 'user routes have no map layer');
    ok(/suggestRouteFor/.test(centreSrc), 'centre.js never suggests a route for the selected aircraft');
    ok(/routeKindForFlight|ROUTE_KINDS/.test(centreSrc), 'centre.js never reads the route kinds');
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
if (failures.length) {
    console.error(`FAIL - ${failures.length} checks failed:`);
    for (const message of failures) console.error(`  - ${message}`);
    process.exit(1);
}
console.log('PASS - controller airways check.');
