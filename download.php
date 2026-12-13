<?php
declare(strict_types=1);

require_once __DIR__ . '/inc/version.php';
require_once __DIR__ . '/inc/updates.php';
require_once __DIR__ . '/inc/desktop.php';
require_once __DIR__ . '/inc/public-shell.php';

$version = atasoft_desktop_latest_version();
$manifest = atasoft_desktop_manifest($version);
$installerExists = ($manifest !== null) && is_file(atasoft_desktop_release_dir($version) . '/ATC24RadarInstaller.exe');
$sizeMb = $manifest !== null ? number_format(((int) $manifest['total_bytes']) / 1048576, 1) : '—';
$releases = array_slice(atasoft_update_releases(), 0, 9);

function dlx(string $value): string
{
    return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}
?>
<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Download ATC24 Radar v<?= dlx($version) ?> | Native Windows ATC App</title>
    <meta name="description" content="Download the native Windows 10 and 11 ATC24 Radar app: live scope, ATIS board, flight planner, replay and automatic updates in one installer." />
    <?php atasoft_public_meta('/download', 'Download ATC24 Radar v' . $version . ' | Native Windows ATC App', 'Download the native Windows 10 and 11 ATC24 Radar app: live scope, ATIS board, flight planner, replay and automatic updates in one installer.'); ?>
    <meta name="theme-color" content="#0a0803" />
    <link rel="icon" href="public/assets/favicon.svg?v=8.7.7" type="image/svg+xml" />
    <?php require __DIR__ . '/inc/fonts.php'; ?>
    <style>
        :root {
            --bg:#0a0803; --bg-elevated:#120e06; --panel:#171107; --panel-alt:#20180a;
            --deep:#0c0903; --border:rgba(212,175,55,.23); --strong:rgba(243,219,144,.40);
            --text:#f6eddc; --dim:rgba(246,237,220,.64); --accent:#d4af37; --accent-2:#f0d78c;
            --success:#93d9a0; --warning:#f2c66b; --danger:#ff8877;
            --ui:"Cormorant Garamond",Georgia,"Times New Roman",serif;
            --data:"Cormorant Garamond",Georgia,"Times New Roman",serif;
        }
        * { box-sizing:border-box; }
        .sr-only { position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap; border:0; }
        body { margin:0; background:radial-gradient(1100px 620px at 50% -8%, #1a1305, var(--bg) 62%); color:var(--text);
            font-family:var(--ui); line-height:1.6; }
        a { color:var(--accent-2); }
        .nav { max-width:1120px; margin:0 auto; padding:22px 26px; display:flex; align-items:center; gap:16px; flex-wrap:wrap; }
        .nav-mark { height:34px; width:auto; display:block; }
        .nav-by { color:var(--dim); font:600 10px/1 var(--data); letter-spacing:.14em; text-transform:uppercase; }
        .nav b { font-family:"Caveat","Segoe Print",cursive; font-size:21px; font-weight:400; letter-spacing:.01em; }
        .nav .spacer { flex:1; }
        .nav .link { color:var(--dim); text-decoration:none; font:600 11px/1 var(--data); letter-spacing:.08em; }
        .nav .link:hover { color:var(--accent-2); }
        .hero { max-width:1120px; margin:0 auto; padding:46px 26px 26px; display:grid; grid-template-columns:1.2fr .8fr; gap:38px; align-items:center; }
        .eyebrow { color:var(--accent-2); font:600 11px/1 var(--data); letter-spacing:.18em; }
        h1 { font-size:clamp(38px,5vw,62px); line-height:1.02; letter-spacing:-.045em; margin:14px 0 16px; }
        h1 span { background:linear-gradient(90deg,var(--accent),var(--accent-2)); -webkit-background-clip:text; background-clip:text; color:transparent; }
        .lead { color:var(--dim); font-size:17px; max-width:610px; margin:0 0 26px; }
        .cta { display:flex; gap:12px; align-items:center; flex-wrap:wrap; }
        .button { display:inline-flex; align-items:center; gap:10px; border-radius:10px; padding:15px 22px;
            font:600 12px/1 var(--data); letter-spacing:.06em; text-decoration:none; border:1px solid transparent; }
        .primary { background:linear-gradient(120deg,var(--accent),#a98622); color:#0a0803; box-shadow:0 14px 38px rgba(212,175,55,.22); }
        .secondary { color:var(--text); border-color:var(--strong); background:var(--panel); }
        .meta { margin-top:16px; color:rgba(246,237,220,.42); font:12px/1.7 var(--data); }
        .scope { position:relative; border:1px solid var(--border); border-radius:20px; overflow:hidden; background:var(--deep);
            box-shadow:0 30px 90px rgba(0,0,0,.55); aspect-ratio:1.12; }
        .scope .grid { position:absolute; inset:0; background-image:linear-gradient(rgba(212,175,55,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(212,175,55,.07) 1px,transparent 1px);
            background-size:48px 48px; }
        .scope .ring { position:absolute; left:50%; top:50%; width:70%; aspect-ratio:1; transform:translate(-50%,-50%);
            border:1px solid rgba(212,175,55,.20); border-radius:50%; }
        .scope .ring:nth-child(3) { width:44%; }
        .scope .ring:nth-child(4) { width:18%; }
        .scope .sweep { position:absolute; left:50%; top:50%; width:36%; height:1px; background:linear-gradient(90deg,rgba(240,215,140,.55),transparent); transform-origin:left center; transform:rotate(-24deg); }
        .scope .ac { position:absolute; width:0; height:0; border-left:5px solid transparent; border-right:5px solid transparent; border-bottom:15px solid var(--accent-2); filter:drop-shadow(0 0 5px rgba(240,215,140,.55)); }
        .scope .ac.a { left:36%; top:38%; transform:rotate(62deg); }
        .scope .ac.b { left:64%; top:56%; transform:rotate(210deg); }
        .scope .ac.c { left:57%; top:28%; transform:rotate(105deg); }
        .scope .tag { position:absolute; font:10px/1 var(--data); color:var(--accent-2); letter-spacing:.05em; }
        .scope .tag.t1 { left:39%; top:34%; } .scope .tag.t2 { left:67%; top:52%; } .scope .tag.t3 { left:60%; top:24%; }
        .scope .top { position:absolute; left:0; right:0; top:0; padding:14px 16px; display:flex; justify-content:space-between;
            font:10px/1 var(--data); letter-spacing:.08em; color:var(--dim); border-bottom:1px solid rgba(212,175,55,.12); }
        .scope .bottom { position:absolute; left:0; right:0; bottom:0; padding:12px 16px; display:flex; gap:14px;
            font:10px/1 var(--data); letter-spacing:.06em; color:var(--dim); border-top:1px solid rgba(212,175,55,.12); background:rgba(12,9,3,.84); }
        .scope .bottom b { color:var(--success); font-weight:600; }
        .cards { max-width:1120px; margin:12px auto 0; padding:28px 26px; display:grid; grid-template-columns:repeat(3,1fr); gap:14px; }
        .card { background:var(--panel); border:1px solid var(--border); border-radius:14px; padding:20px; }
        .card h3 { margin:0 0 8px; font-size:15px; }
        .card p { margin:0; color:var(--dim); font-size:13.5px; }
        .card .num { font:600 11px/1 var(--data); color:var(--accent-2); letter-spacing:.12em; margin-bottom:12px; }
        .section { max-width:1120px; margin:0 auto; padding:26px; }
        .section h2 { font-size:26px; letter-spacing:-.02em; margin:0 0 6px; }
        .section .sub { color:var(--dim); margin:0 0 22px; }
        .req { display:grid; grid-template-columns:repeat(4,1fr); gap:10px; }
        .req div { padding:14px 16px; border:1px solid var(--border); border-radius:10px; background:var(--panel); }
        .req b { display:block; font:600 10px/1 var(--data); letter-spacing:.1em; color:var(--accent-2); margin-bottom:8px; }
        .req span { font-size:13px; color:var(--dim); }
        .history { border:1px solid var(--border); border-radius:14px; overflow:hidden; }
        .release { display:grid; grid-template-columns:110px 1fr auto; gap:18px; padding:16px 20px; border-top:1px solid var(--border); align-items:start; }
        .release:first-child { border-top:0; background:var(--panel-alt); }
        .release .v { font:600 13px/1 var(--data); color:var(--accent-2); }
        .release .v small { display:block; color:var(--dim); font-weight:400; margin-top:6px; font-size:10px; }
        .release h4, .release h3 { margin:0 0 4px; font-size:14px; }
        .release p { margin:0; color:var(--dim); font-size:12.5px; line-height:1.55; }
        .release .badge { font:600 9px/1 var(--data); letter-spacing:.1em; padding:5px 8px; border-radius:999px; border:1px solid var(--strong); color:var(--dim); }
        .release:first-child .badge { color:var(--success); border-color:rgba(147,217,160,.4); background:rgba(147,217,160,.08); }
        footer { max-width:1120px; margin:20px auto 0; padding:24px 26px 40px; border-top:1px solid var(--border); color:rgba(246,237,220,.4);
            font-size:12px; display:flex; justify-content:space-between; gap:18px; flex-wrap:wrap; }
        footer a { color:var(--dim); text-decoration:none; margin-left:16px; }
        footer a:hover { color:var(--accent-2); }
        @media (max-width:880px) { .hero { grid-template-columns:1fr; } .cards, .req { grid-template-columns:1fr 1fr; } }
        @media (max-width:600px) { .cards, .req { grid-template-columns:1fr; } .release { grid-template-columns:1fr; gap:8px; } .nav .link { display:none; } }
    </style>
</head>
<body>
<nav class="nav" aria-label="Main navigation">
    <img class="nav-mark" src="/logo.png" alt="ATC24 Radar by ATASOFT" width="2172" height="724" decoding="async" />
    <span class="nav-by">by ATASOFT</span>
    <div class="spacer"></div>
    <a class="link" href="/">RADAR</a>
    <a class="link" href="/atis">ATIS</a>
    <a class="link" href="/flight-planner">PLANNER</a>
    <a class="link" href="/replay">REPLAY</a>
    <a class="link" href="/status">STATUS</a>
    <a class="link" href="/guide">GUIDE</a>
    <a class="link" href="/about">ABOUT</a>
</nav>

<main id="public-content">
<header class="hero">
    <div>
        <div class="eyebrow">WINDOWS 10 &amp; 11 · x64 · NATIVE</div>
        <h1>Your scope.<br /><span>Off the browser.</span></h1>
        <p class="lead">ATC24 Radar Desktop is the same radar, ATIS board, flight board, planner and replay you know — rebuilt as a native Direct2D application. The split workspace now includes ATC24Browser, an embedded Chromium pane for YouTube and the open web, while the radar domain stays blocked in it by design.</p>
        <div class="cta">
            <?php if ($installerExists): ?>
                <a class="button primary" href="/download/latest-version">DOWNLOAD ATC24 APP</a>
            <?php else: ?>
                <a class="button primary" href="/download/latest-version">DOWNLOAD INSTALLER</a>
            <?php endif; ?>
            <a class="button secondary" href="/">OPEN WEB RADAR</a>
        </div>
        <p class="meta">v<?= dlx($version) ?> · <?= dlx($sizeMb) ?> MB installed · one-file installer · free update checks</p>
    </div>
    <div class="scope" aria-hidden="true">
        <div class="grid"></div><div class="ring"></div><div class="ring"></div><div class="ring"></div>
        <div class="sweep"></div>
        <div class="top"><span>IRFD · 20 NM</span><span>LIVE · UTC 20:24</span></div>
        <div class="ac a"></div><div class="ac b"></div><div class="ac c"></div>
        <div class="tag t1">ANZ193 · 16,900</div><div class="tag t2">QFA281 · 7,200</div><div class="tag t3">DLH670 · 31,000</div>
        <div class="bottom"><span><b>●</b> 18 AIRCRAFT</span><span>14 CONTROLLERS</span><span>ATIS K</span><span>v<?= dlx($version) ?></span></div>
    </div>
</header>

<section class="cards" aria-labelledby="desktop-features-title">
    <h2 class="sr-only" id="desktop-features-title">Desktop app features</h2>
    <div class="card"><div class="num">01 / SCOPE</div><h3>Native Direct2D radar</h3><p>Live traffic, trails, altitude colouring, airport diagrams, the published chart and a selectable aircraft card — drawn by the GPU, not a browser engine.</p></div>
    <div class="card"><div class="num">02 / WORKSPACE</div><h3>Split RADAR + ATIS</h3><p>Two independently updating panes with a divider you can drag. Widen the scope, shrink the ATIS board, or swap the second pane to board, replay or status.</p></div>
    <div class="card"><div class="num">03 / ACCOUNT</div><h3>Browser sign-in, app session</h3><p>Discord handles the account in your default browser. The app receives a revocable 15-day session through a one-time PKCE code — never your password.</p></div>
    <div class="card"><div class="num">04 / UPDATES</div><h3>Changed files only</h3><p>ATC24RadarUpdater checks once a minute. It downloads only files whose SHA-256 changed, verifies every byte, then swaps them in after you choose to update.</p></div>
    <div class="card"><div class="num">05 / PRESENCE</div><h3>Discord Rich Presence</h3><p>Your current ATC position appears on your Discord profile with the ATC24 Radar mark and a download button for other controllers.</p></div>
    <div class="card"><div class="num">06 / STATUS</div><h3>Same status as the site</h3><p>Overload, maintenance and open incidents are pulled from the same public status feed the website shows, with the same red banner and retry guidance.</p></div>
    <div class="card"><div class="num">07 / BROWSER</div><h3>ATC24Browser in the split</h3><p>Open YouTube, YouTube Music or the open web in a Chromium pane without a Google account. atc24radar.atasoft.xyz and its subdomains are blocked in this browser.</p></div>
</section>

<section class="section">
    <h2>What you need</h2>
    <p class="sub">The installer checks the version and refuses to install on an unsupported system.</p>
    <div class="req">
        <div><b>OS</b><span>Windows 10 1809+ or Windows 11, x64</span></div>
        <div><b>DISK</b><span>About <?= dlx($sizeMb) ?> MB in Program Files (x86)</span></div>
        <div><b>NETWORK</b><span>HTTPS access to atc24radar.atasoft.xyz</span></div>
        <div><b>ACCOUNT</b><span>Verified ATC24 Radar account with Discord</span></div>
        <div><b>BROWSER</b><span>Microsoft Edge WebView2 Runtime; Windows 11 and most Windows 10 PCs already have it, and the app links to the Microsoft installer if not</span></div>
    </div>
</section>

<section class="section">
    <h2>Release history</h2>
    <p class="sub">Every release stays listed here. The installer always serves the newest payload.</p>
    <div class="history">
        <?php foreach ($releases as $index => $release): ?>
            <div class="release">
                <div class="v">v<?= dlx((string) $release['version']) ?><small><?= dlx((string) $release['date']) ?></small></div>
                <div>
                    <h3><?= dlx((string) $release['title']) ?></h3>
                    <p><?= dlx(mb_strimwidth((string) $release['summary'], 0, 230, '…')) ?></p>
                </div>
                <span class="badge"><?= $index === 0 ? 'LATEST' : 'ARCHIVE' ?></span>
            </div>
        <?php endforeach; ?>
    </div>
</section>
</main>

<footer>
    <span>© <?= date('Y') ?> ATASOFT · ATC24 Radar v<?= dlx(atasoft_version()) ?> · GPL-3.0</span>
    <span>
        <a href="/terms">Terms</a>
        <a href="/privacy">Privacy</a>
        <a href="/status">Status</a>
        <a href="https://github.com/atasoftofficial/atc24radar/" target="_blank" rel="noopener">Source</a>
    </span>
</footer>
</body>
</html>
