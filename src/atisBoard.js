// =====================================================================
// ATASOFT ATC24 Radar - ATIS board
// ---------------------------------------------------------------------
// Every published ATIS report, at once, on one page. Three requirements, and
// nothing else here:
//
//   * ALL of them - no airport is picked out, no "worked station" ordering, no
//     filtering the operator cannot see,
//   * searchable by 4-letter airport code while typing,
//   * refreshed once a second in the browser, with no page reload (and no form
//     submit, so the search box is never interrupted by the poll).
//
// The report text is upstream's own, verbatim. The only derived values shown
// are the departure/arrival runway list and the QNH, and they are parsed by
// src/atisPanel.js's parsePublishedAtis() - the SAME parser the radar's ATIS
// window uses - so the board and the generator can never disagree about what an
// ATIS says. Each one is labelled with the field it was read from.
//
// The list comes from the endpoint Centre and the planner already use
// (atis-list.php), asked for a one-second cache: ?max_age=1. No new source, no
// second copy of the data, no per-airport request loop.
// =====================================================================

import { parsePublishedAtis } from './atisPanel.js?v=3';
import { SAMPLE_ATIS_TEXT } from './arrivalBriefing.js?v=8';
import { announceAtisChange, speakAtisSample } from './voice.js?v=12';

const apiBase = (typeof window !== 'undefined' && window.ATASOFT_API_HOST && window.ATASOFT_API_HOST.trim())
    ? `${window.location.protocol}//${window.ATASOFT_API_HOST.trim()}`
    : '';

const LIST_URL = `${apiBase}/atis-list.php?max_age=1`;
// What the page promises: the published list, once a second. The server's own
// cache (atis-list.php?max_age=1) is the same second, so this poll is the
// upstream fetch rate and not a burst of duplicate requests.
const POLL_MS = 1000;
const BACKOFF_MS = 4000;

const $ = id => document.getElementById(id);

let entries = [];
let fetchedAt = 0;
let fetchInFlight = false;
let lastError = null;
let paused = false;
let timer = null;
let query = '';
let listSignature = '';
// Which airport the search box is currently watching, and the letter last seen
// for it. The first sighting only seeds the map; a later change is the event
// the card and the one-second readback are about.
let watchedAirport = '';
const lastWatchedLetters = new Map();
let noticeTimer = null;

function setStatus(state, label) {
    const dot = document.querySelector('#at-status .atasoft-status__dot');
    const text = document.querySelector('#at-status .atasoft-status__label');
    if (dot) dot.dataset.state = state;
    if (text) text.textContent = label;
}

/** Airport codes sort alphabetically and case-insensitively; an entry with no
 *  airport is kept (it is still a published report) and sorted last. */
function sortedEntries() {
    return [...entries].sort((a, b) => {
        const ac = String((a && a.airport) || '').toUpperCase();
        const bc = String((b && b.airport) || '').toUpperCase();
        if (!ac) return 1;
        if (!bc) return -1;
        return ac.localeCompare(bc);
    });
}

/** The reports the search box is asking for. A 4-letter code selects that
 *  airport exactly; a shorter one is a prefix, so the list narrows while the
 *  code is being typed. Case-insensitive, and punctuation/whitespace in the box
 *  is ignored rather than making the match fail. */
function filteredEntries() {
    const want = query;
    if (!want) return sortedEntries();
    return sortedEntries().filter(entry => String((entry && entry.airport) || '').toUpperCase().startsWith(want));
}

function chip(label, value, title) {
    const span = document.createElement('span');
    span.className = 'at-chip';
    span.title = title || '';
    span.innerHTML = `<span class="at-chip-label"></span><span class="at-chip-value"></span>`;
    span.children[0].textContent = label;
    span.children[1].textContent = value;
    return span;
}

function buildItem(entry) {
    const code = String(entry.airport || '?').toUpperCase();
    const parsed = parsePublishedAtis(entry);
    const item = document.createElement('article');
    item.className = 'at-item';
    item.dataset.airport = code;

    const head = document.createElement('div');
    head.className = 'at-item-head';

    const apt = document.createElement('span');
    apt.className = 'at-item-apt';
    apt.textContent = code;
    head.appendChild(apt);

    const letter = document.createElement('span');
    letter.className = 'at-item-letter';
    letter.textContent = entry.letter ? `INFO ${entry.letter}` : 'INFO ?';
    letter.title = 'The information letter this report is published under';
    head.appendChild(letter);

    if (parsed.dep.length) head.appendChild(chip('DEP RWY', parsed.dep.join(' '), 'Read from the published "DEP RWY" line'));
    if (parsed.arr.length) head.appendChild(chip('ARR RWY', parsed.arr.join(' '), 'Read from the published "ARR RWY" line'));
    if (parsed.wind) head.appendChild(chip('WIND', parsed.wind, 'Read from the published wind group'));
    if (parsed.qnhSource) head.appendChild(chip('QNH', parsed.qnhSource, 'Read from the published pressure group'));
    if (parsed.transitionLevel) head.appendChild(chip('TRANS LEVEL', parsed.transitionLevel, 'Read from the published transition level line'));

    const editor = document.createElement('span');
    editor.className = 'at-item-editor';
    editor.textContent = entry.editor ? `by ${entry.editor}` : '';
    head.appendChild(editor);
    item.appendChild(head);

    const text = document.createElement('pre');
    text.className = 'at-item-text';
    // Verbatim, from upstream's own lines - never reformatted here.
    text.textContent = (Array.isArray(entry.lines) && entry.lines.length)
        ? entry.lines.join('\n')
        : String(entry.content || '');
    item.appendChild(text);
    return item;
}

function renderList() {
    const box = $('at-list');
    if (!box) return;
    const list = filteredEntries();
    // Rebuild only when the reports, the filter or the search really changed:
    // this runs every second, and a one-second DOM rebuild is a flicker when
    // the data only changes when a controller re-publishes.
    const signature = JSON.stringify([query, list.map(e => [e.airport, e.letter, e.content, e.editor])]);
    if (signature === listSignature) return;
    listSignature = signature;
    box.textContent = '';

    if (!list.length) {
        const empty = document.createElement('div');
        empty.className = 'at-empty';
        if (lastError && !entries.length) empty.textContent = 'Published ATIS is not reachable right now.';
        else if (query) empty.textContent = `No published ATIS for an airport code starting with ${query}.`;
        else empty.textContent = 'No ATIS published at the moment.';
        box.appendChild(empty);
        return;
    }

    const frag = document.createDocumentFragment();
    for (const entry of list) frag.appendChild(buildItem(entry));
    box.appendChild(frag);
}

function renderCount() {
    const el = $('at-count');
    if (!el) return;
    const shown = filteredEntries().length;
    const age = fetchedAt ? Math.round((Date.now() - fetchedAt) / 1000) : null;
    const parts = [];
    parts.push(query ? `${shown} of ${entries.length} airports` : `${entries.length} airports`);
    if (lastError && entries.length) parts.push('last update failed');
    else if (age !== null) parts.push(`updated ${age}s ago`);
    if (paused) parts.push('paused');
    el.textContent = parts.join(' · ');
}

function render() {
    renderList();
    renderCount();
}

async function refresh() {
    if (fetchInFlight) return;
    fetchInFlight = true;
    let ok = false;
    try {
        const response = await fetch(LIST_URL, { cache: 'no-store' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const list = await response.json();
        // A well-formed list only - an error object must not blank the board.
        if (Array.isArray(list)) {
            entries = list.filter(e => e && typeof e === 'object');
            fetchedAt = Date.now();
            lastError = null;
            ok = true;
            detectAtisChange();
        } else {
            lastError = 'Unexpected ATIS payload';
        }
    } catch (err) {
        lastError = String((err && err.message) || err);
    }
    fetchInFlight = false;
    setStatus(ok ? 'live' : 'reconnecting', ok ? 'LIVE' : 'NO DATA');
    render();
    return ok;
}

function schedule(delay) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(tick, delay);
}

async function tick() {
    if (paused) return;
    // The promise is one fetch per second, so it is kept in every tab state: a
    // page that goes quiet because the browser considers the tab hidden is a
    // page that looks broken when it is brought back (and a controller watching
    // an ATIS letter change in a background tab is exactly the use). Pausing is
    // the deliberate way to stop it.
    const started = Date.now();
    const ok = await refresh();
    if (!ok) { schedule(BACKOFF_MS); return; }
    // One fetch per SECOND, measured from the start of the cycle: waiting a
    // second after the response came back would make the real cadence the
    // round trip plus a second (1.25s on this network), not the second the
    // page says it refreshes at.
    schedule(Math.max(0, POLL_MS - (Date.now() - started)));
}

function setQuery(value) {
    query = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    // A different airport is a different watch: seed its current letter on the
    // next refresh instead of reading a change that happened while unwatched.
    watchedAirport = '';
    const box = $('at-search');
    if (box && box.value !== query) box.value = query;
    render();
}

/** The ATIS-change card for the airport in the search box. */
function showNotice(text, ttlMs = 10000) {
    const notice = $('at-notice');
    if (!notice) return;
    notice.textContent = String(text || '');
    notice.classList.add('show');
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
        notice.classList.remove('show');
        noticeTimer = null;
    }, ttlMs);
}

/**
 * Watches the airport in the search box. The first letter seen only seeds the
 * watch; when it changes, the card appears and the full report is read one
 * second later by voice.js. No search (or a partial code) reads nothing.
 */
function detectAtisChange() {
    if (query.length !== 4) {
        watchedAirport = '';
        return;
    }
    const entry = entries.find(item => String((item && item.airport) || '').toUpperCase() === query);
    if (!entry || !entry.letter) return;
    if (watchedAirport !== query) {
        watchedAirport = query;
        lastWatchedLetters.set(query, entry.letter);
        return;
    }
    const previous = lastWatchedLetters.get(query);
    lastWatchedLetters.set(query, entry.letter);
    if (previous && previous !== entry.letter) {
        showNotice(`${query} ATIS changed ${previous} \u2192 ${entry.letter}. Reading information ${entry.letter}.`);
        announceAtisChange(entry);
    }
}

function setPaused(next) {
    paused = !!next;
    const button = $('at-live');
    if (button) {
        button.classList.toggle('is-on', !paused);
        button.textContent = paused ? 'PAUSED' : 'AUTO 1s';
    }
    render();
    if (!paused) schedule(0);
}

function bind() {
    const search = $('at-search');
    if (search) {
        search.addEventListener('input', () => setQuery(search.value));
        search.addEventListener('keydown', event => {
            // Enter must not submit anything (there is no form, but a stray
            // Enter in a search box that reloads the page would lose the
            // filter and restart the polling).
            if (event.key === 'Enter') event.preventDefault();
        });
        search.focus();
    }
    const clear = $('at-clear');
    if (clear) clear.addEventListener('click', () => { setQuery(''); if (search) search.focus(); });
    const live = $('at-live');
    if (live) live.addEventListener('click', () => setPaused(!paused));
    const refreshButton = $('at-refresh');
    if (refreshButton) refreshButton.addEventListener('click', () => { refresh().then(() => schedule(POLL_MS)); });
    const voiceButton = $('at-voice-test');
    if (voiceButton) voiceButton.addEventListener('click', () => {
        const spoken = speakAtisSample();
        showNotice(spoken ? SAMPLE_ATIS_TEXT : 'Robot voice is not available in this browser.', spoken ? 12000 : 6000);
    });
    // A tab the browser throttled while it was hidden catches up at once
    // instead of waiting out the rest of its delayed timer.
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && !paused) refresh().then(() => schedule(POLL_MS));
    });
}

function init() {
    // A shared replay link is a guest page: the ATIS list is behind sign-in,
    // so polling it every second would only fill the console with 401s.
    if (typeof window !== 'undefined' && window.ATASOFT_SESSION && window.ATASOFT_SESSION.guest) return;
    bind();
    setPaused(false);
    schedule(0);
    // The "updated Ns ago" line keeps counting while the polling is paused, so
    // a paused tab says how old the list it is showing is instead of looking
    // permanently fresh. It is a text write, not a request.
    setInterval(renderCount, 1000);
}

init();
