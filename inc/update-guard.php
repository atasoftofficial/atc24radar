<?php
declare(strict_types=1);

/**
 * ATASOFT v6.1.3 - the release-notes gate.
 *
 * Include this after page-guard.php on app pages (not on update.php itself).
 * A signed-in account that has not opened the current release is sent to the
 * English notes page once. Opening that page writes the receipt, so there is
 * no separate "mark as read" request to lose.
 */

require_once __DIR__ . '/updates.php';

if (!isset($atasoftUser) || !is_array($atasoftUser)) {
    return;
}

$currentPath = (string) (parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH) ?: '/');
$currentPath = rtrim($currentPath, '/');
// The root becomes an empty string after rtrim; it is still a radar page and
// must be gated. Only the update page itself is exempt.
if ($currentPath === '/update' || $currentPath === '/update.php') {
    return;
}

if (atasoft_update_needs_ack($atasoftUser)) {
    $returnTo = (string) ($_SERVER['REQUEST_URI'] ?? '/');
    if ($returnTo === '' || $returnTo[0] !== '/' || str_starts_with($returnTo, '//')) {
        $returnTo = '/';
    }
    atasoft_auth_redirect('/update?next=' . rawurlencode($returnTo));
}
