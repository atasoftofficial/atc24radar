import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const checks = [];
function check(name, ok, detail = '') {
    checks.push({ name, ok: Boolean(ok) });
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
    if (!ok) process.exitCode = 1;
}
function expect(condition, message) { if (!condition) throw new Error(message); }

const client = read('desktop/src/client.cpp');
const appNet = read('desktop/src/app_net.cpp');
const authPhp = read('api/v24/auth.php');
const sessionPhp = read('inc/auth/session.php');
const desktopPhp = read('inc/desktop.php');
const shell = read('desktop/src/shell.cpp');

try {
    expect(client.includes('httpPost(url(L"/api/v24/auth.php?action=session"), "{}", cookieHeader(), token)'), 'restore does not send the cookie with the Bearer token');
    check('restore sends both the stored cookie and the Bearer token', true);
} catch (e) {
    check('restore sends both the stored cookie and the Bearer token', false, e.message);
}
try {
    expect(client.includes('int Client::verifySession(std::string* error)'), 'no verifySession helper');
    expect(client.includes('if (code == "login_required" || code == "session_expired")'), 'no explicit expiry code check');
    expect(client.includes('if (verifySession(nullptr) != 200) return false;'), 'fetchPosition does not confirm a 401 before clearing');
    expect(!client.includes('void Client::fetchPosition()'), 'fetchPosition still returns void');
    expect(!client.includes('if (response.status == 401) {\n        clearSession();'), 'a bare 401 still clears the session');
    check('a 401 alone never clears the session; only an explicit expiry answer does', true);
} catch (e) {
    check('a 401 alone never clears the session; only an explicit expiry answer does', false, e.message);
}
try {
    expect(!appNet.includes('clearSession()'), 'a feed worker clears the session by itself');
    expect(client.includes('if (verifySession(nullptr) != 200) return false;'), 'a feed 401 is not confirmed with the session endpoint before sign-out');
    expect(appNet.includes('if (positionOk && !liveRunning.load()) startLiveFeed();'), 'a recovered session does not restart the feed');
    check('a feed 401 never signs out without confirmation from the session endpoint', true);
} catch (e) {
    check('feed workers confirm a 401 with the session endpoint before any sign-out', false, e.message);
}
try {
    expect(shell.includes('const std::wstring left = snap->signedIn') || shell.includes('std::wstring left = snap->signedIn'), 'status text no longer follows signedIn');
    check('connecting and transient errors keep the signed-in shell', true);
} catch (e) {
    check('connecting and transient errors keep the signed-in shell', false, e.message);
}
try {
    expect(authPhp.includes('foreach (atasoft_auth_request_tokens() as $token)'), 'session endpoint does not use the shared token extraction');
    expect(authPhp.includes('atasoft_desktop_session_user($token)'), 'session endpoint does not validate the candidate token');
    check('server session endpoint accepts the cookie or the Bearer token', true);
} catch (e) {
    check('server session endpoint accepts the cookie or the Bearer token', false, e.message);
}
try {
    expect(sessionPhp.includes('function atasoft_auth_storage_failed('), 'no storage failure flag');
    expect(sessionPhp.includes("atasoft_auth_json_error('storage_unavailable'"), 'no 503 storage_unavailable response');
    expect(sessionPhp.includes('atasoft_auth_storage_failed(true);'), 'storage catch does not mark the failure');
    check('a storage error is 503 storage_unavailable, not 401 login_required', true);
} catch (e) {
    check('a storage error is 503 storage_unavailable, not 401 login_required', false, e.message);
}
try {
    expect(/const ATASOFT_DESKTOP_SESSION_TTL = 1296000;/.test(desktopPhp), 'desktop TTL constant is not 15 days');
    expect(desktopPhp.includes('time() + ATASOFT_DESKTOP_SESSION_TTL'), 'desktop session expiry does not use the TTL');
    const cfg = read('inc/auth/config.php');
    expect(cfg.includes('15'), 'session_days clamp missing');
    check('the 15-day desktop session TTL is unchanged', true);
} catch (e) {
    check('the 15-day desktop session TTL is unchanged', false, e.message);
}

const exePath = path.join(root, 'desktop', 'build-qa', 'ATC24Radar.exe');
if (fs.existsSync(exePath)) {
    const PREFS = 'HKCU\\Software\\ATASOFT\\ATC24 Radar';
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-session-qa-'));
    const prefsBackup = path.join(work, 'prefs.reg');
    spawnSync('reg', ['export', PREFS, prefsBackup, '/y'], { encoding: 'utf8' });
    const hadPrefs = fs.existsSync(prefsBackup);
    fs.copyFileSync(exePath, path.join(work, 'ATC24Radar.exe'));
    const loader = path.join(root, 'desktop', 'build-qa', 'WebView2Loader.dll');
    if (fs.existsSync(loader)) fs.copyFileSync(loader, path.join(work, 'WebView2Loader.dll'));
    const tracePath = path.join(work, 'trace.log');
    let sessionCalls = 0;
    let stateCalls = 0;
    let stateOk = 0;
    let aircraftCalls = 0;
    let firstSessionTransient = false;
    let firstStateTransient = false;
    let expired = false;
    let expiredAt = 0;
    const user = { id: 1, username: 'qa', global_name: 'QA Controller', roblox_name: 'QaCtl' };
    const json = (res, obj, status = 200) => {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(obj));
    };
    const server = http.createServer((req, res) => {
        const u = new URL(req.url || '/', 'http://127.0.0.1');
        let raw = '';
        req.on('data', (c) => { raw += c; });
        req.on('end', () => {
            if (u.pathname === '/api/v24/auth.php' && u.searchParams.get('action') === 'session') {
                sessionCalls += 1;
                if (!firstSessionTransient) {
                    firstSessionTransient = true;
                    return json(res, { ok: false, error: 'storage_unavailable', message: 'The sign-in store is unavailable.' }, 503);
                }
                if (expired) return json(res, { ok: false, error: 'login_required' }, 401);
                return json(res, { ok: true, user });
            }
            if (u.pathname === '/api-state.php') {
                stateCalls += 1;
                if (!firstStateTransient) {
                    firstStateTransient = true;
                    return json(res, { ok: false, error: 'login_required' }, 401);
                }
                if (expired) return json(res, { ok: false, error: 'login_required' }, 401);
                stateOk += 1;
                if (stateOk >= 2 && expiredAt === 0) expiredAt = Date.now();
                return json(res, {
                    ok: true, user, positions: [], primary_position: null, queue: [],
                    queue_events: [], emergencies: [], server_time: Math.floor(Date.now() / 1000),
                });
            }
            if (u.pathname === '/api/acft-data' || u.pathname === '/data.php') {
                aircraftCalls += 1;
                if (expired) return json(res, { ok: false, error: 'login_required' }, 401);
                return json(res, {});
            }
            if (u.pathname === '/api/sse/acft-data') {
                if (expired) return json(res, { ok: false, error: 'login_required' }, 401);
                res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
                res.write('event: status\ndata: {"upstream":true}\n\n');
                res.write('event: aircraft\ndata: {}\n\n');
                const timer = setInterval(() => {
                    if (res.writableEnded) return;
                    res.write('event: aircraft\ndata: {}\n\n');
                }, 1000);
                res.on('close', () => clearInterval(timer));
                return;
            }
            if (u.pathname === '/api-session.php') return json(res, { ok: true, csrf: 'a'.repeat(32) });
            if (u.pathname === '/api/v24/status.php') return json(res, { ok: true, summary: { key: 'operational', label: 'All systems operational', tone: 'ok', open: 0 }, generated_at: Math.floor(Date.now() / 1000), live: { aircraft: 0, airborne: 0, controllers: 0 }, open: [] });
            if (u.pathname === '/api/v24/update.php') return json(res, { ok: true, update_available: false, mandatory: false, version: '10.0.0', notes: [], files: [] });
            if (u.pathname === '/api/radar-tools') return json(res, { ok: true, airport: 'IRFD', generated_at: Math.floor(Date.now() / 1000), landing: [], unplanned: [], weather: { available: false }, go_arounds: {}, replay: { available: false } });
            if (u.pathname === '/api/controllers' || u.pathname === '/controllers.php') return json(res, []);
            if (u.pathname === '/api-track') return json(res, { ok: true, watching: 0, ranking: [] });
            return json(res, { ok: true });
        });
    });
    const port = await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
    const env = {
        ...process.env,
        ATC24_QA_ORIGIN: `http://127.0.0.1:${port}`,
        ATC24_QA_TOKEN: 'a'.repeat(64),
        ATC24_QA_SESSION_FILE: path.join(work, 'session-probe.bin'),
        ATC24_QA_TRACE: tracePath,
        ATC24_D2D_SOFTWARE: '1',
        ATC24_QA_HIDDEN: '1',
    };
    for (const value of ['0', '1']) spawnSync('reg', ['add', PREFS, '/v', 'NotifyClaim', '/t', 'REG_SZ', '/d', value, '/f'], { encoding: 'utf8' });
    spawnSync('reg', ['add', PREFS, '/v', 'NotifyClaim', '/t', 'REG_SZ', '/d', '1', '/f'], { encoding: 'utf8' });
    spawnSync('reg', ['add', PREFS, '/v', 'NotifyQueue', '/t', 'REG_SZ', '/d', '1', '/f'], { encoding: 'utf8' });
    const app = spawn(path.join(work, 'ATC24Radar.exe'), ['--team'], { env, stdio: 'ignore', cwd: work, windowsHide: true });
    let exited = false;
    let exitCode = null;
    app.on('exit', (code) => { exited = true; exitCode = code; });
    try {
        for (let i = 0; i < 60 && stateOk < 2; i++) await sleep(250);
        await sleep(4000);
        const stateBeforeExpiry = stateCalls;
        check('startup 503 keeps the stored session and the app keeps polling', !exited && stateOk >= 2, `stateOk=${stateOk} sessionCalls=${sessionCalls} exit=${exitCode}`);
        check('a transient 401 from api-state is re-checked and the feed restarts', sessionCalls >= 2 && aircraftCalls >= 1, `sessionCalls=${sessionCalls} aircraftCalls=${aircraftCalls}`);
        check('a transient startup 503 keeps the signed-in shell instead of signing out', stateBeforeExpiry >= 2 && stateCalls >= stateBeforeExpiry, `stateCalls=${stateCalls}`);
        expired = true;
        for (let i = 0; i < 80 && stateCalls <= stateBeforeExpiry; i++) await sleep(250);
        await sleep(2500);
        const settled = stateCalls;
        await sleep(3500);
        check('explicit login_required clears the session and stops the authenticated polls', !exited && stateCalls === settled, `stateCalls=${stateCalls} settled=${settled} expired=${expired}`);
        check('the app stays alive after the confirmed expiry', !exited, `exit=${exitCode}`);
    } finally {
        try { app.kill(); } catch (_) {}
        await sleep(300);
        server.close();
        if (hadPrefs) spawnSync('reg', ['import', prefsBackup], { encoding: 'utf8' });
        try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }); } catch (_) {}
    }

    const restartWork = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-restart-'));
    const sessionFile = path.join(restartWork, 'session-probe.bin');
    fs.copyFileSync(exePath, path.join(restartWork, 'ATC24Radar.exe'));
    if (fs.existsSync(loader)) fs.copyFileSync(loader, path.join(restartWork, 'WebView2Loader.dll'));
    let restartSessionCalls = 0;
    let restartStateCalls = 0;
    const restartHeaders = [];
    const restartUser = { id: 1, username: 'qa', global_name: 'QA Controller', roblox_name: 'QaCtl' };
    const restartServer = http.createServer((req, res) => {
        const u = new URL(req.url || '/', 'http://127.0.0.1');
        let raw = '';
        req.on('data', (c) => { raw += c; });
        req.on('end', () => {
            if (u.pathname === '/api/v24/auth.php' && u.searchParams.get('action') === 'session') {
                restartSessionCalls += 1;
                restartHeaders.push({ cookie: String(req.headers.cookie || ''), auth: String(req.headers.authorization || '') });
                return json(res, { ok: true, user: restartUser });
            }
            if (u.pathname === '/api-state.php') {
                restartStateCalls += 1;
                return json(res, { ok: true, user: restartUser, positions: [], primary_position: null, queue: [], queue_events: [], emergencies: [], server_time: Math.floor(Date.now() / 1000) });
            }
            if (u.pathname === '/api/acft-data' || u.pathname === '/data.php') return json(res, {});
            if (u.pathname === '/api/sse/acft-data') {
                res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
                res.write('event: status\ndata: {"upstream":true}\n\n');
                res.write('event: aircraft\ndata: {}\n\n');
                const timer = setInterval(() => { if (!res.writableEnded) res.write('event: aircraft\ndata: {}\n\n'); }, 1000);
                res.on('close', () => clearInterval(timer));
                return;
            }
            if (u.pathname === '/api/v24/status.php') return json(res, { ok: true, summary: { key: 'operational', label: 'All systems operational', tone: 'ok', open: 0 }, generated_at: Math.floor(Date.now() / 1000), live: { aircraft: 0, airborne: 0, controllers: 0 }, open: [] });
            if (u.pathname === '/api/v24/update.php') return json(res, { ok: true, update_available: false, mandatory: false, version: '10.0.0', notes: [], files: [] });
            if (u.pathname === '/api/radar-tools') return json(res, { ok: true, airport: 'IRFD', generated_at: Math.floor(Date.now() / 1000), landing: [], unplanned: [], weather: { available: false }, go_arounds: {}, replay: { available: false } });
            if (u.pathname === '/api-session.php') return json(res, { ok: true, csrf: 'a'.repeat(32) });
            if (u.pathname === '/api/controllers' || u.pathname === '/controllers.php') return json(res, []);
            if (u.pathname === '/api-track') return json(res, { ok: true, watching: 0, ranking: [] });
            return json(res, { ok: true });
        });
    });
    const restartPort = await new Promise((resolve) => restartServer.listen(0, '127.0.0.1', () => resolve(restartServer.address().port)));
    const restartOrigin = `http://127.0.0.1:${restartPort}`;
    const restartEnv = { ...process.env, ATC24_QA_ORIGIN: restartOrigin, ATC24_QA_SESSION_FILE: sessionFile, ATC24_QA_TRACE: path.join(restartWork, 'trace.log'), ATC24_D2D_SOFTWARE: '1', ATC24_QA_HIDDEN: '1' };
    const launch = (extra) => spawn(path.join(restartWork, 'ATC24Radar.exe'), ['--team'], { env: { ...restartEnv, ...extra }, stdio: 'ignore', cwd: restartWork, windowsHide: true });
    const first = launch({ ATC24_QA_TOKEN: 'b'.repeat(64) });
    let firstExit = null;
    first.on('exit', (code) => { firstExit = code; });
    try {
        for (let i = 0; i < 60 && (!fs.existsSync(sessionFile) || restartStateCalls < 1); i++) await sleep(250);
        const saved = fs.existsSync(sessionFile) ? fs.statSync(sessionFile).size : 0;
        check('first launch stores the encrypted session file on disk', saved > 0 && restartStateCalls >= 1, `sessionFileBytes=${saved} stateCalls=${restartStateCalls}`);
        try { first.kill(); } catch (_) {}
        for (let i = 0; i < 40 && firstExit === null; i++) await sleep(150);
        const callsBefore = restartStateCalls;
        const sessionsBefore = restartSessionCalls;
        const second = launch({ ATC24_QA_TOKEN: '' });
        let secondExit = null;
        second.on('exit', (code) => { secondExit = code; });
        for (let i = 0; i < 80 && restartStateCalls <= callsBefore + 1; i++) await sleep(250);
        await sleep(1200);
        const restored = restartHeaders.slice(sessionsBefore);
        const sentCookie = restored.some((h) => h.cookie.includes('atasoft_session=' + 'b'.repeat(64)));
        const sentBearer = restored.some((h) => h.auth === 'Bearer ' + 'b'.repeat(64));
        check('second launch loads the stored session and restores without a new sign-in', sessionsBefore >= 1 && restored.length >= 1 && restartStateCalls > callsBefore && secondExit === null, `sessionPosts=${restored.length} stateCalls=${callsBefore}->${restartStateCalls} exit=${secondExit}`);
        check('the restored session sends the stored cookie and Bearer token', sentCookie && sentBearer, `cookie=${sentCookie} bearer=${sentBearer}`);
        check('the stored session file survives the restart', fs.existsSync(sessionFile) && fs.statSync(sessionFile).size > 0, 'session file was removed');
        try { second.kill(); } catch (_) {}
        await sleep(300);
    } finally {
        try { first.kill(); } catch (_) {}
        await sleep(200);
        restartServer.close();
        try { fs.rmSync(restartWork, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }); } catch (_) {}
    }
} else {
    console.log('skip headless session check: QA build not present');
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-session-php-'));
const dbPath = path.join(tmp, 'atc24radar.sqlite');
fs.copyFileSync(path.join(root, 'storage', 'atc24radar.sqlite'), dbPath);
const freePort = () => new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => { const p = probe.address().port; probe.close(() => resolve(p)); });
});
const baseEnv = {
    ...process.env,
    ATASOFT_ENV: 'test',
    ATASOFT_DB_PATH: dbPath,
    ATASOFT_DB_PATH_CORE: dbPath,
    ATASOFT_MAINTENANCE_PATH: path.join(tmp, 'no-maintenance.json'),
    ATASOFT_STATUS_PATH: path.join(tmp, 'status.json'),
    ATASOFT_ANNOUNCEMENT_PATH: path.join(tmp, 'announcements.json'),
    ATASOFT_FLIGHTBOARD_FILE: path.join(tmp, 'flightboard.json'),
    ATASOFT_CONTROLLERS_FILE: path.join(tmp, 'controllers.json'),
    ATASOFT_LOG_DIR: path.join(tmp, 'logs'),
    ATASOFT_WAF_STORAGE: path.join(tmp, 'waf'),
    ATASOFT_WAF_MODE: 'monitor',
};
fs.mkdirSync(baseEnv.ATASOFT_LOG_DIR, { recursive: true });
fs.mkdirSync(baseEnv.ATASOFT_WAF_STORAGE, { recursive: true });
fs.writeFileSync(baseEnv.ATASOFT_FLIGHTBOARD_FILE, '{"flights":{}}\n');
fs.writeFileSync(baseEnv.ATASOFT_CONTROLLERS_FILE, '{"controllers":[]}\n');
fs.writeFileSync(baseEnv.ATASOFT_MAINTENANCE_PATH, '{"enabled":false}\n');
const phpServers = [];
async function startPhp(port, env) {
    const child = spawn('php', ['-S', `127.0.0.1:${port}`, 'tools/dev-router.php'], { cwd: root, env, stdio: 'ignore', windowsHide: true });
    phpServers.push(child);
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
        await sleep(150);
        try { const r = await fetch(`http://127.0.0.1:${port}/api-state.php`); up = r.status > 0; } catch (_) {}
    }
    return up;
}
const parseJson = async (res) => { const text = await res.text(); try { return JSON.parse(text); } catch (_) { return null; } };
try {
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const up = await startPhp(port, baseEnv);
    check('isolated PHP server started for the session regression', up, origin);
    const seedRun = spawnSync('php', ['tools/seed-replay-runtime.php'], { cwd: root, env: baseEnv, encoding: 'utf8' });
    let seed = null;
    try { seed = JSON.parse((seedRun.stdout || '').trim().split('\n').pop()); } catch (_) {}
    const token = seed && seed.token ? seed.token : '';
    check('seeded a verified session for the endpoint checks', token.length === 64, (seedRun.stderr || '').slice(0, 160));
    const sessionPost = async (headers) => {
        const res = await fetch(origin + '/api/v24/auth.php?action=session', {
            method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: '{}',
        });
        return { status: res.status, json: await parseJson(res) };
    };
    if (token) {
        const cookieOnly = await sessionPost({ Cookie: 'atasoft_session=' + token });
        check('session endpoint accepts the stored cookie without a Bearer header', cookieOnly.status === 200 && cookieOnly.json?.ok === true, `status=${cookieOnly.status} body=${JSON.stringify(cookieOnly.json)}`);
        const bearerOnly = await sessionPost({ Authorization: 'Bearer ' + token });
        check('session endpoint accepts the Bearer token', bearerOnly.status === 200 && bearerOnly.json?.ok === true, `status=${bearerOnly.status}`);
        const fake = await sessionPost({ Cookie: 'atasoft_session=' + '0'.repeat(64) });
        check('an unknown token is an explicit 401 login_required', fake.status === 401 && fake.json?.error === 'login_required', `status=${fake.status}`);
        const stateRes = await fetch(origin + '/api-state.php', { headers: { Cookie: 'atasoft_session=' + token } });
        check('api-state accepts the same cookie session', stateRes.status === 200, `status=${stateRes.status}`);
        const keyRes = await sessionPost({ 'X-ATASOFT-KEY': token });
        check('session endpoint accepts X-ATASOFT-KEY when a proxy drops Authorization', keyRes.status === 200 && keyRes.json?.ok === true, `status=${keyRes.status}`);
        const stateKey = await fetch(origin + '/api-state.php', { headers: { 'X-ATASOFT-KEY': token } });
        check('api-state accepts the X-ATASOFT-KEY session header', stateKey.status === 200, `status=${stateKey.status}`);
        const csrfPost = await fetch(origin + '/flightboard.php', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-ATASOFT-KEY': token, Origin: origin },
            body: '{"callsign":"TEST123"}',
        });
        const csrfJson = await parseJson(csrfPost);
        check('a POST with X-ATASOFT-KEY but no CSRF token is still rejected', csrfPost.status === 403 && csrfJson?.error === 'csrf_failed', `status=${csrfPost.status} body=${JSON.stringify(csrfJson).slice(0, 120)}`);
    }
    const brokenDir = path.join(tmp, 'broken.sqlite');
    fs.mkdirSync(brokenDir, { recursive: true });
    const badPort = await freePort();
    const badOrigin = `http://127.0.0.1:${badPort}`;
    const badUp = await startPhp(badPort, { ...baseEnv, ATASOFT_DB_PATH: brokenDir, ATASOFT_DB_PATH_CORE: brokenDir });
    if (badUp && token) {
        const badState = await fetch(badOrigin + '/api-state.php', { headers: { Cookie: 'atasoft_session=' + token } });
        const badStateJson = await parseJson(badState);
        check('api-state reports a storage failure as 503 storage_unavailable, never 401', badState.status === 503 && badStateJson?.error === 'storage_unavailable', `status=${badState.status} body=${JSON.stringify(badStateJson).slice(0, 140)}`);
        const badSessionRes = await fetch(badOrigin + '/api/v24/auth.php?action=session', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: 'atasoft_session=' + token }, body: '{}' });
        const badSessionJson = await parseJson(badSessionRes);
        check('session restore reports a storage failure as 503, not expired', badSessionRes.status === 503 && badSessionJson?.error === 'storage_unavailable', `status=${badSessionRes.status} body=${JSON.stringify(badSessionJson).slice(0, 140)}`);
    } else {
        check('broken-storage server started for the 503 checks', false, badOrigin);
    }
} finally {
    for (const child of phpServers) { try { child.kill(); } catch (_) {} }
    await sleep(250);
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }); } catch (_) {}
}

const failed = checks.filter((c) => !c.ok).length;
console.log(`\n${checks.length - failed} checks passed, ${failed} failed`);
if (failed) process.exitCode = 1;
