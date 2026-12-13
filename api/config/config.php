<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/inc/client-ip.php';

/**
 * ATASOFT ATC24Radar Public API - runtime configuration.
 *
 * This file contains no credential. The account database is the one the site
 * already uses (storage/atc24radar.sqlite); the Discord emergency webhook is
 * the existing operator webhook in inc/maintenance.php.
 *
 * Everything an operator may want to tune lives here, and a few values can be
 * overridden from the environment so a local test can point at a scratch
 * database without changing the shipped code path.
 */

function atasoft_api_env(string $name, ?string $default = null): ?string
{
    $value = getenv($name);
    if ($value === false || $value === '') {
        return $default;
    }
    return (string) $value;
}

function atasoft_api_root(): string
{
    return dirname(__DIR__);
}

function atasoft_api_project_root(): string
{
    return dirname(atasoft_api_root());
}

function atasoft_api_environment(): string
{
    $value = strtolower(trim((string) atasoft_api_env('ATASOFT_ENV', 'production')));
    return in_array($value, ['local', 'test', 'testing', 'development', 'dev'], true)
        ? $value
        : 'production';
}

function atasoft_api_is_production(): bool
{
    return atasoft_api_environment() === 'production';
}

/**
 * Reverse proxies whose forwarding headers may be believed. A request is only
 * allowed to name the client address when REMOTE_ADDR itself is one of these.
 * Cloudflare is trusted by default because the live site sits behind it; an
 * operator can disable that or add another proxy with environment variables.
 * Direct clients can never opt in by sending X-Forwarded-For themselves.
 *
 * @return list<string>
 */
function atasoft_api_trusted_proxy_cidrs(): array
{
    // One list for the whole site (inc/client-ip.php). The existing
    // ATASOFT_API_TRUST_* variables still control it, so a deployment that set
    // them keeps its behaviour; ATASOFT_TRUST_* takes precedence when present.
    return atasoft_client_ip_trusted_cidrs();
}

/**
 * The canonical public origin. It is used for the incident URL in Discord and
 * for documentation links, never to authorise a request: the request Host
 * header is not trusted for that.
 */
function atasoft_api_public_origin(): string
{
    static $resolved = null;
    if (is_string($resolved)) {
        return $resolved;
    }
    $origin = (string) atasoft_api_env('ATASOFT_API_PUBLIC_ORIGIN', '');
    if ($origin === '') {
        $origin = (string) atasoft_api_env('ATASOFT_APP_ORIGIN', '');
    }
    if ($origin === '') {
        $origin = 'https://atc24radar.atasoft.xyz';
    }
    $origin = rtrim(trim($origin), '/');
    $parts = parse_url($origin);
    $loopback = is_array($parts)
        && in_array(strtolower((string) ($parts['host'] ?? '')), ['localhost', '127.0.0.1', '::1', '[::1]'], true);
    if (!is_array($parts)
        || empty($parts['scheme'])
        || empty($parts['host'])
        || !in_array(strtolower((string) $parts['scheme']), ['http', 'https'], true)
        || isset($parts['user'])
        || isset($parts['pass'])
        || isset($parts['query'])
        || isset($parts['fragment'])
        || (strtolower((string) $parts['scheme']) !== 'https' && !$loopback)) {
        $resolved = 'https://atc24radar.atasoft.xyz';
        return $resolved;
    }
    $resolved = $origin;
    return $resolved;
}

/** @return array<string, mixed> */
function atasoft_api_config(): array
{
    static $config = null;
    if (is_array($config)) {
        return $config;
    }

    $root = atasoft_api_root();
    $project = dirname($root);

    // When the host exposes its PHP child count, use the real pool instead of a
    // guessed target. Four slots are left for the site itself; SSE gets at most
    // a third of the pool. Hosts that do not expose it keep the documented 32
    // and 12 defaults, both overridable with the ATASOFT_API_MAX_* variables.
    $apiChildren = (int) (getenv('PHP_LSAPI_CHILDREN') ?: getenv('PHP_FCGI_CHILDREN') ?: 0);
    $apiDefaultHttp = $apiChildren > 0 ? max(8, min(200, $apiChildren - 4)) : 32;
    $apiDefaultSse = $apiChildren > 0 ? max(2, min(12, intdiv($apiChildren, 3))) : 12;

    $config = [
        'root' => $root,
        'project_root' => $project,
        'environment' => atasoft_api_environment(),
        'production' => atasoft_api_is_production(),
        'public_origin' => atasoft_api_public_origin(),
        'proxy' => [
            // Only a request whose socket address is in this list may supply
            // CF-Connecting-IP / X-Forwarded-For. Empty means trust nobody.
            'trusted' => atasoft_api_trusted_proxy_cidrs(),
        ],
        'paths' => [
            'cache' => $root . DIRECTORY_SEPARATOR . 'cache',
            'storage' => $root . DIRECTORY_SEPARATOR . 'storage',
            'logs' => $root . DIRECTORY_SEPARATOR . 'logs',
            'project_cache' => $project . DIRECTORY_SEPARATOR . 'cache',
        ],
        'database' => (string) atasoft_api_env(
            'ATASOFT_DB_PATH',
            $project . DIRECTORY_SEPARATOR . 'storage' . DIRECTORY_SEPARATOR . 'atc24radar.sqlite'
        ),
        // The same upstream endpoints the radar already uses. The API reads the
        // same cache files and refreshes them through the same shared helper, so
        // it never opens a second collector.
        'upstream' => [
            'aircraft' => [
                'url' => 'https://ws.awdevsoftware.org/acft-data',
                'cache' => $project . DIRECTORY_SEPARATOR . 'cache' . DIRECTORY_SEPARATOR . 'acft-data.json',
                'ttl' => 1,
                'stale' => 15,
                'transport' => 'stream',
            ],
            'controllers' => [
                'url' => 'https://ws.awdevsoftware.org/controllers',
                'cache' => $project . DIRECTORY_SEPARATOR . 'cache' . DIRECTORY_SEPARATOR . 'controllers.json',
                'ttl' => 6,
                'stale' => 90,
                'transport' => 'curl',
            ],
            'atis' => [
                'url' => 'https://ws.awdevsoftware.org/atis',
                'cache' => $project . DIRECTORY_SEPARATOR . 'cache' . DIRECTORY_SEPARATOR . 'atis-list.json',
                'ttl' => 10,
                'stale' => 120,
                'transport' => 'curl',
            ],
            'fpls' => [
                'url' => 'https://ws.awdevsoftware.org/fpls',
                'cache' => $project . DIRECTORY_SEPARATOR . 'cache' . DIRECTORY_SEPARATOR . 'fpls.json',
                'ttl' => 10,
                'stale' => 120,
                'transport' => 'curl',
            ],
        ],
        'limits' => [
            // The public contract: at most one normal request every second per
            // endpoint per approved website. An administrator can extend it per app.
            'request_interval' => 1,
            // A second ceiling across every approved website. This is a quota
            // safety net, not a pressure signal: reaching it must not open an
            // overload incident. 6000/min leaves room for several desktop
            // clients (four endpoints each at 1 Hz) before it is reached.
            'global_per_minute' => 6000,
            'health_per_minute' => 60,
            // The HTTP admission pool is separate from the SSE pool. The old
            // 60 matched a theoretical FPM pool, but a shared host usually has
            // far fewer workers; 32 keeps room for real traffic instead of
            // queueing until LiteSpeed answers 503. The env var can raise it.
            'max_concurrent_requests' => max(8, min(200, (int) atasoft_api_env('ATASOFT_API_MAX_CONCURRENT', (string) $apiDefaultHttp))),
            'max_queue' => max(8, min(100, (int) atasoft_api_env('ATASOFT_API_MAX_QUEUE', '16'))),
            'queue_wait_ms' => 800,
            // SSE is a separate pool from the HTTP admission count. Every open
            // stream still holds one worker, so the budget stays small and the
            // hold time is short. A client reconnects cheaply after 60 s.
            'max_sse_connections' => max(1, min(100, (int) atasoft_api_env('ATASOFT_API_MAX_SSE', (string) $apiDefaultSse))),
            'max_sse_per_app' => 2,
            // How often an open stream re-reads the application/temporary
            // grant. A revoke or ban is enforced without waiting for reconnect;
            // the shared app cache is also explicitly invalidated by admin.
            'sse_recheck_seconds' => 15,
            'sse_hold_seconds' => 60,
            'sse_heartbeat_seconds' => 10,
            'registration_per_ip_per_day' => 8,
            'max_apps_per_user' => 10,
        ],
        'pressure' => [
            'memory_ratio' => 0.80,
            'load_per_cpu' => 1.8,
            'recovery_seconds' => 60,
        ],
        'cache' => [
            // Security fields are cached only briefly; admin mutations bump the
            // app epoch immediately. The TTL is the safety net for a direct DB
            // change made outside the application's admin functions.
            'app_seconds' => max(1, min(30, (int) atasoft_api_env('ATASOFT_API_APP_CACHE_SECONDS', '5'))),
            'kv_seconds' => 15,
            'snapshot_seconds' => 2,
            // FIFO accounting is flushed on this interval, or sooner when the
            // queue reaches the record threshold.
            'usage_flush_seconds' => max(3, min(30, (int) atasoft_api_env('ATASOFT_API_USAGE_FLUSH_SECONDS', '5'))),
            'usage_flush_records' => max(25, min(500, (int) atasoft_api_env('ATASOFT_API_USAGE_FLUSH_RECORDS', '100'))),
        ],
        'retention' => [
            'request_log_days' => 7,
            'usage_days' => 40,
            'audit_days' => 90,
            'log_days' => 14,
            'log_max_bytes' => 2097152,
        ],
        'verification' => [
            'path' => '/.well-known/atc24radar-verify.txt',
            'timeout' => 8,
            'max_body' => 2048,
        ],
        'temporary_access' => [
            'enabled' => filter_var(atasoft_api_env('ATASOFT_API_TEMP_ACCESS', '1'), FILTER_VALIDATE_BOOLEAN),
            // Exactly four hours from activation. Deliberately not tunable:
            // the public contract is a four-hour window, not an operator knob.
            'duration_seconds' => 14400,
            'challenge_ttl_seconds' => 600,
            // Separate from the approved-domain interval. Testing can poll
            // faster, but still inside the global ceiling and admission queue.
            'rate_limit_seconds' => max(1, min(3600, (int) atasoft_api_env('ATASOFT_API_TEMP_RATE_LIMIT', '1'))),
            'challenge_per_hour' => 5,
            'challenge_per_ip_per_hour' => 10,
            'sse_connections' => 1,
        ],
    ];

    return $config;
}

/** Resolve (and create) one of the API's private directories. */
function atasoft_api_path(string $key): string
{
    $config = atasoft_api_config();
    $path = (string) ($config['paths'][$key] ?? '');
    if ($path === '') {
        throw new RuntimeException('Unknown API path: ' . $key);
    }
    if (!is_dir($path) && !@mkdir($path, 0750, true) && !is_dir($path)) {
        throw new RuntimeException('The API directory cannot be created: ' . $key);
    }
    return $path;
}
