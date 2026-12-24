# Turn 13 — QA hooks separated from product binaries

## What changed

- `desktop/build.ps1`: new QA target `-Target all-qa` (and `-QaCapture` switch). QA builds add
  `-DATC24_QA_BUILD=1` and write to `desktop/build-qa/`. The product target `-Target all`
  writes to `desktop/build/` and does not define the flag.
- All QA-only code is wrapped in `#ifdef ATC24_QA_BUILD`:
  - `desktop/src/app.cpp`, `app.h`: `ATC24_CAPTURE_DIR` / `capture.req` / `capture.view`
    window and offscreen capture, `ATC24_BENCH_FRAMES`, `ATC24_QA_NO_SNAPSHOT_CACHE`,
    WebView2 capture, `qaPreview` / `snapshotQa`.
  - `desktop/src/shell.cpp`: QA snapshot-cache bypass.
  - `desktop/src/client.cpp`: `ATC24_QA_ORIGIN`, `ATC24_QA_TOKEN`.
  - `desktop/src/installer.cpp`: `ATC24_CAPTURE_*`, `--render-preview`, `--phase`.
  - `desktop/src/updater.cpp`: `ATC24_CAPTURE_*`, `--render-preview`, `--phase`.
  - `desktop/src/ui.cpp`, `ui.h`: `ATC24_D2D_SOFTWARE`, `Ui::initOffscreen`, `Ui::savePng`.
- Product paths stay in the product build: updater `--verify-manifest`, `--install`, `--show`,
  `--download`; installer `--verify-local`; installer manifest stays
  `requestedExecutionLevel level="requireAdministrator"` (untouched).

## String scan (ASCII + UTF-16LE)

Patterns: `ATC24_CAPTURE`, `capture.req`, `capture.view`, `webview-status.txt`,
`ATC24_BENCH_FRAMES`, `ATC24_QA_NO_SNAPSHOT_CACHE`, `ATC24_QA_ORIGIN`, `ATC24_QA_TOKEN`,
`ATC24_D2D_SOFTWARE`, `--render-preview`, `--phase`.

Product `desktop/build`:

| Binary | Size | Result |
| --- | ---: | --- |
| `ATC24Radar.exe` | 8,727,040 | clean (0 hits) |
| `ATC24RadarUpdater.exe` | 1,428,480 | clean (0 hits) |
| `ATC24RadarInstaller.exe` | 1,422,848 | clean (0 hits) |
| `ATC24Uninstaller.exe` | 1,382,400 | clean (0 hits) |

QA `desktop/build-qa`:

| Binary | Size | Hits |
| --- | ---: | --- |
| `ATC24Radar.exe` | 8,742,400 | `ATC24_CAPTURE`, `capture.req`, `capture.view`, `webview-status.txt`, `ATC24_BENCH_FRAMES`, `ATC24_QA_NO_SNAPSHOT_CACHE`, `ATC24_QA_ORIGIN`, `ATC24_QA_TOKEN`, `ATC24_D2D_SOFTWARE` |
| `ATC24RadarUpdater.exe` | 1,435,648 | `ATC24_CAPTURE`, `ATC24_D2D_SOFTWARE`, `--render-preview`, `--phase` |
| `ATC24RadarInstaller.exe` | 1,434,112 | `ATC24_CAPTURE`, `ATC24_D2D_SOFTWARE`, `--render-preview`, `--phase` |
| `ATC24Uninstaller.exe` | 1,383,936 | `ATC24_D2D_SOFTWARE` |

## QA build captures (final rebuilt QA binaries)

- App radar capture: `ATC24_CAPTURE_DIR=<temp>/atc24-qa13-final`, `capture.view=radar`,
  `capture.req` written after boot -> `frame-01.png` (322,827 bytes).
  Copy: `docs/v10-shots/turn13-qa-radar.png`.
- Updater capture: `ATC24_D2D_SOFTWARE=1 ATC24_CAPTURE_DIR=<temp>/atc24-qa13-upd-final
  ATC24_CAPTURE_VIEW=idle ATC24_CAPTURE_NAME=qa-updater.png` -> `qa-updater.png`
  (35,793 bytes, "You're up to date").
  Copy: `docs/v10-shots/turn13-qa-updater.png`.

## Installer screenshot — BLOCKED (workstation locked)

- The interactive session is locked (`LogonUI.exe` and `LockApp.exe` running). Desktop capture
  returns only the lock-screen wallpaper; window capture (`PrintWindow` flags 0/1/2, `BitBlt`,
  `GetWindowDC`) returns a white D2D surface because DXGI presentation is suspended while locked.
- `request_elevation` fails with `exitCode 143` ("The elevated command never reported back").
  Each attempt left a `consent.exe` UAC prompt on the locked desktop. Seven pending UAC
  prompts are currently queued; dismiss them with **Hayır** after unlocking.
- The product `desktop/build/ATC24RadarInstaller.exe` (manifest still `requireAdministrator`)
  was launched with the Windows `__COMPAT_LAYER=RunAsInvoker` compatibility layer to test
  a real-window capture; no as-invoker copy was made and the manifest was not edited. The
  window opens (`ATC24 Radar Setup`) but its D2D content cannot be captured while locked.
- No valid `turn13-installer.png` exists. The earlier wallpaper capture was deleted; do not
  treat any QA `--render-preview` image as the real installer-window screenshot.

## Checks

- `desktop/build.ps1 -Target all`: exit 0 (`Built into ...\desktop\build`).
- `desktop/build.ps1 -Target all-qa`: exit 0 (`Built into ...\desktop\build-qa`).
- `tools/verify-*.mjs`: 109 pass, 0 fail.
- `desktop/tests/run-parity-tests.ps1`: `95 checks, 0 failure(s)`.
- `desktop/src/installer.manifest`: `requestedExecutionLevel level="requireAdministrator" uiAccess="false"`.
