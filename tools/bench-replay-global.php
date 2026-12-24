<?php
/**
 * ATASOFT v10.0.0 — replay global report benchmark.
 *
 * Copies the live SQLite database to a scratch file, inserts 60 synthetic
 * flights x 30 samples over the last two hours, then measures
 * atasoft_replay_global_report() for a 24-hour UTC window (1 warm-up +
 * 20 iterations). Run: php tools/bench-replay-global.php
 */
$root = dirname(__DIR__);
$temp = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'atc24-bench-replay.sqlite';
@unlink($temp);
copy($root . '/storage/atc24radar.sqlite', $temp);
$pdo = new PDO('sqlite:' . $temp);
$pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
$pdo->exec('DELETE FROM flight_tracks');
$now = time();
$stmt = $pdo->prepare('INSERT INTO flight_tracks (callsign,x,y,altitude,groundspeed,heading,aircraft,player,dep,arr,ground,fpl,fpl_callsign,status,wind,emergency,route,rules,level,speed,fpm,ts)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
$pdo->beginTransaction();
for ($f = 1; $f <= 60; $f++) {
    $callsign = sprintf('SYN%03d', $f);
    for ($i = 0; $i < 30; $i++) {
        $ts = $now - 7200 + $f * 90 + $i * 5;
        $stmt->execute([$callsign, 1000 + $i * 10, 2000 + $f * 20, 3000 + $i * 100, 220, 90, 'A320',
            'Pilot' . $f, 'IRFD', 'IPPH', 0, 1, $callsign, 'enroute', '270/15', 0, 'DCT', 'IFR', 'FL120', 220, 0, $ts]);
    }
}
$pdo->commit();
require $root . '/inc/replay-extras.php';
$window = atasoft_replay_global_window(['date' => gmdate('Y-m-d', $now), 'hour' => 0, 'minute' => 0,
    'window' => 1440, 'tz' => 'UTC'], $now);
atasoft_replay_global_report($pdo, $window); // warm-up
$iterations = 20;
$started = hrtime(true);
for ($i = 0; $i < $iterations; $i++) {
    $report = atasoft_replay_global_report($pdo, $window);
}
$elapsedMs = (hrtime(true) - $started) / 1e6;
printf("global_report avg=%.2f ms total=%.1f ms iterations=%d flights=%d hours_sampled=%d\n",
    $elapsedMs / $iterations, $elapsedMs, $iterations, count($report['flights']),
    array_sum(array_column($report['hours'], 'samples')));
@unlink($temp);
