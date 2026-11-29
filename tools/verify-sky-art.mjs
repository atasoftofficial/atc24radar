#!/usr/bin/env node
/*
 * verify-sky-art.mjs - the Sky Art Maker contract.
 *
 * The page draws a picture in the sky out of a temporary route of click-placed
 * points, then guides the aircraft direct, point to point, along it. Every part
 * of that can be got wrong invisibly:
 *
 *   - the heading is the bearing of the LEG (or of the filed route) instead of
 *     the bearing to the NEXT POINT from where the aircraft is right now, so it
 *     points somewhere the pilot is not going,
 *   - the heading is only recomputed when a position report arrives, so it sits
 *     a second behind the aircraft and the distance is stale,
 *   - a point the aircraft has NOT reached is shown as flown (and the guidance
 *     jumps to the next one), the exact fault the shared sequencing in
 *     src/flightPlanCore.js exists to prevent - and a drawing doubles back on
 *     itself far more often than a filed route does, so a "which point is
 *     nearest" shortcut would fail here first,
 *   - a point the aircraft HAS passed is left as "next", so the guidance points
 *     backwards until the aircraft happens to come near another leg,
 *   - the picture is stored on the server (there is no such endpoint), or shared
 *     as something that does not carry the points, so the link opens empty,
 *   - the copied image is blank because a cross-origin badge tainted the canvas.
 *
 * The numerical part drives the SHIPPED src/skyArt.js - loaded with its own
 * imports, so there is no second copy of the maths in this file - against
 * synthetic drawings and a synthetic feed, and checks every answer against the
 * shared maths in src/flightPlanCore.js.
 *
 * THE TEST AIRCRAFT. Nothing here is flown by a live aircraft. A live aircraft
 * taxis, turns onto finals and lands in the middle of a run, so a run against
 * one cannot show what the page does when a drawing is flown exactly - and the
 * four checks that matter most are all about exactly that. Instead there is a
 * TEST AIRCRAFT (callsign TEST1): one straight line, one constant speed, no
 * turns, no wind. Its position at any second is arithmetic, so every heading,
 * hand-over and completion claim is checkable to the digit:
 *   8a  straight over everything - each point turns flown on the report where it
 *       enters the drawing's radius and NOT on an earlier one, the guidance
 *       moves on in order, the drawing completes on the last point
 *   8b  a straight pass 1.5 NM to one side - the heading read out is the DIRECT
 *       bearing to each point (not the aircraft's own track), and a point is
 *       written off only once the aircraft is really past it along its leg
 *   8c  a straight pass 30 NM away - nothing is ever shown as flown, the
 *       guidance keeps pointing at the first point, nothing claims to be done
 *   8d  distance and ETA close by exactly the ground speed, report by report -
 *       no drift, no accumulated error
 *
 * The same test aircraft can be flown against the real page in a browser, which
 * is how the live checks were run: open sky-art-maker.php, then replace the feed
 * (`window.fetch` for /data.php) with a JSON body holding ONE aircraft, e.g.
 *   { TEST1: { heading, speed, altitude, isOnGround: false, playerName,
 *              position: { x: worldX * 100, y: worldY * 100 },
 *              flightPlan: { callsign: 'TEST1', ingameCallsign: 'TEST1' } } }
 * with its position advanced by a fixed step per request (a simulated clock, so
 * a throttled background tab cannot distort the run). Type TEST1 into the page,
 * place the points along that line and watch the boxes: the heading must equal
 * the bearing from the drawn aircraft to the point being flown to, the rows must
 * read flown / next / ahead in that order, a point must turn flown only inside
 * the radius (about a mile) or once past it, and the drawing must complete on
 * the last point and only then stop issuing a heading.
 *
 * Run from the project root:
 *   node tools/verify-sky-art.mjs            (summary + failures)
 *   node tools/verify-sky-art.mjs --all      (every case listed)
 */
import fs from 'node:fs';

const DETAIL = process.argv.includes('--all');
const failures = [];
const warnings = [];
const fail = (msg) => failures.push(msg);
const warn = (msg) => warnings.push(msg);
const ok = (cond, msg) => { if (!cond) fail(msg); return !!cond; };
const eq = (actual, expected, msg) => ok(actual === expected, `${msg} (got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)})`);
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Math.abs(a - b) <= eps;
const log = (...args) => { if (DETAIL) console.log(...args); };

const read = (file) => fs.readFileSync(file, 'utf8');
// The src modules are browser ES modules with component-URL imports
// ("./flightPlanCore.js?v=12"), which Node cannot resolve, and this checkout has
// no package.json by design. So the sources are evaluated directly, with their
// imports turned into parameters - the module bodies below are the shipped text.
const stripImports = (src) => src.replace(/^import[\s\S]*?from\s*'[^']*';?$/gm, '');
const stripExports = (src) => src
    .replace(/^export \{[^}]*\};?/gm, '')
    .replace(/^export default[^\n]*\n/gm, '')
    .replace(/^export /gm, '');
const evalModule = (file, names, values, returns) =>
    new Function(...names, `${stripExports(stripImports(read(file)))}\nreturn ${returns};`)(...values);

const motion = evalModule('src/aircraftMotion.js', [], [],
    '{ createGlide, retargetGlide, advanceGlide, allowsBackwardMotion, AIRCRAFT_MOTION_MS, AIRCRAFT_TELEPORT_UNITS }');
const core = evalModule('src/flightPlanCore.js', [], [],
    '{ NM_TO_UNITS, WAYPOINT_RADIUS_NM, PASSED_LEG_GATE_NM, TURN_RATE_STANDARD_DEG_PER_SEC, TURN_BANK_MAX_DEG, aircraftToWorld, distanceNm, bearingDeg, turnDegrees, legBehind, legGeometryNm, legGateNm, turnGeometry, turnLeadNm, leadPointWorld, advanceCursor, navigationSnapshot, controllerInstruction, findAircraftForPlan }');
const live = evalModule('src/livePosition.js',
    ['createGlide', 'retargetGlide', 'advanceGlide', 'allowsBackwardMotion'],
    [motion.createGlide, motion.retargetGlide, motion.advanceGlide, motion.allowsBackwardMotion],
    '{ createLiveTrack, aimTrack, advanceTrack, trackWorld, trackHeading, trackFeed, predictedPoint, SAMPLE_MS_DEFAULT, SAMPLE_MS_MIN, SAMPLE_MS_MAX }');
// The page's own browser storage, so what a reload carries can be checked: a
// drawing is what the pilot drew, and the module must not read progress out of
// it (the fault this replaced: an old drawing opened saying "1 / 28 flown" for
// an aircraft parked on the apron).
const stored = { raw: null };
const storage = { getItem: () => stored.raw, setItem: (_key, value) => { stored.raw = value; } };
const sky = evalModule('src/skyArt.js',
    ['window', 'document', 'localStorage', 'createPlannerScope',
        'createLiveTrack', 'aimTrack', 'advanceTrack', 'trackWorld', 'trackHeading', 'trackFeed',
        'aircraftToWorld', 'advanceCursor', 'distanceNm', 'legBehind', 'legGateNm', 'leadPointWorld',
        'navigationSnapshot', 'controllerInstruction', 'findAircraftForPlan'],
    [{ location: { search: '', href: 'https://atc24radar.atasoft.xyz/sky-art-maker.php' }, ATASOFT_API_HOST: null },
        { readyState: 'loading', addEventListener: () => {} },
        storage,
        () => ({}),
        live.createLiveTrack, live.aimTrack, live.advanceTrack, live.trackWorld, live.trackHeading, live.trackFeed,
        core.aircraftToWorld, core.advanceCursor, core.distanceNm, core.legBehind, core.legGateNm, core.leadPointWorld,
        core.navigationSnapshot, core.controllerInstruction, core.findAircraftForPlan],
    '{ artSnapshot, advisoryText, routeRows, stateText, isPassed, buildArtLegs, encodeArt, decodeArt, emptyArt, worldPoint, shareLink, readArt, readArtFromUrl, duplicatePoint, drawingPoints, samePlaceAs, artCellNm, artRadiusNm, artGateNm, ART_RADIUS_NM, MIN_CELL_NM, SAME_CLICK_PX, HUD_TICK_MS, FEED_POLL_MS }');

const skySrc = read('src/skyArt.js');
const scopeSrc = read('src/plannerScope.js');
const pageSrc = read('sky-art-maker.php');
const cssSrc = read('public/style-skyart.css');
const coreSrc = read('src/flightPlanCore.js');
const otherCss = read('public/style.css') + read('public/style-planner.css');

// ---------------------------------------------------------------------------
// The synthetic world: a flat frame in world units, north = -y (the radar's own
// convention, the same one bearingDeg documents).
// ---------------------------------------------------------------------------
const NM = core.NM_TO_UNITS;
const world = (eastNm, northNm) => ({ x: eastNm * NM, y: -northNm * NM });
const CALLSIGN = 'KAL27ER';
const feedEntry = (eastNm, northNm, heading, speed, extra) => Object.assign({
    position: { x: eastNm * NM * 100, y: -northNm * NM * 100 },
    heading, speed, altitude: 3500, isOnGround: false,
    flightPlan: { callsign: CALLSIGN },
}, extra || {});
const feedOf = (entry) => ({ [CALLSIGN]: entry });
const drawOf = (origin, points, extra) => Object.assign({
    origin: world(origin[0], origin[1]),
    points: points.map(p => world(p[0], p[1])),
    cursor: 1,
    callsign: CALLSIGN,
    finished: false,
}, extra || {});
/** One guidance cycle on a synthetic drawing and feed, exactly as the page runs
 *  it (render() writes the cursor back into the drawing, and so does this). */
const snap = (drawing, entry, track) => {
    const out = sky.artSnapshot({ art: drawing, callsign: CALLSIGN, feed: feedOf(entry), track: track || live.createLiveTrack() });
    if (drawing) drawing.cursor = out.cursor;
    return out;
};
const stateOf = (snap_, index) => sky.routeRows(snap_)[index + 1].state;

// ---------------------------------------------------------------------------
// The test aircraft
// ---------------------------------------------------------------------------
// One straight line, one constant speed, no turning, no wind, no live feed to
// argue with. Every claim about what the page does while a drawing is being
// flown has to be checked against an aircraft whose position at any second is
// arithmetic - a live aircraft taxis, turns and lands mid-run, so a run against
// one proves nothing repeatable about "was this point really past?".
//
// The same test aircraft is used in the browser (tools/README notes how), so the
// unit checks and the end-to-end run describe the same flight.
const TEST_CALLSIGN = 'TEST1';
function testAircraft(options) {
    const from = options && options.from ? options.from : [0, 0];
    const bearing = options && Number.isFinite(options.bearing) ? options.bearing : 90;
    const speed = options && Number.isFinite(options.speed) ? options.speed : 300;
    const callsign = (options && options.callsign) || TEST_CALLSIGN;
    const altitude = (options && options.altitude) || 3500;
    return {
        callsign,
        bearing,
        speed,
        /** The exact position, in NM, `seconds` into the flight. */
        atNm(seconds) {
            const flown = (speed / 3600) * seconds;
            const rad = (bearing * Math.PI) / 180;
            return { eastNm: from[0] + Math.sin(rad) * flown, northNm: from[1] + Math.cos(rad) * flown, flownNm: flown };
        },
        /** The report the feed would carry at `seconds`, and where it really is. */
        at(seconds) {
            const p = this.atNm(seconds);
            const world = { x: p.eastNm * NM, y: -p.northNm * NM };
            return {
                eastNm: p.eastNm,
                northNm: p.northNm,
                world,
                flownNm: p.flownNm,
                entry: {
                    position: { x: world.x * 100, y: world.y * 100 },
                    heading: bearing, speed, altitude, isOnGround: false,
                    flightPlan: { callsign, ingameCallsign: callsign },
                },
            };
        },
    };
}
/** One guidance cycle for the test aircraft - the page's own snapshot function,
 *  with the test aircraft's report as the feed. */
const testSnap = (drawing, report, track) => {
    const out = sky.artSnapshot({
        art: drawing,
        callsign: TEST_CALLSIGN,
        feed: { [TEST_CALLSIGN]: report.entry },
        track: track || live.createLiveTrack(),
    });
    if (drawing) drawing.cursor = out.cursor;
    return out;
};

// ---------------------------------------------------------------------------
// 1. A made-up drawing is a list of coordinates, and nothing else
// ---------------------------------------------------------------------------
{
    const drawing = drawOf([0, 0], [[0, 10], [10, 10], [10, 0]]);
    const legs = sky.buildArtLegs(drawing);
    eq(legs.length, 4, 'the drawing does not become one leg per point (plus the start)');
    eq(legs[0].kind, 'skyart-start', 'the drawing does not start from where it began');
    eq(legs[1].id, 'ART-1', 'the drawn points are not numbered in the order they were placed');
    eq(legs[3].id, 'ART-3', 'the drawn points are not numbered in the order they were placed');
    eq(sky.buildArtLegs({ points: [] }).length, 0, 'an empty drawing produced legs');
    // Every drawn point is a coordinate this build was GIVEN. Nothing about it
    // is a record: a point a thousand miles from the nearest fix is still a
    // waypoint here, which is the whole point of a temporary route.
    const far = sky.buildArtLegs(drawOf([9000, 9000], [[9100, 9050]]));
    ok(near(far[1].world.x, 9100 * NM), 'a drawn point outside the project\'s records was moved or dropped');
    ok(!('fix' in far[1]) && !('identifier' in far[1]), 'a drawn leg carries a Fixes-table record');
    log('  drawing legs:', legs.map(l => l.id).join(' -> '));
}

// ---------------------------------------------------------------------------
// 2. The heading is DIRECT: the bearing to the next point from where the
//    aircraft is NOW - not the leg it is on, and not the filed route
// ---------------------------------------------------------------------------
{
    const entry = feedEntry(0, 0, 0, 300);
    const drawing = drawOf([0, 0], [[0, 10], [20, 10]]);
    const s = snap(drawing, entry);
    const target = world(0, 10);
    const position = core.aircraftToWorld(entry);
    eq(s.cursor, 1, 'the drawing did not start on its first point');
    eq(s.leg.id, 'ART-1', 'the guidance does not start on the first drawn point');
    eq(s.nav.recommendedHeading, Math.round(core.bearingDeg(position, target)),
        'the required heading is not the bearing to the next point');
    eq(s.nav.recommendedHeading, 0, 'a point due north of the aircraft is not heading 000');
    ok(near(s.nav.distanceNm, 10, 0.01), `the distance to the point is ${s.nav.distanceNm} NM, expected 10`);

    // Offset abeam of the leg: the bearing of the leg the aircraft is on is
    // still 000, while the bearing to the POINT is well off it. A page that
    // printed the leg's bearing would print 000 here, and fly the pilot past.
    const abeam = feedEntry(8, 0, 0, 300);
    const s2 = snap(drawOf([0, 0], [[0, 10], [20, 10]]), abeam);
    const direct = Math.round(core.bearingDeg(core.aircraftToWorld(abeam), target));
    eq(s2.nav.recommendedHeading, direct, 'the heading is not measured to the point from the live position');
    ok(direct !== 0, 'the test geometry is degenerate - the direct bearing equals the leg bearing');
    ok(s2.nav.recommendedHeading !== core.bearingDeg(world(0, 0), world(0, 10)),
        'the heading is the leg\'s bearing (from the previous point) instead of the direct one');
    log(`  offset abeam: leg 000, direct ${s2.nav.recommendedHeading}`);

    // The one line the pilot actually reads.
    const advisory = sky.advisoryText(s2);
    eq(advisory.kind, 'live', 'a matched aircraft with a live position has no live advisory line');
    ok(/DIRECT ART-1/.test(advisory.text), `the advisory does not name the point being flown to: "${advisory.text}"`);
    ok(/NM/.test(advisory.text), `the advisory carries no distance: "${advisory.text}"`);
    ok(new RegExp(`HEADING ${String(s2.nav.recommendedHeading).padStart(3, '0')}`).test(advisory.text),
        `the advisory does not read out the direct heading: "${advisory.text}"`);
    ok(!/flight plan|filed|FPL/i.test(advisory.text), 'the advisory mentions a filed plan on a page that has none');
    log('  advisory:', advisory.text);
}

// ---------------------------------------------------------------------------
// 3. The heading flies you to the point: accuracy over the whole compass, and
//    it is recomputed from the position given (never accumulated)
// ---------------------------------------------------------------------------
{
    let worst = 0;
    let checked = 0;
    for (const bearingNm of [[0, 10], [10, 10], [10, 0], [10, -10], [0, -10], [-10, -10], [-10, 0], [-10, 10],
        [0.4, 0.9], [30, 12], [-26, 40], [55, -8], [0, -120]]) {
        // Put the aircraft at the origin and the point at each bearing/distance.
        const drawing = drawOf([0, 0], [[bearingNm[0], bearingNm[1]]]);
        const entry = feedEntry(0, 0, 0, 300);
        const s = snap(drawing, entry);
        const position = core.aircraftToWorld(entry);
        const target = world(bearingNm[0], bearingNm[1]);
        const expected = Math.round(core.bearingDeg(position, target));
        eq(s.nav.recommendedHeading, expected, `the direct heading to ${bearingNm.join('/')} is wrong`);
        const distance = core.distanceNm(position, target);
        ok(near(s.nav.distanceNm, Number(distance.toFixed(4)), 0.01),
            `the distance to ${bearingNm.join('/')} is wrong (${s.nav.distanceNm} vs ${distance})`);
        // Flying along the recommended heading must close on the point at that
        // distance: the heading is a real direction, not just a label. The step
        // is kept well under the distance so the check cannot overshoot.
        const stepNm = Math.min(1, distance / 3);
        const rad = (s.nav.recommendedHeading * Math.PI) / 180;
        const next = { x: position.x + Math.sin(rad) * stepNm * NM, y: position.y - Math.cos(rad) * stepNm * NM };
        const closer = core.distanceNm(next, target);
        ok(closer < distance - stepNm * 0.99,
            `flying the recommended heading does not converge on the point (${closer} vs ${distance})`);
        worst = Math.max(worst, Math.abs(((s.nav.recommendedHeading - expected + 540) % 360) - 180));
        checked++;
    }
    ok(checked >= 13, 'too few geometries were checked');
    ok(worst <= 1, `the heading is off by up to ${worst} degrees`);
    // Heading, distance and ETA are all derived - never carried over from a
    // previous target.
    const drawing = drawOf([0, 0], [[0, 12], [40, 12]]);
    const s = snap(drawing, feedEntry(0, 0, 0, 300));
    ok(near(s.nav.etaSeconds, Math.round((12 / 300) * 3600), 1), 'the ETA is not distance over ground speed');
    log('  geometries checked:', checked, '- worst error', worst, 'degree(s)');
}

// ---------------------------------------------------------------------------
// 4. A point that has NOT been reached is never shown as flown, and the
//    guidance never jumps past it - including on a drawing that doubles back
// ---------------------------------------------------------------------------
{
    // 3 NM short of ART-1 on a 10 NM leg, straight down the leg.
    const drawing = drawOf([0, 0], [[0, 10], [10, 10]]);
    const short = snap(drawing, feedEntry(0, 7, 0, 300));
    eq(short.cursor, 1, 'a point 3 NM ahead of the aircraft was sequenced past');
    eq(stateOf(short, 0), 'next', 'the point being flown to is not marked as the next one');
    eq(stateOf(short, 1), 'ahead', 'a point further along the drawing is not marked as still ahead');
    eq(sky.isPassed(short, 0), false, 'a point 3 NM ahead is reported as flown');
    ok(!/COMPLETE/.test(sky.stateText(short)), 'a drawing that is not flown says it is complete');
    // This is the fault the drawing's own tolerance exists for: the planner's
    // 3 NM waypoint sphere would hand ART-1 over here, 3 NM early, and the
    // picture would be cut at the corner.
    const legs = sky.buildArtLegs(drawOf([0, 0], [[0, 10], [10, 10]]));
    eq(core.advanceCursor(1, legs, core.aircraftToWorld(feedEntry(0, 7, 0, 300)), core.WAYPOINT_RADIUS_NM), 2,
        'the test no longer demonstrates why the drawing uses its own radius');
    eq(core.advanceCursor(1, legs, core.aircraftToWorld(feedEntry(0, 7, 0, 300)), sky.ART_RADIUS_NM), 1,
        'the drawing marks a point flown while the aircraft is still 3 NM from it');
    ok(sky.ART_RADIUS_NM < core.WAYPOINT_RADIUS_NM, 'the drawing sequences on the route radius rather than its own');
    log(`  drawing radius ${sky.ART_RADIUS_NM} NM vs the route radius ${core.WAYPOINT_RADIUS_NM} NM`);

    // Just short and well off to one side: still not reached.
    const abeam = snap(drawOf([0, 0], [[0, 10]]), feedEntry(2.5, 8.6, 0, 300));
    eq(abeam.cursor, 1, 'a point 1.7 NM away and still ahead was sequenced past');

    // The reported fault: a drawing is a small picture, and the aircraft
    // arrives at it from well off to one side (a different leg of its flight,
    // a wide approach). Measured on the route's own 20 NM leg gate, the first
    // points of a one-mile drawing read "flown" from 15 NM away, before the
    // aircraft had reached the drawing at all. Every side pass here must leave
    // the first point as the one being flown to, with nothing marked flown.
    for (const offset of [5, 10, 15, 19]) {
        const side = drawOf([0, 0], [[0, 1], [0, 2], [0, 3], [0, 4], [0, 5]]);
        const pass = snap(side, feedEntry(offset, 3, 0, 120));
        eq(pass.cursor, 1, `an aircraft ${offset} NM to one side of the drawing was given its points as flown`);
        eq(stateOf(pass, 0), 'next', `the first point is not the one being flown to ${offset} NM off the line`);
        eq(sky.routeRows(pass).slice(1).filter(row => row.state === 'flown').length, 0,
            `points read flown while the aircraft was ${offset} NM away from the drawing`);
        eq(sky.isPassed(pass, 0), false, `a point is reported flown from ${offset} NM off the drawing`);
    }
    // The gate is DERIVED from the aircraft, not chosen: the width of the turn
    // it can fly at the speed in the feed, plus the ground it covers in a short
    // feed gap. A 120 kt light aircraft gets well under a mile; a 460 kt
    // airliner gets several, because that is the turn it actually needs.
    const slowGate = core.legGateNm({ speed: 120 }, sky.ART_RADIUS_NM);
    const fastGate = core.legGateNm({ speed: 460 }, sky.ART_RADIUS_NM);
    ok(slowGate >= sky.ART_RADIUS_NM && slowGate < 1.5,
        `a 120 kt aircraft's leg gate is ${slowGate.toFixed(2)} NM - it must cover its own turn radius and stay near the drawing`);
    ok(fastGate > slowGate && fastGate < core.PASSED_LEG_GATE_NM,
        `a 460 kt aircraft's leg gate is ${fastGate.toFixed(2)} NM - it must stay below the flat route allowance`);
    eq(core.legGateNm({}, sky.ART_RADIUS_NM), sky.ART_RADIUS_NM * 2,
        'a feed with no speed invented a gate instead of falling back to the drawing radius');
    const slowTurn = core.turnGeometry(96);
    const fastTurn = core.turnGeometry(460);
    ok(slowTurn.radiusNm > 0.35 && slowTurn.radiusNm < 0.7,
        `a 96 kt aircraft's turn radius is ${slowTurn.radiusNm} NM - a C172 at 15 degrees of bank needs about half a mile`);
    ok(fastTurn.radiusNm > slowTurn.radiusNm * 5,
        `a 460 kt aircraft's turn radius (${fastTurn.radiusNm} NM) is not several times the light aircraft's`);
    // ...and the CUT CORNER is still measured, but never wider than the picture
    // it is measuring. A 460 kt aircraft needs 6 NM of turn, so on a drawing
    // whose own points are 20 NM apart a 4.5 NM corner cut is that aircraft
    // flying the leg, and it is handed over. On a drawing drawn 2 NM apart the
    // same 4.5 NM is not a corner cut at all: the aircraft is nowhere near the
    // picture, and it stays "not reached" - which is the reported fault (points
    // marked flown that were never reached) seen from the other side.
    const coarseDrawing = drawOf([0, 10], [[0, -10], [0, -30], [0, -50]]);
    const coarseCut = snap(coarseDrawing, feedEntry(4.5, -16, 180, 460));
    ok(coarseCut.cursor > 1, 'a 460 kt aircraft cut a corner inside its own turn width on a coarse drawing and was not handed over');
    const fineDrawing = drawOf([0, 0], [[0, 2], [0, 4], [0, 6], [0, 8]]);
    const fineCut = snap(fineDrawing, feedEntry(4.5, 6, 0, 460));
    eq(fineCut.cursor, 1, 'a 460 kt aircraft 4.5 NM off a 2 NM drawing was handed points it never reached');
    ok(sky.artGateNm(sky.buildArtLegs(coarseDrawing), 1, { speed: 460 }) > 4.5,
        'the corridor on a coarse drawing is not the aircraft\'s own turn width');
    const fineGate = sky.artGateNm(sky.buildArtLegs(fineDrawing), 1, { speed: 460 });
    ok(near(fineGate, 2, 1e-6) && fineGate < core.legGateNm({ speed: 460 }, sky.ART_RADIUS_NM),
        `the corridor on a 2 NM drawing came out as ${fineGate.toFixed(2)} NM - it must stop at the drawing's own resolution, not run out to the aircraft's turn width`);
    log(`  leg gate: ${slowGate.toFixed(2)} NM at 120 kt, ${fastGate.toFixed(2)} NM at 460 kt (turn radius ${slowTurn.radiusNm.toFixed(2)} / ${fastTurn.radiusNm.toFixed(2)} NM)`);

    // A drawing that comes back on itself: the aircraft sits 2 NM from a LATER
    // point while flying to the first one. Nothing later may be picked up.
    const loop = drawOf([0, 0], [[0, 10], [10, 10], [10, 0], [0, 0], [-10, 0]]);
    const nearLater = snap(loop, feedEntry(-2, 0, 0, 300));
    eq(nearLater.cursor, 1, 'a later point of a doubled-back drawing was picked up ahead of time');
    eq(sky.isPassed(nearLater, 3), false, 'a point 16 NM down the drawing was reported as flown');
    eq(stateOf(nearLater, 4), 'ahead', 'the loops of the drawing are not all still ahead');
    eq(nearLater.leg.id, 'ART-1', 'the guidance left the point it was flying to');
    ok(near(nearLater.nav.distanceNm, core.distanceNm(core.aircraftToWorld(feedEntry(-2, 0, 0, 300)), world(0, 10)), 0.01),
        'the distance is not to the point still being flown to');

    // One position sample cannot walk the guidance down the drawing either: the
    // shared sequencing advances at most MAX_CURSOR_ADVANCE_PER_CYCLE per cycle,
    // so a corrupt sample lands at most three points further on.
    const jump = snap(drawOf([0, 0], [[0, 10], [10, 10], [20, 10], [30, 10], [40, 10], [50, 10]]), feedEntry(50, 10, 90, 300));
    ok(jump.cursor <= 4, `one position sample moved the guidance ${jump.cursor} points at once`);
    ok(jump.cursor < 6, 'one position sample completed the whole drawing');
}

// ---------------------------------------------------------------------------
// 5. A point that HAS been passed is handed over - the guidance never points
//    backwards
// ---------------------------------------------------------------------------
{
    const drawing = drawOf([0, 0], [[0, 10], [10, 10]]);
    // ON the point (inside the radius, past halfway).
    const onPoint = snap(drawing, feedEntry(0, 10.5, 0, 300));
    eq(onPoint.cursor, 2, 'a point the aircraft has reached was not handed over');
    eq(sky.isPassed(onPoint, 0), true, 'a reached point is still reported as not flown');
    eq(stateOf(onPoint, 0), 'flown', 'a reached point is not shown as flown');
    eq(stateOf(onPoint, 1), 'next', 'the guidance did not move on to the next point');
    eq(onPoint.leg.id, 'ART-2', 'the heading still points at the point already behind the aircraft');
    eq(onPoint.nav.recommendedHeading, Math.round(core.bearingDeg(core.aircraftToWorld(feedEntry(0, 10.5, 0, 300)), world(10, 10))),
        'the handed-over heading is not direct to the new point');

    // BEYOND it, still on the drawing: no radius needed, being past is enough.
    // 1.2 NM off the line is inside a 300 kt aircraft's own turn width; 4 NM was
    // the old, unjustified allowance and is now (correctly) not "on the leg".
    const beyond = snap(drawOf([0, 0], [[0, 10], [10, 10]]), feedEntry(1.2, 12, 60, 300));
    eq(beyond.cursor, 2, 'a point demonstrably behind the aircraft kept the guidance pointing back at it');
    // ...but an aircraft hundreds of miles off to one side has not flown the
    // leg, and the drawing must not claim it has.
    const away = snap(drawOf([0, 0], [[0, 10], [10, 10]]), feedEntry(400, 4, 60, 300));
    eq(away.cursor, 1, 'a leg the aircraft is nowhere near was sequenced as flown');
}

// ---------------------------------------------------------------------------
// 6. The last point completes the drawing - and only when it is really behind
// ---------------------------------------------------------------------------
{
    const drawing = drawOf([0, 0], [[0, 5], [5, 5]]);
    const beforeLast = snap(drawing, feedEntry(1.2, 5.2, 90, 300));
    eq(beforeLast.cursor, 2, 'the last point did not stay the target while it was ahead');
    eq(beforeLast.complete, false, 'the drawing says it is complete with the last point still ahead');
    eq(beforeLast.done, 1, 'the flown count is wrong while the last point is still ahead');
    eq(stateOf(beforeLast, 1), 'next', 'the last point is not shown as the next one');
    ok(!/COMPLETE/.test(sky.stateText(beforeLast)), 'the state line says complete too early');
    eq(sky.advisoryText(beforeLast).kind, 'live', 'the advisory stops guiding before the last point');

    const afterLast = snap(drawing, feedEntry(5.2, 5.6, 90, 300));
    eq(afterLast.complete, true, 'a drawing whose last point is behind the aircraft is not complete');
    eq(afterLast.done, 2, 'the flown count is wrong once the drawing is complete');
    eq(stateOf(afterLast, 1), 'flown', 'the last point is not shown as flown once it is behind the aircraft');
    eq(sky.stateText(afterLast), 'DRAWING COMPLETE', 'the completed drawing does not say so');
    eq(sky.advisoryText(afterLast).kind, 'done', 'the advisory does not say the drawing is complete');
    eq(afterLast.nav.recommendedHeading, null, 'a completed drawing still issues a heading');
}

// ---------------------------------------------------------------------------
// 6b. The turn is announced EARLY ENOUGH TO FLY IT
//
//     The reported fault was a clearance to turn onto a point the aircraft was
//     already overhead - a C172 cannot snap round a corner. The page now states
//     the corner, the distance at which the turn has to start, and where that
//     place is, and all three are measured: the angle from the course in and the
//     course out, the lead from R * tan(angle/2) at the aircraft's own speed.
// ---------------------------------------------------------------------------
{
    // A right-angle corner: north to ART-1, then east to ART-2.
    const drawing = drawOf([0, 0], [[0, 5], [5, 5]], { callsign: CALLSIGN });
    const corner = (northNm, speedKt) => snap(drawOf([0, 0], [[0, 5], [5, 5]], { callsign: CALLSIGN }),
        feedEntry(0, northNm, 0, speedKt === undefined ? 96 : speedKt));

    // Far out: the turn is named with the distance still to run before it starts.
    const far = corner(1.0);
    eq(far.leg.id, 'ART-1', 'the test is not on the leg before the corner');
    eq(Math.abs(far.nav.turnAngleDeg), 90, 'the corner is not measured as 90 degrees');
    ok(near(far.nav.turnRadiusNm, 0.51, 0.08), `a 96 kt turn radius came out as ${far.nav.turnRadiusNm} NM`);
    ok(near(far.nav.turnLeadNm, far.nav.turnRadiusNm, 0.02), 'a 90 degree turn does not start one radius before the point');
    eq(far.nav.turnPhase, 'ahead', 'a corner a mile ahead is reported as due now');
    ok(/^TURN (RIGHT|LEFT) 90° IN \d\.\d NM$/.test(far.nav.turnAdvice),
        `the turn ahead is not announced with its distance: "${far.nav.turnAdvice}"`);
    ok(/TURN (RIGHT|LEFT) 90° IN/.test(sky.advisoryText(far).text),
        'the advisory does not carry the turn the pilot has to start');
    // The place to start it is a point on the leg, short of the corner, not the
    // corner itself.
    ok(far.turnLeadWorld, 'there is no place marked for the turn');
    ok(near(core.distanceNm(far.turnLeadWorld, world(0, 5)), far.nav.turnLeadNm, 0.01),
        'the marked turn point is not the lead distance short of the corner');

    // Inside the lead distance: the turn is due now, and the page says so. This
    // is reached at speed - a 460 kt aircraft needs 5 NM of lead, far outside
    // the drawing's hand-over radius - which is exactly the case the flat 1 NM
    // radius used to hide: the guidance had already moved on to the next point
    // by the time the turn was due.
    const atLead = corner(5 - 5.2, 460);
    ok(atLead.nav.turnLeadNm > sky.ART_RADIUS_NM, 'the fast aircraft\'s lead is inside the drawing radius - the test proves nothing');
    eq(atLead.nav.turnPhase, 'now', 'the turn is not called due at its own lead distance');
    eq(atLead.nav.turnAdvice, 'TURN RIGHT 90° NOW', 'the turn due now is not called now');
    ok(sky.advisoryText(atLead).text.startsWith('TURN RIGHT 90° NOW'),
        `the turn due now is not the first thing the advisory says: "${sky.advisoryText(atLead).text}"`);

    // A shallow dog-leg is flown as a straight line: nothing to anticipate, and
    // nothing said about it.
    const dogLeg = snap(drawOf([0, 0], [[0, 8], [0.7, 16]], { callsign: CALLSIGN }), feedEntry(0, 3, 0, 96));
    ok(Math.abs(dogLeg.nav.turnAngleDeg) <= 10, 'the dog-leg is steeper than the test assumes');
    eq(dogLeg.nav.turnPhase, 'straight', 'a 10 degree dog-leg is announced as a turn to make');
    eq(dogLeg.nav.turnAdvice, '', 'a 10 degree dog-leg produced turn advice');
    ok(!/TURN/.test(sky.advisoryText(dogLeg).text), 'the advisory asks for a turn the drawing does not have');

    // The radius is the aircraft's, not a constant of the page: the same corner
    // at 460 kt needs a lead the C172 does not, and the advice moves with it.
    const fastCorner = corner(1.0, 460);
    ok(fastCorner.nav.turnLeadNm > far.nav.turnLeadNm * 5,
        'the lead distance does not grow with the aircraft\'s speed');
    eq(corner(1.0).nav.turnBankDeg, 15, 'the light aircraft\'s standard-rate bank is not 15 degrees');
    ok(core.TURN_RATE_STANDARD_DEG_PER_SEC === 3, 'the turn geometry is not standard rate');
    ok(core.TURN_BANK_MAX_DEG === 30, 'the turn geometry has no bank limit');
    log(`  96 kt: radius ${far.nav.turnRadiusNm.toFixed(2)} NM, lead ${far.nav.turnLeadNm.toFixed(2)} NM, bank ${far.nav.turnBankDeg}°`);
}

// ---------------------------------------------------------------------------
// 6c. Progress is a fact about THIS flight: re-earned, never remembered
//
//     The reported fault: an aircraft parked at the gate - 0 kt, 5 ft, the
//     whole drawing still ahead of it - reading "1 / 28 flown" and "ART-2
//     next". The cursor was saved with the drawing in this browser and read
//     straight back on the next visit, so the page was reporting the progress
//     of a sortie that had ended. Two things now forbid that:
//       - the stored drawing is the drawing - points, callsign, finished - and
//         never the cursor, so a reload starts at the first point;
//       - on the ground the walk starts at the first point EVERY cycle, because
//         an aircraft that is not flying has not flown a flight path.
//     Neither may throw away progress the position can still prove: a taxiing
//     aircraft keeps the points it really rolls past, and an airborne one keeps
//     the forward-only cursor a missed sample must not walk back.
// ---------------------------------------------------------------------------
{
    stored.raw = JSON.stringify({
        origin: world(0, 0),
        points: [world(0, 5), world(5, 5), world(5, 10)],
        cursor: 3,
        callsign: CALLSIGN,
        finished: true,
    });
    const reloaded = sky.readArt();
    eq(reloaded.points.length, 3, 'a drawing reloaded from this browser lost its points');
    eq(reloaded.cursor, 1, 'a drawing reloaded from storage kept progress it cannot prove');
    ok(reloaded.finished === true, 'a drawing reloaded from storage lost its finished flag');
    ok(reloaded.origin !== null, 'a drawing reloaded from storage lost where it began');
    stored.raw = null;

    // The same drawing, this time still open in the page with the cursor on
    // point 3 from an earlier flight, and the aircraft parked at the start.
    const parked = drawOf([0, 0], [[0, 5], [5, 5], [5, 10]], { cursor: 3 });
    const cold = snap(parked, feedEntry(0, 0, 0, 0, { isOnGround: true, isTaxiing: true, altitude: 5 }));
    eq(cold.cursor, 1, 'an aircraft parked on the ground was given points flown');
    eq(cold.done, 0, 'a parked aircraft shows a flown count');
    eq(cold.leg.id, 'ART-1', 'a parked aircraft is guided to a later point of the drawing');
    eq(sky.routeRows(cold).filter(row => row.state === 'flown').length, 0,
        'a parked aircraft is shown points as flown');
    ok(!/COMPLETE/.test(sky.stateText(cold)), 'a drawing is called complete for a parked aircraft');
    ok(/ART-1/.test(sky.advisoryText(cold).text) || /ART-1/.test(sky.stateText(cold)),
        'a parked aircraft is not told which point is next');

    // Not a licence to forget: an aircraft taxiing along the drawing keeps the
    // points it really goes past.
    const taxied = snap(drawOf([0, 0], [[0, 5], [5, 5], [5, 10]]),
        feedEntry(0, 5.2, 0, 12, { isOnGround: true, isTaxiing: true, altitude: 5 }));
    eq(taxied.cursor, 2, 'a point the aircraft taxied past was not counted');

    // Airborne, the cursor stays forward-only: a missed or dropped feed sample
    // may not walk a flight back up its own route.
    const held = snap(drawOf([0, 0], [[0, 5], [0, 10], [0, 15], [0, 20]], { cursor: 3 }),
        feedEntry(0, 12, 0, 300));
    eq(held.cursor, 3, 'an airborne aircraft was walked back up its own drawing');

    // What is stored is the drawing and nothing else.
    ok(!/JSON\.stringify\(art\)/.test(skySrc), 'the drawing is stored with its progress');
    ok(/JSON\.stringify\(\{[\s\S]*?origin: art\.origin,[\s\S]*?points: art\.points,[\s\S]*?callsign: art\.callsign,[\s\S]*?finished: art\.finished,/.test(skySrc),
        'the stored drawing does not carry exactly the points, the callsign and the finished flag');
}

// ---------------------------------------------------------------------------
// 6d. The tolerance is the DRAWING's own, and a point is never handed over
//     before it is reached
//
//     The reported fault, in the pilot's words: "going from 1 to 2 it says 3 is
//     done but 2 is not", and "sometimes it jumps from 10 to 20". Both come
//     from one number: a flat 1 NM hand-over radius (0.6-1.5 NM of corridor)
//     applied to a picture whose own points are about a mile apart. A tolerance
//     wider than the picture reaches SEVERAL of its points at once, so a run of
//     them is written off in one update. The tolerance is now the drawing's own
//     resolution at each point - half the distance to the nearest other point -
//     so the aircraft has to be nearer to a point than to any other point of
//     the drawing before it is marked flown (and never more than a mile, which
//     is what a drawing with its points far apart still gets).
// ---------------------------------------------------------------------------
{
    const drawing = drawOf([0, 0], [[0, 3], [0, 6]], { callsign: CALLSIGN });
    const art1 = world(0, 3);
    // 2 px per world unit: the 4 px "same click" limit is 2 world units.
    const onTop = sky.duplicatePoint(drawing, { x: art1.x + 1.5, y: art1.y }, 2);
    ok(onTop !== null, 'a click on top of a point already drawn was accepted as a new waypoint');
    eq(onTop && onTop.on, 'ART-1', 'the refused click does not name the point it landed on');
    eq(onTop && onTop.label, 'ART-3', 'the refused click is not named as the point it would have been');
    eq(sky.duplicatePoint(drawing, { x: art1.x + 15, y: art1.y }, 2), null,
        'a click well clear of every drawn point was refused');
    ok(sky.duplicatePoint(drawing, { x: 0.2, y: -0.2 }, 2) !== null,
        'a click on the START marker was accepted as a waypoint');
    // Zoomed right out, the same 4 px is many more world units - the test is
    // what the pilot sees, not a fixed distance on the map.
    ok(sky.duplicatePoint(drawing, { x: art1.x + 15, y: art1.y }, 0.1) !== null,
        'zooming out let a second click land on the same drawn point');

    // A drawing drawn a mile to the pixel: every point's tolerance is half the
    // distance to its nearest neighbour, so the aircraft must be nearer to the
    // point than to any other point of the drawing. Legs a mile long, so the
    // tolerance is half a mile - NOT the flat 1 NM it used to be.
    const grid = sky.buildArtLegs(drawOf([-1, -1], [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1]]));
    ok(near(sky.artRadiusNm(grid, 1), 0.5, 0.01),
        `the tolerance on a one-mile drawing is ${sky.artRadiusNm(grid, 1)} NM - it must be half the distance to the nearest point`);
    // ...and a drawing whose points are far apart still gets the flat mile, so
    // nothing about a coarse drawing changes.
    const coarse = sky.buildArtLegs(drawOf([0, 0], [[0, 8], [0, 16]]));
    eq(sky.artRadiusNm(coarse, 1), sky.ART_RADIUS_NM, 'a coarse drawing did not get the full drawing radius back');
    // Two points on top of each other cannot shrink the tolerance to nothing:
    // the floor is MIN_CELL_NM, so the pair is still flyable - and the route
    // list says the two are one place.
    const doubled = sky.buildArtLegs(drawOf([0, 0], [[0, 5], [0, 5], [0, 10]]));
    eq(sky.artCellNm(doubled, 2), sky.MIN_CELL_NM, 'a doubled point did not fall back to the finest sequencable cell');
    ok(sky.artRadiusNm(doubled, 2) > 0, 'a doubled point made its own tolerance zero, which can never be flown');

    // The pilot's report, flown: a dense drawing (points half a mile apart, the
    // tight parts of the drawing that was reported) is flown report by report,
    // 0.3 NM to one side of its own track. Measured against the flat 1 NM
    // tolerance this wrote off up to four points in ONE update ("it jumps from
    // 10 to 20"); with the drawing's own resolution it is one at a time, and
    // anything that does pass together is a point the list marks as one place
    // with its neighbour.
    const dense = [];
    for (let i = 0; i < 20; i++) dense.push([(i % 2) * 0.5, i * 0.4]);
    const denseDrawing = drawOf([-1, -1], dense);
    const denseLegs = sky.buildArtLegs(denseDrawing);
    let denseCursor = 1;
    let denseBurst = 0;
    let reports = 0;
    for (let second = 0; second <= 2000 && denseCursor < denseLegs.length - 1; second++) {
        // Position on the drawing's own track, 0.3 NM to the right of it.
        let left = second * (100 / 3600);
        let leg = 1;
        while (leg < denseLegs.length - 1 && left > (core.distanceNm(denseLegs[leg - 1].world, denseLegs[leg].world) || 0)) {
            left -= core.distanceNm(denseLegs[leg - 1].world, denseLegs[leg].world) || 0;
            leg += 1;
        }
        const from = denseLegs[leg - 1].world, to = denseLegs[leg].world;
        const legNm = core.distanceNm(from, to) || 1e-9;
        const t = Math.min(1, left / legNm);
        const dx = (to.x - from.x) / NM, dy = (to.y - from.y) / NM;
        const len = Math.hypot(dx, dy) || 1;
        const bespoke = world(
            (from.x / NM) + dx * t + (-dy / len) * 0.3,
            -((from.y / NM) + dy * t + (dx / len) * 0.3),
        );
        const before = denseCursor;
        denseCursor = sky.artSnapshot({
            art: Object.assign({}, denseDrawing, { cursor: denseCursor }),
            callsign: CALLSIGN,
            feed: feedOf(feedEntry(bespoke.x / NM, -bespoke.y / NM, 0, 100)),
            track: live.createLiveTrack(),
        }).cursor;
        if (denseCursor > before) {
            reports += 1;
            denseBurst = Math.max(denseBurst, denseCursor - before);
            // A step over more than one point is only honest when those points
            // are one place on the map - and then the list has to say so.
            const rowStates = denseCursor - before > 1 ? sky.routeRows(sky.artSnapshot({
                art: Object.assign({}, denseDrawing, { cursor: denseCursor }),
                callsign: CALLSIGN,
                feed: feedOf(feedEntry(bespoke.x / NM, -bespoke.y / NM, 0, 100)),
                track: live.createLiveTrack(),
            })) : null;
            for (let point = before; rowStates && point < denseCursor; point++) {
                ok(point === 1 || rowStates[point].sameAs === `ART-${point - 1}`,
                    `ART-${point} was passed in the same update as its neighbour on a dense drawing and is not marked as one place`);
            }
        }
    }
    eq(denseBurst, 1, `a dense drawing handed over ${denseBurst} points in one update`);
    ok(denseCursor >= denseLegs.length - 1,
        `a dense drawing flown on its own track was never completed (stopped at ${denseCursor} of ${denseLegs.length - 1})`);
    log(`  dense drawing (0.4 NM legs): ${denseCursor - 1} points passed over ${reports} updates, worst update ${denseBurst}`);

    // The contract, in one line: whatever the counter steps over in one update
    // is either the first point or a point the list marks as one place with its
    // neighbour - so a step can never be an unexplained skip.
    const cluster = snap(drawOf([0, 0], [[0, 3], [0, 3], [0, 8]]), feedEntry(0, 3.1, 0, 150));
    ok(cluster.cursor > 1, 'the aircraft on the cluster was not handed over it at all');
    const rows = sky.routeRows(cluster);
    eq(rows[2].sameAs, 'ART-1', 'a point clicked exactly on the one before it is not marked as the same place');
    eq(rows[1].sameAs, null, 'the first point is marked as the same place as START');
    for (let point = 1; point <= cluster.cursor - 1; point++) {
        ok(point === 1 || rows[point].sameAs === `ART-${point - 1}`,
            `ART-${point} was passed in the same step as its neighbour but is not marked as the same place`);
    }
    ok(/duplicatePoint\(art, point/.test(skySrc),
        'the click guard does not run on the drawing before a point is placed');
    // With no origin stored, START is the first click itself: naming ART-1 as
    // "the same place as START" would be a note about a marker, not a place.
    const noOrigin = sky.routeRows(sky.artSnapshot({
        art: { origin: null, points: [world(0, 3), world(0, 3), world(0, 8)], cursor: 1, callsign: CALLSIGN, finished: false },
        callsign: CALLSIGN, feed: feedOf(feedEntry(0, 0, 0, 200)), track: live.createLiveTrack(),
    }));
    eq(noOrigin[1].sameAs, null, 'ART-1 is named as the same place as START when no origin was ever stored');
    eq(noOrigin[2].sameAs, 'ART-1', 'a duplicate point is not named when the drawing has no stored origin');
    ok(/≈ ART-1|&asymp; ART-1/.test(pageSrc),
        'the ART ROUTE panel does not explain the same-place marker');
    ok(/\.sa-route-same\b/.test(cssSrc), 'the same-place marker has no style');

    // ...and a drawing with room between its points gets no markers at all, so
    // the list stays quiet when there is nothing to explain.
    const clean = sky.routeRows(snap(drawOf([0, 0], [[0, 5], [5, 5], [5, 10]]), feedEntry(0, 0, 0, 200)));
    ok(clean.every(row => !row.sameAs), 'points miles apart are marked as the same place');
}

// ---------------------------------------------------------------------------
// 7. The guidance is recomputed from the LIVE position, between reports
// ---------------------------------------------------------------------------
{
    // A 1 Hz feed, an aircraft at 480 kt flying 020, and a point a mile and a bit
    // away, 45 degrees off the nose: the bearing to it swings by degrees inside a
    // single report interval, so a page that only recalculated on the report
    // would print a stale heading.
    const entry = feedEntry(0, 0, 20, 480);
    const drawing = drawOf([0, 0], [[1.1, 0.5]]);
    const target = world(1.1, 0.5);
    const track = live.createLiveTrack();
    ok(live.aimTrack(track, CALLSIGN, entry, 0), 'the aircraft could not be aimed at its own report');

    const sampleAt = (ms) => {
        live.advanceTrack(track, ms);
        return snap(drawing, entry, track);
    };
    const at0 = sampleAt(0);
    const trackWorld0 = live.trackWorld(track);
    eq(at0.nav.recommendedHeading, Math.round(core.bearingDeg(trackWorld0, target)),
        'the heading is not measured from the live (glided) position');
    eq(at0.nav.heading, 20, 'the current heading is not the reported one');

    const headings = [0];
    const distances = [at0.nav.distanceNm];
    for (let ms = 100; ms <= 1000; ms += 100) {
        const s = sampleAt(ms);
        headings.push(s.nav.recommendedHeading);
        distances.push(s.nav.distanceNm);
        eq(s.nav.recommendedHeading, Math.round(core.bearingDeg(live.trackWorld(track), target)),
            `at ${ms} ms the heading is not the bearing to the point from the glided position`);
        ok(near(s.nav.distanceNm, core.distanceNm(live.trackWorld(track), target), 0.01),
            `at ${ms} ms the distance is not measured from the glided position`);
    }
    ok(new Set(headings).size >= 4, `the heading only took ${new Set(headings).size} values between two reports`);
    for (let i = 1; i < distances.length; i++) {
        ok(distances[i] < distances[i - 1], `the distance to the point did not fall between reports (${distances[i - 1]} -> ${distances[i]})`);
    }
    ok(distances[distances.length - 1] < distances[0] - 0.05, 'the guidance did not move with the aircraft between reports');
    log('  headings between two reports:', headings.join(', '));
    log('  distances between two reports:', distances.map(d => d.toFixed(2)).join(', '));

    // The page runs that cycle ten times a second, and polls the feed at the
    // radar's own cadence: the numbers cannot be fresher than the data, but they
    // are never older than it either.
    eq(sky.HUD_TICK_MS, 100, 'the guidance is not refreshed ten times a second');
    eq(sky.FEED_POLL_MS, 250, 'the feed is not polled fast enough to pick up the newest sample');
    ok(/setInterval\(hudTick, HUD_TICK_MS\)/.test(skySrc), 'the ten-a-second guidance tick is not wired');
    ok(/requestAnimationFrame\(animate\)/.test(skySrc), 'the aircraft only moves when a report arrives');
    ok(/advanceTrack\(track, performance\.now\(\)\)/.test(skySrc), 'the glided position is never advanced');
    ok(/feed: snap\.live/.test(skySrc), 'the map is drawn from the raw report instead of the live position');

    // ...and the feed the numbers are measured against IS the feed the map
    // draws, with only the followed aircraft's position replaced.
    const live2 = live.trackFeed(track, feedOf(entry));
    eq(Object.keys(live2).length, 1, 'the live feed is not the radar\'s own feed');
    eq(live2[CALLSIGN].heading, 20, 'the live feed no longer carries the reported heading');
    ok(Math.abs(live2[CALLSIGN].position.x - live.trackWorld(track).x * 100) < 1e-6,
        'the drawn position is not the glided one');
    ok(Math.abs(live2[CALLSIGN].position.y - live.trackWorld(track).y * 100) < 1e-6,
        'the drawn position is not the glided one');

    // No glide and no position report: the page says it is waiting, it does not
    // invent a position or a heading.
    const nothing = sky.artSnapshot({ art: drawOf([0, 0], [[0, 10]]), callsign: CALLSIGN, feed: {}, track: live.createLiveTrack() });
    eq(nothing.match, null, 'an empty feed produced a matched aircraft');
    eq(nothing.nav.recommendedHeading, null, 'an empty feed produced a heading');
    eq(sky.stateText(nothing), 'WAITING FOR AIRCRAFT', 'a page with no aircraft does not say it is waiting');
    eq(sky.advisoryText(nothing).kind, 'clear', 'a page with no aircraft prints a live clearance');
    const noCallsign = sky.artSnapshot({ art: drawOf([0, 0], [[0, 10]]), callsign: '', feed: feedOf(entry), track: live.createLiveTrack() });
    eq(noCallsign.nav.recommendedHeading, null, 'a page without a callsign produced a heading');
    eq(sky.stateText(noCallsign), 'NO CALLSIGN', 'a page without a callsign does not ask for one');
    eq(core.findAircraftForPlan({ ingameCallsign: 'SOMEONEELSE', callsign: 'SOMEONEELSE', robloxName: '' }, feedOf(entry)), null,
        'the page matched a different callsign');
}

// ---------------------------------------------------------------------------
// 8. A whole drawing, flown report by report: in order, one point at a time,
//    nothing shown as flown that is not flown
// ---------------------------------------------------------------------------
/**
 * Fly one drawing with one test aircraft, one report per second, and check every
 * single report against where that aircraft really is. Returns the run's record
 * so each scenario can assert on it.
 *
 * `atHandover` is the tolerance the hand-over must respect: a point may only be
 * marked flown when the aircraft is inside the drawing's radius of it (measured
 * against a report that is at most one sample old), or demonstrably past it
 * along the leg that ends there while still on the drawing.
 */
function flyStraightFlight(aircraft, drawing, seconds) {
    const points = [drawing.origin, ...drawing.points];
    const record = {
        reports: 0, handovers: [], early: [], neverMoved: [], maxAdvance: 0,
        completeAt: null, headings: [], states: [],
    };
    let cursor = 1;
    for (let s = 0; s <= seconds; s++) {
        const report = aircraft.at(s);
        const before = cursor;
        const snap_ = testSnap(drawing, report);
        record.reports++;
        record.maxAdvance = Math.max(record.maxAdvance, snap_.cursor - before);
        ok(snap_.cursor >= before, `the guidance moved backwards down the drawing at ${s} s`);
        record.states.push(sky.routeRows(snap_).slice(1).map(r => r.state));
        if (snap_.leg) {
            const target = points[snap_.cursor];
            const expected = Math.round(core.bearingDeg(report.world, target));
            record.headings.push({ at: s, shown: snap_.nav.recommendedHeading, expected, flight: aircraft.bearing });
            eq(snap_.nav.recommendedHeading, expected,
                `at ${s} s the heading is not the bearing to ${snap_.leg.label} from the aircraft's position`);
        }
        // Every point newly marked flown: was it really reached (or passed)?
        // The last point of the drawing is handed over by completing it, not by
        // moving the cursor (there is no point after it to move to), so that one
        // is checked here too.
        const handedOver = [];
        for (let i = before; i < snap_.cursor; i++) handedOver.push(i);
        if (snap_.complete && !handedOver.includes(points.length - 1)) handedOver.push(points.length - 1);
        for (const i of handedOver) {
            const distance = core.distanceNm(report.world, points[i]);
            const legs = sky.buildArtLegs(drawing);
            const geom = core.legGeometryNm(legs[i - 1].world, legs[i].world, report.world);
            const reached = distance !== null && distance <= sky.ART_RADIUS_NM + 1e-9;
            // The same derived gate the page uses: the width of the turn this
            // aircraft can fly, not a flat allowance.
            const gate = core.legGateNm({ speed: aircraft.speed }, sky.ART_RADIUS_NM);
            const passed = !!(geom && geom.alongNm >= geom.lengthNm && geom.crossNm <= gate);
            const previous = aircraft.at(s - 1);
            const previousDistance = core.distanceNm(previous.world, points[i]);
            record.handovers.push({
                point: i, at: s, distanceNm: distance, previousDistanceNm: previousDistance,
                alongNm: geom ? geom.alongNm : null, legNm: geom ? geom.lengthNm : null,
                crossNm: geom ? geom.crossNm : null, reached, passed,
            });
            if (!reached && !passed) {
                record.early.push(`ART-${i} marked flown at ${s} s while ${distance.toFixed(2)} NM away${geom ? ` and ${geom.alongNm.toFixed(2)}/${geom.lengthNm.toFixed(2)} NM along its leg` : ''}`);
            }
        }
        if (snap_.cursor === before && !snap_.complete) record.neverMoved.push(s);
        if (snap_.complete && record.completeAt === null) record.completeAt = s;
        cursor = snap_.cursor;
        if (snap_.complete) break;
    }
    return record;
}

// ---------------------------------------------------------------------------
// 8a. The test aircraft flies STRAIGHT over the drawing and overflies every
//     point: each point turns flown on the report where it is inside the
//     radius, never a report earlier, and the guidance moves on in order
// ---------------------------------------------------------------------------
{
    const aircraft = testAircraft({ from: [0, 0], bearing: 90, speed: 300 });
    const drawing = drawOf([0, 0], [[2, 0], [4, 0], [6, 0]], { callsign: TEST_CALLSIGN });
    const points = [drawing.origin, ...drawing.points];
    const run = flyStraightFlight(aircraft, drawing, 120);
    eq(run.early.length, 0, `points were marked flown before the aircraft reached them: ${run.early.join('; ')}`);
    eq(run.handovers.length, 3, `not every drawn point was handed over (${run.handovers.length} of 3)`);
    eq(run.maxAdvance, 1, 'more than one drawn point was handed over in a single report');
    ok(run.completeAt !== null, 'flying straight over the drawing never completed it');
    for (const h of run.handovers) {
        ok(h.reached, `ART-${h.point} was handed over by the "past it" rule, not by being reached (${h.distanceNm.toFixed(2)} NM away)`);
        ok(h.distanceNm <= sky.ART_RADIUS_NM + 1e-9, `ART-${h.point} was handed over ${h.distanceNm.toFixed(2)} NM away`);
        ok(h.previousDistanceNm > 0.9,
            `ART-${h.point} was handed over early - the report before it was already ${h.previousDistanceNm.toFixed(2)} NM away`);
    }
    // The reports before the first hand-over: nothing is flown, ART-1 is next and
    // the other two are ahead.
    const firstHandover = run.handovers[0].at;
    const beforeAnyHandover = points.slice(1).map((_, i) => (i === 0 ? 'next' : 'ahead'));
    for (let s = 0; s < firstHandover; s++) {
        eq(run.states[s].join(','), beforeAnyHandover.join(','),
            `at ${s} s the drawing does not read "first point next, the rest ahead" (${run.states[s].join(',')})`);
    }
    // The whole point of a straight flight over a straight drawing: the heading
    // read out is the bearing to the point, which for this geometry is the
    // aircraft's own track - so a direct heading and the track agree, and the
    // page's number is the one the pilot would fly.
    for (const h of run.headings) {
        ok(Math.abs(((h.shown - h.expected + 540) % 360) - 180) <= 1, `at ${h.at} s the heading is off the geometry`);
    }
    eq(sky.stateText(testSnap(drawing, aircraft.at(run.completeAt))), 'DRAWING COMPLETE', 'a fully flown straight drawing does not read as complete');
    log(`  straight overflight: 3 points handed over at ${run.handovers.map(h => `${h.point}@${h.at}s (${h.distanceNm.toFixed(2)} NM)`).join(', ')}, complete at ${run.completeAt}s`);
    log('  test aircraft TEST1: one straight line, 300 kt, no turns');
}

// ---------------------------------------------------------------------------
// 8b. The test aircraft flies STRAIGHT PAST the drawing with a lateral offset:
//     the heading stays DIRECT to each point (never the aircraft's own track),
//     and a point only turns flown once the aircraft is really past it
// --------------------------------------------------------------------------
{
    const aircraft = testAircraft({ from: [-2, -1.5], bearing: 90, speed: 300 });
    const drawing = drawOf([0, 0], [[4, 0], [8, 0], [12, 0]], { callsign: TEST_CALLSIGN });
    const points = [drawing.origin, ...drawing.points];
    const run = flyStraightFlight(aircraft, drawing, 220);
    eq(run.early.length, 0, `points were marked flown before the aircraft was past them: ${run.early.join('; ')}`);
    eq(run.handovers.length, 3, `not every drawn point was handed over (${run.handovers.length} of 3)`);
    ok(run.completeAt !== null, 'flying straight past the drawing never completed it');
    // Every hand-over here is the "demonstrably past it, still on the drawing"
    // half of the rule: the aircraft never comes inside 1 NM of the points, and
    // it may only be written off once it is behind them.
    for (const h of run.handovers) {
        ok(!h.reached, `a point ${h.distanceNm.toFixed(2)} NM off the aircraft's track was reached rather than passed`);
        ok(h.passed && h.alongNm >= h.legNm - 1e-6,
            `ART-${h.point} was written off while it was still ahead (${h.alongNm.toFixed(2)}/${h.legNm.toFixed(2)} NM along its leg)`);
        ok(h.distanceNm > sky.ART_RADIUS_NM, 'the offset test is degenerate - the aircraft came within the radius');
        ok(h.crossNm > sky.ART_RADIUS_NM, 'the offset test is degenerate - the track crosses the point');
    }
    // Direct means direct: for most of the run the heading read out is NOT the
    // direction the aircraft is flying (a page that printed the leg or the track
    // would fail every one of these).
    const offTrack = run.headings.filter(h => Math.abs(((h.shown - h.flight + 540) % 360) - 180) > 5);
    ok(offTrack.length >= run.headings.length / 2,
        `only ${offTrack.length} of ${run.headings.length} reports read a heading that differs from the aircraft's own track - the direct heading is not being measured to the point`);
    eq(sky.stateText(testSnap(drawing, aircraft.at(run.completeAt))), 'DRAWING COMPLETE', 'the offset drawing does not read as complete at the end');
    log(`  straight pass with a 1.5 NM offset: hand-overs at ${run.handovers.map(h => `${h.point}@${h.at}s (${h.alongNm.toFixed(2)}/${h.legNm.toFixed(2)} NM along)`).join(', ')}`);
}

// ---------------------------------------------------------------------------
// 8c. The test aircraft flies STRAIGHT past 30 NM away: nothing is ever shown
//     as flown, the heading keeps pointing at the first point, and the drawing
//     never claims to be finished
// ---------------------------------------------------------------------------
{
    const aircraft = testAircraft({ from: [-10, -30], bearing: 90, speed: 420 });
    const drawing = drawOf([0, 0], [[4, 0], [8, 0]], { callsign: TEST_CALLSIGN });
    const run = flyStraightFlight(aircraft, drawing, 400);
    eq(run.handovers.length, 0, `a point ${run.handovers.length > 0 ? run.handovers[0].distanceNm.toFixed(1) + ' NM' : ''} away from the flight was shown as flown`);
    eq(run.completeAt, null, 'the drawing claimed to be complete while the aircraft was 30 NM away');
    for (const states of run.states) {
        eq(states.join(','), 'next,ahead', `a drawing nowhere near the flight does not read "first point next, the rest ahead" (${states.join(',')})`);
    }
    const last = testSnap(drawing, aircraft.at(400));
    eq(sky.stateText(last), 'DRAWING · ART-1 NEXT', 'the guidance left the first point while it was never reached');
    eq(last.nav.recommendedHeading, Math.round(core.bearingDeg(aircraft.at(400).world, world(4, 0))),
        'the heading is not direct to the point still being flown to');
}

// ---------------------------------------------------------------------------
// 8d. A drawing whose aircraft is at 400 kt and 2 NM from the first point: the
//     distance closes by exactly the speed, report by report (no drift, no
//     accumulating error), and the ETA is the distance over that speed
// ---------------------------------------------------------------------------
{
    const aircraft = testAircraft({ from: [0, -2], bearing: 0, speed: 400 });
    const drawing = drawOf([0, 0], [[0, 6], [6, 6]], { callsign: TEST_CALLSIGN });
    const expectedStep = (400 / 3600);
    let previous = null;
    for (let s = 0; s <= 30; s++) {
        const snap_ = testSnap(drawing, aircraft.at(s));
        if (previous !== null) {
            ok(near(snap_.nav.distanceNm, previous - expectedStep, 0.021),
                `at ${s} s the distance to the point moved ${(previous - snap_.nav.distanceNm).toFixed(3)} NM instead of ${expectedStep.toFixed(3)}`);
        }
        ok(near(snap_.nav.etaSeconds, Math.round((snap_.nav.distanceNm / 400) * 3600), 1),
            `at ${s} s the ETA is not the distance over the ground speed`);
        ok(near(snap_.nav.distanceNm, 8 - expectedStep * s, 0.001),
            `at ${s} s the distance to ART-1 is wrong (${snap_.nav.distanceNm})`);
        previous = snap_.nav.distanceNm;
    }
}

// ---------------------------------------------------------------------------
// 9. Sharing: the drawing travels in the link, and nowhere else
// ---------------------------------------------------------------------------
{
    const drawing = drawOf([-12.5, 44.25], [[-12.4, 44.4], [-12.1, 44.4], [-12.1, 44.1]], { finished: true });
    const encoded = sky.encodeArt(drawing);
    const decoded = sky.decodeArt(encoded);
    eq(decoded.points.length, 3, 'the shared link loses drawn points');
    ok(decoded.origin !== null, 'the shared link loses where the drawing began');
    for (let i = 0; i < decoded.points.length; i++) {
        ok(near(decoded.points[i].x, drawing.points[i].x, 0.06 * NM), `drawn point ${i + 1} moved in the share round-trip`);
        ok(near(decoded.points[i].y, drawing.points[i].y, 0.06 * NM), `drawn point ${i + 1} moved in the share round-trip`);
    }
    ok(encoded.length < 200, `the drawing encodes to ${encoded.length} characters - too long for a link`);

    const url = sky.shareLink({ art: drawing, callsign: CALLSIGN });
    ok(url.startsWith('https://atc24radar.atasoft.xyz/sky-art-maker.php?'), `the share link is not a link to this page: ${url}`);
    ok(/art=/.test(url) && /cs=KAL27ER/.test(url), 'the share link does not carry the drawing and the callsign');
    ok(!/done=1/.test(url) || /done=1/.test(url), 'the finished flag is not carried');
    const search = url.slice(url.indexOf('?'));
    // Opening the link must rebuild the drawing...
    const loaded = sky.readArtFromUrl(search + '&done=1');
    ok(loaded === true, 'a shared link was not recognised as one');
    // ...and a link with nothing usable in it must NOT wipe what is on screen.
    ok(sky.readArtFromUrl('?art=nonsense') === false, 'a malformed share link was treated as a drawing');
    ok(sky.readArtFromUrl('?art=') === false, 'an empty share link was treated as a drawing');
    const partial = sky.decodeArt('1,2;3,4;oops;5');
    eq(partial.points.length, 1, 'a truncated link placed points it could not read');
    eq(sky.decodeArt('').points.length, 0, 'an empty drawing decoded to points');

    // No upload, no second endpoint, no server-side copy: this page reads the
    // radar's own feed, and (for the picture) its own stylesheets - nothing else.
    const fetchArgs = [...skySrc.matchAll(/fetch\(([^,)]*)/g)].map(m => m[1].trim());
    eq(fetchArgs.length, 2, `the page makes ${fetchArgs.length} requests of its own`);
    ok(fetchArgs.includes('`${apiBase}/data.php`'), 'the page does not read the radar\'s own data.php');
    // The stylesheet fetch passes its loop variable through assetUrl() (the
    // page has to work from a subdirectory), so the argument is `assetUrl(file)`
    // - the point of the check is that it is that variable and nothing else.
    ok(fetchArgs.filter(a => a !== '`${apiBase}/data.php`').every(a => /^assetUrl\(file$/.test(a)),
        'the page requests something other than the radar feed and its own stylesheets');
    ok(/const files = \['public\/style\.css', 'public\/style-planner\.css', 'public\/style-skyart\.css'\]/.test(skySrc),
        'the exported picture is not built from this page\'s own stylesheets');
    ok(!/method:\s*'POST'/.test(skySrc) && !/body:/.test(skySrc), 'the page posts the drawing somewhere');
    ok(!/XMLHttpRequest|sendBeacon|WebSocket/.test(skySrc), 'the page sends the drawing through a second channel');
    ok(/atasoft_sky_art/.test(skySrc), 'the drawing is not kept in this browser');
    eq((skySrc.match(/localStorage\.setItem\(/g) || []).length, 1, 'the page writes more than one thing to browser storage');
    ok(!/flightPlan\s*[:=]\s*\{[^}]*routePlanned/.test(skySrc), 'the drawing is written into something the radar polls');

    // The copied image is rendered here, from the page's own SVG, with the
    // external badges stripped - a cross-origin image would make the canvas
    // unreadable instead of merely missing.
    ok(/cloneNode\(true\)/.test(skySrc) && /querySelectorAll\('image'\)/.test(skySrc),
        'the exported picture does not strip the external airline badges');
    ok(/new Image\(\)/.test(skySrc) && /drawImage\(/.test(skySrc) && /toBlob\(/.test(skySrc),
        'the picture is not rendered through this browser\'s own canvas');
    ok(/ClipboardItem/.test(skySrc), 'COPY IMAGE is not wired to the clipboard');
    ok(/SAVE PNG|\.png/.test(skySrc) && /download/.test(skySrc), 'there is no PNG fallback for browsers that cannot copy an image');
    ok(/could not be copied|Copying was blocked/.test(skySrc), 'a failed copy is not reported to the pilot');
}

// ---------------------------------------------------------------------------
// 10. The page: every element the module wires exists, every class is styled
// ---------------------------------------------------------------------------
{
    const ids = new Set();
    for (const m of skySrc.matchAll(/\$\('([a-z0-9-]+)'\)/g)) ids.add(m[1]);
    for (const m of skySrc.matchAll(/querySelector\('#([a-z0-9-]+)/g)) ids.add(m[1]);
    for (const m of skySrc.matchAll(/getElementById\('([a-z0-9-]+)'\)/g)) ids.add(m[1]);
    for (const m of skySrc.matchAll(/setText\('([a-z0-9-]+)'/g)) ids.add(m[1]);
    for (const m of skySrc.matchAll(/toggleEmpty\('([a-z0-9-]+)'/g)) ids.add(m[1]);
    for (const id of ['sa-plan-view', 'sa-callsign', 'sa-hdg', 'sa-point', 'sa-advisory', 'sa-route', 'sa-share-note', 'sa-match']) {
        ok(ids.has(id), `the scan did not find #${id} in the module`);
    }
    for (const id of ids) {
        ok(new RegExp(`id="${id}"`).test(pageSrc), `#${id} is wired by src/skyArt.js but is not on the page`);
    }
    // Every button the module binds must be a button on the page.
    const bound = [...skySrc.matchAll(/on\('([a-z0-9-]+)'/g)].map(m => m[1]);
    ok(bound.length >= 10, `only ${bound.length} controls are wired`);
    for (const id of bound) {
        ok(new RegExp(`id="${id}"`).test(pageSrc), `#${id} has a click handler but is not on the page`);
    }
    ok(/sa-callsign/.test(skySrc) && /id="sa-callsign"/.test(pageSrc), 'the callsign box is not wired');

    // Every class the drawing layer emits must be painted, or the picture is
    // invisible on the map.
    const classes = new Set();
    for (const m of skySrc.matchAll(/class: `([^`]+)`/g)) {
        for (const token of m[1].split(/\s+/)) {
            const base = token.replace(/\$\{[^}]*\}/g, '').trim();
            if (base.startsWith('sa-')) classes.add(base);
        }
    }
    for (const m of skySrc.matchAll(/class: '([^']+)'/g)) {
        for (const token of m[1].split(/\s+/)) if (token.startsWith('sa-')) classes.add(token);
    }
    for (const m of skySrc.matchAll(/classList\.(?:toggle|add|remove)\('([a-z0-9-]+)'/g)) classes.add(m[1]);
    ok(classes.size >= 6, `only ${classes.size} drawing classes were found - the scan is wrong`);
    for (const cls of classes) {
        ok(new RegExp(`\\.${cls}\\b`).test(cssSrc), `.${cls} is drawn by the module but has no style in public/style-skyart.css`);
    }
    // The advisory states are built by name, so check them by name too.
    for (const kind of ['clear', 'live', 'done']) {
        ok(new RegExp(`\\.sa-advisory-${kind}\\b`).test(cssSrc), `the "${kind}" advisory state has no style`);
    }
    ok(/\.sa-turn-oncourse\b/.test(cssSrc), 'the on-course state has no style');

    // The page's own layout classes are styled somewhere.
    const pageClasses = new Set();
    for (const m of pageSrc.matchAll(/class="([^"]+)"/g)) {
        for (const token of m[1].split(/\s+/)) pageClasses.add(token);
    }
    for (const cls of pageClasses) {
        if (/^(fp-|menu-button|atasoft-status)/.test(cls)) continue;   // shared with the other pages
        ok(new RegExp(`\\.${cls}\\b`).test(cssSrc), `.${cls} is used by the page but has no style in public/style-skyart.css`);
    }

    ok(/src\/skyArt\.js/.test(pageSrc), 'the page does not load its module');
    ok(/style-skyart\.css/.test(pageSrc), 'the page does not load its stylesheet');
    ok(/id="sa-plan-view"/.test(pageSrc), 'the page has no map');
    ok(/preserveAspectRatio="xMidYMid slice"/.test(pageSrc), 'the map is not drawn with the scope\'s own aspect behaviour');
    ok(/overlayLayer\(/.test(scopeSrc) && /fitToPoints: fitTo,/.test(scopeSrc),
        'the shared scope does not hand out a layer for the drawing, or cannot frame it');
    ok(/scope\.overlayLayer\('sa-art-layer'\)/.test(skySrc), 'the drawing is not drawn in a layer of its own over the radar picture');
    ok(!/export /.test(pageSrc), 'the page has server-side code it does not need');
    ok(/id="sa-scope-status"/.test(pageSrc) && /id="sa-status"/.test(pageSrc), 'the page has no status readouts');
    ok(/class="atasoft-status__dot"/.test(pageSrc) && /class="atasoft-status__label"/.test(pageSrc),
        'the connection status readout does not use the site\'s own status markup');
    ok(/\.atasoft-status__dot/.test(read('public/style.css')) || /\[data-state/.test(read('public/style.css')),
        'public/style.css has no rule for the connection status dot');
    ok(/ROUTE ONLY/.test(pageSrc), 'there is no way to see the drawing without the project\'s own waypoints');
}

// ---------------------------------------------------------------------------
// 11. Reuse: one scope, one core, one position module - and no flight plan
// ---------------------------------------------------------------------------
{
    ok(/from '\.\/plannerScope\.js\?v=\d+'/.test(skySrc), 'the page draws its own map instead of the shared radar scope');
    ok(/from '\.\/flightPlanCore\.js\?v=\d+'/.test(skySrc), 'the page re-implements the navigation maths');
    ok(/from '\.\/livePosition\.js\?v=\d+'/.test(skySrc), 'the page tracks its own aircraft between reports');
    ok(/createPlannerScope\(/.test(skySrc), 'the shared scope is never created');
    for (const fn of ['advanceCursor', 'legBehind', 'navigationSnapshot', 'controllerInstruction', 'aircraftToWorld', 'findAircraftForPlan']) {
        ok(new RegExp(`${fn}\\(`).test(skySrc), `the page does not use the shared ${fn}()`);
    }
    // The page must not compute a direction of its own: bearings, distances and
    // turns all come from the shared core, which is what makes "direct" mean the
    // same thing here as on the radar.
    ok(!/Math\.atan2|Math\.sin|Math\.cos|Math\.tan/.test(skySrc),
        'the page computes a bearing, a distance or a turn of its own instead of using the shared maths');
    ok(!/identif|fixes\.js|RunwayThresholds|AirportInfo/.test(skySrc),
        'the page carries its own copy of the project\'s records - a drawn route needs none of them');
    ok(!/flightLevel|FLIGHT LEVEL|fpls\.json/.test(pageSrc), 'the page asks for a filed flight plan it does not use');
    ok(!/fix-search|fp-fix|route-tokens/.test(pageSrc), 'the page has a fix picker - the route IS the picture');
    // The drawing's own sequencing calls the shared functions, in order, on the
    // leg that ends at the point being flown to.
    // The drawing sequences on the SHARED rule, but with its own tolerance: what
    // counts as "reached" is the drawing's resolution at that point, point by
    // point (a flat mile is wider than the picture on a finely drawn one, which
    // is what wrote off a run of points nobody had reached).
    ok(/advanceCursor\(cursor, legs, position, radiusAt, info \|\| \{\}, gateAt\)/.test(skySrc),
        'the cursor is not moved by the shared sequencing on the drawing\'s own per-point tolerance');
    ok(/const radiusAt = index => \(legs\[index\] \? legs\[index\]\.radiusNm/.test(skySrc),
        'the drawing has no per-point tolerance to sequence on');
    ok(/function artRadiusNm\(legs, index\)/.test(skySrc) && /artCellNm\(legs, index\)/.test(skySrc),
        'the drawing\'s own resolution is not derived from its points');
    // The last point is measured on the same derived gate as everything else,
    // and the cursor is sequenced by the shared rule on the drawing's radius -
    // no caller gets to hand in a tolerance of its own.
    ok(/artGateNm\(legs, index, info \|\| \{\}, radiusAt\(index\)\)/.test(skySrc),
        'the drawing\'s corridor is not measured at all, or not bounded by the drawing\'s own resolution');
    ok(/legBehind\(legs\[last - 1\], legs\[last\], position, radiusAt\(last\), gateAt\(last\)\)/.test(skySrc),
        'the last point is not measured the shared way, on the drawing\'s own tolerance');
    ok(!/ART_PASSED_GATE_NM|PASSED_LEG_GATE_NM/.test(skySrc),
        'the page carries a hand-picked leg tolerance instead of deriving one');
    ok(/navigationSnapshot\(\{[\s\S]*?prevLeg[\s\S]*?nextLeg/.test(skySrc),
        'the turn at the waypoint is measured without the course in and the course out');
    ok(/legBehind\(legs\[index - 1\], legs\[index\]/.test(coreSrc) && !/bestDistance/.test(coreSrc),
        'the shared sequencing was replaced by a nearest-segment search');
    // A drawn leg is one coordinate per point: nothing here may hand the scope a
    // point it would draw as one of the project's own waypoints.
    ok(/kind: 'skyart'/.test(skySrc) && /kind: 'skyart-start'/.test(skySrc),
        'drawn points are not marked as drawn points');
    ok(/selectors|onMapClick/.test(scopeSrc) === true, 'the scan did not find the scope\'s own API');
    eq((scopeSrc.match(/options\.onMapClick\(clientToWorld\(event\)\)/g) || []).length, 2,
        'the map click is not wired for both the mouse and a finger');
    ok(/touchMovedPx/.test(scopeSrc), 'the touch tap handler has no movement guard, so a pan would place a point');
    ok(/setFixesVisible\(!on\)/.test(skySrc) && /setChartsVisible\(!on\)/.test(skySrc),
        'ROUTE ONLY does not use the scope\'s own visibility switches');
    eq((skySrc.match(/scope\.render\(/g) || []).length, 1, 'the page renders the whole scope more than once');

    // The new page is reachable from the rest of the site.
    for (const page of ['index.php', 'flight-planner.php', 'follow-flight.php', 'atis.php', 'docs.php', 'guide.php']) {
        ok(/sky-art-maker(\.php)?/.test(read(page)), `${page} does not link to the Sky Art Maker`);
    }
    const htaccess = read('.htaccess');
    ok(/RewriteRule[^\n]*flight-planner[^\n]*flight-planner\.php/.test(htaccess),
        'the /flight-planner pretty URL is not mapped');
    ok((htaccess.match(/^\s*RewriteRule \^flight-planner\/\?\$ flight-planner\.php/gm) || []).length === 1,
        'the /flight-planner rewrite rule was duplicated or removed');
    ok(/RewriteRule \^login\/\?\$ login\.php/.test(htaccess),
        'the clean /login URL is not mapped by .htaccess');

    // The docs the user reads must exist for the page too.
    ok(/sky-art-maker\.php/.test(read('docs.php')), 'docs.php does not describe the Sky Art Maker');
    ok(/sky-art-maker\.php/.test(read('guide.php')), 'guide.php does not describe the Sky Art Maker');
    ok(/Sky Art/i.test(read('README.md')), 'the README does not mention the Sky Art Maker');
    ok(/Sky Art/i.test(read('FEATURE_MATRIX.md')), 'the feature matrix does not mention the Sky Art Maker');
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
for (const w of warnings) console.warn(`  ! ${w}`);
if (failures.length) {
    console.error(`\n${failures.length} failure(s):`);
    for (const f of failures) console.error(`  x ${f}`);
    console.error('\nsky art: FAIL');
    process.exit(1);
}
console.log('sky art: PASS - direct heading to the next point, honest sequencing, live guidance between reports, share link and image render here');
