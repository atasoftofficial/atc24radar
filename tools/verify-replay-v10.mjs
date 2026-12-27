import { cppSource } from './cpp-source.mjs';
// ATASOFT v10.0.0 - replay v10 contract: global replay, edits, runway records,
// ground replay, retention, UI wiring and the C++ parity gap note.
//
// Behavior itself is covered by tools/verify-replay-v10.php (PHP + SQLite) and
// tools/verify-replay-window.mjs (player window/speeds). This gate keeps the
// API <-> UI <-> policy contract from drifting and fails if a working piece is
// removed.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const api = read('api-replay.php');
const extras = read('inc/replay-extras.php');
const store = read('inc/replay-store.php');
const thresholds = read('inc/replay-runway-thresholds.php');
const ui = read('src/radarExtras.js');
const css = read('public/replay-v10.css');
const replay = read('src/replay.js');
const scope = read('src/replayScope.js');
const docs = read('docs/REPLAY_PARITY.md');

let checks = 0;
const failures = [];
function ok(condition, message) {
    checks++;
    if (!condition) failures.push(message);
}

// Global replay: local date + hour + minute + window + timezone, capped 24 h.
ok(api.includes("if (isset($_GET['global']))") && api.includes('atasoft_replay_global_window($_GET)') &&
    api.includes('atasoft_replay_global_report(atasoft_auth_db(), $globalWindow)'),
    'api-replay.php has no authenticated global replay endpoint');
ok(extras.includes("atasoft_replay_clean_timezone") && extras.includes('DateTimeZone') &&
    extras.includes('timezone_identifiers_list'),
    'global replay does not resolve IANA/fixed-offset timezones');
ok(extras.includes('ATASOFT_REPLAY_GLOBAL_MAX_WINDOW_SECONDS = 86400') &&
    extras.includes('min(1440, $windowMinutes)') && extras.includes('min($windowStart + $windowSeconds, $dayEnd, $now)'),
    'global replay is not capped at 24 hours, local midnight and now');
ok(extras.includes("'tz_offset_minutes'") && extras.includes("'window_start_local'") && extras.includes("'hours'"),
    'global replay report does not expose timezone offset, local labels or hour activity');
ok(extras.includes('atasoft_replay_global_report') && extras.includes('ground_included') &&
    extras.includes("'ground' => (int) $summary['ground']") && extras.includes("$summary['ground'] = max("),
    'global replay does not include ground traffic');
ok(extras.includes('atasoft_replay_group_rows($rows)') && extras.includes('Each recording session of'),
    'global replay merges two sessions of one callsign into one row');

// Retention: 24 h auto-delete for tracks, edits and runway records.
ok(store.includes('ATASOFT_REPLAY_RETENTION_SECONDS = 86400') && store.includes('atasoft_replay_prune_extras($pdo, $retentionCutoff)'),
    'replay retention pass no longer prunes edits/runway records');
ok(store.includes('atasoft_replay_record_runway_transition(') && store.includes('$runwayPending'),
    'server recorder does not call the runway transition detector');
ok(extras.includes('function atasoft_replay_prune_extras') && extras.includes('PARAM_INT') &&
    extras.includes('replay_edits WHERE to_ts < ?') && extras.includes('replay_runway_records'),
    'extras prune is missing or not integer-bound');

// Callsign / altitude edits.
ok(api.includes("=== 'edit'") && api.includes('atasoft_replay_save_edit(atasoft_auth_db()') &&
    api.includes("atasoft_auth_require_csrf(\$auth)") !== false,
    'POST edit action is missing or not behind CSRF');
ok(extras.includes("edited_callsign") && extras.includes("altitude_offset") &&
    extras.includes('atasoft_replay_apply_edits') && extras.includes('max(0, (int) ($point[\'alt\'] ?? 0) + $offset)'),
    'altitude edit is not applied with a zero floor');
ok(extras.includes('COLLATE NOCASE') && api.includes('COLLATE NOCASE'),
    'callsign edit / lookup is not case-insensitive against archive keys');
ok(api.includes('atasoft_replay_apply_edits($points, $edits, $meta)') &&
    api.includes('atasoft_replay_decorate_summary($pdo, $recentRow)') &&
    api.includes('atasoft_replay_decorate_summary($searchPdo, $searchFlight)'),
    'call / recent / search endpoints do not expose edits');

// Automatic departure/arrival runway records.
const thresholdCount = (thresholds.match(/'airport' =>/g) || []).length;
ok(thresholdCount === 48, `runway threshold table has ${thresholdCount} entries, expected 48`);
ok(extras.includes('function atasoft_replay_detect_runway') &&
    extras.includes('ATASOFT_REPLAY_RUNWAY_MAX_NM = 3.0') &&
    extras.includes('ATASOFT_REPLAY_RUNWAY_MAX_HEADING_DIFF = 55.0'),
    'runway detector limits are missing');
ok(extras.includes('replay_runway_records') && extras.includes("'dep_runway'") && extras.includes("'arr_runway'") &&
    extras.includes('ON CONFLICT(callsign, takeoff_ts, landing_ts)'),
    'runway records are not stored per completed flight');
ok(api.includes("'dep_runway'") && api.includes('atasoft_replay_runway_for($extrasPdo') &&
    api.includes('runway_records'),
    'call response does not carry the runway records');
ok(extras.includes("prevgRound") === false && extras.includes('$prevGround && !$curGround') && extras.includes('!$prevGround && $curGround'),
    'takeoff/landing transitions are not detected');

// Web UI wiring.
ok(ui.includes('data-replay-global') && ui.includes('data-global-date') && ui.includes('data-global-hour') &&
    ui.includes('data-global-minute') && ui.includes('data-global-window') && ui.includes('data-global-load'),
    'replay overlay has no global replay controls');
ok(ui.includes('loadGlobalReplay') && ui.includes("global: '1'") && ui.includes('window: String(win)') &&
    ui.includes('tz') && ui.includes('replayLocalTz()'),
    'global replay UI does not call the global endpoint with date/hour/window/timezone');
ok(ui.includes('data-replay-edit') && ui.includes('data-edit-callsign') && ui.includes('data-edit-altitude') &&
    ui.includes("action: 'edit'") && ui.includes("'X-ATASOFT-CSRF': csrf()"),
    'replay overlay has no callsign/altitude edit form with CSRF');
ok(ui.includes('replayRunwayBadges') && ui.includes('DEP ') && ui.includes('ARR ') && ui.includes('replay-rwy'),
    'replay lists do not show runway badges');
ok(ui.includes('data.display_callsign') && ui.includes('replayEdit: null') && ui.includes('showReplayEdit'),
    'edited callsign / edit form state is not wired into playFlight');
ok(css.includes('.replay-global') && css.includes('.replay-edit') && css.includes('.replay-rwy') &&
    fs.existsSync(path.join(root, 'public/replay-v10.css')),
    'public/replay-v10.css is missing the global/edit/runway styles');

// Ground replay + parity with the existing player.
ok(scope.includes('ground: Boolean(Number(sample[6]))') || scope.includes('ground: Boolean(Number(point.ground))'),
    'replay scope no longer reads the ground flag of recorded points');
ok(api.includes("'ground' => (int) ($row['ground'] ?? 0),") &&
    api.includes("(int) ($row['ground'] ?? 0),\n                ];"),
    'replay traffic/points dropped the ground flag');
ok(replay.includes('ground: Boolean(a.ground)') && scope.includes('startReplayScope') && scope.includes('startReplayScope'),
    'replay.js / replayScope.js ground flag wiring changed');
ok(docs.includes('Global replay') && docs.includes('C++ parity') && docs.includes('fetchReplayGlobal') &&
   docs.includes('saveReplayEdit'),
    'docs/REPLAY_PARITY.md does not document the C++ parity contract');
const clientCpp = read('desktop/src/client.cpp');
const pagesCpp = cppSource('pages');
const appCpp = cppSource('app');
ok(clientCpp.includes('fetchReplayGlobal') && clientCpp.includes('saveReplayEdit') &&
   pagesCpp.includes('replay:mode:global') && pagesCpp.includes('replay:edit-save') &&
   pagesCpp.includes('replay:edit-clear') && appCpp.includes('replayglobal:') && appCpp.includes('replayedit:'),
    'C++ replay parity wiring (global selector + edit form) is incomplete');

if (failures.length) {
    console.log(`FAIL (${failures.length}) of ${checks}\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS (${checks} replay v10 contract checks)`);
