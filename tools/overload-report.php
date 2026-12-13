<?php
declare(strict_types=1);

/**
 * ATASOFT overload report (CLI only, read-only).
 *
 * Prints the measurements the overload work is based on, from the same SQLite
 * store the site uses:
 *   - flight_tracks size, row rate and distinct seconds;
 *   - API endpoint request counts and average duration for the last 7 days;
 *   - the slowest endpoints and slowest individual requests;
 *   - the query plans of the replay and retention statements.
 *
 * The API usage tables are populated when the public API is actually used. A
 * local store with no API traffic prints zero; that is not an error.
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

$path = getenv('ATASOFT_DB_PATH');
if ($path === false || $path === '') {
    $path = dirname(__DIR__) . '/storage/atc24radar.sqlite';
}
if (!is_file($path)) {
    fwrite(STDERR, "No database at {$path}\n");
    exit(1);
}

require_once dirname(__DIR__) . '/inc/replay-store.php';

$pdo = new PDO('sqlite:' . $path, null, null, [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    PDO::ATTR_TIMEOUT => 5,
]);

$size = (int) (filesize($path) ?: 0);
echo "ATASOFT overload report - " . gmdate('Y-m-d H:i:s') . " UTC\n";
echo 'database: ' . $path . ' (' . number_format($size / 1048576, 1) . " MB)\n\n";

$stats = atasoft_replay_track_stats($pdo);
$perSecond = $stats['distinct_seconds'] > 0 ? $stats['rows'] / $stats['distinct_seconds'] : 0.0;
echo "flight_tracks\n";
echo '  rows:            ' . number_format($stats['rows']) . "\n";
echo '  distinct seconds:' . number_format($stats['distinct_seconds']) . "\n";
echo '  callsigns:       ' . number_format($stats['callsigns']) . "\n";
echo '  avg rows/second: ' . number_format($perSecond, 1) . "\n";
if ($stats['oldest_ts'] > 0) {
    echo '  oldest:          ' . gmdate('Y-m-d H:i:s', $stats['oldest_ts']) . " UTC\n";
    echo '  newest:          ' . gmdate('Y-m-d H:i:s', $stats['newest_ts']) . " UTC\n";
}
echo '  policy:          ' . (ATASOFT_REPLAY_FULL_RESOLUTION_SECONDS / 3600) . ' h full, then 1/'
    . ATASOFT_REPLAY_THIN_FACTOR . ' until ' . (ATASOFT_REPLAY_RETENTION_SECONDS / 86400) . " d\n\n";

$since = time() - 7 * 86400;
try {
    $stmt = $pdo->prepare('SELECT endpoint,
            SUM(requests) AS requests,
            SUM(rate_limited) AS rate_limited,
            SUM(sse_connections) AS sse,
            SUM(duration_ms) AS duration_ms
        FROM api_usage_minute
        WHERE minute_ts >= ?
        GROUP BY endpoint
        ORDER BY requests DESC
        LIMIT 15');
    $stmt->execute([$since]);
    $rows = $stmt->fetchAll();
    echo "API endpoints, last 7 days (requests / 429 / SSE / avg ms)\n";
    if ($rows === []) {
        echo "  (no API usage rows in this store)\n";
    }
    foreach ($rows as $row) {
        $requests = max(1, (int) $row['requests']);
        printf(
            "  %-26s %8d  %6d  %5d  %7.1f\n",
            substr((string) $row['endpoint'], 0, 26),
            (int) $row['requests'],
            (int) $row['rate_limited'],
            (int) $row['sse'],
            (int) $row['duration_ms'] / $requests
        );
    }

    $stmt = $pdo->prepare('SELECT endpoint,
            SUM(requests) AS requests,
            SUM(duration_ms) AS duration_ms
        FROM api_usage_minute
        WHERE minute_ts >= ?
        GROUP BY endpoint
        HAVING SUM(requests) > 0
        ORDER BY (SUM(duration_ms) * 1.0 / SUM(requests)) DESC
        LIMIT 10');
    $stmt->execute([$since]);
    $slow = $stmt->fetchAll();
    echo "\nSlowest API endpoints by average duration\n";
    if ($slow === []) {
        echo "  (no API usage rows in this store)\n";
    }
    foreach ($slow as $row) {
        printf(
            "  %-26s %8.1f ms  (%d requests)\n",
            substr((string) $row['endpoint'], 0, 26),
            (int) $row['duration_ms'] / max(1, (int) $row['requests']),
            (int) $row['requests']
        );
    }
} catch (Throwable $e) {
    echo "API usage: " . $e->getMessage() . "\n";
}

echo "\nQuery plans\n";
$plans = [
    'replay window timestamps' => 'SELECT DISTINCT ts FROM flight_tracks WHERE ts >= 0 AND ts <= 9999999999 ORDER BY ts ASC',
    'replay aircraft range' => 'SELECT callsign, x, y FROM flight_tracks WHERE ts BETWEEN 0 AND 9999999999 ORDER BY ts ASC, callsign ASC LIMIT 60000',
    'retention delete' => 'SELECT id FROM flight_tracks WHERE ts < 0 ORDER BY ts ASC LIMIT 5000',
    'thinning delete' => 'SELECT id FROM flight_tracks WHERE ts >= 0 AND ts < 9999999999 AND (ts % 10) <> 0 ORDER BY ts ASC LIMIT 5000',
    'archive search bound' => "SELECT DISTINCT callsign FROM flight_tracks WHERE ts >= 0 AND callsign LIKE '%QFA%' ORDER BY callsign ASC LIMIT 8",
];
foreach ($plans as $label => $sql) {
    echo '  ' . $label . ":\n";
    try {
        foreach ($pdo->query('EXPLAIN QUERY PLAN ' . $sql) as $row) {
            echo '    ' . ($row['detail'] ?? '') . "\n";
        }
    } catch (Throwable $e) {
        echo '    error: ' . $e->getMessage() . "\n";
    }
}
