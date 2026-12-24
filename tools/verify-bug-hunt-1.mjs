// ATASOFT v10 - bug hunt turn 1 permanent regression gate.
// One named check group for each of the 6 bugs found in turn 1:
//   BUG-1 wrong-type fields must return clean JSON (never warning HTML)
//   BUG-2 negative heading must normalize to 270
//   BUG-3 non-finite numbers (1e309/NAN) must be rejected
//   BUG-4 fractional timestamps must be rejected
//   BUG-5 UTF-8/emoji clipping must not split bytes or store NUL
//   BUG-6 notepad storage quota failure must not say "Saved"
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawn, spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-bug1-'));
const dbPath = path.join(tmp, 'atc24radar.sqlite');
fs.copyFileSync(path.join(root, 'storage/atc24radar.sqlite'), dbPath);
const port = 8148;
const origin = `http://127.0.0.1:${port}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let checks = 0;
const failures = [];
const verbose = process.argv.includes('--verbose');
function ok(condition, message, failMessage = message) {
  checks++;
  if (verbose) console.log(`${condition ? 'PASS' : 'FAIL'} ${condition ? message : failMessage}`);
  if (!condition) failures.push(failMessage);
}
const env = {
  ...process.env,
  ATASOFT_ENV: 'test',
  ATASOFT_DB_PATH: dbPath,
  ATASOFT_MAINTENANCE_PATH: path.join(tmp, 'no-maintenance.json'),
  ATASOFT_STATUS_PATH: path.join(tmp, 'status.json'),
  ATASOFT_ANNOUNCEMENT_PATH: path.join(tmp, 'announcements.json'),
  ATASOFT_FLIGHTBOARD_FILE: path.join(tmp, 'flightboard.json'),
  ATASOFT_CONTROLLERS_FILE: path.join(tmp, 'controllers.json'),
  ATASOFT_WAF_MODE: 'monitor',
};
fs.writeFileSync(env.ATASOFT_FLIGHTBOARD_FILE, '{"flights":{}}\n');
fs.writeFileSync(env.ATASOFT_CONTROLLERS_FILE, '{"controllers":[]}\n');
fs.writeFileSync(env.ATASOFT_MAINTENANCE_PATH, '{"enabled":false}\n');
const php = spawn('php', ['-S', `127.0.0.1:${port}`, 'tools/dev-router.php'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
let up = false;
for (let i = 0; i < 50 && !up; i++) {
  await sleep(150);
  try { const r = await fetch(origin + '/api-session.php'); up = r.status > 0; } catch (_) {}
}
ok(up, 'isolated server started on ' + port, 'server did not start on ' + port);
const seedRun = spawnSync('php', ['tools/seed-replay-runtime.php'], { cwd: root, env: { ...env, ATASOFT_QA_ORIGIN: origin }, encoding: 'utf8' });
let seed = null;
try { seed = JSON.parse((seedRun.stdout || '').trim().split('\n').pop()); } catch (_) { seed = null; }
ok(seed && seed.ok, 'replay seed loaded', 'seed failed: ' + (seedRun.stderr || '').slice(0, 160));
const sql = (code, args = []) => spawnSync('php', ['-r', code, ...args], { cwd: root, env, encoding: 'utf8' });
const dbJson = (query, args = []) => {
  const r = sql('$pdo=new PDO("sqlite:".getenv("ATASOFT_DB_PATH")); $s=$pdo->prepare($argv[1]); $s->execute(array_slice($argv,2)); echo json_encode($s->fetch(PDO::FETCH_ASSOC));', [query, ...args]);
  try { return JSON.parse((r.stdout || '').trim()); } catch (_) { return null; }
};
// Keep this isolated DB copy free of stale edits/edge rows from the dev database.
sql('$pdo=new PDO("sqlite:".getenv("ATASOFT_DB_PATH")); foreach (["DELETE FROM replay_edits WHERE callsign=?", "DELETE FROM flight_tracks WHERE callsign IN (?,?)", "DELETE FROM watch_presence WHERE callsign=?"] as $i => $q) { $s=$pdo->prepare($q); $s->execute($i===0 ? ["QAR101"] : ($i===1 ? ["QAHDG","QAUNI"] : ["ARRAY"])); }');
const cookie = seed ? 'atasoft_session=' + seed.token : '';
const csrfRes = seed ? await (await fetch(origin + '/api-session.php', { headers: { Cookie: cookie } })).json() : {};
const csrf = csrfRes.csrf || '';
const seedFrom = seed ? Number(seed.from) : 0;
const seedTo = seed ? Number(seed.to) : 0;
async function postJson(urlPath, body, headers = {}) {
  const res = await fetch(origin + urlPath, {
    method: 'POST',
    headers: { Cookie: cookie, Origin: origin, Referer: origin + '/replay.php', 'Content-Type': 'application/json', 'X-ATASOFT-CSRF': csrf, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) {}
  return { status: res.status, text, json };
}
const editBase = { action: 'edit', callsign: seed?.callsign || 'QAR101', from: seedFrom, to: seedTo, edited_callsign: 'QAR202', altitude_offset: 500 };
const edit = (extra) => postJson('/api-replay.php', { action: 'edit', edit: { ...editBase, ...extra } });

if (up && seed && seed.ok) {
  // BUG-1: wrong-type fields must be clean JSON, never PHP warning HTML.
  const b1 = [
    ['replay edit array callsign', await edit({ callsign: ['QAR101'] }), 422, 'invalid_callsign'],
    ['replay edit array note', await edit({ note: ['x'] }), 422, 'invalid_note'],
    ['chat array body', await postJson('/api-chat.php?scope=global', { body: ['x'] }), 400, 'invalid_body'],
    ['track array callsign', await postJson('/api-track.php', { callsign: ['QAR101'] }), 422, 'invalid_callsign'],
  ];
  for (const [label, res, status, error] of b1) {
    ok(res.status === status && res.json && res.json.ok === false && res.json.error === error && !res.text.includes('<br') && !res.text.includes('Warning'),
      `BUG-1 ${label}: expected clean JSON ${status} ${error}, got ${res.status} ${res.text.slice(0, 90)}`);
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const sampleBase = { x: 1000, y: 2000, altitude: 1000, groundspeed: 200, heading: 90, ts: nowSec };
  const arrSample = await postJson('/api-replay.php', { samples: [{ ...sampleBase, callsign: ['QAEDGE'] }] });
  ok(arrSample.status === 200 && arrSample.json && arrSample.json.stored === 0 && !arrSample.text.includes('<br'),
    'BUG-1 sample array callsign: expected clean JSON stored=0, got ' + arrSample.text.slice(0, 90));

  // BUG-2: negative heading normalizes to 270 and NUL is stripped.
  const hdg = await postJson('/api-replay.php', { samples: [{ ...sampleBase, callsign: 'QAHDG', heading: -90, player: 'ab\u0000cd' }] });
  const hdgRow = dbJson('SELECT heading, player FROM flight_tracks WHERE callsign=? ORDER BY ts DESC LIMIT 1', ['QAHDG']);
  ok(hdg.status === 200 && hdg.json && hdg.json.stored === 1 && hdgRow && Number(hdgRow.heading) === 270 && hdgRow.player === 'abcd',
    'BUG-2 negative heading/NUL: got ' + JSON.stringify(hdgRow) + ' HTTP ' + hdg.status);

  // BUG-3: non-finite numbers rejected / skipped.
  const infEdit = await edit({ altitude_offset: '1e309' });
  const nanEdit = await edit({ altitude_offset: 'NAN' });
  const infSample = await postJson('/api-replay.php', { samples: [{ ...sampleBase, callsign: 'QAINF', x: '1e309' }] });
  ok(infEdit.status === 422 && infEdit.json && infEdit.json.error === 'invalid_offset', 'BUG-3 offset 1e309 must be 422 invalid_offset');
  ok(nanEdit.status === 422 && nanEdit.json && nanEdit.json.error === 'invalid_offset', 'BUG-3 offset NAN must be 422 invalid_offset');
  ok(infSample.status === 200 && infSample.json && infSample.json.stored === 0, 'BUG-3 sample x=1e309 must be skipped');

  // BUG-4: fractional timestamps rejected.
  const frac = await edit({ from: seedFrom + 0.9, to: seedTo + 0.9 });
  ok(frac.status === 422 && frac.json && frac.json.error === 'invalid_range', 'BUG-4 fractional from/to must be 422 invalid_range, got ' + frac.status + ' ' + frac.text.slice(0, 80));

  // BUG-5: UTF-8/emoji clipping and NUL stripping.
  const note = 'A'.repeat(119) + '😀';
  const emojiEdit = await edit({ altitude_offset: 500, note });
  const savedNote = emojiEdit.json && emojiEdit.json.edit ? emojiEdit.json.edit.note : '';
  const noteOk = sql('$pdo=new PDO("sqlite:".getenv("ATASOFT_DB_PATH")); $s=$pdo->prepare("SELECT note FROM replay_edits WHERE callsign=?"); $s->execute(["QAR101"]); $n=$s->fetchColumn(); echo json_encode(["note"=>$n,"valid"=>mb_check_encoding($n,"UTF-8"),"len"=>mb_strlen($n,"UTF-8")]);');
  let noteDb = null; try { noteDb = JSON.parse((noteOk.stdout || '').trim()); } catch (_) {}
  ok(emojiEdit.status === 200 && emojiEdit.json && Array.from(savedNote).length === 120 && savedNote.endsWith('😀') && noteDb && noteDb.valid === true && noteDb.len === 120,
    'BUG-5 emoji note clipping: HTTP ' + emojiEdit.status + ' bytes=' + emojiEdit.text.length + ' db=' + JSON.stringify(noteDb));
  const uni = await postJson('/api-replay.php', { samples: [{ ...sampleBase, callsign: 'QAUNI', player: '😀'.repeat(70) }] });
  const uniRow = dbJson('SELECT player FROM flight_tracks WHERE callsign=? ORDER BY ts DESC LIMIT 1', ['QAUNI']);
  ok(uni.status === 200 && uni.json && uni.json.stored === 1 && uniRow && typeof uniRow.player === 'string' && Array.from(uniRow.player).length === 60 && !uniRow.player.includes('\uFFFD'),
    'BUG-5 unicode player clipping: got ' + JSON.stringify(uniRow));
}

// BUG-6: notepad storage quota failure must show failure, not "Saved".
{
  const source = fs.readFileSync(path.join(root, 'src/notepad.js'), 'utf8');
  const ctx = { globalThis: {}, console, Date, Number, String, setTimeout, clearTimeout, Blob, URL };
  vm.createContext(ctx);
  const plain = source.replace(/export const NOTEPAD_KEY = '([^']+)';/, 'const NOTEPAD_KEY = "$1";').replace(/export function/g, 'function').replace(/if \(typeof document !== 'undefined'[\s\S]*$/, '') + '\nglobalThis.initNotepad=initNotepad;';
  vm.runInContext(plain, ctx);
  const makeEl = (id) => {
    const listeners = {};
    return { id, style: {}, value: '', textContent: '', selectionStart: 0, selectionEnd: 0,
      classList: { s: new Set(), add(x) { this.s.add(x); }, remove(x) { this.s.delete(x); }, contains(x) { return this.s.has(x); }, toggle(x, f) { const n = f === undefined ? !this.s.has(x) : !!f; n ? this.s.add(x) : this.s.delete(x); return n; } },
      addEventListener(t, f) { (listeners[t] ||= []).push(f); }, dispatch(t, e = {}) { for (const f of listeners[t] || []) f(e); },
      focus() {}, select() {}, remove() {}, appendChild() {}, click() {}, setSelectionRange() {}, querySelector() { return null; } };
  };
  const ids = {};
  for (const id of ['notepad-overlay', 'notepad-icon', 'notepad-input', 'notepad-count', 'notepad-status', 'notepad-copy', 'notepad-download', 'notepad-clear', 'airport-dropdown']) ids[id] = makeEl(id);
  ids['airport-dropdown'].value = 'IRFD';
  const doc = { getElementById: (id) => ids[id] || null, querySelectorAll: () => [], createElement: () => makeEl('a'), body: { appendChild() {} }, execCommand: () => true };
  const storage = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); }, removeItem: () => {} };
  let setCalls = 0;
  const env = { navigator: { clipboard: { writeText: () => Promise.resolve() } }, Blob: class {}, URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} }, addEventListener() {} };
  storage.setItem = () => { setCalls++; throw new Error('QuotaExceededError'); };
  ctx.globalThis.initNotepad(doc, storage, env);
  ids['notepad-icon'].dispatch('click', { preventDefault() {} });
  ids['notepad-input'].value = 'UNSAVED NOTE';
  ids['notepad-input'].dispatch('input');
  ids['notepad-input'].dispatch('keydown', { key: 's', ctrlKey: true, preventDefault() {} });
  ok(setCalls > 0 && ids['notepad-status'].textContent.includes('Could not save draft') && ids['notepad-input'].value === 'UNSAVED NOTE',
    'BUG-6 notepad quota failure status: ' + JSON.stringify(ids['notepad-status'].textContent));
}

if (php && !php.killed) php.kill();
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
if (failures.length) {
  console.log(`FAIL (${failures.length}) of ${checks} bug-hunt-1 regression checks\n`);
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}
console.log(`PASS (${checks} bug-hunt-1 regression checks: BUG-1..BUG-6)`);
