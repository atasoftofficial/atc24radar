<?php
declare(strict_types=1);

require_once __DIR__ . '/inc/auth/bootstrap.php';

atasoft_auth_require_method('GET');
atasoft_auth_no_store();
$auth = atasoft_auth_require_api(true, false, true);
$user = $auth['user'];
$claims = atasoft_auth_claims_for_user($user);
$primary = atasoft_auth_primary_claim($user);
$config = atasoft_auth_config();

atasoft_auth_json([
    'ok' => true,
    'user' => atasoft_auth_public_user($user),
    'csrf' => atasoft_auth_csrf($auth),
    'session' => [
        'expires_at' => (int) $auth['session']['expires_at'],
        'days' => (int) $config['session_days'],
    ],
    'positions' => $claims,
    'primary_position' => $primary,
    'chat' => [
        'can_send' => count($claims) > 0,
        'groups' => atasoft_auth_chat_groups($user),
        'local_labels' => array_values(array_unique(array_map(static function (array $claim): string {
            return (string) $claim['label'];
        }, $claims))),
    ],
    'discord_invite' => (string) $config['discord_invite'],
    'server_time' => time(),
]);
