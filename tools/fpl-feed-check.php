<?php
// ATASOFT: is the FPL feed itself failing?
//
//     php tools/fpl-feed-check.php
//
// Answers the exact question "is ws.awdevsoftware.org/fpls giving us a 403?"
// from the machine that runs the site (the only place that matters - a
// request from a home connection can succeed while the hosting server is
// blocked, or the other way round). Prints the status line, the interesting
// response headers (Cloudflare ray, server, content type), the parsed plan
// count, and the tail of error.log so the history is visible too.
//
// Exit code 0 when the feed answers 200 with a JSON list, 1 otherwise.

require_once __DIR__ . '/../inc/upstream.php';

const FPL_FEED_URL = 'https://ws.awdevsoftware.org/fpls';
const FPL_FEED_UA  = 'ATASOFT-ATC24Radar/1.0';

function fpl_feed_check_request(string $url): array
{
    $result = ['status' => 0, 'headers' => [], 'body' => '', 'errno' => 0, 'error' => ''];

    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HEADER         => true,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_CONNECTTIMEOUT => 4,
            CURLOPT_TIMEOUT        => 12,
            CURLOPT_USERAGENT      => FPL_FEED_UA,
            CURLOPT_HTTPHEADER     => ['Accept: application/json'],
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
        ]);
        $raw     = curl_exec($ch);
        $result['status'] = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $result['errno']  = curl_errno($ch);
        $result['error']  = curl_error($ch);
        $headerSize       = (int) curl_getinfo($ch, CURLINFO_HEADER_SIZE);
        curl_close($ch);

        if (is_string($raw)) {
            $headerText = substr($raw, 0, $headerSize);
            $result['body'] = substr($raw, $headerSize);
            foreach (preg_split('/\R/', $headerText) as $line) {
                if (strpos($line, ':') !== false) {
                    [$k, $v] = explode(':', $line, 2);
                    $result['headers'][strtolower(trim($k))] = trim($v);
                }
            }
        }
        return $result;
    }

    // No cURL: the same stream helper the endpoints use.
    $body = atasoft_fetch_upstream($url, 1, 12, 0);
    $result['body']   = is_string($body) ? $body : '';
    $result['status'] = $result['body'] !== '' ? 200 : 0;
    return $result;
}

echo "FPL feed: " . FPL_FEED_URL . "\n";
echo str_repeat('-', 60) . "\n";

$res = fpl_feed_check_request(FPL_FEED_URL);

// A PHP build with no CA bundle configured (typical on Windows, and exactly
// how this project's own upstream helper is written to cope) fails every
// cURL HTTPS handshake with errno 60. That is a LOCAL problem, not the feed -
// retry the way data.php itself does, through PHP's stream wrapper, before
// calling the feed broken.
if ($res['status'] === 0 && atasoft_curl_tls_error($res['errno'])) {
    echo "cURL TLS handshake failed (errno {$res['errno']}) - retrying with PHP's stream wrapper,\n";
    echo "the same fallback data.php uses.\n\n";
    $body = atasoft_fetch_upstream(FPL_FEED_URL, 1, 12, 0);
    if (is_string($body) && $body !== '') {
        $res['body']   = $body;
        $res['status'] = 200;
        $res['errno']  = 0;
        $res['error']  = '';
        $res['via']    = 'stream-fallback';
    }
}

printf("HTTP status : %s\n", $res['status'] ?: 'no response');
if (!empty($res['via'])) {
    printf("Transport   : %s\n", $res['via']);
}
if ($res['status'] === 0) {
    // Distinguish "the feed refused us" from "this PHP cannot do TLS".
    // cURL errno 60 with an empty CA setting is a local configuration gap on
    // the package's own PHP (common on Windows), not an answer from AWDEV.
    printf("curl.cainfo : %s\n", ini_get('curl.cainfo') ?: 'not configured');
    printf("openssl.cafile: %s\n", ini_get('openssl.cafile') ?: 'not configured');
    if ($res['errno'] === 60) {
        echo "\nThis is the LOCAL PHP failing its TLS handshake (no CA bundle configured),\n";
        echo "not a 403 from the feed. On the hosting server PHP normally has a CA\n";
        echo "bundle; run this same command there to test what the site itself sees.\n";
    }
}
if ($res['errno'] !== 0) {
    printf("cURL error  : %d %s\n", $res['errno'], $res['error']);
}
foreach (['server', 'cf-ray', 'cf-cache-status', 'cf-mitigated', 'content-type', 'retry-after', 'x-ratelimit-remaining'] as $key) {
    if (!empty($res['headers'][$key])) {
        printf("%-12s: %s\n", $key, $res['headers'][$key]);
    }
}
printf("Body bytes  : %d\n", strlen($res['body']));
printf("Body start  : %s\n", substr(preg_replace('/\s+/', ' ', $res['body']), 0, 300));

$plans = json_decode($res['body'], true);
$ok = $res['status'] === 200 && is_array($plans);
if (is_array($plans)) {
    printf("Plans parsed: %d\n", count($plans));
} else {
    echo "Plans parsed: FAILED (response is not a JSON plan list)\n";
}

if (!$ok) {
    atasoft_log_error('fpls', 'manual_feed_check_failed', [
        'url'        => FPL_FEED_URL,
        'status'     => $res['status'],
        'curl_errno' => $res['errno'],
        'body'       => substr($res['body'], 0, 400),
    ], 5);
}

echo "\nerror.log (last 15 lines):\n";
echo str_repeat('-', 60) . "\n";
$log = atasoft_error_log_file();
if (!is_file($log)) {
    echo "(not created yet - nothing has failed since it was added)\n";
} else {
    $lines = preg_split('/\R/', trim((string) @file_get_contents($log)));
    foreach (array_slice($lines, -15) as $line) {
        echo $line . "\n";
    }
}

exit($ok ? 0 : 1);
