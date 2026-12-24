<?php
// ATASOFT: the site's own error log (error.log, project root).
//
// WHY: when flight plans stop matching, the question is always "is the FPL
// feed (ws.awdevsoftware.org/fpls) failing, and with what?". Before this,
// a 403/429/timeout there was swallowed: the endpoint just served its stale
// cache, the radar showed "No FLP", and nothing said why. This writes one
// JSON object per line - upstream URL, HTTP status, cURL errno, a body
// snippet and the Cloudflare ray when present - so the answer can be read
// instead of guessed. The browser reports its own failed requests (broken
// logo images, blocked scripts) to client-log.php, which lands here too.
//
// error.log is denied over HTTP (.htaccess) and git-ignored. It is rotated at
// 512 KB (the oldest half is dropped) so a long outage cannot fill a shared
// host's disk. Identical consecutive entries are throttled: data.php polls
// every second, and a 403 that lasts a minute must be one line, not sixty.
//
// Nothing secret is written: no request headers, no cookies, no credentials -
// only the URL, a status, and at most 500 characters of the response body.

/** Absolute path of the log every part of the site shares. */
function atasoft_error_log_file(): string
{
    return dirname(__DIR__) . '/error.log';
}

/** Turns any context value into something safe for one JSON line. */
function atasoft_error_log_value($value, int $depth = 0)
{
    if (is_string($value)) {
        $value = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F]/', ' ', $value);
        return mb_substr($value, 0, 500);
    }
    if (is_bool($value) || is_int($value) || is_float($value) || $value === null) {
        return $value;
    }
    if (is_array($value)) {
        if ($depth >= 2) {
            return '[array]';
        }
        $out = [];
        foreach ($value as $k => $v) {
            $out[(string) $k] = atasoft_error_log_value($v, $depth + 1);
        }
        return $out;
    }
    return '[object]';
}

/**
 * Appends one entry. Never throws and never blocks the request: logging is
 * diagnostics, not part of serving the radar.
 *
 * @param string $source  'fpls' | 'upstream' | 'client' | 'system' | ...
 * @param string $event   short machine-readable event, e.g. 'http_error'
 * @param array  $context url / status / body / page / ...
 * @param int    $throttleSeconds skip an identical entry written this recently
 */
function atasoft_log_error(string $source, string $event, array $context = [], int $throttleSeconds = 30): void
{
    $file = atasoft_error_log_file();
    $context = atasoft_error_log_value($context);

    // --- throttle: same source+event+url+status within the window ---------
    if ($throttleSeconds > 0 && is_file($file)) {
        $tail = '';
        $fp = @fopen($file, 'rb');
        if ($fp) {
            $size = (int) filesize($file);
            @fseek($fp, max(0, $size - 4096));
            $tail = (string) @stream_get_contents($fp);
            @fclose($fp);
        }
        if ($tail !== '') {
            $lines = preg_split('/\R/', trim($tail));
            $last = json_decode((string) end($lines), true);
            if (is_array($last)
                && ($last['source'] ?? '') === $source
                && ($last['event'] ?? '') === $event
                && ($last['url'] ?? '') === ($context['url'] ?? '')
                && ($last['status'] ?? null) === ($context['status'] ?? null)
                && (time() - (int) strtotime((string) ($last['ts'] ?? ''))) < $throttleSeconds) {
                return;
            }
        }
    }

    // --- rotate: keep the log small on shared hosting --------------------
    if (is_file($file) && (int) filesize($file) > 512000) {
        $raw = @file_get_contents($file);
        if (is_string($raw)) {
            $keep = substr($raw, -200000);
            $nl = strpos($keep, "\n");
            if ($nl !== false) {
                $keep = substr($keep, $nl + 1); // start on a whole line
            }
            @file_put_contents($file, $keep, LOCK_EX);
        }
    }

    $entry = ['ts' => gmdate('c'), 'source' => $source, 'event' => $event] + $context;
    $json = json_encode($entry, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    if ($json === false) {
        return;
    }
    // "\n", not PHP_EOL: a log written on Windows must stay line-oriented
    // when it is read on the Linux host (and vice versa).
    @file_put_contents($file, $json . "\n", FILE_APPEND | LOCK_EX);

    // Mirror every error into the per-IP /logs folder as well. The security
    // logger masks credentials and never throws.
    if (function_exists('atasoft_security_log')) {
        $details = $context;
        $details['error_source'] = $source;
        $details['error_event'] = $event;
        atasoft_security_log('error_' . $source, $details, null, $throttleSeconds > 0 ? max(5, $throttleSeconds) : 5);
    }
}
