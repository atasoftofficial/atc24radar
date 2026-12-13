<?php
declare(strict_types=1);

/**
 * Signed OAuth diagnostic page.
 *
 * The login error page links here with a short HMAC signature made with the
 * server-only client secret. The page does not need a session (OAuth is what
 * is broken), never prints a secret, token, code, state or cookie value, and
 * runs at most one rate-limited dummy token probe so it can distinguish a
 * missing CA bundle, bad client credentials, an invalid redirect and a network
 * failure. The diagnostic log entry for the same reference is shown too.
 */

require_once __DIR__ . '/inc/auth/bootstrap.php';

atasoft_auth_no_store();
header('Content-Type: text/html; charset=utf-8');
header('X-Robots-Tag: noindex, nofollow');
header('Referrer-Policy: no-referrer');

$ref = strtolower(trim((string) ($_GET['ref'] ?? '')));
$sig = strtolower(trim((string) ($_GET['sig'] ?? '')));
$expected = $ref !== '' ? atasoft_auth_oauth_diagnostic_signature($ref) : '';
$valid = preg_match('/^[a-f0-9]{12}$/', $ref) === 1
    && preg_match('/^[a-f0-9]{24}$/', $sig) === 1
    && $expected !== ''
    && hash_equals($expected, $sig);

if (!$valid) {
    http_response_code(403);
    header('Content-Type: text/html; charset=utf-8');
    echo '<!doctype html><meta charset="utf-8"><title>OAuth diagnostic</title>';
    echo '<p>This diagnostic link is missing or invalid. Start the sign-in again and use the link on the error page.</p>';
    exit;
}

// A broken store also breaks the database-backed rate limiter, which fails
// closed and would answer "Too many requests" exactly when the operator needs
// the real cause. Probe the store first and skip the limiter while it is broken.
$store = oauth_diag_store();
$storeBroken = $store['schema'] !== 'ok'
    || $store['key'] !== 'ok'
    || !str_starts_with($store['write'], 'ok');
if (!$storeBroken && !atasoft_auth_rate_limit('oauth_diag:' . atasoft_auth_ip_hash(), 6, 300)) {
    http_response_code(429);
    header('Content-Type: text/html; charset=utf-8');
    echo '<!doctype html><meta charset="utf-8"><title>OAuth diagnostic</title>';
    echo '<p>Too many diagnostic requests. Wait a few minutes and try again.</p>';
    exit;
}

function oauth_diag_e($value): string
{
    return htmlspecialchars((string) $value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

/**
 * Every stored step for one trace, oldest first. The callback writes more than
 * one entry (callback_received, token_exchange_ok, account_store_failed, ...),
 * and the failure at the end is the one the operator needs; returning only the
 * first match hid it behind "callback_received".
 *
 * @return list<array<string,mixed>>
 */
function oauth_diag_log_entries(string $ref): array
{
    $allowed = array_flip([
        'ts', 'event', 'http_status', 'curl_errno', 'curl_error', 'transport',
        'ca_bundle', 'doh', 'discord_error', 'discord_error_description', 'redirect_uri',
        'redirect_uri_problem', 'state_length', 'reason', 'provider_error', 'error',
        'ok', 'skipped', 'verified', 'user_id', 'session_expires', 'has_code',
        'has_state', 'method', 'path', 'host', 'forwarded_proto', 'https',
        'credentials_complete', 'has_client_id', 'next', 'scope', 'exception',
        'discord_api_problem', 'discord_oauth_problem', 'has_iss', 'issuer',
        'exception_message', 'exception_code', 'step',
    ]);
    $entries = [];
    foreach (['oauth-debug.log', 'oauth-debug.log.1'] as $name) {
        $file = __DIR__ . DIRECTORY_SEPARATOR . 'storage' . DIRECTORY_SEPARATOR . $name;
        if (!is_readable($file)) {
            continue;
        }
        $handle = @fopen($file, 'rb');
        if (!$handle) {
            continue;
        }
        while (($line = fgets($handle)) !== false) {
            $entry = json_decode($line, true);
            if (!is_array($entry) || ($entry['trace'] ?? '') !== $ref) {
                continue;
            }
            $entries[] = array_intersect_key($entry, $allowed);
        }
        fclose($handle);
    }
    return array_slice($entries, -10);
}

/**
 * Proves the account store is writable and has every column the login path
 * uses. This runs the same migration a sign-in runs, so an old store is
 * repaired here as well, then acquires a write lock without changing a row.
 *
 * @return array{write:string, schema:string, key:string}
 */
function oauth_diag_store(): array
{
    $result = ['write' => 'not checked', 'schema' => 'not checked', 'key' => 'not checked'];
    $pdo = null;
    try {
        $pdo = atasoft_auth_db();
        $expected = array_merge(['id', 'discord_id'], array_keys(atasoft_auth_user_column_definitions()));
        $existing = [];
        foreach ($pdo->query('PRAGMA table_info(users)') ?: [] as $column) {
            if (is_array($column) && isset($column['name'])) {
                $existing[(string) $column['name']] = true;
            }
        }
        $missing = array_values(array_diff($expected, array_keys($existing)));
        $result['schema'] = $missing === [] ? 'ok' : 'missing columns: ' . implode(', ', $missing);

        $result['key'] = 'missing';
        foreach ($pdo->query('PRAGMA index_list(users)') ?: [] as $index) {
            if (!is_array($index) || (int) ($index['unique'] ?? 0) !== 1) {
                continue;
            }
            $indexName = str_replace('"', '""', (string) ($index['name'] ?? ''));
            foreach ($pdo->query('PRAGMA index_info("' . $indexName . '")') ?: [] as $info) {
                if (is_array($info) && ($info['name'] ?? '') === 'discord_id') {
                    $result['key'] = 'ok';
                    break 2;
                }
            }
        }

        // A lock alone is not a write. Insert a real row with a random bucket
        // and roll it back, so a read-only store fails here instead of saying ok.
        $probeBucket = 'oauth_diag_' . bin2hex(random_bytes(8));
        $pdo->beginTransaction();
        $pdo->prepare('INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, 1)')
            ->execute([$probeBucket, time()]);
        $pdo->rollBack();
        $result['write'] = 'ok (row inserted, rolled back)';
    } catch (Throwable $e) {
        $result['write'] = 'FAILED: ' . $e->getMessage();
        try {
            if ($pdo instanceof PDO && $pdo->inTransaction()) {
                $pdo->rollBack();
            }
        } catch (Throwable $ignored) {
            // The probe already failed; nothing else to roll back.
        }
    }
    return $result;
}

$config = atasoft_auth_config();
$entries = oauth_diag_log_entries($ref);
$probe = !empty($config['configured'])
    ? atasoft_auth_discord_token('oauth-diagnose-' . bin2hex(random_bytes(8)))
    : [
        'ok' => false,
        'access_token' => '',
        'error' => 'not_configured',
        'status' => 0,
        'curl_errno' => 0,
        'curl_error' => '',
        'transport' => '',
        'discord_error' => '',
        'discord_error_description' => 'OAuth is not configured on this server.',
    ];
$ca = atasoft_auth_ca_bundle();
$doh = atasoft_auth_doh_url();
$errno = (int) ($probe['curl_errno'] ?? 0);
$status = (int) ($probe['status'] ?? 0);
$discordError = (string) ($probe['discord_error'] ?? '');
$description = (string) ($probe['discord_error_description'] ?? '');

if (!empty($config['configured']) === false) {
    $hint = 'OAuth is not configured on this server. Check inc/secrets/credentials.php and the exact redirect URI.';
} elseif (($probe['error'] ?? '') === 'redirect_uri_invalid') {
    $hint = 'The server-side redirect URI does not exactly match app_origin plus /login.';
} elseif ($errno === 60 || $errno === 77 || $errno === 83) {
    $hint = 'TLS certificate verification failed. The CA bundle is missing or unreadable; upload inc/cacert.pem (permission 644) or set ATASOFT_CA_BUNDLE.';
} elseif ($discordError === 'invalid_client' || in_array($status, [401, 403], true)) {
    $hint = 'Discord rejected the client id/secret. The live inc/secrets/credentials.php is not using the same Discord client secret.';
} elseif ($discordError === 'invalid_grant' && $status === 400) {
    $hint = 'TLS and client credentials reached Discord successfully; the deliberately fake diagnostic code was rejected as expected. Compare the stored trace below for the real callback failure.';
} elseif ($status === 0) {
    $hint = 'No HTTP response from Discord. The host is blocking outbound HTTPS/DNS, or the configured DoH resolver cannot be reached.';
} else {
    $hint = 'The probe returned an unexpected response. Use the fields below and the matching debug log entry.';
}

$rows = [
    'Reference' => $ref,
    'Probe HTTP status' => $status,
    'Probe curl errno' => $errno,
    'Probe curl error' => (string) ($probe['curl_error'] ?? ''),
    'Probe transport' => (string) ($probe['transport'] ?? ''),
    'Probe DoH' => (string) ($probe['doh_url'] ?? 'not used'),
    'Discord error' => $discordError,
    'Discord description' => $description,
    'CA bundle' => $ca !== null ? $ca : 'MISSING',
    'DoH resolver' => $doh !== null ? $doh : 'disabled',
    'Redirect URI' => (string) $config['oauth_redirect_uri'],
    'Redirect check' => ($config['oauth_redirect_uri_problem'] ?? '') === '' ? 'OK' : (string) $config['oauth_redirect_uri_problem'],
    'Discord API check' => ($config['discord_api_problem'] ?? '') === '' ? 'OK' : (string) $config['discord_api_problem'],
    'Discord OAuth check' => ($config['discord_oauth_problem'] ?? '') === '' ? 'OK' : (string) $config['discord_oauth_problem'],
    'Configured' => !empty($config['configured']) ? 'yes' : 'no',
    'Client secret' => $config['discord_client_secret'] !== '' ? 'set (value not shown)' : 'MISSING',
    'Storage writable' => is_dir(__DIR__ . '/storage') && is_writable(__DIR__ . '/storage') ? 'yes' : 'no',
    'Account store write' => $store['write'],
    'Account store columns' => $store['schema'],
    'Account store Discord key' => $store['key'],
];
?>
<!doctype html>
<html lang="en">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex, nofollow" />
    <title>OAuth diagnostic · ATC24 Radar</title>
    <style>
        body { margin: 0; padding: 24px; background: #060814; color: #e8ecf8; font: 15px/1.5 system-ui, sans-serif; }
        main { max-width: 980px; margin: 0 auto; }
        h1 { font-size: 22px; margin: 0 0 6px; }
        p.lede { color: #aab4cc; margin: 0 0 18px; }
        .hint { border-left: 3px solid #66b3ff; background: #0c1428; padding: 12px 14px; margin: 18px 0; border-radius: 6px; }
        .warn { border-left-color: #ffb84d; }
        table { width: 100%; border-collapse: collapse; background: #0a1122; border: 1px solid #1d2a47; }
        th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #1d2a47; vertical-align: top; word-break: break-word; }
        th { width: 240px; color: #9fb1d1; font-weight: 600; }
        code { color: #cfe3ff; }
        .small { color: #8d9ab5; font-size: 13px; margin-top: 16px; }
    </style>
</head>
<body>
<main>
    <h1>OAuth diagnostic</h1>
    <p class="lede">This page is signed by the error page and never displays the Discord client secret, tokens, authorization codes or cookies.</p>

    <div class="hint <?= ($errno !== 0 || $status === 0) ? 'warn' : '' ?>"><?= oauth_diag_e($hint) ?></div>

    <table>
        <?php foreach ($rows as $label => $value): ?>
            <tr><th><?= oauth_diag_e($label) ?></th><td><code><?= oauth_diag_e($value) ?></code></td></tr>
        <?php endforeach; ?>
    </table>

    <h2>Stored trace</h2>
    <?php if ($entries !== []): ?>
        <p><?= count($entries) ?> stored step<?= count($entries) === 1 ? '' : 's' ?> for this trace, oldest first. The last step is where it failed.</p>
        <?php foreach ($entries as $index => $entry): ?>
            <table style="margin-bottom: 12px;">
                <tr><th>Step</th><td><code><?= $index + 1 ?> / <?= count($entries) ?></code></td></tr>
                <?php foreach ($entry as $key => $value): ?>
                    <tr><th><?= oauth_diag_e($key) ?></th><td><code><?= oauth_diag_e((is_scalar($value) || $value === null) ? (string) $value : (string) json_encode($value)) ?></code></td></tr>
                <?php endforeach; ?>
            </table>
        <?php endforeach; ?>
    <?php else: ?>
        <p>No stored entry for this reference. The log may be empty, rotated, or storage may not be writable; the live probe above still ran.</p>
    <?php endif; ?>

    <p class="small">The probe uses a deliberately invalid authorization code. A <code>400 invalid_grant</code> is the healthy transport result; it is not a real sign-in. The stored trace, if present, describes the actual callback.</p>
</main>
</body>
</html>
