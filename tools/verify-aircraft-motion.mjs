#!/usr/bin/env node
/*
 * verify-aircraft-motion.mjs - the aircraft symbol's motion contract.
 *
 * The scope used to write each poll's reported x/y straight onto the group, so
 * every aircraft teleported once per poll and a new heading snapped the symbol
 * round in one frame. The fix is a glide from the symbol's CURRENT position to
 * the newest report, re-aimed on every poll. That is easy to get subtly wrong:
 *
 *   - restarting from the old point instead of the current one (a visible
 *     stutter backwards on every poll),
 *   - easing instead of interpolating linearly (every aircraft accelerating and
 *     braking once a second),
 *   - taking the long way round on a heading change (0 -> 350 spinning nearly a
 *     full turn),
 *   - gliding across the whole scope after a reconnect (a target that never
 *     flew that line),
 *   - or forgetting to remove a departed aircraft from the animation set (a
 *     frame loop that never stops).
 *
 * This file tests the maths in src/aircraftMotion.js directly in Node, then
 * checks that src/main.js is actually wired to it.
 *
 *   node tools/verify-aircraft-motion.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

// src/*.js are browser ES modules and this checkout has no package.json, so
// Node would load them as CommonJS. Import the module's source through a data
// URL instead of adding a package.json (which the site does not use at all).
const motionFilePath = join(root, 'src', 'aircraftMotion.js');
const motionSource = readFileSync(motionFilePath, 'utf8');
const {
    AIRCRAFT_MOTION_MS,
    AIRCRAFT_TELEPORT_UNITS,
    createGlide,
    retargetGlide,
    advanceGlide,
    shortestTurn,
    normalizeHeading,
    allowsBackwardMotion,
    AIRCRAFT_BACKWARD_HOLD_UNITS,
    AIRCRAFT_BACKWARD_HOLD_MAX_POLLS,
} = await import('data:text/javascript;base64,' + Buffer.from(motionSource, 'utf8').toString('base64'));
const mainSrc = readFileSync(join(root, 'src', 'main.js'), 'utf8').replace(/\r/g, '');
const cssSrc = readFileSync(join(root, 'public', 'style.css'), 'utf8').replace(/\r/g, '');

const failures = [];
const warnings = [];
const fail = (msg) => failures.push(msg);
const warn = (msg) => warnings.push(msg);
const ok = (cond, msg) => { if (!cond) fail(msg); };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------------------------------------------------------------------------
// 1. A new aircraft appears where it is, it does not fly in from elsewhere
// ---------------------------------------------------------------------------
{
    const g = createGlide(12, -4, 91);
    ok(g.x === 12 && g.y === -4, 'a new glide does not start at the reported position');
    ok(g.heading === 91, 'a new glide does not start at the reported heading');
    ok(g.duration === 0, 'a new glide has a duration - it would fly in from (0,0)');
    ok(advanceGlide(g, 1000) === false, 'a new glide reports itself as still running');
    ok(near(g.x, 12) && near(g.y, -4), 'advancing a new glide moved it');
    const missing = createGlide(1, 2, null);
    ok(missing.heading === 0, 'a glide with no heading does not fall back to 0');
}

// ---------------------------------------------------------------------------
// 2. Position is interpolated LINEARLY over the poll window
// ---------------------------------------------------------------------------
{
    const g = createGlide(0, 0, 0);
    const t0 = 5000;
    ok(retargetGlide(g, 100, 0, 0, t0), 'retargetGlide refused a valid report');
    ok(g.duration === AIRCRAFT_MOTION_MS, `a glide lasts ${g.duration} ms instead of ${AIRCRAFT_MOTION_MS}`);

    advanceGlide(g, t0);
    ok(near(g.x, 0), `at t=0 the symbol is at x=${g.x}, not 0 (no glide start)`);

    // A frame timestamp older than the report's own timestamp (same tick, rAF
    // start time slightly earlier) must not extrapolate backwards.
    advanceGlide(g, t0 - 8);
    ok(near(g.x, 0), `a frame timestamped before the report moved the symbol to x=${g.x} (backwards)`);

    const quarter = advanceGlide(g, t0 + AIRCRAFT_MOTION_MS * 0.25);
    ok(near(g.x, 25), `at 25% the symbol is at x=${g.x}, not 25 (an ease would land elsewhere)`);
    ok(near(g.x, 25) && quarter === true, 'the glide reports itself as finished at 25%');

    advanceGlide(g, t0 + AIRCRAFT_MOTION_MS * 0.5);
    ok(near(g.x, 50), `at 50% the symbol is at x=${g.x}, not 50`);

    const running = advanceGlide(g, t0 + AIRCRAFT_MOTION_MS * 0.75);
    ok(near(g.x, 75), `at 75% the symbol is at x=${g.x}, not 75`);
    ok(running === true, 'the glide reports itself as finished at 75%');

    ok(advanceGlide(g, t0 + AIRCRAFT_MOTION_MS) === false, 'the glide never finishes at 100%');
    ok(near(g.x, 100) && near(g.y, 0), 'the glide does not land exactly on the reported position');
    advanceGlide(g, t0 + AIRCRAFT_MOTION_MS * 5);
    ok(near(g.x, 100), 'the glide overshoots after it has finished');
}

// ---------------------------------------------------------------------------
// 3. A poll that lands mid-glide is re-aimed from the CURRENT position
// ---------------------------------------------------------------------------
{
    const g = createGlide(0, 0, 0);
    const t0 = 10000;
    retargetGlide(g, 100, 0, 0, t0);
    advanceGlide(g, t0 + AIRCRAFT_MOTION_MS * 0.4); // x = 40
    const before = g.x;
    ok(near(before, 40), `mid-glide position is ${before}, expected 40`);

    // A new report arrives while the symbol is still moving.
    ok(retargetGlide(g, 200, 0, 0, t0 + 400), 'retargetGlide refused a mid-glide report');
    ok(near(g.fromX, before), `the new glide starts at ${g.fromX} instead of the current ${before} (the stutter bug)`);
    ok(near(g.x, before), 'retargeting the glide moved the symbol');
    ok(g.toX === 200, 'the new glide does not aim at the new report');

    advanceGlide(g, t0 + 400);
    ok(near(g.x, before), 'the symbol jumped when the glide was re-aimed');
    advanceGlide(g, t0 + 400 + AIRCRAFT_MOTION_MS * 0.5);
    ok(g.x > before, `the symbol stopped moving after a mid-glide report (x=${g.x})`);
    ok(near(g.x, (before + 200) / 2), `a mid-glide report did not interpolate from the current point (x=${g.x})`);
}

// ---------------------------------------------------------------------------
// 4. A long stream of polls never produces a jump, backwards motion or a stall
// ---------------------------------------------------------------------------
{
    const g = createGlide(0, 0, 90);
    // Simulate 12 s of flight: a report every 500 ms, a frame every 16 ms.
    const pollMs = 500;
    let nextPoll = 500;
    let lastX = g.x;
    let maxStep = 0;
    let backwards = 0;
    let frozen = 0;
    for (let t = 0; t <= 12000; t += 16) {
        let retargeted = false;
        if (t >= nextPoll) {
            retargetGlide(g, nextPoll / 100, 0, 90, t);
            nextPoll += pollMs;
            retargeted = true;
        }
        advanceGlide(g, t);
        // The frame the report arrives on re-aims the glide from the current
        // point, so it deliberately moves nowhere; it is the next frame that
        // has to be moving again.
        if (retargeted) { lastX = g.x; continue; }
        const step = g.x - lastX;
        maxStep = Math.max(maxStep, step);
        if (step < -1e-9) backwards++;
        if (Math.abs(step) < 1e-12 && t > pollMs) frozen++;
        lastX = g.x;
    }
    // 500 ms of flight covers 5 units at this speed; a 16 ms frame is 0.16.
    ok(maxStep < 1, `a single frame moved the symbol ${maxStep.toFixed(3)} units (a jump)`);
    ok(backwards === 0, `the symbol moved backwards ${backwards} times`);
    ok(frozen === 0, `the symbol froze for ${frozen} frames while the feed was reporting movement`);
    ok(g.x > 100, `after 12 s of reports the symbol is at x=${g.x}, expected to have travelled`);
}

// ---------------------------------------------------------------------------
// 5. Heading: short way round, wrapped correctly
// ---------------------------------------------------------------------------
{
    ok(near(shortestTurn(350, 10), 20), `350 -> 10 is ${shortestTurn(350, 10)} degrees, not 20`);
    ok(near(shortestTurn(10, 350), -20), `10 -> 350 is ${shortestTurn(10, 350)} degrees, not -20`);
    ok(Math.abs(near(shortestTurn(0, 180), 180) ? 180 : shortestTurn(0, 180)) === 180,
        '0 -> 180 did not resolve to a half turn');
    ok(near(normalizeHeading(-10), 350), 'normalizeHeading(-10) is not 350');
    ok(near(normalizeHeading(725), 5), 'normalizeHeading(725) is not 5');

    const g = createGlide(0, 0, 350);
    retargetGlide(g, 0, 0, 10, 2000);
    ok(near(g.turn, 20), `a 350 -> 10 turn is ${g.turn} degrees (the long way round)`);
    advanceGlide(g, 2000 + AIRCRAFT_MOTION_MS / 2);
    ok(near(normalizeHeading(g.heading), 0), `halfway through 350 -> 10 the heading is ${g.heading}, not 0/360`);

    // An unusable heading keeps the last one instead of snapping to 0.
    const h = createGlide(0, 0, 137);
    retargetGlide(h, 1, 1, NaN, 0);
    ok(near(h.toHeading, 137) && near(h.turn, 0), 'a NaN heading reset the symbol to 0 degrees');
}

// ---------------------------------------------------------------------------
// 6. A reconnect is snapped, not flown
// ---------------------------------------------------------------------------
{
    const g = createGlide(0, 0, 0);
    ok(retargetGlide(g, AIRCRAFT_TELEPORT_UNITS + 1, 0, 180, 1000), 'retargetGlide refused a far report');
    ok(g.duration === 0, 'a far report still glides - the symbol would cross the whole scope');
    advanceGlide(g, 1000);
    ok(near(g.x, AIRCRAFT_TELEPORT_UNITS + 1), 'a far report did not snap to the new position');
    ok(near(g.heading, 180), 'a far report did not snap the heading');
    ok(near(g.turn, 0), 'a far report left a turn animation behind');

    // ...but ordinary movement is definitely NOT a teleport.
    const h = createGlide(0, 0, 0);
    retargetGlide(h, AIRCRAFT_TELEPORT_UNITS - 1, 0, 0, 0);
    ok(h.duration === AIRCRAFT_MOTION_MS, 'an ordinary report was treated as a teleport');

    // NaN coordinates are ignored outright, not clamped to (0,0).
    const n = createGlide(4, 5, 0);
    ok(retargetGlide(n, NaN, 0, 0, 0) === false, 'retargetGlide accepted NaN coordinates');
    ok(n.toX === 4 && n.toY === 5, 'NaN coordinates moved the aircraft');
}

// ---------------------------------------------------------------------------
// 6b. Forward-only: a fixed wing never glides backwards
//
// The scope drew the report's position, and a prediction aims one interval
// ahead; when the next report lands behind that guess the symbol used to glide
// BACKWARDS to it. Only helicopters (and ground movement) may travel against
// the nose.
// ---------------------------------------------------------------------------
{
    // 1) Jitter behind the nose is held, not flown backwards.
    const g = createGlide(0, 0, 90);
    retargetGlide(g, 10, 0, 90, 0);
    advanceGlide(g, AIRCRAFT_MOTION_MS);
    ok(near(g.x, 10), 'the forward report did not move the aircraft');
    retargetGlide(g, 9.5, 0, 90, 1000); // 0.5 units back, way under the hold limit
    ok(near(g.toX, g.fromX), `a report behind the nose was aimed at anyway (toX=${g.toX})`);
    ok(g.duration === 0, 'a held aircraft still animated a reverse glide');
    advanceGlide(g, 1000 + AIRCRAFT_MOTION_MS);
    ok(near(g.x, 10), `the symbol moved backwards to x=${g.x}`);
    // ...and the next forward report carries on normally.
    retargetGlide(g, 14, 0, 90, 2000);
    ok(g.duration === AIRCRAFT_MOTION_MS, 'the aircraft stayed held after a forward report');
    advanceGlide(g, 2000 + AIRCRAFT_MOTION_MS);
    ok(near(g.x, 14), 'the aircraft did not resume after a forward report');

    // 2) A long way behind is a reposition: adopted at once, still never flown.
    const r = createGlide(0, 0, 90);
    retargetGlide(r, AIRCRAFT_BACKWARD_HOLD_UNITS * 4 * -1, 0, 90, 0);
    ok(r.duration === 0, 'a large reposition glided backwards');
    advanceGlide(r, 0);
    ok(near(r.x, -AIRCRAFT_BACKWARD_HOLD_UNITS * 4), 'a large reposition was not adopted');

    // 3) Helicopters really do fly backwards - and so does a pushback.
    ok(allowsBackwardMotion({ aircraftType: 'Robinson R44' }), 'a Robinson R44 was treated as a fixed wing');
    ok(allowsBackwardMotion({ aircraftType: 'Airbus H135' }), 'an H135 was treated as a fixed wing');
    ok(allowsBackwardMotion({ aircraftType: 'Bell 412' }), 'a Bell 412 was treated as a fixed wing');
    ok(allowsBackwardMotion({ isOnGround: true, aircraftType: 'Airbus A320' }), 'a pushback was not allowed to move backwards');
    ok(allowsBackwardMotion({ isTaxiing: true }), 'a taxiing aircraft was not allowed to move backwards');
    ok(!allowsBackwardMotion({ aircraftType: 'Airbus A320' }), 'an A320 was allowed to fly backwards');
    ok(!allowsBackwardMotion({ aircraftType: 'Boeing 737-800' }), 'a 737 was allowed to fly backwards');
    ok(!allowsBackwardMotion({ aircraftType: 'Cessna 172' }), 'a C172 was allowed to fly backwards');
    ok(!allowsBackwardMotion(null), 'a missing aircraft record was allowed to fly backwards');

    const heli = createGlide(0, 0, 90);
    retargetGlide(heli, -6, 0, 90, 0, { allowBackward: allowsBackwardMotion({ aircraftType: 'Robinson R44' }) });
    ok(heli.duration === AIRCRAFT_MOTION_MS, 'a helicopter was held instead of flown backwards');
    advanceGlide(heli, AIRCRAFT_MOTION_MS);
    ok(near(heli.x, -6), 'a helicopter did not reach its reported backward position');

    // 4) A wrong heading in the feed can never freeze an aircraft forever.
    const stuck = createGlide(0, 0, 90);
    let adopted = null;
    for (let i = 1; i <= AIRCRAFT_BACKWARD_HOLD_MAX_POLLS + 2; i++) {
        retargetGlide(stuck, i * -0.2, 0, 90, i * 1000);
        advanceGlide(stuck, i * 1000);
        if (stuck.duration === 0 && near(stuck.x, i * -0.2)) { adopted = i; break; }
    }
    ok(adopted !== null && adopted <= AIRCRAFT_BACKWARD_HOLD_MAX_POLLS + 1,
        'a permanently blocked aircraft is never adopted (it would sit still forever)');

    // 5) A jittery feed for a fixed wing never produces a backwards frame.
    const jitter = createGlide(0, 0, 90);
    let lastX = 0;
    let reversals = 0;
    for (let i = 1; i <= 40; i++) {
        const reported = i * 5 - (i % 3 === 0 ? 0.4 : 0);
        for (let t = (i - 1) * 1000; t <= i * 1000; t += 32) {
            if (t === (i - 1) * 1000) retargetGlide(jitter, reported, 0, 90, t);
            advanceGlide(jitter, t);
            if (jitter.x < lastX - 1e-9) reversals++;
            lastX = jitter.x;
        }
    }
    ok(reversals === 0, `a jittery feed drew ${reversals} backwards frames`);
    ok(jitter.x > 150, `the aircraft stopped making progress (x=${jitter.x})`);
}

// ---------------------------------------------------------------------------
// 7. Wiring: main.js uses the module, on every poll, and cleans up
// ---------------------------------------------------------------------------
ok(/from '\.\/aircraftMotion\.js\?v=\d+'/.test(mainSrc), 'src/main.js does not import src/aircraftMotion.js (with a cache-bust)');
for (const fn of ['createGlide', 'retargetGlide', 'advanceGlide']) {
    ok(new RegExp(`${fn}\\(`).test(mainSrc), `src/main.js never calls ${fn}()`);
}

// The radar's own layer must not write the reported position straight onto the
// group; the ground diagram is a separate view and keeps its direct write.
const radarBlock = mainSrc.slice(mainSrc.indexOf('function updateAircraftLayer'), mainSrc.indexOf('function getPlaneIcon'));
if (/setAttribute\('transform',\s*`translate\(\$\{x \/ 100\}/.test(radarBlock)) {
    fail('updateAircraftLayer still writes the raw reported position onto the group (the jump is back)');
}
ok(/moveAircraftTo\(id, group, x \/ 100, y \/ 100, heading, info\)/.test(radarBlock),
    'updateAircraftLayer does not hand the report to moveAircraftTo()');
ok(/allowBackward: allowsBackwardMotion\(info\)/.test(mainSrc),
    'the radar never tells the glide whether this aircraft may fly backwards');
ok(/allowBackward: allowsBackwardMotion\(entry\)/.test(readFileSync(join(root, 'src', 'livePosition.js'), 'utf8')),
    'the Follow Flight / Sky Art prediction still reverses a fixed wing');
ok(/rotatePlaneIcon\(group, heading\);/.test(mainSrc) === true,
    'the ground view lost its heading update');
// The radar's own heading call must be gone: the glide owns it now, and a
// second direct rotate would fight it every poll (snap on each data cycle).
ok(!/rotatePlaneIcon\(/.test(radarBlock),
    'updateAircraftLayer calls rotatePlaneIcon() directly - it would snap the heading the glide is easing');

// The frame loop must be scheduled once per report, and must stop itself.
ok(/function scheduleAircraftMotion\(\)/.test(mainSrc), 'src/main.js has no scheduleAircraftMotion()');
ok(/aircraftMotionFrame = requestAnimationFrame\(stepAircraftMotion\)/.test(mainSrc),
    'the glide is never scheduled on a frame');
ok(/if \(active\) scheduleAircraftMotion\(\)/.test(mainSrc),
    'stepAircraftMotion never requests frames while a glide is still running');
ok(/AIRCRAFT_MOTION_STALE_MS/.test(mainSrc) && /cancelAnimationFrame\(aircraftMotionFrame\)/.test(mainSrc),
    'a frame handle that never fires (a hidden tab) is never replaced - every symbol would stay frozen');
ok(/aircraftMotion\.delete\(id\)/.test(mainSrc),
    'a departed aircraft is never removed from the glide set (a frame loop that never stops)');
ok(/if \(!group\) \{ aircraftMotion\.delete\(id\)/.test(mainSrc),
    'a glide whose group was replaced is not dropped');

// The trail must follow the symbol, not lead it.
ok(/const ptX = motion \? motion\.x : x \/ 100;/.test(mainSrc),
    'the trail no longer starts from the symbol\'s interpolated position (its tip would run ahead of the nose)');

// A rotor must not be left spinning by the motion work; the symbol group is
// still the single element that moves.
ok(/group\.setAttribute\('transform', `translate\(\$\{state\.x\.toFixed\(3\)\}/.test(mainSrc),
    'the symbol group transform is not written from the glide state');

// ---------------------------------------------------------------------------
// 8. Trail geometry: curves, one provisional segment, no full rebuild
// ---------------------------------------------------------------------------
ok(/function trailSegmentPath\(/.test(mainSrc), 'drawTrail no longer builds a curve (trailSegmentPath is missing)');
ok(/ C\$\{c1x/.test(mainSrc) || /C\$\{c1x\.toFixed\(3\)\}/.test(mainSrc), 'the trail segment is not a cubic Bezier');
if (/createElementNS\('http:\/\/www\.w3\.org\/2000\/svg', 'line'\);\s*\n\s*seg\.classList\.add\('trail-segment'\)/.test(mainSrc)) {
    fail('the trail is still a chain of straight <line> segments');
}
ok(/provisional/.test(mainSrc), 'drawTrail has no provisional tail - a curve cannot be built incrementally otherwise');
ok(/group\.__tail\.remove\(\)/.test(mainSrc), 'the provisional trail segment is never replaced (trails would fork)');
ok(/function updateTrailHead\(/.test(mainSrc) && /updateTrailHead\(id, state\)/.test(mainSrc),
    'the trail head is not redrawn as the symbol moves (the track would end behind the nose)');
ok(/trailSegmentColor\(a, b\)/.test(mainSrc), 'the trail colour is not sampled between the two endpoints');
if (/seg\.setAttribute\('stroke', altitudeToColor\(b\.alt\)\)/.test(mainSrc)) {
    fail('the trail still colours a whole segment by its end altitude (colour steps at every poll)');
}

// ---------------------------------------------------------------------------
// 9. Emergency symbols
// ---------------------------------------------------------------------------
ok(/export function isAircraftInEmergency\(/.test(readFileSync(join(root, 'src', 'emergency.js'), 'utf8')),
    'src/emergency.js does not export isAircraftInEmergency()');
ok(/isAircraftInEmergency\(id\)/.test(mainSrc), 'updateAircraftLayer does not ask whether the aircraft is in an emergency');
ok(/classList\.toggle\('is-emergency', emergency\)/.test(mainSrc),
    'the emergency class is never toggled on the aircraft symbol');
ok(/\.aircraft-plane-shape\.is-emergency/.test(cssSrc),
    'public/style.css has no .aircraft-plane-shape.is-emergency rule - the class would do nothing');
ok(/@keyframes aircraft-emergency-flash/.test(cssSrc),
    'public/style.css has no aircraft-emergency-flash keyframes');
ok(/animation: aircraft-emergency-flash/.test(cssSrc),
    'the emergency rule does not run the flash animation');
if (/is-emergency[\s\S]{0,200}!important/.test(cssSrc)) {
    warn('an .is-emergency rule uses !important - it would beat the selected state instead of coexisting');
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
for (const w of warnings) console.warn(`  ! ${w}`);
if (failures.length) {
    console.error(`\n${failures.length} failure(s):`);
    for (const f of failures) console.error(`  x ${f}`);
    process.exit(1);
}
console.log('aircraft motion: glide interpolation, heading ease, trail geometry and emergency wiring OK');
