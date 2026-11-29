<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - the clean /maintenance URL.
 *
 * This is only the direct entry point. While maintenance is active the shared
 * guard replaces every other page at its own URL, so a visitor normally never
 * needs this file and the browser is never redirected here.
 */

require_once __DIR__ . '/inc/waf-boot.php';
require_once __DIR__ . '/inc/maintenance.php';

$state = atasoft_maintenance_read();
atasoft_maintenance_render($state, false, !empty($state['enabled']) ? 503 : 200);
