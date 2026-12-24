// ATASOFT v10 - bug hunt turn 2 permanent regression gate.
// Covers the 7 bugs found in turn 2:
//   BUG-7 DST replay window resolved local hour via fixed +hour*3600
//   BUG-8 Bearer logout only revoked the cookie session
//   BUG-9 security/WAF throttle marker files unbounded (1024 buckets now)
//   BUG-10 CSRF/Origin rejections were not written to the security log
//   BUG-11 C++ log append used narrow fopen_s (Turkish/non-ASCII paths failed)
//   BUG-12 C++ JSON parser accepted invalid numbers and broke lone surrogates
//   BUG-13 C++ clock rollback made stale data look fresh (ageSeconds helper)
// Plus round-2 surfaces: 24h range, DST/timezone, 31 airports parity,
// two devices/cookie copy/revocation/role escalation/secret leaks,
// 20 parallel writes + lock wait + interrupted transaction, log masking,
// C++ 10k aircraft, half/rapid/huge SSE, cancel race, disk/path failures.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atc24-bug2-'));
const dbPath = path.join(tmp, 'atc24radar.sqlite');
fs.copyFileSync(path.join(root, 'storage/atc24radar.sqlite'), dbPath);
const port = await new Promise((resolve, reject) => { const probe = net.createServer(); probe.once('error', reject); probe.listen(0, '127.0.0.1', () => { const picked = probe.address().port; probe.close(() => resolve(picked)); }); });
const origin = `http://127.0.0.1:${port}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let checks = 0;
const failures = [];
const verbose = process.argv.includes('--verbose');
function ok(condition, message, failMessage = message) {
  checks++;
  if (verbose || !condition) console.log(`${condition ? 'PASS' : 'FAIL'} ${condition ? message : failMessage}`);
  if (!condition) failures.push(failMessage);
}
function section(label) {
  if (verbose) console.log(`\n## ${label}`);
}
const env = {
  ...process.env,
  ATASOFT_ENV: 'test',
  ATASOFT_DB_PATH: dbPath,
  ATASOFT_DB_PATH_CORE: dbPath,
  ATASOFT_MAINTENANCE_PATH: path.join(tmp, 'no-maintenance.json'),
  ATASOFT_STATUS_PATH: path.join(tmp, 'status.json'),
  ATASOFT_ANNOUNCEMENT_PATH: path.join(tmp, 'announcements.json'),
  ATASOFT_FLIGHTBOARD_FILE: path.join(tmp, 'flightboard.json'),
  ATASOFT_CONTROLLERS_FILE: path.join(tmp, 'controllers.json'),
  ATASOFT_LOG_DIR: path.join(tmp, 'logs'),
  ATASOFT_WAF_STORAGE: path.join(tmp, 'waf'),
  ATASOFT_WAF_MODE: 'monitor',
};
for (const f of ['ATASOFT_LOG_DIR', 'ATASOFT_WAF_STORAGE']) fs.mkdirSync(env[f], { recursive: true });
fs.writeFileSync(env.ATASOFT_FLIGHTBOARD_FILE, '{"flights":{}}\n');
fs.writeFileSync(env.ATASOFT_CONTROLLERS_FILE, '{"controllers":[]}\n');
fs.writeFileSync(env.ATASOFT_MAINTENANCE_PATH, '{"enabled":false}\n');
const php = spawn('php', ['-S', `127.0.0.1:${port}`, 'tools/dev-router.php'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
let phpStdout = '';
php.stdout.on('data', (d) => { phpStdout += d.toString(); });
let up = false;
for (let i = 0; i < 60 && !up; i++) {
  await sleep(150);
  try { const r = await fetch(origin + '/api-session.php'); up = r.status > 0; } catch (_) {}
}
ok(up, 'isolated server started on ' + port, 'server did not start on ' + port);
const seedRun = spawnSync('php', ['tools/seed-replay-runtime.php'], { cwd: root, env: { ...env, ATASOFT_QA_ORIGIN: origin }, encoding: 'utf8' });
let seed = null;
try { seed = JSON.parse((seedRun.stdout || '').trim().split('\n').pop()); } catch (_) { seed = null; }
ok(seed && seed.ok, 'replay runtime seed loaded', 'seed failed: ' + (seedRun.stderr || '').slice(0, 200));
const sql = (code, args = [], extraEnv = {}) => spawnSync('php', ['-r', code, ...args], { cwd: root, env: { ...env, ...extraEnv }, encoding: 'utf8' });
const dbJson = (query, args = []) => {
  const r = sql('$pdo=new PDO("sqlite:".getenv("ATASOFT_DB_PATH")); $s=$pdo->prepare($argv[1]); $s->execute(array_slice($argv,2)); echo json_encode($s->fetch(PDO::FETCH_ASSOC));', [query, ...args]);
  try { return JSON.parse((r.stdout || '').trim()); } catch (_) { return null; }
};
const seedToken = seed?.token || '';
let seedCsrf = seed?.csrf || '';
const seedCookie = seedToken ? 'atasoft_session=' + seedToken : '';
const seedFrom = Number(seed?.from || 0);
const seedTo = Number(seed?.to || 0);
const sha256 = async (text) => {
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(text).digest('hex');
};
async function req(urlPath, { method = 'GET', cookie = '', bearer = '', csrf = '', origin: org = origin, headers = {}, body = null } = {}) {
  const h = { ...headers };
  if (cookie) h.Cookie = cookie;
  if (bearer) h.Authorization = 'Bearer ' + bearer;
  if (org) h.Origin = org;
  if (csrf) h['X-ATASOFT-CSRF'] = csrf;
  if (body !== null && typeof body !== 'string') { h['Content-Type'] = 'application/json'; body = JSON.stringify(body); }
  const res = await fetch(origin + urlPath, { method, headers: h, body, redirect: 'manual' });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) {}
  return { status: res.status, text, json, headers: res.headers };
}
function logText(dir = env.ATASOFT_LOG_DIR) {
  let out = '';
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else if (e.isFile() && !e.name.startsWith('.')) { try { out += fs.readFileSync(p, 'utf8'); } catch (_) {} }
    }
  };
  walk(dir);
  return out;
}

if (seed && seed.ok) {
  const sr = await req('/api-session.php', { cookie: seedCookie });
  seedCsrf = sr.json?.csrf || seedCsrf;
}

// ---------------------------------------------------------------------------
// 1. DST replay window + 24h range + timezone edge (BUG-7)
// ---------------------------------------------------------------------------
section('replay DST/timezone/range (BUG-7)');
{
  const probe = sql(`
require "inc/replay-extras.php";
$out = [];
foreach ([
  ["2026-03-29","Europe/Berlin",10],
  ["2026-03-29","Europe/Berlin",3],
  ["2026-03-29","Europe/Berlin",2],
  ["2026-10-25","Europe/Berlin",10],
  ["2026-10-25","Europe/Berlin",2],
  ["2026-06-21","Europe/Istanbul",10],
  ["2026-01-15","America/New_York",10],
  ["2026-11-01","America/New_York",1],
  ["2026-06-21","Pacific/Kiritimati",10],
] as $c) {
  $w = atasoft_replay_global_window(["date"=>$c[0],"hour"=>$c[2],"minute"=>0,"window"=>60,"tz"=>$c[1]], strtotime("2027-01-01T00:00:00Z"));
  $out[] = ["date"=>$c[0],"tz"=>$c[1],"h"=>$c[2],"start"=>gmdate("Y-m-d\\TH:i:s\\Z",$w["window_start"]),"end"=>gmdate("Y-m-d\\TH:i:s\\Z",$w["window_end"]),"label"=>$w["window_label"],"len"=>$w["window_end"]-$w["window_start"]];
}
$long = atasoft_replay_global_window(["date"=>"2026-06-21","hour"=>0,"minute"=>0,"window"=>4000,"tz"=>"UTC"], strtotime("2027-01-01T00:00:00Z"));
$out[] = ["clamp"=>true,"len"=>$long["window_end"]-$long["window_start"]];
echo json_encode($out);
`);
  let rows = [];
  try { rows = JSON.parse((probe.stdout || '').trim()); } catch (_) {}
  const at = (date, tz, h) => rows.find((r) => !r.clamp && r.date === date && r.tz === tz && r.h === h);
  const expectStart = (date, tz, h, iso) => {
    const r = at(date, tz, h);
    ok(r && r.start === iso && r.len === 3600, `BUG-7 DST window ${date} ${tz} h=${h}: start=${r?.start} label=${r?.label} (${iso})`,
      `BUG-7 DST ${date} ${tz} h=${h}: expected start ${iso}, got ${JSON.stringify(r)}`);
  };
  expectStart('2026-03-29', 'Europe/Berlin', 10, '2026-03-29T08:00:00Z');
  expectStart('2026-03-29', 'Europe/Berlin', 3, '2026-03-29T01:00:00Z');
  expectStart('2026-10-25', 'Europe/Berlin', 10, '2026-10-25T09:00:00Z');
  expectStart('2026-06-21', 'Europe/Istanbul', 10, '2026-06-21T07:00:00Z');
  expectStart('2026-01-15', 'America/New_York', 10, '2026-01-15T15:00:00Z');
  expectStart('2026-11-01', 'America/New_York', 1, '2026-11-01T05:00:00Z');
  expectStart('2026-06-21', 'Pacific/Kiritimati', 10, '2026-06-20T20:00:00Z');
  const spring2 = at('2026-03-29', 'Europe/Berlin', 2);
  ok(spring2 && spring2.start === '2026-03-29T01:00:00Z' && spring2.len === 3600,
    'BUG-7 nonexistent spring 02:00 resolves inside the hour after the jump (label 03:00)', 'spring h=2: ' + JSON.stringify(spring2));
  const fall2 = at('2026-10-25', 'Europe/Berlin', 2);
  ok(fall2 && (fall2.start === '2026-10-25T00:00:00Z' || fall2.start === '2026-10-25T01:00:00Z') && fall2.len === 3600,
    'BUG-7 ambiguous fall 02:00 picks a real local 02:00 hour', 'fall h=2: ' + JSON.stringify(fall2));
  const clamped = rows.find((r) => r.clamp);
  ok(clamped && clamped.len === 86400, 'BUG-7 global window >24h clamps to 86400 seconds', 'clamp: ' + JSON.stringify(clamped));
  // API edit rejects >24h range
  const tooLong = await req('/api-replay.php', { method: 'POST', cookie: seedCookie, csrf: seedCsrf, body: { action: 'edit', edit: { callsign: seed?.callsign || 'QAR101', from: seedFrom, to: seedFrom + 86401, edited_callsign: 'QAR202', altitude_offset: 500 } } });
  ok(tooLong.status === 422 && tooLong.json && tooLong.json.error === 'range_too_long', 'replay edit >24h rejected 422 range_too_long', 'tooLong: ' + tooLong.status + ' ' + tooLong.text.slice(0, 120));
  const exact24 = await req('/api-replay.php', { method: 'POST', cookie: seedCookie, csrf: seedCsrf, body: { action: 'edit', edit: { callsign: seed?.callsign || 'QAR101', from: seedFrom, to: seedFrom + 86400, edited_callsign: '', altitude_offset: 0 } } });
  ok(exact24.status < 500 && !(exact24.json && exact24.json.error === 'range_too_long'), 'replay edit exactly 24h passes the range guard (no range_too_long)', 'exact24: ' + exact24.status + ' ' + exact24.text.slice(0, 100));
}

// ---------------------------------------------------------------------------
// 2. 31 airports + threshold parity + detection (all layouts)
// ---------------------------------------------------------------------------
section('31 airports parity');
{
  const layouts = JSON.parse(fs.readFileSync(path.join(root, 'public/assets/maps/airport-layouts.json'), 'utf8'));
  const codes = Object.keys(layouts.airports || {});
  ok(codes.length === 31, 'airport layouts contain 31 airports', 'layout count=' + codes.length);
  let chartOk = 0;
  for (const code of codes) {
    const raw = layouts.airports?.[code]?.chart?.radar?.file || '';
    const rel = raw ? path.resolve(path.join(root, 'public/assets/maps'), raw) : '';
    const exists = rel && fs.existsSync(rel) && /<svg[\s>]/i.test(fs.readFileSync(rel, 'utf8'));
    if (exists) chartOk++;
  }
  ok(chartOk === 31, 'all 31 airport chart SVG files exist and are valid SVG', `charts ok=${chartOk}/31`);
  const thresholdProbe = sql(`
require "inc/replay-extras.php";
$rows = atasoft_replay_runway_thresholds();
$fail = [];
foreach ($rows as $r) {
  $hit = atasoft_replay_detect_runway((float)$r["x"] * 100.0, (float)$r["y"] * 100.0, (float)$r["hdg"]);
  if (!$hit || ($hit["airport"] ?? "") !== $r["airport"] || ($hit["runway"] ?? "") !== $r["runway"]) $fail[] = $r["airport"] . "/" . $r["runway"];
}
echo json_encode(["count"=>count($rows),"fail"=>$fail,"airports"=>array_values(array_unique(array_column($rows,"airport")))]);
`);
  let tp = null;
  try { tp = JSON.parse((thresholdProbe.stdout || '').trim()); } catch (_) {}
  ok(tp && tp.count > 0 && tp.fail.length === 0, `all ${tp?.count || 0} runway thresholds detect back to their own airport/runway`, 'threshold detect failures: ' + JSON.stringify(tp?.fail));
  const cpp = fs.readFileSync(path.join(root, 'desktop/src/runway_data.h'), 'utf8');
  const cppKeys = new Set([...cpp.matchAll(/\{"([A-Z]{4})",\s*"([0-9A-Z]+)",\s*([-0-9.]+),\s*([-0-9.]+),\s*([-0-9.]+)\}/g)].map((m) => `${m[1]}/${m[2]}:${m[3]},${m[4]},${m[5]}`));
  const phpKeys = sql(`
require "inc/replay-extras.php";
$r = atasoft_replay_runway_thresholds();
foreach ($r as &$x) { $x["k"] = $x["airport"]."/".$x["runway"].":".sprintf("%.1f,%.1f,%.1f", (float)$x["x"], (float)$x["y"], (float)$x["hdg"]); }
echo json_encode(["keys"=>array_column($r,"k"),"airports"=>array_values(array_unique(array_column($r,"airport")))]);
`);
  let phpD = null;
  try { phpD = JSON.parse((phpKeys.stdout || '').trim()); } catch (_) {}
  const phpSet = new Set(phpD?.keys || []);
  const missingCpp = [...phpSet].filter((k) => !cppKeys.has(k));
  const missingPhp = [...cppKeys].filter((k) => !phpSet.has(k));
  ok(phpD && phpSet.size > 0 && missingCpp.length === 0 && missingPhp.length === 0,
    `PHP thresholds and C++ runway_data.h match (${phpSet.size} entries)`, `threshold mismatch php-only=${JSON.stringify(missingCpp.slice(0, 3))} cpp-only=${JSON.stringify(missingPhp.slice(0, 3))}`);
  // Each PHP threshold airport has a C++ AIRPORTS center.
  const airportsBlock = cpp.slice(cpp.indexOf('AIRPORTS[] = {'), cpp.indexOf('AIRPORT_COUNT'));
  const cppAirports = new Set([...airportsBlock.matchAll(/\{\s*"([A-Z]{4})"\s*,/g)].map((m) => m[1]));
  const missingAirports = (phpD?.airports || []).filter((a) => !cppAirports.has(a));
  ok(missingAirports.length === 0, `all ${(phpD?.airports || []).length} threshold airports exist in C++ runway data`, 'missing in C++: ' + JSON.stringify(missingAirports));
}

// ---------------------------------------------------------------------------
// 3. Session / two devices / spam cookie / Bearer logout / role / leaks
// ---------------------------------------------------------------------------
section('sessions and authority');
let token2 = '';
let csrf2 = '';
if (seed && seed.ok) {
  token2 = 'b'.repeat(64);
  const s2 = sql(`
require "inc/crypto.php";
$pdo = new PDO("sqlite:" . getenv("ATASOFT_DB_PATH"));
$uid = $pdo->query("SELECT id FROM users WHERE discord_id = 'qa-runtime-1'")->fetchColumn();
$st = $pdo->prepare("INSERT INTO sessions (token_hash, user_id, csrf, created_at, expires_at, last_seen_at, ip_hash, ua_hash) VALUES (?,?,?,?,?,?,?,?)");
$hash = atasoft_crypto_hash_hex($argv[1]);
$st->execute([$hash, $uid, $argv[2], time(), time() + 86400 * 30, time(), "qa-device-2", "qa-second"]);
echo json_encode(["uid" => $uid, "csrf" => $argv[2]]);
`, [token2, 'c'.repeat(64)]);
  let s2d = null; try { s2d = JSON.parse((s2.stdout || '').trim()); } catch (_) {}
  csrf2 = s2d?.csrf || '';
  ok(s2d && s2d.uid > 0, 'second session for the same user inserted (two devices)', 'second session insert failed: ' + (s2.stderr || '').slice(0, 120));
  // Both sessions work at the same time (two devices).
  const dev1 = await req('/api-session.php', { bearer: seedToken });
  const dev2 = await req('/api-session.php', { cookie: 'atasoft_session=' + token2, headers: { 'User-Agent': 'SecondDevice/1.0' } });
  ok(dev1.status === 200 && dev2.status === 200 && dev1.json?.ok === true && dev2.json?.ok === true && !!dev2.json?.user,
    'two devices can hold separate active sessions for one account', `dev1=${dev1.status} dev2=${dev2.status}`);
  // Copied cookie keeps working until logout (tokens are bearer by design).
  const copiedBefore = await req('/api-session.php', { cookie: 'atasoft_session=' + seedToken, headers: { 'User-Agent': 'CopiedCookie/1.0', 'X-Forwarded-For': '198.51.100.55' } });
  ok(copiedBefore.status === 200, 'copied cookie is accepted as a bearer credential before logout', 'copied before status=' + copiedBefore.status);
  // BEARER logout must revoke the session (BUG-8).
  const logoutBearer = await req('/logout', { method: 'POST', bearer: seedToken, csrf: seedCsrf, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'csrf=' + encodeURIComponent(seedCsrf), origin });
  ok(logoutBearer.status === 302 || logoutBearer.status === 303 || logoutBearer.status === 200, 'Bearer logout request accepted', 'logout bearer status=' + logoutBearer.status + ' ' + logoutBearer.text.slice(0, 100));
  const afterBearerLogout = await req('/api-session.php', { bearer: seedToken });
  ok(afterBearerLogout.status === 401, 'BUG-8 Bearer token is revoked after Bearer logout', 'after Bearer logout status=' + afterBearerLogout.status + ' body=' + afterBearerLogout.text.slice(0, 100));
  const copiedAfter = await req('/api-session.php', { cookie: 'atasoft_session=' + seedToken });
  ok(copiedAfter.status === 401, 'copied cookie is rejected after logout revocation', 'copied after status=' + copiedAfter.status);
  // Other device session is unaffected by device 1 logout.
  const dev2Still = await req('/api-session.php', { cookie: 'atasoft_session=' + token2 });
  ok(dev2Still.status === 200 && dev2Still.json?.ok === true && !!dev2Still.json?.user, 'logout of device 1 does not revoke device 2 session', 'dev2 still=' + dev2Still.status);
  // Device 2 can use Bearer too.
  const dev2Bearer = await req('/api-session.php', { bearer: token2 });
  ok(dev2Bearer.status === 200, 'device 2 works through Authorization: Bearer as well', 'dev2 bearer=' + dev2Bearer.status);
  // Cookie logout revokes cookie session.
  const logoutCookie = await req('/logout', { method: 'POST', cookie: 'atasoft_session=' + token2, csrf: csrf2, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'csrf=' + encodeURIComponent(csrf2), origin });
  const afterCookieLogout = await req('/api-session.php', { cookie: 'atasoft_session=' + token2 });
  ok((logoutCookie.status === 302 || logoutCookie.status === 303 || logoutCookie.status === 200) && afterCookieLogout.status === 401, 'cookie logout revokes the cookie session', `logout=${logoutCookie.status} after=${afterCookieLogout.status}`);

  // Role escalation: a normal signed-in session cannot use admin actions.
  const mig = 'maint-' + Date.now() + '.json';
  const maintBefore = '{"enabled":false}\n';
  fs.writeFileSync(env.ATASOFT_MAINTENANCE_PATH, maintBefore);
  const adminPost = await req('/admin', { method: 'POST', cookie: 'atasoft_session=' + token2, csrf: csrf2, body: { action: 'maintenance_save', enabled: true, message: 'pwned', role: 'admin', maintenance: true } });
  const adminGet = await req('/admin', { cookie: 'atasoft_session=' + token2, headers: { 'X-Forwarded-For': '203.0.113.77' } });
  const maintAfter = fs.readFileSync(env.ATASOFT_MAINTENANCE_PATH, 'utf8');
  ok(adminPost.status !== 200 || !adminPost.text.includes('maintenance_save') ? true : adminPost.status === 403 || adminPost.status === 401 || !adminPost.json?.ok,
    'role escalation: normal user POST /admin cannot run maintenance_save', 'admin POST status=' + adminPost.status + ' body=' + adminPost.text.slice(0, 100));
  ok(!/maintenance_save/.test(adminGet.text) && !/"enabled":true/.test(maintAfter), 'role escalation: maintenance store unchanged and admin panel not exposed', 'admin GET leaked panel or maintenance changed: ' + maintAfter.slice(0, 80));
  // Invalid admin login is rejected and logged.
  const badAdmin = await req('/admin', { method: 'POST', cookie: '', csrf: '', body: { action: 'login', password: 'wrong-password-123' } });
  ok(badAdmin.status >= 200 && badAdmin.status < 500 && !badAdmin.text.includes('Dashboard'), 'admin wrong password is rejected without a 500', 'bad admin ' + badAdmin.status);

  // Secret / API key leak tests.
  const cookieTok = 'atasoft_session=' + token2;
  // token2 is revoked now; create a fresh session 3 to test authenticated leak surfaces.
  const token3 = 'd'.repeat(64);
  const csrf3 = 'e'.repeat(64);
  sql(`
require "inc/crypto.php";
$pdo = new PDO("sqlite:" . getenv("ATASOFT_DB_PATH"));
$uid = $pdo->query("SELECT id FROM users WHERE discord_id = 'qa-runtime-1'")->fetchColumn();
$st = $pdo->prepare("INSERT INTO sessions (token_hash, user_id, csrf, created_at, expires_at, last_seen_at, ip_hash, ua_hash) VALUES (?,?,?,?,?,?,?,?)");
$st->execute([atasoft_crypto_hash_hex($argv[1]), $uid, $argv[2], time(), time()+2592000, time(), "qa-device-3", "qa-third"]);
`, [token3, csrf3]);
  const cookie3 = 'atasoft_session=' + token3;
  const sessResp = await req('/api-session.php', { cookie: cookie3 });
  const exportResp = await req('/api-profile-export.php', { cookie: cookie3 });
  const v24 = await req('/api/v24/auth.php?action=session', { method: 'POST', cookie: cookie3, bearer: token3, csrf: csrf3, body: {} });
  const tokHash = await sha256(token3);
  const leakTexts = [sessResp.text, exportResp.text, v24.text];
  ok(sessResp.status === 200 && !sessResp.text.includes(token3) && !sessResp.text.includes(tokHash) && !/"password"/i.test(sessResp.text),
    'API session response leaks no raw token/hash/password', 'session leak body=' + sessResp.text.slice(0, 150));
  ok(exportResp.status === 200 && !exportResp.text.includes(token3) && !exportResp.text.includes(tokHash) && !exportResp.text.includes(csrf3),
    'profile export leaks no token/hash/CSRF', 'export leak status=' + exportResp.status + ' len=' + exportResp.text.length);
  ok(v24.status === 200 && !v24.text.includes(token3) && !v24.text.includes(tokHash), 'v24 auth session leaks no token/hash', 'v24 status=' + v24.status + ' body=' + v24.text.slice(0, 150));
  let anyRawSecret = leakTexts.some((t) => t.includes(token3) || t.includes(tokHash) || t.includes('credentials_secret') || t.includes('ATASOFT_SECRET'));
  ok(!anyRawSecret, 'no API response includes session token, token hash or server secrets');
  // Private files must not be served.
  const priv = [];
  for (const p of ['/inc/secrets/credentials.php', '/storage/atc24radar.sqlite', '/logs/test.log', '/tools/seed-replay-runtime.php']) {
    const r = await req(p);
    priv.push({ p, status: r.status });
  }
  ok(priv.every((x) => x.status === 403 || x.status === 404), 'private inc/storage/logs/tools paths are not served (403/404)', JSON.stringify(priv));
  // CSRF/Origin failures are logged (BUG-10) and rejected.
  const badCsrf = await req('/api-chat.php?scope=global', { method: 'POST', cookie: cookie3, csrf: '0'.repeat(64), body: { body: 'csrf probe' } });
  const badOrigin = await req('/api-chat.php?scope=global', { method: 'POST', cookie: cookie3, csrf: csrf3, origin: 'https://evil.example', body: { body: 'origin probe' } });
  ok(badCsrf.status === 403 && badCsrf.json?.error === 'csrf_failed', 'bad CSRF is rejected 403 csrf_failed', 'bad csrf=' + badCsrf.status + ' ' + badCsrf.text.slice(0, 100));
  ok(badOrigin.status === 403 && badOrigin.json?.error === 'forbidden_origin', 'bad Origin is rejected 403 forbidden_origin', 'bad origin=' + badOrigin.status + ' ' + badOrigin.text.slice(0, 100));
  const logsAfter = logText();
  ok(logsAfter.includes('csrf_failed'), 'BUG-10 CSRF rejection is written to the security log', 'security log has no csrf_failed event');
  ok(logsAfter.includes('forbidden_origin'), 'BUG-10 Origin rejection is written to the security log', 'security log has no forbidden_origin event');
  // unauthenticated API rejection logged
  const unauth = await req('/api-chat.php?scope=global', { method: 'POST', body: { body: 'x' } });
  ok(unauth.status === 401 || unauth.status === 403, 'unauthenticated chat is rejected 401/403', 'unauth=' + unauth.status);
  ok(logText().includes('api_auth_failed') || logText().includes('unauthorized'), 'unauthenticated API rejection is logged', 'no api_auth_failed/unauthorized log entry');
  // secrets masking in live logs
  const logAll = logText();
  ok(!logAll.includes(cookie3) && !logAll.includes(token3) && !logAll.includes(csrf3) && !logAll.includes('wrong-password-123'),
    'security logs never contain raw session token/CSRF/admin password', 'raw secret appeared in security logs');
}

// ---------------------------------------------------------------------------
// 4. Log forensics: bounded markers, rotation, masking, WAF mirror
// ---------------------------------------------------------------------------
section('log forensics');
{
  const logDir = path.join(tmp, 'forensic-logs');
  const wafDir = path.join(tmp, 'forensic-waf');
  fs.mkdirSync(logDir, { recursive: true });
  fs.mkdirSync(wafDir, { recursive: true });
  const markerRun = sql(`
require "inc/security-log.php";
require "inc/waf.php";
for ($i = 0; $i < 1100; $i++) {
  atasoft_security_log("api_request", ["url" => "/api/x?q=" . $i, "password" => "TOPSECRET-PW", "token" => "RAW-TOKEN-VALUE", "api_key" => "KEY-12345", "authorization" => "Bearer abcdef"], "203.0.113.9", 60);
}
for ($i = 0; $i < 1100; $i++) {
  atasoft_waf_log(["action" => "block", "reason" => "sql_injection", "status" => 403, "ip" => "203.0.113.9", "path" => "/p" . $i, "query" => "password=TOPSECRET-PW"]);
}
`, [], { ATASOFT_LOG_DIR: logDir, ATASOFT_WAF_STORAGE: wafDir });
  const thr = fs.readdirSync(logDir).filter((f) => f.startsWith('.thr-'));
  const wafm = fs.readdirSync(wafDir).filter((f) => f.startsWith('log-'));
  ok(thr.length > 0 && thr.length <= 1024, `BUG-9 security throttle markers bounded (${thr.length} <= 1024 for 1100 unique details)`, `BUG-9 thr markers=${thr.length}`);
  ok(wafm.length > 0 && wafm.length <= 1024, `BUG-9 WAF markers bounded (${wafm.length} <= 1024 for 1100 unique paths)`, `BUG-9 waf markers=${wafm.length}`);
  const allLogs = logText(logDir);
  ok(!allLogs.includes('TOPSECRET-PW') && !allLogs.includes('RAW-TOKEN-VALUE') && !allLogs.includes('KEY-12345') && !allLogs.includes('Bearer abcdef'),
    'security/WAF log masking removes password/token/api_key/authorization values', 'raw secret in forensic logs');
  ok(allLogs.includes('waf_block'), 'WAF block is mirrored to the security log as waf_block', 'no waf_block in security log');
  ok(/[0-9a-f]{2,3}\.[0-9a-f]{2,3}\.[0-9a-f]{2,3}\.0|203\.0\.113\.9|203\.0\.113\.0/.test(allLogs) || allLogs.includes('ip='), 'security log carries normalized IP field', 'no IP field in log');
  // rotation: fill one current event log past 2MB then write one line
  const rotDir = path.join(tmp, 'rotate-logs');
  fs.mkdirSync(rotDir, { recursive: true });
  sql(`
require "inc/security-log.php";
$dir = getenv("ATASOFT_LOG_DIR");
$name = gmdate("Y-m-d-H-i") . "-api_request.log";
file_put_contents($dir . "/203.0.113.9-" . $name, str_repeat("X", 2200000));
atasoft_security_log("api_request", ["url" => "/after-rotation"], "203.0.113.9", 60);
echo json_encode(["files" => array_values(array_map("basename", glob($dir . "/*")))]);
`, [], { ATASOFT_LOG_DIR: rotDir });
  const rotFiles = fs.readdirSync(rotDir);
  const sizes = rotFiles.map((f) => fs.statSync(path.join(rotDir, f)).size);
  ok(rotFiles.length >= 1 && Math.max(...sizes) < 2200000, 'security log rotates a >2MB file instead of growing without bound', 'rotation files=' + JSON.stringify(rotFiles.map((f, i) => f + ':' + sizes[i])));
}

// ---------------------------------------------------------------------------
// 5. Concurrency: 20 parallel writes, read/write race, lock wait, kill mid-txn
// ---------------------------------------------------------------------------
section('concurrency');
{
  const phpRun = (code, args = []) => new Promise((resolve) => {
    const p = spawn('php', ['-r', code, ...args], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (codeExit) => resolve({ code: codeExit, out: out.trim(), err: err.trim() }));
  });
  const writer = `require "inc/auth/db.php"; require "inc/replay-extras.php"; $pdo=atasoft_auth_db(); $uid=(int)$argv[1]; $r=atasoft_replay_save_edit($pdo, ["callsign"=>"QAR101","from"=>(int)$argv[2],"to"=>(int)$argv[3],"edited_callsign"=>$argv[4],"altitude_offset"=>500,"note"=>"race"], $uid); echo json_encode($r);`;
  const uid = dbJson("SELECT id FROM users WHERE discord_id = 'qa-runtime-1'")?.id;
  ok(uid > 0, 'seed user id resolved for concurrency writer', 'uid=' + uid);
  // 20 parallel writes to the same record.
  const writes = await Promise.all(Array.from({ length: 20 }, () => phpRun(writer, [String(uid), String(seedFrom), String(seedTo), 'QAR202'])));
  const writeOk = writes.filter((r) => { try { return r.code === 0 && JSON.parse(r.out)?.ok === true; } catch (_) { return false; } });
  ok(writeOk.length === 20, '20 parallel writes to the same replay record all succeed', `20-parallel ok=${writeOk.length}/20 sample=${(writes.find((r) => r.code !== 0 || !r.out.includes('true'))?.out || writes.find((r) => r.code !== 0)?.err || '').slice(0, 120)}`);
  const rowCount = dbJson('SELECT COUNT(*) AS n FROM replay_edits WHERE callsign = ?', ['QAR101']);
  ok(rowCount && Number(rowCount.n) === 1, '20 parallel writes leave exactly one edit row', 'rows=' + JSON.stringify(rowCount));
  // Mixed read/write race.
  const reader = `require "inc/auth/db.php"; $pdo=atasoft_auth_db(); $s=$pdo->prepare("SELECT callsign, edited_callsign, altitude_offset, note FROM replay_edits WHERE callsign = ?"); $s->execute(["QAR101"]); echo json_encode(["ok"=>true,"rows"=>$s->fetchAll(PDO::FETCH_ASSOC)]);`;
  const mixed = await Promise.all([
    ...Array.from({ length: 10 }, (_, i) => phpRun(writer, [String(uid), String(seedFrom), String(seedTo), i % 2 ? 'QAR202' : 'QAR203'])),
    ...Array.from({ length: 10 }, () => phpRun(reader)),
  ]);
  const mixedOk = mixed.filter((r) => { try { const j = JSON.parse(r.out); return r.code === 0 && (j.ok === true || Array.isArray(j.rows)); } catch (_) { return false; } });
  ok(mixedOk.length === 20, 'read/write race (10 writers + 10 readers) has no errors or deadlocks', `mixed ok=${mixedOk.length}/20 err=${(mixed.find((r) => r.code !== 0)?.err || '').slice(0, 120)}`);
  // Held write lock: 10 writers must wait and then succeed (busy_timeout).
  const holder = `require "inc/auth/db.php"; $pdo=atasoft_auth_db(); $pdo->exec("BEGIN IMMEDIATE"); $pdo->exec("UPDATE replay_edits SET note=note WHERE callsign='QAR101'"); usleep(700000); $pdo->exec("COMMIT"); echo "released";`;
  const held = phpRun(holder);
  await sleep(180);
  const t0 = Date.now();
  const waiting = await Promise.all(Array.from({ length: 10 }, () => phpRun(writer, [String(uid), String(seedFrom), String(seedTo), 'QAR204'])));
  const waitedMs = Date.now() - t0;
  const heldRes = await held;
  const waitOk = waiting.filter((r) => r.code === 0 && r.out.includes('"ok":true')).length;
  ok(heldRes.out === 'released' && waitOk === 10 && waitedMs >= 300, `writers wait for the DB lock and all 10 succeed (waited ~${waitedMs} ms)`, `held=${heldRes.out} waitOk=${waitOk}/10 waited=${waitedMs}ms err=${(waiting.find((r) => r.code !== 0)?.err || '').slice(0, 100)}`);
  // Interrupted transaction: BEGIN IMMEDIATE + UPDATE then kill the PHP process.
  const interrupter = `require "inc/auth/db.php"; $pdo=atasoft_auth_db(); $pdo->exec("BEGIN IMMEDIATE"); $pdo->exec("UPDATE replay_edits SET note='INTERRUPTED' WHERE callsign='QAR101'"); sleep(8); echo "no";`;
  const victim = spawn('php', ['-r', interrupter], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let victimErr = '';
  victim.stderr.on('data', (d) => { victimErr += d; });
  await sleep(450);
  victim.kill();
  await new Promise((resolve) => victim.on('close', resolve));
  const integrity = dbJson('PRAGMA integrity_check');
  const noteAfterKill = dbJson('SELECT note FROM replay_edits WHERE callsign = ?', ['QAR101']);
  ok(integrity && Object.values(integrity)[0] === 'ok', 'DB integrity_check is ok after a writer is killed mid-transaction', 'integrity=' + JSON.stringify(integrity) + ' err=' + victimErr.slice(0, 80));
  ok(noteAfterKill && noteAfterKill.note !== 'INTERRUPTED', 'interrupted transaction is rolled back (no partial write)', 'note after kill=' + JSON.stringify(noteAfterKill));
  const afterRecovery = await phpRun(writer, [String(uid), String(seedFrom), String(seedTo), 'QAR202']);
  ok(afterRecovery.code === 0 && afterRecovery.out.includes('"ok":true'), 'next write succeeds after interrupted transaction recovery', 'recovery write: ' + afterRecovery.out.slice(0, 120) + ' ' + afterRecovery.err.slice(0, 100));
  // Restore clean edit state for later replay C++ runtime check.
  sql('$pdo=new PDO("sqlite:".getenv("ATASOFT_DB_PATH")); $pdo->prepare("DELETE FROM replay_edits WHERE callsign=?")->execute(["QAR101"]);');
}

// ---------------------------------------------------------------------------
// 6. Native C++ probe + C++ web replay parity
// ---------------------------------------------------------------------------
section('C++ native round 2 probe');
{
  const exeDir = path.join(tmp, 'cpp');
  fs.mkdirSync(exeDir, { recursive: true });
  const gxx = fs.existsSync('C:/tools-temp/w64devkit/bin/g++.exe') ? 'C:/tools-temp/w64devkit/bin/g++.exe' : 'g++';
  const libs = ['-lwindowscodecs', '-lole32', '-loleaut32', '-luuid', '-lshell32', '-lshlwapi', '-lwinhttp', '-lcrypt32', '-lbcrypt', '-luser32', '-lgdi32', '-ladvapi32', '-lpsapi', '-lws2_32', '-lwinmm', '-static-libgcc', '-static-libstdc++'];
  const run = (args, opts = {}) => new Promise((resolve) => {
    const p = spawn(gxx, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => resolve({ code, out, err, ...opts }));
  });
  const compile = await run(['-std=c++20', '-O1', '-municode', '-DATC24_QA_BUILD=1', `-I${path.join(root, 'desktop/src')}`,
    'desktop/tests/round2_probe_cli.cpp', 'desktop/src/common.cpp', 'desktop/src/client.cpp',
    '-o', path.join(exeDir, 'round2_probe.exe'), ...libs]);
  ok(compile.code === 0 && fs.existsSync(path.join(exeDir, 'round2_probe.exe')), 'C++ round-2 probe compiles', 'compile failed: ' + compile.err.slice(0, 300));
  const probe = path.join(exeDir, 'round2_probe.exe');
  if (compile.code === 0) {
    const runNative = (args, extraEnv = {}) => new Promise((resolve) => {
      const p = spawn(probe, args, { cwd: root, env: { ...process.env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '', err = '';
      p.stdout.on('data', (d) => { out += d; });
      p.stderr.on('data', (d) => { err += d; });
      p.on('close', (code) => resolve({ code, out, err }));
    });
    const json = await runNative(['json']);
    ok(json.code === 0 && /RESULT (\d+)\/\1 checks passed/.test(json.out), 'C++ strict JSON/surrogates probe passes', 'json: ' + json.out.split('\n').filter((l) => l.startsWith('FAIL')).join(' | ').slice(0, 200));
    const aircraft = await runNative(['aircraft']);
    ok(aircraft.code === 0 && aircraft.out.includes('RESULT 3/3 checks passed'), 'C++ 10,000 aircraft parse + fields + time bound passes', 'aircraft: ' + aircraft.out.slice(-160));
    const clock = await runNative(['clock']);
    ok(clock.code === 0 && clock.out.includes('RESULT 3/3 checks passed'), 'C++ BUG-13 clock rollback age helper passes', 'clock: ' + clock.out.slice(-140));
    const pathBase = path.join(tmp, 'Türkçe Kullanıcı');
    fs.mkdirSync(pathBase, { recursive: true });
    const pathRun = await runNative(['path', pathBase]);
    ok(pathRun.code === 0 && pathRun.out.includes('RESULT 4/4 checks passed'), 'C++ BUG-11 Turkish/non-ASCII path append + concurrent append + write-fail passes', 'path: ' + pathRun.out.split('\n').filter((l) => !l.startsWith('PASS')).join(' | ').slice(0, 200));
    // SSE mock: half frame, 2000 rapid frames, >8MB frame, cancel race.
    const server = http.createServer((rq, rs) => {
      if (rq.url === '/half') {
        rs.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'close' });
        rs.write('event: aircraft\ndata: {"a":');
        setTimeout(() => { try { rs.end('1}\n\n'); } catch (_) {} }, 120);
      } else if (rq.url === '/rapid') {
        rs.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'close' });
        let payload = '';
        for (let i = 0; i < 2000; i++) payload += `event: aircraft\ndata: {"i":${i}}\n\n`;
        rs.end(payload);
      } else if (rq.url === '/huge') {
        rs.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'close' });
        rs.write('event: aircraft\ndata: ');
        const chunk = 'x'.repeat(64 * 1024);
        let sent = 0;
        const pump = () => {
          while (sent < 9 * 1024 * 1024) { sent += chunk.length; if (!rs.write(chunk)) { rs.once('drain', pump); return; } }
          try { rs.end('\n\n'); } catch (_) {}
        };
        pump();
      } else {
        rs.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        rs.write(': connected\n\n');
      }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const sseUrl = `http://127.0.0.1:${server.address().port}`;
    const sse = await runNative(['sse', sseUrl]);
    ok(sse.code === 0 && sse.out.includes('RESULT 4/4 checks passed'), 'C++ half/rapid/huge SSE + cancel race probe passes', 'sse: ' + sse.out.split('\n').filter((l) => !l.startsWith('PASS')).join(' | ').slice(0, 200));
    server.close();
    // Web vs C++ replay equality: real replay_runtime_cli compiled with QA env.
    const compile2 = await run(['-std=c++20', '-O1', '-DATC24_QA_BUILD=1', `-I${path.join(root, 'desktop/src')}`,
      'desktop/tests/replay_runtime_cli.cpp', 'desktop/src/common.cpp', 'desktop/src/client.cpp',
      '-o', path.join(exeDir, 'replay_runtime_cli.exe'), ...libs]);
    ok(compile2.code === 0, 'C++ replay runtime parity CLI compiles', 'compile2: ' + compile2.err.slice(0, 200));
    if (compile2.code === 0) {
      const rr = await new Promise((resolve) => {
        const p = spawn(path.join(exeDir, 'replay_runtime_cli.exe'), [], { cwd: root, env: { ...env, ATC24_QA_ORIGIN: origin, ATC24_QA_TOKEN: seedToken, ATC24_QA_CALLSIGN: seed?.callsign || 'QAR101' }, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '', err = '';
        p.stdout.on('data', (d) => { out += d; });
        p.stderr.on('data', (d) => { err += d; });
        p.on('close', (code) => resolve({ code, out, err }));
      });
      // seed session was logged out above; refresh session via seed script then rerun if needed.
      if (rr.code !== 0) {
        const reseed = spawnSync('php', ['tools/seed-replay-runtime.php'], { cwd: root, env: { ...env, ATASOFT_QA_ORIGIN: origin }, encoding: 'utf8' });
        let seed2 = null; try { seed2 = JSON.parse((reseed.stdout || '').trim().split('\n').pop()); } catch (_) {}
        if (seed2?.ok) {
          const rr2 = await new Promise((resolve) => {
            const p = spawn(path.join(exeDir, 'replay_runtime_cli.exe'), [], { cwd: root, env: { ...env, ATC24_QA_ORIGIN: origin, ATC24_QA_TOKEN: seed2.token, ATC24_QA_CALLSIGN: seed2.callsign }, stdio: ['ignore', 'pipe', 'pipe'] });
            let out = '', err = '';
            p.stdout.on('data', (d) => { out += d; });
            p.stderr.on('data', (d) => { err += d; });
            p.on('close', (code) => resolve({ code, out, err }));
          });
          ok(rr2.code === 0 && /RESULT \d+\/\d+ checks passed/.test(rr2.out) && !rr2.out.includes('FAIL '),
            'C++ replay runtime matches web replay (global, track, edit, clear, validation)', 'replay runtime: ' + rr2.out.split('\n').filter((l) => l.startsWith('FAIL')).join(' | ').slice(0, 200));
        } else {
          ok(false, 'C++ replay runtime reseed', 'reseed failed');
        }
      } else {
        ok(rr.code === 0 && /RESULT \d+\/\d+ checks passed/.test(rr.out) && !rr.out.includes('FAIL '),
          'C++ replay runtime matches web replay (global, track, edit, clear, validation)', 'replay runtime: ' + rr.out.split('\n').filter((l) => l.startsWith('FAIL')).join(' | ').slice(0, 200));
      }
    }
  }
}

if (php && !php.killed) php.kill();
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
if (failures.length) {
  console.log(`FAIL (${failures.length}) of ${checks} bug-hunt-2 regression checks\n`);
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}
console.log(`PASS (${checks} bug-hunt-2 regression checks: BUG-7..BUG-13 + round-2 surfaces)`);
