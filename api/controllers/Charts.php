<?php
declare(strict_types=1);

/**
 * Published chart catalogue (9.1.2).
 *
 * Every ORIGINAL plate this build ships lives under public/assets/maps/<ICAO>/
 * exactly as published by the ptfs-charts project. The approach selector, the
 * Windows chart page, the chart library and /api/charts all need the same
 * list, so it is built here once and cached.
 *
 * The old derived files (GROUND.svg, TAXIWAYS.svg, RWY_*.svg) stay in the
 * folder untouched for older code paths, but they are not published plates and
 * are never returned by the catalogue. The catalogue is data only: no file is
 * copied, renamed or edited. Each entry keeps the published filename.
 */

/** True for an unchanged ptfs-charts plate; false for the old derived files. */
function atasoft_is_original_chart(string $file): bool
{
    $name = strtoupper($file);
    if (strtolower(pathinfo($file, PATHINFO_EXTENSION)) !== 'svg') {
        return false;
    }
    if ($name === 'GROUND.SVG' || $name === 'TAXIWAYS.SVG' || str_starts_with($name, 'RWY_')) {
        return false;
    }
    return true;
}

/** The chart's role, from the published filename. */
function atasoft_chart_kind(string $file): string
{
    $name = strtoupper($file);
    if ($name === 'GROUND.SVG' || preg_match('/ GROUND CHART\.SVG$/', $name) === 1) {
        return 'ground';
    }
    if ($name === 'TAXIWAYS.SVG') {
        return 'taxiways';
    }
    if (str_starts_with($name, 'RWY_')) {
        return 'runway';
    }
    return 'approach';
}

/** A short human label: "GROUND DIAGRAM", "06 ILS", "COC1A DEPARTURE". */
function atasoft_chart_label(string $file, string $kind): string
{
    $base = strtoupper(pathinfo($file, PATHINFO_FILENAME));
    if ($kind === 'ground') {
        return 'GROUND DIAGRAM';
    }
    if ($kind === 'taxiways') {
        return 'TAXIWAY DIAGRAM';
    }
    if ($kind === 'runway') {
        return 'RUNWAY ' . str_replace('_', ' ', substr($base, 4));
    }
    $plain = trim((string) preg_replace('/^[A-Z]{3,4}[ _-]+/', '', $base));
    return str_replace(['_', '-'], ' ', $plain !== '' ? $plain : $base);
}

/** The runway a plate belongs to, when the filename carries one. */
function atasoft_chart_runway(string $file): string
{
    $base = strtoupper(pathinfo($file, PATHINFO_FILENAME));
    if (preg_match('/^RWY[_-]([0-9]{1,2}[LCR]?|[NESW]{1,2})$/', $base, $match) === 1) {
        return $match[1];
    }
    if (preg_match('/^[A-Z]{3,4}[ _-]+([0-9]{1,2}[LCR]?)\b/', $base, $match) === 1) {
        return $match[1];
    }
    // 10.0.0: plates that carry the runway later in the name ("IPPH GHA ILS LOC
    // RWY 11", "ITKO RNAV RNP RWY 13 - FAA") still expose it for search.
    if (preg_match('/\bRWY[ _-]?([0-9]{1,2}[LCR]?)\b/', $base, $match) === 1) {
        return $match[1];
    }
    return '';
}

/**
 * Build the catalogue from disk. Sorted by airport, then kind, then filename.
 *
 * @return array{generated:int, attribution:string, charts:array<int,array<string,mixed>>}
 */
function atasoft_chart_catalog_build(string $mapsRoot): array
{
    $charts = [];
    if (!is_dir($mapsRoot)) {
        return ['generated' => time(), 'attribution' => '', 'charts' => []];
    }
    $folders = scandir($mapsRoot) ?: [];
    foreach ($folders as $folder) {
        if (preg_match('/^[A-Z]{3,4}$/', $folder) !== 1) {
            continue;
        }
        $path = $mapsRoot . '/' . $folder;
        if (!is_dir($path)) {
            continue;
        }
        $files = scandir($path) ?: [];
        foreach ($files as $file) {
            if (!atasoft_is_original_chart($file)) {
                continue;
            }
            $kind = atasoft_chart_kind($file);
            $full = $path . '/' . $file;
            $charts[] = [
                'icao' => $folder,
                'file' => $file,
                'kind' => $kind,
                'label' => atasoft_chart_label($file, $kind),
                'runway' => atasoft_chart_runway($file),
                'bytes' => is_file($full) ? (int) filesize($full) : 0,
                'source' => str_contains($file, ' GHA ') ? 'github-24charts' : 'ptfs-charts',
            ];
        }
    }
    usort($charts, static function (array $a, array $b): int {
        $order = ['ground' => 0, 'approach' => 1, 'runway' => 2, 'taxiways' => 3];
        $ka = $order[$a['kind']] ?? 9;
        $kb = $order[$b['kind']] ?? 9;
        return [$a['icao'], $ka, $a['file']] <=> [$b['icao'], $kb, $b['file']];
    });
    return [
        'generated' => time(),
        'attribution' => 'PTFS Charts by Treelon, CC BY-SA 4.0 - https://github.com/Treelon/ptfs-charts; GitHub approach charts (GHA) from 24Charts - https://github.com/ptfstools/24charts',
        'charts' => $charts,
    ];
}

/** Filter by airport and a free-text query (airport, filename, label, runway). */
function atasoft_chart_filter(array $catalog, string $icao = '', string $query = ''): array
{
    $icao = strtoupper(trim($icao));
    $needle = strtolower(trim($query));
    $out = [];
    foreach (($catalog['charts'] ?? []) as $chart) {
        if (!is_array($chart)) {
            continue;
        }
        if ($icao !== '' && ($chart['icao'] ?? '') !== $icao) {
            continue;
        }
        if ($needle !== '') {
            $haystack = strtolower(
                ($chart['icao'] ?? '') . ' ' . ($chart['file'] ?? '') . ' ' .
                ($chart['label'] ?? '') . ' ' . ($chart['runway'] ?? '') . ' ' . ($chart['kind'] ?? '')
            );
            if (!str_contains($haystack, $needle)) {
                continue;
            }
        }
        $out[] = $chart;
    }
    return $out;
}

/**
 * The cached catalogue plus the filtered slice the caller asked for.
 *
 * @return array<string,mixed>
 */
function atasoft_charts_payload(string $icao = '', string $query = ''): array
{
    $root = dirname(__DIR__, 2) . '/public/assets/maps';
    $ttl = 900;
    $hit = false;
            $catalog = atasoft_api_cache_get('charts', 'catalog-10.0', $hit);
    if (!$hit || !is_array($catalog) || !isset($catalog['charts'])) {
        $catalog = atasoft_chart_catalog_build($root);
        atasoft_api_cache_set('charts', 'catalog-10.0', $catalog, $ttl);
    }
    $charts = atasoft_chart_filter($catalog, $icao, $query);
    $airports = [];
    foreach (($catalog['charts'] ?? []) as $chart) {
        $code = (string) ($chart['icao'] ?? '');
        if ($code === '') {
            continue;
        }
        $airports[$code] = ($airports[$code] ?? 0) + 1;
    }
    ksort($airports);
    return [
        'version' => defined('ATASOFT_VERSION') ? (string) ATASOFT_VERSION : '',
        'icao' => strtoupper(trim($icao)),
        'query' => trim($query),
        'generated' => (int) ($catalog['generated'] ?? time()),
        'count' => count($charts),
        'total' => count($catalog['charts'] ?? []),
        'airports' => $airports,
        'attribution' => (string) ($catalog['attribution'] ?? ''),
        'charts' => $charts,
    ];
}
