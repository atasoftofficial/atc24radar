#include "v101_pages.h"

namespace atc {
using namespace pages_detail;
using namespace v101ui;

void App::drawV101Events(Rect content, const Snapshot& snap, const std::vector<v101::TrafficRow>&) {
    Rect cardRect(content.x, content.y, content.w, content.h);
    card(ui, cardRect);
    float y = cardRect.y + 12.0f;
    ui.text(Rect(cardRect.x + 14, y, cardRect.w - 28, 18), L"REPLAY EVENTS", palette::ACCENT, 9.6f, true, Align::Leading, true);
    y += 24.0f;
    const auto& track = snap.replay;
    if (track.points.size() < 2) {
        line(ui, cardRect, y, "NO REPLAY FLIGHT LOADED. OPEN THE REPLAY ARCHIVE AND LOAD A FLIGHT.");
        return;
    }
    const std::string key = track.callsign + "|" + std::to_string(track.rangeFrom);
    if (v101.replayEvents.key != key) {
        v101.replayEvents.key = key;
        v101.replayEvents.events = v101::replayTimelineEvents(track.points, track.events);
    }
    const long long firstTs = track.points.front().ts;
    const long long lastTs = track.points.back().ts;
    line(ui, cardRect, y, "FLIGHT " + track.callsign + "  ·  " + offset(lastTs - firstTs) + "  ·  " +
         std::to_string(v101.replayEvents.events.size()) + " EVENT(S)", palette::TEXT_COLOR, 9.2f, true);
    y += 6.0f;
    Rect bar(cardRect.x + 14.0f, y, cardRect.w - 28.0f, 8.0f);
    ui.fill(bar, Color(1, 1, 1, 0.10f), 4.0f);
    for (const auto& event : v101.replayEvents.events) {
        const float pct = (float)(v101::replayEventPercent(event, firstTs, lastTs) / 100.0);
        const Color tone = event.type == "emergency" ? palette::DANGER
            : event.type == "conflict" ? palette::WARNING
            : event.type == "landing" ? palette::SUCCESS : palette::CYAN;
        const float mx = bar.x + bar.w * pct;
        ui.circle(mx, bar.y + 4.0f, 4.0f, tone);
    }
    y += 22.0f;
    if (v101.replayEvents.events.empty()) line(ui, cardRect, y, "NO EMERGENCY, CONFLICT, LANDING OR GO-AROUND EVENT IN THIS RECORDING.", palette::FAINT, 8.6f);
    for (const auto& event : v101.replayEvents.events) {
        if (y > cardRect.bottom() - 24.0f) break;
        const Color tone = event.type == "emergency" ? palette::DANGER
            : event.type == "conflict" ? palette::WARNING
            : event.type == "landing" ? palette::SUCCESS : palette::CYAN;
        line(ui, cardRect, y, "+" + offset(event.ts - firstTs) + "  ·  " + event.label, tone, 9.2f, true);
    }
}

}
