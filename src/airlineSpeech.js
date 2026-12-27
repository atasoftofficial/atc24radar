// =====================================================================
// ATASOFT ATC24 Radar - airline callsigns for the robot voice
// ---------------------------------------------------------------------
// A callsign such as DAL1234 is an ICAO airline designator plus a flight
// number. Speech synthesis does not know that: it reads "DAL" as individual
// letters ("D A L"), or worse, as a word. This module turns the three-letter
// designator into the airline's spoken radio name ("Delta") and the flight
// number into the digit-by-digit readback a controller expects:
//
//   DAL1234  -> "Delta one two three four"
//   BAW123   -> "Speedbird one two three"
//   KAL2103  -> "Korean Air two one zero three"
//   ZZZ123   -> "Zulu Zulu Zulu one two three"   (unregistered ICAO)
//
// The registry is the same airline list the radar already uses:
// src/data/CallsignMap.js maps the in-game carrier to its ICAO designator.
// AIRLINE_TELEPHONY holds the radio name where it is not simply the airline's
// display name (for example BAW is "Speedbird", not "British Airways").
// An ICAO designator that is not in that registry is deliberately NOT guessed:
// the three letters are read in the NATO alphabet.
//
// Aircraft type prefixes that must not be read as a short carrier code:
// IL-76, TU-154 and AN-24 are airframes, not callsigns. The list is a
// heuristic, but it covers every two-letter type prefix in the local fleet.
const AIRCRAFT_TYPE_PREFIXES = new Set([
    'IL', 'TU', 'AN', 'YK', 'SU', 'MD', 'DH', 'AT', 'CR', 'ER',
    'RJ', 'LJ', 'PA', 'CJ', 'BE', 'BN', 'DO', 'DV', 'SF', 'EM',
]);

// Only callsign-shaped tokens are touched. A runway ("RWY25"), a QNH
// ("QNH1013"), a heading ("HDG090"), a cloud layer ("BKN010"), an airport
// ("IRFD_TWR"), a flight level ("FL350") and an aircraft type ("B738") are
// left alone. That is why the non-airline three-letter codes are excluded
// before the registry is consulted.
// =====================================================================

import CallsignMap from './data/CallsignMap.js?v=804894396';
import AirlineMap from './data/AirlineMap.js?v=804894396';

// Radio names that are not just the display name with "Airlines" removed.
// Every ICAO designator currently in CallsignMap.js has an entry here.
const AIRLINE_TELEPHONY = {
    EIN: 'Shamrock',
    ACA: 'Air Canada',
    AAL: 'American',
    BAW: 'Speedbird',
    DAL: 'Delta',
    EZY: 'Easy',
    JBU: 'JetBlue',
    QFA: 'Qantas',
    QTR: 'Qatari',
    SAS: 'Scandinavian',
    NKS: 'Spirit',
    THY: 'Turkish',
    RYS: 'Ryanair',
    AFR: 'Air France',
    CFG: 'Condor',
    LOT: 'Lot',
    DLH: 'Lufthansa',
    UAE: 'Emirates',
    KAL: 'Korean Air',
    EXS: 'Channex',
    RYR: 'Ryanair',
    SWA: 'Southwest',
    TOM: 'T U I',
    KLM: 'K L M',
    BTI: 'Air Baltic',
    SIA: 'Singapore',
    CPA: 'Cathay',
    THA: 'Thai',
    ANZ: 'New Zealand',
    NYT: 'New York',
    SWR: 'Swiss',
    UAL: 'United',
    WAD: 'Waddington',
    BGA: 'British Global',
    BEE: 'Jersey',
    FDX: 'FedEx',
    UPS: 'U P S',
    DHV: 'Worldstar',
    GPG: 'Golf Papa Golf',
    ADB: 'Antonov',
    PAA: 'Clipper',
    IBE: 'Iberia',
    BRO: 'Broadsword',
    PTC: 'Pacific Coastal',
    CEB: 'Cebu Pacific',
    AFL: 'Aeroflot',
    AZU: 'Azul',
    ETD: 'Etihad',
    PAL: 'Philippine',
    ABY: 'Air Arabia',
    PGT: 'SunTurk',
    TKJ: 'Anatolia',
    ASA: 'Alaska',
};

const NATO_WORDS = {
    A: 'Alpha', B: 'Bravo', C: 'Charlie', D: 'Delta', E: 'Echo',
    F: 'Foxtrot', G: 'Golf', H: 'Hotel', I: 'India', J: 'Juliett',
    K: 'Kilo', L: 'Lima', M: 'Mike', N: 'November', O: 'Oscar',
    P: 'Papa', Q: 'Quebec', R: 'Romeo', S: 'Sierra', T: 'Tango',
    U: 'Uniform', V: 'Victor', W: 'Whiskey', X: 'X-ray', Y: 'Yankee',
    Z: 'Zulu',
};

const DIGIT_WORDS = {
    '0': 'zero', '1': 'one', '2': 'two', '3': 'three', '4': 'four',
    '5': 'five', '6': 'six', '7': 'seven', '8': 'eight', '9': 'nine',
};

// Three-letter tokens followed by digits that are NOT airline designators.
// These are the common aviation values that would otherwise look exactly like
// a callsign: "HDG090" and "HDG 090" must stay a heading, not become an
// unregistered airline spelled in NATO letters.
const NON_AIRLINE_CODES = new Set([
    'ADF', 'AGL', 'ALT', 'APP', 'APU', 'ATC', 'BKN', 'CLB', 'CLR',
    'CTR',     'DEL', 'DES', 'DEW', 'DME', 'ENG', 'ETA', 'FAF',
    'FEW', 'FPL', 'FPM', 'GND', 'HDG', 'IAF', 'IAP', 'IAS', 'IFR',
    'ILS', 'LOC', 'MAP', 'MDA', 'MET', 'MSL', 'NDB', 'NSC', 'OAT',
    'OBS', 'OVC', 'PAX', 'QDM', 'QDR', 'QFE', 'QNE', 'QNH', 'QTE',
    'QTF', 'RNP', 'RVR', 'RWY', 'SCT', 'SID', 'SIG', 'SKC', 'SPD',
    'TAF', 'TAS', 'TCH', 'TRL', 'TWR', 'UTC', 'VFR', 'VIS', 'VOR',
    'VRB',
]);

function plainAirlineName(value) {
    return String(value || '')
        .replace(/\b(?:Airlines?|Airways|Air Lines|Aviation|Air Depot)\b/gi, ' ')
        .replace(/\bAir\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

// Build the ICAO -> spoken-name registry from the same CallsignMap the rest of
// the radar uses. The explicit table wins because a radio name is not always
// the display name (Speedbird, Shamrock, Clipper...). A future airline added
// to CallsignMap still gets a sensible name from AirlineMap instead of being
// treated as unregistered.
const SPOKEN_BY_ICAO = new Map();
for (const [carrier, rawCode] of Object.entries(CallsignMap)) {
    const code = String(rawCode || '').toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) continue;
    const explicit = AIRLINE_TELEPHONY[code];
    const fallback = plainAirlineName(AirlineMap[carrier]) || String(carrier || '').trim();
    if (explicit) SPOKEN_BY_ICAO.set(code, explicit);
    else if (!SPOKEN_BY_ICAO.has(code) && fallback) SPOKEN_BY_ICAO.set(code, fallback);
}
for (const [code, name] of Object.entries(AIRLINE_TELEPHONY)) {
    SPOKEN_BY_ICAO.set(code, name);
}

function spokenDigits(value) {
    return String(value == null ? '' : value)
        .split('')
        .map(ch => DIGIT_WORDS[ch] || ch)
        .join(' ')
        .trim();
}

function spokenNato(value) {
    return String(value == null ? '' : value)
        .toUpperCase()
        .split('')
        .map(ch => NATO_WORDS[ch] || ch)
        .join(' ')
        .trim();
}

/** True when this three-letter code is a known airline in the radar registry. */
export function isRegisteredAirlineCode(value) {
    const code = String(value == null ? '' : value).trim().toUpperCase();
    return /^[A-Z]{3}$/.test(code) && SPOKEN_BY_ICAO.has(code);
}

/**
 * The spoken form of an airline ICAO designator. Registered codes use their
 * radio name; an unknown three-letter code falls back to the NATO alphabet.
 * Anything that is not exactly three letters is returned unchanged.
 */
export function spokenAirlineCode(value) {
    const code = String(value == null ? '' : value).trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) return code;
    if (NON_AIRLINE_CODES.has(code)) return code;
    return SPOKEN_BY_ICAO.get(code) || spokenNato(code);
}

/**
 * Expands callsign-shaped tokens anywhere in a sentence:
 *
 *   "DAL1234 traffic"          -> "Delta one two three four traffic"
 *   "DAL-39W contact Tower"    -> "Delta three nine Whiskey contact Tower"
 *   "KAL 2103"                 -> "Korean Air two one zero three"
 *   "ZZZ123"                   -> "X-ray Zulu Zulu one two three"
 *   "EXEC1F"                   -> "Echo X-ray Echo Charlie one Foxtrot"
 *
 * A bare registered code ("DAL") is expanded too. A bare unknown code is not:
 * three letters without a flight number are far more likely to be a fix,
 * navaid or abbreviation than a callsign, so it is left for the surrounding
 * text to speak naturally.
 */
export function expandAirlineCallsigns(text) {
    return String(text == null ? '' : text)
        // A US registration: N642AT is "November six four two Alpha Tango".
        // This must run before the airline rule, which would otherwise leave
        // the N as a bare letter and let the voice read the digits as one
        // number ("six hundred forty-two").
        .replace(/\bN(\d{1,4})([A-Za-z]{1,2})\b/gi,
            (_, digits, suffix) => `November ${spokenDigits(digits)} ${spokenNato(suffix)}`)
        // A short carrier/registration code before a flight number: SB-78 is
        // "Sierra Bravo seven eight", never "S B dash seventy-eight". A
        // two-letter prefix is deliberately the only length here: DAL-123 is
        // still an airline designator and is handled by the rule below.
        .replace(/\b([A-Za-z]{2})-(\d{1,4})([A-Za-z]{0,2})\b/g,
            (whole, letters, digits, suffix) => {
                if (AIRCRAFT_TYPE_PREFIXES.has(letters.toUpperCase())) return whole;
                const tail = suffix ? ` ${spokenNato(suffix)}` : '';
                return `${spokenNato(letters)} ${spokenDigits(digits)}${tail}`;
            })
        .replace(/\b([A-Za-z]{3})([-\s_/]?)(\d{1,4})([A-Za-z]{0,2})\b/g,
            (whole, rawCode, _separator, digits, suffix) => {
                const code = rawCode.toUpperCase();
                if (!SPOKEN_BY_ICAO.has(code) && NON_AIRLINE_CODES.has(code)) return whole;
                const airline = SPOKEN_BY_ICAO.get(code) || spokenNato(code);
                const tail = suffix ? ` ${spokenNato(suffix)}` : '';
                return `${airline} ${spokenDigits(digits)}${tail}`;
            })
        // A callsign can also start with a four-to-six-letter operator code and
        // still not be an airline designator: EXEC1F is read one letter at a
        // time in NATO, never "E X E C one F". This branch is deliberately
        // narrower than the airline one, so QNH1013, RWY25, HDG090, FL350,
        // B738 and A320 remain untouched.
        .replace(/\b([A-Z]{4,6})(\d{1,4})([A-Z]{0,2})\b/g,
            (_, letters, digits, suffix) => {
                const tail = suffix ? ` ${spokenNato(suffix)}` : '';
                return `${spokenNato(letters)} ${spokenDigits(digits)}${tail}`;
            })
        .replace(/\b([A-Z]{3})\b/g, (whole, code) => {
            if (!SPOKEN_BY_ICAO.has(code) && NON_AIRLINE_CODES.has(code)) return whole;
            return SPOKEN_BY_ICAO.get(code) || whole;
        });
}

export { AIRLINE_TELEPHONY, NATO_WORDS, NON_AIRLINE_CODES };
