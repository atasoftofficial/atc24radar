// ATASOFT v6.1.7: the ATIS -> approach-aid bridge.
//
// WHY: the published report names the runway in use ("DEP RWY 8 ARR RWY 8")
// and sometimes the approach type ("ILS RWY 25L", "VISUAL APPROACHES IN
// USE"). The Approach Selector has to follow that report on its own: when
// "Follow ATIS" is on, the arrival runway's extended centreline and ILS cone
// are selected for the controller. v6.1.6 only looked for ILS/VISUAL words in
// the report, so a field that published nothing but its runways never
// selected anything - the auto selector looked dead.
//
// Pure functions only, no DOM, so tools/verify-approach-auto.mjs can test the
// parsing against real published reports in Node.

export function normalizeRunway(value) {
    const raw = String(value || '').trim().toUpperCase().replace(/^RWY\s*/, '');
    const m = raw.match(/^(0?[1-9]|[12][0-9]|3[0-6])([LCR])?$/);
    if (!m) return '';
    return `${parseInt(m[1], 10)}${m[2] || ''}`;
}

// The report line that carries DEP or ARR, cut off at the other one so
// "DEP RWY 8 ARR RWY 26" cannot report 26 as a departure runway.
function runwaySection(text, kind) {
    const start = kind === 'arr'
        ? /\bARR(?:IVAL|IVALS)?\b/
        : /\bDEP(?:ARTURE|ARTURES)?\b/;
    const other = kind === 'arr'
        ? /\bDEP(?:ARTURE|ARTURES)?\b/
        : /\bARR(?:IVAL|IVALS)?\b/;
    for (const line of String(text || '').split(/\n+/)) {
        const m = start.exec(line);
        if (!m) continue;
        const rest = line.slice(m.index + m[0].length).split(other)[0];
        return rest.replace(/^\s*(?:RWYS?|RUNWAYS?)\b/, '');
    }
    return '';
}

// Reads the runways that directly follow the marker. The walk stops at the
// first token that is neither a runway nor a connector, so the metar part of
// a one-line report ("... ARR RWY 8 139/03 9999 ...") cannot be mistaken for
// another runway.
function runwaysIn(section) {
    const out = [];
    for (const rawToken of section.split(/[\s,/&+]+/)) {
        const token = rawToken.replace(/[^A-Z0-9]/g, '');
        if (!token) continue;
        const runway = normalizeRunway(token);
        if (runway) {
            if (!out.includes(runway)) out.push(runway);
            if (out.length >= 4) break;
            continue;
        }
        if (/^(?:AND|RWY|RWYS|RUNWAY|RUNWAYS)$/.test(token)) continue;
        break;
    }
    return out;
}

/**
 * @param {string} text full ATIS report (content and/or lines)
 * @returns {{arrival: string[], departure: string[]}}
 */
export function parseAtisRunways(text) {
    const raw = String(text || '').toUpperCase();
    return {
        arrival: runwaysIn(runwaySection(raw, 'arr')),
        departure: runwaysIn(runwaySection(raw, 'dep')),
    };
}

/**
 * What the report says about the approach in use. A visual/VFR report wins
 * over nothing else, so the caller can hide the aids; an instrument word
 * shows them. No cue means "keep the current picture".
 *
 * @param {string} text
 * @returns {'instrument'|'visual'|null}
 */
export function atisApproachCue(text) {
    const raw = String(text || '').toUpperCase();
    if (/\b(ILS|LOC|LOCALIZER|RNAV|RNP|INSTRUMENT|IAP)\b/.test(raw)) return 'instrument';
    if (/\b(VISUAL|VFR)\b/.test(raw)) return 'visual';
    return null;
}
