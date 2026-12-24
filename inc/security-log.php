<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - the /logs security and access event log.
 *
 * Every event is one file under /logs named exactly
 *   <IP>-<YYYY-MM-DD-HH-MM>-<event>.log
 * for example 76.32.6.167-2026-12-17-17-40-api_auth_failed.log.
 *
 * Each line carries the full ISO-8601 UTC timestamp (with seconds), the client
 * address, the event name and a compact single-line JSON detail object. Secrets
 * (tokens, passwords, keys, cookies, OAuth codes/state, CSRF values) are
 * masked before anything is written.
 *
 * The folder is denied over HTTP (.htaccess + root rules) and is bounded: one
 * file is rotated at 2 MB and the whole folder is trimmed to a byte/file cap so
 * a long attack cannot fill a shared host's disk.
 */

function atasoft_security_logs_dir(): string
{
    static $dir = null;
    if (is_string($dir)) {
        return $dir;
    }
    $override = getenv('ATASOFT_LOG_DIR');
    if (is_string($override) && trim($override) !== '') {
        $dir = rtrim(trim($override), "/\\");
    } else {
        $dir = dirname(__DIR__) . DIRECTORY_SEPARATOR . 'logs';
    }
    if ($dir !== '' && !is_dir($dir)) {
        @mkdir($dir, 0775, true);
    }
    return $dir;
}

/** Sanitised client address (IPv6 safe for a file name). */
function atasoft_security_log_ip(?string $ip = null): string
{
    if ($ip !== null && trim($ip) !== '') {
        $raw = trim($ip);
    } elseif (function_exists('atasoft_waf_ip')) {
        $raw = (string) atasoft_waf_ip();
    } else {
        $raw = (string) ($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0');
    }
    $normalized = '';
    if (function_exists('atasoft_client_ip_normalize')) {
        $normalized = atasoft_client_ip_normalize($raw);
    }
    if ($normalized === '') {
        $normalized = $raw !== '' ? $raw : '0.0.0.0';
    }
    $safe = preg_replace('/[^A-Za-z0-9._:-]/', '_', $normalized) ?? '';
    $safe = str_replace(':', '-', $safe);
    $safe = trim($safe, '.-');
    return $safe !== '' ? substr($safe, 0, 80) : '0.0.0.0';
}

function atasoft_security_log_event_name(string $event): string
{
    $event = strtolower((string) preg_replace('/[^A-Za-z0-9_-]/', '_', $event));
    $event = trim($event, '_-');
    if ($event === '') {
        $event = 'event';
    }
    return substr($event, 0, 80);
}

function atasoft_security_log_key_is_secret(string $key): bool
{
    $key = strtolower($key);
    foreach ([
        'password', 'passwd', 'pass', 'secret', 'token', 'csrf', 'authorization',
        'cookie', 'api_key', 'apikey', 'key', 'session', 'otp', 'credential',
        'private', 'code', 'state', 'signature',
    ] as $needle) {
        if ($key === $needle || str_contains($key, $needle)) {
            return true;
        }
    }
    return false;
}

/**
 * Mask a detail value recursively. Key names that carry secrets are replaced
 * outright; free text is scrubbed of common token/password shapes.
 *
 * @param mixed $value
 * @return mixed
 */
function atasoft_security_log_mask($value, string $key = '', int $depth = 0)
{
    if ($key !== '' && atasoft_security_log_key_is_secret($key)) {
        return '[redacted]';
    }
    if ($value === null || is_bool($value) || is_int($value) || is_float($value)) {
        return $value;
    }
    if (is_array($value)) {
        if ($depth >= 4) {
            return '[array]';
        }
        $out = [];
        $count = 0;
        foreach ($value as $k => $item) {
            if (++$count > 60) {
                break;
            }
            $out[(string) $k] = atasoft_security_log_mask($item, (string) $k, $depth + 1);
        }
        return $out;
    }
    if (is_object($value) || is_resource($value)) {
        return '[object]';
    }
    $text = (string) $value;
    $text = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/', ' ', $text) ?? '';
    // Credentials embedded in a URL query or free text.
    $text = preg_replace(
        '/(^|[?&\s;,])(password|passwd|pass|secret|token|access_token|refresh_token|api_key|key|code|state|csrf|csrf_token|session|session_id|authorization|cookie)=([^&\s;,"]+)/i',
        '$1$2=[redacted]',
        $text
    ) ?? $text;
    $text = preg_replace('/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/i', 'Bearer [redacted]', $text) ?? $text;
    // Long opaque hex/base64 secrets (session tokens, signatures, hashes).
    $text = preg_replace('/\b[a-f0-9]{32,}\b/i', '[redacted]', $text) ?? $text;
    $text = preg_replace('/\b[A-Za-z0-9+\/_-]{40,}={0,2}\b/', '[redacted]', $text) ?? $text;
    return mb_substr($text, 0, 500);
}

/**
 * Append one event line. Returns true when a line was written.
 *
 * @param array<string,mixed> $details
 */
function atasoft_security_log(string $event, array $details = [], ?string $ip = null, int $throttleSeconds = 0): bool
{
    $dir = atasoft_security_logs_dir();
    if ($dir === '' || !is_dir($dir)) {
        return false;
    }
    $event = atasoft_security_log_event_name($event);
    $ipPart = atasoft_security_log_ip($ip);
    $safeDetails = atasoft_security_log_mask($details);
    $detailJson = json_encode(
        $safeDetails !== [] ? $safeDetails : new stdClass(),
        JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE
    );
    if (!is_string($detailJson)) {
        $detailJson = '{}';
    }

    if ($throttleSeconds > 0) {
        // Bounded to 1024 marker files: a client that varies URLs/details can
        // never create an unbounded pile of tiny .thr-* files on disk.
        $bucket = hexdec(substr(hash('sha256', $ipPart . '|' . $event . '|' . $detailJson), 0, 8)) % 1024;
        $marker = $dir . '/.thr-' . $bucket;
        if (is_file($marker) && (time() - (int) @filemtime($marker)) < $throttleSeconds) {
            return false;
        }
        @touch($marker);
    }

    $name = $ipPart . '-' . gmdate('Y-m-d-H-i') . '-' . $event . '.log';
    $file = $dir . DIRECTORY_SEPARATOR . $name;
    $line = gmdate('c') . ' ip=' . $ipPart . ' event=' . $event . ' details=' . $detailJson . "\n";

    // Per-file rotation: keep the newest half (about 512 KB) when over 2 MB.
    if (is_file($file) && (int) @filesize($file) > 2097152) {
        $raw = @file_get_contents($file);
        if (is_string($raw) && $raw !== '') {
            $keep = substr($raw, -524288);
            $nl = strpos($keep, "\n");
            if ($nl !== false) {
                $keep = substr($keep, $nl + 1);
            }
            @file_put_contents($file, $keep, LOCK_EX);
        }
    }
    $written = @file_put_contents($file, $line, FILE_APPEND | LOCK_EX);
    @chmod($file, 0640);
    if ($written === false) {
        return false;
    }
    atasoft_security_log_retention($dir);
    return true;
}

/** Trim the whole /logs folder to a byte and file-count ceiling; throttled to 5 min. */
function atasoft_security_log_retention(string $dir): void
{
    $stamp = $dir . '/.retention-stamp';
    if (is_file($stamp) && (time() - (int) @filemtime($stamp)) < 300) {
        return;
    }
    @touch($stamp);
    $maxBytes = 50 * 1024 * 1024;
    $envBytes = getenv('ATASOFT_LOG_MAX_BYTES');
    if (is_string($envBytes) && preg_match('/^\d+$/', trim($envBytes))) {
        $maxBytes = max(1024 * 1024, min(2 * 1024 * 1024 * 1024, (int) $envBytes));
    }
    $maxFiles = 3000;
    $envFiles = getenv('ATASOFT_LOG_MAX_FILES');
    if (is_string($envFiles) && preg_match('/^\d+$/', trim($envFiles))) {
        $maxFiles = max(50, min(50000, (int) $envFiles));
    }

    $files = glob($dir . '/*.log') ?: [];
    $entries = [];
    $total = 0;
    foreach ($files as $file) {
        if (!is_file($file)) {
            continue;
        }
        $size = (int) @filesize($file);
        $total += $size;
        $entries[] = ['file' => $file, 'size' => $size, 'mtime' => (int) @filemtime($file)];
    }
    // Oldest first.
    usort($entries, static function (array $a, array $b): int {
        return $a['mtime'] <=> $b['mtime'];
    });
    $count = count($entries);
    foreach ($entries as $entry) {
        if ($total <= $maxBytes && $count <= $maxFiles) {
            break;
        }
        @unlink($entry['file']);
        $total -= $entry['size'];
        $count--;
    }
    // Stale throttle markers from old minutes.
    $cutoff = time() - 86400;
    foreach (glob($dir . '/.thr-*') ?: [] as $marker) {
        if (is_file($marker) && (int) @filemtime($marker) < $cutoff) {
            @unlink($marker);
        }
    }
}

/**
 * Log the current HTTP request as a form/API/auth access event, including
 * multipart uploads. Called from the WAF gate for every allowed request.
 *
 * @param array<string,mixed> $r WAF request snapshot
 */
function atasoft_security_log_access(array $r): void
{
    $ip = (string) ($r['ip'] ?? '');
    $path = (string) ($r['path'] ?? '/');
    $method = strtoupper((string) ($r['method'] ?? 'GET'));
    $headers = is_array($r['headers'] ?? null) ? $r['headers'] : [];
    $url = function_exists('atasoft_waf_safe_url') ? atasoft_waf_safe_url($r) : $path;
    $ua = substr((string) ($headers['user-agent'] ?? ''), 0, 160);

    if (!empty($_FILES) && is_array($_FILES)) {
        $files = [];
        foreach (array_slice($_FILES, 0, 20, true) as $field => $entry) {
            if (!is_array($entry)) {
                continue;
            }
            $files[] = [
                'field' => (string) $field,
                'name' => (string) ($entry['name'] ?? ''),
                'type' => (string) ($entry['type'] ?? ''),
                'size' => (int) ($entry['size'] ?? 0),
            ];
        }
        atasoft_security_log('file_upload', [
            'method' => $method,
            'url' => $url,
            'files' => $files,
        ], $ip, 0);
    }

    $api = function_exists('atasoft_waf_is_api_path') && atasoft_waf_is_api_path($path);
    $auth = function_exists('atasoft_waf_is_auth_path') && atasoft_waf_is_auth_path($path);
    if ($method === 'POST' || $method === 'PUT') {
        atasoft_security_log($api ? 'api_request' : 'form_request', [
            'method' => $method,
            'url' => $url,
            'user_agent' => $ua,
        ], $ip, 0);
        return;
    }
    if ($api) {
        // High-frequency radar polling is collapsed to one line per 15 seconds
        // per IP and URL so the log stays useful without becoming a copy of the
        // traffic itself.
        atasoft_security_log('api_request', [
            'method' => $method,
            'url' => $url,
            'user_agent' => $ua,
        ], $ip, 15);
    } elseif ($auth) {
        atasoft_security_log('auth_request', [
            'method' => $method,
            'url' => $url,
            'user_agent' => $ua,
        ], $ip, 10);
    }
}
