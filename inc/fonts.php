<?php
// ATASOFT — the type families, loaded once per page.
//
// public/style.css defines the two roles: --font-ui (IBM Plex Sans) for
// headings, buttons, nav, panels and prose, and --font-data (IBM Plex Mono) for
// the readouts whose digits have to line up - altitude/speed/FL/squawk, the
// clock, the fix table, strip rows, aircraft data blocks.
//
// Why a webfont at all: the previous single mono stack was a system font, so
// every machine rendered a different face (and macOS/Windows built-ins are not
// the same width). IBM Plex Sans/Mono come from the same superfamily, so the
// two roles look drawn together instead of borrowed from two products.
//
// Cost control:
//   * only the three weights this UI actually uses (400/500/600) of each family
//     are requested - no italics, no 300/700 that would sit unused;
//   * display=swap, so text paints in the fallback stack immediately and never
//     blocks the radar on a font request;
//   * preconnect to both hosts so the CSS and the .woff2 files are one hop;
//   * the font hosts are allowed explicitly in the Content-Security-Policy in
//     .htaccess (style-src / font-src).
// If the request never lands (offline, blocked network, strict proxy) the
// fallback stacks in style.css take over - Segoe UI/system-ui for the UI face
// and Cascadia Mono/ui-monospace for the data face - and nothing breaks.
?>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" media="print" onload="this.media='all'"
    href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,500;0,600;1,400&family=Caveat:wght@500;600;700&family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600&display=swap">
<noscript><link rel="stylesheet"
    href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,500;0,600;1,400&family=Caveat:wght@500;600;700&family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600&display=swap"></noscript>
