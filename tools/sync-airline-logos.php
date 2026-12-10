<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - force-sync the airline logo library.
 *
 * The website's lazy logo-store fills at most eight missing files per request.
 * This CLI is the one-shot deployment step: it repairs every invalid local PNG,
 * downloads every missing Imgur source into public/assets/airline-logos/<ICAO>.png,
 * rewrites the local JSON map, and refuses to pass if any of the 47 files is
 * missing or not a PNG.
 *
 * Usage: php tools/sync-airline-logos.php
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once __DIR__ . '/../inc/logo-store.php';

$sources = atasoft_logo_sources();
$directory = dirname(__DIR__) . '/public/assets/airline-logos';

// The lazy store skips a file that merely exists. Remove a corrupt PNG first so
// a rerun repairs it instead of keeping a blank badge forever.
foreach (array_keys($sources) as $icao) {
    $file = $directory . '/' . $icao . '.png';
    if (!is_file($file)) continue;
    $bytes = @file_get_contents($file);
    $info = is_string($bytes) && $bytes !== '' ? @getimagesizefromstring($bytes) : null;
    if (!is_array($info) || ($info['mime'] ?? '') !== 'image/png') {
        @unlink($file);
    }
}

$map = atasoft_logo_store_sync(999);
$missing = [];
foreach (array_keys($sources) as $icao) {
    $file = $directory . '/' . $icao . '.png';
    $bytes = is_file($file) ? @file_get_contents($file) : '';
    $info = is_string($bytes) && $bytes !== '' ? @getimagesizefromstring($bytes) : null;
    if (!is_array($info) || ($info['mime'] ?? '') !== 'image/png') {
        $missing[] = $icao;
    }
}

if ($missing !== []) {
    fwrite(STDERR, 'Missing or invalid airline logos: ' . implode(', ', $missing) . PHP_EOL);
    exit(1);
}

echo 'sync-airline-logos: ' . count($sources) . ' local PNGs, ' . count($map) . ' JSON entries' . PHP_EOL;
