// =============================================================================
// ATASOFT ATC24 Radar - v6.1.8 feature checks.
//
// Exercises the real PHP stores in throw-away files: the consent receipt on the
// account, the public status register (create / update / resolve / maintenance
// sync), the database migration for presence and replay, and the replay
// timeline maths Node-side. Static checks confirm the pages, routes and markup
// the release notes promise actually exist.
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { groupTrackIntoSessions, sampleAtTime, trackBounds, formatReplayClock } from '../src/replay.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = path.join(root, 'tools', '.tmp-v618');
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

const dbPath = path.join(tmp, 'v618.sqlite');
const statusPath = path.join(tmp, 'status.json');
const maintenancePath = path.join(tmp, 'maintenance.json');
const phpPath = path.join(tmp, 'check.php');

fs.writeFileSync(phpPath, `<?php
putenv('ATASOFT_DB_PATH=' . $argv[1]);
putenv('ATASOFT_STATUS_PATH=' . $argv[2]);
putenv('ATASOFT_MAINTENANCE_PATH=' . $argv[3]);
require $argv[4] . '/inc/auth/bootstrap.php';
require $argv[4] . '/inc/status.php';

$out = [];
$out['version'] = atasoft_version();
$out['consent_version'] = atasoft_auth_consent_version();

// --- account + consent receipt -------------------------------------------
$pdo = atasoft_auth_db();
$now = time();
$pdo->prepare('INSERT INTO users (discord_id, username, global_name, verification_state, roblox_id, roblox_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    ->execute(['4242', 'consenttester', 'Consent Tester', 'verified', '777', 'TestPilot', $now, $now]);
$user = $pdo->query('SELECT * FROM users WHERE discord_id = "4242"')->fetch();
$out['needs_consent_before'] = atasoft_auth_consent_required($user);
$updated = atasoft_auth_accept_consent((int) $user['id']);
$out['accepted_revision'] = (string) ($updated['tos_version'] ?? '');
$out['accepted_at'] = (int) ($updated['tos_accepted_at'] ?? 0);
$out['needs_consent_after'] = atasoft_auth_consent_required($updated);

// --- schema --------------------------------------------------------------
$columns = [];
foreach ($pdo->query('PRAGMA table_info(users)') as $column) { $columns[$column['name']] = true; }
$out['has_tos_columns'] = isset($columns['tos_version'], $columns['tos_accepted_at']);
$tables = [];
foreach ($pdo->query("SELECT name FROM sqlite_master WHERE type = 'table'") as $table) { $tables[$table['name']] = true; }
$out['has_watch_table'] = isset($tables['watch_presence']);
$out['has_replay_table'] = isset($tables['flight_tracks']);

// --- status register -----------------------------------------------------
$created = atasoft_status_create([
    'title' => 'Replay archive delayed',
    'type' => 'degraded',
    'severity' => 'major',
    'state' => 'ongoing',
    'summary' => 'New flight samples are delayed by a few minutes.',
    'affected' => 'Replay, Radar',
    'started_at' => '2026-11-21T10:00',
    'expected_end' => '2026-11-21T12:30',
]);
$out['create_ok'] = (bool) $created['ok'];
$out['created'] = $created['event'];
$out['id_matches'] = preg_match('/^ATC24RDR-[A-Z0-9]{8}-[A-Z0-9]{7}$/', (string) $created['event']['id']) === 1;
$found = atasoft_status_find((string) $created['event']['id']);
$out['found_title'] = (string) ($found['title'] ?? '');
$out['affected'] = $found['affected'] ?? [];
$out['summary_before'] = atasoft_status_summary();
$updatedStatus = atasoft_status_update_event((string) $created['event']['id'], [
    'state' => 'monitoring',
    'note' => 'Samples flowing again; watching.',
]);
$out['update_ok'] = (bool) $updatedStatus['ok'];
$out['update_state'] = (string) ($updatedStatus['event']['state'] ?? '');
$out['timeline_count'] = count($updatedStatus['event']['updates'] ?? []);
$resolved = atasoft_status_resolve((string) $created['event']['id'], 'Backlog cleared.');
$out['resolved_state'] = (string) ($resolved['event']['state'] ?? '');
$out['resolved_at'] = (int) ($resolved['event']['resolved_at'] ?? 0);
$out['summary_after'] = atasoft_status_summary();
$out['public_shape'] = atasoft_status_public($resolved['event']);

// --- maintenance sync ----------------------------------------------------
atasoft_maintenance_write(['enabled' => true, 'reason' => 'Database upgrade', 'eta' => '2026-11-22', 'started_at' => $now]);
atasoft_status_sync_maintenance();
$open = atasoft_status_open();
$out['maintenance_open'] = count($open);
$out['maintenance_event'] = $open[0] ?? null;
atasoft_maintenance_write(['enabled' => false, 'reason' => 'Database upgrade', 'eta' => '2026-11-22', 'started_at' => $now]);
atasoft_status_sync_maintenance();
$out['maintenance_open_after'] = count(atasoft_status_open());
$all = atasoft_status_all();
$out['maintenance_resolved'] = ($all[0]['state'] ?? '') === 'resolved';

echo json_encode($out, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
`);

let data = null;
try {
    const output = execFileSync(process.env.PHP_BIN || 'php', [phpPath, dbPath, statusPath, maintenancePath, root], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    data = JSON.parse(output);
} catch (error) {
    console.log(`  FAIL status/consent PHP checks :: ${error.message}`);
    failed += 1;
} finally {
    fs.rmSync(phpPath, { force: true });
}

const declaredVersion = (fs.readFileSync(path.join(root, 'inc/version.php'), 'utf8')
    .match(/ATASOFT_VERSION', '([^']+)'/) || [])[1] || '';

if (data) {
    check('the build reports the declared version', data.version === declaredVersion, String(data.version));
    check('the consent revision is a dated revision', /^\d{4}-\d{2}-\d{2}$/.test(String(data.consent_version)), String(data.consent_version));
    check('a verified account without a receipt needs consent', data.needs_consent_before === true);
    check('accepting stores the current revision', data.accepted_revision === data.consent_version);
    check('accepting records the time', data.accepted_at > 0);
    check('the account no longer needs consent after accepting', data.needs_consent_after === false);
    check('the users table gained the consent columns', data.has_tos_columns === true);
    check('the presence table exists', data.has_watch_table === true);
    check('the replay table exists', data.has_replay_table === true);

    check('a status record can be created', data.create_ok === true);
    check('the reference has the ATC24RDR-XXXXXXXX-XXXXXXX shape', data.id_matches === true, String(data.created?.id));
    check('the record can be looked up by reference', data.found_title === 'Replay archive delayed');
    check('affected systems are stored as separate entries', JSON.stringify(data.affected) === JSON.stringify(['Replay', 'Radar']), JSON.stringify(data.affected));
    check('an ongoing record is open and reported by the summary', data.summary_before.open === 1 && data.summary_before.key === 'degraded');
    check('a record can move to monitoring', data.update_ok === true && data.update_state === 'monitoring');
    check('the update adds a timeline line', data.timeline_count === 2, String(data.timeline_count));
    check('a record can be resolved with a note', data.resolved_state === 'resolved' && data.resolved_at > 0);
    check('a resolved record leaves the summary clear', data.summary_after.key === 'operational' && data.summary_after.open === 0);
    check('the public record carries a status URL', String(data.public_shape.url || '').startsWith('/status/ATC24RDR-'));
    check('the public record carries a human duration', typeof data.public_shape.duration === 'string' && data.public_shape.duration.length > 0);

    check('enabling maintenance opens one public record', data.maintenance_open === 1);
    check('the maintenance record is typed maintenance', (data.maintenance_event?.type || '') === 'maintenance');
    check('the maintenance record names affected systems', Array.isArray(data.maintenance_event?.affected) && data.maintenance_event.affected.length > 0);
    check('disabling maintenance resolves it', data.maintenance_open_after === 0 && data.maintenance_resolved === true);
}

// --- replay maths --------------------------------------------------------
const rows = [];
for (let i = 0; i < 6; i++) rows.push({ ts: 1000 + i * 10, x: i * 100, y: i * 50, alt: 1000 + i, gs: 200 + i, hdg: 90 });
for (let i = 0; i < 4; i++) rows.push({ ts: 5000 + i * 10, x: 900 - i * 60, y: 400 + i * 20, alt: 2000, gs: 180, hdg: 270 });
const sessions = groupTrackIntoSessions(rows);
check('a gap splits one callsign into separate flights', sessions.length === 2, String(sessions.length));
check('the first flight keeps its own window', sessions[0].points.length === 6 && sessions[1].points.length === 4);
const mid = sampleAtTime(rows.slice(0, 6), 1025);
check('a timestamp between samples interpolates the position', Math.round(mid.x) === 250 && Math.round(mid.y) === 125, JSON.stringify(mid));
check('a timestamp before the track clamps to the first sample', sampleAtTime(rows.slice(0, 6), 10).x === 0);
check('a timestamp after the track clamps to the last sample', sampleAtTime(rows.slice(0, 6), 99999).x === 500);
const bounds = trackBounds([{ x: 0, y: 0 }, { x: 100, y: 50 }]);
check('the replay viewBox covers the track with padding', bounds.width > 100 && bounds.height > 50 && bounds.minX < 0 && bounds.minY < 0);
check('the replay clock formats under an hour', formatReplayClock(65) === '1:05');
check('the replay clock formats over an hour', formatReplayClock(3725) === '1:02:05');

// --- static surfaces -----------------------------------------------------
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
const htaccess = read('.htaccess');
const indexPhp = read('index.php');
const sessionPhp = read('inc/auth/session.php');
const maintenancePhp = read('inc/maintenance.php');
const adminPhp = read('admin.php');
const updatesPhp = read('inc/updates.php');
const router = read('tools/dev-router.php');

check('the consent page exists and posts to itself', fs.existsSync(path.join(root, 'consent.php')));
check('the page guard can redirect to the consent gate', sessionPhp.includes("atasoft_auth_redirect('/consent"));
check('the API refuses radar data before consent', sessionPhp.includes("consent_required"));
check('maintenance leaves the consent page reachable', maintenancePhp.includes("'consent.php'"));
check('maintenance leaves the status site reachable', maintenancePhp.includes("str_starts_with($path, '/status/')"));
check('the maintenance screen links to the status page', maintenancePhp.includes('href="/status"'));
check('the status pages exist', fs.existsSync(path.join(root, 'status', 'index.php')) && fs.existsSync(path.join(root, 'status', 'incident.php')));
check('Apache maps /status', /\^status\/\?\$\s+status\/index\.php/.test(htaccess));
check('Apache maps a permanent status reference', /status\/\(ATC24RDR-\[A-Za-z0-9\]\{8\}-\[A-Za-z0-9\]\{7\}\)/.test(htaccess));
check('Apache maps the presence and replay endpoints', /\^api\/track/.test(htaccess) && /\^api\/replay/.test(htaccess));
check('Apache hides .php for page requests', /THE_REQUEST.*\\\.php/.test(htaccess) && /\{HTTP_ACCEPT\} text\/html/.test(htaccess));
check('the dev router maps the status reference', router.includes("status/(ATC24RDR-"));
check('admin can create, update and resolve status records',
    adminPhp.includes("'status_create'") && adminPhp.includes("'status_update'") && adminPhp.includes("'status_resolve'"));
check('the release notes have a v6.1.9 entry', updatesPhp.includes("'version' => '6.1.9'"));
check('the radar top bar has Most Tracked and Replay', indexPhp.includes('id="tracked-button"') && indexPhp.includes('id="replay-button"'));
check('the radar carries the live tiles host', indexPhp.includes('id="scope-stats"'));
check('the radar carries the tracked panel and replay overlay',
    indexPhp.includes('id="tracked-panel"') && indexPhp.includes('id="replay-overlay"'));
check('the radar exposes the CSRF token to the extras module', indexPhp.includes("'csrf' => $atasoftCsrf") && indexPhp.includes('id="atasoft-bootstrap"') && read('public/radar-bootstrap.js').includes('window.ATASOFT_CSRF'));
check('the logo file exists at the site root', fs.existsSync(path.join(root, 'logo.png')));
check('the logo is used on the radar, the shared shell and the status page',
    indexPhp.includes('logo.png') && read('inc/public-shell.php').includes('logo.png') &&
    read('status/index.php').includes('/logo.png'));
check('both legal pages carry the new revision', read('terms.php').includes('atasoft_auth_consent_version') && read('privacy.php').includes('atasoft_auth_consent_version'));
check('the terms cover the replay archive and viewer counts',
    read('terms.php').includes('Replay, Most Tracked') && read('terms.php').includes('kept for 24 hours'));
check('the privacy policy covers replay and presence retention',
    read('privacy.php').includes('<strong>Replay:</strong>') && read('privacy.php').includes('<strong>Most Tracked:</strong>'));

fs.rmSync(tmp, { recursive: true, force: true });

console.log('');
if (failed) {
    console.log(`FAIL - ${checks} checks, ${failed} failed`);
    process.exitCode = 1;
} else {
    console.log(`PASS - ${checks} checks`);
}
