// =====================================================================
// ATASOFT: asset URLs that cannot go stale
// ---------------------------------------------------------------------
// Every asset the app fetches at runtime (charts, coast/boundaries/rings,
// airline logos) is requested through assetUrl(). It appends the site-wide
// version rendered into <meta name="atasoft-asset-version"> by PHP
// (inc/asset-version.php), which changes whenever anything under src/,
// public/ or inc/ changes.
//
// Why: those files were served with `Cache-Control: public, max-age=604800`
// by the host, so a re-uploaded chart - the IPPH ground chart was the one
// reported - kept showing the old artwork for up to a week, in this browser
// and at the CDN edge. A different query string is a different URL, so the
// new file is fetched immediately; .htaccess additionally makes the old URL
// revalidate instead of being trusted for a week.
//
// Remote URLs (http(s), protocol-relative) and data: URIs are left alone -
// their caching is not ours to version.
// =====================================================================

const meta = typeof document !== 'undefined'
    ? document.querySelector('meta[name="atasoft-asset-version"]')
    : null;

export const ASSET_VERSION = meta ? String(meta.getAttribute('content') || '') : '';

export function assetUrl(path) {
    if (!path || /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(path)) return path;
    if (!ASSET_VERSION) return path;
    const sep = path.includes('?') ? '&' : '?';
    return `${path}${sep}v=${encodeURIComponent(ASSET_VERSION)}`;
}
