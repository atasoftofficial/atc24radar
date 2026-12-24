import { cppSource } from './cpp-source.mjs';
// The pair-resolution rule and the traffic engine behind every traffic card.
// Both modules are loaded from the very files the browser imports, so this
// check tests the shipped maths rather than a copy of it. The Windows engine
// (desktop/src/traffic.cpp) carries the same rule; its side is checked as
// source at the end.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(root, path), 'utf8').replace(/\r/g, '');

function load(path, exports, inject = {}) {
    const body = read(path)
        .replace(/^import .*$/gm, '')
        .replace(/^export default\s*/m, 'const __default = ')
        .replace(/^export /gm, '');
    const names = Object.keys(inject);
    const factory = new Function(...names, `${body}\nreturn { ${exports.join(', ')} };`);
    return factory(...names.map(name => inject[name]));
}

const advice = load('src/trafficAdvice.js',
    ['pairAdvice', 'pairPlan', 'turnHeading', 'turnSide', 'turnIsPossible', 'pairMeasure', 'turnNeedNM', 'ADVICE_TURN_DEGREES', 'solvePair']);
const { pairAdvice, pairPlan, turnHeading, turnIsPossible, pairMeasure } = advice;

const engineModule = load('src/trafficEngine.js',
    ['createTrafficEngine', 'bearingTo', 'NM_TO_WORLD'],
    { pairPlan: advice.pairPlan, pairMeasure: advice.pairMeasure });

let checks = 0;
const failures = [];
function ok(condition, name) {
    checks += 1;
    if (!condition) failures.push(name);
}
function eq(actual, expected, name) {
    checks += 1;
    if (actual !== expected) failures.push(`${name}\n      got:  ${actual}\n      want: ${expected}`);
}

// ---------------------------------------------------------------------------
// 1. The rule, without geometry (the behaviour the engines had before v2)
// ---------------------------------------------------------------------------
const base = {
    nameA: 'AAL1',
    nameB: 'DAL2',
    headingA: 90,
    headingB: 270,
    altitudeA: 5000,
    altitudeB: 5000,
    clockA: 12,
    clockB: 12,
    distanceNM: 2.0,
    altDiff: 0,
    vertical: false,
};

eq(pairAdvice({ ...base, distanceNM: 1.5, altDiff: 100, vertical: true }),
    'Vertical: AAL1 climb 1000 ft, DAL2 descend 1000 ft.',
    'a confirmed Alert at 1.5 NM takes a turn instead of the vertical split');
eq(pairAdvice({ ...base, distanceNM: 0.8, altDiff: 500 }),
    'Vertical: AAL1 climb 1000 ft, DAL2 maintain 5000 ft.',
    'an advisory inside 1 NM does not split the pair in height');
eq(pairAdvice({ ...base, nameA: 'ZULU1', nameB: 'ALPHA2', distanceNM: 0.3, altDiff: 100 }),
    'Vertical: ALPHA2 climb 1000 ft, ZULU1 descend 1000 ft.',
    'the same-level split no longer follows the callsign order');
eq(pairAdvice({ ...base, distanceNM: 0.8, altDiff: 500, altitudeA: 4500, altitudeB: 5000 }),
    'Vertical: DAL2 climb 1000 ft, AAL1 maintain 4500 ft.',
    'the lower aircraft no longer climbs away from the higher one');
eq(pairAdvice({ ...base, distanceNM: 0.5, altDiff: 400, altitudeA: 40500, altitudeB: 40100, vertical: true }),
    'Vertical: DAL2 descend 1000 ft, AAL1 maintain 40500 ft.',
    'the ceiling fallback does not send the high aircraft up');
eq(pairAdvice({ ...base, distanceNM: 2.0 }),
    'AAL1 right HDG 120, DAL2 right HDG 300.',
    'traffic dead ahead no longer makes both aircraft break right');
eq(pairAdvice({ ...base, distanceNM: 2.0, clockA: 2, clockB: 2 }),
    'AAL1 left HDG 060, DAL2 left HDG 240.',
    'traffic on the right is not passed by turning left');
eq(turnHeading(10, 6), 40, 'dead astern does not break right');
eq(pairAdvice({ ...base, headingA: 350, headingB: 170, distanceNM: 2.0 }),
    'AAL1 right HDG 020, DAL2 right HDG 200.',
    'the new heading does not wrap through 360');

// ---------------------------------------------------------------------------
// 2. Geometry: is a turn still enough?
// ---------------------------------------------------------------------------
// Head-on, 250 kt each: 500 kt closure. A 30 degree turn needs 2.8 NM.
ok(turnIsPossible({ distanceNM: 3.0, closureKt: 500, tcpa: 21.6 }) === true,
    'a 3 NM head-on pair is told the turn cannot work');
ok(turnIsPossible({ distanceNM: 2.0, closureKt: 500, tcpa: 14.4 }) === false,
    'a 2 NM head-on pair is still given a turn that cannot work');
ok(turnIsPossible({ distanceNM: 1.2, closureKt: 120, tcpa: 36 }) === true,
    'a slow closure at 1.2 NM is forced into the vertical split');
ok(advice.turnNeedNM(500) > 2.7 && advice.turnNeedNM(500) < 2.9,
    'the distance a 500 kt turn needs is not about 2.8 NM');

// The old flat 1 NM is now derived from the closure: 500 kt head-on at 2 NM
// has no turn time left (14 s), so the pair is split in height - and because
// both are fast and the time is gone, BOTH aircraft move, in capitals.
const headOn = {
    ...base, distanceNM: 2.0, speedA: 250, speedB: 250, bearingAB: 90, altDiff: 0,
};
const fast = pairPlan(headOn);
eq(fast.kind, 'vertical', 'a 2 NM head-on pair at 500 kt closure is not split in height');
eq(fast.urgent, true, 'a 2 NM head-on pair at 500 kt closure is not urgent');
eq(fast.text, 'VERTICAL: AAL1 CLIMB 1000 FT, DAL2 DESCEND 1000 FT.',
    'the no-time-left case does not give both aircraft a vertical instruction in capitals');

// With height already separating them, both still move - one up, one down.
eq(pairAdvice({ ...headOn, altDiff: 500, altitudeA: 5000, altitudeB: 4500 }),
    'VERTICAL: AAL1 CLIMB 1000 FT, DAL2 DESCEND 1000 FT.',
    'the urgent split does not move both aircraft away from each other');

// 3 NM out there is still time: a turn, and the sentence reports the result.
const roomy = pairPlan({ ...headOn, distanceNM: 3.0 });
eq(roomy.kind, 'turn', 'a 3 NM head-on pair is split in height instead of turning');
eq(roomy.urgent, false, 'a 3 NM head-on pair is called urgent');
ok(/\-> \d\.\d NM\.$/.test(roomy.text), 'the turn sentence does not report the closest approach it produces');

// One fast and one slow is not the "both very fast" case.
eq(pairPlan({ ...headOn, speedA: 250, speedB: 120 }).urgent, false,
    'a fast aircraft against a slow one is treated as the no-time-left case');

// The geometry is honest: a 500 kt pair 3 NM apart really does close in ~21 s.
const measured = pairMeasure({ distanceNM: 3, bearingAB: 90, headingA: 90, headingB: 270, speedA: 250, speedB: 250 });
ok(measured.closingKt > 495 && measured.closingKt < 505, 'the closing speed of a head-on pair is not 500 kt');
ok(measured.tcpa > 20 && measured.tcpa < 23, 'the time to the closest approach of a head-on pair is not ~21 s');

// ---------------------------------------------------------------------------
// 3. The two geometries that are not a conflict
// ---------------------------------------------------------------------------
eq(pairAdvice({ ...base, inTrail: true, distanceNM: 0.8, clockA: 12, closingKt: 60 }),
    'DAL2 0.8 NM ahead - AAL1 reduce 20 kt.',
    'an in-trail pair is not answered with speed');
eq(pairAdvice({ ...base, inTrail: true, distanceNM: 2.1, clockA: 6, closingKt: 10 }),
    'AAL1 2.1 NM ahead - DAL2 maintain spacing.',
    'a stable in-trail pair is told to slow down');
eq(pairAdvice({ ...base, abeam: true, distanceNM: 0.3 }),
    'parallel traffic 0.3 NM abeam - maintain heading and level.',
    'a parallel approach is treated as a conflict');
eq(pairAdvice({ ...base, separating: true, distanceNM: 0.25, closingKt: -40 }),
    'passing 0.3 NM, opening 40 kt - no action needed.',
    'a pair that is already opening is given a manoeuvre');

// ---------------------------------------------------------------------------
// 4. The vertical rule reads the trend
// ---------------------------------------------------------------------------
eq(pairAdvice({ ...base, vertical: true, altDiff: 1000, altitudeA: 5000, altitudeB: 4000, rateB: 2000 }),
    'Vertical: DAL2 stop climb at 4000 ft, AAL1 climb 1000 ft.',
    'an aircraft climbing into the other one is told to maintain instead of stopping');
eq(pairAdvice({ ...base, vertical: true, altDiff: 500, altitudeA: 5000, altitudeB: 4500, blockedAbove: true }),
    'Vertical: DAL2 descend 1000 ft, AAL1 maintain 5000 ft.',
    'a climb blocked by third traffic is still advised');
eq(pairAdvice({ ...base, vertical: true, holdB: true, altDiff: 500, altitudeA: 5000, altitudeB: 4500 }),
    'Vertical: AAL1 climb 1000 ft, DAL2 maintain 4500 ft.',
    'a held aircraft is still moved by a quieter pair');
eq(pairAdvice({ ...base, holdB: true, distanceNM: 2.0 }),
    'AAL1 right HDG 120, DAL2 maintain heading.',
    'a held aircraft is told to turn as well');

// ---------------------------------------------------------------------------
// 5. The engine: tiers, latching, hysteresis, spacing, min separation
// ---------------------------------------------------------------------------
const NM = engineModule.NM_TO_WORLD;
const createTrafficEngine = engineModule.createTrafficEngine;
const engine = createTrafficEngine();

function plane(id, x, y, hdg, alt = 3000, spd = 250) {
    return { id, name: id, x, y, alt, spd, hdg, ground: false };
}

// Head-on, 0.8 NM: TA on the first cycle, then the Alert after the hold.
let now = 100000;
const headOnPair = () => [
    plane('AAL1', -0.4 * NM, 0, 90),
    plane('DAL2', 0.4 * NM, 0, 270),
];
let conflicts = [];
for (let i = 0; i < 6; i++) {
    now += 1300;
    conflicts = engine.update(headOnPair(), { now, inArea: () => true });
}
const ra = conflicts.find(c => c.key.includes('AAL1'));
ok(!!ra, 'a closing pair inside 1 NM raises no card');
eq(ra && ra.tier, 'RA', 'a closing pair never reaches the Alert tier');
eq(ra && ra.urgent, true, 'a fast pair with no turn time left is not urgent');
ok(ra && ra.advice === 'VERTICAL: AAL1 CLIMB 1000 FT, DAL2 DESCEND 1000 FT.',
    'the engine does not hand both aircraft a vertical instruction');

// The sentence is recomputed every poll (the numbers must follow the pair),
// but the answer type stays the same while the geometry does.
const firstText = ra.advice;
now += 1300;
const again = engine.update(headOnPair(), { now, inArea: () => true }).find(c => c.key === ra.key);
eq(again && again.advice, firstText, 'the advice is rewritten on every poll instead of kept stable');

// A latched horizontal answer is kept when a turn is still possible...
const keptTurn = pairPlan({ ...base, distanceNM: 1.5, speedA: 120, speedB: 120, bearingAB: 90, preferTurn: true });
eq(keptTurn.kind, 'turn', 'a stable turn answer is replaced by a height split for no reason');
// ...and a latched vertical answer stays vertical even when a turn is possible.
const keptVertical = pairPlan({ ...base, distanceNM: 3.0, speedA: 120, speedB: 120, bearingAB: 90, preferVertical: true });
eq(keptVertical.kind, 'vertical', 'a stable height answer is replaced by a turn for no reason');
ok(again && again.minSepNm <= again.distanceNm, 'the minimum separation is larger than the current range');

// Two aircraft in trail: a quiet advisory with a speed answer, no Alert.
engine.reset();
now = 200000;
const trail = () => [
    plane('AAL1', 0, 0, 360, 3000, 250),
    plane('DAL2', 0, -0.8 * NM, 360, 3000, 200),
];
let trailConflicts = [];
for (let i = 0; i < 6; i++) {
    now += 1300;
    trailConflicts = engine.update(trail(), { now, inArea: () => true });
}
const trailCard = trailConflicts.find(c => c.key.includes('AAL1'));
ok(!!trailCard && trailCard.tier === 'TA', 'an in-trail pair is escalated into an Alert');
eq(trailCard && trailCard.kind, 'spacing', 'an in-trail pair is not answered with spacing');
ok(trailCard && /DAL2 0\.8 NM ahead - AAL1 reduce 20 kt\./.test(trailCard.advice),
    'the in-trail card does not name the leader and the speed reduction');

// Parallel tracks, 0.3 NM abeam: informational only.
engine.reset();
now = 300000;
const abeam = () => [
    plane('AAL1', 0, 0, 360, 3000, 200),
    plane('DAL2', 0.3 * NM, 0, 360, 3000, 200),
];
let abeamConflicts = [];
for (let i = 0; i < 4; i++) {
    now += 1300;
    abeamConflicts = engine.update(abeam(), { now, inArea: () => true });
}
const abeamCard = abeamConflicts.find(c => c.key.includes('AAL1'));
ok(!!abeamCard && abeamCard.kind === 'abeam', 'a parallel pair is treated as a conflict');

// A pair that is opening inside 0.35 NM is "passing", not a conflict.
engine.reset();
now = 400000;
// Both flying AWAY from each other, 0.3 NM apart: already over.
const passing = () => [
    plane('AAL1', -0.15 * NM, 0, 270, 3000, 250),
    plane('DAL2', 0.15 * NM, 0, 90, 3000, 250),
];
let passConflicts = [];
for (let i = 0; i < 4; i++) {
    now += 1300;
    passConflicts = engine.update(passing(), { now, inArea: () => true });
}
const passCard = passConflicts.find(c => c.key.includes('AAL1'));
ok(!!passCard && passCard.tier === 'PROXIMITY', 'a pair already opening inside 0.35 NM is carded as a conflict');
ok(passCard && /no action needed/.test(passCard.advice), 'a passing pair is given a manoeuvre');

// The area gate still runs before any state is touched.
engine.reset();
now = 500000;
const gated = engine.update(headOnPair(), { now, inArea: () => false });
eq(gated.length, 0, 'a pair outside the controller area is still carded');

// ---------------------------------------------------------------------------
// 5b. The option search: every chance, best and safest
// ---------------------------------------------------------------------------
{
    const crossing = {
        nameA: 'AAL1', nameB: 'DAL2',
        headingA: 0, headingB: 90,
        altitudeA: 5000, altitudeB: 5000,
        speedA: 220, speedB: 220,
        distanceNM: 2.0, bearingAB: 45,
        others: [],
    };
    const solved = advice.solvePair(crossing);
    ok(!!solved && / -> [\d.]+ NM\.$/.test(solved.text),
        'the option search gives no sentence with the separation it produces');
    ok(solved && solved.moves.length === 2, 'the option search does not name one move per aircraft');

    // A climb into third traffic is not offered at all.
    const blocked = advice.solvePair({ ...crossing, others: [{ x: 0, y: 0, alt: 6000 }] });
    ok(blocked && blocked.moves[0].verb !== 'climb',
        'the option search climbs into third traffic');

    // An aircraft already in an emergency is never told to manoeuvre.
    const frozen = advice.solvePair({ ...crossing, emergencyA: true });
    ok(frozen && frozen.moves[0].verb === 'hold',
        'an aircraft in an emergency is given a manoeuvre');

    // The same geometry twice gives the same answer (the card must not flip).
    ok(advice.solvePair(crossing).text === advice.solvePair(crossing).text,
        'the option search is not deterministic');

    // The full plan (not just the search) never manoeuvres an emergency aircraft.
    const emPlan = advice.pairPlan({
        nameA: 'AAL1', nameB: 'DAL2', headingA: 0, headingB: 90,
        altitudeA: 5000, altitudeB: 5000, speedA: 220, speedB: 220,
        distanceNM: 2.0, bearingAB: 45, clockA: 12, clockB: 12, altDiff: 0,
        others: [], emergencyA: true,
    });
    ok(emPlan && !/AAL1 (climb|descend|turn|reduce)/.test(emPlan.text),
        'an aircraft in an emergency is given a manoeuvre: ' + (emPlan && emPlan.text));

    // A height split is printed in feet, never as a range it does not have.
    const low = advice.pairPlan({
        nameA: 'AAL1', nameB: 'DAL2', headingA: 0, headingB: 180,
        altitudeA: 5000, altitudeB: 5000, speedA: 200, speedB: 200,
        distanceNM: 0.9, bearingAB: 0, clockA: 12, clockB: 12, altDiff: 0, others: [],
    });
    ok(low && / -> \d+ ft\.$/.test(low.text),
        'a height split is reported as a range: ' + (low && low.text));

    // The turn gate uses the measured closure, not just the range: 8 s to the
    // closest approach at 2 NM is still no time to turn.
    const late = advice.pairPlan({
        nameA: 'AAL1', nameB: 'DAL2', headingA: 0, headingB: 180,
        altitudeA: 5000, altitudeB: 5000, speedA: 200, speedB: 200,
        distanceNM: 2.0, bearingAB: 0, clockA: 12, clockB: 12, altDiff: 0,
        closingKt: 300, tcpa: 8, others: [],
    });
    ok(late && !/(left|right) HDG/.test(late.text),
        'a turn is offered with no time to fly it: ' + (late && late.text));

    // A missing time to the closest approach is not "zero seconds".
    ok(advice.turnIsPossible({ distanceNM: 2, closureKt: 300, tcpa: null }) === true,
        'a null closest-approach time blocks the turn');

    // Nothing may move when the arbiter already committed the free aircraft,
    // or when both crews are dealing with an emergency.
    const arbiter = advice.pairPlan({ ...crossing, emergencyA: true, holdB: true });
    ok(arbiter && !/(climb|descend|turn|reduce)/i.test(arbiter.text),
        'an arbiter hold is ignored for an emergency pair: ' + (arbiter && arbiter.text));
    const both = advice.pairPlan({ ...crossing, emergencyA: true, emergencyB: true });
    ok(both && !/(climb|descend|turn|reduce)/i.test(both.text),
        'one of two emergency aircraft is given a manoeuvre: ' + (both && both.text));
}

// ---------------------------------------------------------------------------
// 6. Wiring: both engines use the one rule
// ---------------------------------------------------------------------------
const emergency = read('src/emergency.js');
ok(/import \{ createTrafficEngine \} from '\.\/trafficEngine\.js\?v=\d+'/.test(emergency),
    'emergency.js does not use the shared traffic engine');
ok(/announceTraffic\(/.test(emergency), 'the no-time-left advice is never spoken');

const native = read('desktop/src/traffic.cpp');
ok(/vertical \|\| urgent \|\| !turnPossible/.test(native),
    'the Windows engine does not split a confirmed Alert in height');
ok(/ADVICE_URGENT_SECONDS/.test(native) || /URGENT_SECONDS/.test(native),
    'the Windows engine has no no-time-left rule');
ok(/CLIMB 1000 FT|CLIMB '"'"'|"CLIMB /.test(native) || /upper|upperCase|toUpper/.test(native),
    'the Windows engine never gives both aircraft the urgent vertical instruction');
const appSource = cppSource('app');
ok(/conflict\.urgent/.test(appSource), 'the Windows scope never speaks the urgent advice');
ok(/trafficAdvice|pairPlan/.test(native) || /resolutionAdvice/.test(native),
    'the Windows engine does not carry the shared advice rule');
ok(/o'clock of " \+ a\.name/.test(native),
    'the Windows card no longer says whose clock the contact is on');
ok(/TRAFFIC ALERT - CONVERGING/.test(native) && /TRAFFIC - CLOSE/.test(native)
    && /TRAFFIC - PASSING/.test(native),
    'the Windows card titles drifted from the web titles');
ok(/No turn time\. /.test(native) && /No turn time\. /.test(emergency),
    'the No turn time wording is not the same in both engines');
ok(/o'clock of \$\{name1\}/.test(emergency),
    'the web card no longer says whose clock the contact is on');
ok(/verticalAdvice/.test(emergency) && /verticalAdvice/.test(native),
    'Resolve/Suggest is not skipped when the advice already says Vertical');

// ---------------------------------------------------------------------------
if (failures.length) {
    console.log(`\nFAIL (${failures.length} of ${checks})\n`);
    for (const failure of failures) console.log(`  - ${failure}`);
    process.exit(1);
}
console.log(`\n  ${checks} checks, 0 failed`);
console.log('PASS');
