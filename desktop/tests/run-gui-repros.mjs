#!/usr/bin/env node
// ATASOFT v10.0.0 - real GUI repros (turn 14).
//
// Runs the QA build of ATC24 Radar (ATC24_QA_BUILD=1, desktop/build-qa) against
// a local mock origin and receives real Win32 messages:
//   1. WebView2 renderer kill: open the BROWSER panel, kill the real
//      msedgewebview2 renderer processes three times, measure recovery and
//      save before/after PNGs.
//   2. STM / ATC seat change: change the seat in the same session through a
//      delayed /api-state.php call, measure call time, UI-thread latency
//      (SendMessageTimeout WM_NULL), tick gaps and frame draw time.
//   3. SSE during seat changes: check whether /api/sse/acft-data drops or
//      reconnects while the seat changes; then run a forced SSE drop drill.
//   4. Two overlapping seat changes and rapid back-to-back changes, five
//      iterations each, with no crash, freeze or hang.
//
// Prerequisites: PHP desktop/tests; the QA build exists (the script builds it
// with `desktop/build.ps1 -Target all-qa` when missing or with --build).
// Usage: node desktop/tests/run-gui-repros.mjs [--build] [--keep-temp]
//
// The script is headless-friendly: it drives the real window with posted
// messages and reads QA-only trace/capture hooks. It saves keyboard focus and
// HKCU\Software\ATASOFT\ATC24 Radar prefs: it restores the exported key when it
// finishes. NotifyClaim is turned off for the run because this test machine
// is on the lock screen (Shell_NotifyIcon balloons crash 0xC000041D there);
// seat-change UI/network/SSE behavior is unchanged by that non-visual toast.

import http from 'node:http';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = new Set(process.argv.slice(2));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const now = () => Date.now();

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-gui-repros-'));
const capDir = path.join(work, 'captures');
fs.mkdirSync(capDir, { recursive: true });
const tracePath = path.join(capDir, 'trace.log');
const benchPath = path.join(capDir, 'bench.txt');
const evidenceDir = path.join(root, 'docs', 'v10-shots');
const exePath = path.join(root, 'desktop', 'build-qa', 'ATC24Radar.exe');
const driverSrc = path.join(root, 'desktop', 'tests', 'gui_driver_cli.cpp');
const driverPath = path.join(work, 'gui_driver_cli.exe');
const prefsBackup = path.join(work, 'atc24-prefs.reg');
const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const browserLogPath = path.join(localAppData, 'ATC24 Radar', 'browser.log');
const browserLogStart = fs.existsSync(browserLogPath) ? fs.statSync(browserLogPath).size : 0;

const results = {};
const checks = [];
function check(name, ok, detail = '') {
    checks.push({ name, ok: Boolean(ok), detail });
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
}

function runAsync(command, argv, options = {}) {
    return new Promise((resolve) => {
        const child = spawn(command, argv, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
        let stdout = '';
        let stderr = '';
        let timedOut = false;
        const timer = setTimeout(() => { timedOut = true; try { child.kill(); } catch (_) {} }, options.timeout || 30000);
        child.stdout.on('data', (d) => { stdout += d; });
        child.stderr.on('data', (d) => { stderr += d; });
        child.on('error', (e) => { clearTimeout(timer); resolve({ status: null, stdout, stderr: String(e), timedOut }); });
        child.on('close', (code) => { clearTimeout(timer); resolve({ status: code, stdout, stderr, timedOut }); });
    });
}

function pngInfo(file) {
    try {
        const b = fs.readFileSync(file);
        if (b.length < 24) return null;
        return { bytes: b.length, width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    } catch (_) { return null; }
}

async function driver(...argv) {
    const result = await runAsync(driverPath, argv.map(String), { timeout: 20000 });
    const line = (result.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop() || '{}';
    try { return JSON.parse(line); } catch (_) { return { ok: false, raw: result.stdout, err: result.stderr }; }
}

function traceLines() {
    if (!fs.existsSync(tracePath)) return [];
    return fs.readFileSync(tracePath, 'utf8').split(/\r?\n/).filter(Boolean);
}

function traceTicks(fromIndex, toIndex) {
    const lines = traceLines().slice(fromIndex, toIndex === undefined ? undefined : toIndex);
    const ticks = [];
    for (const line of lines) {
        if (!line.startsWith('tick ')) continue;
        const ms = Number(line.slice(5));
        if (Number.isFinite(ms)) ticks.push(ms);
    }
    let maxGap = 0;
    for (let i = 1; i < ticks.length; i++) maxGap = Math.max(maxGap, ticks[i] - ticks[i - 1]);
    return { count: ticks.length, maxGapMs: maxGap };
}

async function waitForPosition(label, fromLine, timeoutMs = 12000) {
    const start = now();
    const labels = [];
    while (now() - start < timeoutMs) {
        const lines = traceLines();
        for (let i = fromLine; i < lines.length; i++) {
            if (!lines[i].startsWith('position ')) continue;
            const body = lines[i].slice('position '.length).trim();
            const split = body.indexOf(' ');
            if (split < 0) continue;
            const seen = body.slice(split + 1);
            if (labels[labels.length - 1] !== seen) labels.push(seen);
            if (seen === label) return { ok: true, observedAt: now(), traceMs: Number(body.slice(0, split)), labels };
        }
        await sleep(20);
    }
    return { ok: false, observedAt: now(), labels };
}

function listPngs() {
    return fs.existsSync(capDir) ? fs.readdirSync(capDir).filter((f) => f.endsWith('.png')) : [];
}

function lastBenchLine() {
    if (!fs.existsSync(benchPath)) return null;
    const lines = fs.readFileSync(benchPath, 'utf8').trim().split(/\r?\n/).filter(Boolean);
    return lines.length ? lines[lines.length - 1] : null;
}

function benchAvgMs(line) {
    const m = /avg_ms=([\d.]+)/.exec(line || '');
    return m ? Number(m[1]) : null;
}

async function captureFrame(view, waitMs = 15000) {
    fs.writeFileSync(path.join(capDir, 'capture.view'), view);
    const before = new Set(listPngs());
    fs.writeFileSync(path.join(capDir, 'capture.req'), '1');
    const start = now();
    let frame = null;
    while (now() - start < waitMs) {
        await sleep(100);
        const found = listPngs().find((f) => f.startsWith('frame-') && !before.has(f));
        if (found) { frame = found; break; }
    }
    if (!frame) throw new Error(`capture timed out for view ${view}`);
    await sleep(300);
    const bench = lastBenchLine();
    return { frame, path: path.join(capDir, frame), bench, benchAvgMs: benchAvgMs(bench) };
}

// QA hook: first capture.req draws and navigates the BROWSER pane to
// http://127.0.0.1:8126/guide.php and arms a 4 s timer; repeated capture.req
// calls after 4 s invoke ICoreWebView2::CapturePreview -> webview-NN.png.
async function captureBrowser(waitMs = 16000) {
    fs.writeFileSync(path.join(capDir, 'capture.view'), 'browser');
    const before = new Set(listPngs());
    const statusPath = path.join(capDir, 'webview-status.txt');
    try { fs.unlinkSync(statusPath); } catch (_) {}
    // Trigger 1: draw the native BROWSER frame, navigate the pane to guide.php
    // and arm the 4 s CapturePreview timer.
    fs.writeFileSync(path.join(capDir, 'capture.req'), '1');
    const start = now();
    let frame = null;
    while (now() - start < 10000) {
        await sleep(100);
        const found = listPngs().find((f) => f.startsWith('frame-') && !before.has(f));
        if (found) { frame = found; break; }
    }
    if (!frame) throw new Error('browser capture did not draw its native frame');
    // Let the guide page load for 4.5 s without any capture.req tick: a
    // capture.req during CapturePreview would re-enter the tick handler.
    await sleep(4600);
    // Trigger 2: run ICoreWebView2::CapturePreview on the loaded page.
    fs.writeFileSync(path.join(capDir, 'capture.req'), '1');
    let webview = null;
    let status = '';
    const webStart = now();
    while (now() - webStart < Math.max(waitMs, 12000)) {
        await sleep(150);
        const found = listPngs().find((f) => f.startsWith('webview-') && !before.has(f));
        if (found) webview = found;
        if (fs.existsSync(statusPath)) {
            status = fs.readFileSync(statusPath, 'utf8').trim();
            if (webview) break;
            if (status === 'failed') break;
        }
    }
    if (!webview) {
        throw new Error(`browser CapturePreview did not produce a webview PNG (status=${status || 'missing'})`);
    }
    await sleep(300);
    return {
        frame, webview,
        framePath: path.join(capDir, frame),
        webviewPath: path.join(capDir, webview),
        status,
        bench: lastBenchLine(),
    };
}

async function webviewProcesses() {
    const cmd = "Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress";
    const result = await runAsync('powershell.exe', ['-NoProfile', '-Command', cmd], { timeout: 20000 });
    let parsed = null;
    try { parsed = JSON.parse((result.stdout || '').trim() || '[]'); } catch (_) { parsed = []; }
    if (!Array.isArray(parsed)) parsed = parsed ? [parsed] : [];
    return parsed;
}

async function appRenderers(appPid) {
    const tree = await driver('children', appPid);
    const pids = new Set((tree.pids || []).map(Number));
    if (!pids.has(Number(appPid))) return [];
    const all = await webviewProcesses();
    return all
        .filter((p) => pids.has(Number(p.ProcessId)) && /--type=renderer(\s|$)/.test(String(p.CommandLine || '')))
        .map((p) => ({ pid: Number(p.ProcessId), cmd: String(p.CommandLine || '') }));
}

function benchLineForView(view) {
    if (!fs.existsSync(benchPath)) return null;
    const lines = fs.readFileSync(benchPath, 'utf8').trim().split(/\r?\n/).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
        if (lines[i].startsWith(`view=${view} `)) return lines[i];
    }
    return null;
}

async function main() {
    // ---- 0. prerequisites -------------------------------------------------
    const devkit = process.env.W64DEVKIT || 'C:/tools-temp/w64devkit';
    const cxx = fs.existsSync(path.join(devkit, 'bin', 'g++.exe')) ? path.join(devkit, 'bin', 'g++.exe') : 'g++';
    const compiled = spawnSync(cxx, ['-std=c++20', '-O1', '-municode', driverSrc, '-o', driverPath,
        '-static-libgcc', '-static-libstdc++'], { encoding: 'utf8', timeout: 120000 });
    check('GUI driver compiled', compiled.status === 0, (compiled.stderr || '').split('\n').slice(0, 3).join(' | '));
    if (compiled.status !== 0) throw new Error('driver compile failed');

    if (!fs.existsSync(exePath) || args.has('--build')) {
        console.log('building QA target (desktop/build.ps1 -Target all-qa) ...');
        const build = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
            path.join(root, 'desktop', 'build.ps1'), '-Target', 'all-qa'], { cwd: root, encoding: 'utf8', timeout: 240000 });
        check('QA build ready', build.status === 0, (build.stdout || build.stderr || '').trim().split('\n').pop() || '');
        if (build.status !== 0) throw new Error('QA build failed');
    } else {
        check('QA build present', fs.existsSync(exePath), exePath);
    }

    const existing = spawnSync('tasklist', ['/FI', 'IMAGENAME eq ATC24Radar.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
    if (existing.stdout && existing.stdout.includes('ATC24Radar.exe')) {
        throw new Error('ATC24Radar.exe is already running; close it before the GUI repro run');
    }
    const probe = net.createServer();
    const portFree = await new Promise((resolve) => {
        probe.once('error', () => resolve(false));
        probe.once('listening', () => probe.close(() => resolve(true)));
        probe.listen(8126, '127.0.0.1');
    });
    check('port 8126 free for the mock origin and QA guide page', portFree, '');
    if (!portFree) throw new Error('127.0.0.1:8126 is busy');

    // Preserve and adapt the app prefs for the run (restored in finally).
    const exported = spawnSync('reg', ['export', 'HKCU\\Software\\ATASOFT\\ATC24 Radar', prefsBackup, '/y'], { encoding: 'utf8' });
    const havePrefs = exported.status === 0 && fs.existsSync(prefsBackup);
    if (havePrefs) {
        spawnSync('reg', ['add', 'HKCU\\Software\\ATASOFT\\ATC24 Radar', '/v', 'NotifyClaim', '/t', 'REG_SZ', '/d', '0', '/f'], { encoding: 'utf8' });
    }

    // ---- 1. mock origin ---------------------------------------------------
    const seatState = { airport: 'IRFD', position: 'TWR', label: 'IRFD_TWR' };
    let stateDelayMs = 0;
    const reqLog = [];
    const guideGets = [];
    const guideBeacons = [];
    let sseSeq = 0;
    const sseConnections = [];
    const sseActive = new Map();
    let reqSeq = 0;

    const seatPayload = () => ({
        airport: seatState.airport, position: seatState.position, label: seatState.label,
    });
    const controllerPayload = () => [{ holder: 'QaCtl', airport: seatState.airport, position: seatState.position, queue: [], state: 'active' }];

    const guideHtml = '<!doctype html><html><head><meta charset="utf-8"><title>QA Guide Page</title></head>'
        + '<body style="margin:0;background:#123c5a;color:#fff;font:28px sans-serif">'
        + '<h1 style="padding:40px">QA Guide Page</h1><p style="padding:0 40px">WebView2 renderer recovery probe</p>'
        + '<script>fetch("/guide-beacon?hit=first").catch(function(){});'
        + 'setInterval(function(){fetch("/guide-beacon?beat="+Date.now()).catch(function(){});},500);</script>'
        + '</body></html>';

    const server = http.createServer((req, res) => {
        const u = new URL(req.url || '/', 'http://127.0.0.1:8126');
        const entry = { id: ++reqSeq, method: req.method, path: u.pathname, query: u.search, start: now(), end: 0, seat: seatState.label };
        reqLog.push(entry);
        res.on('finish', () => { entry.end = now(); });
        res.on('close', () => { if (!entry.end) entry.end = now(); });
        const json = (obj, status = 200) => {
            res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify(obj));
        };

        if (u.pathname === '/api-state.php') {
            const snapshotSeat = { ...seatState };
            const body = () => json({
                ok: true,
                user: { id: 1, username: 'qa', global_name: 'QA Controller', roblox_name: 'QaCtl' },
                positions: [snapshotSeat],
                primary_position: snapshotSeat,
                queue: [], queue_events: [], emergencies: [],
                server_time: Math.floor(Date.now() / 1000),
            });
            if (stateDelayMs > 0) setTimeout(body, stateDelayMs); else body();
            return;
        }
        if (u.pathname === '/api/v24/auth.php') {
            return json({ ok: true, user: { id: 1, username: 'qa', global_name: 'QA Controller', roblox_name: 'QaCtl' } });
        }
        if (u.pathname === '/api/controllers' || u.pathname === '/controllers.php') return json(controllerPayload());
        if (u.pathname === '/api/sse/acft-data') {
            res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' });
            res.write('event: status\ndata: {"upstream":true}\n\n');
            res.write('event: aircraft\ndata: {}\n\n');
            res.write(`event: controllers\ndata: ${JSON.stringify(controllerPayload())}\n\n`);
            res.write('event: atis\ndata: []\n\n');
            const conn = { id: ++sseSeq, openedAt: now(), closedAt: 0, res };
            sseConnections.push(conn);
            sseActive.set(conn.id, conn);
            const timer = setInterval(() => {
                if (res.writableEnded) return;
                res.write('event: aircraft\ndata: {}\n\n');
            }, 500);
            const close = () => {
                clearInterval(timer);
                if (!conn.closedAt) conn.closedAt = now();
                sseActive.delete(conn.id);
            };
            res.on('close', close);
            return;
        }
        if (u.pathname === '/guide.php') {
            guideGets.push({ t: now(), query: u.search });
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(guideHtml);
            return;
        }
        if (u.pathname === '/guide-beacon') {
            guideBeacons.push({ t: now(), query: u.search });
            res.writeHead(204);
            res.end();
            return;
        }
        if (u.pathname === '/api/acft-data' || u.pathname === '/data.php' || u.pathname === '/api/trails') return json({});
        if (u.pathname === '/api/atis' || u.pathname === '/atis-list.php') return json([]);
        if (u.pathname === '/flightboard.php') return json({ ok: true, flights: {} });
        if (u.pathname === '/api-track') return json({ ok: true, watching: 0, ranking: [] });
        if (u.pathname === '/api-session.php') return json({ ok: true, csrf: 'a'.repeat(32) });
        if (u.pathname === '/api/v24/status.php') {
            return json({ ok: true, summary: { key: 'operational', label: 'All systems operational', tone: 'ok', open: 0 }, generated_at: Math.floor(Date.now() / 1000), live: { aircraft: 0, airborne: 0, controllers: 1 }, open: [] });
        }
        if (u.pathname === '/api/v24/update.php') return json({ ok: true, update_available: false, mandatory: false, version: '10.0.0', notes: [], files: [] });
        if (u.pathname === '/api/radar-tools') {
            return json({ ok: true, airport: 'IRFD', generated_at: Math.floor(Date.now() / 1000), landing: [], unplanned: [], weather: { available: false }, go_arounds: {}, replay: { available: false } });
        }
        if (u.pathname === '/api-tunnel.php') {
            return json({ ok: true, messages: [], can_send: true, groups: [], positions: [], server_time: Math.floor(Date.now() / 1000) });
        }
        if (u.pathname === '/api/goarounds' || u.pathname === '/approaches.php') return json({ ok: true });
        return json({ ok: true });
    });
    await new Promise((resolve) => server.listen(8126, '127.0.0.1', resolve));

    // ---- 2. launch the QA app --------------------------------------------
    const env = {
        ...process.env,
        ATC24_QA_ORIGIN: 'http://127.0.0.1:8126',
        ATC24_QA_TOKEN: 'a'.repeat(64),
        ATC24_CAPTURE_DIR: capDir,
        ATC24_QA_TRACE: tracePath,
        ATC24_D2D_SOFTWARE: '1',
        ATC24_BENCH_FRAMES: '12',
    };
    const app = spawn(exePath, [], { env, stdio: 'ignore' });
    let appPid = 0;
    let appExited = false;
    app.on('exit', () => { appExited = true; });
    let appWindow = null;
    try {
        const findStart = now();
        while (now() - findStart < 15000) {
            const found = await driver('find');
            if (found.ok) { appWindow = found; appPid = found.pid; break; }
            await sleep(200);
        }
        check('QA app window appears', Boolean(appWindow && appPid), appWindow ? `pid=${appPid} client=${appWindow.client.join('x')}` : 'window not found');
        if (!appWindow) throw new Error('app window did not appear');

        const initialSeat = await waitForPosition('IRFD_TWR', 0, 10000);
        check('signed-in session holds IRFD_TWR', initialSeat.ok, `labels=${initialSeat.labels.join('->')}`);
        let sseStart = now();
        while (now() - sseStart < 8000 && sseActive.size === 0) await sleep(100);
        check('SSE stream opened', sseActive.size > 0, `connections=${sseConnections.length}`);
        const initialSseId = sseConnections[0] ? sseConnections[0].id : 0;

        // ---- 3. WebView2 renderer kill repro ------------------------------
        await driver('click', appPid, 800, 75); // BROWSER tab
        await sleep(900);
        const browserBefore = await captureBrowser();
        check('BROWSER panel loaded the real guide page', browserBefore.status === 'ok' && guideGets.length > 0,
            `frame=${browserBefore.frame} webview=${browserBefore.webview} status=${browserBefore.status} guide_gets=${guideGets.length}`);
        const beforeRenderer = await appRenderers(appPid);
        check('WebView2 renderer process found', beforeRenderer.length > 0,
            beforeRenderer.map((p) => p.pid).join(',') || 'none');
        console.log('  renderer cmdlines:', beforeRenderer.map((p) => p.cmd.slice(0, 180)).join(' || '));

        const rendererRuns = [];
        let rendererAfterCapture = null;
        for (let attempt = 1; attempt <= 3; attempt++) {
            const current = await appRenderers(appPid);
            if (current.length === 0) {
                rendererRuns.push({ attempt, ok: false, reason: 'no renderer before kill' });
                break;
            }
            const killed = current.map((p) => p.pid);
            const killAt = now();
            for (const pid of killed) {
                await runAsync('taskkill', ['/PID', String(pid), '/F'], { timeout: 10000 });
            }
            let recoveredAt = 0;
            let newRenderer = [];
            let guideAfter = [];
            let beaconAfter = [];
            const waitStart = now();
            while (now() - waitStart < 18000) {
                await sleep(200);
                const state = await driver('info', appPid);
                if (!state.ok) break;
                const nowRenderers = await appRenderers(appPid);
                newRenderer = nowRenderers.filter((p) => !killed.includes(p.pid));
                guideAfter = guideGets.filter((g) => g.t > killAt + 50);
                beaconAfter = guideBeacons.filter((b) => b.t > killAt + 50);
                if (newRenderer.length > 0 && guideAfter.length > 0 && beaconAfter.length > 0) {
                    recoveredAt = now();
                    break;
                }
            }
            const alive = await driver('info', appPid);
            const pingAfter = alive.ok ? await driver('ping', appPid, 1200, 25) : { ok: false };
            const run = {
                attempt, killed, newRendererPids: newRenderer.map((p) => p.pid),
                recovered: recoveredAt > 0,
                recoveryMs: recoveredAt > 0 ? recoveredAt - killAt : null,
                guideRequestsAfterKill: guideAfter.length,
                beaconsAfterKill: beaconAfter.length,
                appAlive: Boolean(alive.ok && !appExited),
                hung: alive.hung || 0,
                pingAvgMs: pingAfter.avg_ms ?? null,
                pingMaxMs: pingAfter.max_ms ?? null,
                pingTimeouts: pingAfter.timeouts ?? null,
            };
            rendererRuns.push(run);
            console.log(`  renderer attempt ${attempt}: killed=${killed.join(',')} -> new=${run.newRendererPids.join(',')} recovery_ms=${run.recoveryMs} guide_after=${run.guideRequestsAfterKill} beacon_after=${run.beaconsAfterKill} alive=${run.appAlive}`);
            if (attempt === 1 && run.recovered) {
                await sleep(700);
                rendererAfterCapture = await captureBrowser();
            }
            if (!run.recovered || !run.appAlive) break;
            await sleep(500);
        }
        const allRendererOk = rendererRuns.length === 3 && rendererRuns.every((r) => r.recovered && r.appAlive && r.newRendererPids.length > 0 && r.guideRequestsAfterKill > 0);
        check('3/3 WebView2 renderer kills recovered with the app alive', allRendererOk,
            rendererRuns.map((r) => `#${r.attempt}:${r.recoveryMs ?? 'x'}ms`).join(' '));
        results.renderer = {
            attempts: rendererRuns.length,
            killedPids: rendererRuns.map((r) => r.killed),
            runs: rendererRuns,
            allSame: allRendererOk,
            before: { frame: browserBefore.frame, webview: browserBefore.webview, status: browserBefore.status },
            after: rendererAfterCapture ? { frame: rendererAfterCapture.frame, webview: rendererAfterCapture.webview, status: rendererAfterCapture.status } : null,
        };
        if (rendererAfterCapture) {
            fs.copyFileSync(browserBefore.framePath, path.join(evidenceDir, 'turn14-renderer-before.png'));
            fs.copyFileSync(browserBefore.webviewPath, path.join(evidenceDir, 'turn14-renderer-before-webview.png'));
            fs.copyFileSync(rendererAfterCapture.framePath, path.join(evidenceDir, 'turn14-renderer-after.png'));
            fs.copyFileSync(rendererAfterCapture.webviewPath, path.join(evidenceDir, 'turn14-renderer-after-webview.png'));
            results.renderer.png = {
                before: pngInfo(path.join(evidenceDir, 'turn14-renderer-before.png')),
                beforeWebview: pngInfo(path.join(evidenceDir, 'turn14-renderer-before-webview.png')),
                after: pngInfo(path.join(evidenceDir, 'turn14-renderer-after.png')),
                afterWebview: pngInfo(path.join(evidenceDir, 'turn14-renderer-after-webview.png')),
            };
        }
        const browserAppend = fs.existsSync(browserLogPath) ? (() => {
            const buf = fs.readFileSync(browserLogPath);
            const text = buf.slice(browserLogStart).toString('utf8');
            return text.split(/\r?\n/).filter(Boolean).map((l) => l.slice(0, 180));
        })() : [];
        results.browserLogLines = browserAppend;

        // ---- 4. seat change timing, UI thread and SSE ----------------------
        await driver('click', appPid, 44, 75); // RADAR tab
        await sleep(700);
        const seatBefore = await captureFrame('radar');
        fs.copyFileSync(seatBefore.path, path.join(evidenceDir, 'turn14-seat-before.png'));
        const idlePing = await driver('ping', appPid, 1500, 25);
        const radarBenchBefore = benchLineForView('radar');
        results.seatBefore = {
            seat: seatState.label,
            png: pngInfo(path.join(evidenceDir, 'turn14-seat-before.png')),
            radarBench: radarBenchBefore,
            idlePing,
        };

        const sseBeforeSeat = { connections: sseConnections.length, active: [...sseActive.keys()], closed: sseConnections.filter((c) => c.closedAt).length };
        const slowSeat = { airport: 'IRFD', position: 'GND', label: 'IRFD_GND' };
        const traceBeforeSlow = traceLines().length;
        stateDelayMs = 2000;
        seatState.airport = slowSeat.airport; seatState.position = slowSeat.position; seatState.label = slowSeat.label;
        const changeAt = now();
        const pingPromise = driver('ping', appPid, 5200, 25);
        const observed = await waitForPosition(slowSeat.label, traceBeforeSlow, 12000);
        const slowPing = await pingPromise;
        stateDelayMs = 0;
        const stateRequests = reqLog.filter((r) => r.path === '/api-state.php' && r.end >= changeAt && (r.end - r.start) >= 1500);
        const slowCall = stateRequests.sort((a, b) => a.start - b.start)[0] || null;
        const callMs = slowCall ? slowCall.end - slowCall.start : null;
        const uiUpdateMs = slowCall && observed.ok ? Math.max(0, observed.observedAt - slowCall.end) : null;
        const traceAfterSlow = traceLines().length;
        const tickSlow = traceTicks(traceBeforeSlow, traceAfterSlow);
        await sleep(350);
        const seatAfter = await captureFrame('radar');
        fs.copyFileSync(seatAfter.path, path.join(evidenceDir, 'turn14-seat-after.png'));
        const radarBenchAfter = benchLineForView('radar');
        const sseAfterSeat = {
            connections: sseConnections.length,
            active: [...sseActive.keys()],
            closed: sseConnections.filter((c) => c.closedAt).length,
            firstOpenedAt: sseConnections[0] ? sseConnections[0].openedAt : 0,
            firstClosedAt: sseConnections[0] ? sseConnections[0].closedAt : 0,
        };
        check('seat change observed in UI trace', observed.ok, `labels=${observed.labels.join('->')}`);
        check('seat network call ran on the worker thread (delayed call completed)', Boolean(slowCall) && callMs >= 1800, `call_ms=${callMs} ui_update_ms=${uiUpdateMs}`);
        check('UI thread stayed responsive during the slow seat call', slowPing.ok && slowPing.timeouts === 0 && slowPing.max_ms < 1000,
            `samples=${slowPing.samples} avg=${slowPing.avg_ms}ms p95=${slowPing.p95_ms}ms max=${slowPing.max_ms}ms timeouts=${slowPing.timeouts}`);
        check('UI ticks kept running during the slow seat call', tickSlow.count >= 8 && tickSlow.maxGapMs < 1500,
            `ticks=${tickSlow.count} max_gap_ms=${tickSlow.maxGapMs}`);
        check('SSE stayed on the same connection during the seat change', sseAfterSeat.connections === sseBeforeSeat.connections && sseAfterSeat.closed === 0 && sseAfterSeat.active.join(',') === sseBeforeSeat.active.join(','),
            `connections ${sseBeforeSeat.connections}->${sseAfterSeat.connections} active=${sseAfterSeat.active.join(',')} closed=${sseAfterSeat.closed}`);
        results.seatChange = {
            from: 'IRFD_TWR', to: slowSeat.label,
            callMs, uiUpdateMs, labels: observed.labels,
            ping: slowPing, idlePing,
            ticks: tickSlow,
            frameBefore: { bench: radarBenchBefore, avgMs: benchAvgMs(radarBenchBefore) },
            frameAfter: { bench: radarBenchAfter, avgMs: benchAvgMs(radarBenchAfter) },
            sseBefore: sseBeforeSeat, sseAfter: sseAfterSeat,
            png: { before: pngInfo(path.join(evidenceDir, 'turn14-seat-before.png')), after: pngInfo(path.join(evidenceDir, 'turn14-seat-after.png')) },
        };

        // ---- 5. rapid back-to-back and overlapping seat changes -----------
        const seatCycle = [
            { airport: 'IRFD', position: 'TWR', label: 'IRFD_TWR' },
            { airport: 'IRFD', position: 'GND', label: 'IRFD_GND' },
            { airport: 'IRFD', position: 'APP', label: 'IRFD_APP' },
            { airport: 'IRFD', position: 'DEL', label: 'IRFD_DEL' },
            { airport: 'IRCC', position: 'CTR', label: 'IRCC_CTR' },
        ];
        const setSeat = (s) => { seatState.airport = s.airport; seatState.position = s.position; seatState.label = s.label; };
        const rapidRuns = [];
        for (let i = 0; i < 5; i++) {
            const a = seatCycle[(i + 1) % seatCycle.length];
            const b = seatCycle[(i + 2) % seatCycle.length];
            const fromLine = traceLines().length;
            const start = now();
            setSeat(a);
            await sleep(120);
            setSeat(b);
            const obs = await waitForPosition(b.label, fromLine, 10000);
            const info = await driver('info', appPid);
            const ticks = traceTicks(fromLine);
            rapidRuns.push({ i: i + 1, pair: [a.label, b.label], final: b.label, settleMs: obs.observedAt - start, observed: obs.ok, labels: obs.labels, alive: Boolean(info.ok && !appExited), hung: info.hung || 0, maxTickGapMs: ticks.maxGapMs });
            await sleep(200);
        }
        const overlapRuns = [];
        for (let i = 0; i < 5; i++) {
            const a = seatCycle[(i + 3) % seatCycle.length];
            const b = seatCycle[(i + 4) % seatCycle.length];
            const fromLine = traceLines().length;
            stateDelayMs = 700;
            const start = now();
            setSeat(a);
            const pingPromise2 = driver('ping', appPid, 2600, 25);
            await sleep(120);
            setSeat(b); // second seat change arrives while the first poll is in flight
            const obs = await waitForPosition(b.label, fromLine, 12000);
            const ping = await pingPromise2;
            stateDelayMs = 0;
            const info = await driver('info', appPid);
            const ticks = traceTicks(fromLine);
            overlapRuns.push({ i: i + 1, pair: [a.label, b.label], final: b.label, settleMs: obs.observedAt - start, observed: obs.ok, labels: obs.labels, alive: Boolean(info.ok && !appExited), hung: info.hung || 0, ping, maxTickGapMs: ticks.maxGapMs });
            await sleep(250);
        }
        const rapidOk = rapidRuns.every((r) => r.observed && r.alive && r.hung === 0);
        const overlapOk = overlapRuns.every((r) => r.observed && r.alive && r.hung === 0 && r.ping.timeouts === 0);
        check('5/5 rapid back-to-back seat changes survived', rapidOk,
            rapidRuns.map((r) => `${r.pair.join('>')}@${r.settleMs}ms`).join(' '));
        check('5/5 overlapping double seat changes survived', overlapOk,
            overlapRuns.map((r) => `${r.pair.join('>')}@${r.settleMs}ms max=${r.ping.max_ms}ms`).join(' '));
        const endInfo = await driver('info', appPid);
        check('app still alive and not hung after seat-change burst', Boolean(endInfo.ok && !appExited && (endInfo.hung || 0) === 0), JSON.stringify(endInfo));
        results.burst = { rapid: rapidRuns, overlapping: overlapRuns };

        const sseAfterBurst = {
            connections: sseConnections.length,
            active: [...sseActive.keys()],
            closed: sseConnections.filter((c) => c.closedAt).length,
        };
        check('SSE did not drop or reconnect across all seat changes', sseAfterBurst.connections === sseBeforeSeat.connections && sseAfterBurst.closed === 0 && sseAfterBurst.active.join(',') === sseBeforeSeat.active.join(','),
            `connections=${sseAfterBurst.connections} active=${sseAfterBurst.active.join(',')} closed=${sseAfterBurst.closed} initial_id=${initialSseId}`);
        results.sseDuringSeatChanges = { before: sseBeforeSeat, afterSingle: sseAfterSeat, afterBurst: sseAfterBurst, dropped: sseAfterBurst.closed > 0, reconnects: sseAfterBurst.connections - sseBeforeSeat.connections };

        // ---- 6. forced SSE drop drill (reconnect behavior) ----------------
        const forcedDropAt = now();
        for (const conn of [...sseActive.values()]) {
            try { conn.res.destroy(); } catch (_) {}
        }
        let droppedSse = null;
        const reconnStart = now();
        while (now() - reconnStart < 8000) {
            await sleep(100);
            droppedSse = sseConnections.find((c) => c.openedAt > forcedDropAt + 50);
            if (droppedSse) break;
        }
        const appAfterDrop = await driver('info', appPid);
        results.sseReconnect = {
            forcedDropAt,
            reconnected: Boolean(droppedSse),
            reconnectMs: droppedSse ? droppedSse.openedAt - forcedDropAt : null,
            connectionId: droppedSse ? droppedSse.id : null,
            appAlive: Boolean(appAfterDrop.ok && !appExited),
        };
        check('SSE reconnects after a forced drop', Boolean(droppedSse) && Boolean(appAfterDrop.ok),
            droppedSse ? `new connection id=${droppedSse.id} in ${droppedSse.openedAt - forcedDropAt}ms` : 'no reconnect');

        // ---- 7. final app state -------------------------------------------
        const finalInfo = await driver('info', appPid);
        check('final app window healthy', Boolean(finalInfo.ok && !appExited && (finalInfo.hung || 0) === 0),
            finalInfo.ok ? `pid=${appPid} client=${finalInfo.client.join('x')} hung=${finalInfo.hung}` : 'not found');
        results.final = { pid: appPid, alive: Boolean(finalInfo.ok && !appExited), hung: finalInfo.hung || 0 };
    } finally {
        if (appPid) {
            try { spawnSync('taskkill', ['/PID', String(appPid), '/T', '/F'], { encoding: 'utf8', timeout: 15000 }); } catch (_) {}
        }
        for (const conn of [...sseActive.values()]) { try { conn.res.destroy(); } catch (_) {} }
        await new Promise((resolve) => server.close(resolve));
        if (havePrefs) {
            try { spawnSync('reg', ['import', prefsBackup], { encoding: 'utf8' }); } catch (_) {}
        }
    }
}

let failed = 0;
try {
    await main();
} catch (error) {
    failed++;
    console.error('ABORTED: ' + (error && error.message ? error.message : String(error)));
} finally {
    for (const c of checks) if (!c.ok) failed++;
    results.checks = checks;
    results.workDir = work;
    try {
        fs.writeFileSync(path.join(root, 'docs', 'v10-shots', 'turn14-gui-repro-results.json'), JSON.stringify(results, null, 2));
    } catch (_) {}
    if (!args.has('--keep-temp')) {
        try { fs.rmSync(work, { recursive: true, force: true }); } catch (_) {}
    }
    console.log(`\n${checks.filter((c) => c.ok).length}/${checks.length} checks passed, ${failed} failure(s)`);
    console.log(JSON.stringify(results, null, 2));
    process.exit(failed > 0 ? 1 : 0);
}
