<?php
declare(strict_types=1);

require_once __DIR__ . '/inc/auth/bootstrap.php';

atasoft_auth_require_method('GET');
atasoft_auth_no_store();
$auth = atasoft_auth_require_api();
$user = $auth['user'];

$claims = atasoft_auth_claims_for_user($user);
$queue = atasoft_auth_queue_sync($user, $claims);
// The queue snapshot is already computed above. Turn its transitions (and the
// held-seat compared with the previous poll) into deferred email; the SMTP work
// runs after this JSON response so the 3-second radar poll never waits on it.
atasoft_radar_notify_state($user, $claims, $queue['events']);
$emergencies = atasoft_auth_emergency_marks();
foreach ($emergencies as &$mark) {
    $mark['mine'] = isset($mark['user_id']) && (int) $mark['user_id'] === (int) $user['id'];
    unset($mark['user_id']);
}
unset($mark);

atasoft_auth_json([
    'ok' => true,
    'user' => atasoft_auth_public_user($user),
    'positions' => $claims,
    'primary_position' => atasoft_auth_primary_claim($user),
    'queue' => $queue['waiting'],
    'queue_events' => $queue['events'],
    'emergencies' => $emergencies,
    'server_time' => time(),
]);
