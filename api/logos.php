<?php
declare(strict_types=1);

// The airline logo library the desktop client and the website share. The
// images are hosted under public/assets/airline-logos/ rather than hot-linked
// from Imgur, which answers 403 to some desktop and datacentre clients.
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: public, max-age=86400');
header('X-Content-Type-Options: nosniff');

require_once dirname(__DIR__) . '/inc/logo-store.php';
atasoft_logo_store_sync();

$file = dirname(__DIR__) . '/public/assets/airline-logos.json';
if (!is_file($file)) {
    http_response_code(404);
    echo "{}\n";
    exit;
}

readfile($file);
