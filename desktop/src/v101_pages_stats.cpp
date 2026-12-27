#include "v101_pages.h"

#include <algorithm>

namespace atc {
using namespace pages_detail;
using namespace v101ui;

void App::drawV101Stats(Rect content, const Snapshot&, const std::vector<v101::TrafficRow>&) {
    Rect cardRect(content.x, content.y, content.w, content.h);
    card(ui, cardRect);
    float y = cardRect.y + 12.0f;
    ui.text(Rect(cardRect.x + 14, y, cardRect.w - 28, 18), L"PERSONAL STATISTICS", palette::ACCENT, 9.6f, true, Align::Leading, true);
    y += 24.0f;
    line(ui, cardRect, y, "AIRCRAFT CONTROLLED  " + std::to_string(v101.stats.stats.aircraft.size()), palette::TEXT_COLOR, 9.6f, true);
    line(ui, cardRect, y, "WORK TIME  " + std::to_string(v101.stats.stats.minutes) + " MIN", palette::TEXT_COLOR, 9.6f, true);
    y += 8.0f;
    ui.text(Rect(cardRect.x + 14, y, cardRect.w - 28, 16), L"TOP AIRPORTS", palette::FAINT, 8.2f, true, Align::Leading, true);
    y += 20.0f;
    auto airports = v101.stats.stats.airports;
    std::sort(airports.begin(), airports.end(), [](const auto& a, const auto& b) {
        return a.second != b.second ? a.second > b.second : a.first < b.first;
    });
    if (airports.empty()) line(ui, cardRect, y, "NO AIRPORT ACTIVITY RECORDED YET.", palette::FAINT, 8.6f);
    for (size_t i = 0; i < airports.size() && i < 6; ++i) {
        line(ui, cardRect, y, airports[i].first + "  ·  " + std::to_string(airports[i].second) + " FLIGHT(S)",
             i == 0 ? palette::ACCENT : palette::DIM, 9.0f, i == 0);
    }
    y += 6.0f;
    line(ui, cardRect, y, "SESSION COUNTERS RESET WHEN THE DESKTOP APP CLOSES.", palette::FAINT, 8.0f);
}

}
