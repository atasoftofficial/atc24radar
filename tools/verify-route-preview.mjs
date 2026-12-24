#!/usr/bin/env node
import { radarSourceText } from './radarSource.mjs';
/*
 * verify-route-preview.mjs - the filed-route-ahead contract.
 *
 * A flight with filed waypoints shows where it is going: a thin line from the
 * symbol through the waypoints still AHEAD of it to the arrival field, with
 * the next one named - on the radar (toggleable in Settings) and in the
 * aircraft panel. The follow page keeps the followed aircraft in view and
 * marks it unmistakably, and says WHAT it is waiting for when there is no
 * match yet instead of looking broken.
 *
 * The failures this guards against:
 *   - a waypoint already behind the aircraft drawn ahead of it again (the
 *     cursor must walk forward with advanceCursor, never restart);
 *   - legs rebuilt from scratch every poll (route text unchanged = walk on);
 *   - a preview for an aircraft on the ground, without a plan, or whose plan
 *     names no known fix;
 *   - a route string in any of the separators pilots file (dots, dashes,
 *     commas) collapsing to nothing;
 *   - the follow view losing the aircraft after one manual pan and never
 *     coming back (the reported "takip etmiyor");
 *   - the followed aircraft looking like every other contact (the reported
 *     "isaretlemiyor");
 *   - a toggle that exists in Settings but is never read, or read but never
 *     wired to the layer.
 *
 * Run from the project root:
 *   node tools/verify-route-preview.mjs
 */
import fs from 'node:fs';

const failures = [];
const fail = (msg) => failures.push(msg);
const ok = (cond, msg) => { if (!cond) fail(msg); return !!cond; };
const eq = (actual, expected, msg) => ok(actual === expected, `${msg} (got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)})`);

const strip = (file) => fs.readFileSync(file, 'utf8')
    .replace(/^export \{[\s\S]*?\};?/gm, '')
    .replace(/^export default/gm, 'const __default =')
    .replace(/^export /gm, '');
// routePreview.js imports its helpers from flightPlanCore.js; in Node both
// sources are concatenated instead, with the import line dropped.
const stripPreview = (file) => strip(file)
    .replace(/^import[\s\S]*?from\s+'[^']+';/m, '')
    // NM_TO_UNITS already comes from flightPlanCore.js above.
    .replace(/^const NM_TO_UNITS.*$/m, '');

const previewNs = new Function(`${strip('src/flightPlanCore.js')}\n${stripPreview('src/routePreview.js')}\nreturn { createRoutePreview, fixToWorld, aircraftToWorld, distanceNm };`)();
const { createRoutePreview, fixToWorld, aircraftToWorld } = previewNs;
const fixes = new Function(`${strip('src/data/fixes.js')}\nreturn fixes;`)();
const grounds = new Function(`${strip('src/data/GroundOffsets.js')}\nreturn __default;`)();

const fixIndex = new Map(fixes.map((f) => [String(f.identifier).toUpperCase(), f]));
const airportPoints = {};
for (const [code, g] of Object.entries(grounds || {})) {
    if (g && Number.isFinite(Number(g.x)) && Number.isFinite(Number(g.y))) {
        airportPoints[String(code).toUpperCase()] = { x: Number(g.x), y: Number(g.y) };
    }
}
const deps = { fixIndex, airportPoints };

// One airborne contact with a dash-joined filed route, placed before the
// first fix so the whole route is ahead of it.
function feedAt(x, y, route, extra = {}) {
    return {
        'TEST-1': {
            position: { x: Math.round(x * 100), y: Math.round(y * 100) },
            isOnGround: false,
            heading: 90,
            speed: 250,
            flightPlan: { callsign: 'TEST-1', departing: 'IRFD', arriving: 'ITKO', route },
            ...extra,
        },
    };
}
const MOGTA = fixToWorld(fixIndex.get('MOGTA'));
const LOGAN = fixToWorld(fixIndex.get('LOGAN'));
const KUNAV = fixToWorld(fixIndex.get('KUNAV'));
const ROUTE = 'IRFD 25L-MOGTA-LOGAN-KUNAV ITKO';
const IRFD_PT = airportPoints.IRFD;
// A point a fraction t along a -> b: really on the leg being measured.
const along = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
// Just off the departure field, outbound on the IRFD -> MOGTA leg: the whole
// route is ahead.
const START = along(IRFD_PT, MOGTA, 0.05);
// Just past MOGTA on the MOGTA -> LOGAN leg: MOGTA is flown, LOGAN is next.
// (t = 0.2: past the end of the inbound leg, but still outside the 3 NM
// capture sphere of the next fix on this short leg.)
const PAST_MOGTA = along(MOGTA, LOGAN, 0.2);

// ---------------------------------------------------------------------------
// 1. A filed route draws ahead: aircraft -> fixes -> arrival field
// ---------------------------------------------------------------------------
{
    const preview = createRoutePreview();
    const out = preview.update(feedAt(START.x, START.y, ROUTE), deps);
    ok(out.has('TEST-1'), 'an airborne flight with filed waypoints has no preview');
    const item = out.get('TEST-1');
    ok(item && item.points.length >= 4, `the preview is not aircraft -> fixes -> field (${item ? item.points.length : 0} points)`);
    eq(item.nextFix, 'MOGTA', `the next waypoint is not the first fix ahead (${item.nextFix})`);
    ok(Number.isFinite(item.nextNm) && item.nextNm > 0, 'the next waypoint has no distance');
    // The arrival field closes the line.
    const last = item.points[item.points.length - 1];
    const itko = airportPoints.ITKO;
    ok(itko && Math.abs(last.x - itko.x) < 0.01 && Math.abs(last.y - itko.y) < 0.01,
        'the preview line does not end at the arrival field');
}

// ---------------------------------------------------------------------------
// 2. The cursor walks forward - a flown waypoint is never drawn ahead again
// ---------------------------------------------------------------------------
{
    const preview = createRoutePreview();
    preview.update(feedAt(START.x, START.y, ROUTE), deps);
    // Index 0 is the fixed origin (departure field); the first fix sits at 1.
    eq(preview.snapshot().get('TEST-1'), 1, 'the cursor did not start on the first fix');
    const out = preview.update(feedAt(PAST_MOGTA.x, PAST_MOGTA.y, ROUTE), deps);
    eq(out.get('TEST-1').nextFix, 'LOGAN', 'a flown waypoint is still drawn ahead of the aircraft');
    // Same route text = legs are not rebuilt (one Map lookup, not a re-split).
    const before = preview.snapshot().get('TEST-1');
    preview.update(feedAt(PAST_MOGTA.x, PAST_MOGTA.y, ROUTE), deps);
    eq(preview.snapshot().get('TEST-1'), before, 'the cursor moved without the aircraft moving');
}

// ---------------------------------------------------------------------------
// 3. Nothing to draw: on ground, no plan, no known fix, empty route
// ---------------------------------------------------------------------------
{
    const preview = createRoutePreview();
    ok(!preview.update(feedAt(START.x, START.y, ROUTE, { isOnGround: true }), deps).has('TEST-1'),
        'an aircraft on the ground has a route preview');
    const noplan = feedAt(START.x, START.y, ROUTE);
    delete noplan['TEST-1'].flightPlan;
    ok(!preview.update(noplan, deps).has('TEST-1'), 'an aircraft without a plan has a route preview');
    ok(!preview.update(feedAt(START.x, START.y, 'GPS DIRECT'), deps).has('TEST-1'),
        '"GPS DIRECT" produced a route preview');
    ok(!preview.update(feedAt(START.x, START.y, 'RW33 POPPY3.XYZ IRFD'), deps).has('TEST-1'),
        'a route with no known fix produced a route preview');
    // A re-filed route rebuilds: the old cursor cannot point into new legs.
    preview.update(feedAt(START.x, START.y, ROUTE), deps);
    const changed = preview.update(feedAt(START.x, START.y, 'IRFD DINER-ALLRY ITKO'), deps);
    ok(changed.has('TEST-1') && changed.get('TEST-1').nextFix === 'DINER',
        'a re-filed route did not rebuild the preview');
}

// ---------------------------------------------------------------------------
// 4. Wiring: radar layer, Settings toggle, panel line
// ---------------------------------------------------------------------------
{
    const mainSrc = radarSourceText();
    const pageSrc = fs.readFileSync('index.php', 'utf8');
    ok(/from '\.\/routePreview\.js\?v=/.test(mainSrc), 'main.js does not import the route preview module');
    ok(/route-preview-layer/.test(mainSrc), 'main.js has no route-preview layer');
    ok(/atasoft_route_preview/.test(mainSrc), 'the preview toggle is never read in main.js');
    ok(/route-preview-toggle/.test(pageSrc), 'Settings has no route preview toggle');
    ok(/route-preview-toggle/.test(mainSrc), 'main.js never wires the route preview toggle');
    ok(/Next waypoint|nextFix/.test(mainSrc), 'the aircraft panel shows no next waypoint');
    const css = fs.readFileSync('public/style.css', 'utf8');
    ok(/route-preview/.test(css), 'the preview line has no styling');
}

// ---------------------------------------------------------------------------
// 5. Follow page: never lose the aircraft, mark it, say what is waited for
// ---------------------------------------------------------------------------
{
    const followSrc = fs.readFileSync('src/followFlight.js', 'utf8');
    const scopeSrc = fs.readFileSync('src/plannerScope.js', 'utf8');
    // After a manual pan the view re-follows by itself once the aircraft
    // leaves the viewport - tracking is not lost to one drag.
    ok(/isAircraftVisible/.test(scopeSrc), 'plannerScope cannot tell whether an aircraft is on screen');
    ok(/isAircraftVisible/.test(followSrc), 'the follow page never checks whether the aircraft is still on screen');
    // The followed contact is unmistakable, not just "selected".
    ok(/planner-plane-followed/.test(scopeSrc), 'plannerScope has no followed-aircraft marking');
    ok(/followedKey/.test(followSrc), 'the follow page never names the followed aircraft to the scope');
    const followCss = fs.readFileSync('public/style-follow.css', 'utf8');
    ok(/planner-plane-followed/.test(followCss), 'the followed marking has no styling');
    // No match yet: the page says who it is waiting for and how many are
    // online, instead of a bare "waiting for the aircraft".
    ok(/waitingFor/.test(followSrc), 'the follow page never says what it is waiting for');
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
if (failures.length) {
    console.error(`FAIL - ${failures.length} checks failed:`);
    for (const message of failures) console.error(`  - ${message}`);
    process.exit(1);
}
console.log('PASS - route preview and follow view re-check.');
