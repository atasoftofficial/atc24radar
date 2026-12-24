<?php
declare(strict_types=1);

/**
 * Admission control, pressure measurement and domain authorisation.
 *
 * Order of operations for a data request:
 *   1. measure the server (memory, load, active requests, queue, SSE count);
 *   2. refuse early when it is already under pressure - before any expensive
 *      work, and before the database is touched for usage accounting;
 *   3. otherwise wait in a small, bounded queue for a slot;
 *   4. authorise the calling domain and apply its rate limit.
 *
 * A request that is refused for overload opens (or joins) one status incident;
 * a request refused by its own 1 second interval does not.
 */

/** @return array{active:int,queued:int,updated_at:int} */
function atasoft_api_runtime_read(): array
{
    $path = atasoft_api_path('storage') . DIRECTORY_SEPARATOR . 'runtime.json';
    clearstatcache(true, $path);
    $state = ['active' => 0, 'queued' => 0, 'updated_at' => 0];
    if (is_file($path)) {
        $decoded = json_decode((string) @file_get_contents($path), true);
        if (is_array($decoded)) {
            $state['active'] = max(0, (int) ($decoded['active'] ?? 0));
            $state['queued'] = max(0, (int) ($decoded['queued'] ?? 0));
            $state['updated_at'] = (int) ($decoded['updated_at'] ?? 0);
        }
    }
    // A crashed worker cannot decrement its slot. After a long silence the
    // counter is assumed stale and reset instead of permanently refusing work.
    if ($state['updated_at'] > 0 && time() - $state['updated_at'] > 30) {
        $state['active'] = 0;
        $state['queued'] = 0;
    }
    return $state;
}

/**
 * @param callable(array<string,int>):mixed $mutator receives the state by reference semantics
 * @return array{0:mixed,1:array<string,int>}
 */
function atasoft_api_runtime_mutate(callable $mutator): array
{
    $path = atasoft_api_path('storage') . DIRECTORY_SEPARATOR . 'runtime.json';
    $handle = @fopen($path . '.lock', 'c');
    if (!$handle) {
        return [null, atasoft_api_runtime_read()];
    }
    if (!flock($handle, LOCK_EX)) {
        @fclose($handle);
        return [null, atasoft_api_runtime_read()];
    }
    try {
        $state = ['active' => 0, 'queued' => 0, 'updated_at' => 0];
        if (is_file($path)) {
            $decoded = json_decode((string) @file_get_contents($path), true);
            if (is_array($decoded)) {
                $state['active'] = max(0, (int) ($decoded['active'] ?? 0));
                $state['queued'] = max(0, (int) ($decoded['queued'] ?? 0));
                $state['updated_at'] = (int) ($decoded['updated_at'] ?? 0);
            }
        }
        if ($state['updated_at'] > 0 && time() - $state['updated_at'] > 30) {
            $state['active'] = 0;
            $state['queued'] = 0;
        }
        $result = $mutator($state);
        $state['active'] = max(0, (int) $state['active']);
        $state['queued'] = max(0, (int) $state['queued']);
        $state['updated_at'] = time();
        @file_put_contents($path, json_encode($state), LOCK_EX);
        @chmod($path, 0600);
        return [$result, $state];
    } finally {
        flock($handle, LOCK_UN);
        @fclose($handle);
    }
}

function atasoft_api_memory_ratio(): float
{
    $limit = trim((string) ini_get('memory_limit'));
    if ($limit === '' || $limit === '-1') {
        return 0.0;
    }
    $bytes = (float) $limit;
    $unit = strtolower(substr($limit, -1));
    if ($unit === 'g') {
        $bytes *= 1024 ** 3;
    } elseif ($unit === 'm') {
        $bytes *= 1024 ** 2;
    } elseif ($unit === 'k') {
        $bytes *= 1024;
    }
    if ($bytes <= 0) {
        return 0.0;
    }
    return min(1.0, memory_get_usage(true) / $bytes);
}

/**
 * The number of CPUs this account can really use.
 *
 * NUMBER_OF_PROCESSORS is a Windows variable. On Linux the old fallback of 2
 * divided a host-wide load average by the wrong number, so a busy neighbour
 * could look like our own overload. Read the cgroup quota first, then
 * /proc/cpuinfo, then keep 2 as the last resort.
 */
function atasoft_api_cpu_count(): int
{
    static $cpus = null;
    if (is_int($cpus) && $cpus > 0) {
        return $cpus;
    }
    $env = (int) (getenv('NUMBER_OF_PROCESSORS') ?: 0);
    if ($env <= 0) {
        $env = (int) (getenv('ATASOFT_API_CPU_COUNT') ?: 0);
    }
    if ($env > 0) {
        return $cpus = $env;
    }

    // cgroup v2: "<quota> <period>" ("max 100000" means unlimited).
    $max = @file_get_contents('/sys/fs/cgroup/cpu.max');
    if (is_string($max) && preg_match('/^\s*(\d+)\s+(\d+)/', $max, $m) === 1) {
        $quota = (int) $m[1];
        $period = max(1, (int) $m[2]);
        $fromQuota = max(1, (int) ceil($quota / $period));
        return $cpus = $fromQuota;
    }
    // cgroup v1 quota/period pair.
    $quota = @file_get_contents('/sys/fs/cgroup/cpu/cpu.cfs_quota_us');
    $period = @file_get_contents('/sys/fs/cgroup/cpu/cpu.cfs_period_us');
    if (is_string($quota) && is_string($period) && (int) $quota > 0 && (int) $period > 0) {
        return $cpus = max(1, (int) ceil((int) $quota / max(1, (int) $period)));
    }
    // /proc/cpuinfo reports the host's CPUs, which is still better than a
    // hard-coded 2 on a dedicated machine. A shared host is protected by the
    // congestion gate below, not by this number alone.
    $info = @file_get_contents('/proc/cpuinfo');
    if (is_string($info) && $info !== '') {
        $count = preg_match_all('/^processor\s*:/m', $info);
        if (is_int($count) && $count > 0) {
            return $cpus = $count;
        }
    }
    return $cpus = 2;
}

function atasoft_api_load_ratio(): float
{
    if (!function_exists('sys_getloadavg')) {
        return 0.0;
    }
    $load = @sys_getloadavg();
    if (!is_array($load) || !isset($load[0])) {
        return 0.0;
    }
    return min(10.0, ((float) $load[0]) / max(1, atasoft_api_cpu_count()));
}

/** @return array<string, mixed> */
function atasoft_api_pressure_summary(): array
{
    $config = atasoft_api_config();
    $state = atasoft_api_runtime_read();
    $sse = function_exists('atasoft_api_active_sse_count') ? atasoft_api_active_sse_count() : 0;
    $memory = atasoft_api_memory_ratio();
    $load = atasoft_api_load_ratio();
    $maxRequests = max(1, (int) $config['limits']['max_concurrent_requests']);
    $reasons = [];
    if ($memory >= (float) $config['pressure']['memory_ratio']) {
        $reasons[] = 'memory';
    }
    // A host-wide load average is not proof that THIS account is overloaded.
    // Only count CPU when our own worker pool is also busy. A single noisy
    // neighbour or one heavy request must not open a Discord incident.
    $httpBusy = $state['active'] >= max(2, intdiv($maxRequests, 2))
        || $state['queued'] > 0;
    if ($httpBusy && $load >= (float) $config['pressure']['load_per_cpu']) {
        $reasons[] = 'cpu';
    }
    if ($state['active'] >= $maxRequests) {
        $reasons[] = 'requests';
    }
    if ($state['queued'] >= (int) $config['limits']['max_queue']) {
        $reasons[] = 'queue';
    }
    // A full SSE budget is a stream quota, not HTTP overload. stream.php
    // answers the next stream and polling keeps its own slots; a few open
    // streams must never turn healthy JSON requests into SERVER_OVERLOADED.
    // active_sse is still reported for the operator.
    return [
        'overloaded' => $reasons !== [],
        'reasons' => $reasons,
        'memory_ratio' => round($memory, 3),
        'load_ratio' => round($load, 3),
        'active' => $state['active'],
        'queued' => $state['queued'],
        'sse' => $sse,
        'queue_utilization' => round($state['queued'] / max(1, (int) $config['limits']['max_queue']), 3),
    ];
}

function atasoft_api_release_slot(): void
{
    static $released = false;
    if ($released) {
        return;
    }
    $released = true;
    atasoft_api_runtime_mutate(static function (array &$state): bool {
        $state['active'] = max(0, (int) $state['active'] - 1);
        return true;
    });
}

/**
 * Bounded admission. Returns false when the request must be shed; the caller
 * answers 429 SERVER_OVERLOADED. A slot held by a successful admission is
 * released automatically at shutdown.
 */
function atasoft_api_admission(): bool
{
    $config = atasoft_api_config();
    $pressure = atasoft_api_pressure_summary();
    if (!empty($pressure['overloaded'])) {
        atasoft_api_overload_watch(true, $pressure);
        return false;
    }

    $deadline = microtime(true) + ((int) $config['limits']['queue_wait_ms'] / 1000);
    $queued = false;
    while (true) {
        [$admitted, $state] = atasoft_api_runtime_mutate(static function (array &$state) use ($config): bool {
            if ((int) $state['active'] < (int) $config['limits']['max_concurrent_requests']) {
                $state['active']++;
                return true;
            }
            return false;
        });
        if ($admitted === true) {
            if ($queued) {
                atasoft_api_runtime_mutate(static function (array &$state): bool {
                    $state['queued'] = max(0, (int) $state['queued'] - 1);
                    return true;
                });
            }
            register_shutdown_function('atasoft_api_release_slot');
            // An admitted request is the safe, low-frequency place to notice
            // that pressure is gone. Without this call an overload incident
            // would stay open forever: its recovery branch was only reachable
            // from the test suite, never from normal traffic.
            atasoft_api_overload_watch(false, $pressure);
            return true;
        }

        if (!$queued) {
            atasoft_api_runtime_mutate(static function (array &$state) use ($config): bool {
                if ((int) $state['queued'] < (int) $config['limits']['max_queue']) {
                    $state['queued']++;
                    return true;
                }
                return false;
            });
            $queued = true;
        }
        if (microtime(true) >= $deadline) {
            break;
        }
        usleep(40000);
    }

    if ($queued) {
        atasoft_api_runtime_mutate(static function (array &$state): bool {
            $state['queued'] = max(0, (int) $state['queued'] - 1);
            return true;
        });
    }
    // A single slot race can exhaust the short queue while the server is
    // healthy. Re-read the measured state before opening an incident, so only
    // genuine pressure produces a status record and a Discord ping.
    $after = atasoft_api_pressure_summary();
    if (!empty($after['overloaded'])) {
        atasoft_api_overload_watch(true, $after + ['reason' => 'queue_full']);
    }
    return false;
}

/**
 * A true minimum interval between two accepted requests for one endpoint, not
 * a fixed window that would let a client send two requests at a boundary. The
 * endpoint is part of the bucket: /api/acft-data and /api/controllers never
 * consume each other's interval.
 *
 * @return array{allowed:bool,retry_after:int}
 */
function atasoft_api_interval_check(int $appId, int $interval, string $endpoint = ''): array
{
    $interval = max(1, $interval);
    $now = time();
    $endpoint = trim($endpoint);
    if ($endpoint === '') {
        $endpoint = 'unknown';
    }
    $bucket = 'app-interval:' . $appId . ':' . substr($endpoint, 0, 160);
    $cached = atasoft_api_cache_interval($bucket, $interval);
    if ($cached !== null) {
        return $cached;
    }
    try {
        $pdo = atasoft_api_db();
        $stmt = $pdo->prepare('INSERT INTO api_rate_limits (bucket, window_start, count)
            VALUES (?, ?, 1)
            ON CONFLICT(bucket) DO UPDATE SET
                count = CASE WHEN ? - window_start >= CAST(? AS INTEGER) THEN 1 ELSE count + 1 END,
                window_start = CASE WHEN ? - window_start >= CAST(? AS INTEGER) THEN ? ELSE window_start END');
        $stmt->execute([$bucket, $now, $now, $interval, $now, $interval, $now]);
        $stmt = $pdo->prepare('SELECT window_start, count FROM api_rate_limits WHERE bucket = ?');
        $stmt->execute([$bucket]);
        $row = $stmt->fetch();
        $start = (int) ($row['window_start'] ?? $now);
        $count = (int) ($row['count'] ?? 1);
        return [
            'allowed' => $count <= 1,
            'retry_after' => max(1, $interval - ($now - $start)),
        ];
    } catch (Throwable $e) {
        return ['allowed' => false, 'retry_after' => 5];
    }
}

/**
 * Authorise the calling website and apply its limits.
 *
 * @return array<string, mixed> the application row
 */

function atasoft_api_authorize(string $endpoint, bool $sse = false): array
{
    $method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    if (!in_array($method, ['GET', 'HEAD', 'OPTIONS'], true)) {
        if (!headers_sent()) {
            header('Allow: GET, HEAD, OPTIONS');
        }
        atasoft_api_error('INVALID_REQUEST', 'Only GET requests are supported.', 405);
    }

    $config = atasoft_api_config();

    // ---------------------------------------------------------------------
    // ATC24 Radar for Windows: the paired desktop session is the credential.
    // It is a real, revocable account session, so a stolen install cannot keep
    // reading data after the controller signs out or an admin revokes it.
    // Desktop calls get the same 1/second-per-endpoint contract and the same
    // global ceiling as an approved website; they never mix with the
    // browser-domain interval buckets.
    // ---------------------------------------------------------------------
    $desktopToken = atasoft_api_desktop_token();
    if ($desktopToken !== '') {
        $user = atasoft_desktop_session_user($desktopToken);
        if (!is_array($user)) {
            atasoft_api_error('INVALID_TOKEN', 'The desktop session is not valid. Sign in again.', 401);
        }
        if (!atasoft_auth_is_verified($user)) {
            atasoft_api_error('ACCOUNT_NOT_VERIFIED', 'Verify your account before using the API.', 403);
        }
        if (atasoft_auth_email_required($user) || atasoft_auth_consent_required($user)) {
            atasoft_api_error('ACCOUNT_INCOMPLETE', 'Finish the account checks on the website before using the API.', 403);
        }
        $now = time();
        $appId = -(int) ($user['id'] ?? 0);
        if ($appId === 0) {
            atasoft_api_error('INVALID_TOKEN', 'The desktop session is not valid. Sign in again.', 401);
        }
        $minute = intdiv($now, 60) * 60;
        $global = atasoft_api_rate_bucket('global:' . $minute, $minute, (int) $config['limits']['global_per_minute']);
        if (!$global['allowed']) {
            // Quota, not overload: no status record and no Discord ping.
            atasoft_api_error('RATE_LIMITED', 'The API is at its global request ceiling. Please retry shortly.', 429, [
                'retry_after' => max(1, ($minute + 60) - $now),
            ]);
        }
        $interval = max(1, (int) $config['limits']['request_interval']);
        if (!$sse) {
            $check = atasoft_api_interval_check($appId, $interval, $endpoint);
            if (!$check['allowed']) {
                atasoft_api_error(
                    'RATE_LIMITED',
                    'Request limit exceeded. This endpoint may send one request every ' . $interval . ' second.',
                    429,
                    ['retry_after' => $check['retry_after']]
                );
            }
        }
        if ($method === 'OPTIONS') {
            if (!headers_sent()) {
                http_response_code(204);
                header('Content-Length: 0');
            }
            exit;
        }
        atasoft_api_prune();
        return [
            'id' => $appId,
            'user_id' => (int) ($user['id'] ?? 0),
            'desktop' => true,
            'desktop_token' => $desktopToken,
            'domain' => '',
            'status' => 'approved',
            'rate_limit_seconds' => $interval,
            'verified_at' => (int) ($user['verified_at'] ?? 1),
            'banned_until' => 0,
        ];
    }

    $host = atasoft_api_origin_host();
    $origin = atasoft_api_origin_header();
    $app = $host !== '' ? atasoft_api_app_by_domain($host) : null;
    $siteOrigin = $host !== '' && atasoft_api_is_site_origin($host, $origin);

    // A real approved domain always goes through the normal, permanent path.
    // Temporary testing access is only considered when no registered domain
    // matched and the caller either sent no Origin/Referer at all, a loopback
    // origin (a browser on a localhost development server), or this API's own
    // site origin (the browser test button on /api/playground).
    if ($host !== '' && $app === null && !$siteOrigin && !atasoft_api_is_loopback_origin($origin)) {
        atasoft_api_error('DOMAIN_NOT_APPROVED', 'This domain is not registered for the ATC24Radar API.', 401);
    }

    if ($app !== null) {
        $now = time();
        $status = (string) ($app['status'] ?? 'pending');
        if ($status === 'revoked') {
            atasoft_api_error('DOMAIN_REVOKED', 'API access for this domain has been revoked.', 403);
        }
        if ($status === 'rejected' || $status === 'pending') {
            atasoft_api_error('DOMAIN_NOT_APPROVED', 'This application has not been approved yet.', 403, [
                'status' => $status,
            ]);
        }
        if ($status !== 'approved') {
            atasoft_api_error('DOMAIN_NOT_APPROVED', 'This domain is not approved for the ATC24Radar API.', 403);
        }
        $bannedUntil = (int) ($app['banned_until'] ?? 0);
        if ($bannedUntil > $now) {
            atasoft_api_error('TEMPORARILY_BANNED', 'Access for this domain is temporarily suspended.', 403, [
                'retry_after' => max(1, $bannedUntil - $now),
            ]);
        }
        if ((int) ($app['verified_at'] ?? 0) <= 0) {
            atasoft_api_error('DOMAIN_NOT_APPROVED', 'Domain ownership has not been verified for this application.', 403);
        }

        if ($origin !== '' && !atasoft_api_origin_matches_domain($origin, (string) ($app['domain'] ?? ''))) {
            atasoft_api_error('DOMAIN_NOT_APPROVED', 'This origin is not approved for the registered domain.', 403);
        }
        if ($origin !== '') {
            atasoft_api_cors_headers(atasoft_api_origin_header());
        }
        if ($method === 'OPTIONS') {
            if (!headers_sent()) {
                http_response_code(204);
                header('Content-Length: 0');
            }
            exit;
        }

        // Global ceiling: shared by approved domains and temporary testing, so
        // a test grant can never bypass server protection.
        $minute = intdiv($now, 60) * 60;
        $global = atasoft_api_rate_bucket('global:' . $minute, $minute, (int) $config['limits']['global_per_minute']);
        if (!$global['allowed']) {
            atasoft_api_usage_record($app, $endpoint, 429, 0, 'http', $method);
            // The per-minute ceiling is a quota, not proof of resource
            // exhaustion. Opening an overload incident here made ordinary
            // client bursts send Discord pings while the server was healthy.
            atasoft_api_error('RATE_LIMITED', 'The API is at its global request ceiling. Please retry shortly.', 429, [
                'retry_after' => max(1, ($minute + 60) - $now),
            ]);
        }

        if (!$sse) {
            $interval = (int) ($app['rate_limit_seconds'] ?? 0);
            if ($interval < 1) {
                $interval = (int) $config['limits']['request_interval'];
            }
            $check = atasoft_api_interval_check((int) $app['id'], $interval, $endpoint);
            if (!$check['allowed']) {
                atasoft_api_usage_record($app, $endpoint, 429, 0, 'http', $method);
                atasoft_api_error(
                    'RATE_LIMITED',
                    'Request limit exceeded. This endpoint may send one request every ' . $interval . ' second' . ($interval === 1 ? '' : 's') . '.',
                    429,
                    ['retry_after' => $check['retry_after']]
                );
            }
        }

        atasoft_api_prune();
        return $app;
    }

    // ---------------------------------------------------------------------
    // Temporary localhost testing access: isolated from api_apps.
    // ---------------------------------------------------------------------
    if (!atasoft_api_temp_access_enabled()) {
        if ($host === '') {
            atasoft_api_error(
                'UNAUTHORIZED',
                'Identify an approved website with an Origin header, or enable temporary testing access at /api/playground.',
                401
            );
        }
        atasoft_api_error('TEMPORARY_ACCESS_DISABLED', 'Temporary testing access is currently disabled.', 403);
    }

    $observedIp = atasoft_api_client_ip();
    $temp = atasoft_api_temp_access_active_for_ip($observedIp);
    if ($temp === null) {
        if ($host === '') {
            atasoft_api_error(
                'UNAUTHORIZED',
                'This address has no active temporary testing grant. Open /api/playground, or identify an approved website with an Origin header.',
                401
            );
        }
        atasoft_api_error(
            'TEMPORARY_ACCESS_REQUIRED',
            'Temporary testing access is not active for this address. Open /api/playground from the development machine and complete the IP challenge.',
            401
        );
    }

    if ($origin !== '') {
        // Only loopback origins can reach this branch; a non-loopback origin
        // without an approved domain was refused above.
        atasoft_api_cors_headers($origin);
    }
    if ($method === 'OPTIONS') {
        if (!headers_sent()) {
            http_response_code(204);
            header('Content-Length: 0');
        }
        exit;
    }

    $now = time();
    $minute = intdiv($now, 60) * 60;
    $global = atasoft_api_rate_bucket('global:' . $minute, $minute, (int) $config['limits']['global_per_minute']);
    if (!$global['allowed']) {
        // Quota, not overload: no status record and no Discord ping.
        atasoft_api_error('RATE_LIMITED', 'The API is at its global request ceiling. Please retry shortly.', 429, [
            'retry_after' => max(1, ($minute + 60) - $now),
        ]);
    }

    if (!$sse) {
        $tempId = (int) ($temp['id'] ?? 0);
        $interval = atasoft_api_temp_access_rate_limit_seconds();
        $check = atasoft_api_temp_access_interval_check($tempId, $interval, $endpoint);
        if (!$check['allowed']) {
            atasoft_api_error(
                'RATE_LIMITED',
                'Temporary testing limit exceeded for this endpoint. It may send one request every ' . $interval . ' second' . ($interval === 1 ? '' : 's') . '.',
                429,
                ['retry_after' => $check['retry_after']]
            );
        }
    }

    atasoft_api_temp_access_touch((int) ($temp['id'] ?? 0));
    atasoft_api_prune();
    return atasoft_api_temp_access_context($temp);
}

/**
 * Re-check an already-open stream. The initial connection check is not enough
 * for a one-minute stream: a revoke, ban or expired temporary grant must stop
 * the next frame instead of surviving until the client reconnects.
 *
 * @param array<string, mixed> $app
 */
function atasoft_api_sse_reauthorize(array $app): bool
{
    if (!empty($app['desktop'])) {
        $user = atasoft_desktop_session_user((string) ($app['desktop_token'] ?? ''));
        return is_array($user)
            && atasoft_auth_is_verified($user)
            && !atasoft_auth_email_required($user)
            && !atasoft_auth_consent_required($user);
    }
    $tempId = (int) ($app['temp_access_id'] ?? 0);
    if ($tempId > 0) {
        $current = atasoft_api_temp_access_active_for_ip(atasoft_api_client_ip());
        return is_array($current)
            && (int) ($current['id'] ?? 0) === $tempId
            && (string) ($current['status'] ?? '') === 'active'
            && (int) ($current['expires_at'] ?? 0) > time();
    }
    $domain = (string) ($app['domain'] ?? '');
    if ($domain === '') {
        return false;
    }
    $current = atasoft_api_app_by_domain($domain);
    if (!is_array($current) || (int) ($current['id'] ?? 0) !== (int) ($app['id'] ?? 0)) {
        return false;
    }
    return (string) ($current['status'] ?? '') === 'approved'
        && (int) ($current['verified_at'] ?? 0) > 0
        && (int) ($current['banned_until'] ?? 0) <= time();
}
