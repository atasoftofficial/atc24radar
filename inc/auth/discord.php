<?php
declare(strict_types=1);

require_once __DIR__ . '/../crypto.php';

/** ATASOFT ATC24 Radar - Discord OAuth 2.0 (identify, email, guilds.join). */

function atasoft_auth_discord_avatar_url(array $discordUser): string
{
    $id = preg_replace('/\D/', '', (string) ($discordUser['id'] ?? '')) ?? '';
    $hash = (string) ($discordUser['avatar'] ?? '');
    if ($id !== '' && $hash !== '') {
        $extension = str_starts_with($hash, 'a_') ? 'gif' : 'png';
        return 'https://cdn.discordapp.com/avatars/' . rawurlencode($id) . '/' . rawurlencode($hash)
            . '.' . $extension . '?size=128';
    }
    if ($id !== '' && ctype_digit($id)) {
        $index = (int) (((int) $id >> 22) % 6);
        return 'https://cdn.discordapp.com/embed/avatars/' . $index . '.png';
    }
    return '';
}

/** Discord snowflake -> the account's creation moment, ISO-8601 UTC. */
function atasoft_auth_discord_created_iso(string $id): ?string
{
    if (!ctype_digit($id)) {
        return null;
    }
    $milliseconds = ((int) $id >> 22) + 1420070400000;
    return gmdate('c', intdiv($milliseconds, 1000));
}

function atasoft_auth_oauth_state_cookie_name(): string
{
    return 'atasoft_oauth_state';
}

/**
 * Bind the one-time state to this browser. The state itself is already stored
 * server-side as a hash; this cookie is a second, independent proof that the
 * callback came back to the browser that started the flow. Without it an
 * attacker can start a login and send the authorize URL to a victim (login
 * CSRF). The cookie is short-lived, HttpOnly and scoped to the callback path.
 */
function atasoft_auth_oauth_state_cookie_set(string $state): void
{
    $config = atasoft_auth_config();
    $value = atasoft_crypto_hash_hex($state);
    if (!headers_sent()) {
        setcookie(atasoft_auth_oauth_state_cookie_name(), $value, [
            'expires' => time() + 600,
            'path' => '/login',
            'secure' => (bool) $config['cookie_secure'],
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
    }
    $_COOKIE[atasoft_auth_oauth_state_cookie_name()] = $value;
}

function atasoft_auth_oauth_state_cookie_clear(): void
{
    $config = atasoft_auth_config();
    if (!headers_sent()) {
        setcookie(atasoft_auth_oauth_state_cookie_name(), '', [
            'expires' => time() - 3600,
            'path' => '/login',
            'secure' => (bool) $config['cookie_secure'],
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
    }
    unset($_COOKIE[atasoft_auth_oauth_state_cookie_name()]);
}

function atasoft_auth_oauth_state_cookie_matches(string $state): bool
{
    $cookie = (string) ($_COOKIE[atasoft_auth_oauth_state_cookie_name()] ?? '');
    return preg_match('/^[a-f0-9]{64}$/', $cookie) === 1
        && hash_equals(atasoft_crypto_hash_hex($state), $cookie);
}

function atasoft_auth_discord_state_create(string $nextPath): string
{
    $config = atasoft_auth_config();
    $state = atasoft_crypto_token(32);
    $now = time();
    $pdo = atasoft_auth_db();
    $pdo->prepare('DELETE FROM oauth_states WHERE expires_at < ?')->execute([$now - 600]);
    $pdo->prepare('INSERT INTO oauth_states (state_hash, created_at, expires_at, next_path, ip_hash)
        VALUES (?, ?, ?, ?, ?)')->execute([
        atasoft_auth_token_hash($state),
        $now,
        $now + 600,
        atasoft_auth_safe_next($nextPath),
        atasoft_auth_ip_hash(),
    ]);
    return $state;
}

function atasoft_auth_discord_state_consume(string $state): ?array
{
    if (!preg_match('/^[a-f0-9]{64}$/', $state)) {
        return null;
    }
    $pdo = atasoft_auth_db();
    $hash = atasoft_auth_token_hash($state);
    $started = false;
    try {
        // BEGIN IMMEDIATE serialises two callbacks with the same state. The
        // second one waits, sees no row, and gets state_expired instead of
        // exchanging the same one-time code twice.
        if (!$pdo->inTransaction()) {
            $pdo->exec('BEGIN IMMEDIATE');
            $started = true;
        }
        $stmt = $pdo->prepare('SELECT * FROM oauth_states WHERE state_hash = ? AND expires_at > ?');
        $stmt->execute([$hash, time()]);
        $row = $stmt->fetch();
        if (!$row) {
            if ($started) {
                $pdo->exec('COMMIT');
            }
            return null;
        }
        $pdo->prepare('DELETE FROM oauth_states WHERE state_hash = ?')->execute([$hash]);
        if ($started) {
            $pdo->exec('COMMIT');
        }
        return $row;
    } catch (Throwable $e) {
        if ($started) {
            try {
                $pdo->exec('ROLLBACK');
            } catch (Throwable $ignored) {
                // The original failure is what matters.
            }
        }
        return null;
    }
}

function atasoft_auth_discord_authorize_url(string $state): string
{
    $config = atasoft_auth_config();
    $params = [
        'client_id' => $config['discord_client_id'],
        'response_type' => 'code',
        'redirect_uri' => $config['oauth_redirect_uri'],
        // guilds.join is the scope that lets the bot add the account to the
        // ATASOFT server in the same round trip as the sign-in.
        'scope' => 'guilds.join openid identify email',
        'state' => $state,
        'prompt' => 'consent',
    ];
    return rtrim((string) $config['discord_oauth_base'], '?')
        . (str_contains((string) $config['discord_oauth_base'], '?') ? '&' : '?')
        . http_build_query($params, '', '&', PHP_QUERY_RFC3986);
}

/** @return array{ok:bool, access_token:string, error:string, status:int, curl_errno:int, curl_error:string, transport:string, doh_url:?string, discord_error:string, discord_error_description:string} */
function atasoft_auth_discord_token(string $code): array
{
    $config = atasoft_auth_config();
    if (($config['oauth_redirect_uri_problem'] ?? '') !== '') {
        return [
            'ok' => false,
            'access_token' => '',
            'error' => 'redirect_uri_invalid',
            'status' => 0,
            'curl_errno' => 0,
            'curl_error' => '',
            'transport' => '',
            'doh_url' => null,
            'discord_error' => 'redirect_uri_invalid',
            'discord_error_description' => (string) $config['oauth_redirect_uri_problem'],
        ];
    }
    if (($config['discord_api_problem'] ?? '') !== '') {
        return [
            'ok' => false,
            'access_token' => '',
            'error' => 'endpoint_invalid',
            'status' => 0,
            'curl_errno' => 0,
            'curl_error' => '',
            'transport' => '',
            'doh_url' => null,
            'discord_error' => 'endpoint_invalid',
            'discord_error_description' => (string) $config['discord_api_problem'],
        ];
    }
    $url = rtrim((string) $config['discord_api_base'], '/') . '/oauth2/token';
    // Discord's token endpoint is form-urlencoded and its documented
    // authorization-code body is exactly these fields plus the client
    // credentials. Scopes belong on the authorization URL, not here.
    $body = http_build_query([
        'client_id' => $config['discord_client_id'],
        'client_secret' => $config['discord_client_secret'],
        'grant_type' => 'authorization_code',
        'code' => $code,
        'redirect_uri' => $config['oauth_redirect_uri'],
    ], '', '&', PHP_QUERY_RFC3986);

    $response = atasoft_auth_http('POST', $url, [
        'Content-Type: application/x-www-form-urlencoded',
    ], $body, 10);

    $discordError = is_array($response['json']) ? (string) ($response['json']['error'] ?? '') : '';
    $discordDescription = is_array($response['json']) ? (string) ($response['json']['error_description'] ?? '') : '';
    if ($response['status'] >= 200 && $response['status'] < 300 && is_array($response['json'])) {
        $token = (string) ($response['json']['access_token'] ?? '');
        if ($token !== '') {
            return [
                'ok' => true,
                'access_token' => $token,
                'error' => '',
                'status' => (int) $response['status'],
                'curl_errno' => (int) ($response['curl_errno'] ?? 0),
                'curl_error' => (string) ($response['curl_error'] ?? ''),
                'transport' => (string) ($response['transport'] ?? ''),
                'doh_url' => $response['doh_url'] ?? null,
                'discord_error' => '',
                'discord_error_description' => '',
            ];
        }
    }
    return [
        'ok' => false,
        'access_token' => '',
        'error' => 'exchange_' . (int) $response['status'],
        'status' => (int) $response['status'],
        'curl_errno' => (int) ($response['curl_errno'] ?? 0),
        'curl_error' => (string) ($response['curl_error'] ?? ''),
        'transport' => (string) ($response['transport'] ?? ''),
        'doh_url' => $response['doh_url'] ?? null,
        'discord_error' => substr($discordError, 0, 80),
        'discord_error_description' => substr($discordDescription, 0, 300),
    ];
}

function atasoft_auth_discord_me(string $accessToken): array
{
    $config = atasoft_auth_config();
    if (($config['discord_api_problem'] ?? '') !== '') {
        return ['ok' => false, 'user' => [], 'error' => 'endpoint_invalid', 'status' => 0];
    }
    $url = rtrim((string) $config['discord_api_base'], '/') . '/users/@me';
    $response = atasoft_auth_http('GET', $url, [
        'Authorization: Bearer ' . $accessToken,
    ], null, 8);
    if ($response['status'] === 200 && is_array($response['json']) && !empty($response['json']['id'])) {
        return ['ok' => true, 'user' => $response['json'], 'error' => '', 'status' => 200];
    }
    return [
        'ok' => false,
        'user' => [],
        'error' => 'user_' . (int) $response['status'],
        'status' => (int) $response['status'],
        'curl_errno' => (int) ($response['curl_errno'] ?? 0),
        'curl_error' => (string) ($response['curl_error'] ?? ''),
        'transport' => (string) ($response['transport'] ?? ''),
    ];
}

/**
 * PUT /guilds/{guild}/members/{user} - the half of guilds.join Discord will not
 * do from the OAuth token alone: it needs the ATASOFT bot's token, with the bot
 * already in the server. When the operator has not configured that token the
 * sign-in still succeeds; the Bloxlink check remains the authoritative gate and
 * the verify screen asks the user to join manually.
 *
 * @return array{ok:bool, skipped:bool, error:string}
 */
function atasoft_auth_discord_join(string $discordUserId, string $accessToken): array
{
    $config = atasoft_auth_config();
    if (($config['discord_bot_token'] ?? '') === '') {
        return ['ok' => false, 'skipped' => true, 'error' => 'bot_token_missing'];
    }
    if (!ctype_digit($discordUserId)) {
        return ['ok' => false, 'skipped' => false, 'error' => 'bad_user'];
    }
    if (($config['discord_api_problem'] ?? '') !== '') {
        return ['ok' => false, 'skipped' => false, 'error' => 'endpoint_invalid'];
    }
    $url = rtrim((string) $config['discord_api_base'], '/')
        . '/guilds/' . rawurlencode((string) $config['discord_guild_id'])
        . '/members/' . rawurlencode($discordUserId);
    $response = atasoft_auth_http('PUT', $url, [
        'Authorization: Bot ' . $config['discord_bot_token'],
        'Content-Type: application/json',
    ], json_encode(['access_token' => $accessToken]), 10);
    if ($response['status'] === 201 || $response['status'] === 204 || $response['status'] === 200) {
        return ['ok' => true, 'skipped' => false, 'error' => ''];
    }
    return ['ok' => false, 'skipped' => false, 'error' => 'join_' . (int) $response['status']];
}

function atasoft_auth_discord_upsert(array $discordUser): array
{
    $pdo = atasoft_auth_db();
    $now = time();
    $id = preg_replace('/\D/', '', (string) ($discordUser['id'] ?? '')) ?? '';
    if ($id === '') {
        throw new RuntimeException('Discord did not return an account id.');
    }
    $decoration = null;
    if (isset($discordUser['avatar_decoration_data']) && is_array($discordUser['avatar_decoration_data'])) {
        $asset = (string) ($discordUser['avatar_decoration_data']['asset'] ?? '');
        $decoration = [
            'asset' => $asset,
            'sku_id' => (string) ($discordUser['avatar_decoration_data']['sku_id'] ?? ''),
            'url' => $asset !== ''
                ? 'https://cdn.discordapp.com/avatar-decoration-presets/' . rawurlencode($asset) . '.png'
                : '',
        ];
    }
    $row = [
        'discord_id' => $id,
        'username' => substr((string) ($discordUser['username'] ?? ''), 0, 64),
        'global_name' => substr((string) ($discordUser['global_name'] ?? ''), 0, 64),
        'discriminator' => substr((string) ($discordUser['discriminator'] ?? ''), 0, 8),
        'avatar' => substr((string) ($discordUser['avatar'] ?? ''), 0, 128),
        'avatar_url' => atasoft_auth_discord_avatar_url($discordUser),
        'avatar_decoration' => $decoration === null ? null : json_encode($decoration, JSON_UNESCAPED_SLASHES),
        'email' => substr((string) ($discordUser['email'] ?? ''), 0, 200),
        'email_verified' => !empty($discordUser['verified']) ? 1 : 0,
        'discord_created_at' => atasoft_auth_discord_created_iso($id),
    ];

    $pdo->prepare('INSERT INTO users
        (discord_id, username, global_name, discriminator, avatar, avatar_url, avatar_decoration,
         email, email_verified, discord_created_at, created_at, updated_at, last_login_at)
        VALUES (:discord_id, :username, :global_name, :discriminator, :avatar, :avatar_url, :avatar_decoration,
         :email, :email_verified, :discord_created_at, :now, :now, :now)
        ON CONFLICT(discord_id) DO UPDATE SET
            username = excluded.username,
            global_name = excluded.global_name,
            discriminator = excluded.discriminator,
            avatar = excluded.avatar,
            avatar_url = excluded.avatar_url,
            avatar_decoration = excluded.avatar_decoration,
            -- A later OAuth response must not erase a manual address or turn a
            -- changed Discord address into a trusted one: a different non-empty
            -- address starts a fresh OTP, and an empty provider value keeps the
            -- address already on the account.
            email = CASE WHEN length(excluded.email) > 0 THEN excluded.email ELSE users.email END,
            email_verified = CASE WHEN length(excluded.email) > 0 THEN excluded.email_verified ELSE users.email_verified END,
            email_confirmed_at = CASE
                WHEN length(excluded.email) > 0 AND users.email IS NOT excluded.email THEN 0
                ELSE users.email_confirmed_at END,
            email_otp_hash = CASE
                WHEN length(excluded.email) > 0 AND users.email IS NOT excluded.email THEN NULL
                ELSE users.email_otp_hash END,
            email_otp_expires = CASE
                WHEN length(excluded.email) > 0 AND users.email IS NOT excluded.email THEN 0
                ELSE users.email_otp_expires END,
            email_otp_sent_at = CASE
                WHEN length(excluded.email) > 0 AND users.email IS NOT excluded.email THEN 0
                ELSE users.email_otp_sent_at END,
            email_otp_attempts = CASE
                WHEN length(excluded.email) > 0 AND users.email IS NOT excluded.email THEN 0
                ELSE users.email_otp_attempts END,
            discord_created_at = excluded.discord_created_at,
            updated_at = excluded.updated_at,
            last_login_at = excluded.last_login_at')
        ->execute(array_merge($row, ['now' => $now]));

    $stmt = $pdo->prepare('SELECT * FROM users WHERE discord_id = ?');
    $stmt->execute([$id]);
    $fresh = $stmt->fetch();
    if (!$fresh) {
        throw new RuntimeException('The account could not be stored.');
    }
    return $fresh;
}
