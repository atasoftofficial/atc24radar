<?php
declare(strict_types=1);

/**
 * Every JSON response of the public API goes through this file so the shape of
 * an error never depends on which endpoint produced it.
 */

function atasoft_api_security_headers(): void
{
    if (headers_sent()) {
        return;
    }
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: no-referrer');
    header('X-Request-Id: ' . atasoft_api_request_id());
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    header('Pragma: no-cache');
}

function atasoft_api_json($data, int $status = 200): void
{
    if (!headers_sent()) {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        atasoft_api_security_headers();
    }
    $encoded = json_encode(
        $data,
        JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE
    );
    $body = is_string($encoded) ? $encoded : '{"error":{"code":"INTERNAL_ERROR","message":"The response could not be encoded."}}';
    // Compress larger JSON responses once, at the edge of the request. This is
    // deliberately applied after encoding so the shared prepared snapshots and
    // their small SSE frames remain untouched. Clients that do not advertise
    // gzip receive the same bytes as before.
    if (!headers_sent()
        && strlen($body) >= 512
        && function_exists('gzencode')
        && str_contains(strtolower((string) ($_SERVER['HTTP_ACCEPT_ENCODING'] ?? '')), 'gzip')) {
        $compressed = @gzencode($body, 5);
        if (is_string($compressed) && $compressed !== '') {
            header('Content-Encoding: gzip');
            header('Vary: Accept-Encoding');
            $body = $compressed;
        }
    }
    echo $body;
    exit;
}

/**
 * @param array<string, mixed> $extra merged into the error object (retry_after,
 *                                    verify_url, ...)
 */
function atasoft_api_error(string $code, string $message, int $status = 400, array $extra = []): void
{
    $error = ['code' => $code, 'message' => $message] + $extra;
    if (isset($error['retry_after'])) {
        $retry = max(1, (int) $error['retry_after']);
        $error['retry_after'] = $retry;
        if (!headers_sent()) {
            header('Retry-After: ' . $retry);
        }
    }
    atasoft_api_json(['error' => $error], $status);
}

/** JSON for a HEAD request: identical headers, no body. */
function atasoft_api_json_head(int $status = 200): void
{
    if (!headers_sent()) {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        atasoft_api_security_headers();
    }
    exit;
}

function atasoft_api_require_method(array $allowed): string
{
    $method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    if (!in_array($method, $allowed, true)) {
        if (!headers_sent()) {
            header('Allow: ' . implode(', ', $allowed));
        }
        atasoft_api_error('INVALID_REQUEST', 'This endpoint accepts ' . implode(' and ', $allowed) . ' only.', 405);
    }
    return $method;
}
