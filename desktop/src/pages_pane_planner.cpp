#include "pages_internal.h"

namespace atc {
using namespace pages_detail;

void App::drawFlightPlannerPage(const std::shared_ptr<Snapshot>& snap, Rect body) {
    auto panel = [&](Rect r, float radius = 10.0f) {
        ui.fill(r, palette::PANEL, radius);
        ui.stroke(r, palette::BORDER, 1.0f, radius);
    };
    ui.clip(body);
    const FlightPlanResult result = validateFlightPlan(planDraftFor(*this));
    const PlannerAirport* dep = findPlannerAirport(planDep);
    const PlannerAirport* arr = findPlannerAirport(planArr);
    float y = body.y + 2 - scrollPlanner;
    auto visible = [&](Rect r) { return r.bottom() > body.y && r.y < body.bottom(); };
    auto planRow = [&](const wchar_t* label, std::string& value, const char* placeholder,
                       const char* id, int fieldId) {
        Rect line(body.x, y, body.w, 30);
        if (visible(line)) {
            ui.text(Rect(body.x, y, 76, 30), label, palette::FAINT, 8.0f, true,
                    Align::Leading, true, false, Align::Center);
            field(Rect(body.x + 78, y, body.w - 78, 30), value, placeholder, id, fieldId, true);
        }
        y += 37;
    };
    auto planPair = [&](const wchar_t* leftLabel, std::string& leftValue, const char* leftPlaceholder,
                        const char* leftId, int leftFocus, const wchar_t* rightLabel,
                        std::string& rightValue, const char* rightPlaceholder,
                        const char* rightId, int rightFocus) {
        if (visible({body.x, y, body.w, 52})) {
            float col = (body.w - 8) / 2;
            ui.text(Rect(body.x, y, col, 12), leftLabel, palette::FAINT, 7.8f, true,
                    Align::Leading, true);
            ui.text(Rect(body.x + col + 8, y, col, 12), rightLabel, palette::FAINT, 7.8f, true,
                    Align::Leading, true);
            field(Rect(body.x, y + 15, col, 30), leftValue, leftPlaceholder, leftId, leftFocus, true);
            field(Rect(body.x + col + 8, y + 15, col, 30), rightValue, rightPlaceholder, rightId, rightFocus, true);
        }
        y += 56;
    };

    ui.text(Rect(body.x, y, body.w - 100, 18), L"FILE A REAL PLAN · SAME AIRPORTS AND FIXES AS THE WEB",
            palette::CYAN, 8.0f, true, Align::Leading, true);
    Rect mode(body.right() - 92, y - 3, 92, 24);
    if (visible(mode)) button(mode, planAirportIdent ? "ICAO CODES" : "FULL NAMES", "plan:mode", false, true);
    y += 25;
    ui.text(Rect(body.x, y, body.w, 24),
            utf8ToWide("Required fields match the website planner. The command is generated locally; nothing is filed until you paste it into ATC24 Discord."),
            palette::FAINT, 8.5f, false, Align::Leading, false, true);
    y += 27;

    planRow(L"IN-GAME", planIngameCallsign, "e.g. Delta-39W", "field:plan-ingame", 3);
    planRow(L"CALLSIGN", planCallsign, "e.g. DAL3454", "field:plan-callsign", 4);
    planRow(L"PILOT", planRobloxName, "Roblox name", "field:plan-pilot", 5);
    planRow(L"AIRCRAFT", planAircraft, "e.g. Airbus A320", "field:plan-aircraft", 6);
    planPair(L"RULES", planFlightRules, "IFR", "field:plan-rules", 7,
             L"FLIGHT LEVEL", planLevel, "060", "field:plan-level", 8);
    planPair(L"DEPARTURE", planDep, "IRFD", "field:plan-dep", 9,
             L"DEP RWY", planDepRunway, "25L", "field:plan-dep-rwy", 11);
    planPair(L"ARRIVAL", planArr, "IPPH", "field:plan-arr", 10,
             L"ARR RWY", planArrRunway, "15", "field:plan-arr-rwy", 12);

    if (visible({body.x, y, body.w, 28})) {
        std::string depInfo = dep
            ? (planDep + "  " + plannerAirportName(dep) + "  ·  RWYS " + [&] {
                std::string list;
                for (size_t i = 0; i < dep->runwayCount && i < 3; ++i) {
                    if (!list.empty()) list += ",";
                    list += dep->runways[i];
                }
                return list;
            }())
            : (planDep.empty() ? std::string("DEPARTURE NOT SET") : "UNKNOWN DEPARTURE " + planDep);
        std::string arrInfo = arr
            ? (planArr + "  " + plannerAirportName(arr) + "  ·  RWYS " + [&] {
                std::string list;
                for (size_t i = 0; i < arr->runwayCount && i < 3; ++i) {
                    if (!list.empty()) list += ",";
                    list += arr->runways[i];
                }
                return list;
            }())
            : (planArr.empty() ? std::string("ARRIVAL NOT SET") : "UNKNOWN ARRIVAL " + planArr);
        ui.text(Rect(body.x, y, body.w, 22), utf8ToWide(depInfo), dep ? palette::DIM : palette::DANGER, 8.0f, false, Align::Leading, true);
        ui.text(Rect(body.x, y + 10, body.w, 22), utf8ToWide(arrInfo), arr ? palette::DIM : palette::DANGER, 8.0f, false, Align::Leading, true);
    }
    y += 32;

    if (visible({body.x, y, body.w, 28})) {
        Rect searchLabel(body.x, y, 76, 24);
        ui.text(searchLabel, L"FIND FIX", palette::FAINT, 8.0f, true, Align::Leading, true, false, Align::Center);
        field(Rect(body.x + 78, y, body.w - 78, 28), planFixQuery, "Search real fixes (e.g. KNIFE)", "field:plan-fix", 13, true);
    }
    y += 35;
    if (!planFixQuery.empty()) {
        size_t fixCount = 0;
        const PlannerFix* fixes = plannerFixes(fixCount);
        const std::string query = upper(trim(planFixQuery));
        std::vector<const PlannerFix*> matches;
        for (size_t i = 0; i < fixCount && matches.size() < 5; ++i) {
            if (query == fixes[i].id || std::string(fixes[i].id).rfind(query, 0) == 0) matches.push_back(&fixes[i]);
        }
        if (matches.empty()) {
            for (size_t i = 0; i < fixCount && matches.size() < 5; ++i) {
                if (upper(fixes[i].id).find(query) != std::string::npos) matches.push_back(&fixes[i]);
            }
        }
        for (const auto* fix : matches) {
            Rect item(body.x, y, body.w, 27);
            if (visible(item)) {
                bool used = std::find(planFixes.begin(), planFixes.end(), std::string(fix->id)) != planFixes.end();
                ui.fill(item, used ? palette::PANEL_ALT : palette::PANEL, 5.0f);
                ui.text(Rect(item.x + 9, item.y, 70, item.h), utf8ToWide(fix->id), used ? palette::FAINT : palette::CYAN,
                        9.5f, true, Align::Leading, true, false, Align::Center);
                ui.text(Rect(item.x + 82, item.y, item.w - 92, item.h), utf8ToWide(std::string(fix->type ? fix->type : "fix") + (used ? "  ·  already added" : "  ·  add to route")),
                        palette::DIM, 8.0f, false, Align::Leading, true, false, Align::Center);
                hit(item, "plan:fix:" + std::string(fix->id));
            }
            y += 30;
        }
    }
    if (!planFixes.empty()) {
        ui.text(Rect(body.x, y, body.w, 14), utf8ToWide("ROUTE · " + std::to_string(planFixes.size()) + " WAYPOINTS"),
                palette::FAINT, 8.0f, true, Align::Leading, true);
        y += 17;
        for (size_t i = 0; i < planFixes.size(); ++i) {
            Rect item(body.x, y, body.w, 25);
            if (visible(item)) {
                ui.text(Rect(item.x, item.y, 24, item.h), utf8ToWide(std::to_string(i + 1)), palette::FAINT, 8.0f, false, Align::Leading, true, false, Align::Center);
                ui.text(Rect(item.x + 26, item.y, item.w - 154, item.h), utf8ToWide(planFixes[i]), palette::TEXT_COLOR, 9.0f, true, Align::Leading, true, false, Align::Center);
                if (i > 0) button(Rect(item.right() - 132, item.y + 2, 24, 21), "↑", "plan:moveup:" + std::to_string(i), false, true);
                if (i + 1 < planFixes.size()) button(Rect(item.right() - 104, item.y + 2, 24, 21), "↓", "plan:movedown:" + std::to_string(i), false, true);
                button(Rect(item.right() - 76, item.y + 2, 72, 21), "REMOVE", "plan:remove:" + std::to_string(i), false, true);
            }
            y += 28;
        }
    } else {
        ui.text(Rect(body.x, y, body.w, 16), L"No waypoints selected · the route will use the two runways only.",
                palette::FAINT, 8.0f, false, Align::Leading, true);
        y += 18;
    }

    Rect commandCard(body.x, y, body.w, 82);
    if (visible(commandCard)) {
        panel(commandCard, 8.0f);
        ui.text(Rect(commandCard.x + 11, commandCard.y + 7, commandCard.w - 22, 14), L"ATC24 DISCORD COMMAND", palette::FAINT, 7.8f, true, Align::Leading, true);
        std::string preview = result.ok ? result.command : "Complete the required fields to build the command.";
        ui.text(Rect(commandCard.x + 11, commandCard.y + 22, commandCard.w - 22, 52), utf8ToWide(preview),
                result.ok ? palette::TEXT_COLOR : palette::DIM, 8.0f, false, Align::Leading, true, true);
    }
    y += 90;
    if (!result.ok) {
        std::string message;
        for (size_t i = 0; i < std::min<size_t>(result.errors.size(), 2); ++i) {
            if (!message.empty()) message += "  ·  ";
            message += result.errors[i];
        }
        ui.text(Rect(body.x, y, body.w, 30), utf8ToWide(message), palette::WARNING, 8.0f, false, Align::Leading, true, true);
        y += 34;
    }
    if (visible({body.x, y, body.w, 32})) {
        Rect copy(body.x, y, 142, 30);
        button(copy, "COPY COMMAND", "plan:copy", result.ok, true, !result.ok);
        Rect clear(body.x + 150, y, 86, 30);
        button(clear, "CLEAR FIXES", "plan:clearfix", false, true);
        Rect web(body.x + 244, y, 132, 30);
        button(web, "OPEN WEB", "open:planner", false, true);
    }
    y += 40;

    // src/flightPlanner.js live session: START / PAUSE / END with exact
    // callsign matching against the live feed, then a Follow Flight view.
    Rect live(body.x, y, body.w, 128);
    if (visible(live)) {
        panel(live, 8.0f);
        ui.fill({live.x, live.y + 7, 3, 20}, palette::ACCENT, 1.5f);
        ui.text(Rect(live.x + 12, live.y + 7, 220, 20), L"LIVE SESSION", palette::TEXT_COLOR,
                10.5f, true, Align::Leading, true, false, Align::Center);
        const auto& session = extras.planner;
        const std::string liveCallsign = session.callsign.empty() ? upper(trim(planCallsign)) : session.callsign;
        ui.text(Rect(live.x + 136, live.y + 7, live.w - 148, 20),
                utf8ToWide(liveCallsign.empty() ? "No callsign" : liveCallsign + "  ·  " +
                           (session.ended ? "ENDED" : session.active ? (session.paused ? "PAUSED" : "FOLLOWING") : "READY")),
                session.active ? palette::CYAN : palette::FAINT, 8.6f, true, Align::Leading, true, false, Align::Center);
        if (!session.callsign.empty() && session.active) {
            wchar_t info[128];
            swprintf(info, 128, L"%d ft · %d kt · HDG %03d · next %d/%d · %.0f%%",
                     session.altitude, session.speed, session.heading,
                     std::min((int)planFixes.size(), session.fixIndex + 1), (int)planFixes.size(), session.progress * 100.0f);
            ui.text(Rect(live.x + 12, live.y + 34, live.w - 24, 18), info, palette::DIM, 8.8f, false,
                    Align::Leading, true);
        } else {
            ui.text(Rect(live.x + 12, live.y + 34, live.w - 24, 18),
                    L"The session follows the exact callsign on the live feed and keeps the planned fixes.",
                    palette::FAINT, 8.4f, false, Align::Leading, true);
        }
        button(Rect(live.x + 12, live.y + 66, 104, 28), session.active ? "RESTART" : "START SESSION",
               "plan:live:start", false, true);
        button(Rect(live.x + 124, live.y + 66, 90, 28), session.paused ? "RESUME" : "PAUSE",
               "plan:live:pause", false, true, !session.active);
        button(Rect(live.x + 222, live.y + 66, 80, 28), "END", "plan:live:end", false, true, !session.active);
        button(Rect(live.x + 310, live.y + 66, 124, 28), "FOLLOW ON RADAR", "plan:live:radar",
               !session.matchedKey.empty(), true, session.matchedKey.empty());
        ui.text(Rect(live.x + 12, live.y + 102, live.w - 24, 18),
                session.active ? (session.matchedKey.empty() ? L"Waiting for the callsign on the feed..." : L"FOLLOW FLIGHT tab keeps the strip and route progress.")
                               : L"START uses the CALLSIGN field above, exactly like the website.",
                session.active && session.matchedKey.empty() ? palette::WARNING : palette::FAINT, 7.8f, false,
                Align::Leading, true);
    }
    y += 138;

    float total = (y + scrollPlanner) - body.y;
    scrollPlanner = std::clamp(scrollPlanner, 0.0f, std::max(0.0f, total - body.h));
    ui.clipPop();
}

void App::drawReplayArchivePage(const std::shared_ptr<Snapshot>& snap, Rect body) {
    auto panel = [&](Rect r, float radius = 10.0f) {
        ui.fill(r, palette::PANEL, radius);
        ui.stroke(r, palette::BORDER, 1.0f, radius);
    };
    // The archive list is a signed-in read. Retry it when a sign-in or a
    // network failure leaves the page empty, instead of showing "no
    // recordings" forever until the app restarts.
    if (snap->signedIn && !replayGlobalMode &&
        (!replayListRequested || (snap->replays.empty() && GetTickCount() - replayListAt > 5000))) {
        replayListRequested = true;
        replayListAt = GetTickCount();
        postCommand("replaylist");
    }
    // Mode switch: recent archive list or a global date/hour/minute
    // window (same contract as the website's GLOBAL REPLAY bar).
    button(Rect(body.x, body.y, 82, 28), "RECENT", "replay:mode:local", !replayGlobalMode, true);
    button(Rect(body.x + 88, body.y, 82, 28), "GLOBAL", "replay:mode:global", replayGlobalMode, true);
    button(Rect(body.right() - 84, body.y, 84, 28), "REFRESH", "replay:list", false, true);
    float listTop = body.y + 38.0f;
    if (replayGlobalMode) {
        ui.text(Rect(body.x, listTop + 6, 34, 22), L"DATE", palette::DIM, 8.5f, true, Align::Leading, true);
        field(Rect(body.x + 38, listTop + 3, 96, 26), replayDate, "today", "field:replay-date", 50, false);
        ui.text(Rect(body.x + 144, listTop + 6, 24, 20), L"HH", palette::DIM, 8.5f, true, Align::Leading, true);
        field(Rect(body.x + 166, listTop + 3, 34, 26), replayHour, "00", "field:replay-hour", 51, false);
        ui.text(Rect(body.x + 208, listTop + 6, 28, 20), L"MM", palette::DIM, 8.5f, true, Align::Leading, true);
        field(Rect(body.x + 232, listTop + 3, 34, 26), replayMinute, "00", "field:replay-minute", 52, false);
        const int presets[] = {60, 180, 360, 720, 1440};
        const char* presetLabels[] = {"1H", "3H", "6H", "12H", "24H"};
        const bool stackPresets = body.w < 620.0f;
        float px = stackPresets ? body.x : body.x + 280.0f;
        const float presetY = stackPresets ? listTop + 33.0f : listTop + 3.0f;
        for (int i = 0; i < 5; ++i) {
            std::string presetId = "replay:gwindow:" + std::to_string(presets[i]);
            button(Rect(px, presetY, 40, 26), presetLabels[i], presetId,
                   replayWindowSel == std::to_string(presets[i]), true);
            px += 44.0f;
        }
        const float loadX = stackPresets ? body.x + 224.0f : body.right() - 76.0f;
        button(Rect(loadX, presetY, 76, 26), "LOAD", "replay:gload", true, true);
        listTop += stackPresets ? 68.0f : 38.0f;
        std::string info = snap->replayGlobalLabel.empty()
            ? std::string("Local date/hour window  ·  max 24 h  ·  archive deleted after 24 h")
            : (snap->replayGlobalLabel + "  ·  local time  ·  max 24 h  ·  archive deleted after 24 h");
        ui.text(Rect(body.x, listTop, body.w, 14), ui.ellipsis(utf8ToWide(info), body.w, 8.5f, false, true),
                palette::FAINT, 8.5f, false, Align::Leading, true);
        listTop += 18.0f;
    }
    const float cardH = 190.0f;
    const float cardTop = body.bottom() - cardH - 4.0f;
    const float listBottom = replaySelected.empty() ? body.bottom() : cardTop;
    if (!snap->signedIn) {
        ui.text(Rect(body.x, listTop + 8, body.w, 44),
                L"Sign in to load the replay archive. Recordings play from this PC or from the website.",
                palette::WARNING, 10.0f, false, Align::Leading, false, true);
    } else if (snap->replays.empty()) {
        ui.text(Rect(body.x, listTop + 8, body.w, 44),
                snap->replayError.empty()
                    ? (replayGlobalMode
                           ? L"No flights in this window. Pick a date, hour and window, then press LOAD."
                           : L"No recorded flights yet. Recordings appear here once a radar scope has been open.")
                    : L"The replay archive could not be read. The REFRESH button retries.",
                snap->replayError.empty() ? palette::DIM : palette::WARNING,
                10.0f, false, Align::Leading, false, true);
        if (!snap->replayError.empty()) {
            ui.text(Rect(body.x, listTop + 50, body.w, 22), utf8ToWide(snap->replayError),
                    palette::FAINT, 8.5f, false, Align::Leading, true);
        }
    }
    ui.clip(Rect(body.x, listTop, body.w, std::max(10.0f, listBottom - listTop)));
    float y = listTop - scrollReplay;
    for (const auto& flight : snap->replays) {
        Rect row(body.x, y, body.w, 58);
        if (row.bottom() > listTop && row.y < listBottom) {
            bool selected = flight.callsign == replaySelected;
            ui.fill(row, selected ? palette::PANEL_ALT : palette::PANEL, 7.0f);
            ui.stroke(row, selected ? palette::ACCENT.withAlpha(0.65f) : palette::BORDER, 1.0f, 7.0f);
            const std::string shownName = flight.editedCallsign.empty() ? flight.callsign : flight.editedCallsign;
            ui.text(Rect(row.x + 10, row.y + 8, 150, 18),
                    ui.ellipsis(utf8ToWide(shownName + (flight.editedCallsign.empty() ? "" : "  (" + flight.callsign + ")")), 150.0f, 10.5f, true, false),
                    palette::TEXT_COLOR, 10.5f, true, Align::Leading, false);
            std::string routeLine = (flight.dep.empty() ? "----" : flight.dep) + " → " + (flight.arr.empty() ? "----" : flight.arr);
            if (!flight.depRunway.empty()) routeLine += "  DEP " + flight.depRunway;
            if (!flight.arrRunway.empty()) routeLine += "  ARR " + flight.arrRunway;
            if (flight.altitudeOffset != 0) routeLine += "  ALT " + std::string(flight.altitudeOffset >= 0 ? "+" : "") + std::to_string(flight.altitudeOffset);
            ui.text(Rect(row.x + 10, row.y + 28, body.w - 140, 16),
                    ui.ellipsis(utf8ToWide(routeLine), std::max(120.0f, body.w - 150.0f), 8.5f, false, true),
                    palette::CYAN, 8.5f, false, Align::Leading, true);
            ui.text(Rect(row.right() - 120, row.y + 8, 110, 16), utf8ToWide(flight.aircraft), palette::DIM, 8.5f, false, Align::Trailing, true);
            ui.text(Rect(row.right() - 120, row.y + 26, 110, 16),
                    utf8ToWide(std::to_string(flight.samples) + " samples · " + wideToUtf8(shortTime(flight.lastTs))),
                    palette::FAINT, 8.0f, false, Align::Trailing, true);
            const long long rowFrom = flight.from > 0 && flight.to > 0 ? flight.from : 0;
            const long long rowTo = rowFrom > 0 ? flight.to : 0;
            hit(row, "replay:load:" + flight.callsign + "|" + std::to_string(rowFrom) + "|" + std::to_string(rowTo));
        }
        y += 64;
    }
    ui.clipPop();
    float maxScroll = std::max(0.0f, snap->replays.size() * 64.0f - std::max(40.0f, listBottom - listTop) + 8);
    scrollReplay = std::clamp(scrollReplay, 0.0f, maxScroll);
    const std::string wantKey = replaySelected + "|" + std::to_string(replaySelFrom) + "|" + std::to_string(replaySelTo);
    const bool replayReady = !replaySelected.empty() && !snap->replay.points.empty()
        && snap->replay.callsign == replaySelected
        && snap->replayRequestKey == wantKey && snap->replayReadyKey == wantKey;
    const bool replayFailed = !replaySelected.empty() && !replayReady
        && snap->replayRequestKey == wantKey && snap->replayReadyKey != wantKey;
    if (replayReady) {
        Rect card(body.x, cardTop, body.w, cardH);
        panel(card, 8.0f);
        const std::string replayName = snap->replay.displayCallsign.empty() ? snap->replay.callsign : snap->replay.displayCallsign;
        ui.text(Rect(card.x + 12, card.y + 8, card.w - 240, 18),
                ui.ellipsis(utf8ToWide(replayName + "  ·  " + snap->replay.aircraft),
                            card.w - 240.0f, 11.0f, true, false),
                palette::TEXT_COLOR, 11.0f, true, Align::Leading, true);
        button(Rect(card.right() - 204, card.y + 6, 96, 22), "2 MIN", "replay:window:2", extras.replayMinutes == 2, true);
        button(Rect(card.right() - 102, card.y + 6, 90, 22), "FULL", "replay:window:0", extras.replayMinutes == 0, true);
        const auto points = replayWindow(snap->replay, extras.replayMinutes);
        std::string rwyLine = snap->replay.dep + " → " + snap->replay.arr;
        if (!snap->replay.depRunway.empty()) rwyLine += "  ·  DEP RWY " + snap->replay.depRunway;
        if (!snap->replay.arrRunway.empty()) rwyLine += "  ·  ARR RWY " + snap->replay.arrRunway;
        if (snap->replay.altitudeOffset != 0) rwyLine += "  ·  ALT " + std::string(snap->replay.altitudeOffset >= 0 ? "+" : "") + std::to_string(snap->replay.altitudeOffset) + " ft";
        ui.text(Rect(card.x + 12, card.y + 26, card.w - 24, 14),
                utf8ToWide(rwyLine + "  ·  " + std::to_string(points.size()) + " points" +
                           (extras.replayMinutes > 0
                                ? (extras.replayMinutes >= 60
                                    ? "  ·  last " + std::to_string(extras.replayMinutes / 60) + " h"
                                    : "  ·  last " + std::to_string(extras.replayMinutes) + " min")
                                : std::string("  ·  full archive"))),
                palette::DIM, 9.0f, false, Align::Leading, true);
        // Same track the scope draws, scaled into the card. This is the
        // native answer to the website's replay mini-map: a click shows
        // the recording even when the page is not split next to the radar.
        double minX = points.front().x, maxX = minX, minY = points.front().y, maxY = minY;
        for (const auto& point : points) {
            minX = std::min(minX, point.x);
            maxX = std::max(maxX, point.x);
            minY = std::min(minY, point.y);
            maxY = std::max(maxY, point.y);
        }
        Rect map(card.x + 12, card.y + 46, card.w - 24, 46);
        ui.fill(map, palette::DEEP.withAlpha(0.75f), 5.0f);
        const double spanX = std::max(1e-6, maxX - minX);
        const double spanY = std::max(1e-6, maxY - minY);
        const double scale = std::min((map.w - 16) / spanX, (map.h - 12) / spanY);
        const double offsetX = map.x + (map.w - spanX * scale) * 0.5;
        const double offsetY = map.y + (map.h - spanY * scale) * 0.5;
        auto place = [&](const ReplayPoint& point) {
            return std::pair<float, float>{
                (float)(offsetX + (point.x - minX) * scale),
                (float)(offsetY + (maxY - point.y) * scale)};
        };
        const long long spanTs = points.back().ts - points.front().ts;
        for (size_t i = 1; i < points.size(); ++i) {
            auto a = place(points[i - 1]);
            auto b = place(points[i]);
            const float t = spanTs > 0
                ? (float)((double)(points[i].ts - points.front().ts) / (double)spanTs)
                : (float)i / (float)points.size();
            ui.line(a.first, a.second, b.first, b.second,
                    palette::ACCENT.withAlpha(t <= replayProgress ? 0.9f : 0.25f), 1.4f);
        }
        auto at = place(replayPointAt(points, replayProgress));
        ui.circle(at.first, at.second, 4.0f, palette::ACCENT, true);
        button(Rect(card.x + 12, card.y + 100, 138, 26), replayOnScope ? "HIDE ON SCOPE" : "SHOW ON SCOPE", "replay:scope", true, true);
        button(Rect(card.x + 158, card.y + 100, 96, 26), "OPEN WEB", "open:replayweb", false, true);
        // Controller edit form: callsign and altitude offset for the
        // loaded flight (same POST as the website's EDIT panel). Seed the
        // drafts from the server values once per loaded recording.
        const std::string seedKey = replaySelected + "|" + std::to_string(snap->replay.points.back().ts) + "|" +
                                    std::to_string(snap->replay.altitudeOffset) + "|" + snap->replay.editedCallsign;
        if (!replaySelected.empty() && snap->replay.callsign == replaySelected && replayEditSeeded != seedKey) {
            replayEditSeeded = seedKey;
            replayEditCallsign = snap->replay.editedCallsign;
            replayEditAlt = snap->replay.altitudeOffset != 0 ? std::to_string(snap->replay.altitudeOffset) : std::string();
        }
        ui.text(Rect(card.x + 12, card.y + 143, 34, 18), L"EDIT", palette::DIM, 8.5f, true, Align::Leading, true);
        field(Rect(card.x + 50, card.y + 138, 122, 26), replayEditCallsign, "callsign", "field:replay-edit-callsign", 53, false);
        field(Rect(card.x + 178, card.y + 138, 62, 26), replayEditAlt, "+ft", "field:replay-edit-alt", 54, false);
        button(Rect(card.x + 246, card.y + 138, 62, 26), "SAVE", "replay:edit-save", true, true);
        button(Rect(card.x + 312, card.y + 138, 58, 26), "CLEAR", "replay:edit-clear", false, true);
    } else if (!replaySelected.empty()) {
        Rect card(body.x, cardTop, body.w, cardH);
        panel(card, 8.0f);
        if (replayFailed) {
            ui.text(Rect(card.x + 12, card.y + 10, card.w - 24, 18),
                    ui.ellipsis(utf8ToWide("COULD NOT LOAD " + replaySelected), card.w - 24.0f, 11.0f, true, false),
                    palette::DANGER, 11.0f, true, Align::Leading, true);
            ui.text(Rect(card.x + 12, card.y + 34, card.w - 24, 48),
                    utf8ToWide(snap->replayError.empty()
                                   ? "The recording could not be loaded. Select the flight again to retry."
                                   : snap->replayError),
                    palette::WARNING, 9.0f, false, Align::Leading, true, true);
            ui.text(Rect(card.x + 12, card.y + 90, card.w - 24, 32),
                    L"SAVE and CLEAR stay off until a complete flight is loaded.",
                    palette::FAINT, 8.5f, false, Align::Leading, true);
        } else {
            ui.text(Rect(card.x + 12, card.y + 10, card.w - 24, 18),
                    ui.ellipsis(utf8ToWide("LOADING " + replaySelected), card.w - 24.0f, 11.0f, true, false),
                    palette::CYAN, 11.0f, true, Align::Leading, true);
            ui.text(Rect(card.x + 12, card.y + 34, card.w - 24, 32),
                    L"Fetching the selected time range. SAVE and CLEAR unlock when it arrives.",
                    palette::DIM, 9.0f, false, Align::Leading, true, true);
        }
        ui.text(Rect(card.x + 12, card.y + 143, 34, 18), L"EDIT", palette::FAINT, 8.5f, true, Align::Leading, true);
        button(Rect(card.x + 246, card.y + 138, 62, 26), "SAVE", "replay:edit-save", false, true, true);
        button(Rect(card.x + 312, card.y + 138, 58, 26), "CLEAR", "replay:edit-clear", false, true, true);
    } else if (!snap->replayError.empty()) {
        ui.text(Rect(body.x, body.bottom() - 46, body.w, 30), utf8ToWide(snap->replayError),
                palette::WARNING, 9.0f, false, Align::Leading, true);
    }
}

} // namespace atc
