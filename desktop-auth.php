<?php
declare(strict_types=1);

/**
 * ATC24 Radar v8.2.0.1 - approve a Windows device.
 *
 * The app opens this page in the system browser. The controller signs in with
 * the normal Discord session, sees the device name and approves it once. The
 * page then hands a single-use code to atc24radar://; the app also polls, so a
 * browser that refuses the custom protocol does not block the sign-in.
 */

require_once __DIR__ . '/inc/auth/bootstrap.php';
require_once __DIR__ . '/inc/desktop.php';

$state = strtolower(trim((string) ($_GET['state'] ?? '')));
$challenge = strtolower(trim((string) ($_GET['challenge'] ?? '')));
$deviceHint = (string) ($_GET['device'] ?? 'Windows PC');

$error = '';
$errorTitle = 'Link expired';
$pair = null;
try {
    $pair = atasoft_desktop_pair_for_page($state);

    // The desktop app opens this page immediately, before it calls the API, so
    // a slow or failing endpoint cannot stop the browser from opening. When the
    // page is the first to see the challenge, register the pending attempt here
    // exactly as /api/v24/auth.php?action=start would.
    if ($pair === null && atasoft_desktop_is_hex($state, 16) && atasoft_desktop_is_hex($challenge, 32)) {
        if (!atasoft_auth_rate_limit('desktop_page:' . atasoft_auth_ip_hash(), 20, 60)) {
            $errorTitle = 'Too many attempts';
            $error = 'Too many sign-in attempts from this connection. Wait a minute and open the link again.';
        } elseif (atasoft_desktop_start($challenge, $state, $deviceHint) !== null) {
            $pair = atasoft_desktop_pair_for_page($state);
        }
    }
} catch (Throwable $e) {
    error_log('atc24 desktop page: ' . $e->getMessage());
    $errorTitle = 'Sign-in unavailable';
    $error = 'The sign-in store is unavailable right now. Check the website storage permissions and error log, then start again from ATC24 Radar.';
}

$authorizedCode = '';
$alreadyAuthorized = false;

if ($error !== '') {
    // The storage message is already actionable; keep it in the card below.
} elseif ($pair === null) {
    $error = 'This sign-in link is invalid or has expired. Start again from ATC24 Radar.';
} else {
    $auth = atasoft_auth_current();
    if (!$auth) {
        atasoft_auth_redirect('/login?next=' . rawurlencode('/desktop-auth?state=' . $state));
    }
    $auth = atasoft_auth_require_page();
    $user = $auth['user'];

    if ((int) $pair['authorized_at'] > 0) {
        $alreadyAuthorized = true;
    } elseif (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST') {
        $sent = (string) ($_POST['csrf'] ?? '');
        $known = (string) ($auth['session']['csrf'] ?? '');
        if ($known === '' || !hash_equals($known, $sent)) {
            $error = 'Your security token expired. Reload this page and try again.';
        } else {
            $authorizedCode = (string) atasoft_desktop_authorize((int) $user['id'], $state);
            if ($authorizedCode === '') {
                $error = 'This device could not be authorized. Start again from ATC24 Radar.';
            }
        }
    }

    $device = htmlspecialchars((string) $pair['device'], ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $name = htmlspecialchars((string) (($user['global_name'] ?? '') !== '' ? $user['global_name'] : ($user['username'] ?? 'Controller')), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $avatar = trim((string) ($user['avatar_url'] ?? ''));
    $csrf = htmlspecialchars((string) ($auth['session']['csrf'] ?? ''), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $deepLink = $authorizedCode !== ''
        ? 'atc24radar://auth?code=' . rawurlencode($authorizedCode) . '&state=' . rawurlencode($state)
        : '';
}

function atc24x(string $value): string
{
    return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}
?>
<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Authorize ATC24 Radar for Windows</title>
    <link rel="icon" href="public/assets/favicon.svg?v=8.2.0.1" type="image/svg+xml" />
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@400;500;600&family=Caveat:wght@500;600;700&display=swap">
    <style>
        :root {
            --bg:#0a0803; --panel:#171107; --panel-alt:#20180a; --deep:#0c0903;
            --border:rgba(212,175,55,.23); --strong:rgba(243,219,144,.40);
            --text:#f6eddc; --dim:rgba(246,237,220,.64);
            --accent:#d4af37; --cyan:#f0d78c; --success:#93d9a0; --danger:#ff8877;
            --ui:"Cormorant Garamond",Georgia,"Times New Roman",serif;
            --data:"Cormorant Garamond",Georgia,"Times New Roman",serif;
        }
        * { box-sizing:border-box; }
        body { margin:0; min-height:100vh; display:grid; place-items:center; padding:28px;
            background:radial-gradient(1200px 700px at 50% -10%, #211807 0%, var(--bg) 58%);
            color:var(--text); font-family:var(--ui); }
        .shell { width:100%; max-width:820px; display:grid; grid-template-columns:300px 1fr;
            background:var(--panel); border:1px solid var(--border); border-radius:22px; overflow:hidden;
            box-shadow:0 30px 90px rgba(0,0,0,.55); }
        .brand { padding:34px 30px; background:linear-gradient(160deg,#1b1508,#0c0903 70%);
            border-right:1px solid var(--border); display:flex; flex-direction:column; gap:22px; }
        .brand .logo { width:100%; max-width:255px; height:auto; display:block; }
        .eyebrow { font:600 11px/1 var(--data); letter-spacing:.16em; color:var(--cyan); text-transform:uppercase; }
        .brand h1 { margin:6px 0 0; font:400 34px/1.12 "Caveat","Segoe Print",cursive; letter-spacing:.01em; }
        .brand p { margin:0; color:var(--dim); font-size:14px; line-height:1.6; }
        .pill { display:inline-flex; gap:8px; align-items:center; padding:8px 12px; border:1px solid var(--border);
            border-radius:999px; font:600 11px/1 var(--data); letter-spacing:.08em; color:var(--dim); }
        .dot { width:8px; height:8px; border-radius:50%; background:var(--success); box-shadow:0 0 0 4px rgba(79,230,179,.12); }
        .main { padding:34px 38px 32px; }
        .main h2 { margin:0 0 8px; font-size:25px; letter-spacing:-.02em; }
        .lead { margin:0 0 24px; color:var(--dim); line-height:1.65; font-size:14.5px; }
        .card { background:var(--panel-alt); border:1px solid var(--border); border-radius:14px; padding:16px; margin-bottom:16px; }
        .device { display:flex; gap:14px; align-items:center; }
        .device .icon { width:44px; height:44px; border-radius:12px; display:grid; place-items:center;
            background:rgba(79,214,255,.09); border:1px solid rgba(79,214,255,.24); color:var(--cyan); }
        .device b { display:block; font-size:15px; }
        .device span { font:12px/1.5 var(--data); color:var(--dim); }
        .account { display:flex; gap:12px; align-items:center; padding-top:14px; margin-top:14px; border-top:1px solid var(--border); }
        .account img, .avatar-fallback { width:38px; height:38px; border-radius:50%; object-fit:cover; background:var(--deep); border:1px solid var(--border); }
        .avatar-fallback { display:grid; place-items:center; color:var(--cyan); font:700 14px var(--data); }
        .account small { color:var(--dim); display:block; font-size:12px; }
        .account b { font-size:14px; }
        .scopes { margin:0 0 22px; padding:0; list-style:none; display:grid; gap:9px; }
        .scopes li { display:flex; gap:10px; color:var(--dim); font-size:13.5px; line-height:1.55; }
        .scopes li::before { content:""; width:15px; height:15px; margin-top:2px; border-radius:50%; flex:0 0 auto;
            background:rgba(79,230,179,.12); border:1px solid rgba(79,230,179,.4);
            background-image:linear-gradient(135deg,transparent 46%,var(--success) 46%,var(--success) 54%,transparent 54%); }
        .actions { display:flex; gap:10px; flex-wrap:wrap; margin-top:20px; }
        button, .button { appearance:none; border-radius:9px; padding:12px 18px; font:600 12px/1 var(--data);
            letter-spacing:.06em; cursor:pointer; text-decoration:none; display:inline-flex; align-items:center; justify-content:center; }
        .approve { background:var(--accent); color:#08091a; border:0; }
        .approve:hover { background:#a096ff; }
        .cancel { background:transparent; color:var(--dim); border:1px solid var(--border); }
        .cancel:hover { color:var(--text); border-color:var(--strong); }
        .success { border-color:rgba(79,230,179,.4); background:rgba(79,230,179,.06); }
        .success h3 { margin:0 0 6px; font-size:17px; color:var(--success); }
        .success p { margin:0 0 12px; color:var(--dim); font-size:13.5px; line-height:1.6; }
        .open { background:var(--success); color:#04120d; }
        .error { border-color:rgba(255,95,109,.42); background:rgba(255,95,109,.07); }
        .error h3 { color:var(--danger); margin:0 0 6px; }
        .error p { margin:0; color:var(--dim); line-height:1.6; font-size:13.5px; }
        .fine { margin:18px 0 0; color:rgba(242,242,251,.4); font-size:11.5px; line-height:1.6; }
        code { font-family:var(--data); color:var(--cyan); }
        @media (max-width:720px) { .shell { grid-template-columns:1fr; } .brand { border-right:0; border-bottom:1px solid var(--border); } .main { padding:26px 22px; } }
    </style>
</head>
<body>
<div class="shell">
    <aside class="brand">
        <img class="logo" src="/logo.png?v=8.2.0.1" alt="ATC24 Radar by ATASOFT" width="2172" height="724" />
        <div>
            <div class="eyebrow">ATASOFT DESKTOP</div>
            <h1>ATC24 Radar<br />for Windows</h1>
        </div>
        <p>A native radar scope for PTFS. The desktop app never asks for your Discord password.</p>
        <div class="pill"><span class="dot"></span> SECURE DEVICE LINK</div>
    </aside>
    <main class="main">
        <?php if ($error !== ''): ?>
            <div class="card error">
                <h3><?= atc24x($errorTitle) ?></h3>
                <p><?= atc24x($error) ?></p>
            </div>
            <div class="actions">
                <a class="button cancel" href="/download">Back to download</a>
            </div>
        <?php elseif (!empty($alreadyAuthorized)): ?>
            <h2>Device already approved</h2>
            <p class="lead">ATC24 Radar has everything it needs. Return to the app - it will finish signing in on its own.</p>
            <div class="card success">
                <h3>You can close this tab</h3>
                <p>The app polls this authorization once every two seconds. No code needs to be copied.</p>
            </div>
        <?php elseif ($authorizedCode !== ''): ?>
            <h2>Device approved</h2>
            <p class="lead">Return to ATC24 Radar. If Windows asks whether to open the app, choose <strong>Open ATC24 Radar</strong>.</p>
            <div class="card success">
                <h3>Authorization complete</h3>
                <p>This one-time code expires in three minutes and is useless without the key held by the app.</p>
                <a class="button open" href="<?= atc24x($deepLink) ?>">OPEN ATC24 RADAR</a>
            </div>
            <p class="fine">The link uses the <code>atc24radar://</code> protocol registered by the installer. If nothing happens, simply switch back to the app.</p>
        <?php else: ?>
            <h2>Authorize this device</h2>
            <p class="lead">ATC24 Radar for Windows wants to use your existing ATC24 Radar account. Approve it once; you can revoke the session from the app or the website at any time.</p>

            <div class="card">
                <div class="device">
                    <div class="icon">
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>
                    </div>
                    <div>
                        <b><?= $device ?></b>
                        <span>Windows 10/11 &middot; x64 &middot; ATC24 Radar Desktop</span>
                    </div>
                </div>
                <div class="account">
                    <?php if ($avatar !== ''): ?>
                        <img src="<?= atc24x($avatar) ?>" alt="" />
                    <?php else: ?>
                        <div class="avatar-fallback"><?= atc24x(strtoupper(substr($name, 0, 1))) ?></div>
                    <?php endif; ?>
                    <div>
                        <b><?= $name ?></b>
                        <small>Signed in with Discord</small>
                    </div>
                </div>
            </div>

            <ul class="scopes">
                <li>Read live aircraft, ATIS, controllers, flight board and replay for your positions</li>
                <li>Use your own revocable 15-day session - no password is ever sent to the app</li>
                <li>Keep your Terms of Service and Privacy Policy acceptance exactly as it is</li>
            </ul>

            <form method="post" action="/desktop-auth?state=<?= atc24x($state) ?>">
                <input type="hidden" name="csrf" value="<?= $csrf ?>" />
                <div class="actions">
                    <button class="approve" type="submit">AUTHORIZE ATC24 RADAR</button>
                    <a class="cancel" href="/">CANCEL</a>
                </div>
            </form>
            <p class="fine">Only approve this if you started the sign-in from the app on this PC. The request expires after ten minutes.</p>
        <?php endif; ?>
    </main>
</div>
</body>
</html>
