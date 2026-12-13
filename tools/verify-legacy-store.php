<?php
declare(strict_types=1);

/**
 * ATASOFT v8.7.6.1 - a store created by an older release must still sign in.
 *
 * The live site keeps its SQLite file across uploads. The users table was
 * created before avatar_decoration, discord_created_at and the verification
 * columns existed, and CREATE TABLE IF NOT EXISTS never adds a column. The
 * callback then failed with "The account could not be saved." This check
 * builds that old shape, runs the real login functions against it and proves
 * the migration repairs the store without losing a row.
 */

$failures = 0;
function check(string $label, bool $ok, string $detail = ''): void
{
    global $failures;
    if ($ok) {
        echo 'PASS - ' . $label . PHP_EOL;
        return;
    }
    $failures++;
    echo 'FAIL - ' . $label . ($detail !== '' ? ' (' . $detail . ')' : '') . PHP_EOL;
}

$db = sys_get_temp_dir() . '/atc24-legacy-' . bin2hex(random_bytes(6)) . '.sqlite';
putenv('ATASOFT_DB_PATH=' . $db);
putenv('ATASOFT_ENV=test');
putenv('ATASOFT_DB_MAINTENANCE=0');
require __DIR__ . '/../inc/auth/bootstrap.php';

$raw = new PDO('sqlite:' . $db);
$raw->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
// The shape a pre-v8.4.3 install has: no avatar_decoration, no
// discord_created_at, no verification state, no CSRF or device hashes.
$raw->exec("CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    discord_id TEXT NOT NULL,
    username TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_login_at INTEGER
)");
$raw->exec("CREATE TABLE sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    token_hash TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
)");
$raw->exec('CREATE TABLE oauth_states (state_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)');

$now = time();
$raw->exec("INSERT INTO users (discord_id, username, created_at, updated_at, last_login_at) VALUES ('111111111111111111', 'old-user', " . $now . ', ' . $now . ', ' . $now . ')');

// The vacancy/backup tick is not the subject here; the retention tick must
// run, because the account purge lives there.
file_put_contents($db . '.health', (string) $now);

try {
    $user = atasoft_auth_discord_upsert([
        'id' => '123456789012345678',
        'username' => 'tester',
        'global_name' => 'Tester',
        'discriminator' => '0',
        'avatar' => '',
        'email' => 'tester@example.com',
        'verified' => true,
    ]);
    check('an old users table accepts a new Discord account', (int) ($user['id'] ?? 0) > 0);
    check('the OAuth profile is stored', ($user['discord_id'] ?? '') === '123456789012345678');

    $count = (int) $raw->query('SELECT COUNT(*) FROM users')->fetchColumn();
    check('the retention tick keeps a recently active account', $count === 2, 'count=' . $count);
    check('the old account row is still present', (int) $raw->query("SELECT COUNT(*) FROM users WHERE discord_id = '111111111111111111'")->fetchColumn() === 1);

    $columns = $raw->query('PRAGMA table_info(users)')->fetchAll(PDO::FETCH_COLUMN, 1);
    $expected = array_merge(['id', 'discord_id'], array_keys(atasoft_auth_user_column_definitions()));
    $missing = array_values(array_diff($expected, $columns));
    check('users has every column the login path writes', $missing === [], implode(',', $missing));

    $hasDiscordKey = false;
    foreach ($raw->query('PRAGMA index_list(users)')->fetchAll(PDO::FETCH_ASSOC) as $index) {
        if ((int) ($index['unique'] ?? 0) !== 1) {
            continue;
        }
        foreach ($raw->query('PRAGMA index_info("' . str_replace('"', '""', (string) $index['name']) . '")')->fetchAll(PDO::FETCH_ASSOC) as $info) {
            if (($info['name'] ?? '') === 'discord_id') {
                $hasDiscordKey = true;
            }
        }
    }
    check('the store has a unique Discord key', $hasDiscordKey);

    $session = atasoft_auth_session_create((int) $user['id']);
    $sessionRow = $raw->query('SELECT csrf, last_seen_at, ip_hash, ua_hash FROM sessions ORDER BY id DESC LIMIT 1')->fetch(PDO::FETCH_ASSOC);
    check('the old sessions table accepts a new session', is_array($sessionRow) && strlen($session['token']) === 64);
    check('the session carries a CSRF token', is_array($sessionRow) && strlen((string) $sessionRow['csrf']) === 64);
    check('the session records its device hashes', is_array($sessionRow) && $sessionRow['ua_hash'] !== null);

    // A second request opens the same store again: the migration must be a
    // no-op, not a duplicate-column error.
    atasoft_auth_db();
    $again = atasoft_auth_discord_upsert([
        'id' => '123456789012345678',
        'username' => 'tester-renamed',
        'global_name' => 'Tester',
        'discriminator' => '0',
        'avatar' => '',
        'email' => 'tester@example.com',
        'verified' => true,
    ]);
    check('a repeated migration keeps the same account', (int) $again['id'] === (int) $user['id']);
    check('the later profile update is stored', ($again['username'] ?? '') === 'tester-renamed');
} catch (Throwable $e) {
    check('the login path runs on an old store', false, get_class($e) . ': ' . $e->getMessage());
}

foreach (glob($db . '*') ?: [] as $leftover) {
    @unlink($leftover);
}
echo $failures === 0 ? 'PASS - legacy store checks' . PHP_EOL : 'FAIL - ' . $failures . ' legacy store check(s)' . PHP_EOL;
exit($failures === 0 ? 0 : 1);
