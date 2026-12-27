<?php
declare(strict_types=1);

require_once __DIR__ . '/../inc/replay-extras.php';

$passed = 0;
$failed = 0;

function check(bool $condition, string $label): void
{
    global $passed, $failed;
    if ($condition) {
        $passed += 1;
        echo "ok $label\n";
    } else {
        $failed += 1;
        echo "FAIL $label\n";
    }
}

check(atasoft_replay_clean_timezone(null) === 'UTC', 'missing zone normalises to UTC');
check(atasoft_replay_clean_timezone('') === 'UTC', 'empty zone normalises to UTC');
check(atasoft_replay_clean_timezone('gmt') === 'UTC', 'GMT is UTC');
check(atasoft_replay_clean_timezone('utc') === 'UTC', 'UTC is accepted in lower case');
check(atasoft_replay_clean_timezone('+03:00') === '+03:00', 'fixed offset survives');
check(atasoft_replay_clean_timezone('europe/istanbul') === 'Europe/Istanbul', 'IANA zone is canonicalised');
check(atasoft_replay_clean_timezone('Not/AZone') === 'UTC', 'unknown zone falls back to UTC');

$now = strtotime('2026-12-20 12:30:00 UTC');
$window = atasoft_replay_global_window([
    'date' => '2026-12-20',
    'hour' => '14',
    'minute' => '00',
    'window' => '60',
    'tz' => 'Europe/Istanbul',
], $now);
check($window['window_start'] === strtotime('2026-12-20 11:00:00 UTC'), 'Istanbul 14:00 + 1H starts at 11:00 UTC');
check($window['window_end'] === strtotime('2026-12-20 12:00:00 UTC'), 'Istanbul 14:00 + 1H ends at 12:00 UTC');
check($window['timezone'] === 'Europe/Istanbul', 'window reports the IANA zone');

$utcWindow = atasoft_replay_global_window([
    'date' => '2026-12-20',
    'hour' => '14',
    'minute' => '00',
    'window' => '60',
], strtotime('2026-12-20 15:00:00 UTC'));
check($utcWindow['window_start'] === strtotime('2026-12-20 14:00:00 UTC') && $utcWindow['timezone'] === 'UTC', 'missing zone uses UTC');

$midnight = atasoft_replay_global_window([
    'date' => '2026-12-20',
    'hour' => '23',
    'minute' => '30',
    'window' => '60',
    'tz' => 'Europe/Istanbul',
], strtotime('2026-12-20 21:30:00 UTC'));
check($midnight['window_end'] === strtotime('2026-12-20 21:00:00 UTC'), 'window never crosses local midnight');

$fixed = atasoft_replay_global_window([
    'date' => '2026-12-20',
    'hour' => '14',
    'minute' => '00',
    'window' => '60',
    'tz' => '+03:00',
], $now);
check($fixed['window_start'] === strtotime('2026-12-20 11:00:00 UTC'), 'fixed +03:00 offset matches Istanbul');

$points = [
    ['ts' => 100, 'ground' => 0, 'emergency' => 1],
    ['ts' => 120, 'ground' => 0, 'emergency' => 0],
    ['ts' => 140, 'ground' => 1, 'emergency' => 0],
    ['ts' => 160, 'ground' => 0, 'emergency' => 0],
];
$events = atasoft_replay_point_events($points);
check(array_column($events, 'type') === ['emergency', 'go-around', 'landing', 'go-around'] || array_column($events, 'type') === ['emergency', 'landing', 'go-around'], 'point events detect emergency and ground transitions');
check(array_column($events, 'type') === ['emergency', 'landing', 'go-around'], 'takeoff from the initial ground state is not a go-around');
check(atasoft_replay_point_events([['ts' => 1, 'ground' => 0]]) === [], 'airborne-only track has no ground event');
check(function_exists('atasoft_replay_group_rows'), 'session grouping helper exists');
check(function_exists('atasoft_replay_events'), 'replay events helper exists');
check(function_exists('atasoft_replay_conflict_events'), 'conflict event helper exists');

echo $failed === 0 ? "PASS ($passed replay fix checks)\n" : "FAIL ($failed of " . ($passed + $failed) . ")\n";
exit($failed === 0 ? 0 : 1);
