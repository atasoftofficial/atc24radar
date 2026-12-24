#!/usr/bin/env node
import { radarSourceText } from './radarSource.mjs';
/*
 * verify-radar-tools.mjs - the Radar Tools pure contract.
 *
 * The browser panel, the Windows app and the PHP API all read the same shapes.
 * This test drives the pure web helpers in Node and then checks the wiring
 * strings that must exist for the panel to reach those endpoints.
 *
 *   node tools/verify-radar-tools.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
    etaSeconds,
    sequenceRows,
    landingRows,
    unplannedRows,
    isUnplanned,
    parseWindFromMetar,
    normalizeWind,
    runwayHeading,
    angleDifference,
    recommendRunway,
    weatherRecommendation,
    runwayChange,
    normalizeWatchlist,
    watchlistMatches,
    groupGoAroundEvents,
    goAroundStats,
    replayBounds,
    projectReplayAircraft,
    replayFrameRange,
    frameAtTime,
    ghostTrail,
    formatEta,
} from '../src/radarTools.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const read = (relative) => readFileSync(join(root, relative), 'utf8').replace(/\r/g, '');

let checks = 0;
const ok = (value, message) => {
    assert.ok(value, message);
    checks += 1;
};
const eq = (actual, expected, message) => {
    assert.equal(actual, expected, message);
    checks += 1;
};

// --- landing sequence ----------------------------------------------------
eq(etaSeconds(10, 120), 300, '10 NM at 120 kt is 300 s');
eq(etaSeconds(10, 0), null, 'a stopped aircraft has no ETA');
eq(formatEta(75), '1:15', 'ETA is minutes:seconds');
const sequence = sequenceRows([
    { callsign: 'SLOW', distance_nm: 8, speed_kt: 120, runway: '25L' },
    { callsign: 'FAST', distance_nm: 12, speed_kt: 240, eta_sec: 180, runway: '25L' },
    { callsign: 'NOETA', distance_nm: 3, speed_kt: 0 },
    { callsign: 'GROUND', distance_nm: 1, speed_kt: 10, on_ground: true },
], 5);
eq(sequence.length, 3, 'ground traffic is not in the landing sequence');
eq(sequence[0].callsign, 'FAST', 'the shorter ETA leads, not the shorter distance');
eq(sequence[1].callsign, 'SLOW', 'the direct ETA orders the second aircraft');
eq(sequence[2].callsign, 'NOETA', 'a null ETA stays last');
eq(sequence[0].order, 1, 'the first row is numbered');
eq(sequence[2].etaSec, null, 'a stopped aircraft keeps a null ETA');
eq(sequenceRows([], 5).length, 0, 'an empty sequence is safe');
eq(landingRows({ landing: { next: [{ callsign: 'API1', eta_sec: 60 }] } })[0].callsign, 'API1', 'API landing rows are read');
eq(sequenceRows([{ callsign: 'DAL-123', filed_callsign: 'DAL123', eta_sec: 60 }])[0].callsign, 'DAL123', 'the filed callsign is shown when the API has one');
const nullEta = sequenceRows([{ callsign: 'SLOWAPI', eta_sec: null, distance_nm: 1, speed_kt: 20 }]);
eq(nullEta[0].etaSec, null, 'an explicit API null ETA is not guessed');

// --- unplanned -----------------------------------------------------------
ok(isUnplanned({ flightPlan: null }), 'a missing plan is unplanned');
ok(isUnplanned({ flightPlan: {} }), 'an empty plan is unplanned');
ok(!isUnplanned({ flightPlan: { callsign: 'DAL1' } }), 'a filed plan is planned');
const unplanned = unplannedRows([
    { callsign: 'FAR', distance_nm: 30, type: 'C172' },
    { callsign: 'NEAR', distance_nm: 4, type: 'B738', hasPlan: true },
    { callsign: 'MID', distance_nm: 12, type: 'A320' },
], 20);
eq(unplanned.length, 2, 'rows marked with a plan are excluded');
eq(unplanned[0].callsign, 'MID', 'unplanned traffic is nearest first');
eq(unplanned[1].callsign, 'FAR', 'the farther aircraft follows');

// --- wind and runway -----------------------------------------------------
const metarWind = parseWindFromMetar('KJFK 131151Z 24008G18KT 9999 SCT025 18/12 Q1015');
eq(metarWind.direction, 240, 'METAR wind direction');
eq(metarWind.speedKt, 8, 'METAR wind speed');
eq(metarWind.gustKt, 18, 'METAR wind gust');
eq(parseWindFromMetar('KJFK 131151Z VRB03KT').direction, null, 'variable wind has no direction');
eq(parseWindFromMetar('KJFK 131151Z 00000KT').speedKt, 0, 'calm wind parses');
eq(parseWindFromMetar('no wind group'), null, 'a missing wind group is null');
eq(runwayHeading('06L'), 60, '06L is 60 degrees');
eq(runwayHeading('25R'), 250, '25R is 250 degrees');
eq(runwayHeading('36'), 360, '36 is 360 degrees');
eq(runwayHeading('00'), null, '00 is not a runway');
eq(angleDifference(350, 10), 20, 'angle difference wraps through north');
eq(angleDifference(10, 350), 20, 'angle difference is symmetric');
const runway = recommendRunway({ direction: 240, speedKt: 8 }, ['07', '25L', '36']);
eq(runway.runway, '25L', 'the into-wind runway is chosen');
eq(runway.offsetDeg, 10, '25L is 10 degrees off the wind');
ok(runway.headwindKt > 7.8 && runway.headwindKt < 7.9, 'headwind is computed');
ok(runway.reason.includes('runway 25L'), 'the reason names the runway');
eq(recommendRunway({ direction: 360, speedKt: 10 }, ['36']).runway, '36', 'a 360 wind recommends runway 36');
eq(normalizeWind({ direction: 360, speed_kt: 10 }).direction, 0, '360 normalizes to north');
eq(recommendRunway({ direction: 0, speedKt: 0 }, ['07', '25']), null, 'calm wind has no recommendation');
eq(recommendRunway({ direction: null, speedKt: 8 }, ['07', '25']), null, 'variable wind has no recommendation');
const weatherRec = weatherRecommendation({
    available: true,
    wind: { direction: 240, speedKt: 8 },
    runway: '25L',
    reason: 'Wind 240 at 8 kt; runway 25L is 10 deg off the wind.',
}, []);
eq(weatherRec.runway, '25L', 'the API recommendation survives');
eq(normalizeWind({ direction: 'VRB', speed_kt: 5 }).direction, null, 'VRB normalizes to null');

// --- runway change -------------------------------------------------------
const firstChange = runwayChange('', { runway: '25L', reason: 'wind' }, 'IRFD');
eq(firstChange.changed, false, 'the first recommendation is not a change');
eq(firstChange.first, true, 'the first recommendation is seeded');
eq(runwayChange('IRFD:25L', { runway: '25L' }, 'IRFD').changed, false, 'same runway and field is not a change');
const changed = runwayChange('IRFD:25L', { runway: '07', reason: 'wind backed' }, 'IRFD');
eq(changed.changed, true, 'a different runway is a change');
eq(changed.key, 'IRFD:07', 'the stored key names the field');
eq(runwayChange('25L', { runway: '25L' }, 'IRFD').changed, false, 'a legacy bare runway still matches');
eq(runwayChange('ITKO:25L', { runway: '25L' }, 'IRFD').changed, false, 'a different field seeds quietly');

// --- watchlist -----------------------------------------------------------
const live = {
    'DAL-123': {
        positions: { x: 0, y: 0 },
        flightPlan: { callsign: 'DAL123', registration: 'N642AT', aircraft: 'B738' },
    },
    'UAL-9': {
        flightPlan: { callsign: 'UAL9', registration: 'N999UA', aircraft: 'B739' },
    },
    'NOCALL': {},
};
const watch = watchlistMatches(live, ['DAL123', 'N642AT', 'UAL*']);
eq(watch.length, 2, 'two aircraft match the watchlist');
eq(watch[0].callsign, 'DAL123', 'callsign matching is case-insensitive');
eq(watch[0].registration, 'N642AT', 'registration matching is included');
eq(watch[0].entries.length, 2, 'both callsign and registration are reported');
eq(watch[1].entry, 'UAL*', 'a trailing star is a prefix match');
eq(watchlistMatches(live, []).length, 0, 'an empty watchlist matches nothing');
eq(normalizeWatchlist(' dal123, N642AT\nDAL123 ').length, 2, 'the watchlist deduplicates');
eq(watchlistMatches(live, ['N0MATCH']).length, 0, 'an unrelated entry matches nothing');

// --- go-around statistics ------------------------------------------------
const day = Date.UTC(2026, 11, 13, 12, 0, 0) / 1000;
const stats = groupGoAroundEvents([
    { ts: day, airport: 'IRFD', runway: '25L', callsign: 'DAL123', type: 'B738' },
    { ts: day + 60, airport: 'IRFD', runway: '25L', callsign: 'DAL123', type: 'B738' },
    { ts: day + 120, airport: 'IRFD', runway: '07', callsign: 'UAL9', type: 'B739' },
    { ts: day - 86400, airport: 'IRFD', runway: '25L', callsign: 'OLD1', type: 'A320' },
], { airport: 'IRFD', date: '2026-12-13' });
eq(stats.total, 3, 'only today and this airport are counted');
eq(stats.by_runway[0].runway, '25L', 'the busiest runway leads');
eq(stats.by_runway[0].count, 2, 'the runway count is correct');
eq(stats.top[0].callsign, 'DAL123', 'the top aircraft leads');
eq(stats.top[0].count, 2, 'the aircraft count is correct');
eq(stats.by_type.length, 2, 'types are grouped');
eq(goAroundStats({ total: 9, by_runway: [{ runway: '07', count: 4 }], top: [{ callsign: 'X', count: 2 }] }).total, 9, 'API stats normalize');
eq(goAroundStats(null).total, 0, 'missing stats are zero');
eq(goAroundStats({ top: [{ callsign: 'A', count: 1 }, { callsign: 'B', count: 2 }] }).top[0].callsign, 'B', 'top is sorted by count');

// --- replay --------------------------------------------------------------
const frames = [
    { ts: 100, aircraft: [{ id: 'A', x: 1000, y: 2000, alt: 5000, fpl: 1 }] },
    { ts: 105, aircraft: [{ id: 'B', x: 3000, y: 4000, alt: 2000, ground: 1 }] },
];
const bounds = replayBounds(frames);
ok(bounds && bounds.minX < 10 && bounds.maxX > 30, 'replay bounds are in world units');
const range = replayFrameRange(frames);
eq(range.from, 100, 'the first replay frame is the range start');
eq(range.to, 105, 'the last replay frame is the range end');
eq(frameAtTime(frames, 103).ts, 100, 'the frame at or before the seek time is chosen');
eq(frameAtTime(frames, 105).ts, 105, 'an exact frame is chosen');
eq(frameAtTime(frames, 1).ts, 100, 'a seek before the archive holds the first frame');
const projection = projectReplayAircraft(frames[0].aircraft[0], bounds, 600, 300);
ok(projection && projection.x > 8 && projection.x < 592, 'a replay point projects inside the SVG');
ok(projection.y > 8 && projection.y < 292, 'the replay y coordinate is projected');

// --- ghost trail ---------------------------------------------------------
const points = Array.from({ length: 40 }, (_, index) => [index * 100, index * 200, 1000 + index, 0]);
const ghost = ghostTrail(points, 30);
eq(ghost.length, 30, 'the ghost keeps the last 30 points');
eq(ghost[0].x, 10, 'the ghost starts at point 10 after trimming');
eq(ghost[0].y, 20, 'raw y is divided by 100');
eq(ghost[29].x, 39, 'the newest point is kept');
eq(ghostTrail([{ x: 1, y: 2 }, { x: 3, y: 4 }]).length, 2, 'normalized point objects also work');
eq(ghostTrail(points, 0).length, 0, 'a zero ghost limit is empty, not everything');

// --- source contracts ----------------------------------------------------
const panelSource = read('src/toolsPanel.js');
const mainSource = radarSourceText();
const indexSource = read('index.php');
const cssSource = read('public/style-ops.css');
ok(panelSource.includes('/api/radar-tools?icao='), 'the panel reads the shared tools endpoint');
ok(panelSource.includes('/api/radar-replay?from='), 'the panel reads the shared replay endpoint');
ok(panelSource.includes("setGhostTrack"), 'the panel calls the ghost-track bridge');
ok(panelSource.includes("announceNotice('traffic'"), 'the watchlist uses the traffic voice rule');
ok(panelSource.includes("announceNotice('handoff'"), 'a runway change uses the handoff voice rule');
ok(mainSource.includes("setGhostTrack:"), 'main.js publishes the ghost-track bridge');
ok(mainSource.includes('postGoAround('), 'main.js records go-arounds once');
ok(mainSource.includes('/api/goarounds'), 'main.js posts to the shared go-around endpoint');
ok(indexSource.includes('src/toolsPanel.js'), 'index.php loads the tools module');
ok(cssSource.includes('.tools-overlay'), 'the tools panel has scoped CSS');
ok(!/api[_-]?key\s*[:=]\s*['"][A-Za-z0-9]/i.test(panelSource + mainSource), 'no API key is embedded in the browser code');

console.log(`verify-radar-tools: PASS (${checks} checks)`);
