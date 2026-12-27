#include "pages_internal.h"

namespace atc {
using namespace pages_detail;

void App::drawOnlineAtcs(Rect body) {
    auto snap = snapshot();
    ui.clip(body);
    std::vector<const Controller*> active;
    for (const auto& controller : snap->controllers) {
        if (!controller.holder.empty() && !controller.airport.empty()) active.push_back(&controller);
    }
    float y = body.y;
    ui.text(Rect(body.x, y, body.w - 100, 16),
            utf8ToWide("ONLINE ATCS (" + std::to_string(active.size()) + ")"),
            palette::FAINT, 8.0f, true, Align::Leading, true);
    y += 24;

    if (active.empty()) {
        ui.text(Rect(body.x, y + 20, body.w, 40), L"No active controllers online.",
                palette::DIM, 10.0f, false, Align::Leading, true);
        ui.clipPop();
        return;
    }

    // renderAtcOverlay(): group by the FIELD a position works, not by the raw
    // code. IRCC CTR belongs to IRFD and IOCC CTR to ITKO. The old flat list
    // printed one undifferentiated row per seat and never showed the queue.
    std::map<std::string, std::vector<const Controller*>> groups;
    for (const Controller* controller : active) {
        std::string field = atcFieldForController(controller->airport, airport);
        if (field.empty()) field = upper(controller->airport);
        groups[field].push_back(controller);
    }
    std::vector<std::string> order;
    if (groups.count(airport)) order.push_back(airport);
    for (const auto& entry : groups) {
        if (entry.first != airport) order.push_back(entry.first);
    }

    const float gap = 10.0f;
    const bool twoColumns = body.w >= 430.0f;
    const float cardW = twoColumns ? (body.w - gap) * 0.5f : body.w;
    const float cardH = 88.0f;
    auto toneFor = [](const std::string& position) {
        if (position.rfind("GND", 0) == 0 || position == "DEL") return palette::SUCCESS;
        if (position.rfind("TWR", 0) == 0) return palette::CYAN;
        if (position.rfind("APP", 0) == 0) return palette::ACCENT;
        if (position.find("CTR") != std::string::npos || position == "CTR") return palette::WARNING;
        return palette::CYAN;
    };

    for (const auto& field : order) {
        const auto& controllers = groups[field];
        Rect head(body.x, y, body.w, 22);
        if (head.bottom() > body.y && head.y < body.bottom()) {
            ui.circle(head.x + 5.0f, head.y + 11.0f, 3.0f, palette::SUCCESS, true);
            ui.text(Rect(head.x + 15.0f, head.y, head.w - 90.0f, head.h), utf8ToWide(field),
                    palette::TEXT_COLOR, 10.0f, true, Align::Leading, true, false, Align::Center);
            ui.text(Rect(head.right() - 92.0f, head.y, 92.0f, head.h),
                    utf8ToWide(std::to_string(controllers.size()) + " online"),
                    palette::FAINT, 8.0f, false, Align::Trailing, true, false, Align::Center);
            hit(head, "airport:" + field);
        }
        y += 24.0f;

        for (size_t i = 0; i < controllers.size(); i += twoColumns ? 2 : 1) {
            for (size_t column = 0; column < (twoColumns ? 2u : 1u); ++column) {
                if (i + column >= controllers.size()) break;
                const Controller& controller = *controllers[i + column];
                Rect card(body.x + (float)column * (cardW + gap), y, cardW, cardH);
                if (card.bottom() <= body.y || card.y >= body.bottom()) continue;
                const std::string position = upper(controller.position.empty() ? controller.airport : controller.position);
                const Color tone = toneFor(position);
                ui.fill(card, controller.airport == airport ? palette::PANEL_ALT : palette::PANEL, 6.0f);
                ui.stroke(card, controller.airport == airport ? palette::ACCENT.withAlpha(0.45f) : palette::BORDER,
                          1.0f, 6.0f);

                ui.text(Rect(card.x + 12.0f, card.y + 9.0f, card.w - 84.0f, 16.0f),
                        utf8ToWide(upper(controller.airport)), palette::CYAN, 10.5f, true,
                        Align::Leading, true);
                Rect pill(card.right() - 66.0f, card.y + 8.0f, 54.0f, 18.0f);
                ui.fill(pill, tone.withAlpha(0.14f), 4.0f);
                ui.stroke(pill, tone.withAlpha(0.45f), 1.0f, 4.0f);
                ui.text(pill, utf8ToWide(position), tone, 7.8f, true, Align::Center, true, false, Align::Center);

                ui.circle(card.x + 17.0f, card.y + 41.0f, 3.0f, palette::SUCCESS, true);
                ui.text(Rect(card.x + 26.0f, card.y + 32.0f, card.w - 38.0f, 16.0f),
                        utf8ToWide(controller.holder), palette::TEXT_COLOR, 9.2f, false,
                        Align::Leading, true);

                Rect badge(card.x + 12.0f, card.y + 60.0f, 78.0f, 17.0f);
                const bool waiting = controller.queue > 0;
                ui.fill(badge, (waiting ? palette::WARNING : palette::FAINT).withAlpha(0.10f), 4.0f);
                ui.text(badge, utf8ToWide(std::to_string(controller.queue) + " waiting"),
                        waiting ? palette::WARNING : palette::FAINT, 7.6f, true,
                        Align::Center, true, false, Align::Center);
                const std::string next = controller.queueNext.empty()
                    ? (waiting ? std::string("next --") : std::string("no queue"))
                    : "next " + controller.queueNext;
                ui.text(Rect(card.x + 98.0f, card.y + 60.0f, card.w - 110.0f, 17.0f),
                        utf8ToWide(next), palette::DIM, 7.8f, false, Align::Leading, true, false, Align::Center);
                hit(card, "airport:" + controller.airport);
            }
            y += cardH + 8.0f;
        }
        y += 6.0f;
    }
    ui.clipPop();
}

// Item 7b: one scrollbar helper for the native scrolling pages. Track, thumb,
// hit area and drag geometry are computed here only; Live traffic and Airport
// overview (and any later page) call this instead of copying the block.
Rect App::pageScrollbar(const Rect& body, float contentH, float viewH, float scroll, const std::string& id) {
    const float maxScroll = std::max(0.0f, contentH - viewH);
    if (maxScroll <= 0.5f) return {};
    const float trackY = body.y + 4.0f;
    const float trackH = std::max(24.0f, body.h - 8.0f);
    const float thumbH = std::max(28.0f, trackH * viewH / std::max(viewH, contentH));
    const float thumbY = trackY + (trackH - thumbH) * std::clamp(scroll / maxScroll, 0.0f, 1.0f);
    ui.fill({body.right() - 3.0f, trackY, 2.0f, trackH}, palette::BORDER, 1.0f);
    ui.fill({body.right() - 3.0f, thumbY, 2.0f, thumbH}, palette::CYAN.withAlpha(0.55f), 1.0f);
    Rect track{body.right() - 9.0f, trackY, 8.0f, trackH};
    hit(track, id);
    return track;
}

float App::scrollbarValueForY(const Rect& track, float y, float contentH, float viewH) {
    const float maxScroll = std::max(0.0f, contentH - viewH);
    const float t = std::clamp((y - track.y) / std::max(1.0f, track.h), 0.0f, 1.0f);
    return t * maxScroll;
}

float App::wheelScroll(float scroll, float contentH, float viewH, float delta) {
    const float maxScroll = std::max(0.0f, contentH - viewH);
    return std::clamp(scroll - delta / 120.0f * 64.0f, 0.0f, maxScroll);
}

void App::drawTracked(Rect body) {
    // v10.0.0 web parity: the A/C counter opens the website's "Live traffic"
    // list (src/trafficList.js): every aircraft in the live feed, ranked
    // conflict -> approach -> on ground -> en route, then by
    // distance from the selected field. The old page only showed the
    // /api-track watch ranking, which stays empty on a quiet network even when
    // the map is full of live traffic.
    auto snap = snapshot();
    ui.clip(body);
    float y = body.y;
    const DWORD nowTick = GetTickCount();
    const AirportPoint* stationPoint = findAirport(airport);

    struct LiveRow {
        const Aircraft* ac = nullptr;
        int rank = 4;
        std::wstring priority;
        Color tone = palette::TEXT_COLOR;
        double distanceNm = 1e9;
    };
    std::vector<LiveRow> rows;
    rows.reserve(snap->aircraft.size());
    for (const auto& ac : snap->aircraft) {
        LiveRow row;
        row.ac = &ac;
        bool conflict = false;
        for (const auto& marker : trafficMarkers) {
            if ((DWORD)(nowTick - marker.at) > 3000) continue;
            if (marker.key.find("traffic-") != 0) continue;
            if (marker.key.find("-vs-" + ac.key) != std::string::npos ||
                marker.key.find(ac.key + "-vs-") != std::string::npos) {
                conflict = true;
                break;
            }
        }
        if (stationPoint) {
            const double dx = ac.x - stationPoint->x, dy = ac.y - stationPoint->y;
            row.distanceNm = std::sqrt(dx * dx + dy * dy) / (double)SCOPE_NM_UNITS;
        }
        const bool approach = !ac.ground && !ac.arr.empty() && upper(ac.arr) == upper(airport) && row.distanceNm <= 40.0;
        if (ac.emergency || ac.emergencyFeed) {
            row.rank = 0; row.priority = L"EMERGENCY"; row.tone = palette::DANGER;
        } else if (conflict) {
            row.rank = 1; row.priority = L"CONFLICT"; row.tone = palette::WARNING;
        } else if (approach) {
            row.rank = 2; row.priority = L"APPROACH"; row.tone = palette::CYAN;
        } else if (ac.ground) {
            row.rank = 3; row.priority = L"ON GROUND"; row.tone = palette::FAINT;
        } else {
            row.rank = 4; row.priority = L"EN ROUTE"; row.tone = palette::TEXT_COLOR;
        }
        rows.push_back(row);
    }
    std::stable_sort(rows.begin(), rows.end(), [](const LiveRow& a, const LiveRow& b) {
        if (a.rank != b.rank) return a.rank < b.rank;
        if (a.distanceNm != b.distanceNm) return a.distanceNm < b.distanceNm;
        return upper(a.ac->callsign) < upper(b.ac->callsign);
    });

    // One column table drives the header and every row, so a column offset
    // cannot drift between the two. Offsets are measured from the pane's left
    // edge (or from the right edge for the trailing DIST column).
    enum class TrackedCol { Priority, Callsign, Type, Alt, Gs, Hdg, Route, Squawk, Dist };
    struct TrackedColumn {
        TrackedCol id;
        const wchar_t* label;
        float headerX, headerW; // header rect: body.x + headerX (right - headerX when trailing)
        float cellX, cellW;     // cell rect: line.x + cellX (line.right() - cellX when trailing)
        bool trailing = false;
        bool wideOnly = false;  // needs a wide pane (>= 900 px)
    };
    static constexpr TrackedColumn kColumns[] = {
        {TrackedCol::Priority, L"PRIORITY", 34.0f, 90.0f, 34.0f, 86.0f},
        {TrackedCol::Callsign, L"CALLSIGN", 132.0f, 140.0f, 132.0f, 150.0f},
        {TrackedCol::Type, L"TYPE", 288.0f, 130.0f, 288.0f, 130.0f},
        {TrackedCol::Alt, L"ALT", 424.0f, 90.0f, 424.0f, 90.0f},
        {TrackedCol::Gs, L"GS", 512.0f, 80.0f, 512.0f, 80.0f},
        {TrackedCol::Hdg, L"HDG", 588.0f, 70.0f, 588.0f, 70.0f},
        {TrackedCol::Route, L"ROUTE", 664.0f, 110.0f, 664.0f, 116.0f},
        {TrackedCol::Squawk, L"SQK", 790.0f, 80.0f, 790.0f, 80.0f, false, true},
        {TrackedCol::Dist, L"DIST", 84.0f, 84.0f, 84.0f, 76.0f, true, false},
    };
    const bool wide = body.w >= 900.0f;
    auto cellRect = [&](const TrackedColumn& col, const Rect& line) {
        const float cx = col.trailing ? line.right() - col.cellX : line.x + col.cellX;
        float cw = col.cellW;
        // ROUTE yields to DIST on narrow panes instead of clipping.
        if (col.id == TrackedCol::Route && !wide) cw = std::max(60.0f, body.w - 664.0f - 96.0f);
        return Rect(cx, line.y, cw, line.h);
    };

    // Wheel over the pane and the scrollbar on the right scroll the whole
    // page: every aircraft in the feed and the tracked block stay reachable at
    // any window height (same interactive pattern as the settings overlay).
    const float listHeight = 44.0f + (rows.empty() ? 56.0f : 16.0f + (float)rows.size() * 42.0f + 10.0f);
    const float trackedHeight = 62.0f + (snap->tracked.ranking.empty()
        ? 40.0f : (float)snap->tracked.ranking.size() * 52.0f + 40.0f);
    trafficViewH = body.h;
    trafficContentH = listHeight + trackedHeight + 8.0f;
    scrollTraffic = std::clamp(scrollTraffic, 0.0f, std::max(0.0f, trafficContentH - trafficViewH));
    y = body.y - scrollTraffic;

    // Header: live counter + subtitle (the pane title already says LIVE TRAFFIC).
    ui.text(Rect(body.x, y, body.w - 200, 14), utf8ToWide("LIVE FEED  ·  " + upper(airport)), palette::CYAN, 8.0f, true,
            Align::Leading, true);
    const std::string ageText = snap->dataAt > 0 ? wideToUtf8(ageLabel(snap->dataAt)) : std::string("waiting");
    ui.text(Rect(body.right() - 320, y, 320, 14),
            utf8ToWide(fmtInt((int)rows.size()) + " aircraft  ·  " + ageText + "  ·  POLL"),
            snap->dataAt > 0 ? palette::SUCCESS : palette::WARNING, 8.0f, true, Align::Trailing, true);
    y += 18;
    ui.text(Rect(body.x, y, body.w, 16),
            L"Ranked by conflict, approach and ground, then distance from this field. Click a row to open the aircraft on the scope; wheel over the pane scrolls the list.",
            palette::DIM, 8.6f, false, Align::Leading, true);
    y += 26;

    if (rows.empty()) {
        Rect empty(body.x, y, body.w, 46);
        ui.fill(empty, palette::PANEL_SOFT, 6.0f);
        ui.stroke(empty, palette::BORDER, 1.0f, 6.0f);
        ui.text(Rect(empty.x + 14, empty.y, empty.w - 28, empty.h),
                snap->dataAt > 0 ? L"No aircraft on the live feed right now." : L"Waiting for the live feed…",
                palette::DIM, 9.5f, false, Align::Leading, true, false, Align::Center);
        y += 56;
    } else {
        // Header row from the column table (SQK only on a wide pane).
        for (const TrackedColumn& col : kColumns) {
            if (col.wideOnly && !wide) continue;
            const float hx = col.trailing ? body.right() - col.headerX : body.x + col.headerX;
            ui.text(Rect(hx, y, col.headerW, 12), col.label, palette::FAINT, 8.0f, true,
                    col.trailing ? Align::Trailing : Align::Leading, true);
        }
        y += 16;
        for (size_t i = 0; i < rows.size(); ++i) {
            const LiveRow& row = rows[i];
            const Aircraft& ac = *row.ac;
            Rect line(body.x, y, body.w, 38);
            if (line.bottom() > body.y && line.y < body.bottom()) {
                const bool sel = selected == ac.key || selected == ac.callsign;
                const bool hot = hovered(line);
                ui.fill(line, sel ? palette::PANEL_ALT : (hot ? palette::CONTROL.withAlpha(0.55f) : palette::PANEL_SOFT),
                        5.0f);
                ui.stroke(line, sel ? palette::ACCENT : palette::BORDER,
                          1.0f, 5.0f);
                ui.fill(Rect(line.x, line.y + 5, 3.0f, line.h - 10), row.tone, 1.5f);
                ui.text(Rect(line.x + 10, line.y, 22, line.h), utf8ToWide(std::to_string(i + 1)),
                        palette::FAINT, 8.4f, true, Align::Leading, true, false, Align::Center);
                // Cells from the same column table as the header.
                for (const TrackedColumn& col : kColumns) {
                    if (col.wideOnly && !wide) continue;
                    Rect cell = cellRect(col, line);
                    switch (col.id) {
                        case TrackedCol::Priority: {
                            Rect pill(cell.x, cell.y + 10, cell.w, 18);
                            ui.fill(pill, row.tone.withAlpha(0.14f), 4.0f);
                            ui.stroke(pill, row.tone.withAlpha(0.45f), 1.0f, 4.0f);
                            ui.text(pill, row.priority, row.tone, 7.6f, true, Align::Center, true, false, Align::Center);
                            break;
                        }
                        case TrackedCol::Callsign: {
                            ui.text(Rect(cell.x, cell.y + 5, cell.w, 16),
                                    ui.ellipsis(utf8ToWide(ac.callsign.empty() ? ac.key : ac.callsign), cell.w - 2.0f, 10.5f, true, false),
                                    palette::TEXT_COLOR, 10.5f, true, Align::Leading, true);
                            const std::string sub = (!ac.filedCallsign.empty() && ac.filedCallsign != ac.callsign)
                                ? ac.filedCallsign : (!ac.registration.empty() ? ac.registration : ac.player);
                            ui.text(Rect(cell.x, cell.y + 21, cell.w, 12),
                                    ui.ellipsis(utf8ToWide(sub), cell.w - 2.0f, 8.2f, false, false),
                                    palette::FAINT, 8.2f, false, Align::Leading, true);
                            break;
                        }
                        case TrackedCol::Type:
                            ui.text(cell, ui.ellipsis(utf8ToWide(ac.type.empty() ? "—" : ac.type), cell.w - 2.0f, 9.0f, false, false),
                                    palette::DIM, 9.0f, false, Align::Leading, true, false, Align::Center);
                            break;
                        case TrackedCol::Alt:
                            ui.text(cell, ac.ground ? L"GND" : utf8ToWide(fmtInt(ac.altitude) + " ft"),
                                    ac.ground ? palette::FAINT : palette::TEXT_COLOR, 9.0f, true, Align::Leading, true, false, Align::Center);
                            break;
                        case TrackedCol::Gs:
                            ui.text(cell, utf8ToWide(std::to_string(ac.ground ? ac.groundspeed : ac.speed) + " kt"),
                                    palette::DIM, 9.0f, false, Align::Leading, true, false, Align::Center);
                            break;
                        case TrackedCol::Hdg: {
                            wchar_t hdg[16];
                            swprintf(hdg, 16, L"%03d°", ((ac.heading % 360) + 360) % 360);
                            ui.text(cell, hdg, palette::DIM, 9.0f, false, Align::Leading, true, false, Align::Center);
                            break;
                        }
                        case TrackedCol::Route: {
                            const std::wstring route = (ac.dep.empty() && ac.arr.empty())
                                ? std::wstring(L"—")
                                : utf8ToWide((ac.dep.empty() ? std::string("—") : ac.dep) + "→" + (ac.arr.empty() ? std::string("—") : ac.arr));
                            ui.text(cell, ui.ellipsis(route, cell.w, 9.0f, true, false), palette::CYAN, 9.0f, true,
                                    Align::Leading, true, false, Align::Center);
                            break;
                        }
                        case TrackedCol::Squawk:
                            ui.text(cell, utf8ToWide(ac.squawk.empty() ? "—" : ac.squawk), palette::DIM, 9.0f, false,
                                    Align::Leading, true, false, Align::Center);
                            break;
                        case TrackedCol::Dist: {
                            // Distance always fits at the right edge, whatever the pane width.
                            wchar_t dist[24];
                            if (row.distanceNm < 1e8) swprintf(dist, 24, L"%.1f NM", row.distanceNm); else wcscpy(dist, L"—");
                            ui.text(cell, dist, palette::FAINT, 8.6f, false, Align::Trailing, true, false, Align::Center);
                            break;
                        }
                    }
                }
                hit(line, "ac:" + ac.key);
            }
            y += 42;
            if (y > body.bottom() + 30) break;
        }
        y += 10;
    }

    // Most tracked: the shared /api-track ranking stays as its own block.
    ui.text(Rect(body.x, y, body.w, 14), L"LIVE ON THE NETWORK", palette::FAINT, 8.0f, true,
            Align::Leading, true);
    ui.text(Rect(body.x, y + 16, body.w - 30, 22), L"Most Tracked Aircraft", palette::TEXT_COLOR, 13.5f,
            true, Align::Leading, false);
    ui.text(Rect(body.x, y + 40, body.w, 14),
            utf8ToWide(std::to_string(snap->tracked.watching) + " controllers watching right now"),
            palette::CYAN, 8.4f, false, Align::Leading, true);
    y += 62;

    if (snap->tracked.ranking.empty()) {
        ui.text(Rect(body.x, y + 6, body.w, 30),
                L"No aircraft is being tracked on the network yet. Select an aircraft and it appears here for everyone.",
                palette::DIM, 9.0f, false, Align::Leading, true);
    } else {
        auto findLive = [&](const std::string& callsign) -> const Aircraft* {
            for (const auto& ac : snap->aircraft) {
                if (upper(ac.callsign) == upper(callsign) || upper(ac.key) == upper(callsign)) return &ac;
            }
            return nullptr;
        };

        int rank = 0;
        for (const auto& entry : snap->tracked.ranking) {
            ++rank;
            const Aircraft* ac = findLive(entry.callsign);
            Rect row(body.x, y, body.w, 48);
            if (row.bottom() > body.y && row.y < body.bottom()) {
                const bool sel = ac && selected == ac->key;
                ui.fill(row, sel ? palette::PANEL_ALT : palette::PANEL, 6.0f);
                ui.stroke(row, sel ? palette::ACCENT.withAlpha(0.55f) : palette::BORDER, 1.0f, 6.0f);
                ui.text(Rect(row.x + 10, row.y, 24, row.h), utf8ToWide(std::to_string(rank)),
                        palette::FAINT, 9.0f, true, Align::Leading, true, false, Align::Center);
                ui.text(Rect(row.x + 34, row.y + 7, 150, 18),
                        ui.ellipsis(utf8ToWide(entry.callsign), 150.0f, 10.5f, true, false),
                        ac ? palette::TEXT_COLOR : palette::DIM, 10.5f, true, Align::Leading, true);
                std::string detail = "Not currently on the scope";
                if (ac) detail = (ac->type.empty() ? std::string("Aircraft") : ac->type) + " · " +
                                 (ac->ground ? std::string("GND") : std::to_string(ac->altitude) + " ft");
                ui.text(Rect(row.x + 34, row.y + 25, 230, 14), utf8ToWide(detail), palette::DIM, 8.2f,
                        false, Align::Leading, true);
                wchar_t watching[32];
                swprintf(watching, 32, L"◉ %d", entry.viewers);
                ui.text(Rect(row.right() - 96, row.y + 7, 86, 16), watching, palette::CYAN, 9.5f, true,
                        Align::Trailing, true);
                ui.text(Rect(row.right() - 96, row.y + 24, 86, 14), L"watching", palette::FAINT, 7.6f,
                        false, Align::Trailing, true);
                if (ac) hit(row, "ac:" + ac->key);
            }
            y += 52;
        }
        ui.text(Rect(body.x, y + 6, body.w, 30),
                L"A callsign opens the aircraft on the map. Counts are the distinct signed-in controllers watching it in the last 90 seconds.",
                palette::FAINT, 8.0f, false, Align::Leading, false, true);
    }
    ui.clipPop();

    // Slim interactive scrollbar on the right edge of the pane: drag the
    // thumb or click the track (one shared helper, see pageScrollbar).
    trafficScrollTrack = pageScrollbar(body, trafficContentH, trafficViewH, scrollTraffic, "traffic:scroll");
}

void App::drawAirportOverview(Rect body) {
    // v10 web parity: the website's airport overview panel (src/airportPanel.js
    // airportOverview()). Fields, runways + headings, centre code and the whole
    // frequency table (CTR, own regional TWRs, GND) come from the generated
    // table desktop/src/airport_info_data.h, so the browser and this page list
    // the same content, including the sibling towers of the region. Opens from
    // any airport selection (search, station menu, ATIS card, ATC card).
    auto snap = snapshot();
    const std::string code = upper(airport);
    const airportinfo::Field* field = airportinfo::findField(code.c_str());
    ui.clip(body);
    const float x = body.x;
    const float w = std::max(120.0f, body.w - 14.0f); // right gutter = scrollbar
    float y = body.y - scrollAirport;

    auto panel = [&](Rect r, float radius = 8.0f) {
        ui.fill(r, palette::PANEL, radius);
        ui.stroke(r, palette::BORDER, 1.0f, radius);
    };
    auto section = [&](const wchar_t* title) {
        ui.text(Rect(x, y, w, 14), title, palette::FAINT, 8.2f, true, Align::Leading, true);
        y += 20.0f;
    };
    // Chip row: wraps onto a new line when the pane is narrow.
    auto chipsRow = [&](const std::vector<std::pair<std::wstring, Color>>& items, float top) {
        float cx = x;
        float cy = top;
        if (items.empty()) {
            ui.text(Rect(x, cy, w, 22), L"None published", palette::DIM, 8.8f, false, Align::Leading, true, false, Align::Center);
            return cy + 26.0f - top;
        }
        for (const auto& item : items) {
            const float cw = std::min(w, std::max(46.0f, ui.textWidth(item.first, 8.6f, true) + 20.0f));
            if (cx > x && cx + cw > x + w) { cx = x; cy += 28.0f; }
            Rect chip(cx, cy, cw, 24.0f);
            ui.fill(chip, item.second.withAlpha(0.12f), 5.0f);
            ui.stroke(chip, item.second.withAlpha(0.38f), 1.0f, 5.0f);
            ui.text(chip, item.first, item.second, 8.6f, true, Align::Center, true, false, Align::Center);
            cx += cw + 8.0f;
        }
        return cy + 24.0f + 8.0f - top;
    };

    if (!field) {
        ui.text(Rect(x, y, w, 26), utf8ToWide(code + " — not in the network"), palette::TEXT_COLOR, 15.0f, true, Align::Leading, true);
        y += 32.0f;
        ui.text(Rect(x, y, w, 18), L"This code is not one of the 20 published stations.", palette::DIM, 9.0f, false, Align::Leading, true);
        y += 26.0f;
    } else {
        const std::string centre = field->centre ? field->centre : "";

        // Title and sub line, as the web panel header prints them.
        ui.text(Rect(x, y, w, 22), ui.ellipsis(utf8ToWide(code + " · " + field->fullName), w, 15.0f, true, false),
                palette::TEXT_COLOR, 15.0f, true, Align::Leading, true, false, Align::Center);
        y += 24.0f;
        std::string sub = field->name;
        if (!centre.empty()) sub += " · " + centre + " airspace";
        ui.text(Rect(x, y, w, 16), ui.ellipsis(utf8ToWide(sub), w, 9.0f, false, false), palette::DIM, 9.0f, false,
                Align::Leading, true);
        y += 26.0f;

        // Published ATIS for this field: active runways + Current ATIS block.
        const AtisReport* report = nullptr;
        for (const auto& entry : snap->atis) {
            if (upper(entry.airport) == code) { report = &entry; break; }
        }
        const AtisFields atis = report ? parseAtisFields(*report) : AtisFields{};
        const std::string letter = report ? upper(trim(report->letter)).substr(0, 1) : std::string();
        const std::string editor = report ? report->editor : std::string();

        // Key facts strip: ICAO, Airspace, Runways, ATIS.
        {
            const std::wstring values[4] = {
                utf8ToWide(code),
                utf8ToWide(centre.empty() ? "—" : centre + " CTR"),
                utf8ToWide(std::to_string(field->runwayCount)),
                letter.empty() ? std::wstring(L"Unavailable") : utf8ToWide("Information " + letter),
            };
            const wchar_t* labels[4] = {L"ICAO", L"AIRSPACE", L"RUNWAYS", L"ATIS"};
            const float gap = 8.0f;
            const float boxW = std::max(60.0f, (w - gap * 3.0f) / 4.0f);
            for (int i = 0; i < 4; ++i) {
                Rect box(x + i * (boxW + gap), y, boxW, 48.0f);
                panel(box, 7.0f);
                ui.text(Rect(box.x + 10, box.y + 6, box.w - 20, 12), labels[i], palette::FAINT, 7.6f, true,
                        Align::Leading, true);
                ui.text(Rect(box.x + 10, box.y + 20, box.w - 20, 18),
                        ui.ellipsis(values[i], box.w - 20.0f, 10.5f, true, false),
                        i == 3 && !letter.empty() ? palette::CYAN : palette::TEXT_COLOR, 10.5f, true,
                        Align::Leading, true);
            }
            y += 58.0f;
        }

        // Runways: name + published inbound heading.
        section(L"RUNWAYS");
        if (field->runwayCount <= 0) {
            ui.text(Rect(x, y, w, 22), L"No runways published", palette::DIM, 8.8f, false, Align::Leading, true);
            y += 28.0f;
        } else {
            const float cardW = 96.0f, cardH = 40.0f, gap = 8.0f;
            const int cols = std::max(1, (int)((w + gap) / (cardW + gap)));
            for (int i = 0; i < field->runwayCount; ++i) {
                const int col = i % cols;
                const int row = i / cols;
                Rect card(x + col * (cardW + gap), y + row * (cardH + gap), cardW, cardH);
                panel(card, 6.0f);
                const airportinfo::Runway& rwy = field->runways[i];
                ui.text(Rect(card.x + 10, card.y, 40, card.h), utf8ToWide(rwy.name), palette::TEXT_COLOR, 10.5f,
                        true, Align::Leading, true, false, Align::Center);
                wchar_t hdg[16];
                if (rwy.heading >= 0) swprintf(hdg, 16, L"%03d°", rwy.heading); else wcscpy(hdg, L"—");
                ui.text(Rect(card.right() - 48, card.y, 38, card.h), hdg, rwy.heading >= 0 ? palette::CYAN : palette::FAINT,
                        9.0f, false, Align::Trailing, true, false, Align::Center);
            }
            const int rows = (field->runwayCount + cols - 1) / cols;
            y += rows * (cardH + gap) + 8.0f;
        }

        // Active runways from the published ATIS (DEP RWY / ARR RWY).
        section(L"ACTIVE RUNWAYS");
        {
            auto join = [](const std::vector<std::string>& list) {
                std::string out;
                for (size_t i = 0; i < list.size(); ++i) { if (i) out += " "; out += list[i]; }
                return out;
            };
            std::vector<std::pair<std::wstring, Color>> chips;
            if (!atis.dep.empty()) chips.push_back({utf8ToWide("DEP RWY " + join(atis.dep)), palette::SUCCESS});
            if (!atis.arr.empty()) chips.push_back({utf8ToWide("ARR RWY " + join(atis.arr)), palette::ACCENT});
            y += chipsRow(chips, y) + 6.0f;
        }

        // Airspace chips + controllers online at the field or its centre.
        section(L"AIRSPACE");
        {
            std::vector<std::pair<std::wstring, Color>> chips = {
                {utf8ToWide("Center · " + (centre.empty() ? std::string("—") : centre)), palette::WARNING},
                {utf8ToWide("Tower · " + code), palette::CYAN},
                {utf8ToWide("Ground · " + code), palette::SUCCESS},
            };
            y += chipsRow(chips, y) + 4.0f;
            std::vector<const Controller*> online;
            for (const auto& controller : snap->controllers) {
                if (controller.holder.empty()) continue;
                const std::string where = upper(trim(controller.airport));
                if (where != code && (centre.empty() || where != centre)) continue;
                online.push_back(&controller);
            }
            if (online.empty()) {
                ui.text(Rect(x, y, w, 18), L"No controller online at this station right now", palette::DIM, 8.8f, false,
                        Align::Leading, true);
                y += 24.0f;
            } else {
                for (const Controller* controller : online) {
                    Rect row(x, y, w, 20.0f);
                    ui.circle(row.x + 6.0f, row.y + 10.0f, 3.0f, palette::SUCCESS);
                    const std::string position = upper(controller->position.empty() ? controller->airport : controller->position);
                    ui.text(Rect(row.x + 16, row.y, row.w - 16, row.h),
                            ui.ellipsis(utf8ToWide(upper(controller->airport) + " " + position + " — " + controller->holder),
                                        row.w - 16.0f, 9.0f, false, false),
                            palette::TEXT_COLOR, 9.0f, false, Align::Leading, true, false, Align::Center);
                    y += 21.0f;
                }
                y += 6.0f;
            }
            y += 6.0f;
        }

        // Frequencies: CTR, TWR (own field first, then the sibling towers of
        // the region), GND - the same rows and order as the web panel.
        section(L"FREQUENCIES");
        if (field->frequencyCount <= 0) {
            ui.text(Rect(x, y, w, 22), L"No frequencies published", palette::DIM, 8.8f, false, Align::Leading, true);
            y += 28.0f;
        } else {
            for (int i = 0; i < field->frequencyCount; ++i) {
                const airportinfo::Frequency& f = field->frequencies[i];
                Rect row(x, y, w, 28.0f);
                panel(row, 6.0f);
                const std::string role = f.role;
                const Color tone = role == "CTR" ? palette::WARNING : role == "GND" ? palette::SUCCESS : palette::CYAN;
                Rect pill(row.x + 8, row.y + 4, 30, 20);
                ui.fill(pill, tone.withAlpha(0.14f), 4.0f);
                ui.stroke(pill, tone.withAlpha(0.4f), 1.0f, 4.0f);
                ui.text(pill, utf8ToWide(role), tone, 7.6f, true, Align::Center, true, false, Align::Center);
                ui.text(Rect(row.x + 46, row.y, 160, row.h), utf8ToWide(f.code), palette::TEXT_COLOR, 10.0f, true,
                        Align::Leading, true, false, Align::Center);
                ui.text(Rect(row.right() - 136, row.y, 126, row.h), utf8ToWide(std::string(f.mhz) + " MHz"),
                        palette::TEXT_COLOR, 10.0f, true, Align::Trailing, true, false, Align::Center);
                y += 31.0f;
            }
            y += 4.0f;
        }

        // Current ATIS: letter chip, editor, verbatim report.
        section(L"CURRENT ATIS");
        {
            if (!letter.empty()) {
                const std::vector<std::pair<std::wstring, Color>> chip = {
                    {utf8ToWide("INFORMATION " + letter), palette::CYAN},
                };
                y += chipsRow(chip, y);
                if (!editor.empty()) {
                    ui.text(Rect(x, y, w, 14), utf8ToWide("Published by " + editor), palette::FAINT, 8.2f, false,
                            Align::Leading, true);
                    y += 18.0f;
                }
            }
            const auto verbatim = report ? atisVerbatimLines(*report) : std::vector<std::string>{};
            std::string bodyText;
            for (size_t i = 0; i < verbatim.size(); ++i) { if (i) bodyText += "\n"; bodyText += verbatim[i]; }
            if (bodyText.empty() && report && !report->content.empty()) bodyText = report->content;
            if (bodyText.empty()) {
                ui.text(Rect(x, y, w, 20), L"No published ATIS report for this field.", palette::DIM, 8.8f, false,
                        Align::Leading, true);
                y += 26.0f;
            } else {
                const std::wstring atisText = utf8ToWide(bodyText);
                const float textH = ui.textHeight(atisText, w - 24.0f, 8.8f, false, true, true);
                Rect box(x, y, w, textH + 20.0f);
                panel(box, 7.0f);
                ui.text(Rect(box.x + 12, box.y + 10, box.w - 24, textH), atisText, palette::TEXT_COLOR, 8.8f, false,
                        Align::Leading, true, true);
                y += box.h + 8.0f;
            }
        }
    }

    // Wheel over the pane and the slim scrollbar on the right scroll the whole
    // page (same interactive pattern as the settings overlay and Live traffic).
    airportViewH = body.h;
    airportContentH = (y + scrollAirport) - body.y + 12.0f;
    const float maxScroll = std::max(0.0f, airportContentH - airportViewH);
    scrollAirport = std::clamp(scrollAirport, 0.0f, maxScroll);
    ui.clipPop();

    airportScrollTrack = pageScrollbar(body, airportContentH, airportViewH, scrollAirport, "airport:scroll");
}

void App::drawCentre(Rect body) {
    auto snap = snapshot();
    ui.clip(body);
    float y = body.y;
    Rect card(body.x, y, body.w, 118);
    ui.fill(card, palette::PANEL, 9.0f);
    ui.stroke(card, palette::BORDER, 1.0f, 9.0f);
    ui.text(Rect(card.x + 14, card.y + 10, 180, 14), L"AIRSPACE", palette::FAINT, 8.0f, true, Align::Leading, true);
    ui.text(Rect(card.x + 14, card.y + 24, 200, 20), utf8ToWide(airport + "  ·  " + selectedAirportName()),
            palette::TEXT_COLOR, 13.0f, true, Align::Leading, true);
    ui.text(Rect(card.x + 14, card.y + 46, 140, 14), L"Radius (NM)", palette::FAINT, 8.0f, false, Align::Leading, true);
    button(Rect(card.x + 154, card.y + 42, 26, 22), "−", "centre:radius-", false, true);
    ui.text(Rect(card.x + 184, card.y + 42, 48, 22), std::to_wstring(centreRadius), palette::ACCENT, 10.0f, true,
            Align::Center, true, false, Align::Center);
    button(Rect(card.x + 236, card.y + 42, 26, 22), "+", "centre:radius+", false, true);
    ui.text(Rect(card.x + 14, card.y + 74, 200, 14), L"Auto-route on select", palette::TEXT_COLOR, 9.0f, false, Align::Leading, true);
    button(Rect(card.x + 154, card.y + 70, 60, 22), centreAutoRoute ? "ON" : "OFF", "centre:auto", centreAutoRoute, true);
    button(Rect(card.x + 222, card.y + 70, 120, 22), "REGENERATE", "centre:regenerate", false, true);
    button(Rect(card.x + 350, card.y + 70, 130, 22), "EMERGENCY DIVERT", "centre:emergency", false, true);
    y += 126;

    // src/centre.js Route Workshop: ARR / DEP / OFT, storage, visibility and
    // a vector suggestion for the selected aircraft. Draft points are clicked
    // on the radar itself, in map units, so pan and zoom do not move them.
    {
        Rect shop(body.x, y, body.w, 174);
        ui.fill(shop, palette::PANEL, 9.0f);
        ui.stroke(shop, extras.routeDrawing ? palette::ACCENT : palette::BORDER, 1.0f, 9.0f);
        ui.text(Rect(shop.x + 12, shop.y + 8, 190, 18), L"ROUTE WORKSHOP", palette::ACCENT, 9.0f, true, Align::Leading, true);
        ui.text(Rect(shop.x + 150, shop.y + 8, shop.w - 162, 18),
                utf8ToWide(extras.routeDrawing ? "DRAWING · " + std::to_string(extras.routeDraft.size()) + " points on the scope"
                                               : std::to_string(extras.routes.size()) + " saved routes"),
                extras.routeDrawing ? palette::CYAN : palette::FAINT, 7.8f, true, Align::Trailing, true);
        const char* kinds[] = {"ARR", "DEP", "OFT"};
        for (int i = 0; i < 3; ++i) {
            Rect chip(shop.x + 12 + i * 48.0f, shop.y + 32, 44, 24);
            const bool active = extras.routeKind == kinds[i];
            ui.fill(chip, active ? palette::ACCENT.withAlpha(0.2f) : palette::CONTROL, 5.0f);
            ui.stroke(chip, active ? palette::ACCENT : palette::BORDER, 1.0f, 5.0f);
            ui.text(chip, utf8ToWide(kinds[i]), active ? palette::TEXT_COLOR : palette::DIM, 8.2f, true, Align::Center, true, false, Align::Center);
            hit(chip, std::string("route:kind:") + kinds[i]);
        }
        const float right = shop.right() - 12;
        button(Rect(right - 72, shop.y + 32, 72, 24), extras.routeDrawing ? "FINISH" : "DRAW",
               extras.routeDrawing ? "route:finish" : "route:draw", extras.routeDrawing, true);
        if (extras.routeDrawing) button(Rect(right - 148, shop.y + 32, 68, 24), "CANCEL", "route:cancel", false, true);
        button(Rect(right - 250, shop.y + 32, 94, 24), "SUGGEST HDG", "route:suggest", false, true);
        field(Rect(shop.x + 164, shop.y + 32, std::max(80.0f, shop.w - 164 - 260), 24), extras.routeName,
              "Route name (e.g. KNIFE1)", "field:route-name", 43, false);
        float ry = shop.y + 64;
        if (extras.routes.empty()) {
            ui.text(Rect(shop.x + 12, ry + 4, shop.w - 24, 18),
                    L"No native routes yet. Pick a kind, press DRAW, then click the scope to place points. Freeform routes do not need a fix.",
                    palette::DIM, 8.4f, false, Align::Leading, true);
        } else {
            const int maxFirst = std::max(0, (int)extras.routes.size() - 4);
            const int first = std::clamp((int)extras.scrollRoutes, 0, maxFirst);
            extras.scrollRoutes = (float)first;
            for (int i = first; i < (int)extras.routes.size() && i < first + 4; ++i) {
                const auto& route = extras.routes[(size_t)i];
                Rect row(shop.x + 8, ry, shop.w - 16, 24);
                ui.fill(row, palette::PANEL_SOFT, 5.0f);
                ui.circle(row.x + 10, row.cy(), 3.2f, route.visible ? centreRouteColor(route.color) : palette::FAINT);
                ui.text(Rect(row.x + 20, row.y, 46, row.h), utf8ToWide(route.kind), palette::FAINT, 7.6f, true, Align::Leading, true, false, Align::Center);
                ui.text(Rect(row.x + 68, row.y, row.w - 240, row.h),
                        ui.ellipsis(utf8ToWide(route.name + "  ·  " + std::to_string(route.points.size()) + " pts  ·  " + route.airport),
                                    row.w - 250.0f, 8.4f, true, false),
                        route.visible ? palette::TEXT_COLOR : palette::FAINT, 8.4f, route.visible, Align::Leading, true, false, Align::Center);
                button(Rect(row.right() - 90, row.y + 2, 60, 20), route.visible ? "HIDE" : "SHOW",
                       "route:visible:" + std::to_string(i), route.visible, true);
                button(Rect(row.right() - 26, row.y + 2, 22, 20), "×", "route:delete:" + std::to_string(i), false, true);
                ry += 26;
            }
        }
        y += 182;
    }

    if (centreDebug) {
        Rect debug(body.x, y, body.w, 86);
        ui.fill(debug, palette::PANEL_SOFT, 7.0f);
        ui.stroke(debug, palette::CYAN.withAlpha(0.45f), 1.0f, 7.0f);
        ui.text(Rect(debug.x + 10, debug.y + 7, 200, 13), L"CENTRE DEBUG · LIVE VALUES", palette::CYAN,
                8.0f, true, Align::Leading, true);
        std::string selectedInfo = "no aircraft selected";
        for (const auto& ac : snap->aircraft) {
            if (ac.key != selected && ac.callsign != selected) continue;
            wchar_t buffer[96];
            swprintf(buffer, 96, L"%s · %d ft · %d kt · HDG %03d", utf8ToWide(ac.callsign).c_str(),
                     ac.altitude, ac.speed, ac.heading);
            selectedInfo = wideToUtf8(buffer);
            break;
        }
        ui.text(Rect(debug.x + 10, debug.y + 24, debug.w - 20, 14), utf8ToWide(selectedInfo),
                palette::TEXT_COLOR, 8.6f, true, Align::Leading, true);
        wchar_t line[180];
        swprintf(line, 180, L"airport %s · radius %d NM · range %.2f NM · pan %.0f/%.0f · traffic %d",
                 utf8ToWide(airport).c_str(), centreRadius, range, panX, panY, (int)snap->aircraft.size());
        ui.text(Rect(debug.x + 10, debug.y + 40, debug.w - 20, 14), line, palette::DIM, 8.4f, false,
                Align::Leading, true);
        ui.text(Rect(debug.x + 10, debug.y + 56, debug.w - 20, 14),
                utf8ToWide("My Position: " + (scopePosition.empty() ? std::string("Auto") : scopePosition) +
                           " · Alert Scope: " + (alertScope == 0 ? "This station" : alertScope == 1 ? "All stations" : "Off")),
                palette::FAINT, 8.2f, false, Align::Leading, true);
        y += 94;
    }

    // Website #centre-airspace-select is filled straight from airportInfo, so
    // every airport is a selectable airspace sector. The grid is that list.
    ui.text(Rect(body.x, y, body.w, 14), L"AIRSPACE SECTOR", palette::FAINT, 8.0f, true, Align::Leading, true);
    y += 18;
    const int columns = body.w > 760 ? 10 : body.w > 520 ? 7 : 5;
    const float gap = 4.0f;
    const float cellW = (body.w - gap * (columns - 1)) / columns;
    size_t airportCount = 0;
    const AirportPoint* airports = airportTable(airportCount);
    for (size_t i = 0; airports && i < airportCount; ++i) {
        const std::string code = airports[i].code;
        Rect chip(body.x + (float)(i % columns) * (cellW + gap),
                  y + (float)(i / columns) * 26.0f, cellW, 22);
        const bool active = code == airport;
        ui.fill(chip, active ? palette::ACCENT.withAlpha(0.22f) : palette::PANEL, 5.0f);
        ui.stroke(chip, active ? palette::ACCENT : palette::BORDER, 1.0f, 5.0f);
        ui.text(chip, utf8ToWide(code), active ? palette::ACCENT : palette::DIM, 8.4f, true,
                Align::Center, true, false, Align::Center);
        hit(chip, "airport:" + code);
    }
    y += (float)((airportCount + columns - 1) / columns) * 26.0f + 10;

    ui.text(Rect(body.x, y, body.w, 14), L"TRAFFIC IN THE SECTOR", palette::FAINT, 8.0f, true, Align::Leading, true);
    y += 20;
    int shown = 0;
    if (const AirportPoint* field = findAirport(airport)) {
        for (const auto& ac : snap->aircraft) {
            const float dx = (float)(ac.x - field->x), dy = (float)(ac.y - field->y);
            const float nm = std::sqrt(dx * dx + dy * dy) / 33.0714286f;
            if (nm > centreRadius) continue;
            ++shown;
            Rect row(body.x, y, body.w, 30);
            if (row.bottom() > body.y && row.y < body.bottom()) {
                ui.text(Rect(row.x, row.y, 120, 30),
                        ui.ellipsis(utf8ToWide(ac.callsign), 120.0f, 9.5f, true, false), palette::TEXT_COLOR, 9.5f, true,
                        Align::Leading, true, false, Align::Center);
                wchar_t info[64];
                swprintf(info, 64, L"%d ft  ·  %d kt  ·  %.1f NM", ac.altitude, ac.speed, nm);
                ui.text(Rect(row.x + 130, row.y, 240, 30), info, palette::DIM, 8.6f, false,
                        Align::Leading, true, false, Align::Center);
                ui.text(Rect(row.right() - 90, row.y, 84, 30),
                        utf8ToWide(ac.dep.empty() || ac.arr.empty() ? "—" : ac.dep + "→" + ac.arr),
                        palette::CYAN, 8.4f, false, Align::Trailing, true, false, Align::Center);
                hit(row, "ac:" + ac.key);
            }
            y += 32;
            if (y > body.bottom()) break;
        }
    }
    if (shown == 0) {
        ui.text(Rect(body.x, y, body.w, 30), L"No aircraft inside the selected radius.", palette::FAINT, 9.0f,
                false, Align::Leading, true);
    }
    ui.clipPop();
}

} // namespace atc
