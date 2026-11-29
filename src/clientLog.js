// =====================================================================
// ATASOFT: browser errors -> error.log
// ---------------------------------------------------------------------
// The radar's console showed "Failed to load resource: 403" with no clue
// which layer produced it. Server-side logs only cover what PHP fetches, so
// this module reports the browser's own failures (blocked/expired airline
// logos on imgur, a script or stylesheet that 403'd, an uncaught JS error)
// to client-log.php, which appends them to the same error.log.
//
// What it deliberately does NOT do:
//   * it never blocks or delays a page: reports are fire-and-forget;
//   * it never reports the same URL twice per page (a logo error in a loop
//     must not become traffic), and stops after MAX_REPORTS entries;
//   * it never changes fetch/XHR behaviour - no global monkey-patching, so
//     nothing the radar does can be affected by the logger failing.
// =====================================================================

const ENDPOINT = 'client-log.php';
const MAX_REPORTS = 25;

let installed = false;
const reported = new Set();

function report(kind, url, status = 0) {
    const key = `${kind}|${url}|${status}`;
    if (!url || reported.has(key) || reported.size >= MAX_REPORTS) return;
    reported.add(key);

    const page = (typeof location !== 'undefined' ? location.pathname : '');
    const body = JSON.stringify({
        kind,
        url: String(url).slice(0, 300),
        status: Number(status) || 0,
        page: String(page).slice(0, 120),
    });

    try {
        fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body,
            keepalive: true,
            cache: 'no-store',
        }).catch(() => { /* logging must never surface an error */ });
    } catch (_) { /* fetch unavailable: nothing to do */ }
}

export function initClientLog() {
    if (installed || typeof window === 'undefined') return;
    installed = true;
    window.__atasoftClientLog = true;

    // Resource failures do not bubble; capture them at the window.
    // An image/script/link that fails gives NO status to JS, only the URL -
    // which is still the answer to "which file is 403ing?".
    window.addEventListener('error', (event) => {
        const target = event && event.target;
        if (target && target !== window && target.tagName) {
            const tag = String(target.tagName).toLowerCase();
            // SVG <image> (the airline logo badges) exposes href as an
            // SVGAnimatedString, not a string - reading it directly logged
            // "[object SVGAnimatedString]" instead of the failing URL.
            const href = target.href;
            const hrefText = href && typeof href === 'object' && 'baseVal' in href ? href.baseVal : href;
            const src = target.currentSrc || target.src || hrefText || '';
            const kind = tag === 'img' || tag === 'image' ? 'image_error' : `${tag}_error`;
            if (src) report(kind, src, 0);
            return;
        }
        if (event && event.message) {
            const where = event.filename ? ` @ ${event.filename}:${event.lineno || 0}` : '';
            report('js_error', `${event.message}${where}`.slice(0, 300), 0);
        }
    }, true);

    // A rejected promise is usually a failed fetch in this app; its message
    // carries the URL when the browser provides one.
    window.addEventListener('unhandledrejection', (event) => {
        const reason = event && event.reason;
        const text = reason && (reason.message || reason.toString());
        if (text) report('js_rejection', String(text).slice(0, 300), 0);
    });
}
