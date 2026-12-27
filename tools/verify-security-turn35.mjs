import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const exists = (file) => fs.existsSync(path.join(root, file));

let checks = 0;
const failures = [];
function check(name, ok, detail = '') {
    checks++;
    if (!ok) failures.push(name + (detail ? ' :: ' + detail : ''));
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail && !ok ? ' :: ' + detail : ''}`);
}

const session = read('inc/auth/session.php');
const http = read('inc/auth/http.php');

check('safe_next rejects every C0 control character and DEL',
    session.includes("if (preg_match('/[\\x00-\\x1F\\x7F]/', $next)) {")
    && !session.includes("if (preg_match('/[\\r\\n]/', $next)) {"));
check('redirect sink strips control characters and rejects scheme-relative targets',
    http.includes("$path = preg_replace('/[\\x00-\\x1F\\x7F]/', '', $path) ?? '';")
    && http.includes("$local = $path !== '' && $path[0] === '/' && !str_starts_with($path, '//') && !str_starts_with($path, '/\\\\');"));

const php = spawnSync('php', ['-r', `
require "inc/auth/session.php";
$cases = [
    "/replay?call=THY1" => "/replay?call=THY1",
    "//evil.example" => "/",
    "/\\\\evil.example" => "/",
    "/\\t/evil.example" => "/",
    "/\\x1b/evil.example" => "/",
    "/a\\nb" => "/",
    "/a\\x7fb" => "/",
    "https://evil.example/" => "/",
    "replay" => "/",
];
$out = [];
foreach ($cases as $input => $expected) {
    $out[$input] = [atasoft_auth_safe_next($input), $expected];
}
echo json_encode($out);
`], { cwd: root, encoding: 'utf8' });
let phpOk = false;
let phpDetail = php.stderr || '';
try {
    const parsed = JSON.parse(php.stdout);
    phpOk = Object.values(parsed).every(([got, expected]) => got === expected);
    if (!phpOk) phpDetail = JSON.stringify(parsed);
} catch (err) {
    phpDetail = err.message;
}
check('safe_next behaviour blocks tab, ESC, LF, DEL, backslash and absolute URLs', phpOk, phpDetail);

const teamSource = read('src/teamMode.js');
check('TEAM MODE escapes every dynamic value before innerHTML',
    teamSource.includes('function escapeTeamHtml(value)')
    && teamSource.includes('const role = escapeTeamHtml(snap.role || \'NOT JOINED\');')
    && teamSource.includes('${escapeTeamHtml(m.name)}')
    && teamSource.includes('${escapeTeamHtml(String(m.role || \'\').toLowerCase())}')
    && teamSource.includes('${escapeTeamHtml(t.text)}')
    && teamSource.includes('${escapeTeamHtml(t.id)}')
    && teamSource.includes('${escapeTeamHtml(snap.room)}')
    && teamSource.includes('value="${escapeTeamHtml(snap.me ? snap.me.name : \'\')}"')
    && !teamSource.includes('>${m.name}<')
    && !teamSource.includes('>${t.text}<')
    && !teamSource.includes('data-handoff="${t.id}"')
    && !teamSource.includes('>${snap.room}<'));
check('hover and telemetry escapers default to real HTML escaping',
    read('src/mapHover.js').includes('const esc = typeof escapeHtml === \'function\' ? escapeHtml : defaultHtmlEscape;')
    && read('src/mapHover.js').includes('function defaultHtmlEscape(value)')
    && read('src/aircraftTelemetry.js').includes('const esc = typeof escapeHtml === \'function\' ? escapeHtml : defaultHtmlEscape;')
    && read('src/aircraftTelemetry.js').includes('function defaultHtmlEscape(value)'));

const teamProbe = teamSource.replace('export function initTeamModeModule', 'export function renderTeamForTest(root, snap) { renderTeam(root, snap); }\nexport function initTeamModeModule');
const teamModule = await import('data:text/javascript;base64,' + Buffer.from(teamProbe).toString('base64'));
const hostile = 'CS"><img src=x onerror=alert(1)>';
const hostileMember = '<svg onload=alert(2)>';
const rootEl = { innerHTML: '', querySelector() { return null; }, querySelectorAll() { return []; } };
const builtTasks = teamModule.buildTeamTasks({ [hostile]: { isOnGround: true } }, 'LTFM');
teamModule.renderTeamForTest(rootEl, {
    role: 'TOWER',
    room: 'TEAM-<script>alert(3)</script>',
    joined: true,
    me: { id: 'me', name: '"><img src=x onerror=alert(4)>', role: 'TOWER' },
    members: [{ id: 'me', name: hostileMember, role: 'TOWER' }, { id: 'b', name: 'Bora', role: 'GROUND' }],
    tasks: builtTasks,
});
const rendered = rootEl.innerHTML;
check('renderTeam never emits raw markup from a callsign, member name, room or own name',
    !rendered.includes('<img src=x onerror')
    && !rendered.includes('<svg onload=alert(2)>')
    && !rendered.includes('<script>alert(3)</script>')
    && rendered.includes('&lt;img src=x onerror=alert(1)&gt;')
    && rendered.includes('&lt;svg onload=alert(2)&gt;')
    && rendered.includes('TEAM-&lt;script&gt;alert(3)&lt;/script&gt;')
    && rendered.includes('value="&quot;&gt;&lt;img src=x onerror=alert(4)&gt;"'),
    rendered.slice(0, 200));

const hover = await import('data:text/javascript;base64,' + Buffer.from(read('src/mapHover.js')).toString('base64'));
const telemetry = await import('data:text/javascript;base64,' + Buffer.from(read('src/aircraftTelemetry.js')).toString('base64'));
const hoverHtml = hover.hoverPreviewHtml({ callsign: '<img src=x onerror=1>', typeText: 'T', altitude: '1', speed: '2', heading: '3', freq: '4', freqKey: 'F', station: 'S' });
const telemetryHtmlOut = telemetry.telemetryHtml({ freqLabel: '<b>', freqValue: 'x', trailValue: '<i>' });
check('default escapers neutralise markup when no escaper argument is passed',
    !hoverHtml.includes('<img src=x') && hoverHtml.includes('&lt;img src=x onerror=1&gt;')
    && !telemetryHtmlOut.includes('<b>') && telemetryHtmlOut.includes('&lt;b&gt;') && telemetryHtmlOut.includes('&lt;i&gt;'));

const updater = read('desktop/src/updater.cpp');
const installer = read('desktop/src/installer.cpp');
check('updater copies from staging once into the privileged directory, verifies it and moves only that verified file into place',
    updater.includes('bool replaceFile(const std::wstring& from, const std::wstring& to, const std::string& sha, bool& scheduled) {')
    && /if \(lower\(sha256FileHex\(next\)\) != sha\) \{\s*DeleteFileW\(next\.c_str\(\)\);\s*return false;\s*\}/.test(updater)
    && (updater.match(/CopyFileW\(from\.c_str\(\), /g) || []).length === 1
    && updater.includes('CopyFileW(from.c_str(), next.c_str(), FALSE)')
    && !updater.includes('CopyFileW(from.c_str(), to.c_str()')
    && updater.includes('MoveFileExW(next.c_str(), to.c_str(), MOVEFILE_WRITE_THROUGH)')
    && updater.includes('struct Staged { std::wstring from; std::wstring to; std::string sha; };')
    && updater.includes('files.push_back({from, to, sha});')
    && updater.includes('replaceFile(file.from, file.to, file.sha, scheduled)')
    && updater.includes('replaceFile(source, target, file.sha256, scheduled)')
    && !updater.includes('MoveFileExW(from.c_str(), to.c_str(), MOVEFILE_DELAY_UNTIL_REBOOT)')
    && updater.includes('MoveFileExW(next.c_str(), to.c_str(), MOVEFILE_DELAY_UNTIL_REBOOT)'));
check('installer verifies the copied hash in the destination directory before the rename, fails closed on mismatch and checks a direct copy',
    installer.includes('bool copyReplace(const std::wstring& from, const std::wstring& to, const std::string& sha256) {')
    && /if \(lower\(sha256FileHex\(next\)\) != sha256\) \{\s*DeleteFileW\(next\.c_str\(\)\);\s*return false;\s*\}/.test(installer)
    && installer.includes('if (lower(sha256FileHex(to)) != sha256) {')
    && installer.includes('copyReplace(source, destination, file.sha256)')
    && !/copyReplace\(source, destination\)/.test(installer));
check('existing update tests expect the hash-checked call',
    read('tools/verify-update-install.mjs').includes('copyReplace(source, destination, file.sha256)')
    && read('tools/verify-lock-recovery.mjs').includes('copyReplace(source, destination, file.sha256)'));

const htaccess = read('.htaccess');
const router = read('tools/dev-router.php');
check('root .htaccess private-directory rule is case-insensitive and denies .jsonl',
    htaccess.includes('RewriteRule ^(inc|storage|tools|legacy-node-backend|security|logs|desktop|screenshots|cache)(/|$) - [F,L,NC]')
    && htaccess.includes('<FilesMatch "\\.(log|lock|trailmark|jsonl)$">')
    && htaccess.includes('<FilesMatch "\\.(zip|sha256|7z|rar|tar|tgz|gz|sql|sqlite|db|dump|bak|old|orig|rej|swp|swo|env|jsonl|php~)$">'));
check('dev-router denies private directories and .jsonl without respect to case',
    router.includes('$lower = strtolower($clean);')
    && router.includes('$first = explode(\'/\', $lower)[0] ?? \'\';')
    && router.includes('lock|jsonl|php~')
    && router.includes("preg_match('#^api/(config|storage|cache|logs)(/|$)|^api/controllers/#', $lower)"));
check('tools and the legacy backend carry their own deny-all .htaccess',
    exists('tools/.htaccess') && exists('legacy-node-backend/.htaccess')
    && /Require all denied/.test(read('tools/.htaccess'))
    && /Require all denied/.test(read('legacy-node-backend/.htaccess')));

const groundHtml = read('public/ground-view.html');
const groundAssets = [
    ['assets/ground-view-page.css', 'public/assets/ground-view-page.css'],
    ['assets/ground-view-page.js', 'public/assets/ground-view-page.js'],
    ['assets/ground-view-camera.css', 'public/assets/ground-view-camera.css'],
    ['assets/ground-view-camera.js', 'public/assets/ground-view-camera.js'],
    ['assets/ground-camera-math.js', 'public/assets/ground-camera-math.js'],
];
const sriMismatch = [];
for (const [href, file] of groundAssets) {
    const tag = groundHtml.split('\n').find((line) => line.includes(`"${href}?`)) || '';
    const expected = 'sha256-' + crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('base64');
    if (!tag.includes(`integrity="${expected}"`)) sriMismatch.push(href);
}
check('every ground-view script and stylesheet carries an integrity hash that matches the file',
    sriMismatch.length === 0, sriMismatch.join(', '));
const groundUntracked = [];
for (const line of groundHtml.split('\n')) {
    const m = line.match(/<(?:script|link)\b[^>]*\b(?:src|href)="(assets\/[^"?]+)/);
    if (m && !groundAssets.some(([href]) => href === m[1])) groundUntracked.push(m[1]);
}
check('ground-view.html has no script or stylesheet tag outside the integrity-checked list',
    groundUntracked.length === 0, groundUntracked.join(', '));

const port = 8460 + Math.floor(Math.random() * 200);
const server = spawn('php', ['-S', `127.0.0.1:${port}`, 'tools/dev-router.php'], {
    cwd: root, stdio: ['ignore', 'ignore', 'ignore'], env: { ...process.env, ATASOFT_ENV: 'local' },
});
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let up = false;
for (let i = 0; i < 50 && !up; i++) {
    try {
        const r = await fetch(`http://127.0.0.1:${port}/robots.txt`);
        up = r.status > 0;
    } catch (_) {
        await sleep(120);
    }
}
check('isolated dev-router server started for mixed-case probes', up);
if (up) {
    const denied = ['/Tools/asset-token.mjs', '/TOOLS/verify-api.php', '/API/config/bootstrap.php', '/Desktop/src/app.cpp', '/Legacy-node-backend/app.js', '/Storage/api-discord-capture.jsonl', '/DESKTOP/src/app.cpp'];
    for (const probe of denied) {
        const r = await fetch(`http://127.0.0.1:${port}${probe}`);
        const text = await r.text();
        check(`mixed-case private request denied: ${probe}`, r.status === 403 && !text.includes('<?php') && !text.includes('function '), `status=${r.status}`);
    }
    const publicProbe = await fetch(`http://127.0.0.1:${port}/robots.txt`);
    check('public robots.txt still answers through the hardened router', publicProbe.status === 200, `status=${publicProbe.status}`);
}
server.kill();
await sleep(200);

console.log(`\n=== SUMMARY: PASS=${checks - failures.length} FAIL=${failures.length} ===`);
if (failures.length) {
    for (const failure of failures) console.log('FAILED: ' + failure);
    process.exitCode = 1;
}
