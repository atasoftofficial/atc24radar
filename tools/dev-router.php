<?php
declare(strict_types=1);

/**
 * Local development router for PHP's built-in server.
 *
 * The production site is Apache + .htaccess. This router reproduces only the
 * URL shapes that .htaccess adds - /login, /verify, /api/chat, /guide, /about -
 * and denies the same private directories, so the automated test exercises the
 * real PHP entry points with clean URLs. It is not used by the live site.
 */

$root = dirname(__DIR__);
$path = parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH);
$rawPath = (string) ($path ?? '/');
$decodedPath = str_replace('\\', '/', rawurldecode(rawurldecode($rawPath)));
$clean = trim($decodedPath, '/');
$lower = strtolower($clean);

$deny = static function (): bool {
    http_response_code(403);
    header('Content-Type: text/plain; charset=utf-8');
    echo "Forbidden\n";
    return true;
};

// Match the production .htaccess security rules on the built-in server: no
// null bytes, dot segments, dotfiles (.git, .pkg-*, .env, .htaccess), private
// directories, repository docs, Markdown/text dumps, archives, logs, database
// files or arbitrary JSON. /docs (the public docs.php page), /robots.txt and
// /.well-known/ stay reachable.
if (str_contains($rawPath, "\0") || str_contains($decodedPath, "\0")
    || preg_match('#(^|/)\.\.?(/|$)#', $decodedPath) === 1) {
    return $deny();
}

$private = ['inc', 'storage', 'tools', 'legacy-node-backend', 'security', 'logs', 'desktop', 'screenshots', 'cache'];
$first = explode('/', $lower)[0] ?? '';
if (in_array($first, $private, true)) {
    return $deny();
}
if ($first !== '.well-known') {
    foreach (explode('/', $clean) as $segment) {
        if ($segment !== '' && str_starts_with($segment, '.')) {
            return $deny();
        }
    }
    if (preg_match('#\.(?:md|markdown|txt|zip|sha256|7z|rar|tar|tgz|gz|sql|sqlite|db|dump|bak|old|orig|rej|swp|swo|env|log|lock|jsonl|php~)$#i', $lower) === 1) {
        if ($lower !== 'robots.txt') {
            return $deny();
        }
    }
    if (preg_match('#\.json$#i', $lower) === 1
        && !in_array(basename($lower), ['airline-logos.json', 'airport-layouts.json'], true)) {
        return $deny();
    }
    if (preg_match('#^docs/.+#', $lower) === 1
        || preg_match('#^(backups?|vendor|composer\.(?:json|lock)|server-status|server-info|cgi-bin)(/|$)#', $lower) === 1) {
        return $deny();
    }
}

if ($clean === 'dev-login') {
    $devLoginFile = $root . '/.local/dev-login.php';
    $devLoginLocal = PHP_SAPI === 'cli-server'
        && getenv('ATASOFT_DEV_LOGIN') === '1'
        && trim((string) ($_SERVER['REMOTE_ADDR'] ?? '')) === '127.0.0.1'
        && preg_replace('/:\d+$/', '', strtolower(trim((string) ($_SERVER['HTTP_HOST'] ?? '')))) === '127.0.0.1';
    if (!$devLoginLocal || !is_file($devLoginFile)) {
        http_response_code(404);
        header('Content-Type: text/plain; charset=utf-8');
        echo "Not Found\n";
        return true;
    }
    require $devLoginFile;
    return true;
}

// The public API's own private directories are never reachable, matching
// api/.htaccess on the live host.
if (preg_match('#^api/(config|storage|cache|logs)(/|$)|^api/controllers/#', $lower) === 1) {
    http_response_code(403);
    header('Content-Type: text/plain; charset=utf-8');
    echo "Forbidden\n";
    return true;
}

$map = [
    '' => 'index.php',
    // The live .htaccess redirects this to the clean /api URL.
    'api/index.php' => '@redirect:/api',
    'login' => 'login.php',
    'logout' => 'logout.php',
    // ATASOFT: the admin panel is reachable at both shapes, exactly as the
    // root .htaccess maps it on the live host.
    'admin' => 'admin.php',
    'admin.php' => 'admin.php',
    'verify' => 'verify.php',
    'update' => 'update.php',
    'update.php' => 'update.php',
    // ATASOFT v6.1.9
    'replay' => 'replay.php',
    'replay.php' => 'replay.php',
    // ATASOFT v6.1.8
    'consent' => 'consent.php',
    'status' => 'status/index.php',
    // Public API: clean URLs, matching api/.htaccess.
    'api' => 'api/index.php',
    'api/' => 'api/index.php',
    'api/register' => 'api/register.php',
    'api/my-apps' => 'api/my-apps.php',
    'api/playground' => 'api/playground.php',
    'api/docs' => 'api/docs/index.php',
    'api/health' => 'api/index.php',
    'api/acft-data' => 'api/index.php',
    'api/controllers' => 'api/index.php',
    'api/atis' => 'api/index.php',
    'api/fpls' => 'api/index.php',
    'api/trails' => 'api/index.php',
    'api/charts' => 'api/index.php',
    'api/sse/acft-data' => 'api/index.php',
    'api/status' => 'api-status.php',
    'api/track' => 'api-track.php',
    'api/replay' => 'api-replay.php',
    'maintenance' => 'maintenance.php',
    'maintenance.php' => 'maintenance.php',
    'privacy' => 'privacy.php',
    'privacy-policy' => 'privacy.php',
    'terms' => 'terms.php',
    'terms-of-service' => 'terms.php',
    // ATASOFT 2027: the rest of the legal set and its clean aliases.
    'cookie-policy' => 'cookie-policy.php',
    'cookies' => 'cookie-policy.php',
    'acceptable-use' => 'acceptable-use-policy.php',
    'acceptable-use-policy' => 'acceptable-use-policy.php',
    'intellectual-property' => 'intellectual-property-policy.php',
    'intellectual-property-policy' => 'intellectual-property-policy.php',
    'security-policy' => 'security-policy.php',
    'refund' => 'refund-policy.php',
    'refund-policy' => 'refund-policy.php',
    'report' => 'reporting-policy.php',
    'reporting' => 'reporting-policy.php',
    'reporting-policy' => 'reporting-policy.php',
    'report-abuse' => 'reporting-policy.php',
    'auth/discord' => 'auth-discord.php',
    'auth/discord/callback' => 'login.php',
    'api/session' => 'api-session.php',
    'api/state' => 'api-state.php',
    'api/chat' => 'api-chat.php',
    'api/tunnel' => 'api-tunnel.php',
    'api-tunnel.php' => 'api-tunnel.php',
    'api-status' => 'api-status.php',
    'about' => 'about.php',
    'about.html' => 'about.php',
    'robots.txt' => 'robots.php',
    // ATASOFT v8.7.7: the public ATIS board is served by its real file and
    // keeps its clean URL, matching the root .htaccess. It must never fall
    // through to index.php.
    'atis' => 'atis.php',
    'atis.php' => 'atis.php',
    // ATASOFT v8.1.0: desktop distribution and device approval.
    'download' => 'download.php',
    'sitemap.xml' => 'sitemap.php',
    'download/latest-version' => '@installer-download',
    'desktop-auth' => 'desktop-auth.php',
    'account' => 'account.php',
];

if (isset($map[$clean])) {
    if ($map[$clean] === '@installer-download') {
        $_GET['action'] = 'download';
        require $root . '/api/v24/installer.php';
        return true;
    }
    if ($map[$clean] === '@redirect:/api') {
        header('Location: /api', true, 301);
        return true;
    }
    require $root . '/' . $map[$clean];
    return true;
}

// Documentation section links and dep/arr paths both land on the API front
// controller, exactly as the .htaccess rewrite does.
if (preg_match('#^api/(docs/[a-z0-9-]+|dep/[A-Za-z0-9]+|arr/[A-Za-z0-9]+)$#', $clean) === 1) {
    require $root . '/api/index.php';
    return true;
}

// ATASOFT v8.1.0: the desktop endpoints are called by their real .php names.
if (preg_match('#^api/v24/(installer|update|auth|status)\.php$#', $clean) === 1) {
    require $root . '/' . $clean;
    return true;
}

// Direct .php requests are hidden, as the production .htaccess does.
if (preg_match('#^api/.*\.php$#', $clean) === 1) {
    http_response_code(404);
    header('Content-Type: text/plain; charset=utf-8');
    echo "Not Found
";
    return true;
}

// Static API assets (dashboard.css) are served as files by the built-in server.
if (str_starts_with($clean, 'api/assets/')) {
    return false;
}

// Every other /api path belongs to the front controller, exactly as
// api/.htaccess routes it (unknown endpoints answer JSON 404, not HTML).
if (str_starts_with($clean, 'api/')) {
    require $root . '/api/index.php';
    return true;
}

// ATASOFT v6.1.8: /status/<reference> opens the permanent record page.
if (preg_match('#^status/(ATC24RDR-[A-Za-z0-9]{8}-[A-Za-z0-9]{7})$#', $clean, $statusMatch)) {
    $_GET['id'] = $statusMatch[1];
    require $root . '/status/incident.php';
    return true;
}

if ($clean !== '' && preg_match('/^[A-Za-z0-9_-]+$/', $clean)) {
    $file = $root . '/' . $clean . '.php';
    if (is_file($file)) {
        require $file;
        return true;
    }
}

// Let the built-in server serve the real asset (js, css, svg, mp3, png, ...).
$asset = $root . (string) $path;
if ($path !== '/' && !is_file($asset) && !is_dir($asset)) {
    // Same contract as ErrorDocument 404 in .htaccess: a real 404 status with
    // the public error page, not a 200 fallback to the landing page.
    http_response_code(404);
    header('Content-Type: text/html; charset=utf-8');
    require $root . '/404.html';
    return true;
}
return false;
