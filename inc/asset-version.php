<?php
// ATASOFT: one cache-busting version for every static asset on the site.
//
// WHY THIS EXISTS: index.php already versions the two files it links
// (style.css, main.js) by their own mtime, but everything the app fetches at
// RUNTIME - the hand-drawn charts in public/assets/maps/<ICAO>/, coast.svg,
// boundaries.svg, rings.svg, the airline logo JSON - was requested without
// any version. Hosting (and Cloudflare in front of it) serves those with a
// week-long `Cache-Control: public, max-age=604800`, so replacing an asset
// meant the browser (and the edge) kept showing the OLD file for up to seven
// days - the reported symptom was exactly that: "every file still shows the
// old thing, including the IPPH chart", no matter how often the page was
// reloaded or how many times the file was re-uploaded.
//
// The version is derived from the newest mtime under src/, public/ and inc/,
// so the first page load after an upload gets a new string, and the JS side
// appends it as ?v=<version> to every asset URL it builds (see
// src/assetUrl.js). The value is cached in cache/asset-version.txt for a few
// seconds because it is computed by walking a few hundred files - cheap, but
// not something every request needs to repeat.
//
// Nothing here caches anything itself: .htaccess still tells the browser to
// revalidate JS/CSS/SVG, so an unchanged file answers 304 and only a changed
// one is downloaded again.

function atasoft_asset_version(): string
{
    static $version = null;
    if ($version !== null) {
        return $version;
    }

    $root      = dirname(__DIR__);
    $cacheFile = $root . '/cache/asset-version.txt';
    $now       = time();

    $cached = @file_get_contents($cacheFile);
    if (is_string($cached) && preg_match('/^([0-9a-z]+)\s+(\d+)$/', trim($cached), $m)
        && $now - (int) $m[2] < 15) {
        return $version = $m[1];
    }

    $newest = 0;
    foreach (['src', 'public', 'inc'] as $dir) {
        $path = $root . '/' . $dir;
        if (!is_dir($path)) {
            continue;
        }
        try {
            $walker = new RecursiveIteratorIterator(
                new RecursiveDirectoryIterator($path, FilesystemIterator::SKIP_DOTS),
                RecursiveIteratorIterator::SELF_FIRST
            );
            foreach ($walker as $file) {
                if (!$file->isFile()) {
                    continue;
                }
                // Editor/backup copies are not served assets; changing one must
                // not bump every asset URL on the site.
                $name = $file->getFilename();
                if (str_ends_with($name, '.backup') || str_ends_with($name, '.bak') || $name[0] === '.') {
                    continue;
                }
                $mtime = $file->getMTime();
                if ($mtime > $newest) {
                    $newest = $mtime;
                }
            }
        } catch (Exception $e) {
            // An unreadable directory must not break the page; the mtime of
            // whatever we did manage to see is still a usable version.
        }
    }
    if ($newest === 0) {
        $newest = $now;
    }

    $version = base_convert((string) $newest, 10, 36);

    if (is_dir(dirname($cacheFile))) {
        @file_put_contents($cacheFile, $version . ' ' . $now, LOCK_EX);
    }

    return $version;
}

function atasoft_web_asset_version(): string
{
    static $token = null;
    if ($token !== null) {
        return $token;
    }
    $file = dirname(__DIR__) . '/inc/web-asset-token.php';
    if (is_file($file)) {
        $value = include $file;
        if (is_string($value) && preg_match('/^[0-9]+$/', $value)) {
            return $token = $value;
        }
    }
    return $token = atasoft_asset_version();
}

/**
 * Appends the site-wide asset version to a local path, e.g.
 * atasoft_asset_url('public/style.css') -> "public/style.css?v=1abc23".
 * Absolute URLs (http(s)://, //) and data: URIs are returned untouched.
 */
function atasoft_asset_url(string $path): string
{
    if ($path === '' || preg_match('#^(?:[a-z][a-z0-9+.-]*:)?//#i', $path)) {
        return $path;
    }
    $sep = strpos($path, '?') === false ? '?' : '&';
    return $path . $sep . 'v=' . rawurlencode(atasoft_asset_version());
}
