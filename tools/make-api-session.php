<?php
declare(strict_types=1);

/** Prints a valid session cookie for the local HTTP smoke test. */

$root = dirname(__DIR__);
putenv('ATASOFT_ENV=test');
putenv('ATASOFT_DB_PATH=' . $root . '/storage/api-verify.sqlite');
putenv('ATASOFT_STATUS_PATH=' . $root . '/storage/api-verify-status.json');
putenv('ATASOFT_API_PUBLIC_ORIGIN=http://127.0.0.1:8137');
require $root . '/api/config/bootstrap.php';

$pdo = atasoft_api_db();
$user = $pdo->query("SELECT * FROM users WHERE username = 'http_tester' LIMIT 1")->fetch();
if (!is_array($user)) {
    fwrite(STDERR, "http_tester user is missing; run tools/seed-api-http.php\n");
    exit(1);
}
$pdo->prepare('UPDATE users SET roblox_id = ?, roblox_name = ?, tos_version = ?, tos_accepted_at = ?, verification_state = ? WHERE id = ?')
    ->execute(['123456789', 'HttpTester', atasoft_auth_consent_version(), time(), 'verified', (int) $user['id']]);
$session = atasoft_auth_session_create((int) $user['id']);
$config = atasoft_auth_config();
echo $config['cookie_name'] . '=' . $session['token'], "\n";
