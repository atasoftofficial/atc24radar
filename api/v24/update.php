<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar v8.4.9 - desktop update feed.
 *
 * Polled by ATC24RadarUpdater.exe every 30 seconds while the app is running. It
 * returns the whole current file manifest (a few hundred bytes); the updater
 * hashes its own installation and downloads only the files whose SHA-256
 * differs. The server never sends a full reinstall for a one-file change.
 */

require_once __DIR__ . '/../../inc/waf-boot.php';
require_once __DIR__ . '/../../inc/desktop.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex, nofollow');

$channel = strtolower(trim((string) ($_GET['channel'] ?? ATASOFT_DESKTOP_CHANNEL)));
if ($channel !== ATASOFT_DESKTOP_CHANNEL) {
    $channel = ATASOFT_DESKTOP_CHANNEL;
}
$clientVersion = trim((string) ($_GET['version'] ?? '0.0.0'));
if (!preg_match('/^\d+\.\d+\.\d+(?:\.\d+)?$/', $clientVersion)) {
    $clientVersion = '0.0.0';
}

$version = atasoft_desktop_latest_version();
$manifest = atasoft_desktop_manifest($version);
$origin = atasoft_desktop_origin();

$files = [];
foreach (($manifest['files'] ?? []) as $file) {
    $files[] = [
        'path' => $file['path'],
        'url' => $origin . '/api/v24/installer.php?action=file&version=' . rawurlencode($version)
            . '&name=' . rawurlencode($file['path']),
        'size' => $file['size'],
        'sha256' => $file['sha256'],
        'kind' => $file['kind'],
    ];
}

$compare = version_compare($version, $clientVersion);
echo json_encode([
    'ok' => $manifest !== null,
    'channel' => $channel,
    'version' => $version,
    'client_version' => $clientVersion,
    'update_available' => $manifest !== null && $compare > 0,
    'mandatory' => (bool) ($manifest['mandatory'] ?? false),
    'minimum_version' => (string) ($manifest['minimum_version'] ?? '8.0.0'),
    'released_at' => (string) ($manifest['released_at'] ?? ''),
    'notes' => $manifest['notes'] ?? [],
    'signature' => $manifest['signature'] ?? null,
    'files' => $files,
    'total_bytes' => array_sum(array_column($files, 'size')),
    'installer_url' => $origin . '/download/latest-version',
    'download_page' => $origin . '/download',
    'generated_at' => gmdate('c'),
], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
