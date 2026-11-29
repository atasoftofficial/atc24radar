<?php
declare(strict_types=1);

/**
 * The API store lives in the SQLite database the site already uses, so a
 * developer account, its applications and its request statistics are one
 * consistent dataset. Every statement is prepared; DDL is the only SQL built
 * from constants in this file.
 */

const ATASOFT_API_SCHEMA_VERSION = 3;

function atasoft_api_db(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }
    if (!function_exists('atasoft_auth_db')) {
        throw new RuntimeException('The shared database layer is unavailable.');
    }
    $shared = atasoft_auth_db();
    atasoft_api_migrate($shared);
    $pdo = $shared;
    return $pdo;
}

function atasoft_api_migrate(PDO $pdo): void
{
    $version = (int) $pdo->query('PRAGMA user_version')->fetchColumn();
    if ($version >= ATASOFT_API_SCHEMA_VERSION) {
        return;
    }

    $pdo->exec('BEGIN IMMEDIATE');
    try {
        $pdo->exec(<<<'SQL'
CREATE TABLE IF NOT EXISTS api_apps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    domain TEXT NOT NULL COLLATE NOCASE UNIQUE,
    purpose TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    verification_token TEXT NOT NULL DEFAULT '',
    verification_method TEXT NOT NULL DEFAULT 'file',
    verified_at INTEGER NOT NULL DEFAULT 0,
    verification_error TEXT NOT NULL DEFAULT '',
    rate_limit_seconds INTEGER,
    banned_until INTEGER NOT NULL DEFAULT 0,
    ban_reason TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    total_requests INTEGER NOT NULL DEFAULT 0,
    total_success INTEGER NOT NULL DEFAULT 0,
    total_failed INTEGER NOT NULL DEFAULT 0,
    total_rate_limited INTEGER NOT NULL DEFAULT 0,
    total_sse INTEGER NOT NULL DEFAULT 0,
    total_duration_ms INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    approved_at INTEGER NOT NULL DEFAULT 0,
    rejected_at INTEGER NOT NULL DEFAULT 0,
    revoked_at INTEGER NOT NULL DEFAULT 0,
    last_request_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS api_apps_user_idx ON api_apps(user_id);
CREATE INDEX IF NOT EXISTS api_apps_status_idx ON api_apps(status);

CREATE TABLE IF NOT EXISTS api_usage_minute (
    app_id INTEGER NOT NULL REFERENCES api_apps(id) ON DELETE CASCADE,
    minute_ts INTEGER NOT NULL,
    endpoint TEXT NOT NULL,
    requests INTEGER NOT NULL DEFAULT 0,
    success INTEGER NOT NULL DEFAULT 0,
    failed INTEGER NOT NULL DEFAULT 0,
    rate_limited INTEGER NOT NULL DEFAULT 0,
    sse_connections INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (app_id, minute_ts, endpoint)
);
CREATE INDEX IF NOT EXISTS api_usage_minute_idx ON api_usage_minute(minute_ts);
CREATE INDEX IF NOT EXISTS api_usage_minute_app_time_idx
    ON api_usage_minute(app_id, minute_ts);

CREATE TABLE IF NOT EXISTS api_request_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app_id INTEGER NOT NULL REFERENCES api_apps(id) ON DELETE CASCADE,
    ts INTEGER NOT NULL,
    endpoint TEXT NOT NULL,
    method TEXT NOT NULL,
    status INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'http',
    ip_hash TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS api_request_log_app_idx ON api_request_log(app_id, ts);
CREATE INDEX IF NOT EXISTS api_request_log_ts_idx ON api_request_log(ts);
-- v7.0.1: the developer dashboard reads the latest failures by application.
CREATE INDEX IF NOT EXISTS api_request_log_app_status_idx
    ON api_request_log(app_id, status, ts);
CREATE INDEX IF NOT EXISTS api_request_log_app_id_idx
    ON api_request_log(app_id, id);

CREATE TABLE IF NOT EXISTS api_rate_limits (
    bucket TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS api_rate_limits_window_idx ON api_rate_limits(window_start);

CREATE TABLE IF NOT EXISTS api_sse_sessions (
    id TEXT PRIMARY KEY,
    app_id INTEGER NOT NULL,
    started_at INTEGER NOT NULL,
    last_beat_at INTEGER NOT NULL,
    ip_hash TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS api_sse_beat_idx ON api_sse_sessions(last_beat_at);
CREATE INDEX IF NOT EXISTS api_sse_sessions_app_beat_idx
    ON api_sse_sessions(app_id, last_beat_at);

CREATE TABLE IF NOT EXISTS api_config (
    k TEXT PRIMARY KEY,
    v TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS api_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    event TEXT NOT NULL,
    app_id INTEGER,
    user_id INTEGER,
    ip_hash TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS api_audit_ts_idx ON api_audit(ts);
CREATE INDEX IF NOT EXISTS api_audit_app_idx ON api_audit(app_id, ts);

-- ATASOFT v7.0.1: temporary localhost testing access. This table is
-- deliberately separate from api_apps: an IP grant never approves a domain,
-- never changes an application's status and never appears in its statistics.
CREATE TABLE IF NOT EXISTS api_temp_access (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    public_ip TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    challenge_token TEXT NOT NULL DEFAULT '',
    challenge_expires_at INTEGER NOT NULL DEFAULT 0,
    verified_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    activated_at INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER NOT NULL DEFAULT 0,
    revoked_at INTEGER NOT NULL DEFAULT 0,
    last_request_at INTEGER NOT NULL DEFAULT 0,
    request_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS api_temp_access_user_idx ON api_temp_access(user_id, status);
CREATE INDEX IF NOT EXISTS api_temp_access_ip_idx ON api_temp_access(public_ip, status, expires_at);
CREATE INDEX IF NOT EXISTS api_temp_access_expiry_idx ON api_temp_access(status, expires_at);
-- One active testing grant per public address. Two accounts behind the same
-- NAT cannot silently share a window.
CREATE UNIQUE INDEX IF NOT EXISTS api_temp_access_active_ip_idx
    ON api_temp_access(public_ip) WHERE status = 'active';
SQL);
        $pdo->exec('PRAGMA user_version = ' . ATASOFT_API_SCHEMA_VERSION);
        $pdo->exec('COMMIT');
    } catch (Throwable $e) {
        $pdo->exec('ROLLBACK');
        throw $e;
    }
}

function atasoft_api_kv_get(string $key, ?string $default = null): ?string
{
    $hit = false;
    $cached = atasoft_api_cache_get('kv', $key, $hit);
    if ($hit) {
        if (is_array($cached) && !empty($cached['__missing'])) {
            return $default;
        }
        return is_string($cached) ? $cached : $default;
    }
    try {
        $stmt = atasoft_api_db()->prepare('SELECT v FROM api_config WHERE k = ?');
        $stmt->execute([$key]);
        $value = $stmt->fetchColumn();
        if (is_string($value)) {
            atasoft_api_cache_set('kv', $key, $value, (int) atasoft_api_config()['cache']['kv_seconds']);
            return $value;
        }
        // Missing keys are cached too: overload protection reads several
        // absent keys on every request. The set/delete paths replace this
        // sentinel immediately.
        atasoft_api_cache_set('kv', $key, ['__missing' => true], (int) atasoft_api_config()['cache']['kv_seconds']);
        return $default;
    } catch (Throwable $e) {
        return $default;
    }
}

function atasoft_api_kv_set(string $key, string $value): void
{
    $stmt = atasoft_api_db()->prepare(
        'INSERT INTO api_config (k, v, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at'
    );
    $stmt->execute([$key, $value, time()]);
    atasoft_api_cache_set('kv', $key, $value, (int) atasoft_api_config()['cache']['kv_seconds']);
}

function atasoft_api_kv_delete(string $key): void
{
    try {
        atasoft_api_db()->prepare('DELETE FROM api_config WHERE k = ?')->execute([$key]);
        atasoft_api_cache_set('kv', $key, ['__missing' => true], (int) atasoft_api_config()['cache']['kv_seconds']);
    } catch (Throwable $e) {
        // Best effort.
    }
}
