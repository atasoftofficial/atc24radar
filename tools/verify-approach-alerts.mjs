#!/usr/bin/env node
import { cppSource } from './cpp-source.mjs';
import { radarSourceText } from './radarSource.mjs';
/*
 * verify-approach-alerts.mjs - the arrival alerts contract.
 *
 * The scope now announces four moments on the final: the aircraft entering the
 * ILS cone, the localizer being captured, the Tower handoff and the touchdown -
 * plus the loss of the controller's own position. The audio cannot be heard in
 * CI, but the decisions behind it are exactly the ones that go wrong quietly:
 *
 *   - a DEPARTURE climbing along the same extended centreline announced as an
 *     arrival (every takeoff would cry "final");
 *   - an overflight clipping the cone sideways announced as an arrival;
 *   - a target crossing the CENTRELINE at 4 NM announced as "on last approach,
 *     contact Tower", or an aircraft drifting away from the runway told to
 *     call Tower - both are the same missing test: is the range closing?
 *   - an aircraft filed to another airport announced on this field's final;
 *   - the same aircraft repeating the same stage every poll;
 *   - a landing that can never be detected because the 5 degree funnel is 45 m
 *     wide at the threshold;
 *   - switching the alerts on and being told about everything already on final;
 *   - a position reported as lost on one empty poll of controllers.php.
 *
 * This file drives src/approachAlerts.js and src/positionClaim.js in Node and
 * checks that main.js is wired to them.
 *
 *   node tools/verify-approach-alerts.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const read = (relative) => readFileSync(join(root, relative), 'utf8').replace(/\r/g, '');
const importSource = async (relative) => import(
    'data:text/javascript;base64,' + Buffer.from(read(relative), 'utf8').toString('base64')
);

const approachSource = read('src/approachAlerts.js');
const ruleSource = read('src/goAroundRule.js');
const {
    GO_AROUND_MIN_DESCENT_FPM: RULE_MIN_DESCENT_FPM,
    GO_AROUND_MIN_RISE_FT: RULE_MIN_RISE_FT,
    isSteepGoAroundDescent,
    isGoAroundRise,
    isGoAround,
} = await import(pathToFileURL(join(root, 'src', 'goAroundRule.js')).href);
const {
    APPROACH_STAGES,
    CONE_HALF_ANGLE_DEG,
    CONE_LENGTH_NM,
    CONE_MAX_CLIMB_FPM,
    APPROACH_MAX_HEADING_OFF_DEG,
    CLOSING_MIN_KT,
    ESTABLISHED_PERP_NM,
    HANDOFF_NM,
    GO_AROUND_MIN_DESCENT_FPM,
    GO_AROUND_MIN_RISE_FT,
    LANDING_MAX_ALT_FT,
    approachGeometry,
    headingDifference,
    looksLikeArrival,
    closingRateKt,
    arrivalsForFields,
    stageFor,
    createApproachWatcher,
} = await import(pathToFileURL(join(root, 'src', 'approachAlerts.js')).href);
const { lostClaims, parseClaimKey } = await importSource('src/positionClaim.js');
const { SOUND_LEGEND } = await importSource('src/soundLog.js');

const mainSrc = radarSourceText();
const cssSrc = read('public/style.css');
const scopeSrc = read('src/scopeAlerts.js');

const failures = [];
const ok = (cond, msg) => { if (!cond) failures.push(msg); };

// ---------------------------------------------------------------------------
// A line with its threshold at the origin, running out to the NORTH: outward
// course 0 deg means dirY = -1 (the map's y axis points south), so a point
// `along` NM out on final sits at y = -along. Positions in the feed are world
// units * 100, so one NM is 3307.14286 feed units.
// ---------------------------------------------------------------------------
const UNITS_PER_NM = 3307.14286 / 100;   // world map units, what approachGeometry takes
const FEED_UNITS_PER_NM = 3307.14286;    // what position.x/position.y are in
const inbound = 180; // arrivals fly south onto this runway
const line = { tx: 0, ty: 0, dirX: 0, dirY: -1 };
const at = (along, perp = 0) => ({ position: { x: perp * FEED_UNITS_PER_NM, y: -along * FEED_UNITS_PER_NM } });
const runway = (overrides = {}) => ({ key: 'IRFD-25L', icao: 'IRFD', rwy: '25L', inbound, line, ...overrides });

// ---------------------------------------------------------------------------
// 1. Geometry
// ---------------------------------------------------------------------------
{
    ok(CONE_HALF_ANGLE_DEG === 5, 'the cone is no longer the chart\'s 5 degrees');
    ok(CONE_LENGTH_NM === 15, 'the cone is no longer 15 NM long');

    const on = approachGeometry(line, 0, -10 * UNITS_PER_NM);
    ok(Math.abs(on.alongNM - 10) < 0.001, `10 NM out measured ${on.alongNM} NM`);
    ok(Math.abs(on.perpNM) < 0.001, 'a point on the centreline is off the centreline');
    ok(on.inCone && on.established, 'an aircraft on the centreline at 10 NM is not established');

    const wide = approachGeometry(line, 2 * UNITS_PER_NM, -10 * UNITS_PER_NM);
    ok(!wide.inCone, 'an aircraft 2 NM off the centreline at 10 NM is inside the cone');
    ok(Math.abs(wide.perpNM - 2) < 0.001, 'the lateral offset is not 2 NM on the point\'s own side');

    ok(!approachGeometry(line, 0, 2 * UNITS_PER_NM).inCone,
        'an aircraft BEHIND the threshold is inside the cone');
    ok(!approachGeometry(line, 0, -20 * UNITS_PER_NM).inCone,
        'an aircraft beyond the drawn 15 NM is inside the cone');

    // The tip of the triangle is 0.044 NM wide at 0.5 NM - nothing real fits.
    ok(approachGeometry(line, 0.12 * UNITS_PER_NM, -0.5 * UNITS_PER_NM).inCone,
        'the cone has no minimum width at the threshold');
    ok(!approachGeometry(line, 0.4 * UNITS_PER_NM, -0.5 * UNITS_PER_NM).inCone,
        'the cone is wider than its minimum width at the threshold');

    ok(ESTABLISHED_PERP_NM > 0 && ESTABLISHED_PERP_NM < 1, 'the established tolerance is not usable');
    ok(HANDOFF_NM > 0 && HANDOFF_NM < CONE_LENGTH_NM, 'the handoff distance is outside the cone');
}

// ---------------------------------------------------------------------------
// 2. Arrival vs departure vs overflight
// ---------------------------------------------------------------------------
{
    ok(headingDifference(350, 10) === 20, 'headingDifference does not wrap around north');
    ok(headingDifference(90, 270) === 180, 'opposite headings are not 180 degrees apart');
    ok(headingDifference(null, 180) === null, 'a missing heading was turned into an angle');

    ok(looksLikeArrival({ heading: 180, fpm: -800 }, inbound), 'a descending inbound aircraft is not an arrival');
    ok(!looksLikeArrival({ heading: 180, fpm: CONE_MAX_CLIMB_FPM + 500 }, inbound),
        'a climbing departure is treated as an arrival');
    ok(!looksLikeArrival({ heading: inbound + APPROACH_MAX_HEADING_OFF_DEG + 10, fpm: -700 }, inbound),
        'an aircraft crossing the cone sideways is treated as an arrival');
    ok(looksLikeArrival({}, inbound), 'a feed without heading/fpm loses the alert entirely');

    // The closure test, on the same line: threshold at the origin, arrivals
    // flying south. An aircraft 10 NM out at 140 kt on the 180 track closes at
    // its whole speed; the one crossing at 90 degrees closes at nothing; the one
    // taking off to the north closes at MINUS its speed.
    const closing = (heading, speed = 140) => closingRateKt({ heading, speed }, line, 0, -10 * UNITS_PER_NM);
    ok(Math.abs(closing(180) - 140) < 1, `an aircraft on final closes at ${closing(180)} kt, not its speed`);
    ok(Math.abs(closing(270)) < 1, `a crossing aircraft closes at ${closing(270)} kt, not 0`);
    ok(closing(0) < -100, `an aircraft flying away closes at ${closing(0)} kt, not a negative speed`);
    ok(Number.isNaN(closingRateKt({ speed: 140 }, line, 0, -10 * UNITS_PER_NM)),
        'a missing track was turned into a closure rate');
    ok(Number.isNaN(closingRateKt({ heading: 180, speed: 140 }, line, 0, 0)),
        'closure was computed on top of the threshold, where the bearing means nothing');
    ok(closingRateKt({ groundSpeed: 120, speed: 500, heading: 180 }, line, 0, -10 * UNITS_PER_NM) === 120,
        'closure used the generic speed instead of the ground speed');

    ok(looksLikeArrival({ heading: 180, fpm: -700 }, inbound, 140), 'a closing aircraft is not an arrival');
    ok(!looksLikeArrival({ heading: 180, fpm: -700 }, inbound, CLOSING_MIN_KT - 5),
        'an aircraft that is not closing the runway is still treated as an arrival');

    ok(stageFor({ altitude: 4000 }, approachGeometry(line, 0, -10 * UNITS_PER_NM)) === APPROACH_STAGES.ESTABLISHED,
        'established at 10 NM is not stage 2');
    ok(stageFor({ altitude: 2500 }, approachGeometry(line, 0, -5 * UNITS_PER_NM)) === APPROACH_STAGES.HANDOFF,
        'inside 6 NM established is not the handoff stage');
    ok(stageFor({ altitude: 900 }, approachGeometry(line, 0, -0.8 * UNITS_PER_NM)) === APPROACH_STAGES.LANDED,
        'a low aircraft at 0.8 NM is not a landing');
    ok(stageFor({ isOnGround: true }, approachGeometry(line, 0, -0.7 * UNITS_PER_NM)) === APPROACH_STAGES.LANDED,
        'an aircraft on the ground at the threshold is not a landing');
    ok(stageFor({ altitude: LANDING_MAX_ALT_FT + 2000 }, approachGeometry(line, 0, -0.8 * UNITS_PER_NM)) !== APPROACH_STAGES.LANDED,
        'an aircraft overflying the threshold at altitude is reported as landed');
    ok(stageFor({ altitude: 12000 }, approachGeometry(line, 0.8 * UNITS_PER_NM, -12 * UNITS_PER_NM)) === APPROACH_STAGES.CONE,
        'an aircraft in the cone but off the line is not a cone entry');

    // The wider handoff corridor: outside the drawn 5 degrees, inside the 10
    // degrees / 1.5 NM a controller still calls "on final", and only inside 6 NM.
    const wideAt6 = approachGeometry(line, 0.7 * UNITS_PER_NM, -6 * UNITS_PER_NM);
    ok(!wideAt6.inCone && wideAt6.inCorridor, 'the handoff corridor is no wider than the drawn cone');
    ok(stageFor({ altitude: 3000 }, wideAt6) === APPROACH_STAGES.HANDOFF,
        'a wide but genuine final at 6 NM is not a Tower handoff');
    const wideAt12 = approachGeometry(line, 1.1 * UNITS_PER_NM, -12 * UNITS_PER_NM);
    ok(wideAt12.inCorridor && stageFor({ altitude: 5000 }, wideAt12) === APPROACH_STAGES.NONE,
        'the wide corridor raised a card far out on final');
    ok(!approachGeometry(line, 1.6 * UNITS_PER_NM, -6 * UNITS_PER_NM).inCorridor,
        'the handoff corridor has no outer limit');
}

// ---------------------------------------------------------------------------
// 2b. The shared go-around rule: VS <= -1200 ft/min, THEN +500 ft rise
// ---------------------------------------------------------------------------
{
    ok(GO_AROUND_MIN_DESCENT_FPM === 1200 && RULE_MIN_DESCENT_FPM === 1200,
        'the go-around steep-descent floor is not 1200 ft/min');
    ok(GO_AROUND_MIN_RISE_FT === 500 && RULE_MIN_RISE_FT === 500,
        'the go-around rise is not the requested 500 ft');
    ok(/GO_AROUND_MIN_DESCENT_FPM = 1200/.test(ruleSource) &&
       /GO_AROUND_MIN_RISE_FT = 500/.test(ruleSource),
        'src/goAroundRule.js does not hold the 1200/500 constants');
    ok(isSteepGoAroundDescent(-1200) && isSteepGoAroundDescent(-1800),
        '-1200 ft/min or steeper descent is not accepted');
    ok(!isSteepGoAroundDescent(-1199) && !isSteepGoAroundDescent(0) &&
       !isSteepGoAroundDescent(1500) && !isSteepGoAroundDescent(NaN) &&
       !isSteepGoAroundDescent(null),
        'a non-steep or missing vertical speed passed the descent rule');
    ok(isGoAroundRise(500) && isGoAroundRise(900) && !isGoAroundRise(499) &&
       !isGoAroundRise(NaN) && !isGoAroundRise(null),
        'the +500 ft rise boundary is wrong');
    ok(isGoAround(true, 500) && !isGoAround(true, 499) &&
       !isGoAround(false, 500) && !isGoAround(false, 2000),
        'the go-around helper does not require both steep descent and +500 ft rise');
}

// ---------------------------------------------------------------------------
// 3. The stage machine, in the order a real arrival goes through it
// ---------------------------------------------------------------------------
const poll = (watcher, feed) => watcher.update(feed, [runway()]);
{
    const watcher = createApproachWatcher();
    watcher.setActive(true);

    // The first poll after arming only SEEDS the state. A scope that was just
    // switched on must not announce everything already on final. (Seeded with
    // the aircraft present here, so the cone entry below is a real crossing.)
    const seeded = poll(watcher, { Z: { ...at(12, 0.9), altitude: 6000, heading: 180, fpm: -700 } });
    ok(seeded.cone.length === 0, 'switching the alerts on announced an aircraft already in the cone');
    ok(seeded.established.length === 0 && seeded.handoff.length === 0, 'the first poll announced a later stage');

    const cone = poll(watcher, { A: { ...at(12, 0.9), altitude: 6000, heading: 180, fpm: -700 } });
    ok(cone.cone.length === 1 && cone.cone[0].id === 'A', 'a second aircraft entering the cone was not reported');
    ok(cone.cone[0].rwy === '25L' && cone.cone[0].icao === 'IRFD', 'the cone event lost its runway');
    ok(cone.established.length === 0, 'a cone entry also fired the established card');

    const repeat = poll(watcher, { A: { ...at(11.5, 0.8), altitude: 5800, heading: 180, fpm: -700 } });
    ok(repeat.cone.length === 0, 'the same aircraft re-fired its cone entry every poll');

    const established = poll(watcher, { A: { ...at(10, 0.2), altitude: 5000, heading: 180, fpm: -700 } });
    ok(established.established.length === 1, 'the localizer capture was not reported');
    ok(Math.abs(established.established[0].alongNM - 10) < 0.01, 'the established card lost the distance');

    const handoff = poll(watcher, { A: { ...at(5, 0.1), altitude: 2500, heading: 180, fpm: -700 } });
    ok(handoff.handoff.length === 1, 'the Tower handoff was not reported');

    const landed = poll(watcher, { A: { ...at(0.8, 0.2), altitude: 700, heading: 180, fpm: -600 } });
    ok(landed.landed.length === 1, 'the touchdown was not reported');
    ok(landed.goAround.length === 0, 'a normal touchdown was reported as a go-around');

    const after = poll(watcher, { A: { ...at(0.6, 0.2), altitude: 200, heading: 180, fpm: -1300 } });
    ok(after.landed.length === 0, 'the touchdown repeated on the next poll');
    ok(after.goAround.length === 0, 'a steep descent without a +500 ft rise fired a go-around');

    // A go-around: the aircraft leaves the cone, comes back, and is a NEW
    // approach - it must be announced again instead of staying "landed".
    const reversal = poll(watcher, { A: { ...at(3, 4), altitude: 3000, heading: 180, fpm: 1200 } });
    ok(reversal.goAround.length === 1, 'a climbing reversal after the final was not reported as a go-around');
    const again = poll(watcher, { A: { ...at(12, 0.9), altitude: 4000, heading: 180, fpm: -700 } });
    ok(again.cone.length === 1, 'a re-approach after leaving the cone was swallowed');
}

// ---------------------------------------------------------------------------
// 3b. A go-around inside the corridor is one event, not a stream
// ---------------------------------------------------------------------------
{
    const watcher = createApproachWatcher();
    watcher.setActive(true);
    poll(watcher, {});
    const setup = poll(watcher, { G: { ...at(5, 0.1), altitude: 2500, heading: 180, speed: 150, fpm: -700 } });
    ok(setup.handoff.length === 1, 'the go-around test did not reach the handoff stage');

    // First the steep descent: VS -1300 ft/min takes the lowest altitude down
    // to 2300 ft. A later climb must clear +500 ft above that point.
    const steep = poll(watcher, { G: { ...at(4.8, 0.1), altitude: 2300, heading: 180, speed: 150, fpm: -1300 } });
    ok(steep.goAround.length === 0, 'a steep descent alone was reported as a go-around');
    const ga = poll(watcher, { G: { ...at(4.2, 0.1), altitude: 2800, heading: 180, speed: 150, fpm: 1200 } });
    ok(ga.goAround.length === 1 && ga.goAround[0].id === 'G', 'the steep-descent +500 ft reversal was not reported');
    ok(ga.goAround[0].rwy === '25L' && ga.goAround[0].icao === 'IRFD', 'the go-around lost its runway');
    ok(ga.goAround[0].riseFt === 500, 'the go-around card lost the 500 ft height rise');

    const repeat = poll(watcher, { G: { ...at(4, 0.1), altitude: 3000, heading: 180, speed: 150, fpm: 1100 } });
    ok(repeat.goAround.length === 0, 'the same go-around repeated every poll');
}

// ---------------------------------------------------------------------------
// 3c. The rule needs BOTH conditions: +499 is short, -1199 is gentle, and a
//     +500 ft bob without the steep descent is not a go-around
// ---------------------------------------------------------------------------
{
    const watcher = createApproachWatcher();
    watcher.setActive(true);
    poll(watcher, {});

    const setup = poll(watcher, { H: { ...at(10, 0.1), altitude: 3000, heading: 180, speed: 150, fpm: -700 } });
    ok(setup.established.length === 1, 'the go-around rule test did not reach the established stage');

    // -1199 ft/min is just above the steep-descent limit. The later +600 ft
    // climb is ignored because no steep descent was ever seen.
    const gentle = poll(watcher, { H: { ...at(9.9, 0.1), altitude: 2000, heading: 180, speed: 150, fpm: -1199 } });
    ok(gentle.goAround.length === 0, 'a -1199 ft/min descent fired a go-around');
    const bob = poll(watcher, { H: { ...at(9.8, 0.1), altitude: 2600, heading: 180, speed: 150, fpm: 350 } });
    ok(bob.goAround.length === 0, 'a +600 ft climb without a steep descent was a go-around');

    // Exactly -1200 ft/min is a steep descent. 499 ft is still short; 500 ft fires.
    const drop = poll(watcher, { H: { ...at(9.7, 0.1), altitude: 1500, heading: 180, speed: 150, fpm: -1200 } });
    ok(drop.goAround.length === 0, 'the steep-descent sample itself fired a go-around');
    const under = poll(watcher, { H: { ...at(9.6, 0.1), altitude: 1999, heading: 180, speed: 150, fpm: 350 } });
    ok(under.goAround.length === 0, 'a +499 ft climb after a steep descent was reported as a go-around');
    const climb = poll(watcher, { H: { ...at(9.5, 0.1), altitude: 2000, heading: 180, speed: 150, fpm: 350 } });
    ok(climb.goAround.length === 1 && climb.goAround[0].id === 'H' && climb.goAround[0].riseFt === 500,
        'a +500 ft climb after a -1200 ft/min descent was not reported as a go-around');

    // The crew corrects the go-around and descends back onto the same approach.
    // This must NOT announce established again; the lock holds until it leaves.
    const correction = poll(watcher, { H: { ...at(9.2, 0.1), altitude: 1900, heading: 180, speed: 150, fpm: -500 } });
    ok(correction.established.length === 0 && correction.handoff.length === 0,
        'a corrected go-around re-announced established on the same approach');

    const leave = poll(watcher, { H: { ...at(3, 4), altitude: 2200, heading: 180, speed: 150, fpm: 500 } });
    ok(leave.goAround.length === 0, 'leaving the corridor repeated the go-around');
    const again = poll(watcher, { H: { ...at(12, 0.9), altitude: 4000, heading: 180, speed: 150, fpm: -700 } });
    ok(again.cone.length === 1, 'a new approach after the go-around was swallowed');
}

// ---------------------------------------------------------------------------
// 3c-2. An earlier +500 ft climb before the steep descent does not count; the
//       rise must happen AFTER the steep descent.
// ---------------------------------------------------------------------------
{
    const watcher = createApproachWatcher();
    watcher.setActive(true);
    poll(watcher, {});
    poll(watcher, { N: { ...at(10, 0.1), altitude: 4000, heading: 180, speed: 150, fpm: -700 } });
    const earlyClimb = poll(watcher, { N: { ...at(9.9, 0.1), altitude: 4700, heading: 180, speed: 150, fpm: 350 } });
    ok(earlyClimb.goAround.length === 0, 'an early climb without a steep descent fired a go-around');
    const steep = poll(watcher, { N: { ...at(9.8, 0.1), altitude: 4500, heading: 180, speed: 150, fpm: -1500 } });
    ok(steep.goAround.length === 0, 'the steep descent fired a go-around without a rise');
    const shortRise = poll(watcher, { N: { ...at(9.7, 0.1), altitude: 4900, heading: 180, speed: 150, fpm: 350 } });
    ok(shortRise.goAround.length === 0, 'a rise measured from an altitude before the steep descent fired a go-around');
    const rise = poll(watcher, { N: { ...at(9.6, 0.1), altitude: 5000, heading: 180, speed: 150, fpm: 350 } });
    ok(rise.goAround.length === 1 && rise.goAround[0].riseFt === 500,
        'the +500 ft rise above the post-steep-descent low was not reported');
}

// ---------------------------------------------------------------------------
// 3d. A steep descent and +500 ft climb in the ILS cone is a go-around
// ---------------------------------------------------------------------------
{
    const watcher = createApproachWatcher();
    watcher.setActive(true);
    poll(watcher, {});
    const cone = poll(watcher, { C: { ...at(12, 0.9), altitude: 6000, heading: 180, speed: 150, fpm: -700 } });
    ok(cone.cone.length === 1, 'the cone go-around test did not enter the cone');
    const drop = poll(watcher, { C: { ...at(11.9, 0.9), altitude: 4500, heading: 180, speed: 150, fpm: -1300 } });
    ok(drop.goAround.length === 0, 'the steep descent in the ILS cone fired before the rise');
    const shortClimb = poll(watcher, { C: { ...at(11.8, 0.9), altitude: 4999, heading: 180, speed: 150, fpm: 350 } });
    ok(shortClimb.goAround.length === 0, 'a +499 ft climb in the ILS cone fired a go-around');
    const climb = poll(watcher, { C: { ...at(11.7, 0.9), altitude: 5000, heading: 180, speed: 150, fpm: 350 } });
    ok(climb.goAround.length === 1 && climb.goAround[0].riseFt === 500,
        'a steep descent then +500 ft climb in the ILS cone was not a go-around');
}

// ---------------------------------------------------------------------------
// 3e. A steep descent and +500 ft climb after touchdown is a go-around
// ---------------------------------------------------------------------------
{
    const watcher = createApproachWatcher();
    watcher.setActive(true);
    poll(watcher, {});
    const handoff = poll(watcher, { L: { ...at(5, 0.1), altitude: 2500, heading: 180, speed: 140, fpm: -1300 } });
    ok(handoff.handoff.length === 1, 'the landing test did not reach the Tower handoff');
    const landed = poll(watcher, { L: { ...at(0.8, 0.2), altitude: 700, heading: 180, speed: 140, fpm: -600 } });
    ok(landed.landed.length === 1, 'the landing test did not reach touchdown');
    const low = poll(watcher, { L: { ...at(0.7, 0.2), altitude: 200, heading: 180, speed: 140, fpm: -300 } });
    ok(low.goAround.length === 0, 'a normal rollout was reported as a go-around');
    const bounce = poll(watcher, { L: { ...at(0.7, 0.2), altitude: 700, heading: 180, speed: 140, fpm: 0 } });
    ok(bounce.goAround.length === 1 && bounce.goAround[0].riseFt === 500,
        'a steep descent then +500 ft climb after touchdown was not a go-around');

    // The same +500 ft bounce without a steep descent is not a go-around.
    const quiet = createApproachWatcher();
    quiet.setActive(true);
    poll(quiet, {});
    poll(quiet, { Q: { ...at(5, 0.1), altitude: 2500, heading: 180, speed: 140, fpm: -700 } });
    const quietLanded = poll(quiet, { Q: { ...at(0.8, 0.2), altitude: 700, heading: 180, speed: 140, fpm: -600 } });
    ok(quietLanded.landed.length === 1, 'the no-steep rollout test did not reach touchdown');
    poll(quiet, { Q: { ...at(0.7, 0.2), altitude: 200, heading: 180, speed: 140, fpm: -300 } });
    const quietBounce = poll(quiet, { Q: { ...at(0.7, 0.2), altitude: 700, heading: 180, speed: 140, fpm: 0 } });
    ok(quietBounce.goAround.length === 0, 'a +500 ft bounce without a steep descent was reported as a go-around');
}

// A touchdown at sea level (0 ft) must still seed the reference. The Windows
// port used to require altitude > 0 and missed this exact case.
{
    const watcher = createApproachWatcher();
    watcher.setActive(true);
    poll(watcher, {});
    const handoff = poll(watcher, { Z: { ...at(5, 0.1), altitude: 2500, heading: 180, speed: 140, fpm: -1300 } });
    ok(handoff.handoff.length === 1, 'the sea-level test did not reach the Tower handoff');
    const touch = poll(watcher, { Z: { ...at(0.8, 0.1), altitude: 0, heading: 180, speed: 140, fpm: -300 } });
    ok(touch.landed.length === 1, 'a touchdown at 0 ft was not a landing');
    const climb = poll(watcher, { Z: { ...at(0.7, 0.1), altitude: 500, heading: 180, speed: 140, fpm: 0 } });
    ok(climb.goAround.length === 1 && climb.goAround[0].riseFt === 500,
        'a steep descent then +500 ft climb from a 0 ft touchdown was not a go-around');
}

// ---------------------------------------------------------------------------
// 4. Departures, overflights, ground traffic and other runways
// ---------------------------------------------------------------------------
{
    const watcher = createApproachWatcher();
    watcher.setActive(true);
    poll(watcher, {});
    const departure = poll(watcher, { D: { ...at(2, 0.1), altitude: 900, heading: 250, fpm: 1800 } });
    ok(departure.cone.length === 0, 'a climbing departure on the centreline was announced as an arrival');

    const overflight = poll(watcher, { O: { ...at(10, 0.2), altitude: 12000, heading: 270, speed: 210, fpm: -760 } });
    ok(overflight.cone.length === 0, 'an aircraft crossing the cone at 90 degrees was announced as an arrival');

    // The two live-scope reports this section exists for: a target crossing the
    // centreline at 4 NM (inside the handoff gate, on the line for a moment) and
    // one that is drifting away from the runway while sitting on the line.
    const crossing = poll(watcher, { C: { ...at(4, 0.1), altitude: 3000, heading: 270, speed: 160, fpm: 0 } });
    ok(!crossing.handoff.length && !crossing.established.length,
        'an aircraft crossing the centreline at 4 NM was told to contact Tower');

    const receding = poll(watcher, { R: { ...at(5, 0.1), altitude: 3000, heading: 0, speed: 180, fpm: 1200 } });
    ok(!receding.handoff.length && !receding.established.length,
        'an aircraft flying AWAY from the runway was told to contact Tower');

    const hovering = poll(watcher, { H: { ...at(3, 0.1), altitude: 1200, heading: 180, groundSpeed: 0, fpm: 0 } });
    ok(!hovering.handoff.length && !hovering.established.length,
        'a helicopter hovering on the centreline was told to contact Tower');

    // A wide but genuine final: never touched the drawn 5 degree cone, but on the
    // centreline's side at 5 NM, inbound and closing - the handoff the live scope
    // never gave.
    const wide = poll(watcher, { W: { ...at(5, 0.75), altitude: 2600, heading: 180, speed: 140, fpm: -700 } });
    ok(wide.handoff.length === 1 && wide.handoff[0].id === 'W',
        'a wide but closing final got no Tower handoff');

    const taxiing = poll(watcher, { T: { ...at(0.9, 0.1), altitude: 0, heading: 250, fpm: 0, isOnGround: true } });
    ok(taxiing.cone.length === 0 && taxiing.landed.length === 0,
        'a taxiing aircraft on the centreline was announced');

    // The opposite runway's line must not claim an aircraft flying the 25 final.
    const opposite = {
        key: 'IRFD-07R', icao: 'IRFD', rwy: '07R', inbound: 250,
        line: { tx: 0, ty: 0, dirX: 0.94, dirY: 0.34 },
    };
    const events = watcher.update({ A: { ...at(10, 0.2), altitude: 5000, heading: 180, fpm: -700 } }, [runway(), opposite]);
    ok(events.cone.every((event) => event.rwy === '25L'), 'an aircraft was reported on the wrong runway');
}

// ---------------------------------------------------------------------------
// 5. Clearing, re-arming and the feed losing an aircraft
// ---------------------------------------------------------------------------
{
    const watcher = createApproachWatcher();
    watcher.setActive(true);
    poll(watcher, {});
    poll(watcher, { A: { ...at(12, 0.9), altitude: 6000, heading: 180, fpm: -700 } });

    // The aircraft leaves the feed (logged off, landed elsewhere): its stage is
    // forgotten, so the same callsign later is a fresh approach.
    const gone = poll(watcher, {});
    ok(gone.cone.length === 0, 'an empty feed produced an alert');
    const back = poll(watcher, { A: { ...at(12, 0.9), altitude: 6000, heading: 180, fpm: -700 } });
    ok(back.cone.length === 1, 'an aircraft that left the feed kept its old stage');

    watcher.setActive(false);
    const off = poll(watcher, { B: { ...at(12, 0.9), altitude: 6000, heading: 180, fpm: -700 } });
    ok(off.cone.length === 0 && off.handoff.length === 0, 'a disabled watcher still reported alerts');

    // Re-arming is quiet again.
    watcher.setActive(true);
    const rearmed = poll(watcher, { B: { ...at(12, 0.9), altitude: 6000, heading: 180, fpm: -700 } });
    ok(rearmed.cone.length === 0, 're-arming the alerts announced everything already inside');
}

// ---------------------------------------------------------------------------
// 6. Position loss: one missing refresh is not a loss
// ---------------------------------------------------------------------------
{
    ok(parseClaimKey('IRFD|TWR').airport === 'IRFD' && parseClaimKey('IRFD|TWR').position === 'TWR',
        'a claim key does not parse back');
    ok(parseClaimKey('nonsense') === null && parseClaimKey('') === null, 'a malformed claim key parsed');

    const held = [{ airport: 'IRFD', position: 'TWR' }, { airport: 'IRFD', position: 'GND' }];
    const lost = lostClaims(['IRFD|TWR', 'IRFD|GND'], [{ airport: 'IRFD', position: 'GND' }]);
    ok(lost.length === 1 && lost[0].position === 'TWR', 'the lost position is not the one that disappeared');
    ok(lostClaims([], held).length === 0, 'a position was reported lost from an empty history');
    ok(lostClaims(['IRFD|TWR'], held).length === 0, 'a still-held position was reported lost');
}

// ---------------------------------------------------------------------------
// 7. Wiring: the scope calls it, the tones exist and the cards are styled
// ---------------------------------------------------------------------------
{
    ok(/import \{ createApproachWatcher, arrivalsForFields \} from '\.\/approachAlerts\.js\?v=\d+'/.test(mainSrc),
        'main.js does not import the approach watcher and its destination filter');
    ok(/updateApproachAlerts\(enrichedAircraftMap\)/.test(mainSrc),
        'the approach alerts are never updated from the data loop');
    ok(/arrivalsForFields\(data, lines\.map\(entry => entry\.icao\), filedAirportCode\)/.test(mainSrc),
        'the arrival alerts do not read the filed destination');
    ok(/approachLines\.getApproachLine\(station, rwy\)/.test(mainSrc),
        'the alerts do not use the drawn approach line');
    ok(/events\.goAround/.test(mainSrc) && /GO AROUND - \$\{group\.icao\}/.test(mainSrc),
        'main.js never turns a detected go-around into a notification');
    ok(/approachWatcher\.reset\(\)/.test(mainSrc) && /approachStation/.test(mainSrc),
        'changing the field does not re-arm the approach alerts quietly');
    ok(/goAroundRule\.js/.test(approachSource) &&
       /isSteepGoAroundDescent/.test(approachSource) && /isGoAround\(/.test(approachSource),
        'the web approach watcher does not use the shared steep-descent +500 ft rule');
    const appSrc = cppSource('app');
    const ruleHeader = read('desktop/src/goaround_rule.h');
    ok(/kMinDescentFpm = 1200\.0/.test(ruleHeader) && /kMinRiseFt = 500\.0/.test(ruleHeader) &&
       /isSteepDescent/.test(ruleHeader) && /isReversal/.test(ruleHeader),
        'desktop/src/goaround_rule.h does not hold the 1200/500 rule');
    ok(/goaround_rule\.h/.test(appSrc) && /row\.tracker\.observe\(/.test(appSrc) &&
       /tracker\.confirmed\(/.test(appSrc),
        'the Windows go-around is not the steep-descent +500 ft rule');
    ok(!/ac\.altitude - row\.minAltitude >= 300\.0/.test(appSrc),
        'the Windows go-around still uses the old +300 ft rule');
    ok(/if \(row\.goAround\) continue;/.test(appSrc),
        'the Windows scope re-announces established after a go-around');
    ok(!/ac\.altitude > 0/.test(appSrc),
        'the Windows watcher ignores a touchdown at 0 ft');
    ok(/previous->second\.stage >= 1/.test(appSrc) && /row\.stage >= 1/.test(appSrc),
        'the Windows watcher does not track the lowest altitude from the cone');

    // Only an APP or CTR hands arrivals over; a TWR is never told to call itself.
    ok(/const APPROACH_HANDOFF_POSITIONS = new Set\(\['APP', 'CTR'\]\)/.test(mainSrc),
        'the handoff card is not limited to APP/CTR');
    ok(/if \(kind !== 'landed' && !handsOff\) return;/.test(mainSrc),
        'a tower position is told to hand an aircraft to itself');

    // The wording the user asked for, in English, on the card.
    ok(/advise contact Tower/.test(mainSrc), 'the handoff card does not say to call Tower');
    ok(/established on the \$\{group\.rwy\} approach/.test(mainSrc),
        'the established card does not say the aircraft is established');
    ok(/towerFrequencyFor\(group\.icao\)/.test(mainSrc),
        'the handoff card does not carry the Tower frequency');

    // Position loss.
    ok(/import \{[^}]*lostClaims[^}]*\} from '\.\/positionClaim\.js\?v=\d+'/.test(mainSrc),
        'main.js does not import lostClaims');
    ok(/reportLostClaims\(name, claims\)/.test(mainSrc), 'main.js never checks for a lost position');
    ok(/playScopeChime\('lost'/.test(mainSrc) && /kind: 'lost'/.test(mainSrc),
        'losing a position makes no sound or shows no card');
    ok(/pendingLostClaims/.test(mainSrc) && /pendingLostClaims\.has\(key\)/.test(mainSrc),
        'a single empty controllers.php answer would report a lost position');

    // Every new tone is defined, explained and styled.
    for (const kind of ['cone', 'approach', 'handoff', 'landed', 'lost']) {
        ok(new RegExp(`\\b${kind}: \\{ tones:`).test(scopeSrc), `scopeAlerts.js has no '${kind}' chime`);
        ok(SOUND_LEGEND.some((item) => item.kind === kind), `the Sounds panel does not explain '${kind}'`);
        ok(cssSrc.includes(`.scope-toast--${kind}`), `style.css has no .scope-toast--${kind} card`);
    }
    ok(/SOUND_KINDS_WITH_OWN_CARD[\s\S]{0,400}'cone', 'approach', 'handoff', 'landed'/.test(mainSrc),
        'the arrival cards would be doubled by the generic sound card');
}

// ---------------------------------------------------------------------------
// 8. The filed destination: an arrival for another field is not our alert
// ---------------------------------------------------------------------------
{
    const lookup = (value) => ({ 'IRFD': 'IRFD', 'GREATER ROCKFORD': 'IRFD', 'ITKO': 'ITKO', 'PERTH': 'ITKO' })[String(value).toUpperCase()] || '';
    const feed = {
        A: { flightPlan: { arriving: 'Greater Rockford' } },
        B: { flightPlan: { arriving: 'Perth' } },
        C: { flightPlan: null },
        D: { flightPlan: { arriving: 'Somewhere New' } },
        E: { flightPlan: { arriving: 'IRFD' } },
    };
    const kept = Object.keys(arrivalsForFields(feed, ['IRFD'], lookup)).sort().join(',');
    ok(kept === 'A,C,D,E', `the destination filter kept ${kept} instead of A,C,D,E`);
    ok(Object.keys(arrivalsForFields(feed, ['IRFD', 'ITKO'], lookup)).length === 5,
        'an aircraft arriving at a second field of the same scope was dropped');
    ok(Object.keys(arrivalsForFields(feed, [], lookup)).length === 5,
        'an empty field list dropped every aircraft');
    ok(Object.keys(arrivalsForFields(feed, ['IRFD'])).length === 5,
        'without a lookup every plan became "not ours"');
}

// ---------------------------------------------------------------------------
const failuresCount = failures.length;
if (failuresCount) {
    console.log(`FAIL (${failuresCount})\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log('PASS');
