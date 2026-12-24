// ATASOFT: Node checks for src/trafficAdvisor.js and src/arrivalBriefing.js.
// Run: node tools/verify-traffic-ai.mjs
import assert from 'node:assert/strict';
import {
    NM_TO_UNITS, conflictBetween, findNearestConflict, planAvoidance, planPath,
    commandLines, clockPosition,
} from '../src/trafficAdvisor.js';
import {
    SAMPLE_ATIS_ENTRY, SAMPLE_ATIS_TEXT, parseAtisWeather, buildAtisBroadcast,
    buildBriefing, spokenDigits, natoLetter, spokenIcao, spokenRunway,
} from '../src/arrivalBriefing.js';
import { expandForSpeech, spokenLabel, notificationKindFor, getNotificationPref, setNotificationPref } from '../src/voice.js';
import airportInfo from '../src/data/AirportInfo.js';

let checks = 0;
function check(name, fn) {
    try {
        fn();
        checks++;
        console.log(`  ok   ${name}`);
    } catch (error) {
        console.error(`  FAIL ${name}\n       ${error.message}`);
        process.exitCode = 1;
    }
}

function ac(x, y, heading, speed, altitude, extra = {}) {
    return {
        position: { x: x * 100, y: y * 100 },
        heading, speed, groundSpeed: speed, altitude,
        ...extra,
    };
}

const NM = NM_TO_UNITS;

check('two aircraft closing head-on are a conflict', () => {
    const a = ac(0, 0, 90, 250, 10000);
    const b = ac(8 * NM, 0, 270, 250, 10000);
    const cpa = conflictBetween(a, b, 120);
    assert.ok(cpa);
    assert.equal(cpa.conflict, true);
    assert.ok(cpa.distanceNM < 3);
    assert.ok(cpa.timeSec > 0 && cpa.timeSec < 120);
});

check('vertical separation removes the conflict', () => {
    const a = ac(0, 0, 90, 250, 10000);
    const b = ac(8 * NM, 0, 270, 250, 12000);
    const cpa = conflictBetween(a, b, 120);
    assert.equal(cpa.conflict, false);
});

check('clock position follows the radar convention', () => {
    const a = ac(0, 0, 0, 250, 10000);
    assert.equal(clockPosition(a, ac(0, -5 * NM, 180, 250, 10000)), 12);
    assert.equal(clockPosition(a, ac(5 * NM, 0, 270, 250, 10000)), 3);
    assert.equal(clockPosition(a, ac(-5 * NM, 0, 90, 250, 10000)), 9);
});

check('findNearestConflict returns the urgent pair', () => {
    const data = {
        AAL1: ac(0, 0, 90, 250, 10000),
        DAL2: ac(8 * NM, 0, 270, 250, 10000),
        UAL3: ac(0, 30 * NM, 0, 250, 10000),
    };
    const found = findNearestConflict('AAL1', data, { horizonSec: 120, maxNM: 30 });
    assert.ok(found);
    assert.equal(found.otherId, 'DAL2');
});

check('advisor names both aircraft and gives at least one command', () => {
    const data = {
        AAL1: ac(0, 0, 90, 250, 10000),
        DAL2: ac(8 * NM, 0, 270, 250, 10000),
    };
    const advice = planAvoidance('AAL1', data, { horizonSec: 120, maxNM: 30 });
    assert.ok(advice, 'expected an instruction');
    assert.ok(advice.commands.length >= 1);
    assert.ok(advice.text.includes('AAL1'));
    assert.ok(advice.text.includes('DAL2'));
    assert.ok(['HDG', 'ALT', 'IMMEDIATE'].includes(advice.kind));
    const lines = commandLines(advice);
    assert.equal(lines.length, advice.commands.length);
});

check('advisor reads the filed callsign, not the in-game feed key', () => {
    const data = {
        'Oantas-7860': ac(0, 0, 90, 250, 10000, { flightPlan: { callsign: 'QFA7860' } }),
        'Iceberg-7752': ac(2 * NM, 0, 270, 250, 10000, { flightPlan: { callsign: 'ICE7752' } }),
    };
    const advice = planAvoidance('Oantas-7860', data, { horizonSec: 120, maxNM: 30 });
    assert.ok(advice, 'expected an instruction');
    assert.equal(advice.ownCallsign, 'QFA7860');
    assert.equal(advice.otherCallsign, 'ICE7752');
    assert.ok(advice.text.includes('QFA7860'));
    assert.ok(advice.text.includes('ICE7752'));
    assert.ok(!advice.text.includes('Oantas-7860'), `feed key leaked into: ${advice.text}`);
    assert.ok(advice.commands.every(command => command.label), 'a command has no filed callsign label');
    assert.ok(commandLines(advice).every(line => !line.includes('Oantas-7860')), 'a command leaked the feed key');
    assert.equal(advice.commands[0].id, 'Oantas-7860', 'the command must still target the feed aircraft');
});

check('an immediate conflict never produces a silent warning', () => {
    // 2 NM apart and closing at 500 kt: there is no time for a clean paired
    // turn, so the advisor must say IMMEDIATE and still name a heading to give.
    const data = {
        AAL1: ac(0, 0, 90, 250, 10000),
        DAL2: ac(2 * NM, 0, 270, 250, 10000),
    };
    const advice = planAvoidance('AAL1', data, { horizonSec: 120, maxNM: 30 });
    assert.ok(advice);
    assert.equal(advice.kind, 'IMMEDIATE', `expected IMMEDIATE, got ${advice.kind}: ${advice.text}`);
    assert.ok(advice.commands.some(command => command.kind === 'HDG'));
    assert.ok(advice.text.includes('IMMEDIATE'));
});

check('path planner bends away from the traffic', () => {
    const data = {
        AAL1: ac(0, 0, 90, 250, 10000),
        DAL2: ac(30 * NM, 0, 270, 250, 10000),
    };
    const planned = planPath({
        start: { x: 0, y: 0 },
        end: { x: 60 * NM, y: 0 },
        aircraftData: data,
        ownId: 'AAL1',
        speedKt: 250,
        horizonSec: 900,
    });
    assert.equal(planned.conflictSamples, 0);
    assert.ok(planned.points.length > 0, 'a dogleg should be returned');
    assert.notEqual(planned.offsetNM, 0);
});

check('path planner keeps the direct track when the sky is clear', () => {
    const data = {
        AAL1: ac(0, 0, 90, 250, 10000),
        DAL2: ac(30 * NM, 30 * NM, 270, 250, 10000),
    };
    const planned = planPath({
        start: { x: 0, y: 0 },
        end: { x: 60 * NM, y: 0 },
        aircraftData: data,
        ownId: 'AAL1',
        speedKt: 250,
        horizonSec: 900,
        offsetsNM: [3, 6],
    });
    assert.equal(planned.conflictSamples, 0);
    assert.equal(planned.points.length, 0);
    assert.ok(planned.lengthNM > 59 && planned.lengthNM < 61);
});

check('ATIS letters are spoken as NATO words', () => {
    assert.equal(natoLetter('K'), 'Kilo');
    assert.equal(natoLetter('Y'), 'Yankee');
    assert.equal(natoLetter('KILO'), 'KILO');
});

check('airport codes are spoken as names; unknown codes use NATO', () => {
    assert.equal(spokenIcao('IRFD'), 'Rockford');
    assert.equal(spokenIcao('IPPH'), 'Perth');
    assert.equal(spokenIcao('IBTH'), 'Barthelemy');
    assert.equal(spokenIcao('IBCC'), 'Barthelemy');
    assert.equal(spokenIcao('IRCC'), 'Rockford');
    assert.equal(spokenIcao('IPCC'), 'Perth');
    assert.equal(spokenIcao('ISCM'), 'Scampton');
    assert.equal(spokenIcao('IJAF'), 'Najaf');
    assert.equal(spokenIcao('ICCC'), 'Center');
    assert.equal(spokenLabel('ICCC_CTR'), 'Center');
    // Every airport the build can show or hear - not just Rockford and Perth.
    // The last four are live ATIS/roster fields with no AirportInfo record.
    const allAirportCodes = [
        ...Object.keys(airportInfo),
        'IBRD', 'IKFL', 'ITEY', 'ITRC',
    ];
    for (const code of allAirportCodes) {
        assert.notEqual(spokenIcao(code), code.split('').join(' '),
            `${code} is still read letter by letter`);
    }
    assert.equal(spokenIcao('IBRD'), 'Bird Island');
    assert.equal(spokenIcao('IKFL'), 'Keflavik');
    assert.equal(spokenIcao('ITEY'), 'Pingeyri');
    assert.equal(spokenIcao('ITRC'), 'Training Centre');
    assert.equal(expandForSpeech('ITRC Tower is online'), 'Training Centre Tower is online');
    assert.equal(spokenIcao('A-B'), 'Alpha Bravo');
    assert.equal(spokenLabel('IBCC'), 'Barthelemy');
    assert.equal(spokenLabel('A-B'), 'Alpha Bravo');
    assert.equal(spokenLabel('IRFD_TWR'), 'Rockford Tower');
    assert.equal(spokenLabel('IPPH_TWR'), 'Perth Tower');
    assert.equal(spokenLabel('IBCC_CTR'), 'Barthelemy Center');
    assert.equal(spokenLabel('IBTH_TWR'), 'Barthelemy Tower');
    assert.equal(expandForSpeech('IRFD Tower is online'), 'Rockford Tower is online');
    assert.equal(expandForSpeech('IPPH Tower is online'), 'Perth Tower is online');
    assert.equal(expandForSpeech('IRFD entered IRFD airspace'), 'Rockford entered Rockford airspace');
    assert.equal(expandForSpeech('IBCC Tower is online'), 'Barthelemy Tower is online');
    assert.equal(expandForSpeech('EXEC1F'), 'Echo X-ray Echo Charlie one Foxtrot');
    assert.equal(
        expandForSpeech('Airspace exit IRFD. EXEC1F contact Saint Barthélemy Control 128.600'),
        'Airspace exit Rockford. Echo X-ray Echo Charlie one Foxtrot contact Barthelemy Control one two eight decimal six zero zero',
    );
    assert.equal(expandForSpeech('contact Tower on 118.100'), 'contact Tower on one one eight decimal one zero zero');
    assert.equal(expandForSpeech('contact Tower on 119.3'), 'contact Tower on one one nine decimal three zero zero');
    assert.equal(expandForSpeech('contact Ground on 121.500'), 'contact Ground on one two one decimal five zero zero');
    assert.equal(spokenRunway('25L'), 'two five left');
    assert.equal(spokenRunway('07'), 'zero seven');
    assert.ok(buildAtisBroadcast(SAMPLE_ATIS_ENTRY).includes('This is Rockford Information Kilo'));
});

check('notification kinds map to their own voice rows', () => {
    assert.equal(notificationKindFor('in'), 'airspace');
    assert.equal(notificationKindFor('out'), 'airspace');
    assert.equal(notificationKindFor('fpl'), 'fpl');
    assert.equal(notificationKindFor('handoff'), 'surface');
    assert.notEqual(notificationKindFor('emergency'), 'emergency');
});

check('notification voice can be disabled and levelled per event', () => {
    assert.equal(getNotificationPref('airspace').volume, 50);
    const changed = setNotificationPref('traffic', { enabled: false, volume: 40 });
    assert.equal(changed.enabled, false);
    assert.equal(changed.volume, 40);
    const restored = setNotificationPref('traffic', { enabled: true, volume: 100 });
    assert.equal(restored.enabled, true);
    assert.equal(restored.volume, 100);
});

check('transition levels are read digit by digit', () => {
    assert.equal(spokenDigits('040'), 'zero four zero');
    assert.equal(spokenDigits('030'), 'zero three zero');
});

check('BKN/OVC gives ILS and Zero visibility', () => {
    const wx = parseAtisWeather(SAMPLE_ATIS_ENTRY);
    assert.equal(wx.approach, 'ILS');
    assert.equal(wx.visibility, 'Zero');
    assert.deepEqual(wx.arr, ['25L']);
    assert.deepEqual(wx.dep, ['25R']);
    assert.equal(wx.qnh, 1013);
    assert.equal(wx.altimeterInHg, 29.92);
    assert.equal(wx.temperatureC, 18);
    assert.equal(wx.dewPointC, 18);
    assert.equal(wx.timeZulu, '1200');
    assert.equal(wx.transitionLevel, '040');
});

check('FEW/SCT stays visual with Clear visibility', () => {
    const wx = parseAtisWeather({
        airport: 'TEST', letter: 'A',
        content: 'TEST ATIS INFO A\nDEP RWY 09 ARR RWY 09\n240/10 9999 FEW020 10/10 Q1013\nTRANSITION LEVEL 040',
    });
    assert.equal(wx.approach, 'VISUAL');
    assert.equal(wx.visibility, 'Clear');
    assert.equal(wx.cloudCover, 'FEW');
});

check('ARR and DEP on separate lines are both parsed', () => {
    const wx = parseAtisWeather({
        airport: 'TEST', letter: 'B',
        content: 'TEST ATIS INFO B\nDEP RWY 09\nARR RWY 27\n240/10 9999 SCT020 10/10 Q1013\nTRANSITION LEVEL 040',
    });
    assert.deepEqual(wx.dep, ['09']);
    assert.deepEqual(wx.arr, ['27']);
});

check('ground traffic is not treated as a separation conflict', () => {
    const data = {
        AAL1: ac(0, 0, 90, 250, 10000),
        DAL2: ac(2 * NM, 0, 270, 0, 0, { isOnGround: true }),
    };
    assert.equal(findNearestConflict('AAL1', data, { horizonSec: 120, maxNM: 30 }), null);
    assert.equal(planAvoidance('AAL1', data, { horizonSec: 120, maxNM: 30 }), null);
});

check('spoken ATIS uses FAA phraseology and units', () => {
    const text = buildAtisBroadcast(SAMPLE_ATIS_ENTRY);
    assert.ok(text.includes('This is Rockford Information Kilo, one two zero zero Zulu'));
    assert.ok(text.includes('Arrival runway two five left'));
    assert.ok(text.includes('departure runway two five right'));
    assert.ok(text.includes('Expect I L S approach'));
    assert.ok(text.includes('Wind two four zero at one two'));
    assert.ok(text.includes('Visibility zero'));
    assert.ok(text.includes('Sky condition overcast at one thousand'));
    assert.ok(text.includes('Temperature one eight, dew point one eight'));
    assert.ok(text.includes('Altimeter two nine nine two'));
    assert.ok(text.includes('Advise on initial contact you have information Kilo'));
});

check('the /atis test sample is the FAA-style report', () => {
    assert.ok(SAMPLE_ATIS_TEXT.includes('Rockford Information KILO'));
    assert.ok(SAMPLE_ATIS_TEXT.includes('Arrival runway 25L'));
    assert.ok(SAMPLE_ATIS_TEXT.includes('Expect ILS approach'));
    assert.ok(SAMPLE_ATIS_TEXT.includes('Altimeter 2992'));
    assert.ok(SAMPLE_ATIS_TEXT.includes('Advise on initial contact'));
});

check('arrival briefing writes None when there is no alternative', () => {
    const briefing = buildBriefing({
        icao: 'IRFD', runway: '25L', alternates: [], arrivals: 2, departures: 4,
    });
    assert.equal(briefing.alternatesText, 'None');
    assert.equal(briefing.trafficText, '2 Arrivals · 4 Departures');
    assert.equal(briefing.runwayText, 'RWY 25L');
});

check('an occupied runway marks the briefing and its alternatives', () => {
    const briefing = buildBriefing({
        icao: 'IRFD', runway: '25L', alternates: ['25R', '25L'], arrivals: 1, departures: 0,
        occupied: true, occupiedBy: ['AAL1'],
    });
    assert.equal(briefing.occupied, true);
    assert.deepEqual(briefing.alternates, ['25R']);
    assert.ok(briefing.occupiedText.includes('AAL1'));
});

if (!process.exitCode) console.log(`\nPASS (${checks} checks)`);
