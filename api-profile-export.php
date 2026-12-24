<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar v10.0.0 - owner profile data export.
 *
 * GET /api-profile-export.php            -> JSON attachment (default)
 * GET /api-profile-export.php?format=csv -> CSV attachment
 *
 * Signed-in owners only. The endpoint returns the same public profile the
 * account page and the API expose, plus the controller claims, notification
 * preference and session expiry. It never returns secrets, session tokens,
 * password hashes, audit rows or another user's data. Nothing is written to
 * disk; the file is generated per request and sent with Cache-Control: no-store.
 */

require_once __DIR__ . '/inc/auth/bootstrap.php';

atasoft_auth_require_method('GET');
atasoft_auth_no_store();
$auth = atasoft_auth_require_api(false, false, true);
$user = $auth['user'];
$config = atasoft_auth_config();
$public = atasoft_auth_public_user($user);
$claims = function_exists('atasoft_auth_claims_for_user') ? atasoft_auth_claims_for_user($user) : [];
$primary = function_exists('atasoft_auth_primary_claim') ? atasoft_auth_primary_claim($user) : null;
$userId = (int) ($public['id'] ?? 0);
$session = is_array($auth['session'] ?? null) ? $auth['session'] : [];

$positions = [];
foreach ($claims as $claim) {
    if (!is_array($claim)) {
        continue;
    }
    $positions[] = [
        'type' => (string) ($claim['type'] ?? ''),
        'position' => (string) ($claim['position'] ?? ''),
        'airport' => (string) ($claim['airport'] ?? ''),
        'label' => (string) ($claim['label'] ?? ''),
    ];
}

$export = [
    'format' => 'atasoft.atc24.profile.v1',
    'exported_at' => gmdate('c'),
    'account' => [
        'id' => $userId,
        'discord_id' => (string) ($public['discord_id'] ?? ''),
        'username' => (string) ($public['username'] ?? ''),
        'global_name' => (string) ($public['global_name'] ?? ''),
        'avatar_url' => (string) ($public['avatar_url'] ?? ''),
        'roblox_id' => (string) ($public['roblox_id'] ?? ''),
        'roblox_name' => (string) ($public['roblox_name'] ?? ''),
        'roblox_display_name' => (string) ($public['roblox_display_name'] ?? ''),
        'verified' => (bool) ($public['verified'] ?? false),
        'verification_state' => (string) ($public['verification_state'] ?? ''),
        'email_masked' => (string) ($public['email_masked'] ?? ''),
        'email_verified' => (bool) ($public['email_verified'] ?? false),
        'mail_notifications' => (bool) ($public['mail_notifications'] ?? false),
        'consent_version' => (string) ($public['consent_version'] ?? ''),
    ],
    'positions' => $positions,
    'primary_position' => is_array($primary) ? $primary : null,
    'session' => [
        'expires_at' => (int) ($session['expires_at'] ?? 0),
        'session_days' => (int) ($config['session_days'] ?? 0),
    ],
];

$format = strtolower(trim((string) ($_GET['format'] ?? 'json')));
if ($format !== 'csv') {
    $format = 'json';
}

if (!headers_sent()) {
    header('X-Content-Type-Options: nosniff', true);
    header('Cache-Control: private, no-store, max-age=0', true);
    header('Content-Disposition: attachment; filename="atc24-profile-' . $userId . '.json"', true);
    header('Content-Type: application/json; charset=utf-8', true);
}

if ($format === 'csv') {
    if (!headers_sent()) {
        header('Content-Disposition: attachment; filename="atc24-profile-' . $userId . '.csv"', true);
        header('Content-Type: text/csv; charset=utf-8', true);
    }
    $out = fopen('php://output', 'wb');
    if ($out === false) {
        exit;
    }
    // Spreadsheet apps treat a leading =, +, - or @ as a formula. Prefix a
    // single quote when a value starts with one so the export cannot inject.
    $safe = static function ($value): string {
        $text = is_scalar($value) ? (string) $value : (string) json_encode($value, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if ($text !== '' && in_array($text[0], ['=', '+', '-', '@'], true)) {
            return "'" . $text;
        }
        return $text;
    };
    fputcsv($out, ['section', 'key', 'value'], ',', '"', '');
    fputcsv($out, ['meta', 'format', $safe($export['format'])], ',', '"', '');
    fputcsv($out, ['meta', 'exported_at', $safe($export['exported_at'])], ',', '"', '');
    foreach ($export['account'] as $key => $value) {
        fputcsv($out, ['account', $key, $safe(is_bool($value) ? ($value ? 'true' : 'false') : $value)], ',', '"', '');
    }
    foreach ($positions as $index => $position) {
        fputcsv($out, ['positions', (string) ($index + 1), $safe($position)], ',', '"', '');
    }
    fputcsv($out, ['session', 'expires_at', $safe($export['session']['expires_at'])], ',', '"', '');
    fputcsv($out, ['session', 'session_days', $safe($export['session']['session_days'])], ',', '"', '');
    fclose($out);
    exit;
}

echo json_encode($export, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n";
