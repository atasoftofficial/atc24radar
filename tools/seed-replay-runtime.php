<?php
declare(strict_types=1);

/**
 * Seeds the local development database for the native replay runtime test:
 * a verified QA account, one live session, a 6-sample flight and its automatic
 * runway record. Prints one JSON line with origin, session token and window.
 *
 *   php tools/seed-replay-runtime.php
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

$root = dirname(__DIR__);
// Follow the live consent revision and the crypto profile instead of
// hardcoding them, so a consent bump does not break this QA seed.
require_once $root . '/inc/crypto.php';
$consent = '2026-12-10';
$versionSrc = @file_get_contents($root . '/inc/version.php');
if (is_string($versionSrc) && preg_match("/ATASOFT_CONSENT_VERSION',\s*'([^']+)'/", $versionSrc, $m)) {
    $consent = $m[1];
}
$tokenHash = static function (string $raw): string {
    return function_exists('atasoft_crypto_hash_hex') ? atasoft_crypto_hash_hex($raw) : hash('sha256', $raw);
};
$dbPath = getenv('ATASOFT_DB_PATH') ?: ($root . '/storage/atc24radar.sqlite');
$pdo = new PDO('sqlite:' . $dbPath, null, null, [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
]);
$pdo->exec('PRAGMA busy_timeout = 4000');
$now = time();
$callsign = 'QAR101';

$pdo->beginTransaction();
$find = $pdo->prepare('SELECT id FROM users WHERE discord_id = ? LIMIT 1');
$find->execute(['qa-runtime-1']);
$userId = (int) ($find->fetchColumn() ?: 0);
if ($userId === 0) {
    $insert = $pdo->prepare('INSERT INTO users
        (discord_id, username, global_name, discriminator, email, email_verified, email_confirmed_at,
         roblox_id, roblox_name, roblox_display_name, verification_state, tos_version, tos_accepted_at,
         created_at, updated_at, last_login_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    $insert->execute(['qa-runtime-1', 'qa_runtime', 'QA Runtime', '0', 'qa@example.invalid', 1, $now,
        '900000001', 'QARuntime', 'QA Runtime', 'verified', $consent, $now,
        $now, $now, $now]);
    $userId = (int) $pdo->lastInsertId();
}
// Keep the QA account verified and on the current consent revision.
$pdo->prepare('UPDATE users SET verification_state = ?, roblox_id = ?, email = ?, email_confirmed_at = ?,
    tos_version = ?, tos_accepted_at = ?, updated_at = ? WHERE id = ?')
    ->execute(['verified', '900000001', 'qa@example.invalid', $now, $consent, $now, $now, $userId]);

// One fresh session for this run (keeps the table small and the token new).
$pdo->prepare('DELETE FROM sessions WHERE user_id = ?')->execute([$userId]);
$token = bin2hex(random_bytes(32));
$csrf = bin2hex(random_bytes(32));
$pdo->prepare('INSERT INTO sessions
    (token_hash, user_id, csrf, created_at, expires_at, last_seen_at, ip_hash, ua_hash)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    ->execute([$tokenHash($token), $userId, $csrf, $now, $now + 3600, $now, 'qa-runtime', 'qa-runtime']);

// Flight samples inside the current UTC hour so a 24 h window from now includes them.
$hourStart = intdiv($now, 3600) * 3600;
$start = max($hourStart + 1, $now - 90);
$end = max($start + 6, $now - 2);
$samples = 6;
$step = max(1, (int) floor(($end - $start) / max(1, $samples - 1)));
$end = $start + $step * ($samples - 1);

$pdo->prepare('DELETE FROM flight_tracks WHERE callsign = ?')->execute([$callsign]);
$pdo->prepare('DELETE FROM replay_runway_records WHERE callsign = ?')->execute([$callsign]);
$pdo->prepare('DELETE FROM replay_edits WHERE callsign = ?')->execute([$callsign]);

$ins = $pdo->prepare('INSERT INTO flight_tracks
    (callsign, x, y, altitude, groundspeed, heading, aircraft, player, dep, arr, ground, fpl, fpl_callsign,
     status, wind, emergency, route, rules, level, speed, fpm, ts)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
for ($i = 0; $i < $samples; $i++) {
    $ts = $start + $i * $step;
    $ground = ($i === 0) ? 1 : 0;
    $alt = $ground ? 0 : (200 + $i * 350);
    $ins->execute([$callsign, 1000 + $i * 25, 2000 + $i * 15, $alt, $ground ? 12 : 220, 67, 'A320',
        'QA Runtime', 'IRFD', 'ITKO', $ground, 1, $callsign, 'enroute', '270/10', 0, 'DCT', 'IFR',
        'FL120', 220, 0, $ts]);
}
$pdo->prepare('INSERT INTO replay_runway_records
    (callsign, dep_airport, dep_runway, arr_airport, arr_runway, takeoff_ts, landing_ts, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    ->execute([$callsign, 'IRFD', '7L', 'IRFD', '25R', $start + $step, $start + $step * 4, $now, $now]);
$pdo->commit();

$origin = getenv('ATASOFT_QA_ORIGIN') ?: 'http://127.0.0.1:8126';
echo json_encode([
    'ok' => true,
    'origin' => $origin,
    'token' => $token,
    'callsign' => $callsign,
    'date' => gmdate('Y-m-d', $now),
    'hour' => gmdate('H', $now),
    'from' => $start,
    'to' => $end,
    'samples' => $samples,
], JSON_UNESCAPED_SLASHES), "\n";
