<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24Radar Public API - front controller and documentation landing.
 *
 * Everything except /api/register and /api/my-apps is routed here by
 * api/.htaccess. Unknown paths answer JSON 404, never an HTML error page.
 */

require_once __DIR__ . '/config/bootstrap.php';
require_once __DIR__ . '/../inc/public-shell.php';

ini_set('display_errors', '0');
error_reporting(E_ALL);

set_exception_handler(static function (Throwable $e): void {
    atasoft_api_log('api', 'uncaught_exception', [
        'error' => $e->getMessage(),
        'file' => basename($e->getFile()),
        'line' => $e->getLine(),
    ]);
    if (!headers_sent()) {
        atasoft_api_error('INTERNAL_ERROR', 'An internal error occurred.', 500);
    }
});

register_shutdown_function(static function (): void {
    $error = error_get_last();
    if (!is_array($error) || !in_array((int) $error['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR], true)) {
        return;
    }
    atasoft_api_log('api', 'fatal_error', ['error' => (string) ($error['message'] ?? '')]);
    if (!headers_sent()) {
        atasoft_api_error('INTERNAL_ERROR', 'An internal error occurred.', 500);
    }
});

class AtasoftApiUpstreamException extends RuntimeException
{
}

function atasoft_api_route(): string
{
    $path = (string) (parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH) ?: '/');
    if (str_starts_with($path, '/api')) {
        $path = substr($path, 4);
    }
    return strtolower(trim($path, '/'));
}

function atasoft_api_method(): string
{
    return strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
}

/**
 * True for a request made by the radar page itself. The website session is a
 * first-class credential for the read-only tools, so the Windows app (no
 * Origin/Referer and no Sec-Fetch-Site) still goes through the public API
 * authorisation and its rate limits. A cross-site request is never treated as
 * the site even when its Host header names us.
 */
function atasoft_api_is_site_request(): bool
{
    $host = function_exists('atasoft_api_origin_host') ? atasoft_api_origin_host() : '';
    $origin = function_exists('atasoft_api_origin_header') ? atasoft_api_origin_header() : '';
    $fetchSite = strtolower(trim((string) ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '')));
    if ($host === '' && $fetchSite === 'same-origin') {
        $host = strtolower(trim((string) preg_replace('/:\d+$/', '', (string) ($_SERVER['HTTP_HOST'] ?? '')), '[]'));
    }
    if ($host === '') {
        return false;
    }
    if ($origin === '' && $fetchSite !== 'same-origin') {
        return false;
    }
    return function_exists('atasoft_api_is_site_origin')
        && atasoft_api_is_site_origin($host, $origin);
}

/**
 * Read-only tools for the signed-in radar page. The normal public API app
 * allow-list is for third-party domains; the site's own fetch has a real user
 * session instead. No API app statistics are recorded for this path.
 *
 * @param callable():array $build
 */
function atasoft_api_serve_site(callable $build, string $endpoint): void
{
    $method = atasoft_api_method();
    if (!in_array($method, ['GET', 'HEAD', 'OPTIONS'], true)) {
        if (!headers_sent()) {
            header('Allow: GET, HEAD, OPTIONS');
        }
        atasoft_api_error('INVALID_REQUEST', 'Only GET requests are supported.', 405);
    }
    if ($method === 'OPTIONS') {
        if (!headers_sent()) {
            http_response_code(204);
            header('Content-Length: 0');
        }
        exit;
    }
    if (!atasoft_api_admission()) {
        atasoft_api_error('SERVER_OVERLOADED', 'The API is temporarily shedding load. Please retry shortly.', 429, [
            'retry_after' => 5,
        ]);
    }
    $auth = atasoft_auth_require_api();
    $userId = (int) ($auth['user']['id'] ?? 0);
    if ($userId <= 0 || !atasoft_auth_rate_limit('radar_tools_site:' . $userId, 120, 60)) {
        atasoft_api_error('RATE_LIMITED', 'The radar tools are limited to 120 requests per minute.', 429, [
            'retry_after' => 60,
        ]);
    }
    $data = $build();
    if ($method === 'HEAD') {
        atasoft_api_json_head(200);
    }
    atasoft_api_json($data);
}

/**
 * Shared shell for a data endpoint: admission, authorisation, accounting.
 *
 * @param callable():array $build
 */
function atasoft_api_serve(callable $build, string $endpoint, bool $sse = false, ?callable $version = null): void
{
    if (!atasoft_api_admission()) {
        atasoft_api_error('SERVER_OVERLOADED', 'The API is temporarily shedding load. Please retry shortly.', 429, [
            'retry_after' => 5,
        ]);
    }

    $app = atasoft_api_authorize($endpoint, $sse);
    if ($sse) {
        // The streaming worker releases its ordinary slot before it holds the
        // connection; SSE has its own, smaller connection budget.
        atasoft_api_release_slot();
        define('ATASOFT_API_STREAM_INTERNAL', true);
        require_once __DIR__ . '/sse/stream.php';
        atasoft_api_sse_stream($app);
        exit;
    }

    $method = atasoft_api_method();
    $started = microtime(true);
    $etag = '';
    $lastModified = 0;
    if ($version !== null) {
        $info = $version();
        if (is_array($info)) {
            $etag = (string) ($info['etag'] ?? '');
            $lastModified = (int) ($info['mtime'] ?? 0);
        }
        // The client already holds this snapshot: answer before the payload is
        // built, matched or encoded. This is the cheap path for a 1 Hz poll.
        if ($etag !== '' && !empty($info['fresh']) && atasoft_api_not_modified($etag, $lastModified)) {
            $ms = (int) round((microtime(true) - $started) * 1000);
            atasoft_api_usage_record($app, $endpoint, 304, $ms, 'http', $method);
            atasoft_api_not_modified_response($etag, $lastModified);
        }
    }
    try {
        $data = $build();
    } catch (AtasoftApiClientException $e) {
        $ms = (int) round((microtime(true) - $started) * 1000);
        atasoft_api_usage_record($app, $endpoint, $e->httpStatus, $ms, 'http', $method);
        atasoft_api_error($e->errorCode, $e->getMessage(), $e->httpStatus);
    } catch (AtasoftApiUpstreamException $e) {
        $ms = (int) round((microtime(true) - $started) * 1000);
        atasoft_api_usage_record($app, $endpoint, 503, $ms, 'http', $method);
        atasoft_api_error('UPSTREAM_UNAVAILABLE', 'The upstream flight data source is temporarily unavailable.', 503, [
            'retry_after' => 10,
        ]);
    } catch (Throwable $e) {
        $ms = (int) round((microtime(true) - $started) * 1000);
        atasoft_api_usage_record($app, $endpoint, 500, $ms, 'http', $method);
        atasoft_api_log('api', 'endpoint_failed', [
            'endpoint' => $endpoint,
            'error' => $e->getMessage(),
        ]);
        atasoft_api_error('INTERNAL_ERROR', 'An internal error occurred.', 500);
    }

    // The build may have refreshed the source cache. Recompute the version so
    // the response never carries the pre-refresh ETag; an unchanged refresh
    // still answers 304, and a changed one gets the new token.
    if ($version !== null) {
        $info = $version();
        if (is_array($info)) {
            $etag = (string) ($info['etag'] ?? '');
            $lastModified = (int) ($info['mtime'] ?? 0);
        }
        if ($etag !== '' && atasoft_api_not_modified($etag, $lastModified)) {
            $ms = (int) round((microtime(true) - $started) * 1000);
            atasoft_api_usage_record($app, $endpoint, 304, $ms, 'http', $method);
            atasoft_api_not_modified_response($etag, $lastModified);
        }
    }
    $ms = (int) round((microtime(true) - $started) * 1000);
    atasoft_api_usage_record($app, $endpoint, 200, $ms, 'http', $method);
    if ($method === 'HEAD') {
        atasoft_api_json_head(200, $etag, $lastModified);
    }
    atasoft_api_json($data, 200, $etag, $lastModified);
}

function atasoft_api_landing(): void
{
    // The landing page must answer even while the upstream feed is down or slow.
    // Read the existing snapshots. Neither the landing page nor /api/health may
    // occupy a PHP worker on four upstream fetches; that is what makes shared
    // hosting return 503 under load. Data endpoints refresh their own snapshot.
    $health = atasoft_api_health(false);
    $config = atasoft_api_config();
    $e = static fn (string $value): string => htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $state = (string) ($health['state'] ?? 'down');
    $tone = $state === 'online' ? 'ok' : ($state === 'degraded' ? 'warn' : 'bad');
    if (!headers_sent()) {
        http_response_code(200);
    }
    header('Content-Type: text/html; charset=utf-8');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: no-referrer');
    ?>
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#060814">
<title>ATC24 Radar API | Live Aircraft, ATC and Flight Plans</title>
<meta name="description" content="The public ATC24 Radar API: live aircraft, ATC positions, ATIS and flight plans for approved domains, with JSON endpoints and one live SSE stream.">
<?php atasoft_public_meta('/api', 'ATC24 Radar API | Live Aircraft, ATC and Flight Plans', 'The public ATC24 Radar API: live aircraft, ATC positions, ATIS and flight plans for approved domains, with JSON endpoints and one live SSE stream.'); ?>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap" rel="stylesheet" media="print" onload="this.media='all'"><noscript><link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap" rel="stylesheet"></noscript><link rel="stylesheet" href="/api/assets/dashboard.css"><link rel="stylesheet" href="/public/style-api.css?v=<?= rawurlencode(ATASOFT_VERSION) ?>">
</head>
<body class="api-body public-body public-api">
<?php atasoft_api_header('overview'); ?>
<main class="api-main" id="public-content">
    <section class="api-console">
        <div class="api-hero">
            <p class="api-kicker">ATASOFT / PUBLIC DATA API</p>
            <h1>The radar feed.<br><span>Now an API.</span></h1>
            <p class="api-lede">
                Aircraft, controllers, ATIS and flight plans from the same live feed the radar uses.
                Domain approval, one request every second per endpoint, and one SSE stream for
                applications that need continuous updates.
            </p>
            <div class="api-actions">
                <a class="api-button" href="/api/docs">READ THE DOCS <span aria-hidden="true">&rarr;</span></a>
                <a class="api-button api-button-quiet" href="/api/register">APPLY FOR ACCESS</a>
                <a class="api-button api-button-quiet" href="/api/playground">TEST FROM LOCALHOST</a>
            </div>
        </div>

        <aside class="api-status" aria-label="Live API state">
            <div class="api-status__head">
                <span class="api-label">Live feed</span>
                <span class="api-state api-state-<?= $e($tone) ?>"><i aria-hidden="true"></i><?= $e(strtoupper($state)) ?></span>
            </div>
            <div class="api-status__grid">
                <div><span>AIRCRAFT</span><b><?= (int) $health['aircraft'] ?></b></div>
                <div><span>CONTROLLERS</span><b><?= (int) $health['controllers'] ?></b></div>
                <div><span>ATIS</span><b><?= (int) $health['atis'] ?></b></div>
                <div><span>FLIGHT PLANS</span><b><?= (int) $health['flightPlans'] ?></b></div>
            </div>
            <div class="api-status__foot">
                <span>v<?= $e(atasoft_version()) ?></span>
                <span>1 Hz POLL / SSE</span>
            </div>
        </aside>
    </section>

    <section class="api-strip" aria-label="API key facts">
        <div><span class="api-label">Normal request</span><strong>1 / 1 s</strong><p>Per endpoint and approved website.</p></div>
        <div><span class="api-label">Live stream</span><strong>1 / s</strong><p>One SSE connection carries all datasets.</p></div>
        <div><span class="api-label">Access</span><strong>DOMAIN</strong><p>Reviewed per website, or the Windows session token.</p></div>
    </section>

    <section class="api-endpoints" aria-labelledby="api-endpoints-title">
        <div class="api-section-head">
            <h2 id="api-endpoints-title">Endpoints</h2>
            <a href="/api/docs">FULL CONTRACT &rarr;</a>
        </div>
        <div class="api-endpoint-list">
            <a class="api-endpoint" href="/api/docs#acft-data"><span class="api-method">GET</span><code>/api/acft-data</code><span>All aircraft, with the plan filed by the same pilot and the server trail.</span></a>
            <a class="api-endpoint" href="/api/docs#controllers"><span class="api-method">GET</span><code>/api/controllers</code><span>Online ATC positions and queues.</span></a>
            <a class="api-endpoint" href="/api/docs#atis"><span class="api-method">GET</span><code>/api/atis</code><span>Published ATIS for every airport.</span></a>
            <a class="api-endpoint" href="/api/docs#fpls"><span class="api-method">GET</span><code>/api/fpls</code><span>All filed flight plans.</span></a>
            <a class="api-endpoint" href="/api/docs#dep-arr"><span class="api-method">GET</span><code>/api/dep/{ICAO}</code><span>Flight plans departing from one airport.</span></a>
            <a class="api-endpoint" href="/api/docs#health"><span class="api-method">GET</span><code>/api/health</code><span>Operational state, suitable for a monitor.</span></a>
            <a class="api-endpoint" href="/api/docs#sse"><span class="api-method">SSE</span><code>/api/sse/acft-data</code><span>Live aircraft, controllers, ATIS and flight plans.</span></a>
        </div>
    </section>

    <p class="api-note">Version <?= $e(atasoft_version()) ?> &middot; JSON responses revalidate with ETag &middot; <a href="/api/docs">Integration guide</a></p>
</main>
<?php atasoft_public_footer(); ?>
</body>
</html>
    <?php
    exit;
}

class AtasoftApiClientException extends RuntimeException
{
    public string $errorCode;
    public int $httpStatus;

    public function __construct(string $errorCode, string $message, int $httpStatus)
    {
        parent::__construct($message);
        $this->errorCode = $errorCode;
        $this->httpStatus = $httpStatus;
    }
}

$atasoftApiRoute = atasoft_api_route();
$atasoftApiConfig = atasoft_api_config();

if ($atasoftApiRoute === '' || $atasoftApiRoute === 'index.php') {
    atasoft_api_landing();
}

if ($atasoftApiRoute === 'health') {
    atasoft_api_require_method(['GET', 'HEAD']);
    if (!atasoft_api_admission()) {
        atasoft_api_error('SERVER_OVERLOADED', 'The API is temporarily shedding load. Please retry shortly.', 429, [
            'retry_after' => 5,
        ]);
    }
    $minute = intdiv(time(), 60) * 60;
    $bucket = atasoft_api_rate_bucket(
        'health:' . atasoft_api_ip_hash() . ':' . $minute,
        $minute,
        (int) $atasoftApiConfig['limits']['health_per_minute']
    );
    if (!$bucket['allowed']) {
        atasoft_api_error('RATE_LIMITED', 'Health checks are limited to 60 per minute per address.', 429, [
            'retry_after' => max(1, ($minute + 60) - time()),
        ]);
    }
    // Keep health fast: report the current snapshot instead of performing four
    // upstream fetches in one request. A slow health check caused LiteSpeed to
    // return its own 503 page even when the API itself was still serving data.
    $health = atasoft_api_health(false);
    if (atasoft_api_method() === 'HEAD') {
        atasoft_api_json_head(200);
    }
    atasoft_api_json($health);
}

if ($atasoftApiRoute === 'acft-data') {
    atasoft_api_serve(static function () {
        $payload = atasoft_api_prepared_aircraft_payload();
        if ($payload !== []) {
            return $payload;
        }
        $snapshot = atasoft_api_raw_snapshot('aircraft');
        if ($snapshot['data'] === null) {
            throw new AtasoftApiUpstreamException('aircraft unavailable');
        }
        // An empty live map is still an object in JSON, never an array.
        return new stdClass();
    }, '/api/acft-data', false, 'atasoft_api_aircraft_version');
}

if ($atasoftApiRoute === 'trails') {
    atasoft_api_serve(static function (): array {
        return atasoft_trails_payload($_GET);
    }, '/api/trails');
}

if ($atasoftApiRoute === 'controllers') {
    atasoft_api_serve(static function (): array {
        $snapshot = atasoft_api_raw_snapshot('controllers');
        if ($snapshot['data'] === null) {
            throw new AtasoftApiUpstreamException('controllers unavailable');
        }
        return array_values(array_filter($snapshot['data'], 'is_array'));
    }, '/api/controllers', false, static fn (): array => atasoft_api_dataset_version('controllers', atasoft_api_dataset_files('controllers')));
}

if ($atasoftApiRoute === 'atis') {
    atasoft_api_serve(static function (): array {
        $snapshot = atasoft_api_raw_snapshot('atis');
        if ($snapshot['data'] === null) {
            throw new AtasoftApiUpstreamException('atis unavailable');
        }
        return array_values(array_filter($snapshot['data'], 'is_array'));
    }, '/api/atis', false, static fn (): array => atasoft_api_dataset_version('atis', atasoft_api_dataset_files('atis')));
}

if ($atasoftApiRoute === 'fpls') {
    atasoft_api_serve(static function (): array {
        // Same list the aircraft payload matches against, including the
        // browser-posted and saved-plan fallbacks.
        return atasoft_api_flight_plans();
    }, '/api/fpls', false, static fn (): array => atasoft_api_dataset_version('fpls', atasoft_api_fpl_files()));
}

if (preg_match('#^(dep|arr)/([A-Za-z0-9]+)$#', $atasoftApiRoute, $atasoftApiMatch) === 1) {
    $atasoftApiKind = strtolower($atasoftApiMatch[1]);
    $atasoftApiIcao = strtoupper($atasoftApiMatch[2]);
    atasoft_api_serve(static function () use ($atasoftApiKind, $atasoftApiIcao): array {
        if (preg_match('/^[A-Z0-9]{4}$/', $atasoftApiIcao) !== 1) {
            throw new AtasoftApiClientException(
                'INVALID_AIRPORT',
                'The airport must be a four character ICAO code, for example IRFD.',
                400
            );
        }
        $field = $atasoftApiKind === 'dep' ? 'departing' : 'arriving';
        $plans = [];
        foreach (atasoft_api_flight_plans() as $plan) {
            if (!is_array($plan)) {
                continue;
            }
            if (strtoupper(trim((string) ($plan[$field] ?? ''))) === $atasoftApiIcao) {
                $plans[] = $plan;
            }
        }
        return $plans;
    }, $atasoftApiKind === 'dep' ? '/api/dep' : '/api/arr', false,
        static fn (): array => atasoft_api_dataset_version(
            $atasoftApiKind . ':' . $atasoftApiIcao,
            atasoft_api_fpl_files()
        ));
}

if ($atasoftApiRoute === 'charts') {
    $atasoftApiBuild = static function (): array {
        $icao = strtoupper(trim((string) ($_GET['icao'] ?? '')));
        if ($icao !== '' && preg_match('/^[A-Z]{4}$/', $icao) !== 1) {
            throw new AtasoftApiClientException(
                'INVALID_AIRPORT',
                'The airport must be a four character ICAO code, for example IRFD.',
                400
            );
        }
        $query = substr(trim((string) ($_GET['q'] ?? '')), 0, 64);
        return atasoft_charts_payload($icao, $query);
    };
    if (atasoft_api_is_site_request()) {
        atasoft_api_serve_site($atasoftApiBuild, '/api/charts');
    }
    atasoft_api_serve($atasoftApiBuild, '/api/charts');
}

if ($atasoftApiRoute === 'radar-tools') {
    $atasoftApiIcao = atasoft_radar_tools_icao($_GET['icao'] ?? '');
    if ($atasoftApiIcao === '') {
        atasoft_api_error('INVALID_AIRPORT', 'The airport must be a four character ICAO code, for example IRFD.', 400);
    }
    $atasoftApiBuild = static function () use ($atasoftApiIcao): array {
        return atasoft_radar_tools_payload($atasoftApiIcao);
    };
    if (atasoft_api_is_site_request()) {
        atasoft_api_serve_site($atasoftApiBuild, '/api/radar-tools');
    }
    atasoft_api_serve($atasoftApiBuild, '/api/radar-tools', false, static fn (): array => atasoft_api_dataset_version(
        'radar-tools:' . $atasoftApiIcao,
        atasoft_radar_tools_version_files($atasoftApiIcao)
    ));
}

if ($atasoftApiRoute === 'radar-replay') {
    $atasoftApiBuild = static function (): array {
        $now = time();
        $to = isset($_GET['to']) && is_numeric($_GET['to']) ? (int) $_GET['to'] : $now;
        $from = isset($_GET['from']) && is_numeric($_GET['from']) ? (int) $_GET['from'] : $to - 7200;
        $step = isset($_GET['step']) && is_numeric($_GET['step']) ? (int) $_GET['step'] : 10;
        if ($step < 5 || $step > 60) {
            throw new AtasoftApiClientException('INVALID_RANGE', 'The replay step must be between 5 and 60 seconds.', 400);
        }
        $to = min($now, $to);
        $from = max($to - 7200, $from);
        if ($from >= $to) {
            throw new AtasoftApiClientException('INVALID_RANGE', 'The replay window must be inside the last two hours.', 400);
        }
        if (intdiv($to - $from, $step) + 1 > 720) {
            $from = $to - ($step * 719);
        }
        return atasoft_radar_tools_replay($from, $to, $step);
    };
    if (atasoft_api_is_site_request()) {
        atasoft_api_serve_site($atasoftApiBuild, '/api/radar-replay');
    }
    atasoft_api_serve($atasoftApiBuild, '/api/radar-replay');
}

if ($atasoftApiRoute === 'goarounds') {
    if (atasoft_api_method() === 'OPTIONS') {
        if (atasoft_api_is_site_request()) {
            if (!headers_sent()) {
                http_response_code(204);
                header('Content-Length: 0');
            }
            exit;
        }
        atasoft_api_authorize('/api/goarounds');
        exit;
    }
    if (atasoft_api_method() !== 'POST') {
        if (!headers_sent()) {
            header('Allow: POST, OPTIONS');
        }
        atasoft_api_error('INVALID_REQUEST', 'This endpoint accepts POST only.', 405);
    }
    if (!atasoft_api_admission()) {
        atasoft_api_error('SERVER_OVERLOADED', 'The API is temporarily shedding load. Please retry shortly.', 429, [
            'retry_after' => 5,
        ]);
    }
    $atasoftApiAuth = atasoft_auth_require_api();
    $atasoftApiOrigin = function_exists('atasoft_api_origin_header') ? atasoft_api_origin_header() : '';
    if ($atasoftApiOrigin !== '') {
        atasoft_api_cors_headers($atasoftApiOrigin);
    }
    // A bearer token is the desktop credential and is not sent automatically
    // by a browser. A cookie session must still prove the same origin and CSRF.
    $atasoftApiBearer = preg_match(
        '/^Bearer\s+[a-f0-9]{64}$/i',
        trim((string) ($_SERVER['HTTP_AUTHORIZATION'] ?? ''))
    ) === 1;
    if (!$atasoftApiBearer) {
        atasoft_auth_require_csrf($atasoftApiAuth);
    }
    $atasoftApiBody = atasoft_auth_json_body();
    $atasoftApiAirport = atasoft_radar_tools_icao($atasoftApiBody['airport'] ?? '');
    $atasoftApiRunway = strtoupper(trim((string) ($atasoftApiBody['runway'] ?? '')));
    $atasoftApiCallsign = strtoupper(trim((string) ($atasoftApiBody['callsign'] ?? '')));
    $atasoftApiType = strtoupper(trim((string) ($atasoftApiBody['type'] ?? '')));
    $atasoftApiTs = isset($atasoftApiBody['ts']) && is_numeric($atasoftApiBody['ts'])
        ? (int) $atasoftApiBody['ts'] : time();
    if ($atasoftApiAirport === '') {
        atasoft_api_error('INVALID_AIRPORT', 'A four character ICAO airport code is required.', 400);
    }
    if (preg_match('/^\d{1,2}[LCR]?$/', $atasoftApiRunway) !== 1) {
        atasoft_api_error('INVALID_RUNWAY', 'A valid runway designator is required.', 400);
    }
    if (preg_match('/^[A-Z0-9][A-Z0-9 _-]{0,15}$/', $atasoftApiCallsign) !== 1) {
        atasoft_api_error('INVALID_CALLSIGN', 'A callsign of 1 to 16 characters is required.', 400);
    }
    if ($atasoftApiType !== '' && preg_match('/^[A-Za-z0-9-]{1,8}$/', $atasoftApiType) !== 1) {
        atasoft_api_error('INVALID_TYPE', 'The aircraft type must be at most 8 letters or digits.', 400);
    }
    if (abs($atasoftApiTs - time()) > 600) {
        atasoft_api_error('INVALID_TIME', 'The event time must be within the last ten minutes.', 400);
    }
    if (!atasoft_auth_rate_limit('goaround:' . (int) ($atasoftApiAuth['user']['id'] ?? 0), 30, 60)) {
        atasoft_api_error('RATE_LIMITED', 'Too many go-around events. Wait a minute.', 429, ['retry_after' => 60]);
    }
    // A go-around is an observation made by the controller working the field.
    // Without this check any signed-in account could add events for any airport
    // and poison that field's public statistics. The roster has to be fresh.
    // A CTR seat counts only when its published region covers this airport; a
    // CTR at an unrelated centre must not write another field's statistics.
    $atasoftApiRosterAge = atasoft_auth_controllers_age();
    $atasoftApiOwnsAirport = false;
    $atasoftApiAirportGroup = atasoft_auth_airport_group($atasoftApiAirport);
    if ($atasoftApiRosterAge !== null && $atasoftApiRosterAge <= 900) {
        foreach (atasoft_auth_claims_for_user((array) $atasoftApiAuth['user']) as $atasoftApiClaim) {
            $atasoftApiClaimAirport = (string) ($atasoftApiClaim['airport'] ?? '');
            if ($atasoftApiClaimAirport === $atasoftApiAirport) {
                $atasoftApiOwnsAirport = true;
                break;
            }
            if ((string) ($atasoftApiClaim['position'] ?? '') === 'CTR'
                && $atasoftApiAirportGroup !== ''
                && atasoft_auth_airport_group($atasoftApiClaimAirport) === $atasoftApiAirportGroup) {
                $atasoftApiOwnsAirport = true;
                break;
            }
        }
    }
    if (!$atasoftApiOwnsAirport) {
        atasoft_api_error(
            'POSITION_REQUIRED',
            'You do not hold a controlling position at this airport.',
            403
        );
    }
    $atasoftApiRecorded = atasoft_radar_tools_goaround_add([
        'ts' => $atasoftApiTs,
        'airport' => $atasoftApiAirport,
        'runway' => $atasoftApiRunway,
        'callsign' => $atasoftApiCallsign,
        'type' => substr($atasoftApiType, 0, 8),
        'user_id' => (int) ($atasoftApiAuth['user']['id'] ?? 0),
    ]);
    if (!$atasoftApiRecorded) {
        atasoft_api_log('api', 'goaround_store_failed', ['airport' => $atasoftApiAirport]);
        atasoft_api_error('STORAGE_UNAVAILABLE', 'The go-around store is temporarily unavailable.', 503);
    }
    // A write is never cacheable; the auth JSON helper sets no-store.
    atasoft_auth_json(['ok' => true]);
}

if ($atasoftApiRoute === 'sse/acft-data') {
    atasoft_api_serve(static function (): array {
        return [];
    }, '/api/sse/acft-data', true);
}

if ($atasoftApiRoute === 'playground') {
    require __DIR__ . '/playground.php';
    exit;
}

atasoft_api_error('NOT_FOUND', 'No API endpoint matches this path. See /api/docs for the endpoint list.', 404);
