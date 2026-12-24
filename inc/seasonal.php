<?php
/**
 * ATASOFT ATC24 Radar 10.0.0 - seasonal (Christmas / New Year) asset helper.
 *
 * Add one line to any PHP page shell to opt in:
 *
 *     <?php require_once __DIR__ . '/inc/seasonal.php'; echo atasoft_seasonal_head(); ?>
 *
 * The helper only prints the stylesheet + deferred script tags; the script
 * decides whether the current date is inside the seasonal window and renders
 * nothing outside it. Assets live in public/assets/seasonal/: WebP stills and
 * subtle animated GIFs are shared with the Windows build
 * (desktop/assets/seasonal/ holds the same files for RCDATA embedding).
 */

function atasoft_seasonal_head(string $publicPrefix = ''): string
{
    $prefix = rtrim($publicPrefix, '/');
    $base = ($prefix === '' ? '' : $prefix . '/') . 'public/assets/seasonal/';
    return '<link rel="stylesheet" href="' . htmlspecialchars($base . 'seasonal.css?v=1', ENT_QUOTES) . '">' . "\n"
        . '    <script src="' . htmlspecialchars($base . 'seasonal.js?v=1', ENT_QUOTES) . '" defer></script>' . "\n";
}
