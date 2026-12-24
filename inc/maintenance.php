<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - maintenance mode and operator announcements (v6.1.4).
 *
 * The maintenance switch, reason and estimated completion date live in a small
 * JSON file under storage/ (denied over HTTP by storage/.htaccess). They are
 * intentionally not in the SQLite account store: maintenance has to work even
 * when the sign-in layer or its database is the thing being maintained.
 *
 * When maintenance is active the guard below replaces the requested page with
 * the maintenance screen but does NOT redirect. The browser therefore keeps
 * the URL the visitor asked for, while every real page is unavailable. Admin
 * and the maintenance URL itself are exempt so the operator can turn it off.
 */

require_once __DIR__ . '/version.php';
require_once __DIR__ . '/time.php';

/** Emergency / ATC24 Down ping role. */
const ATASOFT_MAINTENANCE_ROLE_ID = '1568880382089101362';
/** Release-announcement ping role. */
const ATASOFT_UPDATE_ROLE_ID = '1568879876486733855';
/** Operator announcements / critical radar events ping role. */
const ATASOFT_OPERATOR_ROLE_ID = '1568879781360181321';

/* The operator-provided Discord webhooks. The real URLs live in
   inc/secrets/maintenance.php (gitignored) or in the environment, never in
   tracked PHP. */
$atasoftWebhookConfig = __DIR__ . '/secrets/maintenance.php';
if (is_file($atasoftWebhookConfig)) {
    require_once $atasoftWebhookConfig;
}
if (!defined('ATASOFT_MAINTENANCE_WEBHOOK')) {
    define('ATASOFT_MAINTENANCE_WEBHOOK', (string) getenv('ATASOFT_MAINTENANCE_WEBHOOK'));
}
if (!defined('ATASOFT_UPDATE_WEBHOOK')) {
    define('ATASOFT_UPDATE_WEBHOOK', (string) getenv('ATASOFT_UPDATE_WEBHOOK'));
}
if (!defined('ATASOFT_OPERATOR_WEBHOOK')) {
    define('ATASOFT_OPERATOR_WEBHOOK', (string) getenv('ATASOFT_OPERATOR_WEBHOOK'));
}
function atasoft_maintenance_state_path(): string
{
    $override = getenv('ATASOFT_MAINTENANCE_PATH');
    if ($override !== false && $override !== '') {
        return $override;
    }
    return dirname(__DIR__) . DIRECTORY_SEPARATOR . 'storage' . DIRECTORY_SEPARATOR . 'maintenance.json';
}

function atasoft_announcement_state_path(): string
{
    $override = getenv('ATASOFT_ANNOUNCEMENT_PATH');
    if ($override !== false && $override !== '') {
        return $override;
    }
    return dirname(__DIR__) . DIRECTORY_SEPARATOR . 'storage' . DIRECTORY_SEPARATOR . 'update-announcements.json';
}

/** Last operator announcement / critical-event delivery, and the dedupe map. */
function atasoft_operator_state_path(): string
{
    $override = getenv('ATASOFT_OPERATOR_PATH');
    if ($override !== false && $override !== '') {
        return $override;
    }
    return dirname(__DIR__) . DIRECTORY_SEPARATOR . 'storage' . DIRECTORY_SEPARATOR . 'operator-announcements.json';
}

/** @return array<string, mixed> */
function atasoft_maintenance_defaults(): array
{
    return [
        'enabled' => false,
        'reason' => '',
        'eta' => '',
        'started_at' => 0,
        'updated_at' => 0,
        'last_notice_at' => 0,
        'last_notice_status' => '',
        'last_notice_error' => '',
        'last_restored_at' => 0,
        'last_restored_status' => '',
        'last_restored_error' => '',
    ];
}

/** @return array<string, mixed> */
function atasoft_maintenance_read(): array
{
    $state = atasoft_maintenance_defaults();
    $path = atasoft_maintenance_state_path();
    if (!is_readable($path)) {
        return $state;
    }
    $decoded = json_decode((string) @file_get_contents($path), true);
    if (!is_array($decoded)) {
        return $state;
    }
    $state['enabled'] = !empty($decoded['enabled']);
    $state['reason'] = trim((string) ($decoded['reason'] ?? ''));
    $state['eta'] = trim((string) ($decoded['eta'] ?? ''));
    $state['started_at'] = (int) ($decoded['started_at'] ?? 0);
    $state['updated_at'] = (int) ($decoded['updated_at'] ?? 0);
    $state['last_notice_at'] = (int) ($decoded['last_notice_at'] ?? 0);
    $state['last_notice_status'] = trim((string) ($decoded['last_notice_status'] ?? ''));
    $state['last_notice_error'] = trim((string) ($decoded['last_notice_error'] ?? ''));
    $state['last_restored_at'] = (int) ($decoded['last_restored_at'] ?? 0);
    $state['last_restored_status'] = trim((string) ($decoded['last_restored_status'] ?? ''));
    $state['last_restored_error'] = trim((string) ($decoded['last_restored_error'] ?? ''));
    return $state;
}

/**
 * Writes the state atomically: a crashed request can leave the old file or the
 * new one, never a half-written JSON document that disables maintenance by
 * accident.
 *
 * @param array<string, mixed> $state
 */
function atasoft_maintenance_write(array $state): bool
{
    $path = atasoft_maintenance_state_path();
    $dir = dirname($path);
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
        return false;
    }
    $state = array_merge(atasoft_maintenance_defaults(), $state);
    $state['updated_at'] = time();
    $json = json_encode($state, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if (!is_string($json)) {
        return false;
    }
    $tmp = $path . '.tmp.' . bin2hex(random_bytes(6));
    if (@file_put_contents($tmp, $json . "\n", LOCK_EX) === false) {
        @unlink($tmp);
        return false;
    }
    @chmod($tmp, 0600);
    if (!@rename($tmp, $path)) {
        @unlink($tmp);
        return false;
    }
    @chmod($path, 0600);
    return true;
}

function atasoft_maintenance_active(): bool
{
    return !empty(atasoft_maintenance_read()['enabled']);
}

/** @return array<string, mixed> */
function atasoft_announcement_read(): array
{
    $empty = ['last_version' => '', 'last_at' => 0, 'last_status' => '', 'last_error' => ''];
    $path = atasoft_announcement_state_path();
    if (!is_readable($path)) {
        return $empty;
    }
    $decoded = json_decode((string) @file_get_contents($path), true);
    if (!is_array($decoded)) {
        return $empty;
    }
    return [
        'last_version' => trim((string) ($decoded['last_version'] ?? '')),
        'last_at' => (int) ($decoded['last_at'] ?? 0),
        'last_status' => trim((string) ($decoded['last_status'] ?? '')),
        'last_error' => trim((string) ($decoded['last_error'] ?? '')),
    ];
}

/** @param array<string, mixed> $state */
function atasoft_announcement_write(array $state): bool
{
    $path = atasoft_announcement_state_path();
    $dir = dirname($path);
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
        return false;
    }
    $json = json_encode($state, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if (!is_string($json)) {
        return false;
    }
    $tmp = $path . '.tmp.' . bin2hex(random_bytes(6));
    if (@file_put_contents($tmp, $json . "\n", LOCK_EX) === false) {
        @unlink($tmp);
        return false;
    }
    @chmod($tmp, 0600);
    if (!@rename($tmp, $path)) {
        @unlink($tmp);
        return false;
    }
    @chmod($path, 0600);
    return true;
}

/** @return array<string, mixed> */
function atasoft_operator_state_read(): array
{
    $empty = [
        'last_announcement_at' => 0,
        'last_announcement_status' => '',
        'last_announcement_error' => '',
        'last_critical_at' => 0,
        'last_critical_status' => '',
        'last_critical_error' => '',
        'events' => [],
    ];
    $path = atasoft_operator_state_path();
    if (!is_readable($path)) {
        return $empty;
    }
    $decoded = json_decode((string) @file_get_contents($path), true);
    if (!is_array($decoded)) {
        return $empty;
    }
    $events = [];
    if (isset($decoded['events']) && is_array($decoded['events'])) {
        foreach ($decoded['events'] as $key => $at) {
            $key = trim((string) $key);
            $at = (int) $at;
            if ($key !== '' && $at > 0) {
                $events[$key] = $at;
            }
        }
    }
    return [
        'last_announcement_at' => (int) ($decoded['last_announcement_at'] ?? 0),
        'last_announcement_status' => trim((string) ($decoded['last_announcement_status'] ?? '')),
        'last_announcement_error' => trim((string) ($decoded['last_announcement_error'] ?? '')),
        'last_critical_at' => (int) ($decoded['last_critical_at'] ?? 0),
        'last_critical_status' => trim((string) ($decoded['last_critical_status'] ?? '')),
        'last_critical_error' => trim((string) ($decoded['last_critical_error'] ?? '')),
        'events' => $events,
    ];
}

/** @param array<string, mixed> $state */
function atasoft_operator_state_write(array $state): bool
{
    $path = atasoft_operator_state_path();
    $dir = dirname($path);
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
        return false;
    }
    $json = json_encode($state, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if (!is_string($json)) {
        return false;
    }
    $tmp = $path . '.tmp.' . bin2hex(random_bytes(6));
    if (@file_put_contents($tmp, $json . "\n", LOCK_EX) === false) {
        @unlink($tmp);
        return false;
    }
    @chmod($tmp, 0600);
    if (!@rename($tmp, $path)) {
        @unlink($tmp);
        return false;
    }
    @chmod($path, 0600);
    return true;
}

function atasoft_maintenance_cut(string $value, int $length): string
{
    return function_exists('mb_substr')
        ? mb_substr($value, 0, $length, 'UTF-8')
        : substr($value, 0, $length);
}

function atasoft_maintenance_eta_label(string $eta): string
{
    $eta = trim($eta);
    if ($eta === '') {
        return 'To be confirmed';
    }
    // Older states stored a date only; keep the day label for them.
    if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $eta) === 1) {
        $date = DateTimeImmutable::createFromFormat('!Y-m-d', $eta, atasoft_time_zone());
        if (!$date || $date->format('Y-m-d') !== $eta) {
            return $eta;
        }
        return $date->format('j F Y');
    }
    $timestamp = atasoft_time_parse($eta);
    if ($timestamp <= 0) {
        return $eta;
    }
    return (new DateTimeImmutable('@' . $timestamp))
        ->setTimezone(atasoft_time_zone())
        ->format('j F Y, g:i A T');
}

/** @return array<string, mixed> */
function atasoft_maintenance_notice_payload(array $state): array
{
    $reason = trim((string) ($state['reason'] ?? ''));
    if ($reason === '') {
        $reason = 'Routine maintenance and service updates.';
    }
    $eta = atasoft_maintenance_eta_label((string) ($state['eta'] ?? ''));
    $started = (int) ($state['started_at'] ?? 0);
    $startedLabel = atasoft_time_label($started, 'Just now');
            $version = function_exists('atasoft_version') ? atasoft_version() : '7.0.1';

    return [
        'content' => '<@&' . ATASOFT_MAINTENANCE_ROLE_ID . '>',
        'username' => 'ATC24 Radar Status',
        'allowed_mentions' => ['parse' => ['roles']],
        'embeds' => [[
            'title' => '🛠️ ATC24 Radar — maintenance in progress',
            'description' => "The live radar is temporarily unavailable while we carry out maintenance. We're sorry for the disruption — access will return automatically once the work is complete.",
            'color' => 0xE0A23A,
            'fields' => [
                [
                    'name' => 'Reason',
                    'value' => atasoft_maintenance_cut($reason, 1000),
                    'inline' => false,
                ],
                [
                    'name' => 'Estimated completion',
                    'value' => $eta,
                    'inline' => true,
                ],
                [
                    'name' => 'Status',
                    'value' => 'In progress',
                    'inline' => true,
                ],
                [
                    'name' => 'Started',
                    'value' => $startedLabel,
                    'inline' => true,
                ],
                [
                    'name' => 'What this means',
                    'value' => 'Live aircraft tracking, ATC data and flight planning are unavailable during maintenance. No action is needed from you; the site will restore itself when the work is finished.',
                    'inline' => false,
                ],
            ],
            'footer' => ['text' => 'ATASOFT ATC24 Radar • v' . $version],
            'timestamp' => gmdate('c'),
        ]],
    ];
}

/** @return array<string, mixed> */
function atasoft_update_announcement_payload(array $release): array
{
    $version = (string) ($release['version'] ?? '6.1.6');
    $summary = trim((string) ($release['summary'] ?? ''));
    if ($summary === '') {
        $summary = 'A new ATC24 Radar patch is available.';
    }
    $fields = [];
    foreach ((array) ($release['sections'] ?? []) as $section) {
        $heading = trim((string) ($section['heading'] ?? 'Changes'));
        $items = [];
        foreach ((array) ($section['items'] ?? []) as $item) {
            $item = trim((string) $item);
            if ($item !== '') {
                $items[] = '• ' . $item;
            }
            if (count($items) >= 5) {
                break;
            }
        }
        if ($items !== []) {
            $fields[] = [
                'name' => atasoft_maintenance_cut($heading, 256),
                'value' => atasoft_maintenance_cut(implode("\n", $items), 1000),
                'inline' => false,
            ];
        }
        if (count($fields) >= 4) {
            break;
        }
    }
    if ($fields === []) {
        $fields[] = [
            'name' => 'Changed',
            'value' => 'See the full release notes in the app.',
            'inline' => false,
        ];
    }

    return [
        'content' => '<@&' . ATASOFT_UPDATE_ROLE_ID . '>',
        'username' => 'ATC24 Radar Updates',
        'allowed_mentions' => ['parse' => ['roles']],
        'embeds' => [[
            'title' => '🚀 ATC24 Radar v' . $version . ' — patch notes',
            'description' => atasoft_maintenance_cut($summary, 3500),
            'color' => 0x6C8EEF,
            'fields' => $fields,
            'footer' => ['text' => 'ATASOFT ATC24 Radar • v' . $version],
            'timestamp' => gmdate('c'),
        ]],
    ];
}

/** @return array<string, mixed> */
function atasoft_maintenance_restored_payload(array $state): array
{
            $version = function_exists('atasoft_version') ? atasoft_version() : '7.0.1';
    $started = (int) ($state['started_at'] ?? 0);
    $now = time();
    if ($started > 0 && $now > $started) {
        $minutes = (int) round(($now - $started) / 60);
        $duration = $minutes >= 120
            ? sprintf('%d h %02d min', intdiv($minutes, 60), $minutes % 60)
            : sprintf('%d min', max(1, $minutes));
    } else {
        $duration = 'Not recorded';
    }

    return [
        'content' => '<@&' . ATASOFT_MAINTENANCE_ROLE_ID . '>',
        'username' => 'ATC24 Radar Status',
        'allowed_mentions' => ['parse' => ['roles']],
        'embeds' => [[
            'title' => '✅ ATC24 Radar — back online',
            'description' => 'Maintenance is complete and the live radar is open again. Aircraft tracking, ATC data and flight planning are available.',
            'color' => 0x3FB27F,
            'fields' => [
                [
                    'name' => 'Status',
                    'value' => 'Operational',
                    'inline' => true,
                ],
                [
                    'name' => 'Reopened',
                    'value' => atasoft_time_label($now),
                    'inline' => true,
                ],
                [
                    'name' => 'Maintenance duration',
                    'value' => $duration,
                    'inline' => true,
                ],
                [
                    'name' => 'Version',
                    'value' => 'v' . $version,
                    'inline' => true,
                ],
            ],
            'footer' => ['text' => 'ATASOFT ATC24 Radar'],
            'timestamp' => gmdate('c', $now),
        ]],
    ];
}

/** @return array<string, mixed> */
function atasoft_operator_announcement_payload(string $message): array
{
            $version = function_exists('atasoft_version') ? atasoft_version() : '7.0.1';
    $message = trim($message);
    if ($message === '') {
        $message = 'A new announcement from the ATC24 Radar team.';
    }
    return [
        'content' => '<@&' . ATASOFT_OPERATOR_ROLE_ID . '>',
        'username' => 'ATC24 Radar Announcements',
        'allowed_mentions' => ['parse' => ['roles']],
        'embeds' => [[
            'title' => '📣 ATC24 Radar — operator announcement',
            'description' => atasoft_maintenance_cut($message, 3500),
            'color' => 0x6C8EEF,
            'footer' => ['text' => 'ATASOFT ATC24 Radar • v' . $version],
            'timestamp' => gmdate('c'),
        ]],
    ];
}

/**
 * @return array{ok:bool,status:int,error:string}
 */
function atasoft_discord_webhook(string $url, array $payload): array
{
    // Test runs may capture the exact payload instead of posting it. This is
    // opt-in through the environment, so no live channel can be spammed by a
    // verification script. It runs before the URL check: a test host has no
    // live webhook, and the capture path must still record the payload.
    $capturePath = getenv('ATASOFT_DISCORD_CAPTURE_PATH');
    if ($capturePath !== false && $capturePath !== '') {
        $encoded = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if (is_string($encoded) && @file_put_contents($capturePath, $encoded . "\n", FILE_APPEND | LOCK_EX) !== false) {
            return ['ok' => true, 'status' => 204, 'error' => ''];
        }
        return ['ok' => false, 'status' => 0, 'error' => 'The test capture file could not be written.'];
    }
    if ($url === '') {
        return ['ok' => false, 'status' => 0, 'error' => 'Discord webhook is not configured.'];
    }
    if (function_exists('atasoft_auth_is_test_environment') && atasoft_auth_is_test_environment()) {
        return ['ok' => true, 'status' => 204, 'error' => ''];
    }
    if (!function_exists('atasoft_auth_http')) {
        return ['ok' => false, 'status' => 0, 'error' => 'HTTP helper is unavailable.'];
    }
    $body = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if (!is_string($body)) {
        return ['ok' => false, 'status' => 0, 'error' => 'The Discord payload could not be encoded.'];
    }
    $response = atasoft_auth_http(
        'POST',
        $url,
        ['Content-Type: application/json'],
        $body,
        10,
        true,
        true
    );
    $status = (int) ($response['status'] ?? 0);
    $ok = $status >= 200 && $status < 300;
    $error = '';
    if (!$ok) {
        $error = trim((string) ($response['error'] ?? ''));
        if ($error === '') {
            $error = $status > 0 ? 'Discord returned HTTP ' . $status . '.' : 'Discord could not be reached.';
        }
    }
    return ['ok' => $ok, 'status' => $status, 'error' => $error];
}

/** @return array{ok:bool,status:int,error:string,payload:array<string,mixed>} */
function atasoft_maintenance_send_notice(): array
{
    $state = atasoft_maintenance_read();
    $payload = atasoft_maintenance_notice_payload($state);
    $result = atasoft_discord_webhook(ATASOFT_MAINTENANCE_WEBHOOK, $payload);
    $state['last_notice_at'] = time();
    $state['last_notice_status'] = $result['ok'] ? 'sent' : 'failed';
    $state['last_notice_error'] = $result['error'];
    atasoft_maintenance_write($state);
    return $result + ['payload' => $payload];
}

/** @return array{ok:bool,status:int,error:string,payload:array<string,mixed>} */
function atasoft_maintenance_send_restored(): array
{
    $state = atasoft_maintenance_read();
    $payload = atasoft_maintenance_restored_payload($state);
    $result = atasoft_discord_webhook(ATASOFT_MAINTENANCE_WEBHOOK, $payload);
    $state['last_restored_at'] = time();
    $state['last_restored_status'] = $result['ok'] ? 'sent' : 'failed';
    $state['last_restored_error'] = $result['error'];
    atasoft_maintenance_write($state);
    return $result + ['payload' => $payload];
}

/** @return array{ok:bool,status:int,error:string,payload:array<string,mixed>} */
function atasoft_operator_send_announcement(string $message): array
{
    $payload = atasoft_operator_announcement_payload($message);
    $result = atasoft_discord_webhook(ATASOFT_OPERATOR_WEBHOOK, $payload);
    $state = atasoft_operator_state_read();
    $state['last_announcement_at'] = time();
    $state['last_announcement_status'] = $result['ok'] ? 'sent' : 'failed';
    $state['last_announcement_error'] = $result['error'];
    atasoft_operator_state_write($state);
    return $result + ['payload' => $payload];
}

/** @return array{ok:bool,status:int,error:string,skipped:bool,payload:array<string,mixed>} */
function atasoft_update_send_announcement(array $release, bool $force = false): array
{
    $version = (string) ($release['version'] ?? '');
    $previous = atasoft_announcement_read();
    if (!$force && $version !== '' && $previous['last_version'] === $version) {
        return [
            'ok' => true,
            'status' => 0,
            'error' => '',
            'skipped' => true,
            'payload' => [],
        ];
    }
    $payload = atasoft_update_announcement_payload($release);
    $result = atasoft_discord_webhook(ATASOFT_UPDATE_WEBHOOK, $payload);
    atasoft_announcement_write([
        'last_version' => $result['ok'] ? $version : $previous['last_version'],
        'last_at' => $result['ok'] ? time() : (int) $previous['last_at'],
        'last_status' => $result['ok'] ? 'sent' : 'failed',
        'last_error' => $result['error'],
    ]);
    return $result + ['skipped' => false, 'payload' => $payload];
}

/** @return array<string, string> */
function atasoft_maintenance_headers(): array
{
    return [
        'Cache-Control: no-store, no-cache, must-revalidate, max-age=0',
        'Pragma: no-cache',
        'X-Content-Type-Options: nosniff',
        'X-Robots-Tag: noindex, nofollow',
    ];
}

function atasoft_maintenance_wants_json(): bool
{
    $accept = strtolower((string) ($_SERVER['HTTP_ACCEPT'] ?? ''));
    if (str_contains($accept, 'application/json')) {
        return true;
    }
    $script = basename((string) ($_SERVER['SCRIPT_NAME'] ?? ''));
    $path = (string) (parse_url((string) ($_SERVER['REQUEST_URI'] ?? ''), PHP_URL_PATH) ?: '');
    $pathName = strtolower(trim(preg_replace('#\.php$#', '', $path), '/'));
    if ($pathName === 'atis' && isset($_GET['icao'])) {
        return true;
    }
    if (preg_match('#^api(/|$)#', $pathName) === 1) {
        return true;
    }
    if (in_array($pathName, [
        'data', 'controllers', 'airport-flights', 'approaches', 'atis-list',
        'flightboard', 'fpl-feed', 'logos', 'aircraft-images', 'client-log',
    ], true)) {
        return true;
    }
    return in_array($script, [
        'api-state.php', 'api-session.php', 'api-chat.php',
        'data.php', 'controllers.php', 'airport-flights.php', 'approaches.php',
        'atis-list.php', 'flightboard.php', 'fpl-feed.php', 'logos.php',
        'aircraft-images.php', 'client-log.php',
    ], true);
}

/** @param array<string, mixed> $state */
function atasoft_maintenance_render(array $state, bool $json = false, ?int $status = null): void
{
    if (!headers_sent()) {
        http_response_code($status ?? (!empty($state['enabled']) ? 503 : 200));
        if ($json) {
            header('Content-Type: application/json; charset=utf-8');
        } else {
            header('Content-Type: text/html; charset=utf-8');
        }
        foreach (atasoft_maintenance_headers() as $header) {
            header($header);
        }
        header('Retry-After: 300');
    }

    $active = !empty($state['enabled']);
    $reason = trim((string) ($state['reason'] ?? ''));
    if ($reason === '') {
        $reason = 'Routine maintenance and service updates.';
    }
    $eta = atasoft_maintenance_eta_label((string) ($state['eta'] ?? ''));
    $started = (int) ($state['started_at'] ?? 0);
    $startedLabel = atasoft_time_label($started, 'Just now');
            $version = function_exists('atasoft_version') ? atasoft_version() : '7.0.1';

    if ($json) {
        echo json_encode([
            'ok' => false,
            'error' => 'maintenance',
            'message' => 'ATC24 Radar is currently under maintenance.',
            'maintenance' => [
                'reason' => $reason,
                'estimated_completion' => $eta,
                'started_at' => $started,
            ],
            'retry_after' => 300,
        ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        return;
    }

    $e = static fn (string $value): string => htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $title = $active ? 'ATC24 Radar — Maintenance' : 'ATC24 Radar — Operational';
    $cssHref = '/public/style-maintenance.css?v=' . (int) (@filemtime(dirname(__DIR__) . '/public/style-maintenance.css') ?: 1);
    ?>
<!doctype html>
<html lang="en">
<head>
<?php if (function_exists('atasoft_csp_meta')) { atasoft_csp_meta(); } ?>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex, nofollow">
    <meta name="theme-color" content="#060814">
    <title><?= $e($title) ?></title>
    <link rel="icon" type="image/svg+xml" href="/public/assets/favicon.svg">
    <link rel="stylesheet" href="<?= $e($cssHref) ?>">
</head>
<body class="mt-body">
<main class="mt-wrap">
    <header class="mt-head">
        <a class="mt-brand" href="/" aria-label="ATC24 Radar by ATASOFT">
            <span class="mt-mark" aria-hidden="true"><i></i></span>
            <span class="mt-brand-name">ATC24 <b>RADAR</b></span>
            <span class="mt-brand-by">ATASOFT</span>
        </a>
        <span class="mt-version">v<?= $e($version) ?></span>
    </header>
    <section class="mt-card" aria-live="polite">
        <p class="mt-status"><span class="mt-dot" aria-hidden="true"></span><?= $active ? 'Maintenance in progress' : 'All systems operational' ?></p>
        <h1><?= $active ? 'The radar is taking a short break.' : 'The radar is back online.' ?></h1>
        <p class="mt-lead"><?= $active
            ? 'ATC24 Radar is closed for scheduled work. Live traffic, flight plans and the ground view return as soon as this notice clears. Nothing on your account changes.'
            : 'No maintenance is scheduled right now. The live radar, flight planner and status page are available again.' ?></p>
<?php if ($active): ?>
        <div class="mt-grid">
            <div class="mt-box"><span>Reason</span><strong><?= $e($reason) ?></strong></div>
            <div class="mt-box"><span>Estimated completion</span><strong><?= $e($eta) ?></strong></div>
            <div class="mt-box"><span>Started</span><strong><?= $e($startedLabel) ?></strong></div>
            <div class="mt-box"><span>Status</span><strong>In progress — live service paused</strong></div>
        </div>
        <p class="mt-note">This card replaces the page you requested while the maintenance switch is on. Your browser keeps that page's address; the public status page publishes the same window, including any change to the estimated completion time.</p>
<?php endif; ?>
        <div class="mt-actions">
            <a class="mt-btn mt-btn--primary" href="">Try again</a>
            <a class="mt-btn" href="/status">Open the status page</a>
<?php if (!$active): ?>
            <a class="mt-btn" href="/">Open the radar</a>
<?php endif; ?>
            <span class="mt-hint"><?= $active ? 'Safe to refresh at any time.' : 'Service is checked live.' ?></span>
        </div>
    </section>
    <footer class="mt-foot">
        <span>ATASOFT ATC24 Radar · Thank you for your patience.</span>
        <span><a href="/status">Status</a> · <a href="/guide">Guide</a> · <a href="/docs">Docs</a></span>
    </footer>
</main>
</body>
</html>
    <?php
}

/**
 * Include this from the shared bootstrap. Admin.php and maintenance.php are
 * exempt; every other PHP page/endpoint serves the maintenance response at its
 * own URL while the switch is on.
 */
function atasoft_maintenance_guard(): void
{
    if (!atasoft_maintenance_active()) {
        return;
    }
    $script = basename((string) ($_SERVER['SCRIPT_NAME'] ?? ''));
    // Admin and the sign-in/OAuth endpoints stay reachable: without them an
    // operator whose Discord session expired could not get back in to turn
    // maintenance off. They expose no radar data; every content page is still
    // replaced by the maintenance screen.
    if (in_array($script, [
        'admin.php', 'maintenance.php', 'login.php', 'logout.php', 'verify.php',
        'auth-discord.php', 'oauth-diagnose.php', 'consent.php', 'api-status.php',
    ], true)) {
        return;
    }
    $uri = (string) ($_SERVER['REQUEST_URI'] ?? '');
    $path = (string) (parse_url($uri, PHP_URL_PATH) ?: '');
    // The desktop shell has to restore its saved session and read the public
    // status feed while the radar itself is closed. These endpoints expose no
    // aircraft, ATIS, controller, board or flight-plan data, so they stay up
    // and the app can show the maintenance lock instead of a broken login.
    if (in_array($script, ['api-state.php', 'api-session.php'], true)) {
        return;
    }
    if (preg_match('#^/api/v24/(status|auth)\.php$#', $path) === 1) {
        return;
    }
    if ($path === '/admin' || str_starts_with($path, '/admin/')) {
        return;
    }
    // ATASOFT v6.1.8: /status and every permanent record page stay available
    // for the whole window - that is where a visitor is sent when the radar
    // itself is the thing being repaired. The status pages read their own
    // JSON file, not the radar's database, so they keep answering.
    if ($path === '/status' || str_starts_with($path, '/status/')) {
        return;
    }
    if ($script === 'api-status.php') {
        return;
    }
    if (preg_match('#^/api-status(/|$)#', $path) === 1) {
        return;
    }
    $state = atasoft_maintenance_read();
    atasoft_maintenance_render($state, atasoft_maintenance_wants_json());
    exit;
}
