<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - flight replay archive (v7.0.4).
 *
 * The server records one compact snapshot per second from data.php (the same
 * picture the scope just drew), including ground samples so a replay can run
 * from takeoff to landing. This endpoint also accepts a POST batch from
 * desktop/legacy clients; the browser keeps a ten-second fallback. It reads
 * the samples back as scrubbable flights:
 *
 *   GET  ?recent=1                    the callsigns with the newest samples
 *   GET  ?q=QFA                       callsign search, grouped into flights
 *   GET  ?call=QFA2376&from=&to=      the points of one flight
 *   GET  ?traffic=<ts>&exclude=KEY    every other aircraft at that second
 *   POST {samples:[...]}              record a batch (X-ATASOFT-CSRF required)
 *
 * Positions are the scope's own x/y map coordinates, which is exactly what the
 * replay player needs to redraw the track at any point in time. Every sample
 * also says whether the aircraft had a filed FPL. One row is stored per
 * aircraft per second (INSERT OR IGNORE) however many radar clients are open.
 *
 * A flight with a filed plan also stores the plan's own callsign, so replay
 * shows what ATC filed rather than the game's display name. The live callsign
 * stays the archive key (sessions, shares and lookup do not change). A share
 * link may name either callsign: ?call= resolves a filed callsign to the
 * newest recording that carried it.
 *
 * Retention (enforced by inc/replay-store.php): the last 24 hours keep every
 * recorded second, and anything older than 24 hours is removed automatically
 * (v10.0.0 retention window). The live/recent window is never thinned or
 * deleted. The same policy runs from data.php and from the maintenance tool.
 * A shared replay link still opens for any flight inside that window.
 */

require_once __DIR__ . '/inc/auth/bootstrap.php';
require_once __DIR__ . '/inc/replay-store.php';
require_once __DIR__ . '/inc/replay-extras.php';

const ATASOFT_REPLAY_MAX_BATCH = 300;
const ATASOFT_REPLAY_MAX_POINTS = 7200;
const ATASOFT_REPLAY_SESSION_GAP = 900;
// A recorded second is written by one radar tab, so all aircraft on the scope
// share it. A three-second search window covers a client that opened halfway
// through a second and posted its first batch at the next boundary.
const ATASOFT_REPLAY_TRAFFIC_WINDOW = 3;
const ATASOFT_REPLAY_MAX_TRAFFIC = 400;
// ATASOFT v7.0.7: how far either side of the replay clock a bracket answer may
// look for each aircraft's own samples, and the cap that keeps one very busy
// archive from reading an unbounded range.
const ATASOFT_REPLAY_TRAFFIC_SPAN = 60;
const ATASOFT_REPLAY_MAX_TRAFFIC_SCAN = 30000;
// ATASOFT v7.0.8: one request returns a whole window of absolute samples per
// aircraft, which the replay player interpolates locally. 360 s covers every
// gap the archive has (including a 222 s one) and still fits comfortably in a
// single response; the row cap keeps an extremely busy second bounded.
const ATASOFT_REPLAY_TRAFFIC_RANGE_MAX = 900;
const ATASOFT_REPLAY_TRAFFIC_RANGE_ROWS = 60000;
const ATASOFT_REPLAY_CALLSIGN = '/^[A-Z0-9][A-Z0-9 _-]{1,15}$/';
const ATASOFT_REPLAY_FPL_CALLSIGN = '/^[A-Za-z0-9][A-Za-z0-9 ._-]{1,15}$/';

atasoft_auth_no_store();
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');

// A shared link (?call=) is read-only and deliberately public: a controller
// must be able to hand a recording to someone without an account. Recording
// and browsing the whole archive stay behind the sign-in wall. A guest's
// surrounding-traffic read (?traffic=) must name that shared flight in ?call=
// and fall inside its recording, so the public path cannot scan the archive.
$method = atasoft_auth_require_method_get_or_post();
$auth = null;
if ($method === 'POST' || (!isset($_GET['call']) && !isset($_GET['traffic']))) {
    $auth = atasoft_auth_require_api();
}
// Shared links stay public, but they are still an unauthenticated read of the
// archive. A per-IP budget keeps a script from walking every recorded second.
if ($auth === null && !atasoft_auth_rate_limit('replay-public:' . atasoft_auth_ip_hash(), 240, 60)) {
    atasoft_auth_json_error('rate_limited', 'Too many replay reads. Wait a minute.', 429, ['retry_after' => 60]);
}
// The recorder and the archive reader are both bounded per account. A signed-in
// script could otherwise turn a 300-sample POST into repeated megabyte writes,
// or walk every callsign in the archive, without meeting the WAF on a host that
// runs PHP alone.
if ($auth !== null && !atasoft_auth_rate_limit(
    ($method === 'POST' ? 'replay-record:' : 'replay-read:') . (int) ($auth['user']['id'] ?? 0),
    $method === 'POST' ? 120 : 240,
    60
)) {
    atasoft_auth_json_error('rate_limited', 'Too many replay requests. Wait a minute.', 429, ['retry_after' => 60]);
}

/**
 * ATASOFT v7.0.5: does this sample begin a different flight even though the
 * callsign is the same? A pilot can delete an aircraft and spawn a new one
 * with the same in-game name inside the 15-minute gap window; the old code
 * glued both recordings into one flight (and then showed the new flight's FPL
 * over the old one). Identity changes, a teleport and an impossible altitude
 * jump all start a new recording.
 */
function atasoft_replay_break_between(array $previous, array $row): bool
{
    $previousTs = (int) ($previous['ts'] ?? 0);
    $ts = (int) ($row['ts'] ?? 0);
    $delta = $ts - $previousTs;
    if ($delta <= 0) {
        return $delta < 0;
    }
    if ($delta > ATASOFT_REPLAY_SESSION_GAP) {
        return true;
    }

    $previousPlayer = strtolower(trim((string) ($previous['player'] ?? '')));
    $player = strtolower(trim((string) ($row['player'] ?? '')));
    if ($previousPlayer !== '' && $player !== '' && $previousPlayer !== $player) {
        return true;
    }

    // Compare only real ICAO type codes. A no-FPL sample stores the feed's
    // model name ("Boeing 737") and the first filed sample stores the code
    // ("B738"); that representation change is the same aircraft, not a new one.
    $codePattern = '/^[A-Z0-9]{2,5}$/';
    $previousType = strtoupper(trim((string) ($previous['aircraft'] ?? '')));
    $type = strtoupper(trim((string) ($row['aircraft'] ?? '')));
    if (preg_match($codePattern, $previousType) === 1
        && preg_match($codePattern, $type) === 1
        && $previousType !== $type) {
        return true;
    }

    // The stored x/y are the feed's raw position units; the scope and this
    // calculation work in map units, which are that value / 100. 3307.14286 /
    // 100 map units are one nautical mile (the same constant
    // src/replayScope.js uses), so a jet at 600 kt covers about 5.5 map units
    // in one second. Four times its own travel plus 30 map units never splits
    // a normal frame, while a respawn at another airport is hundreds of map
    // units away.
    //
    // ATASOFT v7.0.6: convert to map units first. The first cut compared a raw
    // distance (100x larger) with these map-unit constants, so every normal
    // second of movement looked like a teleport and each sample became its own
    // flight in the archive.
    $distance = hypot(
        (float) ($row['x'] ?? 0) - (float) ($previous['x'] ?? 0),
        (float) ($row['y'] ?? 0) - (float) ($previous['y'] ?? 0)
    ) / 100;
    $groundspeed = max((int) ($previous['groundspeed'] ?? 0), (int) ($row['groundspeed'] ?? 0), 60);
    $expected = ($groundspeed / 3600) * (3307.14286 / 100) * $delta;
    if ($distance > max(60.0, $expected * 4 + 30.0)) {
        return true;
    }

    // A real aircraft cannot change altitude by thousands of feet in a few
    // seconds; a delete/respawn from cruise to the apron can.
    if ($delta <= 10
        && abs((int) ($row['altitude'] ?? 0) - (int) ($previous['altitude'] ?? 0)) > 6000) {
        return true;
    }

    return false;
}

/** @return array<int, array<int, array<string, mixed>>> */
function atasoft_replay_group_rows(array $rows): array
{
    $groups = [];
    $current = [];
    $previous = null;
    foreach ($rows as $row) {
        if ($previous !== null && atasoft_replay_break_between($previous, $row)) {
            if ($current) {
                $groups[] = $current;
            }
            $current = [];
        }
        $current[] = $row;
        $previous = $row;
    }
    if ($current) {
        $groups[] = $current;
    }
    return $groups;
}

/** @return array<int, array<string, mixed>> */
function atasoft_replay_sessions_for(string $callsign, int $since): array
{
    // A read must honour the same window as the cleanup, even when a pruning
    // pass is behind: no retired sample leaks back into a share link.
    $since = max($since, time() - ATASOFT_REPLAY_RETENTION_SECONDS);
    $pdo = atasoft_auth_db();
    // Newest first inside the limit, then back into time order. With one
    // sample per second a callsign can have years of rows, and "Recent" has to
    // mean the latest flights, not the oldest ones that fit the limit.
    $stmt = $pdo->prepare('SELECT x, y, altitude, groundspeed, heading, aircraft, player, dep, arr, ground, fpl, fpl_callsign, status, wind, emergency, ts
        FROM (
            SELECT x, y, altitude, groundspeed, heading, aircraft, player, dep, arr, ground, fpl, fpl_callsign, status, wind, emergency, ts
            FROM flight_tracks
            WHERE callsign = ? AND ts >= ?
            ORDER BY ts DESC
            LIMIT ' . ATASOFT_REPLAY_MAX_POINTS . '
        )
        ORDER BY ts ASC');
    $stmt->execute([$callsign, $since]);
    $rows = $stmt->fetchAll() ?: [];
    if (!$rows) {
        return [];
    }

    $sessions = [];
    $current = null;
    $previous = null;
    foreach ($rows as $row) {
        $ts = (int) $row['ts'];
        if ($current === null || ($previous !== null && atasoft_replay_break_between($previous, $row))) {
            if ($current !== null) {
                $sessions[] = $current;
            }
            $current = [
                'callsign' => $callsign,
                'from' => $ts,
                'to' => $ts,
                'samples' => 0,
                'aircraft' => (string) ($row['aircraft'] ?? ''),
                'player' => (string) ($row['player'] ?? ''),
                'dep' => (string) ($row['dep'] ?? ''),
                'arr' => (string) ($row['arr'] ?? ''),
                'fpl' => (int) ($row['fpl'] ?? 0),
                'fpl_callsign' => (string) ($row['fpl_callsign'] ?? ''),
                'status' => (string) ($row['status'] ?? ''),
                'wind' => (string) ($row['wind'] ?? ''),
                'emergency' => (int) ($row['emergency'] ?? 0),
                'max_altitude' => 0,
                'first' => null,
                'last' => null,
            ];
        }
        $current['to'] = $ts;
        $current['samples']++;
        $current['max_altitude'] = max((int) $current['max_altitude'], (int) $row['altitude']);
        $current['fpl'] = max((int) $current['fpl'], (int) ($row['fpl'] ?? 0));
        foreach (['player', 'dep', 'arr', 'aircraft'] as $field) {
            if ($current[$field] === '' && (string) ($row[$field] ?? '') !== '') {
                $current[$field] = (string) $row[$field];
            }
        }
        if ((string) ($row['fpl_callsign'] ?? '') !== '') {
            $current['fpl_callsign'] = (string) $row['fpl_callsign'];
        }
        $current['emergency'] = max((int) $current['emergency'], (int) ($row['emergency'] ?? 0));
        if ($current['status'] === '') {
            $current['status'] = (string) ($row['status'] ?? '');
        }
        if ($current['wind'] === '') {
            $current['wind'] = (string) ($row['wind'] ?? '');
        }
        $point = ['x' => (float) $row['x'], 'y' => (float) $row['y']];
        if ($current['first'] === null) {
            $current['first'] = $point;
        }
        $current['last'] = $point;
        $previous = $row;
    }
    if ($current !== null) {
        $sessions[] = $current;
    }

    // Newest flight first, and a stable id the player can ask for again.
    $sessions = array_reverse($sessions);
    foreach ($sessions as &$session) {
        $session['id'] = $callsign . '|' . $session['from'];
        $session['duration'] = max(0, (int) $session['to'] - (int) $session['from']);
    }
    unset($session);
    return $sessions;
}

/**
 * A share link may name the callsign ATC filed instead of the game's display
 * name. Prefer an exact in-game key (old links), then fall back to the newest
 * recording that carried the filed callsign.
 */
function atasoft_replay_resolve_callsign(string $requested): string
{
    $requested = strtoupper(trim($requested));
    $pdo = atasoft_auth_db();
    $cutoff = time() - ATASOFT_REPLAY_RETENTION_SECONDS;
    // Archive keys keep the game's display case ("Striker-8345"), while links
    // and controller edits are typed in any case. Resolve case-insensitively
    // and return the stored spelling so every later query matches by equality.
    $stmt = $pdo->prepare('SELECT callsign FROM flight_tracks WHERE callsign = ? COLLATE NOCASE AND ts >= ? LIMIT 1');
    $stmt->execute([$requested, $cutoff]);
    $found = $stmt->fetchColumn();
    if ($found !== false && $found !== null) {
        return (string) $found;
    }
    // Filed callsigns are normally uppercase, and the (fpl_callsign, ts)
    // index answers that equality directly. Only a mixed-case legacy row needs
    // the UPPER() fallback, which cannot use the index.
    $stmt = $pdo->prepare('SELECT callsign FROM flight_tracks WHERE fpl_callsign = ? AND ts >= ? ORDER BY ts DESC LIMIT 1');
    $stmt->execute([$requested, $cutoff]);
    $found = $stmt->fetchColumn();
    if ($found !== false && $found !== null) {
        return (string) $found;
    }
    $stmt = $pdo->prepare('SELECT callsign FROM flight_tracks WHERE UPPER(fpl_callsign) = ? ORDER BY ts DESC LIMIT 1');
    $stmt->execute([$requested]);
    $found = $stmt->fetchColumn();
    return $found !== false && $found !== null ? (string) $found : $requested;
}

/**
 * ATASOFT v7.0.7: one traffic row in the shape the replay player draws. The
 * exact-second snapshot and the interpolated bracket answer share it, so the
 * player never has to know which endpoint answered.
 *
 * @param array<string,mixed> $row
 * @return array<string,mixed>
 */
function atasoft_replay_traffic_row(array $row): array
{
    return [
        'callsign' => (string) $row['callsign'],
        'x' => (float) $row['x'],
        'y' => (float) $row['y'],
        'alt' => (int) $row['altitude'],
        'gs' => (int) $row['groundspeed'],
        'hdg' => (int) $row['heading'],
        'aircraft' => (string) ($row['aircraft'] ?? ''),
        'player' => (string) ($row['player'] ?? ''),
        'dep' => (string) ($row['dep'] ?? ''),
        'arr' => (string) ($row['arr'] ?? ''),
        'ground' => (int) ($row['ground'] ?? 0),
        'fpl' => (int) ($row['fpl'] ?? 0),
        'fpl_callsign' => (string) ($row['fpl_callsign'] ?? ''),
        'status' => (string) ($row['status'] ?? ''),
        'emergency' => (int) ($row['emergency'] ?? 0),
        'ts' => (int) ($row['ts'] ?? 0),
    ];
}

if ($method === 'POST') {
    atasoft_auth_require_csrf($auth);

    $raw = (string) file_get_contents('php://input', false, null, 0, 1048577);
    if (strlen($raw) > 1048576) {
        atasoft_auth_json_error('payload_too_large', 'Request body is too large.', 413);
    }
    $payload = $raw !== '' ? json_decode($raw, true) : null;
    // ATASOFT v10.0.0: controller edit (callsign / altitude correction for a
    // recorded range). Same POST path, same CSRF + sign-in gate.
    if (is_array($payload) && (($payload['action'] ?? '') === 'edit' || isset($payload['edit']))) {
        $editInput = isset($payload['edit']) && is_array($payload['edit']) ? $payload['edit'] : $payload;
        try {
            $editResult = atasoft_replay_save_edit(atasoft_auth_db(), $editInput, (int) ($auth['user']['id'] ?? 0));
        } catch (Throwable $e) {
            atasoft_auth_json_error('edit_failed', 'The replay edit could not be saved.', 500);
        }
        if (empty($editResult['ok'])) {
            atasoft_auth_json_error(
                (string) ($editResult['error'] ?? 'invalid_edit'),
                'That replay edit is not valid for this recording.',
                (int) ($editResult['status'] ?? 422)
            );
        }
        atasoft_auth_json([
            'ok' => true,
            'deleted' => !empty($editResult['deleted']),
            'edit' => $editResult['edit'] ?? null,
            'server_time' => time(),
        ]);
    }
    if (!is_array($payload) || !isset($payload['samples']) || !is_array($payload['samples'])) {
        atasoft_auth_json_error('invalid_batch', 'Send a samples array.', 422);
    }
    $now = time();
    $rows = [];
    $number = static function ($value, float $default = 0.0): float {
        if (is_int($value) || is_float($value) || (is_string($value) && $value !== '' && is_numeric($value))) {
            $parsed = (float) $value;
            return is_finite($parsed) ? $parsed : $default;
        }
        return $default;
    };
    $flag = static function ($value): int {
        return ($value === true || $value === 1 || $value === '1' || $value === 'true' || $value === 'on') ? 1 : 0;
    };
    foreach (array_slice($payload['samples'], 0, ATASOFT_REPLAY_MAX_BATCH) as $sample) {
        if (!is_array($sample)) {
            continue;
        }
        $callsignRaw = $sample['callsign'] ?? '';
        if (!is_string($callsignRaw)) {
            continue;
        }
        $callsign = strtoupper(trim($callsignRaw));
        if (preg_match(ATASOFT_REPLAY_CALLSIGN, $callsign) !== 1) {
            continue;
        }
        $x = $sample['x'] ?? null;
        $y = $sample['y'] ?? null;
        if (!is_int($x) && !is_float($x) && !is_string($x)) {
            continue;
        }
        if (!is_int($y) && !is_float($y) && !is_string($y)) {
            continue;
        }
        if (!is_numeric($x) || !is_numeric($y)) {
            continue;
        }
        $xValue = (float) $x;
        $yValue = (float) $y;
        // Reject NaN/INF and map coordinates outside any usable bound: a
        // non-finite float used to be stored as the text "INF".
        if (!is_finite($xValue) || !is_finite($yValue) || abs($xValue) > 1.0e9 || abs($yValue) > 1.0e9) {
            continue;
        }
        // ATASOFT v7.0.2.2: the sample is live, so the server stamps it. A
        // browser clock that is minutes or hours off (common on locked-down
        // school, work and travel devices - and not tied to any country) used
        // to store its rows at a different second than every other client, so
        // the unique (callsign, ts) point no longer deduped and replay showed
        // two shifted copies of the same flight. The client timestamp is kept
        // in the request for compatibility but is not trusted for storage.
        // ATASOFT v7.0.8: the client sends the wall-clock second its tick was
        // anchored to. A request that crossed the boundary used to be stamped
        // with the next second, so a clean 1 Hz recorder still skipped seconds.
        // A small tolerance keeps the anti-skew guarantee: anything further
        // away than two seconds is still replaced by the server clock.
        $clientTs = atasoft_replay_parse_timestamp($sample['ts'] ?? null) ?? 0;
        $ts = ($clientTs >= $now - 2 && $clientTs <= $now + 1) ? $clientTs : $now;
        // The plane's filed callsign, not the game's display name. Optional:
        // a sample with no plan (or a junk value) keeps the live callsign and
        // the replay label falls back to it.
        $fplCallsign = trim((string) preg_replace('/\s+/', ' ', strip_tags(atasoft_replay_text($sample['fpl_callsign'] ?? '', 120))));
        if ($fplCallsign !== '') {
            if (preg_match(ATASOFT_REPLAY_FPL_CALLSIGN, $fplCallsign) !== 1) {
                $fplCallsign = '';
            }
        }
        // v7.0.4: the rest of the filed plan, so the replay panel can show the
        // same card the live radar draws (route, rules, cruise level) and the
        // same instrument grid (airspeed, vertical speed).
        $route = trim((string) preg_replace('/\s+/', ' ', strip_tags(atasoft_replay_text($sample['route'] ?? '', 2048))));
        $rules = trim((string) preg_replace('/\s+/', ' ', strip_tags(atasoft_replay_text($sample['rules'] ?? '', 120))));
        $level = trim((string) preg_replace('/\s+/', ' ', strip_tags(atasoft_replay_text($sample['level'] ?? '', 120))));
        $heading = ((int) round($number($sample['heading'] ?? 0))) % 360;
        if ($heading < 0) {
            $heading += 360;
        }
        $rows[] = [
            $callsign,
            $xValue,
            $yValue,
            max(0, min(70000, (int) $number($sample['altitude'] ?? 0))),
            max(0, min(2000, (int) $number($sample['groundspeed'] ?? 0))),
            $heading,
            atasoft_replay_text($sample['aircraft'] ?? '', 40),
            atasoft_replay_text($sample['player'] ?? '', 60),
            strtoupper(atasoft_replay_text($sample['dep'] ?? '', 8)),
            strtoupper(atasoft_replay_text($sample['arr'] ?? '', 8)),
            $flag($sample['ground'] ?? false),
            $flag($sample['fpl'] ?? false),
            $fplCallsign,
            atasoft_replay_text($sample['status'] ?? '', 24),
            atasoft_replay_text($sample['wind'] ?? '', 16),
            $flag($sample['emergency'] ?? false),
            atasoft_replay_text($route, 240),
            atasoft_replay_text($rules, 24),
            atasoft_replay_text($level, 16),
            max(0, min(2000, (int) $number($sample['speed'] ?? 0))),
            max(-10000, min(10000, (int) $number($sample['fpm'] ?? 0))),
            $ts,
        ];
    }
    if (!$rows) {
        atasoft_auth_json(['ok' => true, 'stored' => 0, 'server_time' => $now]);
    }

    $stored = 0;
    try {
        $pdo = atasoft_auth_db();
        $pdo->beginTransaction();
        // A second open tab (or a second controller) sends the same callsign and
        // second; the unique point index turns that into one stored row.
        //
        // ATASOFT v7.0.5: one INSERT per 40 samples instead of one per
        // aircraft. A busy second records up to 300 aircraft, so the old loop
        // prepared and executed 300 statements every second. 40 x 22 = 880
        // bound values stays under SQLite's classic 999-variable limit while
        // cutting the write round-trips by an order of magnitude.
        $columns = '(callsign, x, y, altitude, groundspeed, heading, aircraft, player, dep, arr, ground, fpl, fpl_callsign, status, wind, emergency, route, rules, level, speed, fpm, ts)';
        $rowPlaceholder = '(' . implode(', ', array_fill(0, 22, '?')) . ')';
        foreach (array_chunk($rows, 40) as $chunk) {
            $sql = 'INSERT OR IGNORE INTO flight_tracks ' . $columns . ' VALUES '
                . implode(', ', array_fill(0, count($chunk), $rowPlaceholder));
            $stmt = $pdo->prepare($sql);
            $stmt->execute(array_merge(...$chunk));
            $stored += $stmt->rowCount();
        }
        $pdo->commit();
    } catch (Throwable $e) {
        if (isset($pdo) && $pdo->inTransaction()) {
            $pdo->rollBack();
        }
        atasoft_auth_json_error('store_failed', 'The replay sample could not be stored.', 500);
    }

    // Apply the retention window at most once per five minutes. It is bounded
    // and separate from the insert above, so a busy archive never makes the
    // recorder wait for a large delete.
    atasoft_replay_prune_tracks($pdo);

    atasoft_auth_json(['ok' => true, 'stored' => $stored, 'server_time' => $now]);
}

// ATASOFT v10.0.0: global replay — a local date + hour + minute window in a
// chosen timezone, hard-capped at 24 hours and never beyond "now".
if (isset($_GET['global'])) {
    if ($auth === null) {
        atasoft_auth_json_error('auth_required', 'Sign in to browse global replay.', 401);
    }
    try {
        $globalWindow = atasoft_replay_global_window($_GET);
        $globalReport = atasoft_replay_global_report(atasoft_auth_db(), $globalWindow);
    } catch (Throwable $e) {
        atasoft_auth_json_error('read_failed', 'The global replay window could not be read.', 500);
    }
    atasoft_auth_json(array_merge([
        'ok' => true,
        'global' => true,
        'server_time' => time(),
    ], $globalReport));
}

if (isset($_GET['traffic'])) {
    $target = (int) $_GET['traffic'];
    if ($target <= 0) {
        atasoft_auth_json_error('invalid_time', 'Send the recorded second to inspect.', 422);
    }
    $retentionCutoff = time() - ATASOFT_REPLAY_RETENTION_SECONDS;
    $span = isset($_GET['span']) ? (int) $_GET['span'] : 0;
    $span = $span > 0 ? min(ATASOFT_REPLAY_TRAFFIC_SPAN, $span) : 0;
    $rangeTo = isset($_GET['to']) ? (int) $_GET['to'] : 0;
    if ($rangeTo > 0 && $rangeTo < $target) {
        atasoft_auth_json_error('invalid_range', 'The end of the traffic range must not be before its start.', 422);
    }
    // Compute the exact window the query below will use once. The guest share
    // check must see these clamped values, not a second calculation.
    $seriesFrom = $rangeTo > 0 ? max(min($target, $rangeTo), $retentionCutoff) : 0;
    $seriesTo = $rangeTo > 0 ? max($target, $rangeTo) : 0;
    if ($rangeTo > 0 && $seriesTo - $seriesFrom > ATASOFT_REPLAY_TRAFFIC_RANGE_MAX) {
        $seriesFrom = $seriesTo - ATASOFT_REPLAY_TRAFFIC_RANGE_MAX;
    }

    if ($target < $retentionCutoff) {
        atasoft_auth_json([
            'ok' => true,
            'requested_ts' => $target,
            'ts' => 0,
            'traffic' => [],
            'server_time' => time(),
        ]);
    }

    // A guest may only ask for the traffic around a flight that was actually
    // shared with them. Without this, ?traffic=<any second> was a public API
    // for scanning the whole archive. The share callsign has to exist inside
    // the retention window and overlap the exact range the query will read.
    if ($auth === null) {
        $share = strtoupper(trim((string) ($_GET['call'] ?? '')));
        if (preg_match(ATASOFT_REPLAY_FPL_CALLSIGN, $share) !== 1) {
            atasoft_auth_json_error('share_required', 'Open a shared replay link to view its surrounding traffic.', 403);
        }
        $requestedFrom = $rangeTo > 0 ? $seriesFrom : $target;
        $requestedTo = $rangeTo > 0 ? $seriesTo : $target;
        $shareFrom = max($retentionCutoff, $requestedFrom - ATASOFT_REPLAY_TRAFFIC_SPAN);
        $shareTo = $requestedTo + ATASOFT_REPLAY_TRAFFIC_SPAN;
        try {
            $shareCallsign = atasoft_replay_resolve_callsign($share);
            // The shared callsign must actually be present in the requested
            // window (with the player's bracket tolerance). Checking only its
            // oldest/newest sample in the retention window let a callsign that
            // recurs over many days unlock the whole archive for a guest.
            $probe = atasoft_auth_db()->prepare('SELECT 1 FROM flight_tracks
                WHERE callsign = ? AND ts >= ? AND ts <= ? LIMIT 1');
            $probe->execute([$shareCallsign, $shareFrom, $shareTo]);
            $sharedInWindow = $probe->fetchColumn() !== false;
        } catch (Throwable $e) {
            atasoft_auth_json_error('read_failed', 'The replay archive could not be read.', 500);
        }
        if (!$sharedInWindow) {
            atasoft_auth_json_error('share_required', 'Open a shared replay link to view its surrounding traffic.', 403);
        }
    }

    $exclude = strtoupper(trim((string) ($_GET['exclude'] ?? '')));
    if ($exclude !== '' && preg_match(ATASOFT_REPLAY_CALLSIGN, $exclude) !== 1) {
        $exclude = '';
    }
    // ATASOFT v7.0.7: with a span the answer is a bracket - each aircraft's
    // newest sample at or before the replay clock plus the next one it has -
    // so the player can glide between them. Without a span the answer stays the
    // exact-second snapshot older clients expect.
    $trafficColumns = 'callsign, x, y, altitude, groundspeed, heading, aircraft, player, dep, arr, ground, fpl, fpl_callsign, status, emergency, ts';
    try {
        $pdo = atasoft_auth_db();
        // ATASOFT v7.0.8: ?traffic=<from>&to=<to> answers with every aircraft's
        // own samples across the window ([ts, x, y, alt, gs, hdg, ground]). The
        // player glides along this absolute timeline, so the ghost layer never
        // waits for a per-second answer or jumps when one arrives late.
        if ($rangeTo > 0) {
            $stmt = $pdo->prepare('SELECT ' . $trafficColumns . ' FROM flight_tracks
                WHERE ts BETWEEN ? AND ? AND callsign <> ?
                ORDER BY ts ASC, callsign ASC LIMIT ' . ATASOFT_REPLAY_TRAFFIC_RANGE_ROWS);
            $stmt->execute([$seriesFrom, $seriesTo, $exclude]);
            $series = [];
            $coveredTo = 0;
            $rowCount = 0;
            foreach ($stmt->fetchAll() ?: [] as $row) {
                $key = (string) $row['callsign'];
                if (!isset($series[$key])) {
                    $series[$key] = [
                        'callsign' => $key,
                        'aircraft' => '',
                        'player' => '',
                        'dep' => '',
                        'arr' => '',
                        'fpl' => 0,
                        'fpl_callsign' => '',
                        'status' => '',
                        'emergency' => 0,
                        'samples' => [],
                    ];
                }
                // Static-ish block fields come from the newest row, while the
                // samples are stored as compact arrays to keep the answer small.
                $series[$key]['aircraft'] = (string) ($row['aircraft'] ?? '');
                $series[$key]['player'] = (string) ($row['player'] ?? '');
                $series[$key]['dep'] = (string) ($row['dep'] ?? '');
                $series[$key]['arr'] = (string) ($row['arr'] ?? '');
                $series[$key]['fpl'] = (int) ($row['fpl'] ?? 0);
                $series[$key]['fpl_callsign'] = (string) ($row['fpl_callsign'] ?? '');
                $series[$key]['status'] = (string) ($row['status'] ?? '');
                $series[$key]['emergency'] = (int) ($row['emergency'] ?? 0);
                $series[$key]['samples'][] = [
                    (int) $row['ts'],
                    round((float) $row['x'], 2),
                    round((float) $row['y'], 2),
                    (int) $row['altitude'],
                    (int) $row['groundspeed'],
                    (int) $row['heading'],
                    (int) ($row['ground'] ?? 0),
                ];
                $coveredTo = max($coveredTo, (int) $row['ts']);
                $rowCount += 1;
            }
            atasoft_auth_json([
                'ok' => true,
                'from' => $seriesFrom,
                'to' => $seriesTo,
                'covered_to' => $coveredTo,
                'truncated' => $rowCount >= ATASOFT_REPLAY_TRAFFIC_RANGE_ROWS,
                'series' => array_values($series),
                'server_time' => time(),
            ]);
        }
        if ($span > 0) {
            $before = [];
            // Newest first: the first row kept for a callsign is its sample
            // closest to the replay clock on the recorded side.
            $stmt = $pdo->prepare('SELECT ' . $trafficColumns . ' FROM flight_tracks
                WHERE ts BETWEEN ? AND ? AND callsign <> ?
                ORDER BY ts DESC, callsign ASC LIMIT ' . ATASOFT_REPLAY_MAX_TRAFFIC_SCAN);
            $stmt->execute([max(0, $target - $span), $target, $exclude]);
            foreach ($stmt->fetchAll() ?: [] as $row) {
                $key = (string) $row['callsign'];
                if (!isset($before[$key])) {
                    $before[$key] = atasoft_replay_traffic_row($row);
                }
            }
            $after = [];
            // Oldest first: the first row kept is the very next sample that
            // aircraft has, so the player never invents a turn of its own.
            $stmt = $pdo->prepare('SELECT ' . $trafficColumns . ' FROM flight_tracks
                WHERE ts BETWEEN ? AND ? AND callsign <> ?
                ORDER BY ts ASC, callsign ASC LIMIT ' . ATASOFT_REPLAY_MAX_TRAFFIC_SCAN);
            $stmt->execute([$target + 1, $target + $span, $exclude]);
            foreach ($stmt->fetchAll() ?: [] as $row) {
                $key = (string) $row['callsign'];
                if (!isset($after[$key])) {
                    $after[$key] = atasoft_replay_traffic_row($row);
                }
            }
            $nearestTs = 0;
            foreach (array_merge(array_values($before), array_values($after)) as $row) {
                $rowTs = (int) $row['ts'];
                if ($nearestTs === 0 || abs($rowTs - $target) < abs($nearestTs - $target)) {
                    $nearestTs = $rowTs;
                }
            }
            atasoft_auth_json([
                'ok' => true,
                'requested_ts' => $target,
                'ts' => $nearestTs,
                'span' => $span,
                'before' => array_values($before),
                'after' => array_values($after),
                'server_time' => time(),
            ]);
        }
        $window = ATASOFT_REPLAY_TRAFFIC_WINDOW;
        $stmt = $pdo->prepare('SELECT ts FROM flight_tracks
            WHERE ts BETWEEN ? AND ?
            ORDER BY ABS(ts - ?) ASC, ts DESC LIMIT 1');
        $stmt->execute([$target - $window, $target + $window, $target]);
        $snapshotTs = (int) ($stmt->fetchColumn() ?: 0);
        $traffic = [];
        if ($snapshotTs > 0) {
            $stmt = $pdo->prepare('SELECT callsign, x, y, altitude, groundspeed, heading, aircraft, player, dep, arr,
                    ground, fpl, fpl_callsign, status, emergency, ts
                FROM flight_tracks
                WHERE ts = ? AND callsign <> ?
                ORDER BY callsign ASC LIMIT ' . ATASOFT_REPLAY_MAX_TRAFFIC);
            $stmt->execute([$snapshotTs, $exclude]);
            foreach ($stmt->fetchAll() ?: [] as $row) {
                $traffic[] = atasoft_replay_traffic_row($row);
            }
        }
    } catch (Throwable $e) {
        atasoft_auth_json_error('read_failed', 'The traffic snapshot could not be read.', 500);
    }
    atasoft_auth_json([
        'ok' => true,
        'requested_ts' => $target,
        'ts' => $snapshotTs,
        'traffic' => $traffic,
        'server_time' => time(),
    ]);
}

if (isset($_GET['call'])) {
    $requested = strtoupper(trim((string) $_GET['call']));
    if (preg_match(ATASOFT_REPLAY_FPL_CALLSIGN, $requested) !== 1) {
        atasoft_auth_json_error('invalid_callsign', 'That is not a callsign the archive can search.', 422);
    }
    $callsign = atasoft_replay_resolve_callsign($requested);
    $from = isset($_GET['from']) && is_numeric($_GET['from']) ? max(0, (int) $_GET['from']) : 0;
    $to = isset($_GET['to']) && is_numeric($_GET['to']) ? max(0, (int) $_GET['to']) : 0;
    // The archive no longer serves a row older than its retention window.
    $from = max($from, time() - ATASOFT_REPLAY_RETENTION_SECONDS);
    // Newest points first inside the limit, then back into flight order: a
    // shared link that names only the aircraft must show the latest part of the
    // recording, not the first two hours of a long day.
    $sql = 'SELECT x, y, altitude, groundspeed, heading, ground, player, dep, arr, aircraft, fpl, fpl_callsign, status, wind, emergency, route, rules, level, speed, fpm, ts
        FROM (
            SELECT x, y, altitude, groundspeed, heading, ground, player, dep, arr, aircraft, fpl, fpl_callsign, status, wind, emergency, route, rules, level, speed, fpm, ts
            FROM flight_tracks
            WHERE callsign = ?' . ($from > 0 ? ' AND ts >= ?' : '') . ($to > 0 ? ' AND ts <= ?' : '') . '
            ORDER BY ts DESC LIMIT ' . ATASOFT_REPLAY_MAX_POINTS . '
        )
        ORDER BY ts ASC';
    try {
        $stmt = atasoft_auth_db()->prepare($sql);
        $params = [$callsign];
        if ($from > 0) {
            $params[] = $from;
        }
        if ($to > 0) {
            $params[] = $to;
        }
        $stmt->execute($params);
        $fetched = $stmt->fetchAll() ?: [];
        // A shared link may span a delete/respawn. Play the newest flight of
        // the range, never the old aircraft welded to the new one.
        $groups = atasoft_replay_group_rows($fetched);
        $rows = $groups ? $groups[count($groups) - 1] : [];
        $points = [];
        $meta = [
            'player' => '', 'dep' => '', 'arr' => '', 'aircraft' => '',
            'fpl' => 0, 'fpl_callsign' => '', 'status' => '', 'wind' => '', 'emergency' => 0,
            'route' => '', 'rules' => '', 'level' => '',
        ];
        foreach ($rows as $row) {
            foreach (['player', 'dep', 'arr', 'aircraft'] as $key) {
                if ($meta[$key] === '') {
                    $meta[$key] = (string) ($row[$key] ?? '');
                }
            }
            if ($meta['status'] === '') {
                $meta['status'] = (string) ($row['status'] ?? '');
            }
            if ($meta['wind'] === '') {
                $meta['wind'] = (string) ($row['wind'] ?? '');
            }
            $sampleFpl = (int) ($row['fpl'] ?? 0);
            if ($sampleFpl === 1 && (string) ($row['fpl_callsign'] ?? '') !== '') {
                $meta['fpl_callsign'] = (string) $row['fpl_callsign'];
            }
            // The recorder sends the plan only when it changes (and once a
            // minute), so the newest non-empty row in this range is the plan
            // that was actually in force at the end of the flight. A row from
            // a NO-FPL period is never used to fill these fields.
            if ($sampleFpl === 1) {
                foreach (['route', 'rules', 'level'] as $key) {
                    if ((string) ($row[$key] ?? '') !== '') {
                        $meta[$key] = (string) $row[$key];
                    }
                }
            }
            // The last sample is the state that was actually in force at the
            // end of the flight. It is a summary only; the player uses the
            // flag on each point so an early NO-FPL second stays NO-FPL.
            $meta['fpl'] = $sampleFpl;
            if ($sampleFpl === 0) {
                $meta['fpl_callsign'] = '';
            }
            $meta['emergency'] = max((int) $meta['emergency'], (int) ($row['emergency'] ?? 0));
            $point = [
                'x' => (float) $row['x'],
                'y' => (float) $row['y'],
                'alt' => (int) $row['altitude'],
                'gs' => (int) $row['groundspeed'],
                'hdg' => (int) $row['heading'],
                'ground' => (int) ($row['ground'] ?? 0),
                'spd' => (int) ($row['speed'] ?? 0),
                'fpm' => (int) ($row['fpm'] ?? 0),
                'fpl' => $sampleFpl,
                'ts' => (int) $row['ts'],
            ];
            if ((string) ($row['fpl_callsign'] ?? '') !== '') {
                $point['fpl_callsign'] = (string) $row['fpl_callsign'];
            }
            if ((string) ($row['dep'] ?? '') !== '') {
                $point['dep'] = (string) $row['dep'];
            }
            if ((string) ($row['arr'] ?? '') !== '') {
                $point['arr'] = (string) $row['arr'];
            }
            // The route is a 60-second checkpoint, not a per-second value.
            // Only rows that carried it add the key, so the JSON stays small.
            foreach (['route', 'rules', 'level'] as $key) {
                if ((string) ($row[$key] ?? '') !== '') {
                    $point[$key] = (string) $row[$key];
                }
            }
            $points[] = $point;
        }
    } catch (Throwable $e) {
        atasoft_auth_json_error('read_failed', 'The replay archive could not be read.', 500);
    }
    // ATASOFT v10.0.0: apply saved callsign/altitude edits to the points and
    // attach the automatic departure/arrival runway records for this flight.
    $meta['dep_airport'] = '';
    $meta['dep_runway'] = '';
    $meta['arr_airport'] = '';
    $meta['arr_runway'] = '';
    $meta['takeoff_ts'] = 0;
    $meta['landing_ts'] = 0;
    $meta['runway_records'] = [];
    try {
        $extrasPdo = atasoft_auth_db();
        $rangeFrom = $points !== [] ? (int) $points[0]['ts'] : max(1, $from);
        $rangeTo = $points !== [] ? (int) $points[count($points) - 1]['ts'] : max($rangeFrom, $to);
        $edits = atasoft_replay_edits_for($extrasPdo, $callsign, $rangeFrom, $rangeTo);
        atasoft_replay_apply_edits($points, $edits, $meta);
        $runway = atasoft_replay_runway_for($extrasPdo, $callsign, $rangeFrom, $rangeTo);
        if ($runway !== null) {
            foreach ($runway as $key => $value) {
                $meta[$key] = $value;
            }
        }
        $meta['runway_records'] = atasoft_replay_runway_records_for($extrasPdo, $callsign, 5);
        $meta['display_callsign'] = $meta['edited_callsign'] !== ''
            ? (string) $meta['edited_callsign']
            : ((string) $meta['fpl_callsign'] !== '' ? (string) $meta['fpl_callsign'] : $callsign);
    } catch (Throwable $e) {
        $meta['edited_callsign'] = '';
        $meta['altitude_offset'] = 0;
        $meta['edit'] = null;
        $meta['display_callsign'] = (string) $meta['fpl_callsign'] !== '' ? (string) $meta['fpl_callsign'] : $callsign;
    }
    atasoft_auth_json(array_merge([
        'ok' => true,
        'callsign' => $callsign,
        'requested_callsign' => $requested,
        'points' => $points,
        'server_time' => time(),
    ], $meta));
}

$query = strtoupper(trim((string) ($_GET['q'] ?? '')));
if (isset($_GET['recent']) || $query === '') {
    try {
        $pdo = atasoft_auth_db();
        // PERMANENT ARCHIVE: a GROUP BY over every row would grow with the
        // archive. Read the newest slice through flight_track_ts_callsign_idx, take the
        // latest 12 distinct callsigns from it, then read each callsign's
        // summary through its own index. Bounded work, whatever the age.
        // Measured: this 13-query shape is faster than one grouped query with
        // correlated COUNT/MAX for the 12 callsigns, so it stays.
        $recentCutoff = time() - ATASOFT_REPLAY_RETENTION_SECONDS;
        $stmt = $pdo->prepare('SELECT callsign, MAX(ts) AS last_ts FROM (
                SELECT callsign, ts FROM flight_tracks WHERE ts >= ? ORDER BY ts DESC LIMIT 4000
            ) GROUP BY callsign ORDER BY last_ts DESC LIMIT 12');
        $stmt->execute([$recentCutoff]);
        $latest = $stmt->fetchAll() ?: [];
        $summary = $pdo->prepare('SELECT COUNT(*) AS samples,
                MAX(player) AS player, MAX(dep) AS dep, MAX(arr) AS arr, MAX(aircraft) AS aircraft,
                MAX(fpl) AS fpl,
                (SELECT f.fpl_callsign FROM flight_tracks f
                    WHERE f.callsign = t.callsign AND f.ts >= ? AND f.fpl_callsign <> \'\'
                    ORDER BY f.ts DESC LIMIT 1) AS fpl_callsign,
                MAX(status) AS status, MAX(wind) AS wind, MAX(emergency) AS emergency
            FROM flight_tracks t WHERE t.callsign = ? AND t.ts >= ?');
        $recent = [];
        foreach ($latest as $row) {
            $callsign = (string) $row['callsign'];
            $summary->execute([$recentCutoff, $callsign, $recentCutoff]);
            $stats = $summary->fetch() ?: [];
            $recentRow = [
                'callsign' => $callsign,
                'last_ts' => (int) $row['last_ts'],
                'samples' => (int) ($stats['samples'] ?? 0),
                'player' => (string) ($stats['player'] ?? ''),
                'dep' => (string) ($stats['dep'] ?? ''),
                'arr' => (string) ($stats['arr'] ?? ''),
                'aircraft' => (string) ($stats['aircraft'] ?? ''),
                'fpl' => (int) ($stats['fpl'] ?? 0),
                'fpl_callsign' => (string) ($stats['fpl_callsign'] ?? ''),
                'status' => (string) ($stats['status'] ?? ''),
                'wind' => (string) ($stats['wind'] ?? ''),
                'emergency' => (int) ($stats['emergency'] ?? 0),
            ];
            $recentRow['from'] = max($recentCutoff, (int) $row['last_ts'] - 3600);
            $recentRow['to'] = (int) $row['last_ts'];
            $recent[] = atasoft_replay_decorate_summary($pdo, $recentRow);
        }
    } catch (Throwable $e) {
        $recent = [];
    }
    atasoft_auth_json(['ok' => true, 'recent' => $recent, 'flights' => [], 'server_time' => time()]);
}

if (preg_match('/^[A-Z0-9 ._-]{1,32}$/', $query) !== 1) {
    atasoft_auth_json_error('invalid_query', 'Search with letters, digits, dots and dashes.', 422);
}

try {
    $like = '%' . str_replace(['%', '_'], ['\\%', '\\_'], $query) . '%';
    // ATASOFT v6.1.9: the archive search also matches the pilot, the departure
    // and arrival airports and the aircraft type, so a controller can find a
    // flight without knowing its callsign. v7.0.3 adds the filed plan callsign:
    // searching "DLH6700" finds a flight the game displays as "Lifthansa-6715".
    // A leading % cannot use a text index; the time bound keeps this scan
    // inside the retained 24-hour window and lets the (ts, callsign) index help.
    $cutoff = time() - ATASOFT_REPLAY_RETENTION_SECONDS;
    $stmt = atasoft_auth_db()->prepare('SELECT DISTINCT callsign FROM flight_tracks
        WHERE ts >= ? AND (
            callsign LIKE ? ESCAPE \'\\\' OR player LIKE ? ESCAPE \'\\\'
            OR dep LIKE ? ESCAPE \'\\\' OR arr LIKE ? ESCAPE \'\\\'
            OR aircraft LIKE ? ESCAPE \'\\\' OR fpl_callsign LIKE ? ESCAPE \'\\\'
        )
        ORDER BY callsign ASC LIMIT 8');
    $stmt->execute([$cutoff, $like, $like, $like, $like, $like, $like]);
    $callsigns = array_map('strval', $stmt->fetchAll(PDO::FETCH_COLUMN) ?: []);
} catch (Throwable $e) {
    atasoft_auth_json_error('read_failed', 'The replay archive could not be searched.', 500);
}

$flights = [];
foreach ($callsigns as $callsign) {
    foreach (atasoft_replay_sessions_for($callsign, 0) as $session) {
        $flights[] = $session;
    }
}
usort($flights, static fn (array $a, array $b): int => ((int) $b['to']) <=> ((int) $a['to']));
$flights = array_slice($flights, 0, 24);
try {
    $searchPdo = atasoft_auth_db();
    foreach ($flights as &$searchFlight) {
        $searchFlight = atasoft_replay_decorate_summary($searchPdo, $searchFlight);
    }
    unset($searchFlight);
} catch (Throwable $e) {
    // Search still answers without the optional edit/runway decoration.
}

atasoft_auth_json([
    'ok' => true,
    'query' => $query,
    'flights' => $flights,
    'server_time' => time(),
]);
