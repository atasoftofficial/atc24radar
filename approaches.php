<?php
require_once __DIR__ . '/inc/auth/api-guard.php';
// ATASOFT ATC24 Radar - original approach/ground chart list endpoint (9.1.2).
//
// Replaces the old Node/Express `GET /approaches/:icao` route. Pure
// filesystem listing under public/assets/maps/<ICAO> - no upstream call
// needed. Called as approaches.php?icao=IRFD.
//
// It returns the unchanged original ptfs-charts plates, including the
// original <ICAO> Ground Chart.svg. The old derived files (GROUND.svg,
// TAXIWAYS.svg, RWY_*.svg) stay on disk for compatibility but are not plates
// and are never listed here.

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');

$icao = strtoupper(trim($_GET['icao'] ?? ''));
if (!preg_match('/^[A-Z]{3,4}$/', $icao)) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid airport code']);
    exit;
}

$folder = __DIR__ . '/public/assets/maps/' . $icao;

if (!is_dir($folder)) {
    http_response_code(404);
    echo json_encode(['error' => "Airport not found, $folder"]);
    exit;
}

$svgs = array_values(array_filter(scandir($folder) ?: [], function ($file) {
    if (strtolower(pathinfo($file, PATHINFO_EXTENSION)) !== 'svg') {
        return false;
    }
    $upper = strtoupper($file);
    if ($upper === 'GROUND.SVG' || $upper === 'TAXIWAYS.SVG' || str_starts_with($upper, 'RWY_')) {
        return false;
    }
    return true;
}));
natcasesort($svgs);
echo json_encode(array_values($svgs));
