// Turn 31: web end-to-end proof for FPL single-source sync.
// Runs the real page + real flightboard.php (PHP built-in server, temp board
// files, local dev login), mocks only the upstream feed. Proves: all-field edit
// + PUBLISHED, idempotent double save, close/reopen persistence, remote (C++)
// board edit -> UI, ARR/DEP table callsign/arrival -> panel + FPL window (and
// back), landing cleanup. Writes screenshots to docs/v10-shots/fpl-web-*.png.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn, spawnSync } from 'node:child_process';
const root = process.cwd();
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const port = 8153;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webfpl-'));
fs.writeFileSync(path.join(tmp, 'board.json'), JSON.stringify({ updatedAt: 0, flights: {} }));
fs.writeFileSync(path.join(tmp, 'controllers.json'), JSON.stringify([
  { holder: 'LocalDev', airport: 'IRFD', position: 'TWR', queue: [], state: 'active' },
  { holder: 'LocalDev', airport: 'ITKO', position: 'TWR', queue: [], state: 'active' },
]));
const serverLog = path.join(tmp, 'server.log');
const srvFd = fs.openSync(serverLog, 'w');
const server = spawn('php', ['-S', `127.0.0.1:${port}`, 'tools/dev-router.php'], {
  cwd: root, stdio: ['ignore', srvFd, srvFd],
  env: { ...process.env, ATASOFT_ENV: 'local', ATASOFT_DEV_LOGIN: '1',
    ATASOFT_FLIGHTBOARD_FILE: path.join(tmp, 'board.json'), ATASOFT_CONTROLLERS_FILE: path.join(tmp, 'controllers.json') },
});
let fails = 0;
function check(name, cond, detail = '') { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' :: ' + detail : ''}`); if (!cond) fails++; }
const shots = path.join(root, 'docs', 'v10-shots'); fs.mkdirSync(shots, { recursive: true });
let chromeProc, ws;
let served = () => aircraft;
let landed = false;
const base = {
  QFA123: { aircraftType: 'Boeing 737', playerName: 'QaPilot', altitude: 8000, speed: 180, groundSpeed: 240, heading: 90, position: { x: -3828, y: 19500 },
    flightPlan: { callsign: 'QFA123', departing: 'IRFD', arriving: 'ITKO', flightrules: 'IFR', route: 'IRFD ITKO', flightlevel: '080', flightStatus: 'climbing' }, squawk: '1234', isOnGround: false },
  PGS12: { aircraftType: 'Boeing 787', playerName: 'QaPilot2', altitude: 50000, speed: 480, groundSpeed: 480, heading: 213, position: { x: -25600, y: 52000 },
    flightPlan: { callsign: 'PGS12', departing: 'ITKO', arriving: 'IRFD', flightrules: 'VFR', route: 'ITKO IRFD', flightlevel: '500', flightStatus: 'cruising' }, squawk: '4521', isOnGround: false },
};
const aircraft = base;
const controllers = [{ holder: 'LocalDev', airport: 'IRFD', position: 'TWR', queue: [], state: 'active' }, { holder: 'LocalDev', airport: 'ITKO', position: 'TWR', queue: [], state: 'active' }];
function servedAircraft() {
  const c = JSON.parse(JSON.stringify(aircraft));
  if (landed) {
    c.QFA123 = { aircraftType: 'Boeing 737', playerName: 'QaPilot', altitude: 0, speed: 0, groundSpeed: 0, heading: 90, position: { x: -3828, y: 19500 }, squawk: '1234', isOnGround: true };
  }
  return c;
}
let cdp, ev;
try {
  for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${port}/api-session.php`); if (r.status) break; } catch (_) {} await sleep(150); }
  const chrome = 'C:/Users/ataso/AppData/Local/ms-playwright/chromium-1259/chrome-win64/chrome.exe';
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wfp-'));
  const dbg = 9750 + Math.floor(Math.random() * 150);
  chromeProc = spawn(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--mute-audio', `--remote-debugging-port=${dbg}`, `--user-data-dir=${profile}`, '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
  let target = null;
  for (let i = 0; i < 100 && !target; i++) { await sleep(150); try { target = (await (await fetch(`http://127.0.0.1:${dbg}/json/list`)).json()).find(t => t.type === 'page'); } catch (_) {} }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  let id = 0; const pend = new Map();
  cdp = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  ev = async (expression) => { const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result ? r.result.value : undefined; };
  const pageErrors = [];
  ws.addEventListener('message', async (evm) => {
    const m = JSON.parse(typeof evm.data === 'string' ? evm.data : Buffer.from(evm.data).toString('utf8'));
    if (m.id && pend.has(m.id)) { const { res, rej } = pend.get(m.id); pend.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); return; }
    if (m.method === 'Runtime.exceptionThrown') { pageErrors.push(JSON.stringify(m.params.exceptionDetails).slice(0, 300)); return; }
    if (m.method !== 'Fetch.requestPaused') return;
    const p = m.params; const u = p.request.url; let body = null; let ct = 'application/json';
    if (u.includes('awdevsoftware.org')) body = '[]';
    else if (/data\.php|\/api\/acft-data/.test(u)) body = JSON.stringify(servedAircraft());
    else if (u.includes('/api/sse/acft-data')) { ct = 'text/event-stream'; body = `event: status\ndata: {"upstream":true}\n\nevent: aircraft\ndata: ${JSON.stringify(servedAircraft())}\n\nevent: controllers\ndata: ${JSON.stringify(controllers)}\n\n`; }
    else if (u.includes('/api/trails')) body = '{}';
    else if (u.includes('/api/atis') || u.includes('atis-list.php')) body = '[]';
    else if (u.includes('api-state') || u.includes('/api/state')) body = JSON.stringify({ ok: true, user: { id: 1, username: 'qa', global_name: 'Local Developer', roblox_name: 'LocalDev' }, positions: [{ airport: 'IRFD', position: 'TWR', label: 'IRFD_TWR' }], primary_position: { airport: 'IRFD', position: 'TWR', label: 'IRFD_TWR' }, queue: [], queue_events: [], emergencies: [], server_time: Math.floor(Date.now() / 1000) });
    else if (u.includes('/api/controllers') || u.includes('controllers.php')) body = JSON.stringify(controllers);
    if (body !== null) { try { await cdp('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: ct }, { name: 'Cache-Control', value: 'no-store' }], body: Buffer.from(body).toString('base64') }); } catch (_) {} }
    else { try { await cdp('Fetch.continueRequest', { requestId: p.requestId }); } catch (_) {} }
  });
  await cdp('Page.enable'); await cdp('Runtime.enable');
  await cdp('Fetch.enable', { patterns: [
    { urlPattern: '*data.php*', requestStage: 'Request' }, { urlPattern: '*acft-data*', requestStage: 'Request' }, { urlPattern: '*api/trails*', requestStage: 'Request' },
    { urlPattern: '*api/atis*', requestStage: 'Request' }, { urlPattern: '*atis-list.php*', requestStage: 'Request' }, { urlPattern: '*api-state*', requestStage: 'Request' },
    { urlPattern: '*api/state*', requestStage: 'Request' }, { urlPattern: '*api/controllers*', requestStage: 'Request' }, { urlPattern: '*controllers.php*', requestStage: 'Request' },
    { urlPattern: '*awdevsoftware.org*', requestStage: 'Request' },
  ] });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const go = async (u, w) => { await cdp('Page.navigate', { url: `http://127.0.0.1:${port}${u}` }); await sleep(w); };
  const shot = async (name) => { const s = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(shots, `fpl-web-${name}.png`), Buffer.from(s.data, 'base64')); };
  await go('/dev-login', 1300);
  await go('/', 6500);
  await ev(`(() => { document.querySelector('[data-intro-skip]')?.click(); document.documentElement.classList.add('intro-skip'); const s = document.getElementById('intro-sequence'); if (s) s.style.display='none'; document.getElementById('changes-overlay')?.classList.remove('show'); return true; })()`);
  for (let i = 0; i < 60; i++) { if (await ev(`typeof window.ATC24RadarBridge === 'object' && !!document.querySelector('#departures-table tbody tr[data-flight-key="QFA123"]')`)) break; await sleep(250); }
  check('setup: web page loaded, QFA123 is a live departure row', await ev(`typeof window.ATC24RadarBridge === 'object'`));
  await ev(`window.ATC24RadarBridge.select('QFA123')`);
  await sleep(700);
  await ev(`document.getElementById('panel-fpl-button')?.click()`);
  await sleep(500);
  const fpState = () => ev(`(() => {
    const v = (id) => document.getElementById(id)?.value ?? '';
    const row = document.querySelector('#departures-table tbody tr[data-flight-key="QFA123"], #arrivals-table tbody tr[data-flight-key="QFA123"]');
    const ri = (n) => row ? (row.querySelector('input[name="' + n + '"]')?.value ?? null) : null;
    const tableId = row && row.closest('table') ? row.closest('table').id : '';
    const rowFl = row ? (row.querySelector('input[name="fl"], input[name="climb"], input[id^="cruise-input-"]')?.value ?? null) : null;
    const win = document.getElementById('fp-window');
    const pub = document.getElementById('fp-published');
    return {
      open: win?.dataset.open === 'true' && win?.getAttribute('aria-hidden') === 'false',
      key: document.getElementById('fp-key')?.textContent || '',
      fields: { callsign: v('fp-callsign'), route: v('fp-route'), climb: v('fp-climb'), level: v('fp-level'), dep: v('fp-dep'), arr: v('fp-arr'), squawk: v('fp-squawk') },
      type: document.getElementById('fp-type-vfr')?.classList.contains('is-active') ? 'VFR' : 'IFR',
      note: document.getElementById('fp-note')?.textContent || '',
      published: !!pub && pub.hidden === false,
      panel: (document.getElementById('info-overlay')?.innerText || '').replace(/\s+/g, ' '),
      row: row ? Object.assign({ table: tableId, callsign: ri('callsign') }, tableId === 'arrivals-table' ? { from: ri('from') } : { arrival: ri('arrival') }, { fl: rowFl, squawk: ri('squawk') }) : null,
    };
  })()`);
  const boardGet = () => ev(`(async () => { const r = await fetch('/flightboard.php', { headers: { Accept: 'application/json' } }); return await r.json(); })()`);
  const apiPost = (payload) => ev(`(async () => { const s = await (await fetch('/api-session.php', { headers: { Accept: 'application/json' } })).json(); const r = await fetch('/flightboard.php', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ATASOFT-CSRF': (s.csrf || window.ATASOFT_CSRF || '') }, body: JSON.stringify(${JSON.stringify(payload)}) }); let b = null; try { b = await r.json(); } catch (_) {} return { status: r.status, body: b }; })()`);
  const setField = (field, value) => ev(`(() => { const i = document.getElementById('fp-${field}'); i.focus(); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('input', { bubbles: true })); return i.value; })()`);
  const clickId = (id) => ev(`(() => { const e = document.getElementById(${JSON.stringify(id)}); if (!e) return false; e.click(); return true; })()`);
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // 1) Edit every field in the FPL window and save -> PUBLISHED on every surface.
  let s0 = await fpState();
  check('web setup: panel FPL button opens the window seeded from the feed', s0.open && s0.key === 'QFA123' && s0.fields.callsign === 'QFA123' && s0.fields.dep === 'IRFD' && s0.fields.arr === 'ITKO' && s0.row && s0.row.callsign === 'QFA123', JSON.stringify(s0.fields));
  for (const [f, v] of [['callsign', 'WEB9001'], ['route', 'IPPH DCT IRFD'], ['climb', 'FL140'], ['level', 'FL280'], ['dep', 'IPPH'], ['arr', 'IRFD'], ['squawk', '6042']]) await setField(f, v);
  await clickId('fp-type-vfr');
  await sleep(200);
  await clickId('fp-save');
  await sleep(1100);
  let s1 = await fpState();
  let b1 = await boardGet();
  let r1 = b1.flights && b1.flights.QFA123;
  const fields1 = { callsign: 'WEB9001', route: 'IPPH DCT IRFD', climb: 'FL140', level: 'FL280', dep: 'IPPH', arr: 'IRFD', squawk: '6042' };
  check('web edit: every field changed in the FPL window is saved (callsign/route/climb/level/DEP/ARR/squawk/type)', eq(s1.fields, fields1) && s1.type === 'VFR', JSON.stringify(s1.fields) + ' type=' + s1.type);
  check('web publish: SAVE stamps PUBLISHED (window badge + note + board record flag)', s1.published && /PUBLISHED/.test(s1.note) && r1 && r1.published === '1' && r1.publishedBy === 'LocalDev' && Number(r1.fplRev) >= 1, JSON.stringify(r1));
  check('web publish: board record holds every field + single source (no data lost)', r1 && r1.callsign === 'WEB9001' && r1.route === 'IPPH DCT IRFD' && r1.climb === 'FL140' && r1.fl === 'FL280' && r1.dep === 'IPPH' && r1.arr === 'IRFD' && r1.squawk === '6042' && r1.type === 'VFR', JSON.stringify(r1));
  check('web publish: right panel and ARR/DEP row show the same published values', s1.panel.includes('WEB9001') && s1.panel.includes('IPPH') && s1.panel.includes('IRFD') && s1.panel.includes('FL280') && s1.panel.includes('6042') && s1.panel.includes('PUBLISHED') && eq(s1.row, { table: 'arrivals-table', callsign: 'WEB9001', from: 'IPPH', fl: 'FL280', squawk: '6042' }), JSON.stringify(s1.row));
  await shot('published');

  // 2) Double save is idempotent: nothing cleared, no extra revision.
  const rev1 = Number(r1 && r1.fplRev);
  await clickId('fp-save');
  await sleep(900);
  let s2 = await fpState();
  let b2 = await boardGet();
  let r2 = b2.flights && b2.flights.QFA123;
  check('web double save: second SAVE keeps every field (squawk survives) and does not re-stamp PUBLISHED', eq(s2.fields, fields1) && s2.type === 'VFR' && s2.fields.squawk === '6042' && s2.published && r2 && r2.squawk === '6042' && r2.callsign === 'WEB9001' && Number(r2.fplRev) === rev1, `fplRev=${r2 && r2.fplRev} was=${rev1}`);

  // 3) Close / reopen: the saved values come back from the board, not memory.
  await clickId('fp-close');
  await sleep(350);
  const sClosed = await fpState();
  await clickId('panel-fpl-button');
  await sleep(600);
  const s3 = await fpState();
  check('web close/open: closing hides the window; reopening restores every saved field + PUBLISHED', sClosed.open === false && s3.open && eq(s3.fields, fields1) && s3.type === 'VFR' && s3.published, JSON.stringify(s3.fields));

  // 4) Remote (C++ style) board write -> web window + panel + row update live.
  const remoteRes = await apiPost({ action: 'set', key: 'QFA123', by: 'CPP_CTL', publish: true, airports: { dep: 'IRFD', arr: 'ITKO' },
    fields: { callsign: 'CPP777', route: 'IRFD DCT ITKO', climb: 'FL160', fl: 'FL320', dep: 'IRFD', arr: 'ITKO', squawk: '4271', type: 'IFR' } });
  await sleep(2800);
  const s4 = await fpState();
  const remoteFields = { callsign: 'CPP777', route: 'IRFD DCT ITKO', climb: 'FL160', level: 'FL320', dep: 'IRFD', arr: 'ITKO', squawk: '4271' };
  check('web <- C++: remote board write is accepted by the real endpoint (PUBLISHED)', remoteRes.status === 200 && remoteRes.body && remoteRes.body.ok === true && remoteRes.body.record && remoteRes.body.record.published === '1', `status=${remoteRes.status}`);
  check('web <- C++: remote callsign/route/climb/level/DEP/ARR/squawk/type merge into the open FPL window', eq(s4.fields, remoteFields) && s4.type === 'IFR' && s4.published, JSON.stringify(s4.fields) + ' type=' + s4.type);
  check('web <- C++: remote edit reaches the right panel and the ARR/DEP row', s4.panel.includes('CPP777') && s4.panel.includes('IRFD') && s4.panel.includes('ITKO') && s4.panel.includes('FL320') && s4.panel.includes('4271') && s4.panel.includes('PUBLISHED') && eq(s4.row, { table: 'departures-table', callsign: 'CPP777', arrival: 'ITKO', fl: 'FL320', squawk: '4271' }), JSON.stringify(s4.row));
  await shot('remote-merged');

  // 5) ARR/DEP table edit <-> panel + FPL window + board (both directions).
  const rowChange = (name, value) => ev(`(() => { const row = document.querySelector('#departures-table tbody tr[data-flight-key="QFA123"]'); const i = row?.querySelector('input[name="${name}"]'); if (!i) return false; i.focus(); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  const c1 = await rowChange('callsign', 'DEP555');
  await sleep(1100);
  const s5a = await fpState();
  const b5a = (await boardGet()).flights?.QFA123;
  check('web table -> all: callsign changed in ARR/DEP shows in panel, FPL window and board (PUBLISHED kept)', c1 && s5a.fields.callsign === 'DEP555' && s5a.panel.includes('DEP555') && s5a.row && s5a.row.callsign === 'DEP555' && s5a.published && b5a && b5a.callsign === 'DEP555' && b5a.published === '1' && b5a.squawk === '4271', JSON.stringify({ w: s5a.fields.callsign, row: s5a.row, rec: b5a && b5a.callsign }));
  const c2 = await rowChange('arrival', 'IPPH');
  await sleep(1100);
  const s5b = await fpState();
  const b5b = (await boardGet()).flights?.QFA123;
  check('web table -> all: arrival changed in ARR/DEP shows in panel, FPL window and board', c2 && s5b.fields.arr === 'IPPH' && s5b.panel.includes('IPPH') && s5b.row && s5b.row.arrival === 'IPPH' && b5b && b5b.arr === 'IPPH' && b5b.callsign === 'DEP555', JSON.stringify(s5b.row));
  await shot('table-edit');
  await setField('callsign', 'WEB888');
  await clickId('fp-save');
  await sleep(1000);
  const s5c = await fpState();
  const b5c = (await boardGet()).flights?.QFA123;
  check('web FPL -> table: callsign saved in the FPL window shows in panel, ARR/DEP row and board (all other fields kept)', s5c.fields.callsign === 'WEB888' && s5c.panel.includes('WEB888') && s5c.row && s5c.row.callsign === 'WEB888' && s5c.row.arrival === 'IPPH' && s5c.row.fl === 'FL320' && s5c.published && b5c && b5c.callsign === 'WEB888' && b5c.route === 'IRFD DCT ITKO' && b5c.climb === 'FL160' && b5c.fl === 'FL320' && b5c.squawk === '4271' && b5c.arr === 'IPPH' && b5c.dep === 'IRFD', JSON.stringify(b5c));

  // 6) Landing: feed drops the plan, board record is pruned -> window clears.
  landed = true;
  await sleep(1200);
  const del = await apiPost({ action: 'delete', key: 'QFA123' });
  await sleep(3600);
  const s6 = await fpState();
  const b6 = await boardGet();
  check('web landing: board record removed by the landing prune is gone from the shared board', del.status === 200 && del.body && del.body.ok === true && !(b6.flights && b6.flights.QFA123), `status=${del.status} err=${del.body && del.body.error}`);
  check('web landing: open FPL window clears every field, drops PUBLISHED and shows FPL CLEARED', s6.open && s6.fields.callsign === '' && s6.fields.route === '' && s6.fields.climb === '' && s6.fields.level === '' && s6.fields.dep === '' && s6.fields.arr === '' && s6.fields.squawk === '' && s6.type === 'IFR' && !s6.published && s6.note === 'FPL CLEARED', JSON.stringify(s6.fields) + ' note=' + s6.note);
  check('web landing: right panel no longer shows the old plan and the departure row is gone', !s6.panel.includes('WEB888') && !s6.panel.includes('CPP777') && !s6.panel.includes('PUBLISHED PLAN') && s6.row === null, 'row=' + JSON.stringify(s6.row));
  await shot('landed');

  console.log(`RESULT: ${fails ? 'FAIL' : 'PASS'} (${fails} failed)`);
  if (pageErrors.length) console.log('PAGE ERRORS:', pageErrors.join(' | '));
} catch (e) {
  fails++; console.error('TEST ERROR:', e && e.stack || e);
  if (pageErrors.length) console.error('PAGE ERRORS:', pageErrors.join(' | '));
  try { const tail = fs.readFileSync(serverLog, 'utf8').split('\n').slice(-12).join('\n'); console.error('SERVER LOG TAIL:\n' + tail); } catch (_) {}
} finally {
  try { ws && ws.close(); } catch (_) {}
  try { chromeProc && chromeProc.kill(); } catch (_) {}
  try { server.kill(); } catch (_) {}
  try { await sleep(400); fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
  process.exitCode = fails ? 1 : 0;
}
