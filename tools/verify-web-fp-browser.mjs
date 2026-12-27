// ATASOFT v10 - Turn 29: real browser DOM test of the web Flight Plan window.
// Headless Chromium via the DevTools protocol (real mouse/keyboard input):
// badge click -> window opens, layout vs C++ geometry, drag + screen clamp,
// DEP/ARR list, window -> board, board -> window, squawk conflict -> auto,
// unchanged own squawk accepted, sanitiser on typing, close.
// Usage: node tools/verify-web-fp-browser.mjs [--out-dir docs/v10-shots]
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { webAssetToken } from './asset-token.mjs';

const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const outIdx = args.indexOf('--out-dir');
const outDir = outIdx >= 0 ? path.resolve(args[outIdx + 1] || '.') : path.join(root, 'docs', 'v10-shots');
const shots = path.join(outDir, 'turn29-web-fp-open.png');
const shotsAuto = path.join(outDir, 'turn29-web-fp-auto.png');
const domJson = path.join(outDir, 'turn29-web-fp-dom.json');
const checks = [];
function check(name, ok, detail = '') {
    checks.push({ name, ok: !!ok, detail: String(detail) });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' :: ' + detail : ''}`);
}

function findBrowser() {
    const cands = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].filter(Boolean);
    for (const c of cands) if (fs.existsSync(c)) return c;
    // Playwright's managed Chromium (headless shell is enough for CDP).
    const pw = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright');
    if (fs.existsSync(pw)) {
        for (const d of fs.readdirSync(pw)) {
            for (const rel of ['chrome-win/chrome.exe', 'chrome-win64/chrome.exe', 'chrome-win/headless_shell.exe', 'chrome-headless-shell-win64/chrome-headless-shell.exe']) {
                const p = path.join(pw, d, rel);
                if (fs.existsSync(p)) return p;
            }
        }
    }
    return '';
}

const indexSrc = fs.readFileSync(path.join(root, 'index.php'), 'utf8');
const a = indexSrc.indexOf('<section id="fp-window"');
const b = indexSrc.indexOf('</section>', a);
const markup = a >= 0 && b >= 0 ? indexSrc.slice(a, b + '</section>'.length) : '';
const asset = webAssetToken();
const harness = `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="/public/style.css"><link rel="stylesheet" href="/public/style-v10-redesign.css">
<style>html,body{margin:0;width:100%;height:100%;background:#0a1018;overflow:hidden}</style></head><body>
<svg id="scope" width="1440" height="900" style="position:fixed;left:0;top:0">
  <g class="ac-fpl-btn" id="badge" data-fpl-id="QA 1" transform="translate(400,300)">
    <rect width="24" height="14" rx="3" fill="#0b131c" stroke="#e5a93c"></rect>
    <text x="12" y="10" text-anchor="middle" font-size="7.2" font-weight="700" fill="#ffd27a">FPL</text>
  </g>
</svg>
${markup}
<script>
window.addEventListener('error', (e) => { window.__fpErr = String(e.message || e.error); });
window.addEventListener('unhandledrejection', (e) => { window.__fpErr = String(e.reason && e.reason.stack || e.reason); });
</script>
<script type="module">
import { ctx } from '/src/radarContext.js?v=${asset}';
ctx.aircraftData = {
  'QA 1': { heading: 90, altitude: 900, squawk: '1234', flightPlan: { callsign: 'QA 1', flightrules: 'VFR', departing: 'IRFD', arriving: 'ITKO', route: 'IRFD DCT ITKO', flightlevel: 'FL090' } },
  'PGS12': { heading: 270, altitude: 33000, squawk: '4521', flightPlan: null },
};
import { getFlightRecord, setFlightField } from '/src/flightBoard.js?v=${asset}';
window.__boardGet = getFlightRecord;
window.__boardSet = setFlightField;
await import('/src/flightPlanWindow.js');
window.__fpReady = true;
</script></body></html>`;

const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = decodeURIComponent(u.pathname);
    if (p === '/harness.html') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(harness); return; }
    if (p === '/flightboard.php') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true,"flights":{}}'); return; }
    const rel = p.replace(/^\/+/, '');
    if (!/^(src|public)\//.test(rel) || rel.includes('..')) { res.writeHead(404); res.end('nope'); return; }
    const file = path.join(root, rel);
    if (!fs.existsSync(file)) { res.writeHead(404); res.end('missing'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
});

const browserPath = findBrowser();
if (!browserPath) { console.error('FAIL no Chromium/Chrome/Edge found for the browser test'); process.exit(1); }
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-fp-browser-'));
const dbgPort = 9400 + Math.floor(Math.random() * 400);
const browser = spawn(browserPath, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--mute-audio', `--remote-debugging-port=${dbgPort}`,
    `--user-data-dir=${tmpProfile}`, '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws = null;
try {
    let target = null;
    for (let i = 0; i < 60 && !target; ++i) {
        await sleep(150);
        try {
            const list = await (await fetch(`http://127.0.0.1:${dbgPort}/json/list`)).json();
            target = list.find((t) => t.type === 'page');
        } catch (_) { /* not up yet */ }
    }
    if (!target) throw new Error('browser debugging endpoint did not start');
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
    let msgId = 0;
    const pending = new Map();
    ws.addEventListener('message', (ev) => {
        const m = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8'));
        if (m.id && pending.has(m.id)) {
            const { res, rej } = pending.get(m.id);
            pending.delete(m.id);
            if (m.error) rej(new Error(m.error.message)); else res(m.result);
        }
    });
    const cdp = (method, params = {}) => new Promise((res, rej) => {
        const id = ++msgId;
        pending.set(id, { res, rej });
        ws.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => {
        const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (r.exceptionDetails) throw new Error('evaluate failed: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
        return r.result.value;
    };
    const mouse = (type, x, y, extra = {}) => cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', ...extra });
    const click = async (x, y, clickCount = 1) => {
        await mouse('mouseMoved', x, y, { button: 'none' });
        await mouse('mousePressed', x, y, { clickCount });
        await mouse('mouseReleased', x, y, { clickCount });
        await sleep(60);
    };
    const drag = async (x1, y1, x2, y2) => {
        await mouse('mouseMoved', x1, y1, { button: 'none' });
        await mouse('mousePressed', x1, y1, { clickCount: 1 });
        for (let i = 1; i <= 6; ++i) await mouse('mouseMoved', x1 + (x2 - x1) * i / 6, y1 + (y2 - y1) * i / 6, { buttons: 1 });
        await mouse('mouseReleased', x2, y2, { clickCount: 1 });
        await sleep(80);
    };
    const center = async (sel) => {
        const r = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
        if (!r) throw new Error('element not found: ' + sel);
        return { ...r, x: r.x + r.w / 2, y: r.y + r.h / 2 };
    };
    const clickSel = async (sel, count = 1) => { const c = await center(sel); await click(c.x, c.y, count); return c; };
    const key = (type, k, code, vk, modifiers = 0) => cdp('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
    const replaceText = async (sel, text) => {
        await clickSel(sel, 1);
        await key('rawKeyDown', 'a', 'KeyA', 65, 2);
        await key('keyUp', 'a', 'KeyA', 65, 2);
        await cdp('Input.insertText', { text });
        await sleep(60);
    };
    const shot = async (file) => {
        const r = await cdp('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    };
    const fpState = () => evaluate(`(() => {
        const root = document.getElementById('fp-window');
        const r = root.getBoundingClientRect();
        const val = (id) => document.getElementById(id).value;
        const rect = (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round((b.x - r.x) * 10) / 10, y: Math.round((b.y - r.y) * 10) / 10, w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10 }; };
        return {
            open: root.dataset.open === 'true' && !root.hidden, root: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
            key: document.getElementById('fp-key').textContent, type: document.getElementById('fp-type-vfr').classList.contains('is-active') ? 'VFR' : 'IFR',
            callsign: val('fp-callsign'), route: val('fp-route'), climb: val('fp-climb'), level: val('fp-level'), dep: val('fp-dep'), arr: val('fp-arr'), squawk: val('fp-squawk'),
            note: document.getElementById('fp-note').textContent, autoHidden: document.getElementById('fp-auto').hidden, autoText: document.getElementById('fp-auto').textContent, publishedHidden: document.getElementById('fp-published').hidden,
            squawkAuto: document.getElementById('fp-squawk').classList.contains('is-auto'), squawkError: document.getElementById('fp-squawk').classList.contains('is-error'),
            depMenuHidden: document.getElementById('fp-dep-menu').hidden, depListItems: document.querySelectorAll('#fp-dep-menu .fp-list-item').length,
            depListSel: [...document.querySelectorAll('#fp-dep-menu .fp-list-item.is-sel')].map((e) => e.dataset.code).join(','),
            arrMenuHidden: document.getElementById('fp-arr-menu').hidden,
            arrListSel: [...document.querySelectorAll('#fp-arr-menu .fp-list-item.is-sel')].map((e) => e.dataset.code).join(','),
            board: window.__boardGet('QA-1') || null,
            rects: { save: rect('#fp-save'), close: rect('#fp-close-bottom'), closeX: rect('#fp-close'), head: rect('#fp-drag'), callsign: rect('#fp-callsign'), route: rect('#fp-route'),
                climb: rect('#fp-climb'), level: rect('#fp-level'), dep: rect('#fp-dep'), depBtn: rect('#fp-dep-list'), arr: rect('#fp-arr'), arrBtn: rect('#fp-arr-list'),
                squawk: rect('#fp-squawk'), auto: rect('#fp-auto'), seg: rect('.fp-seg'), ifr: rect('#fp-type-ifr'), vfr: rect('#fp-type-vfr'),
                labelType: rect('.fp-l-type'), labelRoute: rect('.fp-l-route'), labelSquawk: rect('.fp-l-squawk'), note: rect('#fp-note'),
                menu: rect('#fp-dep-menu'), item0: rect('#fp-dep-menu .fp-list-item') },
        };
    })()`);

    await cdp('Page.enable');
    await cdp('Runtime.enable');
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/harness.html` });
    let ready = false;
    for (let i = 0; i < 60 && !ready; ++i) { await sleep(100); ready = await evaluate('window.__fpReady === true').catch(() => false); }
    if (!ready) throw new Error('harness modules did not load: ' + await evaluate('String(window.__fpErr)'));

    const dom = { steps: {} };
    // 1. Badge click opens the window (real SVG badge, delegated click).
    await click(412, 307);
    await sleep(120);
    let s = await fpState();
    dom.steps.open = s;
    check('browser: FPL badge click opens the Flight Plan window (330 x 262)', s.open === true && s.root.w === 330 && s.root.h === 262, JSON.stringify(s.root));
    check('browser: window seeds from the real data.php feed shape (map key "QA 1", ac.flightPlan)', s.key === 'QA 1' && s.callsign === 'QA 1' && s.type === 'VFR' && s.route === 'IRFD DCT ITKO' && s.level === 'FL090' && s.dep === 'IRFD' && s.arr === 'ITKO' && s.squawk === '1234',
        JSON.stringify({ key: s.key, cs: s.callsign, type: s.type, dep: s.dep, arr: s.arr, sq: s.squawk, lvl: s.level }));
    await shot(shots);
    // 2. Layout parity with the C++ window (box offsets from App::drawFlightPlanWindow).
    const expect = {
        save: { x: 188, y: 228, w: 70, h: 24 }, close: { x: 264, y: 228, w: 56, h: 24 }, closeX: { x: 303, y: 5, w: 22, h: 22 },
        callsign: { x: 168, y: 47, w: 152, h: 20 }, route: { x: 10, y: 76, w: 310, h: 20 }, climb: { x: 10, y: 105, w: 152, h: 20 },
        level: { x: 168, y: 105, w: 152, h: 20 }, dep: { x: 10, y: 134, w: 128, h: 20 }, depBtn: { x: 141, y: 134, w: 21, h: 20 },
        arr: { x: 168, y: 134, w: 128, h: 20 }, arrBtn: { x: 299, y: 134, w: 21, h: 20 }, squawk: { x: 10, y: 163, w: 96, h: 20 },
        seg: { x: 10, y: 47, w: 92, h: 20 }, labelType: { x: 10, y: 38, w: null, h: 9 }, labelRoute: { x: 10, y: 67, w: null, h: 9 },
        labelSquawk: { x: 10, y: 154, w: null, h: 9 }, head: { x: 1, y: 1, w: 328, h: 30 },
        ifr: { x: 11, y: 48, w: 45, h: 18 }, vfr: { x: 56, y: 48, w: 45, h: 18 }, note: { x: 10, y: 186, w: 310, h: 12 },
    };
    let maxDelta = 0, worst = '';
    const geomOk = Object.entries(expect).every(([k, e]) => {
        const r = s.rects[k];
        if (!r) { worst = k + ' missing'; return false; }
        for (const f of ['x', 'y', 'w', 'h']) {
            if (e[f] == null) continue;
            const d = Math.abs(r[f] - e[f]);
            if (d > maxDelta) { maxDelta = d; worst = `${k}.${f} web=${r[f]} cpp=${e[f]}`; }
            if (d > 2) return false;
        }
        return true;
    });
    check('browser: layout matches the C++ window within 2 px (boxes, segments, labels, buttons)', geomOk, `max delta=${maxDelta}px ${worst}`);
    check('browser: save/close hit boxes are inside the window bottom with the C++ rects', s.rects.save && s.rects.save.y + s.rects.save.h === 252 && s.rects.close.x + s.rects.close.w === 320);
    // 3. Drag + clamp (bottom-right and top-left) inside the bar insets.
    const head = { x: s.root.x + 60, y: s.root.y + 14 };
    await drag(head.x, head.y, head.x + 5000, head.y + 5000);
    const br = await fpState();
    dom.steps.clampedBr = { x: br.root.x, y: br.root.y };
    check('browser: drag clamps at bottom-right above the bottom bar (1102, 602 at 1440x900)', br.root.x === 1102 && br.root.y === 602, `${br.root.x},${br.root.y}`);
    await drag(br.root.x + 60, br.root.y + 14, -5000, -5000);
    const tl = await fpState();
    dom.steps.clampedTl = { x: tl.root.x, y: tl.root.y };
    check('browser: drag clamps at top-left below the top bar (8, 54 at 1440x900)', tl.root.x === 8 && tl.root.y === 54, `${tl.root.x},${tl.root.y}`);
    // Put the window mid-screen for the interaction steps.
    await drag(tl.root.x + 60, tl.root.y + 14, 560, 300);
    // 4. DEP list: open, pick IBTH; window -> board; ARR list open/close.
    await clickSel('#fp-dep-list');
    let s2 = await fpState();
    check('browser: DEP list button opens the 8-airport menu under the field', s2.depMenuHidden === false && s2.depListItems === 8 && s2.rects.menu && Math.abs((s2.rects.menu.x + s2.root.x) - (s2.root.x + 10)) < 2 && Math.abs((s2.rects.menu.y + s2.root.y) - (s2.root.y + 158)) <= 2,
        s2.rects.menu ? `menu=${s2.rects.menu.x},${s2.rects.menu.y} ${s2.rects.menu.w}x${s2.rects.menu.h}` : 'none');
    await clickSel('#fp-dep-menu .fp-list-item[data-code="IBTH"]');
    let s3 = await fpState();
    dom.steps.depPicked = { dep: s3.dep, board: s3.board, sel: s3.depListSel };
    check('browser: list pick sets DEP, closes the menu, highlights the pick', s3.dep === 'IBTH' && s3.depMenuHidden === true && s3.depListSel === 'IBTH');
    check('browser: window -> board store (DEP committed to QA-1 record)', s3.board && s3.board.dep === 'IBTH' && s3.board.squawk === '1234', JSON.stringify(s3.board));
    await clickSel('#fp-arr-list');
    const sArr = await fpState();
    check('browser: ARR list opens independently', sArr.arrMenuHidden === false && sArr.depMenuHidden === true);
    await clickSel('#fp-arr-list');
    await clickSel('#fp-arr-list');
    await clickSel('#fp-arr-menu .fp-list-item[data-code="IGAR"]');
    const sArrPick = await fpState();
    dom.steps.arrPicked = { arr: sArrPick.arr, board: sArrPick.board, sel: sArrPick.arrListSel };
    check('browser: ARR list pick sets ARR, closes the menu, highlights the pick and commits to the board', sArrPick.arr === 'IGAR' && sArrPick.arrMenuHidden === true && sArrPick.arrListSel === 'IGAR' && sArrPick.board && sArrPick.board.arr === 'IGAR', JSON.stringify(sArrPick.arrListSel));
    // 5. Board -> window: a board edit for the open flight reaches the window.
    await evaluate(`window.__boardSet('QA-1', 'arr', 'ISAU', { force: true, by: 'TST' })`);
    await sleep(80);
    const s4 = await fpState();
    dom.steps.boardToWindow = { arr: s4.arr };
    check('browser: board -> window (ARR edit on the board store updates the open window)', s4.arr === 'ISAU', s4.arr);
    // 6. Squawk conflict -> AUTO, board updated, note + badge shown.
    await replaceText('#fp-squawk', '4521');
    await clickSel('#fp-save');
    await sleep(100);
    const s5 = await fpState();
    dom.steps.auto = { squawk: s5.squawk, note: s5.note, autoHidden: s5.autoHidden, board: s5.board };
    check('browser: squawk used by another aircraft (4521) is refused and auto-replaced', /^[0-7]{4}$/.test(s5.squawk) && s5.squawk !== '4521' && /^SQUAWK 4521 IN USE - AUTO \d{4} · PUBLISHED$/.test(s5.note) && s5.squawkAuto === true && s5.autoHidden === false && s5.autoText === 'AUTO' && s5.publishedHidden === false, `${s5.squawk} | ${s5.note} | autoHidden=${s5.autoHidden} | squawkAuto=${s5.squawkAuto}`);

    check('browser: auto squawk is committed to the board record', s5.board && s5.board.squawk === s5.squawk && s5.board.squawk !== '4521', JSON.stringify(s5.board && s5.board.squawk));
    check('browser: AUTO badge sits at the C++ rect (112,163,44x20) when shown', s5.autoHidden === false && s5.rects.auto && s5.rects.auto.x === 112 && s5.rects.auto.y === 163 && s5.rects.auto.w === 44 && s5.rects.auto.h === 20, JSON.stringify(s5.rects.auto));
    await shot(shotsAuto);
    // 7. Own unchanged squawk is accepted (no auto regeneration).
    await replaceText('#fp-squawk', '1234');
    await clickSel('#fp-save');
    await sleep(80);
    const s6 = await fpState();
    dom.steps.own = { squawk: s6.squawk, note: s6.note, autoHidden: s6.autoHidden, board: s6.board };
    check('browser: unchanged own squawk 1234 is accepted (SQUAWK SET, no AUTO)', s6.squawk === '1234' && s6.note === 'SQUAWK SET · PUBLISHED' && s6.autoHidden === true && s6.squawkAuto === false && s6.publishedHidden === false && /IN USE/.test(s6.note) === false, `${s6.squawk} | ${s6.note} | pubHidden=${s6.publishedHidden}`);
    // 8. Sanitiser on real typing + length cap.
    await replaceText('#fp-callsign', '<img src=x onerror=alert(1)>ABCDEFGHIJKLMNOP');
    const s7 = await fpState();
    dom.steps.sanitize = { callsign: s7.callsign };
    check('browser: typing goes through the allowlist sanitiser and 16-char cap', /^[A-Z0-9 _-]{1,16}$/.test(s7.callsign) && s7.callsign.length <= 16 && !/[<>()=]/.test(s7.callsign), s7.callsign);
    // 9. Invalid squawk shows the error state and is not committed.
    await replaceText('#fp-squawk', '45ab');
    await clickSel('#fp-save');
    const s8 = await fpState();
    check('browser: invalid squawk (45AB -> 45) is rejected with the error note', s8.squawk === '45' && s8.squawkError === true && /NEEDS 4 DIGITS/.test(s8.note) && s8.board.squawk === '1234', `${s8.squawk} | ${s8.note}`);
    // 10. Close button hides the window; the badge reopens it.
    await clickSel('#fp-close-bottom');
    const s9 = await fpState();
    check('browser: CLOSE button hides the window', s9.open === false);
    await click(412, 307);
    await sleep(100);
    const s10 = await fpState();
    check('browser: badge click reopens at the last dragged (clamped) position', s10.open === true && s10.root.x === 500 && s10.root.y === 286, `${s10.root.x},${s10.root.y}`);
    await clickSel('#fp-close');
    const s11 = await fpState();
    check('browser: title-bar x closes the window', s11.open === false);
    dom.final = { checks: checks.length, failed: checks.filter((c) => !c.ok).length, maxLayoutDelta: maxDelta };
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(domJson, JSON.stringify(dom, null, 1));
    const failed = checks.filter((c) => !c.ok).length;
    console.log(`\n${failed ? 'FAIL' : 'PASS'} (${checks.length} browser Flight Plan checks, ${failed} failed) -> ${path.relative(root, domJson)}`);
    process.exitCode = failed ? 1 : 0;
} catch (err) {
    console.error('FAIL browser test error:', err && err.message);
    check('browser test completed', false, String(err && err.message));
    process.exitCode = 1;
} finally {
    try { ws && ws.close(); } catch (_) {}
    try { browser.kill(); } catch (_) {}
    try { server.close(); } catch (_) {}
    await sleep(300);
    try { fs.rmSync(tmpProfile, { recursive: true, force: true }); } catch (_) {}
}
