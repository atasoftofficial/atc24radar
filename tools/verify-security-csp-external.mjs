import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(root, rel));
const checks = [];
function check(name, ok, detail = '') {
    checks.push({ name, ok: !!ok, detail: String(detail) });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' :: ' + detail : ''}`);
}
function inlineExecScripts(text) {
    const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;
    let m;
    let count = 0;
    while ((m = re.exec(text))) {
        if (/\bsrc\s*=/.test(m[1])) continue;
        if (/ld\+json|application\/json/.test(m[1])) continue;
        count++;
    }
    return count;
}
const styleFree = ['admin.php', 'inc/maintenance.php', 'desktop-auth.php', 'verify-email.php', 'account.php', 'status/index.php', 'download.php', 'oauth-diagnose.php', 'api/docs/index.php'];
const scriptFree = [...styleFree, 'index.php', 'atis.php', 'flight-planner.php', 'follow-flight.php', 'sky-art-maker.php', 'verify.php', 'api/playground.php'];
for (const file of styleFree) {
    check(`${file} has no inline <style> block that a nonce-less CSP would block`, !/<style\b/i.test(read(file)));
}
for (const file of scriptFree) {
    const n = inlineExecScripts(read(file));
    check(`${file} has no executable inline <script>`, n === 0, 'inline=' + n);
}
const assets = [
    ['admin.php', 'public/style-admin.css'], ['admin.php', 'public/admin.js'],
    ['inc/maintenance.php', 'public/style-maintenance.css'],
    ['desktop-auth.php', 'public/style-desktop-auth.css'],
    ['verify-email.php', 'public/style-verify-email.css'],
    ['account.php', 'public/style-account.css'],
    ['api/docs/index.php', 'public/style-api-docs.css'],
    ['download.php', 'public/style-download.css'],
    ['oauth-diagnose.php', 'public/style-oauth-diagnose.css'],
    ['status/index.php', 'public/status-refresh.js'],
    ['verify.php', 'public/verify-countdown.js'],
    ['api/playground.php', 'public/api-playground.js'],
    ['atis.php', 'public/radar-config.js'], ['flight-planner.php', 'public/radar-config.js'],
    ['follow-flight.php', 'public/radar-config.js'], ['sky-art-maker.php', 'public/radar-config.js'],
    ['index.php', 'public/radar-bootstrap.js'], ['index.php', 'public/intro-gate.js'],
];
for (const [page, asset] of assets) {
    const base = path.basename(asset);
    check(`${page} links ${base} and the file exists`, read(page).includes(base) && exists(asset) && fs.statSync(path.join(root, asset)).size > 0);
}
const index = read('index.php');
check('index.php ships a JSON bootstrap data block for the signed-in session', index.includes('id="atasoft-bootstrap"') && index.includes('application/json') && index.includes("'session' => $atasoftSessionPayload") && index.includes('radar-bootstrap.js') && index.includes('intro-gate.js'));
check('radar-bootstrap.js reads the data block and restores all globals', ['atasoft-bootstrap', 'ATASOFT_SESSION', 'ATASOFT_CSRF', 'ATASOFT_API_BASE', 'ATASOFT_API_HOST', 'ATASOFT_REPLAY_PAGE'].every((s) => read('public/radar-bootstrap.js').includes(s)));
const maintCss = read('public/style-maintenance.css');
check('maintenance stylesheet is dark-only ATIS styling', maintCss.includes('color-scheme: dark') && maintCss.includes('#060814') && !/background(-color)?:\s*(#fff|#ffffff|white)\b/i.test(maintCss));
check('maintenance markup carries no inline style attribute or style tag', !/<style\b/i.test(read('inc/maintenance.php').slice(read('inc/maintenance.php').indexOf('function atasoft_maintenance_render'))) && !/style="[^"]*"/.test(read('inc/maintenance.php').slice(read('inc/maintenance.php').indexOf('$title = $active'))));

async function freePort() {
    return await new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.once('error', reject);
        srv.listen(0, '127.0.0.1', () => { const port = srv.address().port; srv.close(() => resolve(port)); });
    });
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-csp-'));
const maintenancePath = path.join(tmp, 'maintenance.json');
fs.writeFileSync(maintenancePath, JSON.stringify({ enabled: true, reason: 'CSP smoke window', eta: '2026-12-23T14:30', started_at: Math.floor(Date.now() / 1000) - 600 }));
let child = null;
try {
    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    child = spawn(process.env.PHP_BINARY || 'php', ['-S', `127.0.0.1:${port}`, 'tools/dev-router.php'], {
        cwd: root,
        env: {
            ...process.env,
            ATASOFT_ENV: 'local',
            ATASOFT_DB_PATH: path.join(tmp, 'db.sqlite'),
            ATASOFT_MAINTENANCE_PATH: maintenancePath,
            ATASOFT_STATUS_PATH: path.join(tmp, 'status.json'),
            ATASOFT_ANNOUNCEMENT_PATH: path.join(tmp, 'announcements.json'),
            ATASOFT_FLIGHTBOARD_FILE: path.join(tmp, 'flightboard.json'),
            ATASOFT_CONTROLLERS_FILE: path.join(tmp, 'controllers.json'),
            ATASOFT_ADMIN_CREDENTIALS_FILE: path.join(tmp, 'admin-credentials.php'),
        },
        stdio: 'ignore',
    });
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
        try { up = (await fetch(base + '/api/status')).status > 0; } catch (_) {}
        if (!up) await new Promise((r) => setTimeout(r, 100));
    }
    check('isolated server started for CSP checks', up);
    const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
    const get = (p) => fetch(base + p, { redirect: 'manual', headers: { 'User-Agent': UA } });
    if (up) {
        const m = await get('/');
        const mBody = await m.text();
        check('active maintenance response is 503 at the requested URL', m.status === 503, 'status=' + m.status);
        check('maintenance response is styled by the external dark stylesheet', mBody.includes('/public/style-maintenance.css') && !/<style\b/i.test(mBody) && inlineExecScripts(mBody) === 0);
        check('maintenance response keeps the reason, ETA and both action links', mBody.includes('CSP smoke window') && mBody.includes('Try again') && mBody.includes('Open the status page'));
        const admin = await get('/admin');
        const adminBody = await admin.text();
        check('admin login page needs no inline style or script under a nonce-less CSP', admin.status === 200 && adminBody.includes('style-admin.css') && !/<style\b/i.test(adminBody) && inlineExecScripts(adminBody) === 0);
        check('admin login page leaks no credential path or hash', !/admin-credentials|password_hash|\$2y\$|\$argon2|Fatal error/i.test(adminBody));
        for (const asset of ['/public/style-maintenance.css', '/public/style-admin.css', '/public/admin.js', '/public/radar-bootstrap.js', '/public/intro-gate.js', '/public/verify-countdown.js', '/public/api-playground.js', '/public/radar-config.js', '/public/status-refresh.js']) {
            const r = await get(asset);
            check(`external asset ${asset} is served (200)`, r.status === 200, 'status=' + r.status);
        }
    }
} finally {
    if (child) { try { child.kill(); } catch (_) {} }
    await new Promise((r) => setTimeout(r, 150));
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
}
const failed = checks.filter((c) => !c.ok);
console.log(`=== SUMMARY: PASS=${checks.length - failed.length} FAIL=${failed.length} ===`);
process.exit(failed.length ? 1 : 0);
