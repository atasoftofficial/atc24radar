<?php
// ATASOFT: does a RE-FILED flight plan replace the superseded one?
//
// The real-world case this locks down: a pilot with a filed IPPH -> ITKO plan
// files a NEW plan (different DEP/ARR) without respawning the aircraft. Both
// plans then sit in AWDEV's /fpls list at the same time, and the OLD one can
// still be the one that owns the exact live callsign key. The radar on the
// live site kept showing the superseded route; the plan on file is the one
// filed last, so the newer filedAt must win.
//
// Run: php tools/verify-fpl-refile.php   (exits non-zero on failure)

require_once __DIR__ . '/../inc/fpl-match.php';

$failures = 0;
$checks = 0;

function check(string $label, $actual, $expected): void
{
    global $failures, $checks;
    $checks++;
    if ($actual === $expected) {
        echo "  ok   $label\n";
        return;
    }
    $failures++;
    echo "  FAIL $label\n       expected: " . var_export($expected, true)
        . "\n       actual:   " . var_export($actual, true) . "\n";
}

$oldPlan = [
    'robloxName'   => 'Pilot_A',
    'callsign'     => 'ACA 1976',
    'realcallsign' => 'Air Canadian-1976',
    'aircraft'     => 'A320',
    'departing'    => 'IPPH',
    'arriving'     => 'ITKO',
    'route'        => 'OLD ROUTE',
    'flightlevel'  => '030',
    'filedAt'      => 1000,
];
$newPlan = [
    'robloxName'   => 'Pilot_A',
    'callsign'     => 'ACA 2050',
    'realcallsign' => '',            // only the typed callsign - no live key
    'aircraft'     => 'A320',
    'departing'    => 'IPPH',
    'arriving'     => 'ILAR',
    'route'        => 'NEW ROUTE',
    'flightlevel'  => '050',
    'filedAt'      => 2000,
];
$otherPilotPlan = [
    'robloxName'   => 'Pilot_B',
    'callsign'     => 'ACA 9999',
    'realcallsign' => 'Air Canadian-1976',
    'aircraft'     => 'B738',
    'departing'    => 'IZOL',
    'arriving'     => 'IBTH',
    'route'        => 'NOT MINE',
    'flightlevel'  => '090',
    'filedAt'      => 3000,
];

$ac = ['playerName' => 'Pilot_A', 'aircraftType' => 'A320'];
$aircraftKey = 'Air Canadian-1976';

echo "1) both plans in the feed, old one owns the exact key\n";
$index = atasoft_fpl_build_index([$oldPlan, $newPlan]);
$match = atasoft_fpl_match($aircraftKey, $ac, $index);
check('matched route', $match['route'] ?? null, 'NEW ROUTE');
check('matched filedAt', $match['filedAt'] ?? null, 2000);

echo "2) feed lists the new plan first (order must not matter)\n";
$index = atasoft_fpl_build_index([$newPlan, $oldPlan]);
$match = atasoft_fpl_match($aircraftKey, $ac, $index);
check('matched route', $match['route'] ?? null, 'NEW ROUTE');

echo "3) another pilot's newer plan must never be attached\n";
$index = atasoft_fpl_build_index([$oldPlan, $newPlan, $otherPilotPlan]);
$match = atasoft_fpl_match($aircraftKey, $ac, $index);
check('still this pilot\'s newest plan', $match['route'] ?? null, 'NEW ROUTE');

echo "4) same pilot, no plan for the aircraft at all\n";
$index = atasoft_fpl_build_index([$otherPilotPlan]);
$match = atasoft_fpl_match($aircraftKey, $ac, $index);
check('refused someone else\'s plan', $match, null);

echo "5) player identity unknown - old conservative order kept\n";
$anonAc = ['playerName' => null, 'aircraftType' => 'A320'];
$index = atasoft_fpl_build_index([$oldPlan, $newPlan]);
$match = atasoft_fpl_match($aircraftKey, $anonAc, $index);
check('exact callsign key still wins', $match['filedAt'] ?? null, 1000);

echo "6) flight level normalised on every match path\n";
$index = atasoft_fpl_build_index([$oldPlan, $newPlan]);
$match = atasoft_fpl_match($aircraftKey, $ac, $index);
check('FL prefix', $match['flightlevel'] ?? null, 'FL050');

echo "7) the newest plan for a player replaces the older one in the index\n";
$index = atasoft_fpl_build_index([$oldPlan, $newPlan]);
check('byPlayer entry', $index['byPlayer']['pilota']['filedAt'] ?? null, 2000);
check('byKey entry (realcallsign kept from newest that claims it)',
    $index['byKey'][$aircraftKey]['filedAt'] ?? null, 1000);

echo "\n$checks checks, $failures failed\n";
exit($failures === 0 ? 0 : 1);
