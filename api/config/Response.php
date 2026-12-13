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

/**
 * True when the client already holds this exact representation. The caller
 * may answer 304 before it builds or encodes the payload, which is the whole
 * point of the version token: an unchanged snapshot costs one stat, not a
 * rebuild.
 */
function atasoft_api_not_modified(string $etag, int $lastModified = 0): bool
{
    $header = trim((string) ($_SERVER['HTTP_IF_NONE_MATCH'] ?? ''));
    if ($header !== '' && $etag !== '') {
        foreach (explode(',', $header) as $candidate) {
            $candidate = trim($candidate);
            if ($candidate === '*' || $candidate === $etag || $candidate === 'W/' . $etag) {
                return true;
            }
        }
        return false;
    }
    // A client that only kept Last-Modified still gets a 304 when the content
    // has not changed since its copy.
    $since = trim((string) ($_SERVER['HTTP_IF_MODIFIED_SINCE'] ?? ''));
    if ($since !== '' && $lastModified > 0) {
        $time = strtotime($since);
        if ($time !== false && $lastModified <= $time) {
            return true;
        }
    }
    return false;
}

/** A 304 with the same validators the 200 would carry, and no body. */
function atasoft_api_not_modified_response(string $etag, int $lastModified = 0): void
{
    if (!headers_sent()) {
        http_response_code(304);
        header('ETag: ' . $etag);
        if ($lastModified > 0) {
            header('Last-Modified: ' . gmdate('D, d M Y H:i:s', $lastModified) . ' GMT');
        }
        header('Cache-Control: private, no-cache, must-revalidate, max-age=0');
        header('Vary: Origin, Accept-Encoding');
        header('X-Content-Type-Options: nosniff');
        header('Referrer-Policy: no-referrer');
        header('X-Request-Id: ' . atasoft_api_request_id());
    }
    exit;
}

function atasoft_api_json($data, int $status = 200, string $etag = '', int $lastModified = 0): void
{
    $encoded = json_encode(
        $data,
        JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE
    );
    $body = is_string($encoded) ? $encoded : '{"error":{"code":"INTERNAL_ERROR","message":"The response could not be encoded."}}';
    $cacheable = $status === 200;
    if ($cacheable && $etag === '') {
        // No version token was supplied (health, for example): the body hash is
        // still a strong validator, so a repeated identical answer is a 304.
        $etag = '"' . hash('sha256', $body) . '"';
    }
    if (!headers_sent()) {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        atasoft_api_security_headers();
        if ($cacheable) {
            // no-store forbade every client from keeping the body, so a
            // conditional request could never be made. no-cache keeps the
            // body but requires revalidation on every use. `private` keeps a
            // shared proxy/CDN from storing an authenticated response.
            header('Cache-Control: private, no-cache, must-revalidate, max-age=0');
            header('Vary: Origin, Accept-Encoding');
            header('ETag: ' . $etag);
            if ($lastModified > 0) {
                header('Last-Modified: ' . gmdate('D, d M Y H:i:s', $lastModified) . ' GMT');
            }
            if (atasoft_api_not_modified($etag, $lastModified)) {
                http_response_code(304);
                exit;
            }
        }
    }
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
            // Keep the CORS origin in Vary; replacing it would let a shared
            // cache serve one origin's body to another.
            header('Vary: Origin, Accept-Encoding');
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
function atasoft_api_json_head(int $status = 200, string $etag = '', int $lastModified = 0): void
{
    if (!headers_sent()) {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        atasoft_api_security_headers();
        if ($status === 200 && $etag !== '') {
            header('Cache-Control: no-cache, must-revalidate, max-age=0');
            header('ETag: ' . $etag);
            if ($lastModified > 0) {
                header('Last-Modified: ' . gmdate('D, d M Y H:i:s', $lastModified) . ' GMT');
            }
            if (atasoft_api_not_modified($etag, $lastModified)) {
                http_response_code(304);
                exit;
            }
        }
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
