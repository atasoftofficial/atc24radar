# Chart licence and attribution

The airport charts in `public/assets/maps/<ICAO>/` come from the
[Treelon/ptfs-charts](https://github.com/Treelon/ptfs-charts) project. They are
not ATASOFT artwork and they are not GPL-3.0.

## Licence

The charts are licensed under
[Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)](https://creativecommons.org/licenses/by-sa/4.0/).
The full licence text is in the upstream repository:
<https://github.com/Treelon/ptfs-charts/blob/main/LICENSE.txt>.

CC BY-SA 4.0 is one-way compatible with GPL-3.0: a GPL-3.0 project may include
CC BY-SA 4.0 material, and the combined work is distributed under GPL-3.0,
while the chart files themselves stay under CC BY-SA 4.0. The share-alike term
applies to the charts: a modified chart must keep CC BY-SA 4.0 and its notice.

## Required attribution

The upstream project asks for this credit, and this build shows it in the chart
catalogue and in `ATTRIBUTION.md`:

> The PTFS Charts are available at https://github.com/Treelon/ptfs-charts , and
> are licensed under the CC BY SA 4.0.

## What this project ships

- All 63 original published SVG plates, copied unchanged into
  `public/assets/maps/<ICAO>/` with their published filenames. Their own
  licence notice stays in each file. `public/assets/maps/ptfs-charts-manifest.json`
  records each file's SHA-256 for integrity checks.
- The old derived/alignment files (`GROUND.svg`, `TAXIWAYS.svg`, `RWY_*.svg`)
  remain in the folders untouched for compatibility; they are not published
  plates and the catalogue never returns them.
- `public/assets/maps/airport-layouts.json` is alignment/overlay data generated
  from the original chart layers (taxiway lines, runway numbers, gates, fuel,
  hangars, aprons, labels). It is a separate layer drawn over the unchanged
  original chart, not a replacement for it.
- `src/data/ChartOffsets.js`, `src/data/ChartPlacement.js` and the generated
  C++ geometry remain alignment data only. The original published files are
  never edited to hide a licence or to add the overlay.
- The chart catalogue (`api/controllers/Charts.php`) only lists the original
  files. It does not relicense them.

## What is not covered

`coast.svg`, `boundaries.svg`, `rings.svg`, the icons and the aircraft drawings
come from the upstream GPL-3.0 project (see `ATTRIBUTION.md`). They are not part
of the ptfs-charts licence.
