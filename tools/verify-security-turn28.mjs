import { cppSource } from './cpp-source.mjs';
// ATASOFT v10 - Turn 28 security + Flight Plan hardening gate.
//
// Covers the new Flight Plan surface and the security invariants the turn-27
// audit and this security round rely on:
//   1. Web Flight Plan fields are written with textContent/value only (no
//      innerHTML sink), length-capped in the markup and in the pure module.
//   2. Squawk conflict keys use the board key on both sides (own squawk never
//      leaks into the conflict set; "QA 1" unchanged squawk is accepted).
//   3. flightboard.php keeps its server-side gates (session guard, CSRF,
//      method check, rate limit, field allowlist + length cap, claim gate,
//      client "by" never trusted).
//   4. C++ window clamp keeps it above the bottom bar (corner clicks on
//      SAVE/CLOSE reach the window, not the bar hits) and the hidden selftest
//      clicks those corners at both screen clamps.
//   5. C++ delivery/security invariants: Ed25519 manifest verify, trusted
//      update URL, TLS 1.2+, redirects never, DPAPI session, WebView2
//      devtools off + message allowlist, no shell/eval sinks.
//   6. Live HTTP against an isolated PHP dev-router: unauthenticated
//      flightboard read/write refused, admin/private files refused, security
//      headers present, no X-Powered-By, no PHP stack trace leak.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { collectOtherSquawks, editSquawk, feedAircraftKey, feedAircraftList, fpBoardKey, normalizePlan, planToBoardFields, seedPlanFromFeed } from '../src/flightPlanEdit.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const checks = [];
function check(name, ok, detail = '') {
    checks.push({ name, ok: !!ok, detail: String(detail) });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' :: ' + detail : ''}`);
}

// ---------- 1. Web Flight Plan output + length caps ----------
{
    const win = read('src/flightPlanWindow.js');
    const edit = read('src/flightPlanEdit.js');
    const idx = read('index.php');
    check('web FP window never writes user data through an HTML sink',
        !/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/.test(win) && !/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/.test(edit));
    check('web FP window renders text through textContent / input.value only',
        win.includes('el.note.textContent') && win.includes('el.key.textContent') && win.includes('el.inputs[field].value') && win.includes("btn.setAttribute('aria-pressed', on ? 'true' : 'false')") && read('src/panel.js').includes("fplButton.id = 'panel-fpl-button'"));
    check('web FP markup caps every editable field length',
        ['id="fp-callsign" data-fp-field="callsign" maxlength="16"', 'id="fp-route" data-fp-field="route" maxlength="64"', 'id="fp-climb" data-fp-field="climb" maxlength="8"',
         'id="fp-level" data-fp-field="level" maxlength="6"', 'id="fp-dep" data-fp-field="dep" maxlength="4"', 'id="fp-arr" data-fp-field="arr" maxlength="4"', 'id="fp-squawk" data-fp-field="squawk" maxlength="4"'].every((n) => idx.includes(n)));
    check('web FP sanitizer strips symbols per field and caps length (one shared allowlist sanitiser)', win.includes('sanitizeFpField(field, input.value)') && !win.includes('sanitizeInput') && /for \(const field of FP_FIELDS\)/.test(edit) && edit.includes("v.replace(/[^0-9]/g, '').slice(0, 4)") && edit.includes("v.replace(/[^A-Z]/g, '').slice(0, 4)") && edit.includes('.slice(0, 64)') && edit.includes('.slice(0, 16)'));
    const norm = normalizePlan({ type: 'vfr', callsign: '<img src=x onerror=alert(1)>' + 'A'.repeat(40), route: 'A'.repeat(200), climb: 'x'.repeat(40), level: '9'.repeat(40), dep: 'i<>t!ko', arr: 'irfd<script>', squawk: '12ab3456' });
    check('web normalizePlan caps every field (16/64/8/6/4/4/4) and keeps an allowlist charset',
        norm.callsign.length <= 16 && norm.route.length <= 64 && norm.climb.length <= 8 && norm.level.length <= 6 && norm.dep.length <= 4 && norm.arr.length <= 4 && norm.squawk.length <= 4
        && !/[<>]/.test(norm.callsign + norm.route + norm.dep + norm.arr) && norm.type === 'VFR', JSON.stringify({ cs: norm.callsign, dep: norm.dep, sq: norm.squawk }));
    check('C++ FP typing limits match the web caps (16/64/8/6/4/4/4)',
        ['case atc::fpwin::FocusFpCallsign: target = &fe.callsign; limit = 16; break;', 'case atc::fpwin::FocusFpRoute:    target = &fe.route;    limit = 64; break;',
         'case atc::fpwin::FocusFpClimb:    target = &fe.climb;    limit = 8;  break;', 'case atc::fpwin::FocusFpLevel:    target = &fe.level;    limit = 6;  break;',
         'case atc::fpwin::FocusFpDep:      target = &fe.dep;      limit = 4;  break;', 'case atc::fpwin::FocusFpArr:      target = &fe.arr;      limit = 4;  break;',
         'case atc::fpwin::FocusFpSquawk:   target = &fe.squawk;   limit = 4;  break;'].every((n) => cppSource('app').includes(n)) && !/focusField == 6[1-7]/.test(cppSource('app')));
    check('C++ FP save normalises and caps values before use', cppSource('app').includes('e.dep = atc::fpwin::trimUpper(e.dep).substr(0, 4);') && cppSource('app').includes('e.arr = atc::fpwin::trimUpper(e.arr).substr(0, 4);'));
}
// ---------- 2. Squawk conflict key on both sides ----------
{
    check('flight board key normalisation is shared: "QA 1" -> "QA-1"', fpBoardKey('QA 1') === 'QA-1' && fpBoardKey(' qa_1 ') === 'QA-1' && fpBoardKey('qa--1') === 'QA-1');
    const list = [{ callsign: 'QA 1', squawk: '1234' }, { callsign: 'PGS12', squawk: '4521' }];
    const others = collectOtherSquawks(list, 'QA-1', new Map([['QA-1', { squawk: '1234' }], ['PGS12', { squawk: '4521' }]]));
    check('own squawk never enters the conflict set for a spaced callsign', !others.has('1234') && others.has('4521'), [...others].join(','));
    const own = editSquawk('1234', others, 'QA-1');
    check('unchanged own squawk is accepted for "QA 1" (no auto regeneration)', own.ok === true && own.autoAssigned === false && own.value === '1234', JSON.stringify(own));
    const clash = editSquawk('4521', others, 'QA-1');
    check("another aircraft's live squawk is refused and auto-replaced", clash.autoAssigned === true && /^[0-7]{4}$/.test(clash.value) && clash.value !== '4521' && !others.has(clash.value) && clash.rejected === '4521', JSON.stringify(clash));
    const win = read('src/flightPlanWindow.js');
    const feedMap = { 'QA 1': { squawk: '1234', flightPlan: { callsign: 'QA 1', flightrules: 'VFR', departing: 'IRFD', arriving: 'ITKO', route: 'IRFD DCT ITKO', flightlevel: 'FL090' } }, 'PGS12': { squawk: '4521', flightPlan: null } };
    const feedOthers = collectOtherSquawks(feedAircraftList(feedMap), 'QA-1', new Map([['QA-1', { squawk: '1234' }]]));
    check('web window works on the real data.php feed shape (map keyed by callsign, ac.flightPlan, no ac.callsign)',
        win.includes('feedAircraftKey(id, ac)') && win.includes('feedAircraftList(ctx.aircraftData)') && win.includes('seedPlanFromFeed(id, ac, record, key)')
        && feedAircraftKey('QA 1', feedMap['QA 1']) === 'QA-1' && feedOthers.has('4521') && !feedOthers.has('1234')
        && editSquawk('4521', feedOthers, 'QA-1').autoAssigned === true && editSquawk('1234', feedOthers, 'QA-1').autoAssigned === false
        && seedPlanFromFeed('QA 1', feedMap['QA 1'], null, 'QA-1').dep === 'IRFD' && seedPlanFromFeed('QA 1', feedMap['QA 1'], null, 'QA-1').type === 'VFR');
}
// ---------- 3. flightboard.php server-side gates ----------
{
    const fb = read('flightboard.php');
    check('flightboard.php is behind the session guard', fb.includes("require_once __DIR__ . '/inc/auth/api-guard.php'"));
    check('flightboard.php rejects non-GET/POST with 405', fb.includes('http_response_code(405)'));
    check('flightboard.php enforces the session CSRF token (hash_equals)', fb.includes("HTTP_X_ATASOFT_CSRF") && fb.includes('hash_equals($boardCsrfKnown, $boardCsrf)') && fb.includes("http_response_code(403)"));
    check('flightboard.php rate-limits writes (429)', fb.includes('http_response_code(429)'));
    check('flightboard.php allows known fields only, caps values and keeps the claim gate',
        fb.includes('MAX_FIELD') && fb.includes('mb_substr($text, 0, $limit)') && fb.includes('FIELD_LIMITS') && fb.includes('function board_claim') && fb.includes('amendment') && fb.includes('board_positions()') && fb.includes('MAX_FLIGHTS'));
    check('flightboard.php never trusts a client "by" value', !/\$by\s*=\s*\$payload\[['"]by['"]\]/.test(fb) && fb.includes('atasoftUser'));
    const adminSrc = read('admin.php');
    check('admin panel gates: sign-in only when logged out, session CSRF on actions and logout, rate-limited login',
        adminSrc.includes("atasoft_is_logged_in() && ($adminCsrf === '' || !hash_equals($adminCsrf, $sentCsrf))") && adminSrc.includes('hash_equals($adminCsrf, $sentCsrf)')
        && adminSrc.includes("hash_equals((string) ($_SESSION['atasoft_csrf'] ?? ''), (string) ($_POST['csrf'] ?? ''));")
        && adminSrc.includes("atasoft_auth_rate_limit('admin_login:'") && adminSrc.includes('Admin sign-in'));
    check('chat endpoint requires CSRF and rate-limit writes',
        read('inc/auth/chat-endpoint.php').includes('atasoft_auth_require_csrf($auth);') && read('inc/auth/chat-endpoint.php').includes('rate_limited')
        && read('logout.php').includes('atasoft_auth_csrf($auth)') && read('api-chat.php').includes('inc/auth/bootstrap.php') && read('api-chat.php').includes('chat-endpoint.php'));
    check('web window force-flag bypass exists only in the window module caller',
        read('src/flightBoard.js').includes('opts.force !== true') && (read('src/flightBoard.js').match(/force:\s*true|force === true|force !== true/g) || []).length <= 3
        && (read('src/flightPlanWindow.js').match(/force:\s*true/g) || []).length === 1);
}
// ---------- 4. C++ Flight Plan clamp above the bottom bar ----------
{
    const app = cppSource('app');
    const st = read('desktop/src/app_selftest.cpp');
    const radar = cppSource('radar');
    check('C++ window clamp keeps it between the top bar and the bottom bar through the shared helper (top 54, bottom 36)',
        app.includes('clampWindowToBars(fpRect.x, fpRect.y, fpRect.w, fpRect.h, (float)ui.width(), (float)ui.height())') && !app.includes('ui.height() + 18.0f')
        && read('desktop/src/flightplan_window.h').includes('kWindowInsetTop = 54.0f') && read('desktop/src/flightplan_window.h').includes('kWindowInsetBottom = 36.0f'));
    check('web clamp uses the same insets (top 54, bottom 36)',
        read('src/flightPlanEdit.js').includes('FP_WINDOW_INSETS = { top: 54, bottom: 36 }') && read('src/flightPlanWindow.js').includes('clampWindowPos(x, y, w, h, vw, vh, undefined, FP_WINDOW_INSETS)'));
    check('C++ selftest clicks the SAVE/CLOSE corners at the bottom-right and top-left clamps',
        ['54-fp-br-save', '55-fp-br-close', '56-fp-tl-save', '57-fp-tl-close'].every((n) => st.includes(`"${n}"`)) && st.includes('step.op == "fpclickbtn"') && st.includes('it->rect.right() - 3.0f, it->rect.bottom() - 3.0f') && st.includes('qaPaintNow();'));
    check('C++ window controls are inside the window rect above the bottom bar (SAVE/CLOSE at bottom-34) and hits go through fpHit',
        radar.includes("r.bottom() - 34.0f") && radar.includes('fpHit(saveBtn, "fp:save")') && radar.includes('fpHit(closeBtn, "fp:close")') && !/\bhit\(saveBtn/.test(radar)
        && read('desktop/src/shell.cpp').includes('void App::fpHit(Rect rect, const std::string& id) {\n    hit(rect, id);\n}') && !read('desktop/src/shell.cpp').includes('fpAppendHits')
        && read('desktop/src/shell.cpp').indexOf('drawRadar(') < read('desktop/src/shell.cpp').indexOf('drawSettingsOverlay();'));
}
// ---------- 5. C++ delivery + WebView2 + secret hygiene ----------
{
    const up = read('desktop/src/updater.cpp');
    const common = read('desktop/src/common.cpp');
    const browser = read('desktop/src/browser.cpp');
    const all = ['desktop/src/updater.cpp', 'desktop/src/installer.cpp', 'desktop/src/main.cpp'].map(read).concat(cppSource('app')).join('\n');
    check('updater verifies the Ed25519 manifest signature before using the feed', up.includes('verifyManifestSignature(root, &signatureError)') && up.includes('verifyManifestSignature(data, &signatureError)'));
    check('updater only downloads from a trusted URL and checks SHA-256 before staging', up.includes('isTrustedUpdateUrl(') && up.includes('entry.sha256.size() != 64') && up.includes('localSha != entry.sha256'));
    check('updater origin allowlist accepts only the compiled site + loopback', up.includes('DEFAULT_ORIGIN') && up.includes('loopback(L"http://127.0.0.1")') && up.includes('if (!canonical && !loopback'));
    check('HTTP client forces TLS 1.2+ and never follows redirects', common.includes('WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2') && common.includes('WINHTTP_OPTION_REDIRECT_POLICY_NEVER') && !/SECURITY_FLAG_IGNORE|WINHTTP_OPTION_SECURITY_FLAGS/.test(common));
    check('session token at rest is DPAPI-encrypted', common.includes('CryptProtectData(') && !/CryptUnprotectData\([^)]*nullptr, nullptr, nullptr, nullptr, 0/.test(common));
    check('WebView2 disables devtools and the bridge accepts only the ground allowlist messages',
        browser.includes('put_AreDevToolsEnabled(FALSE)') && browser.includes('if (!args || (!isGroundPage() && !groundNavigation)) return;')
        && browser.includes('if (message == L"ground:close") postClose();') && browser.includes('else if (message == L"ground:ready") postReady();') && browser.includes('else if (message.rfind(L"ground:diag:", 0) == 0) logNote(message);'));
    check('no shell/eval sinks in the desktop client', !/\bsystem\(|\bpopen\(|_popen\(|WinExec\(|eval\(/.test(all) && !/LoadLibrary[AW]?\(/.test(all));
    check('no private key / secret literals in the tracked web or desktop sources',
        !/BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY/.test(read('desktop/src/release_key.h') + read('.htaccess')) && fs.existsSync(path.join(root, 'desktop/src/release_key.h')));
}
// ---------- 6. Live HTTP: isolated PHP dev-router ----------
async function live() {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-sec28-'));
    const dbPath = path.join(tmp, 'atc24radar.sqlite');
    fs.copyFileSync(path.join(root, 'storage/atc24radar.sqlite'), dbPath);
    const port = 8147;
    const origin = `http://127.0.0.1:${port}`;
    const boardPath = path.join(tmp, 'flightboard.json');
    const controllersPath = path.join(tmp, 'controllers.json');
    fs.writeFileSync(controllersPath, '{"controllers":[]}\n');
    const php = spawn('php', ['-S', `127.0.0.1:${port}`, 'tools/dev-router.php'], {
        cwd: root,
        env: {
            ...process.env, ATASOFT_DB_PATH: dbPath,
            ATASOFT_MAINTENANCE_PATH: path.join(tmp, 'no-maintenance.json'),
            ATASOFT_STATUS_PATH: path.join(tmp, 'status.json'),
            ATASOFT_ANNOUNCEMENT_PATH: path.join(tmp, 'announcements.json'),
            ATASOFT_FLIGHTBOARD_FILE: boardPath, ATASOFT_CONTROLLERS_FILE: controllersPath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    let up = false;
    for (let i = 0; i < 40 && !up; i++) { await sleep(150); try { const r = await fetch(origin + '/api-session.php'); up = r.status > 0; } catch (_) {} }
    check('isolated PHP server started on 127.0.0.1', up);
    if (!up) { try { php.kill(); } catch (_) {} return; }
    const req = async (p, opts = {}) => {
        try { const r = await fetch(origin + p, { redirect: 'manual', ...opts }); const text = await r.text(); return { status: r.status, headers: r.headers, text }; }
        catch (e) { return { status: 0, headers: new Headers(), text: String(e) }; }
    };
    try {
        const g = await req('/flightboard.php');
        check('unauthenticated GET flightboard.php is refused (401/403)', [401, 403].includes(g.status) && !g.text.includes('"flights"'), `status=${g.status}`);
        const p1 = await req('/flightboard.php', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'set', key: 'QFA123', fields: { squawk: '1234' }, by: 'x' }) });
        check('unauthenticated POST flightboard.php is refused and writes nothing', [401, 403].includes(p1.status) && !fs.existsSync(boardPath), `status=${p1.status} file=${fs.existsSync(boardPath)}`);
        const p2 = await req('/flightboard.php', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Atasoft-CSRF': 'forged' }, body: JSON.stringify({ action: 'set', key: 'QFA123', fields: { squawk: '4521' } }) });
        check('POST flightboard.php with a forged CSRF token is refused', [401, 403].includes(p2.status) && !fs.existsSync(boardPath), `status=${p2.status}`);
        const p3 = await req('/flightboard.php', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        check('PUT flightboard.php is refused (401/403/405)', [401, 403, 405].includes(p3.status), `status=${p3.status}`);
        const adm = await req('/admin.php');
        // The admin panel has its own password sign-in: an unauthenticated GET
        // must return the sign-in page only (never panel forms such as logout
        // or maintenance_save), and a wrong password POST must stay there.
        const admIsLoginOnly = [301, 302, 303, 401, 403].includes(adm.status)
            || (adm.status === 200 && /type="password"/.test(adm.text) && /Admin sign-in/.test(adm.text) && !/value="logout"|value="maintenance_save"|value="status_update"/.test(adm.text));
        check('admin.php unauthenticated shows only the password sign-in (no panel forms)', admIsLoginOnly && !/Fatal error|Stack trace/i.test(adm.text), `status=${adm.status}`);
        const admBad = await req('/admin.php', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'password=wrong-turn28-password' });
        check('admin.php wrong password does not authenticate (still sign-in, no panel forms)',
            /type="password"/.test(admBad.text) && !/value="logout"|value="maintenance_save"|value="status_update"/.test(admBad.text), `status=${admBad.status}`);
        for (const p of ['/desktop/src/app.cpp', '/desktop/build.ps1', '/.git/config', '/.env', '/api/config/config.php', '/api/config/database.php', '/cache/', '/tools/dev-router.php', '/storage/atc24radar.sqlite', '/.pkg-v14/admin.php', '/.pkg-admin-hotfix/admin.php', '/.htaccess']) {
            const r = await req(p);
            check(`private path ${p} is refused`, [401, 403, 404].includes(r.status) && !/<\?php|sqlite format|\[core\]|DB_PASS|root:/i.test(r.text.slice(0, 4000)), `status=${r.status}`);
        }
        const home = await req('/');
        const h = home.headers;
        check('site response carries the security headers', home.status === 200 && (h.get('x-content-type-options') || '').includes('nosniff') && !!h.get('x-frame-options') && !!h.get('referrer-policy') && !!h.get('content-security-policy') && h.get('x-powered-by') === null,
            `status=${home.status} csp=${!!h.get('content-security-policy')} xfo=${h.get('x-frame-options')}`);
        const bad = await req('/flightboard.php?x=%ZZ%00');
        const leak = /Fatal error|Warning:|Notice:|Stack trace|on line \d+|PDOException|\.php:\d+/i;
        check('errors do not leak PHP stack traces or paths', !leak.test(bad.text) && !leak.test(g.text) && !leak.test(adm.text), `status=${bad.status}`);
        const cors = await req('/api-state.php', { headers: { Origin: 'https://evil.example' } });
        check('API does not echo an outside Origin in CORS', (cors.headers.get('access-control-allow-origin') || '') !== 'https://evil.example' && (cors.headers.get('access-control-allow-origin') || '') !== '*', `acao=${cors.headers.get('access-control-allow-origin')}`);
        // download.php ignores query file names (it renders the static download
        // page); a traversal attempt must never return a file from disk.
        for (const p of ['/download.php?file=../../../../Windows/win.ini', '/download.php?file=..%2F..%2F..%2FWindows%2Fwin.ini', '/api/v24/update.php?file=../../../../Windows/win.ini']) {
            const trav = await req(p);
            check(`traversal probe ${p} leaks no file content`, [200, 400, 403, 404].includes(trav.status) && !trav.text.includes('[fonts]') && !trav.text.includes('[extensions]') && !trav.text.includes('[Mail]'), `status=${trav.status}`);
        }
    } finally {
        try { php.kill(); } catch (_) {}
        await sleep(200);
        try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
    }
}

try { await live(); } catch (e) { check('live security probe completed', false, String(e && e.message || e).slice(0, 200)); }
const failed = checks.filter((c) => !c.ok);
console.log(`\n${failed.length === 0 ? 'PASS' : 'FAIL'} (${checks.length} turn-28 security checks, ${failed.length} failed)`);
if (failed.length) { for (const f of failed) console.log('  - ' + f.name + (f.detail ? ' :: ' + f.detail : '')); process.exit(1); }
