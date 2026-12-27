#include "v101_pages.h"

#include <cmath>

namespace atc {
using namespace pages_detail;
using namespace v101ui;

void App::drawV101WhatIf(Rect content, const Snapshot&, const std::vector<v101::TrafficRow>& rows) {
    Rect cardRect(content.x, content.y, content.w, content.h);
    card(ui, cardRect);
    float y = cardRect.y + 12.0f;
    ui.text(Rect(cardRect.x + 14, y, cardRect.w - 28, 18), L"WHAT-IF VECTOR", palette::ACCENT, 9.6f, true, Align::Leading, true);
    y += 24.0f;
    const v101::TrafficRow* target = selectedRow(rows, selected);
    if (!target) {
        v101.whatIf.target.clear();
        line(ui, cardRect, y, "NO LIVE TRAFFIC. SELECT AN AIRCRAFT ON THE SCOPE FIRST.");
        return;
    }
    if (v101.whatIf.target != target->callsign) {
        v101.whatIf.target = target->callsign;
        v101.whatIf.heading = target->heading;
    }
    const int baseHeading = target->heading;
    if (v101.whatIf.heading < 0) v101.whatIf.heading = baseHeading;
    line(ui, cardRect, y, "AIRCRAFT " + target->callsign + "  ·  " + std::to_string(target->altitude) + " FT  ·  HDG " +
         std::to_string(baseHeading) + "  ·  " + std::to_string(target->speed) + " KT", palette::TEXT_COLOR, 9.2f, true);
    y += 4.0f;
    const int deltas[] = {-30, -10, 10, 30};
    float bx = cardRect.x + 14.0f;
    for (int delta : deltas) {
        Rect chip(bx, y, 62, 24);
        button(chip, (delta > 0 ? "+" : "") + std::to_string(delta), "v101:whatif:" + std::to_string(delta), false, true);
        bx += 68.0f;
    }
    Rect reset(bx + 6.0f, y, 70, 24);
    button(reset, "RESET", "v101:whatif:reset", false, true);
    Rect apply(bx + 82.0f, y, 74, 24);
    button(apply, "SET HDG " + std::to_string(v101.whatIf.heading), "v101:whatif:apply", true, true);
    y += 36.0f;
    const auto result = v101::whatIfVector(*target, rows, v101.whatIf.heading);
    const std::string summary = "PROPOSED HDG " + std::to_string(result.heading) + "  ·  WINDOW 90 S  ·  " +
        (result.hasMin ? "MIN CPA " + number(result.minNm, 1) + " NM" : std::string("NO CONFLICT")) +
        "  ·  " + std::to_string((int)result.conflicts.size()) + " CONFLICT(S)";
    line(ui, cardRect, y, summary, result.conflicts.empty() ? palette::SUCCESS : palette::WARNING, 9.4f, true);
    y += 6.0f;
    for (const auto& item : result.conflicts) {
        bool isNew = false;
        for (const auto& created : result.created) if (created.callsign == item.callsign) isNew = true;
        line(ui, cardRect, y, (isNew ? "NEW CONFLICT  " : "CONFLICT  ") + item.callsign + "  ·  " +
             number(item.nm, 1) + " NM  ·  " + std::to_string(item.seconds) + " S",
             isNew ? palette::DANGER : palette::WARNING, 9.6f, isNew);
    }
    for (const auto& resolved : result.resolved) {
        line(ui, cardRect, y, "RESOLVED  " + resolved + "  ·  NO LONGER IN CONFLICT WITH THIS HEADING",
             palette::SUCCESS, 9.2f, true);
    }
    if (result.conflicts.empty() && result.resolved.empty()) {
        line(ui, cardRect, y, "THIS VECTOR CREATES NO CONFLICT IN THE 90 SECOND WINDOW.");
    }
    y += 8.0f;
    line(ui, cardRect, y, "VECTOR POINTS " + number(target->x, 1) + "," + number(target->y, 1) + "  ->  " +
         number(result.endX, 1) + "," + number(result.endY, 1) + "  (90 S END POINT)", palette::FAINT, 8.4f);
}

bool App::handleV101WhatIf(const std::string& id) {
    auto snap = snapshot();
    const std::string arg = id.substr(12);
    const auto rows = v101::trafficFromAircraft(snap->aircraft);
    const auto* target = selectedRow(rows, selected);
    if (target) {
        const int base = v101.whatIf.heading < 0 ? target->heading : v101.whatIf.heading;
        if (arg == "reset") {
            v101.whatIf.heading = target->heading;
        } else if (arg == "apply") {
            const int heading = v101.whatIf.heading < 0 ? target->heading : v101.whatIf.heading;
            const double rad = (double)heading * 3.141592653589793 / 180.0;
            const double reach = 20.0 * v101::NM_UNITS;
            hdgTool = true;
            hdgAim = true;
            hdgAimX = (float)(target->x + std::sin(rad) * reach);
            hdgAimY = (float)(target->y - std::cos(rad) * reach);
            invalidate();
            return true;
        } else {
            try { v101.whatIf.heading = ((base + std::stoi(arg)) % 360 + 360) % 360; } catch (...) {}
        }
    }
    invalidate();
    return true;
}

}
