<?php
declare(strict_types=1);

require_once __DIR__ . '/../crypto.php';

/**
 * ATASOFT ATC24 Radar - runtime configuration for the sign-in layer.
 *
 * The credentials themselves live in inc/secrets/credentials.php, which is
 * git-ignored and denied over HTTP (inc/secrets/.htaccess). This file only
 * defines the non-secret shape of the configuration and lets a test run point
 * the same code at a fake Discord/Bloxlink/Roblox host through environment
 * variables - so the shipped code path is what the tests exercise, not a copy.
 *
 * Nothing in here is ever printed to the browser. The login page only says
 * whether the server is configured; it never reveals a value.
 */

function atasoft_auth_env(string $name, ?string $default = null): ?string
{
    $value = getenv($name);
    if ($value === false || $value === '') {
        return $default;
    }
    return $value;
}

/**
 * Production is the default, including when ATASOFT_ENV is absent. Only an
 * explicit local/test value may enable a loopback provider endpoint; an unknown
 * value fails closed as production. This keeps a stale .env or a copied test
 * configuration from ever sending a real API key to 127.0.0.1 in production.
 */
function atasoft_auth_environment(): string
{
    $value = strtolower(trim((string) atasoft_auth_env('ATASOFT_ENV', 'production')));
    return in_array($value, ['local', 'test', 'testing', 'development', 'dev'], true)
        ? $value
        : 'production';
}

function atasoft_auth_is_test_environment(): bool
{
    return atasoft_auth_environment() !== 'production';
}

/**
 * Discord compares redirect_uri byte for byte. Return an empty string only for
 * a value that is exactly the public origin plus /login; anything else gets a
 * short reason that can be logged without exposing a secret.
 */
function atasoft_auth_redirect_uri_problem(string $uri, string $origin): string
{
    $uri = trim($uri);
    $origin = trim($origin);
    if ($uri === '' || $origin === '') {
        return 'empty';
    }
    $parts = parse_url($uri);
    $originParts = parse_url($origin);
    if (!is_array($parts) || !is_array($originParts)) {
        return 'malformed';
    }
    if (empty($parts['scheme']) || empty($parts['host'])) {
        return 'uri_scheme_or_host_missing';
    }
    if (empty($originParts['scheme']) || empty($originParts['host'])) {
        return 'origin_scheme_or_host_missing';
    }

    $scheme = strtolower((string) $parts['scheme']);
    $originScheme = strtolower((string) $originParts['scheme']);
    if (!in_array($scheme, ['http', 'https'], true)) {
        return 'unsupported_scheme';
    }
    if ($scheme !== $originScheme) {
        return 'scheme_mismatch';
    }
    if (strcasecmp((string) $parts['host'], (string) $originParts['host']) !== 0) {
        return 'host_mismatch';
    }
    $port = (int) ($parts['port'] ?? ($scheme === 'https' ? 443 : 80));
    $originPort = (int) ($originParts['port'] ?? ($originScheme === 'https' ? 443 : 80));
    if ($port !== $originPort) {
        return 'port_mismatch';
    }
    if (isset($parts['user']) || isset($parts['pass'])) {
        return 'credentials_not_allowed';
    }
    if (isset($parts['query']) || isset($parts['fragment'])) {
        return 'query_or_fragment';
    }

    $loopback = in_array(strtolower((string) $parts['host']), ['localhost', '127.0.0.1', '::1', '[::1]'], true);
    if ($loopback && !atasoft_auth_is_test_environment()) {
        return 'loopback_not_allowed';
    }
    if ($scheme === 'http' && !$loopback) {
        return 'https_required';
    }
    if (($parts['path'] ?? '') !== '/login') {
        return 'path_must_be_login';
    }
    if (rtrim($origin, '/') . '/login' !== $uri) {
        return 'not_exact';
    }
    return '';
}

/**
 * Keep provider calls on their documented HTTPS origins. The endpoint bases
 * are env-overridable for the local fake-provider tests; without this check a
 * typo or a stale override could send a client secret/API key to another host,
 * or make the OAuth callback wait on an unrelated endpoint. Loopback is allowed
 * only for the test servers (the production defaults never use it).
 */
function atasoft_auth_endpoint_problem(string $url, array $allowedHosts, array $allowedPaths): string
{
    $url = trim($url);
    if ($url === '') {
        return 'empty';
    }
    $parts = parse_url($url);
    if (!is_array($parts)) {
        return 'malformed';
    }
    $scheme = strtolower((string) ($parts['scheme'] ?? ''));
    $host = strtolower((string) ($parts['host'] ?? ''));
    if ($scheme === '' || $host === '') {
        return 'scheme_or_host_missing';
    }
    if (!in_array($scheme, ['http', 'https'], true)) {
        return 'unsupported_scheme';
    }
    if (isset($parts['user']) || isset($parts['pass'])) {
        return 'credentials_not_allowed';
    }
    if (isset($parts['query']) || isset($parts['fragment'])) {
        return 'query_or_fragment_not_allowed';
    }

    // A loopback provider is a test fixture, never a production endpoint.
    if (in_array($host, ['localhost', '127.0.0.1', '::1', '[::1]'], true)) {
        return atasoft_auth_is_test_environment() ? '' : 'loopback_not_allowed';
    }
    if ($scheme !== 'https') {
        return 'https_required';
    }
    if (isset($parts['port']) && (int) $parts['port'] !== 443) {
        return 'port_not_allowed';
    }
    if (!in_array($host, $allowedHosts, true)) {
        return 'host_not_allowed';
    }

    $path = (string) ($parts['path'] ?? '');
    $path = '/' . ltrim($path, '/');
    if ($path !== '/') {
        $path = rtrim($path, '/');
    }
    if (!in_array($path, $allowedPaths, true)) {
        return 'path_not_allowed';
    }
    return '';
}

/**
 * The Roblox fallback runs on a host outside Turkey, so it is a separate
 * endpoint from the direct API and gets its own validation. HTTPS only; no
 * credentials, query, fragment or non-root path. Loopback is a test fixture,
 * never a production relay.
 */
function atasoft_auth_relay_problem(string $url): string
{
    $url = trim($url);
    if ($url === '') {
        return 'empty';
    }
    $parts = parse_url($url);
    if (!is_array($parts)) {
        return 'malformed';
    }
    $scheme = strtolower((string) ($parts['scheme'] ?? ''));
    $host = strtolower((string) ($parts['host'] ?? ''));
    if ($scheme === '' || $host === '') {
        return 'scheme_or_host_missing';
    }
    if (!in_array($scheme, ['http', 'https'], true)) {
        return 'unsupported_scheme';
    }
    if (isset($parts['user']) || isset($parts['pass'])) {
        return 'credentials_not_allowed';
    }
    if (isset($parts['query']) || isset($parts['fragment'])) {
        return 'query_or_fragment_not_allowed';
    }
    if (in_array($host, ['localhost', '127.0.0.1', '::1', '[::1]'], true)) {
        return atasoft_auth_is_test_environment() ? '' : 'loopback_not_allowed';
    }
    if ($scheme !== 'https') {
        return 'https_required';
    }
    if (isset($parts['port']) && (int) $parts['port'] !== 443) {
        return 'port_not_allowed';
    }
    $path = (string) ($parts['path'] ?? '');
    $path = '/' . ltrim($path, '/');
    if ($path !== '/') {
        $path = rtrim($path, '/');
    }
    if ($path !== '/') {
        return 'path_not_allowed';
    }
    return '';
}

function atasoft_auth_config(bool $reload = false): array
{
    static $config = null;
    if ($config !== null && !$reload) {
        return $config;
    }

    $defaults = [
        'app_origin' => 'https://atc24radar.atasoft.xyz',
        'cookie_name' => 'atasoft_session',
        'session_days' => 15,
        'oauth_redirect_uri' => '',
        'discord_client_id' => '',
        'discord_client_secret' => '',
        'discord_guild_id' => '1568873323264483339',
        'discord_invite' => 'https://discord.gg/ZMTC96wSx4',
        'discord_bot_token' => '',
        'discord_api_base' => 'https://discord.com/api',
        'discord_oauth_base' => 'https://discord.com/oauth2/authorize',
        'discord_issuer' => 'https://discord.com',
        'bloxlink_api_key' => '',
        'bloxlink_guild_id' => '1568873323264483339',
        'bloxlink_api_base' => 'https://api.blox.link',
        'roblox_api_base' => 'https://users.roblox.com',
        // Public read-only mirrors of users.roblox.com. The profile read races
        // these in parallel; the first valid JSON profile wins. No credentials
        // are sent to any of them.
        'roblox_roproxy_base' => 'https://users.roproxy.com',
        'roblox_ff_roproxy_base' => 'https://users.ff-roproxy.com',
        'roblox_rotunnel_base' => 'https://users.rotunnel.com',
        // Last resort only: AllOrigins is tried after every direct/mirror route
        // has failed, twice with a configurable delay between attempts.
        'roblox_allorigins_base' => 'https://api.allorigins.win/raw',
        'roblox_allorigins_retry_delay_ms' => 5000,
        'ip_pepper' => '',
        'cookie_secure' => null,
    ];

    if (!defined('ATASOFT_ATC24RADAR')) {
        define('ATASOFT_ATC24RADAR', true);
    }

    $secretsFile = atasoft_auth_env(
        'ATASOFT_SECRETS_FILE',
        dirname(__DIR__) . DIRECTORY_SEPARATOR . 'secrets' . DIRECTORY_SEPARATOR . 'credentials.php'
    );

    $fromFile = [];
    if ($secretsFile !== null && is_readable($secretsFile)) {
        $loaded = require $secretsFile;
        if (is_array($loaded)) {
            $fromFile = $loaded;
        }
        // A shared host can leave the credential file readable by every local
        // account. Log it once per request; the value is never printed.
        if (DIRECTORY_SEPARATOR === '/') {
            $permissions = @fileperms($secretsFile);
            if (is_int($permissions) && ($permissions & 0004) !== 0) {
                error_log('ATASOFT security: secrets file is world-readable; chmod 600 ' . $secretsFile);
            }
        }
    }

    $config = array_merge($defaults, $fromFile);
    foreach ($config as $key => $value) {
        if (is_string($value)) {
            $config[$key] = trim($value);
        }
    }

    // Environment overrides are intentionally limited to the keys a test or a
    // split-domain deployment may need. They never include a secret that the
    // page could echo.
    $envMap = [
        'app_origin' => 'ATASOFT_APP_ORIGIN',
        'cookie_name' => 'ATASOFT_COOKIE_NAME',
        'session_days' => 'ATASOFT_SESSION_DAYS',
        'oauth_redirect_uri' => 'ATASOFT_OAUTH_REDIRECT_URI',
        'discord_client_id' => 'ATASOFT_DISCORD_CLIENT_ID',
        'discord_client_secret' => 'ATASOFT_DISCORD_CLIENT_SECRET',
        'discord_guild_id' => 'ATASOFT_DISCORD_GUILD_ID',
        'discord_invite' => 'ATASOFT_DISCORD_INVITE',
        'discord_bot_token' => 'ATASOFT_DISCORD_BOT_TOKEN',
        'discord_api_base' => 'ATASOFT_DISCORD_API_BASE',
        'discord_oauth_base' => 'ATASOFT_DISCORD_OAUTH_BASE',
        'discord_issuer' => 'ATASOFT_DISCORD_ISSUER',
        'bloxlink_api_key' => 'ATASOFT_BLOXLINK_API_KEY',
        'bloxlink_guild_id' => 'ATASOFT_BLOXLINK_GUILD_ID',
        'bloxlink_api_base' => 'ATASOFT_BLOXLINK_API_BASE',
        'roblox_api_base' => 'ATASOFT_ROBLOX_API_BASE',
        'roblox_roproxy_base' => 'ATASOFT_ROBLOX_ROPROXY_BASE',
        'roblox_ff_roproxy_base' => 'ATASOFT_ROBLOX_FF_ROPROXY_BASE',
        'roblox_rotunnel_base' => 'ATASOFT_ROBLOX_ROTUNNEL_BASE',
        'roblox_allorigins_base' => 'ATASOFT_ROBLOX_ALLORIGINS_BASE',
        'roblox_allorigins_retry_delay_ms' => 'ATASOFT_ROBLOX_ALLORIGINS_RETRY_DELAY_MS',
        'ip_pepper' => 'ATASOFT_IP_PEPPER',
    ];
    foreach ($envMap as $key => $envName) {
        $value = atasoft_auth_env($envName);
        if ($value !== null) {
            $config[$key] = $value;
        }
    }

    $config['environment'] = atasoft_auth_environment();
    $config['is_test'] = atasoft_auth_is_test_environment();

    if (!$config['oauth_redirect_uri']) {
        $config['oauth_redirect_uri'] = rtrim((string) $config['app_origin'], '/') . '/login';
    }
    $config['oauth_redirect_uri_problem'] = atasoft_auth_redirect_uri_problem(
        (string) $config['oauth_redirect_uri'],
        (string) $config['app_origin']
    );
    $config['discord_api_problem'] = atasoft_auth_endpoint_problem(
        (string) $config['discord_api_base'],
        ['discord.com'],
        ['/api', '/api/v10']
    );
    $config['discord_oauth_problem'] = atasoft_auth_endpoint_problem(
        (string) $config['discord_oauth_base'],
        ['discord.com'],
        ['/oauth2/authorize']
    );
    $config['bloxlink_api_problem'] = atasoft_auth_endpoint_problem(
        (string) $config['bloxlink_api_base'],
        ['api.blox.link'],
        ['/']
    );
    $config['roblox_api_problem'] = atasoft_auth_endpoint_problem(
        (string) $config['roblox_api_base'],
        ['users.roblox.com'],
        ['/']
    );
    $config['roblox_roproxy_problem'] = atasoft_auth_endpoint_problem(
        (string) $config['roblox_roproxy_base'],
        ['users.roproxy.com'],
        ['/']
    );
    $config['roblox_ff_roproxy_problem'] = atasoft_auth_endpoint_problem(
        (string) $config['roblox_ff_roproxy_base'],
        ['users.ff-roproxy.com'],
        ['/']
    );
    $config['roblox_rotunnel_problem'] = atasoft_auth_endpoint_problem(
        (string) $config['roblox_rotunnel_base'],
        ['users.rotunnel.com'],
        ['/']
    );
    $config['roblox_allorigins_problem'] = atasoft_auth_endpoint_problem(
        (string) $config['roblox_allorigins_base'],
        ['api.allorigins.win'],
        ['/raw']
    );
    $config['roblox_allorigins_retry_delay_ms'] = max(
        0,
        min(5000, (int) ($config['roblox_allorigins_retry_delay_ms'] ?? 5000))
    );
    $pepperOverride = trim((string) getenv('ATASOFT_IP_PEPPER'));
    if ($pepperOverride !== '') {
        $config['ip_pepper'] = $pepperOverride;
    }
    if (!$config['ip_pepper']) {
        // Stable per deployment without a separate secret: changing the client
        // secret rotates the pseudonym, which is the desired outcome anyway.
        $config['ip_pepper'] = atasoft_crypto_hash_hex('atasoft|' . $config['app_origin'] . '|' . $config['discord_client_secret']);
    }

    // 15 days is the documented maximum: a longer value from the environment
    // must not extend a session (or the account-retention window) past it.
    $config['session_days'] = max(1, min(15, (int) $config['session_days']));
    $config['session_ttl'] = $config['session_days'] * 86400;

    $cookieSecureEnv = atasoft_auth_env('ATASOFT_COOKIE_SECURE');
    if ($cookieSecureEnv !== null) {
        $config['cookie_secure'] = in_array(strtolower($cookieSecureEnv), ['1', 'true', 'yes', 'on'], true);
    } else {
        $https = (!empty($_SERVER['HTTPS']) && strtolower((string) $_SERVER['HTTPS']) !== 'off')
            || strtolower((string) ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https'
            || (isset($_SERVER['HTTP_CF_VISITOR']) && strpos((string) $_SERVER['HTTP_CF_VISITOR'], 'https') !== false);
        $config['cookie_secure'] = (bool) $https;
    }

    $config['configured'] = $config['discord_client_id'] !== ''
        && $config['discord_client_secret'] !== ''
        && $config['oauth_redirect_uri_problem'] === ''
        && $config['discord_api_problem'] === ''
        && $config['discord_oauth_problem'] === '';
    $config['secrets_file'] = $secretsFile;
    return $config;
}
