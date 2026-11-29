<?php
declare(strict_types=1);

/**
 * Focused verification for the v7.0.0.3 temporary-IP testing grant.
 *
 * Run from the project root:
 *   php tools/verify-temp-access.php
 *
 * It uses a scratch SQLite database and a scratch status file; it never touches
 * the live account database or the live status register.
 */

$root = dirname(__DIR__);
$db = $root . '/storage/api-temp-verify.sqlite';
$status = $root . '/storage/api-temp-verify-status.json';
foreach ([$db, $db . '-wal', $db . '-shm', $status] as $file) {
    @unlink($file);
}

putenv('ATASOFT_ENV=test');
putenv('ATASOFT_DB_PATH=' . $db);
putenv('ATASOFT_STATUS_PATH=' . $status);
putenv('ATASOFT_API_PUBLIC_ORIGIN=http://127.0.0.1:8139');
putenv('ATASOFT_API_TRUST_CLOUDFLARE=1');

require $root . '/api/config/bootstrap.php';

$passed = 0;
$failed = 0;
function check(string $name, bool $condition, string $detail = ''): void
{
    global $passed, $failed;
    if ($condition) {
        $passed++;
        echo "  ok   {$name}\n";
    } else {
        $failed++;
        echo "  FAIL {$name}" . ($detail !== '' ? " - {$detail}" : '') . "\n";
    }
}

$_SERVER['REQUEST_METHOD'] = 'GET';
$_SERVER['HTTP_HOST'] = 'atc24radar.atasoft.xyz';
$_SERVER['REMOTE_ADDR'] = '8.8.8.8';
unset($_SERVER['HTTP_ORIGIN'], $_SERVER['HTTP_REFERER'], $_SERVER['HTTP_CF_CONNECTING_IP'], $_SERVER['HTTP_X_FORWARDED_FOR']);

$_SERVER['HTTP_HOST'] = 'preview.internal';
$_SERVER['HTTP_ORIGIN'] = 'https://atc24radar.atasoft.xyz';
check('form accepts the canonical app origin through an alternate host', atasoft_auth_same_origin());
$_SERVER['HTTP_ORIGIN'] = 'https://evil.example';
check('form rejects a foreign origin', !atasoft_auth_same_origin());
unset($_SERVER['HTTP_ORIGIN']);
$_SERVER['HTTP_HOST'] = 'atc24radar.atasoft.xyz';

$pdo = atasoft_auth_db();
$now = time();
$insertUser = $pdo->prepare('INSERT INTO users
    (discord_id, username, global_name, verification_state, roblox_id, roblox_name, tos_version, tos_accepted_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
$insertUser->execute(['temp-test-1', 'tester1', 'Tester One', 'verified', '1001', 'tester1', '2026-11-21', $now, $now, $now]);
$userOne = (int) $pdo->lastInsertId();
$insertUser->execute(['temp-test-2', 'tester2', 'Tester Two', 'verified', '1002', 'tester2', '2026-11-21', $now, $now, $now]);
$userTwo = (int) $pdo->lastInsertId();

// Opening the API store runs the migration from user_version 0/1 to 2.
atasoft_api_db();

echo "== Schema and address safety ==\n";
check('schema migrated to v3', (int) $pdo->query('PRAGMA user_version')->fetchColumn() === 3);
check('temporary table exists', (bool) $pdo->query("SELECT name FROM sqlite_master WHERE type='table' AND name='api_temp_access'")->fetchColumn());
check('temporary access does not create an api_apps row', (int) $pdo->query('SELECT COUNT(*) FROM api_apps')->fetchColumn() === 0);
check('public IPv4 accepted', atasoft_api_is_public_ip('8.8.8.8'));
check('private IPv4 refused', !atasoft_api_is_public_ip('10.1.2.3'));
check('loopback refused', !atasoft_api_is_public_ip('127.0.0.1'));
check('CGNAT refused', !atasoft_api_is_public_ip('100.64.0.5'));
check('documentation range refused', !atasoft_api_is_public_ip('192.0.2.30'));
check('IPv6 ULA refused', !atasoft_api_is_public_ip('fd00::1'));
check('public IPv6 accepted', atasoft_api_is_public_ip('2001:4860:4860::8888'));
check('IPv4-mapped address canonicalised', atasoft_api_normalize_ip('::ffff:8.8.8.8') === '8.8.8.8');
check('loopback origin accepted', atasoft_api_is_loopback_origin('http://localhost:3000') && atasoft_api_is_loopback_origin('http://127.0.0.1:5173'));
check('non-loopback origin refused', !atasoft_api_is_loopback_origin('https://example.com'));
check('API site origin accepted', atasoft_api_is_site_origin('127.0.0.1', 'http://127.0.0.1:8139'));
check('foreign origin is not the API site', !atasoft_api_is_site_origin('example.com', 'https://example.com'));

echo "== Trusted proxy handling ==\n";
$_SERVER['HTTP_X_FORWARDED_FOR'] = '1.1.1.1';
check('X-Forwarded-For ignored from a direct client', atasoft_api_client_ip() === '8.8.8.8');
$_SERVER['REMOTE_ADDR'] = '173.245.48.10';
$_SERVER['HTTP_CF_CONNECTING_IP'] = '9.9.9.9';
check('Cloudflare client header accepted from a Cloudflare socket', atasoft_api_client_ip() === '9.9.9.9');
$_SERVER['REMOTE_ADDR'] = '8.8.8.8';
unset($_SERVER['HTTP_CF_CONNECTING_IP'], $_SERVER['HTTP_X_FORWARDED_FOR']);

echo "== Challenge and activation ==\n";
$result = atasoft_api_temp_access_create_challenge($userOne, '8.8.8.8', '8.8.8.8');
check('challenge created', $result['ok'] && is_array($result['row']));
check('challenge is pending', ($result['row']['status'] ?? '') === 'pending');
check('challenge token is one-time length', strlen($result['token']) === 48);
check('challenge lifetime is ten minutes', abs(((int) $result['row']['challenge_expires_at'] - time()) - 600) <= 2);
$accessId = (int) ($result['row']['id'] ?? 0);
$token = (string) $result['token'];

$mismatch = atasoft_api_temp_access_create_challenge($userOne, '1.1.1.1', '8.8.8.8');
check('submitted address must equal observed address', !$mismatch['ok']);

$wrong = atasoft_api_temp_access_activate($userOne, $accessId, str_repeat('0', 48), '8.8.8.8');
check('wrong token refused', !$wrong['ok']);
$activated = atasoft_api_temp_access_activate($userOne, $accessId, $token, '8.8.8.8');
check('correct token activates', $activated['ok'] && ($activated['row']['status'] ?? '') === 'active');
check('grant lasts exactly four hours', abs(((int) $activated['row']['expires_at'] - (int) $activated['row']['activated_at']) - 14400) <= 1);
check('active grant found by address', is_array(atasoft_api_temp_access_active_for_ip('8.8.8.8')));

$reuse = atasoft_api_temp_access_activate($userOne, $accessId, $token, '8.8.8.8');
check('token cannot be reused', !$reuse['ok']);

$otherAccount = atasoft_api_temp_access_create_challenge($userTwo, '8.8.8.8', '8.8.8.8');
check('one active grant per public address', !$otherAccount['ok']);

echo "== Isolated authorization context ==\n";
$context = atasoft_api_authorize('/api/acft-data');
check('temporary request authorized without Origin', !empty($context['temporary']));
check('temporary context has no application id', (int) ($context['id'] ?? -1) === 0);
check('temporary context points at the grant', (int) ($context['temp_access_id'] ?? 0) === $accessId);
check('temporary interval is the testing interval', (int) ($context['rate_limit_seconds'] ?? 0) === 1);

// The authorization above consumed the first interval slot; let it roll over
// before testing the interval helper directly.
sleep(1);
$first = atasoft_api_temp_access_interval_check($accessId, 1, '/api/acft-data');
$second = atasoft_api_temp_access_interval_check($accessId, 1, '/api/acft-data');
check('first testing interval request allowed', $first['allowed']);
check('second immediate testing request rate-limited', !$second['allowed']);
$independent = atasoft_api_temp_access_interval_check($accessId, 1, '/api/controllers');
check('another testing endpoint has an independent interval', $independent['allowed']);

echo "== Revocation and automatic expiry ==\n";
$revoked = atasoft_api_temp_access_revoke($userOne, $accessId);
check('manual revoke succeeds', $revoked['ok'] && ($revoked['row']['status'] ?? '') === 'revoked');
check('revoked grant is not authorized', atasoft_api_temp_access_active_for_ip('8.8.8.8') === null);

$new = atasoft_api_temp_access_create_challenge($userOne, '8.8.8.8', '8.8.8.8');
check('new challenge after revoke', $new['ok']);
$secondId = (int) ($new['row']['id'] ?? 0);
$activeAgain = atasoft_api_temp_access_activate($userOne, $secondId, (string) $new['token'], '8.8.8.8');
check('second grant activates', $activeAgain['ok']);
$pdo->prepare('UPDATE api_temp_access SET expires_at = ? WHERE id = ?')->execute([time() - 1, $secondId]);
check('expired grant is not authorized', atasoft_api_temp_access_active_for_ip('8.8.8.8') === null);
$expiredRow = atasoft_api_temp_access_by_id($secondId, $userOne);
check('expired row is marked expired', ($expiredRow['status'] ?? '') === 'expired');

echo "== Audit trail ==\n";
$audit = static function (string $event, int $userId) use ($pdo): int {
    $stmt = $pdo->prepare('SELECT COUNT(*) FROM api_audit WHERE event = ? AND user_id = ?');
    $stmt->execute([$event, $userId]);
    return (int) $stmt->fetchColumn();
};
check('creation audited', $audit('temporary_access_requested', $userOne) >= 1);
check('activation audited', $audit('temporary_access_activated', $userOne) >= 1);
check('revocation audited', $audit('temporary_access_revoked', $userOne) >= 1);
check('expiration audited', $audit('temporary_access_expired', $userOne) >= 1);
check('account is stored on audit rows', (int) $pdo->query("SELECT COUNT(*) FROM api_audit WHERE event LIKE 'temporary_access_%' AND user_id = " . $userOne)->fetchColumn() >= 4);
check('no permanent application was created', (int) $pdo->query('SELECT COUNT(*) FROM api_apps')->fetchColumn() === 0);

echo "== Browser/rendering data ==\n";
check('public projection exposes remaining seconds', array_key_exists('remaining_seconds', atasoft_api_temp_access_public($expiredRow ?? [])));
check('history is scoped to the account', count(atasoft_api_temp_access_history($userOne, 10)) >= 2);
check('other account history is empty', atasoft_api_temp_access_history($userTwo, 10) === []);

echo "\n----------------------------------------\n";
echo "passed: {$passed}   failed: {$failed}\n";
echo "scratch database: {$db}\n";
exit($failed === 0 ? 0 : 1);
