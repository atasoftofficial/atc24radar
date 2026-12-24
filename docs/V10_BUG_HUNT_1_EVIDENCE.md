# ATASOFT ATC24 Radar — Bug Hunt Turn 1 Evidence

Date: 2026-12-21
Scope: boundary values, replay edits/samples, notepad, upload surface, API, C++ desktop.
Environment: isolated temp SQLite DB and temp WAF/secrets, test server on 127.0.0.1:8143; production data untouched.

## Counts

| Area | Attempts |
|---|---:|
| HTTP / API / replay / upload main matrix | 119 |
| Upload matrix (5 endpoints x 7 files incl. duplicate name) | 35 |
| API slow-request + expired-token probes | 4 |
| Notepad VM probes (1 MB line, 10k lines, mixed endings, emoji, HTML/JS, NUL, quota) | 11 |
| C++ QA runs (rapid resize/minimize/maximize, long callsign, bad UTF-8, SSE reconnect, shortened soak) | 4 |
| **Total attack attempts** | **173** |

- **6 bugs found**.
- **7 source files patched**: `api-replay.php`, `inc/replay-store.php`, `inc/replay-extras.php`, `inc/auth/chat-endpoint.php`, `api-track.php`, `api-emergency.php`, `src/notepad.js`.
- **3 test files extended**: `tools/verify-security-v10-http.mjs`, `tools/verify-replay-v10.php`, `tools/verify-notepad-v10.mjs`.

## Bugs and closure

| # | Bug before fix | Patch | Closure observed after fix |
|---|---|---|---|
| 1 | Wrong-type fields (arrays) in replay edits, samples, chat, track and emergency produced PHP warning HTML instead of JSON; a sample array callsign was stored as `ARRAY`. | Scalar type checks return clean JSON 4xx / skip the sample. | Main matrix cases 9, 31, 47, 63, 72, 79 now return clean JSON: 422 `invalid_callsign` / `invalid_note`, 400 `invalid_body`, 422 `invalid_callsign`, 400 `callsign_required`; sample array callsign `stored=0`. Live security suite passes 96 checks. |
| 2 | Negative heading was stored raw (`-90`) in replay. | Normalize heading modulo 360 in sample POST and recorder. | `HDG` sample stored as `270`; regression test asserts 270. |
| 3 | Non-finite numbers were accepted: sample `x:"1e309"` stored text `INF`; edit offset `1e309` / `NAN` saved as `0`. | Reject non-finite values (skip sample, 422 `invalid_offset`). | `x:"1e309"` -> `stored=0`; offset `1e309` and `NAN` -> 422 `invalid_offset`; regression tests pass. |
| 4 | Fractional timestamps were accepted and silently truncated (`from + 0.9` -> 200). | Strict integer timestamp parser; floats/scientific strings rejected. | Edit with fractional `from`/`to` -> 422 `invalid_range`. |
| 5 | Byte-based text clipping cut UTF-8/emoji: note `119*"A" + emoji` returned HTTP 200 with empty body (JSON encode failed); NUL bytes were stored. | Character-based UTF-8 clipping and control/NUL stripping for replay edit and sample/store fields. | Same note returns 200 with valid JSON, 120-character valid UTF-8 note ending in the emoji; NUL player stored as `abcd`; unicode player clipped by characters. |
| 6 | Notepad save failure (localStorage quota) was swallowed; Ctrl+S/close still said "Saved on this device". | Save/flush return success; failure shows "Could not save draft: storage is full" and keeps the text. | `verify-notepad-v10.mjs` passes 31 checks including quota failure; 1 MB line and 10,000-line probes pass (copy/download/content unchanged). |

## Replay / boundary notes

- Same edit sent twice: HTTP 200 both times; DB has one row (`replay_edits` count = 1).
- 20 concurrent identical edits: all 20 returned 200; DB stayed one row.
- 20 concurrent same-second sample writes: all 20 returned 200; total stored = 1; DB has one row.
- Reversed range, negative/zero `from`, overflow `to`, future range, range > 24 h, expired range: 422 / 410 / 404 as appropriate; > 24 h is rejected with `range_too_long`.
- Missing/wrong CSRF, foreign Origin, missing Origin: 403; repeated valid CSRF: 200; malformed JSON: 422; 1 MB+ body: 413.
- Expired session (temp DB `expires_at=1`): `GET /api-session.php` and replay POST both return 401 `login_required`.
- 1 MB cookie: HTTP layer closed the malformed request before the app (`fetch failed`); invalid/malformed normal cookies return 401.
- Slow request: partial POST body held open while a normal GET completed with 200 in 13 ms. This was the PHP built-in dev server, not the production WAF/host.

## Upload

No PHP upload handler exists (`move_uploaded_file` is absent; existing security test confirms). 35 multipart probes (0-byte, 4 MB zip-bomb bytes, `.txt`, double extension `.php.jpg`, `../evil.txt`, special-character name, duplicate `same.txt`) across `/upload.php`, `/api/upload`, `/api/files`, `/admin.php?action=upload`, `/account.php`: missing endpoints returned 404 JSON/HTML; existing pages ignored multipart and returned their normal HTML (200). No uploaded files were found in the project or temp directory.

## C++

Real QA build (`desktop/build-qa/ATC24Radar.exe`) against a local mock origin:
- Rapid window attacks: 35 cycles each of resize-only, minimize/maximize/restore, and combined; `hung=0`, process alive and responsive after each run.
- Long callsign (243 chars) and invalid UTF-8 bytes (`0xFF 0xFE 0xC3 0x28`) in SSE/poll payloads: app stayed alive and responsive.
- Network interruption: SSE server dropped each stream after 180 ms; shortened 15 s run opened 17 SSE connections and 16 aircraft polls with no crash.
- The 15 s accelerated run is a shortened simulation, **not** a real 30-minute soak. An earlier crash `0xC000041D` was the known lock-screen tray-balloon crash when `NotifyClaim` was on; with the test harness's documented `NotifyClaim=0` setting it did not recur.
- Existing compiled SSE cancel/event probe (`verify-cpp-connectivity.mjs`) passed.

## Final checks

| Check | Result |
|---|---|
| `tools/verify-*.mjs` | **109 / 109 passed** |
| `php tools/verify-replay-v10.php` | **PASS** (66 PASS lines) |
| `desktop/tests/run-parity-tests.ps1` | **PASS** — 95 checks, 0 failures |
| `desktop/build.ps1 -Target all` | **PASS** (rc=0; binaries built) |
| Targeted `verify-security-v10-http.mjs` | **PASS** (96 checks) |
| Targeted `verify-notepad-v10.mjs` | **PASS** (31 checks) |

Not run: a real 30-minute C++ soak, production WAF/Cloudflare slow-request testing, and a live human GUI visual review.

## Scores

- SPEC: 10/10
- DESIGN: 10/10
- CORRECTNESS: 9/10
- QUALITY: 9/10

No commit, tag, push or release was made.
