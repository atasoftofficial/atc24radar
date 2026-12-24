// ATASOFT v10.0.0 - end-to-end chat tunnel test with two real clients.
//
// Setup (all isolated from the dev database):
//   * scratch SQLite (storage/tunnel-e2e.sqlite) + controllers roster fixture,
//     seeded by tools/tunnel-e2e-seed.php with two real sessions that hold
//     real ATC seats (WebCtl at IRFD_TWR, DesktopCtl at IRFD_GND);
//   * a real PHP HTTP server (php -S 127.0.0.1:<port> tools/dev-router.php)
//     on the real routes /api-tunnel.php, /api-chat.php, /api-session.php;
//   * C++ client  = desktop/tests/chat_tunnel_cli.exe, compiled from the real
//     desktop/src/client.cpp Client::sendChat() / fetchChat() over WinHTTP;
//   * web client  = a real HTTP client (node:http) using the web session,
//     CSRF header and same-origin header against /api-chat.php.
//
// Every message crosses the wire; the test fails if any expected status,
// JSON parse, authorship or body differs. Run: node tools/tunnel-e2e.mjs
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const checks = [];
let failed = 0;
function check(name, condition, detail = '') {
    checks.push({ name, ok: Boolean(condition), detail });
    if (!condition) failed++;
    console.log(`  ${condition ? 'ok  ' : 'FAIL'} ${name}${detail && !condition ? ' :: ' + detail : ''}`);
}

function portFree(port) {
    return new Promise((resolve) => {
        const probe = net.createServer();
        probe.once('error', () => resolve(false));
        probe.once('listening', () => probe.close(() => resolve(true)));
        probe.listen(port, '127.0.0.1');
    });
}

function run(command, args, options = {}) {
    return new Promise((resolve) => {
        const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
        let stdout = '';
        let stderr = '';
        const timer = setTimeout(() => child.kill(), options.timeout || 30000);
        child.stdout.on('data', (d) => { stdout += d; });
        child.stderr.on('data', (d) => { stderr += d; });
        child.on('error', (e) => { clearTimeout(timer); resolve({ status: null, stdout, stderr: String(e) }); });
        child.on('close', (code) => { clearTimeout(timer); resolve({ status: code, stdout, stderr }); });
    });
}

// Minimal real HTTP client with full header control (Cookie, Origin, CSRF).
function httpJson(port, method, urlPath, { cookie = '', csrf = '', origin = '', body = null } = {}) {
    return new Promise((resolve) => {
        const payload = body === null ? null : JSON.stringify(body);
        const headers = { Accept: 'application/json' };
        if (cookie) headers.Cookie = cookie;
        if (csrf) headers['X-ATASOFT-CSRF'] = csrf;
        if (origin) { headers.Origin = origin; headers.Referer = origin + '/'; }
        if (payload !== null) {
            headers['Content-Type'] = 'application/json';
            headers['Content-Length'] = Buffer.byteLength(payload);
        }
        const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers, timeout: 10000 }, (res) => {
            let raw = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => { raw += chunk; });
            res.on('end', () => {
                let json = null;
                try { json = JSON.parse(raw); } catch (_) { json = null; }
                resolve({ status: res.statusCode, json, raw, headers: res.headers });
            });
        });
        req.on('timeout', () => { req.destroy(new Error('timeout')); });
        req.on('error', (error) => resolve({ status: 0, json: null, raw: '', error: String(error) }));
        if (payload !== null) req.write(payload);
        req.end();
    });
}

let port = 8139;
while (!(await portFree(port)) && port < 8160) port++;
const origin = `http://127.0.0.1:${port}`;
const env = {
    ...process.env,
    ATASOFT_ENV: 'test',
    ATASOFT_DB_PATH: path.join(root, 'storage', 'tunnel-e2e.sqlite'),
    ATASOFT_CONTROLLERS_FILE: path.join(root, 'storage', 'tunnel-e2e-controllers.json'),
    ATASOFT_API_PUBLIC_ORIGIN: origin,
    TUNNEL_E2E_PORT: String(port),
};

let server = null;
let tempDir = '';
const cleanup = () => {
    if (server) { try { server.kill(); } catch (_) {} server = null; }
    if (tempDir) { try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {} }
    for (const file of ['tunnel-e2e.sqlite', 'tunnel-e2e.sqlite-wal', 'tunnel-e2e.sqlite-shm',
                        'tunnel-e2e.sqlite-journal', 'tunnel-e2e-controllers.json']) {
        try { fs.rmSync(path.join(root, 'storage', file), { force: true }); } catch (_) {}
    }
};

try {
    console.log(`== tunnel E2E on ${origin}`);
    const seedRun = spawnSync('php', ['tools/tunnel-e2e-seed.php'], { cwd: root, env, encoding: 'utf8', timeout: 30000 });
    if (seedRun.status !== 0) throw new Error('seed failed: ' + (seedRun.stderr || seedRun.stdout).slice(0, 400));
    const seed = JSON.parse(seedRun.stdout.trim().split('\n').pop());
    check('scratch database seeded with two seated sessions', seed.ok && seed.web.token && seed.cpp.token);

    server = spawn('php', ['-S', `127.0.0.1:${port}`, 'tools/dev-router.php'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    server.stdout.on('data', () => {});
    server.stderr.on('data', () => {});
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
        await sleep(200);
        const ping = await httpJson(port, 'GET', '/api-status.php');
        up = ping.status === 200 && ping.json && ping.json.ok === true;
    }
    check('PHP server answers the real routes', up);
    if (!up) throw new Error('PHP server did not start');

    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-tunnel-'));
    const cli = path.join(tempDir, 'chat_tunnel_cli.exe');
    const cxx = fs.existsSync('C:/tools-temp/w64devkit/bin/g++.exe') ? 'C:/tools-temp/w64devkit/bin/g++.exe' : 'g++';
    const compile = await run(cxx, [
        '-std=c++20', '-O1', '-municode', `-I${path.join(root, 'desktop/src')}`,
        path.join(root, 'desktop/tests/chat_tunnel_cli.cpp'),
        path.join(root, 'desktop/src/client.cpp'),
        path.join(root, 'desktop/src/common.cpp'),
        '-o', cli,
        '-lwinhttp', '-lcrypt32', '-lbcrypt', '-lws2_32', '-lshlwapi', '-luser32', '-lgdi32', '-ladvapi32',
        '-lshell32', '-lole32', '-loleaut32', '-luuid', '-lpsapi', '-lwinmm',
        '-static-libgcc', '-static-libstdc++',
    ], { timeout: 180000 });
    check('C++ chat client (real client.cpp) compiled', compile.status === 0, (compile.stderr || '').slice(0, 300));
    if (compile.status !== 0) throw new Error('C++ probe compile failed');

    const cppRun = async (mode, scope, arg) => {
        // Empty CSRF on purpose: sendChat() must fetch /api-session.php itself.
        const result = await run(cli, [origin, seed.cpp.token, '', scope, mode, String(arg ?? '')], { timeout: 20000 });
        let parsed = null;
        try { parsed = JSON.parse((result.stdout || '').trim().split('\n').pop()); } catch (_) {}
        return { ...result, json: parsed };
    };

    const nonce = Date.now().toString(36);
    const cppGlobalBody = `C++ tunnel E2E ${nonce}`;
    const webGlobalBody = `Web tunnel E2E ${nonce}`;
    const cppLocalBody = `C++ local E2E ${nonce}`;
    const webLocalBody = `Web local E2E ${nonce}`;
    let webReceiveErrors = 0;

    // 1. C++ -> web (global), including the real fetchCsrf() round trip.
    const send1 = await cppRun('send', 'global', cppGlobalBody);
    check('C++ client sends chat-global through /api-tunnel.php',
        send1.status === 0 && send1.json && send1.json.ok === true && send1.json.id > 0 &&
        send1.json.name === seed.cpp.name && send1.json.body === cppGlobalBody,
        `${send1.stdout.trim()} ${send1.stderr.trim()}`);
    const web1 = await httpJson(port, 'GET', '/api-chat.php?scope=global&after=0', { cookie: seed.web.cookie });
    const received1 = web1.status === 200 && web1.json && web1.json.ok === true && web1.json.messages.find((m) =>
        m.id === send1.json?.id && m.body === cppGlobalBody && m.name === seed.cpp.name);
    if (!received1) webReceiveErrors++;
    check('web /api-chat.php receives the C++ message with 0 errors',
        Boolean(received1), `status=${web1.status} body=${web1.raw.slice(0, 200)}`);

    // 2. Web -> C++ (global) via the tunnel, read by the C++ client.
    const webSend = await httpJson(port, 'POST', '/api-tunnel.php', {
        cookie: seed.web.cookie, csrf: seed.web.csrf, origin,
        body: { channel: 'chat-global', body: webGlobalBody },
    });
    check('web client writes chat-global through /api-tunnel.php',
        webSend.status === 200 && webSend.json && webSend.json.ok === true && webSend.json.message &&
        webSend.json.message.body === webGlobalBody && webSend.json.message.name === seed.web.name,
        `status=${webSend.status} body=${webSend.raw.slice(0, 200)}`);
    const read2 = await cppRun('read', 'global', 0);
    const cppGotWeb = read2.status === 0 && read2.json && read2.json.ok === true &&
        read2.json.messages.find((m) => m.body === webGlobalBody && m.name === seed.web.name);
    check('C++ client reads the web message from chat-global', Boolean(cppGotWeb),
        `status=${read2.status} out=${read2.stdout.slice(0, 220)}`);
    check('C++ fetchChat reports can_send=true for a seated controller',
        Boolean(read2.json && read2.json.can_send === true), read2.stdout.slice(0, 200));

    // 3. C++ -> web (local scope, same airport group).
    const send3 = await cppRun('send', 'local', cppLocalBody);
    check('C++ client sends chat-local through /api-tunnel.php',
        send3.status === 0 && send3.json && send3.json.ok === true && send3.json.id > 0,
        `${send3.stdout.trim()} ${send3.stderr.trim()}`);
    const web3 = await httpJson(port, 'GET', '/api-chat.php?scope=local&after=0', { cookie: seed.web.cookie });
    const received3 = web3.status === 200 && web3.json && web3.json.messages.find((m) =>
        m.body === cppLocalBody && m.name === seed.cpp.name);
    if (!received3) webReceiveErrors++;
    check('web local chat receives the C++ local message', Boolean(received3),
        `status=${web3.status} body=${web3.raw.slice(0, 200)}`);

    // 4. Web -> C++ (local scope) through the web endpoint.
    const webSendLocal = await httpJson(port, 'POST', '/api-chat.php', {
        cookie: seed.web.cookie, csrf: seed.web.csrf, origin,
        body: { scope: 'local', body: webLocalBody },
    });
    check('web client writes chat-local through /api-chat.php',
        webSendLocal.status === 200 && webSendLocal.json && webSendLocal.json.ok === true,
        `status=${webSendLocal.status} body=${webSendLocal.raw.slice(0, 200)}`);
    const read4 = await cppRun('read', 'local', 0);
    const cppGotWebLocal = read4.status === 0 && read4.json && read4.json.messages.find((m) =>
        m.body === webLocalBody && m.name === seed.web.name);
    check('C++ client reads the web local message', Boolean(cppGotWebLocal),
        `status=${read4.status} out=${read4.stdout.slice(0, 220)}`);

    // 5. Both directions again after the C++ client has cached its CSRF token.
    const send5 = await cppRun('send', 'global', `C++ second ${nonce}`);
    check('C++ client sends again on the cached CSRF token', send5.status === 0 && send5.json && send5.json.ok === true,
        send5.stdout.trim());

    // 6. Contract negatives.
    const noAuth = await httpJson(port, 'GET', '/api-tunnel.php?channel=chat-global&after=0');
    check('tunnel refuses a request without a session (401)', noAuth.status === 401, `status=${noAuth.status}`);
    const noCsrf = await httpJson(port, 'POST', '/api-tunnel.php', {
        cookie: seed.cpp.cookie, origin, body: { channel: 'chat-global', body: 'no csrf' },
    });
    check('tunnel refuses a write without CSRF (403)', noCsrf.status === 403, `status=${noCsrf.status}`);
    const badChannel = await httpJson(port, 'GET', '/api-tunnel.php?channel=secret-broadcast', { cookie: seed.cpp.cookie });
    check('tunnel refuses an unknown channel (400)', badChannel.status === 400, `status=${badChannel.status}`);
    const tooLong = await httpJson(port, 'POST', '/api-tunnel.php', {
        cookie: seed.cpp.cookie, csrf: seed.cpp.csrf, origin,
        body: { channel: 'chat-global', body: 'x'.repeat(281) },
    });
    check('tunnel refuses a message over 280 characters (400)', tooLong.status === 400, `status=${tooLong.status}`);
    const noOrigin = await httpJson(port, 'POST', '/api-tunnel.php', {
        cookie: seed.cpp.cookie, csrf: seed.cpp.csrf, origin: 'https://evil.example',
        body: { channel: 'chat-global', body: 'cross origin' },
    });
    check('tunnel refuses a foreign Origin (403)', noOrigin.status === 403, `status=${noOrigin.status}`);

    // 7. Every received web frame parsed cleanly.
    check('web receive path had 0 rejected or unparseable frames', webReceiveErrors === 0 && web1.json && web3.json);
    console.log(`\n  ${checks.length} checks, ${failed} failed; web_receive_errors=${webReceiveErrors}`);
} catch (error) {
    failed++;
    console.error('E2E aborted: ' + (error && error.message ? error.message : String(error)));
} finally {
    cleanup();
}
if (failed > 0) {
    console.log('FAIL');
    process.exit(1);
}
console.log('PASS (two real clients over the chat tunnel)');
