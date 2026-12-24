<?php
declare(strict_types=1);

/**
 * Domain registration and ownership verification.
 *
 * A domain is accepted into the register only after the applicant publishes a
 * random token at /.well-known/atc24radar-verify.txt on that domain. The check
 * runs server-side, over HTTPS, with redirects disabled and the resolved public
 * address pinned (so a DNS answer cannot change between the safety check and the
 * fetch). Private, loopback and link-local addresses are refused.
 */

/** @return array{ok:bool,domain:string,error:string} */
function atasoft_api_normalize_domain(string $input): array
{
    $value = trim($input);
    if ($value === '' || strlen($value) > 300) {
        return ['ok' => false, 'domain' => '', 'error' => 'Enter the website domain.'];
    }
    if (preg_match('#^[a-z][a-z0-9+.-]*://#i', $value) === 1) {
        $parts = parse_url($value);
        if (!is_array($parts) || empty($parts['host'])) {
            return ['ok' => false, 'domain' => '', 'error' => 'That is not a readable website address.'];
        }
        if (!empty($parts['user']) || !empty($parts['pass'])) {
            return ['ok' => false, 'domain' => '', 'error' => 'Enter a plain domain, not an address with credentials.'];
        }
        $value = (string) $parts['host'];
    } else {
        $value = (string) (preg_split('#[/?\#]#', $value)[0] ?? '');
    }
    $value = strtolower(rtrim(trim($value), '.'));
    if (str_contains($value, ':')) {
        $value = (string) (preg_split('/:/', $value)[0] ?? '');
    }

    if (function_exists('idn_to_ascii') && preg_match('/[^\x20-\x7E]/', $value) === 1) {
        $ascii = idn_to_ascii($value, IDNA_DEFAULT, INTL_IDNA_VARIANT_UTS46);
        if (is_string($ascii) && $ascii !== '') {
            $value = strtolower($ascii);
        }
    }

    if (filter_var($value, FILTER_VALIDATE_IP) !== false) {
        return ['ok' => false, 'domain' => '', 'error' => 'Enter a domain name, not an IP address.'];
    }
    if (atasoft_api_is_loopback_host($value) || str_ends_with($value, '.local')
        || str_ends_with($value, '.localhost') || str_ends_with($value, '.internal')
        || str_ends_with($value, '.localdomain') || str_ends_with($value, '.home.arpa')
        || $value === 'metadata.google.internal') {
        return ['ok' => false, 'domain' => '', 'error' => 'That host cannot be registered.'];
    }
    if (strlen($value) < 4 || strlen($value) > 253
        || preg_match('/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/', $value) !== 1) {
        return ['ok' => false, 'domain' => '', 'error' => 'Enter a domain such as example.com (no path, port or wildcard).'];
    }
    return ['ok' => true, 'domain' => $value, 'error' => ''];
}

/** @return list<string> public IP addresses for a host, empty when it does not resolve publicly */
function atasoft_api_domain_ips(string $domain): array
{
    static $cache = [];
    if (array_key_exists($domain, $cache)) {
        return $cache[$domain];
    }
    $ips = [];
    $v4 = @gethostbynamel($domain);
    if (is_array($v4)) {
        foreach ($v4 as $ip) {
            if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) !== false) {
                $ips[] = $ip;
            }
        }
    }
    if (function_exists('dns_get_record')) {
        $v6 = @dns_get_record($domain, DNS_AAAA);
        if (is_array($v6)) {
            foreach ($v6 as $record) {
                $ip = (string) ($record['ipv6'] ?? '');
                if ($ip !== '' && filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) !== false) {
                    $ips[] = $ip;
                }
            }
        }
    }
    $public = [];
    foreach (array_unique($ips) as $ip) {
        // Use the one canonical public-address test (it also blocks CGNAT,
        // documentation and IPv4-mapped IPv6). PHP's raw priv/res flags alone
        // accept 100.64.0.0/10 and ::ffff:<private>.
        $isPublic = function_exists('atasoft_api_is_public_ip')
            ? atasoft_api_is_public_ip($ip)
            : filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) !== false;
        if ($isPublic) {
            $public[] = $ip;
        }
    }
    $cache[$domain] = $public;
    return $public;
}

/**
 * Verify the token published by the applicant.
 *
 * @return array{ok:bool,error:string,status:int,detail:array<string,mixed>}
 */
function atasoft_api_verify_domain(string $domain, string $token): array
{
    $config = atasoft_api_config();
    $token = trim($token);
    if ($token === '' || strlen($token) < 16) {
        return ['ok' => false, 'error' => 'The verification token is missing.', 'status' => 0, 'detail' => []];
    }

    $fixtureBase = atasoft_api_env('ATASOFT_API_VERIFY_BASE');
    $useFixture = is_string($fixtureBase) && $fixtureBase !== '' && !atasoft_api_is_production();
    $path = (string) $config['verification']['path'];

    if ($useFixture) {
        $url = rtrim($fixtureBase, '/') . $path;
        $hostForPin = (string) (parse_url($url, PHP_URL_HOST) ?: '');
        $pin = null;
    } else {
        $ips = atasoft_api_domain_ips($domain);
        if ($ips === []) {
            return [
                'ok' => false,
                'error' => 'The domain does not resolve to a public address yet.',
                'status' => 0,
                'detail' => ['reason' => 'dns'],
            ];
        }
        $url = 'https://' . $domain . $path;
        $hostForPin = $domain;
        $pin = $ips[0];
    }

    if (!function_exists('curl_init')) {
        return ['ok' => false, 'error' => 'Domain verification needs the cURL extension on the server.', 'status' => 0, 'detail' => []];
    }

    $ch = curl_init($url);
    $options = [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_CONNECTTIMEOUT => 4,
        CURLOPT_TIMEOUT => max(4, (int) $config['verification']['timeout']),
        CURLOPT_USERAGENT => 'ATASOFT-ATC24Radar-Verifier/1.0',
        CURLOPT_HTTPHEADER => ['Accept: text/plain, */*', 'Cache-Control: no-cache'],
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
    ];
    if ($pin !== null && defined('CURLOPT_RESOLVE')) {
        $options[CURLOPT_RESOLVE] = [$hostForPin . ':443:' . $pin];
    }
    if (defined('CURL_IPRESOLVE_V4')) {
        $options[CURLOPT_IPRESOLVE] = CURL_IPRESOLVE_V4;
    }
    curl_setopt_array($ch, $options);
    $body = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $errno = (int) curl_errno($ch);
    curl_close($ch);

    if ($body === false || $errno !== 0) {
        return [
            'ok' => false,
            'error' => 'The verification file could not be fetched from the domain.',
            'status' => $status,
            'detail' => ['reason' => 'transport', 'curl_errno' => $errno],
        ];
    }
    if ($status === 404) {
        return [
            'ok' => false,
            'error' => 'No verification file was found at the required path.',
            'status' => $status,
            'detail' => ['reason' => 'missing'],
        ];
    }
    if ($status !== 200) {
        return [
            'ok' => false,
            'error' => 'The domain answered HTTP ' . $status . ' for the verification file.',
            'status' => $status,
            'detail' => ['reason' => 'http'],
        ];
    }
    if (strlen((string) $body) > (int) $config['verification']['max_body']) {
        return ['ok' => false, 'error' => 'The verification file is unexpectedly large.', 'status' => $status, 'detail' => []];
    }
    if (!hash_equals($token, trim((string) $body))) {
        return [
            'ok' => false,
            'error' => 'The verification file does not contain this application token.',
            'status' => $status,
            'detail' => ['reason' => 'mismatch'],
        ];
    }
    return ['ok' => true, 'error' => '', 'status' => $status, 'detail' => ['reason' => 'match']];
}

/**
 * The host forms an approved application accepts: the registered name and its
 * www. twin. No wildcard subdomains, because a subdomain can be delegated to a
 * third party and would silently widen the approval.
 *
 * @return list<string>
 */
function atasoft_api_domain_candidates(string $host): array
{
    $host = strtolower(rtrim(trim($host), '.'));
    if ($host === '') {
        return [];
    }
    $forms = [$host];
    if (str_starts_with($host, 'www.')) {
        $forms[] = substr($host, 4);
    } else {
        $forms[] = 'www.' . $host;
    }
    return array_values(array_unique(array_filter($forms)));
}
