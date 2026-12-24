// ATASOFT v10 - turn 21 security + privacy hardening gate.
//
// Guards the findings of the turn-21 security round:
//   1. /desktop/ (Windows source, build.ps1, EXE), /screenshots/ and /cache/
//      were reachable from the web. Root .htaccess, the dev router and a
//      per-folder deny file now refuse them.
//   2. Static JSON files (airline-logos.json, airport-layouts.json) were sent
//      with Access-Control-Allow-Origin "*". They now name the site origin.
//   3. Secret hygiene: no private keys / API tokens / webhook URLs in tracked
//      files; the secrets files stay untracked and git-ignored; the committed
//      auth config keeps every secret field empty.
//   4. Live HTTP: private paths 403, private APIs 401, public files 200,
//      security headers on pages, installer file traversal refused, CORS does
//      not echo an outside origin, no PHP error text leaks.
//
// Static checks always run. Live checks run against a private PHP built-in
// server on 127.0.0.1:8143 started by this script itself (tools/dev-router.php,
// an isolated temp database); it stops that server when done.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const exists = (file) => fs.existsSync(path.join(root, file));
const htaccess = read('.htaccess');
const router = read('tools/dev-router.php');
const assetsHtaccess = read('public/assets/.htaccess');
const gitignore = read('.gitignore');

let checks = 0;
const failures = [];
function ok(condition, message) {
    checks++;
    if (!condition) failures.push(message);
}

// ---------------------------------------------------------------- 1. access
ok(/RewriteRule \^\(desktop\|screenshots\|cache\)/.test(htaccess),
    'root .htaccess does not refuse desktop/screenshots/cache');
ok(/RewriteRule \^\(inc\|storage\|tools\|legacy-node-backend\|security\|logs\|desktop\|screenshots\|cache\)/.test(htaccess),
    'signed-in layer rule does not list desktop/screenshots/cache');
ok(/\$private = \[[^\]]*'desktop'[^\]]*'screenshots'[^\]]*'cache'/.test(router),
    'dev-router private list does not include desktop/screenshots/cache');
for (const dir of ['desktop', 'screenshots', 'cache', 'inc', 'inc/secrets', 'storage', 'logs', 'security']) {
    const file = `${dir}/.htaccess`;
    ok(exists(file) || dir === 'logs', `${file} missing`);
    if (exists(file)) ok(/Require all denied|Deny from all/.test(read(file)), `${file} does not deny all`);
}
ok((htaccess.match(/Options -Indexes/g) || []).length >= 1 && /Options -Indexes/.test(read('api/.htaccess')),
    'directory listing is not disabled');
// No public page or script may depend on /desktop/ being reachable.
{
    const offenders = [];
    const skip = new Set(['desktop', 'docs', 'tools', 'storage', '.git', 'node_modules', 'api']);
    for (const name of fs.readdirSync(root)) {
        if (!/\.(php|html?|js|mjs)$/i.test(name)) continue;
        if (skip.has(name)) continue;
        const text = read(name);
        if (/['"(]\/desktop\/(?:src|build|assets|tests|vendor)/.test(text)) offenders.push(name);
    }
    ok(offenders.length === 0, 'web file references /desktop/: ' + offenders.join(', '));
}

// ---------------------------------------------------------------- 2. CORS
ok(!/Access-Control-Allow-Origin\s+"?\*/.test(htaccess) && !/Access-Control-Allow-Origin\s+"?\*/.test(assetsHtaccess),
    'static files still send Access-Control-Allow-Origin *');
ok(htaccess.includes('Header set Access-Control-Allow-Origin "https://atc24radar.atasoft.xyz"'),
    'root .htaccess does not name the site origin for airline-logos.json');
ok((htaccess.match(/Header set Access-Control-Allow-Origin "https:\/\/atc24radar\.atasoft\.xyz"/g) || []).length >= 2,
    'airport-layouts.json / airline-logos.json CORS origin missing');
ok(assetsHtaccess.includes('Header set Access-Control-Allow-Origin "https://atc24radar.atasoft.xyz"'),
    'public/assets/.htaccess does not name the site origin');
{
    const http = read('api/config/http.php');
    ok(!/Access-Control-Allow-Origin:\s*\*/.test(http) && http.includes("header('Access-Control-Allow-Origin: ' . \$origin)"),
        'API CORS does not echo a validated origin');
    ok(http.includes('Vary: Origin') && http.includes('function atasoft_api_origin_matches_domain') &&
       http.includes("strtolower((string) \$parts['scheme']) !== 'https'"),
        'API CORS origin validation is missing https/domain checks');
}

// ---------------------------------------------------------------- 3. secrets
for (const rule of ['inc/secrets/credentials.php', 'inc/secrets/mail.php', '.keys/', 'cache/*.attempt', 'cache/*.family', 'cache/*.checked']) {
    ok(gitignore.includes(rule), `.gitignore lost rule: ${rule}`);
}
const tracked = spawnSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).stdout.split(/\r?\n/).filter(Boolean);
ok(tracked.length > 500, 'git ls-files returned too few files (not a git checkout?)');
ok(!tracked.some((f) => /^inc\/secrets\/(credentials|mail|maintenance)\.php$/.test(f)), 'a real secrets file is tracked by git');
ok(!tracked.some((f) => /^\.keys\//.test(f)), '.keys/ is tracked by git');
ok(!tracked.some((f) => /(^|\/)\.env(\.|$)/.test(f)), 'an .env file is tracked by git');
ok(!tracked.some((f) => /\.(pem|key|p12|pfx)$/i.test(f) && f !== 'inc/cacert.pem'), 'a key material file is tracked by git');
ok(!tracked.some((f) => /\.(sqlite|db)$/i.test(f)), 'a database file is tracked by git');
ok(!tracked.some((f) => /\.(zip|sql)$/i.test(f)), 'an archive/SQL dump is tracked by git');

const SECRET_PATTERNS = [
    ['private key block', /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED |DSA )?PRIVATE KEY-----/],
    ['Stripe live key', /sk_live_[A-Za-z0-9]{20,}/],
    ['GitHub token', /gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}/],
    ['AWS access key', /AKIA[0-9A-Z]{16}/],
    ['Discord webhook URL', /discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d{15,}\/[A-Za-z0-9_-]{25,}/],
    ['Discord bot token', /\b[MN][A-Za-z\d]{23,25}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,}\b/],
];
const SKIP_EXT = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|exe|dll|zip|gz|sqlite|db|mp3|ogg|mp4|pdf|bin|dat)$/i;
const SKIP_PREFIX = /^(?:desktop\/vendor\/|public\/assets\/maps\/|docs\/v10-shots\/|screenshots\/|cache\/|\.pkg-)/;
let scanned = 0;
const leaked = [];
for (const file of tracked) {
    if (SKIP_EXT.test(file) || SKIP_PREFIX.test(file)) continue;
    let text;
    try {
        const stat = fs.statSync(path.join(root, file));
        if (stat.size > 3 * 1024 * 1024) continue;
        text = fs.readFileSync(path.join(root, file), 'utf8');
    } catch (_) { continue; }
    scanned++;
    for (const [label, re] of SECRET_PATTERNS) {
        if (re.test(text)) leaked.push(`${file} (${label})`);
    }
}
ok(scanned > 400, `secret scan covered too few files (${scanned})`);
ok(leaked.length === 0, 'credential-like material in tracked files: ' + leaked.slice(0, 5).join('; '));

const authConfig = read('inc/auth/config.php');
for (const field of ['discord_client_secret', 'discord_bot_token', 'bloxlink_api_key', 'ip_pepper']) {
    ok(new RegExp(`'${field}'\\s*=>\\s*''`).test(authConfig), `inc/auth/config.php no longer keeps ${field} empty`);
}
{
    const inst = read('api/v24/installer.php');
    ok(inst.includes("hash_equals(\$file['path'], \$name)") && inst.includes("(\$manifest['files'] ?? [])"),
        'installer.php no longer matches requested release files against the signed manifest');
    ok(!/\$releaseDir\s*\.\s*['"]\/['"]\s*\.\s*\$_GET/.test(inst), 'installer.php builds a path from a raw query value');
}
{
    // Git history: the real secrets files must never have been committed, and
    // no commit may add a private key block.
    const hist = spawnSync('git', ['log', '--all', '--diff-filter=A', '--name-only', '--format='], { cwd: root, encoding: 'utf8' });
    const added = (hist.stdout || '').split(/\r?\n/).filter(Boolean);
    ok(!added.some((f) => /^inc\/secrets\/(credentials|mail|maintenance)\.php$/.test(f) || /^\.keys\//.test(f)),
        'git history contains a commit that added a secrets file');
    const pick = spawnSync('git', ['grep', '-lIE', '-----BEGIN (RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----', 'HEAD', '--', '.', ':!*.png'], { cwd: root, encoding: 'utf8' });
    ok((pick.stdout || '').trim() === '', 'HEAD tree contains a private key block');
}

// ---------------------------------------------------------------- 4. live HTTP
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-sec-hard-'));
let server = null;
try {
    const port = 8143;
    const origin = `http://127.0.0.1:${port}`;
    const dbSrc = path.join(root, 'storage/atc24radar.sqlite');
    const dbPath = path.join(tmp, 'atc24radar.sqlite');
    if (exists('storage/atc24radar.sqlite')) fs.copyFileSync(dbSrc, dbPath);
    server = spawn('php', ['-S', `127.0.0.1:${port}`, 'tools/dev-router.php'], {
        cwd: root,
        env: {
            ...process.env,
            ATASOFT_DB_PATH: dbPath,
            ATASOFT_MAINTENANCE_PATH: path.join(tmp, 'no-maintenance.json'),
            ATASOFT_STATUS_PATH: path.join(tmp, 'status.json'),
            ATASOFT_ANNOUNCEMENT_PATH: path.join(tmp, 'announcements.json'),
            ATASOFT_FLIGHTBOARD_FILE: path.join(tmp, 'flightboard.json'),
            ATASOFT_CONTROLLERS_FILE: path.join(tmp, 'controllers.json'),
            ATASOFT_ADMIN_CREDENTIALS_FILE: path.join(tmp, 'admin-credentials.php'),
        },
        stdio: 'ignore',
    });
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    let up = false;
    for (let i = 0; i < 50 && !up; i++) {
        await sleep(150);
        try { up = (await fetch(origin + '/api/status')).status > 0; } catch (_) { /* not up yet */ }
    }
    ok(up, 'private PHP server did not start');
    if (up) {
        const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36';
        const get = (p, headers = {}) => fetch(origin + p, { redirect: 'manual', headers: { 'User-Agent': UA, ...headers } });
        const text = async (r) => (await r.text()).slice(0, 4000);

        const must403 = [
            '/inc/secrets/credentials.php', '/inc/secrets/mail.php', '/inc/auth/config.php', '/inc/waf.php',
            '/desktop/src/app.cpp', '/desktop/build.ps1', '/desktop/build/ATC24Radar.exe', '/desktop/',
            '/screenshots/atis-after-1440.png', '/screenshots/', '/cache/acft-data.json', '/cache/acft-data.json.attempt', '/cache/',
            '/tools/verify-api.php', '/tools/dev-router.php', '/api/config/config.php', '/api/config/database.php',
            '/api/logs/incident-2026-12-22.log', '/api/storage/runtime.json', '/api/controllers/Snapshot.php',
            '/.git/HEAD', '/.htaccess', '/.env', '/README.md', '/CHANGELOG.md', '/docs/V10_TURN20_EVIDENCE.md',
            '/storage/', '/logs/', '/security/', '/legacy-node-backend/', '/composer.json', '/package.json',
        ];
        for (const p of must403) {
            const r = await get(p);
            ok(r.status === 403, `${p} should be 403 but is ${r.status}`);
            if (r.status === 403) ok(!(await text(r)).includes('<?php'), `${p} 403 body leaks PHP source`);
        }
        const must401 = ['/api/state', '/api/session', '/api/chat', '/api/tunnel', '/api/track', '/api/replay',
            '/client-log.php', '/api-profile-export.php', '/data'];
        for (const p of must401) {
            const r = await get(p);
            ok(r.status === 401, `${p} should be 401 but is ${r.status}`);
        }
        const must200 = ['/api/status', '/public/ground-view.html', '/public/assets/maps/airport-layouts.json',
            '/public/assets/airline-logos.json', '/src/telemetry.js', '/docs/'];
        for (const p of must200) {
            const r = await get(p);
            ok(r.status === 200, `${p} should stay public (200) but is ${r.status}`);
        }

        // Security headers on a page and an API response.
        for (const p of ['/', '/api/status']) {
            const r = await get(p);
            const h = r.headers;
            const csp = h.get('content-security-policy') || '';
            ok(csp.includes("default-src 'self'"), `${p}: CSP missing default-src self`);
            ok(/script-src[^;]*'nonce-[A-Za-z0-9+/=]+'/.test(csp) && !/script-src[^;]*'unsafe-inline'/.test(csp) && !/unsafe-eval/.test(csp),
                `${p}: script-src must be nonce-based without unsafe-inline/eval`);
            ok(h.get('x-frame-options') === 'DENY', `${p}: X-Frame-Options is not DENY`);
            ok((h.get('x-content-type-options') || '').toLowerCase() === 'nosniff', `${p}: nosniff missing`);
            ok((h.get('referrer-policy') || '').length > 0 && (h.get('permissions-policy') || '').includes('camera=()'),
                `${p}: Referrer-Policy/Permissions-Policy missing`);
            ok(!h.has('x-powered-by'), `${p}: X-Powered-By leaks the PHP build`);
            const body = await text(r);
            ok(!/Fatal error|Parse error|Warning:|Notice:|Stack trace|Uncaught/i.test(body), `${p}: PHP error text in body`);
        }

        // CORS: an outside origin must never be echoed or wildcarded.
        const evil = await get('/api/status', { Origin: 'https://evil.example' });
        const acao = evil.headers.get('access-control-allow-origin') || '';
        ok(acao !== '*' && acao !== 'https://evil.example', `API echoes CORS for an outside origin: "${acao}"`);
        const evilStatic = await get('/public/assets/maps/airport-layouts.json', { Origin: 'https://evil.example' });
        const acaoStatic = evilStatic.headers.get('access-control-allow-origin') || '';
        ok(acaoStatic !== '*' && acaoStatic !== 'https://evil.example', `static JSON CORS allows an outside origin: "${acaoStatic}"`);

        // Installer file action: manifest whitelist, no traversal.
        for (const n of ['..%2finc%2fsecrets%2fcredentials.php', '..%252finc%252fsecrets%252fcredentials.php', '%2Fetc%2Fpasswd']) {
            const r = await get(`/api/v24/installer.php?action=file&name=${n}`);
            const body = await text(r);
            ok(r.status === 404 && body.includes('file_not_found'), `installer traversal ${n} answered ${r.status}`);
            ok(!body.includes('discord') && !body.includes('<?php'), `installer traversal ${n} leaked content`);
        }
        // Anonymous admin page: login form only, never a session or a hash.
        const admin = await get('/admin');
        const adminBody = await text(admin);
        ok(admin.status === 200 || admin.status === 302 || admin.status === 401 || admin.status === 403,
            `/admin unexpected status ${admin.status}`);
        ok(!/password_hash|\$2y\$|admin-credentials|Fatal error/i.test(adminBody), '/admin leaks credential material');
    }
} finally {
    if (server) { try { server.kill(); } catch (_) { /* already gone */ } }
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* best effort */ }
}

if (failures.length) {
    console.log(`FAIL (${failures.length}) of ${checks} hardening checks\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS (${checks} security hardening checks; ${scanned} tracked files scanned for secrets)`);
