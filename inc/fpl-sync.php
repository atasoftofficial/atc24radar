<?php
// ATASOFT: single-source flight plan lifecycle (shared store + board cleanup).
//
// The store under cache/fpl-store.json is the one place that decides whether an
// aircraft still HAS a flight plan. Rules:
//  - A plan shown on the ground is a pre-departure plan: it stays.
//  - Once the aircraft is seen airborne the entry is marked airborne.
//  - When that same entry is next seen on the ground (landed / at the gate)
//    the plan is deleted and replaced by a tombstone. The tombstone refuses the
//    same old API plan if /fpls still offers it; only a NEW plan from the API
//    (newer filedAt, or different plan) is accepted for the next flight.
//  - While the aircraft stays in the feed its lastSeen is refreshed; when it
//    leaves the feed for FPL_STORE_TTL seconds the entry (and tombstone) goes.
// data.php and tests share these pure helpers.

function atasoft_board_key(?string $value): ?string {
    $key = strtoupper(trim((string) $value));
    $key = preg_replace('/[\s_-]+/', '-', $key);
    $key = trim($key, '-');
    if ($key === '' || !preg_match('/^[A-Z0-9][A-Z0-9-]{1,23}$/', $key)) {
        return null;
    }
    return $key;
}

function atasoft_fpl_signature(array $fp): string {
    $parts = [];
    foreach (['filedAt', 'callsign', 'realcallsign', 'route', 'departing', 'arriving', 'flightlevel', 'flightrules', 'squawk'] as $k) {
        $v = $fp[$k] ?? '';
        $parts[] = is_scalar($v) ? (string) $v : '';
    }
    return sha1(implode('|', $parts));
}

function atasoft_fpl_blocked_by_tombstone(array $fp, array $entry): bool {
    if (empty($entry['clearedAt'])) {
        return false;
    }
    $filedAt = (int) ($fp['filedAt'] ?? 0);
    $clearedFiledAt = (int) ($entry['clearedFiledAt'] ?? 0);
    if ($filedAt > 0 && $clearedFiledAt > 0 && $filedAt <= $clearedFiledAt) {
        return true;
    }
    $sig = (string) ($entry['clearedSignature'] ?? '');
    return $sig !== '' && atasoft_fpl_signature($fp) === $sig;
}

/**
 * One poll cycle over the saved plan store.
 * $states: callsign => ['fp' => live matched plan or null, 'ground' => bool].
 * Returns ['store' => [...], 'cleared' => [callsign => oldPlan, ...]].
 */
function atasoft_fpl_store_cycle(string $file, array $states, int $ttl, int $touch, ?int $now = null): array {
    $dir = dirname($file);
    if (!is_dir($dir)) {
        @mkdir($dir, 0755, true);
    }
    $now = $now ?? time();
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
    $cleared = [];

    if ($canWrite) {
        $before = json_encode($store);
        foreach ($states as $callsign => $st) {
            $entry = (isset($store[$callsign]) && is_array($store[$callsign])) ? $store[$callsign] : [];
            $candidate = is_array($st['fp'] ?? null) ? $st['fp'] : null;
            $ground = !empty($st['ground']);
            // A plan the previous flight already retired is not a new plan.
            if ($candidate !== null && atasoft_fpl_blocked_by_tombstone($candidate, $entry)) {
                $candidate = null;
            }
            $hasFp = is_array($entry['fp'] ?? null);
            // Legacy entries were saved for flights already flying; treat them
            // as airborne so landing cleans them too.
            $wasAirborne = $hasFp && (!array_key_exists('airborne', $entry) || !empty($entry['airborne']));

            if ($hasFp && $ground && $wasAirborne) {
                // Landed / reached the gate: drop the plan, keep a tombstone.
                $oldFp = $entry['fp'];
                $cleared[$callsign] = $oldFp;
                $store[$callsign] = [
                    'clearedAt'        => $now,
                    'clearedFiledAt'   => (int) ($entry['filedAt'] ?? ($oldFp['filedAt'] ?? 0)),
                    'clearedSignature' => atasoft_fpl_signature($oldFp),
                    'lastSeen'         => $now,
                    'airborne'         => false,
                ];
                continue;
            }

            if ($hasFp) {
                $savedFiledAt = (int) ($entry['filedAt'] ?? 0);
                $filedAt = $candidate !== null ? (int) ($candidate['filedAt'] ?? 0) : 0;
                if ($candidate !== null && $filedAt >= $savedFiledAt) {
                    if ($filedAt > $savedFiledAt) {
                        unset($entry['clearedAt'], $entry['clearedFiledAt'], $entry['clearedSignature']);
                        $entry['filedAt'] = $filedAt;
                    }
                    $entry['fp'] = $candidate;
                }
                if (!$ground) {
                    $entry['airborne'] = true;
                } elseif (!array_key_exists('airborne', $entry)) {
                    $entry['airborne'] = false;
                }
                if ($now - (int) ($entry['lastSeen'] ?? 0) >= $touch) {
                    $entry['lastSeen'] = $now;
                }
                $store[$callsign] = $entry;
                continue;
            }

            if ($candidate !== null) {
                // First sighting of this plan, or the first NEW plan after a
                // landing. A plan seen on the ground is pre-departure.
                $store[$callsign] = [
                    'fp'       => $candidate,
                    'filedAt'  => (int) ($candidate['filedAt'] ?? 0),
                    'lastSeen' => $now,
                    'airborne' => !$ground,
                ];
                continue;
            }

            if ($entry) {
                if ($now - (int) ($entry['lastSeen'] ?? 0) >= $touch) {
                    $entry['lastSeen'] = $now;
                }
                $store[$callsign] = $entry;
            }
        }

        foreach ($store as $callsign => $entry) {
            $lastSeen = (int) ($entry['lastSeen'] ?? 0);
            if (!isset($states[$callsign]) && $now - $lastSeen > $ttl) {
                unset($store[$callsign]);
            } elseif (!empty($entry['clearedAt']) && $now - $lastSeen > 43200) {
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

    return ['store' => $store, 'cleared' => $cleared];
}

/**
 * Removes the shared flight-board records that belong to plans that just
 * landed, so no stale squawk/level/callsign survives on the board.
 * $plans: list of ['feed' => feedCallsign, 'fp' => oldPlan].
 */
function atasoft_flightboard_prune(string $file, array $plans): array {
    $keys = [];
    foreach ($plans as $item) {
        $fp = is_array($item['fp'] ?? null) ? $item['fp'] : [];
        $names = [$item['feed'] ?? '', $fp['callsign'] ?? '', $fp['realcallsign'] ?? '', $fp['rawCallsign'] ?? '', $fp['feedCallsign'] ?? ''];
        foreach ($names as $name) {
            $k = atasoft_board_key($name);
            if ($k !== null) {
                $keys[$k] = true;
            }
        }
    }
    if (!$keys || !file_exists($file)) {
        return [];
    }
    $lock = @fopen($file . '.lock', 'c');
    if ($lock) {
        flock($lock, LOCK_EX);
    }
    $raw = @file_get_contents($file);
    $data = $raw ? json_decode($raw, true) : null;
    $removed = [];
    if (is_array($data) && isset($data['flights']) && is_array($data['flights'])) {
        foreach (array_keys($keys) as $k) {
            if (isset($data['flights'][$k])) {
                unset($data['flights'][$k]);
                $removed[] = $k;
            }
        }
        if ($removed) {
            $data['updatedAt'] = (int) round(microtime(true) * 1000);
            @file_put_contents($file, json_encode($data, JSON_UNESCAPED_SLASHES), LOCK_EX);
        }
    }
    if ($lock) {
        flock($lock, LOCK_UN);
        fclose($lock);
    }
    return $removed;
}
