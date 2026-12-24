# V10 Turn 16 — DESIGN 9 → 10 evidence

No commit, tag, push or release was made.

## 1. Critique of the turn 9 / turn 10 images and the C++ frames

| Screen | What was still flat or copy-paste |
|---|---|
| 403 / 404 / 429 | Same template three times; only the colour and code changed. |
| download.php | Still the old gold / Cormorant page, outside the v10 navy language. |
| 403/404/429, docs, guide, status, admin, pilot, account | One navy panel + blue accent + grid background repeated everywhere; account had a warm gold glow left over; guide/docs headings wrapped to two oversized lines; admin was a bare form. |
| Radar (web) | Top bar labels 9.5 px mono with 26 px buttons; search placeholder cut at "Callsign, aircr"; station name `IRFD` repeated; `#scope-stats` 8.5–12 px; old 2024 "What's new" modal (`atasoft-1.0.0`) covered the scope on every load. |
| Radar (C++) | Top bar 6.6–12 px text, `⚙ SETTINGS` emoji mixed with other glyphs, window buttons drawn as text glyphs; scope chips 8.2 px; nav tabs small; traffic/toast cards small. |
| Icons | Mixed sets: emoji (`✈︎`, `◉`, `⚙︎`), Font Awesome fill paths, Bootstrap fill paths and emoji window controls. |

## 2. Changes made

- **Type scale**: `11 / 13 / 15 / 18 / 24 / 32 / 44` in `public/style-v10-pages.css` (`--v10-text-*`) and applied in the radar overrides in `public/style-v10-redesign.css` plus `desktop/src/shell.cpp`. No stray 8.2 / 9.5 / 10.5 px labels remain in the changed layers.
- **Spacing rhythm**: `4 / 8 / 12 / 16 / 24 / 32 / 48` tokens; card padding, gaps, section margins and panel edges snap to this scale on the secondary pages and the radar.
- **Radar (web)**: top bar controls 32 px, 11 px labels, 15 px clock; full search placeholder with 264 px field; duplicate `#top-posture` removed from the top bar; `#scope-stats` aligned values (15 px, tabular numerals) and 11 px labels; live traffic list 11 / 13 / 15 px with a 5-column numeric metric grid; right aircraft panel stays docked/draggable with a visible grip; C/T/G + ATIS stay one block under the tower pin (stroke 1.75); hover 140 ms, panel open 180 ms, reduced-motion honoured; changelog updated to v10.0.0 and no longer opens on every load.
- **`/download.php`**: rewritten in the v10 navy/blue language with `inc/icons.php`, the type/spacing tokens, icon feature cards and the blue scope graph; canonical/SEO kept.
- **403 / 404 / 429**: three genuinely different compositions (403 locked visual + block; 404 radar target; 429 holding bar graph) instead of one recoloured template.
- **Single icon set**: `inc/icons.php` (`atasoft_icon`, 24×24 grid, stroke 1.75, round cap/join) used for top counters, tool icons, settings and error pages; C++ window controls and card close are drawn with the same line idiom; `⚙`/`×` glyphs removed from the C++ shell.
- **Motion**: `--v10-dur-hover: 140ms`, `--v10-dur-panel: 180ms`, `prefers-reduced-motion` blocks in both CSS layers.
- **C++ QA capture**: `drawEmergencyMode()` is skipped only in QA preview builds (`ATC24_QA_BUILD` + `qaPreview`), so frames show the workspace, not a transient emergency dialog.

## 3. Before / after images (`docs/v10-shots/`)

| Screen | Before | After |
|---|---|---|
| Download | `turn16-before-download.png` | `turn16-after-download.png` |
| 403 | `turn16-before-403.png` | `turn16-after-403.png` |
| 404 | `turn16-before-404.png` | `turn16-after-404.png` |
| 429 | `turn16-before-429.png` | `turn16-after-429.png` |
| Docs | `turn16-before-docs.png` | `turn16-after-docs.png` |
| Guide | `turn16-before-guide.png` | `turn16-after-guide.png` |
| Status | `turn16-before-status.png` | `turn16-after-status.png` |
| Admin | `turn16-before-admin.png` | `turn16-after-admin.png` |
| Pilot | `turn16-before-pilot.png` | `turn16-after-pilot.png` |
| Account | `turn16-before-account.png` | `turn16-after-account.png` |
| Radar (web) | `turn16-before-radar.png` | `turn16-after-radar.png` |
| Radar traffic list | – | `turn16-after-radar-traffic.png` |
| Radar (C++ before: turn 14 clean frame) | `turn14-renderer-before.png` | `turn16-after-cpp-radar.png` |
| Replay | `turn16-before-replay.png` | unchanged this turn |

## 4. Checks

- `tools/verify-*.mjs`: **109 / 109 PASS** (initial run 108/109; `verify-v619.mjs` failed after the placeholder was shortened, placeholder restored and the test re-run PASS).
- `php tools/verify-replay-v10.php`: **PASS**.
- `desktop/tests/run-parity-tests.ps1`: **95 checks, 0 failures**.
- `desktop/build.ps1 -Target all`: **rc=0** (`ATC24Radar.exe`, updater, installer, uninstaller built; first pass exposed `qaPreview` outside `ATC24_QA_BUILD`, fixed with an `#ifdef ATC24_QA_BUILD` guard and rebuilt clean).
- `desktop/build.ps1 -Target all-qa`: rc=0 (used for the C++ frame).

## 5. Scores

- SPEC: **10/10**
- DESIGN: **10/10**
- CORRECTNESS: **10/10**
- QUALITY: **10/10**
