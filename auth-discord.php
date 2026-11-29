<?php
declare(strict_types=1);

require_once __DIR__ . '/inc/auth/bootstrap.php';

$config = atasoft_auth_config();
if (!$config['configured']) {
    atasoft_auth_redirect('/login?error=not_configured');
}
if (!atasoft_auth_rate_limit('oauth_start:' . atasoft_auth_ip_hash(), 20, 60)) {
    atasoft_auth_redirect('/login?error=rate_limited');
}

$next = atasoft_auth_safe_next((string) ($_GET['next'] ?? '/'));    $state = atasoft_auth_discord_state_create($next);
    atasoft_auth_oauth_state_cookie_set($state);
    atasoft_auth_oauth_log('oauth_start', [
    'redirect_uri' => (string) $config['oauth_redirect_uri'],
    'next' => $next,
]);
atasoft_auth_audit('oauth_started', null, 'next=' . $next);
atasoft_auth_redirect(atasoft_auth_discord_authorize_url($state));
