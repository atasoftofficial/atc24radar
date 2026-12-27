#include "radar_internal.h"
#include "ground_chart_data.h"
#include "ground_chart_labels.h"

namespace atc {
namespace radar_detail {

void drawGroundCharts(App& app, Ui& ui, const Projection& p) {
    if (!app.showGroundChart) return;
    static const Color gold(1.0f, 0.831f, 0.0f, 1.0f);
    static const Color labelGold(1.0f, 0.831f, 0.0f, 0.98f);
    static const Color concrete(0.702f, 0.702f, 0.702f, 1.0f);
    static const Color asphalt(0.141f, 0.169f, 0.208f, 1.0f);
    static const Color pale(0.953f, 0.965f, 0.984f, 1.0f);
    static const Color lightEdge(0.933f, 0.957f, 1.0f, 0.95f);
    static const Color labelInk(0.933f, 0.957f, 1.0f, 0.98f);
    struct ChartStyle { Color fill; Color stroke; float pageWidth; };
    static const ChartStyle styles[6] = {
        { concrete, lightEdge, 0.14f },
        { asphalt, lightEdge, 0.18f },
        { Color(0, 0, 0, 0), gold, 0.26f },
        { Color(0, 0, 0, 0), Color(0.788f, 0.847f, 0.933f, 0.95f), 0.20f },
        { Color(0, 0, 0, 0), lightEdge, 0.20f },
        { pale, asphalt, 0.10f },
    };
    static const int drawOrder[6] = { 0, 1, 5, 3, 4, 2 };
    static const unsigned char labelOrder[7] = { 1, 0, 5, 6, 2, 3, 4 };
    struct LabelBox { float l, t, r, b; };
    for (int chartIndex = 0; chartIndex < grounddata::CHART_COUNT; ++chartIndex) {
        const auto& chart = grounddata::CHARTS[chartIndex];
        const auto topLeft = toScreen(p, chart.minX, chart.minY);
        const auto bottomRight = toScreen(p, chart.maxX, chart.maxY);
        const float width = bottomRight.x - topLeft.x;
        const float height = bottomRight.y - topLeft.y;
        const float span = std::max(width, height);
        if (span < 4.0f) continue;
        if (bottomRight.x < p.rect.x - 8.0f || topLeft.x > p.rect.right() + 8.0f ||
            bottomRight.y < p.rect.y - 8.0f || topLeft.y > p.rect.bottom() + 8.0f) continue;
        const float unitPx = chart.unit * p.scale;
        for (int order = 0; order < 6; ++order) {
            const int style = drawOrder[order];
            if (!(chart.styleMask & (1u << style))) continue;
            const ChartStyle& s = styles[style];
            const int key = 600000 + chartIndex * 16 + style;
            const float strokePx = std::max(std::clamp(span / 360.0f, 0.25f, 0.9f), s.pageWidth * unitPx);
            if (ui.hasShape(key)) {
                ui.shapeDraw(key, s.fill, s.stroke, strokePx);
                continue;
            }
            bool started = false;
            for (int pathIndex = 0; pathIndex < chart.pathCount; ++pathIndex) {
                const auto& path = chart.paths[pathIndex];
                if (((path.flags >> 1) & 7) != style || path.count < 2) continue;
                if (!started) { ui.batchBegin(); started = true; }
                ui.batchFigure(chart.points + path.first, path.count, (path.flags & 1) != 0);
            }
            if (started) ui.batchDraw(key, s.fill, s.stroke, strokePx);
        }
        const auto* labelChart = groundlabels::findLabelChart(chart.icao);
        if (!labelChart || labelChart->count <= 0 || span < 180.0f) continue;
        LabelBox placed[96];
        int placedCount = 0;
        for (int order = 0; order < 7; ++order) {
            const int kind = labelOrder[order];
            for (int labelIndex = 0; labelIndex < labelChart->count; ++labelIndex) {
                const auto& entry = labelChart->labels[labelIndex];
                if ((int)entry.kind != kind) continue;
                const auto screen = toScreen(p, entry.x, entry.y);
                if (!p.rect.inset(-20).contains(screen.x, screen.y)) continue;
                const std::wstring value = utf8ToWide(entry.text ? entry.text : "");
                if (value.empty()) continue;
                const bool taxiLabel = kind == 0;
                const float px = taxiLabel ? 12.0f : (kind == 1 ? 10.5f : 9.6f);
                const float textW = ui.textWidth(value, px, true, false);
                const float rad = entry.rotate * 3.14159265f / 180.0f;
                const float c = std::cos(rad);
                const float s = std::sin(rad);
                float x = screen.x;
                float y = screen.y;
                if (entry.centered) {
                    x -= c * textW * 0.5f;
                    y -= s * textW * 0.5f;
                }
                const float top = -px * 0.82f;
                const float bottom = px * 0.22f;
                const float xs[4] = { 0.0f, textW, 0.0f, textW };
                const float ys[4] = { top, top, bottom, bottom };
                LabelBox box{ 1e9f, 1e9f, -1e9f, -1e9f };
                for (int k = 0; k < 4; ++k) {
                    const float bx = x + xs[k] * c - ys[k] * s;
                    const float by = y + xs[k] * s + ys[k] * c;
                    box.l = std::min(box.l, bx);
                    box.r = std::max(box.r, bx);
                    box.t = std::min(box.t, by);
                    box.b = std::max(box.b, by);
                }
                if (box.l < p.rect.x - 4.0f || box.r > p.rect.right() + 4.0f ||
                    box.t < p.rect.y - 4.0f || box.b > p.rect.bottom() + 4.0f) continue;
                if (placedCount >= 96) continue;
                bool collides = false;
                for (int q = 0; q < placedCount; ++q) {
                    if (box.l - 1.5f < placed[q].r && box.r + 1.5f > placed[q].l &&
                        box.t - 1.5f < placed[q].b && box.b + 1.5f > placed[q].t) { collides = true; break; }
                }
                if (collides) continue;
                placed[placedCount++] = box;
                if (taxiLabel) {
                    ui.textOutlinedRotated(x, y, value, labelGold, px, palette::HALO, entry.rotate, true, false);
                } else {
                    ui.textOutlinedRotated(x, y, value, labelInk, px, palette::HALO, entry.rotate, true, false);
                }
            }
        }
    }
}

void drawMap(App& app, Ui& ui, const Projection& p) {
    const float ox = p.cx - p.airportWorldX * p.scale;
    const float oy = p.cy - p.airportWorldY * p.scale;
    ui.world(p.scale, ox, oy);

    // Coast: same 42 hand-drawn islands the browser injects, filled and edged
    // exactly like #map-svg .coast-layer.
    for (int i = 0; i < mapdata::COAST_COUNT; ++i) {
        ui.worldShape(1000 + i, mapdata::COAST[i].points, mapdata::COAST[i].count, true,
                      palette::LAND, palette::LAND_EDGE, 1.2f);
    }

    drawGroundCharts(app, ui, p);

    if (app.airspaceBounds) {
        for (int i = 0; i < mapdata::BOUNDARY_COUNT; ++i) {
            ui.worldShape(2000 + i, mapdata::BOUNDARIES[i].points, mapdata::BOUNDARIES[i].count,
                          false, Color(0, 0, 0, 0), palette::BOUNDARY, 1.2f);
        }
    }

    // Boundary lettering is map-unit type in the browser; keep it in map units
    // so it grows in when the controller zooms, exactly like the chart.
    for (int i = 0; i < mapdata::BOUNDARY_LABEL_COUNT; ++i) {
        const auto& label = mapdata::BOUNDARY_LABELS[i];
        const float rad = label.rotate * 3.14159265f / 180.0f;
        const float sx = label.x * std::cos(rad) - label.y * std::sin(rad);
        const float sy = label.x * std::sin(rad) + label.y * std::cos(rad);
        auto screen = toScreen(p, sx, sy);
        if (!p.rect.inset(-80).contains(screen.x, screen.y)) continue;
        const float px = std::max(4.0f, label.size * p.scale);
        ui.textOutlinedRotated(screen.x, screen.y, utf8ToWide(label.text), palette::BOUNDARY_LABEL,
                               px, palette::HALO, label.rotate, false, true);
    }

    // Controller-drawn Centre airways. They are deliberately drawn after the
    // chart boundaries so a workshop route is never mistaken for airspace.
    for (size_t i = 0; i < app.extras.routes.size(); ++i) {
        const auto& route = app.extras.routes[i];
        if (!route.visible || route.airport != app.airport || route.points.size() < 2) continue;
        std::vector<float> xy;
        int key = 700000 + (int)i * 17;
        for (const auto& point : route.points) {
            xy.push_back(point.x);
            xy.push_back(point.y);
            key = key * 31 + (int)std::lround(point.x + point.y * 3.0f);
        }
        ui.worldShape(key, xy.data(), (int)route.points.size(), false,
                      Color(0, 0, 0, 0), centreRouteColor(route.color),
                      (int)i == app.extras.suggestedRoute ? 3.0f : 1.6f);
    }
    if (app.extras.routeDrawing && app.extras.routeDraft.size() >= 2) {
        std::vector<float> xy;
        int key = 710000;
        for (const auto& point : app.extras.routeDraft) {
            xy.push_back(point.x);
            xy.push_back(point.y);
            key = key * 31 + (int)std::lround(point.x + point.y * 3.0f);
        }
        ui.worldShape(key, xy.data(), (int)app.extras.routeDraft.size(), false,
                      Color(0, 0, 0, 0), palette::TEXT_COLOR, 1.4f);
    }

    // The selected sector, shaded exactly like the website's
    // .scope-airspace-zone (accent fill at .08, solid accent stroke). The
    // polygon is the same one the entry/exit alert tests against.
    if (app.airspaceOutline.size() >= 3 &&
        app.airspaceOutlineKey.rfind(app.airport + "#", 0) == 0) {
        std::vector<float> xy;
        xy.reserve(app.airspaceOutline.size() * 2);
        for (const auto& point : app.airspaceOutline) {
            xy.push_back(point.first);
            xy.push_back(point.second);
        }
        ui.worldShape(900000 + app.airspaceOutlineVersion, xy.data(),
                      (int)app.airspaceOutline.size(), true,
                      palette::ACCENT.withAlpha(0.15f), palette::ACCENT.withAlpha(0.96f), 2.0f);
    }
    ui.worldEnd();
}

void drawFixes(App& app, Ui& ui, const Projection& p) {
    if (!app.showFixes) return;
    const float zoom = fittedWorldWidth() / (2.0f * std::max(MIN_SCOPE_RANGE_NM, app.range) * NM);
    const float symbolSize = std::clamp(9.0f * zoom, 4.0f, 13.0f) * (app.fixSizePercent / 90.0f);
    const float labelSize = std::clamp(10.4f * zoom * ((float)app.fixFontTenths / 104.0f), 8.0f, 13.0f);
    for (int i = 0; i < mapdata::FIX_COUNT; ++i) {
        const auto& fix = mapdata::FIXES[i];
        auto screen = toScreen(p, fix.x, fix.y);
        if (!p.rect.inset(-30).contains(screen.x, screen.y)) continue;
        const std::string type = lower(fix.type ? fix.type : "waypoint");
        Color color = Color(0.42f, 0.88f, 1.0f);
        if (app.fixColorMode == 1) color = Color(0.92f, 0.94f, 1.0f);
        else if (app.fixColorMode == 2) color = palette::TEXT_COLOR;
        else if (type == "vortac") color = Color(1.0f, 0.78f, 0.35f);
        else if (type == "vordme") color = Color(0.55f, 0.98f, 0.68f);
        if (type == "vortac") {
            ui.triangle(screen.x, screen.y - symbolSize * 0.55f,
                        screen.x - symbolSize * 0.55f, screen.y + symbolSize * 0.45f,
                        screen.x + symbolSize * 0.55f, screen.y + symbolSize * 0.45f, color, false, 1.2f);
            ui.circle(screen.x, screen.y, symbolSize * 0.20f, color);
        } else if (type == "vordme") {
            ui.circle(screen.x, screen.y, symbolSize * 0.45f, color, false, 1.2f);
            ui.circle(screen.x, screen.y, symbolSize * 0.18f, color);
        } else {
            ui.circle(screen.x, screen.y, symbolSize * 0.40f, color, false, 1.2f);
        }
        if (app.fixLabels) {
            ui.textOutlined(Rect(screen.x + symbolSize * 0.75f, screen.y - labelSize * 0.9f, 150, labelSize * 1.4f),
                            utf8ToWide(fix.id ? fix.id : ""), color, labelSize, palette::HALO, false, true);
        }
        if (app.fixTypes) {
            ui.textOutlined(Rect(screen.x + symbolSize * 0.75f, screen.y + labelSize * 0.35f, 150, labelSize),
                            utf8ToWide(type == "vortac" ? "VORTAC" : type == "vordme" ? "VOR/DME" : "WPT"),
                            palette::DIM, labelSize * 0.75f, palette::HALO, false, true);
        }
    }
}

void drawAirports(App& app, Ui& ui, const Projection& p) {
    size_t count = 0;
    const AirportPoint* airports = airportTable(count);
    for (size_t i = 0; i < count; ++i) {
        const auto& airport = airports[i];
        auto screen = toScreen(p, airport.x, airport.y);
        if (!p.rect.inset(-60).contains(screen.x, screen.y)) continue;
        bool active = app.airport == airport.code;
        Color color = active ? palette::ACCENT : palette::DIM.withAlpha(0.45f);
        if (!active && !app.showAllAirports && app.range > 18.0f) continue;
        ui.circle(screen.x, screen.y, active ? 3.0f : 2.0f, color);
        ui.textOutlined(Rect(screen.x + 6, screen.y - 7, 130, 14), utf8ToWide(airport.code), color,
                        9.0f, palette::HALO, active, true);
    }
}

// Same mapping as src/positionClaim.js airspaceFieldFor() / app.cpp
// fieldForCentre(): a centre code (IRCC) covers its region field (IRFD).
std::string centreFieldFor(const std::string& code, const std::string& currentStation) {
    static const std::pair<const char*, const char*> overrides[] = {
        {"IOCC", "ITKO"}, {"IBCC", "IBTH"}, {"IPCC", "IPPH"}, {"IGCC", "IGRV"},
    };
    const std::string station = upper(code);
    if (station.empty()) return {};
    if (findAirport(station)) return station;
    for (const auto& entry : overrides) {
        if (station == entry.first) return entry.second;
    }
    if (station.size() != 4 || station.substr(2) != "CC") return {};
    const std::string prefix = station.substr(0, 2);
    std::string best;
    size_t count = 0;
    const AirportPoint* airports = airportTable(count);
    for (size_t i = 0; i < count; ++i) {
        const std::string field = airports[i].code;
        if (field.size() != 4 || field.substr(0, 2) != prefix) continue;
        if (field == currentStation) return field;
        if (best.empty() || field < best) best = field;
    }
    return best;
}

// v10.0.0 web parity: the map badge over the selected field.
// C, T, G and ATIS sit in FOUR separate rounded boxes under one tower pin.
// The pin carries the UTF-8 control-tower glyph (U+1F5FC), the same character
// src/postureBadge.js draws on the web. Geometry is in screen pixels so the
// badge keeps its size at every scope zoom.
void drawPostureBadge(App& app, Ui& ui, const Projection& p, const Snapshot& snap) {
    if (!p.airport) return;
    const auto point = toScreen(p, p.airport->x, p.airport->y);
    if (!p.rect.inset(-30).contains(point.x, point.y)) return;
    bool cOn = false, tOn = false, gOn = false;
    const std::string station = upper(app.airport);
    std::vector<std::string> cHolders, tHolders, gHolders;
    for (const auto& c : snap.controllers) {
        const std::string role = upper(c.position);
        const std::string where = upper(c.airport);
        if (c.holder.empty()) continue;
        if (role == "TWR" && where == station) { tOn = true; tHolders.push_back(c.holder); }
        else if (role == "GND" && where == station) { gOn = true; gHolders.push_back(c.holder); }
        else if (role == "CTR" && (where == station || centreFieldFor(where, station) == station)) {
            cOn = true;
            cHolders.push_back(c.holder);
        }
    }
    std::string atisLetter;
    const AtisReport* atisReport = nullptr;
    for (const auto& report : snap.atis) {
        if (upper(report.airport) == station && !report.letter.empty()) {
            atisLetter = upper(report.letter).substr(0, 1);
            if (atisLetter == "1" || atisLetter == "0") atisLetter.clear();
            else atisReport = &report;
            break;
        }
    }
    const bool atisOn = !atisLetter.empty();
    const float cx = point.x;
    const float boxW = 24.0f, boxH = 22.0f, boxGap = 4.0f;
    const float boxesTop = point.y - 46.0f;
    const float x0 = cx - (4.0f * boxW + 3.0f * boxGap) * 0.5f;
    const float towerCy = point.y - 60.5f, towerR = 10.5f;
    const Color towerLine(0.62f, 0.77f, 0.93f);
    ui.line(cx, towerCy + towerR, cx, boxesTop, towerLine, 1.4f);
    ui.circle(cx, towerCy, towerR, Color(0.063f, 0.165f, 0.278f), true);
    ui.circle(cx, towerCy, towerR, towerLine, false, 1.4f);
    ui.text(Rect(cx - 11.0f, towerCy - 11.0f, 22.0f, 22.0f), L"\U0001F5FC", Color(1, 1, 1), 11.5f,
            false, Align::Center, false, false, Align::Center, L"Segoe UI Emoji");
    // Note: mono must stay false so format() keeps the emoji family instead of
    // forcing Consolas, which has no tower glyph.
    struct Slot {
        std::wstring letter;
        bool on;
        Color fill;
        Color stroke;
    };
    const Slot slots[4] = {
        {L"C", cOn, cOn ? Color(0.184f, 0.435f, 0.769f) : Color(0.063f, 0.106f, 0.157f),
         cOn ? Color(0.659f, 0.824f, 1.0f) : Color(0.333f, 0.404f, 0.482f)},
        {L"T", tOn, tOn ? Color(0.788f, 0.235f, 0.235f) : Color(0.063f, 0.106f, 0.157f),
         tOn ? Color(1.0f, 0.702f, 0.702f) : Color(0.333f, 0.404f, 0.482f)},
        {L"G", gOn, gOn ? Color(0.165f, 0.561f, 0.388f) : Color(0.063f, 0.106f, 0.157f),
         gOn ? Color(0.647f, 0.922f, 0.780f) : Color(0.333f, 0.404f, 0.482f)},
        {utf8ToWide(atisOn ? atisLetter : "–"), atisOn,
         atisOn ? Color(0.851f, 0.580f, 0.165f) : Color(0.114f, 0.102f, 0.078f),
         atisOn ? Color(1.0f, 0.878f, 0.659f) : Color(0.333f, 0.404f, 0.482f)},
    };
    for (int i = 0; i < 4; ++i) {
        Rect box(x0 + i * (boxW + boxGap), boxesTop, boxW, boxH);
        ui.fill(box, slots[i].fill, 4.5f);
        ui.stroke(box, slots[i].stroke, 1.35f, 4.5f);
        ui.text(Rect(box.x, box.y, box.w, box.h), slots[i].letter, slots[i].on ? Color(1, 1, 1) : Color(0.624f, 0.690f, 0.761f),
                12.5f, true, Align::Center, true, false, Align::Center, nullptr, 800);
    }

    // Turn 23: web hover popover, a 1:1 port of src/postureBadge.js
    // (.map-posture-pop): head "<FIELD> · POSITION STATUS", one line per
    // position (Center/Tower/Ground: holders or OFFLINE, then the published
    // frequency in MHz) and the ATIS letter/editor/first text line. Box and
    // text metrics are the web model formulas at u = 1: popW = min(340,
    // max(210, maxChars * 5.9 + 18)), popH = (lines + 1) * 15 + 18, 12 px
    // below the four boxes, left edge on the box block (postureBadge.js
    // hover popover: lineH 15, popPad 9, head 9.5 px, lines 10 px).
    app.postureBadgeHoverRect = Rect(x0 - 2.0f, towerCy - towerR - 2.0f,
                                     (4.0f * boxW + 3.0f * boxGap) + 4.0f,
                                     (boxesTop + boxH) - (towerCy - towerR) + 4.0f);
    app.posturePopoverVisible = false;
    if (!app.hovered(app.postureBadgeHoverRect)) return;
    auto joinHolders = [](const std::vector<std::string>& names) {
        std::wstring joined;
        for (size_t i = 0; i < names.size(); ++i) {
            if (i) joined += L", ";
            joined += utf8ToWide(names[i]);
        }
        return joined;
    };
    auto freqSuffix = [](float mhz) {
        if (mhz <= 0.0f) return std::wstring();
        wchar_t buffer[32];
        swprintf(buffer, 32, L" · %.3f MHz", mhz);
        return std::wstring(buffer);
    };
    struct PopLine { std::wstring text; bool off; };
    std::vector<PopLine> popLines;
    auto addRole = [&](const wchar_t* label, const std::vector<std::string>& holders, float mhz) {
        std::wstring text = std::wstring(label) + L" · " +
                            (holders.empty() ? std::wstring(L"OFFLINE") : joinHolders(holders));
        text += freqSuffix(mhz);
        popLines.push_back({text, holders.empty()});
    };
    addRole(L"Center", cHolders, p.airport->ctr);
    addRole(L"Tower", tHolders, p.airport->twr);
    addRole(L"Ground", gHolders, p.airport->gnd);
    const std::wstring popHead = utf8ToWide(station) + L" · POSITION STATUS";
    if (atisOn && atisReport) {
        // Web model (postureBadge.js): `ATIS ${letter}${editor ? ' · ' + editor : ''}`.
        std::wstring atisLine = L"ATIS " + utf8ToWide(atisLetter);
        if (!atisReport->editor.empty()) atisLine += L" · " + utf8ToWide(atisReport->editor);
        popLines.push_back({atisLine, false});
        std::string content = atisReport->content;
        if (content.empty() && !atisReport->lines.empty()) {
            for (size_t i = 0; i < atisReport->lines.size(); ++i) {
                if (i) content += "\n";
                content += atisReport->lines[i];
            }
        }
        std::string first;
        size_t pos = 0;
        while (pos <= content.size()) {
            const size_t nl = content.find('\n', pos);
            const std::string raw = content.substr(pos, nl == std::string::npos ? std::string::npos : nl - pos);
            const size_t a = raw.find_first_not_of(" \t\r");
            if (a != std::string::npos) {
                const size_t b = raw.find_last_not_of(" \t\r");
                first = raw.substr(a, b - a + 1);
                break;
            }
            if (nl == std::string::npos) break;
            pos = nl + 1;
        }
        if (!first.empty()) {
            std::wstring text = utf8ToWide(first);
            if (text.size() > 46) text = text.substr(0, 46);
            popLines.push_back({text, false});
        }
    } else {
        popLines.push_back({L"ATIS · unavailable", true});
    }
    size_t maxChars = popHead.size();
    for (const auto& line : popLines) maxChars = std::max(maxChars, line.text.size());
    const float popW = std::min(340.0f, std::max(210.0f, (float)maxChars * 5.9f + 18.0f));
    const float popH = (float)(popLines.size() + 1) * 15.0f + 18.0f;
    float popLeft = x0;
    const float popTop = boxesTop + boxH + 12.0f;
    if (popLeft + popW > (float)ui.width() - 4.0f) popLeft = (float)ui.width() - 4.0f - popW;
    if (popLeft < 4.0f) popLeft = 4.0f;
    const Rect popRect(popLeft, popTop, popW, popH);
    // .mpp-bg: fill rgba(7, 11, 17, 0.97), stroke #3a4b5e 1 px, rx 4.
    ui.fill(popRect, Color(7.0f / 255.0f, 11.0f / 255.0f, 17.0f / 255.0f, 0.97f), 4.0f);
    ui.stroke(popRect, Color(58.0f / 255.0f, 75.0f / 255.0f, 94.0f / 255.0f), 1.0f, 4.0f);
    // .mpp-head: mono 800, var(--v10-amber-hi) #ffd27a, 9.5 px.
    ui.text(Rect(popLeft + 9.0f, popTop + 7.0f, popW - 18.0f, 12.0f), popHead,
            Color(1.0f, 0.824f, 0.478f), 9.5f, true, Align::Leading, true, false, Align::Leading, nullptr, 800);
    // .mpp-line: mono 600, #e8eef5 (off #6b7c8f), 10 px.
    for (size_t i = 0; i < popLines.size(); ++i) {
        const float lineTop = popTop + 9.0f + (float)(i + 2) * 15.0f - 10.0f;
        ui.text(Rect(popLeft + 9.0f, lineTop, popW - 18.0f, 12.0f), popLines[i].text,
                popLines[i].off ? Color(107.0f / 255.0f, 124.0f / 255.0f, 143.0f / 255.0f)
                                : Color(232.0f / 255.0f, 238.0f / 255.0f, 245.0f / 255.0f),
                10.0f, false, Align::Leading, true, false, Align::Leading, nullptr, 600);
    }
    app.posturePopoverVisible = true;
    app.posturePopoverW = popW;
    app.posturePopoverH = popH;
}

AtcChipBox atcChipBox(float pointX, float pointY, const std::string& fieldCode, int count, float u,
                      std::vector<AtcChipBox>& placed) {
    const std::string labelUtf8 = fieldCode + " ATCS (" + std::to_string(count) + ")";
    const float w = ((float)labelUtf8.size() * 6.6f + 12.0f) * u;
    const float h = 19.0f * u;
    const float anchorX = pointX + 10.0f * u;
    float anchorY = pointY + 26.0f * u; // box bottom edge hangs under the field
    AtcChipBox box{anchorX, anchorY - h, anchorX + w, anchorY};
    for (int guard = 0; guard < 12; guard++) {
        bool overlaps = false;
        for (const auto& other : placed) {
            if (box.left < other.right && box.right > other.left &&
                box.top < other.bottom && box.bottom > other.top) { overlaps = true; break; }
        }
        if (!overlaps) break;
        anchorY += h + 3.0f * u;
        box = {anchorX, anchorY - h, anchorX + w, anchorY};
    }
    placed.push_back(box);
    return box;
}

// v10.0.0 web parity: `IRFD ATCS (n)` chip under every field that has online
// controllers, a 1:1 port of src/badge.js renderAtcMapLabels(). Geometry is in
// world units scaled by u = 1 / pixels-per-unit, exactly like the web SVG
// (the CSS keeps stroke width and font size in screen pixels).
void drawAtcChips(App& app, Ui& ui, const Projection& p, const Snapshot& snap) {
    if (p.scale <= 0.0f) return;
    struct Group {
        const AirportPoint* field = nullptr;
        int count = 0;
    };
    std::vector<Group> groups;
    for (const auto& c : snap.controllers) {
        if (c.holder.empty() || c.airport.empty()) continue;
        const std::string fieldCode = centreFieldFor(c.airport, "");
        if (fieldCode.empty()) continue;
        const AirportPoint* field = findAirport(fieldCode);
        if (!field) continue;
        bool found = false;
        for (auto& g : groups) {
            if (g.field == field) { g.count++; found = true; break; }
        }
        if (!found) groups.push_back({field, 1});
    }
    if (groups.empty()) return;
    const float u = 1.0f / p.scale;
    std::vector<AtcChipBox> placed;
    const Color chipFill(8.0f / 255.0f, 13.0f / 255.0f, 19.0f / 255.0f, 0.88f);
    const Color chipStroke(43.0f / 255.0f, 58.0f / 255.0f, 74.0f / 255.0f);
    const Color chipText(139.0f / 255.0f, 155.0f / 255.0f, 173.0f / 255.0f);
    for (const auto& g : groups) {
        const auto point = toScreen(p, g.field->x, g.field->y);
        if (!p.rect.inset(-40).contains(point.x, point.y)) continue;
        const std::wstring label = utf8ToWide(std::string(g.field->code) + " ATCS (" + std::to_string(g.count) + ")");
        const AtcChipBox box = atcChipBox(point.x, point.y, g.field->code, g.count, u, placed);
        const Rect rect(box.left, box.top, box.right - box.left, box.bottom - box.top);
        ui.fill(rect, chipFill, 3.0f);
        ui.stroke(rect, chipStroke, 1.0f, 3.0f);
        ui.text(rect, label, chipText, 11.5f, true, Align::Center, true, true, Align::Center, nullptr, 700);
    }
}

// Port of main.js drawRunwayAid()/approachLine.js: the chart threshold and
// inbound course come from src/data/RunwayThresholds.js. The extended
// centreline runs 15 NM, the shaded localizer cone only 8 NM at +/-5 degrees,
// with 1 NM ticks (longer and numbered every 5 NM).
void drawApproachAids(App& app, Ui& ui, const Projection& p) {
    const bool lines = app.approachLines && (!app.followAtis || app.atisApproachAllowed);
    const bool cones = app.ilsCones && (!app.followAtis || app.atisApproachAllowed);
    if (!lines && !cones) return;
    const auto* runways = runwaydata::findAirport(app.airport.c_str());
    if (!runways) return;

    // APP SEL is a set: every ticked runway gets its own threshold, extended
    // centreline and localizer cone, exactly like the website's runway-aid set.
    std::vector<std::string> selection;
    for (const auto& name : app.approachRunways) {
        if (name.empty()) continue;
        bool known = false;
        for (int i = 0; i < runways->count; ++i) {
            if (name == runways->runways[i]) { known = true; break; }
        }
        if (known && std::find(selection.begin(), selection.end(), name) == selection.end()) {
            selection.push_back(name);
        }
    }
    if (selection.empty() && !app.approachRunway.empty()) selection.push_back(app.approachRunway);
    // No APP SEL tick and no ATIS arrival runway: the website still shows an
    // approach line for the field, so draw every published runway instead of
    // the primary one alone. That is why the native ARR/DEP aids looked
    // missing next to the browser, which always had a line on screen.
    if (selection.empty()) {
        for (int i = 0; i < runways->count; ++i) {
            if (runways->runways[i] && *runways->runways[i]) selection.push_back(runways->runways[i]);
        }
    }
    if (selection.empty()) return;

    const Color aid = Color(0.549f, 0.596f, 0.651f);
    const float coneNm = 8.0f;
    const float lineNm = coneNm;

    for (const auto& runway : selection) {
        const auto* threshold = runwaydata::findThreshold(app.airport.c_str(), runway.c_str());
        const int inbound = threshold ? ((int)std::lround(threshold->heading) % 360)
                                      : runwaydata::headingFromName(runway.c_str());
        const int outward = (inbound + 180) % 360;
        const float rad = (float)outward * 3.14159265f / 180.0f;
        const float dirX = std::sin(rad);
        const float dirY = -std::cos(rad);

        const AirportPoint* field = findAirport(app.airport);
        if (!field && !threshold) continue;
        float tx, ty;
        if (threshold) {
            tx = threshold->x;
            ty = threshold->y;
        } else {
            tx = field->x + dirX * 0.6f * NM;
            ty = field->y + dirY * 0.6f * NM;
        }

        const float perpX = -dirY, perpY = dirX;
        auto at = [&](float nm) {
            return toScreen(p, tx + dirX * nm * NM, ty + dirY * nm * NM);
        };
        const auto thresholdPoint = toScreen(p, tx, ty);
        const auto outerPoint = at(lineNm);

        if (cones) {
            const float a = 5.0f * 3.14159265f / 180.0f;
            const float c1 = std::cos(a), s1 = std::sin(a);
            const float d1x = dirX * c1 - dirY * s1, d1y = dirX * s1 + dirY * c1;
            const float d2x = dirX * c1 + dirY * s1, d2y = -dirX * s1 + dirY * c1;
            const auto p1 = toScreen(p, tx + d1x * coneNm * NM, ty + d1y * coneNm * NM);
            const auto p2 = toScreen(p, tx + d2x * coneNm * NM, ty + d2y * coneNm * NM);
            ui.triangle(thresholdPoint.x, thresholdPoint.y, p1.x, p1.y, p2.x, p2.y,
                        aid.withAlpha(0.07f), true);
            ui.triangle(thresholdPoint.x, thresholdPoint.y, p1.x, p1.y, p2.x, p2.y,
                        aid.withAlpha(0.45f), false, 0.8f);
        }

        if (lines || cones) {
            if (lines) {
                ui.line(thresholdPoint.x, thresholdPoint.y, outerPoint.x, outerPoint.y,
                        aid.withAlpha(0.9f), 1.0f);
            }
            const auto labelPoint = at(coneNm * 0.55f);
            const std::wstring label = utf8ToWide(std::string(threshold ? "" : "~") + "RWY " + runway);
            const float halfW = ui.textWidth(label, 9.5f, true, true) * 0.5f + 6.0f;
            const float lx = std::clamp(labelPoint.x + perpX * 12.0f - halfW, p.rect.x + 2.0f,
                                        std::max(p.rect.x + 2.0f, p.rect.right() - halfW * 2.0f - 2.0f));
            const float ly = std::clamp(labelPoint.y + perpY * 12.0f - 7.0f, p.rect.y + 2.0f,
                                        std::max(p.rect.y + 2.0f, p.rect.bottom() - 16.0f));
            Rect labelRect(lx, ly, halfW * 2.0f, 14.0f);
            ui.fill(labelRect, Color(0.024f, 0.031f, 0.078f, 0.82f), 3.0f);
            ui.text(labelRect, label, aid, 9.5f, true, Align::Center, true, false, Align::Center);
        }
    }
}

// Port of src/routePreview.js: the filed fixes still ahead of each aircraft,
// drawn from the symbol through the next fixes to the arrival field. The
// cursor is per aircraft and only walks forward when the aircraft is within
// the same 3 NM waypoint radius the website uses, so a flown fix never jumps
// back ahead of the aircraft.
std::vector<int> routeFixIndices(App& app, const std::string& route) {
    auto cached = app.routeFixCache.find(route);
    if (cached != app.routeFixCache.end()) return cached->second;
    std::vector<int> result;
    std::string token;
    auto flush = [&]() {
        if (token.empty()) return;
        for (int i = 0; i < mapdata::FIX_COUNT; ++i) {
            if (mapdata::FIXES[i].id && token == mapdata::FIXES[i].id) {
                result.push_back(i);
                break;
            }
        }
        token.clear();
    };
    for (char c : upper(route)) {
        if (std::isalnum((unsigned char)c)) token.push_back(c);
        else flush();
    }
    flush();
    app.routeFixCache[route] = result;
    return result;
}

void dashedLine(Ui& ui, D2D1_POINT_2F a, D2D1_POINT_2F b, Color color, float width) {
    const float dx = b.x - a.x, dy = b.y - a.y;
    const float length = std::sqrt(dx * dx + dy * dy);
    if (length < 0.5f) return;
    const float ux = dx / length, uy = dy / length;
    for (float t = 0; t < length; t += 9.0f) {
        const float end = std::min(length, t + 5.0f);
        ui.line(a.x + ux * t, a.y + uy * t, a.x + ux * end, a.y + uy * end, color, width);
    }
}

void drawRoutePreviews(App& app, Ui& ui, const Projection& p, const Snapshot& snap) {
    if (!app.routePreview) return;
    const Color color = Color(0.498f, 0.847f, 1.0f, 0.5f);
    for (const auto& ac : snap.aircraft) {
        if (app.routeSelectedOnly && ac.key != app.selected && ac.callsign != app.selected) continue;
        if (ac.ground || ac.route.empty()) continue;
        const std::vector<int> fixes = routeFixIndices(app, ac.route);
        if (fixes.empty()) continue;
        auto& state = app.routeCursors[ac.key];
        if (state.route != ac.route) {
            state.route = ac.route;
            state.cursor = 0;
        }
        auto distanceNm = [&](int index) {
            const auto& fix = mapdata::FIXES[index];
            return (float)std::sqrt((fix.x - ac.x) * (fix.x - ac.x) + (fix.y - ac.y) * (fix.y - ac.y)) / NM;
        };
        while (state.cursor < (int)fixes.size() && distanceNm(fixes[(size_t)state.cursor]) <= 3.0f) {
            ++state.cursor;
        }
        if (state.cursor >= (int)fixes.size()) continue;

        auto previous = toScreen(p, ac.x, ac.y);
        for (int i = state.cursor; i < (int)fixes.size(); ++i) {
            const auto& fix = mapdata::FIXES[fixes[(size_t)i]];
            auto next = toScreen(p, fix.x, fix.y);
            dashedLine(ui, previous, next, color, 1.0f);
            previous = next;
        }
        if (const AirportPoint* arrival = findAirport(ac.arr)) {
            auto next = toScreen(p, arrival->x, arrival->y);
            dashedLine(ui, previous, next, color, 1.0f);
        }
        const auto& next = mapdata::FIXES[fixes[(size_t)state.cursor]];
        auto nextPoint = toScreen(p, next.x, next.y);
        char distance[32];
        snprintf(distance, sizeof(distance), "%.1f", distanceNm(fixes[(size_t)state.cursor]));
        const std::wstring label = utf8ToWide(std::string(next.id ? next.id : "") + " " + distance + "NM");
        ui.textOutlined(Rect(nextPoint.x + 4, nextPoint.y - 14, 150, 14), label,
                        Color(0.498f, 0.847f, 1.0f), 8.0f, palette::HALO, false, true);
    }
}

AirportWind airportWind(const Snapshot& snap, const AirportPoint* field) {
    AirportWind result;
    if (!field) return result;
    float bestGround = 1e9f, bestAny = 1e9f;
    AirportWind ground, any;
    for (const auto& ac : snap.aircraft) {
        if (ac.wind.empty()) continue;
        const size_t slash = ac.wind.find('/');
        if (slash == std::string::npos) continue;
        int dir = 0, spd = 0;
        try {
            dir = std::stoi(ac.wind.substr(0, slash));
            spd = std::stoi(ac.wind.substr(slash + 1));
        } catch (...) { continue; }
        const float dx = (float)(ac.x - field->x);
        const float dy = (float)(ac.y - field->y);
        const float distance = std::sqrt(dx * dx + dy * dy) / NM;
        if (ac.ground && distance <= 2.0f && distance < bestGround) {
            bestGround = distance;
            ground = {dir, spd, true};
        }
        if (distance <= 8.0f && distance < bestAny) {
            bestAny = distance;
            any = {dir, spd, true};
        }
    }
    return ground.ok ? ground : any;
}

void drawWindArrow(Ui& ui, const Projection& p, const AirportPoint* field, const AirportWind& wind) {
    if (!wind.ok || !field) return;
    const Color color(0.498f, 0.847f, 1.0f);
    const auto center = toScreen(p, field->x, field->y);
    const float rad = (float)((wind.dir + 180) % 360) * 3.14159265f / 180.0f;
    const float dx = std::sin(rad), dy = -std::cos(rad);
    const float x1 = center.x + dx * 16.0f, y1 = center.y + dy * 16.0f;
    const float x2 = center.x + dx * 50.0f, y2 = center.y + dy * 50.0f;
    ui.line(x1, y1, x2, y2, color, 1.4f);
    // Arrowhead: the same 6 x 6 triangle as #wind-arrow-head, oriented along
    // the shaft; the native renderer has no marker defs, so it is drawn here.
    const float px = -dy, py = dx;
    ui.triangle(x2, y2, x2 - dx * 7.0f + px * 3.0f, y2 - dy * 7.0f + py * 3.0f,
                x2 - dx * 7.0f - px * 3.0f, y2 - dy * 7.0f - py * 3.0f, color, true);
    wchar_t label[32];
    swprintf(label, 32, L"%03d°/%02dkt", wind.dir, wind.spd);
    ui.textOutlined(Rect(x2 + dx * 12.0f - 40.0f, y2 + dy * 12.0f - 7.0f, 80.0f, 14.0f),
                    label, color, 8.0f, palette::HALO, false, true, Align::Center);
}

// Port of main.js drawHdgTool(): a dashed vector from the selected aircraft to
// the clicked aim point, with the real bearing, turn direction and distance.
// The readout is mono, bold and haloed like every other scope label, and it
// flips to the left near the edge so it never runs off the radar.
void drawHdgTool(App& app, Ui& ui, const Projection& p, const Snapshot& snap) {
    if (!app.hdgTool || !app.hdgAim) return;
    const Aircraft* target = nullptr;
    for (const auto& ac : snap.aircraft) {
        if (!app.selected.empty() && (ac.callsign == app.selected || ac.key == app.selected)) {
            target = &ac;
            break;
        }
    }
    if (!target) return;

    const auto from = toScreen(p, target->x, target->y);
    const auto to = toScreen(p, app.hdgAimX, app.hdgAimY);

    const Color gold(1.0f, 0.831f, 0.4f);
    dashedLine(ui, from, to, gold.withAlpha(0.9f), 1.4f);
    ui.circle(to.x, to.y, 3.0f, gold);
    ui.circle(to.x, to.y, 6.0f, gold.withAlpha(0.45f), false, 1.0f);

    const double dx = (double)app.hdgAimX - target->x;
    const double dy = (double)app.hdgAimY - target->y;
    const float distance = (float)std::sqrt(dx * dx + dy * dy) / NM;
    double bearing = std::atan2(dx, -dy) * 180.0 / 3.141592653589793;
    if (bearing < 0.0) bearing += 360.0;
    int heading = (int)std::lround(bearing) % 360;
    int turn = (heading - target->heading) % 360;
    if (turn > 180) turn -= 360;
    if (turn < -180) turn += 360;

    std::wstring label = L"HDG ";
    if (turn > 4) label += L"RIGHT ";
    else if (turn < -4) label += L"LEFT ";
    wchar_t rest[64];
    swprintf(rest, 64, L"%03d\u00b0  %.1fNM", heading, distance);
    label += rest;
    const auto rows = v101::trafficFromAircraft(snap.aircraft);
    bool hasPlan = false;
    v101::WhatIfResult plan;
    for (const auto& row : rows) {
        if (row.callsign == target->callsign || row.id == target->key) {
            plan = v101::whatIfVector(row, rows, heading);
            hasPlan = true;
            break;
        }
    }
    const bool conflict = hasPlan && !plan.conflicts.empty();
    if (hasPlan) {
        if (conflict) {
            wchar_t tail[96];
            swprintf(tail, 96, L"  \u00b7  CONFLICT %hs %.1fNM", plan.conflicts.front().callsign.c_str(), plan.conflicts.front().nm);
            label += tail;
        } else {
            label += L"  \u00b7  CLEAR";
        }
    }
    const Color tone = conflict ? palette::DANGER : gold;
    ui.circle(to.x, to.y, 3.0f, tone);
    ui.circle(to.x, to.y, 6.0f, tone.withAlpha(0.45f), false, 1.0f);

    const float size = 15.5f;
    const float width = ui.textWidth(label, size, true, true);
    float x = to.x + 10.0f;
    float y = to.y - 30.0f;
    if (x + width > p.rect.right() - 6.0f) x = to.x - 10.0f - width;
    if (y < p.rect.y + 8.0f) y = to.y + 14.0f;
    ui.textOutlined(Rect(x, y, width + 4.0f, 21.0f), label, tone, size, palette::HALO,
                    true, true);
}

} // namespace radar_detail

} // namespace atc
