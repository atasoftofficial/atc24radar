<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar v8.4.3 - desktop device pairing and session endpoint.
 *
 * The desktop app opens the system browser; this endpoint only ever sees a
 * SHA-256 challenge, never the verifier. The browser-side approval lives in
 * /desktop-auth. A single-use code + the verifier are exchanged here for an
 * ordinary revocable session cookie token, which the app stores with DPAPI.
 *
 *   POST ?action=start     {challenge,state,device} -> auth_url
 *   POST ?action=poll      {state,verifier}         -> pending|ready+code
 *   POST ?action=exchange  {code,verifier,app_version} -> token + user
 *   POST ?action=session   Authorization: Bearer ... -> user (restore)
 *   POST ?action=revoke    Authorization: Bearer ... -> revoked
 *
 * No password, OAuth token or Discord secret is ever sent to the app.
 */

require_once __DIR__ . '/../../inc/waf-boot.php';
require_once __DIR__ . '/../../inc/desktop.php';

header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex, nofollow');
header('Referrer-Policy: no-referrer');

// A broken SQLite path, a read-only storage directory or an old schema must not
// turn into a host-branded HTML 503 page. The app can only show an actionable
// message when the endpoint answers JSON; the server log keeps the detail.
set_exception_handler(static function (Throwable $e): void {
    error_log('atc24 desktop auth: ' . $e->getMessage());
    atasoft_desktop_json([
        'ok' => false,
        'error' => 'storage_unavailable',
        'message' => 'The sign-in store is unavailable. Check the website storage permissions and error log, then try again.',
    ], 503);
});

$method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
$action = strtolower(trim((string) ($_GET['action'] ?? '')));
if ($method !== 'POST') {
    atasoft_desktop_json(['ok' => false, 'error' => 'method_not_allowed'], 405);
}
if (!in_array($action, ['start', 'poll', 'exchange', 'session', 'revoke'], true)) {
    atasoft_desktop_json(['ok' => false, 'error' => 'unknown_action'], 404);
}

atasoft_desktop_migrate();
$ipBucket = 'desktop_' . $action . ':' . atasoft_auth_ip_hash();
$limits = ['start' => [12, 60], 'poll' => [90, 60], 'exchange' => [20, 60], 'session' => [120, 60], 'revoke' => [10, 60]];
[$limit, $window] = $limits[$action];
if (!atasoft_auth_rate_limit($ipBucket, $limit, $window)) {
    atasoft_desktop_json(['ok' => false, 'error' => 'rate_limited', 'message' => 'Too many requests. Try again in a minute.'], 429);
}

$body = atasoft_desktop_body();

if ($action === 'start') {
    $challenge = strtolower(trim((string) ($body['challenge'] ?? '')));
    $state = strtolower(trim((string) ($body['state'] ?? '')));
    $device = (string) ($body['device'] ?? 'Windows PC');
    $result = atasoft_desktop_start($challenge, $state, $device);
    if ($result === null) {
        atasoft_desktop_json(['ok' => false, 'error' => 'invalid_request'], 400);
    }
    atasoft_desktop_json(['ok' => true] + $result);
}

if ($action === 'poll') {
    $state = strtolower(trim((string) ($body['state'] ?? '')));
    $verifier = strtolower(trim((string) ($body['verifier'] ?? '')));
    $result = atasoft_desktop_poll($state, $verifier);
    if ($result === null) {
        atasoft_desktop_json(['ok' => false, 'error' => 'invalid_pair'], 400);
    }
    atasoft_desktop_json(['ok' => true] + $result);
}

if ($action === 'exchange') {
    $code = strtolower(trim((string) ($body['code'] ?? '')));
    $verifier = strtolower(trim((string) ($body['verifier'] ?? '')));
    $appVersion = trim((string) ($body['app_version'] ?? '0.0.0'));
    $result = atasoft_desktop_exchange($code, $verifier, $appVersion);
    if ($result === null) {
        atasoft_desktop_json([
            'ok' => false,
            'error' => 'exchange_failed',
            'message' => 'This sign-in code is invalid or has expired. Start again from the app.',
        ], 401);
    }
    atasoft_desktop_json($result);
}

if ($action === 'session') {
    $token = '';
    $header = (string) ($_SERVER['HTTP_AUTHORIZATION'] ?? '');
    if (preg_match('/^Bearer\s+([a-f0-9]{64})$/i', $header, $m)) {
        $token = strtolower($m[1]);
    }
    if ($token === '') {
        $cookieName = atasoft_auth_cookie_name();
        $token = (string) ($_COOKIE[$cookieName] ?? '');
    }
    $user = atasoft_desktop_session_user($token);
    if ($user === null) {
        atasoft_desktop_json(['ok' => false, 'error' => 'login_required'], 401);
    }
    if (!atasoft_auth_is_verified($user) || atasoft_auth_email_required($user) || atasoft_auth_consent_required($user)) {
        atasoft_desktop_json([
            'ok' => false,
            'error' => 'account_incomplete',
            'message' => 'Finish verification, email confirmation and the Terms acceptance on the website.',
            'verify_url' => atasoft_desktop_origin() . '/verify',
            'email_url' => atasoft_desktop_origin() . '/verify-email',
            'consent_url' => atasoft_desktop_origin() . '/consent',
        ], 403);
    }
    atasoft_desktop_json([
        'ok' => true,
        'user' => atasoft_auth_public_user($user),
        'origin' => atasoft_desktop_origin(),
        'version' => atasoft_version(),
    ]);
}

if ($action === 'revoke') {
    $token = strtolower(trim((string) ($body['token'] ?? '')));
    if ($token === '') {
        $header = (string) ($_SERVER['HTTP_AUTHORIZATION'] ?? '');
        if (preg_match('/^Bearer\s+([a-f0-9]{64})$/i', $header, $m)) {
            $token = strtolower($m[1]);
        }
    }
    if (preg_match('/^[a-f0-9]{64}$/', $token)) {
        atasoft_auth_db()->prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL')
            ->execute([time(), atasoft_auth_token_hash($token)]);
    }
    atasoft_desktop_json(['ok' => true]);
}

atasoft_desktop_json(['ok' => false, 'error' => 'unknown_action'], 404);
