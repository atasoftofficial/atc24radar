<?php
require_once __DIR__ . '/inc/public-shell.php';
?>
<!doctype html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>About ATC24 Radar | Free, Open-Source Radar by ATASOFT</title>
    <meta name="description" content="ATC24 Radar is a free, open-source Roblox PTFS and ATC24 radar by ATASOFT. Read the project story, data credits, license and the AWDEV ATIS feed.">
    <?php atasoft_public_meta('/about', 'About ATC24 Radar | Free, Open-Source Radar by ATASOFT', 'ATC24 Radar is a free, open-source Roblox PTFS and ATC24 radar by ATASOFT. Read the project story, data credits, license and the AWDEV ATIS feed.'); ?>
    <meta name="theme-color" content="#f3efe6">
    <link rel="icon" type="image/svg+xml" href="public/assets/favicon.svg?v=8.7.7">
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link rel="stylesheet" media="print" onload="this.media='all'" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap">
    <noscript><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap"></noscript>
    <link rel="stylesheet" href="public/style-public.css?v=<?= @filemtime(__DIR__ . '/public/style-public.css') ?: time() ?>">
</head>
<body class="public-body public-about">
<?php atasoft_public_header('about'); ?>

<main class="public-main" id="public-content">
    <section class="public-hero">
        <div>
            <p class="public-kicker">About / ATASOFT</p>
            <h1>A free radar for <em>ATC24</em> controllers.</h1>
            <p class="public-hero__lede">
                ATC24 Radar is an independent, non-commercial browser radar for Roblox
                Pilot Training Flight Simulator / ATC24. It reads the public network
                feeds, puts the traffic on one scope, and keeps the source open for
                everyone who uses it.
            </p>
            <div class="public-actions">
                <a class="public-button" href="/">OPEN THE RADAR <span aria-hidden="true">&rarr;</span></a>
                <a class="public-button public-button--quiet" href="/guide">READ THE GUIDE</a>
            </div>
        </div>
        <aside class="public-panel" aria-label="Project facts">
            <p class="public-panel__label">Project record</p>
            <dl class="public-stats">
                <div><dt>Project</dt><dd>ATC24 Radar</dd></div>
                <div><dt>Built by</dt><dd>ATASOFT</dd></div>
                <div><dt>License</dt><dd>GPL-3.0</dd></div>
                <div><dt>Cost</dt><dd>Free</dd></div>
                <div><dt>Install</dt><dd>None</dd></div>
                <div><dt>ATIS feed</dt><dd>AWDEV</dd></div>
            </dl>
        </aside>
    </section>

    <section class="public-section" id="awdev">
        <div class="public-section__aside">
            <span class="public-section__index">01 / DATA</span>
            <h2>AWDEV</h2>
        </div>
        <div class="public-section__content">
            <div class="public-awdev">
                <div class="public-awdev__mark" aria-hidden="true">AW</div>
                <div>
                    <h3>AWDEV powers the published ATIS list.</h3>
                    <p>
                        The public ATIS board, Centre mode and the flight planner read the
                        published report list from <code>ws.awdevsoftware.org/atis</code>,
                        the service operated by <strong>AWDEV</strong>. That feed is why a
                        controller can read every published report on the network without
                        opening a second tool.
                    </p>
                    <p>
                        The board does not rewrite AWDEV's data: the report text stays verbatim,
                        and the runway and QNH fields are shown beside the text they were read
                        from. Aircraft and airport ATIS still come from ATC24's own public
                        endpoint; AWDEV supplies the published list.
                    </p>
                    <p><strong>Credit:</strong> AWDEV — published ATIS feed and infrastructure.</p>
                </div>
            </div>
        </div>
    </section>

    <section class="public-section" id="source">
        <div class="public-section__aside">
            <span class="public-section__index">02 / SOURCE</span>
            <h2>Open by license, not by favour.</h2>
        </div>
        <div class="public-section__content">
            <h2>The complete source of this site is public.</h2>
            <p>
                Everything this radar, its planner, its ATIS board and its PHP endpoints
                run is published under <strong>GPL-3.0</strong>:
            </p>
            <p>
                <a class="public-button public-button--quiet" href="https://github.com/atasoftofficial/atc24radar/" target="_blank" rel="noopener">
                    github.com/atasoftofficial/atc24radar <span aria-hidden="true">&nearr;</span>
                </a>
            </p>
            <p>
                The repository contains the whole project, not a sample: the frontend
                modules, the server endpoints, the chart and aircraft artwork, the
                verification tools, the full license text and every upstream credit in
                <code>ATTRIBUTION.md</code>. Fork it, host it, change it; keep the license
                and the credits with it.
            </p>
            <p class="public-note">
                Deployment secrets are absent from the repository: the admin password
                hash, the Discord/Bloxlink credentials and the SMTP credentials. Each is
                replaced by a documented template in the same folder; the running site's
                values stay on the server.
            </p>
        </div>
    </section>

    <section class="public-section" id="what">
        <div class="public-section__aside">
            <span class="public-section__index">03 / SCOPE</span>
            <h2>What this is</h2>
        </div>
        <div class="public-section__content">
            <h2>One scope for the whole shift.</h2>
            <p>
                Pick a field, open the scope and work the traffic. Filed departures and
                arrivals fill the boards; squawk, cleared level, runway, SID and stand are
                shared between controllers; level check, alerts, ATIS, charts, ground view,
                split screen and Centre mode are in the same window.
            </p>
            <div class="public-grid">
                <article class="public-card">
                    <h3>Radar</h3>
                    <p>Live traffic with trails, altitude colouring, range rings, ground view, split screen, charts and approach tools.</p>
                </article>
                <article class="public-card">
                    <h3>Boards</h3>
                    <p>Filed departures and arrivals appear before the aircraft is airborne, with the known flight plan fields written in.</p>
                </article>
                <article class="public-card">
                    <h3>ATIS</h3>
                    <p>Every published report in one searchable board, plus a generator that loads a field's runways and QNH.</p>
                </article>
                <article class="public-card">
                    <h3>Operations</h3>
                    <p>Conflicts, arrival sequence, shift handover and predicted tracks share the same pure logic on web and Windows.</p>
                </article>
            </div>
            <p style="margin-top:22px">
                ATC24 Radar is <strong>not affiliated with, endorsed by, or sponsored by</strong>
                Roblox Corporation, the PTFS/ATC24 development team, or any airline
                referenced in aircraft data.
            </p>
        </div>
    </section>

    <section class="public-section" id="credits">
        <div class="public-section__aside">
            <span class="public-section__index">04 / CREDITS</span>
            <h2>The people and projects behind it.</h2>
        </div>
        <div class="public-section__content">
            <h2>Credits &amp; attribution</h2>
            <p>
                This build is a redesign of the open-source
                <a href="https://github.com/t-arpin/atc24radar" target="_blank" rel="noopener">atc24radar</a>
                project by <strong>t-arpin</strong>. The original radar rendering, backend data
                server, ground view, split-screen system, measuring tool, label system and
                airport charts are the functional foundation of this build.
            </p>
            <div class="public-credit"><strong>t-arpin</strong><span>Original author of atc24radar — functional base</span></div>
            <div class="public-credit"><strong>Tristan3D3</strong><span>Credited contributor in the original project</span></div>
            <div class="public-credit"><strong>Autumnhd / 24RC</strong><span>Separate GPL-3.0 radar client reviewed as research; no code included</span></div>
            <div class="public-credit"><strong>AWDEV</strong><span>Published ATIS feed at ws.awdevsoftware.org</span></div>
            <div class="public-credit"><strong>ATASOFT</strong><span>PHP port, redesign and rebrand, scope geometry, planner, ATIS board, Centre mode, follow-flight, shared boards, alerts, documentation</span></div>
            <div class="public-credit"><strong>RexKramer1 / AircraftShapesSVG</strong><span>GPL-3.0 top-view aircraft drawings</span></div>
            <div class="public-credit"><strong>Treelon / ptfs-charts</strong><span>CC BY-SA 4.0 source artwork for the rebuilt IPPH charts</span></div>
            <div class="public-credit"><strong>IBM Plex Sans / Mono</strong><span>SIL Open Font License 1.1</span></div>

            <h3>Aircraft, charts and type</h3>
            <p>
                The aircraft symbols are single-piece SVG drawings from
                <a href="https://github.com/RexKramer1/AircraftShapesSVG" target="_blank" rel="noopener">RexKramer1/AircraftShapesSVG</a>
                (GPL-3.0), baked into the scope by
                <code>tools/build-aircraft-shapes.mjs</code>. The airport charts are the
                upstream project's own files (GPL-3.0), except the <strong>IPPH</strong>
                ground and runway charts, rebuilt from
                <a href="https://github.com/Treelon/ptfs-charts" target="_blank" rel="noopener">Treelon/ptfs-charts</a>
                (CC BY-SA 4.0). Those three SVGs stay CC BY-SA 4.0 and keep their
                attribution notice. The site's type is IBM Plex Sans / Mono, loaded from
                Google Fonts under the SIL Open Font License 1.1.
            </p>
            <p>
                No proprietary or closed-source code from either upstream project is
                claimed as ATASOFT's own. This build remains GPL-3.0 in full; see
                <a href="/LICENSE">LICENSE</a> and the
                <a href="https://github.com/atasoftofficial/atc24radar/blob/main/ATTRIBUTION.md" target="_blank" rel="noopener">attribution file</a>.
            </p>
        </div>
    </section>

    <section class="public-section" id="data">
        <div class="public-section__aside">
            <span class="public-section__index">05 / DATA</span>
            <h2>How the data works</h2>
        </div>
        <div class="public-section__content">
            <h2>Public feeds, honestly labelled.</h2>
            <p>
                Aircraft positions are polled server-side from ATC24's public
                <strong>main-server</strong> endpoint
                (<code>https://24data.ptfs.app/acft-data</code>) every 3 seconds by
                <code>data.php</code>, cached for that interval and re-served to the
                browser. ATIS reports come from <code>https://24data.ptfs.app/atis</code>
                (all airports at once, cached 6 s), and the published report list comes
                from <strong>AWDEV</strong> at <code>ws.awdevsoftware.org/atis</code>
                through <code>atis-list.php</code>.
            </p>
            <p>
                Flight plans are only streamed on ATC24's own WebSocket feed, which a
                per-request PHP host cannot hold open; this build does not pretend to have
                them. Every aircraft's filed plan is empty and its status reads
                <code>No FLP</code>, exactly as the radar already showed for an aircraft
                without a plan. Fields ATC24 does not provide are not shown or invented.
            </p>
            <h3>Open-source licenses in this build</h3>
            <ul>
                <li>atc24radar (t-arpin) — GPL-3.0: functional base, most airport charts, map layers</li>
                <li>AircraftShapesSVG (RexKramer1) — GPL-3.0: per-type aircraft drawings</li>
                <li>ptfs-charts (Treelon) — CC BY-SA 4.0: IPPH charts rebuilt for this build</li>
                <li>IBM Plex Sans / Mono — SIL OFL 1.1: loaded from Google Fonts</li>
            </ul>
            <p>
                The PHP build has no third-party runtime dependencies: no Composer
                packages, no npm install, no build step. The unused Node/Express backend
                kept for reference in <code>legacy-node-backend/</code> uses MIT-licensed
                packages.
            </p>
        </div>
    </section>

    <div class="public-endcap">
        <div>
            <strong>Ready to work the scope?</strong>
            <p>Free to use. Discord sign-in, no download for the browser radar.</p>
        </div>
        <div class="public-actions" style="margin:0">
            <a class="public-button" href="/">OPEN THE RADAR <span aria-hidden="true">&rarr;</span></a>
            <a class="public-button public-button--quiet" href="/docs">TECHNICAL DOCS</a>
        </div>
    </div>
</main>

<?php atasoft_public_footer(); ?>
</body>
</html>
