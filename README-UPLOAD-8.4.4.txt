ATC24 Radar 8.4.4 - website upload

Upload the paths below to the site root, keeping the same paths. This is an
overlay; it does not replace the database, accounts or settings.

WHAT THIS RELEASE FIXES

- The Windows voice now speaks exactly like the website. Every sentence goes
  through the same expansion before SAPI sees it, so:
    IBTH / IBCC     -> "Barthelemy"   (was "I B T H")
    IRFD            -> "Rockford"
    ZZZZ            -> "Zulu Zulu Zulu Zulu"
    IRFD_TWR        -> "Rockford Tower"
    DAL1234         -> "Delta one two three four"
    EXEC1F          -> "Echo X-ray Echo Charlie one Foxtrot"
    BAW123          -> "Speedbird one two three"
    118.100         -> "one one eight decimal one zero zero"
    FL350           -> "Flight level three five zero"
    QNH1013, RWY25 and HDG090 are left alone, as on the website.
- Callsigns are no longer truncated to three letters, so any length and any
  trailing letter is read correctly in traffic, airspace, emergency, flight
  plan and chat notifications.
- The ATIS readback is the website's FAA-style broadcast: departure and arrival
  runways, ILS or visual expectation, wind, visibility, sky condition,
  temperature, dew point, altimeter and the information letter. The raw report
  lines ("IBTH ATIS INFO K ...") are no longer read on top of it.

FILES TO UPLOAD

- storage/desktop/8.4.4/ (whole folder)
    ATC24Radar.exe, ATC24RadarInstaller.exe, ATC24RadarUpdater.exe,
    ATC24Uninstaller.exe, coast.svg, boundaries.svg, rings.svg, favicon.svg,
    manifest.json
- inc/version.php
- api/v24/update.php

No SQL migration, no .env change, no JavaScript or CSS change.

The storage folder is not web-readable directly; the updater and installer
endpoints stream the files named in manifest.json.

VERIFY AFTER UPLOAD

  https://atc24radar.atasoft.xyz/api/v24/update.php?version=8.4.3

The feed must report version 8.4.4 and update_available true, and list the
files above with their SHA-256 values.

SHA-256
  ATC24Radar.exe          e75da85ddebd5ff5e4270ea514d97a35fc6e43707e040e3920e01f17db6ee4b5
  ATC24RadarInstaller.exe 4cf7f50b56ba61dcedb74ca4c836190475e4eb93134b4740dd05b6a09e86141a

ROLLBACK

Delete storage/desktop/8.4.4 and restore inc/version.php to 8.4.3. Running
clients then see the old manifest and stop offering the update.
