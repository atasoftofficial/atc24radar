<?php
declare(strict_types=1);

/**
 * Seeds an isolated SQLite database + controllers roster for tools/tunnel-e2e.mjs.
 *
 * Two real accounts get a real session (cookie + CSRF) and a real held ATC
 * position through the controllers cache override:
 *   - web_user   (roblox_name WebCtl)      holds IRFD_TWR  -> posts via /api-chat.php
 *   - cpp_user   (roblox_name DesktopCtl)  holds IRFD_GND  -> posts via /api-tunnel.php
 * The PHP server started by tunnel-e2e.mjs points ATASOFT_DB_PATH and
 * ATASOFT_CONTROLLERS_FILE at these files, so nothing touches the dev database.
 */

$root = dirname(__DIR__);
$dbPath = $root . '/storage/tunnel-e2e.sqlite';
$controllersPath = $root . '/storage/tunnel-e2e-controllers.json';
foreach ([$dbPath, $dbPath . '-wal', $dbPath . '-shm', $dbPath . '-journal'] as $file) {
    if (is_file($file)) {
        @unlink($file);
    }
}

$port = (int) (getenv('TUNNEL_E2E_PORT') ?: 8139);
putenv('ATASOFT_ENV=test');
putenv('ATASOFT_DB_PATH=' . $dbPath);
putenv('ATASOFT_CONTROLLERS_FILE=' . $controllersPath);
putenv('ATASOFT_API_PUBLIC_ORIGIN=http://127.0.0.1:' . $port);
require $root . '/inc/auth/bootstrap.php';

// Roster: both seats are on IRFD so the local scope (same airport group) works.
$roster = [
    ['holder' => 'WebCtl', 'airport' => 'IRFD', 'position' => 'TWR', 'state' => 'active', 'queue' => []],
    ['holder' => 'DesktopCtl', 'airport' => 'IRFD', 'position' => 'GND', 'state' => 'active', 'queue' => []],
];
file_put_contents($controllersPath, json_encode($roster, JSON_UNESCAPED_SLASHES));

$pdo = atasoft_auth_db();
$pdo->exec('DELETE FROM chat_messages');
$pdo->exec('DELETE FROM sessions');
$pdo->exec('DELETE FROM users');

$makeUser = static function (string $discordId, string $username, string $globalName, string $robloxId, string $robloxName) use ($pdo): int {
    $now = time();
    $stmt = $pdo->prepare('INSERT INTO users
        (discord_id, username, global_name, email, email_verified, email_confirmed_at, roblox_id, roblox_name,
         roblox_display_name, roblox_verified_at, verification_state, tos_version, tos_accepted_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    $stmt->execute([
        $discordId, $username, $globalName, $username . '@tunnel-e2e.test', $now,
        $robloxId, $robloxName, $robloxName, $now, 'verified',
        atasoft_auth_consent_version(), $now, $now, $now,
    ]);
    return (int) $pdo->lastInsertId();
};

$webId = $makeUser('900000000000000001', 'tunnel_web', 'Tunnel Web Client', '700000000000000001', 'WebCtl');
$cppId = $makeUser('900000000000000002', 'tunnel_cpp', 'Tunnel C++ Client', '700000000000000002', 'DesktopCtl');

$webSession = atasoft_auth_session_create($webId);
$cppSession = atasoft_auth_session_create($cppId);
$config = atasoft_auth_config();
$cookieName = (string) $config['cookie_name'];

echo json_encode([
    'ok' => true,
    'db' => $dbPath,
    'controllers' => $controllersPath,
    'cookieName' => $cookieName,
    'web' => [
        'id' => $webId,
        'name' => 'WebCtl',
        'cookie' => $cookieName . '=' . $webSession['token'],
        'token' => $webSession['token'],
        'csrf' => $webSession['csrf'],
    ],
    'cpp' => [
        'id' => $cppId,
        'name' => 'DesktopCtl',
        'cookie' => $cookieName . '=' . $cppSession['token'],
        'token' => $cppSession['token'],
        'csrf' => $cppSession['csrf'],
    ],
], JSON_UNESCAPED_SLASHES), "\n";
