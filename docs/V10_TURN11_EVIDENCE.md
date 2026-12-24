# ATASOFT v10 — turn 11 evidence: C++ desktop look parity

Date: 2026-12-21. Scope: make the native Direct2D surfaces use the same
tokens as the web v10 layer (`public/style-v10-pages.css` `:root`, the single
owner of the values). No commit/tag/push/release.

## 1. Web value ↔ C++ value (before → after)

| Token | Web CSS value (`public/style-v10-pages.css`) | C++ before | C++ after (`desktop/src/ui.cpp` palette) |
|---|---|---|---|
| background | `--v10-color-bg: #060b14` | `#06080f` / `#000000` (Transparent) | `BG = 0.0235,0.0431,0.0784` = `#060b14` |
| surface | `--v10-color-surface: #0c1523` | panel `#111429` / green-black glass | `PANEL / ELEVATED / CARD = #0c1523` |
| surface-2 | `#101c2e` | `#171b36` | `PANEL_ALT = #101c2e` |
| surface-3 | `#16243a` | `#171a33` | `CONTROL / HOVER / AVATAR = #16243a` |
| deep | `#08101c` | `#08091a` | `DEEP / FIELD = #08101c` |
| line | `rgba(132,160,200,0.18)` | purple-white alpha | `BORDER = 0.5176,0.6275,0.7843,0.18` |
| line-strong | `rgba(132,160,200,0.34)` | `…0.24` | `BORDER_STRONG = … ,0.34` |
| text | `#eaf1fb` | `#f2f2fb` (green `#dbfae6` in Transparent) | `TEXT_COLOR = #eaf1fb` |
| body | `#c5d2e3` | none (used alpha text) | `BODY = #c5d2e3` |
| muted | `#93a5bd` | `#f2f2fb` @ 60 % | `DIM = #93a5bd` (solid) |
| faint | `#6b7d96` | `#f2f2fb` @ 36 % | `FAINT = #7b8ea9` (contrast-safe, see §3) |
| accent (actions) | `#6f9bff` | `#8b7dff` / `#7cffb2` green | `ACCENT = #6f9bff` |
| accent-soft | `#8fb2ff` | `#4fd6ff` | `ACCENT_HOVER / CYAN = #8fb2ff` |
| text on accent | `#06101f` (`.pb-btn`) | white on accent | `ON_ACCENT = #06101f` |
| gold (brand) | `#d4af37` | `#d4af37` in Gold only | `GOLD = #d4af37` (updater rail/bar, installer bar, seasonal border) |
| gold-soft | `#f2c66b` | `#f0d78c` | `GOLD_SOFT = #f2c66b` (eyebrows, pilot/chat/seasonal labels) |
| ok | `#4fd1a1` | `#4fe6b3` | `SUCCESS = #4fd1a1` |
| warn | `#e8b154` | `#ffb454` | `WARNING = #e8b154` |
| danger | `#f26a72` | `#ff5f6d` | `DANGER = #f26a72` |
| font family | `"Segoe UI", system-ui, …` (`--v10-font-ui`) | `Georgia`/`Segoe Print` in Gold themes | `uiFont()/headingFont()/brandFont() = "Segoe UI"` in every theme |
| weights | body 400, h2 700, h1 800 | body 400, bold = SemiBold 600 | body 400, bold = Bold 700, new `weight=800` → ExtraBold |
| radius | sm 6 / md 10 / lg 16 / pill 999 | 4–9 / 11–14 | buttons & inputs 10, cards/panels/chat 16, chips/labels 6 or pill |
| spacing | 4/8/12/16/24/32/48 | mixed | key frames use 12/16/24 paddings (same as existing layout rhythm) |

Per-surface changes:

- **Main radar (`shell.cpp`, `app.cpp`)**: `palette::apply()` now resolves every
  theme to the single v10 navy palette (Settings still stores the choice). The
  web scope keeps its phosphor-green chart (`LAND`, `RING`, `BOUNDARY`) on the
  navy plate (`MAP = #060b14`), matching the reference screenshot.
- **Pilot panel (`extras.cpp`)**: tabs 6 px, header/cards 16 px, headings
  Segoe UI 800 gold-soft, canvas 10 px, all colours from palette.
- **Updater (`updater.cpp`)**: `palette::apply(Theme::Full)` (v10) instead of
  `Transparent`, GDI window brush `RGB(0,8,5)` → `RGB(6,11,20)`, H1 titles 800,
  card 16 px, buttons 10 px with `ON_ACCENT` ink on blue, gold rail/eyebrow.
- **Installer (`installer.cpp`)**: `Theme` defaults rewritten from `#0a0803`
  gold-brown to v10 tokens, `palette::apply(Theme::Full)` in live + preview
  paths, brush `RGB(6,8,20)` → `RGB(6,11,20)`, H1 titles 800, button/card radii
  10/16, blue primary with dark ink, gold progress bar/eyebrow/links.
- **Seasonal card (`shell.cpp`)**: 16 px radius on `PANEL`, gold border,
  `GOLD_SOFT` label (web CHRISTMAS pill uses the same art + gold accent).
- **Chat (`pages.cpp`)**: panel 16 px, toggle/compose from palette (no
  hard-coded `RGB(10,16,30)` or `#2a3b61`), inputs/SEND 10 px, SEND uses
  accent + `ON_ACCENT`, header gold-soft, queue labels `GOLD/GOLD_SOFT`.
- **Other**: `uninstaller.cpp` brush `RGB(10,8,3)` → `RGB(6,11,20)`;
  `parity_features.cpp` GDI preview colours → v10 (`RGB(6,11,20)`, blue/soft).

## 2. Captures (offscreen, locked Windows session)

All native PNGs were produced by the real `draw()` path with
`ATC24_CAPTURE_DIR` (app: `capture.req` + `capture.view`; updater/installer:
`ATC24_CAPTURE_VIEW` + `ATC24_CAPTURE_NAME`):

| Native shot (`docs/v10-shots/`) | Source | Size |
|---|---|---|
| `turn11-radar.png` | `ATC24Radar.exe` view=radar | 1440×900 |
| `turn11-chat.png` | `ATC24Radar.exe` view=chat | 1440×900 |
| `turn11-seasonal-card.png` | crop of radar bottom-left card | 150×88 |
| `turn11-updater-idle.png` | `ATC24RadarUpdater.exe` view=idle | 660×430 |
| `turn11-updater-available.png` | view=available | 660×430 |
| `turn11-updater-downloading.png` | view=downloading | 660×430 |
| `turn11-installer-welcome.png` | `ATC24RadarInstaller.exe` view=welcome | 900×590 |
| `turn11-installer-progress.png` | view=progress | 900×590 |
| `turn11-installer-shortcut.png` | view=shortcut | 900×590 |

Installer was captured from a QA build at `C:/tools-temp/atc24-installer-preview-t11`
using a temporary `asInvoker` manifest; `desktop/src/installer.manifest` was
restored to `requireAdministrator` immediately (verified) and the production
`desktop/build/ATC24RadarInstaller.exe` was built with that manifest.

**Comparison page:** `docs/v10-shots/turn11-compare.png` (2280×3138, 5 rows):
1. Main radar (C++) ↔ web `/index` live radar (`turn9-index.png`, Chromium).
2. Chat drawer (C++) ↔ web `/index` CHAT toggle (same radar screen).
3. Seasonal card (C++ crop) ↔ web CHRISTMAS pill crop.
4. Updater idle/available/downloading (C++) ↔ web v10 card grid (`/status`,
   captured fresh); there is no separate web updater window.
5. Installer welcome/progress/shortcut (C++) ↔ web v10 hero/cards/table
   (`/pilot.php?airport=IRFD`, captured fresh); there is no separate web
   installer window.

Web captures used Playwright Chromium (1280×900) against local
`php -S 127.0.0.1:8126 tools/dev-router.php`. `turn11-web-status.png`,
`turn11-web-pilot.png`, `turn11-web-index-hero.png` are also stored.
Note: `/download.php` is still the legacy gold page (not one of the 12 v10
pages) and was not used as a v10 reference.

## 3. Contrast measured (WCAG 2.1 relative luminance)

| Foreground | Background | Ratio |
|---|---|---|
| text `#eaf1fb` | panel `#0c1523` | 16.10 : 1 |
| body `#c5d2e3` | panel `#0c1523` | 11.94 : 1 |
| muted `#93a5bd` | panel `#0c1523` | 7.29 : 1 |
| faint `#7b8ea9` (C++ contrast-safe) | panel `#0c1523` | 5.48 : 1 |
| faint `#7b8ea9` (C++ contrast-safe) | panel-3 `#16243a` | 4.66 : 1 |
| accent `#6f9bff` | panel `#0c1523` | 6.81 : 1 |
| gold `#d4af37` | panel `#0c1523` | 8.71 : 1 |
| gold-soft `#f2c66b` | panel `#0c1523` | 11.39 : 1 |
| ok `#4fd1a1` | panel `#0c1523` | 9.56 : 1 |
| warn `#e8b154` | panel `#0c1523` | 9.46 : 1 |
| danger `#f26a72` | panel `#0c1523` | 6.17 : 1 |
| `ON_ACCENT #06101f` | accent `#6f9bff` | 7.09 : 1 |

Web `faint #6b7d96` measures 4.69 : 1 on `#060b14` but only 4.36 : 1 on the
`#0c1523` panel (below 4.5). To meet the 4.5 : 1 rule on every surface the
C++ palette uses `#7b8ea9` for `FAINT`, the smallest shift that clears 4.5 : 1
even on `#16243a` (4.66). All values above are ≥ 4.5 : 1.

## 4. Checks

- `desktop/build.ps1 -Target all` → exit 0 (`Built into …/desktop/build`).
- `desktop/tests/run-parity-tests.ps1` → **95 checks, 0 failure(s)**.
- `verify-*.mjs` → **105 scripts, pass=105, fail=0, timeout=0** (each capped at 150 s).
- `php tools/verify-replay-v10.php` → **PASS** (`PASS (replay v10 checks)`, exit 0).
