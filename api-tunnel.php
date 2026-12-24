<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar v10.0.0 - the authenticated chat tunnel.
 *
 * One endpoint the Windows client uses with its own Discord session:
 *   GET  /api-tunnel.php?channel=chat-global&after=123
 *   POST /api-tunnel.php  {"channel":"chat-global","body":"..."}
 *
 * Channels: only `chat-global` and `chat-local`. Both map onto the shared chat
 * store, so a message sent by the Windows client lands in the website chat
 * and a website message arrives on the desktop on its next poll. Any other
 * channel name is refused with 400 - there is no hidden broadcast path.
 *
 * This file only whitelists the channel and delegates to the SAME handler as
 * /api-chat.php (inc/auth/chat-endpoint.php): session on every request (401),
 * CSRF + same-origin on writes (403), 280 character limit, claim check, rate
 * limit, 24 h prune and the error -> status map are written once there.
 */

require_once __DIR__ . '/inc/auth/bootstrap.php';
require_once __DIR__ . '/inc/auth/chat-endpoint.php';

$method = atasoft_auth_method();
if (!in_array($method, ['GET', 'POST'], true)) {
    header('Allow: GET, POST');
    atasoft_auth_json_error('method_not_allowed', 'Method not allowed.', 405);
}

atasoft_auth_no_store();
$auth = atasoft_auth_require_api();
$userId = (int) ($auth['user']['id'] ?? 0);
if ($userId <= 0) {
    atasoft_auth_json_error('login_required', 'Sign in with Discord to use the tunnel.', 401);
}

$jsonBody = $method === 'POST' ? atasoft_auth_json_body() : [];
$channel = strtolower(trim((string) ($_GET['channel'] ?? ($jsonBody['channel'] ?? ($_POST['channel'] ?? 'chat-global')))));
if ($channel !== 'chat-global' && $channel !== 'chat-local') {
    atasoft_auth_json_error('bad_channel', 'Unknown tunnel channel. Use chat-global or chat-local.', 400);
}
$scope = $channel === 'chat-local' ? 'local' : 'global';

atasoft_auth_chat_endpoint($scope, $channel, $jsonBody);
