# V10 Turn 14 — Real GUI repro evidence

Date: 2026-12-21
Host: Windows workstation (locked session; GUI driven with posted Win32 messages + QA offscreen capture hooks)
Build under test: `desktop/build-qa/ATC24Radar.exe` (`-Target all-qa`, hooks compiled only with `ATC24_QA_BUILD=1`)
Mock origin: local Node server on `http://127.0.0.1:8126` (`/api-state.php`, `/api/sse/acft-data`, `/guide.php`)
Repro script: `desktop/tests/run-gui-repros.mjs` (Win32 driver helper: `desktop/tests/gui_driver_cli.cpp`)
Raw results: `docs/v10-shots/turn14-gui-repro-results.json`
Screenshots: `docs/v10-shots/turn14-renderer-{before,after}{,-webview}.png`, `docs/v10-shots/turn14-seat-{before,after}.png`

Command:

```
node desktop/tests/run-gui-repros.mjs
```

Optional flags: `--build` (rebuilds QA target first), `--keep-temp` (keeps the per-run capture folder for inspection).
The script checks port 8126, compiles the driver into `%TEMP%`, backs up
`HKCU\Software\ATASOFT\ATC24 Radar`, sets `NotifyClaim=0` for the locked-session run only, and restores the backup in its `finally` block.
Product sources contain no test code; the QA hooks are guarded by `#ifdef ATC24_QA_BUILD`.

## 1. WebView2 renderer kill recovery

- Panel: BROWSER tab, real `http://127.0.0.1:8126/guide.php` page loaded inside the embedded WebView2.
- Renderer processes were found through the process tree and killed with `TerminateProcess` (not a simulated WebView call).
- Kill trials: **3**, all on the same running app instance:

| Trial | Killed renderer PID | New renderer PID | Recovery time | guide.php GET after kill | beacons after kill | App alive / hung | UI ping avg / max (ms) | Ping timeouts |
|---|---|---|---|---|---|---|---|---|
| 1 | 12144 | 30912 | 1809 ms | 1 | 2 | yes / 0 | 61.59 / 81.45 | 0 |
| 2 | 30912 | 30168 | 1886 ms | 1 | 2 | yes / 0 | 74.67 / 98.50 | 0 |
| 3 | 30168 | 19996 | 1871 ms | 1 | 2 | yes / 0 | 71.72 / 94.73 | 0 |

- Result consistency: **3/3 recovered with the same outcome** — one new renderer process per kill, the guide page requested again once, two page beacons received again, app window alive (`WM_NULL` ping answered), no crash, no hang, no retry loop.
- Recovery time: **1809 / 1886 / 1871 ms** (mean 1855 ms), measured from the kill to the moment a new renderer PID, the new `guide.php` request and the page beacons are all present.
- Before: `turn14-renderer-before.png` (native SHIFT/BROWSER 1440x900 frame) and `turn14-renderer-before-webview.png` (WebView2 `CapturePreview`, 646x592, QA Guide Page).
- After the 3 kills: `turn14-renderer-after.png` (1440x900) and `turn14-renderer-after-webview.png` (646x592, same QA Guide Page). The two webview PNGs are byte-identical (18693 bytes each), confirming the pane rendered the same page again after recovery.

## 2. STM/ATC seat change (same session)

- Seats: `IRFD_TWR` → `IRFD_GND` through a real `/api-state.php` answer delayed by 2000 ms (polled by the running app).
- Network call: **2009 ms** (mock request log `start` → `end`). The response was received while the UI thread kept running.
- UI label update: **892 ms** after the delayed HTTP response completed (`position` trace line), trace labels: `IRFD_GND`. The after-frame shows the `POSITION CLAIM — You are now IRFD_GND` toast and the updated seat.
- UI responsiveness during the slow call (50 `SendMessageTimeout(WM_NULL)` samples over the call window):
  - avg **72.16 ms**, p95 **88.2 ms**, max **97.2 ms**, timeouts **0**
  - idle baseline before the call: avg 69.27 ms, p95 81.66 ms, max 81.66 ms (15 samples)
  - if the 2009 ms network call ran on the UI thread, these samples would be blocked for ~2 s; they are not.
- UI tick thread: **32 ticks** during the call window, maximum gap **391 ms** (vs 3 s poll interval).
- Frame time (12-frame benchmark, `ATC24_BENCH_FRAMES=12`, radar view): **57.36 ms/frame before**, **51.98 ms/frame after** the seat change; no freeze spike.
- Screenshots: `turn14-seat-before.png` (IRFD_TWR), `turn14-seat-after.png` (IRFD_GND + toast).

## 3. SSE during the swap

- SSE connection before single seat change: 1 connection (id 1), active, closed 0.
- After single seat change: still **connection id 1**, active 1, closed 0, `firstClosedAt=0`.
- After all 10 burst/overlap seat changes: still **connection id 1**, active 1, closed 0, reconnects 0.
- Result: **SSE did not drop or reconnect during any seat change.**
- Forced-drop drill (server closed the SSE socket): the app reconnected in **776 ms** as connection id 2; app alive.

## 4. Rapid back-to-back and overlapping double seat changes

Each case changed the seat in the mock `/api-state.php`; the script waited for the app's `position` trace to show the final seat and checked liveness/hung state.

Rapid back-to-back (5/5, no pause between changes):

| # | Transition | Settle time | Trace observed | Max tick gap | App alive / hung |
|---|---|---|---|---|---|
| 1 | IRFD_GND → IRFD_APP | 2497 ms | yes | 375 ms | yes / 0 |
| 2 | IRFD_APP → IRFD_DEL | 2756 ms | yes | 297 ms | yes / 0 |
| 3 | IRFD_DEL → IRCC_CTR | 2876 ms | yes | 265 ms | yes / 0 |
| 4 | IRCC_CTR → IRFD_TWR | 2617 ms | yes | 375 ms | yes / 0 |
| 5 | IRFD_TWR → IRFD_GND | 3285 ms | yes | 281 ms | yes / 0 |

Overlapping double changes (two `/api-state.php` answers racing each other, 5/5):

| # | Pair | Final seat | Settle time | UI ping avg / p95 / max (ms) | Timeouts | Max tick gap | App alive / hung |
|---|---|---|---|---|---|---|---|
| 1 | IRFD_DEL + IRCC_CTR | IRCC_CTR | 2874 ms | 56.66 / 70.20 / 76.36 | 0 | 282 ms | yes / 0 |
| 2 | IRCC_CTR + IRFD_TWR | IRFD_TWR | 2561 ms | 58.98 / 75.40 / 75.70 | 0 | 281 ms | yes / 0 |
| 3 | IRFD_TWR + IRFD_GND | IRFD_GND | 2681 ms | 49.99 / 74.99 / 75.99 | 0 | 375 ms | yes / 0 |
| 4 | IRFD_GND + IRFD_APP | IRFD_APP | 2680 ms | 54.39 / 76.09 / 78.17 | 0 | 391 ms | yes / 0 |
| 5 | IRFD_APP + IRFD_DEL | IRFD_DEL | 2738 ms | 57.22 / 82.43 / 87.67 | 0 | 282 ms | yes / 0 |

- No crash, no freeze, no hang (`IsHungAppWindow=0`, `WM_NULL` pings answered) after either burst.
- Final window health: pid 28656, client 1440x900, alive, hung=0.

## 5. Script check output and final gates

`node desktop/tests/run-gui-repros.mjs` → **20/20 checks passed, 0 failures**.

| Gate | Result |
|---|---|
| `verify-*.mjs` loop | **109 files pass, 0 fail** |
| `php tools/verify-replay-v10.php` | **rc=0**, `PASS (replay v10 checks)` |
| `desktop/tests/run-parity-tests.ps1` | **rc=0**, `95 checks, 0 failure(s)` |
| `desktop/build.ps1 -Target all` | **rc=0**, product EXEs built into `desktop/build` |
| QA hook scan | `build/ATC24Radar.exe` clean; `build-qa/ATC24Radar.exe` has `ATC24_QA_TRACE`/`capture.req`; all other EXEs clean in both folders |

## Limits

- The workstation was locked during the run, so GUI input was posted with Win32 messages and screenshots come from the QA offscreen frame capture + WebView2 `CapturePreview` (the WebView2 child HWND is not part of the Direct2D offscreen target).
- In the locked session Windows shell notifications crash the process (`0xC000041D` in `Shell_NotifyIcon`). The script temporarily sets `NotifyClaim=0` for the test run and restores the user's registry key afterwards; the seat-change UI/network/SSE paths are unchanged.
- Real installer/foreground screenshot remains blocked by the locked session and pending UAC prompts (from earlier turn); not part of this turn's GUI repro run.
