// ATASOFT v10.0.0 - live HTTP security scan.
//
// Runs against an isolated copy of the development database and a real PHP
// dev-router server. Covers: authentication, session token integrity, CSRF and
// Origin checks, SQL injection on replay reads / replay edit / admin login,
// replay edit input validation, path traversal and private directory access,
// upload surface and the notepad's client-side input handling.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-sec-http-'));
const dbPath = path.join(tmp, 'atc24radar.sqlite');
fs.copyFileSync(path.join(root, 'storage/atc24radar.sqlite'), dbPath);
const port = 8139;
const origin = `http://127.0.0.1:${port}`;
const adminPassword = 'QaAdminPass!123';
const adminCredsPath = path.join(tmp, 'admin-credentials.php');
const boardPath = path.join(tmp, 'flightboard.json');
const controllersPath = path.join(tmp, 'controllers.json');
const maintenancePath = path.join(tmp, 'no-maintenance.json');
const adminHashRun = spawnSync('php', ['-r', `echo password_hash(${JSON.stringify(adminPassword)}, PASSWORD_BCRYPT);`], { encoding: 'utf8' });
const adminHash = (adminHashRun.stdout || '').trim();
fs.writeFileSync(adminCredsPath, `<?php return ['password_hash' => '${adminHash}'];\n`);
fs.writeFileSync(controllersPath, '{"controllers":[]}\n');

let checks = 0;
const failures = [];
function ok(condition, message) {
    checks++;
    if (!condition) failures.push(message);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const php = spawn('php', ['-S', `127.0.0.1:${port}`, 'tools/dev-router.php'], {
    cwd: root,
    env: {
        ...process.env,
        ATASOFT_DB_PATH: dbPath,
        ATASOFT_MAINTENANCE_PATH: maintenancePath,
        ATASOFT_STATUS_PATH: path.join(tmp, 'status.json'),
        ATASOFT_ANNOUNCEMENT_PATH: path.join(tmp, 'announcements.json'),
        ATASOFT_ADMIN_CREDENTIALS_FILE: adminCredsPath,
        ATASOFT_FLIGHTBOARD_FILE: boardPath,
        ATASOFT_CONTROLLERS_FILE: controllersPath,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
});
let serverUp = false;
for (let i = 0; i < 40 && !serverUp; i++) {
    await sleep(150);
    try {
        const r = await fetch(origin + '/api-session.php');
        serverUp = r.status > 0;
    } catch (_) { /* not up yet */ }
}

const seed = spawnSync('php', [path.join(root, 'tools/seed-replay-runtime.php')], {
    cwd: root,
    encoding: 'utf8',
    env: {
        ...process.env,
        ATASOFT_DB_PATH: dbPath,
        ATASOFT_QA_ORIGIN: origin,
    },
});
let seedData = null;
try { seedData = JSON.parse((seed.stdout || '').trim().split('\n').pop()); } catch (_) { seedData = null; }
ok(serverUp, 'security scan server did not start');
ok(seedData && seedData.ok, 'security scan seed failed: ' + (seed.status + ' ' + (seed.stderr || '').slice(0, 120)));

// Second signed-in account + one private API application owned by the QA user.
const extraSeedPath = path.join(tmp, 'seed-extra.php');
fs.writeFileSync(extraSeedPath, `<?php
$pdo = new PDO('sqlite:' . getenv('ATASOFT_DB_PATH'), null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
$pdo->exec('PRAGMA busy_timeout = 4000');
$now = time();
$owner = $pdo->query("SELECT u.* FROM users u JOIN sessions s ON s.user_id = u.id WHERE u.discord_id = 'qa-runtime-1' LIMIT 1")->fetch();
if (!$owner) { echo json_encode(['ok' => false]); exit; }
$stmt = $pdo->prepare('INSERT INTO users (discord_id, username, global_name, discriminator, email, email_verified, email_confirmed_at, roblox_id, roblox_name, roblox_display_name, verification_state, tos_version, tos_accepted_at, created_at, updated_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
$stmt->execute(['qa-security-2', 'qa_second', 'QA Second', '0', 'qa2@example.invalid', 1, $now, '900000002', 'QASecond', 'QA Second', 'verified', (string) $owner['tos_version'], (int) $owner['tos_accepted_at'], $now, $now, $now]);
$userId2 = (int) $pdo->lastInsertId();
$token2 = bin2hex(random_bytes(32));
$csrf2 = bin2hex(random_bytes(32));
$pdo->prepare('INSERT INTO sessions (token_hash, user_id, csrf, created_at, expires_at, last_seen_at, ip_hash, ua_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')->execute([hash('sha256', $token2), $userId2, $csrf2, $now, $now + 3600, $now, 'qa-second', 'qa-second']);
$stmt->execute(['qa-security-3', 'qa_third', 'QA Third', '0', 'qa3@example.invalid', 1, $now, '', '', '', 'pending', (string) $owner['tos_version'], (int) $owner['tos_accepted_at'], $now, $now, $now]);
$userId3 = (int) $pdo->lastInsertId();
$token3 = bin2hex(random_bytes(32));
$csrf3 = bin2hex(random_bytes(32));
$pdo->prepare('INSERT INTO sessions (token_hash, user_id, csrf, created_at, expires_at, last_seen_at, ip_hash, ua_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')->execute([hash('sha256', $token3), $userId3, $csrf3, $now, $now + 3600, $now, 'qa-third', 'qa-third']);
$pdo->prepare('INSERT INTO api_apps (user_id, name, domain, purpose, status, verification_token, verified_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')->execute([(int) $owner['id'], 'QA Private App', 'qa-private.example', 'private app', 'approved', 'qa-token', $now, $now, $now]);
$appId = (int) $pdo->lastInsertId();
echo json_encode(['ok' => true, 'token' => $token2, 'csrf' => $csrf2, 'token3' => $token3, 'csrf3' => $csrf3, 'user_id' => $userId2, 'owner_id' => (int) $owner['id'], 'app_id' => $appId]);
`);
const extraSeed = spawnSync('php', [extraSeedPath], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, ATASOFT_DB_PATH: dbPath },
});
let extra = null;
try { extra = JSON.parse((extraSeed.stdout || '').trim().split('\n').pop()); } catch (_) { extra = null; }
ok(extra && extra.ok && extra.token && extra.csrf, 'second security account seed failed: ' + (extraSeed.status + ' ' + (extraSeed.stderr || '').slice(0, 120)));

async function request(urlPath, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.cookie) headers.Cookie = `atasoft_session=${options.cookie}`;
    if (options.rawCookie) headers.Cookie = options.rawCookie;
    const res = await fetch(origin + urlPath, {
        method: options.method || 'GET',
        headers,
        body: options.body,
        redirect: 'manual',
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) { /* html */ }
    const setCookies = typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : [res.headers.get('set-cookie')].filter(Boolean);
    return { status: res.status, text, json, headers: res.headers, setCookies };
}

if (serverUp && seedData && seedData.ok) {
    const token = seedData.token;
    const csrfRes = await request('/api-session.php', { cookie: token });
    const csrf = csrfRes.json && csrfRes.json.csrf ? csrfRes.json.csrf : '';
    const from = Number(seedData.from);
    const to = Number(seedData.to);
    const editHeaders = {
        'Content-Type': 'application/json',
        Origin: origin,
        Referer: origin + '/replay.php',
        'X-ATASOFT-CSRF': csrf,
    };
    const edit = (body, headers) => request('/api-replay.php', {
        method: 'POST',
        cookie: token,
        headers: headers || editHeaders,
        body: JSON.stringify(body),
    });
    const editBody = { action: 'edit', callsign: seedData.callsign, from, to, edited_callsign: 'QAR202', altitude_offset: 500 };

    // --- A. Authentication ---
    const unauthSession = await request('/api-session.php');
    ok(unauthSession.status === 401 && unauthSession.json && unauthSession.json.ok === false,
        'unauthenticated /api-session.php must return 401');
    const unauthGlobal = await request(`/api-replay.php?global=1&date=${seedData.date}&hour=${seedData.hour}&window=1440`);
    ok(unauthGlobal.status === 401, 'unauthenticated replay global report must return 401');
    const unauthEdit = await request('/api-replay.php', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(editBody),
    });
    ok(unauthEdit.status === 401, 'unauthenticated replay edit must return 401');
    const unauthChat = await request('/api-chat.php?scope=global');
    ok(unauthChat.status === 401, 'unauthenticated chat poll must return 401');
    const flipped = (token[0] === 'a' ? 'b' : 'a') + token.slice(1);
    const badToken = await request('/api-session.php', { cookie: flipped });
    ok(badToken.status === 401, 'a tampered session token must be rejected');
    ok(csrfRes.status === 200 && /^[a-f0-9]{64}$/.test(csrf), 'signed-in session must return a 64-hex CSRF token');
    ok(!csrfRes.text.includes(token), 'session endpoint must never echo the raw token');

    // --- B. CSRF and Origin ---
    const noCsrf = await edit(editBody, { ...editHeaders, 'X-ATASOFT-CSRF': '' });
    ok(noCsrf.status === 403 && noCsrf.json && noCsrf.json.error === 'csrf_failed',
        'replay edit without CSRF must return 403 csrf_failed (got ' + noCsrf.status + ')');
    const wrongCsrf = await edit(editBody, { ...editHeaders, 'X-ATASOFT-CSRF': 'f'.repeat(64) });
    ok(wrongCsrf.status === 403, 'replay edit with a wrong CSRF token must return 403');
    const badOrigin = await edit(editBody, { ...editHeaders, Origin: 'https://evil.example' });
    ok(badOrigin.status === 403 && badOrigin.json && badOrigin.json.error === 'forbidden_origin',
        'replay edit from a foreign Origin must return 403 forbidden_origin (got ' + badOrigin.status + ')');
    const goodEdit = await edit(editBody);
    ok(goodEdit.status === 200 && goodEdit.json && goodEdit.json.ok === true,
        'valid replay edit must succeed (got ' + goodEdit.status + ' ' + goodEdit.text.slice(0, 100) + ')');

    // --- C. SQL injection ---
    const sqliCall = `/api-replay.php?call=${encodeURIComponent("' OR 1=1 --")}`;
    const sqliRead = await request(sqliCall);
    ok([400, 404, 422].includes(sqliRead.status) && !sqliRead.text.includes(seedData.callsign) &&
       !sqliRead.text.includes('flight_tracks'),
        'replay ?call= SQL injection must not leak archive rows (got ' + sqliRead.status + ')');
    const sqliEdit = await edit({ ...editBody, callsign: "QAR101' OR '1'='1" });
    ok(sqliEdit.status === 404 || sqliEdit.status === 422 || sqliEdit.status === 400,
        'replay edit callsign SQL injection must be rejected (got ' + sqliEdit.status + ')');
    const longCall = await request('/api-replay.php?call=' + 'A'.repeat(300));
    ok([400, 404, 414, 422].includes(longCall.status), 'over-long callsign must not error 500 (got ' + longCall.status + ')');
    const adminSqli = await request('/admin.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: "password=' OR 1=1 --&x=1",
    });
    ok(adminSqli.status !== 500 && !adminSqli.text.includes('maintenance_save') && !adminSqli.text.includes('Admin control'),
        'admin login must not be bypassed by SQL injection');

    // --- D. Replay edit validation ---
    const xss = await edit({ ...editBody, edited_callsign: '<img src=x onerror=alert(1)>' });
    ok(xss.status === 422 && xss.json && xss.json.error === 'invalid_new_callsign',
        'edited callsign with HTML/JS must be rejected with 422 (got ' + xss.status + ')');
    const tooLong = await edit({ ...editBody, from: from - 90000, to });
    ok([410, 422].includes(tooLong.status), 'replay edit range older than 24 h must be rejected (got ' + tooLong.status + ')');
    const clamp = await edit({ ...editBody, altitude_offset: 999999 });
    ok(clamp.status === 200 && clamp.json && clamp.json.ok === true, 'large altitude offset must be clamped, not rejected');
    const clampedRead = await request('/api-replay.php?call=' + encodeURIComponent(seedData.callsign));
    const clamped = clampedRead.json || {};
    ok(clampedRead.status === 200 && Number(clamped.altitude_offset) === 50000,
        'altitude offset must clamp to 50000 (got ' + String(clamped.altitude_offset) + ')');
    const longEdit = await edit({ ...editBody, edited_callsign: 'A'.repeat(80) });
    ok(longEdit.status === 422, 'over-long edited callsign must return 422 (got ' + longEdit.status + ')');

    // --- D2. Boundary / wrong-type hardening (bug hunt turn 1) ---
    const postJson = (urlPath, body) => request(urlPath, {
        method: 'POST', cookie: token, headers: editHeaders, body: JSON.stringify(body),
    });
    const badEdits = [
        ['callsign array', { ...editBody, callsign: [seedData.callsign] }, 422, 'invalid_callsign'],
        ['note array', { ...editBody, note: ['x'] }, 422, 'invalid_note'],
        ['offset 1e309', { ...editBody, altitude_offset: '1e309' }, 422, 'invalid_offset'],
        ['offset NAN', { ...editBody, altitude_offset: 'NAN' }, 422, 'invalid_offset'],
        ['from float', { ...editBody, from: from + 0.9, to: to + 0.9 }, 422, 'invalid_range'],
    ];
    for (const [label, body, status, error] of badEdits) {
        const res = await edit(body);
        ok(res.status === status && res.json && res.json.ok === false && res.json.error === error,
            label + ' wrong type must return a clean JSON error ' + status + ' ' + error +
            ' (got ' + res.status + ' ' + res.text.slice(0, 80) + ')');
    }
    const emojiNote = 'A'.repeat(119) + '😀';
    const emojiEdit = await edit({ ...editBody, altitude_offset: 50000, note: emojiNote });
    ok(emojiEdit.status === 200 && emojiEdit.json && emojiEdit.json.ok === true &&
       Array.from(emojiEdit.json.edit.note).length === 120 && emojiEdit.json.edit.note.endsWith('😀'),
        'long emoji note must stay valid JSON and be clipped by characters (got ' + emojiEdit.status + ' ' + emojiEdit.text.slice(0, 80) + ')');
    const sameEdit = await edit({ ...editBody, altitude_offset: 50000, note: emojiNote });
    ok(sameEdit.status === 200 && sameEdit.json && sameEdit.json.ok === true,
        'saving the same edit twice must stay idempotent (got ' + sameEdit.status + ')');
    const editRows = spawnSync('php', ['-r', '$pdo=new PDO("sqlite:".getenv("ATASOFT_DB_PATH")); $s=$pdo->prepare("SELECT COUNT(*) FROM replay_edits WHERE callsign=?"); $s->execute([$argv[1]]); echo $s->fetchColumn();', 'QAR101'], {
        cwd: root, encoding: 'utf8', env: { ...process.env, ATASOFT_DB_PATH: dbPath },
    });
    ok(Number((editRows.stdout || '').trim()) === 1, 'duplicate edit writes must leave one row (got ' + (editRows.stdout || '').trim() + ')');

    const nowSec = Math.floor(Date.now() / 1000);
    const sampleBase = { x: 1000, y: 2000, altitude: 1000, groundspeed: 200, heading: 90, ts: nowSec };
    const badSampleCall = await postJson('/api-replay.php', { samples: [{ ...sampleBase, callsign: ['QAEDGE'] }] });
    ok(badSampleCall.status === 200 && badSampleCall.json && badSampleCall.json.stored === 0,
        'sample with an array callsign must be skipped with valid JSON (got ' + badSampleCall.status + ' ' + badSampleCall.text.slice(0, 80) + ')');
    const infSample = await postJson('/api-replay.php', { samples: [{ ...sampleBase, callsign: 'QAEDGE', x: '1e309' }] });
    ok(infSample.status === 200 && infSample.json && infSample.json.stored === 0,
        'sample with a non-finite x must be skipped (got ' + infSample.text.slice(0, 80) + ')');
    const hdgSample = await postJson('/api-replay.php', { samples: [{ ...sampleBase, callsign: 'QAHDG', heading: -90, player: 'ab\u0000cd' }] });
    ok(hdgSample.status === 200 && hdgSample.json && hdgSample.json.stored === 1,
        'valid sample with negative heading must store (got ' + hdgSample.status + ' ' + hdgSample.text.slice(0, 80) + ')');
    const sampleRow = spawnSync('php', ['-r', '$pdo=new PDO("sqlite:".getenv("ATASOFT_DB_PATH")); $s=$pdo->prepare("SELECT heading, player FROM flight_tracks WHERE callsign=? ORDER BY ts DESC LIMIT 1"); $s->execute([$argv[1]]); echo json_encode($s->fetch(PDO::FETCH_ASSOC));', 'QAHDG'], {
        cwd: root, encoding: 'utf8', env: { ...process.env, ATASOFT_DB_PATH: dbPath },
    });
    let storedRow = null;
    try { storedRow = JSON.parse((sampleRow.stdout || '').trim()); } catch (_) { storedRow = null; }
    ok(storedRow && Number(storedRow.heading) === 270 && storedRow.player === 'abcd',
        'negative heading must normalize to 270 and NUL must be stripped (got ' + JSON.stringify(storedRow) + ')');
    const unicodeSample = await postJson('/api-replay.php', { samples: [{ ...sampleBase, callsign: 'QAUNI', player: '😀'.repeat(70) }] });
    const unicodeRow = spawnSync('php', ['-r', '$pdo=new PDO("sqlite:".getenv("ATASOFT_DB_PATH")); $s=$pdo->prepare("SELECT player FROM flight_tracks WHERE callsign=? ORDER BY ts DESC LIMIT 1"); $s->execute([$argv[1]]); echo json_encode($s->fetch(PDO::FETCH_ASSOC));', 'QAUNI'], {
        cwd: root, encoding: 'utf8', env: { ...process.env, ATASOFT_DB_PATH: dbPath },
    });
    let uni = null;
    try { uni = JSON.parse((unicodeRow.stdout || '').trim()); } catch (_) { uni = null; }
    ok(unicodeSample.status === 200 && unicodeSample.json && unicodeSample.json.stored === 1 &&
       uni && typeof uni.player === 'string' && Array.from(uni.player).length === 60 && !uni.player.includes('\uFFFD'),
        'unicode player must be clipped by characters without breaking UTF-8 (got ' + JSON.stringify(uni) + ')');

    const badChat = await postJson('/api-chat.php?scope=global', { body: ['x'] });
    ok(badChat.status === 400 && badChat.json && badChat.json.error === 'invalid_body',
        'chat array body must return clean JSON 400 (got ' + badChat.status + ' ' + badChat.text.slice(0, 80) + ')');
    const badTrack = await postJson('/api-track.php', { callsign: ['QAR101'] });
    ok(badTrack.status === 422 && badTrack.json && badTrack.json.error === 'invalid_callsign',
        'track array callsign must return clean JSON 422 (got ' + badTrack.status + ' ' + badTrack.text.slice(0, 80) + ')');

    // --- E. Private paths, traversal, upload surface ---
    for (const privatePath of ['/storage/atc24radar.sqlite', '/inc/auth/bootstrap.php', '/api/config/bootstrap.php', '/tools/dev-router.php']) {
        const res = await request(privatePath);
        ok(res.status === 403 || res.status === 404, `private path must not be served: ${privatePath} (got ${res.status})`);
        ok(!res.text.includes('SQLite format') && !res.text.includes('<?php'), `private path leaked source/data: ${privatePath}`);
    }
    for (const traversal of ['/public/%2e%2e/inc/auth/bootstrap.php', '/public/..%2fstorage%2fatc24radar.sqlite', '/assets/../../storage/atc24radar.sqlite']) {
        const res = await request(traversal);
        ok(res.status === 403 || res.status === 404 || res.status === 400,
            `path traversal must be blocked: ${traversal} (got ${res.status})`);
        ok(!res.text.includes('SQLite format') && !res.text.includes('<?php'), `path traversal leaked data: ${traversal}`);
    }
    const uploadProbe = await fetch(origin + '/api-replay.php', {
        method: 'POST',
        headers: { 'Content-Type': 'multipart/form-data; boundary=----qa' },
        body: '------qa\r\nContent-Disposition: form-data; name="file"; filename="qa.php"\r\nContent-Type: application/octet-stream\r\n\r\n<?php echo 1;\r\n------qa--\r\n',
    });
    ok([400, 401, 403, 415, 422].includes(uploadProbe.status),
        'multipart file upload to the replay API must be rejected (got ' + uploadProbe.status + ')');

    // --- E2. Authenticated upload size / filename probes ---
    const bigJson = JSON.stringify({ ...editBody, edited_callsign: 'BIG', altitude_offset: 500, note: 'A'.repeat(1100000) });
    const bigJsonRes = await request('/api-replay.php', {
        method: 'POST', cookie: token, headers: editHeaders, body: bigJson,
    });
    ok(bigJsonRes.status === 413, 'oversized replay POST must return 413 (got ' + bigJsonRes.status + ')');
    const specialName = '../../public/qa-special-ü.php';
    const specialBody = `--qa\r\nContent-Disposition: form-data; name="file"; filename="${specialName}"\r\nContent-Type: application/octet-stream\r\n\r\n<?php echo 1;\r\n--qa--\r\n`;
    const specialRes = await request('/api-replay.php', {
        method: 'POST', cookie: token,
        headers: { ...editHeaders, 'Content-Type': 'multipart/form-data; boundary=qa' },
        body: specialBody,
    });
    ok([400, 401, 403, 413, 415, 422].includes(specialRes.status),
        'upload with a traversal/unicode filename must be rejected (got ' + specialRes.status + ')');
    ok(!fs.existsSync(path.join(root, 'public/qa-special-ü.php')) && !fs.existsSync(path.join(root, 'storage/qa-special-ü.php')) &&
       !fs.existsSync(path.join(tmp, 'qa-special-ü.php')),
        'upload probe must not write a file from the submitted filename');
    const largeMultipart = `--qa\r\nContent-Disposition: form-data; name="file"; filename="../../public/qa-large.php"\r\nContent-Type: application/octet-stream\r\n\r\n` + 'B'.repeat(1100000) + '\r\n--qa--\r\n';
    const largeUpload = await request('/api-replay.php', {
        method: 'POST', cookie: token,
        headers: { ...editHeaders, 'Content-Type': 'multipart/form-data; boundary=qa' },
        body: largeMultipart,
    });
    ok([400, 401, 403, 413, 415, 422].includes(largeUpload.status) &&
       !fs.existsSync(path.join(root, 'public/qa-large.php')) && !fs.existsSync(path.join(root, 'storage/qa-large.php')),
        'oversized multipart upload must be rejected and must not write a file (got ' + largeUpload.status + ')');

    // --- G. Admin privilege escalation and admin session fixation ---
    const adminGet = await request('/admin.php', { cookie: token });
    ok(adminGet.status === 200 && !adminGet.text.includes('maintenance_save'),
        'a normal account cookie must not open the admin panel');
    const adminEscalate = await request('/admin.php', {
        method: 'POST', cookie: token,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin },
        body: 'action=maintenance_save&maintenance_enabled=1&maintenance_reason=hacked&maintenance_eta=&csrf=' + csrf,
    });
    ok(adminEscalate.status !== 200 || !adminEscalate.text.includes('maintenance_save'),
        'normal account POST to admin action must not reach the admin panel');
    ok(!fs.existsSync(maintenancePath), 'normal account admin POST must not write maintenance state');
    const plantedAdmin = 'qa-fixated-admin-session';
    const adminLogin = await request('/admin.php', {
        method: 'POST', rawCookie: `PHPSESSID=${plantedAdmin}`,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Forwarded-Proto': 'https' },
        body: 'password=' + encodeURIComponent(adminPassword),
    });
    const adminCookie = adminLogin.setCookies.filter((line) => /^PHPSESSID=/i.test(line)).pop() || '';
    const adminCookieLower = adminCookie.toLowerCase();
    ok([200, 302, 303].includes(adminLogin.status) && adminCookie !== '' && !adminCookie.includes(plantedAdmin),
        'admin login must rotate a pre-login PHPSESSID (got ' + adminLogin.status + ' set-cookie=' + adminCookie.slice(0, 80) + ')');
    ok(adminCookieLower.includes('httponly') && adminCookieLower.includes('secure') && adminCookieLower.includes('samesite=lax'),
        'admin session cookie must be HttpOnly, Secure and SameSite=Lax: ' + adminCookie);
    const adminNewId = (adminCookie.match(/^PHPSESSID=([^;]+)/i) || [])[1] || '';
    const adminPlantedGet = await request('/admin.php', { rawCookie: `PHPSESSID=${plantedAdmin}` });
    ok(!adminPlantedGet.text.includes('maintenance_save'), 'a pre-login admin session id must not become authenticated');
    const adminAuthedGet = await request('/admin.php', { rawCookie: `PHPSESSID=${adminNewId}` });
    ok(adminNewId !== '' && adminAuthedGet.status === 200 && adminAuthedGet.text.includes('maintenance_save'),
        'the regenerated admin session must open the admin panel (status=' + adminAuthedGet.status + ' loc=' + (adminAuthedGet.headers.get('location') || '') + ' id=' + adminNewId + ' loginCookies=' + adminLogin.setCookies.join(' | ').slice(0, 240) + ')');

    // --- H. Replay edit ownership ---
    const headers2 = { ...editHeaders, 'X-ATASOFT-CSRF': extra.csrf };
    const editAs2 = (body) => request('/api-replay.php', {
        method: 'POST', cookie: extra.token, headers: headers2, body: JSON.stringify(body),
    });
    const foreignOverwrite = await editAs2({ ...editBody, edited_callsign: 'HACKED', altitude_offset: -999 });
    ok(foreignOverwrite.status === 403 && foreignOverwrite.json && foreignOverwrite.json.error === 'edit_forbidden',
        'another account must not overwrite a replay edit (got ' + foreignOverwrite.status + ' ' + foreignOverwrite.text.slice(0, 80) + ')');
    const foreignDelete = await editAs2({ ...editBody, edited_callsign: '', altitude_offset: 0 });
    ok(foreignDelete.status === 403 && foreignDelete.json && foreignDelete.json.error === 'edit_forbidden',
        'another account must not delete a replay edit (got ' + foreignDelete.status + ' ' + foreignDelete.text.slice(0, 80) + ')');
    const foreignOverlap = await editAs2({ ...editBody, from: from - 10, edited_callsign: 'OVERLAP' });
    ok(foreignOverlap.status === 403 && foreignOverlap.json && foreignOverlap.json.error === 'edit_forbidden',
        'another account must not overlap an existing replay edit range (got ' + foreignOverlap.status + ')');
    const foreignRead = await request('/api-replay.php?call=' + encodeURIComponent(seedData.callsign));
    ok(foreignRead.status === 200 && foreignRead.json && Number(foreignRead.json.altitude_offset) === 50000 &&
       foreignRead.json.edited_callsign === 'QAR202',
        'foreign edit attempts must leave the owner edit intact (got ' + String(foreignRead.json && foreignRead.json.edited_callsign) + '/' + String(foreignRead.json && foreignRead.json.altitude_offset) + ')');
    const ownerUpdate = await edit({ ...editBody, edited_callsign: 'QAR203', altitude_offset: 600 });
    ok(ownerUpdate.status === 200 && ownerUpdate.json && ownerUpdate.json.ok === true,
        'the edit owner must still be able to update the edit (got ' + ownerUpdate.status + ')');

    // --- I. CSRF tokens and Origin on other write endpoints ---
    const boardBody = JSON.stringify({ action: 'set', key: 'TESTSEC', by: '', fields: { dep: 'IRFD', arr: 'ITKO', type: 'A320' } });
    const boardNoCsrf = await request('/flightboard.php', {
        method: 'POST', cookie: token,
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: boardBody,
    });
    ok(boardNoCsrf.status === 403 && boardNoCsrf.json && boardNoCsrf.json.error === 'csrf_failed',
        'flightboard POST without CSRF must return 403 csrf_failed (got ' + boardNoCsrf.status + ' ' + boardNoCsrf.text.slice(0, 80) + ')');
    const boardNoOrigin = await request('/flightboard.php', {
        method: 'POST', cookie: token,
        headers: { 'Content-Type': 'application/json' },
        body: boardBody,
    });
    ok(boardNoOrigin.status === 403 && !(boardNoOrigin.json && boardNoOrigin.json.ok),
        'flightboard POST with neither Origin nor Referer must be refused (got ' + boardNoOrigin.status + ')');
    const boardEvilOrigin = await request('/flightboard.php', {
        method: 'POST', cookie: token,
        headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example', 'X-ATASOFT-CSRF': csrf },
        body: boardBody,
    });
    ok(boardEvilOrigin.status === 403, 'flightboard POST from a foreign Origin must return 403 (got ' + boardEvilOrigin.status + ')');
    const boardGood = await request('/flightboard.php', {
        method: 'POST', cookie: token,
        headers: { 'Content-Type': 'application/json', Origin: origin, 'X-ATASOFT-CSRF': csrf },
        body: boardBody,
    });
    ok(boardGood.status === 200 && boardGood.json && boardGood.json.ok === true,
        'flightboard POST with Origin and CSRF must succeed (got ' + boardGood.status + ' ' + boardGood.text.slice(0, 80) + ')');
    const playgroundEvil = await request('/api/playground', {
        method: 'POST', cookie: token,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://evil.example' },
        body: `action=revoke&access_id=0&csrf=${csrf}`,
    });
    ok(playgroundEvil.status === 403, 'playground POST from a foreign Origin must return 403 (got ' + playgroundEvil.status + ')');
    const verifyEvil = await request('/verify.php', {
        method: 'POST', cookie: extra.token3,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://evil.example' },
        body: 'csrf=invalid',
    });
    ok(verifyEvil.status === 403, 'verify POST from a foreign Origin must return 403 (got ' + verifyEvil.status + ')');
    const desktopState = 'a1b2c3d4e5f60718a1b2c3d4e5f60718';
    const desktopChallenge = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const desktopPage = `/desktop-auth.php?state=${desktopState}&challenge=${desktopChallenge}&device=QA%20PC`;
    const desktopGet = await request(desktopPage, { cookie: token });
    ok(desktopGet.status === 200, 'desktop-auth page must open for a signed-in account (got ' + desktopGet.status + ')');
    const desktopEvil = await request(desktopPage, {
        method: 'POST', cookie: token,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://evil.example' },
        body: `csrf=${csrf}`,
    });
    ok(desktopEvil.status === 403 && !desktopEvil.text.includes('atc24radar://auth?code='),
        'desktop-auth POST from a foreign Origin must return 403 and must not authorize the device (got ' + desktopEvil.status + ' body=' + desktopEvil.text.replace(/\s+/g, ' ').slice(0, 180) + ')');
    const desktopGood = await request(desktopPage, {
        method: 'POST', cookie: token,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin },
        body: `csrf=${csrf}`,
    });
    ok(desktopGood.status === 200 && desktopGood.text.includes('atc24radar://auth?code='),
        'desktop-auth POST with Origin and CSRF must authorize the device (got ' + desktopGood.status + ' body=' + desktopGood.text.replace(/\s+/g, ' ').slice(0, 180) + ')' );

    // --- J. Sequential-id / IDOR probing ---
    const otherApp = await request('/api/my-apps?app=' + extra.app_id, { cookie: extra.token });
    ok(otherApp.status === 200 && !otherApp.text.includes('QA Private App') && !otherApp.text.includes('qa-private.example'),
        'another account must not see a private API application by id');
    const ownerApp = await request('/api/my-apps?app=' + extra.app_id, { cookie: token });
    ok(ownerApp.status === 200 && ownerApp.text.includes('QA Private App'),
        'the application owner must still see their own application');
    let guessedLeak = false;
    for (let guessId = 1; guessId <= 6; guessId++) {
        const guessed = await request('/api/my-apps?app=' + guessId, { cookie: extra.token });
        if (guessed.text.includes('QA Private App') || guessed.text.includes('qa-private.example')) guessedLeak = true;
    }
    ok(!guessedLeak, 'sequential application ids must not expose another account application');

    // --- K. Custom session cookie attributes, planted pre-login cookie, logout CSRF ---
    const plantedSession = await request('/api-session.php', { cookie: '0'.repeat(64) });
    ok(plantedSession.status === 401, 'a planted pre-login session cookie must not authenticate');
    const logoutNoCsrf = await request('/logout.php', {
        method: 'POST', cookie: extra.token,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin },
        body: 'csrf=',
    });
    ok(logoutNoCsrf.status === 403, 'logout POST without CSRF must return 403 (got ' + logoutNoCsrf.status + ')');
    const stillSignedIn = await request('/api-session.php', { cookie: extra.token });
    ok(stillSignedIn.status === 200, 'a refused logout must keep the session valid');
    const logoutOk = await request('/logout.php', {
        method: 'POST', cookie: extra.token,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin, 'X-Forwarded-Proto': 'https' },
        body: `csrf=${extra.csrf}`,
    });
    const clearCookie = logoutOk.setCookies.find((line) => /^atasoft_session=/i.test(line)) || '';
    const clearLower = clearCookie.toLowerCase();
    ok(logoutOk.status === 302 && clearCookie !== '', 'valid logout must clear the session cookie (got ' + logoutOk.status + ' set-cookie=' + clearCookie.slice(0, 80) + ')');
    ok(clearLower.includes('httponly') && clearLower.includes('secure') && clearLower.includes('samesite=lax'),
        'session cookie must be HttpOnly, Secure and SameSite=Lax: ' + clearCookie);
    const afterLogout = await request('/api-session.php', { cookie: extra.token });
    ok(afterLogout.status === 401, 'the session token must stop working after logout');
}

// --- F. Static upload and notepad input handling ---
{
    const phpFiles = [];
    const walk = (dir) => {
        for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
            if (['vendor', 'node_modules', '.git', 'storage', 'legacy-node-backend', '.cloud-attachments'].includes(entry.name)) continue;
            const rel = dir + '/' + entry.name;
            if (entry.isDirectory()) walk(rel);
            else if (entry.name.endsWith('.php')) phpFiles.push(rel);
        }
    };
    walk('.');
    const uploadHandlers = phpFiles.filter((file) => /\bmove_uploaded_file\s*\(/.test(fs.readFileSync(path.join(root, file), 'utf8')));
    ok(uploadHandlers.length === 0, 'unexpected file upload handler(s): ' + uploadHandlers.join(', '));
    const htaccess = fs.readFileSync(path.join(root, '.htaccess'), 'utf8');
    ok(/Require all denied|Deny from all/i.test(htaccess), '.htaccess does not deny direct access to private paths');
    const notepad = fs.readFileSync(path.join(root, 'src/notepad.js'), 'utf8');
    ok(!/innerHTML\s*=/.test(notepad), 'notepad.js must not write innerHTML');
    ok(/\.value\s*=/.test(notepad) && /textContent\s*=/.test(notepad),
        'notepad.js must render drafts through input.value/textContent');
    ok(!/\beval\s*\(|new Function\b/.test(notepad), 'notepad.js must not evaluate text');
    ok(!/fetch\s*\(|XMLHttpRequest|sendBeacon/.test(notepad), 'notepad.js must not send drafts over the network');
    ok(/atc24\.notepad\.v10/.test(notepad) && /NOTEPAD_KEY\s*\+\s*':'\s*\+\s*station/.test(notepad),
        'notepad storage key is not namespaced per station');
}

if (php && !php.killed) php.kill();
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* best effort */ }
if (failures.length) {
    console.log(`FAIL (${failures.length}) of ${checks} live security checks\n`);
    for (const failure of failures) console.log('  - ' + failure);
    process.exit(1);
}
console.log(`PASS (${checks} live security checks)`);
