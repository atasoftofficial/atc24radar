// =====================================================================
// ATASOFT ATC24 Radar - robot voice airline callsign test
// ---------------------------------------------------------------------
// DAL1234 must be spoken as "Delta one two three four", not D-A-L. A known
// airline uses its radio name (BAW -> Speedbird, KAL -> Korean Air). An
// unregistered three-letter ICAO designator in a callsign must fall back to
// the NATO alphabet. Runway/QNH/heading/cloud tokens must not be mistaken for
// callsigns. Pure module, no browser.
// =====================================================================

import assert from 'node:assert/strict';
import fs from 'node:fs';
import CallsignMap from '../src/data/CallsignMap.js';
import {
    AIRLINE_TELEPHONY,
    expandAirlineCallsigns,
    isRegisteredAirlineCode,
    spokenAirlineCode,
} from '../src/airlineSpeech.js';

let checks = 0;
function eq(actual, expected, message) {
    checks += 1;
    try {
        assert.equal(actual, expected);
        console.log(`  ok   ${message}`);
    } catch (error) {
        console.log(`  FAIL ${message}`);
        console.log(`       expected: ${JSON.stringify(expected)}`);
        console.log(`       actual:   ${JSON.stringify(actual)}`);
        process.exitCode = 1;
    }
}

eq(expandAirlineCallsigns('DAL1234'), 'Delta one two three four',
    'DAL1234 is read as Delta plus individual digits');
eq(expandAirlineCallsigns('AAL1781'), 'American one seven eight one',
    'AAL1781 uses the American radio name');
eq(expandAirlineCallsigns('BAW123'), 'Speedbird one two three',
    'BAW123 uses Speedbird, not British Airways');
eq(expandAirlineCallsigns('KAL2103'), 'Korean Air two one zero three',
    'KAL2103 uses Korean Air');
eq(expandAirlineCallsigns('ETD123'), 'Etihad one two three',
    'ETD uses Etihad');
eq(expandAirlineCallsigns('PAL123'), 'Philippine one two three',
    'PAL uses Philippine');
eq(expandAirlineCallsigns('ABY123'), 'Air Arabia one two three',
    'ABY uses Air Arabia');
eq(expandAirlineCallsigns('PGT123'), 'SunTurk one two three',
    'PGT uses SunTurk');
eq(expandAirlineCallsigns('TKJ123'), 'Anatolia one two three',
    'TKJ uses Anatolia');
eq(expandAirlineCallsigns('ASA123'), 'Alaska one two three',
    'ASA uses Alaska');
eq(expandAirlineCallsigns('DAL-39W'), 'Delta three nine Whiskey',
    'a hyphenated callsign and letter suffix are read correctly');
eq(expandAirlineCallsigns('EXEC1F'), 'Echo X-ray Echo Charlie one Foxtrot',
    'a four-letter operator code with a flight number is read in NATO letters');
eq(expandAirlineCallsigns('DAL 123'), 'Delta one two three',
    'a spaced callsign is read correctly');
eq(expandAirlineCallsigns('KLM123'), 'K L M one two three',
    'KLM is read as its three radio letters');
eq(expandAirlineCallsigns('GPG123'), 'Golf Papa Golf one two three',
    'a word-based airline callsign is preserved');

eq(expandAirlineCallsigns('ZZZ123'), 'Zulu Zulu Zulu one two three',
    'an unregistered ICAO falls back to NATO letters');
eq(expandAirlineCallsigns('ABC 456'), 'Alpha Bravo Charlie four five six',
    'the NATO fallback also works with a space');
eq(expandAirlineCallsigns('DAL1234 ZZZ9'), 'Delta one two three four Zulu Zulu Zulu nine',
    'registered and unregistered callsigns can share one sentence');
eq(spokenAirlineCode('DAL'), 'Delta',
    'a bare registered ICAO is expanded');
eq(spokenAirlineCode('ZZZ'), 'Zulu Zulu Zulu',
    'an unknown three-letter ICAO can be spelled in NATO');
eq(expandAirlineCallsigns('DAL'), 'Delta',
    'a bare registered code is expanded in running text');
eq(expandAirlineCallsigns('ZZZ'), 'ZZZ',
    'a bare unknown code is left alone (it may be a fix)');

eq(expandAirlineCallsigns('QNH1013 RWY25 HDG090 BKN010'),
    'QNH1013 RWY25 HDG090 BKN010',
    'QNH, runway, heading and cloud tokens are not treated as callsigns');
eq(expandAirlineCallsigns('IRFD_TWR FL350 B738 A320'),
    'IRFD_TWR FL350 B738 A320',
    'airport/position labels, flight levels and aircraft types are left alone');
eq(expandAirlineCallsigns('N123AB'), 'November one two three Alpha Bravo',
    'a US registration is read as November plus digits and NATO letters');
eq(expandAirlineCallsigns('N642AT'), 'November six four two Alpha Tango',
    'N642AT is not read as N six hundred forty-two A T');
eq(expandAirlineCallsigns('SB-78'), 'Sierra Bravo seven eight',
    'SB-78 is not read as S B dash seventy-eight');
eq(expandAirlineCallsigns('SB-78 at 1 o\'clock'),
    'Sierra Bravo seven eight at 1 o\'clock',
    'a short carrier callsign is expanded inside a sentence');
eq(expandAirlineCallsigns('IL-76 TU-154 AN-24'),
    'IL-76 TU-154 AN-24',
    'aircraft type prefixes are not read as short carrier callsigns');

for (const [carrier, rawCode] of Object.entries(CallsignMap)) {
    const code = String(rawCode || '').toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) continue;
    eq(isRegisteredAirlineCode(code), true,
        `${code} (${carrier}) is in the airline speech registry`);
    assert.ok(AIRLINE_TELEPHONY[code], `${code} has no explicit radio name`);
}

// The Windows voice must apply the same two rules, or the same notification
// is read differently on the scope. Source contract, no audio.
const spokenText = fs.readFileSync(new URL('../desktop/src/spoken_text.h', import.meta.url), 'utf8');
eq(/static const std::regex registration\("\\\\b\[Nn\]/.test(spokenText), true,
    'the Windows voice applies the US-registration rule');
eq(/static const std::regex shortCarrier\("\\\\b\(\[A-Za-z\]\{2\}\)-/.test(spokenText), true,
    'the Windows voice applies the short carrier-callsign rule');
eq(/aircraftTypePrefixes/.test(spokenText), true,
    'the Windows voice excludes aircraft type prefixes');

// Traffic-card units must be words, not abbreviations, in the browser voice.
const voice = fs.readFileSync(new URL('../src/voice.js', import.meta.url), 'utf8');
eq(/\\bHDG\\s\*\(\\d\{1,3\}\)/.test(voice), true,
    'the web voice expands HDG to heading');
eq(/nautical miles/.test(voice), true,
    'the web voice expands NM to nautical miles');
eq(/closest approach/.test(voice), true,
    'the web voice says CPA as closest approach, not Cathay');

// admin.php has its own copy of the carrier list (it writes the logo map).
const admin = fs.readFileSync(new URL('../admin.php', import.meta.url), 'utf8');
for (const code of ['ETD', 'PAL', 'ABY', 'PGT', 'TKJ', 'ASA']) {
    eq(admin.includes(`'${code}'`), true, `${code} is present in admin.php`);
}

console.log('');
if (process.exitCode) {
    console.log(`FAIL - ${checks} assertion(s) ran`);
} else {
    console.log(`PASS - ${checks} assertion(s)`);
}
