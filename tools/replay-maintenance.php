<?php
declare(strict_types=1);

/**
 * ATASOFT replay retention maintenance (CLI only).
 *
 *   php tools/replay-maintenance.php             apply the policy, then print stats
 *   php tools/replay-maintenance.php --vacuum    also VACUUM the store
 *
 * Policy (see inc/replay-store.php):
 *   last 24 h      every recorded second
 *   older than 24 h removed automatically (v10.0.0)
 *   older           removed
 *
 * The web request path already runs the same bounded pass once an hour. This
 * tool exists for a cron job and for the first run on an archive that has
 * grown for months; it drains the backlog in batches instead of deleting
 * everything in one long lock.
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once dirname(__DIR__) . '/inc/auth/db.php';
require_once dirname(__DIR__) . '/inc/replay-store.php';

$vacuum = in_array('--vacuum', $argv, true);
$pdo = atasoft_auth_db();

$before = atasoft_replay_track_stats($pdo);
echo "Replay retention\n";
echo '  full resolution: ' . (ATASOFT_REPLAY_FULL_RESOLUTION_SECONDS / 3600) . " h\n";
echo '  retention:       ' . (ATASOFT_REPLAY_RETENTION_SECONDS / 86400) . " days\n";
echo '  thinning:        one second in ' . ATASOFT_REPLAY_THIN_FACTOR . "\n";
echo '  before:          ' . number_format($before['rows']) . ' rows, '
    . number_format($before['bytes'] / 1048576, 1) . " MB\n";

$deleted = 0;
$thinned = 0;
for ($i = 0; $i < 50; $i++) {
    $result = atasoft_replay_prune_tracks($pdo, true, 20);
    $deleted += $result['deleted'];
    $thinned += $result['thinned'];
    if ($result['deleted'] + $result['thinned'] === 0) {
        break;
    }
    // Give writers on the live site a window between batches.
    usleep(200000);
}
echo '  removed (>24 h): ' . number_format($deleted) . " rows\n";
echo '  thinned (10 s):  ' . number_format($thinned) . " rows\n";

if ($vacuum) {
    $started = microtime(true);
    $pdo->exec('VACUUM');
    echo '  VACUUM:          ' . number_format((microtime(true) - $started) * 1000) . " ms\n";
}

$after = atasoft_replay_track_stats($pdo);
echo '  after:           ' . number_format($after['rows']) . ' rows, '
    . number_format($after['bytes'] / 1048576, 1) . " MB\n";
echo "done\n";
