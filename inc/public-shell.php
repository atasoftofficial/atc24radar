<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - shared public shell.
 *
 * These pages are readable without an account. The shell therefore never
 * starts a session and never calls the auth bootstrap; it only renders links.
 */

// The gate runs on public pages too. They used to load only the public shell,
// so a host that ignored .htaccess had no origin WAF at all on /about,
// /download, the ATIS board or the sitemap. CLI tools are skipped by the gate.
require_once __DIR__ . '/waf-boot.php';

if (!function_exists('atasoft_public_e')) {
    function atasoft_public_e(string $value): string
    {
        return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    }
}

if (!function_exists('atasoft_public_origin')) {
    /**
     * The one public origin. Canonical links and the sitemap must name one
     * host, not whatever Host header a request happened to carry.
     */
    function atasoft_public_origin(): string
    {
        // The canonical host is the configured application origin, so a test or
        // a staging copy does not print the production URL on its own pages.
        // Public pages do not always start the auth bootstrap, so load the
        // configuration accessor only when it is missing; it reads no session.
        if (!function_exists('atasoft_auth_config')) {
            require_once __DIR__ . '/auth/config.php';
        }
        $origin = trim((string) (atasoft_auth_config()['app_origin'] ?? ''));
        if ($origin === '' || preg_match('#^https?://[A-Za-z0-9.-]+(?::\d+)?$#', $origin) !== 1) {
            $origin = 'https://atc24radar.atasoft.xyz';
        }
        return rtrim($origin, '/');
    }
}

if (!function_exists('atasoft_public_meta')) {
    /**
     * Canonical, robots and social tags for one public page.
     *
     * Every public page used to carry a title and a description but no
     * canonical and no robots meta. Search engines then had to guess which URL
     * was the page (/atis, /atis.php, /ATIS ...). This prints one answer. The
     * JSON-LD block names the page, so the record matches the visible page.
     *
     * @param string $path Site path, for example '/atis' or '/'.
     */
    function atasoft_public_meta(string $path, string $title, string $description, string $type = 'website'): void
    {
        $origin = atasoft_public_origin();
        $canonical = $origin . ($path === '/' ? '/' : '/' . ltrim(rtrim($path, '/'), '/'));
        $image = $origin . '/public/assets/apple-touch-icon.png';
        $e = static fn(string $value): string => htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
        $schema = [
            '@context' => 'https://schema.org',
            '@graph' => [
                [
                    '@type' => 'WebSite',
                    '@id' => $origin . '/#website',
                    'name' => 'ATC24 Radar',
                    'alternateName' => 'ATASOFT ATC24 Radar',
                    'url' => $origin . '/',
                    'inLanguage' => 'en',
                ],
                [
                    '@type' => 'SoftwareApplication',
                    '@id' => $origin . '/#app',
                    'name' => 'ATC24 Radar',
                    'alternateName' => 'ATASOFT ATC24 Radar',
                    'url' => $origin . '/',
                    'applicationCategory' => 'GameApplication',
                    'operatingSystem' => 'Web, Windows 10, Windows 11',
                    'isAccessibleForFree' => true,
                    'offers' => [
                        '@type' => 'Offer',
                        'price' => '0',
                        'priceCurrency' => 'USD',
                    ],
                ],
                [
                    '@type' => 'WebPage',
                    '@id' => $canonical . '#webpage',
                    'url' => $canonical,
                    'name' => $title,
                    'description' => $description,
                    'inLanguage' => 'en',
                    'isPartOf' => ['@id' => $origin . '/#website'],
                    'about' => ['@id' => $origin . '/#app'],
                ],
            ],
        ];
        ?>
    <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />
    <link rel="canonical" href="<?= $e($canonical) ?>" />
    <link rel="alternate" hreflang="en" href="<?= $e($canonical) ?>" />
    <link rel="alternate" hreflang="x-default" href="<?= $e($canonical) ?>" />
    <meta property="og:type" content="<?= $e($type) ?>" />
    <meta property="og:site_name" content="ATC24 Radar" />
    <meta property="og:locale" content="en_US" />
    <meta property="og:title" content="<?= $e($title) ?>" />
    <meta property="og:description" content="<?= $e($description) ?>" />
    <meta property="og:url" content="<?= $e($canonical) ?>" />
    <meta property="og:image" content="<?= $e($image) ?>" />
    <meta property="og:image:width" content="180" />
    <meta property="og:image:height" content="180" />
    <meta property="og:image:type" content="image/png" />
    <meta property="og:image:alt" content="ATASOFT ATC24 Radar icon" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="<?= $e($title) ?>" />
    <meta name="twitter:description" content="<?= $e($description) ?>" />
    <meta name="twitter:image" content="<?= $e($image) ?>" />
    <meta name="twitter:image:alt" content="ATASOFT ATC24 Radar icon" />
    <script type="application/ld+json" nonce="<?= htmlspecialchars(atasoft_csp_nonce(), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8') ?>"><?= json_encode($schema, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?></script>
        <?php
    }
}

if (!function_exists('atasoft_public_header')) {
    /**
     * @param array<string, string> $options Optional 'note' shown in the header.
     */
    function atasoft_public_header(string $active = '', array $options = []): void
    {
        $items = [
            'atis' => ['/atis', 'ATIS BOARD'],
            'guide' => ['/guide', 'GUIDE'],
            'docs' => ['/docs', 'DOCS'],
            'api' => ['/api', 'API'],
            'about' => ['/about', 'ABOUT'],
        ];
        $note = trim((string) ($options['note'] ?? ''));
        ?>
<a class="public-skip" href="#public-content">Skip to content</a>
<header class="public-header">
    <div class="public-header__inner">
        <a class="public-brand" href="/" aria-label="ATC24 Radar by ATASOFT - open the radar">
            <span class="public-brand__mark" aria-hidden="true"><i></i></span>
            <span class="public-brand__name">ATC24 <b>RADAR</b></span>
            <span class="public-brand__by">ATASOFT</span>
        </a>
        <nav class="public-nav" aria-label="Public pages">
            <?php foreach ($items as $key => [$href, $label]): ?>
                <a href="<?= atasoft_public_e($href) ?>"<?= $key === $active ? ' class="is-active" aria-current="page"' : '' ?>><?= atasoft_public_e($label) ?></a>
            <?php endforeach; ?>
        </nav>
        <div class="public-header__actions">
            <?php if ($note !== ''): ?><span class="public-header__note"><?= atasoft_public_e($note) ?></span><?php endif; ?>
            <a class="public-signin" href="/login">SIGN IN</a>
            <a class="public-open" href="/">OPEN RADAR <span aria-hidden="true">&rarr;</span></a>
        </div>
    </div>
</header>
        <?php
    }
}

if (!function_exists('atasoft_api_header')) {
    /**
     * The API portal's own header: the radar logo and palette, not the light
     * public shell used by /guide, /docs and /about. The API is a console for
     * developers, so it looks like the radar console rather than a paper page.
     */
    function atasoft_api_header(string $active = '', string $note = ''): void
    {
        $items = [
            'overview' => ['/api', 'OVERVIEW'],
            'docs' => ['/api/docs', 'DOCS'],
            'register' => ['/api/register', 'REGISTER'],
            'apps' => ['/api/my-apps', 'MY APPS'],
            'playground' => ['/api/playground', 'PLAYGROUND'],
            'atis' => ['/atis', 'ATIS BOARD'],
        ];
        $note = trim($note);
        ?>
<a class="api-skip" href="#public-content">Skip to content</a>
<header class="api-shell">
    <div class="api-shell__inner">
        <a class="api-shell__brand" href="/api" aria-label="ATC24 Radar API by ATASOFT">
            <img src="/logo.png" alt="ATC24 Radar by ATASOFT" width="2172" height="724" decoding="async" />
            <span class="api-shell__tag">API</span>
        </a>
        <nav class="api-shell__nav" aria-label="API pages">
            <?php foreach ($items as $key => [$href, $label]): ?>
                <a href="<?= atasoft_public_e($href) ?>"<?= $key === $active ? ' class="is-active" aria-current="page"' : '' ?>><?= atasoft_public_e($label) ?></a>
            <?php endforeach; ?>
        </nav>
        <div class="api-shell__actions">
            <span class="api-shell__live" title="The public API is served from the live radar snapshot"><i aria-hidden="true"></i>LIVE</span>
            <?php if ($note !== ''): ?><span class="api-shell__user" title="Signed in as"><?= atasoft_public_e($note) ?></span><?php endif; ?>
            <a class="api-shell__signin" href="/login">SIGN IN</a>
            <a class="api-shell__open" href="/">OPEN RADAR <span aria-hidden="true">&rarr;</span></a>
        </div>
    </div>
</header>
        <?php
    }
}

if (!function_exists('atasoft_console_header')) {
    /**
     * The dark radar-console header for the two entry pages (the front page and
     * the sign-in page). It is deliberately separate from atasoft_public_header():
     * the document pages keep the light paper shell, while these pages carry the
     * same gold console as index.php. The markup is styled by style-console.css.
     */
    function atasoft_console_header(string $active = '', string $note = ''): void
    {
        $items = [
            'atis' => ['/atis', 'ATIS'],
            'pilot' => ['/pilot', 'PILOT'],
            'guide' => ['/guide', 'GUIDE'],
            'docs' => ['/docs', 'DOCS'],
            'api' => ['/api', 'API'],
            'about' => ['/about', 'ABOUT'],
        ];
        $note = trim($note);
        $logoVersion = defined('ATASOFT_VERSION') ? ATASOFT_VERSION : '9.1.5';
        ?>
<a class="console-skip" href="#public-content">Skip to content</a>
<header class="console-head">
    <div class="console-head__inner">
        <a class="console-brand" href="/" aria-label="ATC24 Radar by ATASOFT">
            <img src="/logo.png?v=<?= rawurlencode($logoVersion) ?>" alt="ATC24 Radar by ATASOFT" width="2172" height="724" decoding="async" />
            <span class="console-brand__by">ATASOFT</span>
        </a>
        <nav class="console-nav" aria-label="Public pages">
            <?php foreach ($items as $key => [$href, $label]): ?>
                <a href="<?= atasoft_public_e($href) ?>"<?= $key === $active ? ' class="is-active" aria-current="page"' : '' ?>><?= atasoft_public_e($label) ?></a>
            <?php endforeach; ?>
        </nav>
        <div class="console-actions">
            <span class="console-live"><i aria-hidden="true"></i>LIVE</span>
            <?php if ($note !== ''): ?><span class="console-note"><?= atasoft_public_e($note) ?></span><?php endif; ?>
            <?php if ($active !== 'login'): ?>
                <a class="console-signin" href="/login">SIGN IN</a>
                <a class="console-open" href="/login?next=%2F">OPEN RADAR <span aria-hidden="true">&rarr;</span></a>
            <?php endif; ?>
            <?php if ($active === 'login'): ?>
                <span class="console-note">NETWORK ACCESS</span>
            <?php endif; ?>
        </div>
    </div>
</header>
        <?php
    }
}

if (!function_exists('atasoft_public_api_nav')) {
    /** @deprecated Use atasoft_api_header(); kept for old includes. */
    function atasoft_public_api_nav(string $active = ''): void
    {
        $items = [
            'docs' => ['/api/docs', 'Documentation'],
            'register' => ['/api/register', 'Register'],
            'apps' => ['/api/my-apps', 'My applications'],
            'playground' => ['/api/playground', 'Temporary testing'],
        ];
        ?>
<nav class="api-subnav" aria-label="API pages">
    <?php foreach ($items as $key => [$href, $label]): ?>
        <a href="<?= atasoft_public_e($href) ?>"<?= $key === $active ? ' class="is-current" aria-current="page"' : '' ?>><?= atasoft_public_e($label) ?></a>
    <?php endforeach; ?>
    <a href="/status">Status</a>
</nav>
        <?php
    }
}
if (!function_exists('atasoft_public_footer')) {
    function atasoft_public_footer(): void
    {
        ?>
<footer class="public-footer">
    <div class="public-footer__inner">
        <div class="public-footer__brand">
            <a class="public-brand public-brand--footer" href="/">
                <span class="public-brand__mark" aria-hidden="true"><i></i></span>
                <span class="public-brand__name">ATC24 <b>RADAR</b></span>
            </a>
            <p>A free, open-source radar for PTFS / ATC24 controllers.<br>Built by ATASOFT. Not affiliated with Roblox or ATC24.</p>
        </div>
        <nav class="public-footer__col" aria-label="Pages">
            <span>Pages</span>
            <a href="/">Radar</a>
            <a href="/atis">ATIS board</a>
            <a href="/guide">Guide</a>
            <a href="/docs">Docs</a>
            <a href="/api">API</a>
        </nav>
        <nav class="public-footer__col" aria-label="Project">
            <span>Project</span>
            <a href="/about">About &amp; credits</a>
            <a href="https://github.com/atasoftofficial/atc24radar/" target="_blank" rel="noopener">Source (GPL-3.0)</a>
            <a href="/download">Windows app</a>
            <a href="/status">Status</a>
        </nav>
        <div class="public-footer__meta">
            <span class="public-stamp">PUBLIC PAGES &middot; NO ACCOUNT NEEDED</span>
            <span>&copy; 2027 ATASOFT</span>
        </div>
    </div>
    <nav class="public-footer__legal" aria-label="Legal and policies">
        <span>Legal</span>
        <a href="/terms">Terms of Service</a>
        <a href="/privacy">Privacy Policy</a>
        <a href="/cookie-policy">Cookie Policy</a>
        <a href="/acceptable-use-policy">Acceptable Use Policy</a>
        <a href="/intellectual-property-policy">Intellectual Property Policy</a>
        <a href="/security-policy">Security Policy</a>
        <a href="/refund-policy">Refund Policy</a>
        <a href="/reporting-policy">Reporting Policy</a>
    </nav>
</footer>
        <?php
    }
}
