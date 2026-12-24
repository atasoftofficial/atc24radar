<?php
declare(strict_types=1);

/**
 * ATASOFT v10.0.0 - replay extras behavior test (CLI only).
 *
 * Covers: global replay window/timezone/24h cap, controller callsign and
 * altitude edits, automatic departure/arrival runway records from recorder
 * transitions, retention cleanup of edits and runway records.
 *
 *   php tools/verify-replay-v10.php
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once dirname(__DIR__) . '/inc/replay-extras.php';

$failures = 0;
$check = static function (string $label, bool $ok, string $detail = '') use (&$failures): void {
    echo ($ok ? 'PASS ' : 'FAIL ') . $label . ($ok || $detail === '' ? '' : ' :: ' . $detail) . "\n";
    if (!$ok) {
        $failures++;
    }
};

$pdo = new PDO('sqlite::memory:', null, null, [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
]);
$pdo->exec(<<<'SQL'
CREATE TABLE flight_tracks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    callsign TEXT NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    altitude INTEGER NOT NULL DEFAULT 0,
    groundspeed INTEGER NOT NULL DEFAULT 0,
    heading INTEGER NOT NULL DEFAULT 0,
    aircraft TEXT NOT NULL DEFAULT '',
    player TEXT NOT NULL DEFAULT '',
    dep TEXT NOT NULL DEFAULT '',
    arr TEXT NOT NULL DEFAULT '',
    ground INTEGER NOT NULL DEFAULT 0,
    fpl INTEGER NOT NULL DEFAULT 0,
    fpl_callsign TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT '',
    wind TEXT NOT NULL DEFAULT '',
    emergency INTEGER NOT NULL DEFAULT 0,
    route TEXT NOT NULL DEFAULT '',
    rules TEXT NOT NULL DEFAULT '',
    level TEXT NOT NULL DEFAULT '',
    speed INTEGER NOT NULL DEFAULT 0,
    fpm INTEGER NOT NULL DEFAULT 0,
    ts INTEGER NOT NULL
);
CREATE UNIQUE INDEX flight_track_point_idx ON flight_tracks(callsign, ts);
CREATE INDEX flight_track_ts_callsign_idx ON flight_tracks(ts, callsign);
SQL);

// ---------------------------------------------------------------------------
// 1. Global window: timezone, hour/minute, 24 h cap, "now" cap, DST day.
// ---------------------------------------------------------------------------
// The edits / retention sections below must sit inside the real 24 h window,
// so "today" is the day the gate runs on (UTC), anchored at 12:00 UTC.
$utcDay = gmdate('Y-m-d');
$utcPrevDay = gmdate('Y-m-d', strtotime($utcDay . ' 12:00:00 UTC') - 86400);
$utcNoon = (new DateTimeImmutable($utcDay . ' 12:00:00', new DateTimeZone('UTC')))->getTimestamp();
$winUtc = atasoft_replay_global_window(['date' => $utcDay, 'hour' => 9, 'minute' => 30, 'window' => 60, 'tz' => 'UTC'], $utcNoon);
$check('UTC window starts at the selected local hour/minute', $winUtc['window_start'] === $utcNoon - 9000 && $winUtc['window_end'] === $utcNoon - 5400);
$check('UTC timezone label and offset', $winUtc['timezone'] === 'UTC' && $winUtc['tz_offset_minutes'] === 0);
$check('window is bounded by 60 minutes', $winUtc['window_seconds'] === 3600 && $winUtc['window_minutes'] === 60);

$winIstanbul = atasoft_replay_global_window(['date' => $utcDay, 'hour' => 9, 'window' => 60, 'tz' => 'Europe/Istanbul'], $utcNoon);
$check('Istanbul +03:00 offset is reported', $winIstanbul['timezone'] === 'Europe/Istanbul' && $winIstanbul['tz_offset_minutes'] === 180);
$check('Istanbul 09:00 local is 06:00 UTC', $winIstanbul['window_start'] === $utcNoon - 6 * 3600 && $winIstanbul['window_end'] === $utcNoon - 5 * 3600);
$check('window_start_local is rendered in the chosen timezone', $winIstanbul['window_label'] === $utcDay . ' 09:00');

$winCap = atasoft_replay_global_window(['date' => $utcPrevDay, 'hour' => 0, 'window' => 5000, 'tz' => 'UTC'], $utcNoon);
$check('window minutes are capped at 24 hours', $winCap['window_minutes'] === 1440 && $winCap['window_seconds'] === 86400);
$check('window never crosses local midnight', $winCap['window_end'] === $winCap['day_end']);
$check('window never asks for the future', $winCap['window_end'] <= $utcNoon);

$winFuture = atasoft_replay_global_window(['date' => $utcDay, 'hour' => 23, 'tz' => 'UTC'], $utcNoon);
$check('an hour later today ends at now (empty, never negative)', $winFuture['window_end'] === $winFuture['window_start'] && $winFuture['window_end'] <= $utcNoon);

$winBadTz = atasoft_replay_global_window(['date' => $utcDay, 'hour' => 0, 'tz' => 'Mars/Olympus'], $utcNoon);
$check('an unknown timezone falls back to UTC', $winBadTz['timezone'] === 'UTC');
$winFixed = atasoft_replay_global_window(['date' => $utcDay, 'hour' => 0, 'tz' => '+05:30'], $utcNoon);
$check('a fixed UTC offset timezone is accepted', $winFixed['tz_offset_minutes'] === 330 && $winFixed['timezone'] === '+05:30');

$dstNoon = (new DateTimeImmutable('2026-03-09 12:00:00', new DateTimeZone('UTC')))->getTimestamp();
$winDst = atasoft_replay_global_window(['date' => '2026-03-08', 'hour' => 0, 'window' => 1440, 'tz' => 'America/New_York'], $dstNoon);
$check('DST day is 23 hours and the window stays inside it', $winDst['day_end'] - $winDst['day_start'] === 23 * 3600 && $winDst['window_end'] === $winDst['day_end']);
$check('DST window starts at -05:00 (EST)', $winDst['tz_offset_minutes'] === -300);
$nyDst = new DateTimeZone('America/New_York');
$check('DST day ends at -04:00 (EDT)', (new DateTimeImmutable('@' . $winDst['window_end']))->setTimezone($nyDst)->format('P') === '-04:00');

// ---------------------------------------------------------------------------
// 2. Global report: flights active in the window, hour activity, ground rows.
// ---------------------------------------------------------------------------
$base = $utcNoon - 6 * 3600; // 06:00 UTC
$ins = $pdo->prepare('INSERT INTO flight_tracks (callsign, x, y, altitude, ground, ts, dep, arr, player, aircraft, fpl, fpl_callsign) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
$ins->execute(['GLA100', 100, 100, 12000, 0, $base + 600, 'IRFD', 'ITKO', 'Pilot A', 'A320', 1, 'GLA100']);
$ins->execute(['GLA100', 120, 110, 8000, 0, $base + 900, 'IRFD', 'ITKO', 'Pilot A', 'A320', 1, 'GLA100']);
$ins->execute(['GLA200', 200, 200, 0, 1, $base + 700, 'ITKO', 'IRFD', 'Pilot B', 'B738', 0, '']);
$ins->execute(['GLA200', 210, 205, 0, 1, $base + 800, 'ITKO', 'IRFD', 'Pilot B', 'B738', 0, '']);
$ins->execute(['OLD500', 10, 10, 5000, 0, $base - 2 * 86400, '', '', 'Old', 'C172', 0, '']);

$gwin = ['date' => $utcDay, 'hour' => 6, 'window' => 60, 'tz' => 'UTC'];
$window = atasoft_replay_global_window($gwin, $utcNoon);
$report = atasoft_replay_global_report($pdo, $window);
$names = array_column($report['flights'], 'callsign');
$check('global report keeps only flights inside the window and retention', in_array('GLA100', $names, true) && in_array('GLA200', $names, true) && !in_array('OLD500', $names, true), implode(',', $names));
$check('global report marks ground traffic as included', $report['ground_included'] === true);
$g200 = null;
foreach ($report['flights'] as $f) {
    if ($f['callsign'] === 'GLA200') {
        $g200 = $f;
    }
}
$check('ground flight carries ground=1 and sample count', $g200 !== null && (int) $g200['ground'] === 1 && (int) $g200['samples'] === 2);
$check('hour activity buckets cover 24 local hours', count($report['hours']) === 24 && $report['hours'][6]['samples'] === 4, json_encode($report['hours'][6] ?? []));
$check('global report exposes the 24 h policy and tz', $report['max_window_seconds'] === 86400 && $report['timezone'] === 'UTC' && $report['window_start_local'] === $utcDay . ' 06:00:00');

// Retention: a window older than 24 h returns no flights.
$oldWindow = atasoft_replay_global_window(['date' => gmdate('Y-m-d', $utcNoon - 11 * 86400), 'hour' => 6, 'tz' => 'UTC'], $utcNoon);
$oldReport = atasoft_replay_global_report($pdo, $oldWindow);
$check('global replay cannot read older than the 24 h retention', $oldReport['flights'] === []);

// ---------------------------------------------------------------------------
// 3. Controller edits: callsign + altitude offset, absolute altitude, apply.
// ---------------------------------------------------------------------------
$from = $base + 600;
$to = $base + 900;
$r = atasoft_replay_save_edit($pdo, ['callsign' => 'GLA100', 'from' => $from, 'to' => $to, 'edited_callsign' => 'BAD!', 'altitude_offset' => 500], 7);
$check('edit rejects an invalid new callsign', empty($r['ok']) && $r['error'] === 'invalid_new_callsign');
$r = atasoft_replay_save_edit($pdo, ['callsign' => 'GLA100', 'from' => $to, 'to' => $from], 7);
$check('edit rejects an inverted range', empty($r['ok']) && $r['error'] === 'invalid_range');
$r = atasoft_replay_save_edit($pdo, ['callsign' => 'NOPE1', 'from' => $from, 'to' => $to, 'altitude_offset' => 100], 7);
$check('edit rejects a flight with no samples in range', empty($r['ok']) && $r['error'] === 'flight_not_found');
$r = atasoft_replay_save_edit($pdo, ['callsign' => ['GLA100'], 'from' => $from, 'to' => $to, 'altitude_offset' => 100], 7);
$check('edit rejects a non-string callsign', empty($r['ok']) && $r['error'] === 'invalid_callsign');
$r = atasoft_replay_save_edit($pdo, ['callsign' => 'GLA100', 'from' => $from + 0.9, 'to' => $to + 0.9, 'altitude_offset' => 100], 7);
$check('edit rejects a fractional timestamp', empty($r['ok']) && $r['error'] === 'invalid_range');
$r = atasoft_replay_save_edit($pdo, ['callsign' => 'GLA100', 'from' => $from, 'to' => $to, 'altitude_offset' => '1e309'], 7);
$check('edit rejects non-finite altitude offset', empty($r['ok']) && $r['error'] === 'invalid_offset');
$r = atasoft_replay_save_edit($pdo, ['callsign' => 'GLA100', 'from' => $from, 'to' => $to, 'altitude_offset' => 'NAN'], 7);
$check('edit rejects NAN altitude offset', empty($r['ok']) && $r['error'] === 'invalid_offset');
$r = atasoft_replay_save_edit($pdo, ['callsign' => 'GLA100', 'from' => $from - 90000, 'to' => $to, 'altitude_offset' => 100], 7);
$check('edit rejects a range older/longer than 24 h', empty($r['ok']) && $r['error'] === 'range_too_long');
$r = atasoft_replay_save_edit($pdo, ['callsign' => 'GLA100', 'from' => $from, 'to' => $to, 'edited_callsign' => 'GLA100X', 'altitude_offset' => 500, 'note' => 'Mode C correction'], 7);
$check('edit saves callsign and altitude offset', !empty($r['ok']) && $r['edit']['edited_callsign'] === 'GLA100X' && (int) $r['edit']['altitude_offset'] === 500);
$edit = atasoft_replay_edit_for($pdo, 'GLA100', $from, $to);
$check('saved edit is read back for the range', $edit !== null && $edit['edited_callsign'] === 'GLA100X' && (int) $edit['edited_by'] === 7);

$points = [
    ['ts' => $from, 'alt' => 12000, 'callsign' => 'GLA100'],
    ['ts' => $base + 750, 'alt' => 10000],
    ['ts' => $to, 'alt' => 8000],
    ['ts' => $to + 60, 'alt' => 7000],
];
$meta = [];
atasoft_replay_apply_edits($points, atasoft_replay_edits_for($pdo, 'GLA100', $from, $to), $meta);
$check('edit shifts altitude inside the range only', $points[0]['alt'] === 12500 && $points[1]['alt'] === 10500 && $points[2]['alt'] === 8500 && $points[3]['alt'] === 7000);
$check('edit sets the callsign label on covered points', ($points[0]['callsign'] ?? '') === 'GLA100X' && !isset($points[3]['callsign']));
$check('edit metadata carries the newest edit', $meta['edited_callsign'] === 'GLA100X' && $meta['altitude_offset'] === 500 && ($meta['edit']['note'] ?? '') === 'Mode C correction');

// Absolute altitude edit -> offset against the recorded sample at at_ts.
$r = atasoft_replay_save_edit($pdo, ['callsign' => 'GLA200', 'from' => $base + 700, 'to' => $base + 800, 'edited_callsign' => 'GLA200X', 'altitude_offset' => 200, 'note' => ['x']], 9);
$check('edit rejects a non-string note', empty($r['ok']) && $r['error'] === 'invalid_note');
$emojiNote = str_repeat('A', 119) . "\u{1F600}";
$r = atasoft_replay_save_edit($pdo, ['callsign' => 'GLA200', 'from' => $base + 700, 'to' => $base + 800, 'edited_callsign' => 'GLA200X', 'altitude_offset' => 200, 'note' => $emojiNote], 9);
$savedNote = $r['edit']['note'] ?? '';
$check('edit clips a long emoji note by characters without breaking UTF-8', !empty($r['ok']) && mb_check_encoding($savedNote, 'UTF-8') && mb_strlen($savedNote, 'UTF-8') === 120 && str_ends_with($savedNote, "\u{1F600}"));
$r2 = atasoft_replay_save_edit($pdo, ['callsign' => 'GLA200', 'from' => $base + 700, 'to' => $base + 800, 'altitude' => 1000, 'at_ts' => $base + 700], 9);
$check('absolute altitude edit stores the offset to the sample', !empty($r2['ok']) && (int) $r2['edit']['altitude_offset'] === 1000);
// Altitude floor: a large negative offset never produces negative altitude.
$r3 = atasoft_replay_save_edit($pdo, ['callsign' => 'GLA200', 'from' => $base + 700, 'to' => $base + 800, 'altitude_offset' => -5000], 9);
$pts2 = [['ts' => $base + 700, 'alt' => 200, 'callsign' => 'GLA200']];
$m2 = [];
atasoft_replay_apply_edits($pts2, atasoft_replay_edits_for($pdo, 'GLA200', $base + 700, $base + 800), $m2);
$check('edited altitude never goes below zero', $pts2[0]['alt'] === 0 && !empty($pts2[0]['alt_edited']));
$r4 = atasoft_replay_save_edit($pdo, ['callsign' => 'GLA200', 'from' => $base + 700, 'to' => $base + 800, 'edited_callsign' => '', 'altitude_offset' => 0], 9);
$check('clearing both fields removes the edit', !empty($r4['ok']) && !empty($r4['deleted']) && atasoft_replay_edit_for($pdo, 'GLA200', $base + 700, $base + 800) === null);

// Summary decoration exposes edits on list endpoints.
$decorated = atasoft_replay_decorate_summary($pdo, ['callsign' => 'GLA100', 'from' => $from, 'to' => $to]);
$check('list summaries carry edited_callsign and altitude_offset', $decorated['edited_callsign'] === 'GLA100X' && $decorated['altitude_offset'] === 500);

// ---------------------------------------------------------------------------
// 4. Runway detection from the generated threshold table.
// ---------------------------------------------------------------------------
$thresholds = atasoft_replay_runway_thresholds();
$check('threshold table has all 20 airports', count(array_unique(array_column($thresholds, 'airport'))) === 20 && count($thresholds) === 48);
$rwy7l = $thresholds['IRFD-7L'];
$hit = atasoft_replay_detect_runway($rwy7l['x'] * 100 + 10, $rwy7l['y'] * 100 - 10, 67.0);
$check('detects the nearest aligned threshold (IRFD 7L)', is_array($hit) && $hit['airport'] === 'IRFD' && $hit['runway'] === '7L', json_encode($hit));
$miss = atasoft_replay_detect_runway($rwy7l['x'] * 100, $rwy7l['y'] * 100, 247.0);
$check('a reciprocal heading far from the opposite threshold is rejected or matched to its own runway', $miss === null || $miss['runway'] !== '7L', json_encode($miss));
$far = atasoft_replay_detect_runway(99999, 99999, 67.0);
$check('a sample far from every airport returns null', $far === null);
$rwy25r = $thresholds['IRFD-25R'];
$hit25 = atasoft_replay_detect_runway($rwy25r['x'] * 100, $rwy25r['y'] * 100, 245.0);
$check('landing on 25R heading 245 matches 25R', is_array($hit25) && $hit25['runway'] === '25R' && $hit25['airport'] === 'IRFD', json_encode($hit25));
$headingReject = atasoft_replay_detect_runway($rwy25r['x'] * 100, $rwy25r['y'] * 100, 65.0);
$check('heading more than 55 degrees off is not assigned to 25R', $headingReject === null || $headingReject['runway'] !== '25R', json_encode($headingReject));

// ---------------------------------------------------------------------------
// 5. Recorder transitions: takeoff -> landing creates the runway record.
// ---------------------------------------------------------------------------
$stateDir = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'atc24-replay-v10-' . getmypid();
@mkdir($stateDir, 0700, true);
foreach (glob($stateDir . DIRECTORY_SEPARATOR . '*') ?: [] as $tmp) {
    @unlink($tmp);
}
$stamp = $stateDir . DIRECTORY_SEPARATOR . 'record.stamp';
$now = time();
$depSample = [
    'callsign' => 'RWAY1',
    'position' => ['x' => $rwy7l['x'] * 100, 'y' => $rwy7l['y'] * 100],
    'altitude' => 0,
    'groundSpeed' => 15,
    'heading' => 67,
    'aircraftType' => 'C172',
    'playerName' => 'Runway Tester',
    'flightPlan' => ['callsign' => 'RWAY1', 'departing' => 'IRFD', 'arriving' => 'ITKO'],
    'isOnGround' => true,
];
$check('first ground sample is stored', atasoft_replay_store_tracks($pdo, ['RWAY1' => $depSample], $now - 20, $stamp) === 1);
$airSample = $depSample;
$airSample['isOnGround'] = false;
$airSample['altitude'] = 150;
$airSample['position'] = ['x' => $rwy7l['x'] * 100 + 40, 'y' => $rwy7l['y'] * 100 + 15];
$storedAir = atasoft_replay_store_tracks($pdo, ['RWAY1' => $airSample], $now - 19, $stamp);
$check('takeoff sample is stored', $storedAir === 1);
$pending = atasoft_replay_runway_pending($stateDir);
$check('takeoff candidate remembers IRFD 7L', isset($pending['RWAY1']) && $pending['RWAY1']['runway'] === '7L' && $pending['RWAY1']['airport'] === 'IRFD', json_encode($pending['RWAY1'] ?? null));
$landSample = $airSample;
$landSample['isOnGround'] = true;
$landSample['altitude'] = 0;
$landSample['heading'] = 247;
$landSample['position'] = ['x' => $rwy25r['x'] * 100, 'y' => $rwy25r['y'] * 100];
$storedLand = atasoft_replay_store_tracks($pdo, ['RWAY1' => $landSample], $now - 18, $stamp);
$check('landing sample is stored', $storedLand === 1);
$rec = $pdo->query("SELECT * FROM replay_runway_records WHERE callsign = 'RWAY1'")->fetch();
$check('landing creates one automatic runway record', is_array($rec));
$check('departure runway is IRFD 7L and arrival runway is IRFD 25R', is_array($rec) && $rec['dep_airport'] === 'IRFD' && $rec['dep_runway'] === '7L' && $rec['arr_airport'] === 'IRFD' && $rec['arr_runway'] === '25R', json_encode($rec));
$check('record carries takeoff and landing timestamps', is_array($rec) && (int) $rec['takeoff_ts'] === $now - 20 && (int) $rec['landing_ts'] === $now - 18);
$runwayFor = atasoft_replay_runway_for($pdo, 'RWAY1', $now - 30, $now);
$check('replay reader finds the runway record for the flight', is_array($runwayFor) && $runwayFor['dep_runway'] === '7L' && $runwayFor['arr_runway'] === '25R');
$pendingAfter = atasoft_replay_runway_pending($stateDir);
$check('pending takeoff is cleared after landing', !isset($pendingAfter['RWAY1']));

// A landing without a recorded takeoff still records the arrival runway.
$soloStart = $airSample;
$soloStart['callsign'] = 'RWAY2';
atasoft_replay_store_tracks($pdo, ['RWAY2' => $soloStart], $now - 12, $stamp);
$soloLand = $landSample;
$soloLand['callsign'] = 'RWAY2';
atasoft_replay_store_tracks($pdo, ['RWAY2' => $soloLand], $now - 11, $stamp);
$rec2 = $pdo->query("SELECT * FROM replay_runway_records WHERE callsign = 'RWAY2'")->fetch();
$check('landing without a takeoff still records the arrival runway', is_array($rec2) && $rec2['arr_runway'] === '25R' && (int) $rec2['takeoff_ts'] === 0 && $rec2['dep_runway'] === '');

// The global report decorates runway records and edits through the batched
// decorator (two queries for the whole page, same matching as the single
// lookup helpers).
$savedEdit = atasoft_replay_save_edit($pdo, [
    'callsign' => 'RWAY1', 'from' => $now - 25, 'to' => $now,
    'edited_callsign' => 'RWAY9', 'altitude_offset' => 700,
], 1);
$check('test edit for RWAY1 is saved', !empty($savedEdit['ok']));
$rwin = atasoft_replay_global_window(['date' => gmdate('Y-m-d', $now), 'hour' => (int) gmdate('G', $now),
    'minute' => 0, 'window' => 60, 'tz' => 'UTC'], $now);
$reportR = atasoft_replay_global_report($pdo, $rwin);
$foundRunway = false;
$foundEdit = false;
foreach ($reportR['flights'] as $f) {
    if ($f['callsign'] !== 'RWAY1') {
        continue;
    }
    if (($f['arr_runway'] ?? '') === '25R' && ($f['dep_runway'] ?? '') === '7L') {
        $foundRunway = true;
    }
    if (($f['edited_callsign'] ?? '') === 'RWAY9' && (int) ($f['altitude_offset'] ?? 0) === 700) {
        $foundEdit = true;
    }
}
$check('global report decorates runway records in one batch', $foundRunway);
$check('global report decorates callsign/altitude edits in one batch', $foundEdit);

// ---------------------------------------------------------------------------
// 6. Retention cleanup removes old edits/runway records, keeps recent ones.
// ---------------------------------------------------------------------------
$old = $now - 2 * 86400;
$pdo->prepare('INSERT INTO replay_edits (callsign, from_ts, to_ts, edited_callsign, altitude_offset, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    ->execute(['OLD900', $old, $old + 100, 'OLD9', 100, $old, $old]);
$pdo->prepare('INSERT INTO replay_runway_records (callsign, dep_runway, arr_runway, takeoff_ts, landing_ts, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    ->execute(['OLD900', '7L', '25R', $old, $old + 200, $old, $old]);
$pruned = atasoft_replay_prune_extras($pdo, $now - 86400);
$check('prune removes old edits and runway records', $pruned === 2);
$check('old rows are gone, recent runway record stays', (int) $pdo->query("SELECT COUNT(*) FROM replay_runway_records WHERE callsign = 'OLD900'")->fetchColumn() === 0
    && (int) $pdo->query("SELECT COUNT(*) FROM replay_runway_records WHERE callsign = 'RWAY1'")->fetchColumn() === 1);
$check('recent edit stays after prune', (int) $pdo->query("SELECT COUNT(*) FROM replay_edits WHERE callsign = 'GLA100'")->fetchColumn() === 1);

// Store prune keeps extras in sync when the full retention pass runs.
$pdo->prepare('INSERT INTO flight_tracks (callsign, x, y, altitude, ground, ts) VALUES (?, ?, ?, ?, ?, ?)')->execute(['OLD900', 1, 1, 0, 0, $old]);
$pruneResult = atasoft_replay_prune_tracks($pdo, true, 5, $stateDir . DIRECTORY_SEPARATOR . 'prune.stamp');
$check('retention pass reports extra rows and deletes old tracks', ($pruneResult['deleted'] ?? 0) >= 1 && array_key_exists('extras', $pruneResult));
$check('store prune removed the old track row', (int) $pdo->query("SELECT COUNT(*) FROM flight_tracks WHERE callsign = 'OLD900'")->fetchColumn() === 0);
$check('store prune kept recent track rows', (int) $pdo->query("SELECT COUNT(*) FROM flight_tracks WHERE callsign = 'GLA100'")->fetchColumn() === 2);

foreach (glob($stateDir . DIRECTORY_SEPARATOR . '*') ?: [] as $tmp) {
    @unlink($tmp);
}
@rmdir($stateDir);

echo $failures === 0 ? "PASS (replay v10 checks)\n" : "FAIL ({$failures})\n";
exit($failures === 0 ? 0 : 1);
