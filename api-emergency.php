<?php
declare(strict_types=1);

require_once __DIR__ . '/inc/auth/bootstrap.php';

atasoft_auth_require_method('POST');
atasoft_auth_no_store();
$auth = atasoft_auth_require_api();
$user = $auth['user'];
atasoft_auth_require_csrf($auth);

$body = atasoft_auth_json_body();
$callsign = strtoupper(trim((string) ($body['callsign'] ?? '')));
$callsign = preg_replace('/[^A-Z0-9 _-]/', '', $callsign) ?? '';
$callsign = substr($callsign, 0, 32);
$active = !empty($body['active']);
$squawk = (string) ($body['squawk'] ?? '7700');

if ($callsign === '') {
    atasoft_auth_json_error('callsign_required', 'A callsign is required.', 400);
}
if ($squawk !== '7700') {
    atasoft_auth_json_error('squawk_not_emergency', 'Only 7700 is published as an emergency.', 400);
}
if (!atasoft_auth_holding_position($user)) {
    atasoft_auth_json_error('position_required', 'Claim an ATC position before declaring an emergency.', 403);
}
if (!atasoft_auth_rate_limit('emergency:' . (int) $user['id'], 8, 60)) {
    atasoft_auth_json_error('rate_limited', 'Too many emergency changes. Wait a minute.', 429);
}

$pdo = atasoft_auth_db();
$now = time();
if (!$active) {
    $pdo->prepare('DELETE FROM emergency_marks WHERE callsign = ? AND user_id = ?')
        ->execute([$callsign, (int) $user['id']]);
    atasoft_auth_audit('emergency_cleared', (int) $user['id'], $callsign);
    atasoft_auth_json(['ok' => true, 'active' => false, 'callsign' => $callsign]);
}

$expires = $now + 900; // 15 minutes; the controller can clear it sooner.
$pdo->prepare('INSERT INTO emergency_marks (callsign, user_id, squawk, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(callsign) DO UPDATE SET
        user_id = excluded.user_id, squawk = excluded.squawk,
        created_at = excluded.created_at, expires_at = excluded.expires_at')
    ->execute([$callsign, (int) $user['id'], '7700', $now, $expires]);

atasoft_auth_audit('emergency_declared', (int) $user['id'], $callsign);

// ATASOFT v6.1.5: a declared 7700 is one of the very few radar events that
// belongs in the operator/critical Discord channel. The same callsign is
// throttled for 15 minutes, so a double click cannot double-post. Verification
// runs (ATASOFT_ENV=test) never post to a live webhook.
if (!function_exists('atasoft_auth_is_test_environment') || !atasoft_auth_is_test_environment()) {
    try {
        $claims = atasoft_auth_claims_for_user($user);
        $claim = is_array($claims) && isset($claims[0]) ? $claims[0] : [];
        $actor = trim((string) ($user['global_name'] ?? ''));
        if ($actor === '') {
            $actor = trim((string) ($user['username'] ?? 'A controller'));
        }
        $position = trim((string) ($claim['label'] ?? ''));
        if ($position === '') {
            $airport = trim((string) ($claim['airport'] ?? ''));
            $seat = trim((string) ($claim['position'] ?? ''));
            $position = $airport !== '' ? trim($airport . ' ' . $seat) : 'ATC position';
        }
        atasoft_critical_send_emergency([
            'callsign' => $callsign,
            'actor' => $actor,
            'position' => $position,
            'declared_at' => $now,
            'expires_at' => $expires,
        ]);
    } catch (Throwable $e) {
        error_log('[ATASOFT] critical emergency Discord notice failed: ' . $e->getMessage());
    }
}

atasoft_auth_json([
    'ok' => true,
    'active' => true,
    'callsign' => $callsign,
    'squawk' => '7700',
    'created_at' => $now,
    'expires_at' => $expires,
]);
