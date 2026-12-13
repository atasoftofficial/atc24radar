# ATASOFT ATC24 Radar 8.9.0 Security Audit

Date: 2026-12-13
Scope: every surface changed between 8.8.0 and 8.9.0, plus the open items carried
from the first security pass.

Reviewed surfaces:

- `api/controllers/Trails.php`, `api/index.php`, `api-replay.php`, `data.php`,
  `api/sse/stream.php`, `sitemap.php`
- `inc/replay-store.php`, `security/waf-rules.php`, `api/.htaccess`
- `src/trafficList.js`, `src/runwayQueue.js`, `src/trafficRules.js`,
  `src/centre.js`, `src/replayScope.js`, `src/flightBoard.js`
- `flightboard.php`
- `desktop/src/common.cpp`, `desktop/src/client.cpp`, `desktop/src/extras.cpp`,
  `desktop/src/runway_queue.cpp`, generated `traffic_rules.h` and
  `runway_data.h`

Committed locally; no push, tag or release was made. This report describes the committed tree.

## Result

- Findings: **8**
- Fixed: **8**
- Open vulnerabilities: **0**
- Accepted design risk: **1** (public replay share links, described at the end)

| # | Severity | Area | Status |
|---|---|---|---|
| 1 | High | Flight-board writer identity spoofing | Fixed |
| 2 | High | Go-around events have no airport ownership | Fixed |
| 3 | High | Centre Mode DOM XSS (list and route panel) | Fixed |
| 4 | Medium | Trail store returns an empty list on lock contention | Fixed |
| 5 | Medium | Guest replay traffic endpoint scans the whole archive | Fixed |
| 6 | Medium | WAF does not mark `/api/goarounds` as POST-only | Fixed |
| 7 | Low/Medium | Desktop SSE reader has no frame-size ceiling | Fixed |
| 8 | Medium | Replay API has no application-level read/write budget | Fixed |

## 1. Flight board trusted the client-supplied `by` name

**Problem.** `flightboard.php` used
`$by = board_key($payload['by'] ?? '')` and then asked the roster whether
*that name* held a controlling position. The roster check was real, but it
proved only that some controller with that name was online. A signed-in
spectator could name any online controller and write or delete that
controller's flight annotations.

**Impact.** Unauthorized amendment or deletion of shared flight-plan data under
another controller's identity; the recorded `by` value also became false
attribution in the UI.

**Location.** `flightboard.php:335-348` (old code around line 333; previous
comment explicitly said the gate proved possession, not identity).

**Fix.** The writer name is now derived only from the authenticated session:
`roblox_name`, with `username` as the fallback. The request body's `by` field is
ignored. The same canonical name is used for the roster claim, so a hand-made
POST cannot borrow another controller's seat. The comment was corrected to say
the gate now proves identity and possession.

**Verification.** `tools/verify-auth.mjs` includes a new case:
`a body-supplied by cannot borrow another controller seat` (PASS). The existing
board save/refuse cases also pass. This was exercised against the local PHP
fixture server, not the live site.

## 2. Go-around events had no airport ownership check

**Problem.** `/api/goarounds` required authentication, CSRF and a rate limit,
but accepted any four-letter airport. `atasoft_radar_tools_goaround_add()` only
appended the event. Nothing tied the event to a controller who actually worked
that airport, and the stored event had no owner.

**Impact.** Any signed-in account could fabricate go-arounds for any airport and
poison the public daily statistics (runway/type/callsign counts).

**Location.** `api/index.php:538-581` (old block around 469-543).

**Fix.** The route now checks a fresh controller roster (age <= 900 seconds). A
claim must be at the posted airport, or be a CTR claim whose published airport
region (`atasoft_auth_airport_group`) matches the posted airport's region. A CTR
at an unrelated centre cannot write another field's statistics. The event stores
the authenticated `user_id` for audit. Failure returns
`403 POSITION_REQUIRED`; the event is not written.

**Verification.** PHP lint passes. The route was reviewed against
`atasoft_auth_claims_for_user()`, `atasoft_auth_airport_group()` and
`atasoft_auth_controllers_age()`. No end-to-end route test was added because its
successful path writes the shared `storage/go-arounds.json` used by the live
installation.

## 3. Centre Mode built panel markup with `innerHTML`

**Problem.** Two Centre renderers inserted feed values directly into HTML.
`renderCentreAirspaceList()` put `currentCallsign(r.id)`, `r.fp.departing`,
`r.fp.arriving`, `r.status`, `r.routeRunway`, `r.routeState` and the aircraft id
in `data-id` into a template. `getCentreRoutePanelHtml()` and `centreRouteShell()`
put callsigns, filed airports, route reasons, go-around text and the aircraft id
into another template. `main.js:3629` assigns the second result with
`innerHTML`.

**Impact.** A malicious or compromised upstream value could execute script in a
signed-in controller's session (DOM XSS), with access to the session's UI and
same-origin APIs.

**Location.** List sink: `src/centre.js` old lines 1721-1731, fixed at
`src/centre.js:1723-1786`. Route-panel sinks: old lines 2257-2324, fixed at
`src/centre.js:2245-2340` (consumed by `src/main.js:3629`).

**Fix.** The traffic rows are built with `document.createElement()` and
`textContent`; the aircraft id uses `row.dataset.id`. The route panel keeps its
layout markup but every dynamic value now goes through the local `escapeHtml()`
helper, including callsigns, filed airports, occupancy callsigns, route reasons,
go-around text and `data-id`. The empty-state message also uses `textContent`.

**Verification.** `node --input-type=module --check` passes. `verify-airspace.mjs`
passes all 86 checks, including the Centre wiring checks. The panel was **not**
opened in a browser in this pass, so a visual check remains for the operator.

## 4. Trail store returned an empty array when the lock was busy

**Problem.** `atasoft_update_trails()` used `flock(..., LOCK_EX | LOCK_NB)`. If
another request held the lock, the whole branch was skipped and the function
returned `[]`, even though the trail file on disk was valid.

**Impact.** Under concurrent polling, a client could receive an empty trails
object and lose every drawn trail for that frame. The file was not corrupted,
but the feed was misleading.

**Location.** `data.php:328-353` (old store block around 282-326).

**Fix.** The function now waits for the short exclusive lock. If the lock file
cannot be opened or the lock cannot be acquired, it reads the existing JSON
without writing and returns its `trails` object. That fallback re-reads briefly
if the JSON is incomplete, instead of returning a half-written document as an
empty trail set. The write path is still exclusive and uses the same store
format.

**Verification.** PHP lint passes. The replay-store verifier covers the separate
replay retention store and passes 11/11. The trail path has no dedicated
concurrency verifier in this repository.

## 5. Guest replay traffic could scan arbitrary archive seconds

**Problem.** `api-replay.php` intentionally keeps `?call=` public for shared
links, but `?traffic=` was also public with no relationship to a shared flight.
A guest could walk timestamps and read every aircraft, pilot name and flight
plan around any second in the retention window.

**Impact.** Unauthenticated archive enumeration and unnecessary database load;
the public share feature exposed more than the shared recording.

**Location.** `api-replay.php:66-89` and `api-replay.php:465-539`.

**Fix.** A guest `?traffic=` request must now include a valid `call=` share that
resolves to a recording inside the retention window, and the requested traffic
range must overlap that recording (60-second tolerance for brackets). Otherwise
the request returns `403 share_required`. An inverted `to` (end before start) is
rejected, and the exact clamped window used by the query is computed once and
used for the share check, so a guest cannot validate one range and read another.
Authenticated controllers keep the unrestricted traffic behaviour. The replay
player now sends the played callsign with its traffic request
(`src/replayScope.js`).

**Verification.** PHP lint passes. `verify-replay-store.php` passes 11/11. No
live guest request was made against the production archive.

## 6. WAF did not treat `/api/goarounds` as POST-only

**Problem.** The endpoint enforces POST itself, but its path was absent from
`security/waf-rules.php`'s `post_only` list, so GET/HEAD reached PHP instead of
being refused at the edge.

**Impact.** Lower-cost probing and a wider request surface than the endpoint
contract allows.

**Location.** `security/waf-rules.php:74-79` (new entry at line 76).

**Fix.** Added `/api/goarounds` to `post_only`. OPTIONS remains allowed for
preflight; POST is still allowed.

**Verification.** `php tools/verify-waf.php`: **136 checks, 0 failed**, including
`GET on the go-around endpoint is 405` and `POST on the go-around endpoint is
allowed`.

## 7. Desktop SSE reader had no frame-size ceiling

**Problem.** `SseStream::read()` appended every network chunk to `buffer` until
it found `\n\n`. A server or proxy that never sent the frame terminator could
grow the buffer without a bound.

**Impact.** Memory exhaustion / crash of the desktop client from a malformed or
hostile stream response.

**Location.** `desktop/src/common.cpp:644`, `:693`, `:708`.

**Fix.** Added an 8 MB frame ceiling. The reader rejects a chunk that would
exceed it and also rejects an over-size buffer after a read, returning an
explicit error instead of allocating further.

**Verification.** `desktop/build.ps1 -Target app` exits 0. The built
`ATC24Radar.exe` started and was still alive after 5 seconds (PID 5500), then
was stopped.

## 8. Replay API lacked application-level rate limits

**Problem.** `api-replay.php` relied on the WAF and session authentication for
volume control. On a host running PHP without the WAF, a signed-in client could
send repeated 300-sample / 1 MB POST batches, and an authenticated or guest
reader could walk the archive rapidly.

**Impact.** Database write amplification, CPU/IO exhaustion and archive
enumeration outside the WAF's budget.

**Location.** `api-replay.php:78-89`.

**Fix.** Added per-IP public-read budget (240/min) and per-account limits:
replay recording 120/min, replay reads 240/min. Limits are checked before body
parsing or archive queries.

**Verification.** PHP lint passes. WAF budget tests still pass; no load test was
run against a live database.

## Other surfaces checked, no finding

- `api/controllers/Trails.php`: callsigns are regex-bounded and unique, the
  range is clamped to 24 hours, limits are integers clamped to 60..3000, and the
  SQL uses placeholders except for the constant, integer limit.
- `sitemap.php`: static page list, airport keys from the project file, and
  status ids validated against `ATASOFT_STATUS_ID_PATTERN`; every output field is
  escaped with `htmlspecialchars(..., ENT_XML1 | ENT_QUOTES, 'UTF-8')`.
- `api/sse/stream.php`: open-stream count, per-app and temporary-access budgets,
  periodic reauthorization, fail-closed authorization errors, bounded hold and
  heartbeat, and stale-session sweeping are present.
- `src/trafficList.js`, `src/runwayQueue.js`, `src/trafficRules.js`: no HTML
  sinks or dynamic code execution; numeric inputs go through finite/clamp
  helpers.
- `desktop/src/runway_queue.cpp` and generated headers: `snprintf` calls are
  size-bounded; generated data is compile-time constant.
- `inc/replay-store.php`: retention and thinning are bounded; a skipped prune is
  retried by the next request, and reads are separately capped by retention.

## Verification summary

| Check | Result |
|---|---|
| `php tools/verify-waf.php` | 136 passed, 0 failed |
| `php tools/verify-replay-store.php` | 11 passed, 0 failed |
| `node tools/verify-traffic-list.mjs` | 61 passed, 0 failed |
| `node tools/verify-runway-queue.mjs` | 34 passed, 0 failed |
| `node tools/verify-port-parity.mjs` | 49 passed, 0 failed |
| `node tools/verify-boundaries.mjs` | 19 passed, 0 failed |
| `node tools/verify-airspace.mjs` | 86 passed, 0 failed |
| `php tools/verify-api.php` | 84 passed, 0 failed |
| `node tools/verify-auth.mjs` | 128 passed, 0 failed |
| `desktop/build.ps1 -Target app` | exit 0 |
| App smoke | alive after 5 s, then stopped |

All listed checks pass. No test result was hidden or suppressed.

## Accepted design risk

`GET /api-replay.php?call=<callsign>` remains public so a controller can hand a
recording to someone without an account. Callsigns and player names are already
public in the live feed, and the guest path is now rate-limited and its traffic
requests are tied to the shared recording. Fully hiding the archive would need a
signed share token, which would break existing `/replay.php?call=...` links and
the documented guest-share behaviour. This was not implemented.
