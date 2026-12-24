// Turn 25: real Chromium render + measurement of the web command bar.
// The live radar page is auth-gated (Discord login + database), so this
// harness extracts the real #top-shell markup from index.php (signed-in
// branch), replaces the PHP icon hooks with plain placeholder SVG icons, and
// loads the production stylesheets + src/topbar.js over local HTTP. It then
// runs the real initTopbar() (which builds TOOLS and marks the secondary
// items) and measures the bar at 1280, 1440 and 1920 px wide.
// Usage: node tools/render-web-topbar.mjs [--shots]   (needs Chrome or Edge)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const shots = process.argv.includes('--shots');
const outDir = path.join(root, 'docs', 'v10-shots');

function headerMarkup() {
    const php = fs.readFileSync(path.join(root, 'index.php'), 'utf8');
    const start = php.indexOf('<div id="top-shell">');
    const end = php.indexOf('<div id="side-display"');
    let html = php.slice(start, end);
    html = html.replace(/<\?php if \(\$atasoftAuth\): \?>/g, '');
    // keep the signed-in (LOG OUT) branch, drop the SIGN IN branch
    html = html.replace(/<\?php else: \?>[\s\S]*?<\?php endif; \?>/g, '');
    html = html.replace(/<\?= htmlspecialchars\(\$atasoftCsrf[^)]*\) \?>/g, 'qa-csrf');
    html = html.replace(/<\?= atasoft_icon\('([a-z]+)', (\d+)\) \?>/g,
        (_m, _n, size) => `<svg width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>`);
    html = html.replace(/<\?[\s\S]*?\?>/g, '');
    return html;
}

const html = `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="/public/style.css">
<link rel="stylesheet" href="/public/style-gold.css">
<link rel="stylesheet" href="/public/style-v10.css">
<link rel="stylesheet" href="/public/style-ops.css">
<link rel="stylesheet" href="/public/style-v10-redesign.css">
<link rel="stylesheet" href="/public/style-v10-pages.css">
<style>html,body{margin:0;background:#05080c;color:#e8eef5}#svg-container{height:260px;background:#05080c;border-top:0}</style>
</head><body>
${headerMarkup()}
<div id="svg-container"></div>
<script type="module">
import { initTopbar } from '/src/topbar.js';
const api = initTopbar();
// Realistic signed-in state (not placeholder text): 3-digit counters, live
// clock, station + wind readout, LIVE status. The no-clip measurement must
// hold for what the live page actually renders, not for empty placeholders.
api.setAircraft(Object.fromEntries(Array.from({ length: 128 }, (_, i) => ['a' + i, { callsign: 'IGO' + i }])));
api.setControllers(Array.from({ length: 43 }, (_, i) => ({ holder: 'Ctl' + i, airport: 'ITKO', position: 'TWR' })));
api.setMaintenance(2);
const setText = (sel, text) => { const n = document.querySelector(sel); if (n) n.textContent = text; };
setText('#time', '20:24:51');
setText('#station-info', 'ITKO-TWR (A)');
setText('#wind-container', 'W: 174/12 KT');
setText('#atasoft-status .atasoft-status__label', 'LIVE');
const statusDot = document.querySelector('#atasoft-status .atasoft-status__dot');
if (statusDot) statusDot.setAttribute('data-state', 'live');
function measure() {
  const bar = document.getElementById('top-bar');
  const shell = document.getElementById('top-shell');
  const toggle = document.getElementById('top-menu-toggle');
  const r = bar.getBoundingClientRect(), sr = shell.getBoundingClientRect();
  const tr = toggle.getBoundingClientRect();
  const vis = [...bar.children].filter(el => {
    const s = getComputedStyle(el); const b = el.getBoundingClientRect();
    return s.display !== 'none' && s.visibility !== 'hidden' && b.width > 0 && b.height > 0;
  }).sort((a, b) => a.getBoundingClientRect().x - b.getBoundingClientRect().x);
  const items = vis.map(el => {
    const b = el.getBoundingClientRect();
    const label = (el.id || el.className || el.tagName).toString().split(' ')[0];
    const text = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 34);
    return { id: label, text, x: +b.x.toFixed(1), right: +b.right.toFixed(1), cy: +(b.y + b.height / 2).toFixed(1), h: +b.height.toFixed(1) };
  });
  const maxRight = Math.max(...items.map(i => i.right), tr.right);
  const centers = new Set(items.map(i => Math.round(i.cy)));
  const overflow = items.filter(i => i.right > tr.x - 2);
  // Auth slot widths + the signed-out SIGN IN label width (7 chars, same as
  // LOG OUT) measured in place on a hidden clone.
  const auth = bar.querySelector('.top-auth');
  const authButtons = auth ? [...auth.querySelectorAll('button, a')].filter(el => getComputedStyle(el).display !== 'none' && el.getClientRects().length)
    .map(el => ({ text: (el.innerText || '').trim(), w: +el.getBoundingClientRect().width.toFixed(1) })) : [];
  let signInW = null;
  if (auth) {
    const tmp = document.createElement('a');
    tmp.className = 'menu-button top-login-button';
    tmp.textContent = 'SIGN IN';
    tmp.style.visibility = 'hidden';
    auth.appendChild(tmp);
    signInW = +tmp.getBoundingClientRect().width.toFixed(1);
    auth.removeChild(tmp);
  }
  return {
    shellH: +sr.height.toFixed(2), barH: +r.height.toFixed(2), barW: +r.width.toFixed(2),
    toggle: { x: +tr.x.toFixed(1), right: +tr.right.toFixed(1), cy: +(tr.y + tr.height / 2).toFixed(1), h: +tr.height.toFixed(1) },
    rows: centers.size, maxRight: +maxRight.toFixed(1), barRight: +r.right.toFixed(1),
    clipped: overflow.map(i => i.id), scrollOverflow: bar.scrollWidth > bar.clientWidth + 1,
    auth: { buttons: authButtons, signInW },
    items,
  };
}
const out = {};
window.__api = api;
setTimeout(() => {
  out.closed = measure();
  // ?tools=0: bar-only screenshot (panel stays closed, so rows below the
  // 46 px bar are the page canvas and the bar height can be pixel-measured).
  if (!location.search.includes('tools=0')) {
  try { api.setToolsOpen(true); } catch (e) { out.toolsError = String(e); }
  }
  setTimeout(() => {
    out.open = measure();
    const panel = document.getElementById('top-tools-panel');
    out.panel = panel ? { shown: getComputedStyle(panel).display !== 'none', count: panel.children.length, h: +panel.getBoundingClientRect().height.toFixed(1), text: (panel.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 220) } : null;
    // Close paths of the TOOLS panel: outside press, Escape, fold toggle,
    // picking a tool. The page then ends with the panel open for the shot.
    const barReset = document.getElementById('top-shell');
    const toggleBtn = document.getElementById('top-menu-toggle');
    const isTools = () => barReset.classList.contains('top-tools-open');
    try {
      api.setToolsOpen(true);
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      out.closeByOutside = !isTools();
      api.setToolsOpen(true);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      out.closeByEscape = !isTools();
      api.setToolsOpen(true);
      toggleBtn.click();
      out.closeByFoldToggle = !isTools() && barReset.classList.contains('menu-collapsed');
      api.setOpen(true, false);
      api.setToolsOpen(true);
      const firstTool = panel && panel.querySelector('button');
      if (firstTool) firstTool.click();
      out.closeByItemClick = !isTools();
      if (location.search.includes('tools=0')) api.setToolsOpen(false);
      else api.setToolsOpen(true);
    } catch (e) { out.closeTestError = String(e); }
    const pre = document.createElement('pre');
    pre.id = 'measure';
    pre.textContent = JSON.stringify(out);
    document.body.appendChild(pre);
  }, 400);
}, 400);
</script></body></html>`;

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    if (u.pathname === '/__harness.html') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); return; }
    if (u.pathname === '/api-status') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true,"open_count":0}'); return; }
    const p = path.normalize(path.join(root, decodeURIComponent(u.pathname)));
    if (!p.startsWith(path.normalize(root)) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream' });
    fs.createReadStream(p).pipe(res);
});

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((c) => fs.existsSync(c));
const prof = fs.mkdtempSync(path.join(process.env.TEMP || '.', 'atc24-topbar-prof-'));
const run = (args) => new Promise((resolve) => {
    const child = spawn(chrome, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let outStr = '', err = '';
    child.stdout.on('data', (d) => { outStr += d.toString(); });
    child.stderr.on('data', (d) => { err += d.toString(); });
    const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} resolve({ code: 'timeout', outStr, err }); }, 45000);
    child.on('exit', (code) => { clearTimeout(t); resolve({ code, outStr, err }); });
});
const baseArgs = ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=1',
    '--user-data-dir=' + prof, '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'];

server.listen(0, '127.0.0.1', async () => {
    const url = `http://127.0.0.1:${server.address().port}/__harness.html`;
    const result = {};
    for (const w of [1280, 1440, 1920]) {
        const r = await run([...baseArgs, `--window-size=${w},420`, '--virtual-time-budget=4000', '--dump-dom', url]);
        const m = r.outStr.match(/<pre id="measure">([\s\S]*?)<\/pre>/);
        if (!m) { console.log(`W=${w}: no measure (exit ${r.code})`, r.err.split('\n').filter((x) => /CONSOLE|Uncaught|error/i.test(x)).slice(0, 4).join(' | ')); continue; }
        const json = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
        result[w] = json;
        if (shots) {
            const png = path.join(outDir, `turn25-web-topbar-${w}.png`);
            // virtual-time-budget: wait for initTopbar() + web fonts so the shot
            // shows the settled bar, not a mid-load frame.
            // 300 px tall: at 120 px Chrome squashes the layout (~25 px bar in
            // the file); at 300 px the shot is 1:1 and the bar measures 46 px.
            await run([...baseArgs, `--window-size=${w},300`, '--virtual-time-budget=4000', `--screenshot=${png}`, url + '?tools=0']);
            console.log(`shot ${path.basename(png)}`, fs.existsSync(png) ? fs.statSync(png).size : 0);
        }
        console.log(`W=${w}: shellH=${json.closed.shellH} barH=${json.closed.barH} rows=${json.closed.rows} maxRight=${json.closed.maxRight} clipped=${JSON.stringify(json.closed.clipped)} scrollOverflow=${json.closed.scrollOverflow} openShellH=${json.open.shellH} panel=${json.panel ? json.panel.shown + '/' + json.panel.h + '/' + json.panel.count : 'none'}`);
    }
    if (shots) {
        const png = path.join(outDir, 'turn25-web-topbar-tools-1440.png');
        await run([...baseArgs, '--window-size=1440,300', '--virtual-time-budget=5000', `--screenshot=${png}`, url]);
        console.log('shot', path.basename(png), fs.existsSync(png) ? fs.statSync(png).size : 0);
    }
    fs.writeFileSync(path.join(outDir, 'turn25-web-topbar.json'), JSON.stringify(result, null, 1));
    server.close();
});
