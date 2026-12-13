<?php
declare(strict_types=1);

/**
 * Radar Tools: landing sequence, unplanned traffic, weather/runway advice,
 * go-around statistics and replay metadata.
 *
 * The numbers come from the same sources the radar already uses:
 *   - aircraft + matched flight plans (api/controllers/Snapshot.php)
 *   - the published ATIS list (for a wind fallback on the game's airports)
 *   - flight_tracks (for the replay window)
 *   - api/data/airports.json (generated from the website runway data)
 *
 * METAR/TAF are fetched from aviationweather.gov, which needs no API key. If the
 * station is not a real ICAO station, the fetch is empty and the target falls
 * back to the published ATIS wind. With neither source the feature is silent;
 * no key or placeholder is embedded in the response.
 */

const ATASOFT_RADAR_TOOLS_MAP_UNITS_PER_NM = 33.0714285714;
const ATASOFT_RADAR_TOOLS_MAX_LANDING = 5;
const ATASOFT_RADAR_TOOLS_MAX_UNPLANNED = 20;
const ATASOFT_RADAR_TOOLS_WEATHER_TTL = 600;
const ATASOFT_RADAR_TOOLS_WEATHER_RETRY = 300;
const ATASOFT_RADAR_TOOLS_REPLAY_WINDOW = 7200;
const ATASOFT_RADAR_TOOLS_REPLAY_MAX_FRAMES = 720;
const ATASOFT_RADAR_TOOLS_REPLAY_MAX_ROWS = 50000;
const ATASOFT_RADAR_TOOLS_GOAROUND_RETENTION = 3888000; // 45 days
const ATASOFT_RADAR_TOOLS_GOAROUND_MAX_EVENTS = 20000;

/** @return array<string, array{name:string,runways:list<array{name:string,x:?float,y:?float,heading:?float}>}> */
function atasoft_radar_tools_airports(): array
{
    static $airports = null;
    if (is_array($airports)) {
        return $airports;
    }
    $airports = [];
    $file = dirname(__DIR__) . DIRECTORY_SEPARATOR . 'data' . DIRECTORY_SEPARATOR . 'airports.json';
    clearstatcache(true, $file);
    if (!is_file($file)) {
        return $airports;
    }
    $decoded = json_decode((string) @file_get_contents($file), true);
    if (!is_array($decoded)) {
        return $airports;
    }
    foreach ($decoded as $icao => $airport) {
        if (preg_match('/^[A-Z0-9]{4}$/', (string) $icao) !== 1 || !is_array($airport)) {
            continue;
        }
        $runways = [];
        foreach ((array) ($airport['runways'] ?? []) as $runway) {
            if (!is_array($runway)) {
                continue;
            }
            $name = strtoupper(trim((string) ($runway['name'] ?? '')));
            if (preg_match('/^\d{1,2}[LCR]?$/', $name) !== 1) {
                continue;
            }
            $x = isset($runway['x']) && is_numeric($runway['x']) ? (float) $runway['x'] : null;
            $y = isset($runway['y']) && is_numeric($runway['y']) ? (float) $runway['y'] : null;
            $heading = isset($runway['heading']) && is_numeric($runway['heading']) ? (float) $runway['heading'] : null;
            $runways[] = ['name' => $name, 'x' => $x, 'y' => $y, 'heading' => $heading];
        }
        $airports[(string) $icao] = [
            'name' => (string) ($airport['name'] ?? $icao),
            'runways' => $runways,
        ];
    }
    return $airports;
}

/** @return array{name:string,runways:list<array{name:string,x:?float,y:?float,heading:?float}>} */
function atasoft_radar_tools_airport(string $icao): array
{
    $airports = atasoft_radar_tools_airports();
    return $airports[$icao] ?? ['name' => $icao, 'runways' => []];
}

function atasoft_radar_tools_icao($value): string
{
    $icao = strtoupper(trim((string) $value));
    return preg_match('/^[A-Z0-9]{4}$/', $icao) === 1 ? $icao : '';
}

function atasoft_radar_tools_plan_field(?array $plan, string $field): string
{
    if (!is_array($plan)) {
        return '';
    }
    return atasoft_radar_tools_icao($plan[$field] ?? '');
}

function atasoft_radar_tools_type(array $row): string
{
    $plan = is_array($row['flightPlan'] ?? null) ? $row['flightPlan'] : null;
    $value = (string) ($plan['aircraft'] ?? ($row['aircraftType'] ?? ($row['aircraft'] ?? '')));
    $value = trim($value);
    return $value !== '' ? substr($value, 0, 24) : 'Unknown';
}

/**
 * @param array<string, array<string, mixed>> $aircraft
 * @param list<array{name:string,x:?float,y:?float,heading:?float}> $runways
 * @return array{runway:?string,first:?string,next:list<array<string,mixed>>}
 */
function atasoft_radar_tools_sequence(array $aircraft, array $runways, string $icao): array
{
    $usable = [];
    foreach ($runways as $runway) {
        if ($runway['x'] !== null && $runway['y'] !== null) {
            $usable[] = $runway;
        }
    }
    if ($usable === []) {
        return ['runway' => null, 'first' => null, 'next' => []];
    }

    $candidates = [];
    foreach ($aircraft as $id => $row) {
        if (!is_array($row) || !empty($row['isOnGround'])) {
            continue;
        }
        $position = $row['position'] ?? null;
        if (!is_array($position) || !isset($position['x'], $position['y'])) {
            continue;
        }
        $plan = is_array($row['flightPlan'] ?? null) ? $row['flightPlan'] : null;
        $arriving = atasoft_radar_tools_plan_field($plan, 'arriving');
        $departing = atasoft_radar_tools_plan_field($plan, 'departing');
        if ($arriving !== '' && $arriving !== $icao) {
            continue;
        }
        if ($departing !== '' && $departing === $icao) {
            continue;
        }

        $x = (float) $position['x'] / 100;
        $y = (float) $position['y'] / 100;
        $nearest = null;
        $nearestDistance = INF;
        foreach ($usable as $runway) {
            $distance = hypot($x - (float) $runway['x'], $y - (float) $runway['y']);
            if ($distance < $nearestDistance) {
                $nearestDistance = $distance;
                $nearest = $runway;
            }
        }
        if ($nearest === null) {
            continue;
        }
        $distanceNm = $nearestDistance / ATASOFT_RADAR_TOOLS_MAP_UNITS_PER_NM;
        $altitude = (float) ($row['altitude'] ?? 0);
        // An aircraft without a plan is only a landing candidate close to the
        // field in the low-level pattern. A filed arrival may still be 60 NM
        // out, but it must not be a cruising overflight.
        if ($plan === null && ($distanceNm > 25 || $altitude > 12000)) {
            continue;
        }
        if ($distanceNm > 60 || $altitude > 20000) {
            continue;
        }
        $speed = (float) ($row['groundSpeed'] ?? 0);
        if ($speed <= 0) {
            $speed = (float) ($row['speed'] ?? 0);
        }
        $eta = $speed >= 30 ? (int) round(($distanceNm / $speed) * 3600) : null;
        $filed = trim((string) ($plan['callsign'] ?? ''));
        $candidates[] = [
            'callsign' => (string) $id,
            'filed_callsign' => $filed !== '' ? $filed : null,
            'type' => atasoft_radar_tools_type($row),
            'runway' => $nearest['name'],
            'distance_nm' => round($distanceNm, 1),
            'eta_sec' => $eta,
            'altitude_ft' => (int) round($altitude),
            'speed_kt' => (int) round($speed),
            'on_ground' => false,
        ];
    }

    usort($candidates, static function (array $a, array $b): int {
        $aEta = $a['eta_sec'] === null ? PHP_INT_MAX : (int) $a['eta_sec'];
        $bEta = $b['eta_sec'] === null ? PHP_INT_MAX : (int) $b['eta_sec'];
        if ($aEta !== $bEta) {
            return $aEta <=> $bEta;
        }
        return (float) $a['distance_nm'] <=> (float) $b['distance_nm'];
    });
    $candidates = array_slice($candidates, 0, ATASOFT_RADAR_TOOLS_MAX_LANDING);
    foreach ($candidates as $index => &$candidate) {
        $candidate['order'] = $index + 1;
    }
    unset($candidate);

    return [
        'runway' => $candidates[0]['runway'] ?? null,
        'first' => $candidates[0]['callsign'] ?? null,
        'next' => $candidates,
    ];
}

/**
 * @param array<string, array<string, mixed>> $aircraft
 * @param list<array{name:string,x:?float,y:?float,heading:?float}> $runways
 * @return list<array<string,mixed>>
 */
function atasoft_radar_tools_unplanned(array $aircraft, array $runways): array
{
    $usable = [];
    foreach ($runways as $runway) {
        if ($runway['x'] !== null && $runway['y'] !== null) {
            $usable[] = $runway;
        }
    }
    if ($usable === []) {
        return [];
    }

    $rows = [];
    foreach ($aircraft as $id => $row) {
        if (!is_array($row) || is_array($row['flightPlan'] ?? null)) {
            continue;
        }
        $position = $row['position'] ?? null;
        if (!is_array($position) || !isset($position['x'], $position['y'])) {
            continue;
        }
        $x = (float) $position['x'] / 100;
        $y = (float) $position['y'] / 100;
        $distance = INF;
        foreach ($usable as $runway) {
            $distance = min($distance, hypot($x - (float) $runway['x'], $y - (float) $runway['y']));
        }
        $distanceNm = $distance / ATASOFT_RADAR_TOOLS_MAP_UNITS_PER_NM;
        if ($distanceNm > 60) {
            continue;
        }
        $speed = (float) ($row['groundSpeed'] ?? 0);
        if ($speed <= 0) {
            $speed = (float) ($row['speed'] ?? 0);
        }
        $rows[] = [
            'callsign' => (string) $id,
            'type' => atasoft_radar_tools_type($row),
            'distance_nm' => round($distanceNm, 1),
            'altitude_ft' => (int) round((float) ($row['altitude'] ?? 0)),
            'speed_kt' => (int) round($speed),
            'heading' => (int) round((float) ($row['heading'] ?? 0)),
            'on_ground' => !empty($row['isOnGround']),
        ];
    }
    usort($rows, static fn (array $a, array $b): int => (float) $a['distance_nm'] <=> (float) $b['distance_nm']);
    return array_slice($rows, 0, ATASOFT_RADAR_TOOLS_MAX_UNPLANNED);
}

/**
 * @return array{direction:?int,speed_kt:float,gust_kt:?float}
 */
function atasoft_radar_tools_parse_metar_wind(string $metar): ?array
{
    if (preg_match('/(?:^|\s)(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(KT|MPS)(?=\s|$)/i', $metar, $match) !== 1) {
        return null;
    }
    $factor = strtoupper($match[4]) === 'MPS' ? 1.943844 : 1.0;
    $direction = strtoupper($match[1]) === 'VRB' ? null : ((int) $match[1]) % 360;
    return [
        'direction' => $direction,
        'speed_kt' => round(((int) $match[2]) * $factor, 1),
        'gust_kt' => isset($match[3]) && $match[3] !== '' ? round(((int) $match[3]) * $factor, 1) : null,
    ];
}

/**
 * @return array{direction:?int,speed_kt:float,gust_kt:?float}
 */
function atasoft_radar_tools_parse_atis_wind(string $text): ?array
{
    if (preg_match('/(?:^|\s)(\d{3})\/(\d{2,3})(?:G(\d{2,3}))?(?=\s|$)/m', $text, $match) !== 1) {
        return null;
    }
    return [
        'direction' => ((int) $match[1]) % 360,
        'speed_kt' => round((float) $match[2], 1),
        'gust_kt' => isset($match[3]) && $match[3] !== '' ? round((float) $match[3], 1) : null,
    ];
}

/** @return array{content:string,letter:string}|null */
function atasoft_radar_tools_atis_for(string $icao): ?array
{
    $best = null;
    foreach (atasoft_api_atis() as $row) {
        if (!is_array($row) || strtoupper(trim((string) ($row['airport'] ?? ''))) !== $icao) {
            continue;
        }
        $content = trim((string) ($row['content'] ?? ''));
        if ($content === '' && is_array($row['lines'] ?? null)) {
            $content = trim(implode("\n", array_map('strval', $row['lines'])));
        }
        if ($content === '') {
            continue;
        }
        $best = [
            'content' => substr($content, 0, 4000),
            'letter' => (string) ($row['letter'] ?? ''),
        ];
        // The feed normally has one current report per airport; the newest is
        // not timestamped, so keep the first complete row and stop.
        break;
    }
    return $best;
}

/**
 * @param list<array{name:string,x:?float,y:?float,heading:?float}> $runways
 * @param array{direction:?int,speed_kt:float,gust_kt:?float}|null $wind
 * @return array{name:string,heading:float,off_deg:float,headwind_kt:float,crosswind_kt:float}|null
 */
function atasoft_radar_tools_recommend_runway(array $runways, ?array $wind): ?array
{
    if (!is_array($wind) || $wind['direction'] === null || (float) $wind['speed_kt'] <= 2.0) {
        return null;
    }
    $direction = (float) $wind['direction'];
    $speed = (float) $wind['speed_kt'];
    $best = null;
    foreach ($runways as $runway) {
        if ($runway['heading'] === null) {
            continue;
        }
        $off = abs(fmod(((float) $runway['heading'] - $direction + 540.0), 360.0) - 180.0);
        $headwind = $speed * cos(deg2rad($off));
        $crosswind = $speed * sin(deg2rad($off));
        $candidate = [
            'name' => $runway['name'],
            'heading' => $runway['heading'],
            'off_deg' => round($off, 1),
            'headwind_kt' => round($headwind, 1),
            'crosswind_kt' => round(abs($crosswind), 1),
        ];
        if ($best === null
            || $candidate['headwind_kt'] > $best['headwind_kt']
            || ($candidate['headwind_kt'] === $best['headwind_kt']
                && $candidate['crosswind_kt'] < $best['crosswind_kt'])) {
            $best = $candidate;
        }
    }
    return $best;
}

/** @return array<string,mixed> */
function atasoft_radar_tools_weather(string $icao, array $airport): array
{
    $cacheDir = (string) (atasoft_api_config()['paths']['cache'] ?? '');
    $cacheFile = $cacheDir !== ''
        ? $cacheDir . DIRECTORY_SEPARATOR . 'weather-' . $icao . '.json'
        : '';
    $cached = [];
    if ($cacheFile !== '') {
        clearstatcache(true, $cacheFile);
        if (is_file($cacheFile)) {
            $decoded = json_decode((string) @file_get_contents($cacheFile), true);
            if (is_array($decoded)) {
                $cached = $decoded;
            }
        }
    }

    $now = time();
    $attemptedAt = (int) ($cached['attempted_at'] ?? 0);
    $fetchedAt = (int) ($cached['fetched_at'] ?? 0);
    $metar = is_string($cached['metar'] ?? null) ? $cached['metar'] : null;
    $taf = is_string($cached['taf'] ?? null) ? $cached['taf'] : null;
    $mayFetch = $cacheFile !== '' && ($attemptedAt <= 0 || ($now - $attemptedAt) >= ATASOFT_RADAR_TOOLS_WEATHER_RETRY);

    if ($mayFetch && (($now - $fetchedAt) >= ATASOFT_RADAR_TOOLS_WEATHER_TTL || $fetchedAt <= 0)) {
        $base = 'https://aviationweather.gov/api/data/';
        // Two short timeouts: a fictional field has no station here, and the
        // tools page must answer before the browser's 9 s request budget.
        $metarRaw = atasoft_fetch_upstream($base . 'metar?ids=' . rawurlencode($icao) . '&format=raw&taf=false', 1, 2, 0);
        $tafRaw = atasoft_fetch_upstream($base . 'taf?ids=' . rawurlencode($icao) . '&format=raw', 1, 2, 0);
        $metar = is_string($metarRaw) ? trim($metarRaw) : '';
        $taf = is_string($tafRaw) ? trim($tafRaw) : '';
        if ($metar !== '' && (str_starts_with($metar, '{') || strlen($metar) > 4000)) {
            $metar = '';
        }
        if ($taf !== '' && (str_starts_with($taf, '{') || strlen($taf) > 4000)) {
            $taf = '';
        }
        $metar = $metar !== '' ? substr($metar, 0, 4000) : null;
        $taf = $taf !== '' ? substr($taf, 0, 4000) : null;
        $fetchedAt = $now;
        $cached = [
            'attempted_at' => $now,
            'fetched_at' => $fetchedAt,
            'metar' => $metar,
            'taf' => $taf,
        ];
        if ($cacheFile !== '') {
            $tmp = $cacheFile . '.' . getmypid() . '.tmp';
            if (@file_put_contents($tmp, json_encode($cached, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), LOCK_EX) !== false) {
                if (!@rename($tmp, $cacheFile)) {
                    @unlink($tmp);
                }
            }
        }
    }

    $atis = atasoft_radar_tools_atis_for($icao);
    $wind = $metar !== null ? atasoft_radar_tools_parse_metar_wind($metar) : null;
    $windSource = $wind !== null ? 'METAR' : null;
    if ($wind === null && is_array($atis)) {
        $wind = atasoft_radar_tools_parse_atis_wind($atis['content']);
        if ($wind !== null) {
            $windSource = 'ATIS';
        }
    }
    $recommended = atasoft_radar_tools_recommend_runway($airport['runways'], $wind);
    $available = $metar !== null || $taf !== null || $atis !== null;
    $source = $windSource ?? ($metar !== null ? 'METAR' : ($atis !== null ? 'ATIS' : 'NONE'));

    if (!is_array($wind)) {
        $reason = $available
            ? 'Wind is not available in the current weather report.'
            : 'Weather is not available for this airport.';
    } elseif ((float) $wind['speed_kt'] <= 2.0) {
        $reason = 'Wind is calm; no runway preference.';
    } elseif ($recommended !== null) {
        $gust = $wind['gust_kt'] !== null ? ' gusting ' . (int) round((float) $wind['gust_kt']) . ' kt' : '';
        $reason = 'Wind ' . (int) $wind['direction'] . ' at ' . (int) round((float) $wind['speed_kt']) . ' kt'
            . $gust . '; runway ' . $recommended['name'] . ' is ' . (int) round($recommended['off_deg'])
            . ' deg off the wind.';
    } else {
        $reason = 'No runway recommendation is available.';
    }

    return [
        'available' => $available,
        'source' => $source,
        'station' => $icao,
        'metar' => $metar,
        'taf' => $taf,
        'atis' => $atis['content'] ?? null,
        'atis_letter' => $atis['letter'] ?? null,
        'wind' => is_array($wind) ? [
            'direction' => $wind['direction'],
            'speed_kt' => $wind['speed_kt'],
            'gust_kt' => $wind['gust_kt'],
        ] : null,
        'runway' => $recommended['name'] ?? null,
        'reason' => $reason,
        'stale' => $fetchedAt > 0 ? ($now - $fetchedAt) > 1800 : false,
    ];
}

function atasoft_radar_tools_goaround_file(): string
{
    return (string) atasoft_api_config()['project_root'] . DIRECTORY_SEPARATOR . 'storage' . DIRECTORY_SEPARATOR . 'go-arounds.json';
}

/** @return list<array<string,mixed>> */
function atasoft_radar_tools_goaround_events(): array
{
    $file = atasoft_radar_tools_goaround_file();
    if (!is_file($file)) {
        return [];
    }
    $handle = @fopen($file, 'r');
    if ($handle === false) {
        return [];
    }
    $events = [];
    try {
        if (flock($handle, LOCK_SH)) {
            $raw = stream_get_contents($handle);
            $decoded = is_string($raw) && $raw !== '' ? json_decode($raw, true) : null;
            if (is_array($decoded) && is_array($decoded['events'] ?? null)) {
                foreach ($decoded['events'] as $event) {
                    if (is_array($event)) {
                        $events[] = $event;
                    }
                }
            }
            flock($handle, LOCK_UN);
        }
    } finally {
        fclose($handle);
    }
    return $events;
}

function atasoft_radar_tools_goaround_add(array $event): bool
{
    $file = atasoft_radar_tools_goaround_file();
    $dir = dirname($file);
    if (!is_dir($dir) && !@mkdir($dir, 0755, true)) {
        return false;
    }
    $handle = @fopen($file, 'c+');
    if ($handle === false) {
        return false;
    }
    try {
        if (!flock($handle, LOCK_EX)) {
            return false;
        }
        $raw = stream_get_contents($handle);
        $decoded = is_string($raw) && $raw !== '' ? json_decode($raw, true) : null;
        $events = [];
        if (is_array($decoded) && is_array($decoded['events'] ?? null)) {
            $events = array_values(array_filter($decoded['events'], 'is_array'));
        }
        $events[] = $event;
        $cutoff = time() - ATASOFT_RADAR_TOOLS_GOAROUND_RETENTION;
        $events = array_values(array_filter($events, static function (array $row) use ($cutoff): bool {
            return (int) ($row['ts'] ?? 0) >= $cutoff;
        }));
        if (count($events) > ATASOFT_RADAR_TOOLS_GOAROUND_MAX_EVENTS) {
            $events = array_slice($events, -ATASOFT_RADAR_TOOLS_GOAROUND_MAX_EVENTS);
        }
        $body = json_encode(
            ['events' => $events],
            JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE
        );
        if (!is_string($body)) {
            return false;
        }
        rewind($handle);
        if (!ftruncate($handle, 0) || fwrite($handle, $body) === false) {
            return false;
        }
        fflush($handle);
        @chmod($file, 0600);
        return true;
    } finally {
        if (is_resource($handle)) {
            flock($handle, LOCK_UN);
            fclose($handle);
        }
    }
}

/** @return array{date:string,total:int,by_runway:list<array{runway:string,count:int}>,by_type:list<array{type:string,count:int}>,top:list<array{callsign:string,count:int}>} */
function atasoft_radar_tools_goaround_stats(string $icao): array
{
    $date = gmdate('Y-m-d');
    $byRunway = [];
    $byType = [];
    $byCallsign = [];
    $total = 0;
    foreach (atasoft_radar_tools_goaround_events() as $event) {
        if (strtoupper(trim((string) ($event['airport'] ?? ''))) !== $icao) {
            continue;
        }
        $ts = (int) ($event['ts'] ?? 0);
        if ($ts <= 0 || gmdate('Y-m-d', $ts) !== $date) {
            continue;
        }
        $runway = strtoupper(trim((string) ($event['runway'] ?? '')));
        $type = trim((string) ($event['type'] ?? ''));
        $callsign = strtoupper(trim((string) ($event['callsign'] ?? '')));
        if ($runway !== '') {
            $byRunway[$runway] = ($byRunway[$runway] ?? 0) + 1;
        }
        if ($type !== '') {
            $byType[$type] = ($byType[$type] ?? 0) + 1;
        }
        if ($callsign !== '') {
            $byCallsign[$callsign] = ($byCallsign[$callsign] ?? 0) + 1;
        }
        $total++;
    }
    $list = static function (array $counts, string $key): array {
        $rows = [];
        foreach ($counts as $name => $count) {
            $rows[] = [$key => (string) $name, 'count' => (int) $count];
        }
        usort($rows, static fn (array $a, array $b): int => $b['count'] <=> $a['count'] ?: strcmp((string) $a[$key], (string) $b[$key]));
        return $rows;
    };
    $top = $list($byCallsign, 'callsign');
    return [
        'date' => $date,
        'total' => $total,
        'by_runway' => $list($byRunway, 'runway'),
        'by_type' => $list($byType, 'type'),
        'top' => array_slice($top, 0, 5),
    ];
}

/** @return array{from:int,to:int,step:int,frames:int,available:bool} */
function atasoft_radar_tools_replay_meta(): array
{
    $to = time();
    $from = $to - ATASOFT_RADAR_TOOLS_REPLAY_WINDOW;
    try {
        $pdo = atasoft_auth_db();
        $stmt = $pdo->prepare('SELECT MIN(ts) AS first_ts, MAX(ts) AS last_ts FROM flight_tracks WHERE ts >= ?');
        $stmt->execute([$from]);
        $row = $stmt->fetch();
        $first = (int) ($row['first_ts'] ?? 0);
        $last = (int) ($row['last_ts'] ?? 0);
        if ($first > 0 && $last >= $first) {
            $from = max($from, $first);
            $to = min($to, $last);
            return [
                'from' => $from,
                'to' => $to,
                'step' => 10,
                'frames' => max(1, min(ATASOFT_RADAR_TOOLS_REPLAY_MAX_FRAMES, intdiv($to - $from, 10) + 1)),
                'available' => true,
            ];
        }
    } catch (Throwable $e) {
        // A missing or busy archive must not break the live tools page.
    }
    return ['from' => $from, 'to' => $to, 'step' => 10, 'frames' => 0, 'available' => false];
}

/** @return array<string,mixed> */
function atasoft_radar_tools_payload(string $icao): array
{
    $airport = atasoft_radar_tools_airport($icao);
    $aircraft = atasoft_api_aircraft_with_plans();
    $weather = atasoft_radar_tools_weather($icao, $airport);
    $landing = atasoft_radar_tools_sequence($aircraft, $airport['runways'], $icao);
    if ($landing['runway'] === null) {
        $landing['runway'] = $weather['runway'] ?? null;
    }
    return [
        'airport' => $icao,
        'generated_at' => time(),
        'landing' => $landing,
        'unplanned' => atasoft_radar_tools_unplanned($aircraft, $airport['runways']),
        'weather' => $weather,
        'go_arounds' => atasoft_radar_tools_goaround_stats($icao),
        'replay' => atasoft_radar_tools_replay_meta(),
    ];
}

/** @return list<string> */
function atasoft_radar_tools_version_files(string $icao): array
{
    $files = atasoft_api_aircraft_files();
    $cacheDir = (string) (atasoft_api_config()['paths']['cache'] ?? '');
    if ($cacheDir !== '') {
        $files[] = $cacheDir . DIRECTORY_SEPARATOR . 'weather-' . $icao . '.json';
    }
    $files[] = atasoft_radar_tools_goaround_file();
    return $files;
}

/**
 * @return array{from:int,to:int,step:int,frames:list<array{ts:int,aircraft:list<array<string,mixed>>}>,truncated:bool}
 */
function atasoft_radar_tools_replay(int $from, int $to, int $step): array
{
    $step = max(5, min(60, $step));
    $frames = [];
    $truncated = false;
    try {
        $pdo = atasoft_auth_db();
        // Epoch timestamps are not aligned to the step. Pick real archive
        // timestamps about `$step` apart, then fetch every aircraft at those
        // timestamps. `ts % step = 0` would return an empty or near-empty
        // replay for most windows.
        $timesStmt = $pdo->prepare('SELECT DISTINCT ts FROM flight_tracks
            WHERE ts >= ? AND ts <= ? ORDER BY ts ASC');
        $timesStmt->execute([$from, $to]);
        $selected = [];
        $next = $from;
        foreach (($timesStmt->fetchAll() ?: []) as $timeRow) {
            $stamp = (int) ($timeRow['ts'] ?? 0);
            if ($stamp < $next) {
                continue;
            }
            $selected[] = $stamp;
            $next = $stamp + $step;
            if (count($selected) >= ATASOFT_RADAR_TOOLS_REPLAY_MAX_FRAMES) {
                break;
            }
        }
        if ($selected === []) {
            return ['from' => $from, 'to' => $to, 'step' => $step, 'frames' => [], 'truncated' => false];
        }
        $placeholders = implode(',', array_fill(0, count($selected), '?'));
        $stmt = $pdo->prepare('SELECT callsign, x, y, altitude, groundspeed, heading, aircraft, ground, fpl, ts
            FROM flight_tracks
            WHERE ts IN (' . $placeholders . ')
            ORDER BY ts ASC, callsign ASC
            LIMIT ' . (ATASOFT_RADAR_TOOLS_REPLAY_MAX_ROWS + 1));
        $stmt->execute($selected);
        $rows = $stmt->fetchAll() ?: [];
        if (count($rows) > ATASOFT_RADAR_TOOLS_REPLAY_MAX_ROWS) {
            $rows = array_slice($rows, 0, ATASOFT_RADAR_TOOLS_REPLAY_MAX_ROWS);
            $truncated = true;
        }
        foreach ($rows as $row) {
            $ts = (int) ($row['ts'] ?? 0);
            if ($ts <= 0) {
                continue;
            }
            if (!isset($frames[$ts])) {
                $frames[$ts] = ['ts' => $ts, 'aircraft' => []];
            }
            $frames[$ts]['aircraft'][] = [
                'id' => (string) ($row['callsign'] ?? ''),
                'x' => (float) ($row['x'] ?? 0),
                'y' => (float) ($row['y'] ?? 0),
                'alt' => (int) ($row['altitude'] ?? 0),
                'hdg' => (int) ($row['heading'] ?? 0),
                'spd' => (int) ($row['groundspeed'] ?? 0),
                'ground' => (int) ($row['ground'] ?? 0),
                'type' => (string) ($row['aircraft'] ?? ''),
                'fpl' => (int) ($row['fpl'] ?? 0),
            ];
        }
        ksort($frames);
        $frames = array_values($frames);
    } catch (Throwable $e) {
        atasoft_log_error('api', 'radar_replay_failed', ['error' => $e->getMessage()], 60);
        $frames = [];
    }
    return [
        'from' => $from,
        'to' => $to,
        'step' => $step,
        'frames' => $frames,
        'truncated' => $truncated,
    ];
}
