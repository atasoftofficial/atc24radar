#include "v101_pages.h"

#include <algorithm>
#include <ctime>

namespace atc {
using namespace pages_detail;
using namespace v101ui;

void App::drawV101Profiles(Rect content, const Snapshot&, const std::vector<v101::TrafficRow>&) {
    Rect cardRect(content.x, content.y, content.w, content.h);
    card(ui, cardRect);
    float y = cardRect.y + 12.0f;
    ui.text(Rect(cardRect.x + 14, y, cardRect.w - 28, 18), L"CONTROLLER PROFILES", palette::ACCENT, 9.6f, true, Align::Leading, true);
    y += 24.0f;
    const char* slots[] = {"GND", "TWR", "CTR"};
    for (int i = 0; i < 3; ++i) {
        Rect chip(cardRect.x + 14.0f + i * 84.0f, y, 78, 26);
        button(chip, slots[i], "v101:profile:slot:" + std::to_string(i), v101.profiles.slot == i, true);
    }
    y += 38.0f;
    const std::string slot = slots[std::clamp(v101.profiles.slot, 0, 2)];
    bool has = false;
    const double saved = v101::loadControllerProfile(v101.profiles.store, slot, has);
    line(ui, cardRect, y, "SLOT " + slot + "  ·  CURRENT RANGE " + number(targetRange, 1) + " NM", palette::TEXT_COLOR, 9.2f, true);
    line(ui, cardRect, y, has ? "SAVED RANGE " + number(saved, 1) + " NM" : std::string("NO SAVED LAYOUT FOR THIS POSITION"),
         has ? palette::CYAN : palette::FAINT, 9.0f);
    y += 10.0f;
    button(Rect(cardRect.x + 14.0f, y, 140, 26), "SAVE CURRENT LAYOUT", "v101:profile:save", true, true);
    button(Rect(cardRect.x + 164.0f, y, 140, 26), "LOAD SAVED LAYOUT", "v101:profile:load", false, true, !has);
    y += 38.0f;
    line(ui, cardRect, y, "GND, TWR AND CTR EACH KEEP THEIR OWN RANGE. SAVE WRITES THE LAYOUT TO THIS PC; LOAD APPLIES IT TO THE RADAR.", palette::FAINT, 8.2f);
}

bool App::handleV101Profiles(const std::string& id) {
    if (id.rfind("v101:profile:slot:", 0) == 0) {
        try { v101.profiles.slot = std::clamp(std::stoi(id.substr(18)), 0, 2); } catch (...) {}
        invalidate();
        return true;
    }
    const char* slots[] = {"GND", "TWR", "CTR"};
    const int slot = std::clamp(v101.profiles.slot, 0, 2);
    if (id == "v101:profile:save") {
        v101::saveControllerProfile(v101.profiles.store, slots[slot], targetRange, (long long)std::time(nullptr));
        v101SavePrefs(v101);
        invalidate();
        return true;
    }
    if (id == "v101:profile:load") {
        bool ok = false;
        const double savedRange = v101::loadControllerProfile(v101.profiles.store, slots[slot], ok);
        if (ok) {
            targetRange = (float)savedRange;
            range = (float)savedRange;
        }
        invalidate();
        return true;
    }
    return false;
}

}
