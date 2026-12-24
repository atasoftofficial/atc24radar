<?php
declare(strict_types=1);

/**
 * Focused check for inc/replay-store.php. Uses an in-memory database and a
 * temporary stamp, so it never touches storage/atc24radar.sqlite.
 *
 *   php tools/verify-replay-store.php
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once dirname(__DIR__) . '/inc/replay-store.php';

$pdo = new PDO('sqlite::memory:', null, null, [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
]);
$pdo->exec(<<<'SQL'
CREATE TABLE flight_tracks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    callsign TEXT NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    altitude INTEGER NOT NULL DEFAULT 0,
    groundspeed INTEGER NOT NULL DEFAULT 0,
    heading INTEGER NOT NULL DEFAULT 0,
    aircraft TEXT NOT NULL DEFAULT '',
    player TEXT NOT NULL DEFAULT '',
    dep TEXT NOT NULL DEFAULT '',
    arr TEXT NOT NULL DEFAULT '',
    ground INTEGER NOT NULL DEFAULT 0,
    fpl INTEGER NOT NULL DEFAULT 0,
    fpl_callsign TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT '',
    wind TEXT NOT NULL DEFAULT '',
    emergency INTEGER NOT NULL DEFAULT 0,
    route TEXT NOT NULL DEFAULT '',
    rules TEXT NOT NULL DEFAULT '',
    level TEXT NOT NULL DEFAULT '',
    speed INTEGER NOT NULL DEFAULT 0,
    fpm INTEGER NOT NULL DEFAULT 0,
    ts INTEGER NOT NULL
);
CREATE UNIQUE INDEX flight_track_point_idx ON flight_tracks(callsign, ts);
CREATE INDEX flight_track_ts_callsign_idx ON flight_tracks(ts, callsign);
SQL);

$stamp = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'atc24-replay-test-' . getmypid() . '.stamp';
$pruneStamp = $stamp . '.prune';
@unlink($stamp);
@unlink($pruneStamp);

$now = time();
$sample = [
    'callsign' => 'TEST123',
    'position' => ['x' => 12.5, 'y' => 34.5],
    'altitude' => 12000,
    'groundSpeed' => 320,
    'heading' => 90,
    'aircraftType' => 'A320',
    'playerName' => 'Test Pilot',
    'flightPlan' => [
        'callsign' => 'TST123',
        'departing' => 'IRFD',
        'arriving' => 'ITKO',
        'route' => 'IRFD DCT ITKO',
        'flightrules' => 'IFR',
        'flightlevel' => 'FL240',
    ],
    'isOnGround' => false,
    'isEmergencyOccuring' => false,
    'flightStatus' => 'In Flight',
    'wind' => '270/10',
    'speed' => 320,
];

$failures = 0;
$check = static function (string $label, bool $ok) use (&$failures): void {
    echo ($ok ? 'PASS ' : 'FAIL ') . $label . "\n";
    if (!$ok) {
        $failures++;
    }
};

$stored = atasoft_replay_store_tracks($pdo, ['TEST123' => $sample], $now, $stamp);
$check('one fresh snapshot stores one row', $stored === 1);
$again = atasoft_replay_store_tracks($pdo, ['TEST123' => $sample], $now, $stamp);
$check('the same second is not recorded twice', $again === 0);
$sample2 = $sample;
$sample2['altitude'] = 12100;
$stored2 = atasoft_replay_store_tracks($pdo, ['TEST123' => $sample2], $now + 1, $stamp);
$check('a second snapshot stores one row', $stored2 === 1);
$fpm = (int) $pdo->query('SELECT fpm FROM flight_tracks WHERE callsign = \'TEST123\' AND ts = ' . ($now + 1))->fetchColumn();
$check('server recorder derives vertical speed from two reports', $fpm === 6000);

$insert = $pdo->prepare('INSERT INTO flight_tracks (callsign, x, y, ts) VALUES (?, 1, 1, ?)');
$oldTs = $now - 40 * 86400;
$midEven = $now - 2 * 86400;
$midEven -= $midEven % 10;          // older than the 24 h window: removed in full
$midOdd = $midEven + 1;             // older than the 24 h window: removed in full
$recentTs = $now - 3600;            // inside the 24-hour window
foreach ([['OLD40', $oldTs], ['MIDE', $midEven], ['MIDO', $midOdd], ['RECENT', $recentTs]] as $row) {
    $insert->execute($row);
}

$prune = atasoft_replay_prune_tracks($pdo, true, 20, $pruneStamp);
$check('the retention window is 24 hours', ATASOFT_REPLAY_RETENTION_SECONDS === 86400);
$check('retention removed the 40-day row', (int) $pdo->query("SELECT COUNT(*) FROM flight_tracks WHERE callsign = 'OLD40'")->fetchColumn() === 0);
$check('retention removed the 2-day even row', (int) $pdo->query("SELECT COUNT(*) FROM flight_tracks WHERE callsign = 'MIDE'")->fetchColumn() === 0);
$check('retention removed the 2-day odd row', (int) $pdo->query("SELECT COUNT(*) FROM flight_tracks WHERE callsign = 'MIDO'")->fetchColumn() === 0);
$check('the last 24 hours are untouched', (int) $pdo->query("SELECT COUNT(*) FROM flight_tracks WHERE callsign = 'RECENT'")->fetchColumn() === 1);
$check('the server-recorded rows survive', (int) $pdo->query("SELECT COUNT(*) FROM flight_tracks WHERE callsign = 'TEST123'")->fetchColumn() === 2);
$check('the prune reports what it removed', $prune['deleted'] === 3 && $prune['thinned'] === 0);

$stats = atasoft_replay_track_stats($pdo);
$check('stats expose the retention policy', $stats['rows'] === 3 && $stats['retention_seconds'] === ATASOFT_REPLAY_RETENTION_SECONDS);

@unlink(dirname($stamp) . DIRECTORY_SEPARATOR . 'replay-fpm.json');
@unlink($stamp);
@unlink($stamp . '.lock');
@unlink($pruneStamp);
@unlink($pruneStamp . '.lock');

echo $failures === 0 ? "ALL CHECKS PASSED\n" : "{$failures} CHECK(S) FAILED\n";
exit($failures === 0 ? 0 : 1);
