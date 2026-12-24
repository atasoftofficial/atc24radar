// Turn 25: real Chromium render + measurement of the web ATIS board cards.
// The public atis.php page fetches atis-list.php and builds its cards with the
// production src/atisBoard.js + public/style-atis.css. This harness serves the
// same production module and CSS over local HTTP, answers /atis-list.php with
// the same three QA reports the desktop hidden run uses (IBTH, IRFD, ITKO), and
// measures the real card boxes (card, head row, airport, INFO chip, value chip,
// editor, verbatim box, line height, font sizes).
// Usage: node tools/render-web-atis.mjs [--shots]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const shots = process.argv.includes('--shots');
const outDir = path.join(root, 'docs', 'v10-shots');

const atisTexts = {
    IBTH: { letter: 'S', editor: 'theonezocker1234', body: ['IBTH ATIS INFO S TIME 2347Z', 'DEP RWY 9  ARR RWY 9', 'WIND 174/04  QNH 1002', 'TRANSITION LEVEL 030', 'ACKNOWLEDGE RECEIPT OF INFORMATION S', 'END OF INFORMATION S'] },
    IRFD: { letter: 'H', editor: 'Eli283719', body: ['IRFD ATIS INFO H TIME 2025Z', 'DEP RWY 25L 2AR  ARR RWY 25L 2AR', 'WIND 199/01  QNH 0992 (1013 hPa)', 'TRANSITION LEVEL 030', 'ACKNOWLEDGE RECEIPT OF INFORMATION H', 'AND ADVISE ATC TYPE ON FIRST CONTACT WITH ROCKFORD', 'END OF INFORMATION H'] },
    ITKO: { letter: 'O', editor: 'daisy girl1678', body: ['ITKO ATIS INFO O TIME 2306Z', 'DEP RWY 31  ARR RWY 31', 'WIND 315/04  QNH 1013', 'TRANSITION LEVEL 030', 'ACKNOWLEDGE RECEIPT OF INFORMATION O', 'END OF INFORMATION O'] },
};
const reports = Object.entries(atisTexts).map(([airport, a]) => ({ airport, letter: a.letter, editor: a.editor, content: a.body.join('\n'), lines: a.body }));

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<link rel="stylesheet" href="/public/style.css">
<link rel="stylesheet" href="/public/style-v10-redesign.css">
<link rel="stylesheet" href="/public/style-atis.css">
</head><body class="at-body">
<main class="at-main" id="public-content">
  <section class="at-bar">
    <label class="at-search"><span class="at-search-label">AIRPORT</span>
      <input id="at-search" class="at-search-input" type="text" maxlength="4" placeholder="IRFD" aria-label="Search by 4-letter airport code" /></label>
    <button id="at-clear" class="fp-mini" type="button">CLEAR</button>
    <span id="at-count" class="at-count">loading&hellip;</span>
    <span id="at-status" class="atasoft-status"><span class="atasoft-status__dot" data-state="connecting"></span><span class="atasoft-status__label">CONNECTING</span></span>
    <span class="at-bar-spacer"></span>
    <button id="at-live" class="fp-mini fp-toggle is-on" type="button">AUTO 1s</button>
    <button id="at-refresh" class="fp-mini" type="button">REFRESH</button>
    <button id="at-voice-test" class="fp-mini" type="button">TEST VOICE</button>
  </section>
  <div id="at-notice" class="at-notice" role="status" aria-live="assertive"></div>
  <div id="at-note" class="fp-hint">Every published report, verbatim.</div>
  <div id="at-list" class="at-list" aria-live="polite"></div>
</main>
<script type="module" src="/src/atisBoard.js"></script>
<script type="module">
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function r(el) { const b = el.getBoundingClientRect(); return { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1), right: +b.right.toFixed(1), bottom: +b.bottom.toFixed(1) }; }
function cs(el, prop) { return getComputedStyle(el)[prop]; }
async function run() {
  for (let i = 0; i < 40; i++) { await sleep(100); if (document.querySelectorAll('.at-item').length >= 3) break; }
  await sleep(250);
  const list = document.getElementById('at-list');
  const cards = [...document.querySelectorAll('.at-item')].map((c) => {
    const head = c.querySelector('.at-item-head');
    const apt = c.querySelector('.at-item-apt');
    const letter = c.querySelector('.at-item-letter');
    const chips = [...c.querySelectorAll('.at-chip')];
    const editor = c.querySelector('.at-item-editor');
    const text = c.querySelector('.at-item-text');
    const textStyle = getComputedStyle(text);
    const lines = text.textContent.split('\\n').length;
    return {
      airport: c.dataset.airport, card: r(c),
      padding: cs(c, 'padding'), borderLeft: cs(c, 'borderLeftWidth'), border: cs(c, 'borderTopWidth'), radius: cs(c, 'borderRadius'), gap: cs(c, 'rowGap'),
      head: { rect: r(head), gap: cs(head, 'columnGap'), rowGap: cs(head, 'rowGap') },
      apt: { rect: r(apt), fontSize: cs(apt, 'fontSize'), lineHeight: cs(apt, 'lineHeight'), fontWeight: cs(apt, 'fontWeight') },
      letter: { rect: r(letter), fontSize: cs(letter, 'fontSize'), padding: cs(letter, 'padding'), border: cs(letter, 'borderTopWidth'), text: letter.textContent },
      chip: chips.length ? { rect: r(chips[0]), fontSize: cs(chips[0], 'fontSize'), labelSize: cs(chips[0].querySelector('.at-chip-label'), 'fontSize'), valueSize: cs(chips[0].querySelector('.at-chip-value'), 'fontSize'), padding: cs(chips[0], 'padding'), gap: cs(chips[0], 'columnGap'), labelGap: cs(chips[0], 'columnGap'), text: chips[0].textContent, count: chips.length, rows: [...new Set(chips.map((x) => Math.round(x.getBoundingClientRect().y)))] } : null,
      chipsAll: chips.map((x) => ({ rect: r(x), text: (x.textContent || '').replace(/\s+/g, ' ').trim() })),
      editor: { rect: r(editor), fontSize: cs(editor, 'fontSize'), text: editor.textContent },
      text: { rect: r(text), fontSize: textStyle.fontSize, lineHeight: textStyle.lineHeight, padding: textStyle.padding, border: textStyle.borderTopWidth, lines, color: textStyle.color },
    };
  });
  const out = { viewport: { w: innerWidth, h: innerHeight }, list: { rect: r(list), columns: cs(list, 'gridTemplateColumns'), gap: cs(list, 'gap') }, cards };
  const pre = document.createElement('pre'); pre.id = 'measure'; pre.style.display = 'none'; pre.textContent = JSON.stringify(out); document.body.appendChild(pre);
}
run();
</script></body></html>`;

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
const server = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    if (u.pathname === '/__harness.html') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); return; }
    if (u.pathname === '/atis-list.php') { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(reports)); return; }
    if (u.pathname === '/api-status') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}'); return; }
    const p = path.normalize(path.join(root, decodeURIComponent(u.pathname)));
    if (!p.startsWith(path.normalize(root)) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream' });
    fs.createReadStream(p).pipe(res);
});

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((c) => fs.existsSync(c));
const prof = fs.mkdtempSync(path.join(process.env.TEMP || '.', 'atc24-atis-prof-'));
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
    const res = await run([...baseArgs, '--window-size=1440,900', '--virtual-time-budget=5000', '--dump-dom', url]);
    const m = res.outStr.match(/<pre id="measure"[^>]*>([\s\S]*?)<\/pre>/);
    if (!m) { console.log('no measure', res.code, res.err.split('\n').filter((x) => /CONSOLE|Uncaught|error/i.test(x)).slice(0, 5).join(' | ')); server.close(); return; }
    const json = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
    fs.writeFileSync(path.join(outDir, 'turn25-web-atis.json'), JSON.stringify(json, null, 1));
    console.log('list', JSON.stringify(json.list));
    for (const c of json.cards) {
        console.log(c.airport, 'card', JSON.stringify(c.card), 'pad', c.padding, 'gap', c.gap);
        console.log('  apt', JSON.stringify(c.apt.rect), c.apt.fontSize, '| letter', JSON.stringify(c.letter.rect), c.letter.fontSize, c.letter.padding);
        if (c.chip) console.log('  chip0', JSON.stringify(c.chip.rect), 'font', c.chip.fontSize, 'label', c.chip.labelSize, 'value', c.chip.valueSize, 'pad', c.chip.padding, 'count', c.chip.count, 'rowsY', JSON.stringify(c.chip.rows), JSON.stringify(c.chip.text));
        console.log('  editor', JSON.stringify(c.editor.rect), c.editor.fontSize, JSON.stringify(c.editor.text), '| head', JSON.stringify(c.head.rect), 'gap', c.head.gap, c.head.rowGap);
        console.log('  text', JSON.stringify(c.text.rect), c.text.fontSize, c.text.lineHeight, 'pad', c.text.padding, 'lines', c.text.lines);
    }
    if (shots) {
        const png = path.join(outDir, 'turn25-web-atis-1440.png');
        await run([...baseArgs, '--window-size=1440,900', '--virtual-time-budget=5000', `--screenshot=${png}`, url]);
        console.log('shot', path.basename(png), fs.existsSync(png) ? fs.statSync(png).size : 0);
    }
    server.close();
});
