<?php
declare(strict_types=1);

require_once __DIR__ . '/inc/auth/bootstrap.php';

$auth = atasoft_auth_current();
if (!$auth) {
    atasoft_auth_redirect('/login');
}

atasoft_auth_require_method('POST');
if (!atasoft_auth_same_origin()) {
    http_response_code(403);
    exit('Forbidden');
}
$sent = (string) ($_POST['csrf'] ?? ($_SERVER['HTTP_X_ATASOFT_CSRF'] ?? ''));
if ($sent === '' || !hash_equals(atasoft_auth_csrf($auth), $sent)) {
    if (function_exists('atasoft_security_log')) {
        atasoft_security_log('csrf_failed', ['path' => '/logout', 'method' => 'POST'], null, 5);
    }
    http_response_code(403);
    exit('Your security token expired. Reload the page and try again.');
}

atasoft_auth_audit('logout', (int) $auth['user']['id'], 'session=' . $auth['session']['id']);
atasoft_auth_session_destroy();
atasoft_auth_redirect('/login?logged_out=1');
