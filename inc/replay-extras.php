<?php
declare(strict_types=1);

/**
 * ATASOFT v10.0.0 - replay extras: global replay window, controller edits and
 * automatic departure/arrival runway records.
 *
 * This helper owns its own two tables (created lazily, so no schema migration
 * in inc/auth/db.php is needed):
 *   replay_edits           callsign / altitude corrections for a recorded range
 *   replay_runway_records  one row per completed flight (takeoff -> landing)
 *
 * Runway detection uses the generated threshold table
 * (inc/replay-runway-thresholds.php), the same published thresholds the live
 * runway queue uses. Archive x/y are position.x/y (100x scope units); the
 * threshold table is in scope units, so the detector divides by 100.
 */

require_once __DIR__ . '/replay-store.php';

const ATASOFT_REPLAY_GLOBAL_MAX_WINDOW_SECONDS = 86400; // 24 h hard cap
const ATASOFT_REPLAY_GLOBAL_MIN_WINDOW_MINUTES = 15;
const ATASOFT_REPLAY_GLOBAL_DEFAULT_WINDOW_MINUTES = 60;
const ATASOFT_REPLAY_GLOBAL_MAX_FLIGHTS = 200;
const ATASOFT_REPLAY_RUNWAY_MAX_NM = 3.0;
const ATASOFT_REPLAY_RUNWAY_MAX_HEADING_DIFF = 55.0;
const ATASOFT_REPLAY_RUNWAY_PENDING_TTL = 21600; // 6 h between takeoff and landing

/** @return array<string, array<string, mixed>> */
function atasoft_replay_runway_thresholds(): array
{
    static $cache = null;
    if ($cache === null) {
        $file = __DIR__ . '/replay-runway-thresholds.php';
        $data = is_file($file) ? require $file : [];
        $cache = is_array($data) ? $data : [];
    }
    return $cache;
}

function atasoft_replay_ensure_extras(PDO $pdo): void
{
    static $done = null;
    if ($done === $pdo) {
        return;
    }
    $pdo->exec("CREATE TABLE IF NOT EXISTS replay_edits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        callsign TEXT NOT NULL,
        from_ts INTEGER NOT NULL,
        to_ts INTEGER NOT NULL,
        edited_callsign TEXT NOT NULL DEFAULT '',
        altitude_offset INTEGER NOT NULL DEFAULT 0,
        note TEXT NOT NULL DEFAULT '',
        edited_by INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0
    )");
    $pdo->exec('CREATE UNIQUE INDEX IF NOT EXISTS replay_edit_range_idx ON replay_edits(callsign, from_ts, to_ts)');
    $pdo->exec('CREATE INDEX IF NOT EXISTS replay_edit_time_idx ON replay_edits(to_ts)');
    $pdo->exec("CREATE TABLE IF NOT EXISTS replay_runway_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        callsign TEXT NOT NULL,
        dep_airport TEXT NOT NULL DEFAULT '',
        dep_runway TEXT NOT NULL DEFAULT '',
        arr_airport TEXT NOT NULL DEFAULT '',
        arr_runway TEXT NOT NULL DEFAULT '',
        takeoff_ts INTEGER NOT NULL DEFAULT 0,
        landing_ts INTEGER NOT NULL DEFAULT 0,
        dep_heading INTEGER NOT NULL DEFAULT 0,
        arr_heading INTEGER NOT NULL DEFAULT 0,
        dep_distance_nm REAL NOT NULL DEFAULT 0,
        arr_distance_nm REAL NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0
    )");
    $pdo->exec('CREATE UNIQUE INDEX IF NOT EXISTS replay_runway_flight_idx ON replay_runway_records(callsign, takeoff_ts, landing_ts)');
    $pdo->exec('CREATE INDEX IF NOT EXISTS replay_runway_callsign_idx ON replay_runway_records(callsign, landing_ts)');
    $done = $pdo;
}

// ---------------------------------------------------------------------------
// Global replay: local date + hour + minute window in a chosen timezone.
// ---------------------------------------------------------------------------

/** @return string[] */
function atasoft_replay_timezones(): array
{
    static $zones = null;
    if ($zones === null) {
        $zones = timezone_identifiers_list();
    }
    return $zones;
}

/** Accept an IANA name (Europe/Istanbul) or a fixed UTC offset like +03:00. */
function atasoft_replay_clean_timezone(?string $raw): string
{
    $raw = trim((string) $raw);
    if ($raw === '') {
        return 'UTC';
    }
    if (preg_match('/^(?:UTC|GMT)$/i', $raw) === 1) {
        return 'UTC';
    }
    if (preg_match('/^(?:UTC|GMT)?([+-])(\d{1,2}):?(\d{2})?$/', strtoupper($raw), $m) === 1) {
        $hours = min(14, (int) $m[2]);
        $minutes = isset($m[3]) && $m[3] !== '' ? min(59, (int) $m[3]) : 0;
        return sprintf('%s%02d:%02d', $m[1], $hours, $minutes);
    }
    foreach (atasoft_replay_timezones() as $zone) {
        if (strcasecmp($zone, $raw) === 0) {
            return $zone;
        }
    }
    return 'UTC';
}

/**
 * Normalise the global replay query into a bounded window.
 *
 * Rules:
 *   - `date` is a local calendar day (YYYY-MM-DD) in `tz` (default today there).
 *   - `hour` 0..23 picks the starting local hour; `minute` 0..59 optional.
 *   - `window` minutes is clamped to 15..1440 and can never cross local
 *     midnight or exceed 24 hours (the retention window).
 *   - the returned end is capped at "now" so future seconds are never asked.
 *
 * @param array<string, mixed> $query
 * @return array<string, mixed>
 */
function atasoft_replay_global_window(array $query, ?int $now = null): array
{
    $now = $now ?? time();
    $tzName = atasoft_replay_clean_timezone(isset($query['tz']) ? (string) $query['tz'] : null);
    try {
        $tz = new DateTimeZone($tzName);
    } catch (Throwable $e) {
        $tzName = 'UTC';
        $tz = new DateTimeZone('UTC');
    }
    $rawDate = trim((string) ($query['date'] ?? ''));
    $date = null;
    if (preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $rawDate, $dm) === 1 &&
        checkdate((int) $dm[2], (int) $dm[3], (int) $dm[1])) {
        $date = $rawDate;
    } else {
        $date = (new DateTimeImmutable('@' . $now))->setTimezone($tz)->format('Y-m-d');
    }
    $dayStart = (new DateTimeImmutable($date . ' 00:00:00', $tz))->getTimestamp();
    $dayEnd = (new DateTimeImmutable($date . ' 00:00:00', $tz))->modify('+1 day')->getTimestamp();
    // DST days are 23 or 25 hours; the 24 h policy still caps the query window.
    $hour = isset($query['hour']) && is_numeric($query['hour']) ? (int) $query['hour'] : -1;
    if ($hour < 0 || $hour > 23) {
        $hour = 0;
    }
    $minute = isset($query['minute']) && is_numeric($query['minute']) ? (int) $query['minute'] : 0;
    $minute = max(0, min(59, $minute));
    $windowMinutes = isset($query['window']) && is_numeric($query['window'])
        ? (int) $query['window']
        : ATASOFT_REPLAY_GLOBAL_DEFAULT_WINDOW_MINUTES;
    $windowMinutes = max(ATASOFT_REPLAY_GLOBAL_MIN_WINDOW_MINUTES, min(1440, $windowMinutes));
    $windowSeconds = min(ATASOFT_REPLAY_GLOBAL_MAX_WINDOW_SECONDS, $windowMinutes * 60);
    // Resolve the requested local hour in the chosen timezone, not by adding
    // fixed seconds to midnight: DST transition days are 23 or 25 hours long.
    $windowStart = (new DateTimeImmutable(sprintf('%s %02d:%02d:00', $date, $hour, $minute), $tz))->getTimestamp();
    // A future start never asks for seconds that have not happened yet.
    if ($windowStart > $now) {
        $windowStart = $now;
    }
    $windowEnd = min($windowStart + $windowSeconds, $dayEnd, $now);
    if ($windowEnd < $windowStart) {
        $windowEnd = $windowStart;
    }
    $retentionCutoff = $now - ATASOFT_REPLAY_RETENTION_SECONDS;
    $offset = (new DateTimeImmutable('@' . $windowStart))->setTimezone($tz)->getOffset();
    $label = (new DateTimeImmutable('@' . $windowStart))->setTimezone($tz)->format('Y-m-d H:i');
    return [
        'timezone' => $tzName,
        'tz_offset_minutes' => (int) round($offset / 60),
        'date' => $date,
        'day_start' => $dayStart,
        'day_end' => $dayEnd,
        'hour' => $hour,
        'minute' => $minute,
        'window_minutes' => $windowMinutes,
        'window_seconds' => $windowSeconds,
        'window_start' => $windowStart,
        'window_end' => $windowEnd,
        'window_label' => $label,
        'retention_cutoff' => $retentionCutoff,
        'max_window_seconds' => ATASOFT_REPLAY_GLOBAL_MAX_WINDOW_SECONDS,
        'now' => $now,
    ];
}

/**
 * Decorate one flight summary with edit + runway records.
 *
 * @param array<string, mixed> $flight
 * @return array<string, mixed>
 */
function atasoft_replay_decorate_summary(PDO $pdo, array $flight): array
{
    atasoft_replay_ensure_extras($pdo);
    $callsign = (string) ($flight['callsign'] ?? '');
    $from = (int) ($flight['from'] ?? $flight['first_ts'] ?? 0);
    $to = (int) ($flight['to'] ?? $flight['last_ts'] ?? 0);
    if ($callsign === '') {
        return $flight;
    }
    try {
        $edit = atasoft_replay_edit_for($pdo, $callsign, max($from, 1), max($to, $from, 1));
        $flight['edited_callsign'] = $edit !== null ? (string) $edit['edited_callsign'] : '';
        $flight['altitude_offset'] = $edit !== null ? (int) $edit['altitude_offset'] : 0;
        $runway = atasoft_replay_runway_for($pdo, $callsign, $from, $to);
        if ($runway !== null) {
            foreach (['dep_airport', 'dep_runway', 'arr_airport', 'arr_runway', 'takeoff_ts', 'landing_ts'] as $key) {
                $flight[$key] = $runway[$key];
            }
        }
    } catch (Throwable $e) {
        $flight['edited_callsign'] = $flight['edited_callsign'] ?? '';
        $flight['altitude_offset'] = $flight['altitude_offset'] ?? 0;
    }
    return $flight;
}

/**
 * Decorate a list of flight summaries with their edit and runway records
 * using one batched query per table. Matching rules are identical to
 * atasoft_replay_edit_for() / atasoft_replay_runway_for().
 *
 * @param array<int, array<string, mixed>> $flights
 * @return array<int, array<string, mixed>>
 */
function atasoft_replay_decorate_many(PDO $pdo, array $flights): array
{
    atasoft_replay_ensure_extras($pdo);
    if (!$flights) {
        return [];
    }
    $indexesByCallsign = [];
    $minFrom = PHP_INT_MAX;
    $maxTo = 0;
    foreach ($flights as $index => $flight) {
        $callsign = (string) ($flight['callsign'] ?? '');
        if ($callsign === '') {
            continue;
        }
        $indexesByCallsign[$callsign][] = $index;
        $minFrom = min($minFrom, (int) ($flight['from'] ?? $flight['first_ts'] ?? 0));
        $maxTo = max($maxTo, (int) ($flight['to'] ?? $flight['last_ts'] ?? 0));
    }
    $callsigns = array_values(array_map('strval', array_keys($indexesByCallsign)));
    if (!$callsigns) {
        return $flights;
    }
    $placeholders = implode(',', array_fill(0, count($callsigns), '?'));
    $edits = [];
    $runways = [];
    try {
        $stmt = $pdo->prepare('SELECT * FROM replay_edits WHERE callsign IN (' . $placeholders . ')
            AND from_ts <= ? AND to_ts >= ? ORDER BY updated_at DESC, id DESC');
        $stmt->execute(array_merge($callsigns, [max($maxTo, 1), max($minFrom, 1)]));
        foreach ($stmt->fetchAll() ?: [] as $row) {
            $edits[(string) $row['callsign']][] = $row;
        }
        $slack = 300;
        $low = max(0, $minFrom - $slack);
        $high = $maxTo + $slack;
        $stmt = $pdo->prepare('SELECT * FROM replay_runway_records WHERE callsign IN (' . $placeholders . ')
            AND ((landing_ts BETWEEN ? AND ?) OR (takeoff_ts BETWEEN ? AND ?) OR (takeoff_ts > 0 AND landing_ts = 0))
            ORDER BY landing_ts DESC, id DESC');
        $stmt->execute(array_merge($callsigns, [$low, $high, $low, $high]));
        foreach ($stmt->fetchAll() ?: [] as $row) {
            $runways[(string) $row['callsign']][] = $row;
        }
    } catch (Throwable $e) {
        // Decoration is additive; undecorated flights still answer.
    }
    foreach ($indexesByCallsign as $callsign => $indexes) {
        foreach ($indexes as $index) {
            $flight = $flights[$index];
            $from = max((int) ($flight['from'] ?? $flight['first_ts'] ?? 0), 1);
            $to = max((int) ($flight['to'] ?? $flight['last_ts'] ?? 0), $from, 1);
            $edit = null;
            foreach ($edits[$callsign] ?? [] as $row) {
                if ((int) $row['from_ts'] <= $to && (int) $row['to_ts'] >= $from) {
                    $edit = $row;
                    break;
                }
            }
            $flight['edited_callsign'] = $edit !== null ? (string) $edit['edited_callsign'] : '';
            $flight['altitude_offset'] = $edit !== null ? (int) $edit['altitude_offset'] : 0;
            foreach ($runways[$callsign] ?? [] as $row) {
                $landing = (int) $row['landing_ts'];
                $takeoff = (int) $row['takeoff_ts'];
                $matches = ($landing >= $from - 300 && $landing <= $to + 300) ||
                    ($takeoff >= $from - 300 && $takeoff <= $to + 300) ||
                    ($takeoff > 0 && $landing === 0);
                if (!$matches) {
                    continue;
                }
                foreach (['dep_airport', 'dep_runway', 'arr_airport', 'arr_runway', 'takeoff_ts', 'landing_ts'] as $key) {
                    $flight[$key] = $row[$key];
                }
                break;
            }
            $flights[$index] = $flight;
        }
    }
    return $flights;
}

/**
 * Does this sample begin a different flight even though the callsign is the
 * same? A pilot can delete an aircraft and spawn a new one with the same
 * in-game name inside the 15-minute gap window; the old code glued both
 * recordings into one flight.
 */
function atasoft_replay_break_between(array $previous, array $row): bool
{
    $previousTs = (int) ($previous['ts'] ?? 0);
    $ts = (int) ($row['ts'] ?? 0);
    $delta = $ts - $previousTs;
    if ($delta <= 0) {
        return $delta < 0;
    }
    if ($delta > (defined('ATASOFT_REPLAY_SESSION_GAP') ? ATASOFT_REPLAY_SESSION_GAP : 900)) {
        return true;
    }
    $previousPlayer = strtolower(trim((string) ($previous['player'] ?? '')));
    $player = strtolower(trim((string) ($row['player'] ?? '')));
    if ($previousPlayer !== '' && $player !== '' && $previousPlayer !== $player) {
        return true;
    }
    $codePattern = '/^[A-Z0-9]{2,5}$/';
    $previousType = strtoupper(trim((string) ($previous['aircraft'] ?? '')));
    $type = strtoupper(trim((string) ($row['aircraft'] ?? '')));
    if (preg_match($codePattern, $previousType) === 1
        && preg_match($codePattern, $type) === 1
        && $previousType !== $type) {
        return true;
    }
    $distance = hypot(
        (float) ($row['x'] ?? 0) - (float) ($previous['x'] ?? 0),
        (float) ($row['y'] ?? 0) - (float) ($previous['y'] ?? 0)
    ) / 100;
    $groundspeed = max((int) ($previous['groundspeed'] ?? 0), (int) ($row['groundspeed'] ?? 0), 60);
    $expected = ($groundspeed / 3600) * (3307.14286 / 100) * $delta;
    if ($distance > max(60.0, $expected * 4 + 30.0)) {
        return true;
    }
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

/**
 * Build the global replay report: activity per local hour for the chosen date
 * and the flights active inside the bounded window. Each recording session of
 * a callsign is its own row so two flights with the same callsign can be
 * picked separately.
 *
 * @param array<string, mixed> $window result of atasoft_replay_global_window
 * @return array<string, mixed>
 */
function atasoft_replay_global_report(PDO $pdo, array $window): array
{
    atasoft_replay_ensure_extras($pdo);
    $tzName = (string) $window['timezone'];
    try {
        $tz = new DateTimeZone($tzName);
    } catch (Throwable $e) {
        $tz = new DateTimeZone('UTC');
    }
    $dayStart = (int) $window['day_start'];
    $dayEnd = (int) $window['day_end'];
    $start = (int) $window['window_start'];
    $end = (int) $window['window_end'];
    $retentionCutoff = (int) $window['retention_cutoff'];

    // Per-local-hour sample counts for the selected date (bounded to the day).
    $hours = [];
    for ($h = 0; $h < 24; $h++) {
        // Local hour starts can differ from dayStart + h*3600 on DST days;
        // derive the real boundaries in the chosen timezone.
        $date = (string) $window['date'];
        $hStart = (new DateTimeImmutable(sprintf('%s %02d:00:00', $date, $h), $tz))->getTimestamp();
        $hEnd = (new DateTimeImmutable(sprintf('%s %02d:00:00', $date, $h), $tz))->modify('+1 hour')->getTimestamp();
        $hours[$h] = ['hour' => $h, 'start' => $hStart, 'end' => $hEnd, 'samples' => 0, 'flights' => 0];
    }
    try {
        $stmt = $pdo->prepare('SELECT ts, COUNT(DISTINCT callsign) AS n FROM flight_tracks
            WHERE ts >= ? AND ts < ? GROUP BY ts');
        $stmt->execute([max($dayStart, $retentionCutoff), min($dayEnd, (int) $window['now'])]);
        foreach ($stmt->fetchAll() ?: [] as $row) {
            $ts = (int) $row['ts'];
            $local = (new DateTimeImmutable('@' . $ts))->setTimezone($tz);
            $h = (int) $local->format('G');
            if (isset($hours[$h])) {
                $hours[$h]['samples']++;
                $hours[$h]['flights'] = max($hours[$h]['flights'], (int) $row['n']);
            }
        }
    } catch (Throwable $e) {
        // Activity bars are informational; the flight list below still answers.
    }

    $flights = [];
    if ($end > $start) {
        $queryStart = max($start, $retentionCutoff);
        if ($end > $queryStart) {
            $stmt = $pdo->prepare('SELECT callsign, MIN(ts) AS first_ts FROM flight_tracks
                WHERE ts >= ? AND ts <= ?
                GROUP BY callsign ORDER BY first_ts ASC LIMIT ' . ATASOFT_REPLAY_GLOBAL_MAX_FLIGHTS);
            $stmt->execute([$queryStart, $end]);
            $trackStmt = $pdo->prepare('SELECT ts, x, y, altitude, groundspeed, heading, aircraft, player, dep, arr, ground, fpl, fpl_callsign
                FROM flight_tracks WHERE callsign = ? AND ts >= ? AND ts <= ? ORDER BY ts ASC');
            foreach ($stmt->fetchAll() ?: [] as $candidate) {
                $callsign = (string) $candidate['callsign'];
                $trackStmt->execute([$callsign, $queryStart, $end]);
                $rows = $trackStmt->fetchAll() ?: [];
                if (!$rows) {
                    continue;
                }
                foreach (atasoft_replay_group_rows($rows) as $group) {
                    if (count($flights) >= ATASOFT_REPLAY_GLOBAL_MAX_FLIGHTS) {
                        break 2;
                    }
                    $from = (int) $group[0]['ts'];
                    $to = (int) $group[count($group) - 1]['ts'];
                    $summary = [
                        'player' => '', 'dep' => '', 'arr' => '', 'aircraft' => '',
                        'ground' => 0, 'fpl' => 0, 'fpl_callsign' => '',
                    ];
                    foreach ($group as $row) {
                        foreach (['player', 'dep', 'arr', 'aircraft'] as $field) {
                            if ($summary[$field] === '' && (string) ($row[$field] ?? '') !== '') {
                                $summary[$field] = (string) $row[$field];
                            }
                        }
                        $summary['ground'] = max((int) $summary['ground'], (int) ($row['ground'] ?? 0));
                        $summary['fpl'] = max((int) $summary['fpl'], (int) ($row['fpl'] ?? 0));
                        if ((string) ($row['fpl_callsign'] ?? '') !== '') {
                            $summary['fpl_callsign'] = (string) $row['fpl_callsign'];
                        }
                    }
                    $flights[] = [
                        'callsign' => $callsign,
                        'from' => $from,
                        'to' => $to,
                        'duration' => max(0, $to - $from),
                        'samples' => count($group),
                        'player' => (string) $summary['player'],
                        'dep' => (string) $summary['dep'],
                        'arr' => (string) $summary['arr'],
                        'aircraft' => (string) $summary['aircraft'],
                        'ground' => (int) $summary['ground'],
                        'fpl' => (int) $summary['fpl'],
                        'fpl_callsign' => (string) $summary['fpl_callsign'],
                    ];
                }
            }
        }
    }
    // v10.0.0 performance: decorate the whole page with two batched queries
    // instead of two SELECTs per flight (the N+1 path below stays for a
    // single-flight summary call).
    $flights = atasoft_replay_decorate_many($pdo, $flights);

    $offsetSeconds = (int) $window['tz_offset_minutes'] * 60;
    $formatLocal = static function (int $ts) use ($tz): string {
        return (new DateTimeImmutable('@' . $ts))->setTimezone($tz)->format('Y-m-d H:i:s');
    };
    return [
        'date' => (string) $window['date'],
        'timezone' => $tzName,
        'tz_offset_minutes' => (int) $window['tz_offset_minutes'],
        'day_start' => $dayStart,
        'day_end' => $dayEnd,
        'hour' => (int) $window['hour'],
        'minute' => (int) $window['minute'],
        'window_minutes' => (int) $window['window_minutes'],
        'window_start' => $start,
        'window_end' => $end,
        'window_start_local' => $formatLocal($start),
        'window_end_local' => $formatLocal($end),
        'retention_cutoff' => $retentionCutoff,
        'max_window_seconds' => ATASOFT_REPLAY_GLOBAL_MAX_WINDOW_SECONDS,
        'ground_included' => true,
        'hours' => array_values($hours),
        'flights' => $flights,
    ];
}

// ---------------------------------------------------------------------------
// Controller edits (callsign + altitude offset for a recorded range).
// ---------------------------------------------------------------------------

/**
 * Newest edit covering the whole flight range (or overlapping its start).
 *
 * @return array<string, mixed>|null
 */
function atasoft_replay_edit_for(PDO $pdo, string $callsign, int $from, int $to): ?array
{
    atasoft_replay_ensure_extras($pdo);
    $stmt = $pdo->prepare('SELECT * FROM replay_edits WHERE callsign = ?
        AND from_ts <= ? AND to_ts >= ? ORDER BY updated_at DESC, id DESC LIMIT 1');
    $stmt->execute([$callsign, $to, $from]);
    $row = $stmt->fetch();
    return is_array($row) ? $row : null;
}

/**
 * @return array<int, array<string, mixed>>
 */
function atasoft_replay_edits_for(PDO $pdo, string $callsign, int $from, int $to): array
{
    atasoft_replay_ensure_extras($pdo);
    $stmt = $pdo->prepare('SELECT * FROM replay_edits WHERE callsign = ?
        AND from_ts <= ? AND to_ts >= ? ORDER BY from_ts ASC');
    $stmt->execute([$callsign, $to, $from]);
    return $stmt->fetchAll() ?: [];
}

/**
 * Save (upsert) a callsign / altitude edit. Returns [ok, error|edit].
 *
 * @param array<string, mixed> $input
 * @return array{ok:bool,error?:string,status?:int,edit?:array<string,mixed>,deleted?:bool}
 */
function atasoft_replay_save_edit(PDO $pdo, array $input, int $userId): array
{
    // Ownership check and write run in one write-locked transaction so two
    // accounts racing the same range cannot both pass the owner check.
    $begun = false;
    if (!$pdo->inTransaction()) {
        try {
            $pdo->exec('BEGIN IMMEDIATE');
            $begun = true;
        } catch (Throwable $e) {
            $begun = false;
        }
    }
    try {
        $result = atasoft_replay_save_edit_inner($pdo, $input, $userId);
        if ($begun) {
            $pdo->exec('COMMIT');
        }
        return $result;
    } catch (Throwable $e) {
        if ($begun) {
            try {
                $pdo->exec('ROLLBACK');
            } catch (Throwable $ignored) {
                // The transaction is already gone.
            }
        }
        throw $e;
    }
}

function atasoft_replay_save_edit_inner(PDO $pdo, array $input, int $userId): array
{
    atasoft_replay_ensure_extras($pdo);
    $typedRaw = $input['callsign'] ?? '';
    if (!is_string($typedRaw)) {
        return ['ok' => false, 'error' => 'invalid_callsign', 'status' => 422];
    }
    $typed = strtoupper(trim($typedRaw));
    if (preg_match('/^[A-Z0-9][A-Z0-9 _-]{1,31}$/', $typed) !== 1) {
        return ['ok' => false, 'error' => 'invalid_callsign', 'status' => 422];
    }
    $from = atasoft_replay_parse_timestamp($input['from'] ?? null) ?? 0;
    $to = atasoft_replay_parse_timestamp($input['to'] ?? null) ?? 0;
    if ($from <= 0 || $to <= 0 || $to < $from) {
        return ['ok' => false, 'error' => 'invalid_range', 'status' => 422];
    }
    if ($to - $from > ATASOFT_REPLAY_RETENTION_SECONDS) {
        return ['ok' => false, 'error' => 'range_too_long', 'status' => 422];
    }
    $cutoff = time() - ATASOFT_REPLAY_RETENTION_SECONDS;
    if ($to < $cutoff) {
        return ['ok' => false, 'error' => 'expired', 'status' => 410];
    }
    // The archive key keeps the game's display case; edits arrive typed in
    // any case. Match case-insensitively and store the canonical spelling.
    $check = $pdo->prepare('SELECT callsign FROM flight_tracks WHERE callsign = ? COLLATE NOCASE AND ts >= ? AND ts <= ? LIMIT 1');
    $check->execute([$typed, $from, $to]);
    $canonical = $check->fetchColumn();
    if ($canonical === false || $canonical === null) {
        return ['ok' => false, 'error' => 'flight_not_found', 'status' => 404];
    }
    $callsign = (string) $canonical;

    // Replay edits belong to the account that saved them. A different signed-in
    // controller may not overwrite, overlap or delete an existing edit.
    $ownerCheck = $pdo->prepare('SELECT 1 FROM replay_edits
        WHERE callsign = ? AND from_ts <= ? AND to_ts >= ? AND edited_by <> ? LIMIT 1');
    $ownerCheck->execute([$callsign, $to, $from, $userId]);
    if ($ownerCheck->fetchColumn() !== false) {
        return ['ok' => false, 'error' => 'edit_forbidden', 'status' => 403];
    }

    $newCallsignRaw = $input['edited_callsign'] ?? $input['new_callsign'] ?? '';
    if (!is_string($newCallsignRaw) && $newCallsignRaw !== null) {
        return ['ok' => false, 'error' => 'invalid_new_callsign', 'status' => 422];
    }
    $newCallsign = strtoupper(trim((string) $newCallsignRaw));
    if ($newCallsign !== '' && preg_match('/^[A-Z0-9][A-Z0-9 _-]{1,15}$/', $newCallsign) !== 1) {
        return ['ok' => false, 'error' => 'invalid_new_callsign', 'status' => 422];
    }

    $offset = null;
    if (array_key_exists('altitude_offset', $input) && $input['altitude_offset'] !== null && $input['altitude_offset'] !== '') {
        $parsedOffset = atasoft_replay_parse_number($input['altitude_offset']);
        if ($parsedOffset === null) {
            return ['ok' => false, 'error' => 'invalid_offset', 'status' => 422];
        }
        $offset = (int) round($parsedOffset);
    } elseif (array_key_exists('altitude', $input) && $input['altitude'] !== null && $input['altitude'] !== '') {
        // Absolute altitude at at_ts (default: the range start): keep the
        // vertical profile by storing the difference to the recorded sample.
        $parsedAltitude = atasoft_replay_parse_number($input['altitude']);
        if ($parsedAltitude === null) {
            return ['ok' => false, 'error' => 'invalid_offset', 'status' => 422];
        }
        $atTs = atasoft_replay_parse_timestamp($input['at_ts'] ?? null) ?? $from;
        $atTs = max($from, min($to, $atTs));
        $probe = $pdo->prepare('SELECT altitude FROM flight_tracks WHERE callsign = ? AND ts <= ? ORDER BY ts DESC LIMIT 1');
        $probe->execute([$callsign, $atTs]);
        $altRow = $probe->fetchColumn();
        if ($altRow === false || $altRow === null) {
            return ['ok' => false, 'error' => 'altitude_reference_missing', 'status' => 422];
        }
        $offset = (int) round($parsedAltitude) - (int) $altRow;
    }
    if ($offset === null) {
        $offset = 0;
    }
    $offset = max(-50000, min(50000, $offset));
    $noteRaw = $input['note'] ?? '';
    if (!is_string($noteRaw)) {
        return ['ok' => false, 'error' => 'invalid_note', 'status' => 422];
    }
    $note = atasoft_replay_text($noteRaw, 120);

    if ($newCallsign === '' && $offset === 0) {
        $del = $pdo->prepare('DELETE FROM replay_edits WHERE callsign = ? AND from_ts = ? AND to_ts = ?');
        $del->execute([$callsign, $from, $to]);
        return ['ok' => true, 'deleted' => true];
    }

    $now = time();
    $stmt = $pdo->prepare('INSERT INTO replay_edits
        (callsign, from_ts, to_ts, edited_callsign, altitude_offset, note, edited_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(callsign, from_ts, to_ts) DO UPDATE SET
            edited_callsign = excluded.edited_callsign,
            altitude_offset = excluded.altitude_offset,
            note = excluded.note,
            edited_by = excluded.edited_by,
            updated_at = excluded.updated_at');
    $stmt->execute([$callsign, $from, $to, $newCallsign, $offset, $note, $userId, $now, $now]);
    $edit = atasoft_replay_edit_for($pdo, $callsign, $from, $to);
    return ['ok' => true, 'edit' => $edit ?? [
        'callsign' => $callsign, 'from_ts' => $from, 'to_ts' => $to,
        'edited_callsign' => $newCallsign, 'altitude_offset' => $offset, 'note' => $note,
    ]];
}

/**
 * Apply the saved edits to the points of one flight and update its metadata.
 *
 * @param array<int, array<string, mixed>> $points
 * @param array<int, array<string, mixed>> $edits
 * @param array<string, mixed> $meta
 */
function atasoft_replay_apply_edits(array &$points, array $edits, array &$meta): void
{
    $meta['edited_callsign'] = '';
    $meta['altitude_offset'] = 0;
    $meta['edit'] = null;
    if ($edits === []) {
        return;
    }
    $newest = null;
    foreach ($edits as $edit) {
        if ($newest === null || (int) $edit['updated_at'] >= (int) $newest['updated_at']) {
            $newest = $edit;
        }
    }
    if ($newest !== null) {
        $meta['edited_callsign'] = (string) $newest['edited_callsign'];
        $meta['altitude_offset'] = (int) $newest['altitude_offset'];
        $meta['edit'] = [
            'callsign' => (string) $newest['callsign'],
            'from_ts' => (int) $newest['from_ts'],
            'to_ts' => (int) $newest['to_ts'],
            'edited_callsign' => (string) $newest['edited_callsign'],
            'altitude_offset' => (int) $newest['altitude_offset'],
            'note' => (string) $newest['note'],
            'updated_at' => (int) $newest['updated_at'],
        ];
    }
    foreach ($points as &$point) {
        $ts = (int) ($point['ts'] ?? 0);
        foreach ($edits as $edit) {
            if ($ts < (int) $edit['from_ts'] || $ts > (int) $edit['to_ts']) {
                continue;
            }
            $offset = (int) $edit['altitude_offset'];
            if ($offset !== 0) {
                $point['alt'] = max(0, (int) ($point['alt'] ?? 0) + $offset);
                if (isset($point['fpm'])) {
                    $point['fpm'] = (int) $point['fpm'];
                }
                $point['alt_edited'] = true;
            }
            if ((string) $edit['edited_callsign'] !== '') {
                $point['callsign'] = (string) $edit['edited_callsign'];
            }
        }
    }
    unset($point);
}

// ---------------------------------------------------------------------------
// Automatic runway records.
// ---------------------------------------------------------------------------

/**
 * Match one sample to a published runway threshold.
 *
 * @param array<string, array<string, mixed>>|null $thresholds
 * @return array<string, mixed>|null
 */
function atasoft_replay_detect_runway(float $xRaw, float $yRaw, float $heading, ?array $thresholds = null): ?array
{
    $thresholds = $thresholds ?? atasoft_replay_runway_thresholds();
    if ($thresholds === []) {
        return null;
    }
    $x = $xRaw / 100.0;
    $y = $yRaw / 100.0;
    $unitsPerNm = 3307.14286 / 100.0; // same constant as src/replayScope.js
    $heading = fmod(fmod($heading, 360.0) + 360.0, 360.0);
    $best = null;
    $bestScore = INF;
    foreach ($thresholds as $entry) {
        $dx = $x - (float) $entry['x'];
        $dy = $y - (float) $entry['y'];
        $distanceNm = sqrt($dx * $dx + $dy * $dy) / $unitsPerNm;
        if ($distanceNm > ATASOFT_REPLAY_RUNWAY_MAX_NM) {
            continue;
        }
        $diff = abs(fmod(($heading - (float) $entry['hdg']) + 540.0, 360.0) - 180.0);
        if ($diff > ATASOFT_REPLAY_RUNWAY_MAX_HEADING_DIFF) {
            continue;
        }
        // Prefer the threshold the aircraft is closest to; heading breaks ties.
        $score = $distanceNm + $diff / 100.0;
        if ($score < $bestScore) {
            $bestScore = $score;
            $best = [
                'airport' => (string) $entry['airport'],
                'runway' => (string) $entry['runway'],
                'distance_nm' => round($distanceNm, 2),
                'heading_diff' => round($diff, 1),
            ];
        }
    }
    return $best;
}

/**
 * Load/save the pending-takeoff JSON kept next to the recorder state file.
 *
 * @return array<string, array<string, mixed>>
 */
function atasoft_replay_runway_pending(string $stateDir, ?array $write = null): array
{
    static $path = null;
    if ($path === null || dirname($path) !== $stateDir) {
        $path = $stateDir . DIRECTORY_SEPARATOR . 'replay-runway-pending.json';
    }
    if ($write !== null) {
        @file_put_contents($path, json_encode($write), LOCK_EX);
        return $write;
    }
    $data = is_file($path) ? json_decode((string) @file_get_contents($path), true) : [];
    return is_array($data) ? $data : [];
}

/**
 * Detect ground->air->ground transitions between two recorded snapshots and
 * persist the departure/arrival runway record once the flight lands.
 * Called from atasoft_replay_store_tracks() while holding the recorder lock.
 *
 * @param array<string, mixed> $previous state entry [ts, altitude, ground, x, y, heading]
 * @param array<string, mixed> $current  current snapshot values
 * @param array<string, array<string, mixed>> $pending takeoffs waiting for a landing
 * @return array<string, mixed>|null the saved record when this sample ends a flight
 */
function atasoft_replay_record_runway_transition(
    PDO $pdo,
    string $callsign,
    array $previous,
    array $current,
    int $ts,
    array &$pending,
    string $stateDir
): ?array {
    $hasPrev = isset($previous[0], $previous[2]);
    if (!$hasPrev) {
        return null;
    }
    $prevTs = (int) $previous[0];
    $delta = $ts - $prevTs;
    if ($delta <= 0 || $delta > 60) {
        unset($pending[$callsign]);
        return null;
    }
    $prevGround = !empty($previous[2]);
    $curGround = !empty($current['ground']);
    if ($prevGround && !$curGround) {
        // Takeoff roll start: the previous ground sample is at the threshold.
        $hit = atasoft_replay_detect_runway((float) ($previous[3] ?? 0.0), (float) ($previous[4] ?? 0.0), (float) ($previous[5] ?? 0.0));
        if ($hit === null) {
            $hit = atasoft_replay_detect_runway((float) $current['x'], (float) $current['y'], (float) $current['heading']);
        }
        $pending[$callsign] = [
            'ts' => $prevTs,
            'airport' => $hit['airport'] ?? '',
            'runway' => $hit['runway'] ?? '',
            'heading' => (int) round((float) ($previous[5] ?? 0.0)),
            'distance_nm' => $hit['distance_nm'] ?? 0,
            'dep' => (string) ($current['dep'] ?? ''),
        ];
        return null;
    }
    if (!$prevGround && $curGround) {
        // Touchdown: flight ends here for the archive.
        $hit = atasoft_replay_detect_runway((float) $current['x'], (float) $current['y'], (float) $current['heading']);
        $takeoff = $pending[$callsign] ?? null;
        unset($pending[$callsign]);
        if ($hit === null && $takeoff === null) {
            return null;
        }
        $takeoffTs = is_array($takeoff) ? (int) ($takeoff['ts'] ?? 0) : 0;
        if ($takeoffTs > 0 && ($ts - $takeoffTs) > ATASOFT_REPLAY_RUNWAY_PENDING_TTL) {
            $takeoff = null;
            $takeoffTs = 0;
        }
        $depAirport = is_array($takeoff) ? (string) ($takeoff['airport'] ?? '') : '';
        $depRunway = is_array($takeoff) ? (string) ($takeoff['runway'] ?? '') : '';
        $arrAirport = $hit['airport'] ?? '';
        $arrRunway = $hit['runway'] ?? '';
        if ($arrAirport === '' && $depAirport !== '' && $depAirport === strtoupper((string) ($current['arr'] ?? ''))) {
            $arrAirport = $depAirport;
        }
        if ($depRunway === '' && $arrRunway === '' && $arrAirport === '') {
            return null;
        }
        atasoft_replay_ensure_extras($pdo);
        $now = time();
        $stmt = $pdo->prepare('INSERT INTO replay_runway_records
            (callsign, dep_airport, dep_runway, arr_airport, arr_runway, takeoff_ts, landing_ts,
             dep_heading, arr_heading, dep_distance_nm, arr_distance_nm, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(callsign, takeoff_ts, landing_ts) DO UPDATE SET
                dep_airport = CASE WHEN excluded.dep_airport <> \'\' THEN excluded.dep_airport ELSE replay_runway_records.dep_airport END,
                dep_runway = CASE WHEN excluded.dep_runway <> \'\' THEN excluded.dep_runway ELSE replay_runway_records.dep_runway END,
                arr_airport = CASE WHEN excluded.arr_airport <> \'\' THEN excluded.arr_airport ELSE replay_runway_records.arr_airport END,
                arr_runway = CASE WHEN excluded.arr_runway <> \'\' THEN excluded.arr_runway ELSE replay_runway_records.arr_runway END,
                updated_at = excluded.updated_at');
        $stmt->execute([
            $callsign, $depAirport, $depRunway, $arrAirport, $arrRunway, $takeoffTs, $ts,
            is_array($takeoff) ? (int) ($takeoff['heading'] ?? 0) : 0,
            (int) round((float) $current['heading']),
            is_array($takeoff) ? (float) ($takeoff['distance_nm'] ?? 0) : 0.0,
            (float) ($hit['distance_nm'] ?? 0.0), $now, $now,
        ]);
        return [
            'callsign' => $callsign,
            'dep_airport' => $depAirport,
            'dep_runway' => $depRunway,
            'arr_airport' => $arrAirport,
            'arr_runway' => $arrRunway,
            'takeoff_ts' => $takeoffTs,
            'landing_ts' => $ts,
        ];
    }
    return null;
}

/**
 * Newest runway record touching the flight range.
 *
 * @return array<string, mixed>|null
 */
function atasoft_replay_runway_for(PDO $pdo, string $callsign, int $from, int $to): ?array
{
    atasoft_replay_ensure_extras($pdo);
    $slack = 300;
    $stmt = $pdo->prepare('SELECT * FROM replay_runway_records WHERE callsign = ?
        AND ((landing_ts BETWEEN ? AND ?) OR (takeoff_ts BETWEEN ? AND ?) OR (takeoff_ts > 0 AND landing_ts = 0))
        ORDER BY landing_ts DESC, id DESC LIMIT 1');
    $stmt->execute([$callsign, max(0, $from - $slack), $to + $slack, max(0, $from - $slack), $to + $slack]);
    $row = $stmt->fetch();
    if (!is_array($row)) {
        return null;
    }
    return [
        'dep_airport' => (string) $row['dep_airport'],
        'dep_runway' => (string) $row['dep_runway'],
        'arr_airport' => (string) $row['arr_airport'],
        'arr_runway' => (string) $row['arr_runway'],
        'takeoff_ts' => (int) $row['takeoff_ts'],
        'landing_ts' => (int) $row['landing_ts'],
    ];
}

/**
 * @return array<int, array<string, mixed>>
 */
function atasoft_replay_runway_records_for(PDO $pdo, string $callsign, int $limit = 5): array
{
    atasoft_replay_ensure_extras($pdo);
    $stmt = $pdo->prepare('SELECT * FROM replay_runway_records WHERE callsign = ? ORDER BY landing_ts DESC, id DESC LIMIT ' . max(1, min(20, $limit)));
    $stmt->execute([$callsign]);
    return $stmt->fetchAll() ?: [];
}

/** Remove edits and runway records older than the retention cutoff. */
function atasoft_replay_prune_extras(PDO $pdo, int $cutoff): int
{
    try {
        atasoft_replay_ensure_extras($pdo);
        $a = $pdo->prepare('DELETE FROM replay_edits WHERE to_ts < ?');
        $a->bindValue(1, $cutoff, PDO::PARAM_INT);
        $a->execute();
        // Bind the cutoff as INTEGER: the CASE expression has no column
        // affinity, and SQLite orders every INTEGER below a TEXT parameter.
        $b = $pdo->prepare('DELETE FROM replay_runway_records WHERE (CASE WHEN landing_ts > 0 THEN landing_ts ELSE takeoff_ts END) < ?');
        $b->bindValue(1, $cutoff, PDO::PARAM_INT);
        $b->execute();
        return $a->rowCount() + $b->rowCount();
    } catch (Throwable $e) {
        @error_log('ATASOFT replay extras prune: ' . $e->getMessage());
        return 0;
    }
}

function atasoft_replay_point_events(array $points): array
{
    $events = [];
    $seenAir = false;
    $wasGround = null;
    $emergencyMarked = false;
    foreach ($points as $point) {
        $ground = (int) ($point['ground'] ?? 0) === 1;
        $ts = (int) ($point['ts'] ?? 0);
        if (!$emergencyMarked && !empty($point['emergency'])) {
            $events[] = ['ts' => $ts, 'type' => 'emergency', 'label' => 'EMERGENCY'];
            $emergencyMarked = true;
        }
        if ($wasGround === false && $ground) {
            $events[] = ['ts' => $ts, 'type' => 'landing', 'label' => 'LANDING'];
        } elseif ($wasGround === true && !$ground && $seenAir) {
            $events[] = ['ts' => $ts, 'type' => 'go-around', 'label' => 'GO-AROUND'];
        }
        if (!$ground) {
            $seenAir = true;
        }
        $wasGround = $ground;
    }
    return $events;
}

function atasoft_replay_conflict_events(PDO $pdo, string $callsign, array $points): array
{
    if (count($points) < 2) {
        return [];
    }
    $first = (int) ($points[0]['ts'] ?? 0);
    $last = (int) ($points[count($points) - 1]['ts'] ?? 0);
    if ($last <= $first) {
        return [];
    }
    $limit = 9921.43;
    $first = max($first, $last - 7200);
    $sql = 'SELECT f.ts AS ts FROM flight_tracks f JOIN flight_tracks o ON o.ts = f.ts AND o.callsign <> f.callsign WHERE f.callsign = ? AND f.ts >= ? AND f.ts <= ? AND (f.ts % 3) = 0 AND f.ground = 0 AND o.ground = 0 AND ABS(o.x - f.x) <= ? AND ABS(o.y - f.y) <= ? AND ABS(o.altitude - f.altitude) < 1000 AND ((o.x - f.x) * (o.x - f.x) + (o.y - f.y) * (o.y - f.y)) <= ? GROUP BY f.ts ORDER BY f.ts LIMIT 200';
    try {
        $stmt = $pdo->prepare($sql);
        $stmt->execute([$callsign, $first, $last, $limit, $limit, $limit * $limit]);
        $rows = $stmt->fetchAll(PDO::FETCH_ASSOC) ?: [];
    } catch (Throwable $e) {
        @error_log('ATASOFT replay conflict events: ' . $e->getMessage());
        return [];
    }
    $events = [];
    $lastTs = -100000;
    foreach ($rows as $row) {
        $ts = (int) $row['ts'];
        if ($ts - $lastTs < 60) {
            continue;
        }
        $events[] = ['ts' => $ts, 'type' => 'conflict', 'label' => 'CONFLICT'];
        $lastTs = $ts;
    }
    return $events;
}

function atasoft_replay_events(PDO $pdo, string $callsign, array $points): array
{
    $events = array_merge(atasoft_replay_point_events($points), atasoft_replay_conflict_events($pdo, $callsign, $points));
    usort($events, static fn(array $a, array $b): int => $a['ts'] <=> $b['ts']);
    return $events;
}
