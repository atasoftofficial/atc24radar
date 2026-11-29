<?php
declare(strict_types=1);

/**
 * CLI-only maintenance task.
 *
 * The API enforces expiry from timestamps on every request, so a closed browser
 * can never keep a grant alive. This task lets a host cron persist the expiry
 * audit promptly even when nobody is using the API:
 *
 *   php tools/expire-temp-access.php
 *
 * It is not a web endpoint.
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once dirname(__DIR__) . '/api/config/bootstrap.php';

$expired = atasoft_api_temp_access_sweep();
echo 'temporary access expired: ' . (int) $expired . PHP_EOL;
