<?php
declare(strict_types=1);

/**
 * The one-line request gate. Include this before sessions, SQLite or upstream
 * work. CLI tools are skipped by atasoft_waf_boot(), so the verifiers and
 * maintenance scripts keep working unchanged.
 */

require_once __DIR__ . '/waf.php';

// Headers are independent of the request gate: a host that ignores .htaccess
// still gets the browser protections, and ATASOFT_WAF_MODE=off only disables
// request blocking, not transport/frame policy.
atasoft_waf_security_headers();

atasoft_waf_boot();
