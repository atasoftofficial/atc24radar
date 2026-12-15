// =============================================================================
// ATASOFT ATC24 Radar - v6.1.8 maintenance and Discord checks.
//
// Uses a throw-away state file and the real PHP guard. No Discord request is
// made: the webhook tests inspect the generated payload only. The important
// behaviour is that a public page is replaced at its own URL (no Location
// header), while admin.php stays reachable so the switch can be turned off.
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = path.join(root, 'tools', '.tmp-maintenance');
const statePath = path.join(tmp, 'maintenance.json');
const announcePath = path.join(tmp, 'announcements.json');
const operatorPath = path.join(tmp, 'operator.json');
const capturePath = path.join(tmp, 'discord-capture.jsonl');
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

function php(code, args = []) {
    const file = path.join(tmp, `check-${checks}-${Date.now()}-${Math.random().toString(16).slice(2)}.php`);
    fs.writeFileSync(file, code);
    try {
        return execFileSync(process.env.PHP_BIN || 'php', [file, statePath, announcePath, root, ...args], {
            cwd: root,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            env: {
                ...process.env,
                ATASOFT_OPERATOR_PATH: operatorPath,
                ATASOFT_DISCORD_CAPTURE_PATH: capturePath,
            },
        });
    } finally {
        fs.rmSync(file, { force: true });
    }
}

const payload = php(`<?php
putenv('ATASOFT_MAINTENANCE_PATH=' . $argv[1]);
putenv('ATASOFT_ANNOUNCEMENT_PATH=' . $argv[2]);
require $argv[3] . '/inc/maintenance.php';
$state = [
    'enabled' => true,
    'reason' => 'Database migration and radar data upgrade',
    'eta' => '2026-11-18',
    'started_at' => 1763121600,
];
echo json_encode([
    'default' => atasoft_maintenance_defaults(),
    'notice' => atasoft_maintenance_notice_payload($state),
    'eta' => atasoft_maintenance_eta_label('2026-11-18'),
    'etaTimed' => atasoft_maintenance_eta_label('2026-11-18T20:30'),
    'etaSummer' => atasoft_maintenance_eta_label('2026-07-04T20:30'),
    'roundTrip' => atasoft_time_label(atasoft_time_parse('2026-11-18T20:30')),
    'fromPartsAm' => atasoft_time_from_parts('2026-11-18', 12, 5, 'AM'),
    'fromPartsPm' => atasoft_time_from_parts('2026-11-18', 12, 5, 'PM'),
    'written' => atasoft_maintenance_write($state),
    'read' => atasoft_maintenance_read(),
], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
`);
const data = JSON.parse(payload);
check('the default maintenance state is off', data.default.enabled === false);
check('maintenance state can be written', data.written === true);
check('the active state and reason are read back', data.read.enabled === true &&
    data.read.reason.includes('Database migration'));
check('the estimated completion date is readable', data.eta === '18 November 2026');
check('a timed estimate shows Pacific time with PST', data.etaTimed === '18 November 2026, 8:30 PM PST');
check('the zone label follows daylight saving time', data.etaSummer === '4 July 2026, 8:30 PM PDT');
check('a Pacific wall time round-trips through UTC', data.roundTrip === '18 Nov 2026, 8:30 PM PST');
check('12 AM is stored as 00:xx', data.fromPartsAm === '2026-11-18T00:05');
check('12 PM is stored as 12:xx', data.fromPartsPm === '2026-11-18T12:05');
check('the maintenance embed pings the emergency role',
    data.notice.content === '<@&1568880382089101362>' &&
    data.notice.allowed_mentions.parse.includes('roles'));
check('the maintenance embed carries the reason',
    data.notice.embeds[0].fields.some((field) => field.name === 'Reason' &&
        field.value.includes('Database migration')));
check('the maintenance embed carries the ETA',
    data.notice.embeds[0].fields.some((field) => field.name === 'Estimated completion' &&
        field.value === '18 November 2026'));
check('the maintenance embed has an English status body',
    data.notice.embeds[0].description.includes('temporarily unavailable') &&
    data.notice.embeds[0].title.toLowerCase().includes('maintenance'));

const announce = php(`<?php
putenv('ATASOFT_MAINTENANCE_PATH=' . $argv[1]);
putenv('ATASOFT_ANNOUNCEMENT_PATH=' . $argv[2]);
require $argv[3] . '/inc/version.php';
require $argv[3] . '/inc/updates.php';
require $argv[3] . '/inc/maintenance.php';
$release = atasoft_latest_update();
echo json_encode([
    'version' => atasoft_version(),
    'payload' => atasoft_update_announcement_payload($release),
], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
`);
const announcement = JSON.parse(announce);
check('the announced build is the current release version',
    /^\d+\.\d+\.\d+(?:\.\d+)?$/.test(String(announcement.version)));
check('the announcement pings the update role',
    announcement.payload.content === '<@&1568879876486733855>' &&
    announcement.payload.allowed_mentions.parse.includes('roles'));
check('the announcement is an English patch note',
    announcement.payload.embeds[0].title.includes(announcement.version) &&
    announcement.payload.embeds[0].fields.length >= 3 &&
    announcement.payload.embeds[0].description.length > 40);

const operator = php(`<?php
putenv('ATASOFT_MAINTENANCE_PATH=' . $argv[1]);
putenv('ATASOFT_ANNOUNCEMENT_PATH=' . $argv[2]);
require $argv[3] . '/inc/maintenance.php';
$restored = atasoft_maintenance_restored_payload([
    'enabled' => false,
    'reason' => 'Database migration',
    'started_at' => time() - 3900,
]);
$admin = atasoft_operator_send_announcement('Radar is back online. Thank you for your patience.');
$critical = atasoft_critical_emergency_payload([
    'callsign' => 'TEST123',
    'actor' => 'Operator',
    'position' => 'IRFD TWR',
    'declared_at' => 1763121600,
    'expires_at' => 1763122500,
]);
$first = atasoft_critical_send_emergency([
    'callsign' => 'TEST123',
    'actor' => 'Operator',
    'position' => 'IRFD TWR',
    'declared_at' => 1763121600,
    'expires_at' => 1763122500,
]);
$second = atasoft_critical_send_emergency([
    'callsign' => 'TEST123',
    'actor' => 'Operator',
    'position' => 'IRFD TWR',
    'declared_at' => 1763121600,
    'expires_at' => 1763122500,
]);
echo json_encode([
    'restored' => $restored,
    'admin' => $admin,
    'critical' => $critical,
    'first' => $first,
    'second' => $second,
    'state' => atasoft_operator_state_read(),
], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
`);
const ops = JSON.parse(operator);
check('the restored notice says the radar is back online',
    ops.restored.embeds[0].title.toLowerCase().includes('back online') &&
    ops.restored.content === '<@&1568880382089101362>');
check('the restored notice records duration and version',
    ops.restored.embeds[0].fields.some((field) => field.name === 'Maintenance duration' && /\d+ (min|h)/.test(field.value)) &&
    ops.restored.embeds[0].fields.some((field) => field.name === 'Version' && field.value.startsWith('v')));
check('the operator announcement pings the announcement role',
    ops.admin.payload.content === '<@&1568879781360181321>' &&
    ops.admin.payload.allowed_mentions.parse.includes('roles'));
check('the operator announcement carries the typed message',
    ops.admin.payload.embeds[0].description.includes('Radar is back online'));
check('the critical alert pings the announcement role',
    ops.critical.content === '<@&1568879781360181321>' &&
    ops.critical.embeds[0].title.toLowerCase().includes('emergency'));
check('the critical alert names the callsign and 7700',
    ops.critical.embeds[0].fields.some((field) => field.name === 'Callsign' && field.value === 'TEST123') &&
    ops.critical.embeds[0].fields.some((field) => field.name === 'Squawk' && field.value === '7700'));
check('a critical emergency is posted once', ops.first.skipped === false && ops.first.ok === true);
check('the same callsign is cooled down for 15 minutes', ops.second.skipped === true);
check('the operator state records the announced and critical sends',
    ops.state.last_announcement_status === 'sent' && ops.state.last_critical_status === 'sent' &&
    ops.state.events['emergency:TEST123'] > 0);
check('no live Discord webhook was called in this test', fs.readFileSync(capturePath, 'utf8').trim().split('\n').length === 2);
const adminSource = fs.readFileSync(path.join(root, 'admin.php'), 'utf8');
const emergencySource = fs.readFileSync(path.join(root, 'api-emergency.php'), 'utf8');
check('admin.php wires the free-form announcement form',
    adminSource.includes("value=\"admin_announce\"") &&
    adminSource.includes('name="announcement_message"') &&
    adminSource.includes('atasoft_operator_send_announcement'));
check('admin.php posts the restored notice on the on -> off transition',
    /elseif\s*\(!\$enabled\s*&&\s*\$wasEnabled\)/.test(adminSource) &&
    adminSource.includes('atasoft_maintenance_send_restored'));
check('api-emergency.php sends the critical alert after a declaration',
    emergencySource.includes('atasoft_critical_send_emergency') &&
    emergencySource.includes('atasoft_auth_is_test_environment'));

const guard = php(`<?php
putenv('ATASOFT_MAINTENANCE_PATH=' . $argv[1]);
putenv('ATASOFT_ANNOUNCEMENT_PATH=' . $argv[2]);
$_SERVER['SCRIPT_NAME'] = $argv[4];
$_SERVER['REQUEST_URI'] = $argv[5];
require $argv[3] . '/inc/auth/bootstrap.php';
echo 'AFTER_GUARD';
`, ['index.php', '/flight-planner?x=1']);
check('a public page is replaced while maintenance is active',
    guard.includes('Database migration') && !guard.includes('AFTER_GUARD'));
check('the guard does not redirect to /maintenance',
    !guard.includes('Location:') && guard.includes('The radar is taking a short break'));
check('the maintenance response includes the original page URL contract',
    guard.includes('Your browser keeps that page\'s address'));

const admin = php(`<?php
putenv('ATASOFT_MAINTENANCE_PATH=' . $argv[1]);
putenv('ATASOFT_ANNOUNCEMENT_PATH=' . $argv[2]);
$_SERVER['SCRIPT_NAME'] = 'admin.php';
$_SERVER['REQUEST_URI'] = '/admin.php';
require $argv[3] . '/inc/auth/bootstrap.php';
echo 'ADMIN_OK';
`);
check('admin.php bypasses the maintenance guard', admin.includes('ADMIN_OK'));

const api = php(`<?php
putenv('ATASOFT_MAINTENANCE_PATH=' . $argv[1]);
putenv('ATASOFT_ANNOUNCEMENT_PATH=' . $argv[2]);
$_SERVER['SCRIPT_NAME'] = 'data.php';
$_SERVER['REQUEST_URI'] = '/data';
require $argv[3] . '/inc/auth/bootstrap.php';
echo 'AFTER_GUARD';
`);
let apiJson = null;
try { apiJson = JSON.parse(api); } catch { /* reported below */ }
check('API endpoints receive a maintenance JSON response', apiJson &&
    apiJson.error === 'maintenance' && apiJson.ok === false);
check('the API response carries the operator reason', apiJson &&
    apiJson.maintenance.reason.includes('Database migration'));

fs.rmSync(tmp, { recursive: true, force: true });

console.log('');
if (failed) {
    console.log(`FAIL - ${checks} checks, ${failed} failed`);
    process.exitCode = 1;
} else {
    console.log(`PASS - ${checks} checks`);
}
