# Attribution

ATC24 Radar is built by **ATASOFT™** and is a derivative work under **GNU GPL-3.0**. The upstream projects below are credited for the parts this build reuses or adapts.

Source: <https://github.com/atasoftofficial/atc24radar>. Live site: <https://atc24radar.atasoft.xyz>. The version in a given tree is in `inc/version.php`; keep the repository at the version users run.

## Authors and data

- **ATASOFT™** — PHP port, radar layout and rendering, flight planner, ATIS board, DEP/ARR boards, Centre mode, alerts, chat, replay, admin, WAF, Windows client, updater, installer and visual design.
- **[t-arpin / atc24radar](https://github.com/t-arpin/atc24radar)** — GPL-3.0. Functional base: ATC24 polling, radar renderer, ground view, split view, aircraft drawings, labels, measuring tool and chart overlays. Also credited by that project: **Tristan3D3**.
- **[AWDEV](https://ws.awdevsoftware.org/atis)** — public ATIS and filed-flight endpoints. Only the public JSON output is read. No AWDEV code, data files or artwork is included.
- **[HotDog640 / 24RC](https://github.com/HotDog640/24RC) (Autumnhd)** — GPL-3.0. Reviewed during research; no code is included.
- **ATC24 / 24data** — live aircraft and ATIS data. This project is not affiliated with ATC24, AWDEV, Roblox or any airline.

## Artwork

- **[RexKramer1 / AircraftShapesSVG](https://github.com/RexKramer1/AircraftShapesSVG)** — GPL-3.0. Top-view aircraft drawings in `public/assets/aircraft-shapes/`, baked into `src/data/AircraftShapes.js`. Types without an exact drawing use a same-class drawing or a category fallback.
- **[Treelon / ptfs-charts](https://github.com/Treelon/ptfs-charts)** — **[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)**, copyright the ptfs-charts authors. Source for the 63 original chart plates copied unchanged into `public/assets/maps/<ICAO>/` (31 airports, including IRFD, IPPH, ITKO, ISAU and IGRV). No original chart was edited: each file keeps its own notice in the SVG header, and `public/assets/maps/ptfs-charts-manifest.json` records its SHA-256. The old derived alignment files (`GROUND.svg`, `TAXIWAYS.svg`, `RWY_*.svg`) remain on disk untouched for compatibility; `public/assets/maps/airport-layouts.json` is a separate overlay drawn over the original chart, not a modified chart. Those files stay CC BY-SA 4.0. CC BY-SA 4.0 is one-way compatible with GPL-3.0. Required credit, also shown in the chart catalogue: "The PTFS Charts are available at https://github.com/Treelon/ptfs-charts , and are licensed under the CC BY SA 4.0." See `CHART-LICENSE.md` for the full record.
- The other chart files, `coast.svg`, `boundaries.svg`, `rings.svg`, the icon and the plane icons come from the upstream atc24radar project (GPL-3.0).
- Airline logos are shipped as the 47 local PNG files under `public/assets/airline-logos/`; `public/assets/airline-logos.json` points at those local files. The Imgur sources are used only once by `tools/sync-airline-logos.php` to restore a missing or invalid local copy. Each logo remains the trademark of its airline.

## Fonts and runtime

- **IBM Plex Sans / IBM Plex Mono** — SIL Open Font License 1.1, IBM Corp. Loaded from Google Fonts by `inc/fonts.php`; the CSS falls back to system fonts when blocked.
- The PHP site has no third-party runtime and no Composer/npm install. `legacy-node-backend/` is unused and keeps its MIT-licensed Express dependencies for reference.

## Why this is public

GPL-3.0 requires the source for a distributed build, and CC BY-SA 4.0 requires attribution and ShareAlike for the charts. Publishing the full tree is how the live site meets those terms. No ATASOFT-proprietary module is withheld.

Secrets are not part of the repository: `inc/admin-credentials.php`, `inc/secrets/credentials.php`, `inc/secrets/mail.php`, `.keys/` and `storage/desktop/` are gitignored. Their `.example` templates are committed.

See [`LICENSE`](./LICENSE) for the full GPL-3.0 text.

## v10.0.0 additions (Madde 6)

- **[ptfstools/24charts](https://github.com/ptfstools/24charts)** (24Charts, <https://charts.awdevsoftware.org/>) - 31 approach charts fetched from GitHub at commit `6a268a39750559e83e40ff035bfce79b9c415a83` and wrapped as self-contained SVG plates (`<ICAO> GHA ...svg`) under `public/assets/maps/`. Upstream ships no licence file; each plate records its contributor (ryse, sweet, formicacid, aeronav, midwest, aloha, nikita39_ryse, VilleWilleK10, sander, nikryenat, AreoNav, 737) and source path in `public/assets/maps/github-approach-charts-manifest.json`.
- **Seasonal artwork** (`public/assets/seasonal/`, `desktop/assets/seasonal/`): original ATASOFT illustrations generated for ATC24 Radar 10.0.0 (Christmas tower, New Year runway) - WebP stills and animated GIFs, no third-party licence.
