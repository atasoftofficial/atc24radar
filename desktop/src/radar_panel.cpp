#include "radar_internal.h"
#include "app_internal.h"

namespace atc {
namespace radar_detail {

PanelPlate aircraftPanelPlate(int mode) {
    switch (mode) {
        case 1: // transparent
            return {Color(0.0157f, 0.0314f, 0.0549f, 0.01f),
                    Color(1.0f, 1.0f, 1.0f, 0.34f),
                    Color(0.4353f, 0.3882f, 0.8471f),
                    Color(0.0157f, 0.0314f, 0.0549f, 0.01f),
                    Color(1.0f, 1.0f, 1.0f, 0.22f),
                    Color(0.5451f, 0.4902f, 1.0f, 0.16f),
                    Color(0.4353f, 0.3882f, 0.8471f)};
        case 2: // cyan black
            return {Color(0.0118f, 0.0824f, 0.1059f),
                    Color(0.0431f, 0.3373f, 0.3882f),
                    Color(0.1098f, 0.7686f, 0.8627f),
                    Color(0.0235f, 0.1255f, 0.1569f),
                    Color(0.0471f, 0.2745f, 0.3216f),
                    Color(0.5451f, 0.4902f, 1.0f, 0.16f),
                    Color(0.4353f, 0.3882f, 0.8471f)};
        case 3: // gold
            return {Color(0.0902f, 0.0667f, 0.0275f),
                    Color(0.8314f, 0.6863f, 0.2157f, 0.40f),
                    Color(0.8314f, 0.6863f, 0.2157f),
                    Color(0.1255f, 0.0941f, 0.0392f),
                    Color(0.8314f, 0.6863f, 0.2157f, 0.24f),
                    Color(0.8314f, 0.6863f, 0.2157f, 0.16f),
                    Color(0.6627f, 0.5255f, 0.1333f)};
        case 4: // gold transparent
            return {Color(0.0784f, 0.0588f, 0.0235f, 0.06f),
                    Color(0.9529f, 0.8588f, 0.5647f, 0.42f),
                    Color(0.8314f, 0.6863f, 0.2157f),
                    Color(0.0784f, 0.0588f, 0.0235f, 0.05f),
                    Color(0.9529f, 0.8588f, 0.5647f, 0.25f),
                    Color(0.8314f, 0.6863f, 0.2157f, 0.16f),
                    Color(0.6627f, 0.5255f, 0.1333f)};
        default: // full dark
            return {Color(0.0667f, 0.0784f, 0.1647f),
                    Color(0.7059f, 0.7373f, 1.0f, 0.24f),
                    Color(0.4353f, 0.3882f, 0.8471f),
                    Color(0.0314f, 0.0353f, 0.1020f),
                    Color(0.5882f, 0.6275f, 1.0f, 0.14f),
                    Color(0.5451f, 0.4902f, 1.0f, 0.16f),
                    Color(0.4353f, 0.3882f, 0.8471f)};
    }
}

} // namespace radar_detail

using namespace radar_detail;

static std::string fpLevelText(const std::string& v) {
    const std::string u = upper(v);
    if (u.empty()) return std::string();
    return u.rfind("FL", 0) == 0 ? u : ("FL" + u);
}

void App::drawAircraftPanel(Rect rect, const Aircraft& ac) {
    auto snap = snapshot();
    const int panelMode = surfaceMode(1);
    PanelPlate plate = aircraftPanelPlate(panelMode);
    plate.bg = Color(0.039f, 0.063f, 0.090f, 0.97f);
    plate.border = Color(0.169f, 0.227f, 0.290f, 1.0f);
    plate.cell = Color(0.055f, 0.086f, 0.125f, 0.94f);
    plate.cellBorder = Color(0.169f, 0.227f, 0.290f, 0.72f);
    const Color savedText = palette::TEXT_COLOR;
    const Color savedDim = palette::DIM;
    const Color savedFaint = palette::FAINT;
    struct PanelPaletteGuard {
        Color text, dim, faint;
        ~PanelPaletteGuard() { palette::TEXT_COLOR = text; palette::DIM = dim; palette::FAINT = faint; }
    } paletteGuard{savedText, savedDim, savedFaint};
    palette::TEXT_COLOR = Color(0.945f, 0.953f, 0.980f);
    palette::DIM = Color(0.824f, 0.855f, 0.910f, 0.82f);
    palette::FAINT = Color(0.690f, 0.735f, 0.820f, 0.60f);
    const Color callsignColor = Color(1.0f, 0.824f, 0.478f);
    const std::string key = ac.key.empty() ? ac.callsign : ac.key;
    if (aircraftPanelCollapsed) {
        aircraftPanelRect = rect;
        ui.fill(rect, plate.bg, 4.0f);
        ui.stroke(rect, plate.border, 1.0f, 4.0f);
        ui.fill(Rect(rect.x, rect.y, 3.0f, rect.h), Color(0.898f, 0.663f, 0.235f));
        const std::string title = !ac.filedCallsign.empty() ? ac.filedCallsign : (ac.callsign.empty() ? key : ac.callsign);
        ui.text(Rect(rect.x + 14.0f, rect.y, rect.w - 116.0f, rect.h), utf8ToWide(title), callsignColor, 12.5f,
                true, Align::Leading, true, false, Align::Center);
        ui.text(Rect(rect.right() - 86.0f, rect.y, 54.0f, rect.h), L"EXPAND", palette::DIM, 8.2f, true,
                Align::Trailing, true, false, Align::Center);
        Rect close(rect.right() - 24.0f, rect.y + 16.0f, 15, 15);
        ui.text(close, L"×", palette::DANGER, 14.0f, true, Align::Center, false, false, Align::Center);
        hit(close, "ac:close");
        if (aircraftPanelFloating) {
            ui.text(Rect(rect.right() - 86.0f, rect.y + 2.0f, 54.0f, 14.0f), L"DOCK ↗", palette::GOLD_SOFT, 7.6f, true,
                    Align::Trailing, true, false, Align::Center);
        }
        for (int i = -1; i <= 1; ++i) {
            ui.circle(rect.cx() + (float)i * 6.0f, rect.y + 9.0f, 1.7f, palette::DIM);
        }
        hit(Rect(rect.cx() - 24.0f, rect.y + 1.0f, 48.0f, 16.0f), "acpanel:grip");
        aircraftPanelContentH = 0.0f;
        return;
    }
    const DWORD panelNow = GetTickCount();
    if (aircraftPanelKey != key) {
        aircraftPanelKey = key;
        aircraftPanelShown = key;
        aircraftPanelOpenedAt = panelNow;
        scrollAircraftPanel = 0.0f;
        scrollAircraftTarget = 0.0f;
        animationUntil = panelNow + 240;
    }
    float reveal = 1.0f;
    if (aircraftPanelOpenedAt != 0) {
        reveal = std::clamp((float)(panelNow - aircraftPanelOpenedAt) / 180.0f, 0.0f, 1.0f);
        if (reveal < 1.0f) animationUntil = panelNow + 60;
    }
    const float revealEase = 1.0f - (1.0f - reveal) * (1.0f - reveal);
    if (revealEase < 0.999f) rect.x += (1.0f - revealEase) * 18.0f;
    aircraftPanelRect = rect;

    // .overlay { border-radius: 10px; padding: 14px; border: 1px solid
    // var(--hairline-strong); } - the final website layer, not the old 5 px
    // approximation. #info-overlay keeps one hairline along the top.
    // Docked panel plate: square corners, a hairline on the left and a 2 px
    // amber rule across the top, matching html body #info-overlay.
    ui.fill(rect, plate.bg, 0.0f);
    ui.stroke(rect, plate.border, 1.0f, 0.0f);
    ui.fill(Rect(rect.x, rect.y, rect.w, 2.0f), Color(0.898f, 0.663f, 0.235f));
    for (int i = -1; i <= 1; ++i) {
        ui.circle(rect.cx() + (float)i * 6.0f, rect.y + 7.0f, 1.7f, palette::DIM);
    }
    hit(Rect(rect.cx() - 24.0f, rect.y + 1.0f, 48.0f, 16.0f), "acpanel:grip");

    // .overlay { padding: 14px; } - the panel's own inset, not a second card.
    const float padX = 14.0f;
    const float topPad = 14.0f;
    const float cw = rect.w - padX * 2;
    const float contentTop = rect.y + 14.0f;
    const float contentBottom = rect.bottom() - 14.0f;
    float y = rect.y + topPad - scrollAircraftPanel;

    auto visibleHit = [&](Rect area, const std::string& id) {
        if (area.y >= contentTop - 0.5f && area.bottom() <= contentBottom + 0.5f) hit(area, id);
    };
    auto text = [&](Rect area, const std::wstring& value, Color color, float size, bool bold = false,
                    Align align = Align::Leading, bool mono = false, bool wrap = false,
                    Align vertical = Align::Leading) {
        // Transparent / gold-transparent panels add text-shadow: 0 1px 2px
        // rgba(0,0,0,.9) on the website so labels stay legible over the map.
        if (panelMode == 1 || panelMode == 4) {
            ui.text({area.x, area.y + 1.0f, area.w, area.h}, value, Color(0, 0, 0, 0.90f),
                    size, bold, align, mono, wrap, vertical);
        }
        ui.text(area, value, color, size, bold, align, mono, wrap, vertical);
    };

    ui.clip({rect.x + 1, contentTop, rect.w - 2, contentBottom - contentTop});

    const bool filed = !ac.filedCallsign.empty() || !ac.route.empty() ||
                       !ac.dep.empty() || !ac.arr.empty() || ac.fplPublished ||
                       !ac.level.empty() || !ac.climb.empty();
    const std::string carrier = carrierOf(ac.key);
    const std::string logoCarrier = logoIcaoFor(ac.key);
    const bool logoExpected = media->logoKnown(logoCarrier);
    const std::wstring logoPath = logoExpected ? media->logo(logoCarrier) : std::wstring();
    const std::string airline = upper(airlinedata::nameFor(carrier.c_str()));
    // ac.callsign carries the filed callsign and the published override.
    std::string normalCallsign = !ac.callsign.empty() ? ac.callsign
        : (!ac.filedCallsign.empty() ? ac.filedCallsign : ac.key);
    if (normalCallsign.empty()) normalCallsign = ac.key;
    const std::string icaoLine = icaoStyleCallsign(ac);
    const bool showIcao = icaoLine.size() >= 3 && icaoLine != normalCallsign;

    float headerX = rect.x + padX;
    if (logoExpected) {
        Rect logoBox(headerX, y, 30, 30);
        ui.fill(logoBox, plate.cell, 7.0f);
        ui.stroke(logoBox, plate.cellBorder, 1.0f, 7.0f);
        if (!logoPath.empty()) ui.imageFit(logoPath, logoBox.inset(3.0f), ImageFit::Contain);
        headerX += 35.0f;
    }
    const std::string tagText = ac.type.empty() ? "--" : upper(ac.type);
    const float tagW = std::max(38.0f, ui.textWidth(utf8ToWide(tagText), 9.6f, true, true) + 10.0f);
    Rect tag(rect.right() - padX - tagW, y + 1.0f, tagW, 19);
    ui.fill(tag, plate.accentHover, 5.0f);
    ui.stroke(tag, plate.accentRing, 1.0f, 5.0f);
    text(tag, utf8ToWide(tagText), palette::TEXT_COLOR, 9.6f, false, Align::Center, true, false, Align::Center);
    const float callsignW = std::max(60.0f, rect.right() - padX - tagW - 5.0f - headerX);
    text(Rect(headerX, y - 1.0f, callsignW, 21), utf8ToWide(normalCallsign), callsignColor, 18.4f,
         true, Align::Leading, true);
    float lineY = y + 21.0f;
    if (showIcao) {
        text(Rect(headerX, lineY, callsignW, 11), utf8ToWide("ICAO " + icaoLine), palette::DIM,
             8.0f, false, Align::Leading, true);
        lineY += 9.0f;
    }
    if (!airline.empty()) {
        text(Rect(headerX, lineY, callsignW, 11), utf8ToWide(airline), palette::DIM, 8.8f,
             false, Align::Leading, true);
    }
    y += 40.0f;
    text(Rect(rect.x + padX, y, cw, 15), utf8ToWide(ac.player), palette::TEXT_COLOR.withAlpha(0.85f),
         9.6f, false, Align::Leading, true, false, Align::Center);
    y += 15.0f;
    {
        const Color amber(0.898f, 0.663f, 0.235f);
        const Color amberHi(1.0f, 0.824f, 0.478f);
        Rect fpl(rect.x + padX, y, cw, 30);
        const bool fpHover = fpl.contains(mouseX, mouseY);
        ui.fill(fpl, fpHover ? Color(0.898f, 0.663f, 0.235f, 0.12f) : plate.cell, 5.0f);
        ui.stroke(fpl, amber.withAlpha(fpHover ? 0.95f : 0.55f), 1.0f, 5.0f);
        ui.fill(Rect(fpl.x, fpl.y + 5.0f, 3.0f, fpl.h - 10.0f), amber, 1.5f);
        text(Rect(fpl.x + 12.0f, fpl.y, 44.0f, fpl.h), L"FPL", amberHi, 11.0f, true, Align::Leading, true, false, Align::Center);
        text(Rect(fpl.x + 48.0f, fpl.y, fpl.w - 100.0f, fpl.h), L"FLIGHT PLAN · EDIT", palette::TEXT_COLOR, 9.2f, true,
             Align::Leading, true, false, Align::Center);
        text(Rect(fpl.right() - 46.0f, fpl.y, 36.0f, fpl.h), L"OPEN", amber, 8.2f, true,
             Align::Trailing, true, false, Align::Center);
        visibleHit(fpl, "acplan:" + key);
        y += 36.0f;
    }
    {
        const std::string station = upper(airport);
        std::vector<std::string> cH, tH, gH;
        for (const auto& ctrl : snap->controllers) {
            if (ctrl.holder.empty()) continue;
            const std::string role = upper(ctrl.position);
            const std::string where = upper(ctrl.airport);
            if (role == "TWR" && where == station) tH.push_back(ctrl.holder);
            else if (role == "GND" && where == station) gH.push_back(ctrl.holder);
            else if (role == "CTR" && (where == station || centreFieldFor(where, station) == station)) cH.push_back(ctrl.holder);
        }
        std::string atisLetter, atisEditor;
        for (const auto& report : snap->atis) {
            if (upper(report.airport) != station || report.letter.empty()) continue;
            const std::string letter = upper(report.letter).substr(0, 1);
            if (letter == "1" || letter == "0") break;
            atisLetter = letter;
            atisEditor = report.editor;
            break;
        }
        const Color amber(0.898f, 0.663f, 0.235f);
        const Color amberHi(1.0f, 0.824f, 0.478f);
        text(Rect(rect.x + padX, y, cw, 11), utf8ToWide("POSITIONS · " + station), palette::DIM, 8.4f, true,
             Align::Leading, true);
        y += 13.0f;
        const float boxH = 34.0f, boxGap = 4.0f;
        const float widths[4] = {38.0f, 44.0f, 44.0f, cw - 38.0f - 44.0f - 44.0f - boxGap * 3.0f};
        const wchar_t* captions[4] = {L"CTR", L"TOWER", L"GROUND", L"ATIS"};
        const bool online[4] = {!cH.empty(), !tH.empty(), !gH.empty(), !atisLetter.empty()};
        const Color tones[4] = {Color(0.35f, 0.62f, 0.96f), Color(0.96f, 0.42f, 0.42f),
                                Color(0.34f, 0.82f, 0.58f), amber};
        const std::wstring letters[4] = {L"C", L"T", L"G", utf8ToWide(atisLetter.empty() ? "–" : atisLetter)};
        auto join = [](const std::vector<std::string>& v) {
            std::wstring out;
            for (size_t i = 0; i < v.size(); ++i) {
                if (i) out += L", ";
                out += utf8ToWide(v[i]);
            }
            return out;
        };
        float bx = rect.x + padX;
        const float by = y;
        int hoveredSlot = -1;
        for (int i = 0; i < 4; ++i) {
            Rect b(bx, by, widths[i], boxH);
            const bool hov = b.contains(mouseX, mouseY);
            if (hov) hoveredSlot = i;
            ui.fill(b, online[i] ? tones[i].withAlpha(hov ? 0.30f : 0.20f) : plate.cell, 4.0f);
            ui.stroke(b, online[i] ? tones[i].withAlpha(0.85f) : plate.cellBorder, 1.0f, 4.0f);
            if (i < 3) {
                text(Rect(b.x, b.y + 2.0f, b.w, 16.0f), letters[i], online[i] ? tones[i] : palette::FAINT,
                     11.5f, true, Align::Center, true, false, Align::Center);
                text(Rect(b.x, b.y + 18.0f, b.w, 12.0f), captions[i], online[i] ? palette::TEXT_COLOR : palette::FAINT,
                     6.6f, true, Align::Center, true, false, Align::Center);
            } else {
                text(Rect(b.x + 8.0f, b.y, 40.0f, b.h), L"ATIS", palette::DIM, 7.8f, true,
                     Align::Leading, true, false, Align::Center);
                text(Rect(b.x + 44.0f, b.y, 40.0f, b.h), letters[3], online[3] ? amberHi : palette::FAINT, 13.0f, true,
                     Align::Leading, true, false, Align::Center);
                text(Rect(b.x + 66.0f, b.y, b.w - 72.0f, b.h), captions[3], palette::DIM, 6.6f, true,
                     Align::Trailing, true, false, Align::Center);
                visibleHit(b, "atis:view:" + station);
            }
            bx += widths[i] + boxGap;
        }
        std::wstring info;
        if (hoveredSlot == 0) info = L"CTR · " + (cH.empty() ? std::wstring(L"OFFLINE") : join(cH));
        else if (hoveredSlot == 1) info = L"Tower · " + (tH.empty() ? std::wstring(L"OFFLINE") : join(tH));
        else if (hoveredSlot == 2) info = L"Ground · " + (gH.empty() ? std::wstring(L"OFFLINE") : join(gH));
        else if (hoveredSlot == 3 || info.empty()) {
            info = atisLetter.empty() ? std::wstring(L"ATIS information unavailable")
                : (L"ATIS information " + utf8ToWide(atisLetter) +
                   (atisEditor.empty() ? std::wstring() : L" · " + utf8ToWide(atisEditor)));
        }
        y += boxH + 4.0f;
        Rect infoRect(rect.x + padX, y, cw - 74.0f, 18.0f);
        text(infoRect, ui.ellipsis(info, infoRect.w, 8.4f, false, true), palette::TEXT_COLOR, 8.4f, false,
             Align::Leading, true, false, Align::Center);
        Rect readAtis(rect.right() - padX - 70.0f, y, 70.0f, 18.0f);
        const bool readHover = readAtis.contains(mouseX, mouseY) && !atisLetter.empty();
        ui.fill(readAtis, atisLetter.empty() ? plate.cell : Color(0.898f, 0.663f, 0.235f, readHover ? 0.28f : 0.14f), 3.0f);
        ui.stroke(readAtis, atisLetter.empty() ? plate.cellBorder : amber.withAlpha(0.75f), 1.0f, 3.0f);
        text(readAtis, L"READ ATIS", atisLetter.empty() ? palette::FAINT : amberHi, 7.4f, true,
             Align::Center, true, false, Align::Center);
        if (!atisLetter.empty()) visibleHit(readAtis, "atis:read:" + station);
        y += 24.0f;
    }
    y += 4.0f;

    // DETAILED INFO: the live values sit directly under the callsign/player
    // header, before the photo and the filed-plan cards. On the website the
    // ALT/HDG/SPD/GS/V/S/WIND grid is the first block a click reveals; keeping
    // it at the bottom made a controller scroll before seeing the numbers.
    y += 6.0f;
    const float gap = 4.0f;
    const float cellW = (cw - gap * 3.0f) / 4.0f;
    auto dataCell = [&](Rect cell, const wchar_t* label, const std::wstring& value,
                        const wchar_t* unit, Color valueColor) {
        ui.fill(cell, plate.cell, 4.0f);
        ui.stroke(cell, plate.cellBorder, 1.0f, 4.0f);
        text(Rect(cell.x + 5, cell.y + 3, cell.w - 10, 9), label, palette::DIM, 8.5f, true, Align::Leading, true);
        text(Rect(cell.x + 5, cell.y + 12, cell.w - 10, 16), value, valueColor,
             14.5f, true, Align::Leading, true);
        if (unit && *unit) {
            const float valueW = ui.textWidth(value, 14.5f, true, true);
            text(Rect(cell.x + 7 + valueW, cell.y + 17, cell.w - valueW - 9, 10), unit,
                 palette::DIM, 7.6f, false, Align::Leading, true);
        }
    };
    wchar_t headingText[16];
    swprintf(headingText, 16, L"%03d", ac.heading);
    dataCell(Rect(rect.x + padX, y, cellW, 31), L"ALT", std::to_wstring(ac.altitude), L"ft", palette::TEXT_COLOR);
    dataCell(Rect(rect.x + padX + (cellW + gap), y, cellW, 31), L"HDG", headingText, L"°", palette::TEXT_COLOR);
    dataCell(Rect(rect.x + padX + (cellW + gap) * 2, y, cellW, 31), L"SPD", std::to_wstring(ac.speed), L"kt", palette::TEXT_COLOR);
    dataCell(Rect(rect.x + padX + (cellW + gap) * 3, y, cellW, 31), L"GS", std::to_wstring(ac.groundspeed), L"kt", palette::TEXT_COLOR);
    y += 35.0f;
    int fpm = 0;
    auto fpmEntry = altTrack.find(ac.key);
    if (fpmEntry != altTrack.end()) fpm = fpmEntry->second.fpm;
    Rect vsCell(rect.x + padX, y, cellW, 31);
    ui.fill(vsCell, plate.cell, 4.0f);
    ui.stroke(vsCell, plate.cellBorder, 1.0f, 4.0f);
    text(Rect(vsCell.x + 5, vsCell.y + 3, vsCell.w - 10, 9), L"V/S", palette::DIM, 8.5f, true, Align::Leading, true);
    std::wstring fpmValue = fpm > 0 ? L"+" + std::to_wstring(fpm) : std::to_wstring(fpm);
    text(Rect(vsCell.x + 5, vsCell.y + 12, vsCell.w - 10, 16), fpmValue,
         fpm > 0 ? palette::SUCCESS : (fpm < 0 ? palette::DANGER : palette::TEXT_COLOR),
         14.5f, true, Align::Leading, true);
    Rect windCell(rect.x + padX + cellW + gap, y, cw - cellW - gap, 31);
    ui.fill(windCell, plate.cell, 4.0f);
    ui.stroke(windCell, plate.cellBorder, 1.0f, 4.0f);
    const AirportPoint* currentField = findAirport(airport);
    const AirportWind panelWind = airportWind(*snap, currentField);
    std::string windText = "—";
    std::wstring windLabel = L"WIND";
    if (panelWind.ok) {
        wchar_t wind[32];
        swprintf(wind, 32, L"%03d°/%02dkt", panelWind.dir, panelWind.spd);
        windText = wideToUtf8(wind);
        windLabel = L"WIND · FIELD";
    } else if (!ac.wind.empty()) {
        windText = ac.wind;
        windLabel = L"WIND · ACFT";
    }
    text(Rect(windCell.x + 5, windCell.y + 3, windCell.w - 10, 9), windLabel, palette::DIM, 8.5f, true, Align::Leading, true);
    text(Rect(windCell.x + 5, windCell.y + 12, windCell.w - 10, 16), utf8ToWide(windText), palette::TEXT_COLOR,
         13.2f, true, Align::Leading, true);
    y += 39.0f;

    // Item 3: the frequency this aircraft should be on, using the same rules
    // as the website panel (src/aircraftTelemetry.js telemetryModel):
    //   on the ground -> GND; arrival into the station or inside an ILS cone
    //   -> that field's TWR (IRFD 118.100 MHz); departure from the station or
    //   inside its airspace -> the airspace frequency (IRFD 124.850 MHz);
    //   otherwise TWR, GND, or CTR as published.
    if (currentField) {
        const std::string station = upper(currentField->code ? currentField->code : airport);
        auto publishes = [](float value) { return value > 0.0f; };
        const std::string acDep = upper(ac.dep);
        const std::string acArr = upper(ac.arr);
        const bool departing = !acDep.empty() && acDep == station;
        const bool arriving = !acArr.empty() && acArr == station;
        bool inCone = false;
        if (!ac.ground) {
            if (const auto* runways = runwaydata::findAirport(station.c_str())) {
                for (int i = 0; i < runways->count && !inCone; ++i) {
                    const char* rwy = runways->runways[i];
                    if (!rwy) continue;
                    const auto* threshold = runwaydata::findThreshold(station.c_str(), rwy);
                    if (!threshold) continue;
                    const int outward = ((int)std::lround(threshold->heading) + 180) % 360;
                    const double rad = (double)outward * 3.14159265358979323846 / 180.0;
                    const double dirX = std::sin(rad), dirY = -std::cos(rad);
                    const double dx = ac.x - threshold->x, dy = ac.y - threshold->y;
                    const double along = (dx * dirX + dy * dirY) / 33.0714286;
                    const double absPerp = std::fabs((dx * -dirY + dy * dirX) / 33.0714286);
                    const double halfWidth = std::max(0.15, std::tan(5.0 * 3.14159265358979323846 / 180.0) * std::max(0.0, along));
                    if (along >= 0.0 && along <= 15.0 && absPerp <= halfWidth) { inCone = true; break; }
                }
            }
        }
        bool inAirspace = false;
        if (!ac.ground && !arriving && !departing && !inCone) {
            const app_detail::AirspacePolygon& polygon = app_detail::airspacePolygonFor(*currentField, std::max(1, airspaceCapNm));
            inAirspace = app_detail::airspaceContains(polygon, ac.x, ac.y);
        }
        std::string role;
        float mhz = -1.0f;
        auto pick = [&](const char* wanted) {
            if (std::string(wanted) == "TWR" && publishes(currentField->twr)) { role = "TWR"; mhz = currentField->twr; return true; }
            if (std::string(wanted) == "GND" && publishes(currentField->gnd)) { role = "GND"; mhz = currentField->gnd; return true; }
            if (std::string(wanted) == "CTR" && publishes(currentField->ctr)) { role = "CTR"; mhz = currentField->ctr; return true; }
            return false;
        };
        if (ac.ground) {
            if (!pick("GND") && !pick("TWR")) pick("CTR");
        } else if (arriving || inCone) {
            if (!pick("TWR") && !pick("CTR")) pick("GND");
        } else if (departing || inAirspace) {
            if (!pick("CTR") && !pick("TWR")) pick("GND");
        } else {
            if (!pick("TWR") && !pick("GND")) pick("CTR");
        }
        if (mhz > 0.0f) {
            Rect freqCell(rect.x + padX, y, cw, 26);
            ui.fill(freqCell, plate.cell, 4.0f);
            ui.stroke(freqCell, plate.cellBorder, 1.0f, 4.0f);
            text(Rect(freqCell.x + 6, freqCell.y + 3, freqCell.w - 12, 9),
                 utf8ToWide(role + " · " + station), palette::DIM, 8.5f, true, Align::Leading, true);
            wchar_t freqText[48];
            swprintf(freqText, 48, L"%.3f MHz", (double)mhz);
            text(Rect(freqCell.x + 6, freqCell.y + 12, freqCell.w - 12, 12), freqText,
                 palette::TEXT_COLOR, 11.5f, true, Align::Leading, true);
            y += 30.0f;
        }
    }

    // Reference photo of the type, only once it is really on disk. The website
    // hides the block while loading or when AircraftWikiMap has no entry.
    const aircraft::Shape* shape = shapeForType(ac.type);
    const std::string photoType = shape ? shape->code : ac.type;
    MediaCache::Photo photo = media->photo(photoType);
    WIN32_FILE_ATTRIBUTE_DATA photoInfo{};
    const bool photoLarge = GetFileAttributesExW(photo.path.c_str(), GetFileExInfoStandard, &photoInfo) &&
        (((unsigned long long)photoInfo.nFileSizeHigh << 32) | photoInfo.nFileSizeLow) > 30000ULL;
    if (!photo.path.empty() && photoLarge) {
        y += 8.0f;
        Rect photoRect(rect.x + padX, y, cw, cw * 9.0f / 16.0f);
        ui.fill(photoRect, plate.cell, 6.0f);
        ui.clip(photoRect.inset(1.0f));
        ui.imageFit(photo.path, photoRect.inset(1.0f), ImageFit::Cover);
        ui.clipPop();
        ui.fill(photoRect.inset(1.0f), Color(0.020f, 0.028f, 0.050f, 0.42f), 6.0f);
        Rect credit(photoRect.x, photoRect.bottom() - 20.0f, photoRect.w, 20.0f);
        ui.fill(credit, Color(0.016f, 0.024f, 0.055f, 0.72f));
        text(Rect(credit.x + 6, credit.y, credit.w - 12, credit.h), utf8ToWide(photo.credit),
             palette::DIM, 9.5f, false, Align::Leading, false, false, Align::Center);
        ui.stroke(photoRect, plate.cellBorder, 1.0f, 6.0f);
        y += photoRect.h + 8.0f;
        // The photo is clipped to its box; repaint the body plate below it so a
        // leaked cover bitmap can never tint the whole information panel.
        // The photo's backdrop ran square into the plate and squared off the
        // bottom corners; keep the 10 px radius the overlay is drawn with.
        if (y < rect.bottom() - 2.0f) ui.fill({rect.x + 1, y, rect.w - 2, rect.bottom() - y - 2}, plate.bg, 10.0f);
    }

    // Dep → arr boxes, exactly 60 px high with the circular plane badge.
    y += 4.0f;
    Rect routeBox(rect.x + padX, y, cw, 60);
    Rect depBox(routeBox.x + 11.0f, routeBox.y, 139.0f, routeBox.h);
    Rect arrBox(routeBox.x + 194.0f, routeBox.y, 139.0f, routeBox.h);
    ui.fill(routeBox, plate.cell, 5.0f);
    ui.stroke(routeBox, plate.cellBorder, 1.0f, 5.0f);
    const AirportPoint* depField = ac.dep.empty() ? nullptr : findAirport(ac.dep);
    const AirportPoint* arrField = ac.arr.empty() ? nullptr : findAirport(ac.arr);
    text(Rect(depBox.x, depBox.y + 11, depBox.w, 20), utf8ToWide(ac.dep.empty() ? "----" : ac.dep),
         callsignColor, 18.4f, true, Align::Center, true, false, Align::Center);
    text(Rect(depBox.x, depBox.y + 34, depBox.w, 12),
         utf8ToWide(depField ? depField->name : (ac.dep.empty() ? "NO FILED DEP" : ac.dep)),
         palette::DIM, 8.6f, false, Align::Center, false, false, Align::Center);
    text(Rect(arrBox.x, arrBox.y + 11, arrBox.w, 20), utf8ToWide(ac.arr.empty() ? "----" : ac.arr),
         callsignColor, 18.4f, true, Align::Center, true, false, Align::Center);
    text(Rect(arrBox.x, arrBox.y + 34, arrBox.w, 12),
         utf8ToWide(arrField ? arrField->name : (ac.arr.empty() ? "NO FILED ARR" : ac.arr)),
         palette::DIM, 8.6f, false, Align::Center, false, false, Align::Center);
    Rect planeBadge(routeBox.cx() - 14, routeBox.cy() - 14, 28, 28);
    ui.fill(planeBadge, plate.cell, 14.0f);
    ui.stroke(planeBadge, plate.border, 1.0f, 14.0f);
    ui.triangle(planeBadge.cx() - 5, planeBadge.cy() - 5, planeBadge.cx() + 6, planeBadge.cy(),
                planeBadge.cx() - 5, planeBadge.cy() + 5, palette::CYAN);
    y += 64.0f;

    float flownNm = 0.0f;
    float remainingNm = 0.0f;
    float totalNm = 0.0f;
    float progress = 0.0f;
    // A filed-only strip has no current position, so a straight-line progress
    // bar from (0,0) would be invented data. The website's filed-only row
    // likewise has no live route-progress/ETA card.
    bool routeKnown = !ac.boardOnly && depField && arrField && (depField != arrField);
    if (routeKnown) {
        // src/main.js buildRouteProgressHTML(): straight-line flown / total,
        // and the card is hidden when the two fields are less than 1 NM apart.
        const float vx = (float)(arrField->x - depField->x);
        const float vy = (float)(arrField->y - depField->y);
        const float length2 = vx * vx + vy * vy;
        totalNm = std::sqrt(length2) / NM;
        if (totalNm < 1.0f) {
            routeKnown = false;
        } else {
            const float px = (float)ac.x - depField->x;
            const float py = (float)ac.y - depField->y;
            flownNm = std::sqrt(px * px + py * py) / NM;
            const float rx = (float)ac.x - arrField->x;
            const float ry = (float)ac.y - arrField->y;
            remainingNm = std::sqrt(rx * rx + ry * ry) / NM;
            progress = std::clamp(flownNm / totalNm, 0.0f, 1.0f);
        }
    }
    if (routeKnown) {
        const float headY = y + 4.0f;
        text(Rect(rect.x + padX, headY, cw * 0.55f, 13),
             utf8ToWide(std::string(depField->code) + "  " + depField->name), palette::TEXT_COLOR,
             10.9f, true, Align::Leading, true);
        text(Rect(rect.x + padX + cw * 0.55f, headY, cw * 0.45f, 13),
             utf8ToWide(std::string(arrField->code) + "  " + arrField->name), palette::TEXT_COLOR,
             10.9f, true, Align::Trailing, true);
        // The website builds this card from info.speed (not groundspeed) and
        // accepts 20 kt or more; it also rounds the minutes before formatting.
        const float speed = (float)ac.speed;
        int etaMinutes = 0;
        bool etaKnown = false;
        if (speed >= 20.0f) {
            etaMinutes = (int)std::lround(remainingNm / speed * 60.0f);
            etaKnown = etaMinutes <= 480;
        }
        // ETA is shown in UTC on both clients; the Z suffix is only valid for
        // a real UTC clock.
        auto utcClock = [](long long epoch) {
            time_t value = (time_t)epoch;
            tm utc{};
            gmtime_s(&utc, &value);
            wchar_t buffer[16];
            swprintf(buffer, 16, L"%02d:%02d", utc.tm_hour, utc.tm_min);
            return std::wstring(buffer);
        };
        Rect track(rect.x + padX, y + 23.0f, cw, 6);
        ui.fill(track, plate.cell, 3.0f);
        ui.stroke(track, plate.cellBorder, 1.0f, 3.0f);
        if (progress > 0.005f) {
            ui.fill({track.x, track.y, track.w * progress, track.h}, palette::CYAN, 3.0f);
        }
        ui.circle(track.x, track.cy(), 3.5f, plate.cell, true);
        ui.circle(track.x, track.cy(), 3.5f, plate.border, false, 1.0f);
        ui.circle(track.right(), track.cy(), 3.5f, palette::CYAN, true);
        // main.js route-progress marker is clamped to 2-98% of the track.
        const float markerPct = std::clamp(progress, 0.02f, 0.98f);
        const float planeX = track.x + track.w * markerPct;
        ui.circle(planeX, track.cy(), 12.0f, Color(0.043f, 0.059f, 0.122f), true);
        ui.circle(planeX, track.cy(), 12.0f, palette::CYAN, false, 1.0f);
        ui.triangle(planeX - 4, track.cy() - 4, planeX + 5, track.cy(),
                    planeX - 4, track.cy() + 4, palette::CYAN);
        wchar_t etaText[64] = L"ETA --:--Z";
        if (etaKnown) {
            const std::wstring eta = utcClock((long long)time(nullptr) + (long long)etaMinutes * 60);
            swprintf(etaText, 64, L"ETA %lsZ · %d min", eta.c_str(), etaMinutes);
        }
        const std::wstring flownLabel = flownNm < 1.0f ? L"<1 NM FLOWN"
            : utf8ToWide(fmtInt((int)std::lround(flownNm)) + " NM FLOWN");
        const std::wstring remainingLabel = remainingNm < 1.0f ? L"<1 NM · LANDING"
            : utf8ToWide(fmtInt((int)std::lround(remainingNm)) + " NM TO GO");
        text(Rect(rect.x + padX, y + 36.0f, cw * 0.36f, 14), flownLabel,
             palette::DIM, 11.2f, false, Align::Leading, true);
        text(Rect(rect.x + padX + cw * 0.30f, y + 36.0f, cw * 0.40f, 14), etaText,
             palette::CYAN, 11.2f, true, Align::Center, true);
        text(Rect(rect.x + padX + cw * 0.68f, y + 36.0f, cw * 0.32f, 14), remainingLabel,
             palette::DIM, 11.2f, false, Align::Trailing, true);
        y += 58.0f;
    }

    // FILED FLIGHT PLAN: the panel's single plan summary. The old duplicate
    // card at the bottom is deliberately not drawn twice.
    y += 4.0f;
    if (filed) {
        Rect card(rect.x + padX, y, cw, 111);
        ui.fill(card, plate.cell, 6.0f);
        ui.stroke(card, plate.cellBorder, 1.0f, 6.0f);
        text(Rect(card.x + 9, card.y + 7, card.w - 122, 16),
             ac.fplPublished ? L"PUBLISHED PLAN" : L"FILED FLIGHT PLAN", palette::CYAN,
             11.5f, true, Align::Leading, true);
        float badgeX = card.right() - 9.0f;
        if (!ac.level.empty()) {
            const std::string value = fpLevelText(ac.level);
            const float width = std::max(32.0f, ui.textWidth(utf8ToWide(value), 10.6f, true, true) + 10.0f);
            badgeX -= width;
            Rect badge(badgeX, card.y + 7, width, 17);
            ui.fill(badge, palette::HOVER, 4.0f);
            ui.stroke(badge, palette::CYAN.withAlpha(0.35f), 1.0f, 4.0f);
            text(badge, utf8ToWide(value), palette::CYAN, 10.6f, true, Align::Center, true, false, Align::Center);
            badgeX -= 4.0f;
        }
        if (!ac.rules.empty()) {
            const std::string value = upper(ac.rules);
            const float width = std::max(30.0f, ui.textWidth(utf8ToWide(value), 10.6f, true, true) + 10.0f);
            badgeX -= width;
            Rect badge(badgeX, card.y + 7, width, 17);
            ui.fill(badge, palette::HOVER, 4.0f);
            ui.stroke(badge, plate.cellBorder, 1.0f, 4.0f);
            text(badge, utf8ToWide(value), palette::DIM, 10.6f, true, Align::Center, true, false, Align::Center);
            badgeX -= 4.0f;
        }
        if (ac.fplPublished) {
            const std::string value = "PUBLISHED";
            const float width = std::max(48.0f, ui.textWidth(utf8ToWide(value), 9.2f, true, true) + 10.0f);
            badgeX -= width;
            Rect badge(badgeX, card.y + 7, width, 17);
            ui.fill(badge, palette::SUCCESS.withAlpha(0.12f), 4.0f);
            ui.stroke(badge, palette::SUCCESS.withAlpha(0.45f), 1.0f, 4.0f);
            text(badge, utf8ToWide(value), palette::SUCCESS, 9.2f, true, Align::Center, true, false, Align::Center);
        }
        ui.fill({card.x + 9, card.y + 29, card.w - 18, 1}, plate.cellBorder);
        text(Rect(card.x + 9, card.y + 34, card.w - 18, 10), L"ROUTE", palette::DIM,
             9.9f, true, Align::Leading, true);
        Rect routeValue(card.x + 9, card.y + 46, card.w - 18, 42);
        ui.fill(routeValue, plate.cell, 4.0f);
        text(routeValue.inset(4.0f, 2.0f, 4.0f, 2.0f),
             utf8ToWide(ac.route.empty() ? "NO ROUTE FILED" : ac.route),
             ac.route.empty() ? palette::FAINT : palette::TEXT_COLOR, 12.5f, false,
             Align::Leading, true, true);
        const std::string meta = "DEP " + (ac.dep.empty() ? std::string("----") : ac.dep) +
            "   ARR " + (ac.arr.empty() ? std::string("----") : ac.arr) +
            "   CRZ " + (ac.level.empty() ? std::string("--") : fpLevelText(ac.level)) +
            (ac.climb.empty() ? std::string() : "   CLB " + ac.climb);
        text(Rect(card.x + 9, card.y + 93, card.w - 18, 12), utf8ToWide(meta), palette::DIM,
             10.6f, false, Align::Leading, true);
        y += 115.0f;
    } else {
        Rect card(rect.x + padX, y, cw, 54);
        ui.fill(card, plate.cell, 6.0f);
        ui.stroke(card, plate.cellBorder, 1.0f, 6.0f);
        text(Rect(card.x + 9, card.y + 7, card.w - 18, 13), L"NO FILED PLAN", palette::TEXT_COLOR,
             10.0f, true, Align::Leading, true);
        text(Rect(card.x + 9, card.y + 23, card.w - 18, 25),
             L"The feed has no flight-plan record for this aircraft.", palette::DIM,
             10.0f, false, Align::Leading, false, true);
        y += 58.0f;
    }

    if (filed) {
        // #fpl-extra-container. The current website keeps the element empty
        // because everything else is already above; the native panel uses it
        // for the four filed values the feed does carry, so no information is
        // printed twice inside the same card.
        Rect extra(rect.x + padX, y, cw, 60);
        ui.fill(extra, plate.cell.withAlpha(0.6f), 5.0f);
        ui.stroke(extra, plate.cellBorder, 1.0f, 5.0f);
        auto extraCell = [&](float cx, float cy, const wchar_t* label, const std::string& value) {
            text(Rect(cx, cy, cw * 0.5f - 14, 10), label, palette::FAINT, 7.8f, true, Align::Leading, true);
            text(Rect(cx, cy + 9, cw * 0.5f - 14, 13), utf8ToWide(value), palette::TEXT_COLOR,
                 9.6f, true, Align::Leading, true);
        };
        extraCell(extra.x + 7, extra.y + 5, L"FILED CALLSIGN", normalCallsign);
        extraCell(extra.x + cw * 0.5f + 2, extra.y + 5, L"RULES", ac.rules.empty() ? "--" : upper(ac.rules));
        extraCell(extra.x + 7, extra.y + 30, L"CRUISE", ac.level.empty() ? "--" : fpLevelText(ac.level));
        int fixes = 0;
        for (const std::string& token : atc::split(ac.route, ' ')) if (!token.empty()) ++fixes;
        extraCell(extra.x + cw * 0.5f + 2, extra.y + 30, L"ROUTE FIXES", fixes ? std::to_string(fixes) : "--");
        y += 64.0f;
    }

    // ARRIVAL BRIEFING: runway, alternatives and live traffic around the filed
    // arrival field. Wind is the same field reading the top bar uses.
    const std::string arrival = ac.arr.empty() ? airport : ac.arr;
    const runwaydata::AirportRunways* arrivalRunways = runwaydata::findAirport(arrival.c_str());
    if (arrivalRunways && arrivalRunways->count > 0) {
        const AirportPoint* arrivalField = findAirport(arrival);
        const AirportWind fieldWind = airportWind(*snap, arrivalField);
        // The only runways the briefing may name as alternatives are the ones
        // the arrival field's ATIS publishes for arrivals. The old card listed
        // every runway of the field, so an aircraft at a field with no report
        // still read "ALTERNATIVE RUNWAYS 09/27" - an alternative nobody had
        // published. With no report the row is NONE.
        const std::vector<std::string> atisArrival = atisArrivalRunways(*snap, arrival);
        std::string runway;
        if (!approachRunway.empty() && (arrival == airport || ac.arr == airport)) runway = approachRunway;
        if (!atisArrival.empty() &&
            (runway.empty() || std::find(atisArrival.begin(), atisArrival.end(), runway) == atisArrival.end())) {
            runway = atisArrival.front();
        }
        if (runway.empty()) {
            float best = -1e9f;
            for (int i = 0; i < arrivalRunways->count; ++i) {
                const char* candidate = arrivalRunways->runways[i];
                if (!candidate) continue;
                float score = 1.0f;
                if (fieldWind.ok) {
                    const int heading = runwaydata::headingFromName(candidate);
                    const float diff = (float)((fieldWind.dir - heading + 540) % 360 - 180) * 3.14159265f / 180.0f;
                    score = std::cos(diff) * (float)fieldWind.spd;
                }
                if (score > best) { best = score; runway = candidate; }
            }
        }
        std::string alternates;
        for (const auto& candidate : atisArrival) {
            if (candidate.empty() || runway == candidate) continue;
            if (!alternates.empty()) alternates += "  ";
            alternates += candidate;
        }
        int arrivals = 0, departures = 0;
        bool occupied = false;
        std::vector<std::pair<float, std::string>> sequence;
        if (arrivalField) {
            for (const auto& other : snap->aircraft) {
                const float dx = (float)(other.x - arrivalField->x);
                const float dy = (float)(other.y - arrivalField->y);
                const float distance = std::sqrt(dx * dx + dy * dy) / NM;
                if (distance > 45.0f) continue;
                if (other.arr == arrival && other.key != ac.key) {
                    ++arrivals;
                    sequence.push_back({distance, other.callsign.empty() ? other.key : other.callsign});
                }
                if (other.dep == arrival && other.key != ac.key) ++departures;
                if (other.ground && other.key != ac.key && distance < 2.0f) occupied = true;
            }
            std::stable_sort(sequence.begin(), sequence.end());
            if (sequence.size() > 3) sequence.resize(3);
        }
        const float extraRows = sequence.empty() ? 0.0f : 13.0f + (float)sequence.size() * 13.0f;
        const float briefingH = 7 + 18 + 3 * 17 + extraRows + 14 + 7;
        Rect briefing(rect.x + padX, y, cw, briefingH);
        ui.fill(briefing, plate.cell, 6.0f);
        ui.stroke(briefing, plate.cellBorder, 1.0f, 6.0f);
        ui.fill({briefing.x, briefing.y + 5, 3, briefing.h - 10}, palette::CYAN, 1.5f);
        text(Rect(briefing.x + 8, briefing.y + 6, briefing.w - 60, 14), L"ARRIVAL BRIEFING",
             palette::CYAN, 10.1f, true, Align::Leading, true);
        text(Rect(briefing.right() - 58, briefing.y + 6, 50, 14), utf8ToWide(arrival),
             palette::DIM, 9.0f, false, Align::Trailing, true);
        ui.fill({briefing.x + 8, briefing.y + 21, briefing.w - 16, 1}, plate.cellBorder);
        text(Rect(briefing.x + 8, briefing.y + 25, 100, 13), L"ESTIMATED RUNWAY", palette::DIM,
             9.2f, false, Align::Leading, true);
        Rect runwayChip(briefing.right() - 65, briefing.y + 24, 57, 15);
        ui.fill(runwayChip, occupied ? palette::DANGER.withAlpha(0.18f) : palette::CYAN.withAlpha(0.16f), 4.0f);
        ui.stroke(runwayChip, occupied ? palette::DANGER.withAlpha(0.65f) : palette::CYAN.withAlpha(0.5f), 1.0f, 4.0f);
        text(runwayChip, utf8ToWide("RWY " + runway), occupied ? Color(1.0f, 0.561f, 0.596f) : palette::CYAN,
             12.3f, true, Align::Center, true, false, Align::Center);
        text(Rect(briefing.x + 8, briefing.y + 42, 100, 13), L"ALTERNATIVE RUNWAYS", palette::DIM,
             9.2f, false, Align::Leading, true);
        text(Rect(briefing.x + 120, briefing.y + 42, briefing.w - 128, 13),
             utf8ToWide(alternates.empty() ? "NONE" : alternates),
             occupied ? palette::WARNING : palette::TEXT_COLOR, 9.6f, false, Align::Trailing, true);
        text(Rect(briefing.x + 8, briefing.y + 59, 100, 13), L"TRAFFIC EST.", palette::DIM,
             9.2f, false, Align::Leading, true);
        text(Rect(briefing.x + 100, briefing.y + 59, briefing.w - 108, 13),
             utf8ToWide(std::to_string(arrivals) + " Arrivals  ·  " + std::to_string(departures) + " Departures"),
             palette::CYAN, 9.6f, true, Align::Trailing, true);
        float rowY = briefing.y + 76;
        if (!sequence.empty()) {
            text(Rect(briefing.x + 8, rowY, briefing.w - 16, 11), L"INBOUND SEQUENCE",
                 palette::FAINT, 8.2f, true, Align::Leading, true);
            rowY += 13.0f;
            for (const auto& row : sequence) {
                text(Rect(briefing.x + 8, rowY, briefing.w * 0.65f, 12), utf8ToWide(row.second),
                     palette::TEXT_COLOR, 9.0f, false, Align::Leading, true);
                wchar_t distance[32];
                swprintf(distance, 32, L"%.1f NM", row.first);
                text(Rect(briefing.x + briefing.w * 0.6f, rowY, briefing.w * 0.32f, 12), distance,
                     palette::DIM, 9.0f, false, Align::Trailing, true);
                rowY += 13.0f;
            }
        }
        text(Rect(briefing.x + 8, rowY + 1, briefing.w - 16, 11),
             L"Estimated from published ATIS, wind and live traffic.", palette::DIM,
             8.4f, false, Align::Leading, false);
        y += briefingH + 5.0f;
    }

    // SCRATCHPAD: amber strip, local to this controller, exactly like the
    // website's #scratchpad-input.
    y += 6.0f;
    Rect padLabel(rect.x + padX, y + 6.0f, 72, 14);
    text(padLabel, L"SCRATCHPAD", palette::DIM, 9.4f, true, Align::Leading, true);
    Rect pad(rect.x + padX + 74, y, cw - 74, 26);
    ui.fill(pad, palette::WARNING.withAlpha(0.10f), 5.0f);
    ui.stroke(pad, focusField == 21 ? palette::WARNING : palette::WARNING.withAlpha(0.40f),
              focusField == 21 ? 1.4f : 1.0f, 5.0f);
    const std::string& note = scratchpads[selected];
    text(Rect(pad.x + 6, pad.y, pad.w - 12, pad.h),
         note.empty() ? L"e.g. S250, ILS25L" : utf8ToWide(note),
         note.empty() ? palette::WARNING.withAlpha(0.45f) : palette::WARNING,
         10.4f, true, Align::Leading, false, false, Align::Center);
    visibleHit(pad, "field:scratchpad");
    y += 28.0f;

    // CENTRE ROUTE: the website's generated-route card, reduced to the values
    // this client can derive honestly from the live position and the filed
    // arrival. It only appears while Centre Mode is on, exactly like
    // getCentreRoutePanelHtml() returning '' when centreState.enabled is off.
    if (centreMode && arrField) {
        const float vx = (float)(arrField->x - ac.x);
        const float vy = (float)(arrField->y - ac.y);
        const float distance = std::sqrt(vx * vx + vy * vy) / NM;
        int bearing = (int)std::lround(std::atan2(vx, -vy) * 180.0f / 3.14159265f);
        bearing = (bearing + 360) % 360;
        int turn = ((bearing - ac.heading + 540) % 360) - 180;
        const char* turnText = turn > 4 ? "R" : (turn < -4 ? "L" : "");
        const int advisedAlt = (int)std::lround(distance * 318.0f / 100.0f) * 100;
        std::string centreRunway;
        const runwaydata::AirportRunways* centreRunways = runwaydata::findAirport(arrival.c_str());
        if (!approachRunway.empty() && (arrival == airport || ac.arr == airport)) centreRunway = approachRunway;
        else if (centreRunways && centreRunways->count > 0) centreRunway = centreRunways->runways[0];
        int sequence = 0, total = 0;
        for (const auto& other : snap->aircraft) {
            if (other.arr != arrival || other.key == ac.key) continue;
            const float ox = (float)(other.x - arrField->x);
            const float oy = (float)(other.y - arrField->y);
            if (std::sqrt(ox * ox + oy * oy) / NM > 45.0f) continue;
            ++total;
            if (distance < std::sqrt(ox * ox + oy * oy) / NM) ++sequence;
        }
        ++sequence;
        ++total;
        const float centreH = 7 + 17 + 6 * 14 + 7;
        Rect centre(rect.x + padX, y, cw, centreH);
        ui.fill(centre, plate.cell, 6.0f);
        ui.stroke(centre, plate.cellBorder, 1.0f, 6.0f);
        ui.fill({centre.x, centre.y + 5, 3, centre.h - 10}, palette::CYAN, 1.5f);
        auto centreRow = [&](float rowY, const wchar_t* label, const std::string& value, Color color) {
            text(Rect(centre.x + 8, rowY, 86, 13), label, palette::DIM, 8.8f, false, Align::Leading, true);
            text(Rect(centre.x + 92, rowY, centre.w - 100, 13), utf8ToWide(value), color,
                 9.7f, true, Align::Leading, true);
        };
        text(Rect(centre.x + 8, centre.y + 6, centre.w - 16, 14),
             L"CENTRE ROUTE : ACTIVE", palette::CYAN, 10.1f, true, Align::Leading, true);
        centreRow(centre.y + 23, L"Destination", ac.arr, palette::TEXT_COLOR);
        centreRow(centre.y + 37, L"Runway", centreRunway.empty() ? "UNVERIFIED" : centreRunway, palette::CYAN);
        centreRow(centre.y + 51, L"Req. Heading", std::to_string(bearing) + "\u00b0 " + turnText, palette::TEXT_COLOR);
        centreRow(centre.y + 65, L"Req. Altitude", "~" + fmtInt(advisedAlt) + "ft (3\u00b0)", palette::TEXT_COLOR);
        centreRow(centre.y + 79, L"Sequence", "#" + std::to_string(sequence) + " of " +
                  std::to_string(total) + "  \u00b7  " + fmtInt((int)std::lround(distance)) + " NM", palette::TEXT_COLOR);
        text(Rect(centre.x + 8, centre.y + 93, centre.w - 16, 11),
             L"Advisory only: heading and 3\u00b0 path from the live position.", palette::FAINT,
             8.2f, false, Align::Leading, false);
        y += centreH + 5.0f;
    }

    std::vector<int> altitudes;
    for (const auto& point : ac.trail) {
        if (point[2] != 0.0) altitudes.push_back((int)std::lround(point[2]));
    }
    text(Rect(rect.x + padX, y, cw, 10), L"ALTITUDE HISTORY", palette::FAINT, 8.0f, true, Align::Leading, true);
    y += 11.0f;
    Rect history(rect.x + padX, y, cw, 42);
    ui.fill(history, plate.cell.withAlpha(0.55f), 4.0f);
    ui.stroke(history, plate.cellBorder, 1.0f, 4.0f);
    if (altitudes.size() >= 2) {
        const int low = *std::min_element(altitudes.begin(), altitudes.end());
        const int high = *std::max_element(altitudes.begin(), altitudes.end());
        const float span = (float)std::max(1, high - low);
        const float stepX = (history.w - 6.0f) / (float)(altitudes.size() - 1);
        auto pointFor = [&](size_t i) {
            const float px = history.x + 3.0f + stepX * (float)i;
            const float py = history.bottom() - 3.0f - ((float)altitudes[i] - low) / span * (history.h - 6.0f);
            return D2D1::Point2F(px, py);
        };
        for (size_t i = 1; i < altitudes.size(); ++i) {
            auto a = pointFor(i - 1);
            auto b = pointFor(i);
            const double mid = ((double)altitudes[i - 1] + (double)altitudes[i]) * 0.5;
            const int parts = trailHistorySampleCount((double)altitudes[i - 1], (double)altitudes[i]);
            if (parts <= 1) {
                ui.line(a.x, a.y, b.x, b.y, altitudeTrailColor(mid), 1.6f);
                continue;
            }
            for (int part = 0; part < parts; ++part) {
                const float t0 = (float)part / (float)parts;
                const float t1 = (float)(part + 1) / (float)parts;
                const double sampleAlt = (double)altitudes[i - 1] + ((double)altitudes[i] - (double)altitudes[i - 1]) * (((double)part + 0.5) / (double)parts);
                ui.line(a.x + (b.x - a.x) * t0, a.y + (b.y - a.y) * t0,
                        a.x + (b.x - a.x) * t1, a.y + (b.y - a.y) * t1,
                        altitudeTrailColor(sampleAlt), 1.6f);
            }
        }
        auto tip = pointFor(altitudes.size() - 1);
        ui.circle(tip.x, tip.y, 2.4f, altitudeTrailColor((double)altitudes.back()), true);
        text(Rect(history.x + 4, history.y + 2, 60, 9), utf8ToWide(std::to_string(high) + " ft"),
             palette::DIM, 7.5f, false, Align::Leading, true);
        text(Rect(history.x + 4, history.bottom() - 10, 60, 9), utf8ToWide(std::to_string(low) + " ft"),
             palette::FAINT, 7.5f, false, Align::Leading, true);
    } else {
        text(Rect(history.x + 6, history.y, history.w - 12, history.h),
             L"Altitude history: not airborne / no data yet", palette::DIM.withAlpha(0.75f),
             9.8f, false, Align::Leading, false, false, Align::Center);
    }
    y += 48.0f;

    // OPS: shared FL / squawk card. The web stores these on /flightboard.php;
    // the native client reads and writes the same endpoint.
    y += 6.0f;
    Rect ops(rect.x + padX, y, cw, 170);
    ui.fill(ops, plate.cell, 6.0f);
    ui.stroke(ops, plate.cellBorder, 1.0f, 6.0f);
    text(Rect(ops.x + 9, ops.y + 7, ops.w - 92, 15), L"OPS · SHARED WITH THE OTHER CONTROLLER",
         palette::CYAN, 8.4f, true, Align::Leading, true);
    const bool shared = snap->flightBoardShared;
    const bool boardChecked = snap->flightBoardAt > 0 || !snap->flightBoardError.empty();
    Rect opsStatus(ops.right() - 68, ops.y + 6, 60, 16);
    const Color opsTone = !boardChecked ? palette::DIM : (shared ? palette::SUCCESS : palette::WARNING);
    ui.fill(opsStatus, opsTone.withAlpha(0.14f), 8.0f);
    ui.stroke(opsStatus, opsTone.withAlpha(0.5f), 1.0f, 8.0f);
    text(opsStatus, !boardChecked ? L"SYNCING" : (shared ? L"SHARED" : L"LOCAL ONLY"),
         opsTone, 7.8f, true, Align::Center, true, false, Align::Center);
    const auto recordIt = snap->flightBoard.find(atc::boardKey(key));
    const bool hasRecord = recordIt != snap->flightBoard.end();
    auto draftIt = panelOpsDrafts.find(key);
    const bool haveDraft = draftIt != panelOpsDrafts.end();
    const std::string recordFl = hasRecord ? recordIt->second.fl : std::string();
    const std::string recordSquawk = hasRecord ? recordIt->second.squawk : std::string();
    const std::string recordRwy = hasRecord ? recordIt->second.rwy : std::string();
    const std::string recordSid = hasRecord ? recordIt->second.sid : std::string();
    const std::string recordStand = hasRecord ? recordIt->second.stand : std::string();
    const std::string recordRmk = hasRecord ? recordIt->second.rmk : std::string();
    const bool recordCleared = hasRecord && recordIt->second.cleared == "1";
    auto valueOr = [&](const std::string& draftValue, const std::string& recordValue) {
        return haveDraft ? draftValue : recordValue;
    };
    const std::string shownFl = valueOr(haveDraft ? draftIt->second.level : std::string(), recordFl);
    std::string shownSquawk = valueOr(haveDraft ? draftIt->second.squawk : std::string(), recordSquawk);
    if (!haveDraft && shownSquawk.empty()) shownSquawk = ac.squawk;
    const std::string shownRwy = valueOr(haveDraft ? draftIt->second.rwy : std::string(), recordRwy);
    const std::string shownSid = valueOr(haveDraft ? draftIt->second.sid : std::string(), recordSid);
    const std::string shownStand = valueOr(haveDraft ? draftIt->second.stand : std::string(), recordStand);
    const std::string shownRmk = valueOr(haveDraft ? draftIt->second.rmk : std::string(), recordRmk);
    const bool shownCleared = haveDraft ? draftIt->second.cleared : recordCleared;
    auto opsField = [&](Rect area, const std::string& value, const wchar_t* placeholder,
                        int fieldId, const std::string& id) {
        ui.fill(area, plate.cell, 4.0f);
        ui.stroke(area, focusField == fieldId ? palette::CYAN : plate.cellBorder,
                  focusField == fieldId ? 1.3f : 1.0f, 4.0f);
        text(Rect(area.x + 5, area.y, area.w - 10, area.h), utf8ToWide(value.empty() ? "" : value),
             value.empty() ? palette::FAINT : palette::TEXT_COLOR, 10.0f, true,
             Align::Leading, true, false, Align::Center);
        if (value.empty()) text(Rect(area.x + 5, area.y, area.w - 10, area.h), placeholder,
                                palette::FAINT, 9.2f, false, Align::Leading, true, false, Align::Center);
        visibleHit(area, id);
    };
    text(Rect(ops.x + 9, ops.y + 31, 18, 20), L"FL", palette::DIM, 9.2f, true,
         Align::Leading, true, false, Align::Center);
    opsField(Rect(ops.x + 27, ops.y + 30, 60, 22), shownFl, L"FL340", 22, "field:ops-fl");
    text(Rect(ops.x + 94, ops.y + 31, 44, 20), L"SQUAWK", palette::DIM, 8.4f, true,
         Align::Leading, true, false, Align::Center);
    opsField(Rect(ops.x + 139, ops.y + 30, 45, 22), shownSquawk, L"----", 23, "field:ops-squawk");
    Rect opsSave(ops.right() - 52, ops.y + 30, 43, 22);
    ui.fill(opsSave, palette::CYAN.withAlpha(0.16f), 4.0f);
    ui.stroke(opsSave, palette::CYAN, 1.0f, 4.0f);
    text(opsSave, L"SAVE", palette::CYAN, 9.0f, true, Align::Center, true, false, Align::Center);
    visibleHit(opsSave, "panel:ops-save");

    text(Rect(ops.x + 9, ops.y + 60, 30, 20), L"RWY", palette::DIM, 8.8f, true,
         Align::Leading, true, false, Align::Center);
    opsField(Rect(ops.x + 41, ops.y + 59, 40, 22), shownRwy, L"25L", 31, "field:ops-rwy");
    text(Rect(ops.x + 88, ops.y + 60, 24, 20), L"SID", palette::DIM, 8.8f, true,
         Align::Leading, true, false, Align::Center);
    opsField(Rect(ops.x + 114, ops.y + 59, 52, 22), shownSid, L"----", 32, "field:ops-sid");
    Rect cleared(ops.right() - 64, ops.y + 59, 55, 22);
    ui.fill(cleared, shownCleared ? palette::SUCCESS.withAlpha(0.18f) : palette::FIELD, 4.0f);
    ui.stroke(cleared, shownCleared ? palette::SUCCESS : plate.cellBorder, 1.0f, 4.0f);
    text(cleared, shownCleared ? L"CLEARED ✓" : L"CLEARED", shownCleared ? palette::SUCCESS : palette::DIM,
         7.9f, true, Align::Center, true, false, Align::Center);
    visibleHit(cleared, "panel:ops-cleared");

    text(Rect(ops.x + 9, ops.y + 89, 39, 20), L"STAND", palette::DIM, 8.6f, true,
         Align::Leading, true, false, Align::Center);
    opsField(Rect(ops.x + 51, ops.y + 88, 40, 22), shownStand, L"----", 33, "field:ops-stand");
    text(Rect(ops.x + 98, ops.y + 89, 34, 20), L"RMK", palette::DIM, 8.6f, true,
         Align::Leading, true, false, Align::Center);
    opsField(Rect(ops.x + 132, ops.y + 88, ops.w - 141, 22), shownRmk, L"REMARKS", 34, "field:ops-rmk");

    std::string opsNote;
    if (!shared && !snap->flightBoardError.empty()) {
        opsNote = "LOCAL ONLY: " + snap->flightBoardError;
    } else if (hasRecord && (!recordIt->second.by.empty() || !recordIt->second.fl.empty())) {
        opsNote = "Set by " + (recordIt->second.by.empty() ? std::string("controller") : recordIt->second.by) +
                  (recordIt->second.fl.empty() ? std::string() : " · FL " + recordIt->second.fl) +
                  (recordIt->second.squawk.empty() ? std::string() : " · SQK " + recordIt->second.squawk);
    } else {
        opsNote = "Every field here is shared with the other controller on this flight.";
    }
    text(Rect(ops.x + 9, ops.y + 118, ops.w - 18, 46), utf8ToWide(opsNote),
         (!shared && !snap->flightBoardError.empty()) ? palette::WARNING : palette::DIM,
         8.5f, false, Align::Leading, false, true);
    y += 178.0f;

    // SENTENCE HELPER: off by default exactly like the website. The panel owns
    // a compact switch because the native Settings page has no copy of it yet.
    y += 4.0f;
    if (!sentenceHelperEnabled) {
        Rect off(rect.x + padX, y, cw, 28);
        ui.fill(off, palette::ELEVATED, 5.0f);
        ui.stroke(off, plate.cellBorder, 1.0f, 5.0f);
        text(Rect(off.x + 8, off.y, 130, off.h), L"SENTENCE HELPER", palette::CYAN,
             9.2f, true, Align::Leading, true, false, Align::Center);
        text(Rect(off.x + 105, off.y, off.w - 160, off.h), L"OFF", palette::FAINT,
             8.8f, false, Align::Leading, true, false, Align::Center);
        Rect enable(off.right() - 52, off.y + 5, 46, 18);
        ui.fill(enable, palette::CYAN.withAlpha(0.13f), 4.0f);
        ui.stroke(enable, palette::CYAN.withAlpha(0.55f), 1.0f, 4.0f);
        text(enable, L"ENABLE", palette::CYAN, 8.3f, true, Align::Center, true, false, Align::Center);
        visibleHit(enable, "sh:toggle");
        y += 32.0f;
    } else {
        const std::vector<std::string> phrases = panelPhrases(ac);
        const float phraseH = 58.0f;
        const float cardH = 7 + 16 + 12 + 4 + 26 + 4 + (float)phrases.size() * phraseH + 7;
        Rect helper(rect.x + padX, y, cw, cardH);
        ui.fill(helper, palette::ELEVATED, 6.0f);
        ui.stroke(helper, plate.cellBorder, 1.0f, 6.0f);
        text(Rect(helper.x + 8, helper.y + 6, 160, 14), L"SENTENCE HELPER", palette::CYAN,
             9.2f, true, Align::Leading, true);
        Rect hide(helper.right() - 48, helper.y + 5, 42, 17);
        ui.fill(hide, palette::CYAN.withAlpha(0.12f), 4.0f);
        ui.stroke(hide, palette::CYAN.withAlpha(0.5f), 1.0f, 4.0f);
        text(hide, L"HIDE", palette::CYAN, 8.1f, true, Align::Center, true, false, Align::Center);
        visibleHit(hide, "sh:toggle");
        text(Rect(helper.x + 8, helper.y + 22, helper.w - 16, 11),
             L"Phrases use this flight's live values. Nothing is invented.", palette::DIM,
             8.3f, false, Align::Leading, false);
        // Variable/source strip: the website's five provenance buckets, reduced
        // to the ones this panel actually has a value for.
        float varY = helper.y + 37;
        auto variable = [&](float vx, float vy, const wchar_t* name, const std::string& value,
                            const wchar_t* source, Color sourceColor) {
            ui.fill({vx, vy + 2, 2, 10}, sourceColor);
            text(Rect(vx + 5, vy - 1, 62, 9), name, palette::DIM, 7.8f, true, Align::Leading, true);
            text(Rect(vx + 5, vy + 7, 76, 10), utf8ToWide(value), palette::TEXT_COLOR, 8.6f, true, Align::Leading, true);
            text(Rect(vx + 5, vy + 16, 76, 8), source, palette::FAINT, 6.7f, false, Align::Leading, true);
        };
        wchar_t headingValue[16];
        swprintf(headingValue, 16, L"%03d°", ac.heading);
        std::string runwayForHelper = approachRunway;
        if (runwayForHelper.empty() && arrivalRunways && arrivalRunways->count > 0) runwayForHelper = arrivalRunways->runways[0];
        variable(helper.x + 8, varY, L"CALLSIGN", normalCallsign, L"FEED", palette::SUCCESS);
        variable(helper.x + 94, varY, L"ALT", std::to_string(ac.altitude), L"FEED", palette::SUCCESS);
        variable(helper.x + 170, varY, L"HDG", wideToUtf8(headingValue), L"FEED", palette::SUCCESS);
        variable(helper.x + 8, varY + 24, L"RWY", runwayForHelper.empty() ? "--" : runwayForHelper, L"ATIS / FIELD", palette::CYAN);
        variable(helper.x + 94, varY + 24, L"SQUAWK", shownSquawk.empty() ? "--" : shownSquawk, L"SHARED OPS", palette::WARNING);
        variable(helper.x + 170, varY + 24, L"TYPE", ac.type.empty() ? "--" : ac.type, L"FEED", palette::SUCCESS);
        float phraseY = varY + 47;
        for (size_t i = 0; i < phrases.size(); ++i) {
            Rect phrase(helper.x + 8, phraseY, helper.w - 16, phraseH - 4);
            ui.fill(phrase, plate.cell, 4.0f);
            ui.stroke(phrase, plate.cellBorder, 1.0f, 4.0f);
            text(Rect(phrase.x + 5, phrase.y + 3, phrase.w - 10, 9), L"INSTRUCTION", palette::FAINT,
                 7.8f, true, Align::Leading, true);
            text(Rect(phrase.x + 5, phrase.y + 12, phrase.w - 10, 27), utf8ToWide(phrases[i]),
                 palette::TEXT_COLOR, 9.5f, false, Align::Leading, false, true);
            Rect copy(phrase.right() - 47, phrase.y + 33, 42, 16);
            ui.fill(copy, palette::CYAN.withAlpha(0.12f), 3.0f);
            ui.stroke(copy, palette::CYAN.withAlpha(0.5f), 1.0f, 3.0f);
            text(copy, L"COPY", palette::CYAN, 7.8f, true, Align::Center, true, false, Align::Center);
            visibleHit(copy, "sh:copy:" + std::to_string(i));
            phraseY += phraseH;
        }
        y += cardH + 5.0f;
    }

    ui.clipPop();
    aircraftPanelContentH = (y + scrollAircraftPanel) - (rect.y + 14.0f) + 14.0f;
    const float maxScroll = std::max(0.0f, aircraftPanelContentH - (rect.h - 28.0f));
    if (scrollAircraftPanel > maxScroll) scrollAircraftPanel = maxScroll;
    if (maxScroll > 0.5f) {
        const float trackX = rect.right() - 6.0f;
        const float trackY = rect.y + 14.0f;
        const float trackH = rect.h - 28.0f;
        const float thumbH = std::max(28.0f, trackH * (rect.h - 28.0f) / aircraftPanelContentH);
        const float thumbY = trackY + (trackH - thumbH) * std::clamp(scrollAircraftPanel / maxScroll, 0.0f, 1.0f);
        ui.fill({trackX, trackY, 2, trackH}, Color(1, 1, 1, 0.06f), 1.0f);
        ui.fill({trackX, thumbY, 2, thumbH}, palette::CYAN.withAlpha(0.35f), 1.0f);
    }

    // The close button stays on top of the scrolled content, like the website's
    // absolutely positioned .close-svg; 15×15 at top 7 / right 2.
    Rect close(rect.right() - 17.0f, rect.y + 7.0f, 15, 15);
    ui.text(close, L"×", palette::DANGER, 14.0f, true, Align::Center, false, false, Align::Center);
    hit(close, "ac:close");
}

} // namespace atc
