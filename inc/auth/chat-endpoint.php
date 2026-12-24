<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar v10.0.0 - the one chat HTTP contract.
 *
 * Shared by /api-chat.php (website) and /api-tunnel.php (Windows client), so
 * the auth check, CSRF + same-origin gate, 280 character limit, claim check,
 * rate limit, 24 h prune and error -> status map live in ONE place.
 *
 * @param string|null $forcedScope   'global' | 'local' when the caller fixed it
 * @param string|null $channelLabel  tunnel channel echoed back in the response
 * @param array|null  $bodyOverride  already-decoded JSON body (api-tunnel.php)
 * @return never
 */
function atasoft_auth_chat_endpoint(?string $forcedScope = null, ?string $channelLabel = null, ?array $bodyOverride = null): never
{
    $method = atasoft_auth_method();
    if (!in_array($method, ['GET', 'POST'], true)) {
        header('Allow: GET, POST');
        atasoft_auth_json_error('method_not_allowed', 'Method not allowed.', 405);
    }

    atasoft_auth_no_store();
    $auth = atasoft_auth_require_api();
    $user = $auth['user'];
    $jsonBody = $method === 'POST' ? ($bodyOverride ?? atasoft_auth_json_body()) : [];
    if ($forcedScope === 'local' || $forcedScope === 'global') {
        $scope = $forcedScope;
    } else {
        $scopeRaw = $_GET['scope'] ?? ($jsonBody['scope'] ?? ($_POST['scope'] ?? 'global'));
        $scope = is_string($scopeRaw) && $scopeRaw === 'local' ? 'local' : 'global';
    }

    if ($method === 'GET') {
        $after = max(0, (int) ($_GET['after'] ?? 0));
        $claims = atasoft_auth_claims_for_user($user);
        $payload = [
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
        ];
        if ($channelLabel !== null) $payload['channel'] = $channelLabel;
        atasoft_auth_json($payload);
    }

    atasoft_auth_require_csrf($auth);
    // Opportunistically remove messages outside the rolling 24 h window. Reads
    // are also filtered in positions.php, so an old row is never shown even if
    // nobody posts for a while.
    atasoft_auth_prune_chat();
    $textRaw = $jsonBody['body'] ?? ($_POST['body'] ?? '');
    if (!is_string($textRaw)) {
        atasoft_auth_json_error('invalid_body', 'Message body must be text.', 400);
    }
    $text = $textRaw;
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

    $payload = ['ok' => true, 'message' => $result['message']];
    if ($channelLabel !== null) $payload['channel'] = $channelLabel;
    atasoft_auth_json($payload);
}
