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
<title>ATC24Radar API · ATASOFT</title>
<?php atasoft_public_meta('/api', 'ATC24 Radar API - Live aircraft, ATC, ATIS and flight plans', 'The public ATC24 Radar API: live aircraft, active ATC positions, ATIS reports and flight plans for approved domains, with JSON endpoints and one SSE stream.'); ?>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap" rel="stylesheet"><link rel="stylesheet" href="/api/assets/dashboard.css"><link rel="stylesheet" href="/public/style-api.css?v=<?= rawurlencode(ATASOFT_VERSION) ?>">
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
        $snapshot = atasoft_api_raw_snapshot('fpls');
        if ($snapshot['data'] === null) {
            throw new AtasoftApiUpstreamException('flight plans unavailable');
        }
        return array_values(array_filter($snapshot['data'], 'is_array'));
    }, '/api/fpls', false, static fn (): array => atasoft_api_dataset_version('fpls', atasoft_api_dataset_files('fpls')));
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
        $snapshot = atasoft_api_raw_snapshot('fpls');
        if ($snapshot['data'] === null) {
            throw new AtasoftApiUpstreamException('flight plans unavailable');
        }
        $field = $atasoftApiKind === 'dep' ? 'departing' : 'arriving';
        $plans = [];
        foreach ($snapshot['data'] as $plan) {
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
            atasoft_api_dataset_files('fpls')
        ));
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
