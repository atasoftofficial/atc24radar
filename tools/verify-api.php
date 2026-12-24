<?php
declare(strict_types=1);

/**
 * Local verification of the public API's data layer and lifecycle.
 *
 * Runs against a scratch SQLite file, a fixture domain server and a Discord
 * capture file. It never talks to the live upstream, the live database or a
 * real webhook. The fixture server (php -S 127.0.0.1:8138 -t
 * tools/api-verify-fixture) is started automatically when it is not already
 * listening. If the host cannot reach a loopback HTTP server, the two
 * domain-ownership checks are reported as "network, skipped" instead of FAIL.
 */

$root = dirname(__DIR__);
$dbPath = $root . '/storage/api-verify.sqlite';
$capture = $root . '/storage/api-discord-capture.jsonl';
$statusFile = $root . '/storage/api-verify-status.json';
$fixture = $root . '/tools/api-verify-fixture/.well-known/atc24radar-verify.txt';
foreach ([$dbPath, $capture, $fixture, $statusFile] as $file) {
    if (is_file($file)) {
        @unlink($file);
    }
}
// A scratch database is only deterministic when every sidecar and migration
// marker from an earlier run is gone too. A kept -wal/-shm pair or a kept
// schema marker can otherwise change the first connection's behaviour.
foreach ([$dbPath . '-wal', $dbPath . '-shm', $dbPath . '-journal',
    $dbPath . '.schema', $dbPath . '.retention', $dbPath . '.health',
    $dbPath . '.rollback-journal', $dbPath . '.pre-rollback.bak'] as $sidecar) {
    if (is_file($sidecar)) {
        @unlink($sidecar);
    }
}
@mkdir(dirname($fixture), 0750, true);

putenv('ATASOFT_ENV=test');
putenv('ATASOFT_DB_PATH=' . $dbPath);
$fixtureBase = 'http://127.0.0.1:8138';
putenv('ATASOFT_API_VERIFY_BASE=' . $fixtureBase);
putenv('ATASOFT_DISCORD_CAPTURE_PATH=' . $capture);
// The capture path still needs a syntactically valid webhook URL: the product
// guard must keep refusing an unconfigured webhook. The URL is never contacted
// because the capture path short-circuits the HTTP branch.
putenv('ATASOFT_OPERATOR_WEBHOOK=https://example.invalid/test-webhook');
putenv('ATASOFT_STATUS_PATH=' . $root . '/storage/api-verify-status.json');
putenv('ATASOFT_API_PUBLIC_ORIGIN=http://127.0.0.1:8137');

require $root . '/api/config/bootstrap.php';

$pass = 0;
$fail = 0;
$skip = 0;
function skip(string $label, string $reason): void
{
    global $skip;
    $skip++;
    echo "  SKIP $label — $reason\n";
}
function check(bool $ok, string $label, string $detail = ''): void
{
    global $pass, $fail;
    if ($ok) {
        $pass++;
        echo "  ok   $label\n";
        return;
    }
    $fail++;
    echo "  FAIL $label" . ($detail !== '' ? " — $detail" : '') . "\n";
}
function section(string $title): void
{
    echo "\n== $title ==\n";
}

// The domain-ownership checks fetch the token file over HTTP from the local
// fixture server (127.0.0.1:8138). Start one when the port is free; a host
// that blocks loopback HTTP keeps the run green with two honest skips.
function fixture_port_open(string $host, int $port): bool
{
    $probe = @fsockopen($host, $port, $errno, $errstr, 0.4);
    if (!is_resource($probe)) {
        return false;
    }
    fclose($probe);
    return true;
}
$fixtureUp = fixture_port_open('127.0.0.1', 8138);
if (!$fixtureUp) {
    $fixtureServerProc = @proc_open(
        [PHP_BINARY, '-S', '127.0.0.1:8138', '-t', $root . '/tools/api-verify-fixture'],
        [0 => ['pipe', 'r'], 1 => ['file', sys_get_temp_dir() . '/atc24-verify-fixture.log', 'a'], 2 => ['file', sys_get_temp_dir() . '/atc24-verify-fixture.log', 'a']],
        $fixturePipes,
        $root
    );
    if (is_resource($fixtureServerProc)) {
        if (isset($fixturePipes[0]) && is_resource($fixturePipes[0])) {
            fclose($fixturePipes[0]);
        }
        register_shutdown_function(static function () use ($fixtureServerProc): void {
            @proc_terminate($fixtureServerProc);
            @proc_close($fixtureServerProc);
        });
        for ($attempt = 0; $attempt < 40 && !$fixtureUp; $attempt++) {
            usleep(100000);
            $fixtureUp = fixture_port_open('127.0.0.1', 8138);
        }
    }
}

section('Database schema');
$pdo = atasoft_api_db();
$tables = $pdo->query("SELECT name FROM sqlite_master WHERE type = 'table'")->fetchAll(PDO::FETCH_COLUMN);
foreach (['api_apps', 'api_usage_minute', 'api_request_log', 'api_rate_limits', 'api_sse_sessions', 'api_config', 'api_audit'] as $table) {
    check(in_array($table, $tables, true), "table $table exists");
}
check((int) $pdo->query('PRAGMA user_version')->fetchColumn() === ATASOFT_API_SCHEMA_VERSION, 'schema version recorded');
// The auth store deliberately uses SQLite's rollback journal, not WAL: this
// host has killed PHP workers when WAL switched a network-backed database
// header. The check protects that decision, not an obsolete WAL expectation.
check(strtolower((string) $pdo->query('PRAGMA journal_mode')->fetchColumn()) === 'delete', 'SQLite rollback journal mode (WAL disabled deliberately)');
check((int) $pdo->query('PRAGMA synchronous')->fetchColumn() === 1, 'SQLite synchronous=NORMAL');
$indexes = $pdo->query("SELECT name FROM sqlite_master WHERE type = 'index'")->fetchAll(PDO::FETCH_COLUMN);
check(in_array('api_request_log_app_status_idx', $indexes, true), 'request log status index exists');
check(in_array('api_sse_sessions_app_beat_idx', $indexes, true), 'SSE app/beat index exists');

$now = time();
$pdo->prepare('INSERT INTO users (discord_id, username, global_name, verification_state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    ->execute(['100000000000000001', 'api_tester', 'API Tester', 'verified', $now, $now]);
$userId = (int) $pdo->lastInsertId();
$pdo->prepare('INSERT INTO users (discord_id, username, verification_state, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    ->execute(['100000000000000002', 'other_user', 'verified', $now, $now]);
$otherUserId = (int) $pdo->lastInsertId();

section('Application lifecycle');
$created = atasoft_api_create_application($userId, 'Example Radar', 'https://example.com/watch?x=1', 'Public live map for our virtual airline community.');
check($created['ok'], 'application created', $created['error']);
$appId = (int) $created['id'];
$token = (string) $created['token'];
check((bool) preg_match('/^[a-f0-9]{48}$/', $token), 'verification token is 48 hex chars');
$app = atasoft_api_app_for_user($appId, $userId);
check(is_array($app) && $app['domain'] === 'example.com', 'URL normalised to a bare domain');
check(!empty($app['verification_token']), 'token stored on the application');
check(atasoft_api_app_for_user($appId, $otherUserId) === null, 'another account cannot read the application (IDOR)');
check(!atasoft_api_create_application($userId, 'Duplicate', 'example.com', 'A second application for the same domain.' )['ok'], 'duplicate domain refused');
check(!atasoft_api_create_application($userId, 'Bad', 'not a domain', 'This should be rejected by validation.')['ok'], 'invalid domain refused');
check(!atasoft_api_create_application($userId, 'X', 'example.org', 'short')['ok'], 'short purpose refused');
check(atasoft_api_app_state($app)['key'] === 'pending', 'new application is pending');
check(atasoft_api_app_state($app)['api_allowed'] === false, 'pending application has no API access');

section('Domain ownership and review');
check(!atasoft_api_admin_set_status($appId, 'approved')['ok'], 'approval refused before domain verification');
file_put_contents($fixture, $token . "\n");
if ($fixtureUp) {
    $verified = atasoft_api_verify_domain('example.com', $token);
    check($verified['ok'], 'verification file matched over HTTP', $verified['error']);
    $wrong = atasoft_api_verify_domain('example.com', str_repeat('a', 48));
    check(!$wrong['ok'] && ($wrong['detail']['reason'] ?? '') === 'mismatch', 'a different token is refused');
} else {
    skip('verification file matched over HTTP', 'network, skipped: fixture server 127.0.0.1:8138 is not reachable');
    skip('a different token is refused', 'network, skipped: fixture server 127.0.0.1:8138 is not reachable');
}
$pdo->prepare('UPDATE api_apps SET verified_at = ?, updated_at = ? WHERE id = ?')->execute([time(), time(), $appId]);
$approved = atasoft_api_admin_set_status($appId, 'approved');
check($approved['ok'], 'admin approval after verification', $approved['error']);
$app = atasoft_api_app_for_user($appId, $userId);
check(atasoft_api_app_state($app)['key'] === 'approved', 'approved state');
check(atasoft_api_app_state($app)['api_allowed'] === true, 'approved state allows API access');
$cachedDomain = atasoft_api_app_by_domain('example.com');
check(is_array($cachedDomain) && ($cachedDomain['status'] ?? '') === 'approved', 'domain authorization cache is warm');
check(atasoft_api_sse_reauthorize($cachedDomain), 'open stream authorization check accepts approved app');

$revoked = atasoft_api_admin_set_status($appId, 'revoked');
$app = atasoft_api_app_for_user($appId, $userId);
check($revoked['ok'] && atasoft_api_app_state($app)['key'] === 'revoked', 'admin revoke');
$revokedDomain = atasoft_api_app_by_domain('example.com');
check(is_array($revokedDomain) && ($revokedDomain['status'] ?? '') === 'revoked', 'domain cache invalidated on revoke');
check(!atasoft_api_sse_reauthorize($cachedDomain), 'open stream authorization check rejects revoked app');
$reApproved = atasoft_api_admin_set_status($appId, 'approved');
$app = atasoft_api_app_for_user($appId, $userId);
check($reApproved['ok'] && atasoft_api_app_state($app)['key'] === 'approved', 'approval can be restored');
$rejected = atasoft_api_admin_set_status($appId, 'rejected');
$app = atasoft_api_app_for_user($appId, $userId);
check($rejected['ok'] && atasoft_api_app_state($app)['key'] === 'rejected', 'admin reject');
atasoft_api_admin_set_status($appId, 'approved');

$banned = atasoft_api_admin_ban($appId, 2, 'Rate abuse during test', null);
$app = atasoft_api_app_for_user($appId, $userId);
check($banned['ok'] && atasoft_api_app_state($app)['key'] === 'banned', 'temporary ban');
check(atasoft_api_app_state($app)['api_allowed'] === false, 'banned application has no API access');
check(atasoft_api_admin_unban($appId)['ok'] && atasoft_api_app_state(atasoft_api_app_for_user($appId, $userId))['key'] === 'approved', 'ban removed');

check(atasoft_api_admin_set_rate($appId, 5)['ok'], 'custom rate limit');
check((int) atasoft_api_app_for_user($appId, $userId)['rate_limit_seconds'] === 5, 'custom rate limit stored');
check(!atasoft_api_admin_set_rate($appId, 0)['ok'], 'out-of-range rate limit refused');
check(atasoft_api_admin_set_rate($appId, null)['ok'], 'default rate limit restored');
check(atasoft_api_app_for_user($appId, $userId)['rate_limit_seconds'] === null, 'default rate limit cleared');

section('Limits and accounting');
check((int) atasoft_api_config()['limits']['request_interval'] === 1, 'the default API interval is one second');
$bucketWindow = intdiv(time(), 60) * 60;
$bucketKey = 'verify:' . bin2hex(random_bytes(4));
check(atasoft_api_rate_bucket($bucketKey, $bucketWindow, 2)['allowed'], 'first rate bucket hit allowed');
check(atasoft_api_rate_bucket($bucketKey, $bucketWindow, 2)['allowed'], 'second rate bucket hit allowed');
check(!atasoft_api_rate_bucket($bucketKey, $bucketWindow, 2)['allowed'], 'third rate bucket hit refused');

$intervalKey = 'app-interval:' . $appId . ':/api/acft-data';
$pdo->prepare('DELETE FROM api_rate_limits WHERE bucket = ?')->execute([$intervalKey]);
$first = atasoft_api_interval_check($appId, 2, '/api/acft-data');
$second = atasoft_api_interval_check($appId, 2, '/api/acft-data');
check($first['allowed'], 'first interval hit allowed');
check(!$second['allowed'] && $second['retry_after'] >= 1, 'immediate second interval hit refused');
$independent = atasoft_api_interval_check($appId, 2, '/api/controllers');
check($independent['allowed'], 'a different endpoint has an independent interval');

atasoft_api_usage_record($app, '/api/acft-data', 200, 12, 'http', 'GET');
atasoft_api_usage_record($app, '/api/controllers', 429, 1, 'http', 'GET');
atasoft_api_usage_record($app, '/api/sse/acft-data', 200, 5000, 'sse', 'GET');
$bufferedTotal = (int) $pdo->query('SELECT total_requests FROM api_apps WHERE id = ' . $appId)->fetchColumn();
check($bufferedTotal === 0, 'usage is batched before the flush');
$stats = atasoft_api_usage_stats($appId, $userId);
check($stats['today'] >= 3, 'usage recorded for today');
check($stats['total'] >= 3, 'lifetime total incremented');
check($stats['rate_limited'] >= 1, '429 counted separately');
check($stats['sse'] >= 1, 'SSE connection counted separately');
$endpointNames = array_column($stats['endpoints'], 'endpoint');
check(in_array('/api/acft-data', $endpointNames, true), 'endpoint usage grouped');
check(count($stats['chart']) === 24, '24 hourly chart buckets');
check(count($stats['errors']) >= 1, 'recent errors listed');
check(atasoft_api_usage_stats($appId, $otherUserId)['total'] === 0, 'stats are scoped to the owner');
$recent = atasoft_api_recent_requests($appId, 1, 2);
check($recent['total'] >= 3 && count($recent['items']) === 2 && $recent['pages'] >= 2, 'recent requests paginated');
$recentPage2 = atasoft_api_recent_requests($appId, 2, 2);
check($recentPage2['items'] !== $recent['items'], 'second page returns different rows');
check(atasoft_api_recent_requests($appId, 1, 2)['items'][0]['kind'] !== '', 'request kind recorded');

section('Flight plan matching');
$matched = atasoft_api_aircraft_with_plans();
if ($matched === []) {
    echo "  note aircraft cache is empty; matching invariant not exercised\n";
} else {
    $bad = 0;
    $withPlan = 0;
    foreach ($matched as $row) {
        if (!is_array($row) || !array_key_exists('flightPlan', $row)) {
            $bad++;
            continue;
        }
        if ($row['flightPlan'] === null) {
            continue;
        }
        $withPlan++;
        $a = strtolower(trim((string) ($row['playerName'] ?? '')));
        $b = strtolower(trim((string) ($row['flightPlan']['robloxName'] ?? '')));
        if ($a === '' || $a !== $b) {
            $bad++;
        }
    }
    check($bad === 0, 'every attached plan belongs to the same player', "bad=$bad");
    echo "  note " . count($matched) . " aircraft, $withPlan with a plan\n";
}

section('Overload incident and Discord');
foreach (['overload_incident_id', 'overload_checked_at', 'overload_notified_id', 'overload_healthy_since', 'overload_recovery_pending', 'overload_streak'] as $key) {
    atasoft_api_kv_delete($key);
}
// The watchdog requires two sustained checks before it opens a record.
atasoft_api_overload_watch(true, ['reason' => 'verify-script']);
atasoft_api_kv_delete('overload_checked_at');
atasoft_api_overload_watch(true, ['reason' => 'verify-script']);
$incidentId = (string) atasoft_api_kv_get('overload_incident_id', '');
check($incidentId !== '' && (bool) preg_match(ATASOFT_STATUS_ID_PATTERN, $incidentId), 'overload opened a status incident', $incidentId);
$incident = $incidentId !== '' ? atasoft_status_find($incidentId) : null;
check(is_array($incident), 'incident is in the existing status register');
check(($incident['title'] ?? '') === 'Our Servers Are overloaded', 'required public title');
check(($incident['source'] ?? '') === 'api-overload', 'source marks the API watchdog');
check(($incident['privacy'] ?? '') === 'api', 'privacy flag stored');
check(($incident['state'] ?? '') !== 'resolved', 'incident is active');
$publicIncident = atasoft_status_public($incident);
check(($publicIncident['timing_hidden'] ?? false) === true, 'public shape hides timing');
check($publicIncident['started_at'] === null && $publicIncident['resolved_at'] === null && $publicIncident['duration'] === null, 'start, end and duration are null');
check(!str_contains(json_encode($publicIncident), (string) $userId), 'public shape contains no customer identity');

$openApi = 0;
foreach (atasoft_status_open() as $openEvent) {
    if (($openEvent['source'] ?? '') === 'api-overload') {
        $openApi++;
    }
}
check($openApi === 1, 'one continuous overload opens one record', "count=$openApi");
atasoft_api_kv_delete('overload_checked_at');
atasoft_api_overload_watch(true, ['reason' => 'verify-script-again']);
check((string) atasoft_api_kv_get('overload_incident_id', '') === $incidentId, 'a second burst reuses the same record');

$captured = is_file($capture) ? file($capture, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) : [];
$payloads = [];
foreach ((array) $captured as $line) {
    $decoded = json_decode((string) $line, true);
    if (is_array($decoded)) {
        $payloads[] = $decoded;
    }
}
$emergencyFound = false;
foreach ($payloads as $payload) {
    $embed = $payload['embeds'][0] ?? [];
    if (str_contains((string) ($embed['title'] ?? ''), 'overload')
        && str_contains((string) ($embed['url'] ?? ''), $incidentId)) {
        $emergencyFound = true;
    }
}
check($emergencyFound, 'emergency Discord payload captured with public incident URL');
check(!str_contains((string) file_get_contents($capture), 'discord.com/api/webhooks'), 'captured payload contains no webhook URL');
$captureEnv = getenv('ATASOFT_DISCORD_CAPTURE_PATH');
putenv('ATASOFT_DISCORD_CAPTURE_PATH=');
$unconfigured = atasoft_discord_webhook('', ['content' => 'must not be captured']);
putenv('ATASOFT_DISCORD_CAPTURE_PATH=' . (string) $captureEnv);
check(($unconfigured['ok'] ?? true) === false
    && str_contains((string) ($unconfigured['error'] ?? ''), 'not configured'),
    'empty webhook without a capture path is refused');

atasoft_api_kv_set('overload_healthy_since', (string) (time() - 120));
atasoft_api_kv_set('overload_checked_at', '0');
atasoft_api_overload_watch(false, []);
$resolvedIncident = $incidentId !== '' ? atasoft_status_find($incidentId) : null;
check(is_array($resolvedIncident) && ($resolvedIncident['state'] ?? '') === 'resolved', 'incident auto-resolved after recovery');
$publicResolved = is_array($resolvedIncident) ? atasoft_status_public($resolvedIncident) : [];
check(($publicResolved['timing_hidden'] ?? false) === true && $publicResolved['duration'] === null, 'resolved API record still hides timing');
$captured = file($capture, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
$recoveryFound = false;
foreach ((array) $captured as $line) {
    $decoded = json_decode((string) $line, true);
    $embed = is_array($decoded) ? ($decoded['embeds'][0] ?? []) : [];
    if (str_contains((string) ($embed['title'] ?? ''), 'recovered') && str_contains((string) ($embed['url'] ?? ''), $incidentId)) {
        $recoveryFound = true;
    }
}
check($recoveryFound, 'recovery Discord payload captured');
check(atasoft_api_kv_get('overload_incident_id', '') === '', 'incident state cleared after recovery');

section('Logging redaction');
atasoft_api_log('verify', 'webhook_probe', ['webhook' => 'https://discord.com/api/webhooks/1234567890/SEKRETTOKEN', 'note' => 'ok']);
$logText = '';
foreach ((array) glob(atasoft_api_path('logs') . '/*.log') as $logFile) {
    $logText .= (string) @file_get_contents((string) $logFile);
}
check(!str_contains($logText, 'SEKRETTOKEN'), 'webhook URL never written to the log');
check(!str_contains($logText, 'discord.com/api/webhooks/1234567890'), 'webhook id never written to the log');
$auditCount = (int) $pdo->query('SELECT COUNT(*) FROM api_audit')->fetchColumn();
check($auditCount >= 5, 'administrative actions audited', "count=$auditCount");

echo "\n----------------------------------------\n";
echo "passed: $pass   failed: $fail\n";
if ($skip > 0) {
    echo "skipped: $skip (network, skipped)\n";
}
if (is_file($dbPath)) {
    echo "scratch database: $dbPath\n";
}
exit($fail === 0 ? 0 : 1);
