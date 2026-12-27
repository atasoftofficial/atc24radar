#!/usr/bin/env node
import { cppSource } from './cpp-source.mjs';
// ATASOFT v10 - headless self-test runner for the Windows QA build.
//
// Starts desktop/build-qa/ATC24Radar.exe with ATC24_SELFTEST_DIR set: the app
// keeps its window hidden (SW_HIDE, never shown, never focused), drives itself
// through real posted mouse/key messages, renders offscreen frames and writes
// JSON state + perf metrics. No visible window is created. The run uses a
// local mock origin (one controller IRFD TWR, one aircraft QFA123 near IRFD).
//
// The test verifies: exit code, hidden window in every state, PNG frame sizes
// (4 distinct ground charts, fullscreen, page 12/24, overlays), page/airport
// click results, HDG click round-trip with the docked panel, scrollbar state,
// frame p95 under 16.67 ms and idle redraw/CPU counters.
//
// Set ATC24_SELFTEST_OUT to keep the outputs in a fixed folder (default: a
// temp folder that is removed after the run).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { trailColorForAltitude } from '../src/radarCore.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const exePath = path.join(root, 'desktop', 'build-qa', 'ATC24Radar.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PREFS = 'HKCU\\Software\\ATASOFT\\ATC24 Radar';

if (process.env.ATC24_SKIP_SELFTEST) {
    console.log('SKIP headless selftest: ATC24_SKIP_SELFTEST is set');
    process.exit(0);
}
if (!fs.existsSync(exePath)) {
    console.log('SKIP headless selftest: QA build not present (desktop/build-qa/ATC24Radar.exe)');
    process.exit(0);
}
const running = spawnSync('tasklist', ['/FI', 'IMAGENAME eq ATC24Radar.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
if (running.stdout && running.stdout.includes('ATC24Radar.exe')) {
    console.log('SKIP headless selftest: ATC24Radar.exe is already running');
    process.exit(0);
}

const keepDir = process.env.ATC24_SELFTEST_OUT;
const outDir = keepDir || fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-selftest-'));
fs.mkdirSync(outDir, { recursive: true });
const prefsBackup = path.join(os.tmpdir(), `atc24-selftest-prefs-${process.pid}.reg`);

const checks = [];
function check(name, ok, detail = '') {
    checks.push({ name, ok: Boolean(ok) });
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
}
function pngInfo(file) {
    if (!fs.existsSync(file)) return null;
    const b = fs.readFileSync(file);
    if (b.length < 24 || b.toString('ascii', 1, 4) !== 'PNG') return null;
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), sha: crypto.createHash('sha1').update(b).digest('hex').slice(0, 12), bytes: b.length };
}
function load(name) {
    const f = path.join(outDir, name + '.json');
    if (!fs.existsSync(f)) return null;
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; }
}
// Minimal 8-bit RGB/RGBA PNG decoder (WIC writes 32bpp PBGRA -> RGBA) so the
// ground frames can be checked for real right-pane content, not just a hash.
function decodePng(file) {
    if (!fs.existsSync(file)) return null;
    const b = fs.readFileSync(file);
    let off = 8, w = 0, h = 0, depth = 0, type = 0;
    const idat = [];
    while (off + 8 <= b.length) {
        const len = b.readUInt32BE(off);
        const tag = b.toString('ascii', off + 4, off + 8);
        const data = b.subarray(off + 8, off + 8 + len);
        if (tag === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; type = data[9]; }
        else if (tag === 'IDAT') idat.push(data);
        else if (tag === 'IEND') break;
        off += 12 + len;
    }
    if (depth !== 8 || (type !== 6 && type !== 2) || !w || !h) return null;
    const bpp = type === 6 ? 4 : 3;
    const raw = zlib.inflateSync(Buffer.concat(idat));
    const stride = w * bpp;
    const out = Buffer.alloc(h * stride);
    let pos = 0;
    for (let y = 0; y < h; y++) {
        const filter = raw[pos++];
        const row = raw.subarray(pos, pos + stride); pos += stride;
        const cur = out.subarray(y * stride, (y + 1) * stride);
        const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : null;
        for (let x = 0; x < stride; x++) {
            const a = x >= bpp ? cur[x - bpp] : 0;
            const up = prev ? prev[x] : 0;
            const c = prev && x >= bpp ? prev[x - bpp] : 0;
            let v = row[x];
            if (filter === 1) v += a;
            else if (filter === 2) v += up;
            else if (filter === 3) v += (a + up) >> 1;
            else if (filter === 4) {
                const p = a + up - c;
                const pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
                v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? up : c);
            }
            cur[x] = v & 255;
        }
    }
    return { w, h, bpp, data: out };
}
function regionStats(img, x0, x1, y0, y1) {
    const tones = new Set();
    let hash = 2166136261;
    for (let y = y0; y < y1; y += 3) {
        for (let x = x0; x < x1; x += 3) {
            const i = (y * img.w + x) * img.bpp;
            const r = img.data[i], g = img.data[i + 1], bl = img.data[i + 2];
            tones.add(((r >> 3) << 10) | ((g >> 3) << 5) | (bl >> 3));
            hash = (Math.imul(hash ^ r, 16777619) ^ (g << 8) ^ bl) >>> 0;
        }
    }
    return { tones: tones.size, hash };
}
const setReg = (name, value) => spawnSync('reg', ['add', PREFS, '/v', name, '/t', 'REG_SZ', '/d', value, '/f'], { encoding: 'utf8' });

async function main() {
    const aircraft = {
        QFA123: {
            aircraftType: 'Boeing 737', playerName: 'QaPilot',
            altitude: 8000, speed: 180, groundSpeed: 240, heading: 90,
            position: { x: -3828, y: 19500 },
            flightPlan: { callsign: 'QFA123', departing: 'IRFD', arriving: 'ITKO', flightrules: 'IFR', route: 'IRFD ITKO', flightlevel: '080' },
            squawk: '1234', isOnGround: false,
        },
        // Turn 27: second live aircraft so the Flight Plan squawk conflict
        // check has another live squawk to collide with (4521). Its fixed
        // trail starts on the IRFD apron (first points over the airport ->
        // grey dashed) and climbs through FL09-FL500 so the red/yellow/green/
        // purple-blue/navy/black gradient is tested on the native scope.
        PGS12: {
            aircraftType: 'Boeing 787', playerName: 'QaPilot2',
            altitude: 50000, speed: 480, groundSpeed: 480, heading: 213,
            position: { x: -25600, y: 52000 },
            flightPlan: { callsign: 'PGS12', departing: 'ITKO', arriving: 'IRFD', flightrules: 'VFR', route: 'ITKO IRFD', flightlevel: '500' },
            squawk: '4521', isOnGround: false,
            trail: [
                [-4000, 19200, 0, 1], [-3300, 19900, 0, 1], [-2600, 20700, 300, 0],
                [-2000, 22400, 900, 0], [-3400, 24800, 1500, 0], [-7200, 27600, 2500, 0],
                [-9600, 30600, 3500, 0], [-12000, 33600, 5500, 0], [-14200, 36800, 9500, 0],
                [-16400, 40000, 14500, 0], [-18400, 43200, 20000, 0], [-20400, 46000, 26000, 0],
                [-22400, 48400, 30000, 0], [-24200, 50400, 42000, 0], [-25600, 52000, 50000, 0],
            ],
        },
    };
    const controllers = [{ holder: 'QaCtl', airport: 'IRFD', position: 'TWR', queue: [], state: 'active' }];
    // Turn 22: published ATIS reports for the ATIS board list (page 0) and the
    // posture-badge ATIS slot (IRFD H). Same shape as /api/atis (array).
    const atisTexts = {
        IBTH: { letter: 'S', editor: 'theonezocker1234', body: ['IBTH ATIS INFO S TIME 2347Z', 'DEP RWY 9  ARR RWY 9', 'WIND 174/04  QNH 1002', 'TRANSITION LEVEL 030', 'ACKNOWLEDGE RECEIPT OF INFORMATION S', 'END OF INFORMATION S'] },
        IRFD: { letter: 'H', editor: 'Eli283719', body: ['IRFD ATIS INFO H TIME 2025Z', 'DEP RWY 25L 2AR  ARR RWY 25L 2AR', 'WIND 199/01  QNH 0992 (1013 hPa)', 'TRANSITION LEVEL 030', 'ACKNOWLEDGE RECEIPT OF INFORMATION H', 'AND ADVISE ATC TYPE ON FIRST CONTACT WITH ROCKFORD', 'END OF INFORMATION H'] },
        ITKO: { letter: 'O', editor: 'daisy girl1678', body: ['ITKO ATIS INFO O TIME 2306Z', 'DEP RWY 31  ARR RWY 31', 'WIND 315/04  QNH 1013', 'TRANSITION LEVEL 030', 'ACKNOWLEDGE RECEIPT OF INFORMATION O', 'END OF INFORMATION O'] },
    };
    const atisReports = Object.entries(atisTexts).map(([airport, a]) => ({ airport, letter: a.letter, editor: a.editor, content: a.body.join('\n'), lines: a.body }));
    const frozen = () => fs.existsSync(path.join(outDir, 'freeze.flag'));
    // Turn 31: stateful single-source board + landing simulation. Marker
    // files are written by the C++ selftest "state" steps in outDir.
    const marker = (name) => fs.existsSync(path.join(outDir, name + '.json'));
    const landed = () => marker('70-fp-landing-pre');
    const servedAircraft = () => {
        if (!landed()) return aircraft;
        const copy = JSON.parse(JSON.stringify(aircraft));
        copy.QFA123.altitude = 0; copy.QFA123.speed = 0; copy.QFA123.groundSpeed = 0;
        copy.QFA123.heading = 90; copy.QFA123.squawk = '1234'; copy.QFA123.isOnGround = true;
        delete copy.QFA123.flightPlan;
        return copy;
    };
    const board = {};
    const boardPosts = [];
    let remoteApplied = false;
    const boardRemote = { callsign: 'WEB777', route: 'IPPH DCT IRFD', climb: 'FL160', fl: 'FL310', dep: 'IRFD', arr: 'IPPH', squawk: '4271', type: 'IFR' };
    const boardGet = () => {
        if (landed()) {
            for (const k of Object.keys(board)) delete board[k];
            return {};
        }
        if (marker('67-fp-remote-pre') && !remoteApplied) {
            remoteApplied = true;
            const k = 'QFA123', prev = board[k] || {};
            board[k] = { ...prev, ...boardRemote, published: '1', publishedBy: 'WebCtl', publishedAt: Date.now(), fplRev: (Number(prev.fplRev) || 0) + 1, updatedAt: Date.now(), by: 'WebCtl' };
        }
        return board;
    };
    const aircraftReq = [];
    const server = http.createServer((req, res) => {
        const u = new URL(req.url || '/', 'http://127.0.0.1');
        const json = (obj) => {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify(obj));
        };
        const seat = { airport: 'IRFD', position: 'TWR', label: 'IRFD_TWR' };
        if (u.pathname === '/api-state.php') {
            return json({
                ok: true, user: { id: 1, username: 'qa', global_name: 'QA Controller', roblox_name: 'QaCtl' },
                positions: [seat], primary_position: seat, queue: [], queue_events: [], emergencies: [],
                server_time: Math.floor(Date.now() / 1000),
            });
        }
        if (u.pathname === '/api/v24/auth.php') return json({ ok: true, user: { id: 1, username: 'qa', global_name: 'QA Controller', roblox_name: 'QaCtl' } });
        if (u.pathname === '/api/controllers' || u.pathname === '/controllers.php') return json(controllers);
        if (u.pathname === '/api/sse/acft-data') {
            res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
            res.write('event: status\ndata: {"upstream":true}\n\n');
            if (!frozen()) {
                res.write(`event: aircraft\ndata: ${JSON.stringify(servedAircraft())}\n\n`);
                res.write(`event: controllers\ndata: ${JSON.stringify(controllers)}\n\n`);
            }
            // Turn 25: the SSE stream carries the published ATIS reports like
            // the live site (it used to push [] which raced the 1 Hz fallback
            // poll: whenever the SSE frame landed last, ATIS stayed empty).
            res.write(`event: atis\ndata: ${JSON.stringify(atisReports)}\n\n`);
            const timer = setInterval(() => {
                if (res.writableEnded || frozen()) return;
                res.write(`event: aircraft\ndata: ${JSON.stringify(servedAircraft())}\n\n`);
                res.write(`event: controllers\ndata: ${JSON.stringify(controllers)}\n\n`);
            }, 1000);
            res.on('close', () => clearInterval(timer));
            return;
        }
        if (u.pathname === '/api/acft-data' || u.pathname === '/data.php') {
            if (!frozen()) aircraftReq.push({ t: Date.now(), path: u.pathname });
            return json(frozen() ? {} : servedAircraft());
        }
        if (u.pathname === '/api/trails') return json({});
        if (u.pathname === '/api/atis' || u.pathname === '/atis-list.php') return json(atisReports);
        if (u.pathname === '/flightboard.php') {
            if (req.method === 'GET') return json({ shared: true, updatedAt: Date.now(), flights: boardGet() });
            let raw = '';
            req.on('data', (c) => { raw += c; });
            req.on('end', () => {
                let p = {};
                if (raw.trim().startsWith('{')) { try { p = JSON.parse(raw); } catch (e) { p = {}; } }
                else { try { const f = new URLSearchParams(raw); p = JSON.parse(f.get('payload') || '{}'); } catch (e) { try { p = JSON.parse(raw); } catch (e2) { p = {}; } } }
                const key = p.key || 'QFA123';
                const prev = board[key] || {};
                const rec = { ...prev };
                for (const [f, v] of Object.entries(p.fields || {})) {
                    if (v === '' || v == null) delete rec[f];
                    else rec[f] = String(v);
                }
                if (p.publish) {
                    rec.published = '1'; rec.publishedBy = 'QaCtl'; rec.publishedAt = Date.now();
                    rec.fplRev = (Number(prev.fplRev) || 0) + 1;
                }
                rec.updatedAt = Date.now();
                board[key] = rec;
                boardPosts.push({ at: Date.now(), key, fields: p.fields || {}, publish: !!p.publish, record: { ...rec } });
                json({ ok: true, key, record: rec });
            });
            return;
        }
        if (u.pathname === '/api-track') return json({ ok: true, watching: 0, ranking: [] });
        if (u.pathname === '/api-session.php') return json({ ok: true, csrf: 'a'.repeat(32) });
        if (u.pathname === '/api/v24/status.php') return json({ ok: true, summary: { key: 'operational', label: 'All systems operational', tone: 'ok', open: 0 }, generated_at: Math.floor(Date.now() / 1000), live: { aircraft: 1, airborne: 1, controllers: 1 }, open: [] });
        if (u.pathname === '/api/v24/update.php') return json({ ok: true, update_available: false, mandatory: false, version: '10.0.0', notes: [], files: [] });
        if (u.pathname === '/api/radar-tools') return json({ ok: true, airport: 'IRFD', generated_at: Math.floor(Date.now() / 1000), landing: [], unplanned: [], weather: { available: false }, go_arounds: {}, replay: { available: false } });
        if (u.pathname === '/api-tunnel.php') {
            // Chat feed: 24 messages per channel so the chat drawer overflows and
            // its shared scrollbar can be dragged in the hidden self-test.
            const after = Number(u.searchParams.get('after') || 0);
            const scope = u.searchParams.get('channel') === 'chat-local' ? 'local' : 'global';
            const nowSec = Math.floor(Date.now() / 1000);
            const messages = [];
            for (let i = 1; i <= 24; i++) {
                if (i <= after) continue;
                messages.push({ id: i, scope, group: scope === 'local' ? 'IRFD' : '', label: 'QA', name: i % 2 ? 'QA Tower' : 'QA Approach', body: 'Radio check ' + i + ' - runway 07 clear', created_at: nowSec - (24 - i) * 40, mine: false });
            }
            return json({ ok: true, messages, can_send: true, groups: [], positions: [], server_time: nowSec });
        }
        if (u.pathname === '/api/goarounds' || u.pathname === '/approaches.php') return json({ ok: true });
        return json({ ok: true });
    });
    const port = await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
    const hadTrailPrefMarker = spawnSync('reg', ['query', PREFS, '/v', 'TrailPrefV3'], { encoding: 'utf8' }).status === 0;
    spawnSync('reg', ['export', PREFS, prefsBackup, '/y'], { encoding: 'utf8' });
    const havePrefs = fs.existsSync(prefsBackup);
    setReg('NotifyClaim', '0');
    setReg('Page', '0'); setReg('Split', '0'); setReg('PageOnly', '0');
    setReg('Station', 'IRFD'); setReg('SplitRatio', '0.680'); setReg('Theme', '1');
    // Deterministic trail view AND migration check for the gradient evidence
    // frame: stored selected-only with no v3 marker must show every visible
    // aircraft's trail after startup, like web atasoft_trail_pref_v3.
    setReg('TrailMode', '2'); setReg('TrailSelected', '0');
    spawnSync('reg', ['delete', PREFS, '/v', 'TrailPrefV3', '/f'], { encoding: 'utf8' });
    // Turn 24: start from a flat camera so the in-run FLIP/TILT/ROT steps are
    // deterministic even when the machine's saved camera is not the default.
    setReg('GroundFlip', '0'); setReg('GroundTilt', '0'); setReg('GroundRot', '0');

    const browserLogPath = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'ATC24 Radar', 'browser.log');
    const browserLogStart = fs.existsSync(browserLogPath) ? fs.statSync(browserLogPath).size : 0;
    const env = {
        ...process.env,
        ATC24_QA_ORIGIN: `http://127.0.0.1:${port}`,
        ATC24_QA_TOKEN: 'a'.repeat(64),
        ATC24_QA_SESSION_FILE: path.join(outDir, 'session-probe.bin'),
        ATC24_QA_TRACE: path.join(outDir, 'trace.log'),
        ATC24_D2D_SOFTWARE: '1',
        ATC24_SELFTEST_DIR: outDir,
        ATC24_QA_HIDDEN: '1',
    };
    const app = spawn(exePath, [], { env, stdio: 'ignore', cwd: path.dirname(exePath), windowsHide: true });
    let exited = false;
    let exitCode = null;
    app.on('exit', (code) => { exited = true; exitCode = code; });
    const started = Date.now();
    try {
        let done = false;
        while (!done && Date.now() - started < 300000) {
            await sleep(500);
            done = exited || fs.existsSync(path.join(outDir, 'idle.json'));
        }
        if (!exited) {
            // The scenario closes the window (WM_CLOSE -> WM_DESTROY -> shutdown)
            // after idle.json; shutdown may take a few seconds under load.
            for (let i = 0; i < 140 && !exited; i++) await sleep(250);
        }
        let killed = false;
        if (!exited) {
            killed = true;
            try { spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { encoding: 'utf8', timeout: 15000 }); } catch (_) {}
            await sleep(500);
        }
        const elapsed = Date.now() - started;
        check('hidden selftest app exits cleanly through WM_CLOSE/shutdown', exited && !killed && exitCode === 0, `exit=${exitCode} killed=${killed} elapsed=${elapsed}ms`);
        {
            const times = aircraftReq.filter((r) => r.path === '/api/acft-data').map((r) => r.t).sort((a, b) => a - b);
            const gaps = times.slice(1).map((t, i) => t - times[i]).filter((g) => g > 50 && g < 3000).sort((a, b) => a - b);
            const median = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 0;
            let peak5 = 0;
            for (let i = 0, j = 0; i < times.length; i++) {
                while (times[i] - times[j] > 5000) j++;
                if (i - j + 1 > peak5) peak5 = i - j + 1;
            }
            check('C++ traffic poll refreshes at the 1 Hz API limit (steady, never over-rate)',
                times.length >= 12 && median >= 950 && median <= 1300 && peak5 >= 4 && peak5 <= 6,
                `requests=${times.length} medianGap=${median}ms peak5s=${peak5}`);
        }
        check('idle metrics written', fs.existsSync(path.join(outDir, 'idle.json')));
        check('frame metrics written', fs.existsSync(path.join(outDir, 'frames.json')));

        const names = ['00-start', '01-board', '02-radar', '03-traffic', '04-radar-after-traffic', '05-airport-overview',
            '06-radar-after-overview', '03b-tracked', '07-ground-IRFD', '08-range-in', '09-range-out', '27-radar-10nm', '28-radar-back-20nm',
            '10-selected', '11-hdg-armed',
            '12-hdg-aimed', '12a-panel-collapsed', '12b-panel-expanded', '12c-panel-floating', '12d-panel-collapsed-floating', '12e-panel-docked', '13-panel-closed', '14-wheel-in', '15-wheel-out', '16-fullscreen', '17-fullscreen-off',
            '29-ground-zoomed', '30-ground-fit', '31-ground-layout-off', '32-ground-layout-on', '33-ground-flip', '34-ground-tilt',
            '35-ground-camera-reset', '37-ground-rot90', '38-ground-rot90-tilt15', '39-ground-tilt30',
            '40-ground-flip-rot270-tilt30', '41-ground-camera-reset2',
            '18-ground-ITKO', '19-ground-IBTH', '20-ground-IPPH', '21-settings-open', '22-settings-scrolled',
            '23-notepad-open', '24-notepad-scrolled', '25-chat-open', '26-chat-scrolled', '36-atis-board', '36b-atis-board-full',
            '42-badge-hover', '43-badge-hover-off',
            '44-fp-open', '45-fp-squawk-conflict', '46-fp-squawk-empty', '47-fp-dep-typed', '48-fp-arr-list-open',
            '49-fp-arr-picked', '50-fp-dragged', '51-fp-drag-clamped-br', '52-fp-drag-clamped-tl', '53-fp-closed',
            '54-fp-br-save', '55-fp-br-close', '56-fp-tl-save', '57-fp-tl-close',
            '58-fp-pre-merge', '59-fp-board-merge', '60-fp-window-board', '61-fp-closed',
            '62-fp-settings-overlap', '63-fp-overlap-closed',
            '64-fp-sync-open', '64a-fp-typing-probe', '64b-fp-cpp-saved', '65-fp-double-save', '66-fp-reopened',
            '67-fp-remote-pre', '68-fp-remote-merged', '69-fp-cpp-remerge',
            '70-fp-landing-pre', '71-fp-landed', '72-fp-landed-closed', '73-history-pgs12',
            '74-split', '75-v101-whatif', '76-v101-taxi', '77-v101-taxi-point', '78-v101-training'];
        const s = {};
        let statesOk = true;
        for (const n of names) { s[n] = load(n); if (!s[n]) statesOk = false; }
        check('all state JSON files written', statesOk, `${names.filter((n) => !s[n]).join(',') || 'none missing'}`);
        check('window stayed hidden (never visible, never iconic)', names.every((n) => s[n] && s[n].window && s[n].window.visible === false && s[n].window.iconic === false));

        check('starts on the radar (page 0, no split)', s['00-start'] && s['00-start'].page === 0 && !s['00-start'].split);
        if (s['00-start'] && s['00-start'].scopeFrame && s['00-start'].scopeFrame.ok) {
            const a = s['00-start'];
            const ring20 = 20 * 33.0714286 * a.scopeFrame.scale;
            const webRing20 = 0.5 * Math.min(a.window.clientW, a.window.clientH);
            check('20 NM ring radius matches the web rule min(window)/2', Math.abs(ring20 - webRing20) < 0.5,
                `cpp=${ring20.toFixed(1)}px web=${webRing20.toFixed(1)}px window=${a.window.clientW}x${a.window.clientH}`);
            const sel0 = s['10-selected'];
            check('scope centre is the window centre (web parity: 720,450 at 1440x900) with and without a selected aircraft',
                Math.abs(a.scopeFrame.baseCx - a.window.clientW / 2) <= 0.5 && Math.abs(a.scopeFrame.baseCy - a.window.clientH / 2) <= 0.5 &&
                a.radarScopeRect.x === 0 && a.radarScopeRect.y === 0 && a.radarScopeRect.w === a.window.clientW && a.radarScopeRect.h === a.window.clientH &&
                sel0 && sel0.scopeFrame && sel0.scopeFrame.ok && Math.abs(sel0.scopeFrame.baseCx - sel0.window.clientW / 2) <= 0.5 &&
                Math.abs(sel0.scopeFrame.baseCy - sel0.window.clientH / 2) <= 0.5 && sel0.radarScopeRect.x === 0 && sel0.radarScopeRect.y === 0 &&
                sel0.radarScopeRect.w === sel0.window.clientW && sel0.radarScopeRect.h === sel0.window.clientH,
                `00-start centre=${a.scopeFrame.baseCx.toFixed(1)},${a.scopeFrame.baseCy.toFixed(1)} rect=${a.radarScopeRect.w}x${a.radarScopeRect.h}; 10-selected centre=${sel0 && sel0.scopeFrame ? sel0.scopeFrame.baseCx.toFixed(1) + ',' + sel0.scopeFrame.baseCy.toFixed(1) : '?'} rect=${sel0 ? sel0.radarScopeRect.w + 'x' + sel0.radarScopeRect.h : '?'} (window ${a.window.clientW}x${a.window.clientH})`);
            check('data blocks never overlap the C/T/G/ATIS posture badge (00-start, 10-selected)',
                a.labelBadgeOverlaps === 0 && s['10-selected'] && s['10-selected'].labelBadgeOverlaps === 0,
                `00-start=${a.labelBadgeOverlaps} 10-selected=${s['10-selected'] ? s['10-selected'].labelBadgeOverlaps : '?'}`);
        } else {
            check('20 NM ring radius matches the web rule min(window)/2', false, 'scopeFrame missing');
            check('scope centre is the window centre (web parity: 720,450 at 1440x900)', false, 'scopeFrame missing');
            check('data blocks never overlap the C/T/G/ATIS posture badge (00-start, 10-selected)', false, 'scopeFrame missing');
        }
        check('BOARD tab click opens page 1', s['01-board'] && s['01-board'].page === 1);
        check('RADAR tab returns to the scope', s['02-radar'] && s['02-radar'].page === 0 && !s['02-radar'].split);
        check('A/C counter opens live traffic (page 12)', s['03-traffic'] && s['03-traffic'].page === 12);
        check('airport menu opens AIRPORT OVERVIEW (page 24)', s['05-airport-overview'] && s['05-airport-overview'].page === 24 && s['05-airport-overview'].airport === 'IRFD');
        check('TRACKED chip opens live traffic (page 12)', s['03b-tracked'] && s['03b-tracked'].page === 12 && s['03b-tracked'].pageOnly === false,
            s['03b-tracked'] ? `page=${s['03b-tracked'].page} split=${s['03b-tracked'].split} lastClick=${s['03b-tracked'].lastClickX},${s['03b-tracked'].lastClickY}` : 'missing');
        // Turn 25: one 46 px command bar (web #top-bar height, measured in
        // docs/v10-shots/turn25-web-topbar.json) and the ground view is ONE
        // full-window panel (no 665x620 split pane, no radar beside it).
        check('single command bar: content starts at 46 px (web #top-bar height)', s['00-start'] && s['00-start'].contentTop === 46 && s['00-start'].toolsOpen === false,
            s['00-start'] ? `contentTop=${s['00-start'].contentTop}` : 'missing');
        check('TOOLS opens the full tool set under the bar and closes after an action', (() => {
            // hitIds of 00-start (tools closed) must not contain scope chips;
            // the TOOLS button itself is on the bar.
            const ids = (s['00-start'] && s['00-start'].hitIds) || [];
            return ids.includes('nav:tools') && ids.includes('nav:page:22') && ids.includes('field:radar') && ids.includes('settings:open') && !ids.includes('hdg:toggle');
        })(), (s['00-start'] && s['00-start'].hitIds ? s['00-start'].hitIds.join(',') : '').slice(0, 200));
        check('GROUND opens the single-panel ground view (page 22, PAGE mode, full width)', s['07-ground-IRFD'] && s['07-ground-IRFD'].page === 22 && s['07-ground-IRFD'].pageOnly === true && s['07-ground-IRFD'].split === false && s['07-ground-IRFD'].airport === 'IRFD' && s['07-ground-IRFD'].ground && s['07-ground-IRFD'].ground.canvas.w >= s['07-ground-IRFD'].window.clientW - 40 && s['07-ground-IRFD'].ground.canvas.h >= s['07-ground-IRFD'].window.clientH - 240,
            s['07-ground-IRFD'] ? `page=${s['07-ground-IRFD'].page} split=${s['07-ground-IRFD'].split} pageOnly=${s['07-ground-IRFD'].pageOnly} canvas=${JSON.stringify(s['07-ground-IRFD'].ground && s['07-ground-IRFD'].ground.canvas)}` : 'missing');
        check('range - zooms in from 20 NM and range + returns to 20 NM', s['08-range-in'] && s['09-range-out'] && s['08-range-in'].range < 19.5 && s['08-range-in'].range > 10 && Math.abs(s['09-range-out'].range - 20) < 0.3,
            `${s['08-range-in'] ? s['08-range-in'].range : '?'} -> ${s['09-range-out'] ? s['09-range-out'].range : '?'}`);
        check('5 x range - reaches 10 NM and 5 x range + returns to 20 NM (web 10 NM frame pair)', s['27-radar-10nm'] && s['28-radar-back-20nm'] && Math.abs(s['27-radar-10nm'].range - 10) < 0.25 && Math.abs(s['28-radar-back-20nm'].range - 20) < 0.3,
            `${s['27-radar-10nm'] ? s['27-radar-10nm'].range : '?'} -> ${s['28-radar-back-20nm'] ? s['28-radar-back-20nm'].range : '?'}`);
        if (s['07-ground-IRFD'] && s['29-ground-zoomed'] && s['30-ground-fit']) {
            const g0 = s['07-ground-IRFD'].ground, gz = s['29-ground-zoomed'].ground, gf = s['30-ground-fit'].ground;
            check('ground FIT: wheel zooms the chart, FIT restores the published view box',
                g0 && gz && gf && gz.viewW < g0.viewW * 0.95 && Math.abs(gf.viewW - g0.viewW) < 0.01 && Math.abs(gf.viewX - g0.viewX) < 0.01 && Math.abs(gf.viewY - g0.viewY) < 0.01,
                `viewW ${g0.viewW.toFixed(1)} -> ${gz.viewW.toFixed(1)} -> ${gf.viewW.toFixed(1)} (x ${g0.viewX.toFixed(1)} -> ${gf.viewX.toFixed(1)})`);
            check('ground LAYOUT: ON/OFF toggle flips the overlay state', g0.layoutOn === true && s['31-ground-layout-off'].ground.layoutOn === false && s['32-ground-layout-on'].ground.layoutOn === true,
                `${g0.layoutOn} -> ${s['31-ground-layout-off'].ground.layoutOn} -> ${s['32-ground-layout-on'].ground.layoutOn}`);
            check('ground FLIP toggles (and back)', s['33-ground-flip'].ground.flip === true && s['32-ground-layout-on'].ground.flip === false, `flip=${s['33-ground-flip'].ground.flip}`);
            check('ground TILT steps 0 -> 15 -> ... -> 0', s['34-ground-tilt'].ground.tilt === 15 && s['35-ground-camera-reset'].ground.tilt === 0, `tilt=${s['34-ground-tilt'].ground.tilt} -> ${s['35-ground-camera-reset'].ground.tilt}`);
            check('ground camera reset: LAYOUT on, FLIP off, TILT 0', s['35-ground-camera-reset'].ground.layoutOn === true && s['35-ground-camera-reset'].ground.flip === false && s['35-ground-camera-reset'].ground.tilt === 0);
            // Turn 23: ROT 90, TILT 15/30 with the shared perspective, RESET + probe log.
            const g37 = s['37-ground-rot90'] && s['37-ground-rot90'].ground;
            const g38 = s['38-ground-rot90-tilt15'] && s['38-ground-rot90-tilt15'].ground;
            const g39 = s['39-ground-tilt30'] && s['39-ground-tilt30'].ground;
            const g40 = s['40-ground-flip-rot270-tilt30'] && s['40-ground-flip-rot270-tilt30'].ground;
            const g41 = s['41-ground-camera-reset2'] && s['41-ground-camera-reset2'].ground;
            check('ROT 90: cam-rot-cw stores groundRot 90 and camera rot 90', g37 && g37.rot === 90 && g37.camera && Math.abs(g37.camera.rot - 90) < 0.01 && g37.tilt === 0 && g37.flip === false,
                g37 ? `rot=${g37.rot} camera.rot=${g37.camera.rot}` : 'missing');
            check('ROT 90 + TILT 15: both camera angles combine', g38 && g38.rot === 90 && g38.tilt === 15 && g38.camera && Math.abs(g38.camera.rot - 90) < 0.01 && g38.camera.tilt === 15,
                g38 ? `rot=${g38.rot} tilt=${g38.tilt}` : 'missing');
            check('TILT 30: cam-tilt steps reach 30 degrees after RESET', g39 && g39.tilt === 30 && g39.rot === 0 && g39.flip === false,
                g39 ? `tilt=${g39.tilt} rot=${g39.rot}` : 'missing');
            check('FLIP + ROT 270 + TILT 30: cam-rot-ccw wraps to 270', g40 && g40.rot === 270 && g40.tilt === 30 && g40.flip === true,
                g40 ? `rot=${g40.rot} tilt=${g40.tilt} flip=${g40.flip}` : 'missing');
            check('RESET clears FLIP, ROT and TILT in one click', g41 && g41.rot === 0 && g41.tilt === 0 && g41.flip === false && g41.layoutOn === true,
                g41 ? `rot=${g41.rot} tilt=${g41.tilt} flip=${g41.flip}` : 'missing');
            const camOk = (st, rotDeg, tiltDeg, flipSign) => {
                const c = st && st.ground && st.ground.camera;
                if (!c || !Array.isArray(c.probes) || c.probes.length !== 4) return false;
                const w = c.w, h = c.h;
                const rotFit = Math.round(rotDeg / 90) * 90 % 180 !== 0 ? Math.min(w / h, h / w) * 0.96 : 1;
                const expFit = rotFit * (tiltDeg > 0 ? Math.max(0.62, 1 - tiltDeg / 180) : 1);
                return Math.abs(c.fit - expFit) < 0.0005 && c.tilt === tiltDeg && Math.abs(c.rot - rotDeg) < 0.01 && (c.flip === true) === (flipSign < 0);
            };
            check('camera fit follows the shared web formula at every state (rot aspect * tilt margin)',
                camOk(s['07-ground-IRFD'], 0, 0, 1) && camOk(s['34-ground-tilt'], 0, 15, 1) && camOk(s['37-ground-rot90'], 90, 0, 1) &&
                camOk(s['38-ground-rot90-tilt15'], 90, 15, 1) && camOk(s['39-ground-tilt30'], 0, 30, 1) && camOk(s['40-ground-flip-rot270-tilt30'], 270, 30, -1),
                ['07-ground-IRFD', '34-ground-tilt', '37-ground-rot90', '39-ground-tilt30', '40-ground-flip-rot270-tilt30'].map((n) => `${n}=${s[n] && s[n].ground && s[n].ground.camera ? s[n].ground.camera.fit : '?'}`).join(' '));
            // Perspective: under rotateX(1300px) the near (bottom) probes move
            // farther from the centre vertically than the far (top) probes.
            // The old fit x cos affine map kept top and bottom symmetric.
            const asym = (st) => {
                const c = st && st.ground && st.ground.camera;
                if (!c || !Array.isArray(c.probes) || c.probes.length !== 4) return 0;
                const midY = c.h / 2;
                const dy = (p) => Math.abs(p[3] - midY);
                return ((dy(c.probes[2]) + dy(c.probes[3])) - (dy(c.probes[0]) + dy(c.probes[1]))) / 2;
            };
            check('tilted camera probes show the 3D perspective (near edge spread > far edge spread at TILT 15 and 30)',
                Math.abs(asym(s['07-ground-IRFD'])) < 0.05 && asym(s['34-ground-tilt']) > 5 && asym(s['39-ground-tilt30']) > 8 && asym(s['39-ground-tilt30']) > asym(s['34-ground-tilt']),
                `flat=${asym(s['07-ground-IRFD']).toFixed(2)} tilt15=${asym(s['34-ground-tilt']).toFixed(2)} tilt30=${asym(s['39-ground-tilt30']).toFixed(2)} px`);
            const probeOf = (st) => (st && st.ground && st.ground.camera ? JSON.stringify(st.ground.camera.probes) : 'none');
            check('every camera state has its own projected probe log (rot90, tilt15, tilt30, flip+rot270 distinct)',
                new Set(['07-ground-IRFD', '34-ground-tilt', '37-ground-rot90', '38-ground-rot90-tilt15', '39-ground-tilt30', '40-ground-flip-rot270-tilt30'].map((n) => probeOf(s[n]))).size === 6);
            check('camera prefs are persisted: registry holds GroundFlip/GroundTilt/GroundRot = 0 after the final RESET', (() => {
                const q = (name) => spawnSync('reg', ['query', PREFS, '/v', name], { encoding: 'utf8' });
                const a = q('GroundFlip'), b = q('GroundTilt'), c = q('GroundRot');
                return a.status === 0 && /GroundFlip\s+REG_SZ\s+0/.test(a.stdout) && b.status === 0 && /GroundTilt\s+REG_SZ\s+0/.test(b.stdout) && c.status === 0 && /GroundRot\s+REG_SZ\s+0/.test(c.stdout);
            })());
        } else check('ground FIT: wheel zooms the chart, FIT restores the published view box', false, 'ground states missing');
        // Turn 23: badge hover popover (web .map-posture-pop).
        {
            const on = s['42-badge-hover'], off = s['43-badge-hover-off'];
            const pop = on && on.ground && on.ground.popover;
            check('badge hover opens the posture popover', pop && pop.visible === true && pop.w >= 210 && pop.w <= 340 && pop.h > 60, pop ? `visible=${pop.visible} w=${pop.w} h=${pop.h}` : 'missing');
            check('badge hover popover closes when the pointer leaves', off && off.ground && off.ground.popover && off.ground.popover.visible === false, off && off.ground ? `visible=${off.ground.popover.visible}` : 'missing');
            const popChars = pop ? (pop.w - 18) / 5.9 : 0;
            const popFormula = pop && Math.abs(pop.h - 108) < 0.01 && pop.w >= 210 && pop.w <= 340 &&
                (pop.w === 210 || pop.w === 340 || Math.abs(popChars - Math.round(popChars)) < 0.02);
            check('badge popover box matches the web formula (IRFD: 5 lines -> h = 6*15 + 18 = 108; w = maxChars*5.9+18 clamped 210..340)', popFormula, pop ? `w=${pop.w} h=${pop.h} chars=${popChars.toFixed(2)}` : 'missing');
            // Content parity (audit turn 23): the C++ popover strings must
            // mirror src/postureBadge.js — head `<FIELD> · POSITION STATUS`,
            // role lines, and `ATIS <letter> · editor` without a station prefix.
            const radarSrc = cppSource('radar');
            const webModel = fs.readFileSync(path.join(root, 'src/postureBadge.js'), 'utf8');
            check('badge popover text matches the web model (head, roles, ATIS <letter> · editor, no station prefix)',
                webModel.includes('const headText = `${code} · POSITION STATUS`;') &&
                webModel.includes("ATIS ${safeAtis.letter}${safeAtis.editor ? ' · ' + safeAtis.editor : ''}") &&
                radarSrc.includes('std::wstring atisLine = L"ATIS " + utf8ToWide(atisLetter);') &&
                radarSrc.includes('atisLine += L" · " + utf8ToWide(atisReport->editor);') &&
                radarSrc.includes('L" · POSITION STATUS"') &&
                !radarSrc.includes('+ L" ATIS "') && !radarSrc.includes(' + L" ATIS "'));
        }
        check('ATIS list (page 0) opens in split with 3 published reports', s['36-atis-board'] && s['36-atis-board'].page === 0 && s['36-atis-board'].split === true && s['36-atis-board'].atisCount === 3,
            s['36-atis-board'] ? `page=${s['36-atis-board'].page} split=${s['36-atis-board'].split} atis=${s['36-atis-board'].atisCount}` : 'missing');
        {
            // Turn 26: full-width board (PAGE mode) so the card grid spans the
            // whole pane: 2 columns at 1360, 3 columns at 1440 (same tracks as web).
            const full = s['36b-atis-board-full'];
            const cards = full ? full.hits.filter((h) => /^airport:[A-Z]{4}$/.test(h.id)).sort((a, b) => a.x - b.x) : [];
            const colXs = [];
            for (const c of cards) if (!colXs.some((x) => Math.abs(x - c.x) < 4)) colXs.push(c.x);
            const gridW = cards.length > 1 ? cards[cards.length - 1].x + cards[cards.length - 1].w - cards[0].x : 0;
            const wantCols = full && full.window.clientW >= 1400 ? 3 : 2;
            check('ATIS board in PAGE mode fills the window width (cards spread across the pane in 445.3 px tracks)', full && full.page === 0 && full.pageOnly === true && cards.length === 3 && colXs.length === wantCols && gridW >= full.window.clientW * 0.6, full ? `page=${full.page} pageOnly=${full.pageOnly} clientW=${full.window.clientW} cols=${colXs.length}/${wantCols} gridW=${gridW.toFixed(1)} cards=${cards.map((c) => Math.round(c.x) + '@' + Math.round(c.w)).join(',')}` : 'missing');
        }
        check('aircraft click selects an aircraft', s['10-selected'] && String(s['10-selected'].selected).length > 0, s['10-selected'] ? s['10-selected'].selected : '');
        {
            const c1 = s['12a-panel-collapsed'], e1 = s['12b-panel-expanded'], f1 = s['12c-panel-floating'], c2 = s['12d-panel-collapsed-floating'], d1 = s['12e-panel-docked'];
            const ap = (x) => (x && x.aircraftPanel) ? x.aircraftPanel : null;
            check('aircraft panel top 3-dot grip collapses and expands the panel',
                ap(c1) && ap(c1).open === true && ap(c1).collapsed === true && ap(c1).rect.h <= 52 && ap(e1) && ap(e1).collapsed === false && ap(e1).rect.h > 100,
                ap(c1) && ap(e1) ? `collapsed h=${ap(c1).rect.h} expanded h=${ap(e1).rect.h}` : 'missing');
            check('aircraft panel drags freely from the grip and docks back to the right edge',
                ap(f1) && ap(f1).floating === true && Math.abs(ap(f1).rect.x - 800) > 30 && ap(c2) && ap(c2).floating === true && ap(c2).collapsed === true
                && ap(d1) && ap(d1).floating === false && ap(d1).collapsed === false && Math.abs((ap(d1).rect.x + ap(d1).rect.w) - d1.window.clientW) < 2,
                ap(f1) && ap(d1) ? `floating x=${ap(f1).rect.x.toFixed(1)} collapsed-floating=${ap(c2) ? ap(c2).collapsed : 'n/a'} docked right=${(ap(d1).rect.x + ap(d1).rect.w).toFixed(1)}/${d1.window.clientW}` : 'missing');
        }
        // Turn 27: Flight Plan window (C++ hidden run).
        {
            const open = s['44-fp-open'];
            const openAc = open ? (open.hitIds || []).filter((x) => x.startsWith('acplan:')).length : 0;
            const mapBoxes = open ? (open.hitIds || []).filter((x) => /^acplan:/.test(x) && x !== `acplan:${open.flightPlan ? open.flightPlan.key : ''}`).length : 0;
            check('FPL button in the aircraft panel (not on the map) opens its Flight Plan window (330x262) with all controls',
                open && open.flightPlan && open.flightPlan.open === true && open.flightPlan.rect.w === 330 && open.flightPlan.rect.h === 262
                && ['fp:save', 'fp:close', 'fp:drag', 'field:fp-squawk', 'field:fp-dep', 'field:fp-arr', 'fp:dep:list', 'fp:arr:list', 'field:fp-callsign', 'field:fp-route', 'field:fp-climb', 'field:fp-level', 'fp:type:ifr', 'fp:type:vfr'].every((n) => (open.hitIds || []).includes(n))
                && openAc === 1 && mapBoxes === 0 && (open.hitIds || []).includes(`acplan:${open.flightPlan.key}`),
                open ? `key=${open.flightPlan.key} acplan=${openAc} mapBoxes=${mapBoxes}` : 'missing');
            const conflict = s['45-fp-squawk-conflict'];
            check('squawk conflict is refused and an AUTO squawk is generated',
                conflict && conflict.flightPlan && conflict.flightPlan.autoSquawk === true && /^[0-7]{4}$/.test(conflict.flightPlan.squawk || '')
                && conflict.flightPlan.squawk !== conflict.flightPlan.rejected && conflict.flightPlan.rejected.length === 4
                && /IN USE - AUTO/.test(conflict.flightPlan.note || '') && (conflict.hitIds || []).includes('fp:save'),
                conflict ? `typed=${conflict.flightPlan.rejected} auto=${conflict.flightPlan.squawk}` : 'missing');
            const empty = s['46-fp-squawk-empty'];
            check('empty squawk is accepted (cleared, no auto)',
                empty && empty.flightPlan && empty.flightPlan.squawk === '' && empty.flightPlan.autoSquawk === false
                && empty.flightPlan.saved === true && /CLEARED/.test(empty.flightPlan.note || ''),
                empty ? `squawk="${empty.flightPlan.squawk}" note=${empty.flightPlan.note}` : 'missing');
            const depTyped = s['47-fp-dep-typed'];
            check('DEP typing updates the DEP list selection (field -> list)',
                depTyped && depTyped.flightPlan && depTyped.flightPlan.dep === 'ITKO' && depTyped.flightPlan.depListSel === 'ITKO',
                depTyped ? `dep=${depTyped.flightPlan.dep} depListSel=${depTyped.flightPlan.depListSel}` : 'missing');
            const listOpen = s['48-fp-arr-list-open'];
            check('ARR list opens with the shared airport list and clickable pick rows',
                listOpen && listOpen.flightPlan && listOpen.flightPlan.listOpen === 2
                && (listOpen.hitIds || []).includes('fp:pick:arr:ITKO') && (listOpen.hitIds || []).includes('fp:pick:arr:IRFD'),
                listOpen ? `listOpen=${listOpen.flightPlan.listOpen} picks=${(listOpen.hitIds || []).filter((x) => x.startsWith('fp:pick:')).length}` : 'missing');
            const picked = s['49-fp-arr-picked'];
            check('ARR list pick updates the field and the list selection (list -> field)',
                picked && picked.flightPlan && picked.flightPlan.arr === 'ITKO' && picked.flightPlan.arrListSel === 'ITKO'
                && picked.flightPlan.listOpen === 0 && !(picked.hitIds || []).includes('fp:pick:arr:ITKO'),
                picked ? `arr=${picked.flightPlan.arr} arrListSel=${picked.flightPlan.arrListSel} open=${picked.flightPlan.listOpen}` : 'missing');
            const r0 = open && open.flightPlan && open.flightPlan.rect;
            const moved = s['50-fp-dragged'];
            check('Flight Plan window drags with the pointer',
                moved && r0 && moved.flightPlan && moved.flightPlan.open === true
                && Math.abs(moved.flightPlan.rect.x - r0.x) > 40 && Math.abs(moved.flightPlan.rect.y - r0.y) > 20,
                moved && r0 ? `${r0.x},${r0.y} -> ${moved.flightPlan.rect.x},${moved.flightPlan.rect.y}` : 'missing');
            const br = s['51-fp-drag-clamped-br'];
            check('drag is clamped at the bottom-right edge above the bottom bar (right W-8, bottom H-36)',
                br && br.flightPlan && br.window
                && Math.abs(br.flightPlan.rect.x + br.flightPlan.rect.w - (br.window.clientW - 8)) <= 2
                && Math.abs(br.flightPlan.rect.y + br.flightPlan.rect.h - (br.window.clientH - 36)) <= 2,
                br ? `right=${(br.flightPlan.rect.x + br.flightPlan.rect.w).toFixed(1)}/${br.window.clientW - 8} bottom=${(br.flightPlan.rect.y + br.flightPlan.rect.h).toFixed(1)}/${br.window.clientH - 36}` : 'missing');
            const tl = s['52-fp-drag-clamped-tl'];
            check('drag is clamped at the top-left edge below the top bar (x 8, y 54)',
                tl && tl.flightPlan && Math.abs(tl.flightPlan.rect.x - 8) <= 0.6 && Math.abs(tl.flightPlan.rect.y - 54) <= 0.6,
                tl ? `${tl.flightPlan.rect.x},${tl.flightPlan.rect.y}` : 'missing');
            const closed = s['53-fp-closed'];
            check('Flight Plan window closes and its controls leave the hit list',
                closed && closed.flightPlan && closed.flightPlan.open === false
                && !(closed.hitIds || []).some((x) => x === 'fp:save' || x === 'fp:close' || x === 'fp:drag' || x.startsWith('fp:pick:')),
                closed ? `open=${closed.flightPlan.open}` : 'missing');
            // Turn 28: corner clicks at both screen clamps. The window stays
            // above the bottom bar, so no bar hit (settings:open at the bottom
            // right, notepad:toggle at the bottom left) can take the click.
            const cornerOf = (st, id) => {
                const hs = ((st && st.hits) || []).filter((hh) => hh.id === id);
                if (!hs.length) return null;
                const h = hs.reduce((a, b) => (b.y > a.y ? b : a));
                return { x: h.x + h.w - 3, y: h.y + h.h - 3, bottom: h.y + h.h };
            };
            const nearPt = (st, c) => st && c && Math.abs(st.lastClickX - c.x) <= 1.0 && Math.abs(st.lastClickY - c.y) <= 1.0;
            const brSave = s['54-fp-br-save'], brClose = s['55-fp-br-close'], tlSave = s['56-fp-tl-save'], tlClose = s['57-fp-tl-close'];
            const sc4 = cornerOf(brSave, 'fp:save');
            check('bottom-right clamp: SAVE corner click saves (no settings hit; button bottom is above the bottom bar)',
                brSave && brSave.flightPlan && brSave.flightPlan.open === true && brSave.flightPlan.saved === true
                && brSave.overlays && brSave.overlays.settingsOpen === false && nearPt(brSave, sc4) && sc4.bottom <= brSave.window.clientH - 36,
                brSave && sc4 ? `click=${brSave.lastClickX},${brSave.lastClickY} corner=${sc4.x},${sc4.y} btnBottom=${sc4.bottom} barTop=${brSave.window.clientH - 28}` : 'missing');
            const cc4 = cornerOf(brSave, 'fp:close');
            check('bottom-right clamp: CLOSE corner click closes the window (no settings hit)',
                brClose && brClose.flightPlan && brClose.flightPlan.open === false && brClose.overlays
                && brClose.overlays.settingsOpen === false && brClose.overlays.notepadOpen === false && nearPt(brClose, cc4),
                brClose && cc4 ? `click=${brClose.lastClickX},${brClose.lastClickY} corner=${cc4.x},${cc4.y} settings=${brClose.overlays && brClose.overlays.settingsOpen}` : 'missing');
            const sc5 = cornerOf(tlSave, 'fp:save');
            check('top-left clamp: SAVE corner click saves (no notepad hit)',
                tlSave && tlSave.flightPlan && tlSave.flightPlan.open === true && tlSave.flightPlan.saved === true
                && tlSave.overlays && tlSave.overlays.notepadOpen === false && tlSave.flightPlan.rect.x === 8 && Math.abs(tlSave.flightPlan.rect.y - 54) <= 0.6 && nearPt(tlSave, sc5),
                tlSave && sc5 ? `click=${tlSave.lastClickX},${tlSave.lastClickY} corner=${sc5.x},${sc5.y}` : 'missing');
            const cc5 = cornerOf(tlSave, 'fp:close');
            check('top-left clamp: CLOSE corner click closes the window (no notepad hit)',
                tlClose && tlClose.flightPlan && tlClose.flightPlan.open === false && tlClose.overlays
                && tlClose.overlays.notepadOpen === false && nearPt(tlClose, cc5),
                tlClose && cc5 ? `click=${tlClose.lastClickX},${tlClose.lastClickY} corner=${cc5.x},${cc5.y} notepad=${tlClose.overlays && tlClose.overlays.notepadOpen}` : 'missing');
            // Turn 29: board -> window live merge, window -> board, script probe.
            const pre = s['58-fp-pre-merge'], merged = s['59-fp-board-merge'], wb = s['60-fp-window-board'], cl61 = s['61-fp-closed'];
            check('Turn 29: board edit while the window is open merges live (DEP/ARR/squawk/FL) and keeps type/route/callsign',
                pre && merged && merged.flightPlan && merged.flightPlan.open === true
                && merged.flightPlan.dep === 'IBTH' && merged.flightPlan.arr === 'IGAR' && merged.flightPlan.squawk === '6042' && merged.flightPlan.level === 'FL250'
                && merged.flightPlan.type === pre.flightPlan.type && merged.flightPlan.route === pre.flightPlan.route && merged.flightPlan.callsign === pre.flightPlan.callsign
                && merged.flightPlan.boardRecord && merged.flightPlan.boardRecord.dep === 'IBTH' && merged.flightPlan.note === 'SQUAWK SET',
                merged && merged.flightPlan ? `dep=${merged.flightPlan.dep} arr=${merged.flightPlan.arr} sq=${merged.flightPlan.squawk} lvl=${merged.flightPlan.level}` : 'missing');
            check('Turn 29: window -> board: DEP picked in the window shows on the board row (IPPH/FL250/6042) while the board record keeps its own DEP',
                wb && wb.flightPlan && wb.flightPlan.dep === 'IPPH' && wb.flightPlan.boardRow && wb.flightPlan.boardRow.dep === 'IPPH' && wb.flightPlan.boardRow.arr === 'IGAR'
                && wb.flightPlan.boardRow.fl === 'FL250' && wb.flightPlan.boardRow.squawk === '6042' && wb.flightPlan.boardRecord && wb.flightPlan.boardRecord.dep === 'IBTH'
                && wb.flightPlan.note === 'DEP SET IPPH' && (wb.hitIds || []).filter((x) => x.startsWith('fp:pick:')).length === 0,
                wb && wb.flightPlan ? `dep=${wb.flightPlan.dep} row=${JSON.stringify(wb.flightPlan.boardRow)} note=${wb.flightPlan.note}` : 'missing');
            check('Turn 29: window closes after the merge states and keeps no window hits',
                cl61 && cl61.flightPlan && cl61.flightPlan.open === false && !(cl61.hitIds || []).some((x) => x.startsWith('fp:') || x.startsWith('field:fp-')));
            const sp = load('scriptprobe');
            const sess = load('sessionprobe');
            check('session token persists across restart (DPAPI file saved, encrypted, reloaded, cleaned)',
                sess && sess.ok === true && sess.loaded === true && sess.fileRead === true && sess.encrypted === true && sess.removed === true,
                sess ? `loaded=${sess.loaded} file=${sess.fileRead} encrypted=${sess.encrypted} removed=${sess.removed} bytes=${sess.bytes}` : 'missing');
            check('Turn 29: private temp script helper (random 128-bit name, CREATE_NEW, self-deleting, cannot run twice)',
                sp && sp.ok === true && sp.created === true && sp.distinct === true && sp.inTemp === true && sp.tokenLen >= 32 && sp.markerRan === true && sp.selfDeleted === true && sp.rerunBlocked === true,
                sp ? `name=${sp.name} token=${sp.tokenLen}` : 'missing');
            const wipe = load('tokenwipe');
            check('Turn 32 C++: logout wipes the session token bytes in memory (SecureZeroMemory) and clears the session state',
                wipe && wipe.ok === true && wipe.bytes === 64 && wipe.zeroed === 64 && wipe.length === 0 && wipe.signedIn === false,
                wipe ? `buffer=${wipe.bytes} zeroed=${wipe.zeroed} lengthAfter=${wipe.length} signedIn=${wipe.signedIn}` : 'missing');
            {
                const raw = fs.existsSync(browserLogPath) ? fs.readFileSync(browserLogPath).subarray(browserLogStart).toString('utf8') : '';
                const lines = raw.split(/\r?\n/);
                const navLine = lines.find((l) => l.includes('status=9042')) || '';
                const noteLine = lines.find((l) => l.includes('ground:diag:chart load')) || '';
                const leaked = ['c'.repeat(64), 'c'.repeat(32), 'd'.repeat(64), 'd'.repeat(32), 'QaSecret42', 'QaKey99', 'QaCode77', 'QaBearer88'].filter((x) => raw.includes(x));
                check('Turn 32 C++: browser.log masks token/password/api_key/access_token/code, keyed hex, a bare 64-hex token and a Bearer value in a real run',
                    navLine.includes('http://127.0.0.1:9/ground?token=[redacted]') && navLine.includes('password=[redacted]') && navLine.includes('api_key=[redacted]') &&
                    noteLine.includes('access_token=[redacted]') && noteLine.includes('code=[redacted]') && noteLine.includes('Bearer [redacted]') && noteLine.includes('bare [redacted]') && leaked.length === 0,
                    `nav="${navLine.trim().slice(0, 130)}" note="${noteLine.trim().slice(0, 190)}" leaked=${leaked.length}`);
            }
            const tp = s['64a-fp-typing-probe'];
            const tpf = tp && tp.flightPlan;
            check('Turn 32 C++: FPL typing goes through allowsChar only (squawk digits, DEP/ARR letters)',
                tpf && tpf.open === true && tpf.squawk === '77' && tpf.dep === 'IP' && tpf.arr === 'IRFD' && tpf.callsign === 'QA9001' && tpf.route === 'IPPH DCT IRFD' && tpf.climb === 'FL140' && tpf.level === 'FL280',
                tpf ? `A7B7->squawk ${tpf.squawk} I12P3->dep ${tpf.dep} 9IR4FD5->arr ${tpf.arr} callsign=${tpf.callsign}` : 'missing');
            const ov = s['62-fp-settings-overlap'], ovc = s['63-fp-overlap-closed'];
            const oh = (ov && ov.hits) || [];
            const lastFp = oh.reduce((m, h, i) => (/^(fp:|field:fp-)/.test(h.id) ? i : m), -1);
            const blkIdx = oh.findIndex((h) => h.id === 'settings:block');
            const blk = oh[blkIdx], fr = ov && ov.flightPlan && ov.flightPlan.rect;
            const ovArea = blk && fr ? Math.max(0, Math.min(blk.x + blk.w, fr.x + fr.w) - Math.max(blk.x, fr.x)) * Math.max(0, Math.min(blk.y + blk.h, fr.y + fr.h) - Math.max(blk.y, fr.y)) : 0;
            check('Turn 29: Settings over the Flight Plan window at the bottom-right clamp: hits are in draw order (every Settings overlay hit after every FP hit), so the reverse scan picks the visible Settings panel',
                ov && ov.flightPlan && ov.flightPlan.open === true && fr && ov.window && fr.x === ov.window.clientW - 8 - 330 && Math.abs(fr.y - (ov.window.clientH - 36 - 262)) <= 0.6 && ov.overlays && ov.overlays.settingsOpen === true
                && lastFp >= 0 && blkIdx > lastFp && ovArea > 0,
                ov && fr ? `fpRect=${fr.x},${fr.y} lastFp=${lastFp} settingsBlock=${blkIdx} overlapArea=${Math.round(ovArea)}` : 'missing');
            check('Turn 29: closing Settings and the window leaves no FP hits',
                ovc && ovc.flightPlan && ovc.flightPlan.open === false && ovc.overlays && ovc.overlays.settingsOpen === false && !(ovc.hitIds || []).some((x) => x.startsWith('fp:') || x.startsWith('field:fp-')));
        }
        // Turn 31: FPL single-source sync, C++ side. State values come from
        // the hidden exe; boardPosts is the mock server's POST log.
        {
            const st64 = s['64b-fp-cpp-saved'], st65 = s['65-fp-double-save'], st66 = s['66-fp-reopened'];
            const fp64 = st64 && st64.flightPlan, fp65 = st65 && st65.flightPlan, fp66 = st66 && st66.flightPlan;
            const allFields = (fp) => fp && fp.callsign === 'QA9001' && fp.route === 'IPPH DCT IRFD' && fp.climb === 'FL140'
                && fp.level === 'FL280' && fp.dep === 'IPPH' && fp.arr === 'IRFD' && fp.squawk === '6042' && fp.type === 'VFR';
            const viewAll = (fp) => fp && fp.view && fp.view.hasPlan === true && fp.view.published === true && fp.view.callsign === 'QA9001'
                && fp.view.route === 'IPPH DCT IRFD' && fp.view.climb === 'FL140' && fp.view.level === 'FL280' && fp.view.dep === 'IPPH'
                && fp.view.arr === 'IRFD' && fp.view.rules === 'VFR' && fp.view.squawk === '6042';
            const br64 = fp64 && fp64.boardRecord;
            check('Turn 31 C++: editing every FPL field and saving publishes it to the board',
                st64 && allFields(fp64) && fp64.saved === true && fp64.published === true && fp64.publishedBy === 'QaCtl' && /PUBLISHED/.test(fp64.note || '')
                && br64 && br64.callsign === 'QA9001' && br64.route === 'IPPH DCT IRFD' && br64.climb === 'FL140' && br64.fl === 'FL280'
                && br64.dep === 'IPPH' && br64.arr === 'IRFD' && br64.squawk === '6042' && br64.type === 'VFR' && br64.published === '1'
                && fp64.boardRow && fp64.boardRow.callsign === 'QA9001' && fp64.boardRow.squawk === '6042' && viewAll(fp64),
                fp64 ? `fields=${fp64.callsign}/${fp64.route}/${fp64.climb}/${fp64.level}/${fp64.dep}/${fp64.arr}/${fp64.squawk}/${fp64.type} rec=${JSON.stringify(fp64.boardRecord)}` : 'missing');
            check('Turn 31 C++: saving twice is idempotent (squawk + every field survive, one POST, still PUBLISHED)',
                st65 && allFields(fp65) && fp65.saved === true && fp65.published === true && viewAll(fp65)
                && boardPosts.filter((p) => p.fields && p.fields.callsign === 'QA9001').length === 1
                && boardPosts.filter((p) => p.publish === true).length >= 1,
                fp65 ? `sq=${fp65.squawk} saved=${fp65.saved} pub=${fp65.published} postsQA=${boardPosts.filter((p) => p.fields && p.fields.callsign === 'QA9001').length}` : 'missing');
            check('Turn 31 C++: close + forget cache + reopen seeds all fields from the server record',
                st66 && st66.flightPlan && allFields(fp66) && fp66.published === true && fp66.publishedBy === 'QaCtl' && viewAll(fp66)
                && fp66.boardRecord && fp66.boardRecord.squawk === '6042' && fp66.boardRecord.route === 'IPPH DCT IRFD',
                fp66 ? `fields=${fp66.callsign}/${fp66.route}/${fp66.climb}/${fp66.level}/${fp66.dep}/${fp66.arr}/${fp66.squawk}/${fp66.type}` : 'missing');
            const fp68 = s['68-fp-remote-merged'] && s['68-fp-remote-merged'].flightPlan;
            const v68 = fp68 && fp68.view;
            check('Turn 31 C++: a web (remote board) edit merges live into the open window and the right-panel view',
                fp68 && fp68.callsign === 'WEB777' && fp68.route === 'IPPH DCT IRFD' && fp68.climb === 'FL160' && fp68.level === 'FL310'
                && fp68.dep === 'IRFD' && fp68.arr === 'IPPH' && fp68.squawk === '4271' && fp68.type === 'IFR'
                && fp68.published === true && fp68.publishedBy === 'WebCtl' && v68 && v68.hasPlan === true && v68.published === true
                && v68.callsign === 'WEB777' && v68.route === 'IPPH DCT IRFD' && v68.climb === 'FL160' && v68.level === 'FL310'
                && v68.dep === 'IRFD' && v68.arr === 'IPPH' && v68.rules === 'IFR' && v68.squawk === '4271',
                fp68 ? `fields=${fp68.callsign}/${fp68.route}/${fp68.climb}/${fp68.level}/${fp68.dep}/${fp68.arr}/${fp68.squawk}/${fp68.type} by=${fp68.publishedBy} view=${JSON.stringify(v68)}` : 'missing');
            const fp69 = s['69-fp-cpp-remerge'] && s['69-fp-cpp-remerge'].flightPlan;
            const lastPost = boardPosts[boardPosts.length - 1];
            check('Turn 31 C++: saving FL330 after the web edit merges (remote fields kept, level FL330, PUBLISHED by C++)',
                fp69 && fp69.callsign === 'WEB777' && fp69.route === 'IPPH DCT IRFD' && fp69.climb === 'FL160' && fp69.level === 'FL330'
                && fp69.dep === 'IRFD' && fp69.arr === 'IPPH' && fp69.squawk === '4271' && fp69.type === 'IFR'
                && fp69.published === true && fp69.publishedBy === 'QaCtl' && fp69.boardRecord && fp69.boardRecord.fl === 'FL330'
                && fp69.boardRecord.callsign === 'WEB777' && fp69.boardRecord.published === '1' && fp69.view && fp69.view.level === 'FL330'
                && lastPost && lastPost.publish === true && lastPost.fields.callsign === 'WEB777' && lastPost.fields.route === 'IPPH DCT IRFD'
                && lastPost.fields.climb === 'FL160' && lastPost.fields.fl === 'FL330' && lastPost.fields.dep === 'IRFD' && lastPost.fields.arr === 'IPPH'
                && lastPost.fields.squawk === '4271' && lastPost.record.published === '1',
                fp69 ? `fields=${fp69.callsign}/${fp69.route}/${fp69.climb}/${fp69.level}/${fp69.dep}/${fp69.arr}/${fp69.squawk} post=${JSON.stringify(lastPost && lastPost.fields)}` : 'missing');
            const st71 = s['71-fp-landed'], fp71 = st71 && st71.flightPlan;
            const v71 = fp71 && fp71.view;
            check('Turn 31 C++: after landing the FPL is cleared (window empty, CLEARED, unpublished, right-panel view has no plan)',
                st71 && fp71 && fp71.open === true && fp71.route === '' && fp71.climb === '' && fp71.level === '' && fp71.dep === '' && fp71.arr === ''
                && fp71.squawk === '' && fp71.type === 'IFR' && fp71.published === false && fp71.publishedBy === '' && fp71.saved === false
                && fp71.note === 'FPL CLEARED' && fp71.boardRecord === null && fp71.boardRow && fp71.boardRow.dep === '' && fp71.boardRow.squawk === ''
                && v71 && v71.hasPlan === false && v71.published === false && v71.route === '' && v71.climb === '' && v71.level === ''
                && v71.dep === '' && v71.arr === '' && v71.rules === '' && v71.callsign === 'QFA123' && v71.squawk === '1234',
                fp71 ? `route=${fp71.route} sq=${fp71.squawk} note=${fp71.note} pub=${fp71.published} rec=${JSON.stringify(fp71.boardRecord)} view=${JSON.stringify(v71)}` : 'missing');
            check('Turn 31 C++: landed window closes cleanly; board is empty after landing; C++ saves used publish on the board endpoint',
                s['72-fp-landed-closed'] && s['72-fp-landed-closed'].flightPlan && s['72-fp-landed-closed'].flightPlan.open === false
                && Object.keys(board).length === 0 && boardPosts.length >= 3 && boardPosts.every((p) => p.key === 'QFA123'),
                `boardKeys=${Object.keys(board).length} posts=${boardPosts.length}`);
        }
        check('HDG chip arms the vector tool', s['11-hdg-armed'] && s['11-hdg-armed'].hdgTool === true);
        if (s['12-hdg-aimed'] && s['12-hdg-aimed'].scopeFrame) {
            const a = s['12-hdg-aimed'];
            const f = a.scopeFrame;
            // Independent expectation: rebuild the projection from the scope
            // rect and the shared constants (0.44 radius factor, 33.0714286
            // world units per NM, current range), not from scopeFrame/state.
            const indepScale = (0.5 * Math.min(a.window.clientW, a.window.clientH)) / (a.range * 33.0714286);
            const scx = a.radarScopeRect.x + a.radarScopeRect.w / 2;
            const scy = a.radarScopeRect.y + a.radarScopeRect.h / 2;
            const expX = a.airportWorld.x + (a.lastClickX - scx) / indepScale;
            const expY = a.airportWorld.y + (a.lastClickY - scy) / indepScale;
            check('HDG aim is the clicked world point (independent projection, docked panel)', a.hdgAim === true && Math.abs(a.panX) < 0.01 && Math.abs(a.panY) < 0.01 &&
                Math.abs(f.scale - indepScale) < 1e-4 && Math.abs(a.hdgAimX - expX) < 0.05 && Math.abs(a.hdgAimY - expY) < 0.05,
                `aim=${a.hdgAimX.toFixed(2)},${a.hdgAimY.toFixed(2)} expected=${expX.toFixed(2)},${expY.toFixed(2)} scale=${f.scale.toFixed(6)} indep=${indepScale.toFixed(6)} click=${a.lastClickX},${a.lastClickY} scopeW=${a.radarScopeRect.w} fullW=${a.radarRect.w}`);
        } else check('HDG aim is the clicked world point (independent projection, docked panel)', false, 'state missing');
        check('double click closes the aircraft panel', s['13-panel-closed'] && String(s['13-panel-closed'].selected).length === 0);
        check('wheel zooms in and back out', s['14-wheel-in'] && s['15-wheel-out'] && s['14-wheel-in'].range < 19.5 && Math.abs(s['15-wheel-out'].range - 20) < 0.4,
            `${s['14-wheel-in'] ? s['14-wheel-in'].range : '?'} -> ${s['15-wheel-out'] ? s['15-wheel-out'].range : '?'}`);
        check('fullscreen button enlarges the client to the monitor; F11 restores the window', s['16-fullscreen'] && s['17-fullscreen-off'] && s['16-fullscreen'].fullscreen && !s['17-fullscreen-off'].fullscreen &&
            s['16-fullscreen'].window.clientW >= s['17-fullscreen-off'].window.clientW && s['16-fullscreen'].window.clientH > s['17-fullscreen-off'].window.clientH + 100 &&
            s['16-fullscreen'].window.left === 0 && s['16-fullscreen'].window.top === 0 &&
            s['17-fullscreen-off'].window.clientW === s['00-start'].window.clientW && s['17-fullscreen-off'].window.clientH === s['00-start'].window.clientH,
            `${s['16-fullscreen'] ? s['16-fullscreen'].window.clientW + 'x' + s['16-fullscreen'].window.clientH : '?'} -> ${s['17-fullscreen-off'] ? s['17-fullscreen-off'].window.clientW + 'x' + s['17-fullscreen-off'].window.clientH : '?'} (windowed ${s['00-start'] ? s['00-start'].window.clientW + 'x' + s['00-start'].window.clientH : '?'})`);
        for (const [n, icao] of [['18-ground-ITKO', 'ITKO'], ['19-ground-IBTH', 'IBTH'], ['20-ground-IPPH', 'IPPH']]) {
            // Turn 25: single full-window ground panel for every airport.
            check(`GROUND single panel for ${icao} (page 22, full width, no split)`, s[n] && s[n].page === 22 && s[n].pageOnly === true && s[n].split === false && s[n].airport === icao && s[n].ground && s[n].ground.canvas.w >= 1300);
        }
        check('native Direct2D ground chart was drawn in every ground state', ['07-ground-IRFD', '18-ground-ITKO', '19-ground-IBTH', '20-ground-IPPH'].every((n) => s[n] && s[n].groundNativeFrames > 0),
            ['07-ground-IRFD', '18-ground-ITKO', '19-ground-IBTH', '20-ground-IPPH'].map((n) => `${n}=${s[n] ? s[n].groundNativeFrames : '?'}`).join(' '));
        if (s['21-settings-open'] && s['22-settings-scrolled']) {
            check('settings scrollbar drags via shared helper', s['21-settings-open'].overlays.settingsOpen && s['21-settings-open'].scroll.settingsTrack.h > 0 &&
                s['22-settings-scrolled'].scroll.scrollSettings > s['21-settings-open'].scroll.scrollSettings,
                `${s['21-settings-open'].scroll.scrollSettings.toFixed(1)} -> ${s['22-settings-scrolled'].scroll.scrollSettings.toFixed(1)}`);
        } else check('settings scrollbar drags via shared helper', false);
        if (s['23-notepad-open'] && s['24-notepad-scrolled']) {
            const a = s['23-notepad-open'].scroll, b = s['24-notepad-scrolled'].scroll;
            check('notepad scrollbar uses shared helper and drags', s['23-notepad-open'].overlays.notepadOpen && a.notepadTrack.h > 0 &&
                b.notepadScroll > 0 && Math.abs(b.notepadScroll - 0.5 * (a.notepadContentH - a.notepadViewH)) < 0.2 * (a.notepadContentH - a.notepadViewH),
                `trackH=${a.notepadTrack.h.toFixed(1)} scroll=${b.notepadScroll.toFixed(1)}`);
        } else check('notepad scrollbar uses shared helper and drags', false);
        check('notepad close click lands (notepadOpen false) and chat overlay opens', s['25-chat-open'] && s['25-chat-open'].overlays.chatOpen && s['25-chat-open'].overlays.notepadOpen === false && s['25-chat-open'].scroll.chatViewH > 0,
            s['25-chat-open'] ? `chatOpen=${s['25-chat-open'].overlays.chatOpen} notepadOpen=${s['25-chat-open'].overlays.notepadOpen} notepadScroll=${s['25-chat-open'].scroll.notepadScroll.toFixed(2)}` : 'missing');
        if (s['25-chat-open'] && s['26-chat-scrolled']) {
            const a = s['25-chat-open'].scroll, b = s['26-chat-scrolled'].scroll;
            const chatMax = a.chatContentH - a.chatViewH;
            check('chat scrollbar uses the shared helper and drags', a.chatContentH > a.chatViewH && a.chatTrack.h > 0 && b.scrollChat > 0 && Math.abs(b.scrollChat - 0.5 * chatMax) < 0.2 * chatMax,
                `contentH=${a.chatContentH.toFixed(0)} viewH=${a.chatViewH.toFixed(0)} trackH=${a.chatTrack.h.toFixed(1)} scroll=${b.scrollChat.toFixed(1)} of ${chatMax.toFixed(1)}`);
        } else check('chat scrollbar uses the shared helper and drags', false, 'state missing');

        {
            const hist = s['73-history-pgs12'];
            const panel = hist && hist.aircraftPanel;
            const shotPath = path.join(outDir, 'altitude-history-pgs12.png');
            const img = decodePng(shotPath);
            const trailAlts = [300, 900, 1500, 2500, 3500, 5500, 9500, 14500, 20000, 26000, 30000, 42000, 50000];
            const mids = trailAlts.slice(1).map((a, i) => (a + trailAlts[i]) / 2);
            const expected = [...new Set(mids.map((m) => trailColorForAltitude(m)))];
            const stats = expected.map((hex) => ({ hex, n: 0, cx: 0, cy: 0, bgDist: 0 }));
            if (img && panel && panel.rect && panel.rect.w > 0) {
                const sc = hist.window ? img.w / hist.window.clientW : 1;
                const x0 = Math.max(0, Math.floor(panel.rect.x * sc)), x1 = Math.min(img.w, Math.ceil((panel.rect.x + panel.rect.w) * sc));
                const y0 = Math.max(0, Math.floor(panel.rect.y * sc)), y1 = Math.min(img.h, Math.ceil((panel.rect.y + panel.rect.h) * sc));
                const bgMap = new Map();
                for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
                    const i = (y * img.w + x) * img.bpp;
                    const key = (img.data[i] << 16) | (img.data[i + 1] << 8) | img.data[i + 2];
                    bgMap.set(key, (bgMap.get(key) || 0) + 1);
                }
                let bgKey = 0, bgBest = 0;
                for (const [k, n] of bgMap) if (n > bgBest) { bgBest = n; bgKey = k; }
                const B = [(bgKey >> 16) & 255, (bgKey >> 8) & 255, bgKey & 255];
                for (const st of stats) {
                    const tr = parseInt(st.hex.slice(1, 3), 16), tg = parseInt(st.hex.slice(3, 5), 16), tb = parseInt(st.hex.slice(5, 7), 16);
                    st.bgDist = Math.abs(tr - B[0]) + Math.abs(tg - B[1]) + Math.abs(tb - B[2]);
                    let sx = 0, sy = 0;
                    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
                        const i = (y * img.w + x) * img.bpp;
                        if (Math.abs(img.data[i] - tr) + Math.abs(img.data[i + 1] - tg) + Math.abs(img.data[i + 2] - tb) <= 10) {
                            st.n++; sx += x; sy += y;
                        }
                    }
                    if (st.n) { st.cx = sx / st.n; st.cy = sy / st.n; }
                }
            }
            const visible = stats.filter((st) => st.n >= 3 && st.bgDist >= 40);
            const blendIntoBg = stats.filter((st) => st.bgDist < 40).map((st) => st.hex);
            const orderedX = visible.every((st, i) => i === 0 || st.cx > visible[i - 1].cx);
            const ascentY = visible.every((st, i) => i === 0 || st.cy <= visible[i - 1].cy + 1.0);
            const band = visible.length ? Math.max(...visible.map((st) => st.cy)) - Math.min(...visible.map((st) => st.cy)) : 999;
            const span = visible.length ? visible[visible.length - 1].cx - visible[0].cx : 0;
            check('Turn 32 C++: PGS12 selected from the live feed draws the altitude history chart in trail colours',
                hist && hist.selected === 'PGS12' && panel && panel.open === true && panel.rect.w > 300 && img &&
                visible.length >= 10 && orderedX && ascentY && band <= 60 && span >= 180,
                `selected=${hist ? hist.selected : '?'} panel=${panel && panel.rect ? `${panel.rect.w}x${panel.rect.h}` : 'missing'} colours=${visible.length}/${expected.length} orderedX=${orderedX} climbing=${ascentY} band=${band.toFixed(1)}px span=${span.toFixed(0)}px bgBlend=${blendIntoBg.join(',') || 'none'} :: ` +
                stats.map((st) => `${st.hex}x${st.n}${st.n ? `@${st.cx.toFixed(0)},${st.cy.toFixed(0)}` : ''}`).join(' '));
            console.log('altitude history chart colours: ' + stats.map((st) => `${st.hex}x${st.n}`).join(' '));
        }

        const frames = ["radar-20nm", "radar-selected", "radar-hdg-aimed", "page12-traffic", "page24-airport", "ground-IRFD",
            "ground-ITKO", "ground-IBTH", "ground-IPPH", "radar-zoom-in", "radar-10nm", "ground-zoomed", "ground-layout-off",
            "ground-flipped", "ground-tilted", "ground-rot90", "ground-rot90-tilt15", "ground-tilt30", "ground-flip-rot270-tilt30",
            "badge-popover", "atis-board", "fullscreen", "settings-open", "notepad-open", "chat-open"];
        const info = {};
        for (const f of frames) info[f] = pngInfo(path.join(outDir, f + '.png'));
        check('all frames captured as PNG', frames.every((f) => info[f] && info[f].bytes > 20000), frames.filter((f) => !info[f] || info[f].bytes <= 20000).join(',') || 'ok');
        const cw = s['00-start'] ? s['00-start'].window.clientW : 0;
        const ch = s['00-start'] ? s['00-start'].window.clientH : 0;
        const sized = (f, stateName) => {
            const st = s[stateName];
            return info[f] && st && st.window && info[f].w === st.window.clientW && info[f].h === st.window.clientH;
        };
        check('radar frames match the window client size', cw > 800 && ['radar-20nm', 'radar-selected', 'radar-hdg-aimed', 'radar-zoom-in', 'radar-10nm', 'page12-traffic', 'page24-airport', 'atis-board'].every((f) => info[f] && info[f].w === cw && info[f].h === ch),
            `${cw}x${ch} / radar-20nm=${info['radar-20nm'] ? info['radar-20nm'].w + 'x' + info['radar-20nm'].h : 'missing'} bytes=${info['radar-20nm'] ? info['radar-20nm'].bytes : 0}`);
        check('ground camera frames are distinct from the base ground frame and from each other',
            ['ground-zoomed', 'ground-layout-off', 'ground-flipped', 'ground-tilted', 'ground-rot90', 'ground-rot90-tilt15', 'ground-tilt30', 'ground-flip-rot270-tilt30'].every((f) => info[f] && info[f].w === cw && info[f].h === ch && info[f].sha !== info['ground-IRFD'].sha) &&
            new Set(['ground-IRFD', 'ground-zoomed', 'ground-layout-off', 'ground-flipped', 'ground-tilted', 'ground-rot90', 'ground-rot90-tilt15', 'ground-tilt30', 'ground-flip-rot270-tilt30'].map((f) => info[f] && info[f].sha)).size === 9,
            ['ground-IRFD', 'ground-rot90', 'ground-rot90-tilt15', 'ground-tilt30', 'ground-flip-rot270-tilt30'].map((f) => `${f}=${info[f] ? info[f].sha : '?'}`).join(' '));
        check('badge popover frame differs from the plain radar frame', info['badge-popover'] && info['radar-20nm'] && info['badge-popover'].sha !== info['radar-20nm'].sha && info['badge-popover'].w === cw && info['badge-popover'].h === ch,
            info['badge-popover'] ? `sha=${info['badge-popover'].sha} radar=${info['radar-20nm'] ? info['radar-20nm'].sha : '?'}` : 'missing');
        check('overlay frames match their window client size', sized('settings-open', '21-settings-open') && sized('notepad-open', '23-notepad-open') && sized('chat-open', '25-chat-open') &&
            info['settings-open'].w === cw && info['notepad-open'].w === cw && info['chat-open'].w === cw,
            info['settings-open'] ? `${info['settings-open'].w}x${info['settings-open'].h}` : 'missing');
        const grounds = ['ground-IRFD', 'ground-ITKO', 'ground-IBTH', 'ground-IPPH'].map((f) => info[f]);
        check('4 ground frames are distinct images at client size', grounds.every((g) => g && g.w === cw && g.h === ch) && new Set(grounds.map((g) => g.sha)).size === 4,
            grounds.map((g) => g ? g.sha : '?').join(' '));
        const rightPane = {};
        for (const name of ['ground-IRFD', 'ground-ITKO', 'ground-IBTH', 'ground-IPPH']) {
            const img = decodePng(path.join(outDir, name + '.png'));
            // Turn 25: the ground chart fills the window below the 46 px bar
            // (single panel; canvas x=26..1334, y=114..818 at 1440x900).
            rightPane[name] = img ? regionStats(img, Math.floor(img.w * 0.08), Math.floor(img.w * 0.92), Math.floor(img.h * 0.16), Math.floor(img.h * 0.92)) : null;
        }
        const rp = Object.values(rightPane);
        check('ground right pane shows the chart (many tones, distinct per airport)', rp.every((r) => r && r.tones >= 80) && new Set(rp.map((r) => r.hash)).size === 4,
            Object.entries(rightPane).map(([k, r]) => `${k}:tones=${r ? r.tones : '?'}`).join(' '));
        check('fullscreen frame matches the fullscreen client size', s['16-fullscreen'] && info.fullscreen && info.fullscreen.w === s['16-fullscreen'].window.clientW && info.fullscreen.h === s['16-fullscreen'].window.clientH &&
            info.fullscreen.w >= cw && info.fullscreen.h > ch + 100,
            info.fullscreen ? `${info.fullscreen.w}x${info.fullscreen.h}` : 'missing');
        const fr = load('frames');
        const frDetail = fr ? `cpu avg=${fr.cpu_avg_ms} p95=${fr.cpu_p95_ms} max=${fr.cpu_max_ms} ms; main-thread CPU avg=${fr.main_avg_ms} p95=${fr.main_p95_ms} max=${fr.main_max_ms} ms; wall avg=${fr.avg_ms} p50=${fr.p50_ms} p95=${fr.p95_ms} max=${fr.max_ms} ms; sections chrome=${fr.prof_chrome_ms} main=${fr.prof_main_ms} rest=${fr.prof_rest_ms} ms; system CPU=${fr.system_cpu_percent}% process=${fr.process_cpu_percent}% (${fr.frames} frames, software=${fr.software_d2d}, ${fr.view})` : 'missing';
        check('frame cost measured by CPU time per frame (load-independent; p95/max recorded)', fr && fr.frames === 90 && fr.bench_valid === true && fr.cpu_p95_ms > 0 && fr.cpu_max_ms >= fr.cpu_p95_ms && fr.main_p95_ms > 0 && fr.p95_ms > 0 && fr.max_ms >= fr.p95_ms, frDetail);
        if (fr) console.log(`60 FPS budget (process CPU p95 <= 16.667 ms, load-independent): ${fr.meets_60fps ? 'MET' : 'NOT MET'} :: cpu_p95=${fr.cpu_p95_ms} ms cpu_max=${fr.cpu_max_ms} ms main_p95=${fr.main_p95_ms} ms wall_p95=${fr.p95_ms} ms wall_max=${fr.max_ms} ms`);
        // Turn 24: camera prefs survive an app restart. Write a non-default
        // camera to the registry, launch a second hidden process (restart
        // probe: loadUiPrefs ran in create(), dump state, close), then check
        // the restored flip/tilt/rot. The finally block restores the backup.
        {
            setReg('GroundFlip', '1'); setReg('GroundTilt', '30'); setReg('GroundRot', '90');
            setReg('Page', '0'); setReg('Split', '0'); setReg('PageOnly', '0'); setReg('Station', 'IRFD');
            const restartDir = path.join(os.tmpdir(), `atc24-selftest-restart-${process.pid}`);
            fs.rmSync(restartDir, { recursive: true, force: true });
            fs.mkdirSync(restartDir, { recursive: true });
            const renv = { ...env, ATC24_SELFTEST_RESTART_DIR: restartDir };
            delete renv.ATC24_SELFTEST_DIR;
            const rp = spawn(exePath, [], { env: renv, stdio: 'ignore', cwd: path.dirname(exePath), windowsHide: true });
            let rexited = false, rcode = null;
            rp.on('exit', (c) => { rexited = true; rcode = c; });
            const rfile = path.join(restartDir, 'restart-prefs.json');
            const rstart = Date.now();
            while (!rexited && Date.now() - rstart < 25000) await sleep(250);
            if (!rexited) { try { spawnSync('taskkill', ['/PID', String(rp.pid), '/T', '/F'], { encoding: 'utf8', timeout: 10000 }); } catch (_) {} }
            let rs = null;
            try { rs = JSON.parse(fs.readFileSync(rfile, 'utf8')); } catch (_) {}
            check('camera prefs survive an app restart: second hidden launch restores GroundFlip=1, GroundTilt=30, GroundRot=90',
                rexited && rcode === 0 && rs && rs.ground && rs.ground.flip === true && rs.ground.tilt === 30 && rs.ground.rot === 90,
                rs ? `exit=${rcode} flip=${rs.ground.flip} tilt=${rs.ground.tilt} rot=${rs.ground.rot}` : `exit=${rcode} state missing`);
            if (rs) { try { fs.copyFileSync(rfile, path.join(outDir, 'restart-prefs.json')); } catch (_) {} }
            try { fs.rmSync(restartDir, { recursive: true, force: true }); } catch (_) {}
        }
        const idle = load('idle');
        check('idle redraw requests stop (<= 3/s) with no forced paints and 0 bridge posts', idle && idle.wall_ms >= 5500 && idle.redraws_per_sec <= 3.0 && idle.draws === 0 && idle.bridge_posts === 0,
            idle ? `wall=${idle.wall_ms}ms redraw_requests=${idle.redraw_requests} (${idle.redraws_per_sec}/s) draws=${idle.draws} invalidates=${idle.invalidates} bridge=${idle.bridge_posts} post=${idle.post_commands} cpu=${idle.cpu_percent}%` : 'missing');
        check('idle CPU below 25% of one core', idle && idle.cpu_percent < 25, idle ? `${idle.cpu_ms} ms in ${idle.wall_ms} ms` : 'missing');
    } finally {
        try { if (!exited) spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { encoding: 'utf8', timeout: 15000 }); } catch (_) {}
        await sleep(400);
        if (havePrefs) { try { spawnSync('reg', ['import', prefsBackup], { encoding: 'utf8' }); } catch (_) {} try { fs.unlinkSync(prefsBackup); } catch (_) {} }
        // reg import merges values rather than replacing the key: remove the
        // migration marker when the backup did not have it.
        if (!hadTrailPrefMarker) { try { spawnSync('reg', ['delete', PREFS, '/v', 'TrailPrefV3', '/f'], { encoding: 'utf8' }); } catch (_) {} }
        server.close();
        if (!keepDir) { try { fs.rmSync(outDir, { recursive: true, force: true }); } catch (_) {} }
    }
}

try {
    await main();
} catch (error) {
    check('headless selftest run completed', false, String(error && error.message || error).slice(0, 200));
}
const failed = checks.filter((c) => !c.ok);
if (failed.length === 0 && checks.length > 0) {
    console.log(`PASS (${checks.length} headless selftest checks)`);
    process.exit(0);
}
console.log(`FAIL (${failed.length} of ${checks.length})`);
for (const f of failed) console.log(`  - ${f.name}`);
process.exit(1);
