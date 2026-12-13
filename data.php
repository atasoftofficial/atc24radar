<?php
require_once __DIR__ . '/inc/auth/api-guard.php';
// ATASOFT ATC24 Radar - aircraft data endpoint.
//
// Replaces the old Node/Express `GET /data` route. 24data's own API docs
// are explicit that browsers cannot call https://24data.ptfs.app directly
// (no permissive Allow-Origin header on their side) - it has to be fetched
// server-side and re-served to the page, which is exactly what this does.
//
// Cached in a flat file so that many browser tabs polling this endpoint
// every 3 seconds still only cause one real request to 24data every 3
// seconds, per their documented recommended rate (20 req/min) for
// GET /acft-data.

header('Content-Type: application/json; charset=utf-8');
// This endpoint is a live snapshot. The server renders at most one body per
// second, so a browser may reuse that body for the same second: several
// radar modules polling data.php no longer cost one PHP worker each. `private`
// keeps the authenticated body out of every shared proxy/CDN cache.
header('Cache-Control: private, max-age=1, stale-while-revalidate=2');
header_remove('Pragma');
header_remove('Expires');
require_once __DIR__ . '/inc/upstream.php';
require_once __DIR__ . '/inc/fpl-match.php';
require_once __DIR__ . '/inc/replay-store.php';

// ATASOFT: ?status=1 answers "is the host itself getting the plan feed, and
// how many aircraft did it match?" from the same code path the radar uses -
// without exposing a path, a response body or anything secret. This is what
// tells a stale deployment apart from a host that cannot reach AWDEV.
$atasoftDiag = isset($_GET['status']);

// ATASOFT: a live endpoint needs its own ceiling, not only the public API's.
// APCu keeps this counter out of SQLite, so the guard costs no disk write.
// 25 requests/second from one address leaves room for several tabs and the
// planner/follow panes, while a script that hammers data.php is stopped before
// it can occupy every PHP worker. Without APCu the endpoint stays available:
// the file cache and the client cadence are still the primary protection.
if (function_exists('apcu_enabled') && apcu_enabled()) {
    // Key by session, not by IP: several controllers behind one NAT must not
    // share a ceiling, while one scripted session still cannot hammer the
    // endpoint. A request without a session falls back to the address hash.
    $rateOwner = 'ip' . atasoft_auth_ip_hash();
    if (function_exists('atasoft_auth_current')) {
        $rateAuth = atasoft_auth_current();
        $rateSession = (int) ($rateAuth['session']['id'] ?? 0);
        if ($rateSession > 0) {
            $rateOwner = 's' . $rateSession;
        }
    }
    $rateKey = 'atasoft-data-rate:' . $rateOwner . ':' . time();
    $rateOk = false;
    $rateCount = apcu_inc($rateKey, 1, $rateOk, 2);
    if ($rateOk && is_int($rateCount) && $rateCount > 25) {
        http_response_code(429);
        header('Retry-After: 1');
        header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
        echo json_encode(['error' => 'rate_limited', 'retry_after' => 1]);
        exit;
    }
}

const UPSTREAM_URL   = 'https://24data.ptfs.app/acft-data';
const CACHE_FILE     = __DIR__ . '/cache/acft-data.json';
const CACHE_MAX_AGE  = 1; // seconds — 1s refresh for real-time radar
const ALT_THRESHOLD  = 100;
const GS_THRESHOLD   = 100;

// AWDEV auxiliary endpoints (6 second cache)
const FPLS_URL           = 'https://ws.awdevsoftware.org/fpls';
const FPLS_CACHE_FILE    = __DIR__ . '/cache/fpls.json';
// ATASOFT: 5 s (was 6 s). The radar polls this endpoint every ~1 s, so the
// plan list is re-fetched at most once per 5 s no matter how many tabs are
// open - the same budget as the dep/arr lists, and fast enough that a plan
// filed a moment ago is on the aircraft's strip within a few seconds.
const FPLS_CACHE_MAX_AGE = 5;
// ATASOFT: the plan list a VISITOR'S browser managed to fetch (see
// fpl-feed.php). Only read when this host's own /fpls copy is empty or stale -
// measured live, ws.awdevsoftware.org answers a bare `[]` to every IPv4 edge
// and this host has no IPv6 route, so the server alone can never get plans.
const FPLS_CLIENT_FILE   = __DIR__ . '/cache/fpls-client.json';
const FPLS_CLIENT_MAX_AGE = 120; // seconds a browser-fetched list stays usable

// ATASOFT: ?probe=1 - a one-shot address-family self test of the plan feed.
//
// This exists to END the guessing: the feed answers `[]` over IPv4 and the
// real list over IPv6 (upstream says "client side issue", which is only half
// true). One request here answers, on THIS host, at THIS second: what each
// family gets, from which edge address, how many bytes, and what the body
// starts with - so the answer can be handed over as evidence instead of a
// description. Nothing is cached, nothing is written, and it only runs when
// asked for explicitly.
if (isset($_GET['probe'])) {
    // This path makes three outbound requests with a six-second timeout. It is
    // a diagnostic, not a feed: cap it so one signed-in script cannot pin
    // every PHP worker.
    if (!atasoft_auth_rate_limit('data_probe:' . atasoft_auth_ip_hash(), 6, 60)) {
        http_response_code(429);
        echo json_encode(['ok' => false, 'error' => 'rate_limited']);
        exit;
    }
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');

    $variants = ['default' => null, 'ipv4' => 'v4', 'ipv6' => 'v6'];
    $probe = [];
    foreach ($variants as $label => $family) {
        $startedAt = microtime(true);
        $edgeIp = null;
        $body = atasoft_fetch_curl(FPLS_URL, 6, $family, $edgeIp);
        $decoded = is_string($body) ? json_decode($body, true) : null;
        $probe[$label] = [
            'plans'      => is_array($decoded) ? count($decoded) : null,
            'valid_json' => is_array($decoded),
            'bytes'      => is_string($body) ? strlen($body) : 0,
            'edge_ip'    => $edgeIp ?: null,
            'ms'         => (int) round((microtime(true) - $startedAt) * 1000),
            'body_start' => is_string($body) ? substr($body, 0, 80) : null,
        ];
    }

    // The addresses this host is given for the feed - the other half of the
    // "which IP are you asking from" question: these are the DESTINATIONS.
    $dnsA = @dns_get_record('ws.awdevsoftware.org', DNS_A) ?: [];
    $dnsAaaa = @dns_get_record('ws.awdevsoftware.org', DNS_AAAA) ?: [];

    echo json_encode([
        'utc'  => gmdate('c'),
        'url'  => FPLS_URL,
        'php'  => PHP_VERSION,
        'curl' => function_exists('curl_init') ? trim((string) curl_version()['version']) : null,
        'ca_bundle' => ini_get('curl.cainfo') ?: ini_get('openssl.cafile') ?: 'not configured',
        'dns'  => [
            'a'    => array_values(array_column($dnsA, 'ip')),
            'aaaa' => array_values(array_column($dnsAaaa, 'ipv6')),
        ],
        'probe' => $probe,
    ], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
    exit;
}

// ATASOFT: one rendered aircraft snapshot per second, shared by every poll.
//
// Building the response is the expensive part on a shared host: reading four
// cache files, matching every aircraft against the plan index, rewriting the
// plan store and the trail store, then json_encode()ing the whole scope. Every
// open tab used to do all of it, twice a second. The snapshot only changes when
// 24data refreshes (about once a second), so anything inside this window is
// byte-identical anyway - the first request in each second renders it, every
// other one streams that file straight out.
const RESPONSE_FILE     = __DIR__ . '/cache/data-response.json';
const RESPONSE_MAX_AGE  = 1; // seconds a rendered snapshot is reused

const EMERGENCY_URL           = 'https://ws.awdevsoftware.org/sse/acft-data';
const EMERGENCY_CACHE_FILE    = __DIR__ . '/cache/emergency.json';
const EMERGENCY_CACHE_MAX_AGE = 6;
const EMERGENCY_TIMEOUT_MS    = 800; // Under 1 sec to ensure data.php is never blocked

// ATASOFT: server-side full-flight trail store, so a browser that opens the
// radar mid-flight still sees the aircraft's route from takeoff instead of
// only points captured after that tab was open. This does NOT add any new
// upstream requests - it just records the position already fetched above,
// once per real 3s upstream refresh (never per-request), into a small JSON
// file. A callsign's trail is deleted the moment it disappears from the feed
// (flight over / left the server), same as the existing client-side
// behaviour, so nothing lingers for finished flights.
const TRAIL_FILE       = __DIR__ . '/cache/trails.json';
const TRAIL_MAX_POINTS = 3000; // high density trail points

// ATASOFT: server-side flight plan store. AWDEV's /fpls feed sometimes drops
// or invalidates a plan while its flight is still in progress, which used to
// make the plan (and everything searchable through it) vanish mid-flight.
// The first time an aircraft is matched to a plan, that plan is written here
// and served from here whenever the live feed no longer has it, until the
// aircraft itself has been gone from the feed for a while - landing is NOT a
// reason to stop serving the saved plan; a flight that's taxied in and
// parked still has a flight plan, the controller still wants to see it. A
// newer plan for the same callsign (larger filedAt) always replaces the
// saved one. Plain JSON like the trail store - no SQLite/PDO extension
// needed on shared hosting.
const FPL_STORE_FILE   = __DIR__ . '/cache/fpl-store.json';
const FPL_STORE_TTL    = 600; // seconds an aircraft may be missing from the feed before its saved plan is dropped
const FPL_STORE_TOUCH  = 60;  // refresh an entry's lastSeen at most this often (avoids a file write per request)

// Returns the cached raw upstream body, refreshing it first if stale.
// Uses a non-blocking lock file so concurrent requests hitting an expired cache
// immediately receive the existing cache rather than piling up PHP worker threads.
function atasoft_get_cached(string $cacheFile, string $upstreamUrl, int $maxAge, bool $allowFetch = true): ?string {
    $dir = dirname($cacheFile);
    if (!is_dir($dir)) {
        @mkdir($dir, 0755, true);
    }

    $fileExists = file_exists($cacheFile);
    $isStale = !$fileExists || (time() - filemtime($cacheFile)) >= $maxAge;
    if (!$isStale && $fileExists) {
        return @file_get_contents($cacheFile);
    }

    // ATASOFT: "serve what we have, refresh after the response" - see the
    // background refresh at the end of this file. Only a cold cache (no file
    // at all, nothing to serve) is allowed to wait for 24data.
    if (!$allowFetch) {
        return $fileExists ? @file_get_contents($cacheFile) : null;
    }

    $lockHandle = @fopen($cacheFile . '.lock', 'c');
    if ($lockHandle) {
        // NON-BLOCKING LOCK: If another request is currently fetching upstream,
        // do NOT block! Immediately return the existing cached data.
        if (flock($lockHandle, LOCK_EX | LOCK_NB)) {
            clearstatcache(true, $cacheFile);
            $isStale = !file_exists($cacheFile) || (time() - filemtime($cacheFile)) >= $maxAge;
            // ATASOFT: while the live feed is failing, do not let every poll
            // start its own doomed 3 s fetch - serve the copy on disk and try
            // again a few seconds later. (Successful refreshes are unaffected:
            // this only skips a retry after a failure.)
            if ($isStale && !atasoft_cache_failed_recently($cacheFile, 3)) {
                $fresh = atasoft_fetch_upstream($upstreamUrl, 1, 3, 0);
                if ($fresh !== false && strlen($fresh) > 10) {
                    @file_put_contents($cacheFile, $fresh, LOCK_EX);
                } else {
                    atasoft_cache_mark_attempt($cacheFile);
                }
            }
            flock($lockHandle, LOCK_UN);
        }
        @fclose($lockHandle);
    }

    return file_exists($cacheFile) ? @file_get_contents($cacheFile) : null;
}

// ATASOFT: updates and returns the saved flight plans, keyed by callsign.
// $states: callsign => ['fp' => live matched plan or null, 'ground' => bool].
// One request at a time writes (non-blocking lock, like the trail store);
// the others just read the last saved copy.
function atasoft_fpl_store_update(string $file, array $states): array {
    $dir = dirname($file);
    if (!is_dir($dir)) {
        @mkdir($dir, 0755, true);
    }

    $lockHandle = @fopen($file . '.lock', 'c');
    $canWrite = $lockHandle && flock($lockHandle, LOCK_EX | LOCK_NB);

    $store = [];
    $raw = file_exists($file) ? @file_get_contents($file) : false;
    if ($raw) {
        $decoded = json_decode($raw, true);
        if (is_array($decoded)) {
            $store = $decoded;
        }
    }

    if ($canWrite) {
        $before = json_encode($store);
        $now = time();

        foreach ($states as $callsign => $st) {
            $entry = $store[$callsign] ?? null;
            $fp = $st['fp'] ?? null;

            if (is_array($fp)) {
                $filedAt = (int)($fp['filedAt'] ?? 0);
                $savedFiledAt = is_array($entry) ? (int)($entry['filedAt'] ?? 0) : 0;
                if (!is_array($entry) || $filedAt > $savedFiledAt) {
                    // First sighting of this plan (or a newer one): save it.
                    $entry = [
                        'fp'       => $fp,
                        'filedAt'  => $filedAt,
                        'lastSeen' => $now,
                    ];
                } elseif ($filedAt === $savedFiledAt) {
                    $entry['fp'] = $fp; // same plan - keep the saved copy current
                }
            }
            if (!is_array($entry)) {
                continue;
            }

            // Still in the feed this cycle (on the ground or not - landing is
            // not a reason to let this entry go stale) - refresh lastSeen so
            // the TTL sweep below never touches an aircraft that's still here.
            if ($now - (int)($entry['lastSeen'] ?? 0) >= FPL_STORE_TOUCH) {
                $entry['lastSeen'] = $now;
            }
            $store[$callsign] = $entry;
        }

        // Aircraft that left the feed a while ago: drop their saved plan.
        foreach ($store as $callsign => $entry) {
            if (!isset($states[$callsign]) && $now - (int)($entry['lastSeen'] ?? 0) > FPL_STORE_TTL) {
                unset($store[$callsign]);
            }
        }

        $after = json_encode($store);
        if ($after !== $before) {
            @file_put_contents($file, $after, LOCK_EX);
        }
    }

    if ($lockHandle) {
        if ($canWrite) {
            flock($lockHandle, LOCK_UN);
        }
        @fclose($lockHandle);
    }

    return $store;
}

// ATASOFT: load + (if a fresh upstream fetch just happened) update the
// server-side trail store. Locked the same way as the upstream cache so
// concurrent requests don't corrupt the file or double-append a point.
function atasoft_update_trails(string $trailFile, bool $isFreshFetch, array $aircraftRaw, array $enrichedByCallsign, int $maxPoints): array {
    $dir = dirname($trailFile);
    if (!is_dir($dir)) {
        @mkdir($dir, 0755, true);
    }

    // Reading the current store is always safe; only the write needs the
    // exclusive lock. A concurrent request used to make LOCK_NB fail and this
    // function returned [], which briefly erased every aircraft's trail on
    // that client. Wait for the short write instead, and if the lock file
    // itself cannot be opened, still serve what is already on disk.
    $readCurrent = static function () use ($trailFile): array {
        // A writer may be between truncate and write on a filesystem where the
        // lock file is unavailable. Re-read briefly instead of returning a
        // half-written JSON document as an empty trail set.
        for ($attempt = 0; $attempt < 5; $attempt++) {
            $raw = @file_get_contents($trailFile);
            if (is_string($raw) && $raw !== '') {
                $decoded = json_decode($raw, true);
                if (is_array($decoded) && is_array($decoded['trails'] ?? null)) {
                    return $decoded['trails'];
                }
            }
            if ($attempt < 4) {
                usleep(20000);
            }
        }
        return [];
    };

    $lockHandle = @fopen($trailFile . '.lock', 'c');
    if (!$lockHandle) {
        return $readCurrent();
    }
    if (!flock($lockHandle, LOCK_EX)) {
        @fclose($lockHandle);
        return $readCurrent();
    }

    try {
        $raw = file_exists($trailFile) ? file_get_contents($trailFile) : null;
        $store = $raw ? json_decode($raw, true) : null;
        if (!is_array($store) || !isset($store['trails'])) {
            $store = ['trails' => []];
        }

        if ($isFreshFetch) {
            $updated = [];
            foreach ($aircraftRaw as $callsign => $ac) {
                $pos = $ac['position'] ?? null;
                if (!is_array($pos) || !isset($pos['x'], $pos['y'])) {
                    continue;
                }
                $info = $enrichedByCallsign[$callsign] ?? null;
                $onGround = $info && $info['isOnGround'] === true;

                $points = $store['trails'][$callsign] ?? [];
                $points[] = [
                    round($pos['x'], 1),
                    round($pos['y'], 1),
                    isset($ac['altitude']) ? (int) round($ac['altitude']) : null,
                    $onGround ? 1 : 0,
                ];
                if (count($points) > $maxPoints) {
                    // Drop the oldest ~20% in one go instead of shifting a
                    // single point every cycle - much cheaper to write.
                    $points = array_slice($points, (int) ($maxPoints * 0.2));
                }
                $updated[$callsign] = $points;
            }
            // Any callsign missing from $aircraftRaw this cycle has landed
            // and left the feed / the flight is over - not carrying it into
            // $updated is exactly "delete this route from the database".
            $store['trails'] = $updated;
            file_put_contents($trailFile, json_encode($store), LOCK_EX);
        }

        return $store['trails'] ?? [];
    } finally {
        flock($lockHandle, LOCK_UN);
        @fclose($lockHandle);
    }
}

// ATASOFT: on PHP-FPM / LiteSpeed (cPanel's normal setup) the response is sent
// BEFORE any upstream refresh runs, so a poll never waits on 24data, AWDEV or
// the SSE stream. That is the difference between the 3-10 s responses measured
// on the live site (which made the browser fall back to STALE/RECONNECTING and
// the CDN answer 502/524) and a response that is always served from the file
// cache. Hosts without fastcgi_finish_request() keep the old, inline order -
// they also have no way to hide the wait.
$atasoftDeferRefresh = atasoft_can_defer_refresh();

// ATASOFT: the cheapest possible answer - a snapshot rendered less than a
// second ago is what this poll would produce anyway. Nothing is read, matched
// or written; the bytes go straight out. Diagnostics (?status, ?probe) are
// handled above and never take this path, so they always report live state.
if (!$atasoftDiag) {
    clearstatcache(true, RESPONSE_FILE);
    if (is_file(RESPONSE_FILE) && (time() - (int) filemtime(RESPONSE_FILE)) <= RESPONSE_MAX_AGE) {
        $rendered = @file_get_contents(RESPONSE_FILE);
        if (is_string($rendered) && strlen($rendered) > 2) {
            echo $rendered;
            exit;
        }
    }
}

$acftCacheExists = is_file(CACHE_FILE);
$raw = atasoft_get_cached(
    CACHE_FILE,
    UPSTREAM_URL,
    CACHE_MAX_AGE,
    !$atasoftDeferRefresh || !$acftCacheExists
);

if ($raw === null) {
    http_response_code(502);
    echo json_encode(['error' => 'Upstream 24data.ptfs.app unavailable']);
    exit;
}

$aircraftRaw = json_decode($raw, true);
if (!is_array($aircraftRaw)) {
    http_response_code(502);
    echo json_encode(['error' => 'Upstream returned invalid data']);
    exit;
}

// A trail point should only be recorded once per real upstream refresh
// (every ~3s), never once per browser request - this file's mtime IS the
// upstream cache's freshness clock, so "did clearstatcache-fresh mtime
// change since our own last write" tells us that cleanly without a second
// mechanism to keep in sync.
clearstatcache(true, CACHE_FILE);
$cacheMtime      = file_exists(CACHE_FILE) ? filemtime(CACHE_FILE) : time();
$trailMarkerFile = CACHE_FILE . '.trailmark';
$lastMarked      = file_exists($trailMarkerFile) ? (int) file_get_contents($trailMarkerFile) : 0;
$isFreshFetch    = $cacheMtime > $lastMarked;
if ($isFreshFetch) {
    @file_put_contents($trailMarkerFile, (string) $cacheMtime, LOCK_EX);
}

// Load auxiliary FPL data from AWDEV API (6s flat-file cache with locking)
// ATASOFT: 5 s, not 2 s. error.log showed the /fpls fetch dying with cURL
// errno 28 (timeout) on a host where the feed itself answers 200 in ~0.25 s -
// the 2 s budget covered DNS + TCP + TLS + body and was simply too tight for
// this server. A timeout leaves the plan list frozen at the last good copy,
// which is what makes aircraft show "No FLP" / a stale plan. The stale copy is
// still served instantly to every concurrent poll (see
// atasoft_get_cached_curl), so only the one refreshing request can ever wait.
//
// Last argument: the payload guard. /fpls sometimes answers 200 with a bare
// [] (measured live), and storing that emptied the plan cache for every
// aircraft at once - see atasoft_fpl_list_plausible() in inc/fpl-match.php.
// ATASOFT: 3 s, not 5 (see above - the request no longer waits for it when the
// response can be flushed first), and at most one fetch attempt every 10 s.
// Without that attempt throttle a rejected payload meant "fetch on every
// poll", because the rejected copy never refreshed the file's mtime - the
// browser polls twice a second, so that was two full upstream timeouts per
// second per open tab (measured: 3-10 s data.php responses, 502/524 at the
// CDN). 10 s also keeps the served copy inside the 20 s window the browser
// relay uses to decide whether the host feed is stale.
$fplsHasAnyCopy = is_file(FPLS_CACHE_FILE) || is_file(FPLS_CLIENT_FILE);
$fplsRaw = atasoft_get_cached_curl(
    FPLS_CACHE_FILE,
    FPLS_URL,
    FPLS_CACHE_MAX_AGE,
    3,
    'atasoft_fpl_list_plausible',
    10,
    !$atasoftDeferRefresh || !$fplsHasAnyCopy
);
$fplsList = null;
if (is_string($fplsRaw) && $fplsRaw !== '') {
    $fplsList = json_decode($fplsRaw, true);
    if (!is_array($fplsList)) {
        // A 200 that is not the plan list (hosting error page, Cloudflare
        // challenge, truncated body) is its own failure mode - log the start
        // of what actually came back so it can be recognised.
        atasoft_log_error('fpls', 'invalid_payload', [
            'url'  => FPLS_URL,
            'body' => substr($fplsRaw, 0, 400),
        ], 30);
    }
} else {
    // The FPL feed could not be fetched. Whether a stale copy is still being
    // served decides if plans can match at all, so it is part of the entry.
    atasoft_log_error('fpls', 'feed_unavailable', [
        'url'         => FPLS_URL,
        'cache_state' => file_exists(FPLS_CACHE_FILE) ? 'stale-copy-served' : 'no-cache',
        'cache_age_s' => file_exists(FPLS_CACHE_FILE) ? (time() - (int) filemtime(FPLS_CACHE_FILE)) : null,
    ], 30);
}
// ATASOFT: did the host's own fetch fail us? Then use the plan list a visitor's
// browser fetched and posted in the last couple of minutes. A fresh, non-empty
// host copy always wins - this only fills the hole that leaves the whole scope
// on "No FLP" while the same code on a normal connection matches every plan.
$fplsSource = 'upstream';
$fplsHostAge = is_file(FPLS_CACHE_FILE) ? time() - (int) filemtime(FPLS_CACHE_FILE) : null;
if (atasoft_client_plans_should_replace($fplsList, $fplsHostAge)) {
    $clientPlans = atasoft_client_plans_read(FPLS_CLIENT_FILE, FPLS_CLIENT_MAX_AGE);
    if ($clientPlans) {
        $fplsList = $clientPlans;
        $fplsSource = 'browser';
        atasoft_log_error('fpls', 'browser_feed_used', [
            'url'              => FPLS_URL,
            'plans'            => count($clientPlans),
            'host_cache_age_s' => $fplsHostAge,
        ], 120);
    }
}

// ATASOFT: every plan is indexed by callsign (exact + normalised), by its
// alphanumeric core, by the Roblox player who filed it, and by flight number.
// The matching itself lives in inc/fpl-match.php so tools/verify-fpl-matching.php
// can test it against the live feeds; see that file's header for the order and
// why player identity is tried before text similarity.
$fplIndex = ['byKey' => [], 'byCore' => [], 'byPlayer' => [], 'byNumber' => [], 'plans' => 0];
if (is_array($fplsList)) {
    $fplIndex = atasoft_fpl_build_index($fplsList);
}

// Load auxiliary emergency data (/sse/acft-data) with <=800ms abort to prevent blocking
$emergencyCache = atasoft_fetch_sse_emergency(
    EMERGENCY_CACHE_FILE,
    EMERGENCY_URL,
    EMERGENCY_CACHE_MAX_AGE,
    EMERGENCY_TIMEOUT_MS,
    !$atasoftDeferRefresh
);

// ATASOFT: pass 1 - match every aircraft to a live plan and note whether it is
// on the ground, then let the plan store save new plans / retire ones whose
// aircraft has actually left the feed (not just landed).
$fplStates = [];
foreach ($aircraftRaw as $callsign => $ac) {
    $altitude    = $ac['altitude'] ?? null;
    $groundSpeed = $ac['groundSpeed'] ?? null;

    // Match flight plan - exact key, normalised key, player identity,
    // alphanumeric core, then flight number (validated). See inc/fpl-match.php
    // for why that order and what counts as proof the plan is this aircraft's.
    $liveFp = atasoft_fpl_match($callsign, $ac, $fplIndex);

    $computedGround = ($altitude !== null && $groundSpeed !== null)
        ? ($altitude < ALT_THRESHOLD && $groundSpeed < GS_THRESHOLD)
        : null;
    $fplStates[$callsign] = [
        'fp'     => $liveFp,
        'ground' => ($computedGround === true || ($ac['isOnGround'] ?? null) === true),
    ];
}
$fplStore = atasoft_fpl_store_update(FPL_STORE_FILE, $fplStates);

$enriched = [];
foreach ($aircraftRaw as $callsign => $ac) {
    $altitude    = $ac['altitude'] ?? null;
    $groundSpeed = $ac['groundSpeed'] ?? null;
    // Per 24data's docs, isOnGround is absent for helicopter aircraft data.
    $rawOnGround = $ac['isOnGround'] ?? null;
    $normCallsign = strtolower(preg_replace('/[\s_-]+/', '-', $callsign));

    // Live plan if the feed still has one, otherwise the plan saved when this
    // flight was first matched - kept regardless of ground/airborne state,
    // dropped only once the aircraft itself has been gone from the feed for
    // FPL_STORE_TTL seconds (see atasoft_fpl_store_update above).
    $matchedFp = $fplStates[$callsign]['fp'] ?? null;
    if ($matchedFp === null
        && isset($fplStore[$callsign])
        && is_array($fplStore[$callsign]['fp'] ?? null)) {
        $storedFp = $fplStore[$callsign]['fp'];
        // ATASOFT: the saved plan is only reused when it still belongs to
        // THIS aircraft. Callsigns get reused; without this check a new pilot
        // could inherit the previous flight's plan from the store, which is
        // exactly the "FPL belongs to someone else" report.
        if (atasoft_fpl_belongs($storedFp, $callsign, $ac)) {
            $matchedFp = $storedFp;
        }
    }

    // ATASOFT: the same PILOT's plan under any callsign key. A pilot who
    // reconnects (or whose live key is rebuilt by the game) keeps their plan
    // in the store under the previous key, and a pilot who RE-FILES a plan
    // without respawning leaves the superseded plan in the store under the
    // key it was first matched with. So the store is searched by Roblox
    // identity - the strongest identity the feed has - and the NEWEST plan
    // wins, never "whichever entry the file happened to list first".
    //
    // Every candidate still has to pass atasoft_fpl_belongs(), so another
    // player's plan can never be picked up here.
    $bestStoredFp = null;
    $storePlayerKey = atasoft_fpl_player_key($ac['playerName'] ?? '');
    if ($storePlayerKey !== '' && is_array($fplStore)) {
        foreach ($fplStore as $storeEntry) {
            $storedFp = $storeEntry['fp'] ?? null;
            if (!is_array($storedFp)) {
                continue;
            }
            if (atasoft_fpl_player_key($storedFp['robloxName'] ?? '') !== $storePlayerKey) {
                continue;
            }
            if (!atasoft_fpl_belongs($storedFp, $callsign, $ac)) {
                continue;
            }
            if ($bestStoredFp === null
                || (int) ($storedFp['filedAt'] ?? 0) > (int) ($bestStoredFp['filedAt'] ?? 0)) {
                $bestStoredFp = $storedFp;
            }
        }
    }

    if ($matchedFp === null) {
        $matchedFp = $bestStoredFp;
    } elseif ($bestStoredFp !== null
        && (int) ($bestStoredFp['filedAt'] ?? 0) > (int) ($matchedFp['filedAt'] ?? 0)) {
        // The live feed still offers an OLDER plan for this aircraft (both the
        // superseded and the re-filed plan can be in /fpls at once). The plan
        // on file is the newer one, so it wins here too - this is the "filed a
        // new route without deleting the aircraft" case.
        $matchedFp = $bestStoredFp;
    }

    $flightStatus = 'No FLP';
    if ($matchedFp !== null) {
        if ($altitude !== null && $altitude < ALT_THRESHOLD && $groundSpeed !== null && $groundSpeed < GS_THRESHOLD) {
            $flightStatus = 'Parked';
        } elseif ($rawOnGround) {
            $flightStatus = 'Taxiing';
        } else {
            $flightStatus = 'In Flight';
        }
    }

    // Emergency verification: 24data emergency OR SSE emergency cache
    $isEmergency = (!empty($ac['isEmergencyOccuring']))
        || (!empty($emergencyCache[$callsign]))
        || (!empty($emergencyCache[$normCallsign]));

    $enriched[$callsign] = [
        'heading'             => $ac['heading'] ?? null,
        'altitude'            => $altitude,
        'playerName'          => $ac['playerName'] ?? null,
        'aircraftType'        => $ac['aircraftType'] ?? null,
        'position'            => $ac['position'] ?? null,
        'speed'               => $ac['speed'] ?? null,
        'wind'                => $ac['wind'] ?? null,
        'isOnGround'          => ($altitude !== null && $groundSpeed !== null)
            ? ($altitude < ALT_THRESHOLD && $groundSpeed < GS_THRESHOLD)
            : null,
        'isTaxiing'           => $rawOnGround,
        'groundSpeed'         => $groundSpeed,
        'isEmergencyOccuring' => $isEmergency,
        'flightPlan'          => $matchedFp,
        'flightStatus'        => $flightStatus,
        'trail'               => [],
    ];
}

$trails = atasoft_update_trails(TRAIL_FILE, $isFreshFetch, $aircraftRaw, $enriched, TRAIL_MAX_POINTS);
foreach ($trails as $callsign => $points) {
    if (isset($enriched[$callsign])) {
        $enriched[$callsign]['trail'] = $points;
    }
}

if ($atasoftDiag) {
    $withFp = 0;
    foreach ($enriched as $info) {
        if (!empty($info['flightPlan'])) {
            $withFp++;
        }
    }

    // Last few failures, reduced to the fields that identify them.
    $recentErrors = [];
    if (is_file(atasoft_error_log_file())) {
        $tail = (string) @file_get_contents(atasoft_error_log_file(), false, null, max(0, (int) filesize(atasoft_error_log_file()) - 6000));
        foreach (array_slice(preg_split('/\R/', trim($tail)), -6) as $line) {
            $entry = json_decode($line, true);
            if (!is_array($entry)) {
                continue;
            }
            $recentErrors[] = [
                'ts'         => $entry['ts'] ?? null,
                'source'     => $entry['source'] ?? null,
                'event'      => $entry['event'] ?? null,
                'status'     => $entry['status'] ?? null,
                'curl_errno' => $entry['curl_errno'] ?? null,
                'url'        => $entry['url'] ?? null,
                'new_count'  => $entry['new_count'] ?? null,
                'cache_count' => $entry['cache_count'] ?? null,
            ];
        }
    }

    $fplsAge = is_file(FPLS_CACHE_FILE) ? time() - (int) filemtime(FPLS_CACHE_FILE) : null;
    echo json_encode([
        'utc'          => gmdate('c'),
        'aircraft'     => count($enriched),
        'withFlightPlan' => $withFp,
        'withoutFlightPlan' => count($enriched) - $withFp,
        'fpls' => [
            'plansInCache'  => is_array($fplsList) ? count($fplsList) : null,
            'source'        => $fplsSource,
            'browserFeedAgeSeconds' => is_file(FPLS_CLIENT_FILE) ? time() - (int) filemtime(FPLS_CLIENT_FILE) : null,
            'cacheAgeSeconds' => $fplsAge,
            'cacheBytes'    => is_file(FPLS_CACHE_FILE) ? filesize(FPLS_CACHE_FILE) : null,
            'refreshEverySeconds' => FPLS_CACHE_MAX_AGE,
        ],
        'planStoreEntries' => is_array($fplStore) ? count($fplStore) : null,
        'php'          => PHP_VERSION,
        'curl'         => function_exists('curl_init') ? trim((string) curl_version()['version']) : null,
        'recentErrors' => $recentErrors,
    ], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
    exit;
}

// ATASOFT: json_encode once, serve it twice - to this poll, and (for the next
// second) to every other poll. Written through a temporary file and renamed
// into place, because a half-written body would be invalid JSON and the radar
// would drop that frame.
$atasoftPayload = json_encode($enriched);
echo $atasoftPayload;

if (is_string($atasoftPayload) && strlen($atasoftPayload) > 2) {
    $tmpFile = RESPONSE_FILE . '.' . getmypid() . '.tmp';
    if (@file_put_contents($tmpFile, $atasoftPayload, LOCK_EX) !== false) {
        if (!@rename($tmpFile, RESPONSE_FILE)) {
            // Windows-style filesystems refuse to rename over an open file.
            @file_put_contents(RESPONSE_FILE, $atasoftPayload, LOCK_EX);
            @unlink($tmpFile);
        }
    }
}

// ATASOFT: the response above is the whole answer. If the SAPI can hand it to
// the client now, do that and only then pay for the refreshes that the NEXT
// poll will read - nobody waits for them. Each of these is lock-guarded and
// attempt-throttled, so concurrent polls do not stack up here; the one worker
// that wins a lock does the fetch while the scope keeps updating at full rate.
$atasoftFinished = $atasoftDeferRefresh && atasoft_finish_response();

// ATASOFT: the replay archive is recorded HERE, once per fresh upstream
// snapshot, not once per open browser. Previously every radar client POSTed
// the same aircraft every second, so N clients meant N PHP requests and N
// SQLite write transactions for one shared picture. The response is already
// on its way; this write only holds the worker for a few milliseconds.
if (!$atasoftDiag && $isFreshFetch && is_string($atasoftPayload) && strlen($atasoftPayload) > 2) {
    try {
        $atasoftReplayPdo = atasoft_auth_db();
        // Never let a clock-skewed future mtime block later recordings.
        $atasoftRecordTs = $cacheMtime > 0 ? min(time(), $cacheMtime) : time();
        atasoft_replay_store_tracks($atasoftReplayPdo, $enriched, $atasoftRecordTs);
        // Once per five minutes at most. Ten batches per phase keep up with a
        // full 300-aircraft scope; one batch is used when the SAPI cannot hand
        // the response over first, so the browser is not held for the pass.
        atasoft_replay_prune_tracks($atasoftReplayPdo, false, $atasoftFinished ? 10 : 1);
    } catch (Throwable $e) {
        // Recording and retention are best effort: the live scope must not
        // fail because the archive is busy.
        @error_log('ATASOFT replay recorder: ' . $e->getMessage());
    }
}

if ($atasoftFinished) {
    atasoft_get_cached(CACHE_FILE, UPSTREAM_URL, CACHE_MAX_AGE);
    atasoft_get_cached_curl(
        FPLS_CACHE_FILE,
        FPLS_URL,
        FPLS_CACHE_MAX_AGE,
        3,
        'atasoft_fpl_list_plausible',
        10
    );
    atasoft_fetch_sse_emergency(
        EMERGENCY_CACHE_FILE,
        EMERGENCY_URL,
        EMERGENCY_CACHE_MAX_AGE,
        EMERGENCY_TIMEOUT_MS
    );
}
