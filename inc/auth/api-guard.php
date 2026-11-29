<?php
declare(strict_types=1);

/** Include at the top of every JSON endpoint behind the sign-in wall. */

require_once __DIR__ . '/bootstrap.php';

atasoft_auth_no_store();
$atasoftUser = atasoft_auth_require_api();
