// Turn 25: real Chromium render of the web single-panel ground view.
// Serves the repo over local HTTP and screenshots public/ground-view.html
// (the same page the radar split iframe loads) at 1440x900, the hidden
// desktop run's client size. Usage: node tools/render-web-ground.mjs [icao]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const outDir = path.join(root, 'docs', 'v10-shots');
const icao = (process.argv[2] || 'IRFD').toUpperCase();

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
const server = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    const p = path.normalize(path.join(root, decodeURIComponent(u.pathname)));
    if (!p.startsWith(path.normalize(root)) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream' });
    fs.createReadStream(p).pipe(res);
});

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((c) => fs.existsSync(c));
const prof = fs.mkdtempSync(path.join(process.env.TEMP || '.', 'atc24-ground-prof-'));
const run = (args) => new Promise((resolve) => {
    const child = spawn(chrome, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let outStr = '', err = '';
    child.stdout.on('data', (d) => { outStr += d.toString(); });
    child.stderr.on('data', (d) => { err += d.toString(); });
    const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} resolve({ code: 'timeout', outStr, err }); }, 60000);
    child.on('exit', (code) => { clearTimeout(t); resolve({ code, outStr, err }); });
});
const baseArgs = ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=1',
    '--user-data-dir=' + prof, '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'];

server.listen(0, '127.0.0.1', async () => {
    const url = `http://127.0.0.1:${server.address().port}/public/ground-view.html?icao=${icao}`;
    const png = path.join(outDir, `turn25-web-ground-${icao}.png`);
    await run([...baseArgs, '--window-size=1440,900', '--virtual-time-budget=9000', `--screenshot=${png}`, url]);
    console.log('shot', path.basename(png), fs.existsSync(png) ? fs.statSync(png).size : 0);
    server.close();
});
