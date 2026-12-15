// =============================================================================
// ATASOFT ATC24 Radar - admin session overview test.
//
// A throw-away SQLite database is populated with active, idle, expired and
// revoked sessions. The real inc/admin-sessions.php reader is then called, so
// the test exercises the shipped SQL and live-window rule rather than a copy.
// No production database and no Discord account are touched.
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = path.join(root, 'tools', '.tmp-admin-sessions');
const dbPath = path.join(tmp, 'admin.sqlite');
const phpPath = path.join(tmp, 'check.php');
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(tmp, { recursive: true });

let checks = 0;
let failed = 0;
function check(name, condition, detail = '') {
    checks += 1;
    if (condition) {
        console.log(`  ok   ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL ${name}${detail ? ` :: ${detail}` : ''}`);
    }
}

const php = `<?php
putenv('ATASOFT_DB_PATH=' . $argv[1]);
require $argv[2] . '/inc/auth/bootstrap.php';
require $argv[2] . '/inc/admin-sessions.php';
$pdo = atasoft_auth_db();
$now = time();
$users = [
    ['111', 'alpha', 'Alpha Pilot', 'https://cdn.discordapp.com/avatars/111/a.png', 'AlphaBlox', 'Alpha Blox', 'verified'],
    ['222', 'bravo', 'Bravo Pilot', '', '', '', 'verified'],
    ['333', 'charlie', 'Charlie Expired', '', '', '', 'verified'],
    ['444', 'delta', 'Delta Revoked', '', '', '', 'verified'],
];
$insertUser = $pdo->prepare('INSERT INTO users
    (discord_id, username, global_name, avatar_url, roblox_name, roblox_display_name,
     verification_state, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
foreach ($users as $i => $user) {
    $insertUser->execute([$user[0], $user[1], $user[2], $user[3], $user[4], $user[5], $user[6], $now, $now]);
}
$ids = array_map(static fn($row) => (int) $row['id'], $pdo->query('SELECT id FROM users ORDER BY id')->fetchAll());
$insertSession = $pdo->prepare('INSERT INTO sessions
    (token_hash, user_id, csrf, created_at, expires_at, last_seen_at, ip_hash, ua_hash, revoked_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
// Two active devices for Alpha, one live (within the two-minute window).
$insertSession->execute(['t1', $ids[0], 'c1', $now - 900, $now + 3600, $now - 30, 'i1', 'u1', null]);
$insertSession->execute(['t2', $ids[0], 'c2', $now - 300, $now + 3600, $now - 45, 'i2', 'u2', null]);
// Bravo is signed in but idle.
$insertSession->execute(['t3', $ids[1], 'c3', $now - 900, $now + 3600, $now - 600, 'i3', 'u3', null]);
// Charlie's session is expired, so it must not be listed.
$insertSession->execute(['t4', $ids[2], 'c4', $now - 900, $now - 5, $now - 10, 'i4', 'u4', null]);
// Delta's session is revoked, so it must not be listed either.
$insertSession->execute(['t5', $ids[3], 'c5', $now - 900, $now + 3600, $now - 10, 'i5', 'u5', $now - 5]);
echo json_encode(atasoft_admin_session_overview(), JSON_UNESCAPED_SLASHES);
`;

let overview = null;
try {
    fs.writeFileSync(phpPath, php);
    const output = execFileSync(process.env.PHP_BIN || 'php', [phpPath, dbPath, root], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    overview = JSON.parse(output);
} catch (error) {
    console.log(`  FAIL PHP overview reader :: ${error.message}`);
    failed += 1;
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}

if (overview) {
    check('the overview reports the account total', overview.total_users === 4, String(overview.total_users));
    check('expired and revoked sessions are excluded from the active count',
        overview.active_sessions === 3, String(overview.active_sessions));
    check('one row per person is returned', overview.users.length === 2, String(overview.users.length));
    check('only a request inside the two-minute window is LIVE', overview.live_users === 1, String(overview.live_users));
    const alpha = overview.users.find((user) => user.discord_id === '111');
    const bravo = overview.users.find((user) => user.discord_id === '222');
    check('Discord global name is the display name', alpha && alpha.display_name === 'Alpha Pilot');
    check('Discord avatar URL reaches the admin view', alpha && alpha.avatar_url.includes('cdn.discordapp.com'));
    check('Roblox name is included', alpha && alpha.roblox_name === 'AlphaBlox');
    check('multiple devices collapse into one row', alpha && alpha.session_count === 2, alpha && String(alpha.session_count));
    check('the live flag is true for Alpha', alpha && alpha.live === true);
    check('the idle user is not marked live', bravo && bravo.live === false);
    check('no session token or CSRF value is returned',
        !JSON.stringify(overview).includes('token_hash') && !JSON.stringify(overview).includes('csrf'));
}

const versionPhp = fs.readFileSync(path.join(root, 'inc', 'version.php'), 'utf8');
const indexPhp = fs.readFileSync(path.join(root, 'index.php'), 'utf8');
const adminPhp = fs.readFileSync(path.join(root, 'admin.php'), 'utf8');
const styleCss = fs.readFileSync(path.join(root, 'public', 'style.css'), 'utf8');
const commonHeader = fs.readFileSync(path.join(root, 'desktop', 'src', 'common.h'), 'utf8');
const webVersion = /define\('ATASOFT_VERSION',\s*'([^']+)'\)/.exec(versionPhp)?.[1];
const appVersion = /APP_VERSION_A = "([^"]+)"/.exec(commonHeader)?.[1];
check('the web and Windows versions match', !!webVersion && webVersion === appVersion,
    `${webVersion} != ${appVersion}`);
check('the radar renders the build badge above the source link',
    indexPhp.includes('id="build-version"') && indexPhp.includes('atasoft_version()'));
check('the build badge has its bottom-right styling', styleCss.includes('#build-version'));
check('the admin page renders the Discord session section',
    adminPhp.includes('Discord sessions') && adminPhp.includes('atasoft_admin_session_overview'));

console.log('');
if (failed) {
    console.log(`FAIL - ${checks} checks, ${failed} failed`);
    process.exitCode = 1;
} else {
    console.log(`PASS - ${checks} checks`);
}
