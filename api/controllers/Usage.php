<?php
declare(strict_types=1);

/**
 * Request accounting.
 *
 * Every request produces one row update and, for normal polls and SSE
 * connection starts, one bounded history row. Usage is aggregated per minute
 * and per endpoint, so the dashboard never scans the raw history to draw a
 * chart or compute a day total. All history is pruned on a schedule.
 */

/**
 * Request accounting is buffered in shared memory (or a locked JSONL fallback)
 * and written in one transaction every few seconds. One authenticated request
 * used to perform three SQLite writes immediately; a hundred requests now do
 * one aggregate UPDATE per application and one UPSERT per endpoint/minute.
 *
 * The queue is only removed after the transaction commits, so a webhook or
 * database failure does not silently discard the counters.
 */

function atasoft_api_usage_queue_path(): string
{
    return atasoft_api_path('storage') . DIRECTORY_SEPARATOR . 'usage-queue.jsonl';
}

function atasoft_api_usage_queue_lock_path(): string
{
    return atasoft_api_usage_queue_path() . '.lock';
}

/**
 * Serialise queue mutations. APCu uses a short cache lock; the no-APCu
 * fallback uses flock on the queue itself. A missing lock never loses the
 * record: the caller writes it directly.
 */
function atasoft_api_usage_with_lock(callable $callback): bool
{
    if (atasoft_api_cache_apcu_enabled()) {
        $lockKey = atasoft_api_cache_key('usage', 'queue-lock');
        $acquired = false;
        for ($attempt = 0; $attempt < 20; $attempt++) {
            if (apcu_add($lockKey, 1, 3)) {
                $acquired = true;
                break;
            }
            usleep(1000);
        }
        if (!$acquired) {
            return false;
        }
        try {
            $callback();
            return true;
        } finally {
            apcu_delete($lockKey);
        }
    }

    $handle = @fopen(atasoft_api_usage_queue_lock_path(), 'c');
    if (!$handle || !flock($handle, LOCK_EX)) {
        if ($handle) {
            @fclose($handle);
        }
        return false;
    }
    try {
        $callback();
        return true;
    } finally {
        flock($handle, LOCK_UN);
        @fclose($handle);
    }
}

/** @return array{first_at:int,records:list<array<string,mixed>>}|null */
function atasoft_api_usage_queue_read(): ?array
{
    if (!atasoft_api_cache_apcu_enabled()) {
        return null;
    }
    $key = atasoft_api_cache_key('usage', 'queue');
    $found = false;
    $queue = apcu_fetch($key, $found);
    return $found && is_array($queue) ? $queue : null;
}

function atasoft_api_usage_queue_write(array $queue): void
{
    if (!atasoft_api_cache_apcu_enabled()) {
        return;
    }
    // Keep unflushed counters across idle periods; a short TTL would silently
    // drop the only copy of the last few requests on an idle worker.
    apcu_store(atasoft_api_cache_key('usage', 'queue'), $queue, 0);
}

/** @param array<string, mixed> $record */
function atasoft_api_usage_enqueue(array $record): void
{
    $config = atasoft_api_config();
    $flushSeconds = (int) $config['cache']['usage_flush_seconds'];
    $flushRecords = (int) $config['cache']['usage_flush_records'];

    if (atasoft_api_cache_apcu_enabled()) {
        $queued = false;
        $count = 0;
        $oldest = time();
        $locked = atasoft_api_usage_with_lock(static function () use ($record, &$queued, &$count, &$oldest): void {
            $queue = atasoft_api_usage_queue_read();
            if (!is_array($queue)) {
                $queue = ['first_at' => time(), 'records' => []];
            }
            $queue['records'][] = $record;
            atasoft_api_usage_queue_write($queue);
            $queued = true;
            $count = count($queue['records']);
            $oldest = (int) ($queue['first_at'] ?? time());
        });
        if (!$locked || !$queued) {
            // Never drop accounting because the shared queue is busy.
            atasoft_api_usage_write_records([$record]);
            return;
        }
        if ($count >= $flushRecords || time() - $oldest >= $flushSeconds) {
            atasoft_api_usage_flush();
        }
        return;
    }

    // APCu is unavailable: a locked JSONL queue is the safe fallback. One
    // append per request is still much cheaper than three SQLite transactions.
    $path = atasoft_api_usage_queue_path();
    $line = json_encode($record, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    if (!is_string($line)) {
        return;
    }
    $added = false;
    $locked = atasoft_api_usage_with_lock(static function () use ($path, $line, &$added): void {
        $handle = @fopen($path, 'a');
        if ($handle) {
            $added = fwrite($handle, $line . "\n") !== false;
            @fclose($handle);
            @chmod($path, 0600);
        }
    });
    if (!$locked || !$added) {
        atasoft_api_usage_write_records([$record]);
        return;
    }
    clearstatcache(true, $path);
    $age = is_file($path) ? time() - (int) @filemtime($path) : 0;
    if ($age >= $flushSeconds || (is_file($path) && (int) @filesize($path) >= 131072)) {
        atasoft_api_usage_flush();
    }
}

function atasoft_api_usage_shutdown(): void
{
    try {
        atasoft_api_usage_flush(false);
    } catch (Throwable $e) {
        // A shutdown must never emit a fatal error after the response.
    }
}

function atasoft_api_usage_register_shutdown(): void
{
    static $registered = false;
    if (!$registered) {
        $registered = true;
        register_shutdown_function('atasoft_api_usage_shutdown');
    }
}

/**
 * Flush the shared queue. $force is used by dashboards so a developer never
 * sees stale totals; ordinary requests only flush once the interval or record
 * threshold is reached.
 */
function atasoft_api_usage_flush(bool $force = false): void
{
    $config = atasoft_api_config();
    $flushSeconds = (int) $config['cache']['usage_flush_seconds'];
    $flushRecords = (int) $config['cache']['usage_flush_records'];

    if (atasoft_api_cache_apcu_enabled()) {
        $locked = atasoft_api_usage_with_lock(static function () use ($force, $flushSeconds, $flushRecords): void {
            $queue = atasoft_api_usage_queue_read();
            if (!is_array($queue) || empty($queue['records']) || !is_array($queue['records'])) {
                return;
            }
            $records = array_values(array_filter($queue['records'], 'is_array'));
            $oldest = (int) ($queue['first_at'] ?? time());
            if (!$force && count($records) < $flushRecords && time() - $oldest < $flushSeconds) {
                return;
            }
            if (atasoft_api_usage_write_records($records)) {
                apcu_delete(atasoft_api_cache_key('usage', 'queue'));
            }
        });
        if (!$locked) {
            return;
        }
        return;
    }

    $path = atasoft_api_usage_queue_path();
    $locked = atasoft_api_usage_with_lock(static function () use ($path, $force, $flushSeconds, $flushRecords): void {
        if (!is_file($path)) {
            return;
        }
        $handle = @fopen($path, 'c+');
        if (!$handle) {
            return;
        }
        try {
            $raw = stream_get_contents($handle);
            if (!is_string($raw) || trim($raw) === '') {
                return;
            }
            $age = time() - (int) @filemtime($path);
            $lines = preg_split('/\R/', trim($raw)) ?: [];
            if (!$force && count($lines) < $flushRecords && $age < $flushSeconds) {
                return;
            }
            $records = [];
            foreach ($lines as $line) {
                $decoded = json_decode((string) $line, true);
                if (is_array($decoded)) {
                    $records[] = $decoded;
                }
            }
            if ($records !== [] && atasoft_api_usage_write_records($records)) {
                ftruncate($handle, 0);
                rewind($handle);
            }
        } finally {
            @fclose($handle);
        }
    });
    if (!$locked) {
        return;
    }
}

/** @param list<array<string,mixed>> $records */
function atasoft_api_usage_write_records(array $records): bool
{
    if ($records === []) {
        return true;
    }
    $apps = [];
    $minutes = [];
    $logs = [];
    foreach ($records as $record) {
        $appId = (int) ($record['app_id'] ?? 0);
        if ($appId <= 0) {
            continue;
        }
        $ts = (int) ($record['ts'] ?? time());
        $minute = (int) ($record['minute'] ?? (intdiv($ts, 60) * 60));
        $endpoint = substr((string) ($record['endpoint'] ?? '/api'), 0, 120);
        $method = strtoupper(substr((string) ($record['method'] ?? 'GET'), 0, 8));
        $status = (int) ($record['status'] ?? 0);
        $duration = max(0, min(86_400_000, (int) ($record['duration_ms'] ?? 0)));
        $kind = in_array((string) ($record['kind'] ?? 'http'), ['http', 'sse'], true)
            ? (string) $record['kind'] : 'http';
        $success = $status >= 200 && $status < 400 ? 1 : 0;
        $failed = $success === 1 ? 0 : 1;
        $limited = $status === 429 ? 1 : 0;
        $sse = $kind === 'sse' ? 1 : 0;

        if (!isset($apps[$appId])) {
            $apps[$appId] = [
                'requests' => 0, 'success' => 0, 'failed' => 0,
                'rate_limited' => 0, 'sse' => 0, 'duration' => 0, 'last' => 0,
            ];
        }
        $apps[$appId]['requests']++;
        $apps[$appId]['success'] += $success;
        $apps[$appId]['failed'] += $failed;
        $apps[$appId]['rate_limited'] += $limited;
        $apps[$appId]['sse'] += $sse;
        $apps[$appId]['duration'] += $duration;
        $apps[$appId]['last'] = max((int) $apps[$appId]['last'], $ts);

        $minuteKey = $appId . '|' . $minute . '|' . $endpoint;
        if (!isset($minutes[$minuteKey])) {
            $minutes[$minuteKey] = [
                'app_id' => $appId, 'minute' => $minute, 'endpoint' => $endpoint,
                'requests' => 0, 'success' => 0, 'failed' => 0,
                'rate_limited' => 0, 'sse' => 0, 'duration' => 0,
            ];
        }
        $minutes[$minuteKey]['requests']++;
        $minutes[$minuteKey]['success'] += $success;
        $minutes[$minuteKey]['failed'] += $failed;
        $minutes[$minuteKey]['rate_limited'] += $limited;
        $minutes[$minuteKey]['sse'] += $sse;
        $minutes[$minuteKey]['duration'] += $duration;

        if ($kind === 'http' || $kind === 'sse') {
            $logs[] = [$appId, $ts, $endpoint, $method, $status, $duration, $kind, (string) ($record['ip_hash'] ?? '')];
        }
    }
    if ($apps === [] && $logs === []) {
        return true;
    }

    $started = microtime(true);
    $pdo = null;
    try {
        $pdo = atasoft_api_db();
        // A queue can outlive an application that was removed with its account.
        // Drop those orphan rows instead of letting one foreign-key failure
        // block every later accounting flush.
        $appIds = array_keys($apps);
        if ($appIds !== []) {
            $placeholders = implode(',', array_fill(0, count($appIds), '?'));
            $validStmt = $pdo->prepare('SELECT id FROM api_apps WHERE id IN (' . $placeholders . ')');
            $validStmt->execute($appIds);
            $valid = array_fill_keys(array_map('intval', $validStmt->fetchAll(PDO::FETCH_COLUMN)), true);
            foreach ($apps as $appId => $row) {
                if (!isset($valid[(int) $appId])) {
                    unset($apps[$appId]);
                }
            }
            foreach ($minutes as $key => $row) {
                if (!isset($valid[(int) $row['app_id']])) {
                    unset($minutes[$key]);
                }
            }
            $logs = array_values(array_filter($logs, static fn (array $row): bool => isset($valid[(int) $row[0]])));
        }
        $pdo->beginTransaction();
        $appStmt = $pdo->prepare('UPDATE api_apps SET
            total_requests = total_requests + ?,
            total_success = total_success + ?,
            total_failed = total_failed + ?,
            total_rate_limited = total_rate_limited + ?,
            total_sse = total_sse + ?,
            total_duration_ms = total_duration_ms + ?,
            last_request_at = CASE WHEN last_request_at < ? THEN ? ELSE last_request_at END
            WHERE id = ?');
        foreach ($apps as $appId => $row) {
            $appStmt->execute([
                $row['requests'], $row['success'], $row['failed'], $row['rate_limited'],
                $row['sse'], $row['duration'], $row['last'], $row['last'], $appId,
            ]);
        }
        $minuteStmt = $pdo->prepare('INSERT INTO api_usage_minute
            (app_id, minute_ts, endpoint, requests, success, failed, rate_limited, sse_connections, duration_ms)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(app_id, minute_ts, endpoint) DO UPDATE SET
                requests = requests + excluded.requests,
                success = success + excluded.success,
                failed = failed + excluded.failed,
                rate_limited = rate_limited + excluded.rate_limited,
                sse_connections = sse_connections + excluded.sse_connections,
                duration_ms = duration_ms + excluded.duration_ms');
        foreach ($minutes as $row) {
            $minuteStmt->execute([
                $row['app_id'], $row['minute'], $row['endpoint'], $row['requests'],
                $row['success'], $row['failed'], $row['rate_limited'], $row['sse'], $row['duration'],
            ]);
        }
        if ($logs !== []) {
            $logStmt = $pdo->prepare('INSERT INTO api_request_log
                (app_id, ts, endpoint, method, status, duration_ms, kind, ip_hash)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
            foreach ($logs as $log) {
                $logStmt->execute($log);
            }
        }
        $pdo->commit();
        atasoft_api_perf_add('db_write_ms', (microtime(true) - $started) * 1000);
        return true;
    } catch (Throwable $e) {
        if ($pdo instanceof PDO && $pdo->inTransaction()) {
            $pdo->rollBack();
        }
        atasoft_api_log('usage', 'batch_write_failed', ['error' => $e->getMessage(), 'records' => count($records)]);
        return false;
    }
}

function atasoft_api_usage_record(
    array $app,
    string $endpoint,
    int $status,
    int $durationMs,
    string $kind = 'http',
    string $method = 'GET'
): void {
    $appId = (int) ($app['id'] ?? 0);
    if ($appId <= 0) {
        return;
    }
    $endpoint = substr($endpoint !== '' ? $endpoint : '/api', 0, 120);
    $method = strtoupper(substr($method !== '' ? $method : 'GET', 0, 8));
    $kind = in_array($kind, ['http', 'sse'], true) ? $kind : 'http';
    $now = time();
    try {
        atasoft_api_usage_register_shutdown();
        atasoft_api_usage_enqueue([
            'app_id' => $appId,
            'endpoint' => $endpoint,
            'ts' => $now,
            'minute' => intdiv($now, 60) * 60,
            'method' => $method,
            'status' => $status,
            'duration_ms' => max(0, min(86_400_000, $durationMs)),
            'kind' => $kind,
            'ip_hash' => atasoft_api_ip_hash(),
        ]);
    } catch (Throwable $e) {
        // Accounting is best effort; a cache/disk failure must not turn a
        // valid API response into a 500.
        atasoft_api_log('usage', 'enqueue_failed', ['app_id' => $appId, 'error' => $e->getMessage()]);
    }
}

function atasoft_api_active_sse_count(?int $appId = null): int
{
    $cacheKey = $appId === null ? 'all' : 'app:' . $appId;
    $hit = false;
    $cached = atasoft_api_cache_get('sse-count', $cacheKey, $hit);
    if ($hit && is_int($cached)) {
        return max(0, $cached);
    }
    try {
        $pdo = atasoft_api_db();
        $cutoff = time() - 60;
        $started = microtime(true);
        if ($appId !== null) {
            $stmt = $pdo->prepare('SELECT COUNT(*) FROM api_sse_sessions WHERE last_beat_at >= ? AND app_id = ?');
            $stmt->execute([$cutoff, $appId]);
        } else {
            $stmt = $pdo->prepare('SELECT COUNT(*) FROM api_sse_sessions WHERE last_beat_at >= ?');
            $stmt->execute([$cutoff]);
        }
        $count = (int) $stmt->fetchColumn();
        if (function_exists('atasoft_api_perf_add')) {
            atasoft_api_perf_add('db_read_ms', (microtime(true) - $started) * 1000);
        }
        atasoft_api_cache_set('sse-count', $cacheKey, $count, 2);
        return $count;
    } catch (Throwable $e) {
        return 0;
    }
}

/** Keep the short-lived pressure counter in step with a new stream. */
function atasoft_api_sse_count_adjust(int $appId, int $delta): void
{
    $allHit = false;
    $all = atasoft_api_cache_get('sse-count', 'all', $allHit);
    if ($allHit && is_int($all)) {
        atasoft_api_cache_set('sse-count', 'all', max(0, $all + $delta), 2);
    }
    $key = 'app:' . $appId;
    $appHit = false;
    $app = atasoft_api_cache_get('sse-count', $key, $appHit);
    if ($appHit && is_int($app)) {
        atasoft_api_cache_set('sse-count', $key, max(0, $app + $delta), 2);
    }
}

/**
 * Fixed-window counter used for per-website intervals, the global ceiling and
 * registration throttling.
 *
 * @return array{allowed:bool,count:int,window_start:int,retry_after:int}
 */
function atasoft_api_rate_bucket(string $bucket, int $windowStart, int $limit): array
{
    $limit = max(1, $limit);
    $shortBucket = substr($bucket, 0, 120);
    $cachedCount = atasoft_api_cache_increment('rate', $shortBucket . ':' . $windowStart, 120);
    if ($cachedCount !== null) {
        return [
            'allowed' => $cachedCount <= $limit,
            'count' => $cachedCount,
            'window_start' => $windowStart,
            'retry_after' => max(1, 60),
        ];
    }
    try {
        $pdo = atasoft_api_db();
        $stmt = $pdo->prepare('INSERT INTO api_rate_limits (bucket, window_start, count)
            VALUES (?, ?, 1)
            ON CONFLICT(bucket) DO UPDATE SET
                count = CASE WHEN window_start = excluded.window_start THEN count + 1 ELSE 1 END,
                window_start = excluded.window_start');
        $stmt->execute([$shortBucket, $windowStart]);
        $stmt = $pdo->prepare('SELECT count, window_start FROM api_rate_limits WHERE bucket = ?');
        $stmt->execute([$shortBucket]);
        $row = $stmt->fetch();
        $count = (int) ($row['count'] ?? 1);
        $start = (int) ($row['window_start'] ?? $windowStart);
        return [
            'allowed' => $count <= $limit,
            'count' => $count,
            'window_start' => $start,
            'retry_after' => max(1, 60),
        ];
    } catch (Throwable $e) {
        // Fail closed: without the counter the limit cannot be enforced.
        return ['allowed' => false, 'count' => $limit + 1, 'window_start' => $windowStart, 'retry_after' => 5];
    }
}

function atasoft_api_prune(bool $force = false): void
{
    $stamp = atasoft_api_path('storage') . DIRECTORY_SEPARATOR . 'usage-prune.stamp';
    $last = is_file($stamp) ? (int) @file_get_contents($stamp) : 0;
    if (!$force && time() - $last < 3600) {
        return;
    }
    @file_put_contents($stamp, (string) time(), LOCK_EX);
    $config = atasoft_api_config();
    $now = time();
    try {
        $pdo = atasoft_api_db();
        $pdo->prepare('DELETE FROM api_request_log WHERE ts < ?')
            ->execute([$now - ((int) $config['retention']['request_log_days'] * 86400)]);
        $pdo->prepare('DELETE FROM api_usage_minute WHERE minute_ts < ?')
            ->execute([$now - ((int) $config['retention']['usage_days'] * 86400)]);
        $pdo->prepare('DELETE FROM api_audit WHERE ts < ?')
            ->execute([$now - ((int) $config['retention']['audit_days'] * 86400)]);
        $pdo->prepare('DELETE FROM api_rate_limits WHERE window_start < ?')
            ->execute([$now - 172800]);
        $pdo->prepare('DELETE FROM api_sse_sessions WHERE last_beat_at < ?')
            ->execute([$now - 120]);
        $pdo->prepare("DELETE FROM api_temp_access
            WHERE status IN ('revoked', 'expired') AND updated_at < ?")
            ->execute([$now - ((int) $config['retention']['audit_days'] * 86400)]);
        // Keep at most 500 history rows per application even inside the window.
        $apps = $pdo->query('SELECT id FROM api_apps')->fetchAll(PDO::FETCH_COLUMN);
        $trim = $pdo->prepare('DELETE FROM api_request_log WHERE id IN (
            SELECT id FROM api_request_log WHERE app_id = ? ORDER BY id DESC LIMIT -1 OFFSET 500
        )');
        foreach ((array) $apps as $appId) {
            $trim->execute([(int) $appId]);
        }
        if (function_exists('atasoft_api_temp_access_sweep')) {
            atasoft_api_temp_access_sweep();
        }
    } catch (Throwable $e) {
        atasoft_api_log('usage', 'prune_failed', ['error' => $e->getMessage()]);
    }
}

/**
 * Everything /api/my-apps shows for one application, computed from aggregates.
 *
 * @return array<string, mixed>
 */
function atasoft_api_usage_stats(int $appId, int $userId): array
{
    $empty = [
        'today' => 0, 'month' => 0, 'total' => 0,
        'success' => 0, 'failed' => 0, 'rate_limited' => 0, 'sse' => 0,
        'avg_per_minute' => 0.0, 'last_request_at' => 0,
        'endpoints' => [], 'chart' => [], 'errors' => [],
    ];
    atasoft_api_usage_flush(true);
    $app = atasoft_api_app_for_user($appId, $userId);
    if ($app === null) {
        return $empty;
    }

    $dayStart = (int) gmmktime(0, 0, 0, (int) gmdate('n'), (int) gmdate('j'), (int) gmdate('Y'));
    $monthStart = (int) gmmktime(0, 0, 0, (int) gmdate('n'), 1, (int) gmdate('Y'));

    try {
        $pdo = atasoft_api_db();
        $sum = static function (int $from) use ($pdo, $appId): array {
            $stmt = $pdo->prepare('SELECT
                COALESCE(SUM(requests), 0) AS requests,
                COALESCE(SUM(success), 0) AS success,
                COALESCE(SUM(failed), 0) AS failed,
                COALESCE(SUM(rate_limited), 0) AS rate_limited,
                COALESCE(SUM(sse_connections), 0) AS sse,
                COALESCE(SUM(duration_ms), 0) AS duration_ms
                FROM api_usage_minute WHERE app_id = ? AND minute_ts >= ?');
            $stmt->execute([$appId, $from]);
            return (array) ($stmt->fetch() ?: []);
        };
        $today = $sum($dayStart);
        $month = $sum($monthStart);

        $stmt = $pdo->prepare('SELECT endpoint,
            SUM(requests) AS requests, SUM(sse_connections) AS sse, SUM(failed) AS failed
            FROM api_usage_minute WHERE app_id = ? AND minute_ts >= ?
            GROUP BY endpoint ORDER BY requests DESC LIMIT 40');
        $stmt->execute([$appId, $dayStart]);
        $endpoints = [];
        foreach ((array) $stmt->fetchAll() as $row) {
            $endpoints[] = [
                'endpoint' => (string) ($row['endpoint'] ?? ''),
                'requests' => (int) ($row['requests'] ?? 0),
                'sse' => (int) ($row['sse'] ?? 0),
                'failed' => (int) ($row['failed'] ?? 0),
            ];
        }

        $stmt = $pdo->prepare('SELECT minute_ts, SUM(requests) AS requests
            FROM api_usage_minute WHERE app_id = ? AND minute_ts >= ?
            GROUP BY minute_ts ORDER BY minute_ts');
        $stmt->execute([$appId, $dayStart]);
        $buckets = array_fill(0, 24, 0);
        foreach ((array) $stmt->fetchAll() as $row) {
            $hour = intdiv(max(0, (int) $row['minute_ts'] - $dayStart), 3600);
            if ($hour >= 0 && $hour < 24) {
                $buckets[$hour] += (int) ($row['requests'] ?? 0);
            }
        }
        $chart = [];
        for ($hour = 0; $hour < 24; $hour++) {
            $chart[] = ['hour' => $hour, 'label' => str_pad((string) $hour, 2, '0', STR_PAD_LEFT) . ':00', 'requests' => $buckets[$hour]];
        }

        $stmt = $pdo->prepare('SELECT ts, endpoint, method, status, duration_ms, kind
            FROM api_request_log WHERE app_id = ? AND status >= 400
            ORDER BY id DESC LIMIT 5');
        $stmt->execute([$appId]);
        $errors = [];
        foreach ((array) $stmt->fetchAll() as $row) {
            $errors[] = [
                'ts' => (int) ($row['ts'] ?? 0),
                'endpoint' => (string) ($row['endpoint'] ?? ''),
                'status' => (int) ($row['status'] ?? 0),
                'duration_ms' => (int) ($row['duration_ms'] ?? 0),
            ];
        }

        $todayRequests = (int) ($today['requests'] ?? 0);
        $elapsedMinutes = max(1.0, (time() - $dayStart) / 60.0);
        return [
            'today' => $todayRequests,
            'month' => (int) ($month['requests'] ?? 0),
            'total' => (int) ($app['total_requests'] ?? 0),
            'success' => (int) ($app['total_success'] ?? 0),
            'failed' => (int) ($app['total_failed'] ?? 0),
            'rate_limited' => (int) ($app['total_rate_limited'] ?? 0),
            'sse' => (int) ($app['total_sse'] ?? 0),
            'avg_per_minute' => round($todayRequests / $elapsedMinutes, 2),
            'last_request_at' => (int) ($app['last_request_at'] ?? 0),
            'endpoints' => $endpoints,
            'chart' => $chart,
            'errors' => $errors,
        ];
    } catch (Throwable $e) {
        atasoft_api_log('usage', 'stats_failed', ['app_id' => $appId, 'error' => $e->getMessage()]);
        return $empty;
    }
}

/** @return array{items:list<array<string,mixed>>,page:int,pages:int,total:int} */
function atasoft_api_recent_requests(int $appId, int $page = 1, int $perPage = 12): array
{
    $page = max(1, min(1000, $page));
    $perPage = max(1, min(50, $perPage));
    atasoft_api_usage_flush(true);
    try {
        $pdo = atasoft_api_db();
        $stmt = $pdo->prepare('SELECT COUNT(*) FROM api_request_log WHERE app_id = ?');
        $stmt->execute([$appId]);
        $total = (int) $stmt->fetchColumn();
        $pages = max(1, (int) ceil($total / $perPage));
        if ($page > $pages) {
            $page = $pages;
        }
        $stmt = $pdo->prepare('SELECT ts, endpoint, method, status, duration_ms, kind
            FROM api_request_log WHERE app_id = ?
            ORDER BY id DESC LIMIT ? OFFSET ?');
        $stmt->bindValue(1, $appId, PDO::PARAM_INT);
        $stmt->bindValue(2, $perPage, PDO::PARAM_INT);
        $stmt->bindValue(3, ($page - 1) * $perPage, PDO::PARAM_INT);
        $stmt->execute();
        $items = [];
        foreach ((array) $stmt->fetchAll() as $row) {
            $items[] = [
                'ts' => (int) ($row['ts'] ?? 0),
                'endpoint' => (string) ($row['endpoint'] ?? ''),
                'method' => (string) ($row['method'] ?? 'GET'),
                'status' => (int) ($row['status'] ?? 0),
                'duration_ms' => (int) ($row['duration_ms'] ?? 0),
                'kind' => (string) ($row['kind'] ?? 'http'),
            ];
        }
        return ['items' => $items, 'page' => $page, 'pages' => $pages, 'total' => $total];
    } catch (Throwable $e) {
        return ['items' => [], 'page' => 1, 'pages' => 1, 'total' => 0];
    }
}
