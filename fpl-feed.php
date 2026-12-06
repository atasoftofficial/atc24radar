<?php
// The relay is only useful to a signed-in radar page. Gate it before the
// method/body checks so an anonymous POST gets a clean 401 JSON response.
require_once __DIR__ . '/inc/auth/api-guard.php';

// ATASOFT ATC24 Radar - flight-plan feed relay, filled in by the BROWSER.
//
// Why this endpoint exists
// -----------------------
// The plan feed lives at https://ws.awdevsoftware.org/fpls. Measured on the
// live deployment: that host answers HTTP 200 with a 2-byte "[]" to EVERY IPv4
// edge, and the radar's own host has no IPv6 route at all (cURL errno 7, then
// the stream fallback, then "[]" again). So the server can never obtain a plan
// list by itself - which is exactly why the deployed radar sat on a stale
// 17-plan copy while a desktop matched 20 of 20 aircraft.
//
// A visitor's browser, on an ordinary connection, gets the real list at once.
// The radar page therefore fetches /fpls itself (CORS is `*` upstream) and
// POSTs it here. data.php uses the stored copy ONLY while its own feed is empty
// or stale (see atasoft_client_plans_should_replace()), so a working feed is
// never overruled by this file.
//
// What is trusted
// ---------------
// Nothing arrives trustworthy, so a plan is kept only when the Roblox player
// who filed it is in the live aircraft snapshot this station already holds
// (cache/acft-data.json) - see atasoft_client_plans_filter(). That means a
// random POST cannot invent a strip for an aircraft that is not flying, and a
// real pilot's plan passes untouched. Writes are same-origin only, capped at
// 600 plans, and throttled to one every 2 seconds.

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
require_once __DIR__ . '/inc/upstream.php';
require_once __DIR__ . '/inc/fpl-match.php';

const CLIENT_FPL_FILE   = __DIR__ . '/cache/fpls-client.json';
const CLIENT_FPL_MAX_AGE = 120;
const CLIENT_FPL_MIN_GAP = 2;      // seconds between accepted writes
const CLIENT_FPL_MAX_BODY = 524288; // 512 KiB
const CLIENT_FPL_MAX_PLANS = 600;
const ACFT_CACHE_FILE   = __DIR__ . '/cache/acft-data.json';

function fpl_feed_fail(int $status, string $message): void
{
    http_response_code($status);
    echo json_encode(['ok' => false, 'error' => $message]);
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    fpl_feed_fail(405, 'POST only');
}

// Same-origin only: the radar page that posts this lives on this host, and it
// always sends an Origin. A request with neither Origin nor Referer is refused
// like a foreign one - "no header" is not proof of same-origin.
$origin = (string) ($_SERVER['HTTP_ORIGIN'] ?? '');
$referer = (string) ($_SERVER['HTTP_REFERER'] ?? '');
// HTTP_HOST carries the port ("example.com:443", "127.0.0.1:8137") while
// parse_url() strips it, so both sides have to be reduced the same way.
$selfHost = strtolower((string) parse_url('http://' . (string) ($_SERVER['HTTP_HOST'] ?? ''), PHP_URL_HOST));
$sourceUrl = $origin !== '' ? $origin : $referer;
if ($sourceUrl === '' || $selfHost === '') {
    fpl_feed_fail(403, 'cross-origin');
}
$sourceHost = strtolower((string) parse_url($sourceUrl, PHP_URL_HOST));
if ($sourceHost === '' || $sourceHost !== $selfHost) {
    fpl_feed_fail(403, 'cross-origin');
}

$length = (int) ($_SERVER['CONTENT_LENGTH'] ?? 0);
if ($length > CLIENT_FPL_MAX_BODY) {
    fpl_feed_fail(413, 'payload too large');
}

$raw = file_get_contents('php://input', false, null, 0, CLIENT_FPL_MAX_BODY + 1);
if (!is_string($raw) || $raw === '' || strlen($raw) > CLIENT_FPL_MAX_BODY) {
    fpl_feed_fail(400, 'empty body');
}

$payload = json_decode($raw, true);
if (!is_array($payload) || !isset($payload['plans']) || !is_array($payload['plans'])) {
    fpl_feed_fail(400, 'expected {"plans": [...]}');
}

// Throttle: a page reload storm must not turn into a write storm. The answer
// still says ok, so the page simply keeps polling.
$dir = dirname(CLIENT_FPL_FILE);
if (!is_dir($dir)) {
    @mkdir($dir, 0755, true);
}
if (is_file(CLIENT_FPL_FILE) && (time() - (int) filemtime(CLIENT_FPL_FILE)) < CLIENT_FPL_MIN_GAP) {
    echo json_encode(['ok' => true, 'stored' => false, 'reason' => 'rate']);
    exit;
}

// Cross-check against the aircraft snapshot the radar already fetched. No
// snapshot is not a failure of the POST - it just cannot be verified yet.
$live = [];
if (is_readable(ACFT_CACHE_FILE)) {
    $decoded = json_decode((string) @file_get_contents(ACFT_CACHE_FILE), true);
    if (is_array($decoded)) {
        $live = $decoded;
    }
}

if (!$live) {
    echo json_encode(['ok' => true, 'stored' => false, 'reason' => 'no-aircraft-snapshot']);
    exit;
}

$plans = atasoft_client_plans_filter($payload['plans'], $live, CLIENT_FPL_MAX_PLANS);
if (!$plans) {
    echo json_encode(['ok' => true, 'stored' => false, 'reason' => 'nothing-verified']);
    exit;
}

$body = json_encode([
    'receivedAt' => time(),
    'plans'      => $plans,
], JSON_UNESCAPED_SLASHES);

$lock = @fopen(CLIENT_FPL_FILE . '.lock', 'c');
if ($lock && flock($lock, LOCK_EX)) {
    @file_put_contents(CLIENT_FPL_FILE, $body, LOCK_EX);
    flock($lock, LOCK_UN);
    @fclose($lock);
} else {
    if ($lock) {
        @fclose($lock);
    }
    fpl_feed_fail(503, 'could not store');
}

// The reason this file was needed at all, so ?status=1 can explain it later.
atasoft_log_error('fpls', 'browser_feed_stored', [
    'url'      => 'https://ws.awdevsoftware.org/fpls',
    'offered'  => count($payload['plans']),
    'accepted' => count($plans),
], 300);

echo json_encode(['ok' => true, 'stored' => true, 'accepted' => count($plans)]);
