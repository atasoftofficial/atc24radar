<?php
declare(strict_types=1);

/**
 * ATASOFT WAF operations report.
 *
 * Usage:
 *   php tools/waf-report.php
 *   php tools/waf-report.php --tail=50
 *   php tools/waf-report.php --json
 *   php tools/waf-report.php --unban=203.0.113.10
 *
 * The log stores a hash, not the address. --unban accepts the address and
 * removes the matching ban file; nothing else is written.
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

$root = dirname(__DIR__);
require_once $root . '/inc/waf.php';

$options = getopt('', ['tail::', 'json', 'unban::']);
$logFile = atasoft_waf_log_file();

if (isset($options['unban']) && is_string($options['unban']) && $options['unban'] !== '') {
    $ip = trim($options['unban']);
    $file = atasoft_waf_ban_file($ip);
    if (is_file($file)) {
        @unlink($file);
        echo "Ban removed for {$ip}.\n";
    } else {
        echo "No active ban file for {$ip}.\n";
    }
    exit(0);
}

if (!is_file($logFile)) {
    echo "No WAF log yet at {$logFile}.\n";
    exit(0);
}

$lines = file($logFile, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [];
$entries = [];
foreach ($lines as $line) {
    $entry = json_decode($line, true);
    if (is_array($entry)) {
        $entries[] = $entry;
    }
}

$summary = [
    'entries' => count($entries),
    'actions' => [],
    'reasons' => [],
    'ips' => [],
    'paths' => [],
];
foreach ($entries as $entry) {
    foreach (['action', 'reason', 'ip', 'path'] as $key) {
        $value = (string) ($entry[$key] ?? 'unknown');
        if ($value === '') {
            $value = 'unknown';
        }
        $bucket = $key === 'action' ? 'actions' : ($key === 'reason' ? 'reasons' : ($key === 'ip' ? 'ips' : 'paths'));
        $summary[$bucket][$value] = (int) ($summary[$bucket][$value] ?? 0) + 1;
    }
}
foreach (['actions', 'reasons', 'ips', 'paths'] as $bucket) {
    arsort($summary[$bucket]);
}

if (isset($options['json'])) {
    echo json_encode($summary, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . "\n";
    exit(0);
}

$tail = isset($options['tail']) ? max(1, min(200, (int) $options['tail'])) : 0;
if ($tail > 0) {
    foreach (array_slice($entries, -$tail) as $entry) {
        printf(
            "%s  %-10s %-30s %-4s %s\n",
            (string) ($entry['ts'] ?? '?'),
            (string) ($entry['action'] ?? '?'),
            (string) ($entry['reason'] ?? '?'),
            (string) ($entry['status'] ?? ''),
            (string) ($entry['path'] ?? '')
        );
    }
    exit(0);
}

echo "WAF log: {$logFile}\n";
echo "Entries: {$summary['entries']}\n\n";

foreach (['actions', 'reasons', 'ips', 'paths'] as $bucket) {
    echo strtoupper($bucket) . "\n";
    $shown = 0;
    foreach ($summary[$bucket] as $value => $count) {
        printf("  %6d  %s\n", $count, $value);
        if (++$shown >= 10) {
            break;
        }
    }
    echo "\n";
}

$recent = array_slice($entries, -5);
if ($recent !== []) {
    echo "RECENT\n";
    foreach ($recent as $entry) {
        printf(
            "  %s  %-10s %-28s %s\n",
            (string) ($entry['ts'] ?? '?'),
            (string) ($entry['action'] ?? '?'),
            (string) ($entry['reason'] ?? '?'),
            (string) ($entry['path'] ?? '')
        );
    }
}
