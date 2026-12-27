import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const argValue = (name, fallback) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] ? path.resolve(args[i + 1]) : fallback;
};
const outDir = argValue('--out-dir', path.join(root, 'docs', 'v101-shots'));
const exeDir = argValue('--exe-dir', path.join(outDir, 'exe-native'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function loadState(name) {
    const file = path.join(exeDir, `${name}.json`);
    if (!fs.existsSync(file)) return null;
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
}

const exeStates = {};
for (const name of ['07-ground-IRFD', '29-ground-zoomed', '30-ground-fit', '74-split', '75-v101-whatif', '76-v101-taxi', '77-v101-taxi-point', '78-v101-training']) {
    exeStates[name] = loadState(name);
}
if (!exeStates['07-ground-IRFD'] || !exeStates['29-ground-zoomed']) {
    console.error(`missing EXE selftest states in ${exeDir} (run the hidden selftest with ATC24_SELFTEST_OUT first)`);
    process.exit(2);
}

function findBrowser() {
    const cands = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].filter(Boolean);
    for (const c of cands) if (fs.existsSync(c)) return c;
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

const taxiHarness = (airport, callsign, points) => `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="/public/style-v101.css">
<style>html,body{margin:0;width:100%;height:100%;background:#070d18;overflow:hidden;font-family:"Segoe UI",sans-serif}
#v101-overlay{display:flex!important;align-items:flex-start!important;background:#070d18!important;padding-top:16px}
#v101-overlay .v101-modal{height:auto!important;max-height:880px!important}
#v101-overlay .v101-body{overflow:hidden!important}</style></head><body>
<div id="v101-overlay"><div class="v101-modal"><div class="v101-head"><h2>ATC24 RADAR · V10.1 TOOLS</h2></div><div class="v101-body" id="mount"></div></div></div>
<script type="module">
import { renderTaxi } from '/src/v101/panel/taxi.js';
const layouts = await (await fetch('/public/assets/maps/airport-layouts.json')).json();
const state = { taxi: { callsign: '${callsign}', airport: '${airport}', points: ${JSON.stringify(points)} }, taxiLocked: true, shareUrl: '' };
const api = { state, rows: () => [], selectedRow: () => null, selectedCallsign: () => '${callsign}', station: () => '${airport}', layouts: () => ({ status: 'ready', data: layouts }), ensureLayouts: () => {} };
document.getElementById('mount').innerHTML = renderTaxi(api);
window.__taxiReady = true;
</script></body></html>`;

const MIME = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
const server = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    const p = decodeURIComponent(u.pathname);
    if (p === '/visual-taxi-IRFD.html') {
        res.writeHead(200, { 'content-type': MIME['.html'] });
        res.end(taxiHarness('IRFD', 'QFA123', [{ x: 48, y: 52 }, { x: 54, y: 62 }, { x: 41, y: 71 }]));
        return;
    }
    if (p === '/visual-taxi-IGCG.html') {
        res.writeHead(200, { 'content-type': MIME['.html'] });
        res.end(taxiHarness('IGCG', 'QFA123', []));
        return;
    }
    const rel = p.replace(/^\/+/, '');
    if (!/^(src|public)\//.test(rel) || rel.includes('..')) { res.writeHead(404); res.end('not found'); return; }
    const file = path.join(root, rel);
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('missing'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
});

const browserPath = findBrowser();
if (!browserPath) { console.error('FAIL no Chromium/Chrome/Edge found for the visual evidence run'); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;
const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-v101-visual-'));
const dbgPort = 9800 + Math.floor(Math.random() * 300);
const browser = spawn(browserPath, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--mute-audio', '--force-device-scale-factor=1',
    `--remote-debugging-port=${dbgPort}`, `--user-data-dir=${tmpProfile}`, '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });

let ws = null;
let nextId = 1;
const pending = new Map();
function send(method, params = {}) {
    return new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
    });
}
async function evaluate(expression) {
    const out = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.text || 'evaluation failed');
    return out.result ? out.result.value : undefined;
}
async function waitFor(expression, timeoutMs = 12000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        try { if (await evaluate(expression)) return true; } catch (_) {}
        await sleep(150);
    }
    return false;
}
async function navigate(url) {
    await send('Page.navigate', { url });
    await sleep(250);
    await waitFor("document.readyState === 'complete'", 12000);
}
async function screenshot(file) {
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
    return fs.statSync(file).size;
}

const measureGround = `(() => {
    const svg = document.getElementById('chart');
    const stage = document.getElementById('stage');
    const vb = svg && svg.viewBox && svg.viewBox.baseVal ? svg.viewBox.baseVal : { x: 0, y: 0, width: 1, height: 1 };
    const sr = stage ? stage.getBoundingClientRect() : { x: 0, y: 0, width: 1, height: 1 };
    const labels = Array.from(document.querySelectorAll('#ground-layout-layer .ground-label'))
        .filter((g) => !g.classList.contains('is-hidden'))
        .map((g) => {
            const r = g.getBoundingClientRect();
            const cls = g.getAttribute('class') || '';
            const m = cls.match(/ground-label-([a-z]+)/);
            return { text: String(g.textContent || '').trim(), kind: m ? m[1] : '', x: r.x, y: r.y, w: r.width, h: r.height };
        })
        .filter((l) => l.text && l.w > 0 && l.h > 0);
    return { viewBox: { x: vb.x, y: vb.y, w: vb.width, h: vb.height }, canvas: { x: sr.x, y: sr.y, w: sr.width, h: sr.height }, labels };
})()`;

function holder(data) {
    const canvas = data.canvas;
    const vb = data.viewBox;
    const fit = Math.min(canvas.w / Math.max(0.001, vb.w), canvas.h / Math.max(0.001, vb.h));
    return { canvas, vb, fit, cx: canvas.x + canvas.w / 2, cy: canvas.y + canvas.h / 2, vcx: vb.x + vb.w / 2, vcy: vb.y + vb.h / 2 };
}
function worldPos(holderInfo, label) {
    const sx = label.x + label.w / 2;
    const sy = label.y + label.h / 2;
    return {
        x: (sx - holderInfo.cx) / holderInfo.fit + holderInfo.vcx,
        y: (sy - holderInfo.cy) / holderInfo.fit + holderInfo.vcy,
    };
}
function compareLabels(exeLabels, exeCanvas, exeView, webLabels, webCanvas, webView) {
    const eh = holder({ canvas: exeCanvas, viewBox: exeView });
    const wh = holder({ canvas: webCanvas, viewBox: webView });
    const rows = [];
    const used = new Set();
    for (const label of exeLabels || []) {
        const ep = worldPos(eh, label);
        let best = -1;
        let bestDist = 1e9;
        for (let i = 0; i < (webLabels || []).length; i += 1) {
            if (used.has(i)) continue;
            const w = webLabels[i];
            if (String(w.text).toUpperCase() !== String(label.text).toUpperCase()) continue;
            if (label.kind && w.kind && label.kind !== w.kind) continue;
            const wp = worldPos(wh, w);
            const d = Math.hypot(wp.x - ep.x, wp.y - ep.y);
            if (d < bestDist) { bestDist = d; best = i; }
        }
        if (best < 0 || bestDist > 10) continue;
        used.add(best);
        const w = webLabels[best];
        const wp = worldPos(wh, w);
        rows.push({
            text: label.text,
            kind: label.kind || w.kind,
            dx: Number(((wp.x - ep.x) * wh.fit).toFixed(2)),
            dy: Number(((wp.y - ep.y) * wh.fit).toFixed(2)),
            dist: Number((bestDist * wh.fit).toFixed(2)),
        });
    }
    const median = (list) => {
        if (!list.length) return null;
        const sorted = list.slice().sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    };
    const absDx = rows.map((r) => Math.abs(r.dx));
    const absDy = rows.map((r) => Math.abs(r.dy));
    return {
        exeLabelCount: (exeLabels || []).length,
        webLabelCount: (webLabels || []).length,
        matched: rows.length,
        coverage: exeLabels && exeLabels.length ? Number((rows.length / exeLabels.length).toFixed(3)) : 0,
        webFit: Number(wh.fit.toFixed(3)),
        exeFit: Number(eh.fit.toFixed(3)),
        medianAbsDx: median(absDx) === null ? null : Number(median(absDx).toFixed(2)),
        medianAbsDy: median(absDy) === null ? null : Number(median(absDy).toFixed(2)),
        maxAbsDx: absDx.length ? Number(Math.max(...absDx).toFixed(2)) : null,
        maxAbsDy: absDy.length ? Number(Math.max(...absDy).toFixed(2)) : null,
        samples: rows.slice(0, 12),
    };
}

const evidence = { generatedAt: new Date().toISOString(), window: '1440x900', exeDir: path.relative(root, exeDir).replace(/\\/g, '/'), checks: [], screenshots: [] };
const check = (name, ok, detail) => {
    evidence.checks.push({ name, ok: Boolean(ok), detail: String(detail || '') });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' :: ' + detail : ''}`);
};

try {
    let target = null;
    for (let i = 0; i < 70 && !target; i += 1) {
        await sleep(150);
        try {
            const list = await (await fetch(`http://127.0.0.1:${dbgPort}/json/list`)).json();
            target = list.find((t) => t.type === 'page');
        } catch (_) {}
    }
    if (!target) throw new Error('browser debugging endpoint did not start');
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
        ws.addEventListener('open', resolve, { once: true });
        ws.addEventListener('error', reject, { once: true });
    });
    ws.addEventListener('message', (event) => {
        const msg = JSON.parse(String(event.data));
        if (!msg.id || !pending.has(msg.id)) return;
        const entry = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) entry.reject(new Error(msg.error.message)); else entry.resolve(msg.result);
    });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    await navigate(`${baseUrl}/public/ground-view.html?icao=IRFD&embed=1`);
    const chartReady = await waitFor("document.querySelectorAll('#ground-layout-layer .ground-label').length > 10 && String(document.getElementById('note').textContent || '').includes('IRFD')", 14000);
    await sleep(900);
    const webBase = await evaluate(measureGround);
    const exeBase = exeStates['07-ground-IRFD'];
    const irfdLayout = JSON.parse(fs.readFileSync(path.join(root, 'public/assets/maps/airport-layouts.json'), 'utf8')).airports.IRFD;
    const baseWidth = irfdLayout.chart.radar.viewBox.width;
    webBase.zoom = Number((baseWidth / webBase.viewBox.w).toFixed(5));
    evidence.web = { groundBase: webBase };

    const bytesBase = await screenshot(path.join(outDir, 'web-ground-IRFD.png'));
    evidence.screenshots.push({ file: 'web-ground-IRFD.png', bytes: bytesBase, source: 'web headless Chrome 1440x900' });

    await evaluate(`(() => {
        const svg = document.getElementById('chart');
        const r = svg.getBoundingClientRect();
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        svg.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
        return true;
    })()`);
    await sleep(600);
    const webZoomed = await evaluate(measureGround);
    webZoomed.zoom = Number((baseWidth / webZoomed.viewBox.w).toFixed(5));
    evidence.web.groundZoomed = webZoomed;
    const bytesZoom = await screenshot(path.join(outDir, 'web-ground-IRFD-zoomed.png'));
    evidence.screenshots.push({ file: 'web-ground-IRFD-zoomed.png', bytes: bytesZoom, source: 'web headless Chrome 1440x900, one wheel-up step' });

    await evaluate(`document.getElementById('fit').click(); true`);
    await sleep(450);
    await evaluate(`document.getElementById('zoom-in').click(); true`);
    await sleep(450);
    const webButton = await evaluate(measureGround);
    webButton.zoom = Number((baseWidth / webButton.viewBox.w).toFixed(5));
    evidence.web.groundZoomButtonIn = webButton;

    check('web ground page rendered the IRFD chart and labels', chartReady && webBase.labels.length > 10 && webBase.canvas.w > 1000, `labels=${webBase.labels.length} canvas=${Math.round(webBase.canvas.w)}x${Math.round(webBase.canvas.h)} viewBoxW=${webBase.viewBox.w.toFixed(2)}`);
    check('EXE native ground frame rendered at the same 1440x900 window', exeBase && exeBase.ground && exeBase.ground.zoom && exeBase.ground.labels && exeBase.ground.labels.length > 10,
        exeBase ? `labels=${(exeBase.ground.labels || []).length} canvas=${Math.round(exeBase.ground.canvas.w)}x${Math.round(exeBase.ground.canvas.h)} viewW=${exeBase.ground.viewW.toFixed(2)}` : 'missing');
    check('base ground zoom matches between EXE and web (published radar viewBox)', exeBase && exeBase.ground && Math.abs(exeBase.ground.zoom - webBase.zoom) < 0.01 && Math.abs(webBase.zoom - 1) < 0.01,
        `exe=${exeBase && exeBase.ground ? exeBase.ground.zoom : '?'} web=${webBase.zoom}`);

    const exeZoomed = exeStates['29-ground-zoomed'];
    check('one wheel-up step zooms identically on EXE and web (0.9 per step)', exeZoomed && exeZoomed.ground && Math.abs(exeZoomed.ground.zoom - webZoomed.zoom) < 0.005 && Math.abs(webZoomed.zoom - 1 / 0.9) < 0.005,
        `exe=${exeZoomed && exeZoomed.ground ? exeZoomed.ground.zoom : '?'} web=${webZoomed.zoom} expected=${(1 / 0.9).toFixed(5)}`);
    check('web zoom-in button uses the web 0.82 factor', Math.abs(webButton.zoom - 1 / 0.82) < 0.005,
        `webButton=${webButton.zoom} expected=${(1 / 0.82).toFixed(5)}`);
    check('EXE zoomed view width is 0.9 of the published base view', exeZoomed && exeZoomed.ground && exeBase && exeBase.ground && Math.abs(exeZoomed.ground.viewW - exeBase.ground.viewW * 0.9) < 0.01,
        `baseViewW=${exeBase && exeBase.ground ? exeBase.ground.viewW.toFixed(3) : '?'} zoomedViewW=${exeZoomed && exeZoomed.ground ? exeZoomed.ground.viewW.toFixed(3) : '?'}`);
    const fitState = exeStates['30-ground-fit'];
    check('EXE FIT restores the published base view', fitState && fitState.ground && Math.abs(fitState.ground.zoom - 1) < 0.01,
        `exeFit=${fitState && fitState.ground ? fitState.ground.zoom : '?'} webBase=${webBase.zoom}`);

    const exeView = (g) => ({ x: g.viewX, y: g.viewY, w: g.viewW, h: g.viewH });
    const baseLabels = compareLabels(exeBase.ground.labels, exeBase.ground.canvas, exeView(exeBase.ground), webBase.labels, webBase.canvas, webBase.viewBox);
    const zoomLabels = compareLabels(exeZoomed.ground.labels, exeZoomed.ground.canvas, exeView(exeZoomed.ground), webZoomed.labels, webZoomed.canvas, webZoomed.viewBox);
    evidence.labels = { base: baseLabels, zoomed: zoomLabels };
    check('base label positions match between EXE and web screenshots', baseLabels.matched >= 20 && baseLabels.coverage >= 0.6 && baseLabels.medianAbsDx <= 8 && baseLabels.medianAbsDy <= 8,
        `matched=${baseLabels.matched}/${baseLabels.exeLabelCount} web=${baseLabels.webLabelCount} coverage=${baseLabels.coverage} median dx=${baseLabels.medianAbsDx}px dy=${baseLabels.medianAbsDy}px max dx=${baseLabels.maxAbsDx}px dy=${baseLabels.maxAbsDy}px`);
    check('zoomed label positions match between EXE and web screenshots', zoomLabels.matched >= 10 && zoomLabels.coverage >= 0.5 && zoomLabels.medianAbsDx <= 14 && zoomLabels.medianAbsDy <= 14,
        `matched=${zoomLabels.matched}/${zoomLabels.exeLabelCount} web=${zoomLabels.webLabelCount} coverage=${zoomLabels.coverage} median dx=${zoomLabels.medianAbsDx}px dy=${zoomLabels.medianAbsDy}px max dx=${zoomLabels.maxAbsDx}px dy=${zoomLabels.maxAbsDy}px`);

    await navigate(`${baseUrl}/visual-taxi-IRFD.html`);
    const taxiReady = await waitFor('window.__taxiReady === true && !!document.querySelector(".v101-pad svg")', 10000);
    await sleep(400);
    const taxiWeb = await evaluate(`(() => {
        const pad = document.querySelector('.v101-pad');
        const r = pad ? pad.getBoundingClientRect() : null;
        return {
            pad: r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null,
            viewBox: pad && pad.querySelector('svg') ? pad.querySelector('svg').getAttribute('viewBox') : '',
            taxiways: pad ? pad.querySelectorAll('path').length : 0,
            labels: pad ? Array.from(pad.querySelectorAll('text')).map((t) => t.textContent) : [],
            message: pad ? '' : String((document.querySelector('.v101-pad-empty') || {}).textContent || ''),
            points: document.querySelectorAll('.v101-pad polyline').length,
        };
    })()`).catch(() => null);
    const bytesTaxi = await screenshot(path.join(outDir, 'web-taxi-pad-IRFD.png'));
    evidence.web.taxiPadIRFD = taxiWeb;
    evidence.screenshots.push({ file: 'web-taxi-pad-IRFD.png', bytes: bytesTaxi, source: 'web headless Chrome 1440x900, real IRFD chart layout' });
    check('web taxi pad draws the real IRFD chart geometry and labels', taxiReady && taxiWeb && taxiWeb.pad && taxiWeb.viewBox === '0 0 210 297' && taxiWeb.taxiways > 100 && taxiWeb.labels.length > 40 && taxiWeb.points === 2,
        taxiWeb ? `pad=${Math.round(taxiWeb.pad ? taxiWeb.pad.w : 0)}x${Math.round(taxiWeb.pad ? taxiWeb.pad.h : 0)} viewBox=${taxiWeb.viewBox} paths=${taxiWeb.taxiways} labels=${taxiWeb.labels.length} routeLines=${taxiWeb.points}` : 'missing');

    await navigate(`${baseUrl}/visual-taxi-IGCG.html`);
    await waitFor('window.__taxiReady === true', 8000);
    await sleep(300);
    const bareWeb = await evaluate(`(() => {
        const el = document.querySelector('.v101-pad-empty');
        return { pad: !!document.querySelector('.v101-pad'), message: el ? String(el.textContent || '') : '' };
    })()`).catch(() => null);
    const bytesBare = await screenshot(path.join(outDir, 'web-taxi-pad-IGCG.png'));
    evidence.web.taxiPadIGCG = bareWeb;
    evidence.screenshots.push({ file: 'web-taxi-pad-IGCG.png', bytes: bytesBare, source: 'web headless Chrome 1440x900, chart with no taxiway geometry' });
    check('web taxi pad shows the explicit no-geometry state instead of an invented grid', bareWeb && bareWeb.pad === false && bareWeb.message.includes('NO TAXIWAY GEOMETRY'),
        bareWeb ? bareWeb.message.slice(0, 110) : 'missing');

    evidence.exe = {
        base: exeStates['07-ground-IRFD'] && exeStates['07-ground-IRFD'].ground,
        zoomed: exeZoomed && exeZoomed.ground,
        fit: fitState && fitState.ground && { zoom: fitState.ground.zoom, viewW: fitState.ground.viewW },
        split: exeStates['74-split'] && { page: exeStates['74-split'].page, split: exeStates['74-split'].split, pageOnly: exeStates['74-split'].pageOnly },
        v101: exeStates['78-v101-training'] && exeStates['78-v101-training'].v101,
        taxiStates: {
            whatIf: exeStates['75-v101-whatif'] && exeStates['75-v101-whatif'].v101,
            taxi: exeStates['76-v101-taxi'] && exeStates['76-v101-taxi'].v101,
            taxiPoint: exeStates['77-v101-taxi-point'] && exeStates['77-v101-taxi-point'].v101,
        },
    };
    check('hidden EXE selftest reached the V10.1 tools page in split mode', exeStates['75-v101-whatif'] && exeStates['75-v101-whatif'].page === 25 && exeStates['75-v101-whatif'].split === true,
        exeStates['75-v101-whatif'] ? `page=${exeStates['75-v101-whatif'].page} split=${exeStates['75-v101-whatif'].split}` : 'missing');
    check('hidden EXE taxi pad accepted a click on the chart pad and stored a route point', exeStates['77-v101-taxi-point'] && exeStates['77-v101-taxi-point'].v101 && exeStates['77-v101-taxi-point'].v101.taxiPoints >= 1,
        exeStates['77-v101-taxi-point'] && exeStates['77-v101-taxi-point'].v101 ? `taxiPoints=${exeStates['77-v101-taxi-point'].v101.taxiPoints}` : 'missing');

    for (const [srcName, dstName] of [['ground-IRFD.png', 'exe-ground-IRFD.png'], ['ground-zoomed.png', 'exe-ground-zoomed.png'], ['v101-taxi.png', 'exe-v101-taxi.png'], ['v101-training.png', 'exe-v101-training.png']]) {
        const src = path.join(exeDir, srcName);
        if (!fs.existsSync(src)) continue;
        const dst = path.join(outDir, dstName);
        if (path.resolve(src) !== path.resolve(dst)) fs.copyFileSync(src, dst);
        evidence.screenshots.push({ file: dstName, bytes: fs.statSync(dst).size, source: 'EXE QA build, hidden offscreen frame (no visible window)' });
    }

    const failed = evidence.checks.filter((c) => !c.ok);
    evidence.result = failed.length ? 'FAIL' : 'PASS';
    fs.writeFileSync(path.join(outDir, 'v101-visual-evidence.json'), JSON.stringify(evidence, null, 2));
    const md = [
        '# v10.1 visual verification: compiled EXE vs web',
        '',
        `Generated ${evidence.generatedAt} from hidden 1440x900 runs (no visible window was opened).`,
        '',
        '## Checks',
        '',
        ...evidence.checks.map((c) => `- ${c.ok ? 'PASS' : 'FAIL'} — ${c.name}${c.detail ? ` (${c.detail})` : ''}`),
        '',
        '## Ground zoom',
        '',
        `- Web base zoom: ${evidence.web.groundBase.zoom} (viewBox width ${evidence.web.groundBase.viewBox.w.toFixed(2)})`,
        `- EXE base zoom: ${evidence.exe.base ? evidence.exe.base.zoom : 'missing'} (view width ${evidence.exe.base ? evidence.exe.base.viewW.toFixed(2) : 'missing'})`,
        `- Web one wheel-up step: ${evidence.web.groundZoomed.zoom}`,
        `- EXE one wheel-up step: ${evidence.exe.zoomed ? evidence.exe.zoomed.zoom : 'missing'}`,
        `- Web zoom-in button (0.82): ${evidence.web.groundZoomButtonIn.zoom}`,
        '- C++ zoom buttons use the same 0.82 / 1.22 factors (source check in verify-v101-features.mjs).',
        '',
        '## Label positions (EXE drawn boxes vs web DOM boxes, back-projected to chart view coordinates and reported in web pixels)',
        '',
        `- Base: matched ${baseLabels.matched} of ${baseLabels.exeLabelCount} EXE labels / ${baseLabels.webLabelCount} web labels; median |dx| ${baseLabels.medianAbsDx} px, |dy| ${baseLabels.medianAbsDy} px`,
        `- Zoomed: matched ${zoomLabels.matched} of ${zoomLabels.exeLabelCount} EXE labels / ${zoomLabels.webLabelCount} web labels; median |dx| ${zoomLabels.medianAbsDx} px, |dy| ${zoomLabels.medianAbsDy} px`,
        '',
        '## Screenshots',
        '',
        ...evidence.screenshots.map((s) => `- \`${s.file}\` (${s.bytes} bytes) — ${s.source}`),
        '',
        '## What still needs Doruk',
        '',
        '- The hidden QA run opens no window. A visible desktop look at the same pages (ground zoom buttons and the V10.1 taxi/training tabs) and an installer launch still need Doruk to run the EXE with his own eyes; the offscreen frames above cover the pixel/label/zoom comparison.',
        '',
    ].join('\n');
    fs.writeFileSync(path.join(outDir, 'V101_VISUAL_EVIDENCE.md'), md);
    console.log(`RESULT: ${evidence.result} (${evidence.checks.filter((c) => c.ok).length}/${evidence.checks.length} checks) -> ${path.relative(root, path.join(outDir, 'v101-visual-evidence.json'))}`);
    if (failed.length) process.exitCode = 1;
} catch (error) {
    console.error('visual evidence failed:', error && error.stack || error);
    process.exitCode = 1;
} finally {
    try { if (ws) ws.close(); } catch (_) {}
    try { browser.kill(); } catch (_) {}
    try { server.close(); } catch (_) {}
    await sleep(300);
    try { fs.rmSync(tmpProfile, { recursive: true, force: true }); } catch (_) {}
}
