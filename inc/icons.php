<?php
declare(strict_types=1);

/**
 * ATASOFT v10 single line-icon set.
 * Every icon: 24x24 viewBox, stroke 1.75, round caps and joins, no fill.
 * Use atasoft_icon('plane', 18) so the whole product shares one visual weight.
 */
function atasoft_icon(string $name, int $size = 18, string $class = ''): string
{
    static $paths = [
        'plane' => '<path d="M10.5 13.5 4 11.2V9.4l6.5 1.1V5.2L8.6 3.8V2.4L12 3.6l3.4-1.2v1.4l-1.9 1.4v5.3L20 9.4v1.8l-6.5 2.3v4.2l2.1 1.3v1.3L12 19.2l-3.6 1.1v-1.3l2.1-1.3v-4.2Z"/>',
        'radio' => '<circle cx="12" cy="12" r="2.2"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/>',
        'alert' => '<path d="M12 3.5 21 19.5H3L12 3.5Z"/><path d="M12 9.5v4.5"/><circle cx="12" cy="16.8" r=".7" fill="currentColor" stroke="none"/>',
        'sliders' => '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h12M20 18h0"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
        'notepad' => '<rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="M9 8.5h6M9 12h6M9 15.5h4"/>',
        'depart' => '<path d="M4 19h16"/><path d="M5 14.5 19 8l1.4 1.3-5.2 4.2-4.1 3.7L5 14.5Z"/><path d="M9.5 8.5 12 5"/>',
        'arrive' => '<path d="M4 19h16"/><path d="M5 10.5 19 17l1.4-1.3-5.2-4.2-4.1-3.7L5 10.5Z"/><path d="M9.5 16.5 12 20"/>',
        'atis' => '<path d="M5 5.5h14M5 10h9M5 14.5h14M5 19h6"/>',
        'route' => '<circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M8 18c6 0 2-12 8-12"/>',
        'gear' => '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7"/>',
        'lock' => '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8.5 10.5V7.8a3.5 3.5 0 0 1 7 0v2.7"/><circle cx="12" cy="15.5" r="1.2"/>',
        'radar' => '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><path d="M12 12 18.5 6"/><circle cx="16" cy="16" r="1.2" fill="currentColor" stroke="none"/>',
        'search' => '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 4.5 4.5"/>',
        'arrow' => '<path d="M4 12h15M13 6l6 6-6 6"/>',
        'book' => '<path d="M4 5.5c2.8-.8 5.5-.5 8 1 2.5-1.5 5.2-1.8 8-1v13c-2.8-.8-5.5-.5-8 1-2.5-1.5-5.2-1.8-8-1v-13Z"/><path d="M12 6.5v13"/>',
        'status' => '<path d="M3 12h4l2.5-6 4 12 2.5-6H21"/>',
        'clock' => '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.2 2"/>',
        'close' => '<path d="m6 6 12 12M18 6 6 18"/>',
    ];
    $body = $paths[$name] ?? $paths['radar'];
    $s = max(12, min(64, $size));
    $cls = trim('v10-icon ' . $class);
    return '<svg class="' . htmlspecialchars($cls, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8')
        . '" width="' . $s . '" height="' . $s . '" viewBox="0 0 24 24" fill="none" stroke="currentColor"'
        . ' stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'
        . $body . '</svg>';
}
