<?php
declare(strict_types=1);

require_once __DIR__ . '/inc/auth/bootstrap.php';
require_once __DIR__ . '/inc/auth/chat-endpoint.php';

// The chat contract lives in inc/auth/chat-endpoint.php; /api-tunnel.php calls
// the same function with a forced scope and a channel label.
atasoft_auth_chat_endpoint();
