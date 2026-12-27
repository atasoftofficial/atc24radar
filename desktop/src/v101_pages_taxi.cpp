#include "v101_pages.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>

namespace atc {
using namespace pages_detail;
using namespace v101ui;

namespace {

std::string upperCode(std::string value) {
    for (char& c : value) {
        if (c >= 'a' && c <= 'z') c = (char)(c - 'a' + 'A');
    }
    return value;
}

D2D1_POINT_2F padPoint(const Rect& pad, const LayoutAirport& layout, float wx, float wy) {
    const float vw = std::max(0.001f, layout.viewW);
    const float vh = std::max(0.001f, layout.viewH);
    return D2D1::Point2F(pad.x + (wx - layout.viewX) / vw * pad.w,
                         pad.y + (wy - layout.viewY) / vh * pad.h);
}

void strokeLayoutPath(Ui& ui, const Rect& pad, const LayoutAirport& layout, const LayoutPath& path,
                      const Color& color, float width) {
    const size_t count = path.points.size() / 2;
    if (count < 2) return;
    for (size_t i = 0; i < count; ++i) {
        if (i + 1 >= count && !path.closed) break;
        const size_t j = (i + 1) % count;
        const auto a = padPoint(pad, layout, path.points[i * 2], path.points[i * 2 + 1]);
        const auto b = padPoint(pad, layout, path.points[j * 2], path.points[j * 2 + 1]);
        ui.line(a.x, a.y, b.x, b.y, color, width);
    }
}

bool hasLayoutGeometry(const LayoutAirport& layout) {
    return !layout.taxiwayLines.empty() || !layout.aprons.empty() || !layout.pavements.empty();
}

}

void App::drawV101Taxi(Rect content, const Snapshot&, const std::vector<v101::TrafficRow>& rows) {
    Rect cardRect(content.x, content.y, content.w, content.h);
    card(ui, cardRect);
    float y = cardRect.y + 12.0f;
    ui.text(Rect(cardRect.x + 14, y, cardRect.w - 28, 18), L"TAXI ROUTE DRAWING", palette::ACCENT, 9.6f, true, Align::Leading, true);
    y += 24.0f;
    const v101::TrafficRow* target = selectedRow(rows, selected);
    const std::string routeCallsign = target ? target->callsign : (selected.empty() ? std::string("TAXI") : upperCode(selected));
    const std::string field = upperCode(airport);
    if (!v101.taxi.locked && (!v101.taxi.ready || v101.taxi.route.callsign != routeCallsign || v101.taxi.route.airport != field)) {
        v101.taxi.route = v101::createTaxiRoute(routeCallsign, airport);
        v101.taxi.ready = true;
        v101.taxi.shareText.clear();
    }
    const LayoutAirport* layout = findAirportLayout(v101.taxi.route.airport.empty() ? airport : v101.taxi.route.airport);
    const bool geometry = layout && hasLayoutGeometry(*layout);
    line(ui, cardRect, y, "CALLSIGN " + v101.taxi.route.callsign + "  ·  AIRPORT " + v101.taxi.route.airport + "  ·  " +
         std::to_string(v101.taxi.route.points.size()) + " POINT(S)  ·  " + number(v101::taxiRouteLengthNm(v101.taxi.route), 2) + " NM",
         palette::TEXT_COLOR, 9.0f, true);
    if (layout) {
        line(ui, cardRect, y, "CHART ELEMENTS " + std::to_string(layout->taxiwayLines.size()) + " TW  ·  " +
             std::to_string(layout->aprons.size()) + " AP  ·  " + std::to_string(layout->pavements.size()) + " PV  ·  " +
             std::to_string(layout->labels.size()) + " LB", palette::DIM, 8.2f);
    } else {
        line(ui, cardRect, y, "NO CHART LAYOUT FOR THIS FIELD.", palette::WARNING, 8.6f, true);
    }
    y += 4.0f;
    if (geometry) {
        const float maxW = std::min(cardRect.w - 28.0f, 320.0f);
        float padW = maxW;
        float padH = padW * layout->viewH / std::max(0.001f, layout->viewW);
        const float availH = std::max(120.0f, cardRect.bottom() - y - 104.0f);
        if (padH > availH) {
            padH = availH;
            padW = padH * layout->viewW / std::max(0.001f, layout->viewH);
        }
        Rect pad(cardRect.x + 14.0f, y, std::max(80.0f, padW), std::max(60.0f, padH));
        v101TaxiPadRect = pad;
        ui.fill(pad, palette::DEEP, 6.0f);
        ui.stroke(pad, palette::BORDER, 1.0f, 6.0f);
        ui.clip(pad);
        for (const auto& path : layout->pavements) {
            strokeLayoutPath(ui, pad, *layout, path, Color(0.17f, 0.21f, 0.26f, 1.0f), 1.0f);
        }
        for (const auto& path : layout->aprons) {
            strokeLayoutPath(ui, pad, *layout, path, Color(0.24f, 0.29f, 0.35f, 1.0f), 1.0f);
        }
        for (const auto& path : layout->taxiwayLines) {
            strokeLayoutPath(ui, pad, *layout, path, Color(0.024f, 0.043f, 0.071f, 0.95f), 4.0f);
            strokeLayoutPath(ui, pad, *layout, path, Color(0.969f, 0.827f, 0.416f, 1.0f), 1.8f);
        }
        for (const auto& label : layout->labels) {
            if (label.text.empty()) continue;
            const auto at = padPoint(pad, *layout, label.x, label.y);
            if (at.x < pad.x - 10 || at.x > pad.right() + 10 || at.y < pad.y - 10 || at.y > pad.bottom() + 10) continue;
            const float size = label.kind == "runway" ? 8.0f : 7.0f;
            const Color tone = label.kind == "runway" ? Color(0.95f, 0.96f, 0.98f, 1.0f) : Color(0.62f, 0.68f, 0.75f, 1.0f);
            const std::wstring wide = utf8ToWide(label.text);
            float tx = at.x;
            if (label.centered) tx -= ui.textWidth(wide, size, false, true) * 0.5f;
            ui.textOutlinedRotated(tx, at.y - 2.0f, wide, tone, size, palette::BG, label.rotate, label.kind == "runway", true);
        }
        const auto toPad = [&](const v101::TaxiPoint& point) {
            return D2D1::Point2F(pad.x + pad.w * (float)point.x / 100.0f, pad.y + pad.h * (float)point.y / 100.0f);
        };
        const auto& pts = v101.taxi.route.points;
        for (size_t i = 1; i < pts.size(); ++i) {
            const auto a = toPad(pts[i - 1]);
            const auto b = toPad(pts[i]);
            ui.line(a.x, a.y, b.x, b.y, Color(0.024f, 0.043f, 0.071f, 1.0f), 5.0f);
        }
        for (size_t i = 1; i < pts.size(); ++i) {
            const auto a = toPad(pts[i - 1]);
            const auto b = toPad(pts[i]);
            ui.line(a.x, a.y, b.x, b.y, palette::CYAN, 2.2f);
        }
        for (size_t i = 0; i < pts.size(); ++i) {
            const auto p = toPad(pts[i]);
            ui.circle(p.x, p.y, i == 0 ? 4.6f : 3.6f, i == 0 ? palette::SUCCESS : palette::CYAN, true, 1.0f);
        }
        ui.clipPop();
        hit(pad, "v101:taxi:pad");
        y = pad.bottom() + 10.0f;
    } else {
        v101TaxiPadRect = Rect{};
        Rect notice(cardRect.x + 14.0f, y, std::min(cardRect.w - 28.0f, 320.0f), 78.0f);
        ui.fill(notice, palette::PANEL_SOFT, 6.0f);
        ui.stroke(notice, palette::ACCENT.withAlpha(0.4f), 1.0f, 6.0f);
        ui.text(Rect(notice.x + 10, notice.y + 10, notice.w - 20, 58),
                layout ? L"NO TAXIWAY GEOMETRY IN THE CHART DATA FOR THIS FIELD. THE CHART HAS NO TAXIWAY, APRON OR PAVEMENT ELEMENTS TO DRAW."
                       : L"NO CHART LAYOUT FOR THIS FIELD.",
                palette::DIM, 8.6f, false, Align::Leading, true, true);
        y = notice.bottom() + 12.0f;
    }
    button(Rect(cardRect.x + 14.0f, y, 80, 24), "UNDO", "v101:taxi:undo", false, true, v101.taxi.route.points.empty());
    button(Rect(cardRect.x + 100.0f, y, 80, 24), "CLEAR", "v101:taxi:clear", false, true, v101.taxi.route.points.empty());
    button(Rect(cardRect.x + 186.0f, y, 120, 24), "COPY SHARE LINK", "v101:taxi:share", true, true, v101.taxi.route.points.empty());
    button(Rect(cardRect.x + 312.0f, y, 130, 24), "PASTE SHARE LINK", "v101:taxi:import", false, true);
    y += 32.0f;
    if (!v101.taxi.shareText.empty()) {
        line(ui, cardRect, y, v101.taxi.shareText, palette::CYAN, 8.0f);
    } else {
        line(ui, cardRect, y, geometry
                 ? "CLICK THE CHART TAXIWAY TO ADD ROUTE POINTS. THE SHARE LINK CARRIES THE CALLSIGN, AIRPORT AND POINTS."
                 : "THE ROUTE CAN ONLY BE DRAWN OVER REAL CHART TAXIWAY GEOMETRY.",
             palette::FAINT, 8.2f);
    }
}

void App::drawGroundTaxiOverlay(Rect body) {
    if (v101.taxi.route.points.empty()) return;
    if (!v101.taxi.route.airport.empty() && upperCode(v101.taxi.route.airport) != upperCode(airport)) return;
    const LayoutAirport* layout = findAirportLayout(airport);
    if (!layout || !layoutRect.valid() || layoutViewW <= 0.0f || layoutViewH <= 0.0f) return;
    const Rect canvas = layoutRect;
    const float scale = std::min(canvas.w / std::max(0.001f, layoutViewW),
                                 canvas.h / std::max(0.001f, layoutViewH));
    const float worldCX = layoutViewX + layoutViewW * 0.5f;
    const float worldCY = layoutViewY + layoutViewH * 0.5f;
    const float camRot = layout->rotation + (float)groundRot;
    const int camTilt = groundTilt;
    const float camFit = groundCameraFit(canvas.w, canvas.h, camRot, camTilt);
    auto project = [&](float wx, float wy) {
        const float lx = canvas.w * 0.5f + (wx - worldCX) * scale;
        const float ly = canvas.h * 0.5f + (wy - worldCY) * scale;
        float sx = 0.0f, sy = 0.0f;
        groundProjectPoint(lx, ly, canvas.w, canvas.h, camRot, camTilt, groundFlip, camFit, sx, sy);
        return D2D1::Point2F(sx + canvas.x, sy + canvas.y);
    };
    auto routePoint = [&](const v101::TaxiPoint& point) {
        const float wx = layout->viewX + (float)point.x / 100.0f * layout->viewW;
        const float wy = layout->viewY + (float)point.y / 100.0f * layout->viewH;
        return project(wx, wy);
    };
    const auto& pts = v101.taxi.route.points;
    ui.clip(canvas);
    for (size_t i = 1; i < pts.size(); ++i) {
        const auto a = routePoint(pts[i - 1]);
        const auto b = routePoint(pts[i]);
        ui.line(a.x, a.y, b.x, b.y, Color(0.024f, 0.043f, 0.071f, 0.95f), 5.0f);
    }
    for (size_t i = 1; i < pts.size(); ++i) {
        const auto a = routePoint(pts[i - 1]);
        const auto b = routePoint(pts[i]);
        ui.line(a.x, a.y, b.x, b.y, palette::CYAN, 2.4f);
    }
    for (size_t i = 0; i < pts.size(); ++i) {
        const auto p = routePoint(pts[i]);
        ui.circle(p.x, p.y, i == 0 ? 4.6f : 3.6f, i == 0 ? palette::SUCCESS : palette::CYAN, true, 1.0f);
    }
    ui.clipPop();
}

bool App::handleV101Taxi(const std::string& id) {
    if (id == "v101:taxi:pad") {
        if (v101TaxiPadRect.valid() && v101TaxiPadRect.contains(lastClickX, lastClickY)) {
            const int px = std::clamp((int)std::lround((lastClickX - v101TaxiPadRect.x) / v101TaxiPadRect.w * 100.0f), 0, 100);
            const int py = std::clamp((int)std::lround((lastClickY - v101TaxiPadRect.y) / v101TaxiPadRect.h * 100.0f), 0, 100);
            v101.taxi.route = v101::addTaxiPoint(v101.taxi.route, px, py);
            v101.taxi.locked = true;
            v101.taxi.shareText.clear();
            invalidate();
        }
        return true;
    }
    if (id == "v101:taxi:undo") {
        v101.taxi.route = v101::undoTaxiPoint(v101.taxi.route);
        v101.taxi.shareText.clear();
        invalidate();
        return true;
    }
    if (id == "v101:taxi:clear") {
        v101.taxi.route.points.clear();
        v101.taxi.shareText.clear();
        invalidate();
        return true;
    }
    if (id == "v101:taxi:share") {
        v101.taxi.shareText = v101::taxiShareUrl("https://atc24radar.atasoft.xyz/", v101.taxi.route);
        copyClipboard(v101.taxi.shareText);
        invalidate();
        return true;
    }
    if (id == "v101:taxi:import") {
        const std::string link = readClipboard();
        const size_t at = link.find("taxi=");
        std::string raw = at == std::string::npos ? link : link.substr(at + 5);
        const size_t amp = raw.find('&');
        if (amp != std::string::npos) raw.resize(amp);
        while (!raw.empty() && (raw.back() == '\r' || raw.back() == '\n' || raw.back() == ' ')) raw.pop_back();
        bool ok = false;
        const auto imported = v101::decodeTaxiRoute(raw, ok);
        if (ok) {
            v101.taxi.route = imported;
            v101.taxi.ready = true;
            v101.taxi.locked = true;
            v101.taxi.shareText = v101::taxiShareUrl("https://atc24radar.atasoft.xyz/", v101.taxi.route);
        } else {
            v101.taxi.shareText = "INVALID TAXI SHARE LINK ON CLIPBOARD";
        }
        invalidate();
        return true;
    }
    return false;
}

}
