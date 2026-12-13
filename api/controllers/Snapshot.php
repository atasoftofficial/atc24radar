<?php
declare(strict_types=1);

/**
 * Shared, prepared data snapshots.
 *
 * The API does not run its own upstream collector. It reads and refreshes the
 * same cache files the radar already uses, through the same lock/attempt/retry
 * helper (inc/upstream.php). One refresh serves every API consumer and every
 * connected SSE client, so the upstream host never sees one request per client.
 */

/** @return array{data:?array,fetched_at:int,age:?int,stale:bool,error:?string} */
function atasoft_api_raw_snapshot(string $dataset, bool $refresh = true): array
{
    $config = atasoft_api_config();
    $spec = $config['upstream'][$dataset] ?? null;
    $result = ['data' => null, 'fetched_at' => 0, 'age' => null, 'stale' => true, 'error' => null];
    if (!is_array($spec)) {
        $result['error'] = 'unknown_dataset';
        return $result;
    }

    $cacheKey = 'dataset:' . $dataset;
    $snapshotHit = false;
    $snapshotCached = atasoft_api_cache_get('snapshot', $cacheKey, $snapshotHit);
    if ($snapshotHit && is_array($snapshotCached)) {
        $cachedAt = (int) ($snapshotCached['cached_at'] ?? 0);
        $freshCache = $cachedAt > 0
            && (time() - $cachedAt) <= max(1, (int) $config['cache']['snapshot_seconds']);
        if (!$refresh || $freshCache) {
            $cached = $snapshotCached;
            unset($cached['cached_at']);
            $cached['age'] = (int) ($cached['fetched_at'] ?? 0) > 0
                ? max(0, time() - (int) $cached['fetched_at']) : null;
            $cached['stale'] = $cached['age'] === null || $cached['age'] > (int) $spec['stale'];
            return $cached;
        }
    }

    $file = (string) $spec['cache'];
    $ttl = max(1, (int) $spec['ttl']);
    $raw = null;

    if ($refresh) {
        try {
            if (($spec['transport'] ?? 'curl') === 'stream') {
                $raw = atasoft_api_stream_cached($file, (string) $spec['url'], $ttl, true);
            } elseif ($dataset === 'fpls') {
                $raw = atasoft_get_cached_curl($file, (string) $spec['url'], $ttl, 4, 'atasoft_fpl_list_plausible', 5, true);
            } else {
                $raw = atasoft_get_cached_curl($file, (string) $spec['url'], $ttl, 4, null, 5, true);
            }
        } catch (Throwable $e) {
            $result['error'] = 'collector_failed';
        }
    }

    clearstatcache(true, $file);
    if (is_file($file)) {
        $result['fetched_at'] = (int) @filemtime($file);
        $result['age'] = max(0, time() - $result['fetched_at']);
    }

    $decoded = is_string($raw) && $raw !== '' ? json_decode($raw, true) : null;
    if (!is_array($decoded)) {
        // A caller may still be holding the last good copy even when the fetch
        // just failed; read it directly rather than reporting "no data".
        if (is_file($file)) {
            $decoded = json_decode((string) @file_get_contents($file), true);
        }
    }
    if (is_array($decoded)) {
        $result['data'] = $decoded;
        if ($result['error'] === 'collector_failed') {
            $result['error'] = null;
        }
    } elseif ($result['error'] === null) {
        $result['error'] = 'invalid_payload';
    }

    $result['stale'] = $result['age'] === null || $result['age'] > (int) $spec['stale'];
    $cacheTtl = max(5, min(60, (int) ($spec['stale'] ?? 15)));
    atasoft_api_cache_set('snapshot', $cacheKey, $result + ['cached_at' => time()], $cacheTtl);
    return $result;
}

/**
 * Stream-wrapper cache helper for the aircraft feed. data.php owns the browser
 * endpoint's copy of this helper; the API bootstrap does not load data.php, so
 * it must not call that function directly. Keeping the same lock/attempt rules
 * here means the API and the radar still share one cache file and one fetch.
 */
function atasoft_api_stream_cached(string $cacheFile, string $upstreamUrl, int $maxAge, bool $allowFetch = true): ?string
{
    if (function_exists('atasoft_get_cached')) {
        return atasoft_get_cached($cacheFile, $upstreamUrl, $maxAge, $allowFetch);
    }
    $dir = dirname($cacheFile);
    if (!is_dir($dir)) {
        @mkdir($dir, 0755, true);
    }
    clearstatcache(true, $cacheFile);
    $exists = is_file($cacheFile);
    if ($exists && (time() - (int) @filemtime($cacheFile)) < $maxAge) {
        return (string) @file_get_contents($cacheFile);
    }
    if (!$allowFetch) {
        return $exists ? (string) @file_get_contents($cacheFile) : null;
    }
    $lock = @fopen($cacheFile . '.lock', 'c');
    if ($lock && flock($lock, LOCK_EX | LOCK_NB)) {
        clearstatcache(true, $cacheFile);
        $stale = !is_file($cacheFile) || (time() - (int) @filemtime($cacheFile)) >= $maxAge;
        if ($stale && !atasoft_cache_failed_recently($cacheFile, 3)) {
            $fresh = atasoft_fetch_upstream($upstreamUrl, 1, 3, 0);
            if ($fresh !== false && strlen((string) $fresh) > 10) {
                @file_put_contents($cacheFile, $fresh, LOCK_EX);
            } else {
                atasoft_cache_mark_attempt($cacheFile);
            }
        }
        flock($lock, LOCK_UN);
        @fclose($lock);
    } elseif ($lock) {
        @fclose($lock);
    }
    return is_file($cacheFile) ? (string) @file_get_contents($cacheFile) : null;
}

/** @return array<string, array<string, mixed>> */
function atasoft_api_aircraft(): array
{
    $snapshot = atasoft_api_raw_snapshot('aircraft');
    $data = $snapshot['data'];
    if (!is_array($data) || $data === []) {
        return [];
    }
    $clean = [];
    foreach ($data as $callsign => $row) {
        if (is_array($row)) {
            $clean[(string) $callsign] = $row;
        }
    }
    return $clean;
}

/** @return list<array<string, mixed>> */
function atasoft_api_flight_plans(bool $refresh = true): array
{
    $snapshot = atasoft_api_raw_snapshot('fpls', $refresh);
    $data = $snapshot['data'];
    $plans = [];
    if (is_array($data)) {
        foreach ($data as $row) {
            if (is_array($row)) {
                $plans[] = $row;
            }
        }
    }

    // The API runs on the same host as the radar. That host can receive a bare
    // [] from /fpls over IPv4, while a normal browser connection gets the real
    // list; the website already falls back to the list a visitor's browser
    // posted (cache/fpls-client.json). The desktop API did not, so the same
    // aircraft could have a plan on the web and "No FLP" on Windows. Use the
    // same fallback here, under the same freshness rule.
    if (function_exists('atasoft_client_plans_should_replace')
        && function_exists('atasoft_client_plans_read')
        && atasoft_client_plans_should_replace($plans, $snapshot['age'] ?? null)) {
        $root = (string) (atasoft_api_config()['project_root'] ?? dirname(__DIR__, 2));
        $clientPlans = atasoft_client_plans_read($root . '/cache/fpls-client.json', 120);
        if ($clientPlans !== []) {
            $plans = array_values(array_filter($clientPlans, 'is_array'));
        }
    }
    return $plans;
}

/** @return list<array<string, mixed>> */
function atasoft_api_controllers(): array
{
    $snapshot = atasoft_api_raw_snapshot('controllers');
    $data = $snapshot['data'];
    if (!is_array($data)) {
        return [];
    }
    $rows = [];
    foreach ($data as $row) {
        if (is_array($row)) {
            $rows[] = $row;
        }
    }
    return $rows;
}

/** @return list<array<string, mixed>> */
function atasoft_api_atis(): array
{
    $snapshot = atasoft_api_raw_snapshot('atis');
    $data = $snapshot['data'];
    if (!is_array($data)) {
        return [];
    }
    $rows = [];
    foreach ($data as $row) {
        if (is_array($row)) {
            $rows[] = $row;
        }
    }
    return $rows;
}

/**
 * A plan saved by data.php for this aircraft, when the live /fpls list no
 * longer carries it.
 *
 * The website keeps a plan through the whole flight even if AWDEV drops it
 * from the feed (cache/fpl-store.json). The Windows app read only the live
 * list, so a plan that vanished mid-flight disappeared from the scope while
 * the web still showed it. A restored plan must pass the same evidence check
 * as a live match: a reused callsign cannot inherit another pilot's plan.
 */
function atasoft_api_stored_plan(array $store, string $callsign, array $row): ?array
{
    if (!function_exists('atasoft_fpl_belongs') || $store === []) {
        return null;
    }
    $best = null;
    $entry = $store[$callsign]['fp'] ?? null;
    if (is_array($entry) && atasoft_fpl_belongs($entry, $callsign, $row)) {
        $best = $entry;
    }

    $playerKey = function_exists('atasoft_fpl_player_key')
        ? atasoft_fpl_player_key($row['playerName'] ?? '') : '';
    if ($playerKey !== '') {
        foreach ($store as $saved) {
            $fp = $saved['fp'] ?? null;
            if (!is_array($fp)) {
                continue;
            }
            if (atasoft_fpl_player_key($fp['robloxName'] ?? '') !== $playerKey) {
                continue;
            }
            if (!atasoft_fpl_belongs($fp, $callsign, $row)) {
                continue;
            }
            if ($best === null || (int) ($fp['filedAt'] ?? 0) > (int) ($best['filedAt'] ?? 0)) {
                $best = $fp;
            }
        }
    }
    return $best;
}

/**
 * Aircraft rows exactly as upstream sends them, plus the plan that really
 * belongs to this aircraft (the same matcher data.php uses) and the server
 * trail.
 *
 * @return array<string, array<string, mixed>>
 */
function atasoft_api_aircraft_with_plans(): array
{
    $aircraft = atasoft_api_aircraft();
    if ($aircraft === []) {
        return [];
    }

    // The website matches a plan by callsign, normalized callsign, player
    // identity, callsign core and flight number (inc/fpl-match.php). The API
    // used to match ONLY playerName === robloxName, so a plan the radar showed
    // was missing from the same aircraft in the Windows app whenever the feed
    // key and the filed player name differed. Use the one matcher both sides
    // can agree on.
    $plans = atasoft_api_flight_plans();
    // The API bootstrap always loads inc/fpl-match.php. A local fallback here
    // used to re-match by player only and was unreachable; it is gone so there
    // is exactly one matching rule.
    $index = atasoft_fpl_build_index($plans);

    // The same server-side trail store data.php fills. It lets the desktop app
    // draw a full track the moment it opens instead of starting from the first
    // frame it happened to see. Missing or corrupt store: empty trails.
    $store = [];
    $storeFile = atasoft_api_config()['project_root'] . DIRECTORY_SEPARATOR . 'cache' . DIRECTORY_SEPARATOR . 'fpl-store.json';
    clearstatcache(true, $storeFile);
    if (is_file($storeFile)) {
        $decodedStore = json_decode((string) @file_get_contents($storeFile), true);
        if (is_array($decodedStore)) {
            $store = $decodedStore;
        }
    }

    $trails = [];
    $trailFile = atasoft_api_config()['project_root'] . DIRECTORY_SEPARATOR . 'cache' . DIRECTORY_SEPARATOR . 'trails.json';
    clearstatcache(true, $trailFile);
    if (is_file($trailFile)) {
        $decodedTrails = json_decode((string) @file_get_contents($trailFile), true);
        if (is_array($decodedTrails) && isset($decodedTrails['trails']) && is_array($decodedTrails['trails'])) {
            $trails = $decodedTrails['trails'];
        }
    }

    foreach ($aircraft as $callsign => $row) {
        $plan = atasoft_fpl_match((string) $callsign, $row, $index);
        // data.php keeps the saved plan when it is NEWER than the live one: a
        // re-file that drops out of /fpls must not leave the old route on the
        // Windows scope. Match that rule, not only the missing-plan case.
        $stored = atasoft_api_stored_plan($store, (string) $callsign, $row);
        if ($stored !== null
            && ($plan === null
                || (int) ($stored['filedAt'] ?? 0) > (int) ($plan['filedAt'] ?? 0))) {
            $plan = $stored;
        }
        // A missing plan is null, never an invented object. The upstream fields
        // above are untouched; flightPlan and trail are the only added keys.
        $aircraft[$callsign]['flightPlan'] = $plan;
        $aircraft[$callsign]['trail'] = is_array($trails[$callsign] ?? null) ? $trails[$callsign] : [];
    }
    return $aircraft;
}

/**
 * The exact body /api/acft-data and /api/sse/acft-data send.
 *
 * Building it means matching every aircraft to a flight plan, which is the one
 * non-trivial piece of work the API does. It is therefore prepared once per
 * second and shared: a hundred SSE clients do not cause a hundred matches, and
 * a normal poll inside that second is a file read.
 *
 * @return array<string, array<string, mixed>>
 */
function atasoft_api_prepared_aircraft_payload(): array
{
    $file = atasoft_api_path('cache') . DIRECTORY_SEPARATOR . 'acft-response.json';
    $cacheHit = false;
    $cachedPayload = atasoft_api_cache_get('snapshot', 'prepared:aircraft', $cacheHit);
    if ($cacheHit && is_array($cachedPayload)
        && (time() - (int) ($cachedPayload['built_at'] ?? 0)) < 1
        && is_array($cachedPayload['data'] ?? null)) {
        return $cachedPayload['data'];
    }
    $read = static function () use ($file): ?array {
        clearstatcache(true, $file);
        if (!is_file($file)) {
            return null;
        }
        $decoded = json_decode((string) @file_get_contents($file), true);
        if (!is_array($decoded) || !isset($decoded['data']) || !is_array($decoded['data'])) {
            return null;
        }
        return $decoded;
    };

    $cached = $read();
    if (is_array($cached) && (time() - (int) ($cached['built_at'] ?? 0)) < 1) {
        atasoft_api_cache_set('snapshot', 'prepared:aircraft', $cached, 5);
        return $cached['data'];
    }

    $lock = @fopen($file . '.lock', 'c');
    if (!$lock) {
        $stale = $read();
        return is_array($stale) ? $stale['data'] : [];
    }
    // Never block a PHP worker behind another one that is building the same
    // payload. A cold cache under a burst used to stack every request on this
    // lock. The loser waits briefly for the winner's file and otherwise falls
    // back to the last good copy; it does not queue up.
    $locked = flock($lock, LOCK_EX | LOCK_NB);
    if (!$locked) {
        for ($attempt = 0; $attempt < 3; $attempt++) {
            usleep(100000);
            $waiting = $read();
            if (is_array($waiting) && (time() - (int) ($waiting['built_at'] ?? 0)) <= 5) {
                atasoft_api_cache_set('snapshot', 'prepared:aircraft', $waiting, 5);
                if ($lock) {
                    @fclose($lock);
                }
                return $waiting['data'];
            }
        }
        $stale = $read();
        if (is_array($stale)) {
            atasoft_api_cache_set('snapshot', 'prepared:aircraft', $stale, 5);
            if ($lock) {
                @fclose($lock);
            }
            return $stale['data'];
        }
        if ($lock) {
            @fclose($lock);
        }
        return [];
    }
    try {
        $again = $read();
        if (is_array($again) && (time() - (int) ($again['built_at'] ?? 0)) < 1) {
            atasoft_api_cache_set('snapshot', 'prepared:aircraft', $again, 5);
            return $again['data'];
        }
        $data = atasoft_api_aircraft_with_plans();
        if ($data !== []) {
            $body = json_encode(
                ['built_at' => time(), 'data' => $data],
                JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE
            );
            if (is_string($body)) {
                $tmp = $file . '.' . getmypid() . '.tmp';
                if (@file_put_contents($tmp, $body, LOCK_EX) !== false) {
                    if (!@rename($tmp, $file)) {
                        @file_put_contents($file, $body, LOCK_EX);
                        @unlink($tmp);
                    }
                    @chmod($file, 0600);
                }
            }
            // This is the desktop and SSE writer. Before this call, only the
            // web data.php path recorded flight_tracks, so an app-only session
            // left the archive empty. The record is once per fresh upstream
            // second; the replay store dedupes a second data.php writer.
            atasoft_trails_record_snapshot($data);
            atasoft_api_cache_set('snapshot', 'prepared:aircraft', ['built_at' => time(), 'data' => $data], 5);
            return $data;
        }
    } finally {
        flock($lock, LOCK_UN);
        @fclose($lock);
    }

    // Upstream is unavailable right now: a recently prepared copy is still a
    // truthful answer, and the age is visible in /api/health.
    $stale = $read();
    if (is_array($stale)) {
        atasoft_api_cache_set('snapshot', 'prepared:aircraft', $stale, 5);
        return $stale['data'];
    }
    return [];
}

/**
 * One multiplexed snapshot for the SSE stream. Aircraft uses the shared
 * prepared file (the same one every polling client uses); the other datasets
 * go through the same shared TTL/lock helper. A fresh cache is just a file
 * read; when it is stale one stream refreshes it and the other streams keep
 * serving the last shared copy instead of each opening their own upstream
 * request.
 *
 * @return array{aircraft:array<string,array<string,mixed>>,controllers:list<array<string,mixed>>,atis:list<array<string,mixed>>,flightplans:list<array<string,mixed>>,cache:array<string,int|null>}
 */
function atasoft_api_sse_feed(): array
{
    $aircraft = atasoft_api_prepared_aircraft_payload();
    $controllers = atasoft_api_raw_snapshot('controllers', true);
    $atis = atasoft_api_raw_snapshot('atis', true);
    $flightplans = atasoft_api_flight_plans();
    // Same cached snapshot the matcher just used; this only reads its age for
    // /api/health. No second upstream request.
    $fplsSnapshot = atasoft_api_raw_snapshot('fpls', false);
    $list = static function ($data): array {
        if (!is_array($data)) {
            return [];
        }
        return array_values(array_filter($data, 'is_array'));
    };
    $token = static function (string $dataset): string {
        $config = atasoft_api_config();
        $file = (string) ($config['upstream'][$dataset]['cache'] ?? '');
        clearstatcache(true, $file);
        $mtime = $file !== '' && is_file($file) ? (int) @filemtime($file) : 0;
        $size = $file !== '' && is_file($file) ? (int) @filesize($file) : 0;
        return $mtime . ':' . $size;
    };
    $fplToken = $token('fpls');
    $clientFpl = atasoft_api_config()['project_root'] . DIRECTORY_SEPARATOR . 'cache' . DIRECTORY_SEPARATOR . 'fpls-client.json';
    clearstatcache(true, $clientFpl);
    if (is_file($clientFpl)) {
        $fplToken .= ':' . (int) @filemtime($clientFpl) . ':' . (int) @filesize($clientFpl);
    }
    $aircraftToken = $token('aircraft') . ':' . $fplToken
        . ':' . (is_file(atasoft_api_path('cache') . DIRECTORY_SEPARATOR . 'acft-response.json')
            ? (int) @filemtime(atasoft_api_path('cache') . DIRECTORY_SEPARATOR . 'acft-response.json') : 0);
    return [
        'aircraft' => $aircraft,
        'controllers' => $list($controllers['data'] ?? null),
        'atis' => $list($atis['data'] ?? null),
        'flightplans' => $flightplans,
        'json' => [
            'aircraft' => atasoft_api_shared_event_json('aircraft', $aircraft, $aircraftToken, true),
            'controllers' => atasoft_api_shared_event_json('controllers', $list($controllers['data'] ?? null), $token('controllers')),
            'atis' => atasoft_api_shared_event_json('atis', $list($atis['data'] ?? null), $token('atis')),
            'flightplans' => atasoft_api_shared_event_json('flightplans', $flightplans, $fplToken),
        ],
        'cache' => [
            'controllers_age' => $controllers['age'],
            'atis_age' => $atis['age'],
            'fpls_age' => $fplsSnapshot['age'],
        ],
    ];
}

/**
 * Encode a dataset once per shared snapshot version, not once per SSE client.
 * The event name and mtime/size token identify the exact snapshot; an APCu
 * cache miss falls back to a normal json_encode for the current request.
 *
 * @param mixed $value
 */
function atasoft_api_shared_event_json(string $eventName, $value, string $token, bool $emptyAsObject = false): string
{
    $cacheKey = $eventName . ':' . $token . ':' . ($emptyAsObject ? 'object' : 'array');
    $hit = false;
    $cached = atasoft_api_cache_get('sse-json', $cacheKey, $hit);
    if ($hit && is_string($cached)) {
        return $cached;
    }
    $encode = $emptyAsObject && (is_array($value) && $value === []) ? new stdClass() : $value;
    $body = json_encode($encode, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    if (!is_string($body)) {
        $body = $emptyAsObject ? '{}' : '[]';
    }
    atasoft_api_cache_set('sse-json', $cacheKey, $body, 10);
    return $body;
}

/**
 * Files whose content decides one endpoint's body. A version token built from
 * their stat lets an unchanged poll answer 304 before the payload is built.
 *
 * @return list<string>
 */
function atasoft_api_dataset_files(string ...$datasets): array
{
    $config = atasoft_api_config();
    $files = [];
    foreach ($datasets as $dataset) {
        $file = (string) ($config['upstream'][$dataset]['cache'] ?? '');
        if ($file !== '') {
            $files[] = $file;
        }
    }
    return $files;
}

/** @return list<string> */
function atasoft_api_fpl_files(): array
{
    $cache = atasoft_api_config()['project_root'] . DIRECTORY_SEPARATOR . 'cache' . DIRECTORY_SEPARATOR;
    $files = atasoft_api_dataset_files('fpls');
    // The fallbacks are part of the plan answer, so a change to either one must
    // change the ETag. Otherwise a client that sends If-None-Match keeps the
    // no-plan payload after the browser list or the saved store updates.
    $files[] = $cache . 'fpls-client.json';
    $files[] = $cache . 'fpl-store.json';
    return $files;
}

/** @return list<string> */
function atasoft_api_aircraft_files(): array
{
    $files = array_merge(atasoft_api_dataset_files('aircraft'), atasoft_api_fpl_files());
    $files[] = atasoft_api_config()['project_root'] . DIRECTORY_SEPARATOR . 'cache' . DIRECTORY_SEPARATOR . 'trails.json';
    return $files;
}

/**
 * @param list<string> $files
 * @return array{etag:string,mtime:int}
 */
function atasoft_api_dataset_version(string $endpoint, array $files): array
{
    $parts = [$endpoint];
    $mtime = 0;
    foreach ($files as $file) {
        clearstatcache(true, $file);
        // The cache file is rewritten on every refresh even when the upstream
        // bytes are identical, so mtime alone would change the ETag every
        // second and no poll could ever answer 304. Hash the content instead;
        // the file is small and the build would read it anyway.
        $hash = is_file($file) ? @hash_file('sha256', $file) : false;
        $parts[] = is_string($hash) ? $hash : '0';
        $stat = is_file($file) ? @stat($file) : false;
        if (is_array($stat)) {
            $mtime = max($mtime, (int) $stat['mtime']);
        }
    }
    return [
        'etag' => '"' . substr(hash('sha256', implode('|', $parts)), 0, 32) . '"',
        'mtime' => $mtime,
        // Only a cache that is still inside its refresh window may answer 304
        // before the build. Otherwise the early answer would skip the refresh
        // and the API could serve the same stale copy forever.
        'fresh' => $mtime > 0 && (time() - $mtime) <= 1,
    ];
}

/** @return array{etag:string,mtime:int} */
function atasoft_api_aircraft_version(): array
{
    return atasoft_api_dataset_version('acft-data', atasoft_api_aircraft_files());
}

/** @return array<string, mixed> */
function atasoft_api_health(bool $refresh = true): array
{
    $aircraft = atasoft_api_raw_snapshot('aircraft', $refresh);
    $controllers = atasoft_api_raw_snapshot('controllers', $refresh);
    $atis = atasoft_api_raw_snapshot('atis', $refresh);
    $fpls = atasoft_api_raw_snapshot('fpls', $refresh);
    // Health reports the plan count the API actually serves, including the
    // fallbacks, but must not trigger an upstream fetch of its own.
    $flightPlans = atasoft_api_flight_plans($refresh);
    $pressure = function_exists('atasoft_api_pressure_summary') ? atasoft_api_pressure_summary() : [];

    // Landing and health checks are the most reliable request types during an
    // incident. Let them drive the same throttled recovery path as ordinary
    // admitted traffic so a finished overload cannot leave a stale public
    // incident open indefinitely.
    if (function_exists('atasoft_api_overload_watch') && empty($pressure['overloaded'])) {
        atasoft_api_overload_watch(false, $pressure);
    }

    $aircraftPresent = is_array($aircraft['data']);
    $aircraftFresh = $aircraftPresent && !$aircraft['stale'];
    $controllersPresent = is_array($controllers['data']);
    $atisPresent = is_array($atis['data']);
    $fplsPresent = is_array($fpls['data']) || $flightPlans !== [];
    $state = 'online';
    if (!$aircraftPresent) {
        $state = 'down';
    } elseif (!$controllersPresent || !$atisPresent || !$fplsPresent || !empty($pressure['overloaded'])) {
        // API state describes whether the API can serve its datasets. An old
        // cache is still served; the separate `upstream` flag and cache ages
        // explain that the feed itself is stale. Do not turn the whole API red
        // merely because nobody has polled an endpoint recently.
        $state = 'degraded';
    }
    if (atasoft_api_kv_get('overload_incident_id', '') !== '') {
        $state = $state === 'down' ? 'down' : 'degraded';
    }

    $database = true;
    try {
        $dbStarted = microtime(true);
        atasoft_api_db()->query('SELECT 1');
        if (function_exists('atasoft_api_perf_add')) {
            atasoft_api_perf_add('db_read_ms', (microtime(true) - $dbStarted) * 1000);
        }
    } catch (Throwable $e) {
        $database = false;
        $state = 'down';
    }

    $cacheStats = function_exists('atasoft_api_cache_stats') ? atasoft_api_cache_stats() : [];
    $perf = function_exists('atasoft_api_perf_summary') ? atasoft_api_perf_summary() : [];
    $activeSse = function_exists('atasoft_api_active_sse_count') ? atasoft_api_active_sse_count() : 0;
    $load = function_exists('sys_getloadavg') ? @sys_getloadavg() : false;
    $cpus = (int) (getenv('NUMBER_OF_PROCESSORS') ?: 0);

    return [
        'upstream' => $aircraftFresh,
        // Keep the legacy field's value contract; live SSE counts are exposed
        // under performance.active_sse instead.
        'downstreamWS' => 0,
        'aircraft' => is_array($aircraft['data']) ? count($aircraft['data']) : 0,
        'controllers' => is_array($controllers['data']) ? count($controllers['data']) : 0,
        'atis' => is_array($atis['data']) ? count($atis['data']) : 0,
        'flightPlans' => count($flightPlans),
        'state' => $state,
        'status' => $state,
        'database' => $database,
        'overload' => [
            'active' => atasoft_api_kv_get('overload_incident_id', '') !== '',
            'incident' => atasoft_api_kv_get('overload_incident_id', '') ?: null,
        ],
        'queue' => [
            'active' => (int) ($pressure['active'] ?? 0),
            'queued' => (int) ($pressure['queued'] ?? 0),
            'utilization' => (float) ($pressure['queue_utilization'] ?? 0.0),
        ],
        'cache' => [
            'aircraft_age' => $aircraft['age'],
            'controllers_age' => $controllers['age'],
            'atis_age' => $atis['age'],
            'fpls_age' => $fpls['age'],
        ],
        // Sampling data for the operator. These fields are additive; clients
        // that only know the v7.0.0 shape can ignore them.
        'performance' => [
            'response_ms' => round((microtime(true) - (float) ($_SERVER['REQUEST_TIME_FLOAT'] ?? microtime(true))) * 1000, 2),
            'memory_bytes' => memory_get_usage(true),
            'memory_limit' => (string) ini_get('memory_limit'),
            'memory_ratio' => round(function_exists('atasoft_api_memory_ratio') ? atasoft_api_memory_ratio() : 0.0, 3),
            'load_ratio' => round(function_exists('atasoft_api_load_ratio') ? atasoft_api_load_ratio() : 0.0, 3),
            'load_available' => is_array($load),
            'cpu_count' => $cpus > 0 ? $cpus : null,
            'active_http' => (int) ($pressure['active'] ?? 0),
            'queued_http' => (int) ($pressure['queued'] ?? 0),
            'active_sse' => $activeSse,
            'max_concurrent_http' => (int) (atasoft_api_config()['limits']['max_concurrent_requests'] ?? 0),
            'php_pid' => getmypid(),
            'php_sapi' => PHP_SAPI,
            'fpm' => function_exists('fastcgi_finish_request'),
            'cache' => $cacheStats,
            'database' => $perf,
        ],
        'version' => function_exists('atasoft_version') ? atasoft_version() : '',
        'generated_at' => time(),
    ];
}
