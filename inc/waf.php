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
 *   - AI crawlers are refused by name, not by a broad "bot" match: the rule
 *     exempts Google's search crawlers (and Bingbot) first, so indexing and
 *     ordinary visitors are never collateral damage.
 *   - The limiter is file-backed with flock and fails OPEN when its store is
 *     unavailable. The site must not go down because the WAF cannot write a
 *     counter; the failure is logged instead.
 *   - Nothing sensitive is logged: no query string, no body, no cookie, no
 *     raw IP. The log carries a stable hash, the method, the path and a reason.
 *
 * Include inc/waf-boot.php from a request choke point, not this file directly,
 * unless a test wants the pure functions without booting.
 */

require_once __DIR__ . '/client-ip.php';

// ATASOFT v7.0.2.2: the limiter budgets are part of the engine's behaviour, so
// the version is also the key for ban state. A deploy that changes the engine
// starts with clean counters and cannot inherit a stale ban written by an
// older engine - which is what kept a rate-limited radar showing STALE.
const ATASOFT_WAF_VERSION = '1.0.7';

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

/** Stable pseudonym for the log and the ban files; raw addresses are not stored. */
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
        '#^/(data|atis|atis-list|approaches|airport-flights|controllers|logos|flightboard|fpl-feed|client-log|api-[a-z0-9-]+)(?:\.php)?/?$#',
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
        '#^/(data|atis|atis-list|approaches|airport-flights|controllers|logos|flightboard|fpl-feed|client-log|api-[a-z0-9-]+)(?:\.php)?/?$#',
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

/**
 * Search-engine crawlers that must never be rate-limited out of the public
 * pages.
 *
 * Every page of this site is behind the Discord login wall, so a crawler that
 * follows a page's 302 lands on /login. The sign-in budget is deliberately
 * tight (30/min per address at the origin, 20/min at the Cloudflare edge), so
 * a normal crawl of 20-30 URLs in one minute used to answer Googlebot with
 * 403/429 and Search Console reported the site as blocked. This helper only
 * widens the sign-in budget for a known crawler; the global flood ceiling and
 * every injection/signature rule still run, and the caller still uses the
 * same fixed-window counter, so nothing becomes unlimited.
 *
 * The token list mirrors security/cloudflare-waf.json. It is a user-agent
 * match, exactly like the AI list above: a client that lies about its name is
 * not caught by either, which is why the budget stays bounded.
 */
function atasoft_waf_is_search_bot(string $ua): bool
{
    $ua = strtolower(trim($ua));
    if ($ua === '' || strlen($ua) > 512) {
        return false;
    }
    return preg_match(
        '/googlebot|google-inspectiontool|googleother|adsbot-google|mediapartners-google|feedfetcher-google|storebot-google|bingbot|bingpreview|duckduckbot|applebot|yandex(?:bot|images)|baiduspider|slurp|sogou|petalbot/',
        $ua
    ) === 1;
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
    if (preg_match('/\bunion\b[\s+]+select\b|\binformation_schema\b|\b(?:sleep|benchmark|pg_sleep)\s*\(|\bload_file\s*\(|\binto\s+(?:out|dump)file\b|\bxp_cmdshell\b/i', $twice) === 1) {
        return 'sql_injection';
    }
    if (preg_match('/[\'"]\s*(?:or|and)\s+[\'"]?\d+[\'"]?\s*=\s*[\'"]?\d+/i', $twice) === 1) {
        return 'sql_injection_boolean';
    }
    if (preg_match('/<script\b|<\/script\b|javascript\s*:|\bon(?:error|load|click|mouseover|focus|submit|input)\s*=|<iframe\b|<svg[^>]*\bonload\s*=|document\.cookie/i', $twice) === 1) {
        return 'cross_site_scripting';
    }
    if (preg_match('/(?:\.\.[\/\\\\]){1,}|etc\/(?:passwd|shadow)|win\.ini|boot\.ini/i', $twice) === 1) {
        return 'path_traversal';
    }
    if (preg_match('/(?:php|data|expect|zip|phar):\/\/|\b(?:base64_decode|shell_exec|passthru|proc_open|popen|pcntl_exec)\s*\(/i', $twice) === 1) {
        return 'remote_code_execution';
    }
    if (preg_match('/\$\{jndi:/i', $twice) === 1) {
        return 'log4j_probe';
    }
    if (preg_match('/[;|`]\s*(?:wget|curl|nc|netcat|bash|sh|python|perl|ruby)\b|\$\([^)]{1,80}\)/i', $twice) === 1) {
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
        if (preg_match('#(^|/)(inc|storage|tools|legacy-node-backend|security)(/|$)#i', $twice) === 1) {
            return $block('private_path');
        }
        if (preg_match('#\.(sql|bak|old|orig|rej|swp|swo|env|ini|conf|config|ya?ml|log|lock|sqlite|db|dump|tar|tgz|gz|zip|rar|7z)$#i', $twice) === 1) {
            return $block('sensitive_file');
        }
    }

    if (!in_array($method, ['GET', 'HEAD', 'POST', 'OPTIONS'], true)) {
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
        $headerBytes += strlen((string) $name) + strlen((string) $value);
    }
    if ($headerBytes > 16384) {
        return $block('headers_too_large');
    }

    $contentLength = $r['content_length'] ?? null;
    if ($contentLength !== null && $contentLength !== '') {
        if (!is_string($contentLength) || preg_match('/^\d+$/', $contentLength) !== 1) {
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

    if (preg_match('/(sqlmap|nikto|nmap|masscan|dirbuster|gobuster|ffuf|feroxbuster|nuclei|wpscan|acunetix|nessus|openvas|zgrab|w3af|arachni|skipfish)/i', $ua) === 1) {
        return $block('attack_tool');
    }

    if (atasoft_waf_ai_block_enabled() && atasoft_waf_is_ai_bot($ua)) {
        return $block('ai_crawler');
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
        if (preg_match('/(curl|wget|python-requests|go-http-client|java\/|okhttp|libwww-perl)/i', $ua) === 1) {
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
    $headers = is_array($r['headers'] ?? null) ? $r['headers'] : [];
    $searchBot = atasoft_waf_is_search_bot((string) ($headers['user-agent'] ?? ''));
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
    if (atasoft_waf_is_auth_path($path)) {
        $limits['auth'] = [
            'key' => 'auth|' . $ipKey,
            // A search crawler follows every login redirect, so the tight
            // human budget (30/min) would answer it 429 within seconds. 600
            // keeps a crawl out of the redirect wall while a spoofed user
            // agent still gets a bounded, per-address budget - never a ban
            // exception, never unlimited access.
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
        atasoft_waf_ban_add($ip, 300);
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
    $key = hash('sha256', (string) ($entry['action'] ?? '') . '|' . (string) ($entry['reason'] ?? '')
        . '|' . (string) ($entry['ip'] ?? '') . '|' . (string) ($entry['path'] ?? ''));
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
        header('Allow: GET, HEAD, POST, OPTIONS');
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
    echo '<!doctype html><html lang="en"><head><meta charset="utf-8">'
        . '<meta name="viewport" content="width=device-width,initial-scale=1">'
        . '<meta name="robots" content="noindex">'
        . '<title>Request blocked · ATC24 Radar</title>'
        . '<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#060814;'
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
        return;
    }

    $enforce = $mode === 'enforce';
    $logBase = [
        'ip' => atasoft_waf_ip_hash((string) $r['ip']),
        'method' => (string) $r['method'],
        'path' => substr((string) $r['path'], 0, 160),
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
        if (in_array((string) $rateLimited['bucket'], ['auth', 'write', 'global'], true)) {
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

    atasoft_waf_cleanup();
}
