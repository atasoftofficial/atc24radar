<?php
// The beacon is part of the signed-in radar: an anonymous browser has no
// business writing to the server's log. api-guard returns 401 JSON before any
// body is read.
require_once __DIR__ . '/inc/auth/api-guard.php';

// ATASOFT: browser-side error beacon -> error.log.
//
// The server can only log what IT fetches. The 403s a controller actually
// sees in DevTools are usually browser fetches: an airline logo on imgur that
// rate-limited the request, a blocked script, a chart that came back 403 from
// the CDN. Those never reach PHP, so this tiny endpoint accepts one small
// JSON report from src/clientLog.js and appends it to the same error.log.
//
// Guard rails, because it is a public endpoint:
//   * POST only, JSON only, body capped at 2 KB;
//   * Origin/Referer must be this same host (browsers always send one for a
//     cross-origin POST; a mismatch is rejected with 403);
//   * only url/status/kind/page are stored, each truncated;
//   * identical reports are throttled in inc/error-log.php (60 s), and the
//     log itself rotates at 512 KB.
// It returns 204 with no body so a failed beacon never shows up as another
// console error.

require_once __DIR__ . '/inc/error-log.php';

header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('X-Content-Type-Options: nosniff');

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    http_response_code(405);
    exit;
}

// --- same-origin check ---------------------------------------------------
$host = strtolower((string) ($_SERVER['HTTP_HOST'] ?? ''));
$host = preg_replace('/:\d+$/', '', $host);
$origin = (string) ($_SERVER['HTTP_ORIGIN'] ?? '');
if ($origin === '') {
    $origin = (string) ($_SERVER['HTTP_REFERER'] ?? '');
}
$originHost = $origin !== '' ? strtolower((string) parse_url($origin, PHP_URL_HOST)) : '';
// ATASOFT security: a missing Origin/Referer is not "same origin". A browser
// POST always carries one, so a request with neither is refused exactly like a
// foreign one instead of being let through.
if ($originHost === '' || $host === '' || $originHost !== $host) {
    http_response_code(403);
    exit;
}

$raw = file_get_contents('php://input', false, null, 0, 2049);
if (!is_string($raw) || $raw === '') {
    http_response_code(400);
    exit;
}
if (strlen($raw) > 2048) {
    http_response_code(413);
    exit;
}

$data = json_decode($raw, true);
if (!is_array($data)) {
    http_response_code(400);
    exit;
}

$url    = trim((string) ($data['url'] ?? ''));
$kind   = strtolower((string) preg_replace('/[^a-z_]/i', '', (string) ($data['kind'] ?? 'client')));
$page   = (string) ($data['page'] ?? '');
$status = isset($data['status']) ? (int) $data['status'] : 0;

if ($url === '') {
    http_response_code(400);
    exit;
}
// Our own beacon must never be reported as a failed resource.
if (strpos($url, 'client-log.php') !== false) {
    http_response_code(204);
    exit;
}

atasoft_log_error('client', 'resource_error', [
    'kind'   => $kind !== '' ? $kind : 'client',
    'url'    => mb_substr($url, 0, 300),
    'status' => $status,
    'page'   => mb_substr((string) parse_url($page, PHP_URL_PATH), 0, 120),
], 60);

http_response_code(204);
