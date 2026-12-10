<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - public pilot board data.
 *
 * The signed-in radar fetches airport-flights.php, atis-list.php and
 * controllers.php behind the API guard. The pilot board is deliberately
 * public and read-only, so it must not weaken those guards. This endpoint
 * performs the same cached upstream reads itself and returns only the public
 * flight, ATIS and controller data. It never reads accounts, messages,
 * sessions, board notes or settings.
 *
 * GET /pilot-data.php?airport=IRFD
 */

require_once __DIR__ . '/inc/upstream.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: public, max-age=5, stale-while-revalidate=10');
header('X-Content-Type-Options: nosniff');

$icao = strtoupper(trim((string) ($_GET['airport'] ?? 'IRFD')));
if (!preg_match('/^[A-Z]{4}$/', $icao)) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid airport code (must be 4 letters)']);
    exit;
}

/**
 * Read a public JSON list through the project's existing cache/retry helper.
 * A failed refresh keeps the last good copy instead of blanking the board.
 *
 * @return array<int, mixed>
 */
function atasoft_pilot_list(string $url, string $cacheFile, int $maxAge): array
{
    $raw = atasoft_get_cached_curl($cacheFile, $url, $maxAge, 4, null, 6);
    if ($raw === null && is_file($cacheFile)) {
        $raw = (string) @file_get_contents($cacheFile);
    }
    if ($raw === null || $raw === '') {
        return [];
    }
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? array_values($decoded) : [];
}

$dep = atasoft_pilot_list(
    "https://ws.awdevsoftware.org/dep/{$icao}",
    __DIR__ . "/cache/pilot-dep-{$icao}.json",
    6
);

$arr = atasoft_pilot_list(
    "https://ws.awdevsoftware.org/arr/{$icao}",
    __DIR__ . "/cache/pilot-arr-{$icao}.json",
    6
);

$atisList = atasoft_pilot_list(
    'https://ws.awdevsoftware.org/atis',
    __DIR__ . '/cache/atis-list.json',
    10
);

$controllers = atasoft_pilot_list(
    'https://ws.awdevsoftware.org/controllers',
    __DIR__ . '/cache/controllers.json',
    6
);

/** Keep only the fields the public board displays. The upstream plan also
 *  carries the pilot's Roblox name and other operator fields; the public page
 *  does not need them, so they are not exposed here. */
function atasoft_pilot_public_plans(array $plans): array
{
    $fields = ['callsign', 'realcallsign', 'aircraft', 'flightrules', 'departing', 'arriving', 'route', 'flightlevel', 'filedAt'];
    $out = [];
    foreach ($plans as $plan) {
        if (!is_array($plan)) {
            continue;
        }
        $row = [];
        foreach ($fields as $field) {
            if (array_key_exists($field, $plan)) {
                $row[$field] = $plan[$field];
            }
        }
        $out[] = $row;
    }
    return $out;
}

$dep = atasoft_pilot_public_plans($dep);
$arr = atasoft_pilot_public_plans($arr);

$atis = null;
foreach ($atisList as $entry) {
    if (is_array($entry) && strtoupper((string) ($entry['airport'] ?? '')) === $icao) {
        $atis = $entry;
        break;
    }
}

$atc = [];
foreach ($controllers as $entry) {
    if (is_array($entry) && strtoupper((string) ($entry['airport'] ?? '')) === $icao) {
        $atc[] = $entry;
    }
}

echo json_encode([
    'airport' => $icao,
    'dep' => $dep,
    'arr' => $arr,
    'atis' => $atis,
    'controllers' => $atc,
    'fetched_at' => time(),
], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
