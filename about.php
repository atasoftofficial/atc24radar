<?php require_once __DIR__ . '/inc/auth/page-guard.php'; ?>
<!doctype html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>ATC24 Radar — Credits &amp; License</title>
    <link rel="icon" type="image/svg+xml" href="public/assets/favicon.svg?v=8.2.0.1" />
    <!-- ATASOFT: same two type roles as the radar (see inc/fonts.php for why
         these weights and display=swap). -->
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link rel="stylesheet"
        href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600&display=swap">
    <link rel="stylesheet" href="about.css">
</head>
<body>
<!-- ATASOFT: was "index.html", which does not exist in this deployment (the
     radar is index.php, served by DirectoryIndex) - it 404'd in production.
     "./" resolves correctly whether the host serves index.php or index.html. -->
<a class="back-link" href="./">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
    Back to radar
</a>
<div class="container">
    <div class="hero">
        <img class="hero__icon" src="public/assets/favicon.svg?v=8.2.0.1" width="52" height="52" alt="" />
        <div>
            <h1>ATC24 Radar</h1>
            <p class="hero__tag">by ATASOFT — a free, non-commercial community project</p>
        </div>
    </div>

    <!-- ATASOFT: the license statement, deliberately above the pitch. Both
         upstream licenses (GPL-3.0 and, for the rebuilt IPPH charts, CC BY-SA
         4.0) oblige us to hand the source to everyone who uses this site, so
         the person looking for it should not have to scroll or guess. -->
    <section class="source">
        <p class="source__kicker">Source code &middot; GPL-3.0</p>
        <h2 class="source__title">The complete source of this site is public.</h2>
        <p>
            Everything this radar, its planner, its ATIS board and its PHP endpoints run is published at
        </p>
        <a class="source__repo" href="https://github.com/atasoftofficial/atc24radar/" target="_blank"
            rel="noopener">github.com/atasoftofficial/atc24radar</a>
        <p>
            The repository contains the whole project, not a sample: the frontend modules, the server
            endpoints, the chart and aircraft artwork, the verification tools, the full
            <a href="https://www.gnu.org/licenses/gpl-3.0.html" target="_blank" rel="noopener">GPL-3.0</a>
            license text, and <code>ATTRIBUTION.md</code> with every upstream credit. Everything on this
            site is under that license - there is no closed or withheld part of the build - because
            GPL-3.0 and CC BY-SA 4.0 require a distributed derivative to ship its source, not because it
            was a favour. Fork it, host it, change it; just keep the license and the credits with it.
        </p>
        <p class="source__note">
            The per-deployment secrets are absent from the repository: the admin password hash
            (<code>inc/admin-credentials.php</code>), the Discord/Bloxlink credentials
            (<code>inc/secrets/credentials.php</code>) and the SMTP credentials
            (<code>inc/secrets/mail.php</code>). Each is replaced by a documented template in the same
            folder; the running site's values never leave the server.
        </p>
    </section>

    <!-- ATASOFT: the pitch, for controllers rather than for the credits list.
         Every claim here maps to a feature that actually exists in this build
         (see FEATURE_MATRIX.md) - no invented user numbers, no fake reviews. -->
    <section class="promo">
        <p class="promo__kicker">Free &middot; Discord sign-in &middot; No download</p>
        <h2 class="promo__title">Your job, with a better radar.</h2>
        <p class="promo__lead">
            ATC24 Radar by ATASOFT is a free browser radar for <strong>PTFS / ATC24</strong> controllers.
            Open a tab, sign in with Discord, pick your field, and work the traffic - nothing to install,
            no paid tier hiding the useful parts. It is a community project, and it is meant to make a
            controller's shift easier.
        </p>
        <ul class="promo__list">
            <li><strong>Your board fills itself.</strong> Filed departures and arrivals appear before the
                aircraft is even airborne, and the fields the system already knows - type, destination,
                origin, filed level - are written in for you.</li>
            <li><strong>The next controller sees your clearance.</strong> Squawk, cleared level, runway, SID,
                stand and the &ldquo;cleared&rdquo; tick are shared between the controllers working that flight, so
                nobody is guessing what the previous position issued.</li>
            <li><strong>Level check at a glance.</strong> A flight sitting on its level is marked automatically
                (&plusmn;200 ft), so a glance across a busy board tells you who is level and who is not.</li>
            <li><strong>ATIS without alt-tabbing.</strong> Read every published report on the network, and load
                a field's runways and QNH straight into the ATIS generator.</li>
            <li><strong>Everything else a controller asks for:</strong> live radar with trails and altitude
                colouring, ground view, split screen, airport charts, approach and centreline tools, Centre
                mode, emergency and traffic alerts, and a measuring tool.</li>
        </ul>
        <p class="promo__cta">
            <a class="promo__button" href="./">Open the radar</a>
            <span class="promo__note">Free to use. Unofficial and not affiliated with PTFS/ATC24 or Roblox.</span>
        </p>
    </section>

    <h2>What this is</h2>
    <p>
        ATC24 Radar is a radar client for <strong>Roblox Pilot Training Flight Simulator (PTFS)</strong> /
        <strong>ATC24</strong>. It is an independent community project and is <strong>not affiliated with,
        endorsed by, or sponsored by</strong> Roblox Corporation, the PTFS/ATC24 development team, or any
        airline referenced in aircraft callsign data.
    </p>

    <h2>Credits &amp; attribution</h2>
    <p>
        This build is a redesign of the open-source
        <a href="https://github.com/t-arpin/atc24radar" target="_blank" rel="noopener">atc24radar</a>
        project by <strong>t-arpin</strong>, licensed under the
        <a href="https://www.gnu.org/licenses/gpl-3.0.html" target="_blank" rel="noopener">GNU GPL-3.0</a>.
        The original project's radar rendering, backend data server, ground view, split-screen system,
        measuring tool, label system and airport charts are the functional foundation of this build.
        ATASOFT's contribution is the port to plain PHP and static frontend, a full visual redesign and
        rebrand, the corrected scope geometry (runway-registered charts, range rings, data blocks), the
        flight planner, the published ATIS board, Centre mode, follow-flight, the shared DEP/ARR boards,
        the traffic/emergency alerts, and the documentation. All of it is published under the same
        GPL-3.0 terms at
        <a href="https://github.com/atasoftofficial/atc24radar/" target="_blank" rel="noopener">github.com/atasoftofficial/atc24radar</a>.
    </p>
    <ul>
        <li><strong>t-arpin</strong> — original author of atc24radar (functional base of this build)</li>
        <li><strong>Tristan3D3</strong> — credited contributor in the original project</li>
        <li><strong>Autumnhd</strong> — author of
            <a href="https://github.com/HotDog640/24RC" target="_blank" rel="noopener">24RC</a>, a separate
            GPL-3.0 ATC24 radar client that was reviewed as part of this project's research but whose code is
            <em>not</em> included in this build (see Architecture notes below)</li>
        <li><strong>ATASOFT</strong> — PHP port, redesign and rebrand, corrected scope geometry, flight
            planner, ATIS board, Centre mode, follow-flight, shared DEP/ARR boards, alerts, documentation —
            all published at
            <a href="https://github.com/atasoftofficial/atc24radar/" target="_blank" rel="noopener">github.com/atasoftofficial/atc24radar</a></li>
    </ul>
    <p>
        The aircraft symbols on the scope are real top-view aircraft drawings, one single-piece SVG per
        aircraft type, from
        <a href="https://github.com/RexKramer1/AircraftShapesSVG" target="_blank" rel="noopener">RexKramer1/AircraftShapesSVG</a>
        (GPL-3.0). The files ship with this build in <code>public/assets/aircraft-shapes/</code> and are baked
        into the scope by <code>tools/build-aircraft-shapes.mjs</code>; the scope's size, orientation and
        data-block offsets are derived from those drawings. Where a type has no drawing of its own, its
        associated note in that file names the real aircraft of the same class that stands in.
    </p>
    <p>
        The airport charts are not all ours, and the difference matters. The charts for every airport
        except IPPH are the upstream project's own files (GPL-3.0). The <strong>IPPH</strong> ground and
        runway charts were rebuilt for this build from the published PTFS chart artwork of
        <a href="https://github.com/Treelon/ptfs-charts" target="_blank" rel="noopener">Treelon/ptfs-charts</a>,
        which is licensed <strong>CC BY-SA 4.0</strong> - so those three SVGs stay CC BY-SA 4.0, keep the
        attribution notice in their own file header, and must stay under that license if you redistribute
        them. The site's type is IBM Plex Sans / Mono, copyright IBM, SIL Open Font License 1.1, loaded
        from Google Fonts.
    </p>
    <p>
        No proprietary or closed-source code originating from either upstream project is claimed as ATASOFT's
        own. This build remains licensed under GPL-3.0 in full — see <a href="LICENSE">LICENSE</a> — and the
        complete source is published at
        <a href="https://github.com/atasoftofficial/atc24radar/" target="_blank" rel="noopener">github.com/atasoftofficial/atc24radar</a>.
    </p>

    <h2>How the data works</h2>
    <p>
        Aircraft positions are polled server-side from ATC24's public <strong>main-server</strong> endpoint
        (<code>https://24data.ptfs.app/acft-data</code>) every 3 seconds by a small PHP endpoint
        (<code>data.php</code>), cached for that interval and re-served to the browser — the API sends no
        permissive CORS header, so the browser cannot call it directly. ATIS reports come from
        <code>https://24data.ptfs.app/atis</code> (all airports at once, cached 6 s) and the published
        report list from <code>ws.awdevsoftware.org/atis</code>, through <code>atis-list.php</code>.
    </p>
    <p>
        Flight plans are only streamed on ATC24's own WebSocket feed, which a per-request PHP host cannot
        hold open; this build therefore does <strong>not</strong> pretend to have them. Every aircraft's
        filed plan is empty and its status reads <code>No FLP</code>, exactly as the radar already showed
        for an aircraft without a plan. Fields ATC24 does not provide (such as controller/sector
        assignment) are not shown or invented. <code>docs.php</code> documents every endpoint, its cache
        and its exact data shape.
    </p>

    <h2>Open-source licenses</h2>
    <p>
        The code of this project is licensed under the <strong>GNU GPL-3.0</strong> — see
        <a href="LICENSE">LICENSE</a> for the full text, and
        <a href="https://github.com/atasoftofficial/atc24radar/" target="_blank" rel="noopener">the
        repository</a> for the complete source under that license.
    </p>
    <details>
        <summary>Third-party licenses in this build</summary>
        <ul>
            <li>atc24radar (t-arpin) — GPL-3.0: functional base, most airport charts, map layers</li>
            <li>AircraftShapesSVG (RexKramer1) — GPL-3.0: the per-type aircraft drawings</li>
            <li>ptfs-charts (Treelon) — CC BY-SA 4.0: the IPPH charts rebuilt for this build</li>
            <li>IBM Plex Sans / Mono — SIL OFL 1.1: loaded from Google Fonts, license text at
                <a href="https://openfontlicense.org/" target="_blank" rel="noopener">openfontlicense.org</a></li>
        </ul>
    </details>
    <p>
        The PHP build itself has no third-party runtime dependencies: no Composer packages, no npm
        install, no build step. The unused Node/Express backend kept for reference in
        <code>legacy-node-backend/</code> uses MIT-licensed packages.
    </p>

    <h2>More</h2>
    <p>
        Source code: <a href="https://github.com/atasoftofficial/atc24radar/" target="_blank" rel="noopener">github.com/atasoftofficial/atc24radar</a>
        — that repository holds <a href="https://github.com/atasoftofficial/atc24radar/blob/main/ATTRIBUTION.md" target="_blank" rel="noopener">ATTRIBUTION.md</a>,
        <a href="https://github.com/atasoftofficial/atc24radar/blob/main/FEATURE_MATRIX.md" target="_blank" rel="noopener">FEATURE_MATRIX.md</a> and <a href="https://github.com/atasoftofficial/atc24radar/blob/main/DEPLOYMENT.md" target="_blank" rel="noopener">DEPLOYMENT.md</a> as
        well. This host does not serve Markdown files, so those three links open on GitHub; the HTML documentation is here: <a href="https://github.com/atasoftofficial/atc24radar/blob/main/ATTRIBUTION.md" target="_blank" rel="noopener">ATTRIBUTION.md</a>,
        <a href="https://github.com/atasoftofficial/atc24radar/blob/main/FEATURE_MATRIX.md" target="_blank" rel="noopener">FEATURE_MATRIX.md</a>, <a href="https://github.com/atasoftofficial/atc24radar/blob/main/DEPLOYMENT.md" target="_blank" rel="noopener">DEPLOYMENT.md</a>,
        <a href="docs.php">technical docs</a> and the <a href="guide.php">user guide</a>.
    </p>
</div>
</body>
</html>
