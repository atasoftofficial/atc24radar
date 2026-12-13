<?php
declare(strict_types=1);

/**
 * ATASOFT: this host refuses to serve .txt files - every existing .txt in the
 * document root (updates.txt, SHA256SUMS.txt, ...) answers 403. /robots.txt is
 * therefore routed here by .htaccess. The URL a crawler sees is still
 * /robots.txt and the body is the committed robots.txt, so there is one copy
 * to maintain.
 */
require_once __DIR__ . '/inc/waf-boot.php';

header('Content-Type: text/plain; charset=utf-8');
header('Cache-Control: public, max-age=3600');

$file = __DIR__ . '/robots.txt';
if (!is_file($file)) {
    http_response_code(404);
    echo "User-agent: *\nAllow: /\n";
    exit;
}
readfile($file);
