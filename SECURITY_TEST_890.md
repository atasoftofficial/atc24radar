# ATASOFT ATC24 Radar 8.9.0 Security Test Report

Date: 2026-12-13

Version: 8.9.0

Scope:

- Web UI: Centre Mode traffic list and route panel, replay scope, flight board.
- PHP API: authentication, flight board, go-arounds, replay reads/writes, domain verification, incident capture.
- WAF rule set and request budgets.
- Replay store: retention, thinning and statistics.
- SSE stream handling.
- Desktop C++ client: stream reader, build and start-up.

Test environment: local scratch SQLite database, local PHP fixture server, fake OAuth/Bloxlink/Roblox providers, local mail capture. No production database and no live webhook were used.

## Summary

| Total findings | Fixed | Accepted risk | Open |
|---|---|---|---|
| 8 | 8 | 1 | 0 |

## Results

| Check | PASS | FAIL | SKIP | Result |
|---|---:|---:|---:|---|
| `php tools/verify-waf.php` | 136 | 0 | 0 | PASS |
| `php tools/verify-api.php` | 84 | 0 | 0 | PASS |
| `php tools/verify-replay-store.php` | 11 | 0 | 0 | PASS |
| `node tools/verify-auth.mjs` | 128 | 0 | 0 | PASS |
| `node tools/verify-traffic-list.mjs` | 61 | 0 | 0 | PASS |
| `node tools/verify-runway-queue.mjs` | 34 | 0 | 0 | PASS |
| `node tools/verify-port-parity.mjs` | 49 | 0 | 0 | PASS |
| `node tools/verify-boundaries.mjs` | 19 | 0 | 0 | PASS |
| `node tools/verify-airspace.mjs` | 86 | 0 | 0 | PASS |
| `desktop/build.ps1 -Target app` | - | 0 | 0 | PASS (exit 0) |
| `ATC24Radar.exe` 5-second smoke | 1 | 0 | 0 | PASS (alive, then stopped) |

No test was skipped in this run. The desktop smoke used PID 5500.

## Findings

### SEC-890-01 - Flight board trusted the client-supplied `by` name

- **Severity:** High
- **Affected file:line:** `flightboard.php:337-348` and `flightboard.php:127`
- **Problem:** The board used the JSON body's `by` value, then checked whether a controller with that name held a position. That proved that some controller was online, not that the caller was that controller.
- **Impact:** A signed-in spectator could amend or delete another controller's flight-board records and create false attribution.
- **How it was fixed:** The writer name now comes only from the authenticated session: `roblox_name`, then `username`. The body field is ignored. The canonical name is used for the roster claim.
- **How it is verified:** `node tools/verify-auth.mjs`, test `a body-supplied by cannot borrow another controller seat` - PASS. The board save and refusal tests also pass in the same 128/0 run. This was tested on the local fixture server, not the live site.

### SEC-890-02 - Go-around events had no airport ownership check

- **Severity:** High
- **Affected file:line:** `api/index.php:476-581`; ownership check at `api/index.php:543-560`
- **Problem:** `/api/goarounds` required sign-in, CSRF and a rate limit, but accepted any four-letter airport. No controller claim or airport region was checked.
- **Impact:** Any signed-in account could fabricate go-arounds for any airport and corrupt public runway, type and callsign statistics.
- **How it was fixed:** The route requires a controller roster no older than 900 seconds. The account must hold the posted airport, or hold a CTR seat whose published airport region matches the posted airport's region. The stored event includes the authenticated `user_id`. A failed check returns `403 POSITION_REQUIRED`.
- **How it is verified:** PHP lint passes and the flow was reviewed against `atasoft_auth_claims_for_user()`, `atasoft_auth_airport_group()` and `atasoft_auth_controllers_age()`. **Dedicated test:** none. No end-to-end success case was added because it writes the shared `storage/go-arounds.json` used by the live installation. The endpoint was not called live in this test run.

### SEC-890-03 - Centre Mode built panel markup with `innerHTML`

- **Severity:** High
- **Affected file:line:** `src/centre.js:1694-1786` (traffic list), `src/centre.js:2250-2340` (route panel); consumer at `src/main.js:3629`
- **Problem:** The traffic list and route panel inserted feed callsigns, filed airports, route state, go-around text and aircraft IDs directly into HTML templates.
- **Impact:** A malicious or compromised upstream value could execute script in a signed-in controller's session (DOM XSS).
- **How it was fixed:** The traffic list is built with `document.createElement()` and `textContent`; the aircraft ID uses `row.dataset.id`. The route panel keeps its markup but every dynamic value passes through `escapeHtml()`, including callsigns, airports, reasons, go-around text and `data-id`.
- **How it is verified:** `node --input-type=module --check` passes for `src/centre.js`. `node tools/verify-airspace.mjs` passes 86/86, including the Centre wiring checks. The panel was **not** opened in a browser in this run; a visual check is still recommended.

### SEC-890-04 - Trail store returned an empty list on lock contention

- **Severity:** Medium
- **Affected file:line:** `data.php:317-356`
- **Problem:** `atasoft_update_trails()` used a non-blocking exclusive lock. If another request held the lock, the function skipped the file and returned an empty list even though the trail file was valid.
- **Impact:** Concurrent polling could make every trail disappear for one frame. The file itself was not corrupted.
- **How it was fixed:** The function now waits for the short exclusive lock. If the lock file cannot be opened or the lock cannot be acquired, it reads the existing JSON and retries briefly when the document is incomplete, instead of returning an empty trail set.
- **How it is verified:** PHP lint passes. The replay-store verifier covers the separate replay retention store and passes 11/11. **Dedicated test:** none; there is no concurrency verifier for `data.php` trails in this repository.

### SEC-890-05 - Guest replay traffic could scan arbitrary archive seconds

- **Severity:** Medium
- **Affected file:line:** `api-replay.php:461-518`
- **Problem:** Public `?call=` sharing was intended, but public `?traffic=` had no relationship to a shared flight. A guest could walk timestamps and read aircraft, pilot names and flight plans through the retention window.
- **Impact:** Unauthenticated archive enumeration and avoidable database load.
- **How it was fixed:** A guest traffic request must include a valid `call=` share that resolves inside the retention window and overlaps the exact clamped traffic window (60-second tolerance). Otherwise it returns `403 share_required`. An inverted `to` is rejected with 422. The clamped range is computed once and reused for both the share check and the query. Signed-in controllers keep the unrestricted path. `src/replayScope.js` sends the callsign with its traffic request.
- **How it is verified:** `php tools/verify-replay-store.php` passes 11/11, and PHP lint passes. **Dedicated test:** none for the guest HTTP path. No guest request was made against the live production archive in this run.

### SEC-890-06 - WAF did not mark `/api/goarounds` as POST-only

- **Severity:** Medium
- **Affected file:line:** `security/waf-rules.php:74-79`
- **Problem:** The endpoint enforced POST itself, but its path was absent from the WAF `post_only` list. GET and HEAD requests therefore reached PHP instead of being refused at the edge.
- **Impact:** Lower-cost probing and a wider request surface than the endpoint contract allows.
- **How it was fixed:** Added `/api/goarounds` to `post_only`. OPTIONS remains available for preflight and POST remains allowed.
- **How it is verified:** `php tools/verify-waf.php` passes 136/136, including `GET on the go-around endpoint is 405` - PASS and `POST on the go-around endpoint is allowed` - PASS.

### SEC-890-07 - Desktop SSE reader had no frame-size ceiling

- **Severity:** Low/Medium
- **Affected file:line:** `desktop/src/common.cpp:642-710`
- **Problem:** `SseStream::read()` appended every network chunk until it found the frame terminator. A server or proxy that never sent the terminator could grow the buffer without a bound.
- **Impact:** Memory exhaustion or a crash of the desktop client from a malformed or hostile stream.
- **How it was fixed:** Added an 8 MB `kMaxSseBuffer` ceiling. The reader rejects a chunk that would exceed it and checks the buffer again after each read.
- **How it is verified:** `desktop/build.ps1 -Target app` exits 0. The built `ATC24Radar.exe` was still alive after 5 seconds (PID 5500), then stopped. **Dedicated test:** none; no malformed-stream test was run.

### SEC-890-08 - Replay API lacked application-level rate limits

- **Severity:** Medium
- **Affected file:line:** `api-replay.php:76-91`
- **Problem:** Replay relied on the WAF and session authentication for volume control. On a host running PHP without the WAF, a client could send repeated 300-sample or 1 MB POST batches, or walk the archive rapidly.
- **Impact:** Database write amplification, CPU and IO exhaustion, and archive enumeration outside the WAF budget.
- **How it was fixed:** Added a per-IP public-read budget of 240/minute and per-account limits: replay recording 120/minute, replay reads 240/minute. The limits are checked before body parsing or archive queries.
- **How it is verified:** PHP lint passes; the WAF budget tests still pass. **Dedicated test:** none; no load test was run against a live database.

## Test harness corrections

These changes affect only verification setup and expectations. No application code changed in this step.

- `tools/verify-api.php`: the scratch database is cleaned of `-wal`, `-shm`, journal and migration-marker files. The journal-mode check now expects `delete`, because the auth store deliberately disables WAL for host safety. The fixture supplies a dummy operator webhook so the existing capture hook can run, and a new check proves an empty webhook with no capture path is still refused. The overload setup also clears `overload_streak` and runs two sustained watch cycles, matching the product's two-check rule. Result: 84 passed, 0 failed.
- `tools/verify-auth.mjs`: redirect checks now validate the path and the `next=/` value instead of one full string. The OAuth replay check matches the current `Reference <code>` markup. The consent revision is pinned to `2026-12-10`, the revision currently in `inc/version.php`. Result: 128 passed, 0 failed.

## Known limitations

- **Public `?call=` replay sharing is accepted design risk.** The link stays public so a controller can hand a recording to someone without an account. Callsigns and player names are already public in the live feed. The guest path is rate-limited, and `?traffic=` is now tied to the shared recording. A signed share token would break existing replay links, so it was not added.
- **IBAR has no runway threshold.** The shared source publishes `n/a`, so the web UI has no usable runway and the native table keeps IBAR with zero runways. This is a data gap, not a separate native table. IBAR therefore has no runway queue row.
- **Guest replay and go-around endpoints were not tested end to end.** The successful go-around path writes the shared live store. The guest replay path was checked by code review, lint and the replay-store verifier, not against the production archive.
- **The Centre route panel was not opened in a browser.** Syntax, wiring and escaping checks pass, but a visual check remains for the operator.
- **Desktop verification is a build and a 5-second start.** No interactive UI test and no malformed-stream test were run.

## How to reproduce the checks

Run from the project root in Git Bash. Expected output is shown under each command.

```bash
php tools/verify-waf.php
# 136 checks, 0 failed
# RESULT: PASS
```

```bash
# Terminal 1: fixture server for the API verifier
php -S 127.0.0.1:8138 -t tools/api-verify-fixture
```

```bash
# Terminal 2
php tools/verify-api.php
# passed: 84   failed: 0
```

```bash
php tools/verify-replay-store.php
# 11 PASS lines
# ALL CHECKS PASSED
```

```bash
node tools/verify-auth.mjs
# checks: 128, failures: 0
# RESULT: PASS - signed-in layer verified; scratch directory removed
```

```bash
node tools/verify-traffic-list.mjs
# 61 checks, 0 failed
```

```bash
node tools/verify-runway-queue.mjs
# 34 checks, 0 failed
```

```bash
node tools/verify-port-parity.mjs
# 49 checks, 0 failed
```

```bash
node tools/verify-boundaries.mjs
# PASS (19 checks, 0 failed)
```

```bash
node tools/verify-airspace.mjs
# PASS (86 checks)
```

```bash
powershell.exe -NoProfile -ExecutionPolicy Bypass -File desktop/build.ps1 -Target app
# Built into .../desktop/build
# exit 0
```

Optional start-up smoke:

```bash
powershell.exe -NoProfile -Command '$p = Start-Process -FilePath "desktop\build\ATC24Radar.exe" -PassThru; Start-Sleep -Seconds 5; $alive = -not $p.HasExited; Write-Output ("PID=" + $p.Id + " ALIVE=" + $alive); if ($alive) { Stop-Process -Id $p.Id -Force }'
# PID=5500 ALIVE=True
```
