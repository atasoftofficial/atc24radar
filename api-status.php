<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - public status summary (v6.1.8).
 *
 * Read by /status (live figures) and by the radar's scope status tiles. Public
 * on purpose: the status page must work for a signed-out visitor while the
 * radar, the sign-in layer or the database is being repaired. It exposes only
 * the published status register and the same live cache the radar already
 * serves, never an account, a session or a secret.
 */

require_once __DIR__ . '/inc/waf-boot.php';
require_once __DIR__ . '/inc/status.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('X-Content-Type-Options: nosniff');

atasoft_status_sync_maintenance();

$summary = atasoft_status_summary();
$open = array_map('atasoft_status_public', atasoft_status_open());
$live = atasoft_status_live_stats();

echo json_encode([
    'ok' => true,
    'version' => atasoft_version(),
    'generated_at' => time(),
    'summary' => [
        'key' => $summary['key'],
        'label' => $summary['label'],
        'tone' => $summary['tone'],
        'maintenance' => $summary['maintenance'],
        'open' => $summary['open'],
    ],
    'open_count' => $summary['open'],
    'open' => $open,
    'live' => [
        'aircraft' => $live['aircraft'],
        'airborne' => $live['airborne'],
        'controllers' => $live['controllers'],
        'updated_at' => $live['updated_at'],
    ],
], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
