<?php
declare(strict_types=1);

/** Chat messages are kept for a rolling 24 hours. */
const ATASOFT_CHAT_RETENTION_SECONDS = 86400;

/**
 * ATASOFT ATC24 Radar - SQLite store for accounts, sessions and chat.
 *
 * Why SQLite: the site runs on ordinary PHP shared hosting and the operator
 * asked for a real database, not another JSON file. PDO's sqlite driver needs
 * no server process. The database file lives in storage/, which is denied over
 * HTTP by its own .htaccess and is git-ignored.
 *
 * Security rules enforced here:
 *   - every session token is stored ONLY as its SHA-256 digest, never raw;
 *   - IP addresses are stored only as a keyed hash (pseudonym);
 *   - every query is prepared; no value is interpolated into SQL;
 *   - chat bodies are stored as text and escaped at render time, never as HTML.
 */

function atasoft_auth_db_path(): string
{
    $override = getenv('ATASOFT_DB_PATH');
    if ($override !== false && $override !== '') {
        return $override;
    }
    return dirname(__DIR__, 2) . DIRECTORY_SEPARATOR . 'storage' . DIRECTORY_SEPARATOR . 'atc24radar.sqlite';
}

function atasoft_auth_db(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }

    $path = atasoft_auth_db_path();
    if ($path !== ':memory:') {
        $dir = dirname($path);
        if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
            throw new RuntimeException('The session store directory cannot be created.');
        }
        @chmod($dir, 0700);
    }

    if ($path !== ':memory:') {
        // Older builds opened this store with journal_mode=WAL. Removing the
        // pragma does not convert the file back: the header still says WAL,
        // so every later connection tries to read the -wal/-shm pair and, on
        // this host, can kill the PHP worker before an exception is logged.
        // Keep a copy, drop the sidecars once, then switch the header back to
        // a rollback journal below. The main file still holds every
        // checkpointed transaction; the sidecar copies stay next to it.
        $wal = $path . '-wal';
        $shm = $path . '-shm';
        $marker = $path . '.rollback-journal';
        if (!is_file($marker) && (is_file($wal) || is_file($shm))) {
            // Never drop a sidecar without a good copy of the main file and
            // of that sidecar: a failed backup means the request keeps the
            // old files and simply retries the conversion later.
            if (@copy($path, $path . '.pre-rollback.bak')) {
                foreach ([$wal, $shm] as $sidecar) {
                    if (is_file($sidecar) && @copy($sidecar, $sidecar . '.pre-rollback.bak')) {
                        @unlink($sidecar);
                    }
                }
            }
        }
    }

    $pdo = new PDO('sqlite:' . $path, null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_TIMEOUT => 5,
    ]);
    // Do not switch the journal mode and do not map the file into memory on
    // open. Both write to / map the database header, and on shared hosting the
    // storage often lives on network-backed storage where a WAL switch or a
    // 64 MB mmap kills the PHP worker outright: the browser receives the
    // host's 503 page, no PHP error is logged, and every later request that
    // reaches the session store fails the same way. The store is small, so the
    // rollback journal it already uses is fine; busy_timeout handles the rare
    // concurrent writer. Only per-connection settings are applied here.
    foreach ([
        'PRAGMA synchronous = NORMAL',
        'PRAGMA foreign_keys = ON',
        'PRAGMA busy_timeout = 5000',
        'PRAGMA temp_store = MEMORY',
        'PRAGMA cache_size = -16000',
    ] as $pragma) {
        try {
            $pdo->exec($pragma);
        } catch (Throwable $e) {
            // Tuning is optional; the connection is already usable.
        }
    }

    if ($path !== ':memory:') {
        try {
            $journal = strtolower((string) $pdo->query('PRAGMA journal_mode')->fetchColumn());
            if ($journal !== 'delete') {
                $pdo->exec('PRAGMA journal_mode = DELETE');
            }
            // Only mark the conversion after it succeeded, so a crashed
            // request retries the switch instead of leaving the store on WAL.
            @file_put_contents($path . '.rollback-journal', (string) time());
        } catch (Throwable $e) {
            // The next request retries; the connection itself is usable.
        }
    }

    atasoft_auth_db_migrate($pdo);
    if ($path !== ':memory:') {
        @chmod($path, 0600);
    }
    return $pdo;
}

function atasoft_auth_db_migrate(PDO $pdo): void
{
    $pdo->exec(<<<'SQL'
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    discord_id TEXT NOT NULL UNIQUE,
    username TEXT NOT NULL DEFAULT '',
    global_name TEXT,
    discriminator TEXT,
    avatar TEXT,
    avatar_url TEXT,
    avatar_decoration TEXT,
    email TEXT,
    email_verified INTEGER NOT NULL DEFAULT 0,
    email_confirmed_at INTEGER NOT NULL DEFAULT 0,
    email_otp_hash TEXT,
    email_otp_expires INTEGER NOT NULL DEFAULT 0,
    email_otp_sent_at INTEGER NOT NULL DEFAULT 0,
    email_otp_attempts INTEGER NOT NULL DEFAULT 0,
    mail_notifications INTEGER NOT NULL DEFAULT 1,
    discord_created_at TEXT,
    roblox_id TEXT,
    roblox_name TEXT,
    roblox_display_name TEXT,
    roblox_created TEXT,
    roblox_banned INTEGER NOT NULL DEFAULT 0,
    roblox_verified_at INTEGER,
    verification_state TEXT NOT NULL DEFAULT 'pending',
    verification_error TEXT,
    last_verify_at INTEGER NOT NULL DEFAULT 0,
    tos_version TEXT NOT NULL DEFAULT '',
    tos_accepted_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_login_at INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    token_hash TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    ip_hash TEXT,
    ua_hash TEXT,
    revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS oauth_states (
    state_hash TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    next_path TEXT NOT NULL DEFAULT '/',
    ip_hash TEXT
);

CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scope TEXT NOT NULL,
    group_key TEXT NOT NULL DEFAULT '',
    airport TEXT NOT NULL DEFAULT '',
    position TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL DEFAULT '',
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_global_idx ON chat_messages(scope, id);
CREATE INDEX IF NOT EXISTS chat_group_idx ON chat_messages(scope, group_key, id);
CREATE INDEX IF NOT EXISTS chat_created_idx ON chat_messages(created_at);

CREATE TABLE IF NOT EXISTS queue_watch (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    airport TEXT NOT NULL,
    position TEXT NOT NULL,
    field TEXT NOT NULL DEFAULT '',
    ahead INTEGER NOT NULL DEFAULT 0,
    joined_at INTEGER NOT NULL,
    notified_at INTEGER,
    status TEXT NOT NULL DEFAULT 'waiting',
    UNIQUE(user_id, airport, position)
);

CREATE TABLE IF NOT EXISTS mail_state (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    last_positions TEXT NOT NULL DEFAULT '[]',
    updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS mail_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    event_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    error TEXT,
    created_at INTEGER NOT NULL,
    sent_at INTEGER,
    UNIQUE(user_id, event_key)
);
CREATE INDEX IF NOT EXISTS mail_events_user_idx ON mail_events(user_id, created_at);

CREATE TABLE IF NOT EXISTS emergency_marks (
    callsign TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    squawk TEXT NOT NULL DEFAULT '7700',
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
    bucket TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    count INTEGER NOT NULL DEFAULT 0
);

-- ATASOFT v6.1.3: one row per account per release whose /update page has been
-- opened. The page itself marks the release read, so no button click or extra
-- request is needed; a newer release has a new key and redirects again.
CREATE TABLE IF NOT EXISTS update_reads (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    update_key TEXT NOT NULL,
    read_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, update_key)
);

-- ATASOFT v6.1.8: one row per signed-in account per callsign it is watching
-- right now. A heartbeat older than ATASOFT_WATCH_TTL_SECONDS is ignored, so a
-- closed tab stops counting without a cleanup job.
CREATE TABLE IF NOT EXISTS watch_presence (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    callsign TEXT NOT NULL,
    seen_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, callsign)
);
CREATE INDEX IF NOT EXISTS watch_seen_idx ON watch_presence(callsign, seen_at);

-- ATASOFT replay: one compact position sample per aircraft per second while a
-- radar client is open. The replay panel reads them back as scrubbable flights.
-- v7.0.4 keeps every sample permanently: a finished flight is never deleted.
CREATE TABLE IF NOT EXISTS flight_tracks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    callsign TEXT NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    altitude INTEGER NOT NULL DEFAULT 0,
    groundspeed INTEGER NOT NULL DEFAULT 0,
    heading INTEGER NOT NULL DEFAULT 0,
    aircraft TEXT NOT NULL DEFAULT '',
    player TEXT NOT NULL DEFAULT '',
    dep TEXT NOT NULL DEFAULT '',
    arr TEXT NOT NULL DEFAULT '',
    ground INTEGER NOT NULL DEFAULT 0,
    fpl INTEGER NOT NULL DEFAULT 0,
    fpl_callsign TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT '',
    wind TEXT NOT NULL DEFAULT '',
    emergency INTEGER NOT NULL DEFAULT 0,
    route TEXT NOT NULL DEFAULT '',
    rules TEXT NOT NULL DEFAULT '',
    level TEXT NOT NULL DEFAULT '',
    speed INTEGER NOT NULL DEFAULT 0,
    fpm INTEGER NOT NULL DEFAULT 0,
    ts INTEGER NOT NULL
);
-- (callsign, ts) and (ts, callsign) are created below, where older installs
-- can drop their duplicate indexes once. Do not recreate them here: a
-- CREATE IF NOT EXISTS would run on every request after the drop.

CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    event TEXT NOT NULL,
    user_id INTEGER,
    ip_hash TEXT,
    detail TEXT
);
CREATE INDEX IF NOT EXISTS audit_ts_idx ON audit_log(ts);
SQL);

    // ATASOFT v6.1.8: older installs already have a users table, and CREATE
    // TABLE IF NOT EXISTS cannot add a column. Add the consent receipt columns
    // in place; an existing signed-in account simply has no receipt yet and is
    // asked once on its next page load.
    $columns = [];
    foreach ($pdo->query('PRAGMA table_info(users)') ?: [] as $column) {
        if (is_array($column) && isset($column['name'])) {
            $columns[(string) $column['name']] = true;
        }
    }
    if (!isset($columns['tos_version'])) {
        $pdo->exec("ALTER TABLE users ADD COLUMN tos_version TEXT NOT NULL DEFAULT ''");
    }
    if (!isset($columns['tos_accepted_at'])) {
        $pdo->exec('ALTER TABLE users ADD COLUMN tos_accepted_at INTEGER NOT NULL DEFAULT 0');
    }

    // ATASOFT v7.0.6: email ownership is proven separately from Discord's own
    // email flag. Existing accounts start unconfirmed and are asked once, so a
    // Discord-verified address cannot be used for radar notifications without
    // entering the 6-digit code.
    foreach ([
        'email_confirmed_at' => 'INTEGER NOT NULL DEFAULT 0',
        'email_otp_hash' => 'TEXT',
        'email_otp_expires' => 'INTEGER NOT NULL DEFAULT 0',
        'email_otp_sent_at' => 'INTEGER NOT NULL DEFAULT 0',
        'email_otp_attempts' => 'INTEGER NOT NULL DEFAULT 0',
        'mail_notifications' => 'INTEGER NOT NULL DEFAULT 1',
    ] as $name => $definition) {
        if (!isset($columns[$name])) {
            $pdo->exec('ALTER TABLE users ADD COLUMN ' . $name . ' ' . $definition);
        }
    }

    // ATASOFT v6.1.9: replay samples now carry the pilot, the filed route and
    // whether the aircraft was on the ground, so replay can follow a flight
    // from takeoff to landing and the archive can be searched by pilot or
    // airport. Existing rows keep the empty defaults.
    $trackColumns = [];
    foreach ($pdo->query('PRAGMA table_info(flight_tracks)') ?: [] as $column) {
        if (is_array($column) && isset($column['name'])) {
            $trackColumns[(string) $column['name']] = true;
        }
    }
    foreach ([
        'player' => "TEXT NOT NULL DEFAULT ''",
        'dep' => "TEXT NOT NULL DEFAULT ''",
        'arr' => "TEXT NOT NULL DEFAULT ''",
        'ground' => 'INTEGER NOT NULL DEFAULT 0',
        'fpl' => 'INTEGER NOT NULL DEFAULT 0',
        'fpl_callsign' => "TEXT NOT NULL DEFAULT ''",
        'status' => "TEXT NOT NULL DEFAULT ''",
        'wind' => "TEXT NOT NULL DEFAULT ''",
        'emergency' => 'INTEGER NOT NULL DEFAULT 0',
        'route' => "TEXT NOT NULL DEFAULT ''",
        'rules' => "TEXT NOT NULL DEFAULT ''",
        'level' => "TEXT NOT NULL DEFAULT ''",
        'speed' => 'INTEGER NOT NULL DEFAULT 0',
        'fpm' => 'INTEGER NOT NULL DEFAULT 0',
    ] as $name => $definition) {
        if (!isset($trackColumns[$name])) {
            $pdo->exec('ALTER TABLE flight_tracks ADD COLUMN ' . $name . ' ' . $definition);
        }
    }

    // ATASOFT replay: a share link may name the filed callsign, so the lookup
    // that resolves it needs its own index. Purely additive; no rows change.
    try {
        $pdo->exec('CREATE INDEX IF NOT EXISTS flight_track_fpl_callsign_idx ON flight_tracks(fpl_callsign, ts)');
    } catch (Throwable $e) {
        // The archive still records and searches, just slower on that lookup.
    }

    // ATASOFT v7.0.5: the replay ghost layer asks for every aircraft recorded
    // at one second (WHERE ts = ? ORDER BY callsign). The old (ts) index found
    // the rows but still sorted them; (ts, callsign) is the exact order and
    // keeps the whole snapshot read index-only until the row values are read.
    try {
        $pdo->exec('CREATE INDEX IF NOT EXISTS flight_track_ts_callsign_idx ON flight_tracks(ts, callsign)');
        // (ts, callsign) is a strict superset of the old (ts) index: every
        // query that used (ts) can use it, with the snapshot order for free.
        // Dropping the duplicate removes one index write from every recorded
        // aircraft second. Keep it if the new index could not be created.
        $hasTsCallsign = $pdo->query("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'flight_track_ts_callsign_idx'")->fetchColumn();
        if ($hasTsCallsign !== false) {
            $pdo->exec('DROP INDEX IF EXISTS flight_track_ts_idx');
        }
    } catch (Throwable $e) {
        // The old ts index still answers the query.
    }

    // ATASOFT replay: the one-second recorder needs a unique point per
    // callsign per second, so two open tabs (or two controllers) cannot store
    // the same position twice. Older installs may already hold duplicates;
    // drop them once, then add the index. Failure is harmless - the archive
    // still records, it just cannot ignore a duplicate.
    try {
        $pdo->exec('CREATE UNIQUE INDEX IF NOT EXISTS flight_track_point_idx ON flight_tracks(callsign, ts)');
    } catch (Throwable $e) {
        try {
            $pdo->exec('DELETE FROM flight_tracks WHERE id NOT IN (
                SELECT MIN(id) FROM flight_tracks GROUP BY callsign, ts
            )');
            $pdo->exec('CREATE UNIQUE INDEX IF NOT EXISTS flight_track_point_idx ON flight_tracks(callsign, ts)');
        } catch (Throwable $ignored) {
            // The recorder must not depend on this index.
        }
    }
    // The unique index above covers (callsign, ts) already; the old duplicate
    // index only doubled the write cost of every recorded second. Drop it only
    // when the unique index really exists, so a failed migration never leaves
    // the archive with no callsign index at all.
    try {
        $hasPoint = $pdo->query("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'flight_track_point_idx'")->fetchColumn();
        if ($hasPoint !== false) {
            $pdo->exec('DROP INDEX IF EXISTS flight_track_callsign_idx');
        }
    } catch (Throwable $e) {
        // Leaving it in place is correct, just slower.
    }
}

/**
 * A diagnostic trail for sign-in, verification and chat actions. It never holds
 * a token or a secret, and a failure to write it must never break a request.
 */
function atasoft_auth_audit(string $event, ?int $userId = null, string $detail = ''): void
{
    try {
        $pdo = atasoft_auth_db();
        $stmt = $pdo->prepare('INSERT INTO audit_log (ts, event, user_id, ip_hash, detail) VALUES (?, ?, ?, ?, ?)');
        $stmt->execute([
            time(),
            substr($event, 0, 64),
            $userId,
            function_exists('atasoft_auth_ip_hash') ? atasoft_auth_ip_hash() : null,
            substr($detail, 0, 500),
        ]);
        if (random_int(1, 100) === 1) {
            $pdo->prepare('DELETE FROM audit_log WHERE ts < ?')->execute([time() - 30 * 86400]);
        }
    } catch (Throwable $e) {
        // Audit is best effort; authentication must not depend on it.
    }
}

/**
 * Remove chat rows outside the 24 h window. Called on a successful message
 * post (and from the login-time housekeeping) so the table does not grow
 * without bound. Reads are filtered independently, so a stale row can never
 * appear in the API during the gap before the next prune.
 */
function atasoft_auth_prune_chat(): void
{
    try {
        $pdo = atasoft_auth_db();
        $pdo->prepare('DELETE FROM chat_messages WHERE created_at < ?')
            ->execute([time() - ATASOFT_CHAT_RETENTION_SECONDS]);
    } catch (Throwable $e) {
        // Housekeeping is opportunistic.
    }
}

function atasoft_auth_prune(): void
{
    try {
        $pdo = atasoft_auth_db();
        $now = time();
        $pdo->prepare('DELETE FROM sessions WHERE expires_at < ?')->execute([$now - 86400]);
        $pdo->prepare('DELETE FROM oauth_states WHERE expires_at < ?')->execute([$now - 3600]);
        $pdo->prepare('DELETE FROM chat_messages WHERE created_at < ?')->execute([$now - ATASOFT_CHAT_RETENTION_SECONDS]);
        $pdo->prepare('DELETE FROM emergency_marks WHERE expires_at < ?')->execute([$now - 3600]);
        $pdo->prepare('DELETE FROM rate_limits WHERE window_start < ?')->execute([$now - 86400]);
    } catch (Throwable $e) {
        // Housekeeping is opportunistic.
    }
}
