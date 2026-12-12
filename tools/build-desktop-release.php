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
$version = $argv[1] ?? '8.7.3.1';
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
        'The desktop experience is easier to start: a first-run card, Ctrl+K command search, a ? keyboard card, last-page restore, colour-safe traffic symbols, compact tables, a one-click mute and a theme offer. An update no longer changes the theme by itself.',
        'The desktop GUIDE tab is now TUTORIALS: six short lessons (sign in, the scope, traffic tags, the split workspace, ATIS and boards, updates), three steps each, with a tip and a saved completion mark. PREV, NEXT, FINISH, DONE and RESET work without the website, and FULL WEB GUIDE still opens the long manual.',
        'All 47 airline logos are now local PNG files on atc24radar.atasoft.xyz and are embedded in the Windows client. The aircraft panel converts the feed carrier name (AirFrans, Speedbird, Turkey) to its ICAO code (AFR, BAW, THY) before lookup, so the logo badge appears for the first time; an old or corrupt logo cache is ignored and refreshed from the server.',
        'ATC24Browser adds a Chromium/WebView2 pane to the split workspace for YouTube and the open web. The radar origin and every subdomain are blocked in the address bar, redirects, popups and the embedded NavigationStarting event, and the BROWSER page explains how to install the WebView2 runtime when it is missing.',
        'Queue moves and ATC position claims now raise a Windows tray balloon and flash the taskbar in addition to the in-app toast and voice, so they stay visible while the split pane is showing YouTube.',
        'The status register no longer creates a second auto maintenance record when the switch is on: an open window can be marked Monitoring, and its Resolved action is replaced by "Closes with the maintenance switch" until the switch is turned off.',
        'The desktop client keeps its shell open during maintenance but locks the scope: aircraft, ATIS, controllers, boards, chat, replay and flight-planning data are cleared, a RADAR LOCKED card points to the status page, and retry stays available. The status and auth endpoints remain reachable while every radar data endpoint answers 503.',
        'Settings, the aircraft panel and the app-settings page now scroll with the mouse wheel; the settings and aircraft wheel targets, which were written but never applied, are now eased on the frame timer. Layout and type follow the monitor DPI so the website font sizes stay 1:1 at 100%, 125% and 150% scaling.',
        'The Windows update manifest is now signed with Ed25519. The installer and the background updater verify that signature with a public key compiled into the executable before they read a single file entry, so a compromised download host can no longer pair a malicious EXE with a matching SHA-256. The per-file SHA-256 check stays as a second, independent gate.',
        'The admin password is stored as an Argon2id digest instead of an unsalted SHA-256 hash. An existing SHA-256 credential is still accepted once, then the panel asks the operator to run the new hash tool; no deployment is locked out by the upgrade.',
        'Hashing, keyed hashing, token generation and password storage now go through one crypto-agility profile, and the desktop verifier keeps a pinned key table so a release key can be rotated without stranding installed clients.',
        'The Tokyo and Barthelemy sector lines are back on the chart. The earlier Skopelos merge deleted more of the drawing than the divider it was meant to remove, and the native map had also dropped the north-south Barthelemy edge and the eastern Tokyo border; both clients now draw the same restored boundaries.',
        'The arrival briefing lists only the arrival runways the field\'s ATIS actually publishes. A field with no published report now reads NONE instead of naming every runway of the airfield as an "alternative".',
        'Follow ATIS now moves the ILS cones on every ATIS change, including an edited report with the same information letter, and a manual APP SEL tick no longer freezes the automatic selection: the native client keeps the website\'s separate manual and automatic runway sets.',
        'Approach lines no longer disappear when no APP SEL runway is ticked and the ATIS has not published an arrival runway: every published runway of the field gets its 15 NM centreline, localizer cone and NM ticks, as on the website.',
        'Chat polls both scopes every second instead of every two, so a delivered message appears within one beat and the unread badge is never a beat behind.',
        'The mouse wheel scrolls the Settings overlay wherever it is open, like the website\'s own overlay body, instead of only inside the exact panel box.',
        'The aircraft panel keeps its rounded corners while the photo block scrolls: a square backdrop used to paint over the bottom radius.',
        'Mouse-wheel range behaves like the website: one notch is a 10% step anchored at the cursor, the closest view is a one-NM window and the widest is the fitted whole map.',
        'The scope search box now accepts an airport code or name as well as a callsign: typing IBTH, Barthelemy, Perth or Rockford selects that field instead of answering "No aircraft match".',
        'A focused text field shows a visible blinking caret, so a click into the search box, chat, planner or notepad is obvious. The caret used to be a hairline that never blinked and disappeared into the text.',
        'The retired minimum-altitude sector data is gone from the client, not only from the drawing code: no sector polygons, no labels and no unused table ship in the executable.',
        'ATC24Browser now rebuilds the WebView2 environment and retries the address once when a page fails with a refused connection, instead of leaving YouTube on ERR_CONNECTION_REFUSED after a proxy or DNS change.',
        'Transparent is now the default and a true radar-black scope: black sea, phosphor rings, a slow sweep, a green coastline and 1% glass panels without the backdrop blur that stuttered on low-end GPUs.',
        'Aircraft photos fall back only inside the same family (A329 -> A320/A322, never A350), and a local silhouette covers types with no article.',
        'The flight planner aircraft field is a known-type selector instead of free text, so an ICAO type cannot be mistyped.',
        'The updater opens its installer-style window for the app INSTALL button: it verifies the staged build, shows a large percentage and step detail, then restarts the app.',
        'The installer explains the Terms of Service and Privacy Policy and requires an explicit acceptance before INSTALL.',
        'Zoom eases at 0.32 instead of 0.22, and the updater and installer use the radar-black palette.',
        'The version is 8.7.3.1. Existing installations update through the normal delta updater and keep settings, sign-in and account data.',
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
