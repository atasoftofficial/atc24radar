import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const checks = [];
function check(name, ok, detail = '') {
    checks.push({ name, ok: !!ok, detail: String(detail) });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' :: ' + detail : ''}`);
}
async function freePort() {
    return await new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.once('error', reject);
        srv.listen(0, '127.0.0.1', () => { const port = srv.address().port; srv.close(() => resolve(port)); });
    });
}
async function withServer(credsPath, fn) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-admin-'));
    const srcDb = path.join(root, 'storage/atc24radar.sqlite');
    const tmpDb = path.join(tmp, 'db.sqlite');
    if (fs.existsSync(srcDb)) {
        fs.copyFileSync(srcDb, tmpDb);
        spawnSync(process.env.PHP_BINARY || 'php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); try { $p->exec("DELETE FROM rate_limits"); } catch (Throwable $e) {}', tmpDb]);
    }
    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    const child = spawn(process.env.PHP_BINARY || 'php', ['-S', `127.0.0.1:${port}`, 'tools/dev-router.php'], {
        cwd: root,
        env: {
            ...process.env,
            ATASOFT_ENV: 'local',
            ATASOFT_DB_PATH: path.join(tmp, 'db.sqlite'),
            ATASOFT_MAINTENANCE_PATH: path.join(tmp, 'no-maint.json'),
            ATASOFT_STATUS_PATH: path.join(tmp, 'status.json'),
            ATASOFT_ANNOUNCEMENT_PATH: path.join(tmp, 'announcements.json'),
            ATASOFT_FLIGHTBOARD_FILE: path.join(tmp, 'flightboard.json'),
            ATASOFT_CONTROLLERS_FILE: path.join(tmp, 'controllers.json'),
            ATASOFT_ADMIN_CREDENTIALS_FILE: credsPath || path.join(tmp, 'admin-credentials.php'),
        },
        stdio: 'ignore',
    });
    try {
        let up = false;
        for (let i = 0; i < 60 && !up; i++) {
            try { up = (await fetch(base + '/api/status')).status > 0; } catch (_) {}
            if (!up) await new Promise((r) => setTimeout(r, 100));
        }
        if (!up) throw new Error('isolated server did not start');
        await fn(base);
    } finally {
        try { child.kill(); } catch (_) {}
        await new Promise((r) => setTimeout(r, 150));
        try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
    }
}
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
const getAdmin = (base) => fetch(base + '/admin', { redirect: 'manual', headers: { 'User-Agent': UA } });
const postAdmin = (base, body) => fetch(base + '/admin', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
});

await withServer(null, async (base) => {
    const res = await getAdmin(base);
    const html = await res.text();
    check('unconfigured /admin serves the login form only', res.status === 200 && html.includes('name="password"') && !html.includes('Maintenance mode'));
    check('unconfigured /admin never names the credential file or hash internals', !/admin-credentials|password_hash|\$2y\$|\$argon2|Fatal error|Stack trace/i.test(html));
    const post = await postAdmin(base, 'password=anything');
    const postHtml = await post.text();
    check('unconfigured /admin refuses every password without leaking paths', post.status === 200 && postHtml.includes('no admin password configured') && !/admin-credentials\.php|Fatal error|Stack trace/i.test(postHtml));
});

const hashResult = spawnSync(process.env.PHP_BINARY || 'php', ['-r', 'echo defined("PASSWORD_ARGON2ID") ? password_hash("Turn30-Admin-Rate-Pass", PASSWORD_ARGON2ID) : password_hash("Turn30-Admin-Rate-Pass", PASSWORD_DEFAULT);'], { encoding: 'utf8' });
const hash = (hashResult.stdout || '').trim();
check('generated a test-only admin digest for the isolated server', /^\$(argon2id|2y)\$/.test(hash) && hash.length > 40);
const tmpCreds = path.join(os.tmpdir(), 'atc24-admin-creds-' + process.pid + '.php');
fs.writeFileSync(tmpCreds, `<?php return ['password_hash' => '${hash}'];\n`);
try {
    await withServer(tmpCreds, async (base) => {
        const res = await getAdmin(base);
        const html = await res.text();
        check('configured /admin serves the login form without credential material', res.status === 200 && html.includes('name="password"') && !/admin-credentials|password_hash|\$2y\$|\$argon2|Fatal error/i.test(html), 'hashLeak=' + (html.includes(hash.slice(0, 12))));
        const setCookie = res.headers.get('set-cookie') || '';
        check('anonymous /admin session cookie is HttpOnly and SameSite=Lax', setCookie === '' || (/HttpOnly/i.test(setCookie) && /SameSite=Lax/i.test(setCookie)), setCookie.replace(/=[^;]+/, '=<redacted>'));
        let wrongCount = 0;
        let limitedCount = 0;
        for (let i = 0; i < 9; i++) {
            const r = await postAdmin(base, 'password=definitely-wrong-' + i);
            const body = await r.text();
            if (body.includes('Too many sign-in attempts')) limitedCount++;
            else if (body.includes('Wrong password.')) wrongCount++;
        }
        check('failed admin sign-ins are counted (at most 8 wrong-password attempts before the limit)', wrongCount >= 1 && wrongCount <= 8, 'wrong=' + wrongCount);
        check('the ninth admin sign-in attempt is rate limited', limitedCount >= 1, 'limited=' + limitedCount);
        const correct = await postAdmin(base, 'password=Turn30-Admin-Rate-Pass');
        const correctBody = await correct.text();
        check('a rate-limited address cannot sign in even with the right password', correctBody.includes('Too many sign-in attempts') && !correctBody.includes('Maintenance mode'));
    });
} finally {
    try { fs.rmSync(tmpCreds, { force: true }); } catch (_) {}
}
const failed = checks.filter((c) => !c.ok);
console.log(`=== SUMMARY: PASS=${checks.length - failed.length} FAIL=${failed.length} ===`);
process.exit(failed.length ? 1 : 0);
