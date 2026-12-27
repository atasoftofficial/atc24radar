#include "v101_pages.h"

namespace atc {
using namespace pages_detail;
using namespace v101ui;

void App::drawV101Atis(Rect content, const Snapshot&, const std::vector<v101::TrafficRow>&) {
    Rect cardRect(content.x, content.y, content.w, content.h);
    card(ui, cardRect);
    float y = cardRect.y + 12.0f;
    ui.text(Rect(cardRect.x + 14, y, cardRect.w - 28, 18), L"ATIS DIFFERENCES", palette::ACCENT, 9.6f, true, Align::Leading, true);
    y += 24.0f;
    line(ui, cardRect, y, "WATCHING " + (v101.atis.key.empty() ? std::string("----") : v101.atis.key) + "  ·  " +
         (v101.atis.lastDiff.changed ? "+" + std::to_string(v101.atis.lastDiff.added) + " / -" + std::to_string(v101.atis.lastDiff.removed) : std::string("NO CHANGE SINCE PREVIOUS REPORT")),
         v101.atis.lastDiff.changed ? palette::WARNING : palette::DIM, 9.2f, true);
    y += 6.0f;
    for (const auto& item : v101.atis.lastDiff.lines) {
        if (y > cardRect.bottom() - 20.0f) break;
        const std::string prefix = item.kind == "added" ? "+ " : (item.kind == "removed" ? "- " : "  ");
        const Color tone = item.kind == "added" ? palette::SUCCESS : (item.kind == "removed" ? palette::DANGER : palette::DIM);
        line(ui, cardRect, y, prefix + item.text, tone, 8.8f, item.kind != "same");
    }
    if (v101.atis.lastDiff.lines.empty()) line(ui, cardRect, y, "NO ATIS REPORT FOR THE CURRENT STATION YET.");
}

}
