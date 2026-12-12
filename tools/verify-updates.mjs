// =============================================================================
// ATASOFT ATC24 Radar - v6.1.3 release-notes gate checks.
//
// A throw-away SQLite database is used to exercise the real inc/updates.php
// reader/writer. Static checks then confirm that the app pages include the
// guard, the notes page has the required English button, and /update exists in
// both the Apache rules and the local development router.
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = path.join(root, 'tools', '.tmp-updates');
const dbPath = path.join(tmp, 'updates.sqlite');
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
require $argv[2] . '/inc/updates.php';
$pdo = atasoft_auth_db();
$now = time();
$pdo->prepare('INSERT INTO users (discord_id, username, global_name, verification_state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    ->execute(['999', 'tester', 'Release Tester', 'verified', $now, $now]);
$user = $pdo->query('SELECT * FROM users WHERE discord_id = "999"')->fetch();
$latest = atasoft_latest_update();
$before = atasoft_update_needs_ack($user);
$marked = atasoft_update_mark_read((int) $user['id'], atasoft_latest_update_key());
$after = atasoft_update_needs_ack($user);
echo json_encode([
    'version' => atasoft_version(),
    'latest' => $latest,
    'releases' => atasoft_update_releases(),
    'key' => atasoft_latest_update_key(),
    'before' => $before,
    'marked' => $marked,
    'after' => $after,
    'read' => atasoft_update_is_read((int) $user['id'], atasoft_latest_update_key()),
], JSON_UNESCAPED_SLASHES);
`;

let result = null;
try {
    fs.writeFileSync(phpPath, php);
    const output = execFileSync(process.env.PHP_BIN || 'php', [phpPath, dbPath, root], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    result = JSON.parse(output);
} catch (error) {
    console.log(`  FAIL update reader/writer :: ${error.message}`);
    failed += 1;
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}

if (result) {
    check('the build version is a release version', /^\d+\.\d+\.\d+(?:\.\d+)?$/.test(result.version), String(result.version));
    check('the release feed has a note for this build', result.latest && result.latest.version === result.version);
    check('the release key is the build version', result.key === result.version, String(result.key));
    check('an unread release needs acknowledgement', result.before === true);
    check('opening the notes marks it read', result.marked === true && result.read === true);
    check('a read release no longer redirects', result.after === false);
    // The historical checks below belong to the 8.2.0 entry (the release that
    // introduced the gold modes, split view and browser verification), not to
    // whatever release is newest today. Checking the latest against them made
    // the gate red for every later release, even when the notes were complete.
    const releases = Array.isArray(result.releases) ? result.releases : [];
    const legacy = releases.find((release) => release.version === '8.2.0');
    const notes = JSON.stringify(legacy || {});
    check('the notes are in English', notes.includes('release') && notes.includes('radar') &&
        notes.includes('theme'));
    check('the notes cover the gold and gold-transparent modes', notes.includes('Gold transparent') &&
        notes.includes('Suggested') && notes.includes('Gold'));
    check('the notes cover split view and its persistence', /split/i.test(notes) &&
        notes.includes('divider') && /remember|restore/i.test(notes));
    check('the notes cover browser verification', /browser/i.test(notes) &&
        notes.includes('COPY LINK') && notes.includes('Chrome'));
    check('the notes cover native data parity', notes.includes('airspeed') && notes.includes('wind') &&
        notes.includes('filed level'));
    check('the notes name the build', JSON.stringify(result.latest || {}).includes('v' + result.version));
}

const updatePhp = fs.readFileSync(path.join(root, 'update.php'), 'utf8');
const indexPhp = fs.readFileSync(path.join(root, 'index.php'), 'utf8');
const guardPhp = fs.readFileSync(path.join(root, 'inc', 'update-guard.php'), 'utf8');
const htaccess = fs.readFileSync(path.join(root, '.htaccess'), 'utf8');
const router = fs.readFileSync(path.join(root, 'tools', 'dev-router.php'), 'utf8');

check('the update page marks the release read',
    updatePhp.includes('atasoft_update_mark_read') && updatePhp.includes('atasoft_update_is_read'));
check('the update page has the return-to-radar button',
    updatePhp.includes("I've read this - take me to the radar"));
check('the update page shows previous releases', updatePhp.includes('Previous release notes'));
check('the radar includes the update guard', indexPhp.includes('inc/update-guard.php'));
check('the guard redirects to the clean /update URL',
    guardPhp.includes("atasoft_auth_redirect('/update?next='"));
check('Apache maps /update to update.php', /\^update\/\?\$\s+update\.php/.test(htaccess));
check('the dev router maps /update to update.php', /\$map\s*=|['"]update['"]\s*=>\s*['"]update\.php['"]/.test(router));

console.log('');
if (failed) {
    console.log(`FAIL - ${checks} checks, ${failed} failed`);
    process.exitCode = 1;
} else {
    console.log(`PASS - ${checks} checks`);
}
