<?php
declare(strict_types=1);

require_once __DIR__ . '/inc/auth/bootstrap.php';

$auth = atasoft_auth_require_page(true, false, true);
$user = $auth['user'];
$next = atasoft_auth_safe_next((string) ($_GET['next'] ?? '/'));
// This page always verifies the authenticated account's stored Discord id.
// The Bloxlink test fixture id belongs to the CLI doctor only.
if (atasoft_auth_is_verified($user)) {
    atasoft_auth_redirect(atasoft_auth_email_verified($user) ? $next : '/verify-email?next=' . rawurlencode($next));
}

$isWelcome = isset($_GET['welcome']);
$errorCode = (string) ($user['verification_error'] ?? '');
$statusMessage = 'Your Discord identity is confirmed. We are waiting for Bloxlink to return your linked Roblox account.';
$statusTitle = 'Verification in progress';
$statusKind = 'pending';

if ($isWelcome) {
    $statusTitle = 'Discord connected';
    $statusMessage = 'Your secure session is active. Complete the Bloxlink step below to unlock the radar.';
}

if (isset($_GET['error']) && $_GET['error'] === 'cooldown') {
    $statusKind = 'pending';
    $statusTitle = 'Check in progress';
    $statusMessage = 'A verification check was completed moments ago. Wait for the server cooldown to finish before polling Bloxlink again.';
}

if ((int) ($user['last_verify_at'] ?? 0) > 0) {
    $lastAt = (int) $user['last_verify_at'];
    $lastAgo = max(0, time() - $lastAt);
    if ($lastAgo < 60) {
        $statusMessage .= ' Last checked just now.';
    } else {
        $statusMessage .= ' Last checked ' . floor($lastAgo / 60) . ' min ago.';
    }
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    if (time() < (int) ($user['last_verify_at'] ?? 0) + 25) {
        atasoft_auth_redirect('/verify?error=cooldown&next=' . rawurlencode($next));
    }

    $sentCsrf = (string) ($_POST['csrf'] ?? '');
    $knownCsrf = atasoft_auth_csrf($auth);
    if ($knownCsrf === '' || $sentCsrf === '' || !hash_equals($knownCsrf, $sentCsrf)) {
        $errorCode = 'csrf_invalid';
        $statusKind = 'error';
        $statusTitle = 'Security check failed';
        $statusMessage = 'Your session token was invalid. Reload this page and try again.';
    } else {
        $result = atasoft_auth_verify_roblox((int) $user['id'], false);
        if ($result['ok']) {
            $fresh = atasoft_auth_email_refresh((int) $user['id']);
            atasoft_auth_redirect($fresh && atasoft_auth_email_verified($fresh) ? $next : '/verify-email?send=1&next=' . rawurlencode($next));
        }

        $errorCode = (string) ($result['message'] ?? 'verification_failed');
        $statusKind = 'error';
        $statusTitle = 'Roblox link not confirmed';

        if ($errorCode === 'not_in_guild') {
            $statusKind = 'warn';
            $statusTitle = 'Discord server membership is mandatory';
            $statusMessage = 'Your Discord account is authenticated, but Bloxlink has not confirmed membership in the ATASOFT Discord server. You must join the server and verify with Bloxlink before the radar unlocks. Join below, run /verify, then check again.';
        } elseif (in_array($errorCode, ['not_linked', 'roblox_not_linked'], true)) {
            $statusTitle = 'Bloxlink verification required';
            $statusMessage = 'We could not find your Roblox username or Bloxlink account. Join the ATASOFT Discord server, run /verify with Bloxlink and complete the link, then check again. Access is locked until that verification passes.';
        } elseif (in_array($errorCode, ['bloxlink_http', 'bloxlink_network', 'bloxlink_decode'], true)) {
            $statusMessage = 'The server could not complete the Bloxlink lookup. The diagnostic details were recorded for the operator. Try again in a moment.';
        } elseif (str_starts_with($errorCode, 'roblox_')) {
            $statusTitle = 'Roblox profile temporarily unavailable';
            $statusMessage = 'Bloxlink found your linked Roblox account, but none of the profile routes returned it. We polled several Roblox APIs in the background; this can take longer than usual. Try again in a moment.';
        } else {
            $statusMessage = 'The Roblox profile could not be synchronized. Verify your Bloxlink link in Discord, then check again.';
        }

        $statusMessage .= ' This check is rate-limited to protect Bloxlink and Roblox.';
    }
}

$nextCheck = max(0, (int) ($user['last_verify_at'] ?? 0) + 25 - time());
$displayName = trim((string) (($user['global_name'] ?? '') !== '' ? $user['global_name'] : $user['username']));
if ($displayName === '') {
    $displayName = 'Discord member';
}
$accountHandle = '@' . (string) $user['username'];
$initials = strtoupper(substr(preg_replace('/[^A-Za-z0-9]/', '', $displayName) ?: 'A', 0, 2));
$avatarUrl = trim((string) ($user['avatar_url'] ?? ''));
$inviteUrl = (string) (atasoft_auth_config()['discord_invite'] ?? '#');
$robloxNotLinked = in_array($errorCode, ['not_linked', 'roblox_not_linked'], true);
$robloxProfileFailed = str_starts_with($errorCode, 'roblox_') && !$robloxNotLinked;
$bloxlinkConfirmed = $robloxProfileFailed || $robloxNotLinked;
$serverStepClass = $errorCode === 'not_in_guild' ? 'is-warn' : ($bloxlinkConfirmed ? 'is-done' : 'is-pending');
$serverStepText = $errorCode === 'not_in_guild' ? 'Action required' : ($bloxlinkConfirmed ? 'Complete' : 'Pending');
$serverStepMarker = $serverStepClass === 'is-done' ? '✓' : ($serverStepClass === 'is-warn' ? '!' : '…');
$serverStepDescription = $serverStepClass === 'is-warn'
    ? 'Join the server and confirm your membership.'
    : ($serverStepClass === 'is-done'
        ? 'Bloxlink confirmed your server membership and returned your linked Roblox id.'
        : 'Bloxlink is checking your server membership.');
$robloxStepFailed = $bloxlinkConfirmed;
$robloxStepClass = $robloxStepFailed ? 'is-error' : 'is-locked';
$robloxStepMarker = $robloxStepFailed ? '×' : '·';
$robloxStepTitle = $robloxNotLinked
    ? 'Roblox account not linked'
    : ($robloxProfileFailed ? 'Roblox profile unavailable' : 'Roblox Profile Sync via Bloxlink');
$robloxStepText = $robloxNotLinked ? 'Not linked' : ($robloxProfileFailed ? 'Unavailable' : 'Locked');
$robloxStepDescription = $robloxNotLinked
    ? 'Bloxlink confirmed your Discord membership but found no linked Roblox account. Run /verify in Discord, link Roblox, then check again.'
    : ($robloxProfileFailed
        ? 'Bloxlink found your linked Roblox account, but every public profile route was busy. The next check polls them again.'
        : 'Waiting for the server membership and Roblox link checks to complete.');
$robloxMetaText = $robloxNotLinked ? 'Not linked' : ($robloxProfileFailed ? 'Profile unavailable' : 'Awaiting Bloxlink');
$diagnosticReference = $errorCode !== '' ? 'verify-' . substr(hash('sha256', $errorCode . '|' . $user['discord_id']), 0, 10) : '';
$statusLabel = $statusKind === 'warn' ? 'Action required' : ($statusKind === 'error' ? 'Interrupted' : 'Pending');
?>
<!doctype html>
<html lang="en">

<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Verification · ATC24 Radar by ATASOFT</title>
    <meta name="theme-color" content="#0a0803" />
    <link rel="icon" type="image/svg+xml" href="public/assets/favicon.svg?v=8.2.0.1" />
    <?php require __DIR__ . '/inc/fonts.php'; ?>
    <link rel="stylesheet" href="public/style-auth.css?v=<?= @filemtime(__DIR__ . '/public/style-auth.css') ?: time() ?>" />
</head>

<body class="auth-body auth-body-verification">
    <div class="auth-verify-shell">
        <header class="auth-nav auth-nav-verify auth-nav-center">
            <a class="auth-brand auth-brand-link" href="/" aria-label="ATASOFT ATC24 Radar">
                <img class="atasoft-logo" src="/logo.png?v=8.2.0.1" alt="ATC24 Radar by ATASOFT" width="2172" height="724" />
            </a>
            <div class="auth-nav-meta">
                <span class="auth-live-dot" aria-hidden="true"></span>
                <span>Secure session</span>
                <span class="auth-nav-divider" aria-hidden="true"></span>
                <a class="auth-nav-link" href="/logout">Sign out</a>
            </div>
        </header>

        <main class="auth-verify-main">
            <div class="auth-verify-heading">
                <p class="auth-eyebrow"><span class="auth-eyebrow-line"></span> Identity gateway · Step 2 of 3</p>
                <h1>Unlock your <span class="auth-gradient-text">tactical access</span></h1>
                <p class="auth-verify-sub">Your Discord session is active. One final identity check connects this session to the correct Roblox profile and live ATC position.</p>
            </div>

            <div class="auth-verify-grid">
                <section class="auth-account-panel" aria-labelledby="account-title">
                    <div class="auth-panel-head">
                        <div>
                            <p class="auth-panel-kicker">Account metadata</p>
                            <h2 id="account-title">Signed in as</h2>
                        </div>
                        <span class="auth-secure-badge"><span aria-hidden="true">●</span> Discord verified</span>
                    </div>

                    <div class="auth-account-card">
                        <div class="auth-avatar" aria-hidden="true">
                            <?php if ($avatarUrl !== ''): ?>
                                <img src="<?= htmlspecialchars($avatarUrl, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" alt="" referrerpolicy="no-referrer" />
                            <?php else: ?>
                                <span><?= htmlspecialchars($initials, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></span>
                            <?php endif; ?>
                        </div>
                        <div class="auth-account-identity">
                            <strong><?= htmlspecialchars($displayName, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></strong>
                            <span><?= htmlspecialchars($accountHandle, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></span>
                        </div>
                        <span class="auth-account-tick" aria-label="Authenticated">✓</span>
                    </div>

                    <dl class="auth-meta-list">
                        <div>
                            <dt>Discord ID</dt>
                            <dd><?= htmlspecialchars((string) $user['discord_id'], ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></dd>
                        </div>
                        <div>
                            <dt>Session</dt>
                            <dd>HttpOnly · 15 days</dd>
                        </div>
                        <div>
                            <dt>Server</dt>
                            <dd>ATASOFT Discord</dd>
                        </div>
                        <div>
                            <dt>Roblox link</dt>
                            <dd class="<?= $robloxStepFailed ? 'auth-meta-error' : 'auth-meta-pending' ?>"><?= htmlspecialchars($robloxMetaText, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></dd>
                        </div>
                    </dl>

                    <div class="auth-account-note">
                        <span aria-hidden="true">ⓘ</span>
                        <p>We never store your Discord password. This account is linked only through the official OAuth2 session.</p>
                    </div>
                </section>

                <section class="auth-verification-panel" aria-labelledby="verification-title">
                    <div class="auth-panel-head">
                        <div>
                            <p class="auth-panel-kicker">Verification status</p>
                            <h2 id="verification-title">Link your Roblox profile</h2>
                        </div>
                        <span class="auth-state-badge auth-state-<?= htmlspecialchars($statusKind, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>">
                            <span class="auth-state-dot" aria-hidden="true"></span><?= htmlspecialchars($statusLabel, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>
                        </span>
                    </div>

                    <div class="auth-status-panel auth-status-<?= htmlspecialchars($statusKind, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" role="status">
                        <span class="auth-status-icon" aria-hidden="true">
                            <?php if ($statusKind === 'warn'): ?>!
                            <?php elseif ($statusKind === 'error'): ?>×
                            <?php else: ?>↻
                            <?php endif; ?>
                        </span>
                        <div>
                            <strong><?= htmlspecialchars($statusTitle, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></strong>
                            <p><?= htmlspecialchars($statusMessage, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></p>
                            <?php if ($diagnosticReference !== ''): ?>
                                <p class="auth-diagnostic">Diagnostic reference: <code><?= htmlspecialchars($diagnosticReference, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></code></p>
                            <?php endif; ?>
                        </div>
                    </div>

                    <ol class="auth-timeline" aria-label="Verification progress">
                        <li class="auth-timeline-item is-done">
                            <span class="auth-timeline-marker" aria-hidden="true">✓</span>
                            <div>
                                <div class="auth-timeline-top">
                                    <strong>Authenticated with Discord</strong>
                                    <span>Complete</span>
                                </div>
                                <p>OAuth2 identity confirmed. HttpOnly session issued.</p>
                            </div>
                        </li>
                        <li class="auth-timeline-item <?= htmlspecialchars($serverStepClass, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>">
                            <span class="auth-timeline-marker" aria-hidden="true"><?= $serverStepMarker ?></span>
                            <div>
                                <div class="auth-timeline-top">
                                    <strong>Verified on ATASOFT Discord Server</strong>
                                    <span><?= htmlspecialchars($serverStepText, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></span>
                                </div>
                                <p><?= htmlspecialchars($serverStepDescription, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></p>
                                <a class="auth-timeline-action" href="<?= htmlspecialchars($inviteUrl, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" target="_blank" rel="noopener">Open Discord server <span aria-hidden="true">↗</span></a>
                            </div>
                        </li>
                        <li class="auth-timeline-item <?= $robloxStepClass ?>">
                            <span class="auth-timeline-marker" aria-hidden="true"><?= $robloxStepMarker ?></span>
                            <div>
                                <div class="auth-timeline-top">
                                    <strong><?= htmlspecialchars($robloxStepTitle, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></strong>
                                    <span><?= htmlspecialchars($robloxStepText, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></span>
                                </div>
                                <p><?= htmlspecialchars($robloxStepDescription, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></p>
                            </div>
                        </li>
                    </ol>

                    <?php if ($statusMessage !== ''): ?>
                        <div class="auth-verification-tip">
                            <span aria-hidden="true">→</span>
                            <p>If you need help, run <code>/verify</code> once in the ATASOFT Discord server and make sure your Roblox account is linked there. We will see you on our Discord server.</p>
                        </div>
                    <?php endif; ?>

                    <div class="auth-action-area">
                        <a class="auth-server-cta is-priority is-mandatory" href="<?= htmlspecialchars($inviteUrl, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" target="_blank" rel="noopener" aria-label="Join the ATASOFT Discord server in a new tab">
                            <span class="auth-server-icon" aria-hidden="true">
                                <svg viewBox="0 0 24 24" focusable="false"><path fill="currentColor" d="M20.32 4.37a19.79 19.79 0 0 0-4.93-1.52.07.07 0 0 0-.08.04c-.21.38-.45.87-.61 1.25a18.27 18.27 0 0 0-5.4 0 12.6 12.6 0 0 0-.62-1.25.08.08 0 0 0-.08-.04 19.74 19.74 0 0 0-4.93 1.52.07.07 0 0 0-.03.03C.53 9.05-.32 13.58.1 18.06a.08.08 0 0 0 .03.05 19.9 19.9 0 0 0 6.05 3.03.08.08 0 0 0 .08-.03c.47-.64.88-1.31 1.24-2.02a.08.08 0 0 0-.04-.11 13.1 13.1 0 0 1-1.9-.9.08.08 0 0 1-.01-.13c.13-.1.26-.2.38-.3a.07.07 0 0 1 .08-.01c3.99 1.82 8.3 1.82 12.25 0a.07.07 0 0 1 .08.01c.12.1.25.2.38.3a.08.08 0 0 1-.01.13c-.6.35-1.24.65-1.9.9a.08.08 0 0 0-.04.11c.36.71.78 1.38 1.24 2.02a.08.08 0 0 0 .08.03 19.84 19.84 0 0 0 6.06-3.03.08.08 0 0 0 .03-.05c.5-5.18-.84-9.68-3.55-13.66a.06.06 0 0 0-.03-.03ZM8.02 15.33c-1.18 0-2.16-1.08-2.16-2.42s.96-2.42 2.16-2.42c1.21 0 2.18 1.1 2.16 2.42 0 1.34-.96 2.42-2.16 2.42Zm7.97 0c-1.18 0-2.16-1.08-2.16-2.42s.96-2.42 2.16-2.42c1.21 0 2.18 1.1 2.16 2.42 0 1.34-.95 2.42-2.16 2.42Z"/></svg>
                            </span>
                            <span class="auth-server-copy">
                                <strong>JOIN THE ATASOFT DISCORD SERVER</strong>
                                <small>Mandatory: verify with Bloxlink in the server, then press Check again.</small>
                            </span>
                            <span class="auth-server-arrow" aria-hidden="true">↗</span>
                        </a>
                        <form method="post" action="/verify">
                            <input type="hidden" name="csrf" value="<?= htmlspecialchars(atasoft_auth_csrf($auth), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
                            <button class="auth-discord-verify" type="submit" name="verify" value="1"
                                <?= $nextCheck > 0 ? 'disabled' : '' ?>
                                data-remaining="<?= $nextCheck ?>"
                                data-label="Check again">
                                <span class="auth-button-icon" aria-hidden="true"><?= $nextCheck > 0 ? '◷' : '↻' ?></span>
                                <span class="auth-button-label"><?= $nextCheck > 0 ? 'Check again in ' . $nextCheck . 's' : 'Check again' ?></span>
                                <span class="auth-button-arrow" aria-hidden="true">→</span>
                            </button>
                        </form>
                        <p class="auth-rate-note">
                            <span aria-hidden="true">ⓘ</span>
                            <span class="auth-rate-text">This can take longer than usual — we poll several Roblox APIs in the background. The delay prevents heavy API polling against Bloxlink and Roblox rate-limits.</span>
                        </p>
                    </div>

                    <div class="auth-verify-footer">
                        <span class="auth-mono">Need a different account?</span>
                        <a href="/logout">Sign out and reconnect</a>
                    </div>
                </section>
            </div>
        </main>

        <footer class="auth-footer auth-footer-verify">
            <p>ATASOFT ATC24 Radar <span aria-hidden="true">·</span> Identity gateway</p>
            <nav aria-label="Support links">
                <a href="<?= htmlspecialchars($inviteUrl, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" target="_blank" rel="noopener">Discord support</a>
                <a href="/terms">Terms</a>
                <a href="/privacy">Privacy</a>
            </nav>
        </footer>
    </div>

    <script>
        (function () {
            var button = document.querySelector('.auth-discord-verify[data-remaining]');
            if (!button) return;
            var label = button.querySelector('.auth-button-label');
            var icon = button.querySelector('.auth-button-icon');
            var base = button.getAttribute('data-label') || 'Check again';
            var form = button.closest('form');
            if (form) {
                form.addEventListener('submit', function () {
                    if (button.disabled) return;
                    button.disabled = true;
                    button.classList.add('is-checking');
                    button.setAttribute('aria-busy', 'true');
                    if (label) label.textContent = 'Checking several Roblox APIs…';
                    if (icon) icon.textContent = '◷';
                    var note = document.querySelector('.auth-rate-text');
                    if (note) note.textContent = 'This can take longer than usual — we poll several Roblox APIs in the background. Stay on this page.';
                });
            }
            var remaining = parseInt(button.getAttribute('data-remaining'), 10) || 0;
            if (remaining <= 0) return;
            button.disabled = true;

            function tick() {
                if (remaining <= 0) {
                    button.disabled = false;
                    if (label) label.textContent = base;
                    if (icon) icon.textContent = '↻';
                    return;
                }
                if (label) label.textContent = base + ' in ' + remaining + 's';
                remaining -= 1;
                window.setTimeout(tick, 1000);
            }
            tick();
        }());
    </script>
</body>

</html>
