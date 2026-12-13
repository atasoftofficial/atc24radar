// The pair-resolution rule behind every traffic card, and the wiring that
// makes each engine use it. Pure module: src/trafficAdvice.js. The Windows
// engine (desktop/src/traffic.cpp) carries the same rule, checked as source.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pairAdvice, turnHeading } from '../src/trafficAdvice.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let checks = 0;
let failed = 0;
function ok(condition, name) {
    checks += 1;
    if (!condition) {
        failed += 1;
        console.log(`  FAIL ${name}`);
    }
}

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

// A confirmed Alert is split in height at any range: a turn cannot open the
// gap in the last seconds. This is the 1.5 NM case the distance-only rule
// used to answer with a turn.
ok(pairAdvice({ ...base, distanceNM: 1.5, altDiff: 100, vertical: true })
    === 'AAL1 climb 1000 ft, DAL2 descend 1000 ft.',
    'a confirmed Alert at 1.5 NM does not take the vertical advice');
ok(pairAdvice({ ...base, distanceNM: 1.1, altDiff: 100, vertical: true })
    === 'AAL1 climb 1000 ft, DAL2 descend 1000 ft.',
    'a confirmed Alert at 1.1 NM does not take the vertical advice');

// Inside 1 NM an advisory is also vertical, even without an Alert flag.
ok(pairAdvice({ ...base, distanceNM: 0.8, altDiff: 500 })
    === 'AAL1 climb 1000 ft, DAL2 maintain 5000 ft.',
    'an advisory inside 1 NM does not split the pair in height');

// The callsign order keeps the same aircraft climbing on every poll.
ok(pairAdvice({ ...base, nameA: 'ZULU1', nameB: 'ALPHA2', distanceNM: 0.3, altDiff: 100 })
    === 'ALPHA2 climb 1000 ft, ZULU1 descend 1000 ft.',
    'the same-level split follows feed order instead of the callsign');

// Differing levels: the higher aircraft climbs, the lower keeps its level.
ok(pairAdvice({ ...base, distanceNM: 0.8, altDiff: 500, altitudeA: 4500, altitudeB: 5000 })
    === 'DAL2 climb 1000 ft, AAL1 maintain 4500 ft.',
    'the lower aircraft climbs into the higher one instead of away from it');

// Near the ceiling, the lower aircraft descends instead.
ok(pairAdvice({ ...base, distanceNM: 0.5, altDiff: 400, altitudeA: 40500, altitudeB: 40100, vertical: true })
    === 'DAL2 descend 1000 ft, AAL1 maintain 40500 ft.',
    'the ceiling fallback does not send the high aircraft up');

// Outside 1 NM: a turn. Dead ahead, both break right (the standard pass).
ok(pairAdvice({ ...base, distanceNM: 2.0 })
    === 'AAL1 turn right 30 to HDG 120, DAL2 turn right 30 to HDG 300.',
    'traffic dead ahead does not make both aircraft break right');

// Traffic on the right (2 o'clock) is passed by turning left; the pair's other
// aircraft sees the first on its right too and also turns left.
ok(pairAdvice({ ...base, distanceNM: 2.0, clockA: 2, clockB: 2 })
    === 'AAL1 turn left 30 to HDG 060, DAL2 turn left 30 to HDG 240.',
    'traffic on the right is not passed by turning left');

// Dead astern breaks right, and the heading wraps correctly.
ok(turnHeading(10, 6) === 40, 'dead astern does not break right');
ok(pairAdvice({ ...base, headingA: 350, headingB: 170, distanceNM: 2.0 })
    === 'AAL1 turn right 30 to HDG 020, DAL2 turn right 30 to HDG 200.',
    'the new heading does not wrap through 360');

// Both engines are wired to the same rule, and the Alert path forces vertical.
const emergency = readFileSync(join(root, 'src', 'emergency.js'), 'utf8').replace(/\r/g, '');
ok(/import \{ pairAdvice \} from '\.\/trafficAdvice\.js\?v=\d+'/.test(emergency),
    'emergency.js does not import the pure advice rule');
ok(/trafficAdvice\(a1, a2, distNM, altDiff, true\)/.test(emergency),
    'a confirmed Alert does not force the vertical advice');
ok(/trafficAdvice\(a1, a2, distNM, altDiff, isRA\)/.test(emergency),
    'a pending Alert does not force the vertical advice');

const native = readFileSync(join(root, 'desktop', 'src', 'traffic.cpp'), 'utf8').replace(/\r/g, '');
ok(/vertical \|\| distNm <= 1\.0/.test(native),
    'the Windows engine does not split a confirmed Alert in height');
ok(/resolutionAdvice\(\*a\.ac, \*b\.ac, clock12, clock21,\s*distNm, altDiff, isRA\)/.test(native),
    'the Windows engine does not pass the Alert tier to the advice rule');

console.log(`\n  ${checks} checks, ${failed} failed`);
if (failed > 0) {
    console.log('FAIL');
    process.exit(1);
}
console.log('PASS');
