// ATASOFT: the flight-plan feed, fetched by the BROWSER and handed to the
// server.
//
// The radar's own host cannot obtain the plan list: ws.awdevsoftware.org
// answers HTTP 200 with a bare `[]` to every IPv4 edge, and that host has no
// IPv6 route (measured in error.log: cURL errno 7 on the retry, then "[]" from
// the fallback). A normal connection - a visitor's browser - gets the real list
// immediately. So the page fetches it and POSTs it to fpl-feed.php, and
// data.php uses that copy only while its own feed is empty or stale.
//
// This is deliberately dumb: it never matches anything itself, never touches
// the radar's aircraft data, and does nothing at all when the fetch fails. The
// server-side matcher (inc/fpl-match.php) stays the only place that decides
// which plan belongs to which aircraft.
//
// Three guards keep it cheap and quiet:
//   - one fetch every 10 s, and none while the tab is hidden;
//   - the POST is skipped when the list is identical to the last one sent;
//   - at most ONE POST every 20 s. A busy evening changes the plan list almost
//     every tick (a pilot files, another logs off), so the signature check
//     alone still posted every 10 s per open tab and each POST is a PHP worker
//     plus a file write on the same shared host that serves data.php.

const FPL_FEED_URL = 'https://ws.awdevsoftware.org/fpls';
const FPL_POST_URL = 'fpl-feed.php';
const FPL_POLL_MS = 10000;
const FPL_POST_MIN_GAP_MS = 20000;

let started = false;
let lastSignature = '';
let lastSuccessAt = 0;
let lastPostAt = 0;
let lastError = '';

/** Cheap fingerprint of a plan list: length + the newest filedAt. */
function signatureOf(plans) {
    let newest = 0;
    for (const plan of plans) {
        const filedAt = Number(plan && plan.filedAt) || 0;
        if (filedAt > newest) newest = filedAt;
    }
    return `${plans.length}:${newest}`;
}

async function pollPlanFeed() {
    if (document.hidden) return;

    let plans;
    try {
        const response = await fetch(FPL_FEED_URL, { cache: 'no-store', credentials: 'omit' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        plans = await response.json();
    } catch (error) {
        lastError = String(error && error.message ? error.message : error);
        return;
    }

    if (!Array.isArray(plans) || plans.length === 0) {
        // The same empty answer the server gets. Nothing to offer it.
        lastError = 'empty plan list';
        return;
    }

    const signature = signatureOf(plans);
    if (signature === lastSignature) return;
    if (Date.now() - lastPostAt < FPL_POST_MIN_GAP_MS) return;
    lastPostAt = Date.now();

    try {
        const response = await fetch(FPL_POST_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ plans }),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const result = await response.json();
        if (result && result.ok) {
            lastSignature = signature;
            lastSuccessAt = Date.now();
            lastError = '';
            if (result.stored) {
                console.info(`[ATASOFT] plan feed relayed to the server (${result.accepted} plans)`);
            }
        }
    } catch (error) {
        lastError = String(error && error.message ? error.message : error);
    }
}

export function startFplBrowserFeed() {
    if (typeof window !== 'undefined' && window.ATASOFT_SESSION && window.ATASOFT_SESSION.guest) return;
    if (started) return;
    started = true;

    // First attempt after the page has settled (the map and the first data
    // poll matter more), then on a fixed cadence. A tab coming back into view
    // polls immediately instead of waiting out the interval.
    setTimeout(pollPlanFeed, 2000);
    setInterval(pollPlanFeed, FPL_POLL_MS);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) pollPlanFeed();
    });
}

/** Diagnostics for the console / ?status debugging: true when a POST was accepted recently. */
export function fplBrowserFeedState() {
    return { started, lastSuccessAt, lastError, signature: lastSignature };
}
