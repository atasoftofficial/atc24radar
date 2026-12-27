#include "v101_pages.h"

namespace atc {
using namespace pages_detail;
using namespace v101ui;

namespace {

const char* kV101Bays[] = {"DEP", "TAXI", "ARR"};

std::string upperStation(const std::string& value) {
    std::string out = value;
    for (char& c : out) {
        if (c >= 'a' && c <= 'z') c = (char)(c - 'a' + 'A');
    }
    return out;
}

}

void App::drawV101Strips(Rect content, const Snapshot&, const std::vector<v101::TrafficRow>& rows) {
    v101.strips.board = v101::buildFlightStrips(rows, airport);
    for (const auto& move : v101.strips.moves) {
        v101.strips.board = v101::moveStrip(v101.strips.board, move.first, move.second);
    }
    float y = content.y;
    line(ui, content, y, "ELECTRONIC FLIGHT STRIPS - " + upperStation(airport) + "  ·  CLICK A STRIP TO MOVE IT TO THE NEXT BAY",
         palette::ACCENT, 9.4f, true);
    y += 4.0f;
    const float colW = (content.w - 16.0f) / 3.0f;
    const std::vector<v101::Strip>* lists[] = {&v101.strips.board.dep, &v101.strips.board.taxi, &v101.strips.board.arr};
    for (int c = 0; c < 3; ++c) {
        Rect col(content.x + c * (colW + 8.0f), y, colW, content.bottom() - y);
        card(ui, col);
        ui.text(Rect(col.x + 10, col.y + 8, col.w - 20, 18),
                text(std::string(kV101Bays[c]) + "  " + std::to_string(lists[c]->size())),
                c == 2 ? palette::SUCCESS : (c == 1 ? palette::CYAN : palette::ACCENT), 9.0f, true, Align::Leading, true);
        float cy = col.y + 32.0f;
        int count = 0;
        for (const auto& strip : *lists[c]) {
            if (cy + 46.0f > col.bottom() - 6.0f) break;
            Rect cardBox(col.x + 8.0f, cy, col.w - 16.0f, 42.0f);
            ui.fill(cardBox, strip.emergency ? palette::DANGER.withAlpha(0.14f) : palette::PANEL_SOFT, 5.0f);
            ui.stroke(cardBox, strip.emergency ? palette::DANGER.withAlpha(0.5f) : palette::BORDER, 1.0f, 5.0f);
            ui.text(Rect(cardBox.x + 8, cardBox.y + 5, cardBox.w - 16, 16), text(strip.callsign),
                    strip.emergency ? palette::DANGER : palette::TEXT_COLOR, 9.4f, true, Align::Leading, true);
            ui.text(Rect(cardBox.x + 8, cardBox.y + 23, cardBox.w - 16, 14),
                    text((strip.type.empty() ? std::string("----") : strip.type) + "  ·  " + std::to_string(strip.altitude) + " FT"),
                    palette::DIM, 7.8f, false, Align::Leading, true);
            hit(cardBox, "v101:strip:" + strip.id);
            cy += 48.0f;
            count += 1;
        }
        if (lists[c]->empty()) ui.text(Rect(col.x + 10, cy, col.w - 20, 16), L"EMPTY BAY", palette::FAINT, 8.0f, false, Align::Leading, true);
        else if (count < (int)lists[c]->size()) ui.text(Rect(col.x + 10, col.bottom() - 20, col.w - 20, 14), L"MORE BELOW", palette::FAINT, 7.4f, true, Align::Leading, true);
    }
}

bool App::handleV101Strips(const std::string& id) {
    auto snap = snapshot();
    const std::string key = id.substr(11);
    const std::string bays[] = {"DEP", "TAXI", "ARR"};
    auto rows = v101::trafficFromAircraft(snap->aircraft);
    auto board = v101::buildFlightStrips(rows, airport);
    for (const auto& move : v101.strips.moves) {
        board = v101::moveStrip(board, move.first, move.second);
    }
    const std::vector<v101::Strip>* lists[] = {&board.dep, &board.taxi, &board.arr};
    std::string currentBay = "DEP";
    for (int c = 0; c < 3; ++c) {
        for (const auto& strip : *lists[c]) {
            if (strip.id == key) currentBay = bays[c];
        }
    }
    const std::string nextBay = currentBay == "DEP" ? "TAXI" : (currentBay == "TAXI" ? "ARR" : "DEP");
    bool updated = false;
    for (auto& move : v101.strips.moves) {
        if (move.first == key) {
            move.second = nextBay;
            updated = true;
        }
    }
    if (!updated) v101.strips.moves.emplace_back(key, nextBay);
    v101.strips.board = v101::moveStrip(board, key, nextBay);
    invalidate();
    return true;
}

}
