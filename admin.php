<?php
// ATASOFT v6.1.8: the admin panel has its own password and its own login
// flag, so it does NOT go through the Discord page guard. Loading the auth
// bootstrap still gives it the session store and maintenance functions, but a
// missing, expired or unverified Discord session can no longer bounce the
// operator to /login (and from there to the radar) when they need the panel.
require_once __DIR__ . '/inc/auth/bootstrap.php';
require_once __DIR__ . '/inc/version.php';
require_once __DIR__ . '/inc/admin-sessions.php';
require_once __DIR__ . '/inc/maintenance.php';
require_once __DIR__ . '/inc/status.php';
require_once __DIR__ . '/inc/updates.php';
require_once __DIR__ . '/inc/admin-auth.php';
// The public API's application lifecycle lives here, so the operator approves,
// bans and rate-limits domains from this panel instead of a second admin app.
require_once __DIR__ . '/api/config/bootstrap.php';

/**
 * Build a Pacific wall-clock value from the date + 12-hour time controls.
 * The stored value is "YYYY-MM-DDTHH:MM" with a 24-hour hour; the label
 * converts it back to 12-hour AM/PM with PST or PDT.
 */
function atasoft_admin_time_parts(string $prefix): string
{
    return atasoft_time_from_parts(
        (string) ($_POST[$prefix . '_date'] ?? ''),
        (int) ($_POST[$prefix . '_hour'] ?? 12),
        (int) ($_POST[$prefix . '_minute'] ?? 0),
        (string) ($_POST[$prefix . '_ampm'] ?? 'PM')
    );
}

/** Echo the date + hour + minute + AM/PM controls for one Pacific time. */
function atasoft_admin_time_controls(string $prefix, string $date = '', int $hour = 12, int $minute = 0, string $meridiem = 'PM'): void
{
    ?>
    <div class="maintenance-time">
        <input type="date" id="<?= htmlspecialchars($prefix) ?>-date" name="<?= htmlspecialchars($prefix) ?>_date" value="<?= htmlspecialchars($date) ?>">
        <select name="<?= htmlspecialchars($prefix) ?>_hour" aria-label="Hour">
            <?php for ($h = 1; $h <= 12; $h++): ?>
                <option value="<?= $h ?>"<?= $h === $hour ? ' selected' : '' ?>><?= $h ?></option>
            <?php endfor; ?>
        </select>
        <span aria-hidden="true">:</span>
        <select name="<?= htmlspecialchars($prefix) ?>_minute" aria-label="Minute">
            <?php for ($m = 0; $m < 60; $m++): ?>
                <option value="<?= sprintf('%02d', $m) ?>"<?= $m === $minute ? ' selected' : '' ?>><?= sprintf('%02d', $m) ?></option>
            <?php endfor; ?>
        </select>
        <select name="<?= htmlspecialchars($prefix) ?>_ampm" aria-label="AM or PM">
            <option value="AM"<?= $meridiem === 'AM' ? ' selected' : '' ?>>AM</option>
            <option value="PM"<?= $meridiem === 'PM' ? ' selected' : '' ?>>PM</option>
        </select>
    </div>
    <?php
}

// ATASOFT ATC24 Radar - Admin panel.
//
// Lets an admin paste a logo URL in for each airline, without touching any
// 24data API code. This page ONLY reads/writes public/assets/airline-logos.json
// (a plain "ICAO" => "https://..." map) - it never calls 24data, never
// touches cache/, and the radar frontend only ever reads that JSON file, so
// there is nothing here that can affect the live feed, ATIS, or rate limits.
//
// The password is an Argon2id digest (bcrypt on a PHP build without Argon2),
// and it is NOT in this file. It is read from inc/admin-credentials.php, which
// is created on the server and is listed in .gitignore: this repository is
// public, a running deployment is not, and a published tree must contain no
// credential that unlocks either. To set or change it:
//   php tools/hash-admin-password.php --write
// The retired unsalted SHA-256 format is still verified so an existing server
// is never locked out, but a successful legacy sign-in asks for the rehash.
// A missing or malformed file is not a default password: the panel then refuses
// every login, so forgetting the file locks the page instead of opening it.

// ATASOFT security: the admin session is separate from the Discord session and
// is hardened on its own. Strict mode rejects a session id the server never
// issued (session fixation), and the cookie is HttpOnly, SameSite=Lax and
// Secure whenever the request arrived over HTTPS (directly or through the
// Cloudflare proxy).
$adminHttps = (!empty($_SERVER['HTTPS']) && strtolower((string) $_SERVER['HTTPS']) !== 'off')
    || strtolower((string) ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https'
    || (isset($_SERVER['HTTP_CF_VISITOR']) && strpos((string) $_SERVER['HTTP_CF_VISITOR'], 'https') !== false);
ini_set('session.use_strict_mode', '1');
session_set_cookie_params([
    'lifetime' => 0,
    'path' => '/',
    'secure' => $adminHttps,
    'httponly' => true,
    'samesite' => 'Lax',
]);
session_start();

$ADMIN_PASSWORD_HASH = atasoft_admin_password_hash();

const LOGOS_FILE = __DIR__ . '/public/assets/airline-logos.json';
const AIRCRAFT_IMAGES_FILE = __DIR__ . '/public/assets/aircraft-images.json';

// carrier-key => [display name, ICAO] - kept in sync with
// src/data/AirlineMap.js + src/data/CallsignMap.js (GA "private owner"
// passthrough callsigns are intentionally left out; they aren't airlines).
$AIRLINES = [
    'Shamrock'        => ['Aer Lingus', 'EIN'],
    'Air Canadian'    => ['Air Canada', 'ACA'],
    'Americano'       => ['American Airlines', 'AAL'],
    'Speedbird'       => ['British Airways', 'BAW'],
    'Belta'           => ['Delta Air Lines', 'DAL'],
    'Hard'            => ['easyJet', 'EZY'],
    'JetBloo'         => ['JetBlue Airways', 'JBU'],
    'Oantas'          => ['Qantas', 'QFA'],
    'Oatari'          => ['Qatar Airways', 'QTR'],
    'Scandialien'     => ['Scandinavian Airlines', 'SAS'],
    'Sprit Wings'     => ['Spirit Airlines', 'NKS'],
    'Turkey'          => ['Turkish Airlines', 'THY'],
    'BizzAir'         => ['Ryanair Sun', 'RYS'],
    'AirFrans'        => ['Air France', 'AFR'],
    'Doncor'          => ['Condor', 'CFG'],
    'PolKot'          => ['LOT Polish Airlines', 'LOT'],
    'Lifthansa'       => ['Lufthansa', 'DLH'],
    'Emarates'        => ['Emirates', 'UAE'],
    'KoreenAir'       => ['Korean Air', 'KAL'],
    'Channex'         => ['Jet2', 'EXS'],
    'Byanair'         => ['Ryanair', 'RYR'],
    'Northeast'       => ['Southwest Airlines', 'SWA'],
    'TomJet'          => ['TUI Airways', 'TOM'],
    'KLN'             => ['KLM Royal Dutch Airlines', 'KLM'],
    'AirBalistic'     => ['airBaltic', 'BTI'],
    'Singadoor'       => ['Singapore Airlines', 'SIA'],
    'Cafey'           => ['Cathay Pacific', 'CPA'],
    'Thay'            => ['Thai Airways', 'THA'],
    'OldZealand'      => ['Air New Zealand', 'ANZ'],
    'BetiAirlines'    => ['New York Air', 'NYT'],
    'Bliss'           => ['Swiss International Air Lines', 'SWR'],
    'Reunited'        => ['United Airlines', 'UAL'],
    'Vulcan'          => ['Waddington Air Depot', 'WAD'],
    'Supertransport'  => ['British Global Aviation', 'BGA'],
    'Jersey'          => ['flybe', 'BEE'],
    'Tedex'           => ['FedEx Express', 'FDX'],
    'Sus'             => ['UPS Airlines', 'UPS'],
    'Worldstar'       => ['DHL Aviation', 'DHV'],
    'GolfPapaGolf'    => ['Golf Papa Golf', 'GPG'],
    'Bepsi'           => ['Air France', 'AFR'],
    'Antonov Bureau'  => ['Antonov Design Bureau', 'ADB'],
    'Clipper'         => ['Pan Am', 'PAA'],
    'IDERIA'          => ['Iberia', 'IBE'],
    'Broadsword'      => ['Broadsword Airways', 'BRO'],
    'STAFFBOI'        => ['Pacific Coastal Airlines', 'PTC'],
    'CEDU AIR'        => ['Cebu Pacific', 'CEB'],
    'AEROFLAT'        => ['Aeroflot', 'AFL'],
    'AZOL'            => ['Azul Brazilian Airlines', 'AZU'],
    'Etihad'          => ['Etihad Airways', 'ETD'],
    'Philippine'      => ['Philippine Airlines', 'PAL'],
    'Air Arabia'      => ['Air Arabia', 'ABY'],
    'Sunturk'         => ['Pegasus Airlines', 'PGT'],
    'Anatolia'        => ['AnadoluJet', 'TKJ'],
    'Alaska'          => ['Alaska Airlines', 'ASA'],
];

function atasoft_load_logos(): array {
    if (!file_exists(LOGOS_FILE)) return [];
    $data = json_decode((string) file_get_contents(LOGOS_FILE), true);
    return is_array($data) ? $data : [];
}

// Admin-managed aircraft images. Each record is matched on the radar by
// airline (ICAO, IATA, radio callsign or name) and, when set, aircraft model.
// A record with no model is the airline's default image.
function atasoft_load_aircraft_images(): array {
    if (!file_exists(AIRCRAFT_IMAGES_FILE)) return [];
    $data = json_decode((string) file_get_contents(AIRCRAFT_IMAGES_FILE), true);
    return is_array($data) ? array_values(array_filter($data, 'is_array')) : [];
}

// The world airline picker is generated from src/data/AirlineRegistry.js (the
// same records the radar matches against). Free-text entry stays available for
// a carrier outside the list.
function atasoft_load_airline_registry(): array {
    $file = __DIR__ . '/public/assets/airline-registry.json';
    if (!is_readable($file)) return [];
    $data = json_decode((string) file_get_contents($file), true);
    return is_array($data) ? array_values(array_filter($data, 'is_array')) : [];
}

function atasoft_is_logged_in(): bool {
    return !empty($_SESSION['atasoft_admin']);
}

// ATASOFT v8.6.2: Post/Redirect/Get. The panel used to answer a successful
// POST by rendering the page itself, so a reload (F5) re-sent the same form
// and opened another status record every time. A success now answers with a
// 303 to a fresh GET; the message travels once in the session.
function atasoft_admin_flash(string $message, bool $saved = false, string $anchor = ''): void {
    $_SESSION['atasoft_admin_flash'] = ['message' => $message, 'saved' => $saved, 'at' => time()];
    if (!headers_sent()) {
        header('Location: /admin' . $anchor, true, 303);
    }
    exit;
}

$error = null;
$saved = false;
$adminMessage = '';
$redirectAnchor = '';
// The message from the request that just finished. It is consumed once, so a
// reload shows a clean page and cannot repeat the action behind that message.
$adminFlash = $_SESSION['atasoft_admin_flash'] ?? null;
unset($_SESSION['atasoft_admin_flash']);
if (is_array($adminFlash) && (time() - (int) ($adminFlash['at'] ?? 0)) < 300) {
    $adminMessage = (string) ($adminFlash['message'] ?? '');
    $saved = !empty($adminFlash['saved']);
}
// ATASOFT security: a session created before the CSRF token existed gets one
// on its next page load, so the sign-out form can never be un-protected.
if (atasoft_is_logged_in() && empty($_SESSION['atasoft_csrf'])) {
    $_SESSION['atasoft_csrf'] = bin2hex(random_bytes(16));
}
$maintenance = atasoft_maintenance_read();
// ATASOFT v6.1.8: the public status register, open records first.
atasoft_status_sync_maintenance();
// Anti-copy: a copy an older build already stored is dropped the moment the
// panel loads, keeping the original of each event, so a reload never shows it.
$statusAutoCleaned = atasoft_status_autoclean();
if ($statusAutoCleaned > 0) {
    $adminMessage = trim($adminMessage . ' Removed ' . $statusAutoCleaned . ' duplicate status record'
        . ($statusAutoCleaned === 1 ? '' : 's') . '; the original of each event was kept.');
}
$statusEvents = atasoft_status_all();
$statusOpen = atasoft_status_open();
$announcement = atasoft_announcement_read();
$operatorState = atasoft_operator_state_read();
$latestRelease = atasoft_latest_update();
$latestReleaseVersion = (string) ($latestRelease['version'] ?? '');

if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['password']) && !isset($_POST['action'])) {
    if (!atasoft_admin_configured((string) $ADMIN_PASSWORD_HASH)) {
        $error = 'This server has no admin password configured yet - see inc/admin-credentials.php.';
    } elseif (!atasoft_auth_rate_limit('admin_login:' . atasoft_auth_ip_hash(), 8, 300)) {
        // ATASOFT security: eight password attempts per address in five
        // minutes. The store is the site's own SQLite limiter.
        usleep(350000);
        $error = 'Too many sign-in attempts. Wait five minutes and try again.';
    } else {
        $check = atasoft_admin_verify((string) ($_POST['password'] ?? ''), (string) $ADMIN_PASSWORD_HASH);
        if ($check['ok']) {
            // A successful sign-in always gets a new session id, so an id planted
            // before sign-in can never become an authenticated session.
            session_regenerate_id(true);
            $_SESSION['atasoft_admin'] = true;
            $_SESSION['atasoft_csrf'] = bin2hex(random_bytes(16));
            if ($check['legacy']) {
                $adminMessage = 'This password still uses the retired unsalted SHA-256 digest. '
                    . 'Run "php tools/hash-admin-password.php --write" on the server to store an Argon2id digest.';
            } elseif ($check['needs_rehash']) {
                $adminMessage = 'This password digest uses older parameters. '
                    . 'Run "php tools/hash-admin-password.php --write" to refresh it.';
            }
        } else {
            // ATASOFT security: a fixed cost per failed attempt, so guessing is
            // slow even before the counter above is exhausted.
            usleep(350000);
            $error = 'Wrong password.';
        }
    }
}

if ($_SERVER['REQUEST_METHOD'] === 'POST' && ($_POST['action'] ?? '') === 'logout') {
    // ATASOFT security: signing out is a state change and carries the same
    // per-session token as every other admin action. An anonymous POST is
    // harmless (there is nothing to destroy) and keeps working.
    $adminCsrf = (string) ($_SESSION['atasoft_csrf'] ?? '');
    $sentCsrf = (string) ($_POST['csrf'] ?? '');
    if (atasoft_is_logged_in() && ($adminCsrf === '' || !hash_equals($adminCsrf, $sentCsrf))) {
        $error = 'Your session expired - sign out was refused. Reload the panel and try again.';
    } else {
        $_SESSION = [];
        session_destroy();
        header('Location: /admin');
        exit;
    }
}

if (atasoft_is_logged_in() && $_SERVER['REQUEST_METHOD'] === 'POST'
    && in_array((string) ($_POST['action'] ?? ''), ['maintenance_save', 'maintenance_announce', 'announce_update', 'admin_announce', 'status_create', 'status_update', 'status_resolve',
        'status_delete', 'status_delete_all', 'status_dedupe',
        'api_approve', 'api_reject', 'api_revoke', 'api_ban', 'api_unban', 'api_rate', 'api_rate_reset'], true)) {
    $adminAction = (string) ($_POST['action'] ?? '');
    if (!hash_equals((string) ($_SESSION['atasoft_csrf'] ?? ''), (string) ($_POST['csrf'] ?? ''))) {
        $error = 'Your session expired - please try again.';
    } elseif ($adminAction === 'maintenance_save') {
        $wasEnabled = !empty($maintenance['enabled']);
        $enabled = isset($_POST['maintenance_enabled']);
        $reason = trim((string) ($_POST['maintenance_reason'] ?? ''));
        $eta = atasoft_admin_time_parts('maintenance_eta');
        $etaValid = $eta === '' || (preg_match('/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/', $eta) === 1
            && atasoft_time_parse($eta) > 0);
        if (strlen($reason) > 500) {
            $error = 'The maintenance reason must be 500 characters or fewer.';
        } elseif (!$etaValid) {
            $error = 'Enter a valid estimated completion date and time.';
        } elseif ($enabled && $reason === '') {
            $error = 'Add a reason before enabling maintenance mode.';
        } else {
            $next = $maintenance;
            $next['enabled'] = $enabled;
            $next['reason'] = $reason;
            $next['eta'] = $eta;
            if ($enabled) {
                if (!$wasEnabled || (int) $next['started_at'] <= 0) {
                    $next['started_at'] = time();
                }
            }
            if (!atasoft_maintenance_write($next)) {
                $error = 'The maintenance state could not be saved. Check that storage/ is writable.';
            } else {
                $maintenance = atasoft_maintenance_read();
                $adminMessage = $enabled
                    ? 'Maintenance mode is ON. Every page now serves the maintenance screen at its own URL.'
                    : 'Maintenance mode is OFF. All pages are available again.';
                if ($enabled && !$wasEnabled) {
                    $notice = atasoft_maintenance_send_notice();
                    $maintenance = atasoft_maintenance_read();
                    if ($notice['ok']) {
                        $adminMessage .= ' The Discord maintenance notice was posted.';
                    } else {
                        $error = 'Maintenance is on, but the Discord notice failed: ' . $notice['error'];
                    }
                } elseif (!$enabled && $wasEnabled) {
                    $restored = atasoft_maintenance_send_restored();
                    $maintenance = atasoft_maintenance_read();
                    if ($restored['ok']) {
                        $adminMessage .= ' The Discord "radar back online" notice was posted.';
                    } else {
                        $adminMessage .= ' The radar is open, but the Discord "back online" notice failed: ' . $restored['error'];
                    }
                }
                // v6.1.8: the public status register follows the switch, so
                // /status shows the same window the radar screen shows.
                atasoft_status_sync_maintenance();
            }
        }
    } elseif ($adminAction === 'status_create') {
        $result = atasoft_status_create([
            'title' => (string) ($_POST['status_title'] ?? ''),
            'type' => (string) ($_POST['status_type'] ?? 'incident'),
            'severity' => (string) ($_POST['status_severity'] ?? 'minor'),
            'state' => (string) ($_POST['status_state'] ?? 'ongoing'),
            'summary' => (string) ($_POST['status_summary'] ?? ''),
            'affected' => (string) ($_POST['status_affected'] ?? ''),
            'started_at' => atasoft_admin_time_parts('status_started'),
            'expected_end' => atasoft_admin_time_parts('status_expected'),
        ]);
        $redirectAnchor = '#status-register';
        if ($result['ok'] && !empty($result['duplicate'])) {
            $adminMessage = 'A live record already covers this event (' . (string) $result['event']['id'] . '). No copy was created.';
        } elseif ($result['ok']) {
            $adminMessage = 'Status record ' . (string) $result['event']['id'] . ' is live at /status/' . (string) $result['event']['id'] . '.';
        } else {
            $error = $result['error'];
        }
    } elseif ($adminAction === 'status_update' || $adminAction === 'status_resolve') {
        $redirectAnchor = '#status-register';
        $statusId = strtoupper(trim((string) ($_POST['status_id'] ?? '')));
        $existing = atasoft_status_find($statusId);
        if ($existing === null) {
            $error = 'That status reference does not exist.';
        } elseif ($adminAction === 'status_resolve') {
            $resolved = atasoft_status_resolve($statusId, (string) ($_POST['status_note'] ?? ''));
            if ($resolved['ok']) {
                $adminMessage = 'Status record ' . $statusId . ' is resolved and published on /status.';
            } else {
                $error = $resolved['error'];
            }
        } else {
            $updated = atasoft_status_update_event($statusId, [
                'title' => (string) ($_POST['status_title'] ?? $existing['title']),
                'type' => (string) ($_POST['status_type'] ?? $existing['type']),
                'severity' => (string) ($_POST['status_severity'] ?? $existing['severity']),
                'state' => (string) ($_POST['status_state'] ?? $existing['state']),
                'summary' => (string) ($_POST['status_summary'] ?? $existing['summary']),
                'affected' => (string) ($_POST['status_affected'] ?? implode(', ', (array) $existing['affected'])),
                'started_at' => (string) ($_POST['status_started'] ?? atasoft_time_input((int) $existing['started_at'])),
                'expected_end' => (string) ($_POST['status_expected'] ?? atasoft_time_input((int) $existing['expected_end'])),
                'note' => (string) ($_POST['status_note'] ?? ''),
            ]);
            if ($updated['ok']) {
                $adminMessage = 'Status record ' . $statusId . ' was updated and its timeline has a new line.';
            } else {
                $error = $updated['error'];
            }
        }
    } elseif ($adminAction === 'status_delete') {
        $redirectAnchor = '#status-register';
        $deleted = atasoft_status_delete((string) ($_POST['status_id'] ?? ''));
        if ($deleted['ok']) {
            $adminMessage = 'Status record ' . (string) $deleted['event']['id'] . ' was deleted from the register.';
        } else {
            $error = $deleted['error'];
        }
    } elseif ($adminAction === 'status_dedupe') {
        $redirectAnchor = '#status-register';
        $cleanup = atasoft_status_dedupe();
        if (!$cleanup['ok']) {
            $error = $cleanup['error'];
        } elseif ($cleanup['removed'] > 0) {
            $adminMessage = 'Removed ' . $cleanup['removed'] . ' duplicate record' . ($cleanup['removed'] === 1 ? '' : 's')
                . '. The original of each event was kept (' . $cleanup['after'] . ' records left).';
        } else {
            $adminMessage = 'No duplicate records were found. ' . $cleanup['before'] . ' record' . ($cleanup['before'] === 1 ? '' : 's') . ' stored.';
        }
    } elseif ($adminAction === 'status_delete_all') {
        $redirectAnchor = '#status-register';
        if ((string) ($_POST['confirm_delete_all'] ?? '') !== 'yes') {
            $error = 'Tick the confirmation box before deleting every status record.';
        } else {
            $wiped = atasoft_status_delete_all();
            if (!$wiped['ok']) {
                $error = $wiped['error'];
            } else {
                $adminMessage = 'Deleted all ' . $wiped['removed'] . ' status record' . ($wiped['removed'] === 1 ? '' : 's') . '. The register is empty.';
            }
        }
    } elseif (in_array($adminAction, ['api_approve', 'api_reject', 'api_revoke', 'api_ban', 'api_unban', 'api_rate', 'api_rate_reset'], true)) {
        $apiAppId = (int) ($_POST['app_id'] ?? 0);
        if ($apiAppId <= 0) {
            $error = 'Choose an application first.';
        } elseif ($adminAction === 'api_ban') {
            $apiResult = atasoft_api_admin_ban(
                $apiAppId,
                (int) ($_POST['ban_hours'] ?? 24),
                (string) ($_POST['ban_reason'] ?? ''),
                null
            );
            if ($apiResult['ok']) {
                $adminMessage = $apiResult['message'];
            } else {
                $error = $apiResult['error'];
            }
        } elseif ($adminAction === 'api_unban') {
            $apiResult = atasoft_api_admin_unban($apiAppId, null);
            if ($apiResult['ok']) {
                $adminMessage = $apiResult['message'];
            } else {
                $error = $apiResult['error'];
            }
        } elseif ($adminAction === 'api_rate' || $adminAction === 'api_rate_reset') {
            $apiSeconds = $adminAction === 'api_rate_reset' ? null : (int) ($_POST['rate_seconds'] ?? 0);
            $apiResult = atasoft_api_admin_set_rate($apiAppId, $apiSeconds, null);
            if ($apiResult['ok']) {
                $adminMessage = $apiResult['message'];
            } else {
                $error = $apiResult['error'];
            }
        } else {
            $apiTargets = ['api_approve' => 'approved', 'api_reject' => 'rejected', 'api_revoke' => 'revoked'];
            $apiResult = atasoft_api_admin_set_status($apiAppId, $apiTargets[$adminAction], null);
            if ($apiResult['ok']) {
                $adminMessage = $apiResult['message'];
            } else {
                $error = $apiResult['error'];
            }
        }
    } elseif ($adminAction === 'maintenance_announce') {
        if (empty($maintenance['enabled'])) {
            $error = 'Enable maintenance mode before posting its Discord notice.';
        } else {
            $notice = atasoft_maintenance_send_notice();
            $maintenance = atasoft_maintenance_read();
            if ($notice['ok']) {
                $adminMessage = 'The maintenance Discord notice was posted.';
            } else {
                $error = 'The maintenance Discord notice failed: ' . $notice['error'];
            }
        }
    } elseif ($adminAction === 'announce_update') {
        if (!$latestRelease) {
            $error = 'There is no current release note to announce.';
        } else {
            $force = isset($_POST['force_announcement']);
            $announce = atasoft_update_send_announcement($latestRelease, $force);
            $announcement = atasoft_announcement_read();
            if ($announce['skipped']) {
                $adminMessage = 'v' . $latestReleaseVersion . ' was already announced. Use the re-send button only when a repeat is deliberate.';
            } elseif ($announce['ok']) {
                $adminMessage = 'The v' . $latestReleaseVersion . ' announcement was posted to Discord.';
            } else {
                $error = 'The release announcement failed: ' . $announce['error'];
            }
        }
    } elseif ($adminAction === 'admin_announce') {
        $message = trim((string) ($_POST['announcement_message'] ?? ''));
        $length = function_exists('mb_strlen') ? mb_strlen($message, 'UTF-8') : strlen($message);
        if ($message === '') {
            $error = 'Type the announcement before posting it.';
        } elseif ($length > 1500) {
            $error = 'The announcement must be 1500 characters or fewer.';
        } else {
            $announce = atasoft_operator_send_announcement($message);
            $operatorState = atasoft_operator_state_read();
            if ($announce['ok']) {
                $adminMessage = 'The operator announcement was posted to Discord and the announcement role was pinged.';
            } else {
                $error = 'The operator announcement failed: ' . $announce['error'];
            }
        }
    }
}

// Answer a successful action with a redirect instead of a rendered page: the
// browser cannot re-send it on reload, so one click stays one record.
if ($_SERVER['REQUEST_METHOD'] === 'POST' && $error === null && $adminMessage !== '') {
    atasoft_admin_flash($adminMessage, false, $redirectAnchor);
}

if (atasoft_is_logged_in() && $_SERVER['REQUEST_METHOD'] === 'POST' && ($_POST['action'] ?? '') === 'save') {
    if (!hash_equals($_SESSION['atasoft_csrf'] ?? '', $_POST['csrf'] ?? '')) {
        $error = 'Your session expired - please try again.';
    } else {
        $logos = [];
        foreach ((array) ($_POST['logo'] ?? []) as $icao => $url) {
            $icao = strtoupper(trim((string) $icao));
            $url = trim((string) $url);
            if ($url === '') continue;
            if (!preg_match('/^https?:\/\//i', $url) || !filter_var($url, FILTER_VALIDATE_URL)) {
                $error = "Not a usable link (must start with http/https): {$icao}";
                continue;
            }
            $logos[$icao] = $url;
        }
        // Freeform extra ICAO row, for an airline not in the list below.
        $extraIcao = strtoupper(trim((string) ($_POST['extra_icao'] ?? '')));
        $extraUrl  = trim((string) ($_POST['extra_logo'] ?? ''));
        if ($extraIcao !== '' && $extraUrl !== '') {
            if (preg_match('/^[A-Z0-9]{2,4}$/', $extraIcao) && preg_match('/^https?:\/\//i', $extraUrl) && filter_var($extraUrl, FILTER_VALIDATE_URL)) {
                $logos[$extraIcao] = $extraUrl;
            } else {
                $error = 'The extra row needs a valid ICAO code and link.';
            }
        }

        if ($error === null) {
            $dir = dirname(LOGOS_FILE);
            if (!is_dir($dir)) @mkdir($dir, 0755, true);
            $lock = fopen(LOGOS_FILE . '.lock', 'c');
            if ($lock && flock($lock, LOCK_EX)) {
                file_put_contents(LOGOS_FILE, json_encode($logos, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES), LOCK_EX);
                flock($lock, LOCK_UN);
                fclose($lock);
            }
            $saved = true;
        }
    }
}

if (atasoft_is_logged_in() && $_SERVER['REQUEST_METHOD'] === 'POST' && ($_POST['action'] ?? '') === 'save_aircraft_images') {
    if (!hash_equals($_SESSION['atasoft_csrf'] ?? '', $_POST['csrf'] ?? '')) {
        $error = 'Your session expired - please try again.';
    } else {
        $images = atasoft_load_aircraft_images();
        $delete = array_map('intval', (array) ($_POST['delete_image'] ?? []));
        if ($delete) {
            $images = array_values(array_filter($images, static function ($entry, $index) use ($delete) {
                return !in_array($index, $delete, true);
            }, ARRAY_FILTER_USE_BOTH));
        }

        $airline = strtoupper(trim((string) ($_POST['image_airline'] ?? '')));
        $model = strtoupper(trim((string) ($_POST['image_model'] ?? '')));
        $url = trim((string) ($_POST['image_url'] ?? ''));
        $credit = trim((string) ($_POST['image_credit'] ?? ''));
        if ($airline !== '' || $url !== '') {
            if (!preg_match('/^[A-Z0-9][A-Z0-9 .&\'\/\-]{1,39}$/', $airline)) {
                $error = 'Enter an airline ICAO, IATA, callsign or name (2-40 letters/numbers).';
            } elseif (!preg_match('/^https?:\/\//i', $url) || !filter_var($url, FILTER_VALIDATE_URL)) {
                $error = 'The image must be a public http/https URL.';
            } elseif (strlen($model) > 40) {
                $error = 'The model must be 40 characters or fewer.';
            } elseif (strlen($credit) > 120) {
                $error = 'The credit line must be 120 characters or fewer.';
            } elseif (count($images) >= 500) {
                $error = 'The image library is full (500 records). Delete an old image first.';
            } else {
                $replaced = false;
                foreach ($images as &$entry) {
                    if (strtoupper((string) ($entry['airline'] ?? '')) === $airline
                        && strtoupper((string) ($entry['model'] ?? '')) === $model) {
                        $entry['url'] = $url;
                        $entry['credit'] = $credit;
                        $entry['added_at'] = time();
                        $replaced = true;
                        break;
                    }
                }
                unset($entry);
                if (!$replaced) {
                    $images[] = [
                        'airline' => $airline,
                        'model' => $model,
                        'url' => $url,
                        'credit' => $credit,
                        'added_at' => time(),
                    ];
                }
            }
        }

        if ($error === null) {
            $dir = dirname(AIRCRAFT_IMAGES_FILE);
            if (!is_dir($dir)) @mkdir($dir, 0755, true);
            $lock = fopen(AIRCRAFT_IMAGES_FILE . '.lock', 'c');
            if ($lock && flock($lock, LOCK_EX)) {
                file_put_contents(AIRCRAFT_IMAGES_FILE, json_encode($images, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES), LOCK_EX);
                flock($lock, LOCK_UN);
                fclose($lock);
            }
            $saved = true;
            $adminMessage = 'Aircraft image library saved. The radar picks it up within 60 seconds.';
        }
    }
}

if ($_SERVER['REQUEST_METHOD'] === 'POST' && $error === null && $saved) {
    atasoft_admin_flash($adminMessage, true, '');
}

$currentLogos = atasoft_load_logos();
$currentAircraftImages = atasoft_load_aircraft_images();
$worldAirlines = atasoft_load_airline_registry();
$csrf = $_SESSION['atasoft_csrf'] ?? '';
$appVersion = atasoft_version();
// Public API applications and their aggregate usage. Read-only here except for
// the explicit operator actions below; the developer dashboard never sees
// admin_note or moderation history.
$apiApps = [];
$apiStats = ['apps' => 0, 'approved' => 0, 'pending' => 0, 'rejected' => 0, 'revoked' => 0, 'banned' => 0, 'requests_today' => 0, 'requests_total' => 0];
if (atasoft_is_logged_in()) {
    $apiApps = atasoft_api_admin_apps(100);
    $apiStats = atasoft_api_admin_stats();
}
$apiAudit = [];
if (atasoft_is_logged_in()) {
    try {
        $apiAudit = atasoft_api_db()->query('SELECT ts, event, app_id, user_id FROM api_audit ORDER BY id DESC LIMIT 10')->fetchAll();
    } catch (Throwable $e) {
        $apiAudit = [];
    }
}
$sessionOverview = atasoft_is_logged_in()
    ? atasoft_admin_session_overview()
    : ['ok' => false, 'error' => 'Sign in to view sessions.', 'total_users' => 0, 'active_sessions' => 0, 'users' => [], 'live_users' => 0];
?>
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>ATASOFT ATC24 Radar - Admin</title>
<?php require_once __DIR__ . '/inc/asset-version.php'; ?>
<meta name="atasoft-asset-version" content="<?= htmlspecialchars(atasoft_asset_version()) ?>">
<?php require __DIR__ . '/inc/fonts.php'; ?>
<link rel="stylesheet" href="<?= htmlspecialchars(atasoft_asset_url('public/style.css')) ?>">
<style>
    html, body { overflow: auto; display: block; height: auto; }
    body { padding: 24px; font-family: var(--font-ui); color: var(--text); }
    .admin-wrap { max-width: 980px; margin: 0 auto; }
    .admin-card { background: var(--panel); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 20px 24px; margin-bottom: 16px; }
    .admin-card h1 { font-size: 1.1em; margin: 0 0 4px; }
    .admin-card p.sub { color: var(--text-dim); font-size: 0.85em; margin: 0 0 16px; }
    .admin-sessions-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
    .admin-sessions-head p.sub { margin-bottom: 0; }
    .admin-build { display: inline-flex; align-items: center; white-space: nowrap; color: var(--accent-2);
        border: 1px solid var(--border); border-radius: var(--radius-pill); padding: 3px 9px;
        font-family: var(--font-data); font-size: 0.68em; letter-spacing: 0.04em; }
    .admin-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin: 16px 0; }
    .admin-stat { background: var(--panel-deep); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 10px 12px; }
    .admin-stat span { display: block; color: var(--text-dim); font-size: 0.72em; margin-bottom: 3px; }
    .admin-stat b { font-family: var(--font-data); font-size: 1.35em; }
    .admin-table-wrap { overflow-x: auto; margin-top: 12px; }
    .admin-table { width: 100%; min-width: 720px; border-collapse: collapse; font-size: 0.84em; }
    .admin-table th { text-align: left; color: var(--text-dim); font-size: 0.72em; font-weight: 600;
        text-transform: uppercase; letter-spacing: 0.05em; padding: 0 10px 8px; border-bottom: 1px solid var(--border); }
    .admin-table td { padding: 10px; border-bottom: 1px solid var(--border); vertical-align: middle; }
    .admin-table tr:last-child td { border-bottom: none; }
    .admin-pilot { display: flex; align-items: center; gap: 9px; min-width: 170px; }
    .admin-pilot img { width: 34px; height: 34px; border-radius: 50%; object-fit: cover; background: var(--panel-hover); flex-shrink: 0; }
    .admin-pilot b { display: block; font-size: 0.95em; }
    .admin-pilot span, .admin-cell-sub { display: block; color: var(--text-dim); font-size: 0.78em; margin-top: 2px; }
    .admin-cell-sub { margin-top: 3px; }
    .session-live { display: inline-block; border-radius: var(--radius-pill); padding: 2px 8px;
        font-size: 0.68em; font-weight: 700; letter-spacing: 0.06em; }
    .session-live.is-live { color: #071b12; background: var(--success); }
    .session-live.is-idle { color: var(--text-dim); background: var(--panel-hover); }
    .session-seen { display: block; color: var(--text-dim); font-size: 0.76em; margin-top: 4px; white-space: nowrap; }
    .admin-refresh { color: var(--accent-2); font-size: 0.8em; text-decoration: none; }
    .admin-refresh:hover { text-decoration: underline; }
    .api-admin-pill { display:inline-block; border-radius:var(--radius-pill); padding:2px 8px; font-size:.68em; font-weight:700; letter-spacing:.05em; text-transform:uppercase; }
    .api-admin-approved { color:#071b12; background:var(--success); }
    .api-admin-pending { color:#1b1204; background:var(--warning, #e0a23a); }
    .api-admin-rejected, .api-admin-revoked { color:#fff; background:var(--danger); }
    .api-admin-banned { color:#1b1204; background:#f08a3c; }
    .api-admin-domain { font-family:var(--font-data); color:var(--accent-2); font-size:.86em; }
    .api-admin-actions { display:flex; gap:6px; flex-wrap:wrap; align-items:center; }
    .api-admin-actions form { display:flex; gap:4px; align-items:center; }
    .api-admin-actions input[type=number] { width:64px; padding:5px 6px; font-size:.84em; }
    .api-admin-actions input[type=text] { width:118px; padding:5px 6px; font-size:.84em; }
    .api-admin-actions button { padding:5px 9px; font-size:.76em; }
    @media (max-width: 720px) { .admin-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    label { display: block; font-size: 0.85em; color: var(--text-dim); margin-bottom: 4px; }
    input[type=password], input[type=text], input[type=url], input[type=date], textarea {
        width: 100%; box-sizing: border-box; background: var(--panel-deep); border: 1px solid var(--border);
        border-radius: var(--radius-sm); color: var(--text); padding: 8px 10px; font-family: var(--font-data); font-size: 0.9em;
    }
    textarea { min-height: 82px; resize: vertical; line-height: 1.5; }
    input:focus, textarea:focus { outline: none; border-color: var(--accent); }
    .maintenance-toggle { display: flex; align-items: center; gap: 9px; color: var(--text);
        font-size: 0.9em; font-weight: 600; margin: 4px 0 16px; }
    .maintenance-toggle input { width: 17px; height: 17px; accent-color: var(--accent); }
    .maintenance-state { display: inline-flex; align-items: center; gap: 7px; padding: 4px 10px;
        border-radius: var(--radius-pill); font-size: 0.7em; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; }
    .maintenance-state.on { color: #1b1204; background: var(--warning, #e0a23a); }
    .maintenance-state.off { color: var(--text-dim); background: var(--panel-hover); }
    .maintenance-grid { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(160px, .7fr); gap: 12px; margin-bottom: 12px; }
    .maintenance-grid .field { min-width: 0; }
    .maintenance-time { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
    .maintenance-time input[type="date"] { flex: 1 1 150px; min-width: 0; }
    .maintenance-time select { width: auto; min-width: 62px; }
    .maintenance-note { color: var(--text-dim); font-size: 0.8em; line-height: 1.55; margin: 8px 0 0; }
    .announcement-version { font-family: var(--font-data); color: var(--accent-2); }
    .button-row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-top: 14px; }
    @media (max-width: 620px) { .maintenance-grid { grid-template-columns: 1fr; } }
    button { background: var(--accent); color: #0b0e1e; border: none; border-radius: var(--radius-sm);
        padding: 9px 18px; font-family: var(--font-ui); font-weight: 600; cursor: pointer; font-size: 0.9em; }
    button.secondary { background: var(--panel-hover); color: var(--text); }
    .row { display: flex; gap: 10px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--border); }
    .row:last-of-type { border-bottom: none; }
    .row .name { flex: 1; min-width: 0; }
    .row .name b { display: block; font-size: 0.92em; }
    .row .name span { color: var(--text-dim); font-size: 0.78em; }
    .row .field { flex: 1.3; }
    .row img.preview { width: 26px; height: 26px; object-fit: contain; border-radius: 4px; background: var(--panel-hover); flex-shrink: 0; }
    .msg { padding: 10px 14px; border-radius: var(--radius-sm); margin-bottom: 16px; font-size: 0.88em; }
    .msg.ok { background: rgba(79,230,179,0.12); color: var(--success); border: 1px solid rgba(79,230,179,0.3); }
    .msg.err { background: rgba(255,95,109,0.12); color: var(--danger); border: 1px solid rgba(255,95,109,0.3); }
    .top-actions { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }
    .logo-hdr { font-size: 0.7em; color: var(--text-dim); text-transform: uppercase; letter-spacing: .05em; }
</style>
</head>
<body>
<div class="admin-wrap">

<a class="admin-brand" href="/" title="ATC24 Radar by ATASOFT" style="display:block;text-align:center;">
    <img class="atasoft-logo" src="/logo.png?v=8.2.0.1" alt="ATC24 Radar by ATASOFT" width="2172" height="724" style="display:block;height:64px;width:auto;margin:0 auto 14px;" />
</a>

<?php if (!atasoft_is_logged_in()): ?>

    <div class="admin-card">
        <h1>ATASOFT ATC24 Radar - Admin sign-in</h1>
        <p class="sub">This panel manages the airline logo links and shows the active Discord session overview. It does not change the live feed, ATIS or rate limits.</p>
        <?php if (!atasoft_admin_configured((string) $ADMIN_PASSWORD_HASH)): ?>
            <div class="msg err">
                No admin password is configured on this server. Create
                <code>inc/admin-credentials.php</code> with
                <code>php -r "echo hash('sha256', 'your-password'), PHP_EOL;"</code>
                and reload this page. Until then the panel refuses every sign-in by design
                (it never falls back to a default password).
            </div>
        <?php endif; ?>
        <?php if ($error): ?><div class="msg err"><?= htmlspecialchars($error) ?></div><?php endif; ?>
        <form method="post">
            <label for="password">Password</label>
            <input type="password" id="password" name="password" autofocus>
            <div style="margin-top:14px;"><button type="submit">Sign in</button></div>
        </form>
    </div>

<?php else: ?>

    <div class="top-actions">
        <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <h1 style="margin:0;">Airline logos</h1>
            <span class="admin-build" title="ATASOFT ATC24 Radar build">v<?= htmlspecialchars($appVersion) ?></span>
        </div>
        <form method="post"><input type="hidden" name="action" value="logout"><input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>"><button class="secondary" type="submit">Sign out</button></form>
    </div>

    <?php if ($saved && $error === null): ?><div class="msg ok">Saved. The radar page picks the new logos up within 60 seconds.</div><?php endif; ?>
    <?php if ($adminMessage !== '' && $error === null): ?><div class="msg ok"><?= htmlspecialchars($adminMessage) ?></div><?php endif; ?>
    <?php if ($error): ?><div class="msg err"><?= htmlspecialchars($error) ?></div><?php endif; ?>

    <div class="admin-card maintenance-card">
        <div class="admin-sessions-head">
            <div>
                <h1>Maintenance mode</h1>
                <p class="sub">When this is on, every public page is replaced by the maintenance screen at the URL the visitor requested — the browser bar never switches to /maintenance. The admin panel stays available.</p>
            </div>
            <span class="maintenance-state <?= !empty($maintenance['enabled']) ? 'on' : 'off' ?>">
                <?= !empty($maintenance['enabled']) ? 'ON' : 'OFF' ?>
            </span>
        </div>

        <form method="post">
            <input type="hidden" name="action" value="maintenance_save">
            <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>">
            <label class="maintenance-toggle">
                <input type="checkbox" name="maintenance_enabled" value="1" <?= !empty($maintenance['enabled']) ? 'checked' : '' ?>>
                Enable maintenance mode
            </label>
            <div class="maintenance-grid">
                <div class="field">
                    <label for="maintenance-reason">Reason (shown on the page and in Discord)</label>
                    <textarea id="maintenance-reason" name="maintenance_reason" maxlength="500" placeholder="e.g. Database migration and radar data upgrade"><?= htmlspecialchars((string) $maintenance['reason']) ?></textarea>
                </div>
                <div class="field">
                    <label for="maintenance-eta-date">Estimated completion (Pacific Time)</label>
                    <?php
                    $etaRaw = (string) $maintenance['eta'];
                    $etaDate = '';
                    $etaHour = 12;
                    $etaMinute = 0;
                    $etaMeridiem = 'PM';
                    if (preg_match('/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}))?/', $etaRaw, $etaMatch) === 1) {
                        $etaDate = $etaMatch[1];
                        if (isset($etaMatch[2]) && $etaMatch[2] !== '') {
                            $etaHour24 = (int) $etaMatch[2];
                            $etaMinute = (int) $etaMatch[3];
                            $etaMeridiem = $etaHour24 >= 12 ? 'PM' : 'AM';
                            $etaHour = $etaHour24 % 12;
                            if ($etaHour === 0) {
                                $etaHour = 12;
                            }
                        } else {
                            $etaHour = 11;
                            $etaMinute = 59;
                            $etaMeridiem = 'PM';
                        }
                    }
                    atasoft_admin_time_controls('maintenance_eta', $etaDate, $etaHour, $etaMinute, $etaMeridiem);
                    ?>
                    <span class="maintenance-note">The page shows PST or PDT automatically. Choose AM or PM.</span>
                </div>
            </div>
            <div class="button-row">
                <button type="submit">Save maintenance settings</button>
                <?php if (!empty($maintenance['last_notice_at'])): ?>
                    <span class="maintenance-note">Last Discord notice: <?= htmlspecialchars(atasoft_time_label((int) $maintenance['last_notice_at'])) ?> (<?= htmlspecialchars((string) $maintenance['last_notice_status']) ?>)</span>
                <?php endif; ?>
                <?php if (!empty($maintenance['last_restored_at'])): ?>
                    <span class="maintenance-note">Last back-online notice: <?= htmlspecialchars(atasoft_time_label((int) $maintenance['last_restored_at'])) ?> (<?= htmlspecialchars((string) $maintenance['last_restored_status']) ?>)</span>
                <?php endif; ?>
            </div>
        </form>

        <?php if (!empty($maintenance['enabled'])): ?>
            <form method="post" style="margin-top:12px;">
                <input type="hidden" name="action" value="maintenance_announce">
                <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>">
                <button class="secondary" type="submit">Send / resend maintenance Discord notice</button>
                <span class="maintenance-note">Pings the Emergency / ATC24 Down role once. The notice includes the reason and estimated completion.</span>
            </form>
        <?php endif; ?>
        <p class="maintenance-note">Turning maintenance off restores every page immediately. Turning it on sends one Discord notice automatically; use the button above for a deliberate repeat.</p>
    </div>

    <!-- ATASOFT v6.1.8: the public status register. A maintenance window is
         opened automatically from the switch above; incidents and degraded
         periods are opened here, and every record gets a permanent public
         reference (/status/ATC24RDR-...). -->
    <div class="admin-card" id="status-register">
        <div class="admin-sessions-head">
            <div>
                <h1>Status register</h1>
                <p class="sub">
                    Everything here is published on <a href="/status" target="_blank" rel="noopener">/status</a> and at
                    a permanent reference, without a Discord session. The maintenance switch above opens and closes its
                    own maintenance record; use this card for incidents, degraded periods and notices.
                </p>
            </div>
            <span class="announcement-version"><?= count($statusOpen) ?> open</span>
        </div>

        <?php if ($statusEvents): ?>
            <div style="overflow-x:auto;">
                <table style="width:100%; border-collapse:collapse; font-size:.84em;">
                    <thead>
                        <tr style="color:var(--text-dim); text-align:left;">
                            <th style="padding:6px 8px;">Reference</th>
                            <th style="padding:6px 8px;">Record</th>
                            <th style="padding:6px 8px;">State</th>
                            <th style="padding:6px 8px;">Started</th>
                            <th style="padding:6px 8px;">Action</th>
                        </tr>
                    </thead>
                    <tbody>
                        <?php foreach (array_slice($statusEvents, 0, 25) as $statusEvent): ?>
                            <tr style="border-top:1px solid var(--border);">
                                <td style="padding:8px;"><a href="/status/<?= htmlspecialchars((string) $statusEvent['id']) ?>" target="_blank" rel="noopener" style="font-family:ui-monospace,Consolas,monospace; font-size:.86em;"><?= htmlspecialchars((string) $statusEvent['id']) ?></a></td>
                                <td style="padding:8px;">
                                    <strong><?= htmlspecialchars((string) $statusEvent['title']) ?></strong><br>
                                    <span style="color:var(--text-dim); font-size:.9em;"><?= htmlspecialchars(atasoft_status_type_label((string) $statusEvent['type'])) ?> · <?= htmlspecialchars(atasoft_status_severity_label((string) $statusEvent['severity'])) ?><?= ($statusEvent['source'] ?? '') === 'maintenance' ? ' · from maintenance switch' : '' ?></span>
                                </td>
                                <td style="padding:8px; color:<?= ($statusEvent['state'] ?? '') === 'resolved' ? '#4fe6b3' : '#e0a23a' ?>;"><?= htmlspecialchars(atasoft_status_state_label((string) $statusEvent['state'])) ?></td>
                                <td style="padding:8px; color:var(--text-dim);"><?= atasoft_status_hides_timing($statusEvent) ? 'Not published' : htmlspecialchars(atasoft_time_label((int) $statusEvent['started_at'])) ?></td>
                                <td style="padding:8px;">
                                    <?php if (($statusEvent['state'] ?? '') !== 'resolved'): ?>
                                        <?php $statusManaged = ($statusEvent['source'] ?? '') === 'maintenance' && !empty($maintenance['enabled']); ?>
                                        <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
                                            <form method="post">
                                                <input type="hidden" name="action" value="status_update">
                                                <input type="hidden" name="status_id" value="<?= htmlspecialchars((string) $statusEvent['id']) ?>">
                                                <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>">
                                                <input type="hidden" name="status_state" value="monitoring">
                                                <button type="submit" class="secondary">Mark monitoring</button>
                                            </form>
                                            <?php if ($statusManaged): ?>
                                                <span style="color:var(--text-dim); font-size:.86em;">Closes with the maintenance switch</span>
                                            <?php else: ?>
                                                <form method="post" style="display:flex; gap:6px; align-items:center;">
                                                    <input type="hidden" name="action" value="status_resolve">
                                                    <input type="hidden" name="status_id" value="<?= htmlspecialchars((string) $statusEvent['id']) ?>">
                                                    <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>">
                                                    <input type="text" name="status_note" placeholder="Closing note (optional)" maxlength="500" style="min-width:170px;">
                                                    <button type="submit" class="secondary">Mark resolved</button>
                                                </form>
                                            <?php endif; ?>
                                        </div>
                                    <?php else: ?>
                                        <span style="color:var(--text-dim);">Closed <?= htmlspecialchars(atasoft_time_label((int) $statusEvent['resolved_at'])) ?></span>
                                    <?php endif; ?>
                                    <?php if (($statusEvent['source'] ?? '') !== 'maintenance' || empty($maintenance['enabled'])): ?>
                                        <form method="post" style="margin-top:6px;">
                                            <input type="hidden" name="action" value="status_delete">
                                            <input type="hidden" name="status_id" value="<?= htmlspecialchars((string) $statusEvent['id']) ?>">
                                            <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>">
                                            <button type="submit" class="secondary" style="padding:4px 9px; font-size:.76em;">Delete</button>
                                        </form>
                                    <?php endif; ?>
                                </td>
                            </tr>
                        <?php endforeach; ?>
                    </tbody>
                </table>
            </div>
        <?php else: ?>
            <p class="sub">No status record has been published yet.</p>
        <?php endif; ?>

        <?php if ($statusOpen): ?>
            <h2 style="font-size:1em; margin:22px 0 4px;">Update an open record</h2>
            <p class="sub">Changing the state (for example to Monitoring) or adding a note writes a new line to that record's timeline. Nothing is overwritten.</p>
            <form method="post">
                <input type="hidden" name="action" value="status_update">
                <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>">
                <div class="maintenance-grid">
                    <div class="field">
                        <label for="status-update-id">Reference</label>
                        <select id="status-update-id" name="status_id" required>
                            <?php foreach ($statusOpen as $openEvent): ?>
                                <option value="<?= htmlspecialchars((string) $openEvent['id']) ?>" data-managed="<?= (($openEvent['source'] ?? '') === 'maintenance' && !empty($maintenance['enabled'])) ? '1' : '0' ?>"><?= htmlspecialchars((string) $openEvent['id']) ?> — <?= htmlspecialchars((string) $openEvent['title']) ?></option>
                            <?php endforeach; ?>
                        </select>
                    </div>
                    <div class="field">
                        <label for="status-update-state">New state</label>
                        <select id="status-update-state" name="status_state">
                            <?php foreach (atasoft_status_states() as $key => $label): ?>
                                <option value="<?= htmlspecialchars($key) ?>"><?= htmlspecialchars($label) ?></option>
                            <?php endforeach; ?>
                        </select>
                    </div>
                </div>
                <div class="field" style="margin-top:10px;">
                    <label for="status-update-note">Timeline note (public)</label>
                    <input id="status-update-note" type="text" name="status_note" maxlength="500" placeholder="e.g. Fix deployed; watching the error rate for 30 minutes.">
                </div>
                <span id="status-update-hint" class="maintenance-note" style="display:none;"></span>
                <div style="margin-top:12px;"><button type="submit" class="secondary">Add timeline update</button></div>
            </form>
            <script>
                (function () {
                    const ref = document.getElementById('status-update-id');
                    const state = document.getElementById('status-update-state');
                    const hint = document.getElementById('status-update-hint');
                    if (!ref || !state || !hint) return;
                    const sync = function () {
                        const option = ref.options[ref.selectedIndex];
                        const managed = option && option.dataset.managed === '1';
                        Array.prototype.forEach.call(state.options, function (item) {
                            if (item.value === 'resolved') item.disabled = managed;
                        });
                        if (managed && state.value === 'resolved') state.value = 'monitoring';
                        hint.textContent = managed
                            ? 'This record belongs to the maintenance switch. Use Mark monitoring here; turn maintenance off to resolve it.'
                            : '';
                        hint.style.display = managed ? 'block' : 'none';
                    };
                    ref.addEventListener('change', sync);
                    sync();
                })();
            </script>
        <?php endif; ?>

        <h2 style="font-size:1em; margin:22px 0 4px;">Clean up</h2>
        <p class="sub">
            The register now refuses copies: a record with the same title, type and source as a live record started within
            ten minutes is treated as the same event, so the newer submission is dropped and the original stays. A copy is
            also removed automatically when this panel loads.
        </p>
        <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:center;">
            <form method="post">
                <input type="hidden" name="action" value="status_dedupe">
                <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>">
                <button type="submit" class="secondary">Remove duplicate copies</button>
            </form>
            <form method="post" style="display:flex; gap:10px; align-items:center; flex-wrap:wrap;">
                <input type="hidden" name="action" value="status_delete_all">
                <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>">
                <label style="display:inline-flex; gap:6px; align-items:center; margin:0; font-size:.82em;">
                    <input type="checkbox" name="confirm_delete_all" value="yes" required>
                    Delete every record, permanently
                </label>
                <button type="submit" style="background:var(--danger); color:#fff;">Delete all records</button>
            </form>
        </div>

        <h2 style="font-size:1em; margin:22px 0 4px;">Publish a new record</h2>
        <p class="sub">A reference is generated automatically. The start defaults to now; the expected end is optional and can be changed by updating the record later.</p>
        <form method="post">
            <input type="hidden" name="action" value="status_create">
            <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>">
            <div class="maintenance-grid">
                <div class="field">
                    <label for="status-title">Title (public)</label>
                    <input id="status-title" type="text" name="status_title" maxlength="120" required placeholder="e.g. Replay archive delayed">
                </div>
                <div class="field">
                    <label for="status-type">Type</label>
                    <select id="status-type" name="status_type">
                        <?php foreach (atasoft_status_types() as $key => $label): ?>
                            <option value="<?= htmlspecialchars($key) ?>"<?= $key === 'incident' ? ' selected' : '' ?>><?= htmlspecialchars($label) ?></option>
                        <?php endforeach; ?>
                    </select>
                </div>
                <div class="field">
                    <label for="status-severity">Severity</label>
                    <select id="status-severity" name="status_severity">
                        <?php foreach (atasoft_status_severities() as $key => $label): ?>
                            <option value="<?= htmlspecialchars($key) ?>"<?= $key === 'minor' ? ' selected' : '' ?>><?= htmlspecialchars($label) ?></option>
                        <?php endforeach; ?>
                    </select>
                </div>
                <div class="field">
                    <label for="status-state">State</label>
                    <select id="status-state" name="status_state">
                        <?php foreach (atasoft_status_states() as $key => $label): ?>
                            <option value="<?= htmlspecialchars($key) ?>"<?= $key === 'ongoing' ? ' selected' : '' ?>><?= htmlspecialchars($label) ?></option>
                        <?php endforeach; ?>
                    </select>
                </div>
                <div class="field">
                    <label for="status_started-date">Started (Pacific Time, optional)</label>
                    <?php atasoft_admin_time_controls('status_started'); ?>
                </div>
                <div class="field">
                    <label for="status_expected-date">Expected end (Pacific Time, optional)</label>
                    <?php atasoft_admin_time_controls('status_expected'); ?>
                </div>
            </div>
            <p class="maintenance-note">Times are Pacific Time (PST/PDT). The time field uses the 12-hour clock with AM/PM.</p>
            <div class="field" style="margin-top:10px;">
                <label for="status-summary">What users see (public description)</label>
                <textarea id="status-summary" name="status_summary" maxlength="2000" rows="3" placeholder="What is affected, what users should expect, and what to do meanwhile."></textarea>
            </div>
            <div class="field" style="margin-top:10px;">
                <label for="status-affected">Affected systems (comma separated)</label>
                <input id="status-affected" type="text" name="status_affected" maxlength="400" placeholder="Radar, Replay, Chat">
            </div>
            <div style="margin-top:14px;"><button type="submit">Publish status record</button></div>
        </form>
        <p class="maintenance-note">A published record is never deleted, only resolved with a closing note - that is the point of a permanent reference. Corrections and progress are added as timeline lines, so the public record shows what actually happened.</p>
    </div>

    <div class="admin-card" id="api-access">
        <div class="admin-sessions-head">
            <div>
                <h1>Public API access</h1>
                <p class="sub">
                    Approve or reject developer domains, apply temporary bans and change the request interval.
                    Developers register at <a href="/api/register">/api/register</a> and prove domain ownership
                    before an application can be approved; they cannot approve themselves. Reference:
                    <a href="/api/docs">/api/docs</a>.
                </p>
            </div>
            <span class="announcement-version"><?= count($apiApps) ?> applications</span>
        </div>
        <div class="admin-stats">
            <div class="admin-stat"><span>Applications</span><b><?= (int) $apiStats['apps'] ?></b></div>
            <div class="admin-stat"><span>Approved</span><b><?= (int) $apiStats['approved'] ?></b></div>
            <div class="admin-stat"><span>Pending</span><b><?= (int) $apiStats['pending'] ?></b></div>
            <div class="admin-stat"><span>Temporarily banned</span><b><?= (int) $apiStats['banned'] ?></b></div>
            <div class="admin-stat"><span>Requests today</span><b><?= (int) $apiStats['requests_today'] ?></b></div>
            <div class="admin-stat"><span>Requests total</span><b><?= (int) $apiStats['requests_total'] ?></b></div>
        </div>
        <?php if (!$apiApps): ?>
            <p class="sub">No API application has been submitted yet.</p>
        <?php else: ?>
            <div class="admin-table-wrap">
                <table class="admin-table" style="min-width:1040px;">
                    <thead>
                        <tr>
                            <th scope="col">Applicant</th>
                            <th scope="col">Website</th>
                            <th scope="col">State</th>
                            <th scope="col">Rate limit</th>
                            <th scope="col">Traffic</th>
                            <th scope="col">Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        <?php foreach ($apiApps as $apiRow): ?>
                            <?php
                            $apiRowId = (int) ($apiRow['id'] ?? 0);
                            $apiRowState = atasoft_api_app_state($apiRow);
                            $apiRowStatus = (string) ($apiRow['status'] ?? 'pending');
                            $apiRowInterval = isset($apiRow['rate_limit_seconds']) && $apiRow['rate_limit_seconds'] !== null
                                ? (int) $apiRow['rate_limit_seconds']
                                : null;
                            $apiRowBanned = (int) ($apiRow['banned_until'] ?? 0) > time();
                            $apiRowApplicant = trim((string) ($apiRow['global_name'] ?? ''));
                            if ($apiRowApplicant === '') {
                                $apiRowApplicant = trim((string) ($apiRow['username'] ?? ''));
                            }
                            if ($apiRowApplicant === '') {
                                $apiRowApplicant = 'account #' . (int) ($apiRow['user_id'] ?? 0);
                            }
                            $apiRowLast = (int) ($apiRow['last_request_at'] ?? 0);
                            ?>
                            <tr>
                                <td>
                                    <b><?= htmlspecialchars($apiRowApplicant) ?></b>
                                    <?php if (trim((string) ($apiRow['roblox_name'] ?? '')) !== ''): ?>
                                        <span class="admin-cell-sub"><?= htmlspecialchars((string) $apiRow['roblox_name']) ?></span>
                                    <?php endif; ?>
                                    <span class="admin-cell-sub">account #<?= (int) ($apiRow['user_id'] ?? 0) ?></span>
                                </td>
                                <td>
                                    <b><?= htmlspecialchars((string) ($apiRow['name'] ?? '')) ?></b>
                                    <span class="admin-cell-sub api-admin-domain"><?= htmlspecialchars((string) ($apiRow['domain'] ?? '')) ?></span>
                                    <span class="admin-cell-sub"><?= htmlspecialchars(atasoft_time_date((int) ($apiRow['created_at'] ?? 0))) ?> · <?= (int) ($apiRow['verified_at'] ?? 0) > 0 ? 'verified' : 'unverified' ?></span>
                                </td>
                                <td>
                                    <span class="api-admin-pill api-admin-<?= htmlspecialchars($apiRowState['key']) ?>"><?= htmlspecialchars($apiRowState['label']) ?></span>
                                    <?php if ($apiRowBanned): ?>
                                        <span class="admin-cell-sub">until <?= htmlspecialchars(atasoft_time_label((int) $apiRow['banned_until'])) ?></span>
                                    <?php endif; ?>
                                </td>
                                <td>
                                    <b><?= $apiRowInterval === null ? '2 s (default)' : $apiRowInterval . ' s' ?></b>
                                    <span class="admin-cell-sub">minimum between requests</span>
                                </td>
                                <td>
                                    <b><?= number_format((int) ($apiRow['total_requests'] ?? 0)) ?></b>
                                    <span class="admin-cell-sub">last <?= $apiRowLast > 0 ? htmlspecialchars(atasoft_time_label($apiRowLast)) : 'never' ?></span>
                                    <span class="admin-cell-sub"><?= number_format((int) ($apiRow['total_failed'] ?? 0)) ?> failed · <?= number_format((int) ($apiRow['total_rate_limited'] ?? 0)) ?> rate-limited</span>
                                </td>
                                <td>
                                    <div class="api-admin-actions">
                                        <?php if ($apiRowStatus !== 'approved'): ?>
                                            <form method="post">
                                                <input type="hidden" name="action" value="api_approve">
                                                <input type="hidden" name="app_id" value="<?= $apiRowId ?>">
                                                <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>">
                                                <button type="submit">Approve</button>
                                            </form>
                                        <?php endif; ?>
                                        <?php if ($apiRowStatus === 'approved'): ?>
                                            <form method="post" onsubmit="return confirm('Revoke API access for this domain?');">
                                                <input type="hidden" name="action" value="api_revoke">
                                                <input type="hidden" name="app_id" value="<?= $apiRowId ?>">
                                                <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>">
                                                <button type="submit" class="secondary">Revoke</button>
                                            </form>
                                        <?php endif; ?>
                                        <?php if ($apiRowStatus !== 'rejected'): ?>
                                            <form method="post" onsubmit="return confirm('Reject this application?');">
                                                <input type="hidden" name="action" value="api_reject">
                                                <input type="hidden" name="app_id" value="<?= $apiRowId ?>">
                                                <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>">
                                                <button type="submit" class="secondary">Reject</button>
                                            </form>
                                        <?php endif; ?>
                                        <form method="post">
                                            <input type="hidden" name="action" value="api_ban">
                                            <input type="hidden" name="app_id" value="<?= $apiRowId ?>">
                                            <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>">
                                            <input type="number" name="ban_hours" min="1" max="8760" value="24" title="Ban length in hours" required>
                                            <input type="text" name="ban_reason" maxlength="300" placeholder="Reason (private)">
                                            <button type="submit" class="secondary">Ban</button>
                                        </form>
                                        <?php if ($apiRowBanned): ?>
                                            <form method="post">
                                                <input type="hidden" name="action" value="api_unban">
                                                <input type="hidden" name="app_id" value="<?= $apiRowId ?>">
                                                <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>">
                                                <button type="submit">Lift ban</button>
                                            </form>
                                        <?php endif; ?>
                                        <form method="post">
                                            <input type="hidden" name="action" value="api_rate">
                                            <input type="hidden" name="app_id" value="<?= $apiRowId ?>">
                                            <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>">
                                            <input type="number" name="rate_seconds" min="1" max="3600" value="<?= $apiRowInterval === null ? 2 : $apiRowInterval ?>" title="Minimum seconds between requests" required>
                                            <button type="submit" class="secondary">Set interval</button>
                                        </form>
                                        <?php if ($apiRowInterval !== null): ?>
                                            <form method="post">
                                                <input type="hidden" name="action" value="api_rate_reset">
                                                <input type="hidden" name="app_id" value="<?= $apiRowId ?>">
                                                <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>">
                                                <button type="submit" class="secondary">Default</button>
                                            </form>
                                        <?php endif; ?>
                                    </div>
                                </td>
                            </tr>
                        <?php endforeach; ?>

                    </tbody>
                </table>
            </div>
        <?php endif; ?>
        <h3 style="margin:22px 0 0;font-size:1em;">Recent API operator actions</h3>
        <?php if (!$apiAudit): ?>
            <p class="sub">No API action has been recorded yet.</p>
        <?php else: ?>
            <div class="admin-table-wrap">
                <table class="admin-table" style="min-width:640px;">
                    <thead><tr><th scope="col">Time (Pacific)</th><th scope="col">Action</th><th scope="col">Application</th><th scope="col">Account</th></tr></thead>
                    <tbody>
                        <?php foreach ($apiAudit as $auditRow): ?>
                            <tr>
                                <td><?= htmlspecialchars(atasoft_time_label((int) ($auditRow['ts'] ?? 0))) ?></td>
                                <td><code><?= htmlspecialchars((string) ($auditRow['event'] ?? '')) ?></code></td>
                                <td><?= (int) ($auditRow['app_id'] ?? 0) > 0 ? '#' . (int) $auditRow['app_id'] : '—' ?></td>
                                <td><?= (int) ($auditRow['user_id'] ?? 0) > 0 ? '#' . (int) $auditRow['user_id'] : 'operator' ?></td>
                            </tr>
                        <?php endforeach; ?>
                    </tbody>
                </table>
            </div>
        <?php endif; ?>        <p class="maintenance-note">
            Approval needs a verified domain, because Origin and Referer headers are attribution, not proof of ownership.
            A temporary ban keeps the approval but refuses every request until it expires; revoking withdraws access.
            Every action is written to the API audit log.
        </p>
    </div>
    <div class="admin-card">
        <h1>Operator announcement</h1>
        <p class="sub">Write a free-form announcement. It is posted to the announcements Discord channel and pings the announcement role. Nothing is sent until you submit the form.</p>
        <form method="post" onsubmit="return confirm('Post this announcement to Discord now?');">
            <input type="hidden" name="action" value="admin_announce">
            <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>">
            <div class="field">
                <label for="announcement-message">Announcement message</label>
                <textarea id="announcement-message" name="announcement_message" maxlength="1500" rows="5" required placeholder="e.g. Radar is back online after the database upgrade. Thank you for your patience."></textarea>
            </div>
            <div class="button-row">
                <button type="submit">Post announcement to Discord</button>
                <span class="maintenance-note">Pings role <code>1568879781360181321</code> once.</span>
            </div>
        </form>
        <?php if (!empty($operatorState['last_announcement_at'])): ?>
            <p class="maintenance-note">Last operator announcement: <?= htmlspecialchars(atasoft_time_label((int) $operatorState['last_announcement_at'])) ?> (<?= htmlspecialchars((string) $operatorState['last_announcement_status']) ?>)</p>
        <?php endif; ?>
    </div>

    <div class="admin-card">
        <h1>Release announcement</h1>
        <p class="sub">Post the current English patch notes to the updates Discord channel and ping the update role.</p>
        <?php if ($latestRelease): ?>
            <p style="margin:0 0 10px;">
                <span class="announcement-version">v<?= htmlspecialchars($latestReleaseVersion) ?></span>
                <span style="color:var(--text-dim); font-size:.86em;"> — <?= htmlspecialchars((string) ($latestRelease['title'] ?? 'Release')) ?> (<?= htmlspecialchars((string) ($latestRelease['date'] ?? '')) ?>)</span>
            </p>
            <?php if ($announcement['last_version'] === $latestReleaseVersion): ?>
                <p class="maintenance-note">This version was announced <?= htmlspecialchars(atasoft_time_label((int) $announcement['last_at'])) ?>. A second send will ping the role again.</p>
            <?php endif; ?>
            <form method="post" onsubmit="return confirm('Post the v<?= htmlspecialchars($latestReleaseVersion) ?> announcement to Discord now?');">
                <input type="hidden" name="action" value="announce_update">
                <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>">
                <?php if ($announcement['last_version'] === $latestReleaseVersion): ?>
                    <input type="hidden" name="force_announcement" value="1">
                <?php endif; ?>
                <button type="submit"><?= $announcement['last_version'] === $latestReleaseVersion ? 'Re-send' : 'Post' ?> v<?= htmlspecialchars($latestReleaseVersion) ?> announcement</button>
            </form>
        <?php else: ?>
            <p class="sub">No release note is available yet.</p>
        <?php endif; ?>
    </div>

    <?php $sessionUsers = is_array($sessionOverview['users'] ?? null) ? $sessionOverview['users'] : []; ?>
    <div class="admin-card admin-sessions">
        <div class="admin-sessions-head">
            <div>
                <h1>Discord sessions</h1>
                <p class="sub">
                    Active sessions are unexpired Discord sign-ins. <strong>Live</strong> means the
                    account made an authenticated request in the last two minutes.
                    <a class="admin-refresh" href="/admin">Refresh</a>
                    <span style="display:block; margin-top:4px;">Snapshot: <?= htmlspecialchars(atasoft_time_label(time())) ?></span>
                </p>
            </div>
            <span class="admin-build" title="ATASOFT ATC24 Radar build">v<?= htmlspecialchars($appVersion) ?></span>
        </div>

        <?php if (!$sessionOverview['ok']): ?>
            <div class="msg err"><?= htmlspecialchars((string) $sessionOverview['error']) ?></div>
        <?php else: ?>
            <div class="admin-stats">
                <div class="admin-stat"><span>Accounts</span><b><?= (int) $sessionOverview['total_users'] ?></b></div>
                <div class="admin-stat"><span>Active sessions</span><b><?= (int) $sessionOverview['active_sessions'] ?></b></div>
                <div class="admin-stat"><span>Users signed in</span><b><?= count($sessionUsers) ?></b></div>
                <div class="admin-stat"><span>Live now (2 min)</span><b><?= (int) $sessionOverview['live_users'] ?></b></div>
            </div>

            <?php if (!$sessionUsers): ?>
                <p class="sub" style="margin:0;">No active Discord sessions right now.</p>
            <?php else: ?>
                <div class="admin-table-wrap">
                    <table class="admin-table">
                        <thead>
                            <tr>
                                <th>Pilot</th>
                                <th>Discord</th>
                                <th>Roblox</th>
                                <th>Activity</th>
                                <th>Sessions</th>
                            </tr>
                        </thead>
                        <tbody>
                            <?php foreach ($sessionUsers as $sessionUser): ?>
                                <?php
                                $sessionAvatar = (string) ($sessionUser['avatar_url'] ?? '');
                                if ($sessionAvatar === '') {
                                    $sessionAvatar = 'https://cdn.discordapp.com/embed/avatars/0.png';
                                }
                                $sessionRoblox = (string) ($sessionUser['roblox_name'] ?? '');
                                if ($sessionRoblox === '') {
                                    $sessionRoblox = (string) ($sessionUser['roblox_display_name'] ?? '');
                                }
                                $sessionLastSeen = (int) ($sessionUser['last_seen_at'] ?? 0);
                                $sessionLive = !empty($sessionUser['live']);
                                ?>
                                <tr>
                                    <td>
                                        <div class="admin-pilot">
                                            <img src="<?= htmlspecialchars($sessionAvatar, ENT_QUOTES) ?>"
                                                alt="" loading="lazy"
                                                onerror="this.onerror=null;this.src='https://cdn.discordapp.com/embed/avatars/0.png';">
                                            <div>
                                                <b><?= htmlspecialchars((string) ($sessionUser['display_name'] ?? 'Discord user')) ?></b>
                                                <span><?= $sessionLive ? 'Using the radar now' : 'Signed in' ?></span>
                                            </div>
                                        </div>
                                    </td>
                                    <td>
                                        <b>@<?= htmlspecialchars((string) ($sessionUser['username'] ?? '')) ?></b>
                                        <span class="admin-cell-sub">ID <?= htmlspecialchars((string) ($sessionUser['discord_id'] ?? '')) ?></span>
                                    </td>
                                    <td>
                                        <?php if ($sessionRoblox !== ''): ?>
                                            <b><?= htmlspecialchars($sessionRoblox) ?></b>
                                            <span class="admin-cell-sub">Roblox</span>
                                        <?php else: ?>
                                            <span class="admin-cell-sub">Not linked</span>
                                        <?php endif; ?>
                                    </td>
                                    <td>
                                        <span class="session-live <?= $sessionLive ? 'is-live' : 'is-idle' ?>">
                                            <?= $sessionLive ? 'LIVE' : 'IDLE' ?>
                                        </span>
                                        <span class="session-seen" title="<?= htmlspecialchars(atasoft_time_label($sessionLastSeen)) ?>">
                                            <?= htmlspecialchars(atasoft_admin_relative_time($sessionLastSeen)) ?>
                                        </span>
                                    </td>
                                    <td>
                                        <b><?= (int) ($sessionUser['session_count'] ?? 0) ?></b>
                                        <span class="admin-cell-sub">device(s)</span>
                                    </td>
                                </tr>
                            <?php endforeach; ?>
                        </tbody>
                    </table>
                </div>
            <?php endif; ?>
        <?php endif; ?>
    </div>

    <div class="admin-card">
        <p class="sub">Paste one logo link (https://...) per airline. Leave a field empty and that airline simply shows no logo. The site only ever renders these links as an &lt;img&gt; - it never downloads the file onto your own server.</p>
        <form method="post">
            <input type="hidden" name="action" value="save">
            <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>">

            <div class="row">
                <div class="logo-hdr" style="width:26px;"></div>
                <div class="logo-hdr name">Airline</div>
                <div class="logo-hdr field">Logo URL</div>
            </div>

            <?php foreach ($AIRLINES as $carrier => [$name, $icao]): ?>
                <?php $val = $currentLogos[$icao] ?? ''; ?>
                <div class="row">
                    <img class="preview" src="<?= htmlspecialchars($val ?: 'public/assets/icons/placeholder.svg') ?>" onerror="this.style.visibility='hidden'">
                    <div class="name"><b><?= htmlspecialchars($name) ?></b><span><?= htmlspecialchars($carrier) ?> · <?= htmlspecialchars($icao) ?></span></div>
                    <div class="field"><input type="url" name="logo[<?= htmlspecialchars($icao) ?>]" value="<?= htmlspecialchars($val) ?>" placeholder="https://..."></div>
                </div>
            <?php endforeach; ?>

            <div class="row">
                <div class="logo-hdr" style="width:26px;"></div>
                <div class="name"><b>Not in the list / other</b><span>Enter the ICAO code</span>
                    <input type="text" name="extra_icao" placeholder="e.g. RYS" maxlength="4" style="margin-top:6px;">
                </div>
                <div class="field"><input type="url" name="extra_logo" placeholder="https://..."></div>
            </div>

            <div style="margin-top:18px;"><button type="submit">Save</button></div>
        </form>
    </div>

    <div class="admin-card">
        <div class="admin-sessions-head">
            <div>
                <h1>Aircraft images</h1>
                <p class="sub">Add an in-game photo for an airline, or for one airline and aircraft model. Enter the airline as an <b>ICAO</b> code (THY), an <b>IATA</b> code (TK), a radio callsign (TURKISH) or the airline name. Leave the model empty to use the image for that airline's whole fleet. When an aircraft's airline and model match, its image replaces the type photo in the aircraft panel.</p>
            </div>
        </div>

        <form method="post">
            <input type="hidden" name="action" value="save_aircraft_images">
            <input type="hidden" name="csrf" value="<?= htmlspecialchars($csrf) ?>">

            <?php if ($currentAircraftImages): ?>
                <div class="row">
                    <div class="logo-hdr" style="width:74px;">Preview</div>
                    <div class="logo-hdr name">Airline / model</div>
                    <div class="logo-hdr field">Image</div>
                    <div class="logo-hdr" style="width:54px;">Delete</div>
                </div>
                <?php foreach ($currentAircraftImages as $index => $image): ?>
                    <div class="row">
                        <div style="width:74px;"><img class="preview" src="<?= htmlspecialchars((string) ($image['url'] ?? '')) ?>" alt="" onerror="this.style.visibility='hidden'"></div>
                        <div class="name">
                            <b><?= htmlspecialchars((string) ($image['airline'] ?? '')) ?><?= !empty($image['model']) ? ' · ' . htmlspecialchars((string) $image['model']) : ' · all models' ?></b>
                            <span><?= htmlspecialchars((string) ($image['credit'] ?? 'No credit line')) ?></span>
                        </div>
                        <div class="field"><a href="<?= htmlspecialchars((string) ($image['url'] ?? '')) ?>" target="_blank" rel="noopener noreferrer" style="word-break:break-all;font-size:.82em;"><?= htmlspecialchars((string) ($image['url'] ?? '')) ?></a></div>
                        <div style="width:54px;text-align:center;"><input type="checkbox" name="delete_image[]" value="<?= (int) $index ?>" title="Delete this image"></div>
                    </div>
                <?php endforeach; ?>
            <?php else: ?>
                <p class="sub">No airline images yet. Aircraft types still fall back to their reference photo.</p>
            <?php endif; ?>

            <div class="row" style="margin-top:14px;border-top:1px solid var(--border);padding-top:14px;">
                <div class="logo-hdr" style="width:74px;">New</div>
                <div class="name">
                    <div class="field"><label for="image-airline">Airline (ICAO / IATA / callsign / name)</label><input id="image-airline" type="text" name="image_airline" list="airline-options" placeholder="THY, TK, TURKISH or Turkish Airlines" maxlength="40" style="margin-bottom:8px;">
                        <datalist id="airline-options">
                            <?php foreach ($worldAirlines as $airline): ?>
                                <option value="<?= htmlspecialchars((string) ($airline['icao'] ?? '')) ?>"><?= htmlspecialchars((string) ($airline['name'] ?? '')) ?> · IATA <?= htmlspecialchars((string) ($airline['iata'] ?? '—')) ?> · <?= htmlspecialchars((string) ($airline['callsign'] ?? '')) ?></option>
                            <?php endforeach; ?>
                        </datalist></div>
                    <div class="field"><label for="image-model">Aircraft model (optional - empty = all models)</label><input id="image-model" type="text" name="image_model" placeholder="A320, B738, A350-900..." maxlength="40"></div>
                </div>
                <div class="field">
                    <label for="image-url">Public image URL</label><input id="image-url" type="url" name="image_url" placeholder="https://...">
                    <label for="image-credit" style="margin-top:8px;">Credit line (optional)</label><input id="image-credit" type="text" name="image_credit" placeholder="Photo: ..." maxlength="120">
                </div>
            </div>

            <div style="margin-top:18px;"><button type="submit">Save aircraft images</button></div>
        </form>
    </div>

<?php endif; ?>

</div>
</body>
</html>
