<?php
declare(strict_types=1);

/**
 * Application records: the domain whitelist, its lifecycle and the queries the
 * developer dashboard and the admin panel share.
 *
 * Every read that serves a developer takes the account id as an argument and
 * puts it in the WHERE clause. There is no code path where a client-supplied
 * application id alone selects a row.
 */

/** @return array<string, mixed>|null */
function atasoft_api_app_by_domain(string $host): ?array
{
    $candidates = atasoft_api_domain_candidates($host);
    if ($candidates === []) {
        return null;
    }
    $ttl = (int) atasoft_api_config()['cache']['app_seconds'];
    try {
        $pdo = atasoft_api_db();
        foreach ($candidates as $candidate) {
            $hit = false;
            $cached = atasoft_api_cache_get('apps', 'domain:' . $candidate, $hit);
            if ($hit) {
                if (is_array($cached) && !empty($cached['__missing'])) {
                    continue;
                }
                if (is_array($cached)) {
                    return $cached;
                }
            }
            $stmt = $pdo->prepare('SELECT * FROM api_apps WHERE domain = ? LIMIT 1');
            $started = microtime(true);
            $stmt->execute([$candidate]);
            $row = $stmt->fetch();
            if (function_exists('atasoft_api_perf_add')) {
                atasoft_api_perf_add('db_read_ms', (microtime(true) - $started) * 1000);
            }
            if (is_array($row)) {
                atasoft_api_cache_set('apps', 'domain:' . $candidate, $row, $ttl);
                return $row;
            }
            // Negative caching is short and explicitly invalidated when a
            // new application is created.
            atasoft_api_cache_set('apps', 'domain:' . $candidate, ['__missing' => true], $ttl);
        }
    } catch (Throwable $e) {
        atasoft_api_log('apps', 'lookup_failed', ['error' => $e->getMessage()]);
    }
    return null;
}

/** Drop every cached domain/application record after a security change. */
function atasoft_api_app_cache_invalidate(): void
{
    atasoft_api_cache_bump('apps');
}

/** @return array<string, mixed>|null */
function atasoft_api_app_for_user(int $appId, int $userId): ?array
{
    if ($appId <= 0 || $userId <= 0) {
        return null;
    }
    $stmt = atasoft_api_db()->prepare('SELECT * FROM api_apps WHERE id = ? AND user_id = ? LIMIT 1');
    $stmt->execute([$appId, $userId]);
    $row = $stmt->fetch();
    return is_array($row) ? $row : null;
}

/** @return list<array<string, mixed>> */
function atasoft_api_apps_for_user(int $userId): array
{
    if ($userId <= 0) {
        return [];
    }
    $stmt = atasoft_api_db()->prepare(
        'SELECT * FROM api_apps WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 50'
    );
    $stmt->execute([$userId]);
    $rows = [];
    foreach ((array) $stmt->fetchAll() as $row) {
        if (is_array($row)) {
            $rows[] = $row;
        }
    }
    return $rows;
}

/** @return array{ok:bool,error:string,id:int,token:string} */
function atasoft_api_create_application(int $userId, string $name, string $domain, string $purpose): array
{
    $name = trim($name);
    $purpose = trim($purpose);
    $length = function_exists('mb_strlen') ? mb_strlen($name, 'UTF-8') : strlen($name);
    $purposeLength = function_exists('mb_strlen') ? mb_strlen($purpose, 'UTF-8') : strlen($purpose);
    if ($length < 2 || $length > 80) {
        return ['ok' => false, 'error' => 'The website name must be 2 to 80 characters.', 'id' => 0, 'token' => ''];
    }
    if ($purposeLength < 10 || $purposeLength > 2000) {
        return ['ok' => false, 'error' => 'Describe how the API will be used (10 to 2000 characters).', 'id' => 0, 'token' => ''];
    }
    $normalized = atasoft_api_normalize_domain($domain);
    if (!$normalized['ok']) {
        return ['ok' => false, 'error' => $normalized['error'], 'id' => 0, 'token' => ''];
    }
    $config = atasoft_api_config();
    $pdo = atasoft_api_db();
    $stmt = $pdo->prepare('SELECT COUNT(*) FROM api_apps WHERE user_id = ?');
    $stmt->execute([$userId]);
    if ((int) $stmt->fetchColumn() >= (int) $config['limits']['max_apps_per_user']) {
        return ['ok' => false, 'error' => 'This account already has the maximum number of applications.', 'id' => 0, 'token' => ''];
    }
    $stmt = $pdo->prepare('SELECT 1 FROM api_apps WHERE domain = ? LIMIT 1');
    $stmt->execute([$normalized['domain']]);
    if ($stmt->fetchColumn()) {
        return ['ok' => false, 'error' => 'That domain already has an application on file.', 'id' => 0, 'token' => ''];
    }

    $token = bin2hex(random_bytes(24));
    $now = time();
    try {
        $stmt = $pdo->prepare('INSERT INTO api_apps
            (user_id, name, domain, purpose, status, verification_token, created_at, updated_at)
            VALUES (?, ?, ?, ?, \'pending\', ?, ?, ?)');
        $stmt->execute([$userId, $name, $normalized['domain'], $purpose, $token, $now, $now]);
        $id = (int) $pdo->lastInsertId();
        atasoft_api_audit('application_created', $id, $userId, ['domain' => $normalized['domain']]);
        atasoft_api_app_cache_invalidate();
        return ['ok' => true, 'error' => '', 'id' => $id, 'token' => $token];
    } catch (PDOException $e) {
        if ((string) $e->getCode() === '23000') {
            return ['ok' => false, 'error' => 'That domain already has an application on file.', 'id' => 0, 'token' => ''];
        }
        atasoft_api_log('apps', 'create_failed', ['error' => $e->getMessage()]);
        return ['ok' => false, 'error' => 'The application could not be saved. Please try again.', 'id' => 0, 'token' => ''];
    }
}

/**
 * The public lifecycle state, with a temporary ban layered on top of the
 * approval status rather than overwriting it.
 *
 * @param array<string, mixed> $app
 * @return array{key:string,label:string,tone:string,detail:string,api_allowed:bool}
 */
function atasoft_api_app_state(array $app): array
{
    $now = time();
    $status = (string) ($app['status'] ?? 'pending');
    $bannedUntil = (int) ($app['banned_until'] ?? 0);
    $verified = (int) ($app['verified_at'] ?? 0) > 0;

    if ($status === 'revoked') {
        return ['key' => 'revoked', 'label' => 'Revoked', 'tone' => 'danger', 'detail' => 'Access was withdrawn.', 'api_allowed' => false];
    }
    if ($status === 'rejected') {
        return ['key' => 'rejected', 'label' => 'Rejected', 'tone' => 'danger', 'detail' => 'The application was not approved.', 'api_allowed' => false];
    }
    if ($status === 'pending') {
        return [
            'key' => 'pending',
            'label' => 'Pending review',
            'tone' => 'warning',
            'detail' => $verified ? 'Domain verified. Waiting for an administrator.' : 'Waiting for domain verification and review.',
            'api_allowed' => false,
        ];
    }
    if ($bannedUntil > $now) {
        return [
            'key' => 'banned',
            'label' => 'Temporarily banned',
            'tone' => 'warning',
            'detail' => 'Access is suspended until ' . gmdate('j M Y, H:i', $bannedUntil) . ' UTC.',
            'api_allowed' => false,
        ];
    }
    return ['key' => 'approved', 'label' => 'Approved', 'tone' => 'success', 'detail' => 'The API is available to this domain.', 'api_allowed' => true];
}

/**
 * @param array<string, mixed> $app
 * @return array<string, mixed> trimmed for display; never includes admin_note
 */
function atasoft_api_app_public(array $app): array
{
    $state = atasoft_api_app_state($app);
    return [
        'id' => (int) ($app['id'] ?? 0),
        'name' => (string) ($app['name'] ?? ''),
        'domain' => (string) ($app['domain'] ?? ''),
        'purpose' => (string) ($app['purpose'] ?? ''),
        'status' => (string) ($app['status'] ?? 'pending'),
        'state' => $state,
        'verified' => (int) ($app['verified_at'] ?? 0) > 0,
        'verified_at' => (int) ($app['verified_at'] ?? 0),
        'verification_error' => (string) ($app['verification_error'] ?? ''),
        'verification_token' => (string) ($app['verification_token'] ?? ''),
        'rate_limit_seconds' => isset($app['rate_limit_seconds']) ? (int) $app['rate_limit_seconds'] : null,
        'banned_until' => (int) ($app['banned_until'] ?? 0),
        'created_at' => (int) ($app['created_at'] ?? 0),
        'approved_at' => (int) ($app['approved_at'] ?? 0),
        'rejected_at' => (int) ($app['rejected_at'] ?? 0),
        'revoked_at' => (int) ($app['revoked_at'] ?? 0),
        'last_request_at' => (int) ($app['last_request_at'] ?? 0),
        'total_requests' => (int) ($app['total_requests'] ?? 0),
    ];
}

/** @return list<array<string, mixed>> */
function atasoft_api_admin_apps(int $limit = 200): array
{
    $limit = max(1, min(500, $limit));
    try {
        $stmt = atasoft_api_db()->prepare('SELECT a.*, u.username, u.global_name, u.roblox_name, u.discord_id
            FROM api_apps a LEFT JOIN users u ON u.id = a.user_id
            ORDER BY a.created_at DESC, a.id DESC LIMIT ?');
        $stmt->bindValue(1, $limit, PDO::PARAM_INT);
        $stmt->execute();
        $rows = [];
        foreach ((array) $stmt->fetchAll() as $row) {
            if (is_array($row)) {
                $rows[] = $row;
            }
        }
        return $rows;
    } catch (Throwable $e) {
        atasoft_api_log('apps', 'admin_list_failed', ['error' => $e->getMessage()]);
        return [];
    }
}

/** @return array<string, int> */
function atasoft_api_admin_stats(): array
{
    $stats = [
        'apps' => 0, 'approved' => 0, 'pending' => 0, 'rejected' => 0,
        'revoked' => 0, 'banned' => 0, 'requests_today' => 0, 'requests_total' => 0,
    ];
    if (function_exists('atasoft_api_usage_flush')) {
        atasoft_api_usage_flush(true);
    }
    try {
        $pdo = atasoft_api_db();
        foreach ((array) $pdo->query('SELECT status, COUNT(*) AS n FROM api_apps GROUP BY status')->fetchAll() as $row) {
            $key = (string) ($row['status'] ?? '');
            if (array_key_exists($key, $stats)) {
                $stats[$key] = (int) ($row['n'] ?? 0);
            }
            $stats['apps'] += (int) ($row['n'] ?? 0);
        }
        $stmt = $pdo->prepare('SELECT COUNT(*) FROM api_apps WHERE banned_until > ?');
        $stmt->execute([time()]);
        $stats['banned'] = (int) $stmt->fetchColumn();
        $stats['requests_total'] = (int) $pdo->query('SELECT COALESCE(SUM(total_requests), 0) FROM api_apps')->fetchColumn();
        $dayStart = (int) gmmktime(0, 0, 0, (int) gmdate('n'), (int) gmdate('j'), (int) gmdate('Y'));
        $stmt = $pdo->prepare('SELECT COALESCE(SUM(requests), 0) FROM api_usage_minute WHERE minute_ts >= ?');
        $stmt->execute([$dayStart]);
        $stats['requests_today'] = (int) $stmt->fetchColumn();
    } catch (Throwable $e) {
        atasoft_api_log('apps', 'admin_stats_failed', ['error' => $e->getMessage()]);
    }
    return $stats;
}

/** @return array{ok:bool,error:string,message:string} */
function atasoft_api_admin_set_status(int $appId, string $status, ?int $actorId = null, string $note = ''): array
{
    if (!in_array($status, ['pending', 'approved', 'rejected', 'revoked'], true)) {
        return ['ok' => false, 'error' => 'Unknown application status.', 'message' => ''];
    }
    $stmt = atasoft_api_db()->prepare('SELECT * FROM api_apps WHERE id = ? LIMIT 1');
    $stmt->execute([$appId]);
    $app = $stmt->fetch();
    if (!is_array($app)) {
        return ['ok' => false, 'error' => 'That application does not exist.', 'message' => ''];
    }
    if ($status === 'approved' && (int) ($app['verified_at'] ?? 0) <= 0) {
        return ['ok' => false, 'error' => 'The domain has not been verified yet. Ask the applicant to verify it first.', 'message' => ''];
    }
    $now = time();
    $fields = ['status = ?', 'updated_at = ?'];
    $params = [$status, $now];
    if ($status === 'approved') {
        $fields[] = 'approved_at = ?';
        $params[] = $now;
        $fields[] = 'rejected_at = 0';
        $fields[] = 'revoked_at = 0';
        $fields[] = 'banned_until = 0';
        $fields[] = 'ban_reason = \'\'';
    } elseif ($status === 'rejected') {
        $fields[] = 'rejected_at = ?';
        $params[] = $now;
        $fields[] = 'approved_at = 0';
    } elseif ($status === 'revoked') {
        $fields[] = 'revoked_at = ?';
        $params[] = $now;
    } elseif ($status === 'pending') {
        $fields[] = 'rejected_at = 0';
    }
    if ($note !== '') {
        $fields[] = 'admin_note = ?';
        $params[] = substr($note, 0, 500);
    }
    $params[] = $appId;
    $pdo = atasoft_api_db();
    $pdo->prepare('UPDATE api_apps SET ' . implode(', ', $fields) . ' WHERE id = ?')->execute($params);
    atasoft_api_app_cache_invalidate();
    atasoft_api_audit('application_' . $status, $appId, $actorId, [
        'from' => (string) ($app['status'] ?? ''),
        'domain' => (string) ($app['domain'] ?? ''),
    ]);
    return ['ok' => true, 'error' => '', 'message' => 'Application ' . $appId . ' is now ' . $status . '.'];
}

/** @return array{ok:bool,error:string,message:string} */
function atasoft_api_admin_ban(int $appId, int $hours, string $reason, ?int $actorId = null): array
{
    $hours = max(1, min(8760, $hours));
    $reason = trim($reason);
    if (function_exists('mb_strlen') ? mb_strlen($reason, 'UTF-8') > 300 : strlen($reason) > 300) {
        return ['ok' => false, 'error' => 'Keep the ban reason under 300 characters.', 'message' => ''];
    }
    $pdo = atasoft_api_db();
    $stmt = $pdo->prepare('SELECT id, domain FROM api_apps WHERE id = ? LIMIT 1');
    $stmt->execute([$appId]);
    $app = $stmt->fetch();
    if (!is_array($app)) {
        return ['ok' => false, 'error' => 'That application does not exist.', 'message' => ''];
    }
    $until = time() + ($hours * 3600);
    $pdo->prepare('UPDATE api_apps SET banned_until = ?, ban_reason = ?, updated_at = ? WHERE id = ?')
        ->execute([$until, $reason, time(), $appId]);
    atasoft_api_app_cache_invalidate();
    atasoft_api_audit('application_banned', $appId, $actorId, ['hours' => $hours, 'reason' => $reason]);
    return [
        'ok' => true,
        'error' => '',
        'message' => 'Application ' . $appId . ' is banned until ' . gmdate('j M Y, H:i', $until) . ' UTC.',
    ];
}

/** @return array{ok:bool,error:string,message:string} */
function atasoft_api_admin_unban(int $appId, ?int $actorId = null): array
{
    $pdo = atasoft_api_db();
    $stmt = $pdo->prepare('SELECT id FROM api_apps WHERE id = ? LIMIT 1');
    $stmt->execute([$appId]);
    if (!$stmt->fetchColumn()) {
        return ['ok' => false, 'error' => 'That application does not exist.', 'message' => ''];
    }
    $pdo->prepare('UPDATE api_apps SET banned_until = 0, ban_reason = \'\', updated_at = ? WHERE id = ?')
        ->execute([time(), $appId]);
    atasoft_api_app_cache_invalidate();
    atasoft_api_audit('application_unbanned', $appId, $actorId);
    return ['ok' => true, 'error' => '', 'message' => 'The temporary ban on application ' . $appId . ' was removed.'];
}

/** @return array{ok:bool,error:string,message:string} */
function atasoft_api_admin_set_rate(int $appId, ?int $seconds, ?int $actorId = null): array
{
    if ($seconds !== null && ($seconds < 1 || $seconds > 3600)) {
        return ['ok' => false, 'error' => 'The interval must be between 1 and 3600 seconds.', 'message' => ''];
    }
    $pdo = atasoft_api_db();
    $stmt = $pdo->prepare('SELECT id FROM api_apps WHERE id = ? LIMIT 1');
    $stmt->execute([$appId]);
    if (!$stmt->fetchColumn()) {
        return ['ok' => false, 'error' => 'That application does not exist.', 'message' => ''];
    }
    $pdo->prepare('UPDATE api_apps SET rate_limit_seconds = ?, updated_at = ? WHERE id = ?')
        ->execute([$seconds, time(), $appId]);
    atasoft_api_app_cache_invalidate();
    atasoft_api_audit('application_rate_changed', $appId, $actorId, ['seconds' => $seconds]);
    return [
        'ok' => true,
        'error' => '',
        'message' => $seconds === null
            ? 'Application ' . $appId . ' is back on the default 1 second interval.'
            : 'Application ' . $appId . ' now has a ' . $seconds . ' second minimum interval.',
    ];
}
