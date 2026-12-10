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
                        // Server membership is a manual step: OAuth no longer requests
                        // guilds.join and the radar never calls the bot's member-add
                        // endpoint. Bloxlink verification remains the access gate.
                        atasoft_auth_audit('oauth_login', (int) $user['id'], 'guilds_join=disabled');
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
                        $resumePath = atasoft_auth_safe_next((string) ($stateRow['next_path'] ?? '/'));
                        if ($verification['ok']) {
                            if (!atasoft_auth_email_verified($user)) {
                                atasoft_auth_redirect('/verify-email?send=1&next=' . rawurlencode($resumePath));
                            }
                            atasoft_auth_redirect($resumePath);
                        }
                        atasoft_auth_redirect('/verify?welcome=1&next=' . rawurlencode($resumePath));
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
        $resumePath = atasoft_auth_safe_next((string) ($_GET['next'] ?? '/'));
        if (!atasoft_auth_is_verified($auth['user'])) {
            atasoft_auth_redirect('/verify?next=' . rawurlencode($resumePath));
        }
        if (!atasoft_auth_email_verified($auth['user'])) {
            atasoft_auth_redirect('/verify-email?send=1&next=' . rawurlencode($resumePath));
        }
        atasoft_auth_redirect($resumePath);
    }
}

if (isset($_GET['logged_out'])) {
    $notice = 'You have been signed out. Sign in again to use the radar.';
}
if (isset($_GET['deleted'])) {
    $notice = 'Your account and every linked record were erased. Signing in again creates a new, empty account.';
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
    <meta name="theme-color" content="#000000" />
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
    <link rel="stylesheet" href="public/style-login.css?v=<?= @filemtime(__DIR__ . '/public/style-login.css') ?: time() ?>" />
</head>

<body class="auth-radar-page" data-radar-mode="transparent">
    <div class="auth-scope" aria-hidden="true">
        <span class="auth-scope-sweep"></span>
        <span class="auth-scope-approach"></span>
        <span class="auth-scope-blip b1"></span>
        <span class="auth-scope-blip b2"></span>
        <span class="auth-scope-blip b3"></span>
        <span class="auth-scope-tag t1">ATSOFT 01</span>
        <span class="auth-scope-tag t2">SECTOR 01</span>
    </div>

    <div class="auth-radar-shell">
        <header class="auth-radar-header">
            <a class="auth-radar-brand" href="/login" aria-label="ATASOFT ATC24 Radar">
                <img src="/logo.png?v=8.1.0" alt="ATC24 Radar by ATASOFT" width="2172" height="724" />
            </a>
            <div class="auth-radar-status">
                <span class="auth-radar-live"><i aria-hidden="true"></i> Live network</span>
                <span class="auth-radar-sep auth-radar-hide-mobile" aria-hidden="true"></span>
                <span class="auth-radar-hide-mobile">Discord SSO</span>
                <span class="auth-radar-sep auth-radar-hide-mobile" aria-hidden="true"></span>
                <span class="auth-radar-hide-mobile">v<?= htmlspecialchars(defined('ATASOFT_VERSION') ? ATASOFT_VERSION : '8.7.3.1', ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?></span>
            </div>
        </header>

        <main class="auth-radar-main">
            <section class="auth-radar-copy" aria-labelledby="scope-title">
                <p class="auth-radar-kicker">ATASOFT / ATC24 RADAR</p>
                <h1 id="scope-title">The scope is open.</h1>
                <p class="auth-radar-sub">Sign in with Discord to claim a position, follow live traffic and keep your sector in sync with the network.</p>

                <dl class="auth-radar-strip">
                    <div><dt>Network</dt><dd>ATASOFT</dd></div>
                    <div><dt>Identity</dt><dd>Discord</dd></div>
                    <div><dt>Roblox link</dt><dd>Bloxlink</dd></div>
                    <div><dt>Session</dt><dd>15 days</dd></div>
                </dl>

                <p class="auth-radar-footnote">Roblox is linked through Discord while Roblox OAuth is unavailable in Türkiye. Read the full notice in the clearance panel.</p>
            </section>

            <aside class="auth-clearance" aria-labelledby="login-title">
                <div class="auth-clearance-head">
                    <span class="auth-clearance-label">Network clearance</span>
                    <span class="auth-clearance-state">Required</span>
                </div>
                <h2 id="login-title">Sign in</h2>
                <p class="auth-clearance-lede">One Discord account covers your session, your position and your linked Roblox identity.</p>

                <?php if ($errorMessage !== '' && !$accessRequired): ?>
                    <div class="auth-clearance-alert" role="alert">
                        <strong>Sign-in interrupted</strong>
                        <p><?= atasoft_login_e($errorMessage) ?></p>
                        <?php if ($loginTrace !== ''): ?>
                            <p class="auth-clearance-trace">
                                Reference <code><?= atasoft_login_e($loginTrace) ?></code>
                                <a href="/oauth-diagnose?ref=<?= atasoft_login_e($loginTrace) ?>&amp;sig=<?= atasoft_login_e(atasoft_auth_oauth_diagnostic_signature($loginTrace)) ?>">Diagnostic details</a>
                            </p>
                        <?php endif; ?>
                    </div>
                <?php endif; ?>

                <?php if ($accessRequired): ?>
                    <div class="auth-clearance-alert is-warn" role="alert">
                        <strong>Bloxlink verification required</strong>
                        <p>We could not find a Roblox username linked to this Discord account. Join the ATASOFT Discord, complete Bloxlink verification, then sign in again.</p>
                    </div>
                <?php endif; ?>

                <?php if ($notice !== ''): ?>
                    <div class="auth-clearance-alert is-ok" role="status">
                        <strong>Session ended</strong>
                        <p><?= atasoft_login_e($notice) ?></p>
                    </div>
                <?php endif; ?>

                <a class="auth-discord auth-clearance-discord" href="<?= atasoft_login_e($oauthHref) ?>">
                    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                        <path fill="currentColor" d="M20.32 4.37a19.79 19.79 0 0 0-4.93-1.52.07.07 0 0 0-.08.04c-.21.38-.45.87-.61 1.25a18.27 18.27 0 0 0-5.4 0 12.6 12.6 0 0 0-.62-1.25.08.08 0 0 0-.08-.04 19.74 19.74 0 0 0-4.93 1.52.07.07 0 0 0-.03.03C.53 9.05-.32 13.58.1 18.06a.08.08 0 0 0 .03.05 19.9 19.9 0 0 0 6.05 3.03.08.08 0 0 0 .08-.03c.47-.64.88-1.31 1.24-2.02a.08.08 0 0 0-.04-.11 13.1 13.1 0 0 1-1.9-.9.08.08 0 0 1-.01-.13c.13-.1.26-.2.38-.3a.07.07 0 0 1 .08-.01c3.99 1.82 8.3 1.82 12.25 0a.07.07 0 0 1 .08.01c.12.1.25.2.38.3a.08.08 0 0 1-.01.13c-.6.35-1.24.65-1.9.9a.08.08 0 0 0-.04.11c.36.71.78 1.38 1.24 2.02a.08.08 0 0 0 .08.03 19.84 19.84 0 0 0 6.06-3.03.08.08 0 0 0 .03-.05c.5-5.18-.84-9.68-3.55-13.66a.06.06 0 0 0-.03-.03ZM8.02 15.33c-1.18 0-2.16-1.08-2.16-2.42s.96-2.42 2.16-2.42c1.21 0 2.18 1.1 2.16 2.42 0 1.34-.96 2.42-2.16 2.42Zm7.97 0c-1.18 0-2.16-1.08-2.16-2.42s.96-2.42 2.16-2.42c1.21 0 2.18 1.1 2.16 2.42 0 1.34-.95 2.42-2.16 2.42Z" />
                    </svg>
                    <span>Continue with Discord</span>
                    <span class="auth-cta-arrow" aria-hidden="true">→</span>
                </a>
                <p class="auth-clearance-prereq">Before signing in, join the ATASOFT Discord and run <code>/verify</code>.</p>
                <a class="auth-clearance-invite" href="<?= atasoft_login_e((string) $config['discord_invite']) ?>" target="_blank" rel="noopener">
                    <span>Join the ATASOFT Discord server</span>
                    <span aria-hidden="true">↗</span>
                </a>

                <div class="auth-clearance-notice" lang="tr">
                    <strong>TR</strong>Roblox OAuth yerine Discord ile Roblox bağlıyoruz. Sunucularımız Türkiye'de; Roblox Türkiye'de erişime engelli, Discord erişilebilir. Ülke geneli engel kalkınca Roblox OAuth'u geri getireceğiz. Anlayışınız için teşekkürler.
                </div>
                <div class="auth-clearance-notice" lang="en">
                    <strong>EN</strong>We link Roblox through Discord instead of Roblox OAuth. Our servers are in Türkiye, where Roblox is blocked; Discord is reachable. Roblox OAuth returns when the nationwide block is lifted. Thank you for your understanding.
                </div>

                <p class="auth-clearance-legal">By continuing you accept the <a href="/terms">Terms of Service</a> and the <a href="/privacy">Privacy Policy</a>.</p>
            </aside>
        </main>

        <footer class="auth-radar-footer">
            <p>ATASOFT / ATC24 Radar · 2026</p>
            <nav aria-label="Legal and community links">
                <a href="/terms">Terms</a>
                <a href="/privacy">Privacy</a>
                <a href="<?= atasoft_login_e((string) $config['discord_invite']) ?>" target="_blank" rel="noopener">Discord</a>
                <a href="https://github.com/atasoftofficial/atc24radar/" target="_blank" rel="noopener">Source</a>
            </nav>
        </footer>
    </div>
</body>

</html>
