#!/usr/bin/env node
// ATASOFT v10.0.0 - persistent button-click test for the Windows app.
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

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-click-'));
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
    for (let i = 0; !h && i < 6; i++) { await sleep(300); s = await state(); h = hitById(s, id); }
    if (!h) throw new Error(`no hit for ${id} (hits: ${s.hits.map((x) => x.id).slice(0, 40).join(',')})`);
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
        if (u.pathname === '/api/sse/acft-data') {
            res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
            res.write('event: status\ndata: {"upstream":true}\n\n');
            res.write('event: aircraft\ndata: {}\n\n');
            res.write(`event: controllers\ndata: ${JSON.stringify(controllers)}\n\n`);
            res.write('event: atis\ndata: []\n\n');
            const timer = setInterval(() => { if (!res.writableEnded) res.write('event: aircraft\ndata: {}\n\n'); }, 1000);
            res.on('close', () => clearInterval(timer));
            return;
        }
        if (u.pathname === '/api/acft-data' || u.pathname === '/data.php' || u.pathname === '/api/trails') return json({});
        if (u.pathname === '/api/atis' || u.pathname === '/atis-list.php') return json([]);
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
    };
    const app = spawn(exePath, [], { env, stdio: 'ignore', cwd: path.dirname(exePath) });
    let pid = 0;
    try {
        for (let i = 0; i < 120 && !pid; i++) {
            await sleep(250);
            const info = driver('info', app.pid);
            if (info.ok && info.hwnd) pid = app.pid;
        }
        check('QA app window appears', Boolean(pid), pid ? `pid=${pid}` : 'window not found');
        if (!pid) return;
        { const wi = driver('info', app.pid); check('QA window stays hidden (IsWindowVisible false)', wi.ok && wi.visible === false, `visible=${wi.visible}`); }
        await sleep(8000);

        let s = await state();
        check('starts on the radar (page 0, no split)', s.page === 0 && !s.split && !s.pageOnly, `page=${s.page} split=${s.split}`);

        s = await clickTools(pid, 'nav:page:1');
        check('BOARD tab click opens page 1', s.page === 1, `page=${s.page}`);

        s = await clickTools(pid, 'nav:radar');
        check('RADAR tab click returns to the scope', s.page === 0 && !s.split, `page=${s.page} split=${s.split}`);

        s = await clickTools(pid, 'nav:page:22');
        check('GROUND opens the single-panel ground view (page 22, full width, no split)', s.page === 22 && s.pageOnly === true && s.split === false, `page=${s.page} split=${s.split} pageOnly=${s.pageOnly}`);
        // Station menu over the single-panel ground: the dropdown items must
        // win the hit scan over the full-window chart and switch the station
        // without leaving the ground panel (turn 25 regression guard).
        s = await clickId(pid, 'airport:menu');
        const ibthItem = hitById(s, 'airport:IBTH');
        check('station menu opens over the single-panel ground', Boolean(ibthItem), s.hits.filter((h) => /^airport:[A-Z]{4}$/.test(h.id)).map((h) => h.id).join(','));
        if (ibthItem) {
            s = await clickId(pid, 'airport:IBTH');
            check('airport menu item switches the station on the ground panel', s.airport === 'IBTH' && s.page === 22 && s.pageOnly === true && s.split === false, `airport=${s.airport} page=${s.page} pageOnly=${s.pageOnly}`);
            s = await clickId(pid, 'airport:menu');
            if (hitById(s, 'airport:IRFD')) s = await clickId(pid, 'airport:IRFD');
        }
        s = await clickTools(pid, 'nav:radar');
        check('RADAR returns from the ground panel to the scope', s.page === 0 && !s.split && !s.pageOnly, `page=${s.page} split=${s.split}`);

        const beforeRange = s.range;
        const rangePlus = hitById(s, 'range:+');
        if (rangePlus) {
            s = await clickId(pid, 'range:+');
            check('range + click changes scope range', Math.abs(s.range - beforeRange) > 0.01, `${beforeRange} -> ${s.range}`);
            s = await clickId(pid, 'range:-');
            check('range - click restores scope range', Math.abs(s.range - beforeRange) < 0.01, `${s.range}`);
        } else {
            driver('wheel', pid, 380, 480, 120, 3);
            await sleep(500);
            s = await state();
            check('wheel zoom changes scope range', Math.abs(s.range - beforeRange) > 0.01, `${beforeRange} -> ${s.range}`);
        }

        s = await clickId(pid, 'stats:aircraft');
        check('top-bar A/C counter opens live traffic (page 12)', s.page === 12, `page=${s.page}`);

        s = await clickId(pid, 'airport:menu');
        const airportItem = s.hits.some((h) => h.id === 'airport:IRFD');
        if (process.env.DEBUG_CLICKS) console.log('  airport hits:', JSON.stringify(s.hits.filter((h) => h.id.includes('airport')).slice(0, 6).map((h) => h.id)));
        check('station select opens the airport menu', airportItem, airportItem ? 'airport:IRFD shown' : 'menu item missing');
        if (airportItem) {
            s = await clickId(pid, 'airport:IRFD');
            check('airport menu item opens AIRPORT OVERVIEW (page 24)', s.page === 24, `page=${s.page} airport=${s.airport}`);
            s = await clickTools(pid, 'nav:page:12');
            check('TRACKED chip in the TOOLS sheet opens page 12', s.page === 12, `page=${s.page}`);
        }

        // Fullscreen: title-bar button enters, F11 leaves, window covers the monitor.
        const preFull = driver('info', pid);
        s = await clickId(pid, 'window:fullscreen');
        const full = await waitFor(pid, (x) => x.fullscreen, 'fullscreen on');
        const fullInfo = driver('info', pid);
        const minimized = fullInfo.ok && fullInfo.window && fullInfo.window[0] <= -30000;
        check('fullscreen button enters borderless fullscreen and the window stays hidden', full.fullscreen === true && fullInfo.ok && fullInfo.visible === false && (minimized || (fullInfo.client && preFull.client && fullInfo.client[0] > preFull.client[0] && fullInfo.client[1] > preFull.client[1])), `fullscreen=${full.fullscreen} visible=${fullInfo.visible} client=${fullInfo.ok ? fullInfo.client.join('x') : '?'}${minimized ? ' (window minimized by desktop)' : ''}`);
        driver('key', pid, 122); // VK_F11
        const back = await waitFor(pid, (x) => !x.fullscreen, 'fullscreen off');
        { const bi = driver('info', pid); check('F11 leaves fullscreen and the window is still hidden', back.fullscreen === false && bi.ok && bi.visible === false, `fullscreen=${back.fullscreen} visible=${bi.visible}`); }

        s = await state();
        check('windowed layout still renders hits after fullscreen', s.hits.length > 5, `hits=${s.hits.length}`);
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
    console.log(`PASS (${checks.length} click-control checks)`);
    process.exit(0);
}
console.log(`FAIL (${failed.length} of ${checks.length})`);
for (const f of failed) console.log(`  - ${f.name}`);
process.exit(1);
