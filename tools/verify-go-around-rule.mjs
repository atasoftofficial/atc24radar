#!/usr/bin/env node
import { cppSource } from './cpp-source.mjs';
import { radarSourceText } from './radarSource.mjs';
// 9.1.3: the shared go-around rule.
// A go-around needs BOTH a steep descent (VS <= -1200 ft/min) and then a climb
// of at least +500 ft above the lowest altitude after that descent.
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8').replace(/\r/g, '');

const rule = await import(pathToFileURL(join(root, 'src', 'goAroundRule.js')).href);
const approach = await import(pathToFileURL(join(root, 'src', 'approachAlerts.js')).href);

const failures = [];
let checks = 0;
const ok = (condition, message) => {
    checks++;
    if (!condition) failures.push(message);
};

ok(rule.GO_AROUND_MIN_DESCENT_FPM === 1200, 'shared descent floor is not 1200 ft/min');
ok(rule.GO_AROUND_MIN_RISE_FT === 500, 'shared rise is not 500 ft');
ok(approach.GO_AROUND_MIN_DESCENT_FPM === 1200 && approach.GO_AROUND_MIN_RISE_FT === 500,
    'approachAlerts does not re-export the shared constants');
ok(rule.isSteepGoAroundDescent(-1200) && rule.isSteepGoAroundDescent(-2400),
    'VS <= -1200 ft/min is not accepted as steep');
ok(!rule.isSteepGoAroundDescent(-1199) && !rule.isSteepGoAroundDescent(0) &&
   !rule.isSteepGoAroundDescent(1200) && !rule.isSteepGoAroundDescent(undefined),
    'a non-descent passed the steep-descent test');
ok(rule.isGoAroundRise(500) && !rule.isGoAroundRise(499) && !rule.isGoAroundRise(NaN),
    'the +500 ft rise boundary is wrong');
ok(rule.isGoAround(true, 500) && !rule.isGoAround(true, 499) &&
   !rule.isGoAround(false, 500) && !rule.isGoAround(false, 1000),
    'isGoAround does not require both conditions');

// Shared stateful tracker: order matters and a rise before the steep descent
// cannot satisfy the rule.
{
    const state = { steepDescent: false, minAltitude: 0, hasMinAltitude: false };
    ok(!rule.observeGoAround(state, 3000, -700), 'a normal descent set the steep flag');
    ok(!rule.observeGoAround(state, 3600, 300), 'a climb before any steep descent fired the rule');
    const steepOnly = rule.observeGoAround(state, 3800, -1200);
    ok(steepOnly === false && state.steepDescent && state.minAltitude === 3800,
        'a -1200 ft/min sample did not set the steep flag and reset the low reference');
    ok(!rule.observeGoAround(state, 4299, 300), '+499 ft after the steep descent fired the rule');
    ok(rule.observeGoAround(state, 4300, 300), '+500 ft after the steep descent did not fire the rule');
    rule.resetGoAround(state);
    ok(!state.steepDescent && !state.hasMinAltitude, 'resetGoAround did not clear the tracker');
}

// Drive the real watcher: both conditions must occur, in order.
const FEED_NM = 3307.14286;
const line = { tx: 0, ty: 0, dirX: 0, dirY: -1 };
const runway = { key: 'IRFD-25L', icao: 'IRFD', rwy: '25L', inbound: 180, line };
const at = (along, perp = 0) => ({ position: { x: perp * FEED_NM, y: -along * FEED_NM } });
const watcher = approach.createApproachWatcher();
watcher.setActive(true);
const poll = (feed) => watcher.update(feed, [runway]);
poll({});
const base = { heading: 180, speed: 150 };
poll({ A: { ...at(10, 0.1), ...base, altitude: 3000, fpm: -700 } });
const steep = poll({ A: { ...at(9.9, 0.1), ...base, altitude: 2000, fpm: -1300 } });
ok(steep.goAround.length === 0, 'steep descent alone fired a go-around');
const under = poll({ A: { ...at(9.8, 0.1), ...base, altitude: 2499, fpm: 350 } });
ok(under.goAround.length === 0, '+499 ft after a steep descent fired a go-around');
const fired = poll({ A: { ...at(9.7, 0.1), ...base, altitude: 2500, fpm: 350 } });
ok(fired.goAround.length === 1 && fired.goAround[0].riseFt === 500,
    'steep descent then +500 ft rise did not fire a go-around');

const noSteep = approach.createApproachWatcher();
noSteep.setActive(true);
noSteep.update({}, [runway]);
noSteep.update({ B: { ...at(10, 0.1), ...base, altitude: 3000, fpm: -1199 } }, [runway]);
const noSteepRise = noSteep.update({ B: { ...at(9.9, 0.1), ...base, altitude: 3800, fpm: 350 } }, [runway]);
ok(noSteepRise.goAround.length === 0, '+800 ft without a steep descent fired a go-around');

const cppRule = read('desktop/src/goaround_rule.h');
const appCpp = cppSource('app') + '\n' + read('desktop/src/app_internal.h');
const appHeader = read('desktop/src/app.h');
const emergencySource = read('src/emergency.js');
const radarTools = read('src/radarTools.js');
const mainSource = radarSourceText();

ok(/kMinDescentFpm = 1200\.0/.test(cppRule) && /kMinRiseFt = 500\.0/.test(cppRule) &&
   /fpm <= -kMinDescentFpm/.test(cppRule) && /isReversal/.test(cppRule) &&
   /struct Tracker/.test(cppRule) && /bool observe\(double altitude, double fpm\)/.test(cppRule),
    'C++ goaround_rule.h does not mirror the 1200/500 rule and tracker');
ok(appCpp.includes('#include "goaround_rule.h"') &&
   /row\.tracker\.observe\(/.test(appCpp) &&
   /tracker\.confirmed\(/.test(appCpp) &&
   appHeader.includes('goaround::Tracker tracker;') &&
   appCpp.includes('approachRates') &&
   !appCpp.includes('altTrack.find(ac.key)'),
    'C++ approach watcher does not use the shared tracker/independent altitude rate');
ok(!/minAltitude >= 300\.0/.test(appCpp) && !/\+300 ft rise/.test(appCpp),
    'C++ still carries the old +300 ft go-around rule');
ok(/from '\.\/goAroundRule\.js\?v=[0-9]+'/.test(emergencySource) &&
   /observeGoAround\(/.test(emergencySource) && /resetGoAround\(/.test(emergencySource) &&
   !/fpm < -400/.test(emergencySource) && !/fpm > 400/.test(emergencySource) &&
   !/hist\.length - 5/.test(emergencySource.slice(emergencySource.indexOf('goAroundState'), emergencySource.indexOf('// 2. TRAFFIC CONFLICT'))),
    'web emergency go-around watcher does not use the shared rule and real rate window');
ok(mainSource.includes('postGoAround(') && mainSource.includes('events.goAround'),
    'go-around statistics are no longer posted from detected go-around events');
ok(radarTools.includes('export function groupGoAroundEvents') &&
   !/GO_AROUND_MIN_RISE_FT = 300/.test(read('src/approachAlerts.js')),
    'go-around stats/approach rule still carries the old +300 ft rise');

if (failures.length) {
    console.error(`verify-go-around-rule: ${failures.length}/${checks} FAILED`);
    for (const failure of failures) console.error('  - ' + failure);
    process.exit(1);
}
console.log(`verify-go-around-rule: ${checks}/${checks} PASS`);
