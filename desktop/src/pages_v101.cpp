#include "v101_pages.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <ctime>

namespace atc {

namespace {

const char* kV101Tabs[] = {"WHAT-IF", "DECLUTTER", "STRIPS", "PROFILES", "EVENTS", "TAXI", "ATIS DIFF", "STATS", "TRAINING"};

std::string upperName(std::string value) {
    for (char& c : value) {
        if (c >= 'a' && c <= 'z') c = (char)(c - 'a' + 'A');
    }
    return value;
}

}

namespace v101ui {

std::wstring text(const std::string& value) {
    return utf8ToWide(value);
}

std::string offset(long long seconds) {
    if (seconds < 0) seconds = 0;
    const long long m = seconds / 60;
    const long long s = seconds % 60;
    std::string ss = (s < 10 ? "0" : "") + std::to_string(s);
    return std::to_string(m) + ":" + ss;
}

std::string number(double value, int decimals) {
    char buffer[32];
    std::snprintf(buffer, sizeof(buffer), "%.*f", decimals, value);
    return buffer;
}

void copyClipboard(const std::string& value) {
    if (!OpenClipboard(nullptr)) return;
    EmptyClipboard();
    const std::wstring wide = utf8ToWide(value);
    const size_t bytes = (wide.size() + 1) * sizeof(wchar_t);
    HGLOBAL memory = GlobalAlloc(GMEM_MOVEABLE, bytes);
    if (memory) {
        void* target = GlobalLock(memory);
        if (target) {
            memcpy(target, wide.c_str(), bytes);
            GlobalUnlock(memory);
            SetClipboardData(CF_UNICODETEXT, memory);
        } else {
            GlobalFree(memory);
        }
    }
    CloseClipboard();
}

std::string readClipboard() {
    std::string out;
    if (!OpenClipboard(nullptr)) return out;
    HANDLE data = GetClipboardData(CF_UNICODETEXT);
    if (data) {
        const wchar_t* wide = static_cast<const wchar_t*>(GlobalLock(data));
        if (wide) {
            const std::string utf8 = wideToUtf8(wide);
            out = utf8;
            GlobalUnlock(data);
        }
    }
    CloseClipboard();
    return out;
}

void line(Ui& ui, Rect area, float& y, const std::string& text, const Color& color,
          float size, bool bold) {
    ui.text(Rect(area.x, y, area.w, 18), utf8ToWide(text), color, size, bold, Align::Leading, true);
    y += 20.0f;
}

void card(Ui& ui, Rect cardRect) {
    ui.fill(cardRect, palette::PANEL, 8.0f);
    ui.stroke(cardRect, palette::BORDER, 1.0f, 8.0f);
}

const v101::TrafficRow* selectedRow(const std::vector<v101::TrafficRow>& rows, const std::string& selected) {
    if (!selected.empty()) {
        for (const auto& row : rows) {
            if (row.callsign == selected || row.id == selected) return &row;
        }
    }
    for (const auto& row : rows) {
        if (!row.ground) return &row;
    }
    return rows.empty() ? nullptr : &rows.front();
}

void atisWatch(App& app, const Snapshot& snap) {
    if (snap.atis.empty()) return;
    const AtisReport* report = nullptr;
    for (const auto& item : snap.atis) {
        if (upperName(item.airport) == upperName(app.airport)) {
            report = &item;
            break;
        }
    }
    if (!report) report = &snap.atis.front();
    const std::string key = upperName(report->airport) + "|" + report->letter;
    const std::string content = report->content;
    if (app.v101.atis.key == key) return;
    const bool sameAirport = app.v101.atis.key.rfind(upperName(report->airport) + "|", 0) == 0;
    if (sameAirport && !app.v101.atis.previous.empty() && !content.empty()) {
        app.v101.atis.lastDiff = v101::atisDiff(app.v101.atis.previous, content);
    } else {
        app.v101.atis.lastDiff = v101::atisDiff("", content);
    }
    app.v101.atis.key = key;
    app.v101.atis.previous = content;
}

void statsWatch(App& app, const Snapshot& snap, long long now) {
    for (const auto& ac : snap.aircraft) {
        const std::string key = ac.key.empty() ? ac.callsign : ac.key;
        if (key.empty() || !app.v101.stats.seenAircraft.insert(key).second) continue;
        v101::recordPersonalStat(app.v101.stats.stats, "track", ac.callsign.empty() ? key : ac.callsign, now);
        const std::string code = upperName(!ac.arr.empty() ? ac.arr : ac.dep);
        if (!code.empty()) v101::recordPersonalStat(app.v101.stats.stats, "airport", code, now);
    }
}

}

void v101LoadPrefs(v101::V101State& state) {
    if (state.persistedLoaded) return;
    state.persistedLoaded = true;
    const std::wstring stored = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"V101State");
    if (stored.empty()) return;
    double values[3] = {-1, -1, -1};
    int declutter = 1;
    if (swscanf_s(stored.c_str(), L"%lf|%lf|%lf|%d", &values[0], &values[1], &values[2], &declutter) < 3) return;
    const char* slots[] = {"GND", "TWR", "CTR"};
    for (int i = 0; i < 3; ++i) {
        if (values[i] > 0) v101::saveControllerProfile(state.profiles.store, slots[i], values[i], 0);
    }
    state.declutter.enabled = declutter != 0;
}

void v101SavePrefs(const v101::V101State& state) {
    const char* slots[] = {"GND", "TWR", "CTR"};
    bool ok = false;
    const double g = v101::loadControllerProfile(state.profiles.store, slots[0], ok);
    const double gv = ok ? g : -1;
    const double t = v101::loadControllerProfile(state.profiles.store, slots[1], ok);
    const double tv = ok ? t : -1;
    const double c = v101::loadControllerProfile(state.profiles.store, slots[2], ok);
    const double cv = ok ? c : -1;
    wchar_t buffer[128];
    swprintf(buffer, 128, L"%.1f|%.1f|%.1f|%d", gv, tv, cv, state.declutter.enabled ? 1 : 0);
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"V101State", buffer);
}

void App::drawV101(Rect body) {
    if (!body.valid()) return;
    auto snap = snapshot();
    v101LoadPrefs(v101);
    const auto rows = v101::trafficFromAircraft(snap->aircraft);
    const long long now = (long long)std::time(nullptr);
    v101ui::atisWatch(*this, *snap);
    v101ui::statsWatch(*this, *snap, now);
    if (now != v101.stats.lastPollAt) {
        v101.stats.lastPollAt = now;
        if (parity.sessionStartedAt > 0) {
            const int elapsed = (int)std::max(0LL, (now - parity.sessionStartedAt) / 60);
            if (elapsed > v101.stats.stats.minutes) {
                v101::recordPersonalStat(v101.stats.stats, "minute", std::to_string(elapsed - v101.stats.stats.minutes), now);
            }
        }
    }

    const float tabW = std::min(104.0f, body.w / 9.0f);
    for (int i = 0; i < 9; ++i) {
        Rect tab(body.x + i * tabW, body.y, tabW - 4.0f, 26.0f);
        const bool active = v101.tab == i;
        ui.fill(tab, active ? palette::ACCENT.withAlpha(0.20f) : palette::CONTROL, 5.0f);
        ui.stroke(tab, active ? palette::ACCENT : palette::BORDER, 1.0f, 5.0f);
        ui.text(tab, utf8ToWide(kV101Tabs[i]), active ? palette::TEXT_COLOR : palette::DIM, 7.8f, true,
                Align::Center, false, false, Align::Center);
        hit(tab, "v101:tab:" + std::to_string(i));
    }

    Rect content(body.x, body.y + 34.0f, body.w, body.h - 38.0f);
    if (!content.valid()) return;

    switch (v101.tab) {
        case 0: drawV101WhatIf(content, *snap, rows); break;
        case 1: drawV101Declutter(content, *snap, rows); break;
        case 2: drawV101Strips(content, *snap, rows); break;
        case 3: drawV101Profiles(content, *snap, rows); break;
        case 4: drawV101Events(content, *snap, rows); break;
        case 5: drawV101Taxi(content, *snap, rows); break;
        case 6: drawV101Atis(content, *snap, rows); break;
        case 7: drawV101Stats(content, *snap, rows); break;
        default: drawV101Training(content, *snap, rows); break;
    }
}

bool App::handleV101Action(const std::string& id) {
    if (id.rfind("v101:", 0) != 0) return false;
    if (id.rfind("v101:tab:", 0) == 0) {
        try { v101.tab = std::clamp(std::stoi(id.substr(9)), 0, 8); } catch (...) {}
        invalidate();
        return true;
    }
    if (id.rfind("v101:whatif:", 0) == 0) return handleV101WhatIf(id);
    if (id == "v101:declutter:toggle") return handleV101Declutter(id);
    if (id.rfind("v101:strip:", 0) == 0) return handleV101Strips(id);
    if (id.rfind("v101:profile:", 0) == 0) return handleV101Profiles(id);
    if (id.rfind("v101:taxi:", 0) == 0) return handleV101Taxi(id);
    if (id.rfind("v101:training:", 0) == 0) return handleV101Training(id);
    return false;
}

}
