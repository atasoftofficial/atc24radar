<?php
require_once __DIR__ . '/inc/public-shell.php';
?>
<!doctype html>
<html lang="en">
<head>
<?php if (function_exists('atasoft_csp_meta')) { atasoft_csp_meta(); } ?>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>About ATC24 Radar | Free, Open-Source Radar by ATASOFT</title>
    <meta name="description" content="ATC24 Radar is a free, open-source Roblox PTFS and ATC24 radar by ATASOFT. Read the project story, data credits, license and the AWDEV ATIS feed.">
    <?php atasoft_public_meta('/about', 'About ATC24 Radar | Free, Open-Source Radar by ATASOFT', 'ATC24 Radar is a free, open-source Roblox PTFS and ATC24 radar by ATASOFT. Read the project story, data credits, license and the AWDEV ATIS feed.'); ?>
    <meta name="theme-color" content="#060814">
    <link rel="icon" type="image/svg+xml" href="public/assets/favicon.svg?v=8.1.0">
    <link rel="alternate icon" type="image/png" href="public/assets/icon.png?v=8.1.0">
    <link rel="apple-touch-icon" href="public/assets/apple-touch-icon.png?v=8.1.0">
    <?php require __DIR__ . '/inc/fonts.php'; ?>
    <link rel="stylesheet" href="public/style-public.css?v=<?= @filemtime(__DIR__ . '/public/style-public.css') ?: time() ?>" <?= atasoft_sri('public/style-public.css') ?>>
    <link rel="stylesheet" href="public/style-v10-pages.css?v=<?= @filemtime(__DIR__ . '/public/style-v10-pages.css') ?: time() ?>" <?= atasoft_sri('public/style-v10-pages.css') ?>>
</head>
<body class="public-body public-about" data-radar-mode="transparent" data-surface-map="transparent">
<?php atasoft_public_header('about'); ?>

<main class="ab-main" id="public-content">
    <section class="ab-hero">
        <div class="ab-hero__copy">
            <p class="ab-kicker">About / ATASOFT</p>
            <h1 class="ab-title">A free radar for <em>ATC24</em> controllers.</h1>
            <p class="ab-lede">
                ATC24 Radar is an independent, non-commercial browser radar for Roblox
                Pilot Training Flight Simulator / ATC24. It reads the public network
                feeds, puts the traffic on one scope, and keeps the source open for
                everyone who uses it.
            </p>
            <div class="ab-actions">
                <a class="ab-btn ab-btn--primary" href="/">OPEN THE RADAR <span aria-hidden="true">&rarr;</span></a>
                <a class="ab-btn" href="/guide">READ THE GUIDE</a>
            </div>
        </div>
        <aside class="ab-facts" aria-label="Project facts">
            <p class="ab-facts__label">Project record</p>
            <dl>
                <div><dt>Project</dt><dd>ATC24 Radar</dd></div>
                <div><dt>Built by</dt><dd>ATASOFT</dd></div>
                <div><dt>License</dt><dd>GPL-3.0</dd></div>
                <div><dt>Cost</dt><dd>Free</dd></div>
                <div><dt>Install</dt><dd>None</dd></div>
                <div><dt>ATIS feed</dt><dd>AWDEV</dd></div>
            </dl>
        </aside>
    </section>

    <section class="ab-section" id="awdev">
        <div class="ab-section__aside">
            <span class="ab-index">01 / DATA</span>
            <h2>AWDEV</h2>
        </div>
        <div class="ab-section__body">
            <div class="ab-card ab-awdev">
                <div class="ab-awdev__mark" aria-hidden="true">AW</div>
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
                    <p><strong>Credit:</strong> AWDEV &mdash; published ATIS feed and infrastructure.</p>
                </div>
            </div>
        </div>
    </section>

    <section class="ab-section" id="source">
        <div class="ab-section__aside">
            <span class="ab-index">02 / SOURCE</span>
            <h2>Open by license, not by favour.</h2>
        </div>
        <div class="ab-section__body">
            <h2>The complete source of this site is public.</h2>
            <p>
                Everything this radar, its planner, its ATIS board and its PHP endpoints
                run is published under <strong>GPL-3.0</strong>:
            </p>
            <p>
                <a class="ab-btn" href="https://github.com/atasoftofficial/atc24radar/" target="_blank" rel="noopener">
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
            <p class="ab-note">
                Deployment secrets are absent from the repository: the admin password
                hash, the Discord/Bloxlink credentials and the SMTP credentials. Each is
                replaced by a documented template in the same folder; the running site's
                values stay on the server.
            </p>
        </div>
    </section>

    <section class="ab-section" id="what">
        <div class="ab-section__aside">
            <span class="ab-index">03 / SCOPE</span>
            <h2>What this is</h2>
        </div>
        <div class="ab-section__body">
            <h2>One scope for the whole shift.</h2>
            <p>
                Pick a field, open the scope and work the traffic. Filed departures and
                arrivals fill the boards; squawk, cleared level, runway, SID and stand are
                shared between controllers; level check, alerts, ATIS, charts, ground view,
                split screen and Centre mode are in the same window.
            </p>
            <div class="ab-grid">
                <article class="ab-card">
                    <h3>Radar</h3>
                    <p>Live traffic with trails, altitude colouring, range rings, ground view, split screen, charts and approach tools.</p>
                </article>
                <article class="ab-card">
                    <h3>Boards</h3>
                    <p>Filed departures and arrivals appear before the aircraft is airborne, with the known flight plan fields written in.</p>
                </article>
                <article class="ab-card">
                    <h3>ATIS</h3>
                    <p>Every published report in one searchable board, plus a generator that loads a field's runways and QNH.</p>
                </article>
                <article class="ab-card">
                    <h3>Operations</h3>
                    <p>Conflicts, arrival sequence, shift handover and predicted tracks share the same pure logic on web and Windows.</p>
                </article>
            </div>
            <p class="ab-disclaimer">
                ATC24 Radar is <strong>not affiliated with, endorsed by, or sponsored by</strong>
                Roblox Corporation, the PTFS/ATC24 development team, or any airline
                referenced in aircraft data.
            </p>
        </div>
    </section>

    <section class="ab-section" id="credits">
        <div class="ab-section__aside">
            <span class="ab-index">04 / CREDITS</span>
            <h2>The people and projects behind it.</h2>
        </div>
        <div class="ab-section__body">
            <h2>Credits &amp; attribution</h2>
            <p>
                This build is a redesign of the open-source
                <a href="https://github.com/t-arpin/atc24radar" target="_blank" rel="noopener">atc24radar</a>
                project by <strong>t-arpin</strong>. The original radar rendering, backend data
                server, ground view, split-screen system, measuring tool, label system and
                airport charts are the functional foundation of this build.
            </p>
            <div class="ab-credits">
                <div class="ab-credit"><strong>t-arpin</strong><span>Original author of atc24radar &mdash; functional base</span></div>
                <div class="ab-credit"><strong>Tristan3D3</strong><span>Credited contributor in the original project</span></div>
                <div class="ab-credit"><strong>Autumnhd / 24RC</strong><span>Separate GPL-3.0 radar client reviewed as research; no code included</span></div>
                <div class="ab-credit"><strong>AWDEV</strong><span>Published ATIS feed at ws.awdevsoftware.org</span></div>
                <div class="ab-credit"><strong>ATASOFT</strong><span>PHP port, redesign and rebrand, scope geometry, planner, ATIS board, Centre mode, follow-flight, shared boards, alerts, documentation</span></div>
                <div class="ab-credit"><strong>RexKramer1 / AircraftShapesSVG</strong><span>GPL-3.0 top-view aircraft drawings</span></div>
                <div class="ab-credit"><strong>Treelon / ptfs-charts</strong><span>CC BY-SA 4.0 source artwork for the rebuilt IPPH charts</span></div>
                <div class="ab-credit"><strong>IBM Plex Sans / Mono</strong><span>SIL Open Font License 1.1</span></div>
            </div>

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

    <section class="ab-section" id="data">
        <div class="ab-section__aside">
            <span class="ab-index">05 / DATA</span>
            <h2>How the data works</h2>
        </div>
        <div class="ab-section__body">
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
                <li>atc24radar (t-arpin) &mdash; GPL-3.0: functional base, most airport charts, map layers</li>
                <li>AircraftShapesSVG (RexKramer1) &mdash; GPL-3.0: per-type aircraft drawings</li>
                <li>ptfs-charts (Treelon) &mdash; CC BY-SA 4.0: IPPH charts rebuilt for this build</li>
                <li>IBM Plex Sans / Mono &mdash; SIL OFL 1.1: loaded from Google Fonts</li>
            </ul>
            <p>
                The PHP build has no third-party runtime dependencies: no Composer
                packages, no npm install, no build step. The unused Node/Express backend
                kept for reference in <code>legacy-node-backend/</code> uses MIT-licensed
                packages.
            </p>
        </div>
    </section>

    <div class="ab-endcap">
        <div>
            <strong>Ready to work the scope?</strong>
            <p>Free to use. Discord sign-in, no download for the browser radar.</p>
        </div>
        <div class="ab-actions">
            <a class="ab-btn ab-btn--primary" href="/">OPEN THE RADAR <span aria-hidden="true">&rarr;</span></a>
            <a class="ab-btn" href="/docs">TECHNICAL DOCS</a>
        </div>
    </div>
</main>

<?php atasoft_public_footer(); ?>
</body>
</html>
