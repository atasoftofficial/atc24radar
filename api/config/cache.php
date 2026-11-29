<?php
declare(strict_types=1);

/**
 * Shared in-memory cache for the public API.
 *
 * APCu is the primary backend: it is process-shared inside one PHP-FPM pool,
 * needs no extra daemon and is available on the hosting this site uses. When
 * APCu is missing or disabled every caller falls back to the existing SQLite
 * path, so a cache outage can never make authorization fail open.
 *
 * The cache is deliberately small and short-lived:
 *   - application rows are invalidated explicitly after admin changes and
 *     expire after a few seconds even for changes made outside this process;
 *   - rate counters are atomic APCu values with a TTL, and fall back to the
 *     existing SQLite counters when APCu is unavailable;
 *   - snapshots are read-through caches; the JSON file on disk remains the
 *     source of truth and the fallback.
 *
 * Values are only ever arrays, strings, integers or booleans. No credential is
 * stored in APCu.
 */

const ATASOFT_API_CACHE_FORMAT = '7.0.1';

function atasoft_api_cache_apcu_enabled(): bool
{
    static $enabled = null;
    if (is_bool($enabled)) {
        return $enabled;
    }
    $enabled = function_exists('apcu_fetch')
        && function_exists('apcu_store')
        && function_exists('apcu_delete')
        && function_exists('apcu_add')
        && function_exists('apcu_inc')
        && function_exists('apcu_cas')
        && function_exists('apcu_exists')
        && (!function_exists('apcu_enabled') || apcu_enabled());
    return $enabled;
}

/** The backend used by the current worker. */
function atasoft_api_cache_backend(): string
{
    return atasoft_api_cache_apcu_enabled() ? 'apcu' : 'sqlite-fallback';
}

/** @var array<string, mixed> */
$GLOBALS['atasoftApiCacheLocal'] = [];
/** @var array{hits:int,misses:int} */
$GLOBALS['atasoftApiCacheStats'] = ['hits' => 0, 'misses' => 0];
/** @var array<string, float|int> */
$GLOBALS['atasoftApiPerf'] = [];

function atasoft_api_cache_namespace(): string
{
    return 'atasoft-api:' . ATASOFT_API_CACHE_FORMAT;
}

/**
 * A group epoch lets one admin action invalidate every entry in a group
 * without scanning or clearing unrelated APCu data.
 */
function atasoft_api_cache_epoch(string $group): int
{
    if (!atasoft_api_cache_apcu_enabled()) {
        return 0;
    }
    $key = atasoft_api_cache_namespace() . ':epoch:' . $group;
    $found = false;
    $value = apcu_fetch($key, $found);
    if ($found) {
        return max(1, (int) $value);
    }
    if (apcu_add($key, 1, 0)) {
        return 1;
    }
    $value = apcu_fetch($key, $found);
    return $found ? max(1, (int) $value) : 1;
}

function atasoft_api_cache_key(string $group, string $key): string
{
    // APCu keys have a length limit. Hashing the caller's logical key keeps
    // endpoint paths and domains from making invalid or very long keys.
    return atasoft_api_cache_namespace()
        . ':' . $group
        . ':' . atasoft_api_cache_epoch($group)
        . ':' . sha1($key);
}

/**
 * Read a shared value.
 *
 * @param bool|null $hit set to whether the value was found
 * @return mixed
 */
function atasoft_api_cache_get(string $group, string $key, ?bool &$hit = null)
{
    $hit = false;
    $full = atasoft_api_cache_key($group, $key);
    if (array_key_exists($full, $GLOBALS['atasoftApiCacheLocal'])) {
        $hit = true;
        $GLOBALS['atasoftApiCacheStats']['hits']++;
        return $GLOBALS['atasoftApiCacheLocal'][$full];
    }
    if (atasoft_api_cache_apcu_enabled()) {
        $found = false;
        $value = apcu_fetch($full, $found);
        if ($found) {
            $GLOBALS['atasoftApiCacheLocal'][$full] = $value;
            $GLOBALS['atasoftApiCacheStats']['hits']++;
            $hit = true;
            return $value;
        }
    }
    $GLOBALS['atasoftApiCacheStats']['misses']++;
    return null;
}

function atasoft_api_cache_set(string $group, string $key, $value, int $ttl = 5): void
{
    $full = atasoft_api_cache_key($group, $key);
    $GLOBALS['atasoftApiCacheLocal'][$full] = $value;
    if (atasoft_api_cache_apcu_enabled()) {
        apcu_store($full, $value, max(1, $ttl));
    }
}

function atasoft_api_cache_delete(string $group, string $key): void
{
    $full = atasoft_api_cache_key($group, $key);
    unset($GLOBALS['atasoftApiCacheLocal'][$full]);
    if (atasoft_api_cache_apcu_enabled()) {
        apcu_delete($full);
    }
}

/** Invalidate all entries in one logical group. */
function atasoft_api_cache_bump(string $group): void
{
    if (!atasoft_api_cache_apcu_enabled()) {
        // Local per-request entries must not survive an admin mutation either.
        // Without APCu there is no shared value to invalidate, so dropping the
        // request-local map is cheap and keeps same-request tests correct.
        $GLOBALS['atasoftApiCacheLocal'] = [];
        return;
    }
    $key = atasoft_api_cache_namespace() . ':epoch:' . $group;
    $ok = false;
    apcu_inc($key, 1, $ok);
    if (!$ok) {
        // A second worker may be creating the epoch at the same time. Storing
        // the current time is still monotonic enough for this purpose.
        apcu_store($key, time(), 0);
    }
}

/**
 * Atomic APCu counter. Returns null when the caller must use SQLite.
 */
function atasoft_api_cache_increment(string $group, string $key, int $ttl = 120): ?int
{
    if (!atasoft_api_cache_apcu_enabled()) {
        return null;
    }
    $full = atasoft_api_cache_key($group, $key);
    for ($attempt = 0; $attempt < 3; $attempt++) {
        if (apcu_add($full, 1, max(1, $ttl))) {
            return 1;
        }
        $ok = false;
        $count = apcu_inc($full, 1, $ok);
        if ($ok && is_int($count)) {
            return max(1, $count);
        }
        // The entry expired between add and inc; retry the add.
        usleep(500);
    }
    return null;
}

/**
 * Atomic minimum-interval check. The value stored is the last accepted
 * timestamp; CAS makes exactly one concurrent request win the same second.
 *
 * @return array{allowed:bool,retry_after:int}|null null means use SQLite
 */
function atasoft_api_cache_interval(string $bucket, int $interval): ?array
{
    if (!atasoft_api_cache_apcu_enabled()) {
        return null;
    }
    $interval = max(1, $interval);
    $full = atasoft_api_cache_key('interval', $bucket);
    $now = time();
    $ttl = max(2, $interval + 2);
    if (!apcu_exists($full)) {
        apcu_add($full, 0, $ttl);
    }
    for ($attempt = 0; $attempt < 4; $attempt++) {
        $found = false;
        $last = apcu_fetch($full, $found);
        if (!$found) {
            if (apcu_add($full, 0, $ttl)) {
                $last = 0;
            } else {
                continue;
            }
        }
        $last = (int) $last;
        $elapsed = $now - $last;
        if ($elapsed < 0) {
            return ['allowed' => false, 'retry_after' => $interval];
        }
        if ($elapsed < $interval) {
            return ['allowed' => false, 'retry_after' => max(1, $interval - $elapsed)];
        }
        if (apcu_cas($full, $last, $now)) {
            return ['allowed' => true, 'retry_after' => 0];
        }
        // Another worker won the race; evaluate the new timestamp once more.
    }
    return null;
}

/** @return array<string, mixed> */
function atasoft_api_cache_stats(): array
{
    $stats = $GLOBALS['atasoftApiCacheStats'];
    $total = $stats['hits'] + $stats['misses'];
    $out = [
        'backend' => atasoft_api_cache_backend(),
        'hits' => (int) $stats['hits'],
        'misses' => (int) $stats['misses'],
        'hit_ratio' => $total > 0 ? round($stats['hits'] / $total, 3) : null,
    ];
    if (atasoft_api_cache_apcu_enabled() && function_exists('apcu_cache_info')) {
        $info = @apcu_cache_info(true);
        if (is_array($info)) {
            $out['apcu_entries'] = isset($info['num_entries']) ? (int) $info['num_entries'] : null;
            $out['apcu_memory_bytes'] = isset($info['mem_size']) ? (int) $info['mem_size'] : null;
        }
    }
    return $out;
}

/** Note a database timing for the current health response. */
function atasoft_api_perf_add(string $metric, float $milliseconds): void
{
    $key = substr($metric, 0, 40);
    $GLOBALS['atasoftApiPerf'][$key] = (float) ($GLOBALS['atasoftApiPerf'][$key] ?? 0) + max(0.0, $milliseconds);
}

/** @return array<string, float|int|null> */
function atasoft_api_perf_summary(): array
{
    $perf = $GLOBALS['atasoftApiPerf'];
    return [
        'db_read_ms' => round((float) ($perf['db_read_ms'] ?? 0), 3),
        'db_write_ms' => round((float) ($perf['db_write_ms'] ?? 0), 3),
        'cache_operations' => (int) ($perf['cache_operations'] ?? 0),
    ];
}
