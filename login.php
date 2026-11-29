<?php
declare(strict_types=1);

require_once __DIR__ . '/inc/auth/bootstrap.php';

$config = atasoft_auth_config();
$loginError = '';
$notice = '';
$loginTrace = '';

function atasoft_login_e($value): string
{
    return htmlspecialchars((string) $value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

// Discord returns ?error=access_denied (etc.) without a code. Consume the state
// so it cannot be replayed, then show the reason on the page.
if (isset($_GET['error'])) {
    $loginTrace = atasoft_auth_oauth_trace();
    atasoft_auth_oauth_log('callback_received', atasoft_auth_oauth_request_summary(), $loginTrace);
    $state = (string) ($_GET['state'] ?? '');
    if ($state !== '') {
        atasoft_auth_discord_state_consume($state);
    }
    atasoft_auth_oauth_state_cookie_clear();
    $loginError = atasoft_auth_error_code('oauth_failed');
    atasoft_auth_oauth_log('provider_error', ['error' => $loginError], $loginTrace);
    atasoft_auth_audit('oauth_provider_error', null, $loginError);
}

$code = (string) ($_GET['code'] ?? '');
$state = (string) ($_GET['state'] ?? '');

if ($loginError === '' && ($code !== '' || $state !== '')) {
    $loginTrace = atasoft_auth_oauth_trace();
    atasoft_auth_oauth_log('callback_received', atasoft_auth_oauth_request_summary(), $loginTrace);
    if (!$config['configured']) {
        $loginError = 'not_configured';
        atasoft_auth_oauth_log('not_configured', [
            'redirect_uri' => (string) $config['oauth_redirect_uri'],
            'redirect_uri_problem' => (string) ($config['oauth_redirect_uri_problem'] ?? ''),
            'discord_api_problem' => (string) ($config['discord_api_problem'] ?? ''),
            'discord_oauth_problem' => (string) ($config['discord_oauth_problem'] ?? ''),
            'has_client_id' => $config['discord_client_id'] !== '',
            'credentials_complete' => $config['discord_client_id'] !== '' && $config['discord_client_secret'] !== '',
        ], $loginTrace);
    } elseif (!atasoft_auth_rate_limit('oauth_cb:' . atasoft_auth_ip_hash(), 20, 60)) {
        $loginError = 'rate_limited';
        atasoft_auth_oauth_log('rate_limited', ['scope' => 'oauth_callback'], $loginTrace);
    } else {
        $stateCookieOk = atasoft_auth_oauth_state_cookie_matches($state);
        $stateRow = atasoft_auth_discord_state_consume($state);
        atasoft_auth_oauth_state_cookie_clear();
        if (!$stateRow) {
            $loginError = 'state_expired';
            atasoft_auth_oauth_log('state_rejected', [
                'reason' => 'not_found_or_expired',
                'state_length' => strlen($state),
            ], $loginTrace);
            atasoft_auth_audit('oauth_state_rejected', null, 'not_found_or_expired');
        } elseif (!$stateCookieOk) {
            $loginError = 'state_expired';
            atasoft_auth_oauth_log('state_rejected', [
                'reason' => 'cookie_missing_or_mismatch',
                'state_length' => strlen($state),
            ], $loginTrace);
            atasoft_auth_audit('oauth_state_rejected', null, 'cookie_missing_or_mismatch');
        } elseif ($code === '') {
            $loginError = 'oauth_failed';
            atasoft_auth_oauth_log('code_missing', [], $loginTrace);
        } elseif (($issuer = rtrim((string) ($_GET['iss'] ?? ''), '/')) !== ''
            && strcasecmp($issuer, rtrim((string) ($config['discord_issuer'] ?? 'https://discord.com'), '/')) !== 0) {
            // Discord signs every authorization response with iss. If it is
            // present it must be Discord, otherwise this is an authorization
            // server mix-up and the code must not be exchanged.
            $loginError = 'oauth_issuer';
            atasoft_auth_oauth_log('issuer_rejected', [
                'issuer' => substr($issuer, 0, 160),
            ], $loginTrace);
            atasoft_auth_audit('oauth_issuer_rejected', null, 'issuer_mismatch');
        } else {
            $token = atasoft_auth_discord_token($code);
            if (!$token['ok']) {
                $loginError = 'discord_exchange';
                $tokenDetail = 'status=' . (int) ($token['status'] ?? 0)
                    . ' curl_errno=' . (int) ($token['curl_errno'] ?? 0)
                    . ' transport=' . (string) ($token['transport'] ?? '')
                    . ' discord=' . (string) ($token['discord_error'] ?? '')
                    . ' description=' . (string) ($token['discord_error_description'] ?? '');
                atasoft_auth_oauth_log('token_exchange_failed', [
                    'http_status' => (int) ($token['status'] ?? 0),
                    'curl_errno' => (int) ($token['curl_errno'] ?? 0),
                    'curl_error' => (string) ($token['curl_error'] ?? ''),
                    'transport' => (string) ($token['transport'] ?? ''),
                    'ca_bundle' => atasoft_auth_ca_bundle(),
                    'doh' => ($token['doh_url'] ?? null) !== null ? 'enabled' : 'disabled',
                    'discord_error' => (string) ($token['discord_error'] ?? ''),
                    'discord_error_description' => (string) ($token['discord_error_description'] ?? ''),
                    'redirect_uri' => (string) $config['oauth_redirect_uri'],
                ], $loginTrace);
                atasoft_auth_audit('oauth_exchange_failed', null, $tokenDetail);
            } else {
                atasoft_auth_oauth_log('token_exchange_ok', [
                    'http_status' => (int) ($token['status'] ?? 0),
                    'transport' => (string) ($token['transport'] ?? ''),
                ], $loginTrace);
                $me = atasoft_auth_discord_me($token['access_token']);
                if (!$me['ok']) {
                    $loginError = 'discord_profile';
                    atasoft_auth_oauth_log('profile_failed', [
                        'http_status' => (int) ($me['status'] ?? 0),
                        'curl_errno' => (int) ($me['curl_errno'] ?? 0),
                        'curl_error' => (string) ($me['curl_error'] ?? ''),
                        'transport' => (string) ($me['transport'] ?? ''),
                    ], $loginTrace);
                    atasoft_auth_audit('oauth_profile_failed', null, $me['error']);
                } else {
                    try {
                        // The Bloxlink lookup must always use this OAuth response's
                        // snowflake. There is deliberately no static fallback.
                        $oauthDiscordId = preg_replace('/\D/', '', (string) ($me['user']['id'] ?? '')) ?? '';
                        if ($oauthDiscordId === '') {
                            throw new RuntimeException('discord_identity_missing');
                        }
                        $user = atasoft_auth_discord_upsert($me['user']);
                        if ((string) $user['discord_id'] !== $oauthDiscordId) {
                            throw new RuntimeException('discord_identity_mismatch');
                        }
                        $join = atasoft_auth_discord_join((string) $user['discord_id'], $token['access_token']);
                        atasoft_auth_oauth_log('guild_join', [
                            'ok' => (bool) $join['ok'],
                            'skipped' => (bool) $join['skipped'],
                            'error' => (string) $join['error'],
                        ], $loginTrace);
                        atasoft_auth_audit(
                            'oauth_login',
                            (int) $user['id'],
                            'guild_join=' . ($join['ok'] ? 'ok' : ($join['skipped'] ? 'skipped:' . $join['error'] : $join['error']))
                        );
                        // The first sign-in checks immediately; every later OAuth
                        // does the same, so a changed Discord/Roblox link is picked
                        // up without waiting for the 25-second retry cooldown.
                        $verification = atasoft_auth_verify_roblox((int) $user['id'], true);
                        $session = atasoft_auth_session_create((int) $user['id']);
                        atasoft_auth_audit('session_created', (int) $user['id'], 'expires=' . $session['expires_at']);
                        atasoft_auth_oauth_log('login_ok', [
                            'user_id' => (int) $user['id'],
                            'verified' => (bool) $verification['ok'],
                            'session_expires' => (int) $session['expires_at'],
                        ], $loginTrace);
                        atasoft_auth_prune();
                        if ($verification['ok']) {
                            if (!atasoft_auth_email_verified($user)) {
                                atasoft_auth_redirect('/verify-email?send=1');
                            }
                            atasoft_auth_redirect(atasoft_auth_safe_next((string) ($stateRow['next_path'] ?? '/')));
                        }
                        atasoft_auth_redirect('/verify?welcome=1');
                    } catch (Throwable $e) {
                        $loginError = 'account_store';
                        atasoft_auth_oauth_log('account_store_failed', [
                            'exception' => get_class($e),
                        ], $loginTrace);
                        atasoft_auth_audit('account_store_failed', null, get_class($e));
                    }
                }
            }
        }
    }
}

// Already signed in: go where the account belongs. The requested destination
// (for example /admin) wins over the dashboard, otherwise a signed-in operator
// who lands here is thrown back to the radar instead of the page they asked for.
if ($loginError === '') {
    $auth = atasoft_auth_current();
    if ($auth) {
        if (!atasoft_auth_is_verified($auth['user'])) {
            atasoft_auth_redirect('/verify');
        }
        if (!atasoft_auth_email_verified($auth['user'])) {
            atasoft_auth_redirect('/verify-email?send=1');
        }
        atasoft_auth_redirect(atasoft_auth_safe_next((string) ($_GET['next'] ?? '/')));
    }
}

if (isset($_GET['logged_out'])) {
    $notice = 'You have been signed out. Sign in again to use the radar.';
}

$nextPath = atasoft_auth_safe_next((string) ($_GET['next'] ?? '/'));
$oauthHref = '/auth-discord?next=' . rawurlencode($nextPath);
$messages = [
    'not_configured' => 'Sign-in is not configured on this server yet. The operator needs to add the Discord credentials.',
    'state_expired' => 'That sign-in link has expired or was already used. Please start again.',
    'rate_limited' => 'Too many sign-in attempts from this connection. Please wait a minute and try again.',
    'discord_exchange' => 'Discord did not complete the sign-in. Please try again.',
    'discord_profile' => 'Discord did not return the account profile. Please try again.',
    'oauth_issuer' => 'Discord returned an unexpected sign-in issuer. Please start again.',
    'account_store' => 'The account could not be saved. Please try again.',
    'access_denied' => 'You cancelled the Discord sign-in. The radar needs the Discord account to continue.',
    'oauth_failed' => 'Discord sign-in failed. Please try again.',
    'roblox_not_linked' => 'We could not find a Roblox username linked to your Discord account. Join the ATASOFT Discord server, verify with Bloxlink, then sign in again.',
    'not_linked' => 'We could not find your Bloxlink account or linked Roblox username. Join the ATASOFT Discord server, verify with Bloxlink, then sign in again.',
    'not_in_guild' => 'Your Discord account is not verified on the ATASOFT server. Join the server, verify with Bloxlink, then sign in again.',
    'verification_required' => 'Bloxlink verification is required before the radar can open. Join the ATASOFT Discord server and verify with Bloxlink.',
];
$errorMessage = $loginError !== '' ? ($messages[$loginError] ?? 'Sign-in failed. Please try again.') : '';
// Login can be linked from the verify flow or opened with an explicit error.
// Either way the message is the same: membership and Bloxlink are mandatory.
$accessRequired = in_array($loginError, ['roblox_not_linked', 'not_linked', 'not_in_guild', 'verification_required'], true)
    || trim((string) ($_GET['verification'] ?? '')) !== '';

$seoOrigin = rtrim((string) ($config['app_origin'] ?? 'https://atc24radar.atasoft.xyz'), '/');
$seoTitle = 'ATASOFT ATC24 Radar | Live Roblox ATC & Flight Tracking';
$seoDescription = 'Track live Roblox PTFS/ATC24 flights, active ATC positions and queue updates in one tactical radar. Sign in with Discord and Bloxlink to join the ATASOFT network.';
$seoCanonical = $seoOrigin . '/login';
$seoImage = $seoOrigin . '/public/assets/apple-touch-icon.png';
$seoSchema = [
    '@context' => 'https://schema.org',
    '@graph' => [
        [
            '@type' => 'Organization',
            '@id' => $seoOrigin . '/#organization',
            'name' => 'ATASOFT',
            'url' => $seoOrigin . '/',
            'logo' => [
                '@type' => 'ImageObject',
                'url' => $seoImage,
                'width' => 180,
                'height' => 180,
            ],
        ],
        [
            '@type' => 'WebSite',
            '@id' => $seoOrigin . '/#website',
            'url' => $seoOrigin . '/',
            'name' => 'ATASOFT ATC24 Radar',
            'alternateName' => 'ATC24 Radar',
            'description' => $seoDescription,
            'inLanguage' => 'en',
            'publisher' => ['@id' => $seoOrigin . '/#organization'],
        ],
        [
            '@type' => 'WebPage',
            '@id' => $seoCanonical . '#webpage',
            'url' => $seoCanonical,
            'name' => $seoTitle,
            'description' => $seoDescription,
            'isPartOf' => ['@id' => $seoOrigin . '/#website'],
            'about' => ['@id' => $seoOrigin . '/#app'],
            'inLanguage' => 'en',
        ],
        [
            '@type' => 'WebApplication',
            '@id' => $seoOrigin . '/#app',
            'name' => 'ATASOFT ATC24 Radar',
            'alternateName' => 'ATC24 Radar',
            'url' => $seoCanonical,
            'description' => $seoDescription,
            'applicationCategory' => 'GameApplication',
            'operatingSystem' => 'Web',
            'browserRequirements' => 'Requires JavaScript, a Discord account and Bloxlink verification.',
            'isAccessibleForFree' => true,
            'offers' => [
                '@type' => 'Offer',
                'price' => '0',
                'priceCurrency' => 'USD',
            ],
            'featureList' => [
                'Live Roblox ATC24 traffic and flight tracking',
                'Active ATC positions and sector boundaries',
                'ATC queue status and turn notifications',
                'Discord and Bloxlink verified community access',
            ],
            'publisher' => ['@id' => $seoOrigin . '/#organization'],
            'inLanguage' => 'en',
        ],
    ],
];
?>
<!doctype html>
<html lang="en">

<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />
    <title><?= htmlspecialchars($seoTitle, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></title>
    <meta name="description" content="<?= htmlspecialchars($seoDescription, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta name="author" content="ATASOFT" />
    <meta name="application-name" content="ATC24 Radar" />
    <meta name="theme-color" content="#0a0803" />
    <link rel="canonical" href="<?= htmlspecialchars($seoCanonical, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />

    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="ATASOFT ATC24 Radar" />
    <meta property="og:locale" content="en_US" />
    <meta property="og:title" content="<?= htmlspecialchars($seoTitle, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta property="og:description" content="<?= htmlspecialchars($seoDescription, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta property="og:url" content="<?= htmlspecialchars($seoCanonical, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta property="og:image" content="<?= htmlspecialchars($seoImage, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta property="og:image:width" content="180" />
    <meta property="og:image:height" content="180" />
    <meta property="og:image:type" content="image/png" />
    <meta property="og:image:alt" content="ATASOFT ATC24 Radar icon" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="<?= htmlspecialchars($seoTitle, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta name="twitter:description" content="<?= htmlspecialchars($seoDescription, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta name="twitter:image" content="<?= htmlspecialchars($seoImage, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>" />
    <meta name="twitter:image:alt" content="ATASOFT ATC24 Radar icon" />
    <script type="application/ld+json"><?= json_encode($seoSchema, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?></script>

    <link rel="icon" type="image/svg+xml" href="public/assets/favicon.svg?v=8.1.0" />
    <link rel="alternate icon" type="image/png" href="public/assets/icon.png?v=8.1.0" />
    <link rel="apple-touch-icon" href="public/assets/apple-touch-icon.png?v=8.1.0" />
    <?php require __DIR__ . '/inc/fonts.php'; ?>
    <link rel="stylesheet" href="public/style-auth.css?v=<?= @filemtime(__DIR__ . '/public/style-auth.css') ?: time() ?>" />
    <link rel="stylesheet" href="public/style-gold.css?v=<?= @filemtime(__DIR__ . '/public/style-gold.css') ?: time() ?>" />
</head>

<body class="auth-body auth-body-landing" data-radar-mode="gold-transparent">
    <div class="auth-landing">
        <header class="auth-nav">
            <span class="auth-nav-wordmark">ATASOFT</span>
            <div class="auth-nav-meta">
                <span class="auth-live-dot" aria-hidden="true"></span>
                <span>Live network</span>
                <span class="auth-nav-divider" aria-hidden="true"></span>
                <span>Discord SSO</span>
            </div>
        </header>

        <!-- ATASOFT v6.1.8: the brand mark sits on its own band, dead centre and
             larger, instead of being squeezed into the header's left corner. -->
        <div class="auth-logo-band">
            <a href="/login" aria-label="ATASOFT ATC24 Radar home">
                <img class="atasoft-logo" src="/logo.png?v=8.1.0" alt="ATC24 Radar by ATASOFT" width="2172" height="724" />
            </a>
        </div>

        <main>
            <section class="auth-hero" aria-labelledby="login-title">
                <div class="auth-hero-copy">
                    <p class="auth-eyebrow"><span class="auth-eyebrow-line"></span> Tactical access · ATASOFT network</p>
                    <h1 id="login-title">Welcome to <span class="auth-gradient-text">ATASOFT ATC24 Radar</span></h1>
                    <p class="auth-hero-sub">
                        Your live Roblox aviation telemetry, automated ATC positioning, and flight traffic
                        synchronized seamlessly in one single tactical display.
                    </p>

                    <?php if ($errorMessage !== '' && !$accessRequired): ?>
                        <div class="auth-inline-alert" role="alert">
                            <span class="auth-alert-icon" aria-hidden="true">!</span>
                            <div>
                                <strong>Sign-in interrupted</strong>
                                <p><?= atasoft_login_e($errorMessage) ?></p>
                                <?php if ($loginTrace !== ''): ?>
                                    <p class="auth-trace">
                                        Reference: <code><?= atasoft_login_e($loginTrace) ?></code>
                                        <span aria-hidden="true">·</span>
                                        <a href="/oauth-diagnose?ref=<?= atasoft_login_e($loginTrace) ?>&amp;sig=<?= atasoft_login_e(atasoft_auth_oauth_diagnostic_signature($loginTrace)) ?>">Open diagnostic details</a>
                                    </p>
                                <?php endif; ?>
                            </div>
                        </div>
                    <?php endif; ?>

                    <?php if ($accessRequired): ?>
                        <div class="auth-inline-alert auth-inline-alert-warn" role="alert">
                            <span class="auth-alert-icon" aria-hidden="true">!</span>
                            <div>
                                <strong>Bloxlink verification required</strong>
                                <p>We could not find your Roblox username or Bloxlink account. You must join the ATASOFT Discord server and complete Bloxlink verification before the radar unlocks.</p>
                            </div>
                        </div>
                    <?php endif; ?>

                    <?php if ($notice !== ''): ?>
                        <div class="auth-inline-alert auth-inline-alert-ok" role="status">
                            <span class="auth-alert-icon" aria-hidden="true">✓</span>
                            <div>
                                <strong>Session ended</strong>
                                <p><?= atasoft_login_e($notice) ?></p>
                            </div>
                        </div>
                    <?php endif; ?>

                    <div class="auth-cta-wrap">
                        <a class="auth-discord auth-discord-hero" href="<?= atasoft_login_e($oauthHref) ?>">
                            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                                <path fill="currentColor" d="M20.32 4.37a19.79 19.79 0 0 0-4.93-1.52.07.07 0 0 0-.08.04c-.21.38-.45.87-.61 1.25a18.27 18.27 0 0 0-5.4 0 12.6 12.6 0 0 0-.62-1.25.08.08 0 0 0-.08-.04 19.74 19.74 0 0 0-4.93 1.52.07.07 0 0 0-.03.03C.53 9.05-.32 13.58.1 18.06a.08.08 0 0 0 .03.05 19.9 19.9 0 0 0 6.05 3.03.08.08 0 0 0 .08-.03c.47-.64.88-1.31 1.24-2.02a.08.08 0 0 0-.04-.11 13.1 13.1 0 0 1-1.9-.9.08.08 0 0 1-.01-.13c.13-.1.26-.2.38-.3a.07.07 0 0 1 .08-.01c3.99 1.82 8.3 1.82 12.25 0a.07.07 0 0 1 .08.01c.12.1.25.2.38.3a.08.08 0 0 1-.01.13c-.6.35-1.24.65-1.9.9a.08.08 0 0 0-.04.11c.36.71.78 1.38 1.24 2.02a.08.08 0 0 0 .08.03 19.84 19.84 0 0 0 6.06-3.03.08.08 0 0 0 .03-.05c.5-5.18-.84-9.68-3.55-13.66a.06.06 0 0 0-.03-.03ZM8.02 15.33c-1.18 0-2.16-1.08-2.16-2.42s.96-2.42 2.16-2.42c1.21 0 2.18 1.1 2.16 2.42 0 1.34-.96 2.42-2.16 2.42Zm7.97 0c-1.18 0-2.16-1.08-2.16-2.42s.96-2.42 2.16-2.42c1.21 0 2.18 1.1 2.16 2.42 0 1.34-.95 2.42-2.16 2.42Z" />
                            </svg>
                            <span>Continue with Discord</span>
                            <span class="auth-cta-arrow" aria-hidden="true">→</span>
                        </a>
                        <p class="auth-cta-note"><span class="auth-live-dot" aria-hidden="true"></span> 15-day secure session · No password stored</p>
                        <a class="auth-server-link is-mandatory<?= ($errorMessage !== '' || $accessRequired) ? ' is-priority' : '' ?>" href="<?= atasoft_login_e((string) $config['discord_invite']) ?>" target="_blank" rel="noopener" aria-label="Join the ATASOFT Discord server in a new tab">
                            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M20.32 4.37a19.79 19.79 0 0 0-4.93-1.52.07.07 0 0 0-.08.04c-.21.38-.45.87-.61 1.25a18.27 18.27 0 0 0-5.4 0 12.6 12.6 0 0 0-.62-1.25.08.08 0 0 0-.08-.04 19.74 19.74 0 0 0-4.93 1.52.07.07 0 0 0-.03.03C.53 9.05-.32 13.58.1 18.06a.08.08 0 0 0 .03.05 19.9 19.9 0 0 0 6.05 3.03.08.08 0 0 0 .08-.03c.47-.64.88-1.31 1.24-2.02a.08.08 0 0 0-.04-.11 13.1 13.1 0 0 1-1.9-.9.08.08 0 0 1-.01-.13c.13-.1.26-.2.38-.3a.07.07 0 0 1 .08-.01c3.99 1.82 8.3 1.82 12.25 0a.07.07 0 0 1 .08.01c.12.1.25.2.38.3a.08.08 0 0 1-.01.13c-.6.35-1.24.65-1.9.9a.08.08 0 0 0-.04.11c.36.71.78 1.38 1.24 2.02a.08.08 0 0 0 .08.03 19.84 19.84 0 0 0 6.06-3.03.08.08 0 0 0 .03-.05c.5-5.18-.84-9.68-3.55-13.66a.06.06 0 0 0-.03-.03ZM8.02 15.33c-1.18 0-2.16-1.08-2.16-2.42s.96-2.42 2.16-2.42c1.21 0 2.18 1.1 2.16 2.42 0 1.34-.96 2.42-2.16 2.42Zm7.97 0c-1.18 0-2.16-1.08-2.16-2.42s.96-2.42 2.16-2.42c1.21 0 2.18 1.1 2.16 2.42 0 1.34-.95 2.42-2.16 2.42Z"/></svg>
                            <span class="auth-server-link-copy"><strong>Join the ATASOFT Discord server</strong><small>Required &middot; verify with Bloxlink, then sign in again</small></span>
                            <span class="auth-server-link-arrow" aria-hidden="true">↗</span>
                        </a>
                        <p class="auth-access-note"><strong>Access requirement:</strong> your Roblox username must be linked to your Discord account through Bloxlink in the ATASOFT Discord server. If your Roblox name or Bloxlink username is not found, join the server, open Bloxlink, run <code>/verify</code>, then continue.</p>
                    </div>

                    <ul class="auth-hero-points" aria-label="Access guarantees">
                        <li><span aria-hidden="true">✓</span> Discord identity verification</li>
                        <li><span aria-hidden="true">✓</span> Bloxlink Roblox matching</li>
                        <li><span aria-hidden="true">✓</span> Live position synchronization</li>
                    </ul>
                </div>

                <div class="auth-visual" aria-label="Tactical radar access preview">
                    <div class="auth-visual-grid" aria-hidden="true"></div>
                    <div class="auth-visual-topline">
                        <span class="auth-live-pill"><span class="auth-live-dot" aria-hidden="true"></span> Live</span>
                        <span class="auth-mono">ATC24 / SECTOR 01</span>
                    </div>
                    <div class="auth-radar-wrap" aria-hidden="true">
                        <div class="auth-radar">
                            <span class="auth-radar-sweep"></span>
                            <span class="auth-radar-axis auth-radar-axis-x"></span>
                            <span class="auth-radar-axis auth-radar-axis-y"></span>
                            <span class="auth-radar-ring auth-radar-ring-1"></span>
                            <span class="auth-radar-ring auth-radar-ring-2"></span>
                            <span class="auth-radar-blip auth-radar-blip-1"></span>
                            <span class="auth-radar-blip auth-radar-blip-2"></span>
                            <span class="auth-radar-blip auth-radar-blip-3"></span>
                        </div>
                        <span class="auth-radar-label auth-radar-label-1">ATSOFT 01</span>
                        <span class="auth-radar-label auth-radar-label-2">SECTOR 01</span>
                    </div>
                    <div class="auth-visual-bottom">
                        <div class="auth-visual-stat">
                            <span class="auth-mono">SESSION</span>
                            <strong>15 days</strong>
                        </div>
                        <div class="auth-visual-stat">
                            <span class="auth-mono">IDENTITY</span>
                            <strong>Bloxlink</strong>
                        </div>
                        <div class="auth-visual-stat">
                            <span class="auth-mono">STATUS</span>
                            <strong class="auth-status-live">Ready</strong>
                        </div>
                    </div>
                </div>
            </section>

            <section class="auth-section" id="how-it-works" aria-labelledby="how-title">
                <div class="auth-section-head">
                    <div>
                        <p class="auth-eyebrow"><span class="auth-eyebrow-line"></span> Access flow</p>
                        <h2 id="how-title">How it works</h2>
                    </div>
                    <p class="auth-section-note">Three connected layers. One continuous operational identity.</p>
                </div>
                <div class="auth-how-grid">
                    <article class="auth-how-card">
                        <div class="auth-card-top">
                            <span class="auth-card-icon" aria-hidden="true">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="4" y="10" width="16" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><path d="M12 14v2"/></svg>
                            </span>
                            <span class="auth-card-number">01</span>
                        </div>
                        <h3>1. Secure Integration</h3>
                        <p>Authenticate via Discord. One HttpOnly cookie keeps you active for a 15-day session. We never store your password.</p>
                    </article>
                    <article class="auth-how-card">
                        <div class="auth-card-top">
                            <span class="auth-card-icon" aria-hidden="true">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="8" r="3.2"/><path d="M5.5 20a6.5 6.5 0 0 1 13 0"/><path d="m18 16 1.5 1.5L22 15"/></svg>
                            </span>
                            <span class="auth-card-number">02</span>
                        </div>
                        <h3>2. Identity Verification</h3>
                        <p>Bloxlink reads your linked Roblox account instantly. No manual typing, no guessing which position or tail number is yours.</p>
                    </article>
                    <article class="auth-how-card">
                        <div class="auth-card-top">
                            <span class="auth-card-icon" aria-hidden="true">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 17.5 10.5 11l3 3L20 7.5"/><path d="M15 7.5h5v5"/><path d="M4 21h16"/></svg>
                            </span>
                            <span class="auth-card-number">03</span>
                        </div>
                        <h3>3. Auto-Claim Telemetry</h3>
                        <p>The moment you control or fly in-game, the radar claims your sector, handles active boundaries, and locks your identity.</p>
                    </article>
                </div>
            </section>

            <section class="auth-section auth-section-features" aria-labelledby="features-title">
                <div class="auth-section-head">
                    <div>
                        <p class="auth-eyebrow"><span class="auth-eyebrow-line"></span> Systems online</p>
                        <h2 id="features-title">Built for live operations</h2>
                    </div>
                    <p class="auth-section-note">Designed around the rhythm of an active controlling session.</p>
                </div>
                <div class="auth-feature-grid">
                    <article class="auth-feature">
                        <span class="auth-feature-icon" aria-hidden="true">↻</span>
                        <div>
                            <h3>Auto Sector &amp; Position Claiming</h3>
                            <p>Claiming an ATC position in-game automatically syncs and highlights your active boundary on the live tactical radar.</p>
                        </div>
                    </article>
                    <article class="auth-feature">
                        <span class="auth-feature-icon" aria-hidden="true">◷</span>
                        <div>
                            <h3>Dynamic Queue Management</h3>
                            <p>If a position is occupied, you are placed in a live queue. The system displays a “We will notify you when the sector opens” tracker and updates you instantly when it’s your turn.</p>
                        </div>
                    </article>
                    <article class="auth-feature">
                        <span class="auth-feature-icon" aria-hidden="true">⌁</span>
                        <div>
                            <h3>15-Day HttpOnly Sessions</h3>
                            <p>Stay signed in across browser reloads securely without being continuously prompted for OAuth validation.</p>
                        </div>
                    </article>
                </div>
            </section>
        </main>

        <footer class="auth-footer auth-footer-landing">
            <p>ATASOFT ATC24 Radar <span aria-hidden="true">·</span> Built for the ATASOFT community.</p>
            <nav aria-label="Legal and community links">
                <a href="/terms">Terms of Service</a>
                <a href="/privacy">Privacy Policy</a>
                <a href="<?= atasoft_login_e((string) $config['discord_invite']) ?>" target="_blank" rel="noopener">Discord Server</a>
                <a href="https://github.com/atasoftofficial/atc24radar/" target="_blank" rel="noopener">Source</a>
            </nav>
        </footer>
    </div>
</body>

</html>
