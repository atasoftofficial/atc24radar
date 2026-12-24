<?php
declare(strict_types=1);

/**
 * ATASOFT 9.1.0 chart catalogue check.
 *
 * The catalogue is the one list the web selector, the Windows chart page, the
 * chart library and /api/charts share, so it is tested against the real
 * published folders:
 *   - every original ptfs-charts plate is returned (63 plates, 31 airports);
 *   - the old derived files (GROUND.svg, TAXIWAYS.svg, RWY_*.svg) are never
 *     returned as plates, but remain on disk untouched;
 *   - the original ground chart is the ground plate and keeps its filename;
 *   - runway designators and human labels are read from original names;
 *   - search matches a field, a runway and a plate type;
 *   - an unknown field returns nothing instead of a broken list.
 */

require __DIR__ . '/../api/config/bootstrap.php';

$root = dirname(__DIR__) . '/public/assets/maps';
$catalog = atasoft_chart_catalog_build($root);
$checks = 0;
$failures = 0;

function check(string $name, bool $ok, string $detail = ''): void
{
    global $checks, $failures;
    $checks++;
    if ($ok) {
        echo "  ok   {$name}\n";
        return;
    }
    $failures++;
    echo "  FAIL {$name}" . ($detail !== '' ? " :: {$detail}" : '') . "\n";
}

$charts = $catalog['charts'] ?? [];
check('catalogue has 63 original + 31 GitHub approach charts', count($charts) === 94, (string) count($charts));
check('catalogue has 31 airports', count(array_unique(array_column($charts, 'icao'))) === 31,
    (string) count(array_unique(array_column($charts, 'icao'))));

$byFile = [];
foreach ($charts as $chart) {
    $byFile[$chart['icao'] . '/' . $chart['file']] = $chart;
}
check('no legacy derived file is listed as a plate',
    !isset($byFile['IRFD/GROUND.svg']) && !isset($byFile['IRFD/TAXIWAYS.svg']) &&
    !isset($byFile['IRFD/RWY_NE.svg']));
check('the legacy files still exist on disk',
    is_file($root . '/IRFD/GROUND.svg') && is_file($root . '/IRFD/TAXIWAYS.svg') &&
    is_file($root . '/IRFD/RWY_NE.svg'));
check('IRFD original ground chart is the ground plate',
    ($byFile['IRFD/IRFD Ground Chart.svg']['kind'] ?? '') === 'ground' &&
    ($byFile['IRFD/IRFD Ground Chart.svg']['label'] ?? '') === 'GROUND DIAGRAM');
check('IPPH plates (8 original + 4 GitHub approach) are all listed', count(atasoft_chart_filter($catalog, 'IPPH', '')) === 12);
check('ITKO plates (4 original + 3 GitHub approach) are all listed', count(atasoft_chart_filter($catalog, 'ITKO', '')) === 7);
check('ISAU plates (1 original + 2 GitHub approach) are all listed', count(atasoft_chart_filter($catalog, 'ISAU', '')) === 3);
check('IGRV plates (4 original + 2 GitHub approach) are all listed', count(atasoft_chart_filter($catalog, 'IGRV', '')) === 6);
check('heliport originals are listed',
    isset($byFile['IGCG/IGCG Heliport Chart.svg']) && isset($byFile['IOCG/IOCG Heliport Chart.svg']));

$ils = $byFile['IPPH/IPPH 15 ILS.svg'] ?? null;
check('ILS plate is an approach plate with its runway',
    is_array($ils) && $ils['kind'] === 'approach' && $ils['runway'] === '15');
check('an original plate carries a human label',
    is_array($ils) && $ils['label'] === '15 ILS');

$irfd = atasoft_chart_filter($catalog, 'IRFD', '');
check('airport filter returns only that field (ground + 4 GitHub approach plates)', count($irfd) === 5 &&
    ($irfd[0]['file'] ?? '') === 'IRFD Ground Chart.svg');
$groundSearch = atasoft_chart_filter($catalog, 'IRFD', 'ground');
check('search finds the original ground plate', count($groundSearch) === 1 &&
    ($groundSearch[0]['file'] ?? '') === 'IRFD Ground Chart.svg');
$ilsSearch = atasoft_chart_filter($catalog, 'IPPH', '15 ils');
check('search finds an approach plate', count($ilsSearch) >= 1 &&
    ($ilsSearch[0]['file'] ?? '') === 'IPPH 15 ILS.svg');
$missing = atasoft_chart_filter($catalog, 'ZZZZ', '');
check('unknown airport returns no charts', $missing === []);
$nothing = atasoft_chart_filter($catalog, 'IRFD', 'boeing 747');
check('a query with no match returns no charts', $nothing === []);

foreach ($charts as $chart) {
    $full = $root . '/' . $chart['icao'] . '/' . $chart['file'];
    if (!is_file($full) || $chart['bytes'] <= 0) {
        check('every listed original exists on disk', false, $chart['file']);
        break;
    }
}
check('every listed original exists on disk', true);

check('attribution names the upstream project and licence',
    str_contains((string) ($catalog['attribution'] ?? ''), 'Treelon/ptfs-charts') &&
    str_contains((string) ($catalog['attribution'] ?? ''), 'CC BY-SA 4.0'));

echo $failures === 0
    ? "verify-charts: PASS ({$checks} checks)\n"
    : "verify-charts: FAIL ({$failures} of {$checks} checks failed)\n";
exit($failures === 0 ? 0 : 1);
