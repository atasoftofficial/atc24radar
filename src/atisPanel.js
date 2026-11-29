// =====================================================================
// ATASOFT ATC24 Radar - published ATIS panel
// ---------------------------------------------------------------------
// WHY THIS FILE EXISTS: this client already fetches AWDEV's published ATIS
// list (atis-list.php -> https://ws.awdevsoftware.org/atis, used by Centre
// Mode to pick the arrival runway), but the controller never saw it. The
// ATIS window only ever built a *new* report from the generator - there was
// no way to read what is currently published, at this field or at any other.
//
// This panel shows the published list as-is: airport, information letter,
// the publishing controller and the verbatim report text, with the fields
// the controller is actually working pinned to the top. "USE" loads the
// published dep/arr runways and QNH into the generator, so the existing
// report and the new one cannot drift apart.
//
// Nothing here is invented or reformatted: the text shown is upstream's own
// `content`/`lines`. The only derived values are the parsed runway list and
// the QNH, and the fact that each comes from a specific published line is
// shown next to it (the QNH conversion from inHg - "A3022" - to hPa is
// labelled, not silently applied).
// =====================================================================

const ATIS_LIST_URL = 'atis-list.php';
const REFRESH_MS = 15000; // same polite cadence centre.js already uses

let entries = [];
let fetchedAt = 0;
let fetchInFlight = false;
let lastError = null;
let timer = null;
let options = { onApply: null, getStations: null };

/**
 * Parses the published text. Every value returned is either absent or taken
 * from a real line of the report - a field the ATIS does not publish stays
 * empty, it is never guessed.
 */
function parsePublishedAtis(entry) {
    const content = String((entry && (entry.content || (entry.lines || []).join('\n'))) || '');
    const out = {
        airport: (entry && entry.airport) || '',
        letter: (entry && entry.letter) || '',
        editor: (entry && entry.editor) || '',
        dep: [],
        arr: [],
        qnhHpa: null,
        qnhSource: null,
        wind: null,
        transitionLevel: null,
    };

    // "DEP RWY 25L 25R ARR RWY 25L 25C" - both halves are optional in
    // practice, and either may list several runways. Parsed one LINE at a
    // time on purpose: a \s-based pattern happily walks past the newline
    // into the next line's wind group ("254/13"), which produced a phantom
    // runway "25" that no field actually has.
    for (const line of content.split(/\r?\n/)) {
        const depMatch = line.match(/DEP\s+RWY[ \t]+([0-9]{1,2}[LRC]?(?:[ \t]+[0-9]{1,2}[LRC]?)*)/i);
        const arrMatch = line.match(/ARR\s+RWY[ \t]+([0-9]{1,2}[LRC]?(?:[ \t]+[0-9]{1,2}[LRC]?)*)/i);
        if (!depMatch && !arrMatch) continue;
        if (depMatch) out.dep = depMatch[1].trim().split(/[ \t]+/);
        if (arrMatch) out.arr = arrMatch[1].trim().split(/[ \t]+/);
        break;
    }

    // "254/13" - the wind group, "dd/ss".
    const windMatch = content.match(/\b(\d{3})\/(\d{2,3})\b/);
    if (windMatch) out.wind = `${windMatch[1]}/${windMatch[2]}`;

    // QNH: "Q1012" is already hPa; "A3022" is inHg x 100 and is converted
    // (labelled as such in the UI) so the generator's hPa box is correct.
    const qMatch = content.match(/\bQ(\d{3,4})\b/);
    const aMatch = content.match(/\bA(\d{4})\b/);
    if (qMatch) {
        out.qnhHpa = parseInt(qMatch[1], 10);
        out.qnhSource = `Q${qMatch[1]}`;
    } else if (aMatch) {
        out.qnhHpa = Math.round((parseInt(aMatch[1], 10) / 100) * 33.8639);
        out.qnhSource = `A${aMatch[1]} (${out.qnhHpa} hPa)`;
    }

    const tlMatch = content.match(/TRANSITION LEVEL\s+(\d{3})/i);
    if (tlMatch) out.transitionLevel = tlMatch[1];

    return out;
}

function getPublishedAtisEntries() { return entries; }

/** The published entry for one airport, or null. */
function getPublishedAtisFor(icao) {
    const code = String(icao || '').toUpperCase();
    return entries.find(e => String(e.airport || '').toUpperCase() === code) || null;
}

async function refreshPublishedAtis(opts) {
    const force = !!(opts && opts.force);
    if (fetchInFlight) return;
    if (!force && Date.now() - fetchedAt < REFRESH_MS) return;
    fetchInFlight = true;
    try {
        const res = await fetch(ATIS_LIST_URL, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const list = await res.json();
        // A well-formed list only - an error object must not blank the panel.
        if (Array.isArray(list)) {
            entries = list.filter(e => e && typeof e === 'object');
            fetchedAt = Date.now();
            lastError = null;
            renderPublishedAtis();
        } else {
            lastError = 'Unexpected ATIS payload';
        }
    } catch (err) {
        lastError = String((err && err.message) || err);
        renderPublishedAtis();
    } finally {
        fetchInFlight = false;
    }
}

function stationSet() {
    try {
        const stations = options.getStations ? options.getStations() : null;
        if (stations && typeof stations.has === 'function') return new Set([...stations].map(s => String(s).toUpperCase()));
        if (Array.isArray(stations)) return new Set(stations.map(s => String(s).toUpperCase()));
    } catch (_) { /* fall through to "no stations known" */ }
    return new Set();
}

/** Worked fields first (that is the list an ATC actually needs), then the
 *  rest alphabetically. Stable and predictable, no hidden ranking. */
function sortedEntries() {
    const stations = stationSet();
    return [...entries].sort((a, b) => {
        const aWorked = stations.has(String(a.airport || '').toUpperCase()) ? 0 : 1;
        const bWorked = stations.has(String(b.airport || '').toUpperCase()) ? 0 : 1;
        if (aWorked !== bWorked) return aWorked - bWorked;
        return String(a.airport || '').localeCompare(String(b.airport || ''));
    });
}

function renderPublishedAtis() {
    const list = document.getElementById('atis-published-list');
    const status = document.getElementById('atis-published-status');
    if (!list) return;

    if (status) {
        if (lastError && !entries.length) {
            status.textContent = 'unavailable';
            status.className = 'atis-pub-status offline';
        } else if (lastError) {
            status.textContent = `${entries.length} airports · last update failed`;
            status.className = 'atis-pub-status offline';
        } else {
            const age = fetchedAt ? Math.round((Date.now() - fetchedAt) / 1000) : null;
            status.textContent = `${entries.length} airports${age === null ? '' : ` · ${age}s ago`}`;
            status.className = 'atis-pub-status';
        }
    }

    // Rebuild only when something actually changed - this runs on a 15s timer
    // and while the controller is clicking around the list.
    const signature = JSON.stringify(entries.map(e => [e.airport, e.letter, e.content, e.editor]));
    if (list.dataset.signature === signature) return;
    list.dataset.signature = signature;
    list.textContent = '';

    if (!entries.length) {
        const empty = document.createElement('div');
        empty.className = 'atis-pub-empty';
        empty.textContent = lastError
            ? 'Published ATIS is not reachable right now.'
            : 'No ATIS published at the moment.';
        list.appendChild(empty);
        return;
    }

    const stations = stationSet();
    for (const entry of sortedEntries()) {
        const code = String(entry.airport || '?').toUpperCase();
        const item = document.createElement('div');
        item.className = 'atis-pub-item' + (stations.has(code) ? ' worked' : '');

        const head = document.createElement('div');
        head.className = 'atis-pub-head';

        const apt = document.createElement('span');
        apt.className = 'atis-pub-apt';
        apt.textContent = code;
        head.appendChild(apt);

        const letter = document.createElement('span');
        letter.className = 'atis-pub-letter';
        letter.textContent = entry.letter || '?';
        head.appendChild(letter);

        const editor = document.createElement('span');
        editor.className = 'atis-pub-editor';
        editor.textContent = entry.editor ? `by ${entry.editor}` : '';
        head.appendChild(editor);

        const use = document.createElement('button');
        use.className = 'atis-pub-use';
        use.type = 'button';
        use.textContent = 'USE';
        use.title = 'Load this published report into the generator (runways + QNH)';
        use.addEventListener('click', () => {
            if (!options.onApply) return;
            try {
                options.onApply(entry, parsePublishedAtis(entry));
            } catch (err) {
                console.error('Could not apply published ATIS:', err);
            }
        });
        head.appendChild(use);
        item.appendChild(head);

        const text = document.createElement('pre');
        text.className = 'atis-pub-text';
        // Verbatim, from upstream's own lines - never reformatted here.
        text.textContent = (Array.isArray(entry.lines) && entry.lines.length)
            ? entry.lines.join('\n')
            : String(entry.content || '');
        item.appendChild(text);

        list.appendChild(item);
    }
}

/**
 * Wires the panel: refresh button, 15s poll, and a first fetch. `opts`
 * carries the two things this module must not know about itself -
 * onApply(entry, parsed) (main.js owns the generator) and getStations()
 * (main.js owns the worked-station set).
 */
function initAtisPanel(opts) {
    if (typeof window !== 'undefined' && window.ATASOFT_SESSION && window.ATASOFT_SESSION.guest) return;
    options = Object.assign({ onApply: null, getStations: null }, opts || {});
    const button = document.getElementById('atis-published-refresh');
    if (button) {
        button.addEventListener('click', () => {
            refreshPublishedAtis({ force: true });
        });
    }
    refreshPublishedAtis({ force: true });
    if (!timer) timer = setInterval(() => refreshPublishedAtis(), REFRESH_MS);
}

export {
    initAtisPanel,
    refreshPublishedAtis,
    renderPublishedAtis,
    parsePublishedAtis,
    getPublishedAtisEntries,
    getPublishedAtisFor,
};
