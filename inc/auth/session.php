<?php
declare(strict_types=1);

require_once __DIR__ . '/../version.php';
require_once __DIR__ . '/../crypto.php';

/**
 * ATASOFT ATC24 Radar - the 15-day signed-in session.
 *
 * The browser holds one opaque random token in an HttpOnly cookie. The database
 * holds only the configured digest of the token, so a stolen database file
 * cannot be turned into a working cookie. Expiry is fixed at sign-in time
 * (15 days by default):
 * extending it silently would defeat the operator's "sign in with Discord every
 * 15 days" rule.
 */

function atasoft_auth_cookie_name(): string
{
    return (string) atasoft_auth_config()['cookie_name'];
}

function atasoft_auth_token_hash(string $raw): string
{
    return atasoft_crypto_hash_hex($raw);
}

function atasoft_auth_is_verified(array $user): bool
{
    return ($user['verification_state'] ?? '') === 'verified' && !empty($user['roblox_id']);
}

/**
 * Email ownership is a separate proof from Bloxlink: Discord's `verified` flag
 * says Discord trusts the address, not that this controller can read it. The
 * radar asks for a 6-digit OTP and stores the receipt in email_confirmed_at.
 */
function atasoft_auth_email_verified(array $user): bool
{
    return trim((string) ($user['email'] ?? '')) !== ''
        && (int) ($user['email_confirmed_at'] ?? 0) > 0;
}

function atasoft_auth_email_required(array $user): bool
{
    return !atasoft_auth_email_verified($user);
}

/**
 * ATASOFT v6.1.8: a verified account still has to accept the current Terms of
 * Service and Privacy Policy revision before the radar opens. Discord sign-in
 * and Bloxlink verification establish WHO you are; this establishes that you
 * agreed to the rules, and the accepted revision stays on the account.
 */
function atasoft_auth_consent_version(): string
{
    return defined('ATASOFT_CONSENT_VERSION') ? (string) ATASOFT_CONSENT_VERSION : '2026-11-21';
}

function atasoft_auth_consent_required(array $user): bool
{
    if (!atasoft_auth_is_verified($user)) {
        return false;
    }
    $accepted = trim((string) ($user['tos_version'] ?? ''));
    $at = (int) ($user['tos_accepted_at'] ?? 0);
    return $at <= 0 || $accepted !== atasoft_auth_consent_version();
}

/** Records the acceptance and returns the refreshed user row (or null). */
function atasoft_auth_accept_consent(int $userId): ?array
{
    if ($userId <= 0) {
        return null;
    }
    try {
        $pdo = atasoft_auth_db();
        $pdo->prepare('UPDATE users SET tos_version = ?, tos_accepted_at = ?, updated_at = ? WHERE id = ?')
            ->execute([atasoft_auth_consent_version(), time(), time(), $userId]);
        $auth = atasoft_auth_current(true);
        $user = $auth ? $auth['user'] : null;
        if ($user && (int) ($user['tos_accepted_at'] ?? 0) > 0) {
            return $user;
        }
        $stmt = $pdo->prepare('SELECT * FROM users WHERE id = ?');
        $stmt->execute([$userId]);
        $row = $stmt->fetch();
        return is_array($row) ? $row : null;
    } catch (Throwable $e) {
        return null;
    }
}

function atasoft_auth_public_user(array $user): array
{
    return [
        'id' => (int) ($user['id'] ?? 0),
        'discord_id' => (string) ($user['discord_id'] ?? ''),
        'username' => (string) ($user['username'] ?? ''),
        'global_name' => (string) ($user['global_name'] ?? ''),
        'avatar_url' => (string) ($user['avatar_url'] ?? ''),
        'avatar_decoration' => $user['avatar_decoration'] ? json_decode((string) $user['avatar_decoration'], true) : null,
        'discord_created_at' => (string) ($user['discord_created_at'] ?? ''),
        'roblox_id' => (string) ($user['roblox_id'] ?? ''),
        'roblox_name' => (string) ($user['roblox_name'] ?? ''),
        'roblox_display_name' => (string) ($user['roblox_display_name'] ?? ''),
        'roblox_created' => (string) ($user['roblox_created'] ?? ''),
        'verified' => atasoft_auth_is_verified($user),
        'verification_state' => (string) ($user['verification_state'] ?? 'pending'),
        'email_verified' => atasoft_auth_email_verified($user),
        'email_masked' => function_exists('atasoft_auth_email_mask') ? atasoft_auth_email_mask((string) ($user['email'] ?? '')) : '',
        'mail_notifications' => (int) ($user['mail_notifications'] ?? 0) === 1,
        'consent_required' => atasoft_auth_consent_required($user),
        'consent_version' => (string) ($user['tos_version'] ?? ''),
    ];
}

function atasoft_auth_set_cookie(string $raw, int $expiresAt): void
{
    $config = atasoft_auth_config();
    $options = [
        'expires' => $expiresAt,
        'path' => '/',
        'secure' => (bool) $config['cookie_secure'],
        'httponly' => true,
        'samesite' => 'Lax',
    ];
    if (!headers_sent()) {
        setcookie((string) $config['cookie_name'], $raw, $options);
    }
    $_COOKIE[(string) $config['cookie_name']] = $raw;
}

function atasoft_auth_clear_cookie(): void
{
    $config = atasoft_auth_config();
    if (!headers_sent()) {
        setcookie((string) $config['cookie_name'], '', [
            'expires' => time() - 3600,
            'path' => '/',
            'secure' => (bool) $config['cookie_secure'],
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
    }
    unset($_COOKIE[(string) $config['cookie_name']]);
}

/**
 * Creates a session row and plants the cookie. Returns the raw token (for the
 * audit trail tests) but never logs it.
 *
 * @return array{token:string, csrf:string, expires_at:int}
 */
function atasoft_auth_session_create(int $userId): array
{
    $pdo = atasoft_auth_db();
    $config = atasoft_auth_config();
    $raw = bin2hex(random_bytes(32));
    $csrf = bin2hex(random_bytes(32));
    $now = time();
    $expires = $now + (int) $config['session_ttl'];

    $stmt = $pdo->prepare('INSERT INTO sessions
        (token_hash, user_id, csrf, created_at, expires_at, last_seen_at, ip_hash, ua_hash)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    $stmt->execute([
        atasoft_auth_token_hash($raw),
        $userId,
        $csrf,
        $now,
        $expires,
        $now,
        atasoft_auth_ip_hash(),
        atasoft_auth_ua_hash(),
    ]);
    if (function_exists('atasoft_security_log')) {
        atasoft_security_log('auth_success', [
            'user_id' => $userId,
            'expires_at' => $expires,
        ]);
    }

    // A user may keep a handful of devices, not an unlimited pile of sessions.
    $pdo->prepare('UPDATE sessions SET revoked_at = ?
        WHERE user_id = ? AND revoked_at IS NULL AND id NOT IN (
            SELECT id FROM sessions WHERE user_id = ? AND revoked_at IS NULL
            ORDER BY created_at DESC, id DESC LIMIT 8
        )')->execute([$now, $userId, $userId]);

    atasoft_auth_set_cookie($raw, $expires);
    return ['token' => $raw, 'csrf' => $csrf, 'expires_at' => $expires];
}

/**
 * Raw session tokens sent with this request: the HttpOnly cookie, the desktop
 * Authorization: Bearer header and the desktop X-ATASOFT-KEY header (the same
 * paired session token the public API already accepts, for hosts that strip
 * Authorization or a manual Cookie header). Used by both authentication and
 * logout so a header-authenticated session is revoked like a cookie session.
 * POST still requires that session's CSRF token.
 *
 * @return list<string>
 */
function atasoft_auth_request_tokens(): array
{
    $config = atasoft_auth_config();
    $tokens = [];
    $cookieToken = (string) ($_COOKIE[(string) $config['cookie_name']] ?? '');
    if (preg_match('/^[a-f0-9]{64}$/', $cookieToken)) {
        $tokens[] = strtolower($cookieToken);
    }
    $authorization = (string) ($_SERVER['HTTP_AUTHORIZATION'] ?? '');
    if ($authorization === '' && function_exists('getallheaders')) {
        foreach (getallheaders() as $name => $value) {
            if (strcasecmp((string) $name, 'Authorization') === 0) {
                $authorization = (string) $value;
                break;
            }
        }
    }
    if ($authorization === '') {
        $authorization = (string) ($_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
    }
    if (preg_match('/^Bearer\s+([a-f0-9]{64})$/i', trim($authorization), $match)) {
        $bearerToken = strtolower($match[1]);
        if (!in_array($bearerToken, $tokens, true)) {
            $tokens[] = $bearerToken;
        }
    }
    $desktopKey = trim((string) ($_SERVER['HTTP_X_ATASOFT_KEY'] ?? ''));
    if (preg_match('/^[a-f0-9]{64}$/i', $desktopKey)) {
        $keyToken = strtolower($desktopKey);
        if (!in_array($keyToken, $tokens, true)) {
            $tokens[] = $keyToken;
        }
    }
    return $tokens;
}

function atasoft_auth_storage_failed(?bool $mark = null): bool
{
    static $failed = false;
    if ($mark !== null) {
        $failed = $mark;
    }
    return $failed;
}

/** The signed-in pair, or null. Cached for the duration of one request. */
function atasoft_auth_current(bool $reload = false): ?array
{
    static $cached = null;
    static $loaded = false;
    if ($loaded && !$reload) {
        return $cached;
    }
    $loaded = true;
    $cached = null;
    atasoft_auth_storage_failed(false);

    $config = atasoft_auth_config();
    // The desktop client keeps the paired session token in DPAPI storage and
    // sends it on every request. On some Apache/FPM setups a manual Cookie
    // header is stripped, or the browser still has an expired cookie from an
    // older pairing while the desktop holds a fresh token. Collect both and
    // try each: the first valid session wins. POST still requires that
    // session's CSRF token, so this does not weaken the write path.
    $candidates = atasoft_auth_request_tokens();
    if ($candidates === []) {
        return null;
    }

    try {
        $pdo = atasoft_auth_db();
        $stmt = $pdo->prepare('SELECT
                s.id AS session_id, s.csrf, s.created_at AS session_created_at,
                s.expires_at, s.last_seen_at,
                u.*
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?');
        $row = false;
        foreach ($candidates as $raw) {
            $stmt->execute([atasoft_auth_token_hash($raw), time()]);
            $row = $stmt->fetch();
            if ($row) break;
        }
        if (!$row) {
            return null;
        }
        if ((int) $row['last_seen_at'] < time() - 60) {
            $pdo->prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?')
                ->execute([time(), (int) $row['session_id']]);
        }
        $session = [
            'id' => (int) $row['session_id'],
            'csrf' => (string) $row['csrf'],
            'created_at' => (int) $row['session_created_at'],
            'expires_at' => (int) $row['expires_at'],
            'last_seen_at' => (int) $row['last_seen_at'],
        ];
        $user = $row;
        unset($user['session_id'], $user['csrf'], $user['session_created_at'], $user['expires_at'], $user['last_seen_at']);
        $cached = ['session' => $session, 'user' => $user];
        return $cached;
    } catch (Throwable $e) {
        atasoft_auth_storage_failed(true);
        return null;
    }
}

function atasoft_auth_user(): ?array
{
    $auth = atasoft_auth_current();
    return $auth ? $auth['user'] : null;
}

/** Revokes every session token sent with this request (cookie and/or Bearer). */
function atasoft_auth_session_destroy(): void
{
    $tokens = atasoft_auth_request_tokens();
    if ($tokens !== []) {
        try {
            $pdo = atasoft_auth_db();
            $stmt = $pdo->prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL');
            foreach ($tokens as $raw) {
                $stmt->execute([time(), atasoft_auth_token_hash($raw)]);
            }
        } catch (Throwable $e) {
            // Clearing the cookie is still the important half.
        }
    }
    atasoft_auth_clear_cookie();
}

/**
 * Browser sessions that are still valid for the account management page.
 * Only non-secret metadata is returned; token hashes never leave this query.
 *
 * @return array<int, array{id:int,created_at:int,last_seen_at:int,expires_at:int}>
 */
function atasoft_auth_active_sessions(int $userId): array
{
    if ($userId <= 0) {
        return [];
    }
    try {
        $stmt = atasoft_auth_db()->prepare(
            'SELECT id, created_at, last_seen_at, expires_at
             FROM sessions
             WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
             ORDER BY last_seen_at DESC, id DESC
             LIMIT 20'
        );
        $stmt->execute([$userId, time()]);
        $out = [];
        foreach ($stmt->fetchAll() as $row) {
            $out[] = [
                'id' => (int) $row['id'],
                'created_at' => (int) $row['created_at'],
                'last_seen_at' => (int) $row['last_seen_at'],
                'expires_at' => (int) $row['expires_at'],
            ];
        }
        return $out;
    } catch (Throwable $e) {
        return [];
    }
}

/** Revoke every other browser session; the current one stays signed in. */
function atasoft_auth_revoke_other_sessions(int $userId, int $keepSessionId): int
{
    if ($userId <= 0) {
        return 0;
    }
    try {
        $stmt = atasoft_auth_db()->prepare(
            'UPDATE sessions SET revoked_at = ?
             WHERE user_id = ? AND revoked_at IS NULL AND id <> ?'
        );
        $stmt->execute([time(), $userId, $keepSessionId]);
        return max(0, (int) $stmt->rowCount());
    } catch (Throwable $e) {
        return 0;
    }
}

/** Revoke every browser session, including the current one. */
function atasoft_auth_revoke_all_sessions(int $userId): int
{
    if ($userId <= 0) {
        return 0;
    }
    try {
        $stmt = atasoft_auth_db()->prepare(
            'UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL'
        );
        $stmt->execute([time(), $userId]);
        return max(0, (int) $stmt->rowCount());
    } catch (Throwable $e) {
        return 0;
    }
}

function atasoft_auth_require_page(bool $allowUnverified = false, bool $allowUnconsented = false, bool $allowUnverifiedEmail = false): array
{
    $auth = atasoft_auth_current();
    $next = (string) ($_SERVER['REQUEST_URI'] ?? '/');
    if ($next === '' || $next[0] !== '/' || str_starts_with($next, '//')) {
        $next = '/';
    }
    if (!$auth) {
        atasoft_auth_redirect('/login?next=' . rawurlencode($next));
    }
    if (!$allowUnverified && !atasoft_auth_is_verified($auth['user'])) {
        atasoft_auth_redirect('/verify?next=' . rawurlencode($next));
    }
    if (!$allowUnverifiedEmail && atasoft_auth_email_required($auth['user'])) {
        atasoft_auth_redirect('/verify-email?next=' . rawurlencode($next));
    }
    if (!$allowUnverified && !$allowUnconsented && atasoft_auth_consent_required($auth['user'])) {
        atasoft_auth_redirect('/consent?next=' . rawurlencode($next));
    }
    return $auth;
}

function atasoft_auth_require_api(bool $allowUnverified = false, bool $allowUnconsented = false, bool $allowUnverifiedEmail = false): array
{
    $auth = atasoft_auth_current();
    $apiPath = (string) (parse_url((string) ($_SERVER['REQUEST_URI'] ?? ''), PHP_URL_PATH) ?? '');
    if (!$auth) {
        if (atasoft_auth_storage_failed()) {
            if (function_exists('atasoft_security_log')) {
                atasoft_security_log('api_auth_failed', ['reason' => 'storage_unavailable', 'path' => substr($apiPath, 0, 160)], null, 2);
            }
            atasoft_auth_json_error('storage_unavailable', 'The account service is temporarily unavailable. Try again in a moment.', 503);
        }
        if (function_exists('atasoft_security_log')) {
            atasoft_security_log('api_auth_failed', ['reason' => 'login_required', 'path' => substr($apiPath, 0, 160)], null, 2);
        }
        atasoft_auth_json_error('login_required', 'Sign in with Discord to use the radar.', 401);
    }
    if (!$allowUnverified && !atasoft_auth_is_verified($auth['user'])) {
        if (function_exists('atasoft_security_log')) {
            atasoft_security_log('api_auth_failed', ['reason' => 'verification_required', 'user_id' => (int) ($auth['user']['id'] ?? 0), 'path' => substr($apiPath, 0, 160)], null, 2);
        }
        atasoft_auth_json_error('verification_required', 'Join the ATASOFT Discord server and verify with Bloxlink first.', 403, [
            'verify_url' => '/verify',
        ]);
    }
    if (!$allowUnverifiedEmail && atasoft_auth_email_required($auth['user'])) {
        if (function_exists('atasoft_security_log')) {
            atasoft_security_log('api_auth_failed', ['reason' => 'email_verification_required', 'user_id' => (int) ($auth['user']['id'] ?? 0), 'path' => substr($apiPath, 0, 160)], null, 2);
        }
        atasoft_auth_json_error('email_verification_required', 'Verify the email address on your account before using the radar.', 403, [
            'email_verify_url' => '/verify-email',
        ]);
    }
    if (!$allowUnverified && !$allowUnconsented && atasoft_auth_consent_required($auth['user'])) {
        if (function_exists('atasoft_security_log')) {
            atasoft_security_log('api_auth_failed', ['reason' => 'consent_required', 'user_id' => (int) ($auth['user']['id'] ?? 0), 'path' => substr($apiPath, 0, 160)], null, 2);
        }
        atasoft_auth_json_error('consent_required', 'Accept the Terms of Service and Privacy Policy before using the radar.', 403, [
            'consent_url' => '/consent',
        ]);
    }
    if (function_exists('atasoft_security_log')) {
        atasoft_security_log('api_auth_success', [
            'user_id' => (int) ($auth['user']['id'] ?? 0),
            'path' => substr($apiPath, 0, 160),
        ], null, 30);
    }
    return $auth;
}

function atasoft_auth_csrf(array $auth): string
{
    return (string) ($auth['session']['csrf'] ?? '');
}

/** POST/PUT/DELETE gate: same origin AND the per-session CSRF token. */
function atasoft_auth_require_csrf(array $auth, bool $requireOrigin = true): void
{
    $path = substr((string) parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH), 0, 160);
    if ($requireOrigin && !atasoft_auth_same_origin()) {
        if (function_exists('atasoft_security_log')) {
            atasoft_security_log('forbidden_origin', ['path' => $path, 'method' => (string) ($_SERVER['REQUEST_METHOD'] ?? '')], null, 5);
        }
        atasoft_auth_json_error('forbidden_origin', 'This action is only accepted from ATC24 Radar.', 403);
    }
    $sent = (string) ($_SERVER['HTTP_X_ATASOFT_CSRF'] ?? ($_POST['csrf'] ?? ''));
    $known = atasoft_auth_csrf($auth);
    if ($known === '' || $sent === '' || !hash_equals($known, $sent)) {
        if (function_exists('atasoft_security_log')) {
            atasoft_security_log('csrf_failed', ['path' => $path, 'method' => (string) ($_SERVER['REQUEST_METHOD'] ?? '')], null, 5);
        }
        atasoft_auth_json_error('csrf_failed', 'Your security token is missing or expired. Reload the page.', 403);
    }
}

/** Sanitises the post-login destination: an internal path, never a URL. */
function atasoft_auth_safe_next(?string $next): string
{
    $next = trim((string) $next);
    if ($next === '' || $next[0] !== '/' || str_starts_with($next, '//') || str_contains($next, '\\')) {
        return '/';
    }
    if (preg_match('/[\x00-\x1F\x7F]/', $next)) {
        return '/';
    }
    return substr($next, 0, 200);
}
