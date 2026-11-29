<?php
declare(strict_types=1);

/**
 * Structured, bounded logging for the public API.
 *
 * A line never contains a credential: keys that look like a token, password,
 * secret, cookie, session, authorisation header or webhook are redacted before
 * the payload is encoded, and every string is cut to a sane length. Logging is
 * best effort - a read-only log directory must never fail an API request.
 */

function atasoft_api_request_id(): string
{
    static $id = null;
    if (is_string($id)) {
        return $id;
    }
    $id = bin2hex(random_bytes(8));
    return $id;
}

/** @param mixed $value */
function atasoft_api_redact_value($value, int $depth = 0)
{
    if ($depth > 3) {
        return '[depth-limit]';
    }
    if (is_array($value)) {
        $safe = [];
        $count = 0;
        foreach ($value as $key => $item) {
            if ($count++ >= 40) {
                $safe['__truncated'] = true;
                break;
            }
            $name = preg_replace('/[^a-z0-9_.-]/i', '_', (string) $key) ?: 'field';
            $lower = strtolower($name);
            $sensitive = str_contains($lower, 'token')
                || str_contains($lower, 'secret')
                || str_contains($lower, 'password')
                || str_contains($lower, 'passwd')
                || str_contains($lower, 'cookie')
                || str_contains($lower, 'session')
                || str_contains($lower, 'authorization')
                || str_contains($lower, 'webhook')
                || str_contains($lower, 'credential')
                || in_array($lower, ['csrf', 'code', 'state', 'key'], true);
            $safe[$name] = $sensitive ? '[redacted]' : atasoft_api_redact_value($item, $depth + 1);
        }
        return $safe;
    }
    if (is_object($value) || is_resource($value)) {
        return '[object]';
    }
    if (is_string($value)) {
        $clean = preg_replace('/[\x00-\x1F\x7F]/', ' ', $value) ?? '';
        return substr($clean, 0, 500);
    }
    if (is_bool($value) || is_int($value) || is_float($value) || $value === null) {
        return $value;
    }
    return '[value]';
}

function atasoft_api_log(string $channel, string $event, array $context = []): void
{
    try {
        $config = atasoft_api_config();
        $dir = atasoft_api_path('logs');
        $channel = strtolower(preg_replace('/[^a-z0-9_-]/i', '_', $channel) ?: 'api');
        $file = $dir . DIRECTORY_SEPARATOR . $channel . '-' . gmdate('Y-m-d') . '.log';

        $maxBytes = (int) $config['retention']['log_max_bytes'];
        clearstatcache(true, $file);
        if (is_file($file) && (int) @filesize($file) >= $maxBytes) {
            @rename($file, $file . '.1');
        }

        $entry = [
            'ts' => gmdate('c'),
            'event' => substr(preg_replace('/[^a-z0-9_.-]/i', '_', $event) ?: 'event', 0, 80),
            'request_id' => atasoft_api_request_id(),
        ] + atasoft_api_redact_value($context);

        $line = json_encode($entry, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
        if (!is_string($line)) {
            return;
        }
        @file_put_contents($file, $line . PHP_EOL, FILE_APPEND | LOCK_EX);
        @chmod($file, 0600);

        // Retention sweep at most once a day.
        $stamp = atasoft_api_path('storage') . DIRECTORY_SEPARATOR . 'log-prune.stamp';
        $last = is_file($stamp) ? (int) @file_get_contents($stamp) : 0;
        if (time() - $last > 86400) {
            @file_put_contents($stamp, (string) time(), LOCK_EX);
            $cutoff = time() - ((int) $config['retention']['log_days'] * 86400);
            foreach ((array) glob($dir . DIRECTORY_SEPARATOR . '*.log*') as $old) {
                if (is_string($old) && @filemtime($old) < $cutoff) {
                    @unlink($old);
                }
            }
        }
    } catch (Throwable $e) {
        // Logging must never break the request it is describing.
    }
}

/**
 * The security/administrative audit trail. This is separate from the daily
 * request log: it is small, queryable and retained longer.
 */
function atasoft_api_audit(string $event, ?int $appId = null, ?int $userId = null, array $detail = []): void
{
    try {
        $pdo = atasoft_api_db();
        $stmt = $pdo->prepare('INSERT INTO api_audit (ts, event, app_id, user_id, ip_hash, detail)
            VALUES (?, ?, ?, ?, ?, ?)');
        $stmt->execute([
            time(),
            substr(preg_replace('/[^a-z0-9_.-]/i', '_', $event) ?: 'event', 0, 80),
            $appId,
            $userId,
            function_exists('atasoft_api_ip_hash') ? atasoft_api_ip_hash() : '',
            substr((string) json_encode(atasoft_api_redact_value($detail), JSON_UNESCAPED_SLASHES), 0, 2000),
        ]);
    } catch (Throwable $e) {
        // Audit is best effort; the action itself already happened.
    }
}
