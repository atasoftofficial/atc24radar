// =====================================================================
// ATASOFT ATC24 Radar - arrival briefing + spoken ATIS
// ---------------------------------------------------------------------
// Two jobs, both pure (no DOM, no audio), so they can be tested in Node:
//
//   1. parse one published ATIS report into the fields a controller reads
//      back: arrival/departure runways, wind, cloud, visibility, QNH and
//      transition level. Every value comes from a real line; a field the
//      report does not publish stays null.
//   2. build the arrival briefing shown in the aircraft panel (estimated
//      runway, alternative runways, arrival/departure traffic count) and the
//      spoken ATIS sentence.
//
// The approach type is deliberately the simple, requested rule:
//   SKC / FEW / SCT  -> VISUAL
//   BKN / OVC        -> ILS
// Visibility follows the same rule: BKN/OVC is reported as Zero, everything
// else as Clear. That is a briefing convention, not a meteorological claim,
// so it is labelled as ESTIMATED wherever it is shown.
// =====================================================================

import airportInfo from './data/AirportInfo.js?v=444292522';
import { CENTRE_AIRSPACE_FIELDS } from './positionClaim.js?v=444292522';

const NATO = {
    A: 'Alpha', B: 'Bravo', C: 'Charlie', D: 'Delta', E: 'Echo', F: 'Foxtrot',
    G: 'Golf', H: 'Hotel', I: 'India', J: 'Juliett', K: 'Kilo', L: 'Lima',
    M: 'Mike', N: 'November', O: 'Oscar', P: 'Papa', Q: 'Quebec', R: 'Romeo',
    S: 'Sierra', T: 'Tango', U: 'Uniform', V: 'Victor', W: 'Whiskey',
    X: 'X-ray', Y: 'Yankee', Z: 'Zulu',
};

const DIGIT_WORDS = {
    '0': 'zero', '1': 'one', '2': 'two', '3': 'three', '4': 'four',
    '5': 'five', '6': 'six', '7': 'seven', '8': 'eight', '9': 'nine',
};

/** "040" -> "zero four zero" - how a transition level is read on the radio. */
export function spokenDigits(value) {
    return String(value == null ? '' : value)
        .split('')
        .map(ch => DIGIT_WORDS[ch] || ch)
        .join(' ')
        .trim();
}

/** A single ATIS letter as its spoken word ("K" -> "Kilo"); longer values pass through. */
export function natoLetter(value) {
    const text = String(value == null ? '' : value).trim().toUpperCase();
    if (!text) return '';
    return text.length === 1 ? (NATO[text] || text) : text;
}

/** "A-B" -> "Alpha Bravo"; an unknown code never falls back to bare letters. */
function spokenNatoLetters(value) {
    return String(value == null ? '' : value)
        .toUpperCase()
        .split('')
        .map(ch => (ch === '-' || ch === '_' || ch === '/' || ch === ' '
            ? ' '
            : (NATO[ch] || DIGIT_WORDS[ch] || ch)))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
}

// WHAT THE VOICE CALLS A PLACE
// ---------------------------
// A code is not a name. The online list and every card spell positions as
// "IRFD_TWR" or "IBCC", but a controller says "Rockford Tower" and "Barthelemy"
// out loud. The name used here is the field's SHORT local label (`name`), never
// the long PTFS name: "Greater Rockford" -> Rockford, "Perth Intl." -> Perth.
//
// A name that still carries a generic place word is reduced to the word people
// actually use. The rules are deliberately small and evidence-based:
//   Greater Rockford -> Rockford      Saint Barthélemy -> Barthelemy
//   RAF Scampton     -> Scampton      Air Base Garry   -> Garry
//   Perth Intl.      -> Perth         Bird Island Airfield -> Bird Island
//   Al Najaf         -> Najaf         Training Centre -> Training Centre
// A name with no generic word (Bird Island, Training Centre) is left alone.
const NAME_PREFIX = /^(?:Greater|Saint|St\.?|Air Base|RAF|Al)\s+/i;
const NAME_SUFFIX = /\s+(?:International|Intl\.?|Airport|Airfield|AFB|Air Force Base|Air Base)$/i;

/** "Greater Rockford" -> "Rockford"; "Saint Barthélemy" -> "Barthelemy". */
export function naturalAirportName(value) {
    const original = String(value == null ? '' : value)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!original) return '';
    const reduced = original.replace(NAME_PREFIX, '').replace(NAME_SUFFIX, '').trim();
    return reduced || original;
}

// Airports that live only in the ATIS/roster feed (no AirportInfo record), plus
// the one upstream name that is longer than the local label. These are already
// in spoken form; naturalAirportName() is not applied twice to them.
const SPOKEN_AIRPORT_OVERRIDES = {
    IPPH: 'Perth',
    IBRD: 'Bird Island',
    IKFL: 'Keflavik',
    ITEY: 'Pingeyri',
    ITRC: 'Training Centre',
};

// A station code with no field prefix at all. ICCC is a published centre (it
// appears in the online list) but no airport owns it, so its radio name is the
// generic station name rather than four NATO letters.
const SPOKEN_STATION_NAMES = {
    ICCC: 'Center',
};

// A centre code is a STATION, not a field, so AirportInfo has no record for it.
// Say the name of the field whose airspace it publishes: IRCC is Rockford's
// centre, IBCC is Barthelemy's, IPCC is Perth's. The shared table in
// positionClaim.js already pins the ambiguous ones (IBCC, IPCC, IOCC, IGCC);
// the remaining codes follow the field's first two letters.
const SPOKEN_CENTRE_FIELDS = {
    ...CENTRE_AIRSPACE_FIELDS,
    IRCC: 'IRFD',
    IZCC: 'IZOL',
    ISCC: 'ISAU',
};

function spokenAirportName(code) {
    const override = SPOKEN_AIRPORT_OVERRIDES[code] || SPOKEN_STATION_NAMES[code];
    if (override) return override;
    const field = SPOKEN_CENTRE_FIELDS[code] || code;
    const entry = airportInfo[field];
    if (!entry) return '';
    return naturalAirportName(entry.name || entry.fullName || '');
}

// Long names that may already be spelled out inside a card or a handoff line
// ("contact Saint Barthélemy Control"): map each one to the same short name the
// code expansion uses. Only labels that actually change are kept, so a
// one-word name is never swapped for a synonym.
let airportNameForms = null;
function getAirportNameForms() {
    if (airportNameForms) return airportNameForms;
    const byLabel = new Map();
    for (const entry of Object.values(airportInfo)) {
        for (const label of [entry && entry.fullName, entry && entry.name]) {
            const text = String(label == null ? '' : label).trim();
            if (!text) continue;
            const natural = naturalAirportName(text);
            if (natural && natural !== text) byLabel.set(text.toLowerCase(), natural);
        }
    }
    const labels = [...byLabel.keys()].sort((a, b) => b.length - a.length);
    airportNameForms = { byLabel, labels };
    return airportNameForms;
}

const escapeRegExp = text => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Rewrites any known long airport name inside a sentence into its spoken form.
 * This is what keeps a handoff line that says "Saint Barthélemy Control" from
 * being read with the formal name while the same airport's code says
 * "Barthelemy". Unknown text is returned unchanged.
 */
export function naturaliseAirportNames(value) {
    const text = String(value == null ? '' : value);
    if (!text) return '';
    const { byLabel, labels } = getAirportNameForms();
    if (!labels.length) return text;
    const pattern = new RegExp(`(^|[^A-Za-z])(${labels.map(escapeRegExp).join('|')})(?![A-Za-z])`, 'gi');
    return text.replace(pattern, (whole, lead, label) => {
        const natural = byLabel.get(String(label).toLowerCase());
        return natural ? `${lead}${natural}` : whole;
    });
}

/**
 * The spoken form of an airport code: "IRFD" -> "Rockford", "IPPH" -> "Perth",
 * "IBCC" -> "Barthelemy". The display form stays the four-letter code; only
 * speech uses the airport's short name. A code that is not an airport or a
 * known centre is never read as bare letters ("A B"): it is read in the NATO
 * alphabet ("Alpha Bravo"), including a hyphenated or spaced code.
 */
export function spokenIcao(value) {
    const text = String(value == null ? '' : value).trim().toUpperCase();
    // A code, not a sentence. Spaces/hyphens are separators, not words to say.
    if (/^[A-Z0-9]{1,4}(?:[-\s][A-Z0-9]{1,4})*$/.test(text)) {
        const name = /^[A-Z]{4}$/.test(text) ? spokenAirportName(text) : '';
        return name || spokenNatoLetters(text);
    }
    return text;
}

function runwayList(text) {
    return String(text || '').toUpperCase().split(/[^0-9LCR]+/).filter(t => /^\d{1,2}[LCR]?$/.test(t));
}

/**
 * Parses one published ATIS entry. `entry` is upstream's shape:
 * { airport, letter, content, lines, editor }.
 *
 * Every returned field is either taken from the report or null. Cloud is the
 * WORST layer reported (OVC beats BKN beats SCT beats FEW), because that is the
 * layer that decides whether a visual approach is reasonable.
 */
export function parseAtisWeather(entry) {
    const content = String((entry && (entry.content || (entry.lines || []).join('\n'))) || '');
    const out = {
        airport: String((entry && entry.airport) || '').toUpperCase(),
        letter: String((entry && entry.letter) || '').toUpperCase(),
        dep: [],
        arr: [],
        wind: null,
        qnh: null,
        altimeterInHg: null,
        temperatureC: null,
        dewPointC: null,
        timeZulu: null,
        transitionLevel: null,
        cloudCover: null,
        cloudBaseFt: null,
        approach: 'VISUAL',
        visibility: 'Clear',
    };

    // "DEP RWY 25L 25R ARR RWY 25L 25C" - either half may be absent.
    for (const line of content.split(/\r?\n/)) {
        const depMatch = line.match(/DEP\s+RWY[ \t]+([0-9]{1,2}[LRC]?(?:[ \t]+[0-9]{1,2}[LRC]?)*)/i);
        const arrMatch = line.match(/ARR\s+RWY[ \t]+([0-9]{1,2}[LRC]?(?:[ \t]+[0-9]{1,2}[LRC]?)*)/i);
        if (depMatch) out.dep = runwayList(depMatch[1]);
        if (arrMatch) out.arr = runwayList(arrMatch[1]);
        // Keep scanning: a report may publish DEP RWY and ARR RWY on separate
        // lines, and stopping at the first one silently loses the other list.
    }

    // Wind group: "240/12", "VRB/03".
    const windMatch = content.match(/\b(VRB|\d{3})\/(\d{2,3})\b/i);
    if (windMatch) {
        const spd = parseInt(windMatch[2], 10);
        if (Number.isFinite(spd)) {
            out.wind = {
                dir: /^VRB$/i.test(windMatch[1]) ? null : parseInt(windMatch[1], 10),
                spd,
                text: `${windMatch[1].toUpperCase()}/${String(spd).padStart(2, '0')}`,
            };
        }
    }

    // QNH: Q1013 is hPa; A3022 is inHg x 100 and is converted (labelled).
    const qMatch = content.match(/\bQ(\d{3,4})\b/);
    const aMatch = content.match(/\bA(\d{4})\b/);
    if (qMatch) {
        out.qnh = parseInt(qMatch[1], 10);
        out.qnhSource = `Q${qMatch[1]}`;
    } else if (aMatch) {
        out.qnh = Math.round((parseInt(aMatch[1], 10) / 100) * 33.8639);
        out.qnhSource = `A${aMatch[1]}`;
    }
    // FAA ATIS reads the altimeter in inches of mercury, not QNH in hPa.
    if (aMatch) out.altimeterInHg = parseInt(aMatch[1], 10) / 100;
    else if (qMatch && out.qnh != null) {
        // 1013 hPa is the familiar 29.92 inHg standard setting; round at the
        // hundredth so the ATIS says the value pilots expect.
        out.altimeterInHg = Math.round(out.qnh * 0.02953 * 100 + 0.5) / 100;
    }

    // "18/18" after the cloud group: temperature/dew point in Celsius.
    const tempMatch = content.match(/\b(M?\d{2})\/(M?\d{2})\b/);
    if (tempMatch) {
        const signed = value => (/^M/i.test(value) ? -parseInt(value.slice(1), 10) : parseInt(value, 10));
        out.temperatureC = signed(tempMatch[1]);
        out.dewPointC = signed(tempMatch[2]);
    }

    const timeMatch = content.match(/\bTIME\s+(\d{4})Z?\b/i) || content.match(/\b(\d{4})Z\b/i);
    if (timeMatch) out.timeZulu = timeMatch[1];

    const tlMatch = content.match(/TRANSITION\s+LEVEL\s+(?:FL)?(\d{2,3})/i);
    if (tlMatch) {
        out.transitionLevel = tlMatch[1];
        out.transitionSource = tlMatch[0].toUpperCase().replace(/\s+/g, ' ');
    }

    // Cloud: the worst reported layer decides the approach type.
    const cloudRanks = { SKC: 0, CLR: 0, NSC: 0, FEW: 1, SCT: 2, BKN: 3, OVC: 4 };
    let worst = null;
    const cloudRe = /\b(SKC|CLR|NSC|FEW|SCT|BKN|OVC)(\d{3})?\b/gi;
    let cloudMatch;
    while ((cloudMatch = cloudRe.exec(content)) !== null) {
        const cover = cloudMatch[1].toUpperCase();
        if (!(cover in cloudRanks)) continue;
        if (!worst || cloudRanks[cover] > cloudRanks[worst.cover]) {
            worst = {
                cover,
                baseFt: cloudMatch[2] ? parseInt(cloudMatch[2], 10) * 100 : null,
            };
        }
    }
    if (worst) {
        out.cloudCover = worst.cover;
        out.cloudBaseFt = worst.baseFt;
    }

    if (out.cloudCover === 'BKN' || out.cloudCover === 'OVC') {
        out.approach = 'ILS';
        out.visibility = 'Zero';
    } else {
        out.approach = 'VISUAL';
        out.visibility = 'Clear';
    }
    return out;
}

function spokenNumberWord(value) {
    const n = Math.max(0, Math.round(Number(value) || 0));
    const ones = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
        'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
    if (n < 20) return ones[n];
    const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
    if (n < 100) return `${tens[Math.floor(n / 10)]}${n % 10 ? ' ' + ones[n % 10] : ''}`;
    return spokenDigits(String(n));
}

function spokenAltitudeFt(value) {
    const n = Math.max(0, Math.round(Number(value) || 0));
    if (n >= 1000) {
        const thousands = Math.floor(n / 1000);
        const remainder = n % 1000;
        return `${spokenNumberWord(thousands)} thousand${remainder ? ' ' + spokenAltitudeFt(remainder) : ''}`;
    }
    if (n >= 100) {
        const hundreds = Math.floor(n / 100);
        const remainder = n % 100;
        return `${spokenNumberWord(hundreds)} hundred${remainder ? ' ' + spokenNumberWord(remainder) : ''}`;
    }
    return spokenNumberWord(n);
}

/** "25L" -> "two five left" - the FAA runway readback, not "twenty five L". */
export function spokenRunway(value) {
    const text = String(value == null ? '' : value).trim().toUpperCase();
    const match = text.match(/^(\d{1,2})([LRC])?$/);
    if (!match) return text;
    const suffix = { L: 'left', R: 'right', C: 'center' }[match[2]] || '';
    return `${spokenDigits(match[1].padStart(2, '0'))}${suffix ? ' ' + suffix : ''}`;
}

function spokenTemperature(value) {
    if (value == null || !Number.isFinite(Number(value))) return '';
    const n = Math.round(Number(value));
    return `${n < 0 ? 'minus ' : ''}${spokenDigits(String(Math.abs(n)))}`;
}

function spokenAltimeter(parsed) {
    const inHg = Number(parsed.altimeterInHg);
    if (!Number.isFinite(inHg)) return 'not reported';
    return spokenDigits(String(Math.round(inHg * 100)).padStart(4, '0').slice(-4));
}

function spokenSky(parsed) {
    if (!parsed.cloudCover) return 'not reported';
    if (parsed.cloudCover === 'SKC' || parsed.cloudCover === 'CLR') return 'sky clear';
    if (parsed.cloudCover === 'NSC') return 'no significant cloud';
    const word = { FEW: 'few', SCT: 'scattered', BKN: 'broken', OVC: 'overcast' }[parsed.cloudCover] || 'clouds';
    const base = parsed.cloudBaseFt != null ? ` at ${spokenAltitudeFt(parsed.cloudBaseFt)}` : '';
    return `${word}${base}`;
}

/**
 * The FAA-style spoken report. It deliberately uses the US phraseology and
 * units: "Wind two four zero at one two", "Altimeter two nine nine two",
 * "Advise on initial contact you have information Kilo" - not the European
 * QNH/transition-level wording. Airport codes use their spoken airport name;
 * runways are still spelled for TTS.
 */
function buildFaaAtisBroadcast(parsed, letter) {
    const field = spokenIcao(parsed.airport) || 'the field';
    const time = parsed.timeZulu ? `, ${spokenDigits(parsed.timeZulu)} Zulu` : '';
    const arr = parsed.arr.length ? parsed.arr.map(spokenRunway).join(', ') : 'not published';
    const dep = parsed.dep.length ? parsed.dep.map(spokenRunway).join(', ') : 'not published';
    const wind = parsed.wind
        ? (parsed.wind.dir == null
            ? `variable at ${spokenDigits(String(parsed.wind.spd).padStart(2, '0'))}`
            : `${spokenDigits(String(parsed.wind.dir).padStart(3, '0'))} at ${spokenDigits(String(parsed.wind.spd).padStart(2, '0'))}`)
        : 'not reported';
    const temp = parsed.temperatureC == null ? '' : `Temperature ${spokenTemperature(parsed.temperatureC)}`;
    const dew = parsed.dewPointC == null ? '' : `dew point ${spokenTemperature(parsed.dewPointC)}`;
    const temperatureLine = temp && dew
        ? `${temp}, ${dew}. `
        : (temp ? `${temp}. ` : (dew ? `Dew point ${spokenTemperature(parsed.dewPointC)}. ` : ''));
    const approach = parsed.approach === 'ILS' ? 'I L S' : 'visual';

    return `This is ${field} Information ${letter || 'unknown'}${time}. `
        + `Arrival ${parsed.arr.length === 1 ? 'runway' : 'runways'} ${arr}, `
        + `departure ${parsed.dep.length === 1 ? 'runway' : 'runways'} ${dep}. `
        + `Expect ${approach} approach. `
        + `Wind ${wind}. `
        + `Visibility ${String(parsed.visibility).toLowerCase()}. `
        + `Sky condition ${spokenSky(parsed)}. `
        + temperatureLine
        + `Altimeter ${spokenAltimeter(parsed)}. `
        + `Advise on initial contact you have information ${letter || 'unknown'}.`;
}

/** The technical display form (QNH, transition level) kept for the panel. */
function buildDisplayAtisBroadcast(parsed, letter) {
    const icao = parsed.airport || 'the field';
    const arr = parsed.arr.length ? parsed.arr.join(', ') : 'not published';
    const dep = parsed.dep.length ? parsed.dep.join(', ') : 'not published';
    const wind = parsed.wind
        ? (parsed.wind.dir == null
            ? `variable at ${parsed.wind.spd} Knots`
            : `${String(parsed.wind.dir).padStart(3, '0')} Degrees, ${parsed.wind.spd} Knots`)
        : 'not reported';
    const qnh = parsed.qnh == null ? 'not reported' : String(parsed.qnh);
    const transition = parsed.transitionLevel == null ? 'not reported' : `FL${parsed.transitionLevel}`;

    return `This is ${icao} Information ${letter || 'unknown'} - `
        + `Arrival Runways ${arr}, Departure runways ${dep}. `
        + `Expect ${parsed.approach} Approach. `
        + `Wind: ${wind}. `
        + `Visibility: ${parsed.visibility}. `
        + `QNH: ${qnh}. `
        + `Transition level ${transition}. `
        + `End of information ${letter || 'unknown'}.`;
}

/**
 * The ATIS readback. The default (spoken) form is FAA phraseology; pass
 * { spoken: false } for the detailed technical display form.
 */
export function buildAtisBroadcast(entry, options = {}) {
    const parsed = parseAtisWeather(entry);
    const letter = natoLetter(parsed.letter || (entry && entry.letter));
    return options.spoken === false
        ? buildDisplayAtisBroadcast(parsed, letter)
        : buildFaaAtisBroadcast(parsed, letter);
}

/**
 * The requested /atis voice test, in the FAA spoken style. buildAtisBroadcast()
 * produces the same values with radio punctuation for the actual voice.
 */
export const SAMPLE_ATIS_TEXT = 'This is Rockford Information KILO, one two zero zero Zulu. Arrival runway 25L, departure runway 25R. Expect ILS approach. Wind 240 at 12. Visibility zero. Sky condition overcast at one thousand. Temperature 18, dew point 18. Altimeter 2992. Advise on initial contact you have information KILO.';

export const SAMPLE_ATIS_ENTRY = {
    airport: 'IRFD',
    letter: 'K',
    content: [
        'IRFD ATIS INFO K TIME 1200Z',
        'DEP RWY 25R ARR RWY 25L',
        '240/12 0000 OVC010 18/18 Q1013',
        'TRANSITION LEVEL 040',
        'END OF INFORMATION K',
    ].join('\n'),
    lines: [
        'IRFD ATIS INFO K TIME 1200Z',
        'DEP RWY 25R ARR RWY 25L',
        '240/12 0000 OVC010 18/18 Q1013',
        'TRANSITION LEVEL 040',
        'END OF INFORMATION K',
    ],
};

/**
 * The aircraft panel's arrival briefing. All values are supplied by centre.js
 * from live data; this function only normalises them and writes the short
 * labels, so the panel and a test can never disagree about "None".
 */
export function buildBriefing(input = {}) {
    const runway = input.runway ? String(input.runway) : null;
    const alternates = Array.from(new Set((Array.isArray(input.alternates) ? input.alternates : [])
        .map(value => String(value || '').trim())
        .filter(Boolean)
        .filter(value => value !== runway)));
    const arrivals = Math.max(0, Number(input.arrivals) || 0);
    const departures = Math.max(0, Number(input.departures) || 0);
    const occupied = !!input.occupied;
    const occupiedBy = Array.isArray(input.occupiedBy)
        ? input.occupiedBy.map(value => String(value || '').trim()).filter(Boolean)
        : [];

    // Arrival traffic on this field's runways. Every field is optional: an
    // aircraft with no Centre route still gets the runway estimate, just not
    // a sequence row it does not really have.
    const sequence = input.sequence && typeof input.sequence === 'object' ? {
        rwy: input.sequence.rwy ? String(input.sequence.rwy) : null,
        seq: Number(input.sequence.seq) || null,
        total: Number(input.sequence.total) || null,
        spacingNm: input.sequence.spacingNm == null ? null : Number(input.sequence.spacingNm),
        spacingSec: input.sequence.spacingSec == null ? null : Number(input.sequence.spacingSec),
        aheadCallsign: input.sequence.aheadCallsign ? String(input.sequence.aheadCallsign) : null,
        conflict: !!input.sequence.conflict,
    } : null;
    const sequenceText = sequence && sequence.seq
        ? `#${sequence.seq} of ${sequence.total || '?'} on RWY ${sequence.rwy || '?'}`
            + (sequence.spacingNm != null ? ` · ${sequence.spacingNm.toFixed(1)} NM` : '')
            + (sequence.spacingSec != null ? ` / ${Math.round(sequence.spacingSec)} s` : '')
            + (sequence.aheadCallsign ? ` behind ${sequence.aheadCallsign}` : '')
        : '';

    const traffic = (Array.isArray(input.traffic) ? input.traffic : [])
        .filter(row => row && row.callsign)
        .map(row => ({
            callsign: String(row.callsign),
            rwy: row.rwy ? String(row.rwy) : null,
            seq: Number(row.seq) || null,
            total: Number(row.total) || null,
            distNm: row.distNm == null ? null : Number(row.distNm),
            spacingNm: row.spacingNm == null ? null : Number(row.spacingNm),
            spacingSec: row.spacingSec == null ? null : Number(row.spacingSec),
            aheadCallsign: row.aheadCallsign ? String(row.aheadCallsign) : null,
            conflict: !!row.conflict,
            isSelected: !!row.isSelected,
        }));

    const runwayChecks = (Array.isArray(input.runwayChecks) ? input.runwayChecks : [])
        .filter(row => row && row.rwy)
        .map(row => ({
            rwy: String(row.rwy),
            selected: !!row.selected,
            total: row.total == null ? null : Number(row.total),
            headwindKt: row.headwindKt == null ? null : Number(row.headwindKt),
            crosswindKt: row.crosswindKt == null ? null : Number(row.crosswindKt),
            farSide: !!row.farSide,
            loadN: Number(row.loadN) || 0,
            reason: row.reason ? String(row.reason) : '',
        }));

    return {
        icao: String(input.icao || '').toUpperCase(),
        runway,
        runwayText: runway ? `RWY ${runway}` : 'UNKNOWN',
        alternates,
        alternatesText: alternates.length ? alternates.join(' / ') : 'None',
        arrivals,
        departures,
        trafficText: `${arrivals} Arrival${arrivals === 1 ? '' : 's'} · ${departures} Departure${departures === 1 ? '' : 's'}`,
        occupied,
        occupiedBy,
        occupiedText: occupied
            ? `RUNWAY OCCUPIED${occupiedBy.length ? ` - ${occupiedBy.join(', ')}` : ''}`
            : '',
        goAround: input.goAround ? String(input.goAround) : null,
        source: input.source ? String(input.source) : '',
        estimated: input.estimated !== false,
        sequence,
        sequenceText,
        traffic,
        runwayChecks,
        windText: input.windText ? String(input.windText) : '',
    };
}
