<?php
declare(strict_types=1);

/**
 * ATC24 Radar v8.1.0 - account management.
 *
 * The radar's settings overlay already links here for email preferences; this
 * page is the durable, signed-in place to review the account and the browser
 * sessions that can still open it. Only the account owner can read or revoke
 * their sessions, and every write is same-origin + CSRF checked.
 */

require_once __DIR__ . '/inc/auth/bootstrap.php';

$auth = atasoft_auth_require_page(false, false, true);
$user = $auth['user'];
$userId = (int) $user['id'];
$sessionId = (int) ($auth['session']['id'] ?? 0);
$csrf = atasoft_auth_csrf($auth);
$error = '';
$notice = '';
$revoked = 0;

function acct_e($value): string
{
    return htmlspecialchars((string) $value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function acct_date(int $timestamp): string
{
    return $timestamp > 0 ? gmdate('j M Y, H:i', $timestamp) . ' UTC' : '—';
}

function acct_name(array $user): string
{
    foreach (['global_name', 'roblox_display_name', 'roblox_name', 'username'] as $key) {
        $value = trim((string) ($user[$key] ?? ''));
        if ($value !== '') {
            return $value;
        }
    }
    return 'Controller';
}

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST') {
    $sent = (string) ($_POST['csrf'] ?? '');
    if (!atasoft_auth_same_origin()) {
        http_response_code(403);
        $error = 'This form was not submitted from ATC24 Radar. Refresh the page and try again.';
    } elseif ($sent === '' || !hash_equals($csrf, $sent)) {
        $error = 'Your security token expired. Refresh the page and try again.';
    } else {
        $action = (string) ($_POST['action'] ?? '');
        if ($action === 'notifications') {
            if (!atasoft_auth_email_verified($user)) {
                $error = 'Verify your email address before changing notification preferences.';
            } elseif (atasoft_auth_email_set_notifications($userId, isset($_POST['notifications']))) {
                atasoft_auth_audit('account_notifications', $userId, isset($_POST['notifications']) ? 'on' : 'off');
                atasoft_auth_redirect('/account?saved=1');
            } else {
                $error = 'The notification preference could not be saved. Try again.';
            }
        } elseif ($action === 'revoke_others') {
            $revoked = atasoft_auth_revoke_other_sessions($userId, $sessionId);
            atasoft_auth_audit('account_sessions_revoked', $userId, 'other=' . $revoked);
            atasoft_auth_redirect('/account?revoked=' . $revoked);
        } elseif ($action === 'sign_out_all') {
            $revoked = atasoft_auth_revoke_all_sessions($userId);
            atasoft_auth_audit('account_sessions_revoked', $userId, 'all=' . $revoked);
            atasoft_auth_clear_cookie();
            atasoft_auth_redirect('/login?logged_out=1&all=1');
        } elseif ($action === 'delete_account') {
            if (trim((string) ($_POST['confirm_delete'] ?? '')) !== 'DELETE') {
                $error = 'Type DELETE in the confirmation box to erase the account.';
            } elseif (atasoft_auth_erase_account($userId)) {
                atasoft_auth_clear_cookie();
                atasoft_auth_redirect('/login?deleted=1');
            } else {
                $error = 'The account could not be erased. Try again, or ask the operator in Discord.';
            }
        } else {
            $error = 'Unknown account action. Refresh the page and try again.';
        }
    }
}

if (isset($_GET['saved'])) {
    $notice = 'Your notification preference has been saved.';
}
if (isset($_GET['revoked'])) {
    $count = max(0, (int) $_GET['revoked']);
    $notice = $count === 1
        ? '1 other browser session was signed out.'
        : $count . ' other browser sessions were signed out.';
}

$public = atasoft_auth_public_user($user);
$displayName = acct_name($user);
$username = trim((string) ($user['username'] ?? ''));
$discordId = trim((string) ($user['discord_id'] ?? ''));
$robloxName = trim((string) (($user['roblox_display_name'] ?? '') !== '' ? $user['roblox_display_name'] : ($user['roblox_name'] ?? '')));
$avatar = trim((string) ($user['avatar_url'] ?? ''));
$emailMasked = trim((string) ($public['email_masked'] ?? ''));
$confirmed = atasoft_auth_email_verified($user);
$notificationsOn = (int) ($user['mail_notifications'] ?? 0) === 1 && $confirmed;
$verified = atasoft_auth_is_verified($user);
$memberSince = (int) ($user['created_at'] ?? 0);
$lastLogin = (int) ($user['last_login_at'] ?? 0);
$tosVersion = trim((string) ($user['tos_version'] ?? ''));
$activeSessions = atasoft_auth_active_sessions($userId);
$otherSessions = max(0, count($activeSessions) - 1);
$logoVersion = @filemtime(__DIR__ . '/logo.png') ?: time();
$initials = strtoupper(substr(preg_replace('/[^A-Za-z0-9]/', '', $displayName) ?: 'A', 0, 2));
?>
<!doctype html>
<html lang="en">

<head>
<?php if (function_exists('atasoft_csp_meta')) { atasoft_csp_meta(); } ?>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Manage account · ATC24 Radar</title>
    <meta name="theme-color" content="#0a0803" />
    <link rel="icon" type="image/svg+xml" href="public/assets/favicon.svg?v=8.1.0" />
    <?php require __DIR__ . '/inc/fonts.php'; ?>
    <link rel="stylesheet" href="public/style-auth.css?v=<?= @filemtime(__DIR__ . '/public/style-auth.css') ?: time() ?>" <?= atasoft_sri('public/style-auth.css') ?>>
    <link rel="stylesheet" href="public/style-account.css?v=<?= @filemtime(__DIR__ . '/public/style-account.css') ?: time() ?>">
    <link rel="stylesheet" href="public/style-gold.css?v=<?= @filemtime(__DIR__ . '/public/style-gold.css') ?: time() ?>" <?= atasoft_sri('public/style-gold.css') ?>>
    <link rel="stylesheet" href="public/style-v10-pages.css?v=<?= @filemtime(__DIR__ . '/public/style-v10-pages.css') ?: time() ?>" <?= atasoft_sri('public/style-v10-pages.css') ?>>
</head>

<body class="auth-body auth-body-verification" data-radar-mode="gold-transparent">
    <div class="auth-verify-shell acct-main">
        <header class="auth-nav auth-nav-verify auth-nav-center">
            <a class="auth-brand auth-brand-link" href="/" aria-label="ATASOFT ATC24 Radar">
                <img class="atasoft-logo" src="/logo.png?v=8.1.0" alt="ATC24 Radar by ATASOFT" width="2172" height="724" />
            </a>
            <div class="auth-nav-meta">
                <span class="auth-live-dot" aria-hidden="true"></span>
                <span>Secure session</span>
                <span class="auth-nav-divider" aria-hidden="true"></span>
                <a class="auth-nav-link" href="/">Back to radar</a>
            </div>
        </header>

        <main class="auth-verify-main">
            <div class="auth-verify-heading">
                <p class="auth-eyebrow"><span class="auth-eyebrow-line"></span> Account · Security · Preferences</p>
                <h1>Manage your <span class="auth-gradient-text">account</span></h1>
                <p class="auth-verify-sub">
                    Review the identity ATC24 Radar uses, control email notifications, and sign out browsers you no longer use.
                    Nothing here changes your Discord or Roblox account.
                </p>
            </div>

            <?php if ($error !== ''): ?>
                <div class="acct-alert" role="alert"><?= acct_e($error) ?></div>
            <?php endif; ?>
            <?php if ($notice !== ''): ?>
                <div class="acct-ok" role="status"><?= acct_e($notice) ?></div>
            <?php endif; ?>

            <div class="acct-grid">
                <section class="auth-verification-panel acct-card" aria-labelledby="account-profile-title">
                    <div class="auth-panel-head">
                        <div>
                            <p class="auth-panel-kicker">Identity</p>
                            <h2 id="account-profile-title">Your account</h2>
                        </div>
                        <span class="auth-state-badge <?= $verified ? 'auth-state-ok' : 'auth-state-pending' ?>">
                            <span class="auth-state-dot" aria-hidden="true"></span><?= $verified ? 'Verified' : 'Pending' ?>
                        </span>
                    </div>

                    <div class="acct-profile">
                        <?php if ($avatar !== ''): ?>
                            <img class="acct-avatar" src="<?= acct_e($avatar) ?>" alt="" />
                        <?php else: ?>
                            <div class="acct-avatar acct-avatar-fallback"><?= acct_e($initials) ?></div>
                        <?php endif; ?>
                        <div>
                            <h2><?= acct_e($displayName) ?></h2>
                            <p><?= $username !== '' ? '@' . acct_e($username) : 'Discord account' ?><?= $discordId !== '' ? ' · ' . acct_e($discordId) : '' ?></p>
                            <div class="acct-badges">
                                <span class="acct-badge <?= $verified ? 'ok' : 'warn' ?>"><?= $verified ? 'Discord + Bloxlink' : 'Verification pending' ?></span>
                                <span class="acct-badge <?= $confirmed ? 'ok' : 'warn' ?>"><?= $confirmed ? 'Email verified' : 'Email unverified' ?></span>
                            </div>
                        </div>
                    </div>

                    <div class="acct-rows">
                        <div class="acct-row"><span>ATC24 identity</span><b><?= $robloxName !== '' ? acct_e($robloxName) : 'Not linked yet' ?></b></div>
                        <div class="acct-row"><span>Email</span><b class="mono"><?= $emailMasked !== '' ? acct_e($emailMasked) : 'Not set' ?></b></div>
                        <div class="acct-row"><span>Member since</span><b><?= acct_e(acct_date($memberSince)) ?></b></div>
                        <div class="acct-row"><span>Last sign-in</span><b><?= acct_e(acct_date($lastLogin)) ?></b></div>
                        <div class="acct-row"><span>Terms revision</span><b class="mono"><?= $tosVersion !== '' ? acct_e($tosVersion) : 'Pending' ?></b></div>
                    </div>

                    <div class="acct-links">
                        <a class="acct-export" id="account-export-data" href="/api-profile-export.php" download>Download my data (JSON)</a>
                        <a href="/">Open radar</a>
                        <a href="/download">Download the Windows app</a>
                        <a href="/terms">Terms</a>
                        <a href="/privacy">Privacy</a>
                        <a href="/cookie-policy">Cookies</a>
                        <a href="/acceptable-use-policy">Acceptable use</a>
                        <a href="/intellectual-property-policy">Intellectual property</a>
                        <a href="/security-policy">Security</a>
                        <a href="/refund-policy">Refunds</a>
                        <a href="/reporting-policy">Reporting</a>
                    </div>
                    <p class="acct-copy" style="margin:12px 0 0;">The download contains the profile, controller positions, notification preference and session expiry this account holds. It is generated on request and never stored on the server.</p>
                </section>

                <div>
                    <section class="auth-verification-panel acct-card" aria-labelledby="account-email-title" style="margin-bottom:16px;">
                        <div class="auth-panel-head">
                            <div>
                                <p class="auth-panel-kicker">Notifications</p>
                                <h2 id="account-email-title">Email preferences</h2>
                            </div>
                        </div>
                        <p class="acct-copy">
                            <?php if ($confirmed): ?>
                                Queue and ATC updates can be sent to <strong><?= acct_e($emailMasked !== '' ? $emailMasked : 'your verified email') ?></strong>.
                                Verification and security messages are always sent.
                            <?php else: ?>
                                Verify your email address to receive queue and ATC updates. Verification and security messages are sent separately.
                            <?php endif; ?>
                        </p>

                        <?php if ($confirmed): ?>
                            <form method="post" action="/account">
                                <input type="hidden" name="csrf" value="<?= acct_e($csrf) ?>" />
                                <input type="hidden" name="action" value="notifications" />
                                <label class="acct-check">
                                    <input type="checkbox" name="notifications" value="1" <?= $notificationsOn ? 'checked' : '' ?> />
                                    <span>Send me queue, turn and ATC status emails.</span>
                                </label>
                                <div class="acct-actions">
                                    <button class="acct-button primary" type="submit">Save preferences</button>
                                    <a class="acct-button" href="/verify-email?settings=1">Change email</a>
                                </div>
                            </form>
                        <?php else: ?>
                            <div class="acct-actions">
                                <a class="acct-button primary" href="/verify-email">Verify email address</a>
                                <a class="acct-button" href="/verify-email?settings=1">Email settings</a>
                            </div>
                        <?php endif; ?>
                    </section>

                    <section class="auth-verification-panel acct-card" aria-labelledby="account-sessions-title">
                        <div class="auth-panel-head">
                            <div>
                                <p class="auth-panel-kicker">Security</p>
                                <h2 id="account-sessions-title">Browser sessions</h2>
                            </div>
                            <span class="auth-state-badge <?= $otherSessions > 0 ? 'auth-state-pending' : 'auth-state-ok' ?>">
                                <span class="auth-state-dot" aria-hidden="true"></span><?= count($activeSessions) ?> active
                            </span>
                        </div>
                        <p class="acct-copy">These are the browsers currently signed in to your ATC24 Radar account. If you see a browser you do not recognise, sign out the others and change your Discord password.</p>

                        <?php if ($activeSessions === []): ?>
                            <div class="acct-empty">No active browser sessions were found.</div>
                        <?php else: ?>
                            <?php foreach ($activeSessions as $session): ?>
                                <div class="acct-session">
                                    <div class="acct-session-head">
                                        <b><?= (int) $session['id'] === $sessionId ? 'This browser' : 'Browser session' ?></b>
                                        <?php if ((int) $session['id'] === $sessionId): ?>
                                            <span class="acct-current">CURRENT</span>
                                        <?php endif; ?>
                                    </div>
                                    <div class="acct-session-meta">
                                        Signed in <?= acct_e(acct_date((int) $session['created_at'])) ?><br />
                                        Last active <?= acct_e(acct_date((int) $session['last_seen_at'])) ?> · Expires <?= acct_e(acct_date((int) $session['expires_at'])) ?>
                                    </div>
                                </div>
                            <?php endforeach; ?>
                        <?php endif; ?>

                        <?php if ($otherSessions > 0): ?>
                            <form method="post" action="/account" data-confirm="Sign out every other browser session?">
                                <input type="hidden" name="csrf" value="<?= acct_e($csrf) ?>" />
                                <input type="hidden" name="action" value="revoke_others" />
                                <div class="acct-actions">
                                    <button class="acct-button danger" type="submit">Sign out other browsers</button>
                                </div>
                            </form>
                        <?php endif; ?>

                        <form method="post" action="/account" data-confirm="Sign out of every browser, including this one?">
                            <input type="hidden" name="csrf" value="<?= acct_e($csrf) ?>" />
                            <input type="hidden" name="action" value="sign_out_all" />
                            <div class="acct-actions">
                                <button class="acct-button" type="submit">Sign out everywhere</button>
                            </div>
                        </form>
                        <p class="acct-note">The Windows app uses its own revocable 15-day device session and is managed from the app. Signing out browsers here does not close the app.</p>
                    </section>

                    <section class="auth-verification-panel acct-card" aria-labelledby="account-delete-title" style="margin-top:16px;border-color:rgba(255,90,102,.24);">
                        <div class="auth-panel-head">
                            <div>
                                <p class="auth-panel-kicker">Data control</p>
                                <h2 id="account-delete-title">Erase account and data</h2>
                            </div>
                        </div>
                        <p class="acct-copy">
                            This erases your Discord profile, email, Roblox link, sessions, chat messages, queues,
                            API applications and the rest of the account-linked records immediately. It cannot be
                            undone. Your session lasts 15 days; if you do not sign in again, the same erasure
                            happens automatically 15 days after your last sign-in, once no session remains active.
                        </p>
                        <form method="post" action="/account" data-confirm="Erase your account and every linked record? This cannot be undone.">
                            <input type="hidden" name="csrf" value="<?= acct_e($csrf) ?>" />
                            <input type="hidden" name="action" value="delete_account" />
                            <label class="acct-check">
                                <span>Type <strong>DELETE</strong> to confirm.</span>
                                <input type="text" name="confirm_delete" value="" autocomplete="off" spellcheck="false" required
                                    style="max-width:140px;padding:8px 10px;border:1px solid var(--auth-line);border-radius:8px;background:var(--auth-panel-2);color:var(--auth-text);font:600 12px var(--auth-data);" />
                            </label>
                            <div class="acct-actions">
                                <button class="acct-button danger" type="submit">Erase account and data</button>
                            </div>
                        </form>
                    </section>
                </div>
            </div>

            <p class="acct-footer">ATC24 Radar v<?= acct_e(atasoft_version()) ?> · ATASOFT · Account actions are audited without storing passwords or tokens.</p>
        </main>
    </div>
    <script src="/public/ui-guard.js" defer<?= atasoft_sri('public/ui-guard.js') ?>></script>
</body>

</html>
