<?php
declare(strict_types=1);

require_once __DIR__ . '/inc/auth/bootstrap.php';

$method = atasoft_auth_method();
if (!in_array($method, ['GET', 'POST'], true)) {
    header('Allow: GET, POST');
    atasoft_auth_json_error('method_not_allowed', 'Method not allowed.', 405);
}

atasoft_auth_no_store();
$auth = atasoft_auth_require_api();
$user = $auth['user'];
$jsonBody = $method === 'POST' ? atasoft_auth_json_body() : [];
$scope = (string) ($_GET['scope'] ?? ($jsonBody['scope'] ?? ($_POST['scope'] ?? 'global')));
$scope = $scope === 'local' ? 'local' : 'global';

if ($method === 'GET') {
    $after = max(0, (int) ($_GET['after'] ?? 0));
    $claims = atasoft_auth_claims_for_user($user);
    atasoft_auth_json([
        'ok' => true,
        'scope' => $scope,
        'messages' => atasoft_auth_chat_messages($user, $scope, $after),
        'can_send' => count($claims) > 0,
        'groups' => atasoft_auth_chat_groups($user),
        // Keep the same claim-object shape as /api-state.php and the page
        // payload. chat.js accepts label strings too, but returning one shape
        // everywhere prevents the poll from blanking a held seat.
        'positions' => $claims,
        'server_time' => time(),
    ]);
}

atasoft_auth_require_csrf($auth);
// Opportunistically remove messages outside the rolling 24 h window. Reads
// are also filtered in positions.php, so an old row is never shown even if
// nobody posts for a while.
atasoft_auth_prune_chat();
$text = (string) ($jsonBody['body'] ?? ($_POST['body'] ?? ''));
$result = atasoft_auth_chat_post($user, $scope, $text);
if (!$result['ok']) {
    $status = 400;
    $message = 'Message could not be sent.';
    if ($result['error'] === 'position_required' || $result['error'] === 'no_local_region') {
        $status = 403;
        $message = 'Claim an ATC24 position before writing in chat.';
    } elseif ($result['error'] === 'rate_limited') {
        $status = 429;
        $message = 'Slow down a little - wait a few seconds before the next message.';
    } elseif ($result['error'] === 'too_long') {
        $message = 'Messages are limited to 280 characters.';
    } elseif ($result['error'] === 'empty') {
        $message = 'Write something first.';
    }
    atasoft_auth_json_error($result['error'], $message, $status);
}

atasoft_auth_json(['ok' => true, 'message' => $result['message']]);
