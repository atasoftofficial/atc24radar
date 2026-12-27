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
$version = $argv[1] ?? '10.0.0';
if (!preg_match('/^\d+\.\d+\.\d+(?:\.\d+)?$/', $version)) {
    fwrite(STDERR, "Invalid version\n");
    exit(2);
}

$buildEnv = getenv('ATC24_DESKTOP_BUILD');
$build = is_string($buildEnv) && $buildEnv !== '' ? $buildEnv : ($root . '/desktop/build');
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
// ONE ground layout file, the same JSON the website fetches. The app reads it
// from its install folder; the installer copies every manifest entry.
if (!is_file($root . '/public/assets/maps/airport-layouts.json')) {
    fwrite(STDERR, "Missing public/assets/maps/airport-layouts.json\n");
    exit(1);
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
copy($root . '/public/assets/maps/airport-layouts.json', $dest . '/airport-layouts.json');
$files[] = 'airport-layouts.json';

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
        'Clean radar interface: the top command bar folds away with one button, the logo sits centred with live counters for aircraft in the feed, online controllers and open maintenance records, and Center / Tower / Ground plus the ATIS letter show as compact chips at the selected station.',
        'Traffic and vectoring: every aircraft receives a unique discrete squawk in its data block, the HDG vector tool shows turn direction and time-to-point, and landed aircraft keep their trail until the feed removes them.',
        'Web and Windows share one authenticated chat tunnel on the Discord session, so a desktop message lands in the website chat and website messages appear on the desktop without a reload.',
        'Ground view and replay: each split pane keeps its own input and live traffic, the ground view closes from CLOSE, Esc, GROUND or a tab change, replay keeps the last 24 hours, and clean /status and API addresses keep working.',
        'Installer and uninstaller: setup and removal ask the running ATC24 Radar window and background updater to close, replace files safely, and show a clear message with Retry when a file is locked. They no longer enumerate or force-close processes, rename files aside, or schedule a restart. A plain-text log records each step.',
        'Version ' . $version . ' is a full package: the app, updater, installer and uninstaller are rebuilt together, and the install folder carries a signed manifest of every file.',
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
