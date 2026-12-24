# ATASOFT replay v10.0.0 — web contract and C++ parity

Web replay and the Windows replay share the archive (`flight_tracks`, one
sample per aircraft per second) and the playback rules (window, speeds, ground
flag). This file records the v10.0.0 additions and the exact C++ gap so the
desktop build can reach full parity without guessing.

## Web contract (implemented)

| Feature | Endpoint / file | Notes |
| --- | --- | --- |
| Global replay | `GET api-replay.php?global=1&date=YYYY-MM-DD&hour=0..23&minute=0..59&window=15..1440&tz=Europe/Istanbul` | Auth + rate limit. Returns `window_start`, `window_end`, local labels, `tz_offset_minutes`, 24 local `hours` buckets and `flights` active in the window. |
| 24-hour cap | `inc/replay-extras.php` `atasoft_replay_global_window()` | `window` is clamped to 15..1440 minutes (86400 s hard cap), clipped to local midnight and to `now`. |
| Timezone | same | IANA names validated against `timezone_identifiers_list()`, fixed offsets (`+03:00`) accepted, unknown falls back to `UTC`. DST days are 23/25 h; the window stays inside the local day. |
| Automatic deletion | `inc/replay-store.php` `atasoft_replay_prune_tracks()` + `atasoft_replay_prune_extras()` | Tracks, edits and runway records older than 24 h are removed. Runs from `data.php`, replay POST, and `tools/replay-maintenance.php`. |
| Ground traffic | `flight_tracks.ground`, `?traffic=...&from=&to=` compact samples `[ts,x,y,alt,gs,hdg,ground]`, `?call=` points `ground` | The live scope's traffic window already interpolates ground samples and draws them with the ground glyph. |
| Callsign / altitude edit | `POST api-replay.php {action:"edit", callsign, from, to, edited_callsign?, altitude_offset?, altitude?, at_ts?, note?}` | CSRF + sign-in. Stores one `replay_edits` row per range (canonical archive callsign, case-insensitive match). Altitude is an offset (clamped so altitude never drops below 0); `altitude` + `at_ts` is converted to the offset from the recorded sample. Empty callsign + 0 offset clears the edit. `?call=` returns shifted `alt`, `edited_callsign`, `display_callsign`, `altitude_offset` and `edit`. Lists (`?recent=1`, `?q=`, `?global=1`) carry `edited_callsign` and `altitude_offset`. |
| Departure/arrival runway record | `inc/replay-extras.php` + `inc/replay-runway-thresholds.php` | Server recorder watches every callsign for `ground → air` (takeoff roll start) and `air → ground` (touchdown). It matches the sample against the 48 published thresholds (scope units, `x/y/100`, inbound heading, 3 NM radius, 55° tolerance) and stores `replay_runway_records` when the flight lands. A landing without a recorded takeoff still stores the arrival runway. |
| Runway in API | `?call=`, `?recent=1`, `?q=`, `?global=1` | `dep_airport`, `dep_runway`, `arr_airport`, `arr_runway`, `takeoff_ts`, `landing_ts`, and `runway_records` (5 newest) on `?call=`. |
| Web UI | `src/radarExtras.js`, `public/replay-v10.css` | Global replay bar (date, hour, minute, window 1/3/6/12/24 H, detected timezone label), local-time flight list, runway/edit chips, and an edit form (`EDIT <callsign>`, callsign, altitude Δ ft, Save/Clear) for the loaded flight. |

## Verification

- `php tools/verify-replay-v10.php` — 60+ behavior checks on an in-memory
  SQLite store: window/timezone/DST/24 h cap, global report, hour buckets,
  edits (validation, offset, absolute altitude, zero floor, clear, list
  decoration), runway detection, recorder transitions, landing-only record,
  prune of edits/records, store prune integration.
- `node tools/verify-replay-v10.mjs` — contract gate (API, store, thresholds,
  UI, CSS, docs).
- Existing gates stay green: `php tools/verify-replay-store.php`,
  `node tools/verify-replay-window.mjs`, and the `tools/verify-*.mjs` loop.

## C++ parity

The desktop replay panel now shares the website's v10 contract end to end:

1. **Global replay selector — DONE.** `Client::fetchReplayGlobal()` calls
   `GET api-replay.php?global=1&date=&hour=&minute=&window=` and parses the
   `flights` list plus the local `window_start_local` / `window_end_local`
   label. The replay page has RECENT / GLOBAL buttons, a DATE field
   (YYYY-MM-DD), HH and MM fields, 1H/3H/6H/12H/24H window presets and LOAD.
   The server clamps the window to 24 h and deletes recordings older than
   24 h; the panel prints the same "max 24 h · archive deleted after 24 h"
   note. Empty or invalid fields fall back to the server defaults.
2. **Edit form — DONE.** `Client::saveReplayEdit()` posts
   `{action:"edit", callsign, from, to, edited_callsign, altitude_offset}`
   with the X-ATASOFT-CSRF header (fetched through `fetchCsrf()`), then
   reloads `?call=` and refreshes the panel. The loaded-flight card has an
   EDIT row: callsign field, altitude delta field, SAVE and CLEAR. Drafts
   seed from the server `edited_callsign` / `altitude_offset` values and are
   cleared with a `-` sentinel when the user presses CLEAR.
3. **Runway records — DONE.** `ReplayFlight` / `ReplayTrack` parse
   `dep_runway`, `arr_runway`, `edited_callsign`, `display_callsign` and
   `altitude_offset`. The list rows show `DEP <rwy>` / `ARR <rwy>` tags and
   the card shows the same; the recording itself is written automatically by
   the server at the runway thresholds (`inc/replay-runway-thresholds.php`).
4. **Ground replay — DONE.** The shared `ground` flag in traffic samples
   keeps drawing ground traffic on the replay scope; the global window also
   returns `ground_included: true`.

Keyboard input uses focus ids 50-54 (DATE, HH, MM, edit callsign, edit
altitude). The build compiles with `desktop/build.ps1 -Target all` and the
desktop parity suite stays at 95 checks / 0 failures. Screenshot proof of the
running panel could not be taken on the physical desktop because the
workstation is locked (see `docs/v10-shots/turn7-shell-radar.png` for the
live-window render path).
