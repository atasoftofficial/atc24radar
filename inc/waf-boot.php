<?php
declare(strict_types=1);

/**
 * The one-line request gate. Include this before sessions, SQLite or upstream
 * work. CLI tools are skipped by atasoft_waf_boot(), so the verifiers and
 * maintenance scripts keep working unchanged.
 */

require_once __DIR__ . '/waf.php';

atasoft_waf_boot();
