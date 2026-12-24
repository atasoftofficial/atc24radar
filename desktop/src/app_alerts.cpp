#include "app_internal.h"

namespace atc {
using namespace app_detail;

// Port of src/handoffAlerts.js. The website derives these from position,
// altitude, ground speed and isOnGround only; the same feed fields drive this
// watcher. It is seeded on the first populated frame so opening the scope
// does not announce every aircraft already parked or rolling.
// Port of src/approachAlerts.js: the four arrival stages the website cards
// announce (cone, established, Tower handoff, touchdown), plus the go-around.
// The geometry and thresholds are the website's own. The shared go-around rule
// (goaround_rule.h / src/goAroundRule.js) needs BOTH a steep descent
// (VS <= -1200 ft/min) and then a +500 ft climb above the lowest altitude
// after it. It locks the arrival stages until the aircraft leaves the corridor.
void App::checkApproachAlerts(const Snapshot& snap) {
    // The Runway / surface / handoff row is a VOICE switch. Keep the detector
    // alive when the cards and the chime are off, or that row would have
    // nothing to read.
    // The go-around voice can also come from the Traffic advisory row, so keep
    // the detector alive for that row too.
    const bool wanted = scopeToasts || airspaceChime || notifySurface || notifyTraffic;
    if (!wanted || airport.empty() || (!approachLines && !ilsCones) ||
        (followAtis && !atisApproachAllowed)) {
        approachWatches.clear();
        approachRates.clear();
        approachSeeded = false;
        return;
    }
    if (approachWatchAirport != airport) {
        approachWatchAirport = airport;
        approachWatches.clear();
        approachRates.clear();
        approachSeeded = false;
    }
    const auto* fieldRunways = runwaydata::findAirport(airport.c_str());
    if (!fieldRunways) return;
    std::vector<std::string> selection;
    for (const auto& name : approachRunways) {
        if (name.empty()) continue;
        for (int i = 0; i < fieldRunways->count; ++i) {
            if (name == fieldRunways->runways[i] &&
                std::find(selection.begin(), selection.end(), name) == selection.end()) {
                selection.push_back(name);
            }
        }
    }
    if (selection.empty() && !approachRunway.empty()) selection.push_back(approachRunway);
    if (selection.empty() && fieldRunways->count > 0) selection.push_back(fieldRunways->runways[0]);
    if (selection.empty()) return;
    const bool seed = !approachSeeded && !snap.aircraft.empty();
    auto normHeading = [](int value) { return ((value % 360) + 360) % 360; };
    auto headingOff = [&](int a, int b) {
        const int diff = std::abs(normHeading(a) - normHeading(b));
        return diff > 180 ? 360 - diff : diff;
    };
    std::unordered_set<std::string> present;
    const DWORD rateNow = GetTickCount();
    for (const auto& ac : snap.aircraft) {
        if (ac.key.empty()) continue;
        // src/approachAlerts.js arrivalsForFields(): a filed destination that
        // names another field of this build is not an arrival to this one.
        if (!ac.arr.empty() && upper(ac.arr) != airport && findAirport(upper(ac.arr))) continue;
        if (!aircraftInAlertScope(ac)) continue;
        present.insert(ac.key);
        // Compute the approach vertical speed here, from the snapshot stream,
        // not from radar.cpp's draw loop (which skips off-screen aircraft and
        // can lag one paint behind a new snapshot).
        ApproachRateSample& rate = approachRates[ac.key];
        if (rate.valid) {
            const double dt = (double)(DWORD)(rateNow - rate.at) / 1000.0;
            if (dt >= 0.4 && dt <= 10.0) {
                rate.fpm = (double)(ac.altitude - rate.altitude) * 60.0 / dt;
                if (std::fabs(rate.fpm) < 60.0) rate.fpm = 0.0;
            } else if (dt > 10.0) {
                rate.fpm = 0.0;
            }
        }
        rate.altitude = ac.altitude;
        rate.at = rateNow;
        rate.valid = true;
        const double fpm = rate.fpm;
        struct Candidate {
            const runwaydata::Threshold* threshold = nullptr;
            const char* runway = nullptr;
            double along = 0, perp = 0, distanceNm = 0;
            bool cone = false, corridor = false, landing = false;
        };
        Candidate best;
        double bestPerp = 1e18;
        for (const auto& runway : selection) {
            const auto* threshold = runwaydata::findThreshold(airport.c_str(), runway.c_str());
            if (!threshold) continue;
            const int outward = ((int)std::lround(threshold->heading) + 180) % 360;
            const double rad = (double)outward * 3.14159265358979323846 / 180.0;
            const double dirX = std::sin(rad), dirY = -std::cos(rad);
            const double dx = ac.x - threshold->x, dy = ac.y - threshold->y;
            const double along = (dx * dirX + dy * dirY) / 33.0714286;
            const double perp = (dx * -dirY + dy * dirX) / 33.0714286;
            const double absPerp = std::fabs(perp);
            const double halfWidth = std::max(0.15, std::tan(5.0 * 3.14159265358979323846 / 180.0) * std::max(0.0, along));
            const double corridor = std::min(1.5, std::max(0.7, std::tan(10.0 * 3.14159265358979323846 / 180.0) * std::max(0.0, along)));
            const bool cone = along >= 0.0 && along <= 15.0 && absPerp <= halfWidth;
            const bool corridorOk = along >= 0.0 && along <= 15.0 && absPerp <= corridor;
            const bool landing = absPerp <= 0.8 && along <= 1.5 && along >= -1.0;
            if (!cone && !corridorOk && !landing) continue;
            if (absPerp >= bestPerp) continue;
            bestPerp = absPerp;
            best = {threshold, runway.c_str(), along, perp,
                    std::sqrt(dx * dx + dy * dy) / 33.0714286, cone, corridorOk, landing};
        }
        auto goAround = [&](const char* runway, double distanceNm) {
            // One statistics event per detected go-around. The POST is queued
            // for the worker; the approach state below is unchanged by it.
            if (snap.signedIn) {
                postCommand("goaround:" + airport + "|" + std::string(runway) + "|" +
                            ac.callsign + "|" + ac.type);
            }
            if (scopeToasts) {
                pushToast("GO AROUND", ac.callsign + " climbing away from runway " + runway +
                          " - go around.", 2);
            }
            if (airspaceChime || voiceAlerts) alertTone(10);
            // A go-around is a final-approach event as much as a traffic one.
            // The website files it under traffic, but Suggested leaves that row
            // off, so a visible GO AROUND card was silent. Either row can read
            // it; the louder of the two volumes is used. The web maps it to the
            // traffic row, which is read 0.5x faster, so the native voice uses
            // the same rate.
            if (notifyTraffic || notifySurface)
                speak(spokenCallsign(ac) + ", going around.", std::max(volumeTraffic, volumeSurface), false, 2);
        };
        auto previous = approachWatches.find(ac.key);
        if (!best.threshold) {
            // The aircraft left the corridor. A steep descent (VS <= -1200)
            // followed by a +500 ft climb above the lowest altitude after it
            // is still a go-around.
            if (previous != approachWatches.end() && previous->second.stage >= 1 &&
                ac.altitude >= 0 && previous->second.tracker.confirmed((double)ac.altitude)) {
                goAround(previous->second.runway.c_str(), 0.0);
            }
            approachWatches.erase(ac.key);
            continue;
        }
        ApproachWatch& row = approachWatches[ac.key];
        if (row.runway != best.runway) {
            row.runway = best.runway;
            row.stage = 0;
            row.tracker.reset();
            row.goAround = false;
        }
        // A corrected go-around stays in the corridor. Do not repeat the
        // established or handoff stage until the aircraft leaves it.
        if (row.goAround) continue;
        const bool confirmedGoAround = ac.altitude >= 0
            && row.tracker.observe((double)ac.altitude, fpm);
        if (row.stage >= 1 && confirmedGoAround) {
            goAround(best.runway, best.distanceNm);
            row.stage = 0;
            row.tracker.reset();
            row.goAround = true;
            continue;
        }
        const bool looksLikeArrival = [&]() {
            if (fpm > 250) return false;
            if (headingOff(ac.heading, (int)std::lround(best.threshold->heading)) > 35) return false;
            const double speed = ac.groundspeed > 0 ? ac.groundspeed : ac.speed;
            if (best.distanceNm >= 0.2) {
                const double bearing = std::atan2(best.threshold->x - ac.x, ac.y - best.threshold->y) *
                                       180.0 / 3.14159265358979323846;
                const double closing = speed * std::cos((bearing - ac.heading) *
                                                        3.14159265358979323846 / 180.0);
                if (closing < 15.0) return false;
            }
            return true;
        }();
        int stage = 0;
        if (best.landing && (ac.ground || ac.altitude <= 2000) && row.stage >= 1) {
            stage = 4;
        } else if (!ac.ground && looksLikeArrival) {
            if (best.cone && best.along >= 1.0 && std::fabs(best.perp) <= 0.7) {
                stage = best.along <= 6.0 ? 3 : 2;
            } else if (best.corridor && best.along <= 6.0) {
                stage = 3;
            } else if (best.cone) {
                stage = 1;
            }
        }
        if (ac.ground && stage < 4) stage = 0;
        if (stage <= row.stage) continue;
        row.stage = stage;
        if (seed) continue;
        const std::string prefix = ac.callsign + " ";
        if (stage == 1) {
            if (scopeToasts) pushToast("ILS CONE", prefix + "entered the " + best.runway + " ILS cone, " +
                                       std::to_string((int)std::lround(best.distanceNm)) + " NM.", 1);
            if (airspaceChime) alertTone(5);
            if (notifySurface) speak(spokenCallsign(ac) + ", entering the " + best.runway + " ILS cone.", volumeSurface);
        } else if (stage == 2) {
            if (scopeToasts) pushToast("ESTABLISHED", prefix + "established on the " + best.runway +
                                       " approach.", 1);
            if (airspaceChime) alertTone(6);
            if (notifySurface) speak(spokenCallsign(ac) + ", established on the " + best.runway + " approach.", volumeSurface);
        } else if (stage == 3) {
            pushHandoffRow("approach", ac, airport, best.runway);
            if (scopeToasts) pushToast("HANDOFF TO TOWER", prefix + "on last approach, " +
                                       std::to_string((int)std::lround(best.distanceNm)) +
                                       " NM - advise contact " + positionContact(airport, "TWR") + ".", 2);
            if (airspaceChime) alertTone(7);
            if (notifySurface) speak(spokenCallsign(ac) + ", contact " + positionContact(airport, "TWR") + ".", volumeSurface);
        } else if (stage == 4) {
            if (scopeToasts) pushToast("LANDED", prefix + "down runway " + best.runway + ".", 1);
            if (airspaceChime) alertTone(8);
            if (notifySurface) speak(spokenCallsign(ac) + ", landed runway " + best.runway + ".", volumeSurface);
        }
    }
    for (auto it = approachWatches.begin(); it != approachWatches.end();) {
        if (!present.count(it->first)) it = approachWatches.erase(it); else ++it;
    }
    for (auto it = approachRates.begin(); it != approachRates.end();) {
        if (!present.count(it->first)) it = approachRates.erase(it); else ++it;
    }
    if (!snap.aircraft.empty()) approachSeeded = true;
}

void App::checkWatchlistAlerts(const Snapshot& snap) {
    if (!snap.signedIn) return;
    if (watchlist.empty()) {
        watchSeen.clear();
        watchSeeded = false;
        return;
    }
    const bool seed = !watchSeeded && !snap.aircraft.empty();
    if (!snap.aircraft.empty()) watchSeeded = true;
    std::unordered_set<std::string> present;
    for (const auto& ac : snap.aircraft) {
        const std::string id = ac.key.empty() ? ac.callsign : ac.key;
        if (id.empty()) continue;
        if (!aircraftInAlertScope(ac)) continue;
        for (const auto& entry : watchlist) {
            if (!watchEntryMatches(entry, ac)) continue;
            const std::string key = entry + "|" + id;
            present.insert(key);
            if (!watchSeen.insert(key).second) continue;
            if (seed) continue;
            pushToast("WATCHLIST", ac.callsign + " is on your watchlist", 1);
            if (notifyTraffic) speak(spokenCallsign(ac) + ", watchlist.", volumeTraffic);
            break;
        }
    }
    // A target that leaves the feed can be announced again if it returns.
    for (auto it = watchSeen.begin(); it != watchSeen.end();) {
        if (!present.count(*it)) it = watchSeen.erase(it); else ++it;
    }
}

void App::checkRadarToolsAlerts(const Snapshot& snap) {
    if (!snap.signedIn) {
        lastRadarToolsAt = -1;
        lastRecommendedRunway.clear();
        radarToolsAlertSeeded = false;
        return;
    }
    if (snap.radarToolsAt <= 0 || snap.radarToolsAt == lastRadarToolsAt) return;
    lastRadarToolsAt = snap.radarToolsAt;
    if (snap.radarTools.airport != radarToolsAlertAirport) {
        // A station change is a new baseline, not a runway change.
        radarToolsAlertAirport = snap.radarTools.airport;
        lastRecommendedRunway.clear();
        radarToolsAlertSeeded = false;
        runwayChangeBanner.clear();
        runwayChangeUntil = 0;
    }
    const RadarWeather& weather = snap.radarTools.weather;
    if (!weather.available || weather.runway.empty()) return;
    if (!radarToolsAlertSeeded) {
        // The first document after opening the app is the baseline, not a
        // change. Otherwise every launch would announce the current runway.
        lastRecommendedRunway = weather.runway;
        radarToolsAlertSeeded = true;
        return;
    }
    if (!lastRecommendedRunway.empty() && lastRecommendedRunway != weather.runway) {
        runwayChangeBanner = "RUNWAY CHANGE  " + lastRecommendedRunway + " \u2192 " + weather.runway +
                             "  \u00b7  now into wind";
        runwayChangeUntil = GetTickCount() + 60000;
        pushToast("RUNWAY CHANGE", "Runway " + weather.runway + " is now into wind", 2);
        if (airspaceChime) alertTone(7);
        if (notifyTraffic || notifySurface) {
            speak("Runway change. Runway " + spoken::spokenRunway(weather.runway) + " is now into wind.",
                  std::max(volumeTraffic, volumeSurface));
        }
    }
    lastRecommendedRunway = weather.runway;
}

// ---- Handoff panel (item 2, port of src/handoffPanel.js) ------------------
std::string App::handoffFromRole(const std::string& kind) {
    if (kind == "tower") return "GND";
    if (kind == "approach") return "CTR";
    return "TWR";
}

std::string App::handoffToRole(const std::string& kind) {
    if (kind == "ground") return "GND";
    if (kind == "centre") return "CTR";
    return "TWR";
}

std::wstring App::handoffTargetText(const std::string& station, const std::string& kind) {
    // Resolved when the panel is drawn, not when the row was stored: a
    // frequency change is therefore visible on the very next frame.
    return utf8ToWide(positionContact(station, handoffToRole(kind)));
}

void App::pushHandoffRow(const std::string& kind, const Aircraft& ac, const std::string& field,
                         const std::string& runway) {
    const std::string callsign = ac.callsign.empty() ? ac.key : ac.callsign;
    if (callsign.empty()) return;
    HandoffRow row;
    row.station = upper(field.empty() ? airport : field);
    row.kind = kind;
    row.callsign = callsign;
    row.aircraftKey = ac.key.empty() ? callsign : ac.key;
    row.runway = runway;
    row.key = row.station + "|" + row.kind + "|" + row.callsign;
    row.at = GetTickCount();
    for (auto& existing : handoffRows) {
        if (existing.key != row.key) continue;
        existing.runway = row.runway;
        existing.aircraftKey = row.aircraftKey;
        return; // same field, kind and aircraft: one row, original order kept
    }
    handoffRows.push_back(row);
}

void App::refreshHandoffPanel(const Snapshot& snap) {
    const std::string station = upper(airport);
    if (handoffPanelStation != station) {
        // A different field is a different set of handoffs.
        handoffRows.clear();
        handoffPanelStation = station;
    }
    if (handoffRows.empty()) return;
    std::vector<HandoffRow> kept;
    kept.reserve(handoffRows.size());
    for (const auto& row : handoffRows) {
        if (row.station != station) continue;
        const Aircraft* ac = nullptr;
        for (const auto& candidate : snap.aircraft) {
            if ((!row.aircraftKey.empty() && candidate.key == row.aircraftKey) ||
                candidate.callsign == row.callsign || candidate.filedCallsign == row.callsign) {
                ac = &candidate;
                break;
            }
        }
        // Gone from the feed: the row leaves the panel.
        if (!ac) continue;
        const std::string status = lower(trim(ac->status));
        // Flight ended and parked on the ground: the row leaves the panel.
        if (status.find("parked") != std::string::npos || status.find("ended") != std::string::npos ||
            status.find("arrived") != std::string::npos || status.find("completed") != std::string::npos ||
            status.find("at gate") != std::string::npos || status.find("on stand") != std::string::npos ||
            status.find("disconnected") != std::string::npos) continue;
        const bool surface = row.kind == "tower" || row.kind == "ground";
        if (surface) {
            // Airborne again: no longer at a holding point or on the taxiway.
            if (!ac->ground) continue;
            // Landed, stopped at the stand with no active taxi: parked.
            if (row.kind == "ground" && ac->groundspeed <= 1 &&
                (status.empty() || status.find("landed") != std::string::npos ||
                 status.find("ground") != std::string::npos)) continue;
        } else if (ac->ground) {
            continue; // approach / centre handoffs are airborne
        }
        kept.push_back(row);
    }
    std::stable_sort(kept.begin(), kept.end(), [](const HandoffRow& a, const HandoffRow& b) {
        return a.at > b.at;
    });
    if (kept.size() > 8) kept.resize(8);
    handoffRows.swap(kept);
}

void App::checkSurfaceAlerts(const Snapshot& snap) {
    // notifySurface is a VOICE switch (Settings -> Notifications), not a card
    // switch: the handoff card and its chime belong to Alerts & Audio. This
    // used to return here, so switching the voice off also removed the card.
    if (airport.empty()) return;
    auto mentionsMe = [&](const std::string& holder) {
        const std::string me = trim(snap.user.robloxName.empty() ? snap.user.displayName() : snap.user.robloxName);
        // src/scopeAlerts.js positionsHeldBy(): exact case-insensitive name,
        // not a substring. "Sam" must not inherit "Samuel"'s Tower seat.
        return !me.empty() && lower(trim(holder)) == lower(me);
    };
    // src/scopeAlerts.js dutyPositionsFor(): a CTR owns Tower and Ground while
    // nobody else is working them, and a Tower owns an unstaffed Ground. The
    // old gate only accepted a literal TWR/GND seat, so the centre covering a
    // field (IOCC -> ITKO) got no surface handoffs at all.
    bool ownGnd = false, ownTwr = false, ownCtr = false;
    bool staffGnd = false, staffTwr = false;
    for (const auto& controller : snap.controllers) {
        if (fieldForController(controller.airport) != airport) continue;
        const bool mine = mentionsMe(controller.holder);
        const std::string position = upper(controller.position);
        if (position == "GND") {
            if (mine) ownGnd = true; else staffGnd = true;
        } else if (position == "TWR") {
            if (mine) ownTwr = true; else staffTwr = true;
        } else if (position == "CTR" && mine) {
            ownCtr = true;
        }
    }
    // src/scopeAlerts.js resolveScopePositions(): when the roster has no entry
    // for this controller at this field, the manual Settings -> My Position is
    // the fallback (not only when the whole roster is empty). It never proves
    // that the other seat is offline; rosterFresh below still blocks absorption.
    if (!ownGnd && !ownTwr && !ownCtr) {
        if (scopePosition == "GND") ownGnd = true;
        else if (scopePosition == "TWR") ownTwr = true;
        else if (scopePosition == "CTR") ownCtr = true;
    }
    // scopeRosterKnown(): an empty/stale roster cannot prove that Tower or
    // Ground is offline, so a centre must not silently absorb either job.
    const long long rosterAge = ageSeconds((long long)time(nullptr), snap.controllersAt);
    const bool rosterFresh = !snap.controllers.empty() && rosterAge <= 20;
    const bool towerSeat = ownTwr || (ownCtr && rosterFresh && !staffTwr);
    const bool groundSeat = ownGnd || (towerSeat && rosterFresh && !staffGnd);
    if (!groundSeat && !towerSeat) {
        surfaceWatches.clear();
        surfaceSeeded = false;
        return;
    }
    if (surfaceAirport != airport) {
        surfaceAirport = airport;
        surfaceWatches.clear();
        surfaceSeeded = false;
    }
    const auto* runways = runwaydata::findAirport(airport.c_str());
    if (!runways) return;
    const bool seed = !surfaceSeeded && !snap.aircraft.empty();
    std::unordered_set<std::string> present;
    for (const auto& ac : snap.aircraft) {
        if (ac.key.empty()) continue;
        if (!aircraftInAlertScope(ac)) continue;
        present.insert(ac.key);
        // Nearest runway of the selected field. `along` is positive out on
        // final and negative behind the threshold, exactly like the website.
        struct Candidate {
            const runwaydata::Threshold* threshold = nullptr;
            double along = 0, perp = 0, thresholdNm = 0;
        };
        Candidate nearest;
        double best = 1e18;
        for (int i = 0; i < runways->count; ++i) {
            const auto* threshold = runwaydata::findThreshold(airport.c_str(), runways->runways[i]);
            if (!threshold) continue;
            const int outward = ((int)std::lround(threshold->heading) + 180) % 360;
            const double rad = (double)outward * 3.14159265358979323846 / 180.0;
            const double dirX = std::sin(rad), dirY = -std::cos(rad);
            const double dx = ac.x - threshold->x, dy = ac.y - threshold->y;
            const double along = (dx * dirX + dy * dirY) / 33.0714286;
            const double perp = (dx * -dirY + dy * dirX) / 33.0714286;
            const double distance = std::sqrt(along * along + perp * perp);
            if (distance >= best) continue;
            best = distance;
            nearest = {threshold, along, perp, std::sqrt(dx * dx + dy * dy) / 33.0714286};
        }
        if (!nearest.threshold) continue;
        const bool onRunway = ac.ground && std::fabs(nearest.perp) <= 0.06 &&
                              nearest.along <= 0.15 && nearest.along >= -2.0;
        SurfaceWatch& row = surfaceWatches[ac.key];
        const bool wasOnRunway = row.onRunway;
        row.onRunway = onRunway;
        if (onRunway) { row.vacated = false; row.departed = false; }
        const bool rolling = ac.ground && ac.groundspeed > 8;
        const bool stoppedNow = ac.ground && ac.groundspeed <= 2;
        if (!ac.ground || rolling) row.stopped = false;
        if (!seed && ac.ground && !onRunway && stoppedNow && row.wasRolling && !row.stopped &&
            nearest.thresholdNm <= 0.9 && groundSeat) {
            row.stopped = true;
            pushHandoffRow("tower", ac, airport, nearest.threshold->runway);
            pushToast("HANDOFF TO TOWER", ac.callsign + " stopped at the " + nearest.threshold->runway +
                      " holding point - advise contact " + positionContact(airport, "TWR") + ".", 2);
            alertTone(7);
            if (notifySurface) speak(spokenCallsign(ac) + ", contact " + positionContact(airport, "TWR") + ".", volumeSurface);
        }
        row.wasRolling = rolling;
        if (!seed && ac.ground && wasOnRunway && !onRunway && !row.vacated && towerSeat) {
            row.vacated = true;
            pushHandoffRow("ground", ac, airport, nearest.threshold->runway);
            pushToast("HANDOFF TO GROUND", ac.callsign + " vacated runway " + nearest.threshold->runway +
                      " - advise contact " + positionContact(airport, "GND") + ".", 2);
            alertTone(7);
            if (notifySurface) speak(spokenCallsign(ac) + ", contact " + positionContact(airport, "GND") + ".", volumeSurface);
        }
        if (ac.ground) { row.seenOnGround = true; row.departed = false; }
        if (!seed && !ac.ground && row.seenOnGround && !row.departed && towerSeat &&
            ac.altitude >= 1500 && nearest.thresholdNm <= 15.0) {
            row.departed = true;
            pushHandoffRow("centre", ac, airport, nearest.threshold->runway);
            pushToast("HANDOFF TO CENTRE", ac.callsign + " airborne through 1,500 ft - advise contact " +
                      positionContact(airport, "CTR") + ".", 2);
            alertTone(7);
            if (notifySurface) speak(spokenCallsign(ac) + ", contact " + positionContact(airport, "CTR") + ".", volumeSurface);
        }
    }
    for (auto it = surfaceWatches.begin(); it != surfaceWatches.end();) {
        if (!present.count(it->first)) it = surfaceWatches.erase(it); else ++it;
    }
    if (!snap.aircraft.empty()) surfaceSeeded = true;
}

// The arrival runways the field actually publishes for arrivals. The briefing
// card uses this as its only source for alternatives: a runway the report does
// not name is never offered as one.
std::vector<std::string> App::atisArrivalRunways(const Snapshot& snap, const std::string& field) const {
    for (const auto& report : snap.atis) {
        if (report.airport != field || report.letter.empty()) continue;
        const std::string raw = atisReportText(report);
        std::vector<std::string> arrival = atisRunwaysIn(atisRunwaySection(raw, true));
        if (arrival.empty()) arrival = atisRunwaysIn(atisRunwaySection(raw, false));
        return arrival;
    }
    return {};
}

// Rebuilds the drawn APP SEL set from its two owners: Follow ATIS and the
// controller's manual ticks. The website draws the union of runwayAidsAuto and
// runwayAidsManual; the native selector used to keep one list plus a latch, so
// one click froze the ILS cones and a later ATIS could not move them.
void App::refreshApproachRunways() {
    approachRunways.clear();
    auto add = [&](const std::vector<std::string>& list) {
        for (const auto& name : list) {
            if (name.empty()) continue;
            if (std::find(approachRunways.begin(), approachRunways.end(), name) == approachRunways.end()) {
                approachRunways.push_back(name);
            }
        }
    };
    add(approachRunwaysAuto);
    add(approachRunwaysManual);
    if (!approachRunwaysAuto.empty()) approachRunway = approachRunwaysAuto.front();
    else if (!approachRunwaysManual.empty()) approachRunway = approachRunwaysManual.front();
    approachRunwayManual = !approachRunwaysManual.empty();
}

bool App::fieldWind(const Snapshot& snap, int& direction, int& speed) const {
    return atisWindFor(snap, airport, direction, speed);
}

std::vector<std::string> App::atisRunwaysFor(const Snapshot& snap, const std::string& field,
                                             bool departure) const {
    std::vector<std::string> out;
    const std::string code = upper(field);
    std::regex pattern("\\b(DEP|ARR)\\b[^\\n]{0,32}?\\bRWY\\s*([0-9]{1,2}[LCR]?)",
                       std::regex::icase);
    std::regex shortPattern("\\b(DEP|ARR)\\b\\s*[: ]\\s*([0-9]{1,2}[LCR]?)", std::regex::icase);
    for (const auto& report : snap.atis) {
        if (!code.empty() && upper(report.airport) != code) continue;
        std::string text = report.content;
        for (const auto& line : report.lines) text += "\n" + line;
        auto scan = [&](const std::regex& re) {
            for (std::sregex_iterator it(text.begin(), text.end(), re), end; it != end; ++it) {
                const std::string kind = upper((*it)[1].str());
                if ((departure && kind != "DEP") || (!departure && kind != "ARR")) continue;
                std::string runway = upper((*it)[2].str());
                if (!runway.empty() && std::find(out.begin(), out.end(), runway) == out.end()) {
                    out.push_back(runway);
                }
            }
        };
        scan(pattern);
        if (out.empty()) scan(shortPattern);
        if (!out.empty()) break;
    }
    return out;
}

} // namespace atc
