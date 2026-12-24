<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - one client-address resolver for the whole site.
 *
 * The radar runs behind Cloudflare, so on the origin every request arrives
 * from a Cloudflare edge address in REMOTE_ADDR. Anything that attributes a
 * request to a person - rate limits, the session IP pseudonym, the public
 * API's accounting - has to see the real client, not the edge; otherwise every
 * visitor shares one bucket and one attacker can exhaust it for everybody.
 *
 * The rules are the ones the public API already followed:
 *   - REMOTE_ADDR is the truth by default;
 *   - CF-Connecting-IP / X-Forwarded-For are read ONLY when the socket peer is
 *     one of the trusted proxy networks, so a direct client cannot opt in by
 *     sending the header itself;
 *   - X-Forwarded-For is walked from the right, because a client may prepend
 *     invented entries and the nearest proxy appends the real one.
 *
 * Both inc/auth/http.php (the site session layer) and api/config/http.php (the
 * public API) call these functions, so there is exactly one definition of
 * "who is calling" on the site.
 */

function atasoft_client_ip_env(string $name, ?string $default = null): ?string
{
    $value = getenv($name);
    if ($value === false || $value === '') {
        return $default;
    }
    return (string) $value;
}

/**
 * Proxy networks whose forwarding headers may be believed. Cloudflare is on by
 * default because the live site sits behind it; an operator can disable that
 * or add another proxy. Both the site-wide names and the existing
 * ATASOFT_API_* names are accepted, so a deployment that already set the API
 * value keeps working unchanged.
 *
 * @return list<string>
 */
function atasoft_client_ip_trusted_cidrs(): array
{
    static $cidrs = null;
    if (is_array($cidrs)) {
        return $cidrs;
    }

    $cidrs = [];
    $trustCloudflare = atasoft_client_ip_env('ATASOFT_TRUST_CLOUDFLARE');
    if ($trustCloudflare === null) {
        $trustCloudflare = atasoft_client_ip_env('ATASOFT_API_TRUST_CLOUDFLARE', '1');
    }
    if (filter_var((string) $trustCloudflare, FILTER_VALIDATE_BOOLEAN)) {
        $cidrs = [
            '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22',
            '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20',
            '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
            '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
            '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32',
            '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
        ];
    }
    $extra = (string) (atasoft_client_ip_env('ATASOFT_TRUSTED_PROXIES', '') ?? '');
    if ($extra === '') {
        $extra = (string) (atasoft_client_ip_env('ATASOFT_API_TRUSTED_PROXIES', '') ?? '');
    }
    foreach (preg_split('/[\s,]+/', $extra) ?: [] as $cidr) {
        $cidr = trim($cidr);
        if ($cidr !== '' && str_contains($cidr, '/')) {
            $cidrs[] = $cidr;
        }
    }

    $cidrs = array_values(array_unique($cidrs));
    return $cidrs;
}

/** Canonical textual form of an IPv4/IPv6 address, or '' when it is not an IP. */
function atasoft_client_ip_normalize(string $value): string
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
    // IPv4-mapped IPv6 in any notation must resolve to the IPv4 address so the
    // public-address check cannot be bypassed with a mapped private address.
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
function atasoft_client_ip_in_cidr(string $ip, string $cidr): bool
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
function atasoft_client_ip_in_any_cidr(string $ip, array $cidrs): bool
{
    foreach ($cidrs as $cidr) {
        if (atasoft_client_ip_in_cidr($ip, (string) $cidr)) {
            return true;
        }
    }
    return false;
}

/** True for a globally routable address, false for private, loopback, CGNAT and documentation space. */
function atasoft_client_ip_is_public(string $ip): bool
{
    $ip = atasoft_client_ip_normalize($ip);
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
        if (atasoft_client_ip_in_cidr($ip, $cidr)) {
            return false;
        }
    }
    return true;
}

function atasoft_client_ip_is_loopback(string $ip): bool
{
    $ip = atasoft_client_ip_normalize($ip);
    return $ip !== '' && (atasoft_client_ip_in_cidr($ip, '127.0.0.0/8') || $ip === '::1');
}

/**
 * The address the TCP connection actually came from, unless that connection is
 * one of the explicitly trusted reverse proxies. X-Forwarded-For from a direct
 * client is ignored completely; it is not an identity header.
 *
 * Returns '' only when no usable address exists at all.
 */
function atasoft_client_ip_resolve(?string $remoteAddr = null): string
{
    $remote = atasoft_client_ip_normalize((string) ($remoteAddr ?? ($_SERVER['REMOTE_ADDR'] ?? '')));
    if ($remote === '') {
        return '';
    }
    if (!atasoft_client_ip_in_any_cidr($remote, atasoft_client_ip_trusted_cidrs())) {
        return $remote;
    }
    // Cloudflare writes this header at its edge; it is only read after the
    // socket address above proved the request came through a trusted proxy.
    $cloudflare = atasoft_client_ip_normalize((string) ($_SERVER['HTTP_CF_CONNECTING_IP'] ?? ''));
    if ($cloudflare !== '' && atasoft_client_ip_is_public($cloudflare)) {
        return $cloudflare;
    }
    $forwarded = (string) ($_SERVER['HTTP_X_FORWARDED_FOR'] ?? '');
    foreach (array_reverse(explode(',', $forwarded)) as $part) {
        $candidate = atasoft_client_ip_normalize($part);
        if ($candidate === '' || !atasoft_client_ip_is_public($candidate)) {
            continue;
        }
        if (!atasoft_client_ip_in_any_cidr($candidate, atasoft_client_ip_trusted_cidrs())) {
            return $candidate;
        }
    }
    return $remote;
}
