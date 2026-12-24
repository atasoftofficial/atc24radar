#!/usr/bin/env node
import { radarSourceText } from './radarSource.mjs';
// =============================================================================
// ATASOFT ATC24 Radar - v6.1.9 feature checks.
//
// Static checks for the promises in the 6.1.9 notes: replay plays on the real
// map with a live-style panel, recordings include the whole flight, the archive
// and scope searches accept pilot/airport/aircraft, and /replay(.php) exists.
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

let checks = 0;
let failed = 0;
function check(name, condition, detail = '') {
    checks += 1;
    if (condition) console.log(`  ok   ${name}`);
    else {
        failed += 1;
        console.log(`  FAIL ${name}${detail ? ` :: ${detail}` : ''}`);
    }
}

const version = read('inc/version.php');
const updates = read('inc/updates.php');
const index = read('index.php');
const replayPage = read('replay.php');
const scope = read('src/replayScope.js');
const extras = read('src/radarExtras.js');
const main = radarSourceText();
const api = read('api-replay.php');
const db = read('inc/auth/db.php');
const htaccess = read('.htaccess');
const css = read('public/style-status.css');
const replay = read('src/replay.js');

const declaredVersion = (version.match(/ATASOFT_VERSION', '([^']+)'/) || [])[1] || '';
check('the build reports the declared version', declaredVersion.length > 0 && version.includes(`'${declaredVersion}'`));
check('the release notes carry a v6.1.9 entry', updates.includes("'version' => '6.1.9'"));

check('/replay.php exists and renders the radar with the replay flag',
    replayPage.includes("define('ATASOFT_REPLAY_PAGE', true)") && replayPage.includes("require __DIR__ . '/index.php'"));
check('the radar exposes the replay-page flag to the module', index.includes("'replay_page' => $atasoftReplayPage") && index.includes('id="atasoft-bootstrap"') && read('public/radar-bootstrap.js').includes('window.ATASOFT_REPLAY_PAGE'));
check('Apache maps /replay to replay.php', /RewriteRule \^replay\/\?\$ replay\.php/.test(htaccess));

check('replay uses the real map', scope.includes("getElementById('map-svg')") && scope.includes("'replay-scope-layer'"));
check('recorded map units are converted like the live scope', scope.includes('const MAP_SCALE = 100') && scope.includes('Number(point.x) / MAP_SCALE'));
check('replay follows the aircraft and can fit the route', scope.includes('FOLLOW_RANGE_NM') && scope.includes('fitRoute'));
check('replay closes in on the airport for ground and approach',
    scope.includes('GROUND_RANGE_NM') && scope.includes('APPROACH_RANGE_NM') && scope.includes('followRangeNm'));
check('old short type codes still find a Wikipedia photo', scope.includes('WIKI_TYPE_ALIASES'));
check('replay draws the live aircraft glyph, track and label',
    scope.includes('rs-track-done') && scope.includes('aircraft-plane-shape') &&
    scope.includes('rs-label'));
check('the replay panel has the aircraft photo, instruments and state',
    scope.includes('rs-photo') && scope.includes('data-rs-alt') && scope.includes('data-rs-gs') && scope.includes('data-rs-hdg') && scope.includes('data-rs-state'));
check('the aircraft photo falls back to the Wikipedia type image',
    scope.includes('AircraftWikiMap') && scope.includes('en.wikipedia.org/api/rest_v1/page/summary'));
check('a feed model name is resolved to its ICAO type code',
    scope.includes('AcftTypeMap') && scope.includes('function aircraftCode') && extras.includes('typeCode:'));
check('the live search resolves a feed model name to its code', main.includes('resolvedType'));
check('replay hides live traffic while keeping the airport layers',
    css.includes('body.replay-scope-mode #map-svg .aircraft-group') &&
    css.includes('body.replay-scope-mode #info-overlay'));
check('the live follow camera yields to the replay camera',
    main.includes('setReplayMode') && main.includes('!replayMode && id == curentAircraftId'));

check('choosing a flight starts replay on the map', extras.includes('await startReplayScope({'));
check('the replay page opens the archive on load', extras.includes('if (window.ATASOFT_REPLAY_PAGE)'));

check('recordings now include ground samples', extras.includes('ground: row.ground') && !extras.includes('!row.ground &&'));
check('recordings store pilot, departure and arrival', extras.includes('player: row.player') && extras.includes('dep: row.dep') && extras.includes('arr: row.arr'));
check('the opening scope snapshot is recorded the moment the first feed arrives',
    extras.includes('async function recordSamples(force = false)') &&
    extras.includes('if (state.lastRecordAt === 0) recordSamples(true);'));
check('every aircraft is recorded once per second',
    extras.includes('const RECORD_MS = 1000') && extras.includes('.slice(0, 300)'));
check('every sample says whether the aircraft had a filed FPL',
    extras.includes('fpl: row.fpl ? 1 : 0') && api.includes("$sample['fpl']") && db.includes("'fpl' =>"));
check('the archive stores one point per callsign per second',
    api.includes('INSERT OR IGNORE') && db.includes('flight_track_point_idx'));
check('the archive and panel show the FPL state',
    extras.includes('FPL FILED') && scope.includes('data-rs-fpl'));
check('replay timestamps include seconds', replay.includes('getUTCSeconds()'));
check('a recorded flight can be shared by link at the current second',
    extras.includes('function replayLinkUrl') && scope.includes('shareCurrentPosition') && scope.includes("params.set('t'"));
check('a shared link opens that aircraft and its flight',
    extras.includes('function replayLinkParams') && extras.includes('playLinkedFlight'));
check('the database carries the new replay columns',
    db.includes("'player' =>") && db.includes("'dep' =>") && db.includes("'arr' =>") && db.includes("'ground' =>"));
check('the archive accepts the new sample fields',
    api.includes("$sample['player']") && api.includes("$sample['dep']") && api.includes("$sample['arr']") && api.includes("$sample['ground']"));
check('the archive search covers pilot, airports and type',
    /player LIKE/.test(api) && /dep LIKE/.test(api) && /arr LIKE/.test(api) && /aircraft LIKE/.test(api));

check('the scope search covers pilot, airports and type',
    main.includes('cleanPilot') && main.includes('airports.some') && main.includes('types.some'));
check('the scope search placeholder names every field',
    index.includes('Callsign, aircraft, airport or pilot'));

console.log(`\nchecks: ${checks}, failures: ${failed}`);
if (failed) {
    console.log('FAIL - v6.1.9 replay/search contract broken');
    process.exit(1);
}
console.log('PASS - replay on the live map, whole-flight archive and multi-field search');
