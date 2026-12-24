<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - "Most Tracked Aircraft" presence (v6.1.8).
 *
 * The radar posts one heartbeat per callsign the signed-in account is watching
 * (the aircraft it has selected, plus anything pinned in the Most Tracked
 * panel). A heartbeat is a row in watch_presence keyed by (user_id, callsign)
 * with the time it was last seen, so the count is "distinct accounts watching
 * this callsign in the last 90 seconds" - no history, no profiling, and a
 * closed tab stops counting on its own.
 *
 * POST  {callsign:"QFA2376"}  heartbeat (X-ATASOFT-CSRF required)
 * GET                         current ranking, for every radar client
 */

require_once __DIR__ . '/inc/auth/api-guard.php';

const ATASOFT_WATCH_TTL_SECONDS = 90;
const ATASOFT_WATCH_MAX_ROWS = 12;
const ATASOFT_WATCH_CALLSIGN = '/^[A-Z0-9][A-Z0-9 _-]{1,15}$/';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');

$auth = atasoft_auth_require_api();
$user = $auth['user'];
$userId = (int) $user['id'];

/** @return array<int, array{callsign:string,viewers:int}> */
function atasoft_watch_ranking(): array
{
    try {
        $pdo = atasoft_auth_db();
        $stmt = $pdo->prepare('SELECT callsign, COUNT(DISTINCT user_id) AS viewers
            FROM watch_presence
            WHERE seen_at >= ?
            GROUP BY callsign
            ORDER BY viewers DESC, callsign ASC
            LIMIT ' . ATASOFT_WATCH_MAX_ROWS);
        $stmt->execute([time() - ATASOFT_WATCH_TTL_SECONDS]);
        $rows = [];
        foreach ($stmt->fetchAll() ?: [] as $row) {
            $rows[] = [
                'callsign' => (string) $row['callsign'],
                'viewers' => (int) $row['viewers'],
            ];
        }
        return $rows;
    } catch (Throwable $e) {
        return [];
    }
}

function atasoft_watch_total(): int
{
    try {
        $stmt = atasoft_auth_db()->prepare('SELECT COUNT(DISTINCT user_id) FROM watch_presence WHERE seen_at >= ?');
        $stmt->execute([time() - ATASOFT_WATCH_TTL_SECONDS]);
        return (int) $stmt->fetchColumn();
    } catch (Throwable $e) {
        return 0;
    }
}

if (atasoft_auth_require_method_get_or_post() === 'POST') {
    atasoft_auth_require_csrf($auth);
    if (!atasoft_auth_rate_limit('watch:' . $userId, 120, 60)) {
        atasoft_auth_json_error('rate_limited', 'Too many tracking heartbeats. Wait a minute.', 429, ['retry_after' => 60]);
    }

    $raw = (string) file_get_contents('php://input', false, null, 0, 262145);
    if (strlen($raw) > 262144) {
        atasoft_auth_json_error('payload_too_large', 'Request body is too large.', 413);
    }
    $payload = $raw !== '' ? json_decode($raw, true) : null;
    if (!is_array($payload)) {
        $payload = $_POST;
    }
    $callsignRaw = $payload['callsign'] ?? '';
    if (!is_string($callsignRaw)) {
        atasoft_auth_json_error('invalid_callsign', 'That is not a callsign the radar can track.', 422);
    }
    $callsign = strtoupper(trim($callsignRaw));
    $clearRaw = $payload['clear'] ?? null;
    $cleared = (is_string($clearRaw) || is_int($clearRaw) || is_float($clearRaw) || is_bool($clearRaw)) && (string) $clearRaw !== '';

    try {
        $pdo = atasoft_auth_db();
        // One account watches a small set of callsigns; the last heartbeat
        // replaces the previous set so a stale selection cannot linger.
        if ($cleared || $callsign === '') {
            $pdo->prepare('DELETE FROM watch_presence WHERE user_id = ?')->execute([$userId]);
        } elseif (preg_match(ATASOFT_WATCH_CALLSIGN, $callsign) === 1) {
            $stmt = $pdo->prepare('INSERT INTO watch_presence (user_id, callsign, seen_at) VALUES (?, ?, ?)
                ON CONFLICT(user_id, callsign) DO UPDATE SET seen_at = excluded.seen_at');
            $stmt->execute([$userId, $callsign, time()]);
            // Drop this account's other rows that were not re-posted in the
            // same selection window; the radar posts its full pinned set.
            if (!empty($payload['replace']) && !is_array($payload['replace'])) {
                $pdo->prepare('DELETE FROM watch_presence WHERE user_id = ? AND callsign <> ? AND seen_at < ?')
                    ->execute([$userId, $callsign, time() - 15]);
            }
        } else {
            atasoft_auth_json_error('invalid_callsign', 'That is not a callsign the radar can track.', 422);
        }
        // Opportunistic cleanup: a row older than an hour is certainly dead.
        if (random_int(1, 20) === 1) {
            $pdo->prepare('DELETE FROM watch_presence WHERE seen_at < ?')->execute([time() - 3600]);
        }
    } catch (Throwable $e) {
        atasoft_auth_json_error('store_failed', 'The viewer count could not be saved.', 500);
    }

    atasoft_auth_json([
        'ok' => true,
        'ranking' => atasoft_watch_ranking(),
        'watching' => atasoft_watch_total(),
        'callsign' => $callsign,
        'server_time' => time(),
    ]);
}

atasoft_auth_json([
    'ok' => true,
    'ranking' => atasoft_watch_ranking(),
    'watching' => atasoft_watch_total(),
    'ttl' => ATASOFT_WATCH_TTL_SECONDS,
    'server_time' => time(),
]);
