// ATASOFT v10.0.0 - focused security gate for the turn-6 attack surface.
//
// This is a static + contract check over the newly added surfaces:
//   - shared ground page CSP (hash-pinned scripts, SRI on external files)
//   - profile export endpoint (owner-only GET, attachment, CSV injection guard)
//   - replay global/edit endpoints (CSRF, 24 h cap, timezone whitelist, bound SQL)
//   - 31 fetched GitHub approach charts (no active content in SVG)
//   - seasonal overlay (no dynamic code execution, same-origin assets)
//   - error pages (no inline script / inline handlers)
// Runtime behaviour (401/403/CSRF/401-unauthenticated) is covered by
// tools/verify-pages-redesign.mjs, tools/verify-replay-v10.php and
// tools/tunnel-e2e.mjs; this file is the regression gate for the rules.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const exists = (file) => fs.existsSync(path.join(root, file));

let checks = 0;
const failures = [];
function ok(condition, message) {
    checks++;
    if (!condition) failures.push(message);
}
function walk(dir, suffix) {
    const out = [];
    const base = path.join(root, dir);
    if (!fs.existsSync(base)) return out;
    for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
        const rel = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walk(rel, suffix));
        else if (entry.name.toLowerCase().endsWith(suffix)) out.push(rel.split(path.sep).join('/'));
    }
    return out;
}

// 1. Ground page CSP / framing.
{
    const html = read('public/ground-view.html');
    const htaccess = read('.htaccess');
    const csp = (html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1] || '';
    ok(csp.includes("default-src 'self'"), 'ground CSP lost default-src self');
    ok(!/script-src[^;]*'unsafe-inline'/.test(csp) && !/script-src[^;]*'unsafe-eval'/.test(csp),
        'ground CSP allows unsafe script execution');
    // Turn 27: inline blocks moved to public/assets/ground-view-page.{css,js}, so the\n    // ground page CSP is self-only (no inline script/style, no hashes needed).\n    ok(/script-src 'self'/.test(csp) && /style-src 'self'/.test(csp), 'ground script-src/style-src must be self-only');
    ok(!/object-src[^;]*(?!'none')/.test(csp) || csp.includes("object-src 'none'"), 'ground CSP lost object-src none');
    ok(csp.includes("base-uri 'self'") && csp.includes("form-action 'self'") && csp.includes("frame-ancestors 'self'") === false
        ? htaccess.includes("frame-ancestors 'self'") : true, 'ground framing policy missing');
    ok(htaccess.includes('X-Frame-Options "SAMEORIGIN"') && htaccess.includes("frame-ancestors 'self'"),
        'ground .htaccess lost same-origin framing');
    const scriptTags = html.match(/<script\b[^>]*src="assets\/ground-view-camera\.js[^>]*>/g) || [];
    ok(scriptTags.length === 1 && /integrity="sha256-[A-Za-z0-9+/=]+"/.test(scriptTags[0]),
        'ground camera script lacks SRI integrity');
    const linkTags = html.match(/<link\b[^>]*href="assets\/ground-view-camera\.css[^>]*>/g) || [];
    ok(linkTags.length === 1 && /integrity="sha256-[A-Za-z0-9+/=]+"/.test(linkTags[0]),
        'ground camera stylesheet lacks SRI integrity');
    ok(htaccess.includes('ErrorDocument 403 /403.html') && htaccess.includes('ErrorDocument 429 /429.html'),
        '403/429 ErrorDocument wiring missing');
}

// 2. Error pages: no scripts or inline handlers.
for (const page of ['403.html', '404.html', '429.html']) {
    ok(exists(page), `${page} is missing`);
    if (!exists(page)) continue;
    const body = read(page);
    ok(!/<script\b/i.test(body), `${page} contains a script tag`);
    ok(!/\son[a-z]+\s*=/i.test(body), `${page} contains an inline event handler`);
    ok(!/javascript:/i.test(body), `${page} contains a javascript: URL`);
}

// 3. Profile export endpoint.
{
    const api = read('api-profile-export.php');
    ok(api.includes("atasoft_auth_require_method('GET')"), 'profile export must be GET only');
    ok(api.includes('atasoft_auth_require_api('), 'profile export must require an authenticated owner session');
    ok(api.includes('atasoft_auth_no_store()') && api.includes('Cache-Control: private, no-store'),
        'profile export must be no-store');
    ok(api.includes('Content-Disposition: attachment'), 'profile export must download as an attachment');
    ok(api.includes('X-Content-Type-Options: nosniff'), 'profile export lacks nosniff');
    ok(api.includes("if ($format !== 'csv')") && api.includes("$format = 'json'"),
        'profile export format whitelist missing');
    ok(/Spreadsheet apps treat a leading|formula/i.test(api), 'CSV formula-injection guard comment missing');
    ok(/preg_match\([^\n]*['"]\/\^\[=\+\\-@\]/.test(api) || api.includes("'='") || api.includes("'+'") || api.includes("'-'") || api.includes("'@'"),
        'CSV formula-injection guard not found');
    ok(!/\$export\s*=\s*\[[^\]]*['"]?(password|password_hash|token|session_id|api_key|secret)['"]?\s*=>/i.test(api),
        'profile export appears to include secret fields');
    ok(!api.includes('session_token') && !api.includes('access_token'), 'profile export leaks session/access tokens');
}

// 4. Replay global + edit rules.
{
    const api = read('api-replay.php');
    const extras = read('inc/replay-extras.php');
    ok(api.includes('atasoft_auth_require_csrf($auth)'), 'replay POST lost CSRF verification');
    ok(api.includes('atasoft_auth_require_method_get_or_post()'), 'replay method gate changed');
    ok(/atasoft_auth_require_api\(/.test(api), 'replay endpoint must require authentication');
    ok(extras.includes('1440') && /MINUTES|24 \* 60|86400/.test(extras), 'replay 24-hour cap not found');
    ok(extras.includes('timezone_identifiers_list()'), 'replay timezone whitelist missing');
    ok(extras.includes('DateTimeZone') && extras.includes('DateTimeImmutable'),
        'replay timezone handling not using DateTimeZone');
    // Bound parameters only: SQL passed to prepare()/query() must not
    // interpolate PHP variables inside its string literal.
    const sqlCalls = [...(extras + '\n' + api).matchAll(/->(?:prepare|query)\(\s*(['"])((?:\\.|(?!\1)[\s\S])*?)\1/g)];
    const interpolated = sqlCalls.map((m) => m[2]).filter((sql) => /\$[a-zA-Z_{]/.test(sql));
    ok(interpolated.length === 0, 'replay SQL interpolates PHP variables: ' + interpolated.slice(0, 2).join(' | '));
    ok(extras.includes('prepare('), 'replay store does not use prepared statements');
    // PDO::exec for DDL is expected; shell/eval primitives are not.
    ok(!/\beval\s*\(|shell_exec|passthru|proc_open|\bpopen\s*\(|\bsystem\s*\(/.test(extras + api),
        'replay code uses an execution primitive');
}

// 5. Fetched approach charts: no active or remote content.
{
    const charts = walk('public/assets/maps', '.svg').filter((file) => /GHA/.test(file));
    ok(charts.length >= 31, `expected 31 GHA charts, found ${charts.length}`);
    let active = [];
    let remote = [];
    for (const file of charts) {
        const svg = fs.readFileSync(path.join(root, file), 'utf8');
        if (/<script\b|<foreignObject\b|\son[a-z]+\s*=|javascript:|<!ENTITY/i.test(svg)) active.push(file);
        if (/(?:href|xlink:href)\s*=\s*["']https?:/i.test(svg)) remote.push(file);
    }
    ok(active.length === 0, 'active content found in GHA charts: ' + active.slice(0, 3).join(', '));
    ok(remote.length === 0, 'GHA charts reference remote resources: ' + remote.slice(0, 3).join(', '));
    const manifestPath = 'public/assets/maps/github-approach-charts-manifest.json';
    ok(exists(manifestPath), 'GHA manifest missing');
    if (exists(manifestPath)) {
        const raw = read(manifestPath);
        const manifest = JSON.parse(raw);
        ok(raw.includes('ptfstools/24charts') && raw.includes('6a268a39750559e83e40ff035bfce79b9c415a83'),
            'GHA manifest lost source repository/commit attribution');
        ok(/"sha256"\s*:\s*"[a-f0-9]{64}"/.test(raw), 'GHA manifest entries lack SHA-256');
    }
    ok(exists('public/assets/maps/GHA-ATTRIBUTION.md') || exists('ATTRIBUTION.md') || exists('public/assets/maps/ATTRIBUTION.md'),
        'GHA attribution document missing');
}

// 6. Seasonal overlay: same-origin, no dynamic code execution.
{
    const js = read('public/assets/seasonal/seasonal.js');
    ok(!/\beval\s*\(|new Function|document\.write/.test(js),
        'seasonal script uses a dynamic execution sink');
    ok(!/innerHTML\s*=\s*[^;]*(location|document\.URL|params\.get|searchParams)/.test(js),
        'seasonal innerHTML is fed from URL data');
    ok(/function htmlEscape\(/.test(js) && js.includes('htmlEscape(copy.'),
        'seasonal template does not escape its copy into innerHTML');
    ok(!/https?:\/\//.test(js), 'seasonal script embeds an absolute remote URL');
    ok(js.includes('localStorage') && js.includes('params.get'), 'seasonal script lost dismissal or preview handling');
    for (const file of ['christmas-tower.webp', 'christmas-tower.gif', 'new-year-runway.webp', 'new-year-runway.gif']) {
        ok(exists('public/assets/seasonal/' + file), `seasonal asset missing: ${file}`);
        ok(exists('desktop/assets/seasonal/' + file), `desktop seasonal asset missing: ${file}`);
    }
}

// 7. No secrets accidentally added in the new web files.
{
    const files = [
        'api-profile-export.php', 'inc/replay-extras.php', 'inc/replay-runway-thresholds.php',
        'public/assets/seasonal/seasonal.js', 'src/radarExtras.js',
        'tools/fetch-github-approach-charts.mjs', 'tools/tunnel-e2e.mjs', 'tools/tunnel-e2e-seed.php',
    ].filter(exists);
    let leaked = [];
    for (const file of files) {
        const text = fs.readFileSync(path.join(root, file), 'utf8');
        if (/BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY|sk_live_[A-Za-z0-9]|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}/.test(text)) leaked.push(file);
    }
    ok(leaked.length === 0, 'possible credential material in: ' + leaked.join(', '));
}

if (failures.length) {
    console.log(`FAIL (${failures.length}) of ${checks}\n`);
    for (const message of failures) console.log(`  - ${message}`);
    process.exit(1);
}

// 8. Live HTTP attack scan: auth, CSRF/Origin, SQL injection, replay edit
// validation, traversal/private paths, upload rejection and notepad inputs.
await import('./verify-security-v10-http.mjs');
console.log(`PASS (${checks} security checks + live HTTP scan)`);
