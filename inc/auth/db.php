<?php
declare(strict_types=1);

/** Chat messages are kept for a rolling 24 hours. */
const ATASOFT_CHAT_RETENTION_SECONDS = 86400;

/** Accounts with no sign-in for this long and no live session are erased. */
const ATASOFT_ACCOUNT_RETENTION_SECONDS = 15 * 86400;

/**
 * Bump this when the schema below changes. The signature deliberately does not
 * include ATASOFT_VERSION: a CLI tool that never loads version.php must write
 * the same marker as a web request, or the two flip it back and forth and the
 * full DDL block runs again on every request. After the first request the
 * marker makes the migration a one-time cost.
 */
const ATASOFT_AUTH_SCHEMA_VERSION = 1;

/** A session may never outlive 15 days, including rows issued before 8.7.1. */
const ATASOFT_SESSION_MAX_SECONDS = 15 * 86400;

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
        // ATASOFT v7.0.7: never trust a schema object a previous compromise
        // could have planted (SQLite 3.31+), and let the engine verify cell
        // boundaries as it reads so a damaged page is an error, not data.
        'PRAGMA trusted_schema = OFF',
        'PRAGMA cell_size_check = ON',
        // A runaway journal cannot grow past 8 MB before its next checkpoint.
        'PRAGMA journal_size_limit = 8388608',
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
    atasoft_auth_session_clamp_tick($pdo);
    if ($path !== ':memory:') {
        @chmod($path, 0600);
        // Once a day: prove the file still passes SQLite's own check and keep
        // a rotating copy of it. Throttled and best effort, so a slow disk can
        // never turn a normal request into a failure.
        atasoft_auth_db_health_tick($pdo);
        // Erasure is a promise, not a VACUUM optimisation: the retention tick
        // must still run when ATASOFT_DB_MAINTENANCE=0 disables the health job.
        atasoft_auth_db_retention_tick($pdo);
    }
    return $pdo;
}

/** A full integrity walk; quick_check skips the slow index comparison. */
function atasoft_auth_db_quick_check(PDO $pdo): array
{
    try {
        $rows = $pdo->query('PRAGMA quick_check(1)')->fetchAll(PDO::FETCH_COLUMN);
        $result = strtolower(trim(implode(' ', array_map('strval', $rows ?: []))));
        return ['ok' => $result === 'ok', 'result' => $result !== '' ? $result : 'no answer', 'at' => time()];
    } catch (Throwable $e) {
        return ['ok' => false, 'result' => $e->getMessage(), 'at' => time()];
    }
}

/**
 * Online, consistent copy of the store (VACUUM INTO), keeping the newest few.
 * The copies live in storage/backups/, which is denied over HTTP by
 * storage/.htaccess, and are readable only by the account the site runs as.
 *
 * @return array{ok:bool,path:string,error:string}
 */
function atasoft_auth_db_backup(PDO $pdo, int $keep = 3): array
{
    $path = atasoft_auth_db_path();
    if ($path === ':memory:') {
        return ['ok' => false, 'path' => '', 'error' => 'The in-memory store cannot be backed up.'];
    }
    $dir = dirname($path) . DIRECTORY_SEPARATOR . 'backups';
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
        return ['ok' => false, 'path' => '', 'error' => 'The backup directory cannot be created.'];
    }
    $target = $dir . DIRECTORY_SEPARATOR . 'atc24radar-' . gmdate('Ymd-His') . '-' . bin2hex(random_bytes(3)) . '.sqlite';
    try {
        $pdo->exec("VACUUM INTO '" . str_replace("'", "''", $target) . "'");
    } catch (Throwable $e) {
        @unlink($target);
        return ['ok' => false, 'path' => '', 'error' => $e->getMessage()];
    }
    @chmod($target, 0600);
    $copies = glob($dir . DIRECTORY_SEPARATOR . 'atc24radar-*.sqlite') ?: [];
    rsort($copies);
    foreach (array_slice($copies, max(1, $keep)) as $old) {
        @unlink($old);
    }
    return ['ok' => true, 'path' => $target, 'error' => ''];
}

/**
 * Runs at most once every 24 hours, from the first connection of the day.
 * ATASOFT_DB_MAINTENANCE=0 turns it off, which verification runs and hosts
 * that dislike VACUUM can use.
 */
function atasoft_auth_db_health_tick(PDO $pdo): void
{
    if (getenv('ATASOFT_DB_MAINTENANCE') === '0') {
        return;
    }
    $path = atasoft_auth_db_path();
    if ($path === ':memory:') {
        return;
    }
    $marker = $path . '.health';
    $last = is_file($marker) ? (int) @file_get_contents($marker) : 0;
    if ($last > 0 && time() - $last < 86400) {
        return;
    }
    // Claim the slot first: concurrent requests must not all run the check.
    @file_put_contents($marker, (string) time(), LOCK_EX);
    $check = atasoft_auth_db_quick_check($pdo);
    if (!$check['ok']) {
        error_log('ATASOFT: SQLite quick_check reported a problem: ' . $check['result']);
        return;
    }
    $size = @filesize($path);
    if ($size !== false && $size > 128 * 1024 * 1024) {
        return;
    }
    $backup = atasoft_auth_db_backup($pdo);
    if (!$backup['ok']) {
        error_log('ATASOFT: SQLite backup failed: ' . $backup['error']);
    }
}

/**
 * Every users column the login path writes, with the definition used when an
 * older store is missing it. The migration and the OAuth diagnostic both read
 * this list, so a column added here cannot be forgotten by either one.
 *
 * @return array<string,string>
 */
function atasoft_auth_user_column_definitions(): array
{
    return [
        'username' => "TEXT NOT NULL DEFAULT ''",
        'global_name' => 'TEXT',
        'discriminator' => 'TEXT',
        'avatar' => 'TEXT',
        'avatar_url' => 'TEXT',
        'avatar_decoration' => 'TEXT',
        'email' => 'TEXT',
        'email_verified' => 'INTEGER NOT NULL DEFAULT 0',
        // Email ownership is proven separately from Discord's own flag:
        // existing accounts start unconfirmed and are asked once.
        'email_confirmed_at' => 'INTEGER NOT NULL DEFAULT 0',
        'email_otp_hash' => 'TEXT',
        'email_otp_expires' => 'INTEGER NOT NULL DEFAULT 0',
        'email_otp_sent_at' => 'INTEGER NOT NULL DEFAULT 0',
        'email_otp_attempts' => 'INTEGER NOT NULL DEFAULT 0',
        'mail_notifications' => 'INTEGER NOT NULL DEFAULT 0',
        'discord_created_at' => 'TEXT',
        'roblox_id' => 'TEXT',
        'roblox_name' => 'TEXT',
        'roblox_display_name' => 'TEXT',
        'roblox_created' => 'TEXT',
        'roblox_banned' => 'INTEGER NOT NULL DEFAULT 0',
        'roblox_verified_at' => 'INTEGER',
        'verification_state' => "TEXT NOT NULL DEFAULT 'pending'",
        'verification_error' => 'TEXT',
        'last_verify_at' => 'INTEGER NOT NULL DEFAULT 0',
        'tos_version' => "TEXT NOT NULL DEFAULT ''",
        'tos_accepted_at' => 'INTEGER NOT NULL DEFAULT 0',
        'created_at' => 'INTEGER NOT NULL DEFAULT 0',
        'updated_at' => 'INTEGER NOT NULL DEFAULT 0',
        'last_login_at' => 'INTEGER',
    ];
}

function atasoft_auth_db_migrate(PDO $pdo): void
{
    // The DDL block below is large (tables, indexes and column checks). It used
    // to run on EVERY request that opened the store - every radar poll, every
    // API call - even though the schema had not changed. A marker keyed by the
    // release and this schema version makes it a one-time deploy cost.
    $marker = '';
    $signature = 'schema:' . ATASOFT_AUTH_SCHEMA_VERSION;
    $dbSchema = (int) $pdo->query('PRAGMA schema_version')->fetchColumn();
    $path = atasoft_auth_db_path();
    if ($path !== ':memory:') {
        $marker = $path . '.schema';
        clearstatcache(true, $marker);
        $cached = is_file($marker) ? json_decode((string) @file_get_contents($marker), true) : null;
        if (is_array($cached)
            && (string) ($cached['signature'] ?? '') === $signature
            && (int) ($cached['db_schema'] ?? -1) === $dbSchema) {
            return;
        }
    }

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
    mail_notifications INTEGER NOT NULL DEFAULT 0,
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

    // Older installs already have a users table, and CREATE TABLE IF NOT
    // EXISTS cannot add a column. Every column the login path writes must be
    // added in place, not only the last release's additions: a table created
    // before v8.4.3 has no avatar_decoration or discord_created_at, and
    // Discord sign-in then fails with "The account could not be saved."
    // because the INSERT names a column the store does not have.
    $addMissing = static function (string $table, array $definitions) use ($pdo): void {
        $existing = [];
        foreach ($pdo->query('PRAGMA table_info(' . $table . ')') ?: [] as $column) {
            if (is_array($column) && isset($column['name'])) {
                $existing[(string) $column['name']] = true;
            }
        }
        foreach ($definitions as $name => $definition) {
            if (!isset($existing[$name])) {
                $pdo->exec('ALTER TABLE ' . $table . ' ADD COLUMN ' . $name . ' ' . $definition);
            }
        }
    };

    $addMissing('users', atasoft_auth_user_column_definitions());

    // The session table grew the CSRF token, the device hashes and revocation
    // after the first release. A store without them cannot create a session
    // either, so add them the same way.
    $addMissing('sessions', [
        'csrf' => "TEXT NOT NULL DEFAULT ''",
        'created_at' => 'INTEGER NOT NULL DEFAULT 0',
        'expires_at' => 'INTEGER NOT NULL DEFAULT 0',
        'last_seen_at' => 'INTEGER NOT NULL DEFAULT 0',
        'ip_hash' => 'TEXT',
        'ua_hash' => 'TEXT',
        'revoked_at' => 'INTEGER',
    ]);

    $addMissing('oauth_states', [
        'next_path' => "TEXT NOT NULL DEFAULT '/'",
        'ip_hash' => 'TEXT',
    ]);

    // ON CONFLICT(discord_id) needs a UNIQUE key on that column. Very old
    // stores may have been created without one; add it when the rows are
    // unique, and leave the store untouched (with a log line) when they are
    // not, because deleting accounts to satisfy a migration is not safe.
    try {
        $hasDiscordKey = false;
        foreach ($pdo->query('PRAGMA index_list(users)') ?: [] as $index) {
            if (!is_array($index) || (int) ($index['unique'] ?? 0) !== 1) {
                continue;
            }
            $indexName = str_replace('"', '""', (string) ($index['name'] ?? ''));
            $indexColumns = [];
            foreach ($pdo->query('PRAGMA index_info("' . $indexName . '")') ?: [] as $info) {
                if (is_array($info) && isset($info['name'])) {
                    $indexColumns[] = (string) $info['name'];
                }
            }
            if (in_array('discord_id', $indexColumns, true)) {
                $hasDiscordKey = true;
                break;
            }
        }
        if (!$hasDiscordKey) {
            $pdo->exec('CREATE UNIQUE INDEX IF NOT EXISTS users_discord_id_key ON users(discord_id)');
        }
    } catch (Throwable $e) {
        error_log('ATASOFT: the account store has no unique Discord key: ' . $e->getMessage());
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

    // A swallowed index-creation failure used to be invisible forever after
    // the marker was written. Name the critical replay indexes in the log so
    // the operator can rebuild them instead of discovering a slow archive.
    foreach (['flight_track_ts_callsign_idx', 'flight_track_point_idx'] as $requiredIndex) {
        try {
            $indexStmt = $pdo->prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?");
            $indexStmt->execute([$requiredIndex]);
            if ($indexStmt->fetchColumn() === false) {
                error_log('ATASOFT: replay index is missing: ' . $requiredIndex);
            }
        } catch (Throwable $e) {
            // The store is still usable; the report tool shows the query plan.
        }
    }

    if ($marker !== '') {
        $finalSchema = (int) $pdo->query('PRAGMA schema_version')->fetchColumn();
        @file_put_contents($marker, json_encode([
            'signature' => $signature,
            'db_schema' => $finalSchema,
            'at' => time(),
        ]), LOCK_EX);
        @chmod($marker, 0600);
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
    // A still-valid session always keeps its account; only accounts whose
    // last session has expired and whose last sign-in is older than the
    // retention window are erased.
    atasoft_auth_purge_inactive_accounts();
}

/**
 * Deletes one account and everything linked to it: Discord profile, email,
 * Roblox link, sessions, chat, queues, mail state, consent receipt, watch
 * presence, update receipts, desktop pairings, API applications and the audit
 * rows that still point at the account. Replay samples that carry the linked
 * Roblox pilot name are removed too. Used by the account page and by the
 * automatic 15-day retention purge.
 */
function atasoft_auth_erase_account(int $userId): bool
{
    if ($userId <= 0) {
        return false;
    }
    try {
        $pdo = atasoft_auth_db();
        $robloxName = '';
        try {
            $stmt = $pdo->prepare('SELECT roblox_name FROM users WHERE id = ?');
            $stmt->execute([$userId]);
            $robloxName = (string) ($stmt->fetchColumn() ?: '');
        } catch (Throwable $e) {
            // The delete below still removes the account.
        }

        // audit_log and api_audit are deliberately FK-free security trails.
        // Unlink and blank them rather than keeping a profile of the account.
        foreach ([
            'UPDATE audit_log SET user_id = NULL, detail = \'\' WHERE user_id = ?',
            'DELETE FROM api_audit WHERE user_id = ?',
            'DELETE FROM desktop_auth WHERE user_id = ?',
        ] as $sql) {
            try {
                $pdo->prepare($sql)->execute([$userId]);
            } catch (Throwable $e) {
                // The table may not exist on an older install yet.
            }
        }

        if ($robloxName !== '') {
            try {
                $pdo->prepare('DELETE FROM flight_tracks WHERE player = ? COLLATE NOCASE')
                    ->execute([$robloxName]);
            } catch (Throwable $e) {
                // Replay cleanup must not block the account deletion.
            }
        }

        // users cascades to sessions, oauth states, chat, queues, mail,
        // emergency marks, update receipts, watch presence and API apps.
        $pdo->prepare('DELETE FROM users WHERE id = ?')->execute([$userId]);
        return true;
    } catch (Throwable $e) {
        error_log('ATASOFT: account erasure failed: ' . $e->getMessage());
        return false;
    }
}

/**
 * Erases accounts whose session has expired and whose last sign-in is older
 * than the 15-day window. A still-valid session always keeps the account, even
 * if the sign-in time is old. Limited per run so a shared host never spends a
 * request rewriting thousands of rows.
 */
function atasoft_auth_purge_inactive_accounts(): int
{
    try {
        $pdo = atasoft_auth_db();
        $now = time();
        $cutoff = $now - ATASOFT_ACCOUNT_RETENTION_SECONDS;
        $stmt = $pdo->prepare('SELECT u.id FROM users u
            WHERE COALESCE(NULLIF(u.last_login_at, 0), u.created_at) < ?
              AND NOT EXISTS (
                  SELECT 1 FROM sessions s
                  WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > ?
              )
            ORDER BY u.id LIMIT 25');
        // PDO binds values as TEXT. The left side is a COALESCE expression,
        // and an expression has no affinity, so SQLite compared an INTEGER
        // value with a TEXT parameter by storage class: every integer sorts
        // below every string, the comparison was always true, and the purge
        // erased every account without a live session. Bind real integers.
        $stmt->bindValue(1, $cutoff, PDO::PARAM_INT);
        $stmt->bindValue(2, $now, PDO::PARAM_INT);
        $stmt->execute();
        $erased = 0;
        foreach ((array) $stmt->fetchAll(PDO::FETCH_COLUMN) as $id) {
            if (atasoft_auth_erase_account((int) $id)) {
                $erased++;
            }
        }
        return $erased;
    } catch (Throwable $e) {
        return 0;
    }
}

function atasoft_auth_db_retention_tick(PDO $pdo): void
{
    // Unlike the health/VACUUM tick, erasure is a promise to members and must
    // not be disabled by ATASOFT_DB_MAINTENANCE=0 on hosts that dislike VACUUM.
    $path = atasoft_auth_db_path();
    if ($path === ':memory:') {
        return;
    }
    $marker = $path . '.retention';
    $last = is_file($marker) ? (int) @file_get_contents($marker) : 0;
    if ($last > 0 && time() - $last < 3600) {
        return;
    }
    @file_put_contents($marker, (string) time(), LOCK_EX);
    atasoft_auth_prune();
}

/**
 * One-time upgrade from the old 30-day session policy. New sessions already
 * use session_days (15), but rows issued before 8.7.1 could stay valid for a
 * month and delay the automatic account erasure. Clamp them once.
 */
function atasoft_auth_session_clamp_tick(PDO $pdo): void
{
    $path = atasoft_auth_db_path();
    if ($path === ':memory:') {
        return;
    }
    $marker = $path . '.session-clamp';
    if (is_file($marker)) {
        return;
    }
    try {
        $max = ATASOFT_SESSION_MAX_SECONDS;
        $pdo->prepare('UPDATE sessions SET expires_at = created_at + ? WHERE expires_at > created_at + ?')
            ->execute([$max, $max]);
        @file_put_contents($marker, (string) time(), LOCK_EX);
    } catch (Throwable $e) {
        // The next connection retries; the old row still has its own expiry.
    }
}
