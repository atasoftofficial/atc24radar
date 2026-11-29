ATC24 Radar 8.4.3 - website upload

Upload the folders and files inside this archive to the site root, keeping the
same paths. This is an overlay for the existing 8.4.2 installation; it does not
replace the database, accounts or settings.

WHAT THIS RELEASE FIXES

- Follow ATIS now selects every runway in the ARR section, so each arrival
  runway gets its centreline and ILS cone. A manual Approach Selector tick
  still overrides the ATIS choice.
- The native aircraft model lookup is case-insensitive. Boeing, Airbus,
  Embraer, helicopter and GA types now resolve to their own SVG shapes instead
  of every aircraft falling back to the 737 symbol.
- Positions glide over 900 ms and the nose eases through turns, while the tag
  and aircraft panel keep the instantaneous feed heading.
- IN, OUT and EM rings mark airspace crossings for five seconds, using the
  website colours and labels.
- A single empty scope click no longer closes the aircraft panel; two clicks
  close it. With no panel open the old double-click zoom reset remains.
- The Windows readback is now one persistent SAPI voice queue: Microsoft
  David, rate -1, one sentence after another, with each notification's volume.
  The per-sentence PowerShell process is gone.
- Chat GET and POST send the paired desktop session as a Bearer token as well
  as the cookie. An expired browser cookie no longer causes a permanent 401,
  and the drawer shows 401 / 403 / offline states.
- Discord RPC shutdown clears its global connection before destroying it, so
  Reconnect and the 15 s retry work after Discord restarts or another RPC app
  was open.
- Online ATCs is grouped by field and drawn as the website card grid: airport
  code, position pill, holder, waiting count and next queue handle.
- Notifications sit top-right below the command strip and move to a free corner
  while the aircraft, settings or chat panel covers that space.
- The aircraft feed keeps its one-second cadence and now has a short request
  timeout, so a stalled feed cannot freeze positions for twelve seconds.
- The first /api/logos.php request localises any missing Imgur logo to
  public/assets/airline-logos/<ICAO>.png and rewrites airline-logos.json to the
  local URL. All 47 logos are already included in this archive.

FILES INCLUDED

- api/logos.php
- api/v24/*.php
- inc/version.php, inc/desktop.php, inc/updates.php
- inc/auth/session.php (cookie + Bearer session fallback)
- inc/logo-store.php (new: Imgur to ICAO localiser)
- logos.php
- download.php
- public/assets/airline-logos.json
- public/assets/airline-logos/*.png (47 files)
- storage/desktop/8.4.3/ (four EXEs, four SVG assets and manifest.json)
- README-UPLOAD-8.4.3.txt

The storage folder is not web-readable directly; the updater and installer
endpoints stream the files named in manifest.json.

VERIFY AFTER UPLOAD

  https://atc24radar.atasoft.xyz/api/v24/update.php?version=8.4.2
  https://atc24radar.atasoft.xyz/api/logos.php
  https://atc24radar.atasoft.xyz/public/assets/airline-logos/THY.png

The update feed should report version 8.4.3 and update_available true. The
logos endpoint should return 47 entries and every URL must point at
/public/assets/airline-logos/<ICAO>.png, not i.imgur.com. The THY PNG should
return HTTP 200.

ATC24Radar.exe SHA-256:
24d417ca184ad74c8686261ac868f267ff75e129b751494de67d9e7377970142

No SQL migration and no .env change are required.
