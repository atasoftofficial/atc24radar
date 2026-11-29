// ATASOFT: what every sound on the scope means, written down where a controller
// can read it.
//
// WHY THIS EXISTS
// ---------------
// The scope makes a handful of different noises - an ATIS change, an aircraft
// entering the sector, one leaving it, a traffic alert, an emergency klaxon, the
// "your position is set up" chime, the aircraft-emergency siren - and a new
// controller has no way to tell them apart beyond "something beeped". The
// pop-up cards explain the moment they appear and then vanish after five
// seconds, so a sound heard while looking away leaves nothing behind.
//
// This module keeps that record: a short, newest-first log of what actually
// sounded, plus a standing legend of the whole set. It is rendered into the
// right-hand side panel (the "Sounds" button), so the answer to "what was that
// noise?" is one click away and does not depend on having caught the card.
//
// RULES (the reason it is a module and not a list in main.js)
// ---------------------------------------------------------
//   - every entry is TEXT ONLY: a callsign or an ATIS letter can only ever be
//     text, so a value from the live feed cannot become markup (textContent,
//     never innerHTML);
//   - the log is bounded (oldest entries fall off) so a busy sector cannot grow
//     it without limit, and it survives the panel being closed and reopened -
//     the store lives for the session, the DOM does not;
//   - the legend is data, and it is checked against the chimes the scope
//     actually defines (tools/verify-sound-log.mjs), so a new tone cannot ship
//     without a sentence that explains it;
//   - a log entry is written only when the sound actually played, so a muted
//     scope (a browser with no Web Audio, or Voice Alerts off) leaves the list
//     empty rather than full of noises nobody heard.

/**
 * Every sound the scope can make, in the order the panel lists them.
 *
 * `sound` describes what it sounds like (so a controller can match the noise he
 * just heard), `meaning` says what it reports. `kind` is the key the app logs
 * with - it matches the chime names in src/scopeAlerts.js (`CHIME_SPECS`) plus
 * the emergency siren's own `siren`.
 */
export const SOUND_LEGEND = [
    {
        kind: 'atis',
        name: 'ATIS change',
        sound: 'two rising notes',
        meaning: 'The ATIS letter of the airport you are working has changed - read the new information.',
    },
    {
        kind: 'enter',
        name: 'Airspace entry',
        sound: 'a rising pair of notes',
        meaning: 'An aircraft has crossed INTO your airspace.',
    },
    {
        kind: 'exit',
        name: 'Airspace exit',
        sound: 'a falling pair of notes',
        meaning: 'An aircraft has crossed OUT of your airspace.',
    },
    {
        kind: 'emergency',
        name: 'Emergency entry',
        sound: 'a fast high/low klaxon',
        meaning: 'An aircraft ALREADY IN AN EMERGENCY has entered your airspace.',
    },
    {
        kind: 'traffic',
        name: 'Traffic alert',
        sound: 'two short identical beeps',
        meaning: 'Two aircraft are close enough to each other to need a look.',
    },
    {
        kind: 'claim',
        name: 'Position set up',
        sound: 'a soft rising three-note chime',
        meaning: 'ATC24 shows you holding a new position, so the radar configured itself for it.',
    },
    {
        kind: 'siren',
        name: 'Emergency declared',
        sound: 'a rising and falling siren',
        meaning: 'An aircraft on the scope has declared an emergency - it carries a red EM tag.',
    },
    {
        kind: 'cone',
        name: 'ILS cone entry',
        sound: 'a short low pair opening upward',
        meaning: 'An aircraft filed to this field has entered the ILS cone of the runway you are working, pointed at it and closing it - look at the final.',
    },
    {
        kind: 'approach',
        name: 'Established on the approach',
        sound: 'two equal mid notes',
        meaning: 'The aircraft is established on the approach line and closing the runway: the Tower handoff is coming.',
    },
    {
        kind: 'handoff',
        name: 'Handoff due',
        sound: 'two long notes, the second falling',
        meaning: 'A frequency change is due - contact Tower, Ground or Centre. The card says which, and gives the frequency.',
    },
    {
        kind: 'landed',
        name: 'Landed',
        sound: 'two low soft notes',
        meaning: 'An arrival reached the runway of the field you are working and is rolling out.',
    },
    {
        kind: 'lost',
        name: 'ATC position ended',
        sound: 'a falling pair ending low',
        meaning: 'ATC24 no longer shows you holding the position you were working - the radar keeps its last setup, but the alerts are no longer yours.',
    },
    {
        kind: 'queue',
        name: 'Your turn in the queue',
        sound: 'three rising notes, then a spoken seat',
        meaning: 'ATC24 handed you the position you were waiting for - the radar chimes and says the seat out loud ("You are now IBCC").',
    },
    {
        kind: 'fpl',
        name: 'Flight plan filed',
        sound: 'two quick taps, then a step up',
        meaning: 'A new flight plan was filed to or out of the airport where you hold CTR, TWR or GND - an arrival is on its way to you, or a departure is leaving you.',
    },
];

/** Fallback wording when a sound is logged without a specific line of its own. */
const GENERIC_TEXT = {
    atis: 'ATIS letter changed for the airport you are working.',
    enter: 'Aircraft entered your airspace.',
    exit: 'Aircraft left your airspace.',
    emergency: 'An aircraft in an emergency entered your airspace.',
    traffic: 'Traffic alert: two aircraft are close together.',
    claim: 'ATC position detected - the radar was set up for it.',
    siren: 'An aircraft declared an emergency.',
    cone: 'An arrival entered the ILS cone.',
    approach: 'An arrival is established on the approach line.',
    handoff: 'An established arrival is inside 6 NM - hand off to Tower.',
    landed: 'An arrival landed on the runway you are working.',
    lost: 'ATC24 no longer shows you holding your position.',
    queue: 'The ATC24 queue reached you - the position is now yours.',
    fpl: 'A new flight plan was filed to or out of the airport you are working.',
};

/** What the legend says this kind means, for a caller that has no detail. */
export function describeSound(kind) {
    const key = String(kind || '');
    if (GENERIC_TEXT[key]) return GENERIC_TEXT[key];
    const entry = SOUND_LEGEND.find(item => item.kind === key);
    return entry ? entry.meaning : 'A sound from the scope.';
}

/** The legend entry for a kind, or null (a tone that has no explanation yet). */
export function legendFor(kind) {
    return SOUND_LEGEND.find(item => item.kind === String(kind || '')) || null;
}

/**
 * The session's log of sounds that actually played.
 *
 * @param {object} [options] { max }
 * @returns {{ log: Function, entries: Function, clear: Function, subscribe: Function, size: Function }}
 */
export function createSoundLog(options = {}) {
    const max = Number.isFinite(options.max) ? Math.max(1, Math.floor(options.max)) : 30;
    /** @type {Array<{ kind: string, text: string, at: number }>} */
    let rows = [];
    const listeners = new Set();

    function notify() {
        for (const listener of listeners) {
            try {
                listener(rows);
            } catch (_) {
                // A panel that throws must not stop the log, or the next sound.
            }
        }
    }

    return {
        /**
         * Record one sound. `text` is what it meant for THIS event ("BAW41H
         * entered ITKO airspace"); without it the legend's own sentence is used,
         * so an entry is never blank.
         */
        log(kind, text, at) {
            const key = String(kind || 'info');
            const row = {
                kind: key,
                text: String(text || describeSound(key)),
                at: Number.isFinite(at) ? at : Date.now(),
            };
            rows = [row, ...rows].slice(0, max);
            notify();
            return row;
        },
        /** Newest first. */
        entries() {
            return rows.slice();
        },
        clear() {
            rows = [];
            notify();
        },
        subscribe(listener) {
            if (typeof listener !== 'function') return () => {};
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        size() {
            return rows.length;
        },
    };
}

/** `14:07:32`, in the controller's own timezone. */
function clockText(at) {
    const d = new Date(at);
    const pad = n => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * Draw the panel into `container`: the standing legend of every sound, then the
 * newest-first log of those that have played this session.
 *
 * The DOM is built with textContent throughout, so nothing from the feed can
 * become markup. Everything is rebuilt from the store, which is what makes the
 * panel safe to close and reopen: the record is not in the DOM.
 *
 * @param {Element} container  element the panel is appended to
 * @param {object} store       a createSoundLog() instance
 * @returns {Function}         call it to stop listening (the panel is going away)
 */
export function renderSoundLogPanel(container, store) {
    if (!container || !store) return () => {};
    const doc = container.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc || typeof doc.createElement !== 'function') return () => {};

    const panel = doc.createElement('div');
    panel.className = 'sound-log';

    const title = doc.createElement('h3');
    title.className = 'sound-log__title';
    title.textContent = 'Sounds on this scope';
    panel.appendChild(title);

    const intro = doc.createElement('p');
    intro.className = 'sound-log__intro';
    intro.textContent = 'Every tone the radar can make, and what it means. The list below is what has actually played this session, newest first.';
    panel.appendChild(intro);

    const legend = doc.createElement('ul');
    legend.className = 'sound-log__legend';
    for (const item of SOUND_LEGEND) {
        const row = doc.createElement('li');
        row.className = `sound-log__legend-row sound-log__legend-row--${item.kind}`;

        const name = doc.createElement('div');
        name.className = 'sound-log__legend-name';
        name.textContent = item.name;
        row.appendChild(name);

        const sound = doc.createElement('div');
        sound.className = 'sound-log__legend-sound';
        sound.textContent = item.sound;
        row.appendChild(sound);

        const meaning = doc.createElement('div');
        meaning.className = 'sound-log__legend-meaning';
        meaning.textContent = item.meaning;
        row.appendChild(meaning);

        legend.appendChild(row);
    }
    panel.appendChild(legend);

    const recentTitle = doc.createElement('h4');
    recentTitle.className = 'sound-log__subtitle';
    recentTitle.textContent = 'Heard this session';
    panel.appendChild(recentTitle);

    const list = doc.createElement('ol');
    list.className = 'sound-log__list';
    panel.appendChild(list);

    const empty = doc.createElement('p');
    empty.className = 'sound-log__empty';
    empty.textContent = 'Nothing yet. Keep this panel open and the next tone will be written down here as it plays.';
    panel.appendChild(empty);

    const clearButton = doc.createElement('button');
    clearButton.type = 'button';
    clearButton.className = 'menu-button sound-log__clear';
    clearButton.textContent = 'Clear';
    clearButton.addEventListener('click', () => store.clear());
    panel.appendChild(clearButton);

    function paint(rows) {
        list.textContent = '';
        empty.style.display = rows.length ? 'none' : '';
        for (const row of rows) {
            const item = doc.createElement('li');
            item.className = `sound-log__row sound-log__row--${row.kind}`;

            const time = doc.createElement('span');
            time.className = 'sound-log__time';
            time.textContent = clockText(row.at);
            item.appendChild(time);

            const name = doc.createElement('span');
            name.className = 'sound-log__name';
            name.textContent = legendFor(row.kind) ? legendFor(row.kind).name : row.kind;
            item.appendChild(name);

            const text = doc.createElement('span');
            text.className = 'sound-log__text';
            text.textContent = row.text;
            item.appendChild(text);

            list.appendChild(item);
        }
    }

    paint(store.entries());
    const unsubscribe = store.subscribe(paint);
    container.appendChild(panel);

    return () => unsubscribe();
}
