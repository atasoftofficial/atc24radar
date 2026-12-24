import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(root, rel));
const checks = [];
function check(name, ok, detail = '') {
    checks.push({ name, ok: !!ok, detail: String(detail) });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' :: ' + detail : ''}`);
}

const router = read('tools/dev-router.php');
const config = read('inc/auth/config.php');
const htaccess = read('.htaccess');
const gitignore = read('.gitignore');
const devFile = exists('.local/dev-login.php') ? read('.local/dev-login.php') : '';

check('shared auth config no longer exposes a dev-login helper', !config.includes('local_dev_login') && !config.toLowerCase().includes('atasoft_local_dev_login'), '');
check('dev-login handler lives only in the ignored .local/ directory', devFile.length > 0 && !fs.readdirSync(path.join(root, 'inc')).some((n) => n.includes('dev-login')));
check('dev-login handler fails closed without ATASOFT_DEV_LOGIN=1', devFile.includes("getenv('ATASOFT_DEV_LOGIN') === '1'") && devFile.includes("['local', 'development', 'dev']") && devFile.includes("PHP_SAPI === 'cli-server'") && devFile.includes("=== '127.0.0.1'"));
check('old ATASOFT_LOCAL_DEV_LOGIN switch is gone from the tree', !router.includes('ATASOFT_LOCAL_DEV_LOGIN') && !config.includes('ATASOFT_LOCAL_DEV_LOGIN') && !devFile.includes('ATASOFT_LOCAL_DEV_LOGIN'));
check('dev-router only includes .local/dev-login.php on loopback with the explicit switch', router.includes("$devLoginFile = $root . '/.local/dev-login.php'") && router.includes("getenv('ATASOFT_DEV_LOGIN') === '1'") && router.includes("=== '127.0.0.1'") && router.includes('require $devLoginFile;'));
check('dev-router carries no session creation code for /dev-login', !router.includes('atasoft_auth_session_create') && !router.includes('atasoft_auth_discord_upsert'));
check('root .htaccess denies /dev-login outright on Apache', /RewriteRule \^dev-login\(\/\|\$\) - \[F,L,NC\]/.test(htaccess) && htaccess.indexOf('RewriteRule ^dev-login') > htaccess.indexOf('RewriteRule (^|/)\\. - [F,L]'));
check('.local/ is git-ignored so the handler never ships', /^\.local\/$/m.test(gitignore));
{
    const ignored = spawnSync('git', ['check-ignore', '-q', '.local/dev-login.php'], { cwd: root });
    check('git confirms .local/dev-login.php is ignored', ignored.status === 0, 'status=' + ignored.status);
}
{
    const reachable = spawnSync('git', ['ls-files', '--error-unmatch', '.local/dev-login.php'], { cwd: root });
    check('git does not track .local/dev-login.php', reachable.status !== 0, 'status=' + reachable.status);
}
{
    const offenders = [];
    const skip = new Set(['.git', '.local', 'desktop', 'storage', 'cache', 'vendor', 'node_modules', 'logs', 'legacy-node-backend', 'screenshots', 'security', 'tools']);
    const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (entry.isDirectory()) {
                if (!skip.has(entry.name) && !entry.name.startsWith('.pkg-')) walk(path.join(dir, entry.name));
            } else if (/\.(php|js|mjs)$/.test(entry.name)) {
                const file = path.join(dir, entry.name);
                const text = fs.readFileSync(file, 'utf8');
                if (/local_dev_login|atasoft_auth_local_dev_login/i.test(text)) offenders.push(path.relative(root, file));
            }
        }
    };
    walk(root);
    check('no anonymous dev sign-in code remains outside .local/', offenders.length === 0, offenders.join(', '));
}
{
    const listed = spawnSync('git', ['ls-files', '.local'], { cwd: root });
    check('no .local file is tracked by git', listed.status === 0 && String(listed.stdout).trim() === '', String(listed.stdout).trim());
}

async function freePort() {
    return await new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.once('error', reject);
        srv.listen(0, '127.0.0.1', () => { const port = srv.address().port; srv.close(() => resolve(port)); });
    });
}
function requestWithHost(port, hostHeader, reqPath) {
    return new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path: reqPath, method: 'GET', headers: { Host: hostHeader } }, (res) => {
            res.resume();
            res.on('end', () => resolve(res.statusCode));
        });
        req.on('error', reject);
        req.end();
    });
}
async function startServer(env) {
    const port = await freePort();
    const child = spawn(process.env.PHP_BINARY || 'php', ['-S', `127.0.0.1:${port}`, 'tools/dev-router.php'], {
        cwd: root,
        env: { ...process.env, ATASOFT_ENV: 'local', ...env },
        stdio: 'ignore',
    });
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 60; i++) {
        try {
            const res = await fetch(base + '/login', { redirect: 'manual' });
            if (res.status > 0) return { child, base, port };
        } catch (_) {}
        await new Promise((r) => setTimeout(r, 100));
    }
    child.kill();
    throw new Error('dev server did not start on ' + port);
}
async function stopServer(server) {
    try { server.child.kill(); } catch (_) {}
    await new Promise((r) => setTimeout(r, 150));
}

{
    const srv = await startServer({ ATASOFT_DEV_LOGIN: '' });
    try {
        const get = await fetch(srv.base + '/dev-login', { redirect: 'manual' });
        check('local /dev-login without the switch returns 404', get.status === 404, 'status=' + get.status);
        const post = await fetch(srv.base + '/dev-login', { method: 'POST', redirect: 'manual' });
        check('local POST /dev-login without the switch returns 404', post.status === 404, 'status=' + post.status);
        const dot = await fetch(srv.base + '/.local/dev-login.php', { redirect: 'manual' });
        check('local direct /.local/dev-login.php request is refused', dot.status === 403 || dot.status === 404, 'status=' + dot.status);
        check('local refused /dev-login sets no session cookie', !(get.headers.get('set-cookie') || '').includes('atasoft_session'));
    } finally {
        await stopServer(srv);
    }
}
{
    const srv = await startServer({ ATASOFT_DEV_LOGIN: '1', ATASOFT_ENV: 'production' });
    try {
        const res = await fetch(srv.base + '/dev-login', { redirect: 'manual' });
        check('/dev-login stays closed when ATASOFT_ENV is production even with the switch', res.status === 404, 'status=' + res.status);
    } finally {
        await stopServer(srv);
    }
}
{
    const srv = await startServer({ ATASOFT_DEV_LOGIN: '1' });
    try {
        const res = await fetch(srv.base + '/dev-login', { redirect: 'manual' });
        const cookie = res.headers.get('set-cookie') || '';
        check('explicit loopback switch opens /dev-login (302 to /)', res.status === 302 && (res.headers.get('location') || '') === '/', `status=${res.status} location=${res.headers.get('location')}`);
        check('explicit loopback switch sets an HttpOnly SameSite=Lax session cookie', /atasoft_session=[a-f0-9]{32,}/.test(cookie) && /HttpOnly/i.test(cookie) && /SameSite=Lax/i.test(cookie), cookie.replace(/atasoft_session=[^;]+/, 'atasoft_session=<redacted>'));
        const badHost = await requestWithHost(srv.port, 'evil.example', '/dev-login');
        check('switch server refuses /dev-login when the Host header is not loopback', badHost === 404, 'status=' + badHost);
        const goodHost = await requestWithHost(srv.port, `127.0.0.1:${srv.port}`, '/dev-login');
        check('switch server accepts /dev-login with the loopback Host header', goodHost === 302, 'status=' + goodHost);
    } finally {
        await stopServer(srv);
    }
}

for (const dir of fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('atc24-devlogin-'))) {
    try { fs.rmSync(path.join(os.tmpdir(), dir), { recursive: true, force: true }); } catch (_) {}
}
const failed = checks.filter((c) => !c.ok);
console.log(`=== SUMMARY: PASS=${checks.length - failed.length} FAIL=${failed.length} ===`);
process.exit(failed.length ? 1 : 0);
