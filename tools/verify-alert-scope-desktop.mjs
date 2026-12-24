#!/usr/bin/env node
import { cppSource } from './cpp-source.mjs';
/*
 * verify-alert-scope-desktop.mjs - Windows sound/card airspace contract.
 *
 * Source contract for the native 9.1.5 fix:
 *   - checkLiveNotifications gets ONE airspace predicate from
 *     trafficPointInScope (nearest field first, then the drawn sector);
 *   - speed, dive, emergency and filed-plan loops use it (and filed plans keep
 *     the CTR/TWR/GND-only position rule, never APP);
 *   - surface, approach, watchlist, density-flow and airspace entry/exit use
 *     the same scope;
 *   - a station change flushes the 7-item voice queue by bumping its epoch.
 *
 *   node tools/verify-alert-scope-desktop.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const read = (relative) => readFileSync(join(root, relative), 'utf8').replace(/\r/g, '');

const app = cppSource('app') + '\n' + read('desktop/src/app_internal.h');
const header = read('desktop/src/app.h');
const traffic = read('desktop/src/traffic.cpp');
const trafficHeader = read('desktop/src/traffic.h');
const radar = cppSource('radar');

const failures = [];
let checks = 0;
function ok(condition, message) {
    checks += 1;
    if (!condition) failures.push(message);
}

// Shared filter exposed by TrafficEngine's module.
ok(/bool trafficPointInScope\(double x, double y, const std::vector<TrafficField>& fields,/.test(traffic)
    && /return pointInArea\(x, y, fields, station, sector, alertScope\);/.test(traffic),
    'traffic.cpp does not expose trafficPointInScope() through pointInArea()');
ok(/bool trafficPointInScope\(/.test(trafficHeader)
    && /if \(!pointInArea\(midX, midY, fields, airport, sector, scope\)\) continue;/.test(traffic),
    'the traffic engine lost its shared pointInArea gate');
ok(/bool aircraftInAlertScope\(const Aircraft& ac\) const;/.test(header)
    && /bool App::aircraftInAlertScope\(const Aircraft& ac\) const \{/.test(app)
    && /trafficPointInScope\(ac\.x, ac\.y, fields, airport, sector, alertScope\)/.test(app),
    'App::aircraftInAlertScope() is missing or does not call trafficPointInScope()');
ok(/bool hasFplAlertPosition\(const Snapshot& snap\) const;/.test(header)
    && /bool App::hasFplAlertPosition\(const Snapshot& snap\) const \{[\s\S]{0,260}?if \(me\.empty\(\)\) return false;/.test(app)
    && /isFplAlertPosition\(controller\.position\)/.test(app)
    && /isFplAlertPosition\(scopePosition\)/.test(app),
    'App::hasFplAlertPosition() does not limit filed-plan alerts to named CTR/TWR/GND positions');
ok(/inline bool isFplAlertPosition\(const std::string& position\)/.test(trafficHeader)
    && /code == "CTR" \|\| code == "TWR" \|\| code == "GND"/.test(trafficHeader)
    && !/isFplAlertPosition[\s\S]{0,240}?"APP"/.test(trafficHeader),
    'isFplAlertPosition() must accept CTR/TWR/GND only and exclude APP');

// checkLiveNotifications: one scope predicate, used by every live traffic loop.
ok(/const std::vector<TrafficField> scopeFields = alertScopeFields\(\);/.test(app)
    && /auto inAlertScope = \[&\]\(const Aircraft& ac\) \{[\s\S]{0,160}?trafficPointInScope\(ac\.x, ac\.y, scopeFields, airport, scopeSector, alertScope\);/.test(app),
    'checkLiveNotifications() does not build the shared inAlertScope() predicate');
ok(/for \(const auto& ac : snap\.aircraft\) \{[\s\S]{0,180}?if \(!inAlertScope\(ac\)\) \{[\s\S]{0,160}?speedLimitSpoken\.erase\(ac\.key\);[\s\S]{0,120}?\}/.test(app),
    'the desktop speed-limit loop is not gated by inAlertScope()');
ok(/for \(const auto& ac : snap\.aircraft\) \{[\s\S]{0,180}?if \(!inAlertScope\(ac\)\) \{[\s\S]{0,160}?diveSamples\.erase\(ac\.key\);[\s\S]{0,120}?diveSpoken\.erase\(ac\.key\);/.test(app),
    'the desktop steep-dive loop is not gated by inAlertScope()');
ok(!/seedEmergencies/.test(app) && !/emergencySeen/.test(app) && !/emergencyModeItems/.test(app),
    'the removed desktop emergency card/voice loop is still present');
ok(/if \(!fresh \|\| seedFpl \|\| !fplPositionsAllowed\) continue;[\s\S]{0,80}?if \(!inAlertScope\(ac\)\) continue;/.test(app),
    'the desktop FLIGHT PLAN FILED loop is not gated by position and airspace scope');
ok(/pushToast\("SPEED LIMIT"/.test(app) && /pushToast\("STEEP DESCENT"/.test(app),
    'speed/dive speech has no matching notification card on the desktop');
ok(!/emergencySeeded/.test(app),
    'the removed desktop emergency seed state is still present');

// Other alerts share the same predicate.
ok(/void App::checkApproachAlerts[\s\S]*?if \(!aircraftInAlertScope\(ac\)\) continue;/.test(app),
    'checkApproachAlerts() is not gated by aircraftInAlertScope()');
ok(/void App::checkSurfaceAlerts[\s\S]*?if \(!aircraftInAlertScope\(ac\)\) continue;/.test(app),
    'checkSurfaceAlerts() is not gated by aircraftInAlertScope()');
ok(/void App::checkWatchlistAlerts[\s\S]*?if \(!aircraftInAlertScope\(ac\)\) continue;/.test(app),
    'checkWatchlistAlerts() is not gated by aircraftInAlertScope()');
ok(/std::vector<parity::FlowAircraft> flow;[\s\S]{0,160}?if \(!aircraftInAlertScope\(ac\)\) continue;/.test(app),
    'density-flow announcements still count other stations traffic');
ok(/const bool inside = airspacePointInScope\(ac\.x, ac\.y, airspaceOutline,[\s\S]{0,80}?airspaceChartDerived, scopeFields, airport\);/.test(app),
    'airspace entry/exit does not use the selected-sector-aware airspacePointInScope()');
ok(/bool airspacePointInScope\(double x, double y,[\s\S]{0,900}?if \(chartDerived\) return true;[\s\S]{0,220}?return pointInArea\(x, y, fields, station, &outline, 0\);/.test(traffic),
    'airspacePointInScope() does not treat a chart polygon as authoritative while keeping nearest-field ownership for the circle fallback');
ok(/const bool chartDerived = bounded >= std::max\(3, \(int\)std::ceil\(rays \* 0\.25f\)\);/.test(app)
    && /cached\.chartDerived = chartDerived;/.test(app)
    && /airspaceChartDerived = zone->second\.chartDerived;/.test(app),
    'refreshAirspaceZone() does not propagate the chart-derived flag into the airspace entry/exit test');

// Station switch flushes the voice queue and re-arms alerts quietly.
ok(/void clearVoiceQueue\(\) \{[\s\S]{0,200}?g_voiceEpoch\.fetch_add\(1\);[\s\S]{0,80}?g_voiceQueue\.clear\(\);/.test(app),
    'clearVoiceQueue() does not bump the epoch and clear the queue');
ok(/if \(item\.epoch != g_voiceEpoch\.load\(\)\) continue;/.test(app),
    'the voice worker can still speak a stale queued item');
ok(/unsigned long long epoch = 0;/.test(app)
    && /\{std::move\(sentence\), volume, effectiveRate, entryPriority, epoch, GetTickCount64\(\), keep\}/.test(app),
    'VoiceItem is not stamped with the queue epoch');
ok(/void App::resetStationAlerts\(\) \{[\s\S]{0,300}?resetAlertQueue\(\);/.test(app)
    && /void App::resetAlertQueue\(\) \{[\s\S]{0,160}?clearVoiceQueue\(\);/.test(app),
    'resetStationAlerts()/resetAlertQueue() are missing');
ok(/airport:next"\) \{[\s\S]{0,700}?resetStationAlerts\(\);/.test(app)
    && /if \(findAirport\(code\)\) \{\s*airport = code;\s*resetStationAlerts\(\);/.test(app),
    'both airport selection actions must call resetStationAlerts()');
ok(/kVoiceQueueLimit = 7/.test(app) && /priority < entryPriority/.test(app),
    'the 7-item priority speech queue contract was lost');

// Visual radar layer stays untouched by the alert scope.
ok(!/trafficPointInScope|inAlertScope|pushToast|speak\(/.test(radar),
    'radar.cpp (visual layer) must not gain alert-scope or audio logic');

if (failures.length) {
    console.error(`FAIL - ${failures.length} of ${checks} checks failed:`);
    for (const message of failures) console.error(`  - ${message}`);
    process.exit(1);
}
console.log(`PASS - ${checks} checks.`);
