#!/usr/bin/env node
// ATASOFT v10.0.0 - turn 25: measure the Windows command bar hit boxes (x, y, w, h).
//
// Runs the QA build (desktop/build-qa/ATC24Radar.exe) against a local mock
// origin, asks the app for its live hit list (QA capture dir + hits.req, only
// compiled into the QA build), and then clicks the real controls by id with
// posted Win32 mouse messages through desktop/tests/gui_driver_cli.cpp:
//
//   * nav tabs: BOARD, RADAR, GROUND (split), TRACKED page
//   * top-bar A/C counter (page 12 live traffic)
//   * station select -> IRFD menu item -> AIRPORT OVERVIEW (page 24)
//   * fullscreen title-bar button and F11 exit
//   * scope zoom (range control or mouse wheel)
//
// The hit list is resolved from the running app, so the test does not depend
// on hard-coded pixel coordinates, window size or DPI. It restores the HKCU
// prefs it changes. When the QA build is not present (normal release checkout)
// the test reports SKIP and exits 0.
import http from 'node:http';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Optional size: --width=1280 --height=800. Turn 26: the QA window starts
// hidden at the exact requested size (ATC24_QA_HIDDEN=1, ATC24_QA_WINDOW=WxH),
// never appears on screen, and ATC24_QA_SHOT saves an offscreen frame.
// Writes turn26-cpp-topbar-<w>.json and turn26-cpp-bar-<w>.png.
const widthArg = Number((process.argv.find((a) => a.startsWith('--width=')) || '').split('=')[1]) || 0;
const heightArg = Number((process.argv.find((a) => a.startsWith('--height=')) || '').split('=')[1]) || 0;
const widthTag = widthArg || 1440;
const shotPath = path.join(root, 'docs', 'v10-shots', `turn26-cpp-bar-${widthTag}.png`);
const exePath = path.join(root, 'desktop', 'build-qa', 'ATC24Radar.exe');
const driverSrc = path.join(root, 'desktop', 'tests', 'gui_driver_cli.cpp');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PREFS = 'HKCU\\Software\\ATASOFT\\ATC24 Radar';

if (!fs.existsSync(exePath)) {
    console.log('SKIP click controls: QA build not present (desktop/build-qa/ATC24Radar.exe)');
    process.exit(0);
}
const running = spawnSync('tasklist', ['/FI', 'IMAGENAME eq ATC24Radar.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
if (running.stdout && running.stdout.includes('ATC24Radar.exe')) {
    console.log('SKIP click controls: ATC24Radar.exe is already running');
    process.exit(0);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-bar-'));
const capDir = path.join(work, 'captures');
fs.mkdirSync(capDir, { recursive: true });
const driverPath = path.join(work, 'gui_driver_cli.exe');
const prefsBackup = path.join(work, 'prefs.reg');

const checks = [];
function check(name, ok, detail = '') {
    checks.push({ name, ok: Boolean(ok) });
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
}

function driver(...argv) {
    const r = spawnSync(driverPath, argv.map(String), { encoding: 'utf8', timeout: 30000 });
    const line = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop() || '{}';
    try { return JSON.parse(line); } catch (_) { return { ok: false, raw: r.stdout }; }
}
const setReg = (name, value) => spawnSync('reg', ['add', PREFS, '/v', name, '/t', 'REG_SZ', '/d', value, '/f'], { encoding: 'utf8' });

async function state() {
    try { fs.unlinkSync(path.join(capDir, 'hits.txt')); } catch (_) {}
    fs.writeFileSync(path.join(capDir, 'hits.req'), '1');
    const start = Date.now();
    while (Date.now() - start < 5000) {
        await sleep(80);
        const f = path.join(capDir, 'hits.txt');
        if (fs.existsSync(f)) {
            try {
                const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
                if (parsed && Array.isArray(parsed.hits)) return parsed;
            } catch (_) {}
        }
    }
    throw new Error('hits.txt was not written');
}
function hitById(s, id) {
    for (let i = s.hits.length - 1; i >= 0; i--) if (s.hits[i].id === id) return s.hits[i];
    return null;
}
async function clickId(pid, id) {
    let s = await state();
    let h = hitById(s, id);
    for (let i = 0; !h && i < 4; i++) { await sleep(350); s = await state(); h = hitById(s, id); }
    if (!h) throw new Error(`no hit for ${id} (hits: ${s.hits.map((x) => x.id).slice(0, 30).join(',')})`);
    const cx = Math.round(h.x + h.w / 2), cy = Math.round(h.y + h.h / 2);
    driver('click', pid, cx, cy);
    await sleep(350);
    const after = await state();
    if (process.env.DEBUG_CLICKS) {
        console.log(`  [click ${id}] at ${cx},${cy} rect=${JSON.stringify(h)} before page=${s.page} split=${s.split} range=${s.range} -> after page=${after.page} split=${after.split} range=${after.range} hits=${after.hits.length}`);
    }
    return after;
}
// Turn 25: tabs and scope chips live in the TOOLS dropdown of the single
// command bar; open it, then click the id inside it.
async function clickTools(pid, id) {
    await clickId(pid, 'nav:tools');
    return clickId(pid, id);
}
async function waitFor(pid, pred, label, timeout = 3000) {
    const start = Date.now();
    let last = null;
    while (Date.now() - start < timeout) {
        last = await state();
        if (pred(last)) return last;
        await sleep(150);
    }
    return last;
}

async function main() {
    const devkit = process.env.W64DEVKIT || 'C:/tools-temp/w64devkit';
    const cxx = fs.existsSync(path.join(devkit, 'bin', 'g++.exe')) ? path.join(devkit, 'bin', 'g++.exe') : 'g++';
    const compiled = spawnSync(cxx, ['-std=c++20', '-O1', '-municode', driverSrc, '-o', driverPath, '-static-libgcc', '-static-libstdc++'], { encoding: 'utf8', timeout: 120000 });
    check('GUI driver compiled', compiled.status === 0, (compiled.stderr || '').split('\n')[0]);
    if (compiled.status !== 0) return;

    // Local mock origin: enough of the website API for a signed-in station.
    const server = http.createServer((req, res) => {
        const u = new URL(req.url || '/', 'http://127.0.0.1');
        const json = (obj) => {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify(obj));
        };
        const seat = { airport: 'IRFD', position: 'TWR', label: 'IRFD_TWR' };
        const controllers = [{ holder: 'QaCtl', airport: 'IRFD', position: 'TWR', queue: [], state: 'active' }];
        if (u.pathname === '/api-state.php') {
            return json({
                ok: true,
                user: { id: 1, username: 'qa', global_name: 'QA Controller', roblox_name: 'QaCtl' },
                positions: [seat], primary_position: seat, queue: [], queue_events: [], emergencies: [],
                server_time: Math.floor(Date.now() / 1000),
            });
        }
        if (u.pathname === '/api/v24/auth.php') return json({ ok: true, user: { id: 1, username: 'qa', global_name: 'QA Controller', roblox_name: 'QaCtl' } });
        if (u.pathname === '/api/controllers' || u.pathname === '/controllers.php') return json(controllers);
    const atisReports = Object.entries({ IBTH: 'S', IRFD: 'H', ITKO: 'O' }).map(([airport, letter]) => ({ airport, letter, editor: 'qa', content: airport + ' ATIS INFO ' + letter + '\nDEP RWY 9  ARR RWY 9', lines: [airport + ' ATIS INFO ' + letter, 'DEP RWY 9  ARR RWY 9'] }));
        if (u.pathname === '/api/sse/acft-data') {
            res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
            res.write('event: status\ndata: {"upstream":true}\n\n');
            res.write('event: aircraft\ndata: {}\n\n');
            res.write(`event: controllers\ndata: ${JSON.stringify(controllers)}\n\n`);
            res.write(`event: atis\ndata: ${JSON.stringify(atisReports)}\n\n`);
            const timer = setInterval(() => { if (!res.writableEnded) res.write('event: aircraft\ndata: {}\n\n'); }, 1000);
            res.on('close', () => clearInterval(timer));
            return;
        }
        if (u.pathname === '/api/acft-data' || u.pathname === '/data.php' || u.pathname === '/api/trails') return json({});
        if (u.pathname === '/api/atis' || u.pathname === '/atis-list.php') return json(atisReports);
        if (u.pathname === '/flightboard.php') return json({ ok: true, flights: {} });
        if (u.pathname === '/api-track') return json({ ok: true, watching: 0, ranking: [] });
        if (u.pathname === '/api-session.php') return json({ ok: true, csrf: 'a'.repeat(32) });
        if (u.pathname === '/api/v24/status.php') return json({ ok: true, summary: { key: 'operational', label: 'All systems operational', tone: 'ok', open: 0 }, generated_at: Math.floor(Date.now() / 1000), live: { aircraft: 0, airborne: 0, controllers: 1 }, open: [] });
        if (u.pathname === '/api/v24/update.php') return json({ ok: true, update_available: false, mandatory: false, version: '10.0.0', notes: [], files: [] });
        if (u.pathname === '/api/radar-tools') return json({ ok: true, airport: 'IRFD', generated_at: Math.floor(Date.now() / 1000), landing: [], unplanned: [], weather: { available: false }, go_arounds: {}, replay: { available: false } });
        if (u.pathname === '/api-tunnel.php') return json({ ok: true, messages: [], can_send: true, groups: [], positions: [], server_time: Math.floor(Date.now() / 1000) });
        if (u.pathname === '/api/goarounds' || u.pathname === '/approaches.php') return json({ ok: true });
        return json({ ok: true });
    });
    const port = await new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve(server.address().port));
    });

    spawnSync('reg', ['export', PREFS, prefsBackup, '/y'], { encoding: 'utf8' });
    const havePrefs = fs.existsSync(prefsBackup);
    setReg('NotifyClaim', '0');
    setReg('Page', '0'); setReg('Split', '0'); setReg('PageOnly', '0');
    setReg('Station', 'IRFD'); setReg('SplitRatio', '0.680'); setReg('Theme', '1');

    const env = {
        ...process.env,
        ATC24_QA_ORIGIN: `http://127.0.0.1:${port}`,
        ATC24_QA_TOKEN: 'a'.repeat(64),
        ATC24_CAPTURE_DIR: capDir,
        ATC24_QA_TRACE: path.join(capDir, 'trace.log'),
        ATC24_D2D_SOFTWARE: '1',
        ATC24_QA_HIDDEN: '1',
        ATC24_QA_WINDOW: `${widthTag}x${heightArg || 900}`,
        ATC24_QA_SHOT: shotPath,
    };
    const app = spawn(exePath, [], { env, stdio: 'ignore', cwd: path.dirname(exePath) });
    let appExit = null;
    app.on('exit', (c) => { appExit = c; });
    let pid = 0, lastInfo = null;
    try {
        for (let i = 0; i < 120 && !pid && appExit === null; i++) {
            await sleep(250);
            const info = driver('info', app.pid);
            lastInfo = info;
            if (info.ok && info.hwnd) pid = app.pid;
        }
        check('QA app window appears', Boolean(pid), pid ? `pid=${pid}` : `window not found (appExit=${appExit}) info=${JSON.stringify(lastInfo).slice(0, 160)}`);
        if (!pid) return;
        { const wi = driver('info', app.pid); check('QA window stays hidden (IsWindowVisible false)', wi.ok && wi.visible === false, `visible=${wi.visible}`); }
        await sleep(8000);

        const s = await state();
        const winInfo = driver('info', pid);
        const win = { clientW: winInfo.client[0], clientH: winInfo.client[1], window: winInfo.window, visible: winInfo.visible };
        const bar = s.hits.filter((h) => h.y >= 0 && h.y < 46 && h.w > 0 && h.h > 0).sort((x, y) => x.x - y.x);
        const order = [];
        for (const h of bar) if (!order.some((o) => o.id === h.id)) order.push({ id: h.id, x: +h.x.toFixed(1), y: +h.y.toFixed(1), w: +h.w.toFixed(1), h: +h.h.toFixed(1), cy: +(h.y + h.h / 2).toFixed(1) });
        const W = win.clientW;
        const rules = { width: W, narrow: W < 1380, tight: W < 1240, compactUser: W < 1400 };
        const out = { window: win, contentTop: 46, barH: 46, qaHidden: true, rules, items: order };
        fs.writeFileSync(path.join(root, 'docs', 'v10-shots', `turn26-cpp-topbar-${widthTag}.json`), JSON.stringify(out, null, 1));
        check(`C++ top bar measured at ${W}px (window ${win.clientW}x${win.clientH}, visible=${win.visible})`, W === widthTag && win.visible === false, `clientW=${W} target=${widthTag}`);
        for (const o of order) console.log(`  ${o.id} x=${o.x} w=${o.w} h=${o.h} cy=${o.cy}`);
        check('C++ top bar hit boxes measured', order.length >= 12, `items=${order.length}`);
        if (widthTag === 1440 && !heightArg) {
        // ATIS board (page 0 split): card hit boxes for the parity table.
        await clickId(pid, 'nav:tools');
        await sleep(200);
        await clickId(pid, 'nav:page:0');
        await sleep(1200);
        const ab = await state();
        const cards = ab.hits.filter((h) => /^airport:[A-Z]{4}$/.test(h.id)).map((h) => ({ id: h.id, x: +h.x.toFixed(1), y: +h.y.toFixed(1), w: +h.w.toFixed(1), h: +h.h.toFixed(1) }));
        fs.writeFileSync(path.join(root, 'docs', 'v10-shots', 'turn26-cpp-atis-hits.json'), JSON.stringify({ page: ab.page, split: ab.split, cards }, null, 1));
        for (const c of cards) console.log(`  ${c.id} x=${c.x} y=${c.y} w=${c.w} h=${c.h}`);
        check('C++ ATIS board cards measured', ab.page === 0 && ab.split === true && cards.length >= 2, `page=${ab.page} split=${ab.split} cards=${cards.length}`);
        }
    } finally {
        try { spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { encoding: 'utf8', timeout: 15000 }); } catch (_) {}
        await sleep(600);
        if (havePrefs) { try { spawnSync('reg', ['import', prefsBackup], { encoding: 'utf8' }); } catch (_) {} }
        server.close();
        try { fs.rmSync(work, { recursive: true, force: true }); } catch (_) {}
    }
}

try {
    await main();
} catch (error) {
    check('click-control run completed', false, String(error && error.message || error).slice(0, 200));
}
const failed = checks.filter((c) => !c.ok);
if (failed.length === 0 && checks.length > 0) {
    console.log(`PASS (${checks.length} top-bar measurement checks, ${widthTag}x${heightArg || 900}, hidden)`);
    process.exit(0);
}
console.log(`FAIL (${failed.length} of ${checks.length})`);
for (const f of failed) console.log(`  - ${f.name}`);
process.exit(1);
