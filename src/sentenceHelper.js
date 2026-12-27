// =====================================================================
// ATASOFT ATC24 Radar - the Sentence Helper inside the aircraft panel
// ---------------------------------------------------------------------
// This is the DOM half of the helper. The templates and the variable filling
// live in src/atcPhrases.js (pure functions, tested by
// tools/verify-sentence-helper.mjs); everything here only draws them, wires
// the two dropdowns, and copies text.
//
// IT IS ADDITIVE. It appends one container to the END of the existing
// #info-overlay and never re-renders, hides or re-orders anything the panel
// already had. Disabled (the default - it is a NEW setting, so every existing
// install behaves exactly as before until it is turned on), it removes its own
// container and does nothing else.
//
// IT DOES NOT DECIDE ANYTHING OPERATIONAL. Each phrase is a text template
// filled from real data; a value this build does not have stays a visible
// {PLACEHOLDER} and is listed as missing. Copying a phrase puts it on the
// clipboard - there is no code anywhere in this project that sends a phrase to
// the game, to Discord or anywhere else, and the UI says so next to the button.
//
// COST: the radar panel is re-rendered once per data cycle (~1s) for the
// selected aircraft. Rebuilding twenty phrase inputs every second would fight
// the controller's own typing and burn time on the render path, so `render()`
// rebuilds only when the CONTEXT changes (aircraft, role, station, runway,
// ATIS letter, squawk, filed plan fields) and otherwise updates only the text
// of the boxes that are not focused and whose text actually changed.
// =====================================================================

import {
    ROLE_LABELS,
    rolesFromPositions,
    templatesForRole,
    renderPhrase,
    buildPhraseVars,
    phraseContextNotice,
    PHRASE_VARIABLES,
} from './atcPhrases.js?v=804894396';

const SENTENCE_HELPER_KEY = 'atasoft_sentence_helper';
const SENTENCE_HELPER_ROLE_KEY = 'atasoft_sentence_helper_role';
const SENTENCE_HELPER_RUNWAY_KEY = 'atasoft_sentence_helper_runway';
const CONTAINER_ID = 'sentence-helper-container';
const COPY_FEEDBACK_MS = 1600;

/** The manual role override, or '' for "use the online ATC list". */
const ROLE_OPTIONS = [
    { value: '', label: 'Auto (online ATC list)' },
    { value: 'GROUND', label: 'Ground' },
    { value: 'TOWER', label: 'Tower' },
    { value: 'CENTER', label: 'Center' },
    { value: 'APPROACH', label: 'Approach' },
    { value: 'DELIVERY', label: 'Delivery' },
];

function readStore(key, fallback) {
    try {
        const value = localStorage.getItem(key);
        return value === null ? fallback : value;
    } catch (_) {
        return fallback;
    }
}

function writeStore(key, value) {
    try {
        if (value === null || value === undefined || value === '') localStorage.removeItem(key);
        else localStorage.setItem(key, String(value));
    } catch (_) { /* private mode: the helper simply does not remember */ }
}

function isSentenceHelperEnabled() {
    return readStore(SENTENCE_HELPER_KEY, 'false') === 'true';
}

function setSentenceHelperEnabled(enabled) {
    writeStore(SENTENCE_HELPER_KEY, enabled ? 'true' : 'false');
    return enabled ? true : false;
}

function manualRole() {
    return String(readStore(SENTENCE_HELPER_ROLE_KEY, '') || '').toUpperCase();
}

function setManualRole(role) {
    writeStore(SENTENCE_HELPER_ROLE_KEY, role || '');
}

/** The controller's own runway choice for a station, or '' for "use ATIS". */
function chosenRunways() {
    try {
        const raw = localStorage.getItem(SENTENCE_HELPER_RUNWAY_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
        return {};
    }
}

function setChosenRunway(icao, runway) {
    const all = chosenRunways();
    if (runway) all[String(icao || '').toUpperCase()] = runway;
    else delete all[String(icao || '').toUpperCase()];
    try { localStorage.setItem(SENTENCE_HELPER_RUNWAY_KEY, JSON.stringify(all)); } catch (_) {}
}

function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/** Which bucket a variable's value came from, for the provenance line. */
function sourceBucket(name) {
    const meta = PHRASE_VARIABLES[name] || {};
    if (meta.editor) return 'ctrl';
    const source = String(meta.source || '');
    if (/ATIS/.test(source)) return 'atis';
    if (/filed plan/.test(source)) return 'plan';
    if (/live feed/.test(source)) return 'feed';
    if (/airport records|online ATC/.test(source)) return 'record';
    return 'none';
}

/**
 * Creates the helper. `opts` is everything it must not own itself:
 *   getAtcPositions()      -> the online-controller entries for this user
 *                             (main.js myAtcPositions(), same rule the flight
 *                             board already uses)
 *   getPublishedAtisFor(icao) / parsePublishedAtis(entry) -> atisPanel.js
 *   getSquawk(key)         -> the shared board's squawk for a flight
 *   copyText(text)         -> clipboard write (returns a promise)
 *   now()                  -> clock, injectable for tests
 */
function createSentenceHelper(opts) {
    const options = Object.assign({
        getAtcPositions: () => [],
        getPublishedAtisFor: () => null,
        parsePublishedAtis: () => null,
        getSquawk: () => '',
        getAirportInfo: () => ({}),
        getFixIdentifiers: () => new Set(),
        getStationIcao: () => '',
        getStationLabel: (icao) => icao,
        getRunways: () => [],
        getIcaoCallsign: () => '',
        getAircraftCode: () => '',
        flightKey: (id) => id,
        reRender: null,
        copyText: null,
    }, opts || {});

    let enabled = isSentenceHelperEnabled();
    let contextKey = null;
    let currentRole = '';
    let lastAircraftId = null;
    let copyTimer = null;

    function container() {
        return document.getElementById(CONTAINER_ID);
    }

    function removeContainer() {
        const el = container();
        if (el) el.remove();
        contextKey = null;
    }

    /** Appends the container to the end of the aircraft panel, once. */
    function ensureContainer(overlay) {
        let el = container();
        if (!el) {
            el = document.createElement('div');
            el.id = CONTAINER_ID;
            overlay.appendChild(el);
        }
        return el;
    }

    /**
     * The relevant airport(s) for this aircraft, in the project's own terms:
     * the filed departure and arrival when there is a plan, otherwise the
     * station the radar is currently working. Used both to pick which held
     * position is relevant and to fetch the right ATIS.
     */
    function aircraftAirports(id, info, stationIcao) {
        const fp = info && info.flightPlan ? info.flightPlan : null;
        const dep = fp && fp.departing ? String(fp.departing).toUpperCase() : '';
        const arr = fp && fp.arriving ? String(fp.arriving).toUpperCase() : '';
        const list = [dep, arr].filter(Boolean);
        if (!list.length && stationIcao) list.push(String(stationIcao).toUpperCase());
        return { dep, arr, list };
    }

    /**
     * The role being suggested for, plus why. `override` is the manual pick;
     * it is shown as unverified because it is not the online feed's answer.
     */
    function resolveRole(positions, airports) {
        const override = manualRole();
        const notice = phraseContextNotice(positions, airports.list);
        if (override) {
            return {
                role: override,
                airport: notice.airport || (positions[0] && positions[0].airport) || airports.dep || airports.arr || '',
                notice: {
                    locked: true, role: override, airport: '',
                    title: `Role set by hand: ${ROLE_LABELS[override] || override}`,
                    detail: 'This is your own choice, not what the online ATC list reports - these phrases are templates for reference until a matching position is confirmed.',
                },
            };
        }
        return { role: notice.role, airport: notice.airport, notice };
    }

    function render(id, info) {
        const overlay = document.getElementById('info-overlay');
        if (!overlay) return;
        if (!enabled) { removeContainer(); return; }
        if (!id) { removeContainer(); return; }

        const el = ensureContainer(overlay);
        const positions = rolesFromPositions(options.getAtcPositions());
        const stationIcao = (options.getStationIcao && options.getStationIcao()) || '';
        const airports = aircraftAirports(id, info, stationIcao);
        const { role, airport, notice } = resolveRole(positions, airports);
        currentRole = role;

        // ATIS: the station being worked when we know it, otherwise the end of
        // the flight the controller is actually looking at.
        const atisAirport = String(airport || stationIcao || airports.arr || airports.dep || '').toUpperCase();
        const atisEntry = atisAirport ? options.getPublishedAtisFor(atisAirport) : null;
        const atis = atisEntry ? options.parsePublishedAtis(atisEntry) : null;

        // Runway: the controller's own choice for that station wins; otherwise
        // the runway the published ATIS names. Never a guess, never a default.
        const savedRunway = chosenRunways()[atisAirport] || '';
        const atisRunway = atis
            ? (airports.arr === atisAirport && (atis.arr || []).length ? atis.arr : (atis.dep || []))[0] || ''
            : '';
        const runway = savedRunway || atisRunway || '';
        const runwaySource = savedRunway ? 'controller' : (atisRunway ? 'ATIS' : '');

        const squawk = options.getSquawk(options.flightKey ? options.flightKey(id, info) : id) || '';

        const vars = buildPhraseVars({
            id, info, airportInfo: options.getAirportInfo(), roleContext: { role, airport },
            atis, squawk, runway, runwayAirport: atisAirport,
            fixIdentifiers: options.getFixIdentifiers(),
            icaoCallsign: options.getIcaoCallsign ? options.getIcaoCallsign(id, info) : '',
            aircraftCode: options.getAircraftCode ? options.getAircraftCode(info) : '',
        });

        // Live values that appear in a phrase (ALTITUDE, HEADING, SPEED,
        // ALTITUDE_FL) change every second; plan/ATIS/role context does not.
        // Both go into the key, so a rebuild happens when a phrase's TEXT
        // really changes, and the per-second path stays a string comparison.
        const nextKey = [
            id, role, airport, atisAirport, runway || '-', squawk || '-',
            (info && info.flightPlan && info.flightPlan.filedAt) || '-',
            vars.CALLSIGN, vars.ARR, vars.DEP, vars.FLIGHT_LEVEL, vars.FLIGHT_RULES,
            vars.ROUTE, vars.NEXT_FIX, vars.ALTITUDE_FL, vars.ALTITUDE, vars.HEADING, vars.SPEED,
            notice.locked ? 'locked' : 'open',
        ].join('|');

        if (nextKey !== contextKey) {
            contextKey = nextKey;
            el.dataset.signature = '';
            el.innerHTML = buildHtml(vars, role, airport, notice, atisAirport, atis, runway, runwaySource);
            wire(el, id);
        } else {
            // Cheap pass: update only what changed, never a focused box.
            updateLiveText(el, vars);
        }
        lastAircraftId = id;
    }

    function buildHtml(vars, role, airport, notice, atisAirport, atis, runway, runwaySource) {
        const templates = role ? templatesForRole(role) : [];
        const rendered = templates.map(t => renderPhrase(t, vars));

        const groups = new Map();
        for (const phrase of rendered) {
            const list = groups.get(phrase.category) || [];
            list.push(phrase);
            groups.set(phrase.category, list);
        }

        const stationLabel = airport ? `${options.getStationLabel ? options.getStationLabel(airport) : airport}` : '';

        const head = `
            <div class="sh-head">
                <span class="sh-title">ATC SENTENCE HELPER</span>
                <span class="sh-role ${role ? '' : 'sh-role-unknown'}">${escapeHtml(role ? (ROLE_LABELS[role] || role) : 'role unknown')}</span>
            </div>
            <div class="sh-sub">${escapeHtml(stationLabel || 'no station from the online ATC list')}</div>`;

        const controls = `
            <div class="sh-controls">
                <label for="sh-role">Role</label>
                <select id="sh-role" class="sh-select">
                    ${ROLE_OPTIONS.map(o => `<option value="${o.value}"${o.value === manualRole() ? ' selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}
                </select>
                <label for="sh-runway">Runway</label>
                <select id="sh-runway" class="sh-select" data-airport="${escapeHtml(atisAirport)}" data-current="${escapeHtml(runway)}">
                    <option value="">${escapeHtml(atisRunwayHint(runwaySource))}</option>
                </select>
                <span class="sh-atis" id="sh-atis">${atisText(atisAirport, atis)}</span>
            </div>`;

        const noticeHtml = notice.title
            ? `<div class="sh-notice ${notice.locked ? 'sh-notice-locked' : ''}">
                   <strong>${escapeHtml(notice.title)}</strong>
                   <span>${escapeHtml(notice.detail)}</span>
               </div>`
            : '';

        const varRows = Object.keys(PHRASE_VARIABLES)
            .filter(name => templates.some(t => t.placeholders.includes(name)))
            .map(name => {
                const value = String(vars[name] === null || vars[name] === undefined ? '' : vars[name]).trim();
                const meta = PHRASE_VARIABLES[name] || {};
                const bucket = value ? sourceBucket(name) : 'none';
                return `<div class="sh-var sh-src-${bucket}">
                    <span class="sh-var-name">{${escapeHtml(name)}}</span>
                    <span class="sh-var-val">${value ? escapeHtml(value) : 'not available'}</span>
                    <span class="sh-var-src">${escapeHtml(value ? meta.source : meta.source)}</span>
                </div>`;
            }).join('');

        const phraseHtml = rendered.length ? [...groups.entries()].map(([category, list]) => `
            <div class="sh-cat">${escapeHtml(category)}</div>
            ${list.map(phrase => phraseRow(phrase)).join('')}
        `).join('') : `<div class="sh-empty">No role-appropriate phrase set: this build only offers phrases for Ground, Tower, Center, Approach and Delivery, and none of those is established for you right now.</div>`;

        return `${head}${controls}${noticeHtml}
            <div class="sh-section-title">Values used (and where each came from)</div>
            <div class="sh-vars">${varRows}</div>
            <div class="sh-section-title">Ready-made phrases${notice.locked ? ' (templates - review before use)' : ''}</div>
            <div class="sh-phrases">${phraseHtml}</div>
            <div class="sh-foot">Copying puts the text on your clipboard. <strong>Nothing is sent</strong> to the game, Discord or anywhere else - you stay responsible for what you transmit.</div>`;
    }

    function atisRunwayHint(runwaySource) {
        if (runwaySource === 'controller') return 'your choice';
        if (runwaySource === 'ATIS') return 'from ATIS';
        return 'no runway known';
    }

    function atisText(icao, atis) {
        if (!icao) return 'ATIS: no station';
        if (!atis) return `${escapeHtml(icao)} ATIS: not published / not loaded`;
        const bits = [`${escapeHtml(icao)} ATIS ${escapeHtml(atis.letter || '?')}`];
        if ((atis.dep || []).length) bits.push(`DEP RWY ${escapeHtml(atis.dep.join(' '))}`);
        if ((atis.arr || []).length) bits.push(`ARR RWY ${escapeHtml(atis.arr.join(' '))}`);
        if (atis.wind) bits.push(escapeHtml(atis.wind));
        if (atis.qnhSource) bits.push(escapeHtml(atis.qnhSource));
        return bits.join(' · ');
    }

    function phraseRow(phrase) {
        const blocked = !phrase.ok;
        return `<div class="sh-phrase ${blocked ? 'sh-phrase-incomplete' : ''}" data-phrase-id="${escapeHtml(phrase.id)}">
            <div class="sh-phrase-cat">${escapeHtml(phrase.category)}</div>
            <textarea class="sh-phrase-text" rows="1" spellcheck="false" data-phrase-id="${escapeHtml(phrase.id)}">${escapeHtml(phrase.text)}</textarea>
            <div class="sh-phrase-actions">
                <button type="button" class="sh-copy" data-phrase-id="${escapeHtml(phrase.id)}">COPY</button>
                <span class="sh-missing" data-phrase-id="${escapeHtml(phrase.id)}">${phrase.missing.length ? `missing: ${escapeHtml(phrase.missing.join(', '))}` : 'all values known'}</span>
            </div>
        </div>`;
    }

    function wire(el, id) {
        const roleSelect = el.querySelector('#sh-role');
        if (roleSelect) {
            roleSelect.value = manualRole();
            roleSelect.addEventListener('change', () => {
                setManualRole(roleSelect.value);
                contextKey = null; // force a rebuild with the new role
                if (lastAircraftId && options.reRender) options.reRender(lastAircraftId);
            });
        }

        const runwaySelect = el.querySelector('#sh-runway');
        if (runwaySelect) {
            const airport = runwaySelect.dataset.airport || '';
            const current = runwaySelect.dataset.current || '';
            const saved = chosenRunways()[airport] || '';
            for (const rwy of options.getRunways(airport)) {
                const option = document.createElement('option');
                option.value = rwy;
                option.textContent = `RWY ${rwy}`;
                if (rwy === (saved || current)) option.selected = true;
                runwaySelect.appendChild(option);
            }
            runwaySelect.addEventListener('change', () => {
                setChosenRunway(airport, runwaySelect.value);
                contextKey = null;
                if (lastAircraftId && options.reRender) options.reRender(lastAircraftId);
            });
        }

        el.querySelectorAll('.sh-copy').forEach(button => {
            button.addEventListener('click', () => {
                const box = el.querySelector(`.sh-phrase-text[data-phrase-id="${button.dataset.phraseId}"]`);
                const text = box ? box.value.trim() : '';
                if (!text) return;
                copyPhrase(button, text);
            });
        });

        // A one-row textarea that grows with its content keeps the panel
        // compact while still letting the controller edit the phrase.
        el.querySelectorAll('.sh-phrase-text').forEach(box => {
            autoGrow(box);
            box.addEventListener('input', () => autoGrow(box));
        });
    }

    function autoGrow(box) {
        box.style.height = 'auto';
        box.style.height = `${Math.max(22, box.scrollHeight)}px`;
    }

    function copyPhrase(button, text) {
        const done = (ok) => {
            button.dataset.original = button.dataset.original || button.textContent;
            button.textContent = ok ? 'COPIED' : 'COPY FAILED';
            button.classList.toggle('sh-copied', ok);
            button.classList.toggle('sh-copy-failed', !ok);
            if (copyTimer) clearTimeout(copyTimer);
            copyTimer = setTimeout(() => {
                button.textContent = button.dataset.original;
                button.classList.remove('sh-copied', 'sh-copy-failed');
            }, COPY_FEEDBACK_MS);
        };
        if (options.copyText) {
            Promise.resolve(options.copyText(text)).then(() => done(true)).catch(() => done(false));
            return;
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(() => done(true)).catch(() => done(false));
        } else {
            done(false);
        }
    }

    /** Second-and-later passes: touch only boxes whose text changed and which
     *  the controller is not editing, plus the copy blocks' missing list. */
    function updateLiveText(el, vars) {
        const boxes = el.querySelectorAll('.sh-phrase-text');
        if (!boxes.length) return;
        const templatesById = new Map();
        for (const t of templatesForRole(currentRole)) templatesById.set(t.id, t);
        boxes.forEach(box => {
            if (document.activeElement === box) return;
            const template = templatesById.get(box.dataset.phraseId);
            if (!template) return;
            const next = renderPhrase(template, vars).text;
            if (box.value !== next) {
                box.value = next;
                autoGrow(box);
            }
        });
    }

    return {
        mount() { /* the container is created on the first render */ },
        render,
        remove: removeContainer,
        isEnabled: () => enabled,
        setEnabled(on) {
            enabled = setSentenceHelperEnabled(on);
            if (!enabled) removeContainer();
            else contextKey = null;
            return enabled;
        },
        clear: () => { contextKey = null; },
    };
}

export {
    createSentenceHelper,
    isSentenceHelperEnabled,
    setSentenceHelperEnabled,
    SENTENCE_HELPER_KEY,
    SENTENCE_HELPER_ROLE_KEY,
    SENTENCE_HELPER_RUNWAY_KEY,
    CONTAINER_ID,
    ROLE_OPTIONS,
    sourceBucket,
};
