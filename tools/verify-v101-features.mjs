import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    whatIfVector,
    declutterState,
    declutterTagLines,
    buildFlightStrips,
    moveStrip,
    serializeStrips,
    parseStrips,
    controllerProfileSlot,
    saveControllerProfile,
    loadControllerProfile,
    replayTimelineEvents,
    replayEventPercent,
    createTaxiRoute,
    addTaxiPoint,
    undoTaxiPoint,
    taxiRouteLengthNm,
    encodeTaxiRoute,
    decodeTaxiRoute,
    taxiShareUrl,
    atisDiff,
    emptyPersonalStats,
    recordPersonalStat,
    personalStatsSummary,
    trainingFromReplay,
} from '../src/v101Tools.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let checks = 0;
function ok(cond, label) {
    checks += 1;
    if (!cond) {
        console.error(`FAIL: ${label}`);
        process.exit(1);
    }
}
function eq(a, b, label) {
    ok(a === b, `${label} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);
}
const close = (a, b, eps = 0.05) => Math.abs(a - b) <= eps;

const NM = 33.0714286;

const target = { id: 'AAL1', callsign: 'AAL1', x: 0, y: 0, altitude: 10000, speed: 180, heading: 0 };
const cross = { id: 'DAL2', callsign: 'DAL2', x: 4 * NM, y: 2 * NM, altitude: 10000, speed: 180, heading: 270 };
const result = whatIfVector(target, [target, cross], 90);
ok(result.conflicts.some((item) => item.callsign === 'DAL2'), 'what-if finds a conflict on the proposed heading');
ok(result.created.length === 1 && result.created[0].callsign === 'DAL2', 'what-if marks the new conflict');
eq(result.path.length, 2, 'what-if returns the vector end points');
const cleared = whatIfVector({ ...target, heading: 90 }, [target, cross], 270);
ok(!cleared.conflicts.some((item) => item.callsign === 'DAL2'), 'what-if clears the conflict on the opposite heading');
ok(cleared.resolved.includes('DAL2'), 'what-if reports the resolved conflict');
const high = { ...cross, altitude: 11000 };
ok(!whatIfVector(target, [target, high], 90).conflicts.length, '1000 ft vertical separation clears the conflict');
const sameSpeed = { id: 'PAR', callsign: 'PAR', x: 2 * NM, y: 0, altitude: 10000, speed: 180, heading: 0 };
ok(whatIfVector(target, [target, sameSpeed], 0).conflicts.length === 1, 'parallel same-speed traffic at 2 NM conflicts');

eq(declutterState({ rangeNm: 20, trafficCount: 8 }).level, 'full', 'low density keeps full tags');
eq(declutterState({ rangeNm: 140, trafficCount: 8 }).level, 'compact', 'wide range compacts tags');
eq(declutterState({ rangeNm: 240, trafficCount: 8 }).level, 'minimal', 'very wide range hides tags');
eq(declutterState({ rangeNm: 20, trafficCount: 60 }).level, 'minimal', 'dense traffic hides tags');
const compact = declutterState({ rangeNm: 140, trafficCount: 10 });
const row = { callsign: 'AAL1', altitude: 10000, speed: 180, type: 'A320' };
eq(declutterTagLines(row, false, compact).join('|'), 'AAL1|10000', 'compact tags keep callsign and altitude');
eq(declutterTagLines(row, true, compact).join('|'), 'AAL1|10000|180|A320', 'selected tags stay complete');

const feed = [
    { id: 'A1', callsign: 'A1', ground: true, altitude: 0, dep: 'LTFM', arr: 'LTBA' },
    { id: 'B1', callsign: 'B1', ground: false, altitude: 4000, dep: 'LTFM', arr: 'LTBA' },
    { id: 'C1', callsign: 'C1', ground: false, altitude: 30000, dep: 'LTBA', arr: 'LTFM' },
];
let board = buildFlightStrips(feed, 'LTBA');
eq(board.TAXI.length, 1, 'ground traffic lands in TAXI');
eq(board.ARR[0].callsign, 'B1', 'arriving aircraft lands in ARR');
eq(board.DEP[0].callsign, 'C1', 'other traffic lands in DEP');
board = moveStrip(board, 'A1', 'DEP');
eq(board.DEP[0].callsign, 'A1', 'dragged strip moves to the target bay');
ok(parseStrips(serializeStrips(board), feed, 'LTBA').DEP.some((s) => s.callsign === 'A1'), 'strip board survives save and reload');

eq(controllerProfileSlot('Istanbul Ground'), 'GND', 'ground position maps to GND');
eq(controllerProfileSlot('LTFM_TWR'), 'TWR', 'tower position maps to TWR');
eq(controllerProfileSlot('APP'), 'CTR', 'approach position maps to CTR');
let store = {};
store = saveControllerProfile(store, 'GND', { range: 12.5 }, 100);
eq(loadControllerProfile(store, 'GND').range, 12.5, 'profile saves the range');
ok(loadControllerProfile(store, 'TWR') === null, 'empty slot returns null');
store = saveControllerProfile(store, 'GND', { range: 9999 }, 200);
eq(loadControllerProfile(store, 'GND').range, 400, 'profile range is clamped');

const points = [
    { ts: 100, x: 0, y: 0, alt: 0, gs: 0, hdg: 0, ground: 1, emergency: 1 },
    { ts: 110, x: 1, y: 0, alt: 0, gs: 0, hdg: 0, ground: 1 },
    { ts: 120, x: 2, y: 0, alt: 100, gs: 80, hdg: 0, ground: 0 },
    { ts: 160, x: 5, y: 0, alt: 800, gs: 90, hdg: 0, ground: 0 },
    { ts: 220, x: 9, y: 0, alt: 500, gs: 80, hdg: 0, ground: 0 },
    { ts: 250, x: 11, y: 0, alt: 0, gs: 20, hdg: 0, ground: 1 },
    { ts: 280, x: 12, y: 0, alt: 300, gs: 80, hdg: 0, ground: 0 },
    { ts: 320, x: 16, y: 0, alt: 900, gs: 90, hdg: 0, ground: 0 },
];
const events = replayTimelineEvents(points);
eq(events.map((e) => e.type).join(','), 'emergency,landing,go-around', 'replay events detect emergency, landing and go-around');
eq(replayEventPercent({ ts: 220 }, 120, 320), 50, 'event maps to timeline percent');
const provided = replayTimelineEvents(points, [{ ts: 5, type: 'conflict', label: 'CONFLICT DAL2' }]);
eq(provided[0].label, 'CONFLICT DAL2', 'server events are preferred when present');

let route = createTaxiRoute('AAL1', 'LTFM');
route = addTaxiPoint(route, 10, 20);
route = addTaxiPoint(route, 30, 40);
route = addTaxiPoint(route, 30, 40);
eq(route.points.length, 2, 'duplicate taxi points are ignored');
eq(taxiRouteLengthNm(route), 1.41, 'taxi route length is computed in NM');
const encoded = encodeTaxiRoute(route);
const decoded = decodeTaxiRoute(encoded);
eq(decoded.callsign, 'AAL1', 'taxi link keeps the callsign');
eq(decoded.points.length, 2, 'taxi link keeps the points');
eq(decodeTaxiRoute('bad'), null, 'bad taxi link is rejected');
ok(taxiShareUrl('https://atc24radar.atasoft.xyz/', route).includes('?taxi='), 'share link includes the taxi parameter');
eq(undoTaxiPoint(route).points.length, 1, 'undo removes the last taxi point');

const diff = atisDiff('WIND 180/5\nQNH 1013\nRWY 18', 'WIND 200/10\nQNH 1013\nRWY 36');
ok(diff.changed && diff.added === 2 && diff.removed === 2, 'ATIS diff reports added and removed lines');
eq(diff.lines.filter((l) => l.kind === 'same').length, 1, 'ATIS diff keeps unchanged lines');
ok(!atisDiff('', 'QNH 1013').changed, 'first ATIS report has no change highlight');

let stats = emptyPersonalStats();
stats = recordPersonalStat(stats, { type: 'track', callsign: 'AAL1', ts: 1 });
stats = recordPersonalStat(stats, { type: 'track', callsign: 'AAL1', ts: 2 });
stats = recordPersonalStat(stats, { type: 'airport', code: 'LTFM', ts: 3 });
stats = recordPersonalStat(stats, { type: 'airport', code: 'ltba', ts: 4 });
stats = recordPersonalStat(stats, { type: 'airport', code: 'LTBA', ts: 5 });
stats = recordPersonalStat(stats, { type: 'minute', minutes: 3, ts: 6 });
const summary = personalStatsSummary(stats);
eq(summary.controlled, 2, 'personal stats count controlled aircraft');
eq(summary.minutes, 3, 'personal stats count work minutes');
eq(summary.topAirports[0].code, 'LTBA', 'top airport is sorted by use');

const scenario = trainingFromReplay({ callsign: 'AAL1', events }, points);
ok(scenario && scenario.callsign === 'AAL1', 'training scenario is built from a replay');
ok(scenario.focus === 'Emergency priority handling', 'emergency replay picks the emergency lesson');
ok(scenario.traffic.length >= 2 && scenario.steps.length === 4, 'training scenario carries traffic samples and steps');
eq(trainingFromReplay({}, [{ ts: 1 }]), null, 'too short replay makes no scenario');

const cpp = fs.readFileSync(path.join(root, 'desktop', 'src', 'v101_features.cpp'), 'utf8');
const page = fs.readFileSync(path.join(root, 'desktop', 'src', 'pages_v101.cpp'), 'utf8');
for (const name of ['whatIfVector', 'declutterState', 'buildFlightStrips', 'moveStrip', 'saveControllerProfile',
    'loadControllerProfile', 'replayTimelineEvents', 'addTaxiPoint', 'encodeTaxiRoute', 'decodeTaxiRoute',
    'atisDiff', 'recordPersonalStat', 'trainingFromReplay', 'taxiShareUrl', 'replayEventPercent']) {
    ok(cpp.includes(name), `C++ port defines ${name}`);
}
for (const marker of ['v101:tab:', 'v101:whatif:', 'v101:declutter:toggle', 'v101:strip:', 'v101:profile:save',
    'v101:taxi:cell:', 'v101:training:build']) {
    ok(page.includes(marker), `desktop page handles ${marker}`);
}
const api = fs.readFileSync(path.join(root, 'api-replay.php'), 'utf8');
const extras = fs.readFileSync(path.join(root, 'inc', 'replay-extras.php'), 'utf8');
ok(extras.includes('function atasoft_replay_events') && api.includes("$meta['events'] ="), 'replay API returns timeline events');

console.log(`${checks} checks, 0 failed`);
console.log('RESULT: PASS');
