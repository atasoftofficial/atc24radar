<?php
declare(strict_types=1);

/**
 * ATASOFT ATC24 Radar - shared public shell.
 *
 * These pages are readable without an account. The shell therefore never
 * starts a session and never calls the auth bootstrap; it only renders links.
 */

if (!function_exists('atasoft_public_e')) {
    function atasoft_public_e(string $value): string
    {
        return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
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

if (!function_exists('atasoft_public_api_nav')) {
    function atasoft_public_api_nav(string $active = ''): void
    {
        $items = [
            'docs' => ['/api/docs', 'Documentation'],
            'register' => ['/api/register', 'Register'],
            'apps' => ['/api/my-apps', 'My applications'],
            'playground' => ['/api/playground', 'Temporary testing'],
        ];
        ?>
<nav class="public-subnav" aria-label="API pages">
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
            <a href="/terms">Terms</a>
            <a href="/privacy">Privacy</a>
            <a href="/status">Status</a>
        </nav>
        <div class="public-footer__meta">
            <span class="public-stamp">PUBLIC PAGES &middot; NO ACCOUNT NEEDED</span>
            <span>&copy; 2026 ATASOFT</span>
        </div>
    </div>
</footer>
        <?php
    }
}
