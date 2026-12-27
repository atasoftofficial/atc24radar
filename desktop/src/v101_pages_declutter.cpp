#include "v101_pages.h"

namespace atc {
using namespace pages_detail;
using namespace v101ui;

void App::drawV101Declutter(Rect content, const Snapshot&, const std::vector<v101::TrafficRow>& rows) {
    Rect cardRect(content.x, content.y, content.w, content.h);
    card(ui, cardRect);
    float y = cardRect.y + 12.0f;
    ui.text(Rect(cardRect.x + 14, y, cardRect.w - 28, 18), L"SMART DECLUTTER", palette::ACCENT, 9.6f, true, Align::Leading, true);
    y += 24.0f;
    Rect toggle(cardRect.x + 14.0f, y, 130, 26);
    button(toggle, v101.declutter.enabled ? "AUTO: ON" : "AUTO: OFF", "v101:declutter:toggle", true, true);
    y += 34.0f;
    const auto state = v101::declutterState(targetRange, (int)rows.size());
    const auto effective = v101.declutter.enabled ? state : v101::DeclutterState{};
    line(ui, cardRect, y, "RANGE " + number(targetRange, 0) + " NM  ·  TRAFFIC " + std::to_string(rows.size()) +
         "  ·  LEVEL " + effective.level, palette::TEXT_COLOR, 9.4f, true);
    line(ui, cardRect, y, "TYPE " + std::string(effective.showType ? "SHOWN" : "HIDDEN") + "  ·  SPEED " +
         (effective.showSpeed ? "SHOWN" : "HIDDEN") + "  ·  ALTITUDE " + (effective.showAltitude ? "SHOWN" : "HIDDEN") +
         "  ·  TAG HIDING " + (effective.hideTags ? "ON" : "OFF"), palette::DIM, 8.8f);
    y += 8.0f;
    int shown = 0;
    std::string wanted = selected;
    for (char& c : wanted) {
        if (c >= 'a' && c <= 'z') c = (char)(c - 'a' + 'A');
    }
    for (const auto& row : rows) {
        if (shown >= 12) break;
        const bool isSelected = !wanted.empty() && row.callsign == wanted;
        if (effective.hideTags && !isSelected) continue;
        const auto tags = v101::declutterTagLines(row, isSelected, effective);
        std::string lineText;
        for (const auto& tag : tags) {
            if (!lineText.empty()) lineText += "  ·  ";
            lineText += tag;
        }
        if (lineText.empty()) continue;
        line(ui, cardRect, y, lineText, isSelected ? palette::ACCENT : palette::DIM, 8.8f, isSelected);
        shown += 1;
    }
    if (rows.empty()) line(ui, cardRect, y, "NO LIVE TRAFFIC TO DECLUTTER.");
}

bool App::handleV101Declutter(const std::string&) {
    v101.declutter.enabled = !v101.declutter.enabled;
    v101SavePrefs(v101);
    invalidate();
    return true;
}

}
