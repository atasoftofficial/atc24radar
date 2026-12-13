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
$version = $argv[1] ?? '8.8.0';
if (!preg_match('/^\d+\.\d+\.\d+(?:\.\d+)?$/', $version)) {
    fwrite(STDERR, "Invalid version\n");
    exit(2);
}

$build = $root . '/desktop/build';
$storage = $root . '/storage/desktop';
$final = $storage . '/' . $version;
// Package into a hidden staging directory and sign it there. A failed key or
// signature check must never leave a partial version that the update feed can
// advertise, because every signed client would reject that manifest.
$dest = $storage . '/.staging-' . $version . '-' . getmypid();
if (!is_dir($storage) && !mkdir($storage, 0775, true) && !is_dir($storage)) {
    fwrite(STDERR, "Cannot create $storage\n");
    exit(1);
}
if (is_dir($dest)) {
    foreach (glob($dest . '/*') ?: [] as $stale) {
        @unlink($stale);
    }
    @rmdir($dest);
}
if (!mkdir($dest, 0775, true) && !is_dir($dest)) {
    fwrite(STDERR, "Cannot create $dest\n");
    exit(1);
}

$required = ['ATC24Radar.exe', 'ATC24RadarUpdater.exe', 'ATC24RadarInstaller.exe', 'ATC24Uninstaller.exe', 'WebView2Loader.dll'];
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
        'The scope now polls aircraft once per second on its own worker, so a slow board, status or chat call can no longer freeze traffic.',
        'One live SSE stream carries aircraft, controllers, ATIS and flight plans; a dropped stream reconnects and the one-second poll keeps the scope moving.',
        'The app reads the public API first with its own revocable session token, and falls back to data.php on a host that has not deployed the API yet.',
        'The API aircraft payload now carries the server trail, so a track is drawn from the first frame.',
        'Replay retries a failed archive read, shows the error and opens the recording on the scope with a track preview.',
        'Every traffic card is shorter: the other aircraft at its clock position, range and height, the trend, then the instruction. The reverse clock and the historical minimum separation are gone.',
        'The card title says what is happening - TRAFFIC ALERT - CONVERGING, TRAFFIC - CLOSE or TRAFFIC - PASSING - and a no-time-left case starts with No turn time. A height answer starts with Vertical.',
        'The decision type is stable while the conflict lasts: height stays height and heading stays heading, while the heading, altitude and CPA numbers update on every poll.',
        'Callsigns are read correctly: SB-78 is Sierra Bravo seven eight and N642AT is November six four two Alpha Tango, on the web and in Windows.',
        'The aircraft feed now matches flight plans the same way the website does: callsign, player identity, callsign core and flight number, plus the browser-posted plan list and the saved plan store when the live list is empty.',
        'Traffic announcements are read 0.5x faster than the other robot-voice events.',
        '8.8.0 is a full package: the app, updater, installer and uninstaller are rebuilt together. A completed update writes the new version to install.json.',
        'The Windows zip installs from its own signed manifest and files when the live feed is unreachable. Run the bundled installer once to recover an older updater.',
        'Version 8.8.0.',
    ],
    'files' => $entries,
    'total_bytes' => array_sum(array_column($entries, 'size')),
];

$json = json_encode($manifest, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n";
if (file_put_contents($dest . '/manifest.json', $json) === false) {
    fwrite(STDERR, "Cannot write manifest\n");
    exit(1);
}

// Sign the manifest before it can be served. A release without a signature is
// rejected by the installer and updater, so a missing key aborts packaging
// instead of producing a build that every current client would refuse.
$keyPath = getenv('ATC24_RELEASE_KEY') ?: $root . '/.keys/release-ed25519.pem';
$keyId = getenv('ATC24_RELEASE_KEY_ID') ?: 'atc24-2026-01';
if (!is_file($keyPath)) {
    fwrite(STDERR, "Release signing key not found: $keyPath\n"
        . "Generate one with: node tools/ed25519-keygen.mjs\n");
    exit(1);
}
putenv('ATC24_RELEASE_KEY_ID=' . $keyId);
$signer = 'node ' . escapeshellarg($root . '/tools/sign-desktop-release.mjs') . ' '
    . escapeshellarg($dest . '/manifest.json') . ' ' . escapeshellarg($keyPath);
$signOutput = [];
$signCode = 0;
exec($signer, $signOutput, $signCode);
if ($signCode !== 0) {
    fwrite(STDERR, "Manifest signing failed\n");
    exit(1);
}
$signed = json_decode((string) file_get_contents($dest . '/manifest.json'), true);
if (!is_array($signed['signature'] ?? null) || ($signed['signature']['alg'] ?? '') !== 'ed25519') {
    fwrite(STDERR, "Signed manifest has no Ed25519 signature\n");
    exit(1);
}
// A signature object is not enough: it must verify with the public key that
// every 8.7 client pins, or the release is published and rejected by every
// updater. Fail the package here, before upload, when the key is wrong.
$verify = 'node ' . escapeshellarg($root . '/tools/verify-release-signature.mjs')
    . ' ' . escapeshellarg($dest . '/manifest.json');
$verifyOutput = [];
$verifyCode = 0;
exec($verify, $verifyOutput, $verifyCode);
if ($verifyCode !== 0) {
    fwrite(STDERR, "Signed manifest failed verification; the release was not published.\n");
    exit(1);
}
echo "Signature verified with the pinned public key.\n";

// Swap the verified staging directory into the served path. The old release
// stays in place if the rename fails, so the feed never points at a half-built
// or unsigned directory.
$backup = $storage . '/.old-' . $version . '-' . getmypid();
if (is_dir($final) && !rename($final, $backup)) {
    fwrite(STDERR, "Cannot move the previous release aside\n");
    exit(1);
}
if (!rename($dest, $final)) {
    if (is_dir($backup)) {
        @rename($backup, $final);
    }
    fwrite(STDERR, "Cannot publish the packaged release\n");
    exit(1);
}
if (is_dir($backup)) {
    foreach (glob($backup . '/*') ?: [] as $stale) {
        @unlink($stale);
    }
    @rmdir($backup);
}

printf("Packaged %s (%d files, %.1f MB), signed with %s\n", $version, count($entries),
    array_sum(array_column($entries, 'size')) / 1048576, $keyId);
