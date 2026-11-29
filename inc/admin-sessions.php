<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - admin session overview.
 *
 * This is read-only. It answers two questions the operator asked for:
 *   - how many accounts have a currently valid session, and what Discord
 *     identity is behind each one;
 *   - who is using the radar right now.
 *
 * "Live" is inferred from the authenticated session's last_seen_at, which is
 * refreshed (at most once a minute) by the normal authenticated API traffic.
 * Two minutes therefore covers an active radar tab without showing someone who
 * closed it a long time ago as online. No token, CSRF value or email address is
 * selected or returned.
 */

const ATASOFT_ADMIN_LIVE_SECONDS = 120;

function atasoft_admin_relative_time(int $timestamp): string
{
    if ($timestamp <= 0) {
        return 'never';
    }
    $seconds = max(0, time() - $timestamp);
    if ($seconds < 60) {
        return 'just now';
    }
    if ($seconds < 3600) {
        $minutes = (int) floor($seconds / 60);
        return $minutes . ' min ago';
    }
    if ($seconds < 86400) {
        $hours = (int) floor($seconds / 3600);
        return $hours . ' h ago';
    }
    if ($seconds < 7 * 86400) {
        $days = (int) floor($seconds / 86400);
        return $days . ' d ago';
    }
    return gmdate('Y-m-d', $timestamp);
}

/**
 * @return array{
 *   ok:bool,
 *   error:string,
 *   total_users:int,
 *   active_sessions:int,
 *   users:array<int,array<string,mixed>>,
 *   live_users:int
 * }
 */
function atasoft_admin_session_overview(): array
{
    $empty = [
        'ok' => false,
        'error' => 'The session database could not be read.',
        'total_users' => 0,
        'active_sessions' => 0,
        'users' => [],
        'live_users' => 0,
    ];

    try {
        $pdo = atasoft_auth_db();
        $now = time();

        $totalUsers = (int) $pdo->query('SELECT COUNT(*) FROM users')->fetchColumn();

        $stmt = $pdo->prepare('SELECT COUNT(*) FROM sessions
            WHERE revoked_at IS NULL AND expires_at > ?');
        $stmt->execute([$now]);
        $activeSessions = (int) $stmt->fetchColumn();

        // One row per person, even if they have several devices signed in.
        // Only fields that are safe to show on the password-protected page are
        // selected; token_hash and csrf never leave the database here.
        $stmt = $pdo->prepare('SELECT
                u.id,
                u.discord_id,
                u.username,
                u.global_name,
                u.avatar_url,
                u.roblox_name,
                u.roblox_display_name,
                u.verification_state,
                COUNT(s.id) AS session_count,
                MAX(s.last_seen_at) AS last_seen_at,
                MAX(s.expires_at) AS expires_at
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.revoked_at IS NULL AND s.expires_at > ?
            GROUP BY u.id
            ORDER BY last_seen_at DESC, u.id DESC');
        $stmt->execute([$now]);

        $users = [];
        $liveUsers = 0;
        foreach ($stmt as $row) {
            $lastSeen = (int) $row['last_seen_at'];
            $globalName = trim((string) ($row['global_name'] ?? ''));
            $username = trim((string) ($row['username'] ?? ''));
            $displayName = $globalName !== '' ? $globalName : ($username !== '' ? $username : 'Discord user');
            $robloxName = trim((string) ($row['roblox_name'] ?? ''));
            $robloxDisplay = trim((string) ($row['roblox_display_name'] ?? ''));
            $isLive = $lastSeen >= $now - ATASOFT_ADMIN_LIVE_SECONDS;
            if ($isLive) {
                $liveUsers++;
            }
            $users[] = [
                'id' => (int) $row['id'],
                'discord_id' => (string) ($row['discord_id'] ?? ''),
                'username' => $username,
                'global_name' => $globalName,
                'display_name' => $displayName,
                'avatar_url' => (string) ($row['avatar_url'] ?? ''),
                'roblox_name' => $robloxName,
                'roblox_display_name' => $robloxDisplay,
                'verification_state' => (string) ($row['verification_state'] ?? ''),
                'session_count' => (int) $row['session_count'],
                'last_seen_at' => $lastSeen,
                'expires_at' => (int) $row['expires_at'],
                'live' => $isLive,
            ];
        }

        return [
            'ok' => true,
            'error' => '',
            'total_users' => $totalUsers,
            'active_sessions' => $activeSessions,
            'users' => $users,
            'live_users' => $liveUsers,
        ];
    } catch (Throwable $e) {
        return $empty;
    }
}
