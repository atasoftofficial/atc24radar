<?php
declare(strict_types=1);

/**
 * ATC24 Radar v8.7.1 - the public status feed the desktop app mirrors.
 *
 * This is deliberately a thin alias of api-status.php: the app and the public
 * website read one implementation, so an overloaded server, an open incident
 * or a maintenance window is reported identically in both places.
 */

require_once __DIR__ . '/../../inc/waf-boot.php';
require __DIR__ . '/../../api-status.php';
