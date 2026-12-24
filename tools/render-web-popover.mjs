// Turn 24: real Chromium render of the web posture-badge popover using the
// production web source (src/postureBadge.js + src/topbar.js) and the real
// stylesheets (public/style.css, public/style-v10-redesign.css). The live
// site is auth-gated (Discord login + database), so a static harness page
// serves the same modules/CSS and calls the real renderer with the same QA
// station data as the desktop hidden selftest.
// Usage: node tools/render-web-popover.mjs [out.png]  (needs Chrome or Edge;
// writes docs/v10-shots/turn24-web-popover.png by default).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const out = process.argv[2] || path.join(root, 'docs', 'v10-shots', 'turn24-web-popover.png');
const html = `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="/public/style.css">
<link rel="stylesheet" href="/public/style-v10-redesign.css">
<style>html,body{margin:0;background:#0a1018;overflow:hidden}svg{display:block}</style></head><body>
<svg id="map-svg" width="900" height="460" viewBox="0 0 900 460"><g id="layer"></g></svg>
<script type="module">
import { postureBadgeModel, renderMapPostureBadge } from '/src/postureBadge.js';
const NS = 'http://www.w3.org/2000/svg';
const controllers = [{ holder: 'QaCtrl', airport: 'IRFD', position: 'TWR', queue: [], state: 'active' }];
const freqs = { CTR: 124.85, TWR: 118.1, GND: 120.4 };
const body = ['IRFD ATIS INFO H TIME 2025Z', 'DEP RWY 25L 2AR  ARR RWY 25L 2AR', 'WIND 199/01  QNH 0992 (1013 hPa)', 'TRANSITION LEVEL 030', 'ACKNOWLEDGE RECEIPT OF INFORMATION H', 'AND ADVISE ATC TYPE ON FIRST CONTACT WITH ROCKFORD', 'END OF INFORMATION H'];
const atis = { airport: 'IRFD', letter: 'H', editor: 'EI1283719', content: body.join(String.fromCharCode(10)), lines: body };
const model = postureBadgeModel('IRFD', controllers, freqs, atis, 'H');
const layer = document.getElementById('layer');
renderMapPostureBadge(layer, NS, 1, { field: { x: 450, y: 250 }, model });
const badge = layer.querySelector('.map-posture-badge');
badge.dispatchEvent(new MouseEvent('mouseenter'));
const pop = layer.querySelector('.map-posture-pop');
const bg = layer.querySelector('.map-posture-pop .mpp-bg');
const lines = pop ? [...pop.querySelectorAll('.mpp-line')].map((t) => t.textContent) : [];
const head = pop ? (pop.querySelector('.mpp-head') || {}).textContent : '';
document.title = 'ready';
window.__info = { open: badge.classList.contains('is-open'), w: bg ? +bg.getAttribute('width') : 0, h: bg ? +bg.getAttribute('height') : 0, head, lines, bbox: pop ? (() => { const r = pop.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })() : null };
document.body.setAttribute('data-info', JSON.stringify(window.__info));
</script></body></html>`;
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf' };
const server = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    if (u.pathname === '/__harness.html') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); return; }
    const p = path.normalize(path.join(root, decodeURIComponent(u.pathname)));
    if (!p.startsWith(path.normalize(root)) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream' });
    res.end(fs.readFileSync(p));
});
server.listen(0, '127.0.0.1', async () => {
    const port = server.address().port;
    const url = `http://127.0.0.1:${port}/__harness.html`;
    const cands = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'];
    const chrome = cands.find((c) => fs.existsSync(c));
    const args = ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--user-data-dir=' + path.join(path.dirname(out), 'chrome-prof-pop'), '--hide-scrollbars', '--force-device-scale-factor=1', '--window-size=900,460', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', `--screenshot=${out}`, url];
    const dumpMode = process.argv[3] === 'dump';
    const args2 = dumpMode ? args.filter((x) => !x.startsWith('--screenshot=')).concat(['--dump-dom']) : args;
    const child = spawn(chrome, args2, { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '', outStr = '';
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.stdout.on('data', (d) => { outStr += d.toString(); });
    const status = await new Promise((resolve) => {
        const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} resolve('timeout'); }, 40000);
        child.on('exit', (code) => { clearTimeout(t); resolve(code); });
    });
    console.log('chrome', path.basename(chrome), 'exit', status, 'png', fs.existsSync(out) ? fs.statSync(out).size : 0, 'bytes');
    if (dumpMode) console.log(outStr.slice(0, 2500));
    if (dumpMode) console.log(outStr.slice(0, 2500));
    if (!fs.existsSync(out) || dumpMode) { const errs = err.split(String.fromCharCode(10)).filter((x) => /CONSOLE|Uncaught|Failed|error/i.test(x)).slice(0, 8); console.log("stderr:", errs.join(" | ").slice(0, 900)); }
    server.close();
});