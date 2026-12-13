<?php
declare(strict_types=1);

/**
 * ATASOFT server-side replay archive.
 *
 * The live scope used to POST one batch per second from every open browser.
 * That was one PHP request and one SQLite write transaction per client per
 * second, all carrying the same aircraft. The recorder now runs on the server,
 * once per fresh upstream snapshot, in the same request that already builds
 * the radar payload. Clients keep only a slow safety net post.
 *
 * Retention (deliberately explicit):
 *   - 0 .. 24 hours      every recorded second is kept (1 Hz);
 *   - 24 hours .. 30 d   one second in ten is kept (0.1 Hz);
 *   - older than 30 d    removed.
 * The live/recent window is never touched by the thinning pass. A row is only
 * eligible when its own timestamp is older than the cutoff, so no current
 * flight can be shortened or deleted.
 */

const ATASOFT_REPLAY_FULL_RESOLUTION_SECONDS = 86400;       // 24 h at 1 Hz
const ATASOFT_REPLAY_RETENTION_SECONDS = 2592000;           // 30 days
const ATASOFT_REPLAY_THIN_FACTOR = 10;                      // 0.1 Hz after 24 h
const ATASOFT_REPLAY_PRUNE_INTERVAL_SECONDS = 300;          // once per five minutes
const ATASOFT_REPLAY_PRUNE_BATCH_ROWS = 5000;
const ATASOFT_REPLAY_PRUNE_MAX_BATCHES = 10;

/** @return string */
function atasoft_replay_store_dir(): string
{
    return dirname(__DIR__) . DIRECTORY_SEPARATOR . 'storage';
}

/**
 * Record one fresh snapshot. Returns the number of rows actually stored.
 *
 * The stamp file makes the work happen once per second, no matter how many
 * radar tabs are polling. It is written only after a successful commit, so a
 * failed write is retried by the next request instead of silently leaving a
 * hole.
 *
 * @param array<string, array<string, mixed>> $aircraft enriched data.php rows
 */
function atasoft_replay_store_tracks(PDO $pdo, array $aircraft, int $ts, ?string $stampFile = null): int
{
    if ($aircraft === []) {
        return 0;
    }
    $ts = max(1, $ts);
    $stamp = $stampFile ?? (atasoft_replay_store_dir() . DIRECTORY_SEPARATOR . 'replay-record.stamp');
    $dir = dirname($stamp);
    if (!is_dir($dir)) {
        @mkdir($dir, 0700, true);
    }
    $lock = @fopen($stamp . '.lock', 'c');
    if (!$lock) {
        return 0;
    }
    if (!flock($lock, LOCK_EX | LOCK_NB)) {
        @fclose($lock);
        return 0;
    }

    try {
        clearstatcache(true, $stamp);
        $last = is_file($stamp) ? (int) @file_get_contents($stamp) : 0;
        if ($last >= $ts) {
            return 0;
        }

        // A tiny per-callsign altitude/clock state restores vertical speed for
        // server-recorded rows. data.php has no fpm field of its own; the live
        // scope computes it from two reports, and this does the same once per
        // second without a per-aircraft database read.
        $stateFile = dirname($stamp) . DIRECTORY_SEPARATOR . 'replay-fpm.json';
        $state = is_file($stateFile) ? json_decode((string) @file_get_contents($stateFile), true) : [];
        if (!is_array($state)) {
            $state = [];
        }
        $nextState = [];

        $rows = [];
        // The plan fields are large (a route can be 240 characters). The
        // client recorder sent them only when the plan changed or once a
        // minute; the server does the same by writing them in a five-second
        // checkpoint at the top of each minute. Replay reads the newest
        // non-empty row, so no plan is lost.
        $planCheckpoint = ($ts % 60) < 5;

        foreach ($aircraft as $callsign => $row) {
            if (!is_array($row)) {
                continue;
            }
            $position = $row['position'] ?? null;
            if (!is_array($position) || !isset($position['x'], $position['y'])) {
                continue;
            }
            $x = (float) $position['x'];
            $y = (float) $position['y'];
            if ($x === 0.0 && $y === 0.0) {
                continue;
            }
            $fp = is_array($row['flightPlan'] ?? null) ? $row['flightPlan'] : [];
            $hasPlan = $fp !== [];
            $route = $hasPlan ? trim((string) ($fp['route'] ?? '')) : '';
            $rules = $hasPlan ? trim((string) ($fp['flightrules'] ?? '')) : '';
            $level = $hasPlan ? trim((string) ($fp['flightlevel'] ?? '')) : '';
            $fplCallsign = $hasPlan ? trim((string) ($fp['callsign'] ?? '')) : '';
            $groundSpeed = (int) round((float) ($row['groundSpeed'] ?? $row['speed'] ?? 0));
            $altitude = (int) round((float) ($row['altitude'] ?? 0));
            $player = trim((string) preg_replace('/\s+/', ' ', strip_tags((string) ($row['playerName'] ?? ''))));
            $fpm = 0;
            $previous = $state[$callsign] ?? null;
            if (is_array($previous) && isset($previous[0], $previous[1])) {
                $delta = $ts - (int) $previous[0];
                if ($delta > 0 && $delta <= 15) {
                    $fpm = (int) round((($altitude - (int) $previous[1]) / $delta) * 60);
                    $fpm = max(-10000, min(10000, $fpm));
                }
            }
            $nextState[(string) $callsign] = [$ts, $altitude];
            $rows[] = [
                substr(trim((string) $callsign), 0, 32),
                $x,
                $y,
                $altitude,
                max(0, min(2000, $groundSpeed)),
                (int) round((float) ($row['heading'] ?? 0)),
                substr(trim((string) ($row['aircraftType'] ?? '')), 0, 24),
                substr($player, 0, 48),
                substr(strtoupper(trim((string) ($fp['departing'] ?? ''))), 0, 8),
                substr(strtoupper(trim((string) ($fp['arriving'] ?? ''))), 0, 8),
                !empty($row['isOnGround']) ? 1 : 0,
                $hasPlan ? 1 : 0,
                substr($fplCallsign, 0, 16),
                substr(trim((string) ($row['flightStatus'] ?? '')), 0, 24),
                substr(trim((string) ($row['wind'] ?? '')), 0, 16),
                !empty($row['isEmergencyOccuring']) ? 1 : 0,
                $planCheckpoint ? substr($route, 0, 240) : '',
                $planCheckpoint ? substr($rules, 0, 24) : '',
                $planCheckpoint ? substr($level, 0, 16) : '',
                max(0, min(2000, (int) round((float) ($row['speed'] ?? 0)))),
                $fpm,
                $ts,
            ];
        }
        if ($rows === []) {
            return 0;
        }

        $columns = '(callsign, x, y, altitude, groundspeed, heading, aircraft, player, dep, arr, ground, fpl, fpl_callsign, status, wind, emergency, route, rules, level, speed, fpm, ts)';
        $rowPlaceholder = '(' . implode(', ', array_fill(0, 22, '?')) . ')';
        $stored = 0;
        $pdo->beginTransaction();
        try {
            // 40 x 22 = 880 bind values, under SQLite's classic 999 limit.
            foreach (array_chunk($rows, 40) as $chunk) {
                $sql = 'INSERT OR IGNORE INTO flight_tracks ' . $columns . ' VALUES '
                    . implode(', ', array_fill(0, count($chunk), $rowPlaceholder));
                $stmt = $pdo->prepare($sql);
                $stmt->execute(array_merge(...$chunk));
                $stored += $stmt->rowCount();
            }
            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
        @file_put_contents($stateFile, json_encode($nextState), LOCK_EX);
        @file_put_contents($stamp, (string) $ts, LOCK_EX);
        return $stored;
    } finally {
        flock($lock, LOCK_UN);
        @fclose($lock);
    }
}

/**
 * Apply the retention window in small, indexed batches.
 *
 * @return array{deleted:int,thinned:int,skipped:bool}
 */
function atasoft_replay_prune_tracks(PDO $pdo, bool $force = false, int $maxBatches = ATASOFT_REPLAY_PRUNE_MAX_BATCHES, ?string $stampFile = null): array
{
    $result = ['deleted' => 0, 'thinned' => 0, 'skipped' => true];
    $stamp = $stampFile ?? (atasoft_replay_store_dir() . DIRECTORY_SEPARATOR . 'replay-prune.stamp');
    $dir = dirname($stamp);
    if (!is_dir($dir)) {
        @mkdir($dir, 0700, true);
    }
    $lock = @fopen($stamp . '.lock', 'c');
    if (!$lock) {
        return $result;
    }
    if (!flock($lock, LOCK_EX | LOCK_NB)) {
        @fclose($lock);
        return $result;
    }

    try {
        clearstatcache(true, $stamp);
        $last = is_file($stamp) ? (int) @file_get_contents($stamp) : 0;
        if (!$force && $last > 0 && time() - $last < ATASOFT_REPLAY_PRUNE_INTERVAL_SECONDS) {
            return $result;
        }
        @file_put_contents($stamp, (string) time(), LOCK_EX);

        $now = time();
        $retentionCutoff = $now - ATASOFT_REPLAY_RETENTION_SECONDS;
        $fullCutoff = $now - ATASOFT_REPLAY_FULL_RESOLUTION_SECONDS;
        $batches = max(1, min(20, $maxBatches));
        $result['skipped'] = false;

        // 1. Older than 30 days: remove entirely. The (ts, callsign) index
        //    makes the ordered subquery a range read, not a table scan.
        for ($i = 0; $i < $batches; $i++) {
            $stmt = $pdo->prepare('DELETE FROM flight_tracks WHERE id IN (
                SELECT id FROM flight_tracks WHERE ts < ? ORDER BY ts ASC LIMIT ' . ATASOFT_REPLAY_PRUNE_BATCH_ROWS . '
            )');
            $stmt->execute([$retentionCutoff]);
            $count = $stmt->rowCount();
            $result['deleted'] += $count;
            if ($count < ATASOFT_REPLAY_PRUNE_BATCH_ROWS) {
                break;
            }
        }

        // 2. Between 24 hours and 30 days: keep one second in ten. The same
        //    timestamp is kept for every aircraft, so a replay second stays a
        //    complete picture; only the time resolution changes.
        for ($i = 0; $i < $batches; $i++) {
            $stmt = $pdo->prepare('DELETE FROM flight_tracks WHERE id IN (
                SELECT id FROM flight_tracks
                WHERE ts >= ? AND ts < ? AND (ts % ' . ATASOFT_REPLAY_THIN_FACTOR . ') <> 0
                ORDER BY ts ASC LIMIT ' . ATASOFT_REPLAY_PRUNE_BATCH_ROWS . '
            )');
            $stmt->execute([$retentionCutoff, $fullCutoff]);
            $count = $stmt->rowCount();
            $result['thinned'] += $count;
            if ($count < ATASOFT_REPLAY_PRUNE_BATCH_ROWS) {
                break;
            }
        }

        return $result;
    } catch (Throwable $e) {
        // A busy store must never turn a radar poll into an error. The next
        // five-minute run retries; a CLI run can drain the backlog.
        @error_log('ATASOFT replay retention: ' . $e->getMessage());
        return $result;
    } finally {
        flock($lock, LOCK_UN);
        @fclose($lock);
    }
}

/**
 * Read-only numbers for the operator report and the maintenance tool.
 *
 * @return array<string, mixed>
 */
function atasoft_replay_track_stats(PDO $pdo): array
{
    $rows = (int) $pdo->query('SELECT COUNT(*) FROM flight_tracks')->fetchColumn();
    $oldest = (int) $pdo->query('SELECT MIN(ts) FROM flight_tracks')->fetchColumn();
    $newest = (int) $pdo->query('SELECT MAX(ts) FROM flight_tracks')->fetchColumn();
    $seconds = (int) $pdo->query('SELECT COUNT(DISTINCT ts) FROM flight_tracks')->fetchColumn();
    $callsigns = (int) $pdo->query('SELECT COUNT(DISTINCT callsign) FROM flight_tracks')->fetchColumn();
    $pageCount = (int) $pdo->query('PRAGMA page_count')->fetchColumn();
    $pageSize = (int) $pdo->query('PRAGMA page_size')->fetchColumn();
    return [
        'rows' => $rows,
        'distinct_seconds' => $seconds,
        'callsigns' => $callsigns,
        'oldest_ts' => $oldest,
        'newest_ts' => $newest,
        'bytes' => $pageCount * $pageSize,
        'full_resolution_seconds' => ATASOFT_REPLAY_FULL_RESOLUTION_SECONDS,
        'retention_seconds' => ATASOFT_REPLAY_RETENTION_SECONDS,
        'thin_factor' => ATASOFT_REPLAY_THIN_FACTOR,
    ];
}
