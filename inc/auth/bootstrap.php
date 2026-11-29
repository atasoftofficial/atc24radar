<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - one include for every page that needs the sign-in layer.
 * Loading this file has no output and no side effects beyond defining functions.
 */

require_once __DIR__ . '/../waf-boot.php';
require_once __DIR__ . '/config.php';
require_once __DIR__ . '/http.php';
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/session.php';
require_once __DIR__ . '/../airport-groups.php';
require_once __DIR__ . '/discord.php';
require_once __DIR__ . '/bloxlink.php';
require_once __DIR__ . '/positions.php';
require_once __DIR__ . '/email.php';
require_once __DIR__ . '/../maintenance.php';

// ATASOFT v6.1.4: maintenance replaces the requested page at its own URL. The
// guard itself exempts admin.php, so the operator can always turn it off.
atasoft_maintenance_guard();
