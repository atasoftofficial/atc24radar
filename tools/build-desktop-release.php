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
$version = $argv[1] ?? '8.4.4';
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
        'The Windows voice now speaks exactly like the website: every sentence goes through the same expansion, so a known airport code is read as its short name (IBTH is Barthelemy, not I B T H), an unknown code is spelled in the NATO alphabet, and IRFD_TWR becomes Rockford Tower.',
        'Callsigns of any length are expanded: DAL1234 is Delta one two three four, a four-to-six letter operator code such as EXEC1F is spelled letter by letter in NATO, and an unregistered three-letter designator is never guessed.',
        'Airline radio names come from the same telephony table as the browser (BAW is Speedbird, EIN is Shamrock, THY is Turkish), and frequencies and flight levels are read digit by digit (118.100 as one one eight decimal one zero zero).',
        'The ATIS readback is the website\'s FAA-style broadcast: departure and arrival runways, ILS or visual expectation, wind, visibility, sky condition, temperature, dew point and altimeter, then the information letter. The raw report lines are no longer read on top of it.',
        'The version is 8.4.4. Existing installations update through the normal delta updater and keep settings, sign-in and account data.',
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
