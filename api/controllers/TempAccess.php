<?php
declare(strict_types=1);

/**
 * Temporary localhost testing access.
 *
 * A signed-in developer can ask for a four-hour grant for the public address
 * their local development machine uses. The request is two-step:
 *
 *   1. The playground records the address the server actually observed for the
 *      signed-in account and issues a random, ten-minute challenge token.
 *   2. The developer activates the challenge from that same public address. The
 *      server compares the observed address again before writing an active row.
 *
 * The grant lives in api_temp_access, never in api_apps. It cannot approve a
 * domain, change an application's status or expose another account's data. API
 * requests continue to pass the ordinary admission queue and global ceiling;
 * only the per-request interval is replaced by the separate testing interval.
 *
 * Expiry is a database fact, not a browser timer: every lookup requires
 * status = 'active' AND expires_at > now. A closed browser, a lost tab or a
 * countdown that never runs cannot extend the grant. Expired rows are swept
 * opportunistically and the expiry is written to the audit trail.
 */

function atasoft_api_temp_access_enabled(): bool
{
    $config = atasoft_api_config();
    return !empty($config['temporary_access']['enabled']);
}

function atasoft_api_temp_access_rate_limit_seconds(): int
{
    $config = atasoft_api_config();
    return max(1, (int) ($config['temporary_access']['rate_limit_seconds'] ?? 1));
}

/**
 * Mark due active grants and pending challenges expired, writing one audit row
 * for each transition. Optionally narrowed to one address or one account so an
 * API request does not scan unrelated rows.
 */
function atasoft_api_temp_access_sweep(?string $ip = null, ?int $userId = null): int
{
    $now = time();
    $expired = 0;
    $changed = 0;
    try {
        $pdo = atasoft_api_db();

        $where = "status = 'active' AND expires_at > 0 AND expires_at <= ?";
        $params = [$now];
        if ($ip !== null && $ip !== '') {
            $where .= ' AND public_ip = ?';
            $params[] = $ip;
        }
        if ($userId !== null && $userId > 0) {
            $where .= ' AND user_id = ?';
            $params[] = $userId;
        }
        $stmt = $pdo->prepare('SELECT id, user_id, public_ip, expires_at FROM api_temp_access
            WHERE ' . $where . ' ORDER BY id LIMIT 100');
        $stmt->execute($params);
        $update = $pdo->prepare("UPDATE api_temp_access
            SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'active'");
        foreach ((array) $stmt->fetchAll() as $row) {
            $update->execute([$now, (int) $row['id']]);
            if ($update->rowCount() > 0) {
                $expired++;
                $changed++;
                atasoft_api_audit('temporary_access_expired', null, (int) $row['user_id'], [
                    'access_id' => (int) $row['id'],
                    'ip' => (string) $row['public_ip'],
                    'expires_at' => (int) $row['expires_at'],
                ]);
            }
        }

        $where = "status = 'pending' AND challenge_expires_at > 0 AND challenge_expires_at <= ?";
        $params = [$now];
        if ($ip !== null && $ip !== '') {
            $where .= ' AND public_ip = ?';
            $params[] = $ip;
        }
        if ($userId !== null && $userId > 0) {
            $where .= ' AND user_id = ?';
            $params[] = $userId;
        }
        $stmt = $pdo->prepare('SELECT id, user_id, public_ip, challenge_expires_at FROM api_temp_access
            WHERE ' . $where . ' ORDER BY id LIMIT 100');
        $stmt->execute($params);
        $update = $pdo->prepare("UPDATE api_temp_access
            SET status = 'expired', challenge_token = '', updated_at = ?
            WHERE id = ? AND status = 'pending'");
        foreach ((array) $stmt->fetchAll() as $row) {
            $update->execute([$now, (int) $row['id']]);
            if ($update->rowCount() > 0) {
                $changed++;
                atasoft_api_audit('temporary_access_challenge_expired', null, (int) $row['user_id'], [
                    'access_id' => (int) $row['id'],
                    'ip' => (string) $row['public_ip'],
                ]);
            }
        }
    } catch (Throwable $e) {
        atasoft_api_log('temp-access', 'sweep_failed', ['error' => $e->getMessage()]);
    }
    if ($changed > 0) {
        atasoft_api_cache_bump('temp');
    }
    return $expired;
}

/** @return array<string, mixed>|null */
function atasoft_api_temp_access_by_id(int $id, int $userId): ?array
{
    if ($id <= 0 || $userId <= 0) {
        return null;
    }
    try {
        $stmt = atasoft_api_db()->prepare('SELECT * FROM api_temp_access WHERE id = ? AND user_id = ? LIMIT 1');
        $stmt->execute([$id, $userId]);
        $row = $stmt->fetch();
        return is_array($row) ? $row : null;
    } catch (Throwable $e) {
        return null;
    }
}

/**
 * The pending challenge or active grant for one account, if any.
 *
 * @return array<string, mixed>|null
 */
function atasoft_api_temp_access_for_user(int $userId): ?array
{
    if ($userId <= 0) {
        return null;
    }
    atasoft_api_temp_access_sweep(null, $userId);
    try {
        $stmt = atasoft_api_db()->prepare("SELECT * FROM api_temp_access
            WHERE user_id = ? AND status IN ('active', 'pending')
            ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, id DESC LIMIT 1");
        $stmt->execute([$userId]);
        $row = $stmt->fetch();
        return is_array($row) ? $row : null;
    } catch (Throwable $e) {
        return null;
    }
}

/** @return list<array<string, mixed>> */
function atasoft_api_temp_access_history(int $userId, int $limit = 10): array
{
    if ($userId <= 0) {
        return [];
    }
    $limit = max(1, min(50, $limit));
    try {
        $stmt = atasoft_api_db()->prepare('SELECT * FROM api_temp_access
            WHERE user_id = ? ORDER BY id DESC LIMIT ?');
        $stmt->bindValue(1, $userId, PDO::PARAM_INT);
        $stmt->bindValue(2, $limit, PDO::PARAM_INT);
        $stmt->execute();
        $rows = [];
        foreach ((array) $stmt->fetchAll() as $row) {
            if (is_array($row)) {
                $rows[] = $row;
            }
        }
        return $rows;
    } catch (Throwable $e) {
        return [];
    }
}

/**
 * The live grant for an address. The expiry is compared in SQL as well as
 * being swept first, so a clock boundary can never return an expired row.
 *
 * @return array<string, mixed>|null
 */
function atasoft_api_temp_access_active_for_ip(string $ip): ?array
{
    if (!atasoft_api_temp_access_enabled()) {
        return null;
    }
    $ip = atasoft_api_normalize_ip($ip);
    if ($ip === '' || !atasoft_api_is_public_ip($ip)) {
        return null;
    }
    $hit = false;
    $cached = atasoft_api_cache_get('temp', 'ip:' . $ip, $hit);
    if ($hit) {
        if (is_array($cached) && !empty($cached['__missing'])) {
            return null;
        }
        if (is_array($cached) && (string) ($cached['status'] ?? '') === 'active'
            && (int) ($cached['expires_at'] ?? 0) > time()) {
            return $cached;
        }
    }
    atasoft_api_temp_access_sweep($ip);
    try {
        $now = time();
        $stmt = atasoft_api_db()->prepare("SELECT * FROM api_temp_access
            WHERE public_ip = ? AND status = 'active' AND expires_at > ?
            ORDER BY id DESC LIMIT 1");
        $stmt->execute([$ip, $now]);
        $row = $stmt->fetch();
        if (is_array($row)) {
            atasoft_api_cache_set('temp', 'ip:' . $ip, $row, 3);
            return $row;
        }
        atasoft_api_cache_set('temp', 'ip:' . $ip, ['__missing' => true], 3);
        return null;
    } catch (Throwable $e) {
        return null;
    }
}

/**
 * Step 1: issue a challenge for the observed public address.
 *
 * @return array{ok:bool,error:string,row:array<string,mixed>|null,token:string,retry_after:int}
 */
function atasoft_api_temp_access_create_challenge(int $userId, string $submittedIp, string $observedIp): array
{
    $fail = static fn (string $message, int $retry = 0): array => [
        'ok' => false,
        'error' => $message,
        'row' => null,
        'token' => '',
        'retry_after' => $retry,
    ];
    if (!atasoft_api_temp_access_enabled()) {
        return $fail('Temporary testing access is currently disabled.');
    }
    if ($userId <= 0) {
        return $fail('Sign in again before requesting temporary access.');
    }
    $ip = atasoft_api_normalize_ip($submittedIp);
    $observed = atasoft_api_normalize_ip($observedIp);
    if ($ip === '' || !atasoft_api_is_public_ip($ip)) {
        return $fail('Enter the public IPv4 or IPv6 address of the computer running your local server. Private, loopback and reserved addresses cannot be authorized.');
    }
    if ($observed === '') {
        return $fail('The server could not determine the address of this request. Try again from the development machine.');
    }
    if (!hash_equals($ip, $observed)) {
        return $fail('The address you entered does not match the address this request reached the server from (' . $observed . '). Submit the observed address and complete the challenge from that computer.');
    }
    // If the request arrived through a trusted reverse proxy and its forwarding
    // header was missing, the observed address is the proxy itself. A grant for
    // that address would cover every client behind it, so refuse it and ask the
    // operator to fix the proxy configuration instead.
    if (atasoft_api_ip_in_any_cidr($ip, (array) (atasoft_api_config()['proxy']['trusted'] ?? []))) {
        return $fail('The server observed a trusted reverse-proxy address, not a client address. The proxy header is missing or misconfigured; temporary access cannot be issued for a proxy.');
    }

    atasoft_api_temp_access_sweep(null, $userId);
    atasoft_api_temp_access_sweep($ip);
    $pdo = atasoft_api_db();

    $stmt = $pdo->prepare("SELECT id, expires_at FROM api_temp_access
        WHERE user_id = ? AND status = 'active' LIMIT 1");
    $stmt->execute([$userId]);
    $active = $stmt->fetch();
    if (is_array($active)) {
        return $fail('Temporary access is already active for this account until ' . gmdate('j M Y, H:i', (int) $active['expires_at']) . ' UTC. Revoke it first to start a new window.');
    }

    $stmt = $pdo->prepare("SELECT id, user_id FROM api_temp_access
        WHERE public_ip = ? AND status = 'active' LIMIT 1");
    $stmt->execute([$ip]);
    $shared = $stmt->fetch();
    if (is_array($shared)) {
        return $fail('That public address already has an active temporary grant. Two accounts cannot share one testing window.');
    }

    $now = time();
    $hour = intdiv($now, 3600) * 3600;
    $userBucket = atasoft_api_rate_bucket(
        'temp-challenge-user:' . $userId . ':' . $hour,
        $hour,
        max(1, (int) (atasoft_api_config()['temporary_access']['challenge_per_hour'] ?? 5))
    );
    if (!$userBucket['allowed']) {
        return $fail('Too many temporary-access challenges for this account this hour. Try again later.', 3600);
    }
    $ipBucket = atasoft_api_rate_bucket(
        'temp-challenge-ip:' . atasoft_api_ip_hash() . ':' . $hour,
        $hour,
        max(1, (int) (atasoft_api_config()['temporary_access']['challenge_per_ip_per_hour'] ?? 10))
    );
    if (!$ipBucket['allowed']) {
        return $fail('Too many temporary-access challenges from this address this hour. Try again later.', 3600);
    }

    $token = bin2hex(random_bytes(24));
    $challengeTtl = max(60, (int) (atasoft_api_config()['temporary_access']['challenge_ttl_seconds'] ?? 600));
    $challengeExpires = $now + $challengeTtl;

    try {
        $stmt = $pdo->prepare("SELECT id FROM api_temp_access
            WHERE user_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1");
        $stmt->execute([$userId]);
        $pendingId = (int) $stmt->fetchColumn();
        if ($pendingId > 0) {
            $pdo->prepare("UPDATE api_temp_access
                SET public_ip = ?, challenge_token = ?, challenge_expires_at = ?, updated_at = ?
                WHERE id = ? AND user_id = ? AND status = 'pending'")
                ->execute([$ip, $token, $challengeExpires, $now, $pendingId, $userId]);
            $id = $pendingId;
        } else {
            $pdo->prepare("INSERT INTO api_temp_access
                (user_id, public_ip, status, challenge_token, challenge_expires_at, created_at, updated_at)
                VALUES (?, ?, 'pending', ?, ?, ?, ?)")
                ->execute([$userId, $ip, $token, $challengeExpires, $now, $now]);
            $id = (int) $pdo->lastInsertId();
        }
        $row = atasoft_api_temp_access_by_id($id, $userId);
        if ($row === null) {
            return $fail('The challenge could not be stored. Please try again.');
        }
        atasoft_api_audit('temporary_access_requested', null, $userId, [
            'access_id' => $id,
            'ip' => $ip,
            'challenge_expires_at' => $challengeExpires,
        ]);
        return [
            'ok' => true,
            'error' => '',
            'row' => $row,
            'token' => $token,
            'retry_after' => 0,
        ];
    } catch (PDOException $e) {
        if ((string) $e->getCode() === '23000') {
            return $fail('That public address already has an active temporary grant.');
        }
        atasoft_api_log('temp-access', 'challenge_failed', ['error' => $e->getMessage()]);
        return $fail('The challenge could not be created right now. Please try again shortly.');
    }
}

/**
 * Step 2: compare the challenge and the observed address, then activate exactly
 * four hours from this moment.
 *
 * @return array{ok:bool,error:string,row:array<string,mixed>|null}
 */
function atasoft_api_temp_access_activate(int $userId, int $accessId, string $token, string $observedIp): array
{
    $fail = static fn (string $message): array => ['ok' => false, 'error' => $message, 'row' => null];
    if (!atasoft_api_temp_access_enabled()) {
        return $fail('Temporary testing access is currently disabled.');
    }
    $row = atasoft_api_temp_access_by_id($accessId, $userId);
    if ($row === null) {
        return $fail('That temporary-access request was not found for this account.');
    }
    if ((string) ($row['status'] ?? '') !== 'pending') {
        return $fail('That challenge is no longer pending. Start a new one from the playground.');
    }
    if ((int) ($row['challenge_expires_at'] ?? 0) <= time()) {
        atasoft_api_temp_access_sweep(null, $userId);
        return $fail('The challenge has expired. Start a new one from the playground.');
    }
    $expected = (string) ($row['challenge_token'] ?? '');
    $token = trim($token);
    if ($expected === '' || $token === '' || !hash_equals($expected, $token)) {
        return $fail('The challenge token is not correct. Reload the playground and copy it again.');
    }
    $observed = atasoft_api_normalize_ip($observedIp);
    if ($observed === '' || !hash_equals((string) $row['public_ip'], $observed)) {
        return $fail('Activation must come from the same public address that requested the challenge (' . (string) $row['public_ip'] . ').');
    }

    $now = time();
    $duration = max(60, (int) (atasoft_api_config()['temporary_access']['duration_seconds'] ?? 14400));
    $expires = $now + $duration;
    try {
        $pdo = atasoft_api_db();
        $stmt = $pdo->prepare("UPDATE api_temp_access SET
                status = 'active',
                verified_at = ?,
                activated_at = ?,
                expires_at = ?,
                challenge_token = '',
                challenge_expires_at = 0,
                updated_at = ?
            WHERE id = ? AND user_id = ? AND status = 'pending'");
        $stmt->execute([$now, $now, $expires, $now, $accessId, $userId]);
        if ($stmt->rowCount() === 0) {
            return $fail('The challenge could not be activated. It may have expired or been revoked.');
        }
        atasoft_api_cache_bump('temp');
        atasoft_api_audit('temporary_access_activated', null, $userId, [
            'access_id' => $accessId,
            'ip' => (string) $row['public_ip'],
            'expires_at' => $expires,
            'duration_seconds' => $duration,
        ]);
        return ['ok' => true, 'error' => '', 'row' => atasoft_api_temp_access_by_id($accessId, $userId)];
    } catch (PDOException $e) {
        if ((string) $e->getCode() === '23000') {
            return $fail('Another temporary grant for this address became active first.');
        }
        atasoft_api_log('temp-access', 'activate_failed', ['error' => $e->getMessage()]);
        return $fail('Temporary access could not be activated right now. Please try again shortly.');
    }
}

/** @return array{ok:bool,error:string,row:array<string,mixed>|null} */
function atasoft_api_temp_access_revoke(int $userId, int $accessId): array
{
    $fail = static fn (string $message): array => ['ok' => false, 'error' => $message, 'row' => null];
    $row = atasoft_api_temp_access_by_id($accessId, $userId);
    if ($row === null) {
        return $fail('That temporary-access request was not found for this account.');
    }
    $status = (string) ($row['status'] ?? '');
    if (!in_array($status, ['active', 'pending'], true)) {
        return $fail('There is no active or pending temporary access to revoke.');
    }
    $now = time();
    try {
        $pdo = atasoft_api_db();
        $stmt = $pdo->prepare("UPDATE api_temp_access
            SET status = 'revoked', revoked_at = ?, challenge_token = '', challenge_expires_at = 0, updated_at = ?
            WHERE id = ? AND user_id = ? AND status IN ('active', 'pending')");
        $stmt->execute([$now, $now, $accessId, $userId]);
        if ($stmt->rowCount() === 0) {
            return $fail('Temporary access changed before it could be revoked. Reload the playground.');
        }
        atasoft_api_cache_bump('temp');
        atasoft_api_audit('temporary_access_revoked', null, $userId, [
            'access_id' => $accessId,
            'ip' => (string) $row['public_ip'],
            'previous_status' => $status,
        ]);
        return ['ok' => true, 'error' => '', 'row' => atasoft_api_temp_access_by_id($accessId, $userId)];
    } catch (Throwable $e) {
        atasoft_api_log('temp-access', 'revoke_failed', ['error' => $e->getMessage()]);
        return $fail('Temporary access could not be revoked right now. Please try again.');
    }
}

/**
 * The per-grant, per-endpoint testing interval. It uses its own bucket prefix,
 * so it cannot inherit or advance an application's approved interval, and one
 * endpoint cannot consume another endpoint's testing interval.
 *
 * @return array{allowed:bool,retry_after:int}
 */
function atasoft_api_temp_access_interval_check(int $accessId, int $interval, string $endpoint = ''): array
{
    $interval = max(1, $interval);
    $now = time();
    $endpoint = trim($endpoint);
    if ($endpoint === '') {
        $endpoint = 'unknown';
    }
    $bucket = 'temp-interval:' . $accessId . ':' . substr($endpoint, 0, 160);
    $cached = atasoft_api_cache_interval($bucket, $interval);
    if ($cached !== null) {
        return $cached;
    }
    try {
        $pdo = atasoft_api_db();
        $stmt = $pdo->prepare('INSERT INTO api_rate_limits (bucket, window_start, count)
            VALUES (?, ?, 1)
            ON CONFLICT(bucket) DO UPDATE SET
                count = CASE WHEN ? - window_start >= CAST(? AS INTEGER) THEN 1 ELSE count + 1 END,
                window_start = CASE WHEN ? - window_start >= CAST(? AS INTEGER) THEN ? ELSE window_start END');
        $stmt->execute([$bucket, $now, $now, $interval, $now, $interval, $now]);
        $stmt = $pdo->prepare('SELECT window_start, count FROM api_rate_limits WHERE bucket = ?');
        $stmt->execute([$bucket]);
        $row = $stmt->fetch();
        $start = (int) ($row['window_start'] ?? $now);
        $count = (int) ($row['count'] ?? 1);
        return [
            'allowed' => $count <= 1,
            'retry_after' => max(1, $interval - ($now - $start)),
        ];
    } catch (Throwable $e) {
        return ['allowed' => false, 'retry_after' => 5];
    }
}

function atasoft_api_temp_access_touch(int $accessId): void
{
    if ($accessId <= 0) {
        return;
    }
    try {
        atasoft_api_db()->prepare('UPDATE api_temp_access SET request_count = request_count + 1, last_request_at = ?
            WHERE id = ? AND status = \'active\'')->execute([time(), $accessId]);
    } catch (Throwable $e) {
        // Accounting is best effort; the authorization itself already passed.
    }
}

/** @return array<string, mixed> a context shaped like a normal application row */
function atasoft_api_temp_access_context(array $row): array
{
    return [
        'id' => 0,
        'temporary' => true,
        'temp_access_id' => (int) ($row['id'] ?? 0),
        'user_id' => (int) ($row['user_id'] ?? 0),
        'name' => 'Temporary localhost access',
        'domain' => 'localhost',
        'status' => 'approved',
        'verified_at' => (int) ($row['verified_at'] ?? 0),
        'rate_limit_seconds' => atasoft_api_temp_access_rate_limit_seconds(),
        'public_ip' => (string) ($row['public_ip'] ?? ''),
        'expires_at' => (int) ($row['expires_at'] ?? 0),
    ];
}

/** @return array<string, mixed> safe fields for the playground */
function atasoft_api_temp_access_public(array $row): array
{
    $now = time();
    $status = (string) ($row['status'] ?? 'pending');
    $expires = (int) ($row['expires_at'] ?? 0);
    return [
        'id' => (int) ($row['id'] ?? 0),
        'public_ip' => (string) ($row['public_ip'] ?? ''),
        'status' => $status,
        'active' => $status === 'active' && $expires > $now,
        'created_at' => (int) ($row['created_at'] ?? 0),
        'activated_at' => (int) ($row['activated_at'] ?? 0),
        'expires_at' => $expires,
        'revoked_at' => (int) ($row['revoked_at'] ?? 0),
        'challenge_expires_at' => (int) ($row['challenge_expires_at'] ?? 0),
        'remaining_seconds' => $status === 'active' ? max(0, $expires - $now) : 0,
        'rate_limit_seconds' => atasoft_api_temp_access_rate_limit_seconds(),
    ];
}
