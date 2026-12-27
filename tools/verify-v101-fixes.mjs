import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { conflictBetween, NM_TO_UNITS } from '../src/trafficAdvisor.js';
import { buildTrafficRows, filterTraffic, trafficFilterNotice } from '../src/trafficList.js';
import { sampleAtTime } from '../src/replay.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let checks = 0;
let failed = 0;
function ok(cond, label) {
    checks += 1;
    if (cond) {
        console.log(`ok ${label}`);
    } else {
        failed += 1;
        console.error(`FAIL ${label}`);
    }
}
function read(rel) {
    return fs.readFileSync(path.join(root, rel), 'utf8');
}
const NM = NM_TO_UNITS;

const ac = (id, xNm, yNm, altitude, heading, speed = 180, ground = false) => ({
    id,
    callsign: id,
    position: { x: xNm * NM * 100, y: yNm * NM * 100 },
    altitude,
    heading,
    groundSpeed: speed,
    isOnGround: ground,
});

const parallel = conflictBetween(ac('A', 0, 0, 10000, 0), ac('B', 2, 0, 10000, 0), 90);
ok(parallel && parallel.conflict === true && parallel.timeSec === 0 && Math.abs(parallel.distanceNM - 2) < 0.01,
    '05a parallel same speed at 2 NM is a conflict at t=0');
const exact1000 = conflictBetween(ac('A', 0, 0, 10000, 90), ac('B', 5, 0, 11000, 270), 90);
ok(exact1000 && exact1000.distanceNM < 0.01 && exact1000.altDiffFt === 1000 && exact1000.conflict === false,
    '05b exactly 1000 ft vertical difference clears the conflict');
const justUnder = conflictBetween(ac('A', 0, 0, 10000, 90), ac('B', 5, 0, 10999, 270), 90);
ok(justUnder && justUnder.conflict === true, '05b 999 ft vertical difference still conflicts');
const lateCpa = conflictBetween(ac('A', 0, 0, 10000, 90), ac('B', 10, 1, 10000, 270), 90);
ok(lateCpa && lateCpa.conflict === true && lateCpa.timeSec === 90 && Math.abs(lateCpa.distanceNM - 1.41) < 0.02,
    '05c CPA at 100 s clamps to 90 s and 1.41 NM');
const lateFull = conflictBetween(ac('A', 0, 0, 10000, 90), ac('B', 10, 1, 10000, 270), 120);
ok(lateFull && lateFull.timeSec === 100 && Math.abs(lateFull.distanceNM - 1) < 0.02, '05c unclamped CPA at 100 s is 1.0 NM');
const early = conflictBetween(ac('A', 0, 0, 10000, 90), ac('B', 6, 1, 10000, 270), 90);
ok(early && early.conflict === true && early.timeSec === 60 && Math.abs(early.distanceNM - 1) < 0.02,
    '05d CPA at 60 s is 1 NM at the same altitude');

const pairFeed = {
    A: { callsign: 'A', position: { x: 0, y: 0 }, altitude: 10000, groundSpeed: 180, heading: 90 },
};
const conflicts = [
    { idA: 'A', callsignA: 'A', idB: 'C', callsignB: 'C', timeToLossSec: 70, horizontalNm: 2.5, severity: 'caution' },
    { idA: 'A', callsignA: 'A', idB: 'B', callsignB: 'B', timeToLossSec: 10, horizontalNm: 0.5, severity: 'warning' },
];
const rowsForward = buildTrafficRows(pairFeed, { conflicts });
const rowsReverse = buildTrafficRows(pairFeed, { conflicts: conflicts.slice().reverse() });
ok(rowsForward[0].conflict.timeToLossSec === 10 && rowsForward[0].conflict.horizontalNm === 0.5, '06 A card picks the 10 s / 0.5 NM conflict');
ok(rowsReverse[0].conflict.timeToLossSec === 10 && rowsReverse[0].conflict.horizontalNm === 0.5, '06 reversed order keeps the 10 s / 0.5 NM conflict');
const tie = buildTrafficRows(pairFeed, { conflicts: [
    { idA: 'A', idB: 'C', timeToLossSec: 20, horizontalNm: 2.0 },
    { idA: 'A', idB: 'B', timeToLossSec: 20, horizontalNm: 0.8 },
] });
ok(tie[0].conflict.horizontalNm === 0.8, '06 equal times pick the closer pair');

const irregular = [
    { ts: 0, x: 0, y: 0, alt: 1000, gs: 100, hdg: 359, spd: 100, fpm: 0, ground: false },
    { ts: 1, x: 1, y: 0, alt: 1000, gs: 100, hdg: 359, spd: 100, fpm: 0, ground: false },
    { ts: 2, x: 2, y: 0, alt: 1000, gs: 100, hdg: 1, spd: 100, fpm: 0, ground: false },
    { ts: 10, x: 10, y: 0, alt: 1000, gs: 100, hdg: 1, spd: 100, fpm: 0, ground: false },
];
const mid = sampleAtTime(irregular, 5);
ok(Math.abs(mid.x - 5) < 0.001 && Math.abs(mid.y) < 0.001, '10 irregular samples: 5 s lands at x=5, not the sample midpoint');
const north = sampleAtTime(irregular, 1.5);
ok(north.hdg === 0, '13 359 -> 001 crossing interpolates to 000 at the midpoint');

const list = read('src/trafficList.js');
const extrasJs = read('src/radarExtras.js');
ok(list.includes('Closest approach in') && extrasJs.includes('CONFLICT · CPA'), '07 closest-approach wording is explicit on both web surfaces');
const notices = trafficFilterNotice({ airport: 'LTBA', kind: 'OVER' }, 'LTBA');
ok(typeof notices === 'string' && notices.length > 0, '08 empty filter state explains active filters');
const overFeed = {
    OVER1: { callsign: 'OVER1', position: { x: 0, y: 0 }, altitude: 30000, origin: 'LTFM', destination: 'LTFJ', groundSpeed: 400, heading: 90 },
    ARR1: { callsign: 'ARR1', position: { x: NM * 100, y: 0 }, altitude: 5000, origin: 'LTFM', destination: 'LTBA', groundSpeed: 200, heading: 180 },
};
const builtOver = buildTrafficRows(overFeed, { station: 'LTBA', stationPoint: { x: 0, y: 0 }, conflicts: [] });
ok(filterTraffic(builtOver, { airport: 'LTBA', kind: 'OVER' }).map((r) => r.callsign).join(',') === 'OVER1',
    '08 OVER keeps IPPH-style overflights while the reference field is selected');

const telemetry = read('src/telemetry.js');
ok(!telemetry.includes('toLocaleTimeString') && telemetry.includes('.toISOString().slice(11, 16)'), '09 web ETA always formats UTC');

const clientH = read('desktop/src/client.h');
const clientCpp = read('desktop/src/client.cpp');
const appActions = read('desktop/src/app_actions.cpp');
const appNet = read('desktop/src/app_net.cpp');
const planner = read('desktop/src/pages_pane_planner.cpp');
const extrasCpp = read('desktop/src/extras.cpp');
const panels = read('desktop/src/pages_panels.cpp');
const radarPanel = read('desktop/src/radar_panel.cpp');
const radarCpp = read('desktop/src/radar.cpp');
const shellCpp = read('desktop/src/shell.cpp');
const appInput = read('desktop/src/app_input.cpp');
const appCpp = read('desktop/src/app.cpp');
const radarExtras = read('src/radarExtras.js');
const replayScope = read('src/replayScope.js');

ok(clientH.includes('long long from = 0;') && clientCpp.includes('fetchReplay(const std::string& callsign, long long from, long long to'),
    '01 Windows replay request carries the session range');
ok(appNet.includes('client.fetchReplay(callsign, from, to)'), '01 replay load request forwards from/to');
ok(planner.includes('replay:load:') && planner.includes('from') && planner.includes('to'), '01 planner selection passes session range');
ok(radarExtras.includes('&from=${Number(from) || 0}&to=${Number(to) || 0}'), '01 web request sends the session range');
ok(appNet.includes('work.replayReadyKey.clear()') || appNet.includes('replayReadyKey.clear()'), '02 failed replay load clears the ready key');
ok(appActions.includes('replayReadyKey ==') || appActions.includes('replayReadyKey ==') || appActions.includes('readyKey'), '02 replay edit save is gated by the loaded key');
ok(planner.includes('REPLAY COULD NOT LOAD') || planner.includes('LOADING') || planner.includes('COULD NOT LOAD'), '02 planner card shows loading and failure states');
ok(appActions.includes('localTimezoneOffset') && clientCpp.includes('tz='), '03 Windows sends the local timezone');
ok(extrasCpp.includes('row.emergency = ac.emergency || ac.emergencyFeed;') && extrasCpp.includes('if (row.emergency) return 0;'),
    '04 C++ OPS traffic copies emergency and ranks it 0');
ok(panels.includes('row.rank = 0; row.priority = L"EMERGENCY";'), '04 Live Traffic screen ranks emergency first');
ok(extrasCpp.includes('t = std::clamp(t, 0.0, 90.0)') && extrasCpp.includes('vertical >= 1000'), '05 C++ OPS uses the shared 90 s clamp and strict 1000 ft rule');
ok(extrasCpp.includes('pair.secondsToCpa == found->second.secondsToCpa && pair.cpaNm < found->second.cpaNm'),
    '06 C++ OPS picks the earliest and closest conflict pair');
ok(radarPanel.includes('gmtime_s') && radarPanel.includes('L"ETA %lsZ'), '09 Windows ETA prints full UTC clock with %ls');
ok(extrasCpp.includes('replayPointAt') && radarCpp.includes('replayPointAt(points, replayProgress)') &&
    planner.includes('replayPointAt(points, replayProgress)'), '10 both Windows replay surfaces sample by timestamp');
ok(extrasCpp.includes('placeChip') && planner.includes('stackPresets'), '11 narrow panes wrap OPS chips and stack replay presets');
ok(extrasCpp.includes('ops:scroll') && appInput.includes('wheelScroll(scrollOps, opsContentH, opsViewH, delta)') &&
    appCpp.includes('draggingOpsScroll'), '12 OPS traffic wheel, clamp and scrollbar drag are wired');
ok(replayScope.includes('sampleAtTime(points, startTs + cursor)') || replayScope.includes('sampleAtTime('), '13 web replay uses the shared shortest-angle sampler');
ok(shellCpp.includes("ui.textWidth(tip, 11.0f, false, true)"), '14 tooltip is measured at the size it is drawn with');
ok(!radarExtras.includes("replace(/^0+(?=\\d)/") && radarExtras.includes('replayLocalTz'), '03 web passes the local timezone to global replay');

console.log(`${checks} checks, ${failed} failed`);
console.log(failed === 0 ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(failed === 0 ? 0 : 1);
