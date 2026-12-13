<?php
// ATASOFT: shared upstream-fetch helper used by data.php and atis.php.
//
// This does NOT change which URL is called, how often it's called, or any
// rate limit - it only makes a single already-scheduled fetch (the one that
// happens when a cache file goes stale, per the existing 3s/6s cadence)
// more resilient to a transient failure. 24data's own docs call out that
// GET /atis can return HTTP 503 if their Discord bot has just restarted;
// this gives that (and any other transient 502/503/429/network blip) one
// short, bounded retry - a minimal "anti-503 queue" - before falling back
// to whatever this endpoint's own caller does (normally: keep serving the
// last known-good cached copy instead of erroring out).
//
// require_once'd, not copy-pasted, so both endpoints share one fix.
//
// ATASOFT: every failed fetch now writes a line to error.log (see
// inc/error-log.php) - status, cURL errno, URL and a response-body snippet.
// Without it a 403 from the FPL feed was invisible: data.php kept serving its
// stale cache and the radar just showed "No FLP".
require_once __DIR__ . '/error-log.php';

function atasoft_last_http_status(array $headers): ?int {
    foreach ($headers as $header) {
        if (preg_match('#^HTTP/\S+\s+(\d{3})#', $header, $m)) {
            return (int) $m[1];
        }
    }
    return null;
}

/**
 * ATASOFT: the "when did we last TRY" clock, kept separately from the cache
 * file's own mtime.
 *
 * Why this is needed: a cache file only gets a new mtime when a payload is
 * WRITTEN. /fpls answers this host with a bare `[]`, the plausibility guard
 * correctly refuses to store it - and so no write ever happened, the file
 * stayed permanently stale, and EVERY browser poll (the radar polls every
 * 500 ms) fired its own upstream fetch: 3 s timeout, then a retry, then an
 * address-family retry, i.e. up to ~13 s per request. That is what made the
 * site crawl and pushed the origin into 502/524 while every PHP worker sat
 * waiting on ws.awdevsoftware.org.
 *
 * Recording the attempt itself decouples the two questions: "how old is the
 * data we serve" (mtime) and "how often do we spend time asking" (this file).
 */
function atasoft_cache_attempt_age(string $cacheFile): ?int {
    $marker = $cacheFile . '.attempt';
    if (!is_file($marker)) {
        return null;
    }
    clearstatcache(true, $marker);
    return time() - (int) @filemtime($marker);
}

/**
 * Call immediately BEFORE an upstream fetch, never after it.
 * The timestamp is written into the marker as well as its mtime: two writes in
 * the same second have the same mtime, and "did the last attempt fail" must not
 * depend on that tie.
 */
function atasoft_cache_mark_attempt(string $cacheFile): void {
    @file_put_contents($cacheFile . '.attempt', (string) time());
}

/**
 * ATASOFT: did the last attempt FAIL (nothing written since) within $seconds?
 *
 * Used for the live 24data feed, which has no minimum attempt gap - it is
 * supposed to refresh once a second. When that feed is down, though, every
 * poll used to start its own doomed fetch (3 s timeout each), which is how a
 * short upstream hiccup became a site-wide 502. A failure is now remembered
 * for a few seconds, and the copy already on disk is served in the meantime.
 */
function atasoft_cache_failed_recently(string $cacheFile, int $seconds): bool {
    $marker = $cacheFile . '.attempt';
    if (!is_file($marker)) {
        return false;
    }
    $raw = trim((string) @file_get_contents($marker));
    if (!preg_match('/^\d{9,}$/', $raw)) {
        return false;
    }
    clearstatcache(true, $cacheFile);
    $markerTime = (int) $raw;
    $cacheTime  = is_file($cacheFile) ? (int) @filemtime($cacheFile) : 0;
    return $markerTime >= $cacheTime && (time() - $markerTime) < $seconds;
}

/**
 * ATASOFT: can the response be handed to the client before the refresh work
 * starts? True on PHP-FPM and LiteSpeed (cPanel's usual SAPI), false on plain
 * mod_php. Callers use it to decide whether an upstream fetch may be moved
 * after the response instead of in front of it.
 */
function atasoft_can_defer_refresh(): bool {
    return function_exists('fastcgi_finish_request') || function_exists('litespeed_finish_request');
}

/**
 * ATASOFT: flushes everything already echoed and returns the request to the
 * client, so the caller's remaining work (cache refreshes) is invisible to the
 * browser. Returns false when the SAPI cannot do that - the caller then knows
 * the "refresh" would still be part of the response.
 */
function atasoft_finish_response(): bool {
    if (!atasoft_can_defer_refresh()) {
        return false;
    }
    ignore_user_abort(true);
    while (ob_get_level() > 0) {
        @ob_end_flush();
    }
    @flush();
    if (function_exists('fastcgi_finish_request')) {
        fastcgi_finish_request();
        return true;
    }
    // The live host reports php_sapi=litespeed, where the FastCGI function
    // does not exist. Its LSAPI equivalent flushes the response just the same,
    // so the replay write and retention pass are not charged to the browser.
    if (function_exists('litespeed_finish_request')) {
        litespeed_finish_request();
        return true;
    }
    return false;
}

function atasoft_fetch_upstream(string $url, int $attempts = 2, int $timeoutPerAttempt = 4, int $retryDelayMs = 350, ?string $ipFamily = null) {
    $httpOptions = [
        'method'        => 'GET',
        'timeout'       => $timeoutPerAttempt,
        'header'        => "User-Agent: ATASOFT-ATC24Radar/1.0\r\n",
        // So a 503/429/etc response body + status line is still
        // readable instead of file_get_contents just returning false.
        'ignore_errors' => true,
    ];
    $contextOptions = ['http' => $httpOptions];

    // ATASOFT: the stream wrapper has no CURLOPT_IPRESOLVE, so an address
    // family is pinned by binding the local end instead. Only used by the
    // address-family retry in atasoft_get_cached_curl(), where the first
    // family answered an empty list and the other one is worth a try.
    if ($ipFamily === 'v6') {
        $contextOptions['socket'] = ['bindto' => '[::]:0'];
    } elseif ($ipFamily === 'v4') {
        $contextOptions['socket'] = ['bindto' => '0.0.0.0:0'];
    }

    $ctx = stream_context_create($contextOptions);

    $lastBody = false;
    $lastStatus = null;
    $lastHeaders = [];
    for ($attempt = 1; $attempt <= $attempts; $attempt++) {
        $body = @file_get_contents($url, false, $ctx);
        $status = atasoft_last_http_status($http_response_header ?? []);

        if ($body !== false && $status !== null && $status >= 200 && $status < 300) {
            return $body;
        }

        $lastBody = $body;
        $lastStatus = $status;
        $lastHeaders = [];
        foreach (($http_response_header ?? []) as $line) {
            $colon = strpos($line, ':');
            if ($colon === false) {
                continue;
            }
            $name = strtolower(trim(substr($line, 0, $colon)));
            if (in_array($name, ['server', 'cf-ray', 'cf-mitigated', 'content-type', 'retry-after'], true)) {
                $lastHeaders[$name] = trim(substr($line, $colon + 1));
            }
        }

        // Only worth retrying for exactly the transient cases (bot/service
        // briefly offline, upstream rate-limited, or a network hiccup with
        // no status at all). A real 4xx won't fix itself within a second.
        $retriable = $status === null || $status === 503 || $status === 502 || $status === 429;
        if (!$retriable || $attempt === $attempts) {
            break;
        }
        usleep($retryDelayMs * 1000);
    }

    // Every attempt failed - let the caller fall back to its own cache, but
    // leave the reason in error.log.
    atasoft_log_error('upstream', 'fetch_failed', [
        'url'      => $url,
        'status'   => $lastStatus,
        'attempts' => $attempts,
        'headers'  => $lastHeaders,
        'body'     => is_string($lastBody) ? substr($lastBody, 0, 400) : '',
    ], 20);

    return false;
}

/**
 * ATASOFT: the TLS/certificate family of cURL error numbers - i.e. cURL
 * could not complete a handshake. This is exactly the class of failure where
 * PHP's own stream wrapper can still work, because it may use a different
 * root store (php.ini's openssl.cafile / the system store) than libcurl
 * (curl.cainfo). See atasoft_fetch_curl().
 */
function atasoft_curl_tls_error(int $errno): bool {
    return in_array($errno, [
        35, // CURLE_SSL_CONNECT_ERROR
        51, // CURLE_PEER_FAILED_VERIFICATION
        58, // CURLE_SSL_CERTPROBLEM
        60, // CURLE_SSL_CACERT
        77, // CURLE_SSL_CACERT_BADFILE
        83, // CURLE_SSL_ISSUER_ERROR
    ], true);
}

/**
 * Standard cURL GET helper with fallback to stream context.
 */
/**
 * 'v4' / 'v6' -> the CURLOPT_IPRESOLVE value, or null for "let cURL decide".
 * Used by the address-family retry in atasoft_get_cached_curl().
 */
function atasoft_curl_ipresolve(?string $ipFamily): ?int {
    if ($ipFamily === 'v4' && defined('CURL_IPRESOLVE_V4')) {
        return CURL_IPRESOLVE_V4;
    }
    if ($ipFamily === 'v6' && defined('CURL_IPRESOLVE_V6')) {
        return CURL_IPRESOLVE_V6;
    }
    return null;
}

/**
 * The OPPOSITE address family of an address cURL actually connected to:
 * "104.21.81.147" -> "v6", "2606:4700::1" -> "v4", unknown -> null.
 *
 * MEASURED ON THE LIVE FEED: ws.awdevsoftware.org answers /fpls (and /dep,
 * /arr) with HTTP 200 and a 2-byte "[]" to IPv4 clients while the SAME
 * request over IPv6 returns the real list at the same second - reproduced by
 * pinning each family against both of the zone's IPv4s and both of its
 * IPv6s. So "nothing filed" and "upstream is broken" can both be wrong; the
 * answer depends on which family the host dialled, and a shared host almost
 * always dials IPv4.
 */
function atasoft_other_ip_family(?string $ip): ?string {
    $ip = trim((string) $ip);
    if ($ip === '') {
        return null;
    }
    return strpos($ip, ':') !== false ? 'v4' : 'v6';
}

/**
 * Standard cURL GET helper with fallback to stream context.
 *
 * $ipFamily pins the address family for this attempt ('v4' / 'v6', null =
 * system default); $usedIp receives the address cURL actually talked to, so
 * the caller knows which family to retry with.
 */
function atasoft_fetch_curl(string $url, int $timeoutSec = 4, ?string $ipFamily = null, ?string &$usedIp = null): ?string {
    if (function_exists('curl_init')) {
        // ATASOFT: the few response headers that identify WHO answered - a
        // Cloudflare block (cf-ray / cf-mitigated) looks different from an
        // AWDEV rate limit (retry-after) or a plain nginx 403 (server). They
        // go into error.log with the failure so the cause is readable.
        $responseHeaders = [];
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => true,
            // ATASOFT: the connect phase gets most of the budget, because on a
            // shared host the DNS lookup + TCP + TLS handshake is what actually
            // runs long (log: CURLOPT_TIMEOUT hit with errno 28 while the same
            // URL answers in ~0.25 s from a normal connection). Still capped
            // below the total timeout so the transfer keeps some of it.
            CURLOPT_CONNECTTIMEOUT => max(2, min(3, $timeoutSec - 1)),
            CURLOPT_TIMEOUT        => $timeoutSec,
            CURLOPT_USERAGENT      => 'ATASOFT-ATC24Radar/1.0',
            // AWDEV sits behind Cloudflare. A bare request with no Accept
            // header is the shape bot protection challenges - and a challenge
            // does not answer 403 quickly, it holds the connection open, which
            // is exactly the errno 28 (timeout) seen in error.log while the
            // same URL returns 200 instantly from elsewhere. Asking for JSON
            // explicitly keeps the request an ordinary API call.
            CURLOPT_HTTPHEADER     => [
                'Accept: application/json, text/plain, */*',
                'Accept-Language: en-US,en;q=0.9',
                'Cache-Control: no-cache',
            ],
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_HEADERFUNCTION => function ($ch, $line) use (&$responseHeaders) {
                $colon = strpos($line, ':');
                if ($colon !== false) {
                    $name = strtolower(trim(substr($line, 0, $colon)));
                    if (in_array($name, ['server', 'cf-ray', 'cf-mitigated', 'content-type', 'retry-after'], true)) {
                        $responseHeaders[$name] = trim(substr($line, $colon + 1));
                    }
                }
                return strlen($line);
            },
        ]);
        $ipResolve = atasoft_curl_ipresolve($ipFamily);
        if ($ipResolve !== null) {
            curl_setopt($ch, CURLOPT_IPRESOLVE, $ipResolve);
        }
        $response = curl_exec($ch);
        $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $curlErrno = curl_errno($ch);
        // Reported to the caller so it knows which address family answered
        // (by-ref out-parameter - it is null on entry, so it must be assigned
        // unconditionally, not only when it already had a value).
        $usedIp = (string) curl_getinfo($ch, CURLINFO_PRIMARY_IP);
        curl_close($ch);

        if ($response !== false && $httpCode >= 200 && $httpCode < 300) {
            return $response;
        }

        // ATASOFT: one bounded retry for the transport-level failures (DNS,
        // connect, TLS handshake, timeout). The feed answers such a request
        // normally a second later, and the caller is already holding the cache
        // lock - so this costs one extra attempt, not a second request per
        // poll. A real HTTP error status is NOT retried (it will not heal in
        // a second, and upstream rate limits are explicit about that).
        if ($response === false && !atasoft_curl_tls_error($curlErrno)) {
            $retry = curl_init($url);
            curl_setopt_array($retry, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_FOLLOWLOCATION => true,
                CURLOPT_CONNECTTIMEOUT => 2,
                CURLOPT_TIMEOUT        => max(2, min(3, $timeoutSec)),
                CURLOPT_USERAGENT      => 'Mozilla/5.0 (compatible; ATASOFT-ATC24Radar/1.0)',
                CURLOPT_HTTPHEADER     => [
                    'Accept: application/json, text/plain, */*',
                    'Accept-Language: en-US,en;q=0.9',
                    'Connection: close',
                ],
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_SSL_VERIFYHOST => 2,
            ]);
            if ($ipResolve !== null) {
                curl_setopt($retry, CURLOPT_IPRESOLVE, $ipResolve);
            }
            $retryResponse = curl_exec($retry);
            $retryCode = curl_getinfo($retry, CURLINFO_HTTP_CODE);
            $retryErrno = curl_errno($retry);
            curl_close($retry);

            if ($retryResponse !== false && $retryCode >= 200 && $retryCode < 300) {
                atasoft_log_error('upstream', 'retry_succeeded', [
                    'url'        => $url,
                    'first_errno' => $curlErrno,
                ], 60);
                return $retryResponse;
            }
            $responseHeaders['retry_errno'] = $retryErrno;
            $responseHeaders['retry_status'] = $retryCode;
        }

        // ATASOFT: cURL can be compiled in and still be unusable for HTTPS.
        // The classic case is a PHP with no CA bundle configured
        // (curl.cainfo / openssl.cafile empty, exactly how the Windows PHP
        // build ships), where every request dies with "unable to get local
        // issuer certificate" during the handshake -- before anything is
        // even sent. Returning null there made every caller keep serving its
        // old cache forever, so the flight-plan feed (/fpls) and the
        // controllers feed just froze at whatever was cached last: flight
        // plans showed as N/A even though AWDEV had them. The stream helper
        // (which /acft-data already uses, and which works in that very
        // environment) is tried instead, with certificate verification still
        // on - the only difference is which TLS root store PHP uses.
        //
        // Only for that handshake-failure family: a real HTTP error status,
        // or a plain timeout, still just returns null so the caller keeps
        // serving its own cache and upstream is not hit twice for nothing.
        if (atasoft_curl_tls_error($curlErrno)) {
            // Logged at most every 10 minutes: on a host with no CA bundle
            // this handshake fails on every refresh, while the fallback below
            // succeeds and the feed works. The failure only becomes a real
            // problem when the fallback FAILS too (atasoft_fetch_upstream
            // logs that), so a repeating info line is not worth a log entry
            // per poll.
            atasoft_log_error('upstream', 'tls_fallback', [
                'url'        => $url,
                'curl_errno' => $curlErrno,
                'ca_bundle'  => ini_get('curl.cainfo') ?: ini_get('openssl.cafile') ?: 'not configured',
            ], 600);
            $body = atasoft_fetch_upstream($url, 1, $timeoutSec, 0, $ipFamily);
            return $body !== false ? $body : null;
        }

        // A real HTTP error (403/429/5xx) or a transport timeout: this is the
        // entry that answers "is the FPL site refusing us?" - status plus the
        // first 400 characters of whatever it sent back (Cloudflare's HTML
        // block page, a JSON error, ...).
        atasoft_log_error('upstream', $curlErrno !== 0 ? 'curl_transport_error' : 'curl_http_error', [
            'url'        => $url,
            'status'     => $httpCode,
            'curl_errno' => $curlErrno,
            'headers'    => $responseHeaders,
            'body'       => is_string($response) ? substr($response, 0, 400) : '',
        ], 20);
        return null;
    }

    // Fallback if curl extension is not available
    $body = atasoft_fetch_upstream($url, 1, $timeoutSec, 0);
    return $body !== false ? $body : null;
}

/**
 * Reads cached file if fresh; if stale, fetches upstream via cURL with file-lock.
 * Falls back to old cache on failure so main system never fails with 500/502.
 */
/**
 * ATASOFT: optional $accept guard, called as $accept($freshDecoded, $previousDecoded, $previousAgeSeconds).
 * Returns false when a technically-valid payload must NOT replace the copy on
 * disk (the /fpls feed answers HTTP 200 with a bare [] now and then - see
 * atasoft_fpl_list_plausible()). The stale copy is then kept and the reason
 * written to error.log as 'payload_rejected'.
 */
function atasoft_get_cached_curl(string $cacheFile, string $upstreamUrl, int $maxAge, int $timeoutSec = 4, ?callable $accept = null, int $minAttemptGap = 15, bool $allowFetch = true): ?string {
    $dir = dirname($cacheFile);
    if (!is_dir($dir)) {
        @mkdir($dir, 0755, true);
    }

    $isStale = !file_exists($cacheFile) || (time() - filemtime($cacheFile)) >= $maxAge;
    if (!$isStale) {
        return file_get_contents($cacheFile);
    }

    // ATASOFT: serving stale is cheap, asking upstream is not. Never let a
    // request pay for a fetch it was not asked to do, and never ask more often
    // than $minAttemptGap seconds - a payload the guard rejects on purpose
    // (a bare `[]` from /fpls) must not turn into one fetch per poll.
    if (!$allowFetch) {
        return file_exists($cacheFile) ? file_get_contents($cacheFile) : null;
    }
    $attemptAge = atasoft_cache_attempt_age($cacheFile);
    if ($attemptAge !== null && $attemptAge < $minAttemptGap) {
        return file_exists($cacheFile) ? file_get_contents($cacheFile) : null;
    }
    atasoft_cache_mark_attempt($cacheFile);

    // ATASOFT: never queue a browser poll behind another poll's upstream
    // fetch. When a copy already exists it is served immediately and the
    // request that holds the lock refreshes it; only a COLD cache (no file at
    // all - nothing to serve) waits for the lock. This is the same rule
    // data.php already uses for /acft-data, and it is what makes a longer
    // per-fetch timeout safe: the radar's own response time no longer depends
    // on how slow the /fpls host happens to be this second.
    $lockMode = file_exists($cacheFile) ? (LOCK_EX | LOCK_NB) : LOCK_EX;

    $lockHandle = @fopen($cacheFile . '.lock', 'c');
    if ($lockHandle && flock($lockHandle, $lockMode)) {
        clearstatcache(true, $cacheFile);
        $isStale = !file_exists($cacheFile) || (time() - filemtime($cacheFile)) >= $maxAge;
        if ($isStale) {
            // The copy on disk as it is RIGHT NOW: the guard needs it, and so
            // does the "is this empty list believable?" rule below.
            $previous = null;
            $previousAge = null;
            if (file_exists($cacheFile)) {
                $previous = json_decode((string) @file_get_contents($cacheFile), true);
                $previousAge = time() - (int) filemtime($cacheFile);
            }

            // ATASOFT: which ADDRESS FAMILY answered decides whether /fpls is
            // empty. Measured against the live feed: IPv4 gets HTTP 200 with a
            // 2-byte "[]", IPv6 gets the real plan list at the same second
            // (both Cloudflare IPv4s, both IPv6s, repeatedly). A shared host
            // dials IPv4 by default - which is why the deployed site sat on a
            // 30-minute-old plan list and matched 6 of 20 aircraft while the
            // same code on a desktop matched 20 of 20.
            $usedIp = null;
            $fresh = atasoft_fetch_curl($upstreamUrl, $timeoutSec, null, $usedIp);
            $test = ($fresh !== null && $fresh !== '') ? json_decode($fresh, true) : null;

            // Is this JSON believable enough to replace the cached copy?
            // Endpoints with their own guard (/fpls) answer that themselves;
            // /dep and /arr have no guard because [] is a legitimate answer
            // when nothing is scheduled - so an empty list only counts as
            // suspect while a non-empty copy is still warm (and then only for
            // two minutes, so a genuinely quiet board still empties out).
            $believable = static function ($decoded) use ($accept, $previous, $previousAge): bool {
                if (!is_array($decoded)) {
                    return false;
                }
                if ($accept !== null) {
                    return $accept($decoded, $previous, $previousAge) !== false;
                }
                return !(count($decoded) === 0
                    && is_array($previous) && count($previous) > 0
                    && $previousAge !== null && $previousAge < 120);
            };

            // The first answer is not usable - ask the same URL over the OTHER
            // address family before giving up on it. One extra request, only
            // in the case that used to freeze the feed.
            if ($test !== null && !$believable($test)) {
                // Which family to try: the opposite of the one that answered,
                // or - when the answer came from the stream-wrapper fallback,
                // which does not report its peer address - IPv6, the family
                // that carried the real list in every field measurement.
                $otherFamily = atasoft_other_ip_family($usedIp);
                if ($otherFamily === null) {
                    $otherFamily = 'v6';
                }
                $retryIp = null;
                $retryBody = null;
                $retryTest = null;

                // ATASOFT: the family retry is a DIAGONSTIC probe, not a
                // refresh strategy - and on this host IPv6 has no route at
                // all, so it fails every time while still costing a full
                // connect + timeout. Once every 10 minutes is plenty to
                // notice the day that changes; every poll is what used to
                // double the cost of an already failing fetch.
                $familyMarker = $cacheFile . '.family';
                $familyAge = is_file($familyMarker) ? time() - (int) @filemtime($familyMarker) : null;
                $familyDue = $familyAge === null || $familyAge >= 600;
                if ($familyDue) {
                    @touch($familyMarker);
                } else {
                    $otherFamily = null;
                }
                if ($otherFamily !== null) {
                    $retryBody = atasoft_fetch_curl($upstreamUrl, $timeoutSec, $otherFamily, $retryIp);
                    $retryTest = ($retryBody !== null && $retryBody !== '')
                        ? json_decode($retryBody, true)
                        : null;
                }
                if ($retryTest !== null && $believable($retryTest)) {
                    atasoft_log_error('upstream', 'ip_family_retry', [
                        'url'          => $upstreamUrl,
                        'first_ip'     => $usedIp,
                        'retry_family' => $otherFamily,
                        'retry_ip'     => $retryIp,
                        'first_count'  => count($test),
                        'retry_count'  => count($retryTest),
                    ], 120);
                    $fresh = $retryBody;
                    $test = $retryTest;
                    $usedIp = $retryIp;
                } elseif ($familyDue) {
                    atasoft_log_error('upstream', 'ip_family_retry_failed', [
                        'url'          => $upstreamUrl,
                        'first_ip'     => $usedIp,
                        'retry_family' => $otherFamily,
                        'retry_ip'     => $retryIp,
                        'first_count'  => count($test),
                        'retry_count'  => is_array($retryTest) ? count($retryTest) : null,
                    ], 120);
                }
            }

            if ($fresh !== null && $fresh !== '') {
                if ($test === null) {
                    atasoft_log_error('upstream', 'invalid_json', [
                        'url'  => $upstreamUrl,
                        'body' => substr($fresh, 0, 400),
                    ], 60);
                } elseif (!$believable($test)) {
                    // Valid JSON, but not believable (the /fpls [] case): keep
                    // serving the copy we already have instead of wiping every
                    // flight plan with it.
                    atasoft_log_error('upstream', 'payload_rejected', [
                        'url'         => $upstreamUrl,
                        'new_count'   => count($test),
                        'cache_count' => is_array($previous) ? count($previous) : null,
                        'cache_age_s' => $previousAge,
                        'served_ip'   => $usedIp,
                    ], 60);
                } else {
                    file_put_contents($cacheFile, $fresh, LOCK_EX);
                }
            } else {
                // The fetch itself failed (already logged with status/errno).
                // Record what the site will actually serve instead, so "stale
                // data" is visible rather than silent.
                atasoft_log_error('upstream', 'stale_cache_served', [
                    'url'         => $upstreamUrl,
                    'cache_age_s' => file_exists($cacheFile) ? (time() - (int) filemtime($cacheFile)) : null,
                ], 60);
            }
        }
        flock($lockHandle, LOCK_UN);
        fclose($lockHandle);
    }

    return file_exists($cacheFile) ? file_get_contents($cacheFile) : null;
}

/**
 * SSE emergency confirmation helper (/sse/acft-data).
 * Connects via cURL with a very short timeout (CURLOPT_TIMEOUT_MS = 800 / CURLOPT_TIMEOUT = 1s),
 * immediately aborts on the first "data: {...}" line, parses isEmergencyOccuring,
 * and updates cache/emergency.json.
 * If timeout occurs or upstream is down, quietly ignores and returns cached data.
 */
// ATASOFT: reads only the first `data: {...}` line of an SSE stream using
// PHP's stream wrapper. Same job as the cURL write-callback below, for
// environments where cURL cannot do HTTPS at all (no CA bundle configured -
// see the note in atasoft_fetch_curl). Returns a callsign => bool map, or
// null if no parseable event arrived before the timeout.
function atasoft_fetch_sse_flags_stream(string $sseUrl, int $timeoutMs): ?array {
    $ctx = stream_context_create([
        'http' => [
            'method'        => 'GET',
            'timeout'       => max(1, (int) ceil($timeoutMs / 1000)),
            'header'        => "User-Agent: ATASOFT-ATC24Radar/1.0\r\nAccept: text/event-stream\r\n",
            'ignore_errors' => true,
        ],
    ]);

    $fp = @fopen($sseUrl, 'r', false, $ctx);
    if (!$fp) {
        return null;
    }

    $buffer = '';
    $flags = null;
    while (($line = fgets($fp)) !== false) {
        $buffer .= $line;
        if (preg_match('/(?:^|\n)data:\s*(\{.+?\})(?:\r?\n|$)/s', $buffer, $m)) {
            $json = json_decode($m[1], true);
            if (is_array($json)) {
                $flags = [];
                foreach ($json as $cs => $ac) {
                    $flags[$cs] = !empty($ac['isEmergencyOccuring']);
                }
            }
            break; // first event is the whole snapshot - stop reading
        }
        if (strpos($line, '\n') === false) {
            break; // partial line, stream stalled
        }
    }
    fclose($fp);

    return $flags;
}

function atasoft_fetch_sse_emergency(string $cacheFile, string $sseUrl, int $maxAge = 6, int $timeoutMs = 800, bool $allowFetch = true): array {
    $dir = dirname($cacheFile);
    if (!is_dir($dir)) {
        @mkdir($dir, 0755, true);
    }

    $isStale = !file_exists($cacheFile) || (time() - filemtime($cacheFile)) >= $maxAge;
    if (!$isStale) {
        $raw = @file_get_contents($cacheFile);
        $cached = $raw ? json_decode($raw, true) : null;
        return is_array($cached) ? $cached : [];
    }

    // ATASOFT: serve the cached flags instead of waiting for the stream. The
    // caller refreshes after the response (or on the next tick).
    if (!$allowFetch) {
        $raw = file_exists($cacheFile) ? @file_get_contents($cacheFile) : null;
        $cached = $raw ? json_decode($raw, true) : null;
        return is_array($cached) ? $cached : [];
    }

    // ATASOFT: LOCK_NB once a copy exists. This lock used to be blocking, so
    // every poll that arrived while the 800 ms SSE read was running queued up
    // behind it - a convoy of PHP workers for a flag that is allowed to be a
    // few seconds old anyway.
    $lockMode = file_exists($cacheFile) ? (LOCK_EX | LOCK_NB) : LOCK_EX;
    $lockHandle = @fopen($cacheFile . '.lock', 'c');
    if ($lockHandle && flock($lockHandle, $lockMode)) {
        clearstatcache(true, $cacheFile);
        $isStale = !file_exists($cacheFile) || (time() - filemtime($cacheFile)) >= $maxAge;
        if ($isStale) {
            $parsedEmergency = null;
            // The stream wrapper is the fallback path for "cURL cannot do
            // HTTPS here" (no cURL at all, or a handshake/certificate
            // failure). Anything else - a real HTTP error, or the 800ms
            // timeout just not carrying an event - keeps the cached copy
            // instead of spending a second request on it.
            $useStreamFallback = !function_exists('curl_init');

            if (function_exists('curl_init')) {
                $buffer = '';
                $ch = curl_init($sseUrl);
                curl_setopt_array($ch, [
                    CURLOPT_RETURNTRANSFER => false,
                    CURLOPT_FOLLOWLOCATION => true,
                    CURLOPT_TIMEOUT_MS     => $timeoutMs,
                    CURLOPT_CONNECTTIMEOUT_MS => 500,
                    CURLOPT_USERAGENT      => 'ATASOFT-ATC24Radar/1.0',
                    CURLOPT_HTTPHEADER     => ['Accept: text/event-stream'],
                    CURLOPT_SSL_VERIFYPEER => true,
                    CURLOPT_SSL_VERIFYHOST => 2,
                    CURLOPT_WRITEFUNCTION  => function ($ch, $chunk) use (&$buffer, &$parsedEmergency) {
                        $buffer .= $chunk;
                        // Look for SSE data line
                        if (preg_match('/(?:^|\n)data:\s*(\{.+?\})(?:\r?\n|$)/s', $buffer, $matches)) {
                            $json = json_decode($matches[1], true);
                            if (is_array($json)) {
                                $map = [];
                                foreach ($json as $cs => $ac) {
                                    if (isset($ac['isEmergencyOccuring']) && $ac['isEmergencyOccuring']) {
                                        $map[$cs] = true;
                                    } else {
                                        $map[$cs] = false;
                                    }
                                }
                                $parsedEmergency = $map;
                                // Abort cURL connection immediately
                                return -1;
                            }
                        }
                        return strlen($chunk);
                    }
                ]);

                @curl_exec($ch);
                $curlErrno = curl_errno($ch);
                curl_close($ch);
                $useStreamFallback = atasoft_curl_tls_error($curlErrno);
            }

            if (!is_array($parsedEmergency) && $useStreamFallback) {
                $parsedEmergency = atasoft_fetch_sse_flags_stream($sseUrl, $timeoutMs);
            }

            if (is_array($parsedEmergency)) {
                file_put_contents($cacheFile, json_encode($parsedEmergency), LOCK_EX);
            }
        }
        flock($lockHandle, LOCK_UN);
        fclose($lockHandle);
    }

    $raw = file_exists($cacheFile) ? @file_get_contents($cacheFile) : null;
    $cached = $raw ? json_decode($raw, true) : null;
    return is_array($cached) ? $cached : [];
}
