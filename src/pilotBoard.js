// =====================================================================
// ATASOFT ATC24 Radar - public pilot board
// ---------------------------------------------------------------------
// A read-only page for pilots: filed departures and arrivals, published
// ATIS, runway/wind/QNH status, online ATC positions and a share/QR link.
//
// The page is public on purpose. It does not use the signed-in API guard;
// it reads pilot-data.php, which fetches only public flight/ATIS/controller
// lists through the same cached upstream helper as the radar. It never
// reads accounts, chat, sessions, board notes or settings.
//
// The pure helpers below are exported for tools/verify-pilot-page.mjs.
// =====================================================================

const POLL_MS = 10000;
const REFRESH_BUTTON_LABEL = 'REFRESH';

/** A filed level is shown as FL060; wording and block levels stay as filed.
 *  A feed's "no level" placeholders become an em dash, never a made-up level. */
export function normalizeLevel(value) {
    const raw = String(value == null ? '' : value).trim();
    if (!raw || /^(-|n\/?a|null|none|tbd)$/i.test(raw)) return '';
    const fl = raw.match(/^FL\s*(\d{1,3})$/i);
    if (fl) return fl[1].padStart(3, '0');
    if (/^\d{1,3}$/.test(raw)) return raw.padStart(3, '0');
    return raw;
}

export function formatLevel(value) {
    const level = normalizeLevel(value);
    if (!level) return '—';
    return /^\d{3}$/.test(level) ? `FL${level}` : level;
}

/** One filed plan -> the fields the public table shows. No live status is
 *  invented: these rows are FILED plans, not radar contacts. */
export function normalizeFlight(plan, kind) {
    const entry = plan && typeof plan === 'object' ? plan : {};
    const callsign = String(entry.realcallsign || entry.callsign || entry.robloxName || '—').trim() || '—';
    const filedCallsign = String(entry.callsign || '').trim();
    return {
        id: `${kind || 'dep'}:${callsign}:${entry.filedAt || ''}`,
        callsign,
        filedCallsign: filedCallsign && filedCallsign !== callsign ? filedCallsign : '',
        aircraft: String(entry.aircraft || '').trim() || '—',
        rules: String(entry.flightrules || '').trim().toUpperCase(),
        from: String(entry.departing || '').trim().toUpperCase() || '—',
        to: String(entry.arriving || '').trim().toUpperCase() || '—',
        route: String(entry.route || '').trim() || '—',
        level: normalizeLevel(entry.flightlevel),
        filedAt: Number(entry.filedAt) || null,
        kind: kind === 'arr' ? 'arr' : 'dep',
    };
}

export function sortFlights(flights) {
    return [...(Array.isArray(flights) ? flights : [])].sort((a, b) => {
        const byCallsign = String(a.callsign || '').localeCompare(String(b.callsign || ''), undefined, { sensitivity: 'base' });
        if (byCallsign !== 0) return byCallsign;
        return String(a.aircraft || '').localeCompare(String(b.aircraft || ''), undefined, { sensitivity: 'base' });
    });
}

/** Parse the published report's structured lines. A field the report does
 *  not publish stays empty; nothing is guessed. */
export function parseAtisSummary(entry) {
    const text = String((entry && (entry.content || (Array.isArray(entry.lines) ? entry.lines.join('\n') : ''))) || '');
    const out = {
        letter: String((entry && entry.letter) || '').trim(),
        editor: String((entry && entry.editor) || '').trim(),
        dep: [],
        arr: [],
        wind: '',
        qnh: '',
        transition: '',
        text,
    };
    for (const line of text.split(/\r?\n/)) {
        const dep = line.match(/DEP\s+RWY[ \t]+([0-9]{1,2}[LRC]?(?:[ \t]+[0-9]{1,2}[LRC]?)*)/i);
        const arr = line.match(/ARR\s+RWY[ \t]+([0-9]{1,2}[LRC]?(?:[ \t]+[0-9]{1,2}[LRC]?)*)/i);
        if (dep) out.dep = dep[1].trim().split(/[ \t]+/);
        if (arr) out.arr = arr[1].trim().split(/[ \t]+/);
        if (dep || arr) break;
    }
    const wind = text.match(/\b(\d{3})\/(\d{2,3})\b/);
    if (wind) out.wind = `${wind[1]}/${wind[2]}`;
    const q = text.match(/\bQ(\d{3,4})\b/);
    const a = text.match(/\bA(\d{4})\b/);
    if (q) out.qnh = `Q${q[1]}`;
    else if (a) out.qnh = `A${a[1]}`;
    const transition = text.match(/TRANSITION LEVEL\s+(\d{3})/i);
    if (transition) out.transition = transition[1];
    return out;
}

/** Online positions and queue length for one airport. */
export function controllerSummary(controllers, airport) {
    const code = String(airport || '').toUpperCase();
    const list = (Array.isArray(controllers) ? controllers : [])
        .filter(row => row && String(row.airport || '').toUpperCase() === code)
        .map(row => ({
            position: String(row.position || '').toUpperCase() || 'ATC',
            holder: String(row.holder || '').trim(),
            queue: Array.isArray(row.queue) ? row.queue.filter(Boolean).length : 0,
        }))
        .filter(row => row.holder);
    return {
        positions: list,
        online: list.length,
        queue: list.reduce((total, row) => total + row.queue, 0),
    };
}

export function airportStatus(data) {
    const atis = parseAtisSummary(data && data.atis);
    const atc = controllerSummary(data && data.controllers, data && data.airport);
    return { atis, atc };
}

export function formatFiledAt(value) {
    const ms = Number(value);
    if (!Number.isFinite(ms) || ms <= 0) return '';
    const date = new Date(ms);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function buildShareUrl(baseUrl, airport) {
    const code = String(airport || '').toUpperCase();
    try {
        const url = new URL(String(baseUrl || 'https://atc24radar.atasoft.xyz/pilot.php'));
        if (/^[A-Z]{4}$/.test(code)) url.searchParams.set('airport', code);
        return url.toString();
    } catch (_) {
        return `https://atc24radar.atasoft.xyz/pilot.php?airport=${encodeURIComponent(code)}`;
    }
}

/** A QR image is generated by a public image endpoint, so the page needs no
 *  npm package. The share URL is public; the image is only an encoding of it. */
export function qrImageUrl(shareUrl, size = 220) {
    const px = Math.max(120, Math.min(420, Number(size) || 220));
    return `https://api.qrserver.com/v1/create-qr-code/?size=${px}x${px}&margin=8&data=${encodeURIComponent(String(shareUrl || ''))}`;
}

export function formatAge(seconds) {
    const value = Math.max(0, Math.floor(Number(seconds) || 0));
    if (value < 5) return 'just now';
    if (value < 60) return `${value}s ago`;
    const minutes = Math.floor(value / 60);
    return `${minutes}m ago`;
}

// ---------------------------------------------------------------------------
// Browser rendering
// ---------------------------------------------------------------------------

const state = {
    airport: 'IRFD',
    data: null,
    fetchedAt: 0,
    inFlight: false,
    timer: null,
};

function $(id) {
    return document.getElementById(id);
}

function text(id, value) {
    const node = $(id);
    if (node) node.textContent = value == null || value === '' ? '—' : String(value);
}

function setStatus(kind, label) {
    const dot = document.querySelector('#pb-status .atasoft-status__dot');
    const labelNode = document.querySelector('#pb-status .atasoft-status__label');
    if (dot) dot.dataset.state = kind;
    if (labelNode) labelNode.textContent = label;
}

function cell(textValue, className) {
    const td = document.createElement('td');
    if (className) td.className = className;
    td.textContent = textValue == null || textValue === '' ? '—' : String(textValue);
    return td;
}

function renderFlights(tbodyId, countId, plans, kind) {
    const body = $(tbodyId);
    const count = $(countId);
    if (!body) return;
    const flights = sortFlights((Array.isArray(plans) ? plans : []).map(plan => normalizeFlight(plan, kind)));
    if (count) count.textContent = String(flights.length);
    body.textContent = '';
    if (!flights.length) {
        const row = document.createElement('tr');
        const empty = document.createElement('td');
        empty.colSpan = 6;
        empty.className = 'pb-empty';
        empty.textContent = kind === 'dep' ? 'No filed departures at the moment.' : 'No filed arrivals at the moment.';
        row.appendChild(empty);
        body.appendChild(row);
        return;
    }
    const fragment = document.createDocumentFragment();
    for (const flight of flights) {
        const row = document.createElement('tr');
        const callsign = document.createElement('td');
        callsign.className = 'pb-callsign';
        callsign.textContent = flight.callsign;
        if (flight.filedCallsign) {
            const sub = document.createElement('span');
            sub.className = 'pb-sub';
            sub.textContent = flight.filedCallsign;
            callsign.appendChild(sub);
        }
        row.appendChild(callsign);
        row.appendChild(cell(flight.aircraft, 'pb-type'));
        row.appendChild(cell(kind === 'dep' ? flight.to : flight.from, 'pb-ident'));
        row.appendChild(cell(formatLevel(flight.level), 'pb-level'));
        row.appendChild(cell(flight.route, 'pb-route'));
        row.appendChild(cell(formatFiledAt(flight.filedAt), 'pb-time'));
        fragment.appendChild(row);
    }
    body.appendChild(fragment);
}

function renderStatus(data) {
    const status = airportStatus(data);
    const { atis, atc } = status;
    text('pb-atis-letter', atis.letter ? `INFO ${atis.letter}` : 'NO ATIS');
    text('pb-atis-editor', atis.editor ? `by ${atis.editor}` : 'not published');
    text('pb-dep-runways', atis.dep.length ? atis.dep.join(' ') : '—');
    text('pb-arr-runways', atis.arr.length ? atis.arr.join(' ') : '—');
    text('pb-wind', atis.wind || '—');
    text('pb-qnh', atis.qnh || '—');
    text('pb-transition', atis.transition ? `FL${atis.transition}` : '—');
    text('pb-atc', atc.online ? `${atc.online} online` : 'no online ATC');
    text('pb-queue', atc.queue ? `${atc.queue} in queue` : 'queue empty');
    const atcList = $('pb-atc-list');
    if (atcList) {
        atcList.textContent = '';
        if (!atc.positions.length) {
            atcList.textContent = 'No controller is holding a position at this airport.';
        } else {
            for (const position of atc.positions) {
                const item = document.createElement('span');
                item.className = 'pb-atc-pill';
                item.textContent = `${position.position} · ${position.holder}${position.queue ? ` · +${position.queue}` : ''}`;
                atcList.appendChild(item);
            }
        }
    }
    text('pb-atis-text', atis.text || 'No ATIS is published for this airport right now.');
}

function renderMeta(data) {
    const age = data && data.fetched_at ? Math.floor(Date.now() / 1000 - Number(data.fetched_at)) : 0;
    text('pb-updated', data ? `Updated ${formatAge(age)}` : 'Waiting for data');
    renderStatus(data || {});
    renderFlights('pb-dep-body', 'pb-count-dep', data && data.dep, 'dep');
    renderFlights('pb-arr-body', 'pb-count-arr', data && data.arr, 'arr');
}

function setShare(airport) {
    const shareUrl = buildShareUrl(`${location.origin}/pilot`, airport);
    const input = $('pb-share-url');
    if (input) input.value = shareUrl;
    const qr = $('pb-qr');
    if (qr) {
        qr.src = qrImageUrl(shareUrl);
        qr.alt = `QR code for ${shareUrl}`;
    }
}

async function refresh(force = false) {
    if (state.inFlight) return;
    state.inFlight = true;
    setStatus('connecting', 'LOADING');
    try {
        const response = await fetch(`/pilot-data.php?airport=${encodeURIComponent(state.airport)}`, { cache: 'no-store' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        if (!data || data.airport !== state.airport) throw new Error('Unexpected airport data');
        state.data = data;
        state.fetchedAt = Date.now();
        renderMeta(data);
        setShare(state.airport);
        setStatus('live', 'LIVE');
    } catch (error) {
        if (state.data) {
            renderMeta(state.data);
            setStatus('stale', 'STALE');
            text('pb-updated', 'Last update failed; showing the last good data');
        } else {
            setStatus('stale', 'UNAVAILABLE');
            text('pb-updated', 'The public feed is not reachable right now');
        }
    } finally {
        state.inFlight = false;
    }
}

function selectAirport(airport) {
    const code = String(airport || '').toUpperCase();
    if (!/^[A-Z]{4}$/.test(code)) return;
    state.airport = code;
    const select = $('pb-airport');
    if (select) select.value = code;
    const url = new URL(location.href);
    url.searchParams.set('airport', code);
    history.replaceState(null, '', url);
    setShare(code);
    refresh(true);
}

function init() {
    const select = $('pb-airport');
    if (!select) return;
    state.airport = String(select.value || 'IRFD').toUpperCase();
    select.addEventListener('change', () => selectAirport(select.value));

    const refreshButton = $('pb-refresh');
    if (refreshButton) {
        refreshButton.addEventListener('click', () => refresh(true));
        refreshButton.textContent = REFRESH_BUTTON_LABEL;
    }

    for (const id of ['pb-copy', 'pb-copy-top']) {
        const copyButton = $(id);
        if (!copyButton) continue;
        copyButton.addEventListener('click', async () => {
            const input = $('pb-share-url');
            if (!input) return;
            try {
                await navigator.clipboard.writeText(input.value);
                copyButton.textContent = 'COPIED';
                setTimeout(() => { copyButton.textContent = 'COPY LINK'; }, 1600);
            } catch (_) {
                input.select();
                document.execCommand('copy');
            }
        });
    }

    const qr = $('pb-qr');
    if (qr) {
        qr.addEventListener('error', () => {
            qr.hidden = true;
            const note = $('pb-qr-note');
            if (note) note.hidden = false;
        });
    }

    setShare(state.airport);
    refresh(true);
    state.timer = setInterval(() => {
        if (!document.hidden) refresh();
    }, POLL_MS);
}

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
}
