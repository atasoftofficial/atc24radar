<?php
// ATASOFT: verify flight-plan <-> aircraft matching (inc/fpl-match.php).
//
//     php tools/verify-fpl-matching.php
//
// Part 1 runs offline unit checks against hand-built plans: player-identity
// matching, callsign spelling gaps, number-only rejection and the saved-plan
// guard. Part 2 runs the same code against the LIVE /fpls and /acft-data feeds
// and fails if any matched plan belongs to a different, positively identified
// pilot - the exact symptom controllers reported ("the FPL does not match the
// aircraft"). It exits non-zero on any failure, so it can be run before an
// upload.

require_once __DIR__ . '/../inc/upstream.php';
require_once __DIR__ . '/../inc/fpl-match.php';

$failures = 0;
$checks   = 0;

function check(string $label, bool $ok, string $detail = ''): void
{
    global $failures, $checks;
    $checks++;
    if ($ok) {
        echo "  ok   {$label}\n";
        return;
    }
    $failures++;
    echo "  FAIL {$label}" . ($detail !== '' ? " - {$detail}" : '') . "\n";
}

echo "1) offline matching checks\n";

$plans = [
    ['robloxName' => 'PilotA', 'callsign' => 'Trident 1', 'realcallsign' => 'ACA1976',
        'departing' => 'IPPH', 'arriving' => 'IRFD', 'flightlevel' => '050', 'filedAt' => 100],
    ['robloxName' => 'PilotB', 'callsign' => 'Delta 244', 'realcallsign' => 'Belta 6462',
        'departing' => 'IRFD', 'arriving' => 'IPPH', 'flightlevel' => 'FL060', 'filedAt' => 200],
    ['robloxName' => 'PilotC', 'callsign' => 'speedbird3877', 'realcallsign' => 'Qantas-5205',
        'departing' => 'ITKO', 'arriving' => 'IPPH', 'flightlevel' => '035', 'filedAt' => 300],
    ['robloxName' => 'SomeoneElse', 'callsign' => '', 'realcallsign' => 'United-9999',
        'departing' => 'IBTH', 'arriving' => 'ITKO', 'flightlevel' => '070', 'filedAt' => 400],
];
$index = atasoft_fpl_build_index($plans);

check('index counts every plan', $index['plans'] === 4, (string) $index['plans']);
check('flight level normalised once',
    $index['byKey']['ACA1976']['flightlevel'] === 'FL050',
    (string) ($index['byKey']['ACA1976']['flightlevel'] ?? 'missing'));
check('player-indexed plan carries the same normalised level',
    $index['byPlayer']['pilotc']['flightlevel'] === 'FL035',
    (string) ($index['byPlayer']['pilotc']['flightlevel'] ?? 'missing'));

// 1. Exact mixed spelling still matches.
$m = atasoft_fpl_match('ACA1976', ['playerName' => 'PilotA'], $index);
check('exact callsign match', ($m['robloxName'] ?? '') === 'PilotA');

// 2. Live key differs only in spacing/punctuation: core match.
$m = atasoft_fpl_match('ACA 1976', ['playerName' => 'PilotA'], $index);
check('callsign core match ("ACA 1976")', ($m['robloxName'] ?? '') === 'PilotA');

// 3. The real-world case: pilot typed a different callsign than the feed shows.
$m = atasoft_fpl_match('Oantas-5205', ['playerName' => 'PilotC'], $index);
check('player-name match survives a typo in the filed callsign',
    ($m['robloxName'] ?? '') === 'PilotC');

// 4. Same callsign, a DIFFERENT known pilot flying it now: never inherit.
$m = atasoft_fpl_match('Qantas-5205', ['playerName' => 'NewPilot'], $index);
check('reused callsign does not inherit another pilot\'s plan', $m === null,
    $m === null ? '' : (string) ($m['robloxName'] ?? '?'));

// 5. Number-only evidence is refused when the pilot is known and different.
$m = atasoft_fpl_match('Foo-9999', ['playerName' => 'DifferentPilot'], $index);
check('number-only match rejected for a different pilot', $m === null);

// 6. Number-only evidence is accepted when no player identity is available.
$m = atasoft_fpl_match('Foo-9999', ['playerName' => ''], $index);
check('number-only match accepted without a player identity', ($m['robloxName'] ?? '') === 'SomeoneElse');

// 7. The saved-plan store must apply the same rule.
check('saved plan reused for the pilot who filed it',
    atasoft_fpl_belongs($plans[2], 'Qantas-5205', ['playerName' => 'PilotC']) === true);
check('saved plan dropped for a different pilot on the same callsign',
    atasoft_fpl_belongs($plans[2], 'Qantas-5205', ['playerName' => 'NewPilot']) === false);

echo "\n2) live feed check\n";

$fplsRaw = atasoft_fetch_upstream('https://ws.awdevsoftware.org/fpls', 2, 6);
$acftRaw = atasoft_fetch_upstream('https://24data.ptfs.app/acft-data', 2, 6);
$plans   = $fplsRaw ? json_decode($fplsRaw, true) : null;
$live    = $acftRaw ? json_decode($acftRaw, true) : null;

if (!is_array($plans) || !is_array($live)) {
    echo "  SKIP upstream feeds unavailable right now (offline checks above still ran)\n";
} else {
    $index   = atasoft_fpl_build_index($plans);
    $matched = 0;
    $wrong   = 0;
    $noPlan  = [];

    foreach ($live as $callsign => $ac) {
        $fp = atasoft_fpl_match((string) $callsign, is_array($ac) ? $ac : [], $index);
        if ($fp === null) {
            $noPlan[] = (string) $callsign;
            continue;
        }
        $matched++;
        $livePlayer = atasoft_fpl_player_key($ac['playerName'] ?? '');
        $planPlayer = atasoft_fpl_player_key($fp['robloxName'] ?? '');
        $samePlayer = $livePlayer !== '' && $planPlayer !== '' && $livePlayer === $planPlayer;
        $sameCore   = atasoft_fpl_core((string) ($fp['realcallsign'] ?? '')) === atasoft_fpl_core((string) $callsign);
        $flag       = ($samePlayer || $sameCore) ? 'ok  ' : 'WRONG';
        if ($flag === 'WRONG') {
            $wrong++;
        }
        printf("  %s %-24s player=%-18s <- filed=%-18s player=%s\n",
            $flag, $callsign, $livePlayer ?: '-',
            (string) ($fp['realcallsign'] ?? ''), $planPlayer ?: '-');
    }

    printf("\n  aircraft=%d plans=%d matched=%d unmatched=%d wrong=%d\n",
        count($live), count($plans), $matched, count($noPlan), $wrong);
    if ($noPlan) {
        echo '  unmatched: ' . implode(', ', $noPlan) . "\n";
    }

    check('no aircraft carries another pilot\'s plan', $wrong === 0, "{$wrong} wrong");
}

echo "\n" . ($failures === 0 ? "PASS" : "FAIL ({$failures} of {$checks})") . "\n";
exit($failures === 0 ? 0 : 1);
