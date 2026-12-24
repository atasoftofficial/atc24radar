<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar v8.4.3 - desktop distribution and device pairing.
 *
 * The Windows application, its installer and the background updater are built
 * from desktop/ in this repository. Their release payload lives OUTSIDE the
 * document root (storage/desktop/<version>), so no archive, manifest or EXE is
 * directly fetchable: every byte is streamed by api/v24/installer.php after the
 * file name is matched against the release manifest.
 *
 * Pairing uses a PKCE-style challenge. The desktop app invents a 32-byte
 * verifier, sends only sha256(verifier) to the server, and opens the system
 * browser. After the controller signs in and explicitly approves the device,
 * the browser is sent back to atc24radar:// with a single-use code. The code is
 * useless without the verifier, which never leaves the app. The app then
 * exchanges code + verifier for an ordinary, revocable 15-day session.
 */

require_once __DIR__ . '/version.php';
require_once __DIR__ . '/crypto.php';
require_once __DIR__ . '/auth/config.php';
require_once __DIR__ . '/auth/db.php';
require_once __DIR__ . '/auth/session.php';
require_once __DIR__ . '/auth/http.php';

const ATASOFT_DESKTOP_PROTOCOL = 'atc24radar';
const ATASOFT_DESKTOP_CHANNEL = 'stable';
const ATASOFT_DESKTOP_PAIR_TTL = 600;      // seconds a sign-in link stays valid
const ATASOFT_DESKTOP_CODE_TTL = 180;      // seconds the one-time code lives
const ATASOFT_DESKTOP_SESSION_TTL = 1296000; // 15 days

function atasoft_desktop_origin(): string
{
    $override = trim((string) getenv('ATASOFT_PUBLIC_ORIGIN'));
    if ($override !== '' && preg_match('#^https?://[a-z0-9.\-]+(:\d+)?$#i', $override)) {
        return rtrim($override, '/');
    }
    return 'https://atc24radar.atasoft.xyz';
}

function atasoft_desktop_storage(): string
{
    return dirname(__DIR__) . '/storage/desktop';
}

function atasoft_desktop_release_dir(string $version): string
{
    $version = trim($version);
    if (!preg_match('/^\d+\.\d+\.\d+(?:\.\d+)?$/', $version)) {
        return '';
    }
    return atasoft_desktop_storage() . '/' . $version;
}

/**
 * Newest release that actually has a manifest on this host. The web version
 * and the desktop payload are allowed to lag each other during an upload, so
 * the installer never advertises a version whose files are not there yet.
 *
 * @return array<int, string>
 */
function atasoft_desktop_versions(): array
{
    $root = atasoft_desktop_storage();
    $versions = [];
    if (!is_dir($root)) {
        return $versions;
    }
    foreach (scandir($root) ?: [] as $entry) {
        if ($entry === '.' || $entry === '..' || !preg_match('/^\d+\.\d+\.\d+(?:\.\d+)?$/', $entry)) {
            continue;
        }
        if (is_file($root . '/' . $entry . '/manifest.json')) {
            $versions[] = $entry;
        }
    }
    usort($versions, static fn(string $a, string $b): int => version_compare($b, $a));
    return $versions;
}

function atasoft_desktop_archive_versions(): array
{
    $out = [];
    foreach (atasoft_desktop_versions() as $version) {
        $manifest = atasoft_desktop_manifest($version);
        $dir = atasoft_desktop_release_dir($version);
        $installerSize = (int) @filesize($dir . '/ATC24RadarInstaller.exe');
        if ($manifest === null || $installerSize <= 0) {
            continue;
        }
        $paths = array_column($manifest['files'], 'path');
        $total = (int) $manifest['total_bytes'];
        if (!in_array('ATC24RadarInstaller.exe', $paths, true)) {
            $total += $installerSize;
        }
        $out[] = [
            'version' => $version,
            'released_at' => (string) $manifest['released_at'],
            'installer' => true,
            'uninstaller' => in_array('ATC24Uninstaller.exe', $paths, true)
                && is_file($dir . '/ATC24Uninstaller.exe'),
            'total_bytes' => $total,
        ];
    }
    return $out;
}

function atasoft_desktop_latest_version(): string
{
    // A version directory is not a release until its manifest passes the same
    // checks the update feed serves. A half-uploaded 8.6.0 must not hide the
    // last complete 8.5.0 release from every installed client.
    foreach (atasoft_desktop_versions() as $version) {
        if (atasoft_desktop_manifest($version) !== null) {
            return $version;
        }
    }
    return atasoft_version();
}

/**
 * The release manifest as stored on disk, with every file checked for the
 * property the clients rely on: a relative path inside the release directory,
 * a known size and a lowercase SHA-256. A malformed entry is dropped rather
 * than served.
 *
 * @return array<string, mixed>|null
 */
function atasoft_desktop_manifest(string $version): ?array
{
    $dir = atasoft_desktop_release_dir($version);
    if ($dir === '' || !is_file($dir . '/manifest.json')) {
        return null;
    }
    $raw = @file_get_contents($dir . '/manifest.json');
    $data = is_string($raw) ? json_decode($raw, true) : null;
    if (!is_array($data) || !is_array($data['files'] ?? null)) {
        return null;
    }

    // A signed manifest is the release contract: the signature covers the
    // version fields and every path/size/SHA-256 entry. A malformed signature,
    // a missing file or a size that no longer matches the signed value makes
    // the whole release unservable, so a half-uploaded directory can never be
    // advertised to a client that will verify it.
    $signature = null;
    $signed = false;
    if (array_key_exists('signature', $data)) {
        $candidate = $data['signature'];
        if (!is_array($candidate)
            || (string) ($candidate['alg'] ?? '') !== 'ed25519'
            || preg_match('/^[a-f0-9]{128}$/i', (string) ($candidate['value'] ?? '')) !== 1
            || trim((string) ($candidate['key_id'] ?? '')) === '') {
            return null;
        }
        $signature = [
            'alg' => 'ed25519',
            'key_id' => trim((string) $candidate['key_id']),
            'value' => strtolower((string) $candidate['value']),
        ];
        $signed = true;
    }

    $files = [];
    foreach ($data['files'] as $entry) {
        if (!is_array($entry)) {
            if ($signed) {
                return null;
            }
            continue;
        }
        $name = (string) ($entry['path'] ?? '');
        // One flat directory: no traversal, no alternate streams, no hidden
        // files. The installer writes exactly these names below its app dir.
        if ($name === '' || !preg_match('/^[A-Za-z0-9][A-Za-z0-9._ -]{0,120}$/', $name)
            || str_contains($name, '..')) {
            if ($signed) {
                return null;
            }
            continue;
        }
        $path = $dir . '/' . $name;
        if (!is_file($path)) {
            if ($signed) {
                return null;
            }
            continue;
        }
        $sha = strtolower((string) ($entry['sha256'] ?? ''));
        $size = (int) ($entry['size'] ?? 0);
        if ($signed) {
            if (preg_match('/^[a-f0-9]{64}$/', $sha) !== 1 || $size <= 0) {
                return null;
            }
            if ((int) filesize($path) !== $size) {
                return null;
            }
        } else {
            if (!preg_match('/^[a-f0-9]{64}$/', $sha)) {
                $sha = hash_file('sha256', $path) ?: '';
            }
            if ($size <= 0) {
                $size = (int) filesize($path);
            }
            if ($sha === '' || $size <= 0) {
                continue;
            }
        }
        $files[] = [
            'path' => $name,
            'size' => $size,
            'sha256' => $sha,
            'kind' => preg_match('/\.(exe|dll)$/i', $name) ? 'binary' : 'asset',
        ];
    }
    if ($files === []) {
        return null;
    }

    $notes = [];
    foreach (($data['notes'] ?? []) as $note) {
        if (is_string($note) && trim($note) !== '') {
            $notes[] = trim($note);
        }
    }

    return [
        'version' => (string) ($data['version'] ?? $version),
        'released_at' => (string) ($data['released_at'] ?? ''),
        'channel' => (string) ($data['channel'] ?? ATASOFT_DESKTOP_CHANNEL),
        'minimum_version' => (string) ($data['minimum_version'] ?? '8.0.0'),
        'mandatory' => (bool) ($data['mandatory'] ?? false),
        'notes' => $notes,
        'files' => $files,
        'signature' => $signature,
        'total_bytes' => array_sum(array_column($files, 'size')),
    ];
}

/**
 * Public bootstrap for ATC24RadarInstaller.exe. It carries the installer's
 * own design (colours and every English string) so the EXE ships no external
 * skin files, plus the logo it needs for shortcuts and the exact app payload.
 *
 * @return array<string, mixed>
 */
function atasoft_desktop_installer_bootstrap(): array
{
    $version = atasoft_desktop_latest_version();
    $manifest = atasoft_desktop_manifest($version);
    $origin = atasoft_desktop_origin();

    $files = [];
    if ($manifest !== null) {
        foreach ($manifest['files'] as $file) {
            $files[] = [
                'path' => $file['path'],
                'url' => $origin . '/api/v24/installer.php?action=file&version=' . rawurlencode($version)
                    . '&name=' . rawurlencode($file['path']),
                'size' => $file['size'],
                'sha256' => $file['sha256'],
                'kind' => $file['kind'],
            ];
        }
    }

    $discordClientId = '';
    try {
        $config = atasoft_auth_config();
        $discordClientId = (string) ($config['discord_client_id'] ?? '');
    } catch (Throwable $e) {
        $discordClientId = '';
    }

    return [
        'ok' => $manifest !== null,
        'version' => $version,
        // These four fields are part of the signed payload. The installer
        // verifies the same canonical text as the updater, so the bootstrap
        // response must carry them even though it does not display them.
        'channel' => (string) ($manifest['channel'] ?? ATASOFT_DESKTOP_CHANNEL),
        'released_at' => (string) ($manifest['released_at'] ?? ''),
        'minimum_version' => (string) ($manifest['minimum_version'] ?? '8.0.0'),
        'mandatory' => (bool) ($manifest['mandatory'] ?? false),
        'generated_at' => gmdate('c'),
        'installer' => [
            'product' => 'ATC24 Radar',
            'publisher' => 'ATASOFT',
            'tagline' => 'The desktop scope for PTFS controllers',
            'protocol' => ATASOFT_DESKTOP_PROTOCOL,
            'install_dir' => 'ATC24 Radar',
            'website' => $origin,
            'download_url' => $origin . '/download/latest-version',
            'privacy_url' => $origin . '/privacy',
            'terms_url' => $origin . '/terms',
            'logo_url' => $origin . '/logo.png?v=8.4.3',
            'discord_client_id' => $discordClientId,
            'min_windows' => '10.0.17763',
            'theme' => atasoft_desktop_installer_theme(),
        ],
        'files' => $files,
        'signature' => $manifest['signature'] ?? null,
        'total_bytes' => array_sum(array_column($files, 'size')),
        'notes' => $manifest['notes'] ?? [],
    ];
}

/**
 * Every human-visible installer string and colour. The installer draws from
 * this payload, never from a local file, which is what keeps it a single EXE.
 *
 * @return array<string, mixed>
 */
function atasoft_desktop_installer_theme(): array
{
    return [
        'colors' => [
            'bg' => '#0a0803',
            'panel' => '#171107',
            'panel_alt' => '#20180a',
            'panel_deep' => '#0c0903',
            'border' => '#4a3a1c',
            'text' => '#f6eddc',
            'dim' => '#b9aa88',
            'accent' => '#d4af37',
            'accent_2' => '#f0d78c',
            'success' => '#93d9a0',
            'warning' => '#f2c66b',
            'danger' => '#ff8877',
        ],
        'strings' => [
            'window_title' => 'ATC24 Radar Setup',
            'welcome_eyebrow' => 'ATASOFT DESKTOP',
            'welcome_title' => 'ATC24 Radar for Windows',
            'welcome_body' => 'A native, hardware-accelerated radar scope for PTFS. Live traffic, ATIS, flight board, replay and status in one window - with a split radar and ATIS workspace and an embedded ATC24Browser for YouTube and the open web.',
            'features' => [
                'Native Direct2D scope plus ATC24Browser for YouTube',
                'Split RADAR + ATIS + BROWSER workspace you can resize',
                'Signed-in session shared with atc24radar.atasoft.xyz',
                'Background updater that only fetches changed files',
                'Discord Rich Presence with your live ATC position',
            ],
            'version_label' => 'VERSION',
            'size_label' => 'DOWNLOAD',
            'path_label' => 'INSTALL LOCATION',
            'browse' => 'BROWSE',
            'install' => 'INSTALL ATC24 RADAR',
            'installing' => 'INSTALLING',
            'preparing' => 'Preparing the installer...',
            'downloading' => 'Downloading application files',
            'verifying' => 'Verifying SHA-256',
            'writing' => 'Writing files',
            'shortcuts' => 'Creating shortcuts and protocol handler',
            'finishing' => 'Finishing installation',
            'complete_title' => 'ATC24 Radar is installed',
            'complete_body' => 'The app is ready. You can launch it now, or open it later from the Start menu.',
            'shortcut_question' => 'Create a shortcut on your Desktop?',
            'yes' => 'YES, CREATE SHORTCUT',
            'no' => 'NO THANKS',
            'launch' => 'Launch ATC24 Radar after closing setup',
            'finish' => 'FINISH',
            'cancel' => 'CANCEL',
            'retry' => 'TRY AGAIN',
            'error_title' => 'Setup could not continue',
            'network_error' => 'The installer could not reach atc24radar.atasoft.xyz. Check your connection and try again.',
            'admin_error' => 'ATC24 Radar installs for every account in C:\\Program Files (x86) and needs administrator approval.',
            'already_running' => 'ATC24 Radar is still running.',
            'files_locked' => 'Setup could not replace the program files.',
            'legal' => 'By installing you agree to the Terms of Service and Privacy Policy.',
            'back' => 'BACK',
            'close' => 'CLOSE',
            'minimize' => 'MINIMIZE',
            'installed_at' => 'Installed in',
            'sign_in_hint' => 'Sign in with Discord inside the app. Your browser handles the account; the app never sees your password.',
        ],
    ];
}

function atasoft_desktop_migrate(): void
{
    static $done = false;
    if ($done) {
        return;
    }
    $done = true;
    $pdo = atasoft_auth_db();
    $pdo->exec("CREATE TABLE IF NOT EXISTS desktop_auth (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        state_hash TEXT NOT NULL UNIQUE,
        challenge TEXT NOT NULL,
        device TEXT NOT NULL DEFAULT '',
        user_id INTEGER,
        code_hash TEXT,
        poll_code_hash TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        authorized_at INTEGER NOT NULL DEFAULT 0,
        consumed_at INTEGER NOT NULL DEFAULT 0,
        delivered_at INTEGER NOT NULL DEFAULT 0,
        ip_hash TEXT NOT NULL DEFAULT ''
    )");
    // Older installs of this table exist only after v8.0.0. A host that
    // uploaded an early build and then updated in place can have a table with
    // fewer columns than this release expects. CREATE TABLE IF NOT EXISTS does
    // not add columns, so inspect and add each one before the indexes run.
    $columns = [];
    foreach ($pdo->query('PRAGMA table_info(desktop_auth)') ?: [] as $column) {
        if (is_array($column) && isset($column['name'])) {
            $columns[(string) $column['name']] = true;
        }
    }
    foreach ([
        'device' => "TEXT NOT NULL DEFAULT ''",
        'user_id' => 'INTEGER',
        'code_hash' => 'TEXT',
        'poll_code_hash' => 'TEXT',
        'authorized_at' => 'INTEGER NOT NULL DEFAULT 0',
        'consumed_at' => 'INTEGER NOT NULL DEFAULT 0',
        'delivered_at' => 'INTEGER NOT NULL DEFAULT 0',
        'ip_hash' => "TEXT NOT NULL DEFAULT ''",
    ] as $name => $definition) {
        if (!isset($columns[$name])) {
            try {
                $pdo->exec('ALTER TABLE desktop_auth ADD COLUMN ' . $name . ' ' . $definition);
            } catch (Throwable $e) {
                // Read-only storage: the endpoint returns JSON storage_unavailable
                // instead of a host 503, and the operator can fix permissions.
            }
        }
    }
    try {
        $pdo->exec('CREATE INDEX IF NOT EXISTS desktop_auth_code_idx ON desktop_auth(code_hash)');
        $pdo->exec('CREATE INDEX IF NOT EXISTS desktop_auth_expiry_idx ON desktop_auth(expires_at)');
    } catch (Throwable $e) {
        // Indexes are an optimisation; a partial old table can still read.
    }
}

function atasoft_desktop_json(array $payload, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

function atasoft_desktop_body(): array
{
    // Pairing bodies are a handful of hex fields. A hard cap keeps an
    // unauthenticated client from making PHP allocate a huge string first.
    $raw = file_get_contents('php://input', false, null, 0, 16385);
    if (!is_string($raw) || strlen($raw) > 16384) {
        return [];
    }
    $data = json_decode($raw, true);
    return is_array($data) ? $data : [];
}

function atasoft_desktop_is_hex(string $value, int $bytes): bool
{
    return strlen($value) === $bytes * 2 && preg_match('/^[a-f0-9]+$/', $value) === 1;
}

function atasoft_desktop_device_name(string $value): string
{
    $value = trim(preg_replace('/[\x00-\x1F\x7F]/u', '', $value) ?? '');
    $value = preg_replace('/\s+/', ' ', $value) ?? '';
    return substr($value !== '' ? $value : 'Windows PC', 0, 64);
}

/** Registers a sign-in attempt. Returns null when the input is not valid. */
function atasoft_desktop_start(string $challenge, string $state, string $device): ?array
{
    if (!atasoft_desktop_is_hex($challenge, 32) || !atasoft_desktop_is_hex($state, 16)) {
        return null;
    }
    atasoft_desktop_migrate();
    $pdo = atasoft_auth_db();
    $now = time();
    // One live attempt per browser/device is plenty; expired rows are swept
    // here so the table cannot grow without bound.
    $pdo->prepare('DELETE FROM desktop_auth WHERE expires_at < ?')->execute([$now - 86400]);
    $stmt = $pdo->prepare('INSERT OR REPLACE INTO desktop_auth
        (state_hash, challenge, device, created_at, expires_at, ip_hash)
        VALUES (?, ?, ?, ?, ?, ?)');
    $stmt->execute([
        atasoft_crypto_hash_hex($state),
        $challenge,
        atasoft_desktop_device_name($device),
        $now,
        $now + ATASOFT_DESKTOP_PAIR_TTL,
        function_exists('atasoft_auth_ip_hash') ? atasoft_auth_ip_hash() : '',
    ]);
    return [
        'state' => $state,
        'auth_url' => atasoft_desktop_origin() . '/desktop-auth?state=' . rawurlencode($state),
        'expires_at' => $now + ATASOFT_DESKTOP_PAIR_TTL,
    ];
}

function atasoft_desktop_pair_for_page(string $state): ?array
{
    if (!atasoft_desktop_is_hex($state, 16)) {
        return null;
    }
    atasoft_desktop_migrate();
    $stmt = atasoft_auth_db()->prepare('SELECT * FROM desktop_auth WHERE state_hash = ? LIMIT 1');
    $stmt->execute([atasoft_crypto_hash_hex($state)]);
    $row = $stmt->fetch();
    if (!is_array($row) || (int) $row['expires_at'] < time() || (int) $row['consumed_at'] > 0) {
        return null;
    }
    return $row;
}

function atasoft_desktop_authorize(int $userId, string $state): ?string
{
    if ($userId <= 0) {
        return null;
    }
    $row = atasoft_desktop_pair_for_page($state);
    if ($row === null || (int) $row['authorized_at'] > 0) {
        return null;
    }
    $code = atasoft_crypto_token(32);
    $now = time();
    $stmt = atasoft_auth_db()->prepare('UPDATE desktop_auth
        SET user_id = ?, code_hash = ?, authorized_at = ?, expires_at = ?
        WHERE id = ? AND consumed_at = 0');
    $stmt->execute([$userId, atasoft_crypto_hash_hex($code), $now, $now + ATASOFT_DESKTOP_CODE_TTL, (int) $row['id']]);
    if ($stmt->rowCount() !== 1) {
        return null;
    }
    return $code;
}

function atasoft_desktop_poll(string $state, string $verifier): ?array
{
    if (!atasoft_desktop_is_hex($state, 16) || !atasoft_desktop_is_hex($verifier, 32)) {
        return null;
    }
    atasoft_desktop_migrate();
    $stmt = atasoft_auth_db()->prepare('SELECT * FROM desktop_auth WHERE state_hash = ? LIMIT 1');
    $stmt->execute([atasoft_crypto_hash_hex($state)]);
    $row = $stmt->fetch();
    if (!is_array($row) || !hash_equals((string) $row['challenge'], atasoft_crypto_hash_hex($verifier))) {
        return null;
    }
    if ((int) $row['consumed_at'] > 0) {
        return ['status' => 'consumed'];
    }
    if ((int) $row['expires_at'] < time()) {
        return ['status' => 'expired'];
    }
    if ((int) $row['authorized_at'] <= 0) {
        return ['status' => 'pending'];
    }
    // The browser may have opened atc24radar:// already, in which case the app
    // is exchanging that code right now. Polling also has its own single-use
    // code so a blocked custom protocol can never strand the controller. Rotate
    // it on every poll: if the previous response was lost in transit, or the
    // exchange request failed, the app's next poll still receives a usable one.
    $pollCode = atasoft_crypto_token(32);
    $stmt = atasoft_auth_db()->prepare('UPDATE desktop_auth
        SET poll_code_hash = ?, delivered_at = ? WHERE id = ? AND consumed_at = 0');
    $stmt->execute([atasoft_crypto_hash_hex($pollCode), time(), (int) $row['id']]);
    return ['status' => 'ready', 'code' => $pollCode];
}

/**
 * Exchanges a one-time code + PKCE verifier for a normal revocable session.
 *
 * @return array<string, mixed>|null
 */
function atasoft_desktop_exchange(string $code, string $verifier, string $appVersion): ?array
{
    if (!atasoft_desktop_is_hex($code, 32) || !atasoft_desktop_is_hex($verifier, 32)) {
        return null;
    }
    atasoft_desktop_migrate();
    $pdo = atasoft_auth_db();
    $codeHash = atasoft_crypto_hash_hex($code);
    $stmt = $pdo->prepare('SELECT * FROM desktop_auth WHERE code_hash = ? OR poll_code_hash = ? LIMIT 1');
    $stmt->execute([$codeHash, $codeHash]);
    $row = $stmt->fetch();
    if (!is_array($row)) {
        return null;
    }
    if ((int) $row['consumed_at'] > 0 || (int) $row['expires_at'] < time()
        || (int) $row['authorized_at'] <= 0) {
        return null;
    }
    if (!hash_equals((string) $row['challenge'], atasoft_crypto_hash_hex($verifier))) {
        return null;
    }
    $consumed = $pdo->prepare('UPDATE desktop_auth SET consumed_at = ? WHERE id = ? AND consumed_at = 0');
    $consumed->execute([time(), (int) $row['id']]);
    if ($consumed->rowCount() !== 1) {
        return null;
    }

    $userId = (int) $row['user_id'];
    $userStmt = $pdo->prepare('SELECT * FROM users WHERE id = ?');
    $userStmt->execute([$userId]);
    $user = $userStmt->fetch();
    if (!is_array($user)) {
        return null;
    }
    if (!atasoft_auth_is_verified($user) || atasoft_auth_email_required($user) || atasoft_auth_consent_required($user)) {
        return null;
    }

    $session = atasoft_auth_session_create($userId);
    $pdo->prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?')
        ->execute([time() + ATASOFT_DESKTOP_SESSION_TTL, atasoft_auth_token_hash($session['token'])]);
    global $atasoftDesktopDevice;
    $atasoftDesktopDevice = (string) $row['device'];
    return [
        'ok' => true,
        'token' => $session['token'],
        'csrf' => $session['csrf'],
        'expires_at' => time() + ATASOFT_DESKTOP_SESSION_TTL,
        'user' => atasoft_auth_public_user($user),
        'device' => (string) $row['device'],
        'app_version' => $appVersion,
        'origin' => atasoft_desktop_origin(),
        'cookie_name' => atasoft_auth_cookie_name(),
    ];
}

/** True when a session token belongs to a live, fully verified account. */
function atasoft_desktop_session_user(string $token): ?array
{
    if (!preg_match('/^[a-f0-9]{64}$/', $token)) {
        return null;
    }
    $stmt = atasoft_auth_db()->prepare('SELECT u.* FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?');
    $stmt->execute([atasoft_auth_token_hash($token), time()]);
    $user = $stmt->fetch();
    return is_array($user) ? $user : null;
}
