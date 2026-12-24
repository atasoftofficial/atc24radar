<?php
declare(strict_types=1);

// The same resolver the signed-in site layer uses (inc/auth/http.php), so the
// API and the site can never disagree about who the client is behind
// Cloudflare.
require_once dirname(__DIR__, 2) . '/inc/client-ip.php';
require_once dirname(__DIR__, 2) . '/inc/crypto.php';

/**
 * Request identity helpers.
 *
 * A browser request is attributed to an approved website by the Origin (or,
 * failing that, Referer) header. That header is easy to forge, and this code
 * never pretends otherwise - ownership is established once, during
 * registration, by a verification file on the domain itself. The header is used
 * for attribution and rate limiting, not as proof of ownership.
 *
 * The Windows app has no domain and no static key in its binary. It sends the
 * revocable 15-day session token it already holds from sign-in instead; that
 * token is checked against the live desktop session, not against the domain
 * allow-list.
 *
 * CORS is a browser rule. It is set only for an approved origin, but a
 * non-browser client can send any Origin it likes; the real protection is the
 * domain whitelist plus per-domain and global limits.
 */

/** Canonical textual form of an IPv4/IPv6 address, or '' when it is not an IP. */
function atasoft_api_normalize_ip(string $value): string
{
    $value = trim($value);
    if ($value === '') {
        return '';
    }
    // Strip an IPv6 zone identifier (fe80::1%eth0); it is link-local and will
    // be rejected later anyway, but it must not break parsing.
    $zone = strpos($value, '%');
    if ($zone !== false) {
        $value = substr($value, 0, $zone);
    }
    if (stripos($value, '::ffff:') === 0) {
        $mapped = substr($value, 7);
        if (filter_var($mapped, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) !== false) {
            $value = $mapped;
        }
    }
    if (filter_var($value, FILTER_VALIDATE_IP) === false) {
        return '';
    }
    $packed = @inet_pton($value);
    if (!is_string($packed)) {
        return '';
    }
    // IPv4-mapped IPv6 in any notation (::ffff:7f00:1 as well as
    // ::ffff:127.0.0.1) must resolve to the IPv4 address so the public-address
    // check cannot be bypassed with a mapped loopback/private address.
    if (strlen($packed) === 16
        && substr($packed, 0, 10) === str_repeat("\0", 10)
        && substr($packed, 10, 2) === "\xff\xff") {
        $mapped = @inet_ntop(substr($packed, 12, 4));
        return is_string($mapped) ? $mapped : '';
    }
    $canonical = @inet_ntop($packed);
    return is_string($canonical) ? $canonical : '';
}

/** Whether an address is inside one CIDR, with IPv4 and IPv6 kept separate. */
function atasoft_api_ip_in_cidr(string $ip, string $cidr): bool
{
    $cidr = trim($cidr);
    if (!str_contains($cidr, '/')) {
        return false;
    }
    [$network, $bits] = explode('/', $cidr, 2);
    $bits = (int) $bits;
    $ipBin = @inet_pton(trim($ip));
    $networkBin = @inet_pton(trim($network));
    if (!is_string($ipBin) || !is_string($networkBin) || strlen($ipBin) !== strlen($networkBin)) {
        return false;
    }
    $maxBits = strlen($ipBin) * 8;
    if ($bits < 0 || $bits > $maxBits) {
        return false;
    }
    $fullBytes = intdiv($bits, 8);
    if (substr($ipBin, 0, $fullBytes) !== substr($networkBin, 0, $fullBytes)) {
        return false;
    }
    $remainder = $bits % 8;
    if ($remainder === 0) {
        return true;
    }
    $mask = (0xff << (8 - $remainder)) & 0xff;
    return (ord($ipBin[$fullBytes]) & $mask) === (ord($networkBin[$fullBytes]) & $mask);
}

/** @param list<string> $cidrs */
function atasoft_api_ip_in_any_cidr(string $ip, array $cidrs): bool
{
    foreach ($cidrs as $cidr) {
        if (atasoft_api_ip_in_cidr($ip, (string) $cidr)) {
            return true;
        }
    }
    return false;
}

/** True for a globally routable address, false for private, loopback, CGNAT and documentation space. */
function atasoft_api_is_public_ip(string $ip): bool
{
    $ip = atasoft_api_normalize_ip($ip);
    if ($ip === '') {
        return false;
    }
    if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) {
        return false;
    }
    $blocked = filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) !== false
        ? ['0.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '192.0.0.0/24',
           '192.0.2.0/24', '192.88.99.0/24', '198.18.0.0/15', '198.51.100.0/24',
           '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4']
        : ['::/96', '::1/128', '::ffff:0:0/96', 'fc00::/7', 'fe80::/10', 'ff00::/8', '2001:db8::/32'];
    foreach ($blocked as $cidr) {
        if (atasoft_api_ip_in_cidr($ip, $cidr)) {
            return false;
        }
    }
    return true;
}

function atasoft_api_is_loopback_ip(string $ip): bool
{
    $ip = atasoft_api_normalize_ip($ip);
    return $ip !== '' && (atasoft_api_ip_in_cidr($ip, '127.0.0.0/8') || $ip === '::1');
}

/** The only origins temporary testing access accepts, besides no Origin at all. */
function atasoft_api_is_loopback_origin(string $origin): bool
{
    if ($origin === '') {
        return false;
    }
    $parts = parse_url($origin);
    if (!is_array($parts) || empty($parts['scheme']) || empty($parts['host'])) {
        return false;
    }
    if (!in_array(strtolower((string) $parts['scheme']), ['http', 'https'], true)) {
        return false;
    }
    if (!empty($parts['user']) || !empty($parts['pass'])) {
        return false;
    }
    $host = strtolower(rtrim(trim((string) $parts['host']), '.'));
    $host = trim($host, '[]');
    if ($host === 'localhost' || str_ends_with($host, '.localhost')) {
        return true;
    }
    return atasoft_api_is_loopback_ip($host);
}

/**
 * True when the caller is the API's own canonical site (for example a fetch
 * from /api/playground). This is separate from an approved application: it
 * only lets the signed-in playground exercise an already-granted test window.
 */
function atasoft_api_is_site_origin(string $host, string $origin = ''): bool
{
    if ($host === '') {
        return false;
    }
    $public = parse_url(atasoft_api_public_origin());
    if (!is_array($public) || empty($public['host'])) {
        return false;
    }
    $publicHost = strtolower((string) $public['host']);
    if (strcasecmp(rtrim(trim($host), '.'), $publicHost) !== 0) {
        return false;
    }
    if ($origin === '') {
        return true;
    }
    $parts = parse_url($origin);
    if (!is_array($parts) || empty($parts['scheme']) || empty($parts['host'])) {
        return false;
    }
    $publicScheme = strtolower((string) ($public['scheme'] ?? 'https'));
    $publicPort = (int) ($public['port'] ?? ($publicScheme === 'https' ? 443 : 80));
    $originScheme = strtolower((string) $parts['scheme']);
    $originPort = (int) ($parts['port'] ?? ($originScheme === 'https' ? 443 : 80));
    return strcasecmp(rtrim((string) $parts['host'], '.'), $publicHost) === 0
        && $originScheme === $publicScheme
        && $originPort === $publicPort;
}

/**
 * The address the TCP connection actually came from, unless that connection is
 * one of the explicitly trusted reverse proxies. The resolution itself lives
 * in inc/client-ip.php so the signed-in site layer uses the identical rules.
 */
function atasoft_api_client_ip(): string
{
    $ip = atasoft_client_ip_resolve((string) ($_SERVER['REMOTE_ADDR'] ?? ''));
    return $ip !== '' ? $ip : '0.0.0.0';
}

function atasoft_api_ip_hash(): string
{
    $config = atasoft_api_config();
    // A keyed hash is only private when the key is private. The public origin
    // is not a secret, so a deployment that has not set ATASOFT_IP_PEPPER keeps
    // the old behaviour (the bucket is still useful for rate limiting) while a
    // configured pepper makes the pseudonym non-enumerable over the IPv4 space.
    $pepper = trim((string) getenv('ATASOFT_IP_PEPPER'));
    if ($pepper === '' && function_exists('atasoft_auth_config')) {
        $authConfig = atasoft_auth_config();
        $pepper = trim((string) ($authConfig['ip_pepper'] ?? ''));
    }
    if ($pepper === '') {
        $pepper = 'atasoft-api|' . $config['public_origin'];
    }
    return substr(atasoft_crypto_hmac_hex(atasoft_api_client_ip(), $pepper), 0, 40);
}

/**
 * The paired desktop session token, or ''. The Windows app already holds this
 * 64-hex secret after its browser sign-in; sending it as a Bearer token (or
 * X-ATASOFT-KEY) lets the data API attribute the call to a real account
 * instead of a domain. It is the same revocable, 15-day session the app uses
 * for chat and the flight board, so signing out ends API access too.
 */
function atasoft_api_desktop_token(): string
{
    $authorization = trim((string) ($_SERVER['HTTP_AUTHORIZATION'] ?? ''));
    if ($authorization === '' && function_exists('getallheaders')) {
        foreach (getallheaders() as $name => $value) {
            if (strcasecmp((string) $name, 'Authorization') === 0) {
                $authorization = trim((string) $value);
                break;
            }
        }
    }
    if ($authorization === '') {
        $authorization = trim((string) ($_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? ''));
    }
    if (preg_match('/^Bearer\s+([a-f0-9]{64})$/i', $authorization, $match)) {
        return strtolower($match[1]);
    }
    $key = trim((string) ($_SERVER['HTTP_X_ATASOFT_KEY'] ?? ''));
    if (preg_match('/^[a-f0-9]{64}$/i', $key)) {
        return strtolower($key);
    }
    return '';
}

/** The host that claims to be using the API, lower-case and without a port. */
function atasoft_api_origin_host(): string
{
    foreach (['HTTP_ORIGIN', 'HTTP_REFERER'] as $key) {
        $value = trim((string) ($_SERVER[$key] ?? ''));
        if ($value === '') {
            continue;
        }
        $parts = parse_url($value);
        if (!is_array($parts) || empty($parts['host'])) {
            continue;
        }
        if (!empty($parts['user']) || !empty($parts['pass'])) {
            continue;
        }
        $scheme = strtolower((string) ($parts['scheme'] ?? ''));
        if ($scheme !== '' && !in_array($scheme, ['http', 'https'], true)) {
            continue;
        }
        return strtolower(rtrim((string) $parts['host'], '.'));
    }
    return '';
}

function atasoft_api_origin_header(): string
{
    $origin = trim((string) ($_SERVER['HTTP_ORIGIN'] ?? ''));
    if ($origin === '') {
        return '';
    }
    $parts = parse_url($origin);
    if (!is_array($parts) || empty($parts['scheme']) || empty($parts['host'])) {
        return '';
    }
    if (!in_array(strtolower((string) $parts['scheme']), ['http', 'https'], true)) {
        return '';
    }
    return strtolower((string) $parts['scheme']) . '://' . strtolower((string) $parts['host'])
        . (isset($parts['port']) ? ':' . (int) $parts['port'] : '');
}

/**
 * Strict browser-origin match for a permanently approved domain.
 *
 * An approved site is reached over HTTPS on the registered host (or its www
 * twin) on the default port. Different schemes, non-default ports and a
 * trailing-dot host are different browser origins and must not receive CORS
 * headers or API access. The loopback temporary-testing path keeps its own
 * separate rules.
 */
function atasoft_api_origin_matches_domain(string $origin, string $domain): bool
{
    $origin = trim($origin);
    $domain = strtolower(rtrim(trim($domain), '.'));
    if ($origin === '' || $domain === '') {
        return false;
    }
    $parts = parse_url($origin);
    if (!is_array($parts) || empty($parts['scheme']) || empty($parts['host'])) {
        return false;
    }
    if (!empty($parts['user']) || !empty($parts['pass'])) {
        return false;
    }
    if (strtolower((string) $parts['scheme']) !== 'https') {
        return false;
    }
    if (isset($parts['port']) && (int) $parts['port'] !== 443) {
        return false;
    }
    $rawHost = strtolower((string) $parts['host']);
    if ($rawHost === '' || str_ends_with($rawHost, '.')) {
        return false;
    }
    $host = trim($rawHost, '[]');
    $candidates = [$domain];
    if (str_starts_with($domain, 'www.')) {
        $candidates[] = substr($domain, 4);
    } else {
        $candidates[] = 'www.' . $domain;
    }
    return in_array($host, array_values(array_unique($candidates)), true);
}

function atasoft_api_cors_headers(string $origin): void
{
    if (headers_sent() || $origin === '') {
        return;
    }
    header('Access-Control-Allow-Origin: ' . $origin);
    header('Vary: Origin');
    header('Access-Control-Allow-Methods: GET, HEAD, OPTIONS');
    header('Access-Control-Allow-Headers: Accept, Last-Event-ID, Cache-Control, If-None-Match, If-Modified-Since');
    // A browser client must be able to read the validators it sends back.
    header('Access-Control-Expose-Headers: ETag, Last-Modified, Retry-After');
    header('Access-Control-Max-Age: 600');
}

/** A short, non-sensitive request fingerprint for the audit log. */
function atasoft_api_request_summary(): array
{
    $path = (string) (parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH) ?: '/');
    return [
        'method' => strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET')),
        'path' => substr($path, 0, 160),
        'origin' => substr(atasoft_api_origin_host(), 0, 120),
        'ip_hash' => substr(atasoft_api_ip_hash(), 0, 24),
    ];
}

/** Is this a loopback host from the local test harness? */
function atasoft_api_is_loopback_host(string $host): bool
{
    return in_array(strtolower(trim($host, '[]')), ['localhost', '127.0.0.1', '::1'], true);
}
