<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - origin-side Web Application Firewall.
 *
 * This is the second line of defence. Cloudflare is the first: it absorbs
 * volumetric DDoS and blocks the obvious edge traffic before a request ever
 * reaches cPanel. This file still matters because the origin can be reached
 * directly if the DNS record leaks, and because the PHP endpoints have their
 * own expensive work (SQLite, upstream fetches, SSE) that should never be
 * started for a scanner, an injection probe or a request flood.
 *
 * Design rules:
 *   - The client address is always the one inc/client-ip.php resolved, never a
 *     header a direct visitor can set.
 *   - Only high-confidence signatures block. Prose fields (chat, remarks,
 *     descriptions) are deliberately not scanned for SQL/XSS words: the app
 *     escapes output and uses prepared statements, and a WAF that blocks the
 *     word "select" in a chat message is worse than no WAF.
 *   - Search crawlers are not trusted from their User-Agent. Googlebot, Bingbot
 *     and YandexBot pass only after an official range or a forward-confirmed
 *     reverse DNS check; a UA with any of those names from an unverified
 *     address is refused. AI and SEO crawlers are refused by name.
 *   - The limiter is file-backed with flock and fails OPEN when its store is
 *     unavailable. The site must not go down because the WAF cannot write a
 *     counter; the failure is logged instead.
 *   - The log carries the raw address (the operator needs it to investigate),
 *     the method, the path, a redacted URL and the reason. Credentials and
 *     tokens in the query are replaced before they reach the log.
 *
 * Include inc/waf-boot.php from a request choke point, not this file directly,
 * unless a test wants the pure functions without booting.
 */

require_once __DIR__ . '/client-ip.php';
require_once __DIR__ . '/security-log.php';

// ATASOFT v7.0.2.2: the limiter budgets are part of the engine's behaviour, so
// the version is also the key for ban state. A deploy that changes the engine
// starts with clean counters and cannot inherit a stale ban written by an
// older engine - which is what kept a rate-limited radar showing STALE.
const ATASOFT_WAF_VERSION = '1.1.0';

function atasoft_waf_env(string $name, ?string $default = null): ?string
{
    $value = getenv($name);
    if ($value === false || $value === '') {
        return $default;
    }
    return (string) $value;
}

function atasoft_waf_int_env(string $name, int $default, int $min, int $max): int
{
    $value = atasoft_waf_env($name);
    if ($value === null || !preg_match('/^-?\d+$/', trim($value))) {
        return $default;
    }
    return max($min, min($max, (int) $value));
}

/**
 * The readable rule set lives outside the request path so an operator can tune
 * a list without editing the engine. A missing or invalid file is an empty set:
 * the hard-coded safety checks below still run, but no request is allowed to
 * crash because a config file is absent.
 *
 * @return array<string,mixed>
 */
function atasoft_waf_rules(): array
{
    static $rules = null;
    if ($rules === null) {
        $file = dirname(__DIR__) . '/security/waf-rules.php';
        $loaded = is_file($file) ? require $file : [];
        $rules = is_array($loaded) ? $loaded : [];
    }
    return $rules;
}

function atasoft_waf_rule_pattern(string $key): string
{
    $rules = atasoft_waf_rules();
    if (is_string($rules[$key] ?? null) && $rules[$key] !== '') {
        return (string) $rules[$key];
    }
    // Fail closed if the editable rule file is missing: the engine still knows
    // the high-confidence names it shipped with. The readable file remains the
    // source for additions and tuning.
    $fallbacks = [
        'attack_tool_ua' => '/sqlmap|nikto|nmap|masscan|dirbuster|gobuster|ffuf|feroxbuster|nuclei|wpscan|acunetix|nessus|openvas|zgrab|w3af|arachni|skipfish/i',
        'unwanted_bot_ua' => '/semrush|semrushbot|ahrefs|ahrefsbot|mj12bot|dotbot|blexbot|dataforseo|serpstat|baiduspider|duckduckbot|applebot|petalbot/i',
        'automation_ua' => '/curl|wget|python-requests|python-urllib|go-http-client|java\/|okhttp|libwww-perl|headlesschrome|phantomjs/i',
    ];
    return $fallbacks[$key] ?? '';
}

/** enforce | monitor | off. Unknown values fail safe to enforce. */
function atasoft_waf_mode(): string
{
    $mode = strtolower(trim((string) atasoft_waf_env('ATASOFT_WAF_MODE', 'enforce')));
    return in_array($mode, ['enforce', 'monitor', 'off'], true) ? $mode : 'enforce';
}

function atasoft_waf_storage_dir(): string
{
    $dir = (string) atasoft_waf_env('ATASOFT_WAF_STORAGE', dirname(__DIR__) . '/storage/waf');
    $dir = rtrim($dir, "/\\");
    if ($dir !== '' && !is_dir($dir)) {
        @mkdir($dir, 0755, true);
    }
    return $dir;
}

function atasoft_waf_log_file(): string
{
    return atasoft_waf_storage_dir() . '/waf.log';
}

function atasoft_waf_ip(): string
{
    $ip = atasoft_client_ip_resolve((string) ($_SERVER['REMOTE_ADDR'] ?? ''));
    if ($ip !== '') {
        return $ip;
    }
    $fallback = trim((string) ($_SERVER['REMOTE_ADDR'] ?? ''));
    return $fallback !== '' ? $fallback : '0.0.0.0';
}

/** Stable pseudonym for logs and summaries; the audit log also keeps the raw address. */
function atasoft_waf_ip_hash(string $ip): string
{
    return substr(hash('sha256', 'atasoft-waf|' . $ip), 0, 32);
}

/**
 * The address a budget, a violation and a ban are counted against.
 *
 * IPv4 stays the individual address. IPv6 is grouped to its /64: a residential
 * or mobile customer normally controls a whole /64 and rotates the interface
 * identifier, so a per-address budget is bypassed - and a per-address ban is
 * dodged - by changing the last 64 bits. A /64 is the smallest block an ISP
 * assigns to one customer, so a shared household or office is still counted
 * once, which is the intended unit.
 */
function atasoft_waf_ip_bucket(string $ip): string
{
    $ip = atasoft_client_ip_normalize($ip);
    if ($ip === '') {
        return '0.0.0.0';
    }
    $packed = @inet_pton($ip);
    if (!is_string($packed) || strlen($packed) !== 16) {
        return $ip;
    }
    $network = substr($packed, 0, 8) . str_repeat("\0", 8);
    $text = @inet_ntop($network);
    return is_string($text) ? $text . '/64' : $ip;
}

/** The pseudonym used for IP-keyed counters and bans (an IPv6 /64, an IPv4 host). */
function atasoft_waf_bucket_hash(string $ip): string
{
    return substr(hash('sha256', 'atasoft-waf-bucket|' . atasoft_waf_ip_bucket($ip)), 0, 32);
}

/**
 * A stable, non-reversible identity for the signed-in session.
 *
 * The radar's own polling must be budgeted per browser session, not per public
 * address: a household, an office or a CGNAT shares one address between many
 * controllers, and per-IP limits made normal 1 Hz polling look like a flood.
 * The raw cookie is never stored or logged - only a keyed digest.
 */
function atasoft_waf_session_hash(): string
{
    $name = trim((string) getenv('ATASOFT_COOKIE_NAME'));
    if ($name === '') {
        $name = 'atasoft_session';
    }
    $raw = (string) ($_COOKIE[$name] ?? '');
    if ($raw === '' || strlen($raw) > 512) {
        return '';
    }
    return substr(hash('sha256', 'atasoft-waf-session|' . $raw), 0, 32);
}

/** Session identity when signed in, address identity otherwise. */
function atasoft_waf_identity(array $r): string
{
    $session = atasoft_waf_session_hash();
    if ($session !== '') {
        return 's:' . $session;
    }
    return 'i:' . atasoft_waf_bucket_hash((string) ($r['ip'] ?? '0.0.0.0'));
}

/** @return array<string,string> lower-case header name => value */
function atasoft_waf_headers(): array
{
    $headers = [];
    foreach ($_SERVER as $key => $value) {
        if (!is_string($value) || !str_starts_with((string) $key, 'HTTP_')) {
            continue;
        }
        $name = strtolower(str_replace('_', '-', substr((string) $key, 5)));
        if ($name !== '') {
            $headers[$name] = $value;
        }
    }
    foreach (['CONTENT_TYPE' => 'content-type', 'CONTENT_LENGTH' => 'content-length'] as $key => $name) {
        if (isset($_SERVER[$key]) && $_SERVER[$key] !== '') {
            $headers[$name] = (string) $_SERVER[$key];
        }
    }
    return $headers;
}

function atasoft_waf_path_only(string $uri): string
{
    $path = parse_url($uri, PHP_URL_PATH);
    if (!is_string($path) || $path === '') {
        $path = explode('?', $uri, 2)[0];
    }
    if ($path === '') {
        $path = '/';
    }
    if ($path[0] !== '/') {
        $path = '/' . $path;
    }
    return $path;
}

/** A snapshot used by both the live boot and the offline verifier. */
function atasoft_waf_request(): array
{
    $headers = atasoft_waf_headers();
    $uri = (string) ($_SERVER['REQUEST_URI'] ?? '/');
    $contentLength = null;
    if (isset($_SERVER['CONTENT_LENGTH']) && (string) $_SERVER['CONTENT_LENGTH'] !== '') {
        $contentLength = (string) $_SERVER['CONTENT_LENGTH'];
    }
    return [
        'method' => strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET')),
        'raw_uri' => $uri,
        'path' => atasoft_waf_path_only($uri),
        'query' => (string) ($_SERVER['QUERY_STRING'] ?? ''),
        'host' => (string) ($headers['host'] ?? ''),
        'protocol' => (string) ($_SERVER['SERVER_PROTOCOL'] ?? ''),
        'ip' => atasoft_waf_ip(),
        'headers' => $headers,
        'content_length' => $contentLength,
        'content_type' => strtolower((string) ($headers['content-type'] ?? '')),
        'get' => $_GET,
        'post' => $_POST,
    ];
}

function atasoft_waf_is_well_known(string $path): bool
{
    $path = strtolower($path);
    // Only the two shapes this deployment needs: a root proof file
    // (atc24radar-verify.txt, security.txt) and an ACME challenge token. A
    // broad prefix match would also exempt /.well-known/../.env and nested
    // dotfiles from the path rules below.
    if (preg_match('#^/\.well-known/[a-z0-9_-][a-z0-9._-]*$#', $path) === 1) {
        return true;
    }
    return preg_match('#^/\.well-known/acme-challenge/[a-z0-9_-][a-z0-9._-]*$#', $path) === 1;
}

function atasoft_waf_is_api_path(string $path): bool
{
    $path = strtolower($path);
    if ($path === '/api' || str_starts_with($path, '/api/')) {
        return true;
    }
    return preg_match(
        '#^/(data|atis|atis-list|approaches|airport-flights|controllers|logos|flightboard|fpl-feed|client-log|download/latest-version|api-[a-z0-9-]+)(?:\.php)?/?$#',
        $path
    ) === 1;
}

function atasoft_waf_is_auth_path(string $path): bool
{
    $path = strtolower($path);
    return preg_match(
        '#^/(login|logout|consent|verify|admin|oauth-diagnose|auth/|api/(register|my-apps|playground))#',
        $path
    ) === 1;
}

function atasoft_waf_is_json_path(string $path): bool
{
    $path = strtolower($path);
    if (preg_match('#^/api/(docs|register|my-apps|playground)(?:/|$)#', $path) === 1) {
        return false;
    }
    if ($path === '/api') {
        return false;
    }
    if (str_starts_with($path, '/api/')) {
        return true;
    }
    return preg_match(
        '#^/(data|atis|atis-list|approaches|airport-flights|controllers|logos|flightboard|fpl-feed|client-log|download/latest-version|api-[a-z0-9-]+)(?:\.php)?/?$#',
        $path
    ) === 1;
}

/** @return list<string> */
function atasoft_waf_allowlist(): array
{
    $raw = (string) atasoft_waf_env('ATASOFT_WAF_ALLOWLIST', '');
    if ($raw === '') {
        return [];
    }
    $items = [];
    foreach (preg_split('/[\s,]+/', $raw) ?: [] as $item) {
        $item = trim($item);
        if ($item !== '') {
            $items[] = $item;
        }
    }
    return array_values(array_unique($items));
}

function atasoft_waf_is_allowlisted(string $ip): bool
{
    $ip = atasoft_client_ip_normalize($ip);
    if ($ip === '') {
        return false;
    }
    // Loopback is the local development / health-check path and cannot be
    // spoofed at the TCP layer. It never consumes a public rate limit.
    if (atasoft_client_ip_is_loopback($ip)) {
        return true;
    }
    foreach (atasoft_waf_allowlist() as $entry) {
        if (!str_contains($entry, '/')) {
            if (atasoft_client_ip_normalize($entry) === $ip) {
                return true;
            }
            continue;
        }
        if (atasoft_client_ip_in_cidr($ip, $entry)) {
            return true;
        }
    }
    return false;
}

/**
 * User-agent tokens of crawlers that exist to train a model or answer an AI
 * prompt without sending a visitor. A named list, never a generic "bot"
 * match: Googlebot, Bingbot and every ordinary browser must keep working.
 *
 * The two *-Extended entries are robots.txt tokens in practice (they opt a
 * site out of Gemini / Apple training), but a client that sends one as its
 * user-agent is refused here too. They do not affect Googlebot or Applebot.
 *
 * @return list<string>
 */
function atasoft_waf_ai_bot_tokens(): array
{
    static $base = null;
    if ($base === null) {
        $base = [
            'gptbot', 'oai-searchbot', 'chatgpt-user',
            'claudebot', 'claude-web', 'claude-searchbot', 'claude-user', 'anthropic-ai',
            'ccbot', 'perplexitybot', 'perplexity-user',
            'bytespider', 'amazonbot', 'applebot-extended', 'google-extended',
            'meta-externalagent', 'meta-externalfetcher', 'facebookbot',
            'cohere-ai', 'cohere-training-data-crawler',
            'diffbot', 'omgilibot', 'omgili', 'timpibot', 'imagesiftbot', 'youbot',
            'duckassistbot', 'ai2bot', 'ai2bot-dolma', 'pangubot',
            'webzio-extended', 'friendlycrawler', 'mistralai-user',
        ];
    }
    $tokens = $base;
    $extra = strtolower(trim((string) atasoft_waf_env('ATASOFT_WAF_AI_BOTS', '')));
    if ($extra !== '') {
        foreach (preg_split('/[\s,]+/', $extra) ?: [] as $token) {
            $token = trim($token);
            if ($token !== '' && strlen($token) <= 64) {
                $tokens[] = $token;
            }
        }
    }
    return array_values(array_unique($tokens));
}

/** `ATASOFT_WAF_AI_BLOCK=0` turns only the AI rule off, not the whole gate. */
function atasoft_waf_ai_block_enabled(): bool
{
    $value = strtolower(trim((string) atasoft_waf_env('ATASOFT_WAF_AI_BLOCK', '1')));
    return !in_array($value, ['0', 'off', 'false', 'no'], true);
}

function atasoft_waf_is_ai_bot(string $ua): bool
{
    $ua = strtolower(trim($ua));
    if ($ua === '' || strlen($ua) > 512) {
        return false;
    }
    // Search and inspection crawlers are exempt before any AI token is tested.
    if (preg_match('/googlebot|google-inspectiontool|googleother|adsbot-google|mediapartners-google|feedfetcher-google|storebot-google/', $ua) === 1) {
        return false;
    }
    foreach (atasoft_waf_ai_bot_tokens() as $token) {
        if ($token !== '' && str_contains($ua, $token)) {
            return true;
        }
    }
    return false;
}

/** Search crawler family named by the User-Agent, or '' for anything else. */
function atasoft_waf_search_bot_family(string $ua): string
{
    $ua = strtolower(trim($ua));
    if ($ua === '' || strlen($ua) > 512) {
        return '';
    }
    $families = (array) (atasoft_waf_rules()['search_bot_families'] ?? []);
    if ($families === []) {
        // Same fail-closed fallback as the signatures: never treat a crawler
        // name as an ordinary browser just because the editable file is gone.
        $fallback = [
            'google' => '/googlebot|google-inspectiontool/i',
            'bing' => '/bingbot|bingpreview|msnbot/i',
            'yandex' => '/yandex(?:bot|images|mobilebot)/i',
        ];
        foreach ($fallback as $family => $pattern) {
            if (preg_match($pattern, $ua) === 1) {
                return $family;
            }
        }
        return '';
    }
    foreach (['google', 'bing', 'yandex'] as $family) {
        $pattern = (string) ($families[$family]['ua'] ?? '');
        if ($pattern !== '' && preg_match($pattern, $ua) === 1) {
            return $family;
        }
    }
    return '';
}

/** True when the UA claims a crawler whose address must be verified. */
function atasoft_waf_is_search_bot(string $ua): bool
{
    return atasoft_waf_search_bot_family($ua) !== '';
}

/** @return list<string> */
function atasoft_waf_verified_ranges(string $family): array
{
    $rules = atasoft_waf_rules();
    $ranges = $rules['verified_ranges'][$family] ?? [];
    return is_array($ranges) ? array_values(array_filter($ranges, 'is_string')) : [];
}

/**
 * Test/operator override: addresses that are known to belong to a crawler but
 * are not in a published range (for example a local DNS rehearsal). Production
 * leaves this unset. It accepts IPv4/IPv6 addresses and CIDRs.
 *
 * @return list<string>
 */
function atasoft_waf_bot_verified_ips(): array
{
    $raw = (string) atasoft_waf_env('ATASOFT_WAF_BOT_VERIFIED_IPS', '');
    if ($raw === '') {
        return [];
    }
    $items = [];
    foreach (preg_split('/[\s,]+/', $raw) ?: [] as $item) {
        $item = trim($item);
        if ($item !== '') {
            $items[] = $item;
        }
    }
    return array_values(array_unique($items));
}

function atasoft_waf_bot_verified_override(string $ip): bool
{
    $ip = atasoft_client_ip_normalize($ip);
    if ($ip === '') {
        return false;
    }
    foreach (atasoft_waf_bot_verified_ips() as $entry) {
        if (!str_contains($entry, '/')) {
            if (atasoft_client_ip_normalize($entry) === $ip) {
                return true;
            }
            continue;
        }
        if (atasoft_client_ip_in_cidr($ip, $entry)) {
            return true;
        }
    }
    return false;
}

function atasoft_waf_bot_range_match(string $family, string $ip): bool
{
    $ip = atasoft_client_ip_normalize($ip);
    if ($ip === '') {
        return false;
    }
    foreach (atasoft_waf_verified_ranges($family) as $range) {
        if (atasoft_client_ip_in_cidr($ip, $range)) {
            return true;
        }
    }
    return false;
}

/** Cache one small positive/negative DNS result per address and family. */
function atasoft_waf_bot_cache_file(string $family, string $ip): string
{
    return atasoft_waf_storage_dir() . '/bot-' . hash('sha256', $family . '|' . $ip) . '.json';
}

/**
 * Official verification: reverse DNS must end in the operator's suffix and the
 * forward lookup of that host must return the same address. A PTR alone is not
 * enough; a hostname is attacker-controlled only until the forward check.
 *
 * `ATASOFT_WAF_BOT_DNS_LOOKUP=0` exists for an offline test run. Production
 * never sets it; the published ranges still work without DNS.
 */
function atasoft_waf_bot_dns_verify(string $family, string $ip): bool
{
    $lookup = strtolower(trim((string) atasoft_waf_env('ATASOFT_WAF_BOT_DNS_LOOKUP', '1')));
    if (in_array($lookup, ['0', 'off', 'false', 'no'], true)) {
        return false;
    }
    $families = (array) (atasoft_waf_rules()['search_bot_families'] ?? []);
    $suffixes = $families[$family]['suffixes'] ?? [];
    if (!is_array($suffixes) || $suffixes === []) {
        return false;
    }
    $host = @gethostbyaddr($ip);
    if (!is_string($host) || $host === '' || $host === $ip) {
        return false;
    }
    $host = strtolower(rtrim($host, '.'));
    $suffixOk = false;
    foreach ($suffixes as $suffix) {
        $suffix = strtolower((string) $suffix);
        if ($suffix !== '' && (str_ends_with($host, $suffix) || $host === ltrim($suffix, '.'))) {
            $suffixOk = true;
            break;
        }
    }
    if (!$suffixOk) {
        return false;
    }

    $records = @dns_get_record($host, DNS_A | DNS_AAAA);
    if (is_array($records) && $records !== []) {
        foreach ($records as $record) {
            $forward = (string) ($record['ip'] ?? ($record['ipv6'] ?? ''));
            if ($forward !== '' && atasoft_client_ip_normalize($forward) === atasoft_client_ip_normalize($ip)) {
                return true;
            }
        }
        return false;
    }
    $forward = @gethostbyname($host);
    return is_string($forward) && $forward !== $host
        && atasoft_client_ip_normalize($forward) === atasoft_client_ip_normalize($ip);
}

/**
 * Cached crawler verification. Ranges cover the common Google/Bing paths
 * without a DNS dependency; everything else uses the forward-confirmed PTR
 * check. A successful result is cached for an hour, a failure for five minutes.
 */
function atasoft_waf_verify_search_bot(string $ua, string $ip): bool
{
    $family = atasoft_waf_search_bot_family($ua);
    if ($family === '') {
        return false;
    }
    if (atasoft_waf_bot_verified_override($ip)) {
        return true;
    }
    if (atasoft_waf_bot_range_match($family, $ip)) {
        return true;
    }
    // A private, loopback, documentation or CGNAT address cannot be a public
    // search crawler. Reject it without a DNS lookup: a fake Googlebot from
    // such an address must not be able to occupy a PHP worker in the resolver.
    if (!atasoft_client_ip_is_public($ip)) {
        return false;
    }

    $cache = atasoft_waf_bot_cache_file($family, $ip);
    $data = is_file($cache) ? json_decode((string) @file_get_contents($cache), true) : null;
    if (is_array($data) && (int) ($data['until'] ?? 0) > time()) {
        return (bool) ($data['ok'] ?? false);
    }
    $ok = atasoft_waf_bot_dns_verify($family, $ip);
    @file_put_contents(
        $cache,
        (string) json_encode(['ok' => $ok, 'until' => time() + ($ok ? 3600 : 300)]),
        LOCK_EX
    );
    return $ok;
}

/** Verified crawler from a request snapshot. */
function atasoft_waf_is_verified_search_bot(array $r): bool
{
    $headers = is_array($r['headers'] ?? null) ? $r['headers'] : [];
    return atasoft_waf_verify_search_bot(
        (string) ($headers['user-agent'] ?? ''),
        (string) ($r['ip'] ?? '')
    );
}

/** State-changing endpoints that must not accept a read method. */
function atasoft_waf_is_post_only_path(string $path): bool
{
    $rules = atasoft_waf_rules();
    $paths = $rules['post_only'] ?? ['/api/emergency', '/api/emergency.php', '/fpl-feed.php', '/client-log.php', '/logout', '/logout.php'];
    if (!is_array($paths)) {
        return false;
    }
    $normalized = strtolower(rtrim($path, '/'));
    foreach ($paths as $candidate) {
        if ($normalized === strtolower(rtrim((string) $candidate, '/'))) {
            return true;
        }
    }
    return false;
}

/** A document load, not a JSON poll, asset or a browser automation request. */
function atasoft_waf_is_page_request(array $r): bool
{
    $method = strtoupper((string) ($r['method'] ?? 'GET'));
    $path = (string) ($r['path'] ?? '/');
    if (!in_array($method, ['GET', 'HEAD'], true) || atasoft_waf_is_api_path($path) || atasoft_waf_is_well_known($path)) {
        return false;
    }
    $headers = is_array($r['headers'] ?? null) ? $r['headers'] : [];
    return str_contains(strtolower((string) ($headers['accept'] ?? '')), 'text/html');
}

/** Query-preserving log URL with credentials and tokens redacted. */
function atasoft_waf_safe_url(array $r): string
{
    $path = (string) ($r['path'] ?? '/');
    $query = (string) ($r['query'] ?? '');
    if ($query === '') {
        return substr($path, 0, 300);
    }
    $redacted = preg_replace_callback('/(^|&)([^=&]+)=([^&]*)/', static function (array $m): string {
        $key = strtolower(rawurldecode((string) $m[2]));
        $secret = in_array($key, [
            'password', 'pass', 'passwd', 'secret', 'token', 'access_token',
            'refresh_token', 'code', 'state', 'csrf', 'csrf_token', 'key', 'api_key',
            'session', 'session_id', 'authorization', 'auth',
        ], true);
        return $m[1] . $m[2] . '=' . ($secret ? '[redacted]' : $m[3]);
    }, $query);
    $query = is_string($redacted) ? $redacted : '';
    $query = preg_replace('/[\x00-\x1f\x7f]/', '', $query) ?? '';
    return substr($path . '?' . $query, 0, 300);
}

/**
 * Per-request CSP nonce. Every inline <script> and <style> carries this value,
 * so script-src and style-src no longer need 'unsafe-inline'.
 */
if (!function_exists('atasoft_csp_nonce')) {
    function atasoft_csp_nonce(): string
    {
        static $nonce = null;
        if ($nonce === null) {
            $nonce = base64_encode(random_bytes(18));
        }
        return $nonce;
    }
}

/**
 * The one Content Security Policy shared by the HTTP header and the meta tag.
 *
 * script-src has only 'self' plus the per-request nonce: no external script
 * host, no 'unsafe-inline', no 'unsafe-eval', no data:. Styles come from this
 * origin (fonts are self-hosted); inline <style> blocks use the same nonce.
 * style-src-attr keeps the existing style="..." attributes on the radar
 * markup and in the runtime-inserted panels working without loosening
 * style-src itself. frame-ancestors is header-only (browsers ignore it in a
 * meta tag), so the meta form leaves it out.
 */
if (!function_exists('atasoft_csp_policy')) {
    function atasoft_csp_policy(?string $nonce = null, bool $forMeta = false): string
    {
        $nonce = $nonce ?? atasoft_csp_nonce();
        $parts = [
            "default-src 'self'",
            "script-src 'self' 'nonce-" . $nonce . "'",
            "style-src 'self' 'nonce-" . $nonce . "'",
            "style-src-attr 'unsafe-inline'",
            "font-src 'self'",
            // Images: local assets, runtime data/blob previews, and public https
            // image URLs (Discord avatars, Wikipedia aircraft photos, airline
            // logos and the admin-managed aircraft image library).
            "img-src 'self' data: blob: https:",
            "connect-src 'self' https://en.wikipedia.org https://ws.awdevsoftware.org wss://ws.awdevsoftware.org",
            "media-src 'self' blob:",
            "frame-src 'self'",
            "worker-src 'self' blob:",
            "manifest-src 'self'",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
        ];
        if (!$forMeta) {
            $parts[] = "frame-ancestors 'none'";
        }
        return implode('; ', $parts);
    }
}

/** Meta copy of the CSP so every HTML page carries the same policy twice. */
if (!function_exists('atasoft_csp_meta')) {
    function atasoft_csp_meta(): void
    {
        echo '<meta http-equiv="Content-Security-Policy" content="'
            . htmlspecialchars(atasoft_csp_policy(null, true), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8')
            . '">';
    }
}

/**
 * Subresource Integrity attribute for a local asset. Returns '' when the file
 * is missing so a stale reference never emits a broken hash.
 */
if (!function_exists('atasoft_sri')) {
    function atasoft_sri(string $relativePath): string
    {
        static $cache = [];
        $relativePath = ltrim(str_replace('\\', '/', $relativePath), '/');
        if (array_key_exists($relativePath, $cache)) {
            return $cache[$relativePath];
        }
        $file = dirname(__DIR__) . '/' . $relativePath;
        if (!is_file($file)) {
            $cache[$relativePath] = '';
            return '';
        }
        $hash = hash_file('sha384', $file);
        $cache[$relativePath] = $hash === false
            ? ''
            : ' integrity="sha384-' . base64_encode(hex2bin($hash)) . '" crossorigin="anonymous"';
        return $cache[$relativePath];
    }
}

/** Headers a host might omit when it ignores .htaccess. Never sends duplicate CSP. */
function atasoft_waf_security_headers(): void
{
    if (PHP_SAPI === 'cli' || headers_sent()) {
        return;
    }
    header_remove('X-Powered-By');
    header('X-Content-Type-Options: nosniff', true);
    header('X-Frame-Options: DENY', true);
    header('Referrer-Policy: strict-origin-when-cross-origin', true);
    header('Permissions-Policy: geolocation=(), microphone=(), camera=(), payment=(), usb=()', true);
    $httpsFlag = strtolower((string) ($_SERVER['HTTPS'] ?? ''));
    $https = ($httpsFlag !== '' && $httpsFlag !== 'off')
        || strtolower((string) ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https'
        || (string) ($_SERVER['SERVER_PORT'] ?? '') === '443';
    if ($https) {
        header('Strict-Transport-Security: max-age=31536000; includeSubDomains', true);
    }
    $already = false;
    foreach (headers_list() as $line) {
        if (stripos($line, 'content-security-policy:') === 0) {
            $already = true;
            break;
        }
    }
    if (!$already) {
        header('Content-Security-Policy: ' . atasoft_csp_policy(), true);
    }
}

/** A high-confidence attack signature in one value, or null when it is clean. */
function atasoft_waf_scan_value(string $value): ?string
{
    if ($value === '') {
        return null;
    }
    if (strlen($value) > 8192) {
        $value = substr($value, 0, 8192);
    }
    // Inspect the decoded form as well: %252e%252e is a double-encoded dot.
    $decoded = urldecode($value);
    $twice = urldecode($decoded);

    if (str_contains($value, "\0") || str_contains($decoded, "\0") || str_contains($twice, "\0")) {
        return 'null_byte';
    }
    if (preg_match('/(?:\r|\n|%0d|%0a)/i', $value) === 1) {
        return 'crlf_injection';
    }
    if (preg_match('/\bunion\b[\s+]+(?:all[\s+]+)?select\b|\binformation_schema\b|\b(?:sleep|benchmark|pg_sleep|extractvalue|updatexml)\s*\(|\bload_file\s*\(|\binto\s+(?:out|dump)file\b|\bxp_cmdshell\b|\bwaitfor\s+delay\b/i', $twice) === 1) {
        return 'sql_injection';
    }
    if (preg_match('/\b(?:select\s+.{1,120}\s+from|insert\s+into|update\s+[a-z0-9_`]+\s+set|delete\s+from|drop\s+(?:table|database)|alter\s+table|create\s+table|truncate\s+table)\b/i', $twice) === 1) {
        return 'sql_injection';
    }
    if (preg_match('/[\'"]\s*(?:or|and)\s+[\'"]?\d+[\'"]?\s*=\s*[\'"]?\d+/i', $twice) === 1) {
        return 'sql_injection_boolean';
    }
    // SQL line comments: the classic terminator after an injected predicate.
    // A plain double hyphen inside a word (callsign "AB--CD") is not a comment.
    if (preg_match('/(?:^|[\s\'";()]|\d)--(?:\s|$)/', $twice) === 1) {
        return 'sql_comment';
    }
    if (preg_match('/<script\b|<\/script\b|javascript\s*:|\bon(?:error|load|click|mouseover|focus|submit|input|toggle|change)\s*=|<iframe\b|<svg[^>]*\bonload\s*=|document\.(?:cookie|domain|write|location)|window\.location\s*=|srcdoc\s*=|data:text\/html|expression\s*\(/i', $twice) === 1) {
        return 'cross_site_scripting';
    }
    if (preg_match('/(?:\.\.[\/\\\\]){1,}|etc\/(?:passwd|shadow|hosts)|proc\/self\/(?:environ|cmdline)|win\.ini|boot\.ini/i', $twice) === 1) {
        return 'path_traversal';
    }
    if (preg_match('/(?:php|data|expect|zip|phar):\/\/|\b(?:base64_decode|shell_exec|passthru|proc_open|popen|pcntl_exec)\s*\(/i', $twice) === 1) {
        return 'remote_code_execution';
    }
    if (preg_match('/`[^`]{1,120}`/', $twice) === 1) {
        return 'command_injection';
    }
    if (preg_match('/\$\{jndi:/i', $twice) === 1) {
        return 'log4j_probe';
    }
    if (preg_match('/[;|`&]\s*(?:wget|curl|nc|netcat|bash|sh|python|perl|ruby|id|whoami|uname|cat|ls|powershell|cmd)\b|\$\([^)]{1,80}\)|\$\{ifs\}|\bcmd(?:\.exe)?\s*\/c\b|\bpowershell(?:\.exe)?\s+-(?:enc|encodedcommand|command)\b/i', $twice) === 1) {
        return 'command_injection';
    }
    return null;
}

/** Fields that carry prose or credentials, never SQL/XSS signatures. */
function atasoft_waf_value_is_sensitive(string $key): bool
{
    $key = strtolower($key);
    return in_array($key, [
        'password', 'pass', 'passwd', 'secret', 'token', 'csrf', 'csrf_token',
        'access_token', 'refresh_token', 'code', 'state', 'message', 'text',
        'rmk', 'remark', 'remarks', 'comment', 'bio', 'description', 'purpose',
        'content', 'name', 'callsign', 'url', 'logo_url', 'page',
    ], true);
}

/**
 * Scans parsed GET/POST values. JSON bodies are intentionally not read here:
 * the endpoints validate their own JSON, and consuming php://input in a
 * prepend would risk the body the endpoint expects.
 *
 * @param mixed $values
 * @return list<string>
 */
function atasoft_waf_scan_tree($values, int $depth = 0): array
{
    if (!is_array($values) || $depth > 3) {
        return [];
    }
    $reasons = [];
    $count = 0;
    foreach ($values as $key => $value) {
        if (++$count > 100) {
            $reasons[] = 'too_many_parameters';
            break;
        }
        $key = (string) $key;
        if (!atasoft_waf_value_is_sensitive($key)) {
            $keyReason = atasoft_waf_scan_value($key);
            if ($keyReason !== null) {
                $reasons[] = 'parameter_name_' . $keyReason;
            }
        }
        if (is_array($value)) {
            $reasons = array_merge($reasons, atasoft_waf_scan_tree($value, $depth + 1));
            continue;
        }
        if (!is_scalar($value) || is_bool($value) || atasoft_waf_value_is_sensitive($key)) {
            continue;
        }
        $reason = atasoft_waf_scan_value((string) $value);
        if ($reason !== null) {
            $reasons[] = $reason;
        }
    }
    return array_values(array_unique($reasons));
}

/**
 * Pure request evaluation. Returns:
 *   ['action' => 'allow'|'block', 'reason' => ..., 'status' => 200|403|405|413|414, 'score' => int]
 *
 * @param array<string,mixed> $r
 * @return array{action:string,reason:string,status:int,score:int}
 */
function atasoft_waf_inspect(array $r): array
{
    $allow = static fn (int $score = 0): array => [
        'action' => 'allow',
        'reason' => '',
        'status' => 200,
        'score' => $score,
    ];
    $block = static fn (string $reason, int $status = 403, int $score = 0): array => [
        'action' => 'block',
        'reason' => $reason,
        'status' => $status,
        'score' => $score,
    ];

    $method = strtoupper((string) ($r['method'] ?? 'GET'));
    $path = (string) ($r['path'] ?? '/');
    $headers = is_array($r['headers'] ?? null) ? $r['headers'] : [];
    $query = (string) ($r['query'] ?? '');
    $ua = (string) ($headers['user-agent'] ?? '');

    if (strlen($path) > 2048) {
        return $block('uri_too_long', 414);
    }

    $decoded = rawurldecode($path);
    $twice = rawurldecode($decoded);
    if (str_contains($decoded, "\0") || str_contains($twice, "\0")) {
        return $block('null_byte');
    }
    if (preg_match('/(?:\r|\n|%0d|%0a)/i', $path) === 1) {
        return $block('crlf_injection');
    }
    if (preg_match('#(^|[/\\\\])\.\.([/\\\\]|$)#', $twice) === 1) {
        return $block('path_traversal');
    }

    $isWellKnown = atasoft_waf_is_well_known($path) || atasoft_waf_is_well_known($twice);
    if (!$isWellKnown) {
        if (preg_match('#(^|/)\.(?!well-known(?:/|$))#i', $twice) === 1) {
            return $block('dot_path');
        }
        if (preg_match('#(^|/)(wp-admin|wp-login\.php|xmlrpc\.php|phpmyadmin|pma|adminer(?:\.php)?|vendor|composer\.(?:json|lock)|backups?|server-status|server-info|cgi-bin|\.aws|\.ssh|\.svn|\.hg)(/|$)#i', $twice) === 1) {
            return $block('sensitive_path');
        }
        if (preg_match('#(^|/)(inc|storage|tools|legacy-node-backend|security|logs)(/|$)#i', $twice) === 1) {
            return $block('private_path');
        }
        if (preg_match('#(?:^|/)(?:etc/(?:passwd|shadow|hosts)|proc/self/(?:environ|cmdline)|win\.ini|boot\.ini)(?:/|$)#i', $twice) === 1) {
            return $block('sensitive_path');
        }
        if (preg_match('#\.(sql|bak|old|orig|rej|swp|swo|env|ini|conf|config|ya?ml|log|lock|sqlite|db|dump|tar|tgz|gz|zip|rar|7z|php~)$#i', $twice) === 1) {
            return $block('sensitive_file');
        }
    }

    // OPTIONS is only a CORS preflight. Anywhere else it is not a page method.
    $isApi = atasoft_waf_is_api_path($path);
    if (!in_array($method, ['GET', 'HEAD', 'POST'], true) && !($method === 'OPTIONS' && $isApi)) {
        return $block('method_not_allowed', 405);
    }

    // State-changing endpoints accept POST only. GET on one is a 405 before the
    // endpoint runs; the endpoint repeats the check for a host without .htaccess.
    if (atasoft_waf_is_post_only_path($path) && $method !== 'POST' && $method !== 'OPTIONS') {
        return $block('method_not_allowed', 405);
    }

    foreach (['x-original-url', 'x-rewrite-url', 'x-http-method-override'] as $override) {
        if (isset($headers[$override])) {
            return $block('header_override');
        }
    }

    $host = (string) ($r['host'] ?? '');
    if ($host !== '' && preg_match('/^[A-Za-z0-9.\-:\[\]]+$/', $host) !== 1) {
        return $block('invalid_host');
    }
    if (strlen($ua) > 512) {
        return $block('user_agent_too_long');
    }
    if (strlen((string) ($headers['cookie'] ?? '')) > 8192) {
        return $block('cookie_too_long');
    }
    $headerBytes = 0;
    foreach ($headers as $name => $value) {
        $nameText = (string) $name;
        $valueText = (string) $value;
        $headerBytes += strlen($nameText) + strlen($valueText);
        if (preg_match('/[\x00\r\n]/', $nameText . $valueText) === 1) {
            return $block('crlf_injection');
        }
    }
    if ($headerBytes > 16384) {
        return $block('headers_too_large');
    }

    // Request smuggling: Transfer-Encoding is never valid on a request handled
    // by this app (there are no chunked uploads). Presence alone is refused,
    // with or without a Content-Length header, so TE-only and CL+TE requests
    // are both stopped. A Content-Length carrying a duplicate/comma list,
    // sign, whitespace or non-canonical leading zero is also refused.
    if (isset($headers['transfer-encoding'])) {
        return $block('request_smuggling');
    }
    if (isset($headers['content-length']) || isset($headers['transfer-encoding'])) {
        $headerLength = (string) ($headers['content-length'] ?? '');
        if ($headerLength !== '' && preg_match('/^(?:0|[1-9]\d*)$/', $headerLength) !== 1) {
            return $block('invalid_content_length');
        }
    }

    $contentLength = $r['content_length'] ?? null;
    if ($contentLength !== null && $contentLength !== '') {
        if (!is_string($contentLength) || preg_match('/^(?:0|[1-9]\d*)$/', $contentLength) !== 1) {
            return $block('invalid_content_length');
        }
        if (isset($headers['transfer-encoding'])) {
            return $block('request_smuggling');
        }
        $length = (int) $contentLength;
        $max = 2 * 1024 * 1024;
        if (atasoft_waf_is_auth_path($path)) {
            $max = 64 * 1024;
        } elseif (str_contains(strtolower($path), 'fpl-feed')) {
            $max = 512 * 1024;
        } elseif (atasoft_waf_is_api_path($path)) {
            $max = 1024 * 1024;
        }
        if ($length > $max) {
            return $block('payload_too_large', 413);
        }
    }

    if ($ua !== '' && preg_match('/[\x00-\x1f\x7f]/', $ua) === 1) {
        return $block('malformed_user_agent');
    }
    // Identity spoofing: a real browser never mixes its Mozilla/ token with a
    // scripted HTTP library. Legitimate API clients do not claim to be Mozilla.
    if (stripos($ua, 'mozilla/') !== false
        && preg_match('/\b(?:curl|wget|python-requests|python-urllib|go-http-client|java\/|okhttp|libwww-perl|httpclient|scrapy|axios|node-fetch|powershell|winhttp|headlesschrome|phantomjs|puppeteer|playwright|selenium)\b/i', $ua) === 1) {
        return $block('user_agent_spoof');
    }

    $attackPattern = atasoft_waf_rule_pattern('attack_tool_ua');
    if ($attackPattern !== '' && preg_match($attackPattern, $ua) === 1) {
        return $block('attack_tool');
    }

    if (atasoft_waf_ai_block_enabled() && atasoft_waf_is_ai_bot($ua)) {
        return $block('ai_crawler');
    }

    $botFamily = atasoft_waf_search_bot_family($ua);
    if ($botFamily !== '' && !atasoft_waf_verify_search_bot($ua, (string) ($r['ip'] ?? ''))) {
        return $block('unverified_search_bot');
    }

    $unwantedPattern = atasoft_waf_rule_pattern('unwanted_bot_ua');
    if ($botFamily === '' && $unwantedPattern !== '' && preg_match($unwantedPattern, $ua) === 1) {
        return $block('unwanted_crawler');
    }

    // A browser navigation always names itself. API clients, health probes and
    // the ACME/ownership proof are exempt: an empty UA is normal there.
    if ($ua === '' && !$isApi && !$isWellKnown) {
        return $block('empty_user_agent');
    }

    $automationPattern = atasoft_waf_rule_pattern('automation_ua');
    if (!$isApi && !$isWellKnown && $automationPattern !== '' && preg_match($automationPattern, $ua) === 1) {
        return $block('automation_client');
    }

    if (strlen($query) > 8192) {
        return $block('query_too_long', 414);
    }
    $queryReason = atasoft_waf_scan_value($query);
    if ($queryReason !== null) {
        return $block($queryReason);
    }

    foreach (['get', 'post'] as $bag) {
        // /admin.php is the staff console. Its forms carry prose the operator
        // writes by hand (status notices, announcements), and that prose
        // legitimately contains angle brackets, quotes and SQL-looking words.
        // The page is already behind the admin session and a CSRF token, so
        // the generic injection signatures only produced false blocks here:
        // a saved notice was refused with the firewall page even though the
        // operator was signed in. The query string is still scanned, and every
        // other POST keeps the full signature pass.
        if ($bag === 'post' && preg_match('#^/admin(?:\.php)?$#i', $path) === 1) {
            continue;
        }
        $reasons = atasoft_waf_scan_tree($r[$bag] ?? []);
        if ($reasons !== []) {
            return $block($reasons[0]);
        }
    }

    // Browser-plausibility score. API clients and health probes are exempt:
    // they legitimately send no Accept-Language or Sec-Fetch headers.
    $score = 0;
    if (!atasoft_waf_is_api_path($path)) {
        $accept = strtolower((string) ($headers['accept'] ?? ''));
        $acceptLanguage = trim((string) ($headers['accept-language'] ?? ''));
        if ($ua === '') {
            $score += 1;
        }
        if ($accept === '') {
            $score += 1;
        }
        if ($acceptLanguage === '') {
            $score += 1;
        }
        if (strlen($query) > 2048) {
            $score += 2;
        }
        if (substr_count($query, '&') > 40) {
            $score += 1;
        }
        // Automation clients have already been refused on page paths above;
        // keep the score only for an unusual but non-signature user agent.
        if (preg_match('/(python-urllib|httpclient|headlesschrome|phantomjs)/i', $ua) === 1) {
            $score += 1;
        }
        if ($score >= 6) {
            return $block('suspicious_score', 403, $score);
        }
    }

    return $allow($score);
}

/**
 * Fixed-window counter. A missing/locked store allows the request: availability
 * wins over a counter that cannot be written, and the failure is logged.
 *
 * @return array{allowed:bool,count:int,limit:int,retry_after:int}
 */
function atasoft_waf_counter(string $key, int $limit, int $window): array
{
    $limit = max(1, $limit);
    $window = max(1, $window);
    $dir = atasoft_waf_storage_dir();
    if ($dir === '' || !is_dir($dir)) {
        return ['allowed' => true, 'count' => 0, 'limit' => $limit, 'retry_after' => 0];
    }
    $file = $dir . '/rl-' . hash('sha256', $key) . '.json';
    $fp = @fopen($file, 'c+');
    if (!is_resource($fp)) {
        @error_log('ATASOFT WAF: rate-limit store is not writable');
        return ['allowed' => true, 'count' => 0, 'limit' => $limit, 'retry_after' => 0];
    }
    if (!flock($fp, LOCK_EX | LOCK_NB)) {
        @fclose($fp);
        return ['allowed' => true, 'count' => 0, 'limit' => $limit, 'retry_after' => 0];
    }

    $now = time();
    $raw = (string) stream_get_contents($fp);
    $data = json_decode($raw, true);
    if (!is_array($data) || (int) ($data['start'] ?? 0) <= $now - $window) {
        $data = ['start' => $now, 'count' => 0];
    }
    $data['count'] = (int) ($data['count'] ?? 0) + 1;
    $allowed = $data['count'] <= $limit;
    $retryAfter = $allowed ? 0 : max(1, ((int) $data['start'] + $window) - $now);

    rewind($fp);
    ftruncate($fp, 0);
    fwrite($fp, (string) json_encode($data));
    fflush($fp);
    flock($fp, LOCK_UN);
    fclose($fp);

    return [
        'allowed' => $allowed,
        'count' => (int) $data['count'],
        'limit' => $limit,
        'retry_after' => $retryAfter,
    ];
}

/**
 * ATASOFT v7.0.2.1: sized from a full audit of the radar's own requests.
 *
 * One open scope polls data.php once a second and the replay recorder posts one
 * batch a second, with ATIS/controllers/status/tracking/chat on slower timers.
 * Every fetch() and interval in src/ adds up to about 318 requests a minute for
 * one radar tab. The old budgets (240/min for API paths and 40/min for writes)
 * refused that, and five refusals became a five-minute ban - the STALE /
 * RECONNECTING loop.
 *
 * Buckets now:
 *   - global: per-IP flood backstop, sized for several tabs - and several
 *             controllers behind one household, office or CGNAT - at once.
 *   - radar:  per-session budget for the app's own JSON endpoints, so many
 *             controllers behind one NAT are not merged into one budget.
 *   - write:  per-session budget for ordinary form posts. JSON API posts are
 *             charged to the radar bucket only, never twice.
 *   - auth:   per-IP budget on login/consent/verify/admin, unchanged and tight.
 *
 * @return array<string,array{key:string,limit:int,window:int}>
 */
function atasoft_waf_limits_for(array $r): array
{
    $path = (string) ($r['path'] ?? '/');
    $method = strtoupper((string) ($r['method'] ?? 'GET'));
    $ipKey = 'i:' . atasoft_waf_bucket_hash((string) ($r['ip'] ?? '0.0.0.0'));
    $identity = atasoft_waf_identity($r);
    $searchBot = atasoft_waf_is_verified_search_bot($r);
    $limits = [
        'global' => [
            'key' => 'global|' . $ipKey,
            // The minimums are deliberately above one radar tab's traffic: a
            // stale env override must not be able to reproduce this outage.
            'limit' => atasoft_waf_int_env('ATASOFT_WAF_GLOBAL_LIMIT', 7200, 3600, 60000),
            'window' => 60,
        ],
    ];
    if ($method === 'OPTIONS') {
        return $limits;
    }
    if (atasoft_waf_is_api_path($path)) {
        $limits['radar'] = [
            'key' => 'radar|' . $identity,
            // Eight radar tabs plus the follow and sky-art pages measure about
            // 2,244 requests a minute; 3,600 leaves room for that and a few
            // more tabs, so normal use never reaches the limiter.
            'limit' => atasoft_waf_int_env('ATASOFT_WAF_API_LIMIT', 3600, 1800, 30000),
            'window' => 60,
        ];
    } elseif ($method === 'POST') {
        $limits['write'] = [
            'key' => 'write|' . $identity,
            'limit' => atasoft_waf_int_env('ATASOFT_WAF_WRITE_LIMIT', 1200, 600, 6000),
            'window' => 60,
        ];
    }

    // Page navigation budget: 120 document loads/min for a browser address,
    // 3,000 for a verified search crawler. Assets and JSON have their own
    // budgets and never consume this one, so a browser with many thumbnails
    // cannot trip it. A verified crawler still has the global ceiling.
    if (atasoft_waf_is_page_request($r)) {
        $rules = atasoft_waf_rules();
        $pageLimit = $searchBot
            ? (int) ($rules['page_bot_limit'] ?? 3000)
            : (int) ($rules['page_limit'] ?? 120);
        $limits['pages'] = [
            'key' => 'pages|' . $ipKey,
            'limit' => max(1, $pageLimit),
            'window' => max(1, (int) ($rules['page_window'] ?? 60)),
        ];
    }

    if (atasoft_waf_is_auth_path($path)) {
        $limits['auth'] = [
            'key' => 'auth|' . $ipKey,
            // A verified search crawler follows every login redirect, so the
            // tight human budget (30/min) would answer it 429 within seconds.
            // 600 keeps a crawl out of the redirect wall while a spoofed user
            // agent gets only the human 30/min budget: the exemption is never
            // a ban exception and never unlimited access.
            'limit' => $searchBot
                ? atasoft_waf_int_env('ATASOFT_WAF_AUTH_BOT_LIMIT', 600, 60, 3000)
                : atasoft_waf_int_env('ATASOFT_WAF_AUTH_LIMIT', 30, 5, 300),
            'window' => 60,
        ];
    }
    return $limits;
}

function atasoft_waf_ban_file(string $ip): string
{
    // Version-scoped: a deploy with a corrected limiter must not inherit the
    // bans an older engine wrote for normal radar traffic.
    return atasoft_waf_storage_dir() . '/ban-v' . ATASOFT_WAF_VERSION . '-' . atasoft_waf_bucket_hash($ip) . '.json';
}

function atasoft_waf_ban_remaining(string $ip): int
{
    $file = atasoft_waf_ban_file($ip);
    if (!is_file($file)) {
        return 0;
    }
    $data = json_decode((string) @file_get_contents($file), true);
    $until = is_array($data) ? (int) ($data['until'] ?? 0) : 0;
    $remaining = $until - time();
    if ($remaining <= 0) {
        @unlink($file);
        return 0;
    }
    return $remaining;
}

function atasoft_waf_ban_add(string $ip, int $seconds = 300): void
{
    $seconds = max(30, min(3600, $seconds));
    @file_put_contents(
        atasoft_waf_ban_file($ip),
        (string) json_encode(['until' => time() + $seconds]),
        LOCK_EX
    );
}

/**
 * Twenty refusals in 15 minutes turn into a 5-minute ban. The old threshold was
 * five, which one false positive could reach by itself; twenty is impossible
 * for normal use and still stops a sustained flood. Radar/polling refusals are
 * never counted by the caller, so a budget notice cannot ban a controller.
 */
function atasoft_waf_note_violation(string $ip): void
{
    $violations = atasoft_waf_counter('violations|v' . ATASOFT_WAF_VERSION . '|' . atasoft_waf_ip_bucket($ip), 20, 900);
    if ($violations['count'] >= 20) {
        $already = atasoft_waf_ban_remaining($ip) > 0;
        atasoft_waf_ban_add($ip, 300);
        if (!$already) {
            atasoft_security_log('waf_ban', [
                'reason' => 'too_many_violations',
                'violations' => (int) $violations['count'],
                'seconds' => 300,
            ], $ip, 30);
        }
    }
}

/**
 * Appends one JSON line. Identical action/reason/IP/path entries are throttled
 * for 30 seconds, so a blocked flood cannot turn the WAF log into the attack.
 */
function atasoft_waf_log(array $entry): void
{
    $dir = atasoft_waf_storage_dir();
    if ($dir === '' || !is_dir($dir)) {
        return;
    }
    $entry['ts'] = gmdate('c');
    $entry['version'] = ATASOFT_WAF_VERSION;
    // Bounded marker bucket (max 1024 files): unique blocked paths cannot
    // turn the WAF storage directory into an unbounded file pile.
    $key = hexdec(substr(hash('sha256', (string) ($entry['action'] ?? '') . '|' . (string) ($entry['reason'] ?? '')
        . '|' . (string) ($entry['ip'] ?? '') . '|' . (string) ($entry['path'] ?? '')), 0, 8)) % 1024;
    $marker = $dir . '/log-' . $key;
    if (is_file($marker) && (time() - (int) @filemtime($marker)) < 30) {
        return;
    }
    @touch($marker);

    $file = $dir . '/waf.log';
    if (is_file($file) && (int) @filesize($file) > 2097152) {
        $raw = (string) @file_get_contents($file);
        $keep = substr($raw, -524288);
        $newline = strpos($keep, "\n");
        if ($newline !== false) {
            $keep = substr($keep, $newline + 1);
        }
        @file_put_contents($file, $keep, LOCK_EX);
    }
    @file_put_contents(
        $file,
        (string) json_encode($entry, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n",
        FILE_APPEND | LOCK_EX
    );
    $action = (string) ($entry['action'] ?? '');
    $eventMap = [
        'block' => 'waf_block',
        'ban' => 'waf_ban',
        'rate_limit' => 'waf_rate_limit',
    ];
    if (isset($eventMap[$action])) {
        $details = $entry;
        unset($details['ts'], $details['version'], $details['action']);
        atasoft_security_log($eventMap[$action], $details, (string) ($entry['ip'] ?? ''), 0);
    }
}

function atasoft_waf_wants_json(array $r): bool
{
    $accept = strtolower((string) ($r['headers']['accept'] ?? ''));
    if (str_contains($accept, 'text/html')) {
        return false;
    }
    if (str_contains($accept, 'application/json')) {
        return true;
    }
    return atasoft_waf_is_json_path((string) ($r['path'] ?? '/'));
}

/** Ends the request with a small, branded response. No stack trace, no payload. */
function atasoft_waf_respond(int $status, string $reason, array $r, array $extra = []): void
{
    if (headers_sent()) {
        exit;
    }
    $reference = 'WAF-' . strtoupper(substr(bin2hex(random_bytes(4)), 0, 8));
    http_response_code($status);
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    header('Pragma: no-cache');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: no-referrer');
    header('X-Request-Id: ' . $reference);
    if ($status === 429) {
        header('Retry-After: ' . max(1, (int) ($extra['retry_after'] ?? 60)));
    }
    if ($status === 405) {
        $isApi405 = atasoft_waf_is_api_path((string) ($r['path'] ?? '/'));
        if (atasoft_waf_is_post_only_path((string) ($r['path'] ?? '/'))) {
            header($isApi405 ? 'Allow: POST, OPTIONS' : 'Allow: POST');
        } else {
            header($isApi405 ? 'Allow: GET, HEAD, POST, OPTIONS' : 'Allow: GET, HEAD, POST');
        }
    }
    if ($reason === 'ai_crawler') {
        header('X-Robots-Tag: noai, noimageai');
    }

    $message = match ($status) {
        413 => 'The request is too large.',
        414 => 'The request address is too long.',
        429 => 'Too many requests. Please wait and try again.',
        405 => 'This request method is not allowed.',
        default => 'This request was blocked by the site firewall.',
    };
    if (atasoft_waf_wants_json($r)) {
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode([
            'ok' => false,
            'error' => $status === 429 ? 'rate_limited' : 'request_blocked',
            'message' => $message,
            'request_id' => $reference,
        ], JSON_UNESCAPED_SLASHES);
        exit;
    }

    header('Content-Type: text/html; charset=utf-8');
    $safeMessage = htmlspecialchars($message, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $safeReference = htmlspecialchars($reference, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $nonceAttr = ' nonce="' . htmlspecialchars(atasoft_csp_nonce(), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') . '"';
    $metaCsp = '<meta http-equiv="Content-Security-Policy" content="'
        . htmlspecialchars(atasoft_csp_policy(null, true), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') . '">';
    echo '<!doctype html><html lang="en"><head><meta charset="utf-8">'
        . '<meta name="viewport" content="width=device-width,initial-scale=1">'
        . '<meta name="robots" content="noindex">'
        . $metaCsp
        . '<title>Request blocked · ATC24 Radar</title>'
        . '<style' . $nonceAttr . '>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#060814;'
        . 'color:#f2f2fb;font:15px/1.6 "IBM Plex Sans",system-ui,sans-serif}'
        . 'main{max-width:31rem;padding:2.5rem;border:1px solid rgba(148,163,184,.22);'
        . 'border-radius:14px;background:rgba(15,18,32,.92);box-shadow:0 24px 80px rgba(0,0,0,.45)}'
        . 'h1{margin:0 0 .6rem;font-size:1.25rem;letter-spacing:.01em}'
        . 'p{margin:.4rem 0;color:#b9bfd4}code{color:#c7b9ff;font-size:.8rem}'
        . 'a{color:#8fd3ff;text-decoration:none}a:hover{text-decoration:underline}</style>'
        . '</head><body><main><h1>Request blocked</h1><p>' . $safeMessage . '</p>'
        . '<p>If you believe this is a mistake, quote reference <code>' . $safeReference . '</code>.</p>'
        . '<p><a href="/">Return to ATC24 Radar</a></p></main></body></html>';
    exit;
}

/** Best-effort housekeeping; one request in 200 pays for it. */
function atasoft_waf_cleanup(): void
{
    if (random_int(1, 200) !== 1) {
        return;
    }
    $dir = atasoft_waf_storage_dir();
    if ($dir === '' || !is_dir($dir)) {
        return;
    }
    $cutoff = time() - 86400;
    $files = glob($dir . '/*') ?: [];
    $checked = 0;
    foreach ($files as $file) {
        if (++$checked > 200) {
            break;
        }
        if (is_file($file) && (int) @filemtime($file) < $cutoff) {
            @unlink($file);
        }
    }
}

/**
 * The live gate. Call once per request, before sessions, database access or
 * upstream fetches. CLI is always exempt so the test and maintenance tools
 * keep working.
 */
function atasoft_waf_boot(): void
{
    if (defined('ATASOFT_WAF_BOOTED')) {
        return;
    }
    define('ATASOFT_WAF_BOOTED', true);

    if (PHP_SAPI === 'cli') {
        return;
    }
    $mode = atasoft_waf_mode();
    if ($mode === 'off') {
        return;
    }

    $r = atasoft_waf_request();
    if (atasoft_waf_is_allowlisted((string) $r['ip'])) {
        atasoft_security_log_access($r);
        return;
    }

    $enforce = $mode === 'enforce';
    $logBase = [
        // Raw address is intentional: the operator needs it to identify a
        // source and add it to the edge block list. The hash stays as a stable
        // pseudonym for summaries that must not expose an address.
        'ip' => (string) $r['ip'],
        'ip_hash' => atasoft_waf_ip_hash((string) $r['ip']),
        'method' => (string) $r['method'],
        'path' => substr((string) $r['path'], 0, 160),
        'url' => atasoft_waf_safe_url($r),
    ];

    $banRemaining = atasoft_waf_ban_remaining((string) $r['ip']);
    if ($banRemaining > 0) {
        atasoft_waf_log($logBase + [
            'action' => 'ban',
            'reason' => 'temporary_ban',
            'status' => 429,
            'retry_after' => $banRemaining,
        ]);
        if ($enforce) {
            atasoft_waf_respond(429, 'temporary_ban', $r, ['retry_after' => $banRemaining]);
        }
    }

    $inspection = atasoft_waf_inspect($r);
    if ($inspection['action'] === 'block') {
        atasoft_waf_log($logBase + [
            'action' => 'block',
            'reason' => $inspection['reason'],
            'status' => $inspection['status'],
            'score' => $inspection['score'],
        ]);
        if ($enforce) {
            // Repeated hostile requests escalate to an automatic ban.
            atasoft_waf_note_violation((string) $r['ip']);
            atasoft_waf_respond($inspection['status'], $inspection['reason'], $r);
        }
    }

    $rateLimited = null;
    foreach (atasoft_waf_limits_for($r) as $bucket => $limit) {
        $result = atasoft_waf_counter($limit['key'], $limit['limit'], $limit['window']);
        if (!$result['allowed']) {
            $rateLimited = ['bucket' => $bucket, 'result' => $result];
            break;
        }
    }

    if ($rateLimited !== null) {
        // A radar/polling refusal is a budget notice for a signed-in client,
        // not abuse; only auth, write and global refusals can escalate to a ban.
        if (in_array((string) $rateLimited['bucket'], ['auth', 'write', 'global', 'pages'], true)) {
            atasoft_waf_note_violation((string) $r['ip']);
        }
        $remaining = atasoft_waf_ban_remaining((string) $r['ip']);
        atasoft_waf_log($logBase + [
            'action' => 'rate_limit',
            'reason' => 'rate_limit_' . (string) $rateLimited['bucket'],
            'status' => 429,
            'count' => (int) $rateLimited['result']['count'],
            'limit' => (int) $rateLimited['result']['limit'],
            'retry_after' => $remaining > 0 ? $remaining : (int) $rateLimited['result']['retry_after'],
        ]);
        if ($enforce) {
            atasoft_waf_respond(429, 'rate_limited', $r, [
                'retry_after' => $remaining > 0
                    ? $remaining
                    : (int) $rateLimited['result']['retry_after'],
            ]);
        }
    }

    atasoft_security_log_access($r);
    atasoft_waf_cleanup();
}
