<?php
declare(strict_types=1);

/**
 * Include this at the very top of every HTML page. It either returns the
 * signed-in, verified account in $atasoftUser or sends the browser to /login
 * (or /verify when Discord is connected but Bloxlink has not confirmed the
 * account on the ATASOFT Discord server yet).
 */

require_once __DIR__ . '/bootstrap.php';

// require_page() returns ['session' => ..., 'user' => ...]; the pages work with
// the user row itself, so unwrap it here once instead of making every page
// remember the difference (the old form left the row nested and every field
// looked empty).
$atasoftAuth = atasoft_auth_require_page();
$atasoftUser = $atasoftAuth['user'];
