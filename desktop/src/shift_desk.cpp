#include "app.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <ctime>

namespace atc {
namespace {

std::string reportNowText(long long value) {
    return parity::isoUtc(value);
}

} // namespace

void App::drawShiftDesk(Rect body) {
    auto snap = snapshot();
    const long long now = (long long)std::time(nullptr);
    const auto report = parity::buildShiftReport(airport, snap->user.displayName(),
                                                 parity.sessionStartedAt > 0 ? parity.sessionStartedAt : now,
                                                 now, (int)parity.seenTraffic.size(), parity.landings,
                                                 parity.departures, parity.events);
    const auto rating = parity::scorePositionSession(airport, report.startedAt, now,
                                                     (int)parity.seenTraffic.size(), parity.landings,
                                                     parity.departures, parity.events);

    float y = body.y;
    const char* tabs[] = {"REPORT", "HISTORY", "LOAD", "TEAM"};
    float x = body.x;
    for (int i = 0; i < 4; ++i) {
        const float width = ui.textWidth(utf8ToWide(tabs[i]), 8.4f, true, false) + 28.0f;
        Rect tab(x, y, width, 30);
        const bool active = parity.shiftTab == i;
        ui.fill(tab, active ? palette::ACCENT.withAlpha(0.20f) : palette::CONTROL, 5.0f);
        ui.stroke(tab, active ? palette::ACCENT.withAlpha(0.55f) : palette::BORDER, 1.0f, 5.0f);
        ui.text(tab, utf8ToWide(tabs[i]), active ? palette::TEXT_COLOR : palette::DIM, 8.4f, true,
                Align::Center, false, false, Align::Center);
        hit(tab, "shift:tab:" + std::to_string(i));
        x += width + 5.0f;
    }
    ui.text(Rect(body.x, y, body.w, 30), utf8ToWide("SHIFT  ·  " + upper(airport)),
            palette::FAINT, 8.2f, true, Align::Trailing, true, false, Align::Center);
    y += 40;

    if (parity.shiftTab == 0) {
        Rect summary(body.x, y, body.w, 118);
        ui.fill(summary, palette::PANEL, 9.0f);
        ui.stroke(summary, palette::BORDER, 1.0f, 9.0f);
        ui.fill({summary.x, summary.y, 4, summary.h}, palette::CYAN, 2.0f);
        ui.text(Rect(summary.x + 18, summary.y + 12, summary.w - 36, 20),
                L"ATC24 RADAR SHIFT REPORT", palette::CYAN, 12.0f, true, Align::Leading, true);
        ui.text(Rect(summary.x + 18, summary.y + 38, summary.w - 36, 18),
                utf8ToWide("Station " + report.station + "  ·  Controller " + report.controller),
                palette::TEXT_COLOR, 9.2f, false, Align::Leading, true);
        ui.text(Rect(summary.x + 18, summary.y + 58, summary.w - 36, 18),
                utf8ToWide("Period " + reportNowText(report.startedAt) + " to " + reportNowText(report.endedAt)),
                palette::DIM, 8.8f, false, Align::Leading, true);
        ui.text(Rect(summary.x + 18, summary.y + 78, summary.w - 36, 18),
                utf8ToWide("Duration " + parity::formatShiftDuration(report.durationSeconds) +
                           "  ·  Traffic " + std::to_string(report.trafficCount) +
                           "  ·  Landings " + std::to_string(report.landings) +
                           "  ·  Departures " + std::to_string(report.departures) +
                           "  ·  Events " + std::to_string(report.events.size())),
                palette::SUCCESS, 8.8f, true, Align::Leading, true);
        y += 128;

        button(Rect(body.x, y, 160, 30), "DOWNLOAD PNG", "shift:report:png", true, false);
        button(Rect(body.x + 168, y, 160, 30), "DOWNLOAD PDF", "shift:report:pdf", false, false);
        button(Rect(body.x + 336, y, 190, 30), "END SESSION & SAVE", "shift:session:end", false, false);
        if (!parity.lastReportPath.empty()) {
            ui.text(Rect(body.x + 536, y, body.w - 536, 30), utf8ToWide(parity.lastReportPath),
                    palette::FAINT, 7.6f, false, Align::Leading, true, false, Align::Center);
        }
        if (!parity.lastReportError.empty()) {
            ui.text(Rect(body.x, y + 34, body.w, 18), utf8ToWide(parity.lastReportError),
                    palette::DANGER, 8.0f, true, Align::Leading, true);
        }
        y += 42;

        Rect card(body.x, y, body.w, body.bottom() - y - 8);
        ui.fill(card, palette::PANEL, 9.0f);
        ui.stroke(card, palette::BORDER, 1.0f, 9.0f);
        const auto lines = parity::shiftReportLines(report);
        float ly = card.y + 12;
        for (size_t i = 0; i < lines.size() && ly < card.bottom() - 14; ++i) {
            ui.text(Rect(card.x + 16, ly, card.w - 32, 20), utf8ToWide(lines[i]),
                    i == 0 ? palette::CYAN : (i <= 6 ? palette::TEXT_COLOR : palette::DIM),
                    i == 0 ? 11.0f : 8.8f, i == 0, Align::Leading, true);
            ly += 20;
        }
    } else if (parity.shiftTab == 1) {
        Rect current(body.x, y, body.w, 92);
        ui.fill(current, palette::PANEL, 9.0f);
        ui.stroke(current, palette::BORDER, 1.0f, 9.0f);
        ui.text(Rect(current.x + 18, current.y + 12, 120, 42), utf8ToWide(std::to_string(rating.score)),
                palette::CYAN, 26.0f, true, Align::Leading, true);
        ui.text(Rect(current.x + 18, current.y + 54, 120, 20), utf8ToWide("GRADE " + rating.grade),
                palette::SUCCESS, 9.0f, true, Align::Leading, true);
        ui.text(Rect(current.x + 150, current.y + 14, current.w - 170, 18), L"CURRENT SESSION",
                palette::FAINT, 8.0f, true, Align::Leading, true);
        ui.text(Rect(current.x + 150, current.y + 34, current.w - 170, 44), utf8ToWide(rating.summary),
                palette::TEXT_COLOR, 9.0f, false, Align::Leading, true);
        y += 102;

        if (GetTickCount() - parity.historyAt > 2000) {
            parity.historyAt = GetTickCount();
            parity.historyCache = parity::loadPositionHistory(appDataFile(L"position_history.tsv"));
        }
        const auto& history = parity.historyCache;
        ui.text(Rect(body.x, y, body.w, 18), utf8ToWide("SAVED POSITIONS  ·  " + std::to_string(history.size())),
                palette::ACCENT, 8.4f, true, Align::Leading, true);
        y += 24;
        if (history.empty()) {
            ui.text(Rect(body.x, y + 12, body.w, 24),
                    L"No finished sessions yet. End a session to save its rating here.",
                    palette::DIM, 9.4f, false, Align::Leading, true);
        }
        ui.clip(Rect(body.x, y, body.w, body.bottom() - y - 8));
        for (const auto& entry : history) {
            Rect row(body.x, y, body.w, 54);
            if (row.y + row.h > body.y && row.y < body.bottom()) {
                ui.fill(row, palette::PANEL_SOFT, 7.0f);
                ui.stroke(row, palette::BORDER, 1.0f, 7.0f);
                ui.text(Rect(row.x + 12, row.y + 8, 54, 36), utf8ToWide(std::to_string(entry.score)),
                        palette::CYAN, 18.0f, true, Align::Leading, true);
                ui.text(Rect(row.x + 68, row.y + 8, row.w - 80, 18),
                        utf8ToWide(entry.station + "  ·  " + entry.grade + "  ·  " +
                                   parity::formatShiftDuration(entry.durationSeconds) + "  ·  " +
                                   reportNowText(entry.endedAt)),
                        palette::TEXT_COLOR, 8.8f, true, Align::Leading, true);
                ui.text(Rect(row.x + 68, row.y + 27, row.w - 80, 20), utf8ToWide(entry.summary),
                        palette::DIM, 8.2f, false, Align::Leading, true);
            }
            y += 60;
        }
        ui.clipPop();
    } else if (parity.shiftTab == 2) {
        const auto load = parity::buildHourlyLoad(parity.loadSamples);
        ui.text(Rect(body.x, y, body.w, 20), L"TRAFFIC LOAD  ·  HOURLY (UTC)",
                palette::ACCENT, 9.0f, true, Align::Leading, true);
        y += 24;
        ui.text(Rect(body.x, y, body.w, 18), utf8ToWide(load.summary),
                load.observedHours ? palette::TEXT_COLOR : palette::DIM, 8.8f, false, Align::Leading, true);
        y += 28;
        const float gap = 6.0f;
        const float cellW = (body.w - gap * 5.0f) / 6.0f;
        const float cellH = 58.0f;
        for (int hour = 0; hour < 24; ++hour) {
            const int col = hour % 6;
            const int row = hour / 6;
            Rect cell(body.x + col * (cellW + gap), y + row * (cellH + gap), cellW, cellH);
            const auto& bucket = load.hours[hour];
            Color fill = palette::PANEL_SOFT;
            if (bucket.samples) {
                if (bucket.level <= 1) fill = palette::CYAN.withAlpha(0.16f);
                else if (bucket.level == 2) fill = palette::CYAN.withAlpha(0.30f);
                else if (bucket.level == 3) fill = palette::WARNING.withAlpha(0.34f);
                else if (bucket.level == 4) fill = palette::WARNING.withAlpha(0.52f);
                else fill = palette::DANGER.withAlpha(0.55f);
            }
            ui.fill(cell, fill, 6.0f);
            ui.stroke(cell, hour == load.calmestHour ? palette::SUCCESS
                          : hour == load.busiestHour ? palette::DANGER : palette::BORDER,
                      1.0f, 6.0f);
            ui.text(Rect(cell.x + 8, cell.y + 6, cell.w - 16, 16), utf8ToWide(bucket.label + ":00"),
                    palette::TEXT_COLOR, 8.2f, true, Align::Leading, true);
            char value[32];
            std::snprintf(value, sizeof(value), bucket.samples ? "%.1f" : "—", bucket.average);
            ui.text(Rect(cell.x + 8, cell.y + 24, cell.w - 16, 22), utf8ToWide(value),
                    palette::TEXT_COLOR, 13.0f, true, Align::Leading, true);
            ui.text(Rect(cell.x + 8, cell.y + 44, cell.w - 16, 12),
                    utf8ToWide("peak " + std::to_string(bucket.peak)), palette::FAINT, 7.2f,
                    false, Align::Leading, true);
        }
        y += 4 * (cellH + gap) + 8;
        if (load.calmestHour >= 0) {
            ui.text(Rect(body.x, y, body.w, 20),
                    utf8ToWide("CALMEST HOUR  " + load.hours[load.calmestHour].label +
                               ":00 UTC  ·  " + std::to_string(load.hours[load.calmestHour].average) +
                               " aircraft avg"),
                    palette::SUCCESS, 9.0f, true, Align::Leading, true);
        }
    } else {
        Rect room(body.x, y, body.w, 92);
        ui.fill(room, palette::PANEL, 9.0f);
        ui.stroke(room, palette::BORDER, 1.0f, 9.0f);
        ui.text(Rect(room.x + 16, room.y + 12, room.w - 32, 20),
                utf8ToWide("TEAM ROOM  ·  " + parity::teamRoomCode(airport)),
                palette::ACCENT, 10.0f, true, Align::Leading, true);
        ui.text(Rect(room.x + 16, room.y + 36, room.w - 32, 18),
                L"Two windows on this PC share the room file. TOWER works airborne traffic; GROUND works the surface.",
                palette::DIM, 8.6f, false, Align::Leading, true);
        button(Rect(room.x + 16, room.y + 58, 120, 26), parity.teamJoined ? "LEAVE" : "JOIN",
               parity.teamJoined ? "shift:team:leave" : "shift:team:join", !parity.teamJoined, true);
        button(Rect(room.x + 144, room.y + 58, 190, 26), "OPEN SECOND WINDOW", "shift:team:open", false, true);
        if (!parity.teamError.empty()) {
            ui.text(Rect(room.x + 344, room.y + 62, room.w - 360, 18), utf8ToWide(parity.teamError),
                    palette::DANGER, 8.0f, true, Align::Leading, true);
        }
        y += 102;

        if (GetTickCount() - parity.teamRefreshAt > 2000) {
            parity.teamRefreshAt = GetTickCount();
            refreshTeam();
        }
        const auto members = parity.teamMembers;
        ui.text(Rect(body.x, y, body.w, 18), utf8ToWide("CONTROLLERS  ·  " + std::to_string(members.size())),
                palette::FAINT, 8.2f, true, Align::Leading, true);
        y += 22;
        for (const auto& member : members) {
            Rect row(body.x, y, body.w, 34);
            ui.fill(row, member.id == parity.teamId ? palette::ACCENT.withAlpha(0.12f) : palette::PANEL_SOFT, 6.0f);
            ui.text(Rect(row.x + 12, row.y, 180, row.h), utf8ToWide(member.name),
                    palette::TEXT_COLOR, 9.0f, true, Align::Leading, true, false, Align::Center);
            ui.text(Rect(row.x + 200, row.y, 100, row.h), utf8ToWide(member.role),
                    member.role == "TOWER" ? palette::CYAN : member.role == "GROUND" ? palette::WARNING : palette::DIM,
                    8.6f, true, Align::Leading, true, false, Align::Center);
            ui.text(Rect(row.x + 310, row.y, row.w - 322, row.h),
                    utf8ToWide(member.id == parity.teamId ? "THIS WINDOW" : "SHARED ROOM"),
                    palette::FAINT, 7.8f, false, Align::Leading, true, false, Align::Center);
            y += 38;
        }
        if (members.empty()) {
            ui.text(Rect(body.x, y + 6, body.w, 20), L"No controller in the room yet.",
                    palette::DIM, 9.0f, false, Align::Leading, true);
            y += 28;
        }

        std::string myRole;
        for (const auto& member : members) if (member.id == parity.teamId) myRole = member.role;
        y += 8;
        ui.text(Rect(body.x, y, body.w, 18),
                utf8ToWide("MY TASKS" + (myRole.empty() ? std::string() : "  ·  " + myRole)),
                palette::ACCENT, 8.4f, true, Align::Leading, true);
        y += 22;
        int shown = 0;
        for (const auto& ac : snap->aircraft) {
            if (shown >= 10) break;
            const bool ground = ac.ground;
            if (myRole == "TOWER" && ground) continue;
            if (myRole == "GROUND" && !ground) continue;
            Rect row(body.x, y, body.w, 30);
            ui.fill(row, palette::PANEL_SOFT, 5.0f);
            ui.text(Rect(row.x + 10, row.y, 120, row.h), utf8ToWide(ac.callsign.empty() ? ac.key : ac.callsign),
                    palette::TEXT_COLOR, 8.8f, true, Align::Leading, true, false, Align::Center);
            ui.text(Rect(row.x + 136, row.y, row.w - 146, row.h), utf8ToWide(parity::teamTaskText(ac)),
                    palette::DIM, 8.4f, false, Align::Leading, true, false, Align::Center);
            y += 34;
            ++shown;
        }
        if (!shown) {
            ui.text(Rect(body.x, y + 4, body.w, 20),
                    myRole.empty() ? L"Join the room to see your task list." : L"No task for this role in the current feed.",
                    palette::DIM, 8.8f, false, Align::Leading, true);
        }
    }
}

} // namespace atc
