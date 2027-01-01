<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - generated public sitemap.
 *
 * .htaccess serves this file at /sitemap.xml. The page list below is the only
 * list: a URL is added here only after it answers 200 without a session. The
 * pilot-board airports and the permanent status records are read from their
 * real data sources, so the sitemap cannot drift from the pages.
 */

require_once __DIR__ . '/inc/public-shell.php';
require_once __DIR__ . '/inc/status.php';

$origin = atasoft_public_origin();
$today = gmdate('Y-m-d');

$pages = [
    ['/', 'inc/public-landing.php', 'weekly', '1.0'],
    ['/login', 'login.php', 'monthly', '0.9'],
    ['/atis', 'atis.php', 'daily', '0.9'],
    ['/guide', 'guide.php', 'monthly', '0.8'],
    ['/docs', 'docs.php', 'monthly', '0.7'],
    ['/api', 'api/index.php', 'monthly', '0.7'],
    ['/api/docs', 'api/docs/index.php', 'monthly', '0.7'],
    ['/about', 'about.php', 'monthly', '0.6'],
    ['/download', 'download.php', 'weekly', '0.6'],
    ['/status', 'status/index.php', 'hourly', '0.6'],
    ['/terms', 'terms.php', 'yearly', '0.4'],
    ['/privacy', 'privacy.php', 'yearly', '0.4'],
    ['/cookie-policy', 'cookie-policy.php', 'yearly', '0.4'],
    ['/acceptable-use-policy', 'acceptable-use-policy.php', 'yearly', '0.4'],
    ['/intellectual-property-policy', 'intellectual-property-policy.php', 'yearly', '0.4'],
    ['/security-policy', 'security-policy.php', 'yearly', '0.4'],
    ['/refund-policy', 'refund-policy.php', 'yearly', '0.4'],
    ['/reporting-policy', 'reporting-policy.php', 'yearly', '0.4'],
];

$urls = [];
foreach ($pages as [$path, $file, $changefreq, $priority]) {
    $mtime = @filemtime(__DIR__ . '/' . $file);
    $urls[] = [
        'loc' => $origin . $path,
        'lastmod' => $mtime !== false ? gmdate('Y-m-d', $mtime) : $today,
        'changefreq' => $changefreq,
        'priority' => $priority,
    ];
}

$airports = require __DIR__ . '/inc/pilot-airports.php';
$pilotMtime = @filemtime(__DIR__ . '/pilot.php');
foreach (array_keys($airports) as $icao) {
    $urls[] = [
        'loc' => $origin . '/pilot?airport=' . rawurlencode((string) $icao),
        'lastmod' => $pilotMtime !== false ? gmdate('Y-m-d', $pilotMtime) : $today,
        'changefreq' => 'daily',
        'priority' => $icao === 'IRFD' ? '0.8' : '0.6',
    ];
}

foreach (atasoft_status_all() as $event) {
    $id = strtoupper(trim((string) ($event['id'] ?? '')));
    if (preg_match(ATASOFT_STATUS_ID_PATTERN, $id) !== 1) {
        continue;
    }
    $updated = max((int) ($event['started_at'] ?? 0), (int) ($event['updated_at'] ?? 0), (int) ($event['resolved_at'] ?? 0));
    $urls[] = [
        'loc' => $origin . '/status/' . rawurlencode($id),
        'lastmod' => $updated > 0 ? gmdate('Y-m-d', $updated) : $today,
        'changefreq' => 'weekly',
        'priority' => '0.3',
    ];
}

header('Content-Type: application/xml; charset=utf-8');
header('Cache-Control: public, max-age=3600');
header('X-Content-Type-Options: nosniff');
echo '<?xml version="1.0" encoding="UTF-8"?>' . "\n";
?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<?php foreach ($urls as $url): ?>
    <url>
        <loc><?= htmlspecialchars($url['loc'], ENT_XML1 | ENT_QUOTES, 'UTF-8') ?></loc>
        <lastmod><?= htmlspecialchars($url['lastmod'], ENT_XML1 | ENT_QUOTES, 'UTF-8') ?></lastmod>
        <changefreq><?= htmlspecialchars($url['changefreq'], ENT_XML1 | ENT_QUOTES, 'UTF-8') ?></changefreq>
        <priority><?= htmlspecialchars($url['priority'], ENT_XML1 | ENT_QUOTES, 'UTF-8') ?></priority>
    </url>
<?php endforeach; ?>
</urlset>
