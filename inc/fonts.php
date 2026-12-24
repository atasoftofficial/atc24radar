<?php
// ATASOFT — the type families, loaded once per page.
//
// public/style.css defines the two roles: --font-ui (IBM Plex Sans) for
// headings, buttons, nav, panels and prose, and --font-data (IBM Plex Mono) for
// the readouts whose digits have to line up - altitude/speed/FL/squawk, the
// clock, the fix table, strip rows, aircraft data blocks.
//
// The font files are self-hosted now (public/fonts.css + public/assets/fonts/).
// The previous Google Fonts stylesheet was a third-party CSS request that CSP
// had to allow and SRI could not pin (Google serves different CSS per browser).
// With local files the policy keeps style-src/font-src to 'self' and the
// stylesheet link carries an integrity hash.
//
// Cost control:
//   * only the weights this UI actually uses are declared;
//   * display=swap, so text paints in the fallback stack immediately and never
//     blocks the radar on a font request;
//   * the faces the page's CSS does not use are not downloaded by the browser.
if (!function_exists('atasoft_sri')) {
    require_once __DIR__ . '/waf.php';
}
$atasoftFontsCss = dirname(__DIR__) . '/public/fonts.css';
$atasoftFontsVersion = @filemtime($atasoftFontsCss) ?: time();
?>
<link rel="stylesheet" href="/public/fonts.css?v=<?= (int) $atasoftFontsVersion ?>"<?= atasoft_sri('public/fonts.css') ?>>
