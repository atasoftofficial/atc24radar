<?php
declare(strict_types=1);

/**
 * One include for the whole public API. It defines functions and constants only;
 * it starts no session, sends no header and writes nothing, so it is also safe
 * to include from admin.php.
 */

require_once dirname(__DIR__, 2) . '/inc/waf-boot.php';
require_once __DIR__ . '/config.php';
require_once __DIR__ . '/cache.php';
require_once __DIR__ . '/logging.php';
require_once __DIR__ . '/Response.php';
require_once __DIR__ . '/http.php';
require_once __DIR__ . '/database.php';

$atasoftApiProjectRoot = atasoft_api_project_root();
require_once $atasoftApiProjectRoot . '/inc/version.php';
require_once $atasoftApiProjectRoot . '/inc/error-log.php';
require_once $atasoftApiProjectRoot . '/inc/upstream.php';
require_once $atasoftApiProjectRoot . '/inc/fpl-match.php';
require_once $atasoftApiProjectRoot . '/inc/maintenance.php';
require_once $atasoftApiProjectRoot . '/inc/status.php';
require_once $atasoftApiProjectRoot . '/inc/replay-store.php';
require_once $atasoftApiProjectRoot . '/inc/auth/config.php';
require_once $atasoftApiProjectRoot . '/inc/auth/http.php';
require_once $atasoftApiProjectRoot . '/inc/auth/db.php';
require_once $atasoftApiProjectRoot . '/inc/auth/session.php';
// The Windows app authenticates with the session token it already holds from
// /api/v24/auth.php. Requiring the desktop layer here lets the data API
// accept that token without a second key store or a second login.
require_once $atasoftApiProjectRoot . '/inc/desktop.php';

require_once dirname(__DIR__) . '/controllers/Domains.php';
require_once dirname(__DIR__) . '/controllers/Snapshot.php';
require_once dirname(__DIR__) . '/controllers/Trails.php';
require_once dirname(__DIR__) . '/controllers/RadarTools.php';
require_once dirname(__DIR__) . '/controllers/Usage.php';
require_once dirname(__DIR__) . '/controllers/TempAccess.php';
require_once dirname(__DIR__) . '/controllers/Applications.php';
require_once dirname(__DIR__) . '/controllers/Incident.php';
require_once dirname(__DIR__) . '/controllers/Guard.php';
require_once dirname(__DIR__) . '/controllers/Charts.php';
