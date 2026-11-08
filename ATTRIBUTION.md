# Attribution

ATC24 Radar by ATASOFT is a derivative work under the **GNU GPL-3.0**.
It does not claim any upstream code as original ATASOFT work.

**This project's own source code:** <https://github.com/atasoftofficial/atc24radar>
— the complete tree the live site at `https://atc24radar.atasoft.xyz` runs, with
the full [`LICENSE`](./LICENSE) text and this file inside it.

## Functional base

**[t-arpin/atc24radar](https://github.com/t-arpin/atc24radar)** — GPL-3.0.
This is the functional foundation of this build: the Node.js backend (ATC24
data polling, flight-plan matching, flight-status heuristic, ATIS cache,
approach-chart listing), the SVG radar renderer, ground view, split-screen
system, per-aircraft-type plane icons with heading rotation, draggable
labels with pin support, the measuring/vectoring tool, airport selector,
departures/arrivals tables, and airspace/chart overlays are all reused (with
the fixes and additions described in `README.md` / `FEATURE_MATRIX.md`) from
this project. Also credited in the original project: **Tristan3D3**.

## Reviewed but not incorporated

**[HotDog640/24RC](https://github.com/HotDog640/24RC)** — GPL-3.0, by
**Autumnhd**. This project was cloned and inspected during research (it uses
a different stack - TypeScript, React, PixiJS - and implements a smaller
feature set: a STARS-style DCB button bar and single radar view, without
split-screen, ground view, aircraft pinning, or a measuring tool at the time
it was reviewed). None of its code is included in this build. It is credited
here because it was genuinely used as research input, per GPL-3.0 good
practice around derivative/comparative work, and so nothing here implies its  code was silently absorbed.

**[awdev](https://ws.awdevsoftware.org/atis)** - the community ATIS service. This
build only calls its public JSON endpoint (`ws.awdevsoftware.org/atis`, through
`atis-list.php`) and reads the reports; no code, data files or artwork from it
are included here. It is credited because the ATIS board and the planner are
built on its output.

## ATASOFT's contribution

- **Port to plain PHP + static frontend**, so the same app runs on shared
  hosting with no Node process, no build step and no reverse proxy. The old
  Node/Express backend is kept, unused, in `legacy-node-backend/`.
- **Data-source fix**: the app was polling 24data's `acft-data/event` endpoint
  (a separate, occasional event server) instead of the main server's
  `acft-data`, which is why it looked empty under normal conditions; the ATIS
  cache bug that depended on the same mistake is fixed too.
- **Full visual redesign and rebrand** (dark UI, purple/light-blue accents,
  typography, iconography, favicon), keeping every element id/class the JS
  relies on.
- **Corrected scope geometry**: runway-registered charts (including the rebuilt
  IPPH set), 1/2.5/5/10/20 NM range rings computed from the app's own NM scale
  instead of the mislabelled `rings.svg` circle, and data blocks/labels that
  keep a constant on-screen size and never overlap the aircraft.
- **New functionality**: real per-type aircraft drawings (nose-up, correctly
  scaled from published wingspans), flight planner with heading/route
  sequencing, published ATIS board, Centre mode, follow-flight, DEP/ARR boards
  with shared controller state, traffic-conflict and emergency alerts with
  audio, aircraft pinning, and the in-app documentation pages
  (`docs.php`, `guide.php`, `about.html`).
- **Per-deployment secret handling**: the admin password hash moved out of the
  source tree into a gitignored `inc/admin-credentials.php`.

`FEATURE_MATRIX.md` lists each change with the files and the verification tool
behind it.

No proprietary or closed-source ATASOFT code is mixed into this build - the
entire project remains licensed under GPL-3.0. See [`LICENSE`](./LICENSE).

## Aircraft artwork (the radar's aircraft symbols)

**[RexKramer1/AircraftShapesSVG](https://github.com/RexKramer1/AircraftShapesSVG)** — GPL-3.0.
The radar's aircraft symbols are that project's top-view aircraft drawings: one
single-piece SVG per ICAO type designator, drawn nose-up, at 1 unit = 1 metre.
The files ship with this build in `public/assets/aircraft-shapes/` and are baked
into `src/data/AircraftShapes.js` by `tools/build-aircraft-shapes.mjs`, which
also records which drawing each aircraft type in this feed uses (no drawing is
invented here; where the set has no drawing of an exact type, the file's note
says which real aircraft of the same class stands in). Types the set does not
cover at all fall back to a plain airliner of the type's category.

This artwork is distributed under the same GPL-3.0 terms as the rest of this
build; see [`LICENSE`](./LICENSE).

## Airport charts and other map artwork

The charts in `public/assets/maps/<ICAO>/` come from two places, and the
difference matters because the licenses differ:

**1. The chart set as shipped by upstream** - *all airports except IPPH*.
Those files (`GROUND.svg`, `TAXIWAYS.svg`, `RWY_*.svg`) are the upstream
atc24radar project's own chart files and are therefore **GPL-3.0**, covered by
[`LICENSE`](./LICENSE) exactly like the code. Where the upstream project got
the drawings is theirs to attest; this build publishes them unchanged.

**2. The IPPH charts rebuilt by ATASOFT** - `public/assets/maps/IPPH/GROUND.svg`,
`RWY_NW.svg`, `RWY_SE.svg` (and the emptied `TAXIWAYS.svg` stub). These were
generated by `tools/build-chart-from-published.mjs` from the **published PTFS
chart artwork** of

> **[Treelon/ptfs-charts](https://github.com/Treelon/ptfs-charts)**
> - **CC BY-SA 4.0** (Creative Commons Attribution-ShareAlike 4.0
>   International, <https://creativecommons.org/licenses/by-sa/4.0/>),
>   copyright (c) the ptfs-charts authors.

The ptfs-charts repository is the community SVG chart set for the Roblox PTFS
game covering every airport in it. Each rebuilt IPPH file carries this
attribution and license notice in its own XML comment header.

- **Changes made:** the published sheet was reduced to its vector layers (the
  satellite-imagery layers are not used), cropped to the airport, and
  rotated/scaled/offset so its runways register with this app's own game-space
  runway lines; the runway layer was split into the `RWY_*.svg` files. The
  drawings themselves (aprons, taxiways, buildings, hold-short markings, signs)
  are ptfs-charts' artwork, not ours.
- **ShareAlike:** because CC BY-SA 4.0 is ShareAlike, those IPPH files stay
  CC BY-SA 4.0. If you redistribute or modify this project, keep the
  attribution and license notice with those SVGs, link to the license, state
  your changes, and license your own versions of them under CC BY-SA 4.0 too.
- **License compatibility:** the rest of this repository is GPL-3.0. Creative
  Commons declares CC BY-SA 4.0 one-way compatible with GPL-3.0, so these
  adapted charts may be distributed as part of this GPL-3.0 work; a downstream
  user who takes only the chart artwork must still comply with CC BY-SA 4.0.

No chart in this build is traced, hand-invented, or taken from a paid source.
The other map layers - `public/assets/coast.svg`, `boundaries.svg`,
`rings.svg`, `icon.png`, the `plane-Icons/` set - come from the upstream
atc24radar project (GPL-3.0). The airline logos are not shipped:
`public/assets/airline-logos.json` only stores URLs to images hosted elsewhere,
and each logo remains the trademark of its airline.

## Fonts

**IBM Plex Sans / IBM Plex Mono** - SIL Open Font License 1.1, copyright (c)
IBM Corp. They are not bundled here: `inc/fonts.php` loads them from Google
Fonts (`fonts.googleapis.com` / `fonts.gstatic.com`), which serves them under
the same OFL. The stacks in `public/style.css` fall back to the system UI and
monospace fonts when that request is blocked.

## Runtime dependencies

The PHP build has **no third-party runtime dependencies**: it is plain PHP
(`data.php`, `atis.php`, `flightboard.php`, ...) plus browser-native JavaScript
and CSS. There is no Composer or npm install step and no build step.

The unused Node/Express backend kept for reference in `legacy-node-backend/`
uses MIT-licensed packages (express, cors, express-rate-limit, node-fetch v2,
ws, dotenv). Nothing from `legacy-node-backend/` is loaded by the deployed site.

## Data source

Aircraft and flight-plan data originates from ATC24's own public endpoints
(`24data.ptfs.app`), and the ATIS report list from `ws.awdevsoftware.org`
(the community ATIS service the feed is built on). This project does not claim
ownership of that data and is not affiliated with ATC24, its developers,
awdev, Roblox Corporation, or any airline referenced in callsign/livery data.

## Why this repository is public

Two of the licenses above require it, not generosity:

- **GPL-3.0** (upstream atc24radar, the aircraft drawings, this build) requires
  that anyone who receives the binary/site also gets the corresponding source,
  and that derivative works stay GPL-3.0. Publishing at
  <https://github.com/atasoftofficial/atc24radar> is how the deployed site at
  `https://atc24radar.atasoft.xyz` satisfies that for its users; the link is on
  the radar itself, on the About page, in the docs and in this file.
- **CC BY-SA 4.0** (the charts) requires attribution and ShareAlike on the
  chart artwork.

No ATASOFT-proprietary code is left out of this repository: what you see here is
what the live site runs, including `inc/admin-credentials.example.php` (the real
`inc/admin-credentials.php` is a per-deployment password hash and is gitignored).
