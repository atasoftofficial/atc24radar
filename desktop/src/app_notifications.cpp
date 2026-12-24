#include "app_internal.h"

namespace atc {
using namespace app_detail;

void App::scanChatNotifications(const Snapshot& snap) {
    if (!snap.signedIn) {
        chatPrimedGlobal = chatPrimedLocal = false;
        chatSeenGlobal = chatSeenLocal = 0;
        chatUnreadGlobal = chatUnreadLocal = 0;
        return;
    }
    auto announce = [&](const std::string& scope, const ChatMessage& message) {
        if (!chatOpen || chatLocal != (scope == "local")) {
            if (scope == "local") ++chatUnreadLocal; else ++chatUnreadGlobal;
        }
        const std::string who = (message.label.empty() ? std::string("ATC") : message.label) +
                                (message.name.empty() ? std::string() : " " + message.name);
        pushToast(scope == "local" ? "LOCAL CHAT" : "GLOBAL CHAT", who + ": " + message.body, 0);
        if (!chatMuted && !soundMuted) {
            // The chat's own two-note bell, rendered with the same oscillator
            // path as the scope chimes instead of the PC buzzer.
            if (scope == "local") playScopeTone({784.0, 988.0}, 0.11, 0.02, 0.14, 0);
            else playScopeTone({880.0, 1175.0}, 0.11, 0.02, 0.14, 0);
        }
    };

    if (snap.chatLoadedGlobal) {
        long long newest = chatSeenGlobal;
        for (const auto& message : snap.chatGlobal) newest = std::max(newest, message.id);
        if (!chatPrimedGlobal) {
            chatSeenGlobal = newest;
            chatPrimedGlobal = true;
        } else {
            for (const auto& message : snap.chatGlobal) {
                if (message.id <= chatSeenGlobal) continue;
                chatSeenGlobal = std::max(chatSeenGlobal, message.id);
                if (!message.mine) announce("global", message);
            }
        }
    }
    if (snap.chatLoadedLocal) {
        long long newest = chatSeenLocal;
        for (const auto& message : snap.chatLocalMessages) newest = std::max(newest, message.id);
        if (!chatPrimedLocal) {
            chatSeenLocal = newest;
            chatPrimedLocal = true;
        } else {
            for (const auto& message : snap.chatLocalMessages) {
                if (message.id <= chatSeenLocal) continue;
                chatSeenLocal = std::max(chatSeenLocal, message.id);
                if (!message.mine) announce("local", message);
            }
        }
    }
}

void App::checkLiveNotifications(const Snapshot& snap) {
    int activeAirborne = 0;
    for (const auto& ac : snap.aircraft) {
        if (!ac.ground && !ac.key.empty()) ++activeAirborne;
    }
    g_activeAircraftCount.store(activeAirborne);
    if (!snap.signedIn) return;
    // One airspace filter for every live alert below (speed, dive,
    // flight plan, surface, approach, watchlist, flow, airspace entry/exit).
    // The selected field owns a point near it, or an en-route point inside its
    // drawn sector; a neighbouring field's traffic never reaches this station.
    const std::vector<TrafficField> scopeFields = alertScopeFields();
    const std::vector<std::pair<float, float>>* scopeSector = nullptr;
    if (airspaceOutline.size() >= 3 && airspaceOutlineKey.rfind(airport + "#", 0) == 0) {
        scopeSector = &airspaceOutline;
    }
    auto inAlertScope = [&](const Aircraft& ac) {
        return trafficPointInScope(ac.x, ac.y, scopeFields, airport, scopeSector, alertScope);
    };
    const bool fplPositionsAllowed = hasFplAlertPosition(snap);
    observeParity(snap);
    // A3: 250 kt below 3000 ft. First sample speaks, then at most once every
    // 20 s while it persists; climbing, slowing or landing clears the guard.
    const unsigned long long nowTick = GetTickCount64();
    for (const auto& ac : snap.aircraft) {
        if (ac.key.empty()) continue;
        if (!inAlertScope(ac)) {
            speedLimitSpoken.erase(ac.key);
            continue;
        }
        const int speed = ac.speed > 0 ? ac.speed : ac.groundspeed;
        if (!ac.ground && ac.altitude >= 1 && ac.altitude < 3000 && speed > 250) {
            auto it = speedLimitSpoken.find(ac.key);
            if (it == speedLimitSpoken.end() || nowTick - it->second >= 20000ULL) {
                speedLimitSpoken[ac.key] = nowTick;
                if (notifyTraffic) {
                    speak(spokenCallsign(ac) + " passed 250 kts below 3000 ft", volumeTraffic, false, 2, 2);
                }
                if (scopeToasts) {
                    pushToast("SPEED LIMIT", (ac.callsign.empty() ? ac.key : ac.callsign) +
                              " passed 250 kts below 3000 ft", 2);
                }
            }
        } else {
            speedLimitSpoken.erase(ac.key);
        }
    }
    // B8: steep-dive warning. Same thresholds and wording as src/diveAlert.js:
    // 3200 fpm OR a 12 degree dive angle, repeated at most every 20 s.
    const unsigned long long nowDive = GetTickCount64();
    for (const auto& ac : snap.aircraft) {
        if (ac.key.empty()) continue;
        if (!inAlertScope(ac)) {
            diveSamples.erase(ac.key);
            diveSpoken.erase(ac.key);
            continue;
        }
        const int speed = ac.speed > 0 ? ac.speed : ac.groundspeed;
        if (ac.ground || ac.altitude <= 0 || speed < 30) {
            diveSamples.erase(ac.key);
            diveSpoken.erase(ac.key);
            continue;
        }
        const auto prev = diveSamples.find(ac.key);
        diveSamples[ac.key] = {ac.altitude, nowDive};
        if (prev == diveSamples.end()) continue;
        const double dt = (nowDive - prev->second.tick) / 1000.0;
        if (dt < 0.8 || dt > 10.0) continue;
        const double fpm = ((prev->second.altitude - ac.altitude) / dt) * 60.0;
        const double forwardFpm = std::max(1.0, speed * 101.27);
        const double angle = std::atan2(std::max(0.0, fpm), forwardFpm) * 180.0 / 3.14159265358979323846;
        if (fpm >= 3200.0 || angle >= 12.0) {
            auto last = diveSpoken.find(ac.key);
            if (last == diveSpoken.end() || nowDive - last->second >= 20000ULL) {
                diveSpoken[ac.key] = nowDive;
                if (notifyTraffic) {
                    speak(spokenCallsign(ac) + " nose down too steep, descending very fast, " +
                              std::to_string((int)std::llround(fpm)) + " feet per minute",
                          volumeTraffic, false, 2, 2);
                }
                if (scopeToasts) {
                    pushToast("STEEP DESCENT", (ac.callsign.empty() ? ac.key : ac.callsign) +
                              " nose down too steep, descending very fast, " +
                              std::to_string((int)std::llround(fpm)) + " feet per minute", 2);
                }
            }
        } else {
            diveSpoken.erase(ac.key);
        }
    }
    // Do not seed on the empty first frame after sign-in: the first real
    // traffic frame then looks like a plan filed for every aircraft.
    checkSurfaceAlerts(snap);
    checkApproachAlerts(snap);
    // Item 2: rebuild the handoff panel against this snapshot every tick
    // (fresh frequencies, parked/gone aircraft removed) after the alerts fired.
    refreshHandoffPanel(snap);
    checkWatchlistAlerts(snap);

    const bool seedFpl = !fplSeeded && !snap.aircraft.empty();
    if (!snap.aircraft.empty()) fplSeeded = true;
    for (const auto& ac : snap.aircraft) {
        if (ac.route.empty() && ac.dep.empty() && ac.arr.empty()) continue;
        const std::string id = ac.key.empty() ? ac.callsign : ac.key;
        if (id.empty()) continue;
        const bool fresh = fplSeen.insert(id).second;
        if (!fresh || seedFpl || !fplPositionsAllowed) continue;
        if (!inAlertScope(ac)) continue;
        const std::string callsign = ac.callsign.empty() ? id : ac.callsign;
        const std::string route = (ac.dep.empty() ? "----" : ac.dep) + " to " +
                                  (ac.arr.empty() ? "----" : ac.arr);
        pushToast("FLIGHT PLAN FILED", callsign + " · " + route, 1);
        if (airspaceChime) alertTone(11);
        if (notifyFpl)
            speak("Flight plan filed. " + spokenCallsign(ac) + ", " +
                  spokenField(ac.dep) + " to " + spokenField(ac.arr) + ".", volumeFpl);
    }

    const std::string position = snap.position.label();
    if (position != lastPositionLabel) {
#ifdef ATC24_QA_BUILD
        qaTrace("position %llu %s\n", (unsigned long long)GetTickCount64(), position.c_str());
#endif
        if (!position.empty()) {
            pushToast("POSITION CLAIM", "You are now " + position, 1);
            alertTone(0);
            if (notifyClaim) {
                speak("You're now " + spokenPosition(position, airport) + ".", volumeClaim);
                notifyDesktop("ATC24 RADAR - ATC POSITION", "You are now " + position + ".", false);
            }
        } else if (!lastPositionLabel.empty()) {
            const std::string ended = lastPositionLabel;
            pushToast("POSITION", "ATC position released", 2);
            // The website announces a lost seat with the 'lost' chime and the
            // claim voice row; the native card was silent.
            alertTone(9);
            if (notifyClaim)
                speak("ATC position ended. You no longer hold " +
                      spokenPosition(ended, airport) + ".", volumeClaim);
        }
        lastPositionLabel = position;
    }
    if (snap.position.queued) {
        const int rank = snap.position.queueRank;
        const std::string queue = snap.position.queueAirport + "#" +
                                  std::to_string(rank) + "#" + snap.position.queueLabel;
        if (queue != lastQueueLabel) {
            const std::string label = snap.position.queueLabel.empty()
                ? snap.position.queueAirport
                : snap.position.queueLabel;
            const bool joined = lastQueueRank <= 0;
            const bool movedUp = !joined && rank > 0 && rank < lastQueueRank &&
                                 snap.position.queueAirport == lastQueueAirport;
            const std::string place = rank > 0 ? ordinal(rank) : std::string("queued");
            std::string title = joined ? "QUEUED - " : (movedUp ? "QUEUE MOVED UP - " : "QUEUE UPDATE - ");
            title += label;
            std::string body;
            if (joined) {
                body = "You are " + place + " in line for " + label + ".";
            } else if (movedUp) {
                body = "You moved up from " + ordinal(lastQueueRank) + " to " + place +
                       " in line for " + label + ".";
            } else {
                body = "You are now " + place + " in line for " + label + ".";
            }
            pushToast(title, body, movedUp ? 1 : 0);
            alertTone(0);
            if (notifyQueue) {
                if (movedUp) {
                    speak("Queue moved up. You're now " + place + " in line for " +
                          spokenPosition(label, airport) + ".", volumeQueue, false, -1, 1, true);
                } else {
                    speak("You're Queued " + spokenPosition(label, airport) + ", " +
                          place + " in line.", volumeQueue, false, -1, 1, true);
                }
                notifyDesktop("ATC24 RADAR - QUEUE", body, false);
            }
            lastQueueLabel = queue;
            lastQueueRank = rank;
            lastQueueAirport = snap.position.queueAirport;
        }
    } else {
        lastQueueLabel.clear();
        lastQueueRank = 0;
        lastQueueAirport.clear();
    }

    // ATC online: the website announces a controller who appears on the
    // online list, but only when that controller's station maps to the field
    // currently open on the scope. The desktop used to announce every centre
    // and tower on the network, which is why its cards did not match the web.
    {
        std::unordered_map<std::string, bool> previous = onlineSeen;
        onlineSeen.clear();
        for (const auto& controller : snap.controllers) {
            const std::string key = controller.holder + "|" + controller.airport + "|" + controller.position;
            onlineSeen[key] = true;
            if (!onlineSeeded || previous.find(key) != previous.end()) continue;
            const std::string mapped = fieldForCentre(controller.airport, airport);
            const std::string field = mapped.empty() ? upper(controller.airport) : mapped;
            if (field != airport) continue;
            const std::string who = controller.holder.empty() ? std::string("A controller") : controller.holder;
            const std::string label = controller.position.empty()
                ? controller.airport
                : controller.airport + "_" + controller.position;
            if (scopeToasts) pushToast(label + " is online", who + " is now controlling " + label + ".", 0);
            if (notifyOnline) speak(spokenPosition(label, airport) + " is online.", volumeOnline);
        }
        onlineSeeded = true;
    }

    // Traffic detection engine: the website's two-tier TCAS logic, ported
    // one-to-one from the web traffic engine (v2). Aircraft need two consecutive
    // airborne frames; a Traffic Advisory is quieter than a confirmed Traffic
    // Alert, which needs both speeds, no low-speed airport pair, 300 ft and a
    // 1.2 s hold on two cycles. Cards stay until the pair separates.
    {
        std::vector<TrafficField> fields;
        size_t fieldCount = 0;
        const AirportPoint* airports = airportTable(fieldCount);
        fields.reserve(fieldCount);
        for (size_t i = 0; i < fieldCount; ++i) {
            fields.push_back({airports[i].code, airports[i].x, airports[i].y});
        }
        const DWORD now = GetTickCount();
        // The published polygon is the website's first area rule; the nearest
        // field inside 25 NM is only the fallback when no sector is drawn.
        std::vector<std::pair<float, float>> sector;
        if (airspaceOutline.size() >= 3 && airspaceOutlineKey.rfind(airport + "#", 0) == 0) {
            sector = airspaceOutline;
        }
        const auto conflicts = trafficEngine.update(snap.aircraft, fields, airport,
                                                    sector.empty() ? nullptr : &sector,
                                                    alertScope, now, trafficDismissed);
        std::unordered_set<std::string> active;
        std::unordered_set<std::string> quietCards;
        for (const auto& conflict : conflicts) {
            active.insert(conflict.key);
            // A pair that is only passing or abeam is not a conflict: the ring
            // stays, but it gets no card, no toast and no voice.
            const bool quiet = conflict.kind == "passing" || conflict.kind == "abeam";
            if (quiet) quietCards.insert(conflict.key);
            auto marker = std::find_if(trafficMarkers.begin(), trafficMarkers.end(),
                                       [&](const TrafficMarker& item) { return item.key == conflict.key; });
            if (marker == trafficMarkers.end()) {
                trafficMarkers.push_back({conflict.key, conflict.midX, conflict.midY,
                                          conflict.critical, conflict.acute, now});
            } else {
                marker->midX = conflict.midX;
                marker->midY = conflict.midY;
                marker->critical = conflict.critical;
                marker->acute = conflict.acute;
                marker->at = now;
            }
            const bool dismissed = trafficDismissed.count(conflict.key) > 0;
            auto card = std::find_if(trafficCards.begin(), trafficCards.end(),
                                     [&](const TrafficCard& item) { return item.key == conflict.key; });
            const bool hadCard = card != trafficCards.end();
            if (card == trafficCards.end()) {
                if (!quiet && !dismissed && scopeToasts) {
                    trafficCards.push_back({conflict.key, conflict.title, conflict.detail,
                                            conflict.critical, conflict.midX, conflict.midY, now});
                    if (notifyTraffic) {
                        // announceTraffic() uses a 20 s per-pair voice cooldown.
                        const auto spoken = trafficSpokenAt.find(conflict.key);
                        if (spoken == trafficSpokenAt.end()
                            || (DWORD)(now - spoken->second) >= 20000) {
                            speak(conflict.title + ". " + conflict.detail, volumeTraffic, false, 2);
                            trafficSpokenAt[conflict.key] = now;
                        }
                    }
                }
            } else if (!dismissed) {
                card->title = conflict.title;
                card->detail = conflict.detail;
                card->critical = conflict.critical;
                card->midX = conflict.midX;
                card->midY = conflict.midY;
                card->at = now;
            }
            // ATASOFT: "AAL1 CLIMB 1000 FT, DAL2 DESCEND 1000 FT" has to be
            // HEARD, not just drawn. At that range the instruction only works
            // when both crews act on it, and the controller's eyes are on the
            // scope, not on the card. A brand-new card already speaks its
            // detail below, so only the escalation to urgent speaks here.
            if (conflict.urgent && hadCard && notifyTraffic) {
                const std::string urgentKey = conflict.key + "#urgent";
                const auto urgentSpoken = trafficSpokenAt.find(urgentKey);
                if (urgentSpoken == trafficSpokenAt.end()
                    || (DWORD)(now - urgentSpoken->second) >= 15000) {
                    speak(conflict.advice, volumeTraffic, false, 2);
                    trafficSpokenAt[urgentKey] = now;
                }
            }
            if (conflict.alertSound && voiceAlerts) alertTone(4);
            if (conflict.nudge && !dismissed && (airspaceChime || voiceAlerts)) alertTone(10);
        }
        // A pair that separated takes its card with it; a dismissed pair is
        // forgotten once its conflict is over, so the next one can be shown.
        trafficCards.erase(std::remove_if(trafficCards.begin(), trafficCards.end(),
                                          [&](const TrafficCard& card) { return active.count(card.key) == 0 || quietCards.count(card.key) > 0; }),
                           trafficCards.end());
        trafficMarkers.erase(std::remove_if(trafficMarkers.begin(), trafficMarkers.end(),
                                            [&](const TrafficMarker& marker) { return active.count(marker.key) == 0; }),
                             trafficMarkers.end());
        for (auto it = trafficDismissed.begin(); it != trafficDismissed.end();) {
            if (active.count(*it) == 0) it = trafficDismissed.erase(it);
            else ++it;
        }
        for (auto it = trafficSpokenAt.begin(); it != trafficSpokenAt.end();) {
            if ((DWORD)(now - it->second) > 300000) it = trafficSpokenAt.erase(it);
            else ++it;
        }
    }

    // ATIS changes, station or network wide. The same pass ports the browser's
    // Follow ATIS bridge (src/approachAtis.js): the ARR section picks the
    // runway, and an instrument/visual cue shows or hides the aids. That runs
    // even with Alert Scope Off - it is a display aid, not an alert. The web
    // applies the bridge on every accepted report, not only on a new letter,
    // so an edited runway is followed even when the letter did not move.
    for (const auto& report : snap.atis) {
        if (report.airport.empty() || report.letter.empty()) continue;
        const std::string raw = atisReportText(report);
        const std::string signature = report.letter + "|" + raw;
        auto seen = atisSeen.find(report.airport);
        const bool firstSighting = seen == atisSeen.end();
        const std::string previousLetter = firstSighting ? std::string() : seen->second;
        const bool letterChanged = firstSighting || previousLetter != report.letter;
        const bool contentChanged = atisAppliedSignature[report.airport] != signature;
        if (!letterChanged && !contentChanged) continue;
        if (letterChanged) atisSeen[report.airport] = report.letter;
        atisAppliedSignature[report.airport] = signature;

        if (followAtis && report.airport == airport) {
            std::vector<std::string> arrival = atisRunwaysIn(atisRunwaySection(raw, true));
            if (arrival.empty()) arrival = atisRunwaysIn(atisRunwaySection(raw, false));
            // Follow ATIS owns the automatic runways only. Rebuilding the union
            // here is why a manual APP SEL tick no longer stops the ILS cones
            // from following a new report: the native app used to skip this
            // whole block once approachRunwayManual was latched.
            approachRunwaysAuto = arrival;
            refreshApproachRunways();
            const int cue = atisApproachCue(raw);
            if (cue == 1) atisApproachAllowed = true;
            else if (cue == 2) atisApproachAllowed = false;
            else if (!arrival.empty()) atisApproachAllowed = true;
        }

        if (firstSighting || !letterChanged) continue;
        if (alertScope == 2) continue;
        if (alertScope == 0 && report.airport != airport) continue;
        if (scopeToasts || atisChime) {
            pushToast("ATIS " + report.airport + " - information " + report.letter,
                      "A new information letter is published: " + previousLetter + " to " + report.letter, 0);
        }
        if (atisChime) alertTone(3);
        if (voiceAtis && notifyAtis) {
            // src/voice.js announceAtisChange(): the whole FAA-style readback.
            // The old sentence appended the raw report lines, so the leading
            // "IBTH ATIS INFO K" was spelled out on top of the readback.
            speak(atc::spoken::atisBroadcast(report), volumeAtis);
        }
    }

    // Airspace entry / exit. refreshAirspaceZone() has already built the same
    // published polygon the scope shades, so this only tests the traffic.
    if (!snap.aircraft.empty() && airspaceOutline.size() >= 3 &&
        airspaceOutlineKey.rfind(airport + "#", 0) == 0) {
        // airspacePointInScope() treats the selected chart polygon as
        // authoritative even when a close neighbour is nearer (Tokyo/ITKO and
        // Saba/IDCS are 3.5 NM apart and their drawn sectors overlap). Only a
        // circle fallback keeps the nearest-field ownership rule.
        // Web Alerts & Audio -> My Position: airspace in/out is a
        // TWR / APP / CTR alert. Auto keeps the native, station-based
        // behaviour; a GND or DEL choice is intentionally silent.
        const bool surfaceAlerts = scopePosition.empty() || scopePosition == "TWR" ||
                                   scopePosition == "APP" || scopePosition == "CTR";
        const bool audible = alertScope != 2 && surfaceAlerts &&
                             (scopeToasts || airspaceChime || notifyAirspace);
        struct AirspaceChange {
            const Aircraft* aircraft = nullptr;
            bool inside = false;
        };
        std::vector<AirspaceChange> changes;
        for (const auto& ac : snap.aircraft) {
            const std::string key = airport + "|" + ac.key;
            const bool inside = airspacePointInScope(ac.x, ac.y, airspaceOutline,
                airspaceChartDerived, scopeFields, airport);
            auto known = airspaceInside.find(key);
            if (known == airspaceInside.end()) {
                airspaceInside[key] = inside;
                continue;
            }
            if (known->second == inside) continue;
            known->second = inside;
            if (audible) changes.push_back({&ac, inside});
        }

        // The website turns one polling batch into ONE card, one chime and one
        // sentence per direction. The native pass used to draw a card per
        // aircraft, so a wave of arrivals produced a stack of duplicated
        // AIRSPACE cards and a burst of tones.
        const bool showCard = scopeToasts || airspaceChime || notifyAirspace;
        std::vector<std::string> entered, exited;
        std::vector<const Aircraft*> exitedAircraft;
        for (const auto& change : changes) {
            const std::string callsign = change.aircraft->callsign.empty()
                ? change.aircraft->key
                : change.aircraft->callsign;
            int kind = 0;
            if (!change.inside) { exited.push_back(callsign); exitedAircraft.push_back(change.aircraft); kind = 1; }
            else entered.push_back(callsign);
            if (showCard) {
                const std::string key = change.aircraft->key.empty()
                    ? change.aircraft->callsign
                    : change.aircraft->key;
                scopeMarks.erase(std::remove_if(scopeMarks.begin(), scopeMarks.end(),
                                                [&](const ScopeMark& mark) { return mark.key == key; }),
                                 scopeMarks.end());
                scopeMarks.push_back({key, kind, GetTickCount() + 5000});
            }
        }
        if (!entered.empty()) {
            const std::string names = summariseCallsigns(entered);
            if (showCard)
                pushToast("Airspace entry - " + airport, names + " entered " + airport + " airspace", 1);
            if (airspaceChime) alertTone(1);
            if (notifyAirspace)
                speak(names + " entered " + spokenField(airport) + " airspace.", volumeAirspace);
        }
        if (!exited.empty()) {
            // The website groups the exiting callsigns by the contact they are
            // going to and prints the published frequency on the card. That is
            // the half of an exit a controller cannot work out from the scope:
            // "left ITKO" says nothing about whether the next call is Tokyo
            // Control or a neighbouring Tower.
            const float limitNm = (float)std::max(30, airspaceCapNm);
            std::map<std::string, std::vector<std::string>> groups;
            for (const Aircraft* ac : exitedAircraft) {
                groups[outboundContactFor(*ac, airport, limitNm)].push_back(
                    ac->callsign.empty() ? ac->key : ac->callsign);
            }
            std::string detail;
            std::string spoken = "Airspace exit " + spokenField(airport) + ". ";
            for (const auto& group : groups) {
                if (!detail.empty()) detail += "\n";
                const std::string names = summariseCallsigns(group.second);
                if (!group.first.empty()) {
                    detail += names + " - contact " + group.first;
                    spoken += names + " contact " + group.first + ". ";
                } else {
                    detail += names;
                    spoken += names + ". ";
                }
            }
            if (showCard)
                pushToast("Airspace exit - " + airport, detail, 2);
            if (airspaceChime) alertTone(2);
            if (notifyAirspace) speak(spoken, volumeAirspace);
        }
    }
}

void App::buildSearchResults() {
    searchLabels.clear();
    searchActions.clear();
    const std::string query = lower(trim(searchQuery));
    auto add = [&](const std::string& label, const std::string& action, const std::string& keywords) {
        if (searchActions.size() >= 8) return;
        if (!query.empty() && lower(label + " " + keywords).find(query) == std::string::npos) return;
        searchLabels.push_back(label);
        searchActions.push_back(action);
    };
    add("TUTORIALS - Start here", "nav:page:6", "tutorial help learn guide start");
    add("BOARD - Arrivals and departures", "nav:page:1", "board flights arrivals departures strips");
    add("ATIS - Published reports", "nav:page:0", "atis weather report information");
    add("APPROACHES - Runways and charts", "nav:page:2", "approach runway charts ils ground");
    add("PLANNER - Build a flight plan", "nav:page:3", "planner route flight plan fpl");
    add("REPLAY - Watch a flight", "nav:page:4", "replay archive history");
    add("STATUS - System health", "nav:page:5", "status incidents maintenance issues");
    add("UPDATES - Version and notes", "nav:page:7", "update version whats new release");
    add("ACCOUNT - This PC's session", "nav:page:8", "account sign out session discord");
    add("CHAT - Community radio", "nav:page:10", "chat messages radio community");
    add("CENTRE - En-route view", "nav:page:11", "centre center enroute airspace");
    add("TRACKED - Most tracked", "nav:page:12", "tracked traffic aircraft");
    add("ONLINE ATCS - Controllers", "nav:page:13", "online atc controllers roster");
    add("AIRPORT OVERVIEW - Runways, frequencies, neighbouring towers, ATIS", "open:airport-overview", "airport overview frequencies tower twr runways atis regional");
    add("ATC DESK - The whole sector", "nav:page:21", "desk sector arrivals departures flow airspace");
    add("GROUND VIEW - Taxiways, gates, fuel, hangars", "nav:page:22", "ground layout taxiway gate stand fuel hangar apron");
    add("SHIFT - Report, history, traffic load, team", "nav:page:23", "shift report history rating load heatmap team");
    add("BROWSER - Web in the split pane", "nav:page:15", "browser youtube web");
    add("RADAR TOOLS - Sequence and watchlist", "nav:page:16", "radar tools sequence landing watchlist metar runway replay go around");
    add("SETTINGS - Radar and app", "settings:open", "settings preferences options audio");
    add("SHORTCUTS - Keyboard help", "help:shortcuts", "shortcuts keyboard keys help");
    add("MUTE ALERTS - Sound on or off", "alerts:mute", "mute sound audio alerts volume");
    if (!query.empty()) {
        size_t count = 0;
        const AirportPoint* airports = airportTable(count);
        for (size_t i = 0; i < count && searchActions.size() < 8; ++i) {
            const std::string code = airports[i].code;
            const std::string name = airports[i].name ? airports[i].name : "";
            if (lower(code + " " + name).find(query) == std::string::npos) continue;
            searchLabels.push_back(code + " - " + name);
            searchActions.push_back("airport:" + code);
        }
    }
    if (searchActions.empty()) {
        searchLabels.push_back("No match. Try a page, a callsign or an airport.");
        searchActions.push_back("");
    }
    searchIndex = std::clamp(searchIndex, 0, (int)searchActions.size() - 1);
}

void App::runSearchResult(int index) {
    if (index < 0 || index >= (int)searchActions.size()) return;
    const std::string action = searchActions[index];
    const std::string label = searchLabels[index];
    searchOpen = false;
    searchQuery.clear();
    focusField = 0;
    if (action.empty()) {
        invalidate();
        return;
    }
    handleAction(action);
    if (action.rfind("airport:", 0) == 0 && findAirport(action.substr(8))) {
        toastMessage(label + " selected.");
    }
    invalidate();
}

} // namespace atc
