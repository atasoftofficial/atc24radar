<?php
declare(strict_types=1);

/** Seeds the scratch database used by the local HTTP smoke test. */

$root = dirname(__DIR__);
putenv('ATASOFT_ENV=test');
putenv('ATASOFT_DB_PATH=' . $root . '/storage/api-verify.sqlite');
putenv('ATASOFT_API_PUBLIC_ORIGIN=http://127.0.0.1:8137');
require $root . '/api/config/bootstrap.php';

$pdo = atasoft_api_db();
$pdo->prepare('INSERT INTO users (discord_id, username, global_name, verification_state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    ->execute(['100000000000000009', 'http_tester', 'HTTP Tester', 'verified', time(), time()]);
$userId = (int) $pdo->lastInsertId();

$apps = [
    ['Alpha Radar', 'alpha.example', 'approved', 0],
    ['Beta Radar', 'beta.example', 'approved', 0],
    ['Gamma Radar', 'gamma.example', 'approved', 0],
    ['Delta Radar', 'delta.example', 'approved', 0],
    ['Pending Radar', 'pending.example', 'pending', 0],
    ['Revoked Radar', 'revoked.example', 'revoked', 0],
    ['Banned Radar', 'banned.example', 'approved', time() + 3600],
];
$now = time();
foreach ($apps as [$name, $domain, $status, $bannedUntil]) {
    $pdo->prepare('INSERT INTO api_apps
        (user_id, name, domain, purpose, status, verification_token, verified_at, banned_until, created_at, updated_at, approved_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        ->execute([
            $userId, $name, $domain, 'Local HTTP smoke test application.',
            $status, bin2hex(random_bytes(24)), $status === 'pending' ? 0 : $now, $bannedUntil,
            $now, $now, $status === 'approved' ? $now : 0,
        ]);
}
// Keep the HTTP smoke test deterministic: the test database is deliberately
// warm and its first controllers refresh can exceed the default one-second
// window. The production default is still one second (asserted by verify-api).
$pdo->prepare("UPDATE api_apps SET rate_limit_seconds = 5 WHERE domain = 'alpha.example'")->execute();
// The SSE stream refreshes these shared caches through their normal TTL/lock
// helper. Make the local fixture's cached copies fresh so the smoke test never
// depends on the real upstream during a stream check.
foreach (['controllers.json', 'atis-list.json', 'fpls.json'] as $cacheFile) {
    $path = $root . '/cache/' . $cacheFile;
    if (is_file($path)) {
        @touch($path);
    }
}
echo "seeded " . count($apps) . " applications for user $userId\n";
