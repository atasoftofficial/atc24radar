<?php
// Turn 31: pure unit test for inc/fpl-sync.php (FPL lifecycle + board cleanup).
$fail = 0;
function t(string $name, bool $cond, string $detail = ''): void {
    global $fail;
    if (!$cond) { $fail++; echo "FAIL  $name" . ($detail !== '' ? " :: $detail" : '') . "\n"; }
    else echo "PASS  $name" . ($detail !== '' ? " :: $detail" : '') . "\n";
}
require dirname(__DIR__) . '/inc/fpl-sync.php';
$dir = sys_get_temp_dir() . '/atasoft-fpl-unit-' . getmypid();
@mkdir($dir, 0755, true);
$store = $dir . '/fpl-store.json';
$board = $dir . '/board.json';
@unlink($store); @unlink($board);

t('board_key canonicalises callsigns', atasoft_board_key('qfa123') === 'QFA123'
    && atasoft_board_key(' qfa_123 ') === 'QFA-123' && atasoft_board_key('') === null
    && atasoft_board_key('--') === null && atasoft_board_key(str_repeat('A', 30)) === null);

$old = ['filedAt' => 100, 'callsign' => 'QFA123', 'route' => 'IRFD ITKO', 'departing' => 'IRFD', 'arriving' => 'ITKO', 'flightlevel' => '080', 'flightrules' => 'IFR', 'squawk' => '1234'];
$new = ['filedAt' => 300, 'callsign' => 'QFA123', 'route' => 'IPPH DCT IRFD', 'departing' => 'IPPH', 'arriving' => 'IRFD', 'flightlevel' => '280', 'flightrules' => 'VFR', 'squawk' => '6042'];
t('signature changes with the route', atasoft_fpl_signature($old) !== atasoft_fpl_signature($new));

// 1) Pre-departure on the ground: the plan stays.
$r = atasoft_fpl_store_cycle($store, ['QFA123' => ['fp' => $old, 'ground' => true]], 3600, 60, 1000);
t('ground pre-departure plan is kept (not airbone yet)', isset($r['store']['QFA123']['fp'])
    && $r['store']['QFA123']['airborne'] === false && !$r['cleared']);
// 2) Airborne: marked airborne, plan kept.
$r = atasoft_fpl_store_cycle($store, ['QFA123' => ['fp' => $old, 'ground' => false]], 3600, 60, 1010);
t('airborne marks the entry airborne and keeps the plan', isset($r['store']['QFA123']['fp']) && $r['store']['QFA123']['airborne'] === true);
// 3) Landing: plan deleted, tombstone written, cleared reports the old plan.
$r = atasoft_fpl_store_cycle($store, ['QFA123' => ['fp' => $old, 'ground' => true]], 3600, 60, 1020);
$e = $r['store']['QFA123'] ?? [];
t('landing deletes the plan and writes a tombstone', !isset($e['fp']) && ($e['clearedAt'] ?? 0) === 1020
    && ($e['clearedFiledAt'] ?? 0) === 100 && isset($r['cleared']['QFA123']), json_encode(['entry' => $e, 'cleared' => array_keys($r['cleared'])]));
// 4) The same old API plan must not come back after landing.
$r = atasoft_fpl_store_cycle($store, ['QFA123' => ['fp' => $old, 'ground' => true]], 3600, 60, 1030);
t('stale API plan is refused by the tombstone after landing', !isset($r['store']['QFA123']['fp']) && !isset($r['cleared']['QFA123']));
// 5) A brand-new API plan (new filedAt + content) is accepted for the next flight.
$r = atasoft_fpl_store_cycle($store, ['QFA123' => ['fp' => $new, 'ground' => true]], 3600, 60, 1040);
$e = $r['store']['QFA123'] ?? [];
t('new API plan is accepted and clears the tombstone', ($e['fp']['filedAt'] ?? 0) === 300 && !isset($e['clearedAt'])
    && ($e['airborne'] ?? null) === false, json_encode($e));
// 6) Fly and land again; the second plan is retired and only a newer one is accepted.
atasoft_fpl_store_cycle($store, ['QFA123' => ['fp' => $new, 'ground' => false]], 3600, 60, 1050);
$r = atasoft_fpl_store_cycle($store, ['QFA123' => ['fp' => $new, 'ground' => true]], 3600, 60, 1060);
t('second landing cleans the second plan', !isset($r['store']['QFA123']['fp']) && isset($r['cleared']['QFA123']));
$r = atasoft_fpl_store_cycle($store, ['QFA123' => ['fp' => $new, 'ground' => true]], 3600, 60, 1070);
t('second plan is refused if the API repeats it', !isset($r['store']['QFA123']['fp']));
$third = $new; $third['filedAt'] = 400; $third['route'] = 'IRFD DCT ITKO'; $third['squawk'] = '7000';
$r = atasoft_fpl_store_cycle($store, ['QFA123' => ['fp' => $third, 'ground' => true]], 3600, 60, 1080);
t('third plan (newer filedAt) is accepted', ($r['store']['QFA123']['fp']['filedAt'] ?? 0) === 400);
// 7) Leaving the feed for TTL removes the entry.
$r = atasoft_fpl_store_cycle($store, [], 3600, 60, 1080 + 3601);
t('entry expires after leaving the feed for the TTL', !isset($r['store']['QFA123']));
// 8) Legacy entry without the airborne flag is treated as airborne and cleaned on ground.
$legacy = ['QFA123' => ['fp' => $old, 'filedAt' => 100, 'lastSeen' => 2000]];
file_put_contents($store, json_encode($legacy));
$r = atasoft_fpl_store_cycle($store, ['QFA123' => ['fp' => null, 'ground' => true]], 3600, 60, 2010);
t('legacy plan stored without the airborne flag is cleaned on the ground', !isset($r['store']['QFA123']['fp']) && !empty($r['store']['QFA123']['clearedAt']));

// 9) Board prune removes every key shape tied to the landed plan and keeps other flights.
file_put_contents($board, json_encode(['updatedAt' => 1, 'flights' => [
    'QFA123' => ['squawk' => '6042', 'dep' => 'IRFD'], 'QFA-123' => ['squawk' => '6042'], 'PGS12' => ['squawk' => '4521'],
]]));
$removed = atasoft_flightboard_prune($board, [['feed' => 'QFA123', 'fp' => $old + ['realcallsign' => 'QFA_123']]]);
$after = json_decode((string) file_get_contents($board), true);
t('board prune removes landed keys (feed + realcallsign) and keeps other flights', $removed === ['QFA123', 'QFA-123']
    && !isset($after['flights']['QFA123']) && !isset($after['flights']['QFA-123']) && isset($after['flights']['PGS12'])
    && $after['updatedAt'] > 1, json_encode(['removed' => $removed, 'keys' => array_keys($after['flights'])]));
t('board prune on a missing file is a safe no-op', atasoft_flightboard_prune($dir . '/none.json', [['feed' => 'QFA123']]) === []);

@unlink($store); @unlink($store . '.lock'); @unlink($board); @unlink($board . '.lock'); @rmdir($dir);
echo "\n" . ($fail ? "RESULT: FAIL ($fail failed)" : "RESULT: PASS (all FPL sync unit checks)") . "\n";
exit($fail ? 1 : 0);
