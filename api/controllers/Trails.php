<?php
declare(strict_types=1);

/**
 * Bounded trail history for the desktop app and other API clients.
 *
 * The live `/api/acft-data` payload carries the short `cache/trails.json`
 * store that data.php fills. That store is written only while a web radar is
 * polling. The Windows app reads the API, so a desktop-only session used to
 * leave the store empty. This controller reads the same `flight_tracks` rows
 * the replay archive keeps, which are now also written from the prepared API
 * snapshot. It answers only the callsigns a client asks for, inside the last
 * 24 hours, with a hard per-callsign limit.
 */

const ATASOFT_TRAILS_MAX_AGE = 86400;          // the desktop asks for the last 24 h
const ATASOFT_TRAILS_MAX_CALLSIGNS = 24;
const ATASOFT_TRAILS_DEFAULT_LIMIT = 600;      // roughly 10 minutes at 1 Hz
const ATASOFT_TRAILS_MAX_LIMIT = 3000;         // the same ceiling as the live store
const ATASOFT_TRAILS_SESSION_GAP = 900;        // a callsign reused after 15 min is a new flight

/**
 * @param mixed $raw
 * @return list<string>
 */
function atasoft_trails_callsigns($raw): array
{
    if (!is_string($raw) || trim($raw) === '') {
        return [];
    }
    $out = [];
    foreach (explode(',', $raw) as $value) {
        $callsign = trim($value);
        if ($callsign === '') {
            continue;
        }
        // flight_tracks stores up to 32 characters (the replay writer caps it
        // there); the old 16 character filter dropped long callsigns.
        if (preg_match('/^[A-Za-z0-9][A-Za-z0-9 _-]{0,31}$/', $callsign) !== 1) {
            continue;
        }
        if (!in_array($callsign, $out, true)) {
            $out[] = $callsign;
        }
        if (count($out) >= ATASOFT_TRAILS_MAX_CALLSIGNS) {
            break;
        }
    }
    return $out;
}

/**
 * @param array<string, mixed> $query
 * @return array<string, mixed>
 */
function atasoft_trails_payload(array $query): array
{
    $now = time();
    $callsigns = atasoft_trails_callsigns($query['callsigns'] ?? null);
    $selected = trim((string) ($query['selected'] ?? ''));
    if ($selected !== ''
        && preg_match('/^[A-Za-z0-9][A-Za-z0-9 _-]{0,31}$/', $selected) !== 1) {
        $selected = '';
    }
    if ($selected !== '' && !in_array($selected, $callsigns, true)) {
        $callsigns[] = $selected;
    }
    if ($callsigns === []) {
        throw new AtasoftApiClientException(
            'INVALID_CALLSIGNS',
            'Send one or more callsigns, separated by commas.',
            400
        );
    }

    $to = isset($query['to']) && is_numeric($query['to']) ? (int) $query['to'] : $now;
    $to = max(1, min($now, $to));
    $from = isset($query['from']) && is_numeric($query['from']) ? (int) $query['from'] : $to - ATASOFT_TRAILS_MAX_AGE;
    $from = max($from, $to - ATASOFT_TRAILS_MAX_AGE);
    if ($from >= $to) {
        throw new AtasoftApiClientException(
            'INVALID_RANGE',
            'The trail window must be inside the last 24 hours.',
            400
        );
    }

    $limit = isset($query['limit']) && is_numeric($query['limit'])
        ? (int) $query['limit'] : ATASOFT_TRAILS_DEFAULT_LIMIT;
    $limit = max(60, min(ATASOFT_TRAILS_MAX_LIMIT, $limit));
    $selectedLimit = isset($query['selected_limit']) && is_numeric($query['selected_limit'])
        ? (int) $query['selected_limit'] : ATASOFT_TRAILS_MAX_LIMIT;
    $selectedLimit = max($limit, min(ATASOFT_TRAILS_MAX_LIMIT, $selectedLimit));

    $pdo = atasoft_auth_db();
    $trails = [];
    foreach ($callsigns as $callsign) {
        $perCallsign = $callsign === $selected ? $selectedLimit : $limit;
        $stmt = $pdo->prepare(
            'SELECT x, y, altitude, ground, ts FROM flight_tracks
             WHERE callsign = ? AND ts >= ? AND ts <= ?
             ORDER BY ts DESC LIMIT ' . $perCallsign
        );
        $stmt->execute([$callsign, $from, $to]);
        $rows = $stmt->fetchAll(PDO::FETCH_ASSOC) ?: [];
        // Read newest first, then stop at the first long gap. A callsign can
        // be reused after a landing; a new flight must not be joined to the
        // previous one by a straight line across the map.
        $kept = [];
        $previous = null;
        foreach ($rows as $row) {
            $ts = (int) ($row['ts'] ?? 0);
            if ($previous !== null && $previous - $ts > ATASOFT_TRAILS_SESSION_GAP) {
                break;
            }
            $kept[] = $row;
            $previous = $ts;
        }
        $kept = array_reverse($kept);
        $points = [];
        foreach ($kept as $row) {
            $points[] = [
                (float) ($row['x'] ?? 0),
                (float) ($row['y'] ?? 0),
                (int) ($row['altitude'] ?? 0),
                (int) ($row['ground'] ?? 0),
                (int) ($row['ts'] ?? 0),
            ];
        }
        $trails[$callsign] = $points;
    }

    return [
        'ok' => true,
        'from' => $from,
        'to' => $to,
        'limit' => $limit,
        'selected' => $selected,
        'selected_limit' => $selectedLimit,
        'server_time' => time(),
        // Force a JSON object even when every callsign happens to be numeric;
        // a PHP list-like array would encode as [] and the desktop parser would
        // reject the frame.
        'trails' => (object) $trails,
    ];
}

/**
 * Record the live API/SSE snapshot into flight_tracks.
 *
 * Called only when the prepared aircraft payload was just built from a fresh
 * upstream copy. `insert or ignore` and the unique (callsign, ts) index make a
 * second writer for the same second harmless; the shared stamp in
 * inc/replay-store.php also prevents duplicate work.
 *
 * @param array<string, array<string, mixed>> $data
 */
function atasoft_trails_record_snapshot(array $data): int
{
    if ($data === [] || !function_exists('atasoft_replay_store_tracks')) {
        return 0;
    }
    $config = atasoft_api_config();
    $cacheFile = (string) ($config['upstream']['aircraft']['cache'] ?? '');
    if ($cacheFile === '') {
        return 0;
    }
    clearstatcache(true, $cacheFile);
    if (!is_file($cacheFile)) {
        return 0;
    }
    $fetchedAt = (int) @filemtime($cacheFile);
    // A failed refresh keeps the old file. Do not stamp its old positions with
    // the current second: that would draw a false straight line through the
    // outage. A copy older than this window is simply not recorded.
    if ($fetchedAt <= 0 || time() - $fetchedAt > 10) {
        return 0;
    }
    try {
        $pdo = atasoft_auth_db();
        $stored = atasoft_replay_store_tracks($pdo, $data, min(time(), $fetchedAt));
        // Keep the archive inside the same retention window data.php applies.
        // The prune helper has its own five-minute stamp and returns at once
        // on the other seconds, so an API-only session cannot grow forever.
        if ($stored > 0 && function_exists('atasoft_replay_prune_tracks')) {
            atasoft_replay_prune_tracks($pdo, false, 1);
        }
        return $stored;
    } catch (Throwable $e) {
        if (function_exists('atasoft_api_log')) {
            atasoft_api_log('trails', 'record_failed', ['error' => $e->getMessage()]);
        }
        return 0;
    }
}
