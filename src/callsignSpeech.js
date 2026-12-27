// ATASOFT 9.1.0 - callsign speech.
//
// A callsign is not a word. The chart/feed can give TAWJY, N56T82 or a filed
// "delta-64h"; speechSynthesis would guess at all three. This module makes the
// reading deterministic:
//
//   TAWJY       -> Tango Alfa Whiskey Juliett Yankee
//   N56T82      -> November Five Six Tango Eight Two
//   delta-64h   -> Delta 64 Hotel   (or Delta 64 Heavy for a heavy airframe)
//   DAL1234     -> Delta one two three four (the airline table still wins)
//
// The functions are pure so tools/verify-callsign-speech.mjs can check them
// without a browser. desktop/src/spoken_text.h mirrors the same rules.

import { expandAirlineCallsigns } from './airlineSpeech.js?v=804894396';

const NATO = {
    A: 'Alfa', B: 'Bravo', C: 'Charlie', D: 'Delta', E: 'Echo',
    F: 'Foxtrot', G: 'Golf', H: 'Hotel', I: 'India', J: 'Juliett',
    K: 'Kilo', L: 'Lima', M: 'Mike', N: 'November', O: 'Oscar',
    P: 'Papa', Q: 'Quebec', R: 'Romeo', S: 'Sierra', T: 'Tango',
    U: 'Uniform', V: 'Victor', W: 'Whiskey', X: 'X-ray', Y: 'Yankee',
    Z: 'Zulu',
};

const DIGIT = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];

// Words that look like a short callsign but are ordinary radio text. They must
// never be spelled out letter by letter.
const NOT_CALLSIGNS = new Set([
    'ATIS', 'WIND', 'INFO', 'TRAFFIC', 'CAUTION', 'WARNING', 'CLEARED',
    'CONTACT', 'TOWER', 'GROUND', 'CENTER', 'APPROACH', 'DELIVERY',
    'EMERGENCY', 'CONFLICT', 'RUNWAY', 'TAXIWAY', 'HOLD', 'SHORT',
]);

// ICAO type prefixes that are heavy. A missing type is NOT evidence of a
// heavy: the caller then uses Hotel, exactly as requested.
const HEAVY_EXACT = new Set([
    'A388', 'A225', 'B748', 'B744', 'B742', 'B741', 'B77W', 'B772', 'B773',
    'B778', 'B779', 'A332', 'A333', 'A339', 'A342', 'A343', 'A345', 'A346',
    'A359', 'A35K', 'B788', 'B789', 'B78X', 'C5M', 'C17', 'MD11', 'DC10',
    'IL76', 'AN124', 'AN225', 'B52', 'B1', 'B2', 'A400',
]);
const HEAVY_PREFIXES = ['A33', 'A34', 'A35', 'A38', 'B74', 'B77', 'B78', 'C5', 'AN12', 'IL76'];

export function isHeavyType(type) {
    const code = String(type || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) return false;
    if (HEAVY_EXACT.has(code)) return true;
    return HEAVY_PREFIXES.some((prefix) => code.startsWith(prefix));
}

function titleWord(value) {
    const lower = String(value || '').toLowerCase();
    return lower ? lower[0].toUpperCase() + lower.slice(1) : '';
}

function numberWord(value) {
    const n = Math.max(0, Math.min(9999, Math.trunc(Number(value) || 0)));
    const ones = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
        'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen',
        'eighteen', 'nineteen'];
    const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
    if (n < 20) return ones[n];
    if (n < 100) return `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ''}`;
    if (n < 1000) {
        return `${ones[Math.floor(n / 100)]} hundred${n % 100 ? ` ${numberWord(n % 100)}` : ''}`;
    }
    return `${numberWord(Math.floor(n / 1000))} thousand${n % 1000 ? ` ${numberWord(n % 1000)}` : ''}`;
}

function natoWord(letter) {
    return NATO[String(letter || '').toUpperCase()] || String(letter || '');
}

/** True when the whole string is one callsign token, not a sentence. */
export function isCallsignLike(value) {
    const text = String(value == null ? '' : value).trim();
    if (!text || /\s/.test(text)) return false;
    const upper = text.toUpperCase();
    if (NOT_CALLSIGNS.has(upper)) return false;
    // TAWJY, QFA, AFR: a short operator code with no flight number is still a
    // callsign when the whole input is one token.
    if (/^[A-Z]{2,8}$/.test(upper)) return true;
    // N56T82: a registration or mixed callsign, digits and letters.
    if (/^[A-Z0-9-]{3,12}$/.test(upper) && /[A-Z]/.test(upper) && /\d/.test(upper)) return true;
    return false;
}

/**
 * Speak one callsign. `heavy` is true only when the airframe is known heavy;
 * otherwise a trailing H is the letter Hotel.
 */
export function spokenCallsign(value, options = {}) {
    const original = String(value == null ? '' : value).trim();
    if (!original) return '';
    const upper = original.toUpperCase().replace(/\s+/g, '');
    const heavy = options.heavy === true;
    const hadHeavyWord = /\bHEAVY\b/.test(original.toUpperCase());

    // A three-letter airline designator with a flight number keeps the
    // airline's radio name and the existing digit-by-digit flight number.
    if (/^[A-Z]{3}\d{1,4}[A-Z]?$/.test(upper) && !options.forceNato) {
        const spoken = expandAirlineCallsigns(upper);
        const suffix = upper.match(/([A-Z])$/);
        if (heavy && !/\bheavy\b/i.test(spoken)) return `${spoken} Heavy`;
        if (suffix && suffix[1] === 'H' && !heavy) return spoken.replace(/\bHotel\b$/, 'Hotel');
        return spoken;
    }

    // delta-64h / DELTA-64H: read the spoken operator name, the number as a
    // number, and the trailing H as Hotel (Heavy only with real weight data).
    const filed = /^([A-Z]{2,6})-?(\d{1,4})([A-Z])?$/.exec(upper);
    if (filed && (/-/.test(original) || /[a-z]/.test(original))) {
        const base = titleWord(original.split('-')[0]);
        const number = numberWord(filed[2]);
        let suffix = '';
        if (filed[3]) suffix = filed[3] === 'H' ? (heavy ? 'Heavy' : 'Hotel') : natoWord(filed[3]);
        else if (heavy) suffix = 'Heavy';
        return [base, number, suffix].filter(Boolean).join(' ');
    }

    // Mixed tokens the airline table knows (EXEC1F -> Echo X-ray Echo Charlie
    // one Foxtrot) keep that reading. TAWJY / N56T82 are untouched by it.
    if (!options.forceNato) {
        const expanded = expandAirlineCallsigns(upper);
        if (expanded && expanded !== upper) {
            return heavy && !/\bheavy\b/i.test(expanded) ? `${expanded} Heavy` : expanded;
        }
    }

    // TAWJY, AFR, QFA: every letter is a NATO word. Lower-case words that are
    // not callsign-shaped fall through to the generic reader below.
    if (/^[A-Z]{2,8}$/.test(upper) && !/[a-z]/.test(original)) {
        return upper.split('').map(natoWord).join(' ');
    }

    // N56T82 and every other mixed token: letters and digits one by one.
    const words = [];
    for (const char of upper) {
        if (/[A-Z]/.test(char)) words.push(natoWord(char));
        else if (/\d/.test(char)) words.push(DIGIT[Number(char)]);
        // A hyphen or underscore is a separator, not a spoken word.
    }
    let spoken = words.join(' ');
    if (heavy && !hadHeavyWord) spoken += ' Heavy';
    return spoken;
}

export { NATO, numberWord as spokenNumber };
