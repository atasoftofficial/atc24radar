<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - the one application version string.
 *
 * The radar badge and the admin panel read this value, so a release only has
 * to change this line. It is deliberately separate from atasoft_asset_version()
 * (which is an mtime-based cache-busting token, not a human version).
 */
if (!defined('ATASOFT_VERSION')) {
    define('ATASOFT_VERSION', '10.1.1');
}

/**
 * ATASOFT v6.1.8: the Terms of Service / Privacy Policy revision every account
 * has to accept before the radar opens. Bump this string whenever the Terms,
 * Privacy Policy or another incorporated policy changes materially: the gate then asks every account again
 * on its next visit, and the accepted revision is stored with the account.
 */
if (!defined('ATASOFT_CONSENT_VERSION')) {
    define('ATASOFT_CONSENT_VERSION', '2027-01-01');
}

function atasoft_version(): string
{
    return (string) ATASOFT_VERSION;
}
