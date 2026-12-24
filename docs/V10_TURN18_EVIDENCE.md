# v10 — Turn 18 evidence (ATIS dark restyle, C++ live traffic / zoom / badge, git history purge)

Date: 2026-12-21/22. No commit, no tag, no push, no release was made in this turn.
All changes are in the working tree on top of `a2d6293` (main).

## 0. Status first

### What changed this turn
| Area | Change |
| --- | --- |
| `atis.php` | Loads only the radar stack `public/style.css` + `public/style-v10-redesign.css` + rewritten `public/style-atis.css`; drops `style-planner.css`, `style-gold.css`, `style-public.css`. Body is `class="at-body" data-radar-mode="transparent" data-surface-map="transparent"`, `theme-color #060814`. |
| `public/style-atis.css` | Fully rewritten in the radar v10 language (scope backdrop, gold accent, dark `--v10-surface` cards, mono ATIS text, styled inputs/buttons, mobile rules). |
| `desktop/src/pages.cpp` | `drawTracked` (A/C counter page, was "TRACKED TRAFFIC" reading only `/api-track`) now renders the web's **Live traffic** list: every aircraft from the live feed, ranked EMERGENCY → CONFLICT → APPROACH → ON GROUND → EN ROUTE then distance from the field, columns PRIORITY / CALLSIGN / TYPE / ALT / GS / HDG / ROUTE / (SQK) / DIST, clickable rows (`ac:<key>`), live counter `N aircraft · age · SSE|POLL`, and keeps "Most Tracked Aircraft" as a second block. Page title `LIVE TRAFFIC`. After audit: the whole page scrolls with the wheel (`scrollTraffic`), compact header (no duplicate "Live traffic" heading inside the pane), dead "+N more" / off-screen early-return paths removed. |
| `desktop/src/shell.cpp` | Nav label `TRAFFIC` (was `TRACKED`), tooltip "open live traffic". |
| `desktop/src/app.h` | `float scrollTraffic = 0;` |
| `desktop/src/app.cpp` | QA capture views `traffic` (page 12, split 42/58) and `atcs` (page 13, split 42/58); page 12 activity text "Browsing the live traffic list"; page 12 wheel branch in `App::wheel` (split pane or page mode, before the radar zoom fallback); QA capture keeps the traffic/atcs workspace after the frame so a following wheel reaches the real scroll (QA build only). |
| `desktop/tests/gui_driver_cli.cpp` | New `wheel <pid> <x> <y> <delta> [count]` command (posts real `WM_MOUSEWHEEL` at a client point). |
| `desktop/build*/` | QA build (`all-qa`) and release build (`all`, `desktop/build/ATC24Radar.exe`) rebuilt with `desktop/build.ps1` after the last source edit. |
| `docs/V10_TURN18_EVIDENCE.md`, `docs/v10-shots/turn18-*`, `screenshots/*` | Evidence added. |

### What remains (see also section 5/6)
- Force-push of the rewritten history (NOT done; Doruk's step).
- Rotate/regenerate the two Discord webhooks in Discord: they were public in the old history; rewriting history does not un-leak them.
- Release exe was compiled and linked; the runtime proof (live traffic, zoom, badge) was made with the QA capture build (`ATC24_QA_BUILD=1`, same sources) against the real local dev server. The release exe has no QA hook and was not driven against production.
- C++ embedded WebView2 ground page (`pages.cpp` page 22) did not produce a webview capture in headless QA runs (`webviews: []`); the ground screenshot `turn18-after-cpp-ground.png` shows the native Direct2D layout renderer, not the embedded page.
- C++ frequency strip exists in the ATIS board and emergency overlays; there is no separate C++ airport-overview page that lists sibling TWRs like the web airport panel. The sibling TWRs are visible in the Online ATCs page as separate TWR cards.
- Web design items 1–8 evidence screenshots come from turn 17 (`turn17-*.png`); this turn re-verified the code and kept the items intact. Only ATIS and the C++ files above changed this turn.

## 1. A1 — ATIS page dark radar theme

Root cause: `atis.php` loaded `public/style-public.css` last, which redefined `--bg/--panel/--panel-deep/--accent/...` on `body.public-body` to the light paper palette (`#f3efe6`, `#fffdf8`).

Computed values (Playwright, real dev server `http://127.0.0.1:8171`):

| Page | Before `body` / `html` background-color | After `body` / `html` background-color |
| --- | --- | --- |
| Radar `/` | `rgb(6, 8, 20)` / `rgb(6, 8, 20)` | `rgb(6, 8, 20)` / `rgb(6, 8, 20)` |
| ATIS 1440 | `rgb(243, 239, 230)` / same | **`rgb(6, 8, 20)` / `rgb(6, 8, 20)`** |
| ATIS 390 | `rgb(243, 239, 230)` / same | **`rgb(6, 8, 20)` / `rgb(6, 8, 20)`** |

ATIS background-image after: `radial-gradient(circle at 50% 0%, rgba(124, 255, 178, 0.055) …` (radar-green scope glow), body color `rgb(232, 238, 245)` (v10 ink).

Token equality ATIS vs radar (computed `getComputedStyle`):
`--bg #060814`, `--panel #11142a`, `--panel-deep #08091a`, `--accent #8b7dff`, `--accent-2 #4fd6ff`, `--text #f2f2fb` — all equal. ATIS also has the v10 tokens `--v10-amber #e5a93c`, `--v10-surface #0a1017`, `--v10-line #1c2733`.

Sampled surfaces after (1440): `.at-bar` bg `rgb(10, 16, 23)`, `.at-item` bg `rgb(10, 16, 23)`, `.at-item-text` bg `rgb(5, 8, 12)` mono, `.at-search-input` bg `rgb(5, 8, 12)` with gold `rgb(229, 169, 60)` border, `.public-open` gold bg `rgb(229, 169, 60)` / ink `rgb(10, 8, 3)`, `.public-page-head` transparent.

State matrix (computed, `after-atis-states.json`): every state at 1440 and 390 has `overflowX: 0`, `paperSurfaces: []`, `defaultControls: []`, `bodyBg rgb(6, 8, 20)`.

| State | 1440 | 390 |
| --- | --- | --- |
| data (23 airports) | overflowX 0, items 23 | overflowX 0, items 23 |
| filter `IRFD` | overflowX 0, items 1 | overflowX 0, items 1 |
| no match `ZZZZ` | overflowX 0, items 0, empty text | overflowX 0, items 0 |
| empty (no data from feed) | overflowX 0, items 0 | overflowX 0, items 0 |
| long text (180-char token) | overflowX 0, items 1 | overflowX 0, items 1 |
| many (14 airports) | overflowX 0, items 14 | overflowX 0, items 14 |

Screenshots (before → after): `screenshots/atis-before-1440.png`, `atis-after-1440.png`, `atis-after-1440-{data,nomatch,empty,long,many}.png`, `atis-before-390.png`, `atis-after-390.png`, `atis-after-390-{data,nomatch,empty,long,many}.png`; copies in `docs/v10-shots/turn18-*`.
Raw computed JSON: `docs/v10-shots/turn18-atis-before-theme.json`, `turn18-atis-after-theme.json`, `turn18-atis-after-states.json`.

`php -l atis.php` passes. No C++ or API file was changed for ATIS.

## 2. A2 — Web design list 1–8 (checked item by item)

| # | Requirement | Status | Evidence |
| --- | --- | --- | --- |
| 1 | C/T/G boxes separate, ATIS separate, panel does not slide map, scope clear | done (turn 17, unchanged) | `docs/v10-shots/turn17-after-web-radar.png` (boxes + ATIS tag near tower), `turn17-after-web-panel.png` (panel docked right, 372 px overlay, scope coordinates unchanged) |
| 2 | Handoff panel live, freq change instant, parked aircraft leaves panel | done (turn 17, unchanged) | `turn17-after-web-handoff-panel.png`; `desktop/tests` parity; C++ `app.cpp:3691` removes parked/ended rows |
| 3 | Coloured datablocks blue/yellow/green | done (turn 17) | `turn17-after-web-radar.png`, `turn17-after-web-badge-zoom2.png` (green/cyan/amber datablocks) |
| 4 | CTGH tower icon is the UTF-8 tower | done (turn 17) | `turn17-after-web-badge-zoom2.png` (white U+1F5FC glyph in the 4th box) |
| 5 | CTG label fixed/readable at all zooms, no overlap, H not moving | done (turn 17) | `turn17-after-web-badge.png`, `turn17-after-web-badge-zoom2.png`; geometry `src/postureBadge.js` ported to `desktop/src/radar.cpp` |
| 6 | Frequency list has no operator names like "Delivery"; standard CTR/TWR/GND; other TWRs in the IRFD sector listed | done (verified this turn in code + shot) | `turn17-after-web-airport.png`: FREQUENCIES shows CTR IRCC 124.850, TWR IRFD 118.100, TWR IBLT 120.250, TWR IGAR 125.600, TWR IMLR 133.850, GND IRFD 120.400. Code: `src/frequencyPanel.js` roles `['CTR','TWR','GND']`; `src/airportPanel.js` `towerFieldsFor()` (same region, own field first, sorted), `FREQ_LABELS` only CTR/TWR/GND. Live `/api/controllers` has only CTR/TWR/GND positions (37 rows). |
| 7 | Ground view = normal view (getScreenCTM rotation fix kept), taxiways visible, non-bold thin text, gates/datablocks nice | done (turn 17) | `turn17-after-web-ground-normal.png`, `turn17-after-web-ground-rot90.png` (layout rotated, taxiways gold, gates, airborne ZA270 datablock) |
| 8 | ILS approach cone drawn automatically for ATIS-selected runway (no click) | done (turn 17) | `turn17-after-web-ils.png`, `turn17-after-web-ils-live.png` (green localizer cone at RWY 25L without a click) |

## 3. B9–B12 — Windows C++

### B9 Live traffic (Doruk: "c++ traffic live bile degil") + B12 list parity
What was verified on the real dev server (`http://127.0.0.1:8171`, real session token, QA build `desktop/build-qa/ATC24Radar.exe`):
- Top bar: `LIVE · 28 A/C · 37 ATC · 0 ISS`, bottom `Live feed connected`, `RPC live`; map full of live aircraft with coloured datablocks (green/cyan/amber).
- The data path works (SSE `/api/sse/acft-data` + poll fallback).
- Found gap: the A/C counter opened page 12 "TRACKED TRAFFIC", which only showed the `/api-track` watch ranking — empty on a quiet network, even with 28 aircraft on the scope. That looked like "no traffic".
- Fix: page 12 is now **LIVE TRAFFIC** = the web's live traffic list (all aircraft, ranked emergency → conflict → approach → ground → en route, then distance).
- Screenshot `docs/v10-shots/turn18-after-cpp-live-traffic.png` (1440×900): left radar with live traffic; right pane `LIVE FEED · IRFD / 28 aircraft · 4m12s · SSE`, header `Live traffic`, rows: APPROACH QFA43 552 ft 130 kt A388 0005 2.2 NM; APPROACH UPS-27 Heavy; APPROACH DAL9686; ON GROUND …; header `Most Tracked Aircraft` kept below. Rows are clickable (`ac:<key>` opens the aircraft on the scope).
- Columns switch: SQK shown only when pane ≥ 900 px; DIST always right-aligned so nothing clips.
- Scroll (audit fix): with the traffic pane focused, real `WM_MOUSEWHEEL` input (`wheel <pid> 1000 500 -120 15`) scrolls the list. `turn18-after-cpp-live-traffic-scrolled.png` shows rows 23–37 (EN ROUTE) after the scroll, while the un-scrolled shot shows rows 1–14 (EMERGENCY / APPROACH / ON GROUND), so all 31–37 aircraft in the feed are reachable; wheel back up returns to the top before the Online ATCs capture. `ev-cpp-evidence.json`: `trafficScroll {ok:true,count:15}`, `trafficScrollBack {ok:true,count:20}`.
- Known limit: there is no scrollbar thumb; scrolling is wheel-only, like the other C++ pages (ATIS board, status, updates).

### B10 Zoom
`gui_driver_cli.exe wheel <pid> 420 480 120 6` posts real `WM_MOUSEWHEEL` messages to the app window.
- `turn18-after-cpp-radar.png`: range 20 NM, range ring 20 NM, wheel count 0.
- `turn18-after-cpp-zoom-in.png`: after 6 notches in, range 5 NM, ring 5 NM, map magnified, handoff panel still live.
- `turn18-after-cpp-zoom-out.png`: after 12 notches out, map zoomed out again.
`ev-cpp-evidence.json`: `wheelIn {ok:true,count:6}`, `wheelOut {ok:true,count:12}`.

### B11 CTG/CTGH badge
- `turn18-after-cpp-zoom-in.png` (5 NM) and `turn18-after-cpp-radar.png` (20 NM, zoomed out): the badge is 4 boxes `C | T | G | [tower]`, dark-blue pin with ring, white 🗼 `\U0001F5FC` glyph, drawn above aircraft labels; pixel size is constant at both zoom levels (`drawPostureBadge` in `desktop/src/radar.cpp`, same geometry as `src/postureBadge.js`: boxesTop = point.y−46, towerCy = point.y−60.5, R 10.5, 24×22 boxes, gap 4).
- Earlier crops: `crop-cpp-badge-new.png`, `crop-cpp-badge-tight.png`, `crop-cpp-badge-zoom1.png`, `crop-cpp-badge-zoomout.png` in the turn evidence set (temp dir `uiturn/shots`).

### B12 C++ parity for design list 1–8

| # | C++ state | Evidence |
| --- | --- | --- |
| 1 | C/T/G separate boxes + ATIS `I` box, tower pin, aircraft panel docked right (does not move the scope) | `turn18-after-cpp-radar.png`, `turn18-after-cpp-panel.png` |
| 2 | Handoff panel live: real run shows `QFA43 · IRFD CTR → Tower 118.100`, and toasts `LANDED — QFA43 down runway 25C`, `HANDOFF TO TOWER`; parked/ended rows removed (`app.cpp:3691`) | `turn18-after-cpp-radar.png`, `turn18-after-cpp-live-traffic.png` |
| 3 | Coloured datablocks green/cyan/amber | `turn18-after-cpp-radar.png` |
| 4 | UTF-8 tower glyph in the 4th box | `turn18-after-cpp-zoom-in.png`, `turn18-after-cpp-radar.png` |
| 5 | Badge fixed size at every zoom, correct position over the tower pin | `turn18-after-cpp-zoom-in.png` (5 NM), `turn18-after-cpp-radar.png` (20 NM) |
| 6 | Frequency strip `CTR · TWR · GND` with fallbacks via TWR / via CTR, no operator names (`pages.cpp:3673`, `shell.cpp:1300`); Online ATCs page groups live controllers by field with standard role pills (TWR/CTR/GND only from API) | `turn18-after-cpp-atcs.png`: `ONLINE ATCS (18)`, field IRFD with cards IRCC `CTR`, IRFD `TWR`, IRFD `GND`; other fields as their sector cards (IBTH→IBCC CTR, IGRV→IGCC CTR …). Live `/api/controllers` has only TWR/CTR/GND positions. |
| 7 | Ground layout page (page 22): taxiways gold, gates, labels, radar on the left | `turn18-after-cpp-ground.png` (native Direct2D renderer only; the embedded WebView2 page did not capture: `webviews: []` — see caveat below) |
| 8 | ILS cone drawn automatically for the ATIS runway (for IRFD: RWY 25L, cone with 5/10 tick marks) | `turn18-after-cpp-zoom-in.png`, `turn18-after-cpp-zoom-out.png` |

Before/after for C++: `docs/v10-shots/turn17-before-cpp-radar.png`, `turn17-before-cpp-panel.png`, `turn17-before-cpp-ground.png` → `turn18-after-cpp-*.png`.

## 4. C13–C14 — Verification honesty

Checks run after the edits:
- `desktop/build.ps1 -Target all-qa` → exit 0 (`Built into desktop/build-qa`).
- `desktop/build.ps1 -Target all` → exit 0 (`Built into desktop/build`, release exe timestamp 16:07).
- `node tools/verify-desktop-parity.mjs` → 12 checks passed.
- `node tools/verify-port-parity.mjs` → 49 checks, 0 failed.
- `node tools/verify-design-system-v10.mjs` → PASS (38 checks).
- `node tools/verify-atis-parity.mjs` → 5 checks passed.
- `node tools/verify-pages-redesign.mjs` → PASS (87 checks).
- Full `run-all-verify.sh` after all edits: **PASS=119 FAIL=1** (`docs/v10-shots/turn18-verify-all.txt`). The one failure is `tools/verify-api.php` (82 passed, 2 failed): "verification file matched over HTTP — The verification file could not be fetched from the domain" and "a different token is refused" — both need the public domain over HTTP and fail in this local environment; they are not caused by this turn's changes.

After the audit pass the focused checks were re-run (`verify-desktop-parity`, `verify-port-parity`) and both builds were rebuilt again.

Verified for real (screenshots + computed values): ATIS dark theme computed equality, all ATIS states at 1440/390, C++ live traffic on map and new live traffic list (all rows reachable by wheel scroll), C++ wheel zoom, C++ badge at 5/20 NM, C++ handoff panel with real data, C++ Online ATCs role pills, C++ ILS cone, git history clean.

Not verified: release exe runtime (no QA hook; only built), C++ embedded WebView2 ground page capture, production server, the 2 HTTP-domain checks in `verify-api.php`.

## 5. D15 — Git history purge (no push)

The real repository (`C:/Users/ataso/Downloads/atc24radar_atasoft_xyz_consistency-pass (1)/atc24radar.atasoft.xyz`) was verified this turn with `verify-real-history.sh` + `verify-history-clean.sh` (see `docs/v10-shots/turn18-history-clean.txt`). The leaked webhook URL patterns were recovered from the pre-purge backup bundle (`C:/Users/ataso/AppData/Local/Temp/uiturn/git-backup-before-secret-purge.bundle`, outside the repo) into a private temp file and never printed; the temp file was deleted after the scan.

```
repo: .../atc24radar.atasoft.xyz
refs: 23  commits(all refs): 69
branches: backup-8.7.6-before-author-rewrite main
tags: 19
REF_COMMIT_SECRET_HITS=0
REF_COMMIT_WEBHOOK_URL_HITS_EXCL_FIXTURE=0
ALL_OBJECT_RAW_SECRET_HITS=0
HISTORY_CLEAN=yes
VERIFY_EXIT=0
unreachable_count=0
working tree: ATASOFT_MAINTENANCE_WEBHOOK / ATASOFT_OPERATOR_WEBHOOK read from getenv() only (no literal URLs)
```

- History rewrite: all 69 commits across 23 refs and 19 tags rewritten; `main` = `a2d6293`, backup branch `backup-8.7.6-before-author-rewrite` = `c9ec8bd`; reflog empty; 0 unreachable objects.
- Mirror check: `verify-mirror.log` → `HISTORY_CLEAN=yes`.
- Remote `origin` = `https://github.com/atasoftofficial/atc24radar.git` still points at the old objects — **force-push NOT done** (user instruction).
- Working tree placeholder: webhook constants come from env vars (`inc/maintenance.php:35-42`).
- What remains for Doruk: `git push --force origin main`, `git push --force --tags origin` (all 19 tags changed) and `git push origin backup-8.7.6-before-author-rewrite` if the backup branch is wanted on the remote; then rotate the two Discord webhooks (old URLs were public). GitHub may keep old commits reachable by SHA/PR until its GC; ask GitHub Support to purge cached views if needed.

## 6. Scores (self-assessed, not inflated)

Independent auditor pass (one run) named these gaps; the scroll gap was fixed, the rest are recorded above:
- Fixed: page 12 list truncated at 14 rows with no wheel scroll → added `scrollTraffic`, wheel branch, compact header, removed dead code; verified by screenshot.
- Open: C++ embedded WebView2 ground page never attached in headless QA (`webviews: []`); C++ has no airport-overview page listing sibling TWRs (item 6 parity is partial); release exe linked but not run against production; `drawTracked` is a long function with repeated column offsets (quality debt).

- SPEC 9/10 — all listed items addressed and evidenced; −1 for the open gaps above (partial C++ item 6/7 parity, release exe not runtime-driven).
- DESIGN 9/10 — ATIS matches radar tokens and computed background; C++ radar/list/panel/ATCs use the web design language; −1 because C++ renders with Direct2D fonts rather than the web CSS fonts and the embedded WebView2 ground page was not captured.
- CORRECTNESS 9/10 — live traffic (map + list + scroll), zoom, badge, ATIS states, history scan proven; full verify suite PASS=119/FAIL=1 (remaining failure is a network-dependent `verify-api.php` check); −1 because the release exe runtime and the embedded WebView2 page were not driven.
- QUALITY 8/10 — clean token reuse, no new libraries, parity logic ported, scroll follows the existing page pattern; −2 for monolithic `pages.cpp` / `drawTracked` length with repeated column offsets and wheel-only scrolling without a scrollbar.

None of the four scores is 10/10, so this turn is **not** declared finished ("bitti"); the open items are listed above and in section 5 for Doruk's next steps.
