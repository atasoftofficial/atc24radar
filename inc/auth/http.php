<?php
declare(strict_types=1);

require_once __DIR__ . '/../error-log.php';
require_once __DIR__ . '/../client-ip.php';
require_once __DIR__ . '/../crypto.php';

/** ATASOFT ATC24 Radar - HTTP, JSON, rate limiting and origin helpers. */

function atasoft_auth_no_store(): void
{
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    header('Pragma: no-cache');
    header('X-Content-Type-Options: nosniff');
}

function atasoft_auth_json($payload, int $status = 200): void
{
    if (!headers_sent()) {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        atasoft_auth_no_store();
        header('Referrer-Policy: same-origin');
    }
    echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP);
    exit;
}

function atasoft_auth_json_error(string $code, string $message, int $status = 400, array $extra = []): void
{
    atasoft_auth_json(array_merge([
        'ok' => false,
        'error' => $code,
        'message' => $message,
    ], $extra), $status);
}

function atasoft_auth_redirect(string $path, int $status = 302): void
{
    $path = preg_replace('/[\x00-\x1F\x7F]/', '', $path) ?? '';
    // A local path is the normal case. The one deliberate exception is the
    // Discord authorize URL: sends the browser off-site to the OAuth screen.
    // Accept only absolute http(s) there - never a scheme-relative or
    // javascript: target - so a bad configuration cannot become a redirector.
    $local = $path !== '' && $path[0] === '/' && !str_starts_with($path, '//') && !str_starts_with($path, '/\\');
    $remote = $path !== '' && preg_match('#^https?://[^\s]+$#i', $path) === 1;
    if (!$local && !$remote) {
        $path = '/';
    }
    header('Location: ' . $path, true, $status);
    exit;
}

function atasoft_auth_method(): string
{
    return strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
}

function atasoft_auth_require_method(string $method): void
{
    if (atasoft_auth_method() !== strtoupper($method)) {
        header('Allow: ' . strtoupper($method));
        atasoft_auth_json_error('method_not_allowed', 'Method not allowed.', 405);
    }
}

/**
 * ATASOFT v6.1.8: endpoints that read on GET and write on POST (presence,
 * replay) share one method gate. Returns the effective method in upper case so
 * the caller can branch without calling atasoft_auth_method() again.
 */
function atasoft_auth_require_method_get_or_post(): string
{
    $method = atasoft_auth_method();
    if ($method !== 'GET' && $method !== 'POST') {
        header('Allow: GET, POST');
        atasoft_auth_json_error('method_not_allowed', 'Method not allowed.', 405);
    }
    return $method;
}

function atasoft_auth_ip_hash(): string
{
    $config = atasoft_auth_config();
    // Behind Cloudflare REMOTE_ADDR is the edge for every visitor. The shared
    // resolver (inc/client-ip.php) reads the real client address only when the
    // socket peer is a trusted proxy, so rate limits and session IP pseudonyms
    // stay per person instead of collapsing into one global bucket.
    $ip = atasoft_client_ip_resolve((string) ($_SERVER['REMOTE_ADDR'] ?? ''));
    if ($ip === '') {
        $ip = trim((string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown'));
    }
    return atasoft_crypto_hash_hex($config['ip_pepper'] . '|' . $ip);
}

function atasoft_auth_ua_hash(): string
{
    return atasoft_crypto_hash_hex(substr((string) ($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 400));
}

/**
 * Fixed-window limiter. Returns false when the caller has exhausted its budget.
 * A database error is treated as "allowed" only for non-security actions; every
 * caller here also performs the real authorisation check, so this is a speed
 * bump rather than the lock.
 */
function atasoft_auth_rate_limit(string $bucket, int $limit, int $window, int $cost = 1): bool
{
    $limit = max(1, $limit);
    $window = max(1, $window);
    try {
        $pdo = atasoft_auth_db();
        $pdo->beginTransaction();
        $now = time();
        $stmt = $pdo->prepare('SELECT window_start, count FROM rate_limits WHERE bucket = ?');
        $stmt->execute([$bucket]);
        $row = $stmt->fetch();
        if (!$row || (int) $row['window_start'] <= $now - $window) {
            $pdo->prepare('INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, ?)
                ON CONFLICT(bucket) DO UPDATE SET window_start = excluded.window_start, count = excluded.count')
                ->execute([$bucket, $now, $cost]);
            $pdo->commit();
            return true;
        }
        if ((int) $row['count'] + $cost > $limit) {
            $pdo->commit();
            if (function_exists('atasoft_security_log')) {
                atasoft_security_log('rate_limit', [
                    'scope' => 'auth_store',
                    'limit' => $limit,
                    'window' => $window,
                    'count' => (int) $row['count'] + $cost,
                ], null, 5);
            }
            return false;
        }
        $pdo->prepare('UPDATE rate_limits SET count = count + ? WHERE bucket = ?')->execute([$cost, $bucket]);
        $pdo->commit();
        return true;
    } catch (Throwable $e) {
        // ATASOFT security: a limiter that cannot read its store must fail
        // CLOSED. Returning "allowed" here silently disabled every rate limit
        // (sign-in callbacks, emergencies, chat) whenever SQLite was
        // unavailable. The failure is logged, throttled by the logger, so it
        // shows up in error.log without flooding it.
        try {
            if (isset($pdo) && $pdo instanceof PDO && $pdo->inTransaction()) {
                $pdo->rollBack();
            }
        } catch (Throwable $ignored) {
            // The request is refused below either way.
        }
        if (function_exists('atasoft_log_error')) {
            atasoft_log_error('auth', 'rate_limit_store_failed', [
                'bucket' => $bucket,
                'error' => $e->getMessage(),
            ], 30);
        }
        return false;
    }
}

/**
 * A state-changing request must come from this site. Origin is checked first
 * because it is the header a browser cannot forge from another origin; Referer
 * is the fallback, and a browser that sends neither must prove same-origin with
 * Sec-Fetch-Site.
 */
function atasoft_auth_same_origin(): bool
{
    $requestHost = strtolower((string) ($_SERVER['HTTP_HOST'] ?? ''));
    if ($requestHost === '') {
        $requestHost = strtolower((string) ($_SERVER['SERVER_NAME'] ?? ''));
    }
    $requestHost = trim((string) preg_replace('/:\d+$/', '', $requestHost), '[]');

    // The form can be reached through a proxy/preview host whose Host header
    // is not the canonical name. The configured application origin is the
    // authoritative public site, while the request host still has to be
    // accepted for normal direct deployments. Canonical and www variants are
    // equivalent for this CSRF defense.
    $allowed = [];
    $addHost = static function (string $host) use (&$allowed): void {
        $host = strtolower(rtrim(trim($host), '.'));
        if ($host === '') {
            return;
        }
        $allowed[$host] = true;
        if (str_starts_with($host, 'www.')) {
            $allowed[substr($host, 4)] = true;
        } else {
            $allowed['www.' . $host] = true;
        }
    };
    if ($requestHost !== '') {
        $addHost($requestHost);
    }
    if (function_exists('atasoft_auth_config')) {
        $parts = parse_url((string) (atasoft_auth_config()['app_origin'] ?? ''));
        if (is_array($parts) && !empty($parts['host'])) {
            $addHost((string) $parts['host']);
        }
    }
    if ($allowed === []) {
        return false;
    }

    foreach (['HTTP_ORIGIN' => 'origin', 'HTTP_REFERER' => 'referer'] as $header => $_) {
        $value = (string) ($_SERVER[$header] ?? '');
        if ($value === '') {
            continue;
        }
        $parts = parse_url($value);
        if (!is_array($parts) || empty($parts['host'])) {
            return false;
        }
        $originHost = strtolower(rtrim((string) $parts['host'], '.'));
        if (!isset($allowed[$originHost])) {
            return false;
        }
        return true;
    }

    $fetchSite = strtolower((string) ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? ''));
    return $fetchSite === 'same-origin' || $fetchSite === 'none';
}

/**
 * Small JSON body reader. The cap keeps a hostile request from making PHP
 * allocate an arbitrarily large string just to reject it.
 */
function atasoft_auth_json_body(int $maxBytes = 16384): array
{
    $raw = file_get_contents('php://input', false, null, 0, $maxBytes + 1);
    if ($raw === false || $raw === '') {
        return [];
    }
    if (strlen($raw) > $maxBytes) {
        atasoft_auth_json_error('payload_too_large', 'Request body is too large.', 413);
    }
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}

/**
 * Find a CA bundle for TLS verification. cURL does not use OpenSSL's default
 * paths on every PHP build (notably Windows and some cPanel images), so an
 * otherwise valid token request fails with cURL error 60. Resolve it once from
 * an explicit environment variable, PHP's ini settings, the project bundle or
 * a common system location. Verification itself is never turned off.
 */
function atasoft_auth_ca_bundle(): ?string
{
    static $resolved = false;
    if ($resolved !== false) {
        return $resolved;
    }
    $resolved = null;

    $candidates = [];
    foreach (['ATASOFT_CA_BUNDLE', 'CURL_CA_BUNDLE', 'SSL_CERT_FILE'] as $env) {
        $value = getenv($env);
        if (is_string($value) && trim($value) !== '') {
            $candidates[] = trim($value);
        }
    }

    // The live deployment's absolute bundle path. Prefer it over a stale
    // host-level curl.cainfo; keep the local bundle as a fallback for tests.
    $candidates[] = '/home/atasoftx/public_html/atc24radar.atasoft.xyz/inc/cacert.pem';

    foreach (['curl.cainfo', 'openssl.cafile'] as $ini) {
        $value = ini_get($ini);
        if (is_string($value) && trim($value) !== '') {
            $candidates[] = trim($value);
        }
    }

    // Shipped with the app so a host without a system bundle still works.
    $candidates[] = dirname(__DIR__) . DIRECTORY_SEPARATOR . 'cacert.pem';
    $candidates[] = '/etc/ssl/certs/ca-certificates.crt';
    $candidates[] = '/etc/pki/tls/certs/ca-bundle.crt';
    $candidates[] = '/etc/ssl/cert.pem';
    $candidates[] = '/usr/local/etc/openssl/cert.pem';
    foreach (['ProgramFiles', 'ProgramW6432'] as $env) {
        $base = getenv($env);
        if (is_string($base) && $base !== '') {
            $candidates[] = rtrim($base, '\\/') . '\\Git\\usr\\ssl\\certs\\ca-bundle.crt';
            $candidates[] = rtrim($base, '\\/') . '\\Common Files\\SSL\\cert.pem';
        }
    }
    if (function_exists('openssl_get_cert_locations')) {
        $locations = openssl_get_cert_locations();
        if (is_array($locations)) {
            foreach (['default_cert_file', 'default_cert_file_env'] as $key) {
                if (!empty($locations[$key]) && is_string($locations[$key])) {
                    $candidates[] = $locations[$key];
                }
            }
        }
    }

    foreach ($candidates as $candidate) {
        $candidate = trim($candidate);
        if ($candidate === '' || !is_file($candidate) || !is_readable($candidate)) {
            continue;
        }
        $size = @filesize($candidate);
        if ($size !== false && $size > 0) {
            $resolved = $candidate;
            break;
        }
    }
    return $resolved;
}

/**
 * Cloudflare's IP-literal DoH endpoint. It does not need a system DNS lookup
 * itself, so it keeps provider calls working when the shared host's resolver
 * times out. Operators can opt out with ATASOFT_DOH_URL=off or point this at
 * another HTTPS DoH endpoint.
 */
function atasoft_auth_doh_url(): ?string
{
    static $resolved = false;
    if ($resolved !== false) {
        return $resolved;
    }
    $value = getenv('ATASOFT_DOH_URL');
    if ($value === false || trim($value) === '') {
        $value = 'https://1.1.1.1/dns-query';
    }
    $value = trim($value);
    if (in_array(strtolower($value), ['0', 'off', 'none', 'disabled', 'no'], true)) {
        $resolved = null;
        return null;
    }
    $parts = parse_url($value);
    if (!is_array($parts)
        || strtolower((string) ($parts['scheme'] ?? '')) !== 'https'
        || empty($parts['host'])
        || isset($parts['user'])
        || isset($parts['pass'])
        || isset($parts['query'])
        || isset($parts['fragment'])) {
        $resolved = null;
        return null;
    }
    $resolved = $value;
    return $resolved;
}

/**
 * Resolve a provider hostname over the configured IP-literal DoH endpoint.
 * The returned IPv4 addresses are handed to CURLOPT_RESOLVE, so cURL does not
 * consult the local resolver at all. This matters on a Turkish server where
 * the system resolver returns empty/blocked answers for Roblox.
 *
 * @return list<string>
 */
function atasoft_auth_doh_resolve(string $host): array
{
    static $cache = [];
    $host = strtolower(trim($host));
    if ($host === '' || filter_var($host, FILTER_VALIDATE_IP) !== false) {
        return [];
    }
    if (array_key_exists($host, $cache)) {
        return $cache[$host];
    }
    $cache[$host] = [];
    if (!function_exists('curl_init')) {
        return [];
    }
    $dohUrl = atasoft_auth_doh_url();
    if ($dohUrl === null) {
        return [];
    }

    $ca = atasoft_auth_ca_bundle();
    $endpoints = array_values(array_unique([$dohUrl, 'https://1.0.0.1/dns-query']));
    $ips = [];
    foreach ($endpoints as $endpoint) {
        $separator = str_contains($endpoint, '?') ? '&' : '?';
        $queryUrl = $endpoint . $separator . 'name=' . rawurlencode($host) . '&type=A';
        $ch = curl_init($queryUrl);
        if (!$ch) {
            continue;
        }
        $options = [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_CONNECTTIMEOUT => 3,
            CURLOPT_TIMEOUT => 5,
            CURLOPT_HTTPHEADER => ['Accept: application/dns-json'],
            CURLOPT_USERAGENT => 'ATASOFT-ATC24Radar/1.0 (+https://atc24radar.atasoft.xyz)',
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
        ];
        if (defined('CURL_IPRESOLVE_V4')) {
            $options[CURLOPT_IPRESOLVE] = CURL_IPRESOLVE_V4;
        }
        if ($ca !== null) {
            $options[CURLOPT_CAINFO] = $ca;
        }
        curl_setopt_array($ch, $options);
        $body = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $errno = curl_errno($ch);
        curl_close($ch);
        if ($body === false || $errno !== 0 || $status !== 200) {
            continue;
        }
        $decoded = json_decode((string) $body, true);
        if (!is_array($decoded) || !is_array($decoded['Answer'] ?? null)) {
            continue;
        }
        foreach ($decoded['Answer'] as $answer) {
            if (!is_array($answer) || (int) ($answer['type'] ?? 0) !== 1) {
                continue;
            }
            $ip = (string) ($answer['data'] ?? '');
            if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
                $ips[] = $ip;
            }
        }
        if ($ips !== []) {
            break;
        }
    }
    $cache[$host] = array_values(array_unique($ips));
    return $cache[$host];
}

/** @return array{status:int, body:string, json:mixed, error:?string, transport:string, ca_bundle:?string} */
function atasoft_auth_http_stream(string $method, string $url, array $headers, ?string $body, int $timeout): array
{
    $ca = atasoft_auth_ca_bundle();
    $ssl = [
        'verify_peer' => true,
        'verify_peer_name' => true,
        'allow_self_signed' => false,
    ];
    if ($ca !== null) {
        $ssl['cafile'] = $ca;
    }
    $context = stream_context_create([
        'http' => [
            'method' => $method,
            'header' => implode("\r\n", array_merge(['Accept: application/json'], $headers)),
            'content' => $body ?? '',
            'timeout' => $timeout,
            'ignore_errors' => true,
            'follow_location' => 0,
        ],
        'ssl' => $ssl,
    ]);
    error_clear_last();
    $response = @file_get_contents($url, false, $context);
    $result = [
        'status' => (int) (atasoft_auth_last_status($http_response_header ?? []) ?? 0),
        'body' => '',
        'json' => null,
        'error' => null,
        'transport' => 'stream',
        'ca_bundle' => $ca,
        'doh_url' => null,
    ];
    if ($response === false) {
        $result['error'] = 'stream';
        $last = error_get_last();
        if (is_array($last) && isset($last['message'])) {
            $result['stream_error'] = substr((string) $last['message'], 0, 300);
        }
    } else {
        $result['body'] = (string) $response;
    }
    return $result;
}

/**
 * One small HTTP client for Discord, Bloxlink and Roblox. cURL is preferred
 * because the deployment already uses it; the stream wrapper is the fallback so
 * a host without ext-curl still signs users in. TLS verification is never
 * disabled. Every failure leaves the transport, cURL errno and Discord error
 * fields in the result so the OAuth callback can log a useful, secret-free
 * diagnostic instead of only "exchange_0".
 *
 * @return array{status:int, body:string, json:mixed, error:?string, transport:string, ca_bundle:?string, doh_url:?string, curl_errno:int, curl_error:string}
 */
function atasoft_auth_http(string $method, string $url, array $headers = [], ?string $body = null, int $timeout = 8, bool $allowDoh = true, bool $allowStreamFallback = true): array
{
    $method = strtoupper($method);
    $ca = atasoft_auth_ca_bundle();
    $dohUrl = $allowDoh ? atasoft_auth_doh_url() : null;
    $result = [
        'status' => 0,
        'body' => '',
        'json' => null,
        'error' => null,
        'transport' => '',
        'ca_bundle' => $ca,
        'doh_url' => null,
        'curl_errno' => 0,
        'curl_error' => '',
    ];

    // Defence in depth: even a caller that bypasses config validation cannot
    // send a production API key to a loopback mock. Tests set ATASOFT_ENV=test.
    $targetHost = strtolower((string) (parse_url($url, PHP_URL_HOST) ?: ''));
    if (in_array($targetHost, ['localhost', '127.0.0.1', '::1', '[::1]'], true)
        && !atasoft_auth_is_test_environment()) {
        return array_merge($result, ['error' => 'loopback_not_allowed', 'transport' => 'blocked']);
    }

    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        $options = [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_CONNECTTIMEOUT => min(5, $timeout),
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPHEADER => array_merge(['Accept: application/json'], $headers),
            CURLOPT_USERAGENT => 'ATASOFT-ATC24Radar/1.0 (+https://atc24radar.atasoft.xyz)',
            // Explicit, not inherited from a host that may have verification off.
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
        ];
        // A live OAuth callback measured 21.5 s here (the cURL timeout plus the
        // stream fallback timeout). The browser reaches Discord, the server
        // does not: on shared hosting this is often a broken IPv6 route that
        // leaves cURL and PHP streams waiting on an AAAA address. Discord,
        // Bloxlink and Roblox all publish IPv4 records; pin cURL to IPv4 so a
        // dead IPv6 path cannot consume the whole sign-in timeout.
        if (defined('CURL_IPRESOLVE_V4')) {
            $options[CURLOPT_IPRESOLVE] = CURL_IPRESOLVE_V4;
        }
        // Resolve provider DNS through the IP-literal DoH endpoint first, then
        // pin the result with CURLOPT_RESOLVE. No provider lookup may fall back
        // to the Turkish system resolver; that is the failure mode this path
        // exists to avoid. CURLOPT_DOH_URL remains a fallback for hosts whose
        // cURL does not accept CURLOPT_RESOLVE.
        $requestHost = strtolower((string) (parse_url($url, PHP_URL_HOST) ?: ''));
        $requestScheme = strtolower((string) (parse_url($url, PHP_URL_SCHEME) ?: 'https'));
        $requestPort = (int) (parse_url($url, PHP_URL_PORT) ?: ($requestScheme === 'http' ? 80 : 443));
        $dohResolvedIps = [];
        if ($allowDoh
            && $dohUrl !== null
            && $requestHost !== ''
            && !in_array($requestHost, ['localhost', '127.0.0.1', '::1', '[::1]'], true)
            && filter_var($requestHost, FILTER_VALIDATE_IP) === false) {
            $dohResolvedIps = atasoft_auth_doh_resolve($requestHost);
        }
        $useDoh = $dohUrl !== null
            && defined('CURLOPT_DOH_URL')
            && $requestHost !== ''
            && !in_array($requestHost, ['localhost', '127.0.0.1', '::1', '[::1]'], true)
            && filter_var($requestHost, FILTER_VALIDATE_IP) === false;
        if ($dohResolvedIps !== [] && defined('CURLOPT_RESOLVE')) {
            $options[CURLOPT_RESOLVE] = array_map(
                static fn (string $ip): string => $requestHost . ':' . $requestPort . ':' . $ip,
                $dohResolvedIps
            );
            $result['doh_url'] = $dohUrl;
            $result['doh_resolved'] = true;
        } elseif ($useDoh) {
            $options[CURLOPT_DOH_URL] = $dohUrl;
            $result['doh_url'] = $dohUrl;
        }
        if ($ca !== null) {
            $options[CURLOPT_CAINFO] = $ca;
        }
        if ($body !== null) {
            $options[CURLOPT_POSTFIELDS] = $body;
        }
        $configured = curl_setopt_array($ch, $options);
        if (!$configured) {
            // Fail closed instead of silently falling back to the system DNS
            // resolver, which is exactly what is blocked for Roblox here.
            $result['error'] = 'curl_config';
            $result['transport'] = 'curl';
            curl_close($ch);
            return $result;
        }
        $response = curl_exec($ch);
        $errno = curl_errno($ch);
        $result['transport'] = 'curl';
        $result['curl_errno'] = (int) $errno;
        $result['curl_error'] = substr((string) curl_error($ch), 0, 300);
        $result['status'] = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        if ($response === false || $errno !== 0) {
            $result['error'] = 'curl_' . $errno;
            // A TLS error often means the host has no CA bundle for cURL. Try
            // the stream wrapper (which may use its own default) before giving
            // up; both paths verify the certificate.
            if ($allowStreamFallback && in_array((int) $errno, [35, 51, 58, 59, 60, 77, 83, 90, 91], true)) {
                $fallback = atasoft_auth_http_stream($method, $url, $headers, $body, $timeout);
                $fallback['curl_errno'] = (int) $errno;
                $fallback['curl_error'] = $result['curl_error'];
                if ($fallback['status'] > 0 || $fallback['body'] !== '') {
                    $result = $fallback;
                } else {
                    $result['stream_error'] = $fallback['stream_error'] ?? $fallback['error'] ?? 'stream';
                    $result['stream_ca_bundle'] = $fallback['ca_bundle'] ?? null;
                }
            }
        } else {
            $result['body'] = (string) $response;
        }
        curl_close($ch);
    } else {
        $result = atasoft_auth_http_stream($method, $url, $headers, $body, $timeout);
        $result['curl_errno'] = 0;
        $result['curl_error'] = '';
    }

    if ($result['body'] !== '') {
        $decoded = json_decode($result['body'], true);
        if (is_array($decoded)) {
            $result['json'] = $decoded;
        }
    }
    return $result;
}

/**
 * Run GET requests in parallel and stop at the first response accepted by
 * $accept. The public Roblox profile mirrors are independent, so waiting for a
 * slow or rate-limited one after another only makes the user wait for the
 * slowest route. This helper keeps the first usable profile and cancels the
 * rest. cURL is required; the caller falls back to the sequential client when
 * ext-curl (or curl_multi) is unavailable. TLS verification is never disabled.
 *
 * @param array<string,string> $urls provider label => URL
 * @param callable(array):bool $accept
 * @return array{available:bool,winner:?string,result:?array,results:array<string,array>,elapsed_ms:int}
 */
function atasoft_auth_http_race(array $urls, callable $accept, int $timeout = 6): array
{
    $started = microtime(true);
    $output = [
        'available' => false,
        'winner' => null,
        'result' => null,
        'results' => [],
        'elapsed_ms' => 0,
    ];
    if ($urls === [] || !function_exists('curl_multi_init')) {
        return $output;
    }

    $ca = atasoft_auth_ca_bundle();
    $multi = curl_multi_init();
    if (!$multi) {
        return $output;
    }
    $output['available'] = true;
    $handles = [];
    $byHandle = [];
    $blockedResult = [
        'status' => 0, 'body' => '', 'json' => null,
        'error' => 'loopback_not_allowed', 'transport' => 'blocked',
        'ca_bundle' => $ca, 'doh_url' => null, 'curl_errno' => 0, 'curl_error' => '',
    ];

    foreach ($urls as $key => $url) {
        $key = (string) $key;
        $url = (string) $url;
        $host = strtolower((string) (parse_url($url, PHP_URL_HOST) ?: ''));
        $loopback = in_array($host, ['localhost', '127.0.0.1', '::1', '[::1]'], true);
        if ($host === '' || ($loopback && !atasoft_auth_is_test_environment())) {
            $output['results'][$key] = $blockedResult;
            continue;
        }

        $ch = curl_init($url);
        if (!$ch) {
            $output['results'][$key] = array_merge($blockedResult, [
                'error' => 'curl_init',
                'transport' => 'curl_multi',
            ]);
            continue;
        }
        $options = [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_CONNECTTIMEOUT => min(4, max(1, $timeout)),
            CURLOPT_TIMEOUT => max(1, $timeout),
            CURLOPT_CUSTOMREQUEST => 'GET',
            CURLOPT_HTTPHEADER => ['Accept: application/json', 'Cache-Control: no-cache'],
            CURLOPT_USERAGENT => 'ATASOFT-ATC24Radar/1.0 (+https://atc24radar.atasoft.xyz)',
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
        ];
        if (defined('CURL_IPRESOLVE_V4')) {
            $options[CURLOPT_IPRESOLVE] = CURL_IPRESOLVE_V4;
        }
        if ($ca !== null) {
            $options[CURLOPT_CAINFO] = $ca;
        }
        if (!curl_setopt_array($ch, $options) || curl_multi_add_handle($multi, $ch) !== CURLM_OK) {
            $output['results'][$key] = array_merge($blockedResult, [
                'error' => 'curl_config',
                'transport' => 'curl_multi',
            ]);
            curl_close($ch);
            continue;
        }
        $handles[$key] = $ch;
        $byHandle[spl_object_id($ch)] = $key;
    }

    $deadline = $started + max(1, $timeout) + 2.0;
    do {
        curl_multi_exec($multi, $running);
        while (($info = curl_multi_info_read($multi)) !== false) {
            $ch = $info['handle'];
            $id = spl_object_id($ch);
            $key = $byHandle[$id] ?? '';
            $body = (string) curl_multi_getcontent($ch);
            $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
            $errno = (int) ($info['result'] ?? 0);
            $decoded = $body !== '' ? json_decode($body, true) : null;
            $result = [
                'status' => $status,
                'body' => $body,
                'json' => is_array($decoded) ? $decoded : null,
                'error' => $errno === 0 ? null : 'curl_' . $errno,
                'transport' => 'curl_multi',
                'ca_bundle' => $ca,
                'doh_url' => null,
                'curl_errno' => $errno,
                'curl_error' => $errno !== 0 ? substr((string) curl_error($ch), 0, 300) : '',
            ];
            if ($key !== '') {
                $output['results'][$key] = $result;
                if ($output['winner'] === null
                    && $errno === 0
                    && $status === 200
                    && is_array($result['json'])
                    && $accept($result)) {
                    $output['winner'] = $key;
                    $output['result'] = $result;
                }
            }
            curl_multi_remove_handle($multi, $ch);
            curl_close($ch);
            unset($handles[$key], $byHandle[$id]);
        }
        if ($output['winner'] !== null) {
            break;
        }
        if ($running > 0) {
            $selected = curl_multi_select($multi, 0.2);
            if ($selected === -1) {
                usleep(50000);
            }
        }
    } while ($running > 0 && microtime(true) < $deadline);

    // Cancel anything still in flight. A late response cannot change the winner
    // and would only keep the HTTP request open.
    foreach ($handles as $key => $ch) {
        if (!isset($output['results'][$key])) {
            $output['results'][$key] = [
                'status' => 0, 'body' => '', 'json' => null,
                'error' => $output['winner'] !== null ? 'race_cancelled' : 'race_timeout',
                'transport' => 'curl_multi', 'ca_bundle' => $ca, 'doh_url' => null,
                'curl_errno' => 0, 'curl_error' => '',
            ];
        }
        curl_multi_remove_handle($multi, $ch);
        curl_close($ch);
    }
    curl_multi_close($multi);
    $output['elapsed_ms'] = (int) round((microtime(true) - $started) * 1000);
    return $output;
}

function atasoft_auth_last_status(array $headers): ?int
{
    foreach ($headers as $header) {
        if (preg_match('#^HTTP/\S+\s+(\d{3})#', (string) $header, $m)) {
            return (int) $m[1];
        }
    }
    return null;
}

/** A short opaque reference shown to the user and written to the diagnostic log. */
function atasoft_auth_oauth_trace(): string
{
    return bin2hex(random_bytes(6));
}

/**
 * Proof that the diagnostic page was opened from this deployment's error page.
 * The HMAC key is the server-only client secret; the resulting signature is a
 * capability, not a credential, and is safe to put in a URL.
 */
function atasoft_auth_oauth_diagnostic_signature(string $trace): string
{
    $config = atasoft_auth_config();
    return substr(hash_hmac('sha256', 'oauth-diagnose|' . $trace, (string) $config['discord_client_secret']), 0, 24);
}

function atasoft_auth_oauth_scrub_value($value, int $depth = 0)
{
    if ($depth > 3) {
        return '[depth-limit]';
    }
    if (is_array($value)) {
        $safe = [];
        foreach (array_slice($value, 0, 30, true) as $key => $item) {
            $safe[preg_replace('/[^a-z0-9_\-]/i', '_', (string) $key) ?: 'field'] = atasoft_auth_oauth_scrub_value($item, $depth + 1);
        }
        return $safe;
    }
    if (is_object($value) || is_resource($value)) {
        return '[object]';
    }
    if (is_string($value)) {
        $clean = preg_replace('/[\x00-\x1F\x7F]/', ' ', $value) ?? '';
        return substr($clean, 0, 500);
    }
    if (is_bool($value) || is_int($value) || is_float($value) || $value === null) {
        return $value;
    }
    return '[value]';
}

/**
 * Structured, best-effort OAuth diagnostics. Values are whitelisted and keys
 * that could carry a code, state, token, cookie or secret are redacted. Any
 * configured secret is also scrubbed from the final JSON, so a future caller
 * cannot accidentally write it to disk. Never let a log failure break login.
 */
function atasoft_auth_oauth_log(string $event, array $fields = [], ?string $trace = null): string
{
    $trace = ($trace !== null && $trace !== '') ? $trace : atasoft_auth_oauth_trace();
    $safe = [];
    foreach ($fields as $key => $value) {
        $key = preg_replace('/[^a-z0-9_\-]/i', '_', (string) $key) ?: 'field';
        $lower = strtolower($key);
        $sensitive = in_array($lower, ['code', 'state', 'state_hash', 'access_token', 'refresh_token', 'client_secret', 'secret', 'authorization', 'cookie', 'session', 'password', 'token'], true)
            || str_contains($lower, 'secret')
            || str_contains($lower, 'token')
            || str_contains($lower, 'password')
            || str_contains($lower, 'authorization')
            || str_contains($lower, 'cookie')
            || str_contains($lower, 'session');
        $safe[$key] = $sensitive ? '[redacted]' : atasoft_auth_oauth_scrub_value($value);
    }
    $entry = [
        'ts' => gmdate('c'),
        'event' => substr(preg_replace('/[^a-z0-9_\-]/i', '_', $event) ?: 'event', 0, 64),
        'trace' => $trace,
    ] + $safe;
    $line = json_encode($entry, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    if (!is_string($line)) {
        return $trace;
    }
    if (function_exists('atasoft_auth_config')) {
        $config = atasoft_auth_config();
        foreach (['discord_client_secret', 'discord_bot_token', 'bloxlink_api_key'] as $secretKey) {
            $secret = (string) ($config[$secretKey] ?? '');
            if (strlen($secret) >= 6) {
                $line = str_replace($secret, '[redacted]', $line);
            }
        }
    }
    $dir = dirname(__DIR__, 2) . DIRECTORY_SEPARATOR . 'storage';
    if (!is_dir($dir)) {
        return $trace;
    }
    $file = $dir . DIRECTORY_SEPARATOR . 'oauth-debug.log';
    if (is_file($file) && (int) @filesize($file) > 524288) {
        @rename($file, $file . '.1');
    }
    @file_put_contents($file, $line . PHP_EOL, FILE_APPEND | LOCK_EX);
    @chmod($file, 0600);
    return $trace;
}

/** Safe request shape for the debug log: names and lengths, never query values. */
function atasoft_auth_oauth_request_summary(): array
{
    $uri = (string) ($_SERVER['REQUEST_URI'] ?? '');
    $path = (string) (parse_url($uri, PHP_URL_PATH) ?: '');
    return [
        'method' => atasoft_auth_method(),
        'path' => substr($path, 0, 160),
        'host' => substr((string) ($_SERVER['HTTP_HOST'] ?? ''), 0, 160),
        'forwarded_proto' => substr((string) ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? ''), 0, 20),
        'cf_visitor' => substr((string) ($_SERVER['HTTP_CF_VISITOR'] ?? ''), 0, 160),
        'https' => !empty($_SERVER['HTTPS']) && strtolower((string) $_SERVER['HTTPS']) !== 'off',
        'has_code' => isset($_GET['code']) && (string) $_GET['code'] !== '',
        'has_state' => isset($_GET['state']) && (string) $_GET['state'] !== '',
        'has_iss' => isset($_GET['iss']) && (string) $_GET['iss'] !== '',
        'state_length' => strlen((string) ($_GET['state'] ?? '')),
        'cookie_names' => implode(',', array_slice(array_keys($_COOKIE), 0, 20)),
        'user_agent' => substr((string) ($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 200),
    ];
}

/** A tiny user-facing error code, never a provider payload or a token. */
function atasoft_auth_error_code(string $fallback = 'oauth_failed'): string
{
    $raw = (string) ($_GET['error'] ?? '');
    if ($raw === '') {
        return $fallback;
    }
    $raw = preg_replace('/[^a-z0-9_]/i', '', $raw) ?? '';
    return $raw !== '' ? substr($raw, 0, 48) : $fallback;
}
