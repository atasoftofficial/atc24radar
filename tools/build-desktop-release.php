<?php
declare(strict_types=1);

/**
 * Package desktop/build into storage/desktop/<version>.
 *
 *   php tools/build-desktop-release.php [version]
 *
 * The release directory is never web-readable. Only api/v24/installer.php
 * streams the files named by manifest.json after checking them against the
 * manifest, so this keeps installers and EXEs out of the document surface.
 */

$root = dirname(__DIR__);
$version = $argv[1] ?? '8.4.3';
if (!preg_match('/^\d+\.\d+\.\d+(?:\.\d+)?$/', $version)) {
    fwrite(STDERR, "Invalid version\n");
    exit(2);
}

$build = $root . '/desktop/build';
$dest = $root . '/storage/desktop/' . $version;
if (!is_dir($dest) && !mkdir($dest, 0775, true) && !is_dir($dest)) {
    fwrite(STDERR, "Cannot create $dest\n");
    exit(1);
}

$required = ['ATC24Radar.exe', 'ATC24RadarUpdater.exe', 'ATC24RadarInstaller.exe', 'ATC24Uninstaller.exe'];
foreach ($required as $name) {
    if (!is_file($build . '/' . $name)) {
        fwrite(STDERR, "Missing build/$name; run desktop/build.ps1 -Target all first\n");
        exit(1);
    }
}

// The open repository ships its source cartography beside the executable in
// Program Files (x86). The app draws the embedded copy, but the SVG files are
// installed so the design is inspectable on the user's own machine, exactly as
// the repository publishes it.
$assets = ['coast.svg', 'boundaries.svg', 'rings.svg', 'favicon.svg'];
foreach ($assets as $name) {
    if (!is_file($root . '/public/assets/' . $name)) {
        fwrite(STDERR, "Missing public/assets/$name\n");
        exit(1);
    }
}

$files = [];
foreach ($required as $name) {
    copy($build . '/' . $name, $dest . '/' . $name);
    $files[] = $name;
}
foreach ($assets as $name) {
    copy($root . '/public/assets/' . $name, $dest . '/' . $name);
    $files[] = $name;
}

$entries = [];
foreach ($files as $name) {
    $path = $dest . '/' . $name;
    $entries[] = [
        'path' => $name,
        'size' => (int) filesize($path),
        'sha256' => hash_file('sha256', $path),
        'kind' => preg_match('/\.(exe|dll)$/i', $name) ? 'binary' : 'asset',
    ];
}

$manifest = [
    'version' => $version,
    'channel' => 'stable',
    'released_at' => gmdate('c'),
    'minimum_version' => '8.0.0',
    'mandatory' => false,
    'notes' => [
        'Follow ATIS now draws the ILS cone and centreline for every runway in the ARR section, not only the first one; a manual Approach Selector still overrides it.',
        'Aircraft model matching is case-insensitive, so each Boeing, Airbus, Embraer, helicopter and GA type uses its own shape instead of the 737 fallback.',
        'Positions glide over 900 ms and the nose eases through turns, while the tag and panel keep the instantaneous feed heading.',
        'IN, OUT and EM rings mark airspace crossings for five seconds; one empty scope click no longer closes the aircraft panel, two clicks do.',
        'A persistent SAPI queue speaks every alert with Microsoft David at rate -1, instead of launching PowerShell for each sentence.',
        'Chat reads and writes send the desktop bearer token as well as the cookie, and the drawer shows 401/403/offline states.',
        'Discord RPC clears its connection on shutdown, so Reconnect works after Discord restarts or another RPC application was open.',
        'Online ATCs uses the website field cards with position pill, holder, waiting count and next queue handle; notifications sit top-right under the strip.',
        'The version is 8.4.3. Existing installations update through the normal delta updater and keep settings, sign-in and account data.',
    ],
    'files' => $entries,
];

$json = json_encode($manifest, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n";
if (file_put_contents($dest . '/manifest.json', $json) === false) {
    fwrite(STDERR, "Cannot write manifest\n");
    exit(1);
}

printf("Packaged %s (%d files, %.1f MB)\n", $version, count($entries),
    array_sum(array_column($entries, 'size')) / 1048576);
