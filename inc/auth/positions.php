<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - who is working what, from the live ATC24 roster.
 *
 * The radar already knows the online-controller feed. This file turns it into
 * the three server-side facts the signed-in layer needs:
 *
 *   1. which airport + position this Roblox account holds right now;
 *   2. which local chat region that position belongs to;
 *   3. whether the account is waiting in that position's ATC24 queue.
 *
 * Nothing is typed by the user and nothing is trusted from the browser: the
 * holder name comes from the Discord -> Bloxlink -> Roblox account link, and the
 * roster is read on the server. A hand-made chat request cannot invent a seat.
 */

function atasoft_auth_controllers_file(): string
{
    $override = getenv('ATASOFT_CONTROLLERS_FILE');
    return ($override !== false && $override !== '')
        ? $override
        : dirname(__DIR__, 2) . DIRECTORY_SEPARATOR . 'cache' . DIRECTORY_SEPARATOR . 'controllers.json';
}

/** Age of the roster snapshot, in seconds; null when there is no readable file. */
function atasoft_auth_controllers_age(): ?int
{
    $file = atasoft_auth_controllers_file();
    if (!is_readable($file)) {
        return null;
    }
    $mtime = @filemtime($file);
    if ($mtime === false) {
        return null;
    }
    return max(0, time() - (int) $mtime);
}

function atasoft_auth_controllers(): array
{
    static $cached = null;
    if ($cached !== null) {
        return $cached;
    }
    $file = atasoft_auth_controllers_file();
    if (!is_readable($file)) {
        return $cached = [];
    }
    $raw = @file_get_contents($file);
    if ($raw === false || $raw === '') {
        return $cached = [];
    }
    $decoded = json_decode($raw, true);
    if (isset($decoded['controllers']) && is_array($decoded['controllers'])) {
        $decoded = $decoded['controllers'];
    }
    if (!is_array($decoded)) {
        return $cached = [];
    }
    $out = [];
    foreach ($decoded as $entry) {
        if (is_array($entry)) {
            $out[] = $entry;
        }
    }
    return $cached = $out;
}

function atasoft_auth_chat_label(string $code, string $position): string
{
    $code = strtoupper(trim($code));
    $position = strtoupper(trim($position));
    if ($code === '') {
        return '';
    }
    // The operator's own convention: a centre is named by its ATC24 code
    // ("IRCC"), a field position by airport + position ("IRFD_GND").
    return $position === 'CTR' ? $code : $code . '_' . $position;
}

/** @return array<int, array<string, mixed>> */
function atasoft_auth_claims_for_user(array $user): array
{
    static $cached = [];
    $userId = (int) ($user['id'] ?? 0);
    if (isset($cached[$userId])) {
        return $cached[$userId];
    }
    $name = strtolower(trim((string) ($user['roblox_name'] ?? '')));
    if ($name === '') {
        return $cached[$userId] = [];
    }

    $allowed = ['DEL', 'GND', 'TWR', 'APP', 'CTR'];
    $claims = [];
    foreach (atasoft_auth_controllers() as $entry) {
        $holder = strtolower(trim((string) ($entry['holder'] ?? '')));
        if ($holder === '' || $holder !== $name) {
            continue;
        }
        $airport = strtoupper(trim((string) ($entry['airport'] ?? '')));
        $position = strtoupper(trim((string) ($entry['position'] ?? '')));
        if ($airport === '' || !in_array($position, $allowed, true)) {
            continue;
        }
        $queue = [];
        if (isset($entry['queue']) && is_array($entry['queue'])) {
            foreach ($entry['queue'] as $queued) {
                $queued = strtolower(trim((string) $queued));
                if ($queued !== '') {
                    $queue[] = $queued;
                }
            }
        }
        $queueIndex = array_search($name, $queue, true);
        $field = atasoft_auth_field_for_code($airport);
        $claims[] = [
            'airport' => $airport,
            'position' => $position,
            'field' => $field,
            'group' => $field !== '' ? atasoft_auth_airport_group($field) : '',
            'label' => atasoft_auth_chat_label($airport, $position),
            'queue_index' => $queueIndex === false ? null : (int) $queueIndex,
            'queue_length' => count($queue),
            'holder' => true,
        ];
    }
    return $cached[$userId] = $claims;
}

function atasoft_auth_primary_claim(array $user): ?array
{
    $claims = atasoft_auth_claims_for_user($user);
    if (!$claims) {
        return null;
    }
    $rank = ['CTR' => 0, 'APP' => 1, 'TWR' => 2, 'GND' => 3, 'DEL' => 4];
    usort($claims, static function (array $a, array $b) use ($rank): int {
        return ($rank[$a['position']] ?? 9) <=> ($rank[$b['position']] ?? 9);
    });
    return $claims[0];
}

function atasoft_auth_chat_groups(array $user): array
{
    $groups = [];
    foreach (atasoft_auth_claims_for_user($user) as $claim) {
        if ($claim['group'] !== '') {
            $groups[$claim['group']] = true;
        }
    }
    return array_keys($groups);
}

function atasoft_auth_holding_position(array $user): bool
{
    return count(atasoft_auth_claims_for_user($user)) > 0;
}

/** The queue rows this account is still waiting for, with a 1-based rank. */
function atasoft_auth_waiting_queue(int $userId): array
{
    $pdo = atasoft_auth_db();
    $stmt = $pdo->prepare("SELECT airport, position, field, ahead, joined_at
        FROM queue_watch WHERE user_id = ? AND status = 'waiting' ORDER BY joined_at ASC");
    $stmt->execute([$userId]);
    $waiting = [];
    foreach ($stmt->fetchAll() as $row) {
        $ahead = max(0, (int) $row['ahead']);
        $waiting[] = [
            'airport' => (string) $row['airport'],
            'position' => (string) $row['position'],
            'field' => (string) $row['field'],
            'label' => atasoft_auth_chat_label((string) $row['airport'], (string) $row['position']),
            'ahead' => $ahead,
            // A queue is read by humans as 1st, 2nd, 3rd; `ahead` is the
            // zero-based array index and must not leak into the UI.
            'rank' => $ahead + 1,
            'joined_at' => (int) $row['joined_at'],
        ];
    }
    return $waiting;
}

/**
 * Reconciles this account against the ATC24 queue arrays and returns only the
 * events worth notifying about:
 *   - joined    : first time we see this account waiting for a seat;
 *   - left      : the account disappeared from the queue without claiming the seat;
 *   - your_turn : the account stopped being queued because it is now the holder.
 *
 * @return array{events:array, waiting:array}
 */
function atasoft_auth_queue_sync(array $user, array $claims): array
{
    try {
        $pdo = atasoft_auth_db();
        $userId = (int) $user['id'];
        $name = strtolower(trim((string) ($user['roblox_name'] ?? '')));
        $now = time();
        $events = [];

        // The queue is a live claim on a seat, not a fact that can safely come
        // from a stale snapshot. Keeping a week-old controllers.json would
        // re-announce a queue the player already left (the reported "I am not
        // queued at IBCC" card). Wait for the 8-second radar poll to refresh it.
        //
        // A held seat is different: the roster itself says this account IS the
        // holder, so the promotion is real even when the file is a little old.
        // Suppressing it left the queue_watch row "waiting" forever while the
        // radar showed both the seat and "#1 in queue" - the reported missing
        // "your turn" card. Joins and leaves still need a fresh snapshot.
        $controllersAge = atasoft_auth_controllers_age();
        $fresh = $controllersAge !== null && $controllersAge <= 30;

        // Every claim is a seat this account holds. A promotion is exactly the
        // frame where ATC24 reports the new holder while the same entry still
        // lists that name in its queue array, so `queue_index` must not exclude
        // the claim: doing that dropped the promotion entirely.
        $held = [];
        foreach ($claims as $claim) {
            $held[strtoupper((string) $claim['airport']) . '|' . strtoupper((string) $claim['position'])] = $claim;
        }

        // The queue list is on the holder's entry. A user waiting for a seat is
        // NOT the holder, so this has to scan every entry, not only $claims.
        $queueSeats = [];
        if ($fresh && $name !== '') {
            foreach (atasoft_auth_controllers() as $entry) {
                $queue = [];
                foreach ((array) ($entry['queue'] ?? []) as $queued) {
                    $queued = strtolower(trim((string) $queued));
                    if ($queued !== '') {
                        $queue[] = $queued;
                    }
                }
                $index = array_search($name, $queue, true);
                if ($index === false) {
                    continue;
                }
                $airport = strtoupper(trim((string) ($entry['airport'] ?? '')));
                $position = strtoupper(trim((string) ($entry['position'] ?? '')));
                if ($airport === '' || $position === '') {
                    continue;
                }
                $key = $airport . '|' . $position;
                if (isset($held[$key])) {
                    continue; // promoted: the held branch below owns this row
                }
                $field = atasoft_auth_field_for_code($airport);
                $queueSeats[$key] = [
                    'airport' => $airport,
                    'position' => $position,
                    'field' => $field,
                    'label' => atasoft_auth_chat_label($airport, $position),
                    'ahead' => (int) $index,
                    'rank' => (int) $index + 1,
                ];
            }
        }

        $stmt = $pdo->prepare('SELECT * FROM queue_watch WHERE user_id = ?');
        $stmt->execute([$userId]);
        $rows = [];
        foreach ($stmt->fetchAll() as $row) {
            $rows[strtoupper($row['airport']) . '|' . strtoupper($row['position'])] = $row;
        }

        $seen = [];
        $queueList = $fresh ? $queueSeats : [];
        foreach ($queueList as $key => $seat) {
            $seen[$key] = true;
            $row = $rows[$key] ?? null;
            if (!$row) {
                $pdo->prepare('INSERT INTO queue_watch
                    (user_id, airport, position, field, ahead, joined_at, notified_at, status)
                    VALUES (?, ?, ?, ?, ?, ?, NULL, ?)')
                    ->execute([$userId, $seat['airport'], $seat['position'], $seat['field'], $seat['ahead'], $now, 'waiting']);
                $events[] = ['type' => 'joined', 'airport' => $seat['airport'], 'position' => $seat['position'], 'label' => $seat['label'], 'ahead' => $seat['ahead'], 'rank' => $seat['rank'], 'at' => $now];
            } elseif ($row['status'] !== 'waiting') {
                $pdo->prepare('UPDATE queue_watch SET status = ?, ahead = ?, joined_at = ?, notified_at = NULL
                    WHERE id = ?')->execute(['waiting', $seat['ahead'], $now, (int) $row['id']]);
                $events[] = ['type' => 'joined', 'airport' => $seat['airport'], 'position' => $seat['position'], 'label' => $seat['label'], 'ahead' => $seat['ahead'], 'rank' => $seat['rank'], 'at' => $now];
            } else {
                $pdo->prepare('UPDATE queue_watch SET ahead = ?, field = ? WHERE id = ?')
                    ->execute([$seat['ahead'], $seat['field'], (int) $row['id']]);
            }
        }

        foreach ($held as $key => $claim) {
            $seen[$key] = true;
            $row = $rows[$key] ?? null;
            if ($row && $row['status'] === 'waiting') {
                $pdo->prepare('UPDATE queue_watch SET status = ?, notified_at = ? WHERE id = ?')
                    ->execute(['claimed', $now, (int) $row['id']]);
                $events[] = ['type' => 'your_turn', 'airport' => (string) $claim['airport'], 'position' => (string) $claim['position'], 'label' => (string) $claim['label'], 'ahead' => 0, 'rank' => 0, 'at' => $now];
            }
        }

        $rowList = $fresh ? $rows : [];
        foreach ($rowList as $key => $row) {
            if (!isset($seen[$key]) && $row['status'] === 'waiting') {
                $pdo->prepare('UPDATE queue_watch SET status = ? WHERE id = ?')
                    ->execute(['cancelled', (int) $row['id']]);
                $airport = strtoupper((string) $row['airport']);
                $position = strtoupper((string) $row['position']);
                $events[] = [
                    'type' => 'left',
                    'airport' => $airport,
                    'position' => $position,
                    'label' => atasoft_auth_chat_label($airport, $position),
                    'ahead' => 0,
                    'rank' => 0,
                ];
            }
        }

        return ['events' => $events, 'waiting' => atasoft_auth_waiting_queue($userId)];
    } catch (Throwable $e) {
        return ['events' => [], 'waiting' => []];
    }
}

function atasoft_auth_emergency_marks(): array
{
    try {
        $pdo = atasoft_auth_db();
        $stmt = $pdo->prepare('SELECT e.callsign, e.squawk, e.created_at, e.expires_at,
                u.roblox_name, u.username, u.id AS user_id
            FROM emergency_marks e JOIN users u ON u.id = e.user_id
            WHERE e.expires_at > ? ORDER BY e.created_at DESC LIMIT 50');
        $stmt->execute([time()]);
        $marks = [];
        foreach ($stmt->fetchAll() as $row) {
            $marks[] = [
                'callsign' => (string) $row['callsign'],
                'squawk' => (string) $row['squawk'],
                'created_at' => (int) $row['created_at'],
                'expires_at' => (int) $row['expires_at'],
                'by' => (string) ($row['roblox_name'] ?? $row['username']),
                // The API compares this with the signed-in account and then
                // removes it; the browser never receives an internal user id.
                'user_id' => (int) $row['user_id'],
                'mine' => false,
            ];
        }
        return $marks;
    } catch (Throwable $e) {
        return [];
    }
}

/**
 * One page of chat, after a message id. `local` is filtered by the regions of
 * the positions the account actually holds; an account with no position gets an
 * empty local feed (it can still read global chat).
 */
function atasoft_auth_chat_messages(array $user, string $scope, int $after = 0): array
{
    $pdo = atasoft_auth_db();
    $scope = $scope === 'local' ? 'local' : 'global';
    $after = max(0, $after);
    $userId = (int) $user['id'];
    $params = [];
    $where = '';
    $cutoff = time() - ATASOFT_CHAT_RETENTION_SECONDS;

    if ($scope === 'local') {
        $groups = atasoft_auth_chat_groups($user);
        if (!$groups) {
            return [];
        }
        $placeholders = implode(',', array_fill(0, count($groups), '?'));
        $where = " AND m.scope = 'local' AND m.group_key IN ($placeholders)";
        $params = $groups;
    } else {
        $where = " AND m.scope = 'global'";
    }
    // A rolling 24 h window is part of the read itself; pruning is only the
    // storage cleanup and must not be required for old messages to disappear.
    $where .= ' AND m.created_at >= ?';
    $params[] = $cutoff;

    if ($after > 0) {
        $sql = "SELECT m.*, u.roblox_name, u.username FROM chat_messages m
            JOIN users u ON u.id = m.user_id
            WHERE m.id > ?$where ORDER BY m.id ASC LIMIT 100";
        array_unshift($params, $after);
    } else {
        $sql = "SELECT * FROM (
                SELECT m.*, u.roblox_name, u.username FROM chat_messages m
                JOIN users u ON u.id = m.user_id
                WHERE 1=1$where ORDER BY m.id DESC LIMIT 60
            ) ORDER BY id ASC";
    }
    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    $rows = $stmt->fetchAll();
    $out = [];
    foreach ($rows as $row) {
        $out[] = [
            'id' => (int) $row['id'],
            'scope' => (string) $row['scope'],
            'group' => (string) $row['group_key'],
            'label' => (string) $row['label'],
            'name' => (string) ($row['roblox_name'] ?? $row['display_name'] ?? ''),
            'body' => (string) $row['body'],
            'created_at' => (int) $row['created_at'],
            'mine' => (int) $row['user_id'] === $userId,
        ];
    }
    return $out;
}

/**
 * @return array{ok:bool, error:string, message:array}
 */
function atasoft_auth_chat_post(array $user, string $scope, string $body): array
{
    $scope = $scope === 'local' ? 'local' : 'global';
    $body = trim($body);
    $body = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $body) ?? '';
    if ($body === '') {
        return ['ok' => false, 'error' => 'empty', 'message' => []];
    }
    if (mb_strlen($body) > 280) {
        return ['ok' => false, 'error' => 'too_long', 'message' => []];
    }
    if (!atasoft_auth_rate_limit('chat:' . (int) $user['id'], 6, 8)) {
        return ['ok' => false, 'error' => 'rate_limited', 'message' => []];
    }

    $claim = atasoft_auth_primary_claim($user);
    if ($claim === null) {
        return ['ok' => false, 'error' => 'position_required', 'message' => []];
    }
    if ($scope === 'local' && $claim['group'] === '') {
        return ['ok' => false, 'error' => 'no_local_region', 'message' => []];
    }

    $group = $scope === 'local' ? (string) $claim['group'] : '';
    $airport = (string) $claim['airport'];
    $position = (string) $claim['position'];
    $label = (string) $claim['label'];
    $name = (string) ($user['roblox_name'] ?? '');
    if ($name === '') {
        $name = (string) ($user['username'] ?? 'ATC');
    }

    $pdo = atasoft_auth_db();
    $now = time();
    $stmt = $pdo->prepare('INSERT INTO chat_messages
        (scope, group_key, airport, position, label, user_id, display_name, body, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    $stmt->execute([
        $scope,
        $group,
        $airport,
        $position,
        $label,
        (int) $user['id'],
        substr($name, 0, 64),
        $body,
        $now,
    ]);

    return [
        'ok' => true,
        'error' => '',
        'message' => [
            'id' => (int) $pdo->lastInsertId(),
            'scope' => $scope,
            'group' => $group,
            'label' => $label,
            'name' => $name,
            'body' => $body,
            'created_at' => $now,
            'mine' => true,
        ],
    ];
}
