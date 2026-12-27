#include "pages_internal.h"
#include "v101_features.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <ctime>

namespace atc {

namespace {

std::string upperAscii(std::string value) {
    for (char& c : value) {
        if (c >= 'a' && c <= 'z') c = (char)(c - 'a' + 'A');
    }
    return value;
}

const char* kV101Tabs[] = {"WHAT-IF", "DECLUTTER", "STRIPS", "PROFILES", "EVENTS", "TAXI", "ATIS DIFF", "STATS", "TRAINING"};
const char* kV101Bays[] = {"DEP", "TAXI", "ARR"};

std::wstring v101Text(const std::string& value) {
    return utf8ToWide(value);
}

std::string v101Offset(long long seconds) {
    if (seconds < 0) seconds = 0;
    const long long m = seconds / 60;
    const long long s = seconds % 60;
    std::string ss = (s < 10 ? "0" : "") + std::to_string(s);
    return std::to_string(m) + ":" + ss;
}

std::string v101Number(double value, int decimals = 1) {
    char buffer[32];
    std::snprintf(buffer, sizeof(buffer), "%.*f", decimals, value);
    return buffer;
}

void v101CopyClipboard(const std::string& value) {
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

void v101LoadPrefs(v101::V101State& state) {
    if (state.persistedLoaded) return;
    state.persistedLoaded = true;
    wchar_t buffer[128] = {};
    DWORD size = sizeof(buffer);
    if (RegGetValueW(HKEY_CURRENT_USER, PREFS_KEY, L"V101State", RRF_RT_REG_SZ, nullptr, buffer, &size) != ERROR_SUCCESS) return;
    double values[3] = {-1, -1, -1};
    int declutter = 1;
    if (swscanf_s(buffer, L"%lf|%lf|%lf|%d", &values[0], &values[1], &values[2], &declutter) < 3) return;
    const char* slots[] = {"GND", "TWR", "CTR"};
    for (int i = 0; i < 3; ++i) {
        if (values[i] > 0) v101::saveControllerProfile(state.profiles, slots[i], values[i], 0);
    }
    state.declutterEnabled = declutter != 0;
}

void v101SavePrefs(const v101::V101State& state) {
    const char* slots[] = {"GND", "TWR", "CTR"};
    bool ok = false;
    const double g = v101::loadControllerProfile(state.profiles, slots[0], ok);
    const double gv = ok ? g : -1;
    const double t = v101::loadControllerProfile(state.profiles, slots[1], ok);
    const double tv = ok ? t : -1;
    const double c = v101::loadControllerProfile(state.profiles, slots[2], ok);
    const double cv = ok ? c : -1;
    wchar_t buffer[128];
    swprintf(buffer, 128, L"%.1f|%.1f|%.1f|%d", gv, tv, cv, state.declutterEnabled ? 1 : 0);
    RegSetValueExW(HKEY_CURRENT_USER, PREFS_KEY, 0, REG_SZ, (const BYTE*)buffer,
                   (DWORD)((wcslen(buffer) + 1) * sizeof(wchar_t)));
}

const v101::TrafficRow* v101SelectedRow(const std::vector<v101::TrafficRow>& rows, const std::string& selected) {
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

void v101AtisWatch(App& app, const Snapshot& snap) {
    if (snap.atis.empty()) return;
    const AtisReport* report = nullptr;
    for (const auto& item : snap.atis) {
        if (upperAscii(item.airport) == upperAscii(app.airport)) {
            report = &item;
            break;
        }
    }
    if (!report) report = &snap.atis.front();
    const std::string key = upperAscii(report->airport) + "|" + report->letter;
    const std::string content = report->content;
    if (app.v101.atisKey == key) return;
    const bool sameAirport = app.v101.atisKey.rfind(upperAscii(report->airport) + "|", 0) == 0;
    if (sameAirport && !app.v101.atisPrevious.empty() && !content.empty()) {
        app.v101.lastDiff = v101::atisDiff(app.v101.atisPrevious, content);
    } else {
        app.v101.lastDiff = v101::atisDiff("", content);
    }
    app.v101.atisKey = key;
    app.v101.atisPrevious = content;
}

void v101StatsWatch(App& app, const Snapshot& snap, long long now) {
    for (const auto& ac : snap.aircraft) {
        const std::string key = ac.key.empty() ? ac.callsign : ac.key;
        if (key.empty() || !app.v101.seenAircraft.insert(key).second) continue;
        v101::recordPersonalStat(app.v101.stats, "track", ac.callsign.empty() ? key : ac.callsign, now);
        const std::string code = upperAscii(!ac.arr.empty() ? ac.arr : ac.dep);
        if (!code.empty()) v101::recordPersonalStat(app.v101.stats, "airport", code, now);
    }
}

void v101Line(Ui& ui, Rect area, float& y, const std::string& text, const Color& color = palette::DIM,
              float size = 9.0f, bool bold = false) {
    ui.text(Rect(area.x, y, area.w, 18), v101Text(text), color, size, bold, Align::Leading, true);
    y += 20.0f;
}

void v101Card(Ui& ui, Rect card) {
    ui.fill(card, palette::PANEL, 8.0f);
    ui.stroke(card, palette::BORDER, 1.0f, 8.0f);
}

}

void App::drawV101(Rect body) {
    if (!body.valid()) return;
    auto snap = snapshot();
    v101LoadPrefs(v101);
    const auto rows = v101::trafficFromAircraft(snap->aircraft);
    const long long now = (long long)std::time(nullptr);
    v101AtisWatch(*this, *snap);
    v101StatsWatch(*this, *snap, now);
    if (now != v101.lastStatsPollAt) {
        v101.lastStatsPollAt = now;
        if (parity.sessionStartedAt > 0) {
            v101.stats.minutes = (int)std::max(0LL, (now - parity.sessionStartedAt) / 60);
        }
    }

    const float tabW = std::min(104.0f, body.w / 9.0f);
    for (int i = 0; i < 9; ++i) {
        Rect tab(body.x + i * tabW, body.y, tabW - 4.0f, 26.0f);
        const bool active = v101.tab == i;
        ui.fill(tab, active ? palette::ACCENT.withAlpha(0.20f) : palette::CONTROL, 5.0f);
        ui.stroke(tab, active ? palette::ACCENT : palette::BORDER, 1.0f, 5.0f);
        ui.text(tab, v101Text(kV101Tabs[i]), active ? palette::TEXT_COLOR : palette::DIM, 7.8f, true,
                Align::Center, false, false, Align::Center);
        hit(tab, "v101:tab:" + std::to_string(i));
    }

    Rect content(body.x, body.y + 34.0f, body.w, body.h - 38.0f);
    if (!content.valid()) return;

    if (v101.tab == 0) {
        Rect card(content.x, content.y, content.w, content.h);
        v101Card(ui, card);
        float y = card.y + 12.0f;
        ui.text(Rect(card.x + 14, y, card.w - 28, 18), L"WHAT-IF VECTOR", palette::ACCENT, 9.6f, true, Align::Leading, true);
        y += 24.0f;
        const v101::TrafficRow* target = v101SelectedRow(rows, selected);
        if (!target) {
            v101.whatIfTarget.clear();
            v101Line(ui, card, y, "NO LIVE TRAFFIC. SELECT AN AIRCRAFT ON THE SCOPE FIRST.");
        } else {
            if (v101.whatIfTarget != target->callsign) {
                v101.whatIfTarget = target->callsign;
                v101.whatIfHeading = target->heading;
            }
            const int baseHeading = target->heading;
            if (v101.whatIfHeading < 0) v101.whatIfHeading = baseHeading;
            v101Line(ui, card, y, "AIRCRAFT " + target->callsign + "  ·  " + std::to_string(target->altitude) + " FT  ·  HDG " +
                     std::to_string(baseHeading) + "  ·  " + std::to_string(target->speed) + " KT", palette::TEXT_COLOR, 9.2f, true);
            y += 4.0f;
            const int deltas[] = {-30, -10, 10, 30};
            float bx = card.x + 14.0f;
            for (int delta : deltas) {
                Rect chip(bx, y, 62, 24);
                button(chip, (delta > 0 ? "+" : "") + std::to_string(delta), "v101:whatif:" + std::to_string(delta), false, true);
                bx += 68.0f;
            }
            Rect reset(bx + 6.0f, y, 70, 24);
            button(reset, "RESET", "v101:whatif:reset", false, true);
            Rect apply(bx + 82.0f, y, 74, 24);
            button(apply, "SET HDG " + std::to_string(v101.whatIfHeading), "v101:whatif:apply", true, true);
            y += 36.0f;
            const auto result = v101::whatIfVector(*target, rows, v101.whatIfHeading);
            const std::string summary = "PROPOSED HDG " + std::to_string(result.heading) + "  ·  WINDOW 90 S  ·  " +
                (result.hasMin ? "MIN CPA " + v101Number(result.minNm, 1) + " NM" : std::string("NO CONFLICT")) +
                "  ·  " + std::to_string((int)result.conflicts.size()) + " CONFLICT(S)";
            v101Line(ui, card, y, summary, result.conflicts.empty() ? palette::SUCCESS : palette::WARNING, 9.4f, true);
            y += 6.0f;
            for (const auto& item : result.conflicts) {
                bool isNew = false;
                for (const auto& created : result.created) if (created.callsign == item.callsign) isNew = true;
                v101Line(ui, card, y, (isNew ? "NEW CONFLICT  " : "CONFLICT  ") + item.callsign + "  ·  " +
                         v101Number(item.nm, 1) + " NM  ·  " + std::to_string(item.seconds) + " S",
                         isNew ? palette::DANGER : palette::WARNING, 9.6f, isNew);
            }
            for (const auto& resolved : result.resolved) {
                v101Line(ui, card, y, "RESOLVED  " + resolved + "  ·  NO LONGER IN CONFLICT WITH THIS HEADING",
                         palette::SUCCESS, 9.2f, true);
            }
            if (result.conflicts.empty() && result.resolved.empty()) {
                v101Line(ui, card, y, "THIS VECTOR CREATES NO CONFLICT IN THE 90 SECOND WINDOW.");
            }
            y += 8.0f;
            v101Line(ui, card, y, "VECTOR POINTS " + v101Number(target->x, 1) + "," + v101Number(target->y, 1) + "  ->  " +
                     v101Number(result.endX, 1) + "," + v101Number(result.endY, 1) + "  (90 S END POINT)", palette::FAINT, 8.4f);
        }
    } else if (v101.tab == 1) {
        Rect card(content.x, content.y, content.w, content.h);
        v101Card(ui, card);
        float y = card.y + 12.0f;
        ui.text(Rect(card.x + 14, y, card.w - 28, 18), L"SMART DECLUTTER", palette::ACCENT, 9.6f, true, Align::Leading, true);
        y += 24.0f;
        Rect toggle(card.x + 14.0f, y, 130, 26);
        button(toggle, v101.declutterEnabled ? "AUTO: ON" : "AUTO: OFF", "v101:declutter:toggle", true, true);
        y += 34.0f;
        const auto state = v101::declutterState(targetRange, (int)rows.size());
        const auto effective = v101.declutterEnabled ? state : v101::DeclutterState{};
        v101Line(ui, card, y, "RANGE " + v101Number(targetRange, 0) + " NM  ·  TRAFFIC " + std::to_string(rows.size()) +
                 "  ·  LEVEL " + effective.level, palette::TEXT_COLOR, 9.4f, true);
        v101Line(ui, card, y, "TYPE " + std::string(effective.showType ? "SHOWN" : "HIDDEN") + "  ·  SPEED " +
                 (effective.showSpeed ? "SHOWN" : "HIDDEN") + "  ·  ALTITUDE " + (effective.showAltitude ? "SHOWN" : "HIDDEN") +
                 "  ·  TAG HIDING " + (effective.hideTags ? "ON" : "OFF"), palette::DIM, 8.8f);
        y += 8.0f;
        int shown = 0;
        const std::string selectedCallsign = upperAscii(selected);
        for (const auto& row : rows) {
            if (shown >= 12) break;
            const bool isSelected = !selectedCallsign.empty() && row.callsign == selectedCallsign;
            if (effective.hideTags && !isSelected) continue;
            const auto tags = v101::declutterTagLines(row, isSelected, effective);
            std::string line;
            for (const auto& tag : tags) {
                if (!line.empty()) line += "  ·  ";
                line += tag;
            }
            if (line.empty()) continue;
            v101Line(ui, card, y, line, isSelected ? palette::ACCENT : palette::DIM, 8.8f, isSelected);
            shown += 1;
        }
        if (rows.empty()) v101Line(ui, card, y, "NO LIVE TRAFFIC TO DECLUTTER.");
    } else if (v101.tab == 2) {
        v101.strips = v101::buildFlightStrips(rows, airport);
        for (const auto& move : v101.stripMoves) {
            v101.strips = v101::moveStrip(v101.strips, move.first, move.second);
        }
        float y = content.y;
        v101Line(ui, content, y, "ELECTRONIC FLIGHT STRIPS - " + upperAscii(airport) + "  ·  CLICK A STRIP TO MOVE IT TO THE NEXT BAY",
                 palette::ACCENT, 9.4f, true);
        y += 4.0f;
        const float colW = (content.w - 16.0f) / 3.0f;
        const std::vector<v101::Strip>* lists[] = {&v101.strips.dep, &v101.strips.taxi, &v101.strips.arr};
        for (int c = 0; c < 3; ++c) {
            Rect col(content.x + c * (colW + 8.0f), y, colW, content.bottom() - y);
            v101Card(ui, col);
            ui.text(Rect(col.x + 10, col.y + 8, col.w - 20, 18),
                    v101Text(std::string(kV101Bays[c]) + "  " + std::to_string(lists[c]->size())),
                    c == 2 ? palette::SUCCESS : (c == 1 ? palette::CYAN : palette::ACCENT), 9.0f, true, Align::Leading, true);
            float cy = col.y + 32.0f;
            int count = 0;
            for (const auto& strip : *lists[c]) {
                if (cy + 46.0f > col.bottom() - 6.0f) break;
                Rect cardBox(col.x + 8.0f, cy, col.w - 16.0f, 42.0f);
                ui.fill(cardBox, strip.emergency ? palette::DANGER.withAlpha(0.14f) : palette::PANEL_SOFT, 5.0f);
                ui.stroke(cardBox, strip.emergency ? palette::DANGER.withAlpha(0.5f) : palette::BORDER, 1.0f, 5.0f);
                ui.text(Rect(cardBox.x + 8, cardBox.y + 5, cardBox.w - 16, 16), v101Text(strip.callsign),
                        strip.emergency ? palette::DANGER : palette::TEXT_COLOR, 9.4f, true, Align::Leading, true);
                ui.text(Rect(cardBox.x + 8, cardBox.y + 23, cardBox.w - 16, 14),
                        v101Text((strip.type.empty() ? std::string("----") : strip.type) + "  ·  " + std::to_string(strip.altitude) + " FT"),
                        palette::DIM, 7.8f, false, Align::Leading, true);
                hit(cardBox, "v101:strip:" + strip.id);
                cy += 48.0f;
                count += 1;
            }
            if (lists[c]->empty()) ui.text(Rect(col.x + 10, cy, col.w - 20, 16), L"EMPTY BAY", palette::FAINT, 8.0f, false, Align::Leading, true);
            else if (count < (int)lists[c]->size()) ui.text(Rect(col.x + 10, col.bottom() - 20, col.w - 20, 14), L"MORE BELOW", palette::FAINT, 7.4f, true, Align::Leading, true);
        }
    } else if (v101.tab == 3) {
        Rect card(content.x, content.y, content.w, content.h);
        v101Card(ui, card);
        float y = card.y + 12.0f;
        ui.text(Rect(card.x + 14, y, card.w - 28, 18), L"CONTROLLER PROFILES", palette::ACCENT, 9.6f, true, Align::Leading, true);
        y += 24.0f;
        const char* slots[] = {"GND", "TWR", "CTR"};
        for (int i = 0; i < 3; ++i) {
            Rect chip(card.x + 14.0f + i * 84.0f, y, 78, 26);
            button(chip, slots[i], "v101:profile:slot:" + std::to_string(i), v101.profileSlot == i, true);
        }
        y += 38.0f;
        const std::string slot = slots[std::clamp(v101.profileSlot, 0, 2)];
        bool has = false;
        const double saved = v101::loadControllerProfile(v101.profiles, slot, has);
        v101Line(ui, card, y, "SLOT " + slot + "  ·  CURRENT RANGE " + v101Number(targetRange, 1) + " NM", palette::TEXT_COLOR, 9.2f, true);
        v101Line(ui, card, y, has ? "SAVED RANGE " + v101Number(saved, 1) + " NM" : std::string("NO SAVED LAYOUT FOR THIS POSITION"),
                 has ? palette::CYAN : palette::FAINT, 9.0f);
        y += 10.0f;
        button(Rect(card.x + 14.0f, y, 140, 26), "SAVE CURRENT LAYOUT", "v101:profile:save", true, true);
        button(Rect(card.x + 164.0f, y, 140, 26), "LOAD SAVED LAYOUT", "v101:profile:load", false, true, !has);
        y += 38.0f;
        v101Line(ui, card, y, "GND, TWR AND CTR EACH KEEP THEIR OWN RANGE. SAVE WRITES THE LAYOUT TO THIS PC; LOAD APPLIES IT TO THE RADAR.", palette::FAINT, 8.2f);
    } else if (v101.tab == 4) {
        Rect card(content.x, content.y, content.w, content.h);
        v101Card(ui, card);
        float y = card.y + 12.0f;
        ui.text(Rect(card.x + 14, y, card.w - 28, 18), L"REPLAY EVENTS", palette::ACCENT, 9.6f, true, Align::Leading, true);
        y += 24.0f;
        const auto& track = snap->replay;
        if (track.points.size() < 2) {
            v101Line(ui, card, y, "NO REPLAY FLIGHT LOADED. OPEN THE REPLAY ARCHIVE AND LOAD A FLIGHT.");
        } else {
            const std::string key = track.callsign + "|" + std::to_string(track.rangeFrom);
            if (v101.replayEventKey != key) {
                v101.replayEventKey = key;
                v101.replayEvents = v101::replayTimelineEvents(track.points, track.events);
            }
            const long long firstTs = track.points.front().ts;
            const long long lastTs = track.points.back().ts;
            v101Line(ui, card, y, "FLIGHT " + track.callsign + "  ·  " + v101Offset(lastTs - firstTs) + "  ·  " +
                     std::to_string(v101.replayEvents.size()) + " EVENT(S)", palette::TEXT_COLOR, 9.2f, true);
            y += 6.0f;
            Rect bar(card.x + 14.0f, y, card.w - 28.0f, 8.0f);
            ui.fill(bar, Color(1, 1, 1, 0.10f), 4.0f);
            for (const auto& event : v101.replayEvents) {
                const float pct = (float)(v101::replayEventPercent(event, firstTs, lastTs) / 100.0);
                const Color tone = event.type == "emergency" ? palette::DANGER
                    : event.type == "conflict" ? palette::WARNING
                    : event.type == "landing" ? palette::SUCCESS : palette::CYAN;
                const float mx = bar.x + bar.w * pct;
                ui.circle(mx, bar.y + 4.0f, 4.0f, tone);
            }
            y += 22.0f;
            if (v101.replayEvents.empty()) v101Line(ui, card, y, "NO EMERGENCY, CONFLICT, LANDING OR GO-AROUND EVENT IN THIS RECORDING.", palette::FAINT, 8.6f);
            for (const auto& event : v101.replayEvents) {
                if (y > card.bottom() - 24.0f) break;
                const Color tone = event.type == "emergency" ? palette::DANGER
                    : event.type == "conflict" ? palette::WARNING
                    : event.type == "landing" ? palette::SUCCESS : palette::CYAN;
                v101Line(ui, card, y, "+" + v101Offset(event.ts - firstTs) + "  ·  " + event.label, tone, 9.2f, true);
            }
        }
    } else if (v101.tab == 5) {
        Rect card(content.x, content.y, content.w, content.h);
        v101Card(ui, card);
        float y = card.y + 12.0f;
        ui.text(Rect(card.x + 14, y, card.w - 28, 18), L"TAXI ROUTE DRAWING", palette::ACCENT, 9.6f, true, Align::Leading, true);
        y += 24.0f;
        const v101::TrafficRow* target = v101SelectedRow(rows, selected);
        const std::string routeCallsign = target ? target->callsign : (selected.empty() ? std::string("TAXI") : upperAscii(selected));
        if (!v101.taxiReady || v101.taxi.callsign != routeCallsign) {
            v101.taxi = v101::createTaxiRoute(routeCallsign, airport);
            v101.taxiReady = true;
        }
        v101Line(ui, card, y, "CALLSIGN " + v101.taxi.callsign + "  ·  AIRPORT " + v101.taxi.airport + "  ·  " +
                 std::to_string(v101.taxi.points.size()) + " POINT(S)  ·  " + v101Number(v101::taxiRouteLengthNm(v101.taxi), 2) + " NM",
                 palette::TEXT_COLOR, 9.0f, true);
        y += 4.0f;
        const float padW = std::min(card.w - 28.0f, 560.0f);
        const float padH = std::min(card.bottom() - y - 76.0f, 360.0f);
        Rect pad(card.x + 14.0f, y, padW, std::max(120.0f, padH));
        ui.fill(pad, palette::DEEP, 6.0f);
        ui.stroke(pad, palette::BORDER, 1.0f, 6.0f);
        const int cols = 10;
        const int gridRows = 6;
        const float cellW = pad.w / cols;
        const float cellH = pad.h / gridRows;
        for (int r = 0; r < gridRows; ++r) {
            for (int c = 0; c < cols; ++c) {
                Rect cell(pad.x + c * cellW, pad.y + r * cellH, cellW, cellH);
                ui.stroke(cell, palette::BORDER.withAlpha(0.25f), 1.0f);
                hit(cell, "v101:taxi:cell:" + std::to_string(r) + ":" + std::to_string(c));
            }
        }
        const auto toPad = [&](const v101::TaxiPoint& point) {
            return std::pair<float, float>(pad.x + pad.w * (float)point.x / 100.0f, pad.y + pad.h * (float)point.y / 100.0f);
        };
        for (size_t i = 1; i < v101.taxi.points.size(); ++i) {
            const auto a = toPad(v101.taxi.points[i - 1]);
            const auto b = toPad(v101.taxi.points[i]);
            ui.line(a.first, a.second, b.first, b.second, palette::ACCENT, 2.2f);
        }
        for (size_t i = 0; i < v101.taxi.points.size(); ++i) {
            const auto p = toPad(v101.taxi.points[i]);
            ui.circle(p.first, p.second, 4.0f, i == 0 ? palette::SUCCESS : palette::ACCENT);
        }
        y = pad.bottom() + 10.0f;
        button(Rect(card.x + 14.0f, y, 80, 24), "UNDO", "v101:taxi:undo", false, true, v101.taxi.points.empty());
        button(Rect(card.x + 100.0f, y, 80, 24), "CLEAR", "v101:taxi:clear", false, true, v101.taxi.points.empty());
        button(Rect(card.x + 186.0f, y, 110, 24), "COPY SHARE LINK", "v101:taxi:share", true, true, v101.taxi.points.empty());
        y += 32.0f;
        if (!v101.shareText.empty()) v101Line(ui, card, y, v101.shareText, palette::CYAN, 8.0f);
        else v101Line(ui, card, y, "CLICK THE GRID TO ADD ROUTE POINTS. THE SHARE LINK CARRIES THE CALLSIGN, AIRPORT AND POINTS.", palette::FAINT, 8.2f);
    } else if (v101.tab == 6) {
        Rect card(content.x, content.y, content.w, content.h);
        v101Card(ui, card);
        float y = card.y + 12.0f;
        ui.text(Rect(card.x + 14, y, card.w - 28, 18), L"ATIS DIFFERENCES", palette::ACCENT, 9.6f, true, Align::Leading, true);
        y += 24.0f;
        v101Line(ui, card, y, "WATCHING " + (v101.atisKey.empty() ? std::string("----") : v101.atisKey) + "  ·  " +
                 (v101.lastDiff.changed ? "+" + std::to_string(v101.lastDiff.added) + " / -" + std::to_string(v101.lastDiff.removed) : std::string("NO CHANGE SINCE PREVIOUS REPORT")),
                 v101.lastDiff.changed ? palette::WARNING : palette::DIM, 9.2f, true);
        y += 6.0f;
        for (const auto& line : v101.lastDiff.lines) {
            if (y > card.bottom() - 20.0f) break;
            const std::string prefix = line.kind == "added" ? "+ " : (line.kind == "removed" ? "- " : "  ");
            const Color tone = line.kind == "added" ? palette::SUCCESS : (line.kind == "removed" ? palette::DANGER : palette::DIM);
            v101Line(ui, card, y, prefix + line.text, tone, 8.8f, line.kind != "same");
        }
        if (v101.lastDiff.lines.empty()) v101Line(ui, card, y, "NO ATIS REPORT FOR THE CURRENT STATION YET.");
    } else if (v101.tab == 7) {
        Rect card(content.x, content.y, content.w, content.h);
        v101Card(ui, card);
        float y = card.y + 12.0f;
        ui.text(Rect(card.x + 14, y, card.w - 28, 18), L"PERSONAL STATISTICS", palette::ACCENT, 9.6f, true, Align::Leading, true);
        y += 24.0f;
        const int controlled = (int)v101.stats.aircraft.size();
        v101Line(ui, card, y, "AIRCRAFT CONTROLLED  " + std::to_string(std::max(controlled, (int)parity.seenTraffic.size())), palette::TEXT_COLOR, 9.6f, true);
        v101Line(ui, card, y, "WORK TIME  " + std::to_string(v101.stats.minutes) + " MIN", palette::TEXT_COLOR, 9.6f, true);
        y += 8.0f;
        ui.text(Rect(card.x + 14, y, card.w - 28, 16), L"TOP AIRPORTS", palette::FAINT, 8.2f, true, Align::Leading, true);
        y += 20.0f;
        auto airports = v101.stats.airports;
        std::sort(airports.begin(), airports.end(), [](const auto& a, const auto& b) {
            return a.second != b.second ? a.second > b.second : a.first < b.first;
        });
        if (airports.empty()) v101Line(ui, card, y, "NO AIRPORT ACTIVITY RECORDED YET.", palette::FAINT, 8.6f);
        for (size_t i = 0; i < airports.size() && i < 6; ++i) {
            v101Line(ui, card, y, airports[i].first + "  ·  " + std::to_string(airports[i].second) + " FLIGHT(S)",
                     i == 0 ? palette::ACCENT : palette::DIM, 9.0f, i == 0);
        }
        y += 6.0f;
        v101Line(ui, card, y, "SESSION COUNTERS RESET WHEN THE DESKTOP APP CLOSES.", palette::FAINT, 8.0f);
    } else if (v101.tab == 8) {
        Rect card(content.x, content.y, content.w, content.h);
        v101Card(ui, card);
        float y = card.y + 12.0f;
        ui.text(Rect(card.x + 14, y, card.w - 28, 18), L"TRAINING FROM REPLAY", palette::ACCENT, 9.6f, true, Align::Leading, true);
        y += 24.0f;
        const auto& track = snap->replay;
        if (track.points.size() < 2) {
            v101Line(ui, card, y, "LOAD A REPLAY FLIGHT FIRST; THE RECORDING BECOMES A TRAINING SCENARIO.");
        } else {
            if (v101.replayEventKey != track.callsign + "|" + std::to_string(track.rangeFrom)) {
                v101.replayEventKey = track.callsign + "|" + std::to_string(track.rangeFrom);
                v101.replayEvents = v101::replayTimelineEvents(track.points, track.events);
                v101.training = v101::trainingFromReplay(track.callsign, track.points, track.events);
                v101.trainingReady = v101.training.valid;
                v101.trainingRunning = false;
                v101.trainingComplete = false;
                v101.trainingStep = 0;
            }
            if (!v101.trainingReady && (v101.training = v101::trainingFromReplay(track.callsign, track.points, track.events)).valid) {
                v101.trainingReady = true;
            }
            if (v101.training.valid) {
                v101Line(ui, card, y, v101.training.title, palette::ACCENT, 9.8f, true);
                v101Line(ui, card, y, "DURATION " + v101Offset(v101.training.durationSec) + "  ·  " + std::to_string(v101.training.traffic.size()) +
                         " TRAFFIC SAMPLE(S)  ·  " + std::to_string(v101.training.events.size()) + " EVENT(S)", palette::DIM, 8.8f);
                y += 8.0f;
                ui.text(Rect(card.x + 14, y, card.w - 28, 16), L"SCENARIO STEPS", palette::FAINT, 8.2f, true, Align::Leading, true);
                y += 20.0f;
                const int total = (int)v101.training.steps.size();
                for (int i = 0; i < total; ++i) {
                    const bool activeStep = v101.trainingRunning && !v101.trainingComplete && i == v101.trainingStep;
                    const bool doneStep = v101.trainingRunning && i < v101.trainingStep;
                    const std::string prefix = doneStep ? "[x] " : (activeStep ? "> " : "");
                    v101Line(ui, card, y, prefix + std::to_string(i + 1) + ".  " + v101.training.steps[(size_t)i],
                             activeStep ? palette::ACCENT : (doneStep ? palette::SUCCESS : palette::TEXT_COLOR), 9.0f, activeStep);
                }
                y += 6.0f;
                if (v101.trainingRunning && v101.trainingComplete) {
                    v101Line(ui, card, y, "SCENARIO COMPLETE  ·  " + std::to_string(total) + "/" + std::to_string(total) + " STEPS", palette::SUCCESS, 9.4f, true);
                    button(Rect(card.x + 14.0f, y, 100, 26), "RESTART", "v101:training:restart", true, true);
                    y += 36.0f;
                } else if (v101.trainingRunning) {
                    v101Line(ui, card, y, "STEP " + std::to_string(v101.trainingStep + 1) + " OF " + std::to_string(total), palette::CYAN, 9.2f, true);
                    button(Rect(card.x + 14.0f, y, 140, 26), "COMPLETE STEP", "v101:training:next", true, true);
                    button(Rect(card.x + 164.0f, y, 100, 26), "RESTART", "v101:training:restart", false, true);
                    y += 36.0f;
                } else {
                    button(Rect(card.x + 14.0f, y, 140, 26), "START TRAINING", "v101:training:start", true, true);
                    button(Rect(card.x + 164.0f, y, 150, 26), "REBUILD SCENARIO", "v101:training:build", false, true);
                    y += 36.0f;
                }
                if (!v101.training.events.empty()) {
                    std::string list;
                    for (const auto& label : v101.training.events) {
                        if (!list.empty()) list += "  ·  ";
                        list += label;
                    }
                    v101Line(ui, card, y, "EVENTS  " + list, palette::CYAN, 8.6f);
                }
            } else {
                v101Line(ui, card, y, "THIS RECORDING IS TOO SHORT FOR A SCENARIO.");
            }
        }
    }
}

bool App::handleV101Action(const std::string& id) {
    if (id.rfind("v101:", 0) != 0) return false;
    auto snap = snapshot();
    if (id.rfind("v101:tab:", 0) == 0) {
        try { v101.tab = std::clamp(std::stoi(id.substr(9)), 0, 8); } catch (...) {}
        invalidate();
        return true;
    }
    if (id.rfind("v101:whatif:", 0) == 0) {
        const std::string arg = id.substr(12);
        const auto rows = v101::trafficFromAircraft(snap->aircraft);
        const auto* target = v101SelectedRow(rows, selected);
        if (target) {
            const int base = v101.whatIfHeading < 0 ? target->heading : v101.whatIfHeading;
            if (arg == "reset") v101.whatIfHeading = target->heading;
            else if (arg == "apply") {
                const int heading = v101.whatIfHeading < 0 ? target->heading : v101.whatIfHeading;
                const double rad = (double)heading * 3.141592653589793 / 180.0;
                const double reach = 20.0 * v101::NM_UNITS;
                hdgTool = true;
                hdgAim = true;
                hdgAimX = (float)(target->x + std::sin(rad) * reach);
                hdgAimY = (float)(target->y - std::cos(rad) * reach);
                invalidate();
                return true;
            } else {
                try { v101.whatIfHeading = ((base + std::stoi(arg)) % 360 + 360) % 360; } catch (...) {}
            }
        }
        invalidate();
        return true;
    }
    if (id == "v101:declutter:toggle") {
        v101.declutterEnabled = !v101.declutterEnabled;
        v101SavePrefs(v101);
        invalidate();
        return true;
    }
    if (id.rfind("v101:strip:", 0) == 0) {
        const std::string key = id.substr(11);
        const std::string bays[] = {"DEP", "TAXI", "ARR"};
        auto rows = v101::trafficFromAircraft(snap->aircraft);
        auto board = v101::buildFlightStrips(rows, airport);
        for (const auto& move : v101.stripMoves) {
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
        for (auto& move : v101.stripMoves) {
            if (move.first == key) {
                move.second = nextBay;
                updated = true;
            }
        }
        if (!updated) v101.stripMoves.emplace_back(key, nextBay);
        v101.strips = v101::moveStrip(board, key, nextBay);
        invalidate();
        return true;
    }
    if (id.rfind("v101:profile:slot:", 0) == 0) {
        try { v101.profileSlot = std::clamp(std::stoi(id.substr(18)), 0, 2); } catch (...) {}
        invalidate();
        return true;
    }
    if (id == "v101:profile:save") {
        const char* slots[] = {"GND", "TWR", "CTR"};
        v101::saveControllerProfile(v101.profiles, slots[std::clamp(v101.profileSlot, 0, 2)], targetRange, (long long)std::time(nullptr));
        v101SavePrefs(v101);
        invalidate();
        return true;
    }
    if (id == "v101:profile:load") {
        const char* slots[] = {"GND", "TWR", "CTR"};
        bool ok = false;
        const double savedRange = v101::loadControllerProfile(v101.profiles, slots[std::clamp(v101.profileSlot, 0, 2)], ok);
        if (ok) {
            targetRange = (float)savedRange;
            this->range = (float)savedRange;
        }
        invalidate();
        return true;
    }
    if (id.rfind("v101:taxi:cell:", 0) == 0) {
        int r = 0;
        int c = 0;
        if (sscanf_s(id.c_str() + 15, "%d:%d", &r, &c) == 2) {
            const int px = std::clamp(c * 10 + 5, 0, 100);
            const int py = std::clamp((int)std::lround((r + 0.5) * (100.0 / 6.0)), 0, 100);
            v101.taxi = v101::addTaxiPoint(v101.taxi, px, py);
            v101.shareText.clear();
        }
        invalidate();
        return true;
    }
    if (id == "v101:taxi:undo") {
        v101.taxi = v101::undoTaxiPoint(v101.taxi);
        v101.shareText.clear();
        invalidate();
        return true;
    }
    if (id == "v101:taxi:clear") {
        v101.taxi.points.clear();
        v101.shareText.clear();
        invalidate();
        return true;
    }
    if (id == "v101:taxi:share") {
        v101.shareText = v101::taxiShareUrl("https://atc24radar.atasoft.xyz/", v101.taxi);
        v101CopyClipboard(v101.shareText);
        invalidate();
        return true;
    }
    if (id == "v101:training:build") {
        const auto& track = snap->replay;
        if (track.points.size() >= 2) {
            v101.training = v101::trainingFromReplay(track.callsign, track.points, track.events);
            v101.trainingReady = v101.training.valid;
            v101.trainingRunning = false;
            v101.trainingComplete = false;
            v101.trainingStep = 0;
        }
        invalidate();
        return true;
    }
    if (id == "v101:training:start") {
        if (v101.training.valid) {
            v101.trainingRunning = true;
            v101.trainingComplete = false;
            v101.trainingStep = 0;
        }
        invalidate();
        return true;
    }
    if (id == "v101:training:next") {
        if (v101.training.valid && v101.trainingRunning && !v101.trainingComplete) {
            const int total = (int)v101.training.steps.size();
            v101.trainingStep = std::min(total, v101.trainingStep + 1);
            v101.trainingComplete = v101.trainingStep >= total;
        }
        invalidate();
        return true;
    }
    if (id == "v101:training:restart") {
        v101.trainingRunning = false;
        v101.trainingComplete = false;
        v101.trainingStep = 0;
        invalidate();
        return true;
    }
    return false;
}

}
