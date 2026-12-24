<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar v8.7.7 - desktop installer payload.
 *
 * ATC24RadarInstaller.exe is a single self-contained EXE: its window design,
 * every English string, the logo and the application files all come from this
 * endpoint. Nothing is read from a side-car skin file on the user's disk.
 *
 *   GET ?action=bootstrap            JSON theme + signed-size release manifest
 *   GET ?action=file&name=...        stream one release file (SHA-256 in header)
 *   GET ?action=download             stream the installer itself (any ?version=)
 *   GET ?action=uninstaller          stream that version's uninstaller
 *   GET ?action=manifest             serve that version's signed manifest
 *
 * Release files live in storage/desktop/<version>/ and are never directly
 * reachable over HTTP. Only names present in that release's manifest.json are
 * served, so traversal and arbitrary storage reads are impossible.
 */

require_once __DIR__ . '/../../inc/waf-boot.php';
require_once __DIR__ . '/../../inc/desktop.php';

header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex, nofollow');
header('Referrer-Policy: no-referrer');

function serve_release_file(string $path, string $contentType, array $headers): void
{
    header('Content-Type: ' . $contentType);
    header('Content-Length: ' . (int) filesize($path));
    foreach ($headers as $line) {
        header($line);
    }
    $fp = fopen($path, 'rb');
    if ($fp === false) {
        http_response_code(500);
        exit;
    }
    while (!feof($fp)) {
        echo fread($fp, 262144);
        flush();
    }
    fclose($fp);
    exit;
}

$action = strtolower(trim((string) ($_GET['action'] ?? 'bootstrap')));
$version = trim((string) ($_GET['version'] ?? ''));
if ($version === '') {
    $version = atasoft_desktop_latest_version();
}
$releaseDir = atasoft_desktop_release_dir($version);
$manifest = $releaseDir !== '' ? atasoft_desktop_manifest($version) : null;

if ($action === 'bootstrap') {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    echo json_encode(atasoft_desktop_installer_bootstrap(), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT);
    exit;
}

if ($action === 'file') {
    $name = (string) ($_GET['name'] ?? '');
    $match = null;
    foreach (($manifest['files'] ?? []) as $file) {
        if (hash_equals($file['path'], $name)) {
            $match = $file;
            break;
        }
    }
    if ($match === null) {
        http_response_code(404);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode(['ok' => false, 'error' => 'file_not_found']);
        exit;
    }
    $path = $releaseDir . '/' . $match['path'];
    if (!is_file($path)) {
        http_response_code(404);
        exit;
    }
    serve_release_file($path, 'application/octet-stream', [
        'Content-Disposition: attachment; filename="' . str_replace('"', '', $match['path']) . '"',
        'X-ATC24-Version: ' . $version,
        'X-ATC24-SHA256: ' . $match['sha256'],
        'ETag: "sha256-' . $match['sha256'] . '"',
        'Cache-Control: public, max-age=31536000, immutable',
    ]);
}

if ($action === 'download') {
    $installer = $releaseDir !== '' ? $releaseDir . '/ATC24RadarInstaller.exe' : '';
    if ($installer === '' || !is_file($installer)) {
        http_response_code(503);
        header('Content-Type: text/plain; charset=utf-8');
        echo "The Windows installer is being published. Please try again in a moment.\n";
        exit;
    }
    serve_release_file($installer, 'application/vnd.microsoft.portable-executable', [
        'Content-Disposition: attachment; filename="ATC24RadarInstaller-' . $version . '.exe"',
        'Cache-Control: no-store, no-cache, must-revalidate, max-age=0',
    ]);
}

if ($action === 'uninstaller') {
    $match = null;
    foreach (($manifest['files'] ?? []) as $file) {
        if ($file['path'] === 'ATC24Uninstaller.exe') {
            $match = $file;
            break;
        }
    }
    $uninstaller = $match !== null && $releaseDir !== '' ? $releaseDir . '/ATC24Uninstaller.exe' : '';
    if ($uninstaller === '' || !is_file($uninstaller)) {
        http_response_code(404);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode(['ok' => false, 'error' => 'uninstaller_not_found']);
        exit;
    }
    serve_release_file($uninstaller, 'application/vnd.microsoft.portable-executable', [
        'Content-Disposition: attachment; filename="ATC24Uninstaller-' . $version . '.exe"',
        'X-ATC24-Version: ' . $version,
        'X-ATC24-SHA256: ' . $match['sha256'],
        'Cache-Control: no-store, no-cache, must-revalidate, max-age=0',
    ]);
}

if ($action === 'manifest') {
    $manifestPath = $releaseDir !== '' ? $releaseDir . '/manifest.json' : '';
    if ($manifest === null || $manifestPath === '' || !is_file($manifestPath)) {
        http_response_code(404);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode(['ok' => false, 'error' => 'manifest_not_found']);
        exit;
    }
    header('Content-Type: application/json; charset=utf-8');
    header('Content-Length: ' . filesize($manifestPath));
    header('Content-Disposition: inline; filename="manifest-' . $version . '.json"');
    header('X-ATC24-Version: ' . $version);
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    readfile($manifestPath);
    exit;
}

http_response_code(400);
header('Content-Type: application/json; charset=utf-8');
echo json_encode(['ok' => false, 'error' => 'unknown_action']);
