#include "pages_internal.h"

namespace atc {
using namespace pages_detail;

void App::drawAtisBoardPage(const std::shared_ptr<Snapshot>& snap, Rect body) {
    auto panel = [&](Rect r, float radius = 10.0f) {
        ui.fill(r, palette::PANEL, radius);
        ui.stroke(r, palette::BORDER, 1.0f, radius);
    };
    if (atisGeneratedAirport != airport || atisGenerated.empty()) regenerateAtis();
    const auto runways = runwaysForAirport(airport);
    const float generatorH = 262.0f;
    Rect generator(body.x, body.y, body.w, generatorH);
    panel(generator, 10.0f);
    ui.fill({generator.x, generator.y + 7, 3, 20}, palette::ACCENT, 1.5f);
    ui.text(Rect(generator.x + 12, generator.y + 7, generator.w - 260, 20), L"ATIS GENERATOR",
            palette::TEXT_COLOR, 12.5f, true, Align::Leading, true, false, Align::Center);
    std::string publishedLetter;
    for (const auto& report : snap->atis) {
        if (report.airport == airport) { publishedLetter = report.letter; break; }
    }
    if (generator.w >= 600) {
        ui.text(Rect(generator.x + 132, generator.y + 7, 210, 20),
                utf8ToWide(airport + "  ·  " + (publishedLetter.empty() ? "NO PUBLISHED REPORT" : "PUBLISHED " + publishedLetter)),
                palette::FAINT, 8.4f, false, Align::Leading, true, false, Align::Center);
    }
    button(Rect(generator.right() - 224, generator.y + 7, 106, 24), "USE PUBLISHED", "atisgen:use", false, true);
    button(Rect(generator.right() - 112, generator.y + 7, 100, 24), "COPY COMMAND", "atisgen:copy", true, true);
    ui.line(generator.x + 10, generator.y + 36, generator.right() - 10, generator.y + 36, palette::BORDER, 0.8f);

    ui.text(Rect(generator.x + 12, generator.y + 46, 34, 22), L"QNH", palette::DIM, 9.0f, true,
            Align::Leading, true, false, Align::Center);
    field(Rect(generator.x + 46, generator.y + 43, 70, 26), atisQnh, "1013", "field:atisqnh", 30, false);
    button(Rect(generator.x + 126, generator.y + 43, 152, 26),
           atisChartsOfficial ? "CHARTS: OFFICIAL" : "CHARTS: N/A", "atisgen:charts",
           atisChartsOfficial, true);
    if (generator.w >= 600) {
        ui.text(Rect(generator.x + 294, generator.y + 46, generator.w - 306, 22),
                L"Wind is read from the selected field; time is UTC.", palette::FAINT, 8.4f, false,
                Align::Leading, true, false, Align::Center);
    }

    auto runwayRow = [&](float rowY, const wchar_t* label, bool departure) {
        ui.text(Rect(generator.x + 12, rowY, 58, 22), label, palette::DIM, 8.5f, true,
                Align::Leading, true, false, Align::Center);
        float chipX = generator.x + 72;
        const auto& selectedList = departure ? atisDepRunways : atisArrRunways;
        for (const auto& runway : runways) {
            const bool active = std::find(selectedList.begin(), selectedList.end(), runway) != selectedList.end();
            Rect chip(chipX, rowY, 39, 22);
            ui.fill(chip, active ? palette::ACCENT.withAlpha(0.22f) : palette::PANEL_ALT, 4.0f);
            ui.stroke(chip, active ? palette::ACCENT : palette::BORDER, 1.0f, 4.0f);
            ui.text(chip, utf8ToWide(runway), active ? palette::TEXT_COLOR : palette::DIM, 9.0f,
                    true, Align::Center, true, false, Align::Center);
            hit(chip, std::string(departure ? "atisgen:dep:" : "atisgen:arr:") + runway);
            chipX += 43.0f;
        }
    };
    runwayRow(generator.y + 76, L"DEP", true);
    runwayRow(generator.y + 103, L"ARR", false);

    Rect output(generator.x + 10, generator.y + 132, generator.w - 20, 104);
    ui.fill(output, palette::FIELD, 6.0f);
    ui.stroke(output, palette::BORDER, 1.0f, 6.0f);
    float lineY = output.y + 7;
    size_t lineStart = 0;
    int shownLines = 0;
    // The command line sits at the bottom of the plate; six report lines
    // keep it clear at every pane width (the old seventh line drew over it).
    while (lineStart <= atisGenerated.size() && shownLines < 6) {
        size_t lineEnd = atisGenerated.find('\n', lineStart);
        std::string line = atisGenerated.substr(lineStart, lineEnd == std::string::npos
            ? std::string::npos : lineEnd - lineStart);
        if (!line.empty() && line.back() == '\r') line.pop_back();
        ui.text(Rect(output.x + 8, lineY, output.w - 16, 13), utf8ToWide(line), palette::TEXT_COLOR,
                8.3f, false, Align::Leading, true);
        lineY += 13.0f;
        ++shownLines;
        if (lineEnd == std::string::npos) break;
        lineStart = lineEnd + 1;
    }
    ui.text(Rect(output.x + 8, output.bottom() - 15, output.w - 16, 12),
            utf8ToWide(atisCommand.empty() ? "No command generated." : fitText(atisCommand, 150)),
            palette::FAINT, 7.7f, false, Align::Leading, true);

    float y = generator.bottom() + 12;
    Rect searchBox(body.x, y, body.w - 160, 32);
    field(searchBox, atisSearch, "Search airport, letter or text", "field:atis", 2, false);
    Rect count(body.right() - 154, y + 8, 76, 18);
    ui.text(count, utf8ToWide(std::to_string(snap->atis.size()) + " AIRPORTS"), palette::FAINT, 8.5f, true,
            Align::Trailing, true);
    button(Rect(body.right() - 72, y + 3, 72, 26), "REFRESH", "atis:refresh", false, true);
    y += 44;
    const float listTop = y;
    y -= scrollAtis;
    int shown = 0;
    const std::string atisQuery = upper(trim(atisSearch));
    // Turn 25: web ATIS card parity. Measured from the real web board
    // (src/atisBoard.js + public/style-atis.css, tools/render-web-atis.mjs,
    // 1440 px viewport): card box 445.3 px wide, padding 12/14/12/16, 3 px
    // amber left border + 1 px #2b3a4a frame, radius 6; head rows 19.9 px
    // high with 6 px gap and wrap; airport 18 px; INFO chip 10 px
    // (padding 3/7); value chips: label 9 px + value 10 px bold (padding
    // 3/6, gap 4); editor 10 px right; verbatim plate padding 9/10,
    // 12 px / 18 px mono, all lines. Card heights: 207.8 px for 6 lines,
    // 225.8 px for 7 lines. C++ draws the same grid: 445.3 px tracks with
    // 12 px gap (3 columns at full width, centred).
    std::vector<const AtisReport*> atisCards;
    for (const auto& report : snap->atis) {
        if (!atisQuery.empty() && upper(report.airport).rfind(atisQuery, 0) != 0) continue;
        atisCards.push_back(&report);
    }
    const float atisCardW = std::min(445.3f, body.w);
    const int atisCols = std::max(1, (int)((body.w + 12.0f) / (atisCardW + 12.0f)));
    const float atisGridW = atisCols * atisCardW + (atisCols - 1) * 12.0f;
    const float atisGridX = body.x + std::max(0.0f, (body.w - atisGridW) * 0.5f);
    const Color atisBg(0.039f, 0.063f, 0.090f, 1.0f);
    const Color atisFrame(0.169f, 0.227f, 0.290f, 1.0f);
    const Color atisAmber(0.898f, 0.663f, 0.235f, 1.0f);
    const Color atisAmberHi(1.0f, 0.824f, 0.478f, 1.0f);
    const Color atisPlateBg(0.020f, 0.031f, 0.047f, 1.0f);
    const Color atisPlateLine(0.110f, 0.153f, 0.200f, 1.0f);
    const Color atisFaint(0.357f, 0.416f, 0.482f, 1.0f);
    const Color atisInk(0.910f, 0.933f, 0.961f, 1.0f);
    const float atisInnerW = atisCardW - 34.0f; // 3 px left + 1 px right border + 16 + 14 padding
    struct AtisCardMetrics { float headH = 0.0f; float preH = 0.0f; float h = 0.0f; };
    // Turn 26: the web mono stack resolves to Cascadia Mono in Chromium
    // (advance 0.5859 em, measured); CSS letter-spacing adds after every
    // character, so a run of n characters is n * (px * advEm + px * ls).
    // advEm is measured from the active mono face (Cascadia Mono when
    // installed, Consolas fallback) so boxes and the glyph pen share one
    // metric on every PC instead of hard-coding 0.5859.
    const float atisAdvEm = ui.textWidth(L"0000000000", 100.0f, false, true) / 1000.0f;
    auto atisTextW = [atisAdvEm](const std::string& text, float px, float lsEm) {
        const float n = (float)text.size();
        return n * (px * atisAdvEm + px * lsEm);
    };
    // Per-character draw on the web grid: the mono face advance decides
    // each pen step; the extra lsEm is added between characters.
    auto atisDraw = [&](float x, float y, const std::wstring& text, Color color, float px, int weight,
                        float lsEm, float boxH) {
        const float adv = px * atisAdvEm + px * lsEm;
        float pen = x;
        for (wchar_t ch : text) {
            ui.text(Rect(pen, y, adv + 16.0f, boxH), std::wstring(1, ch), color, px, false,
                    Align::Leading, true, false, Align::Center, nullptr, weight);
            pen += adv;
        }
    };
    auto atisLetterLabel = [](const AtisReport& r) {
        return r.letter.empty() ? std::string("INFO ?") : ("INFO " + r.letter);
    };
    auto atisEditorLabel = [](const AtisReport& r) {
        return r.editor.empty() ? std::string() : ("by " + r.editor);
    };
    auto atisChipWidths = [&](const AtisReport& report, std::vector<float>& widths) {
        const AtisFields fields = parseAtisFields(report);
        widths.clear();
        widths.push_back(atisTextW(report.airport, 18.0f, 0.04f));
        widths.push_back(atisTextW(atisLetterLabel(report), 10.0f, 0.06f) + 16.0f);
        auto add = [&](const char* label, const std::string& value) {
            if (value.empty()) return;
            widths.push_back(atisTextW(label, 9.0f, 0.08f) + 4.0f + atisTextW(value, 10.0f, 0.0f) + 14.0f);
        };
        std::string depText, arrText;
        for (size_t i = 0; i < fields.dep.size(); ++i) { if (i) depText += " "; depText += fields.dep[i]; }
        for (size_t i = 0; i < fields.arr.size(); ++i) { if (i) arrText += " "; arrText += fields.arr[i]; }
        add("DEP RWY", depText);
        add("ARR RWY", arrText);
        add("WIND", fields.wind);
        add("QNH", fields.qnh);
        add("TRANS LEVEL", fields.transitionLevel);
    };
    auto measureAtisCard = [&](const AtisReport& report) {
        AtisCardMetrics m;
        std::vector<float> widths;
        atisChipWidths(report, widths);
        int rows = 1;
        float cx = 0.0f;
        for (float w : widths) {
            if (cx > 0.0f && cx + w > atisInnerW + 0.5f) { rows++; cx = 0.0f; }
            cx += w + 6.0f;
        }
        const float edW = atisTextW(atisEditorLabel(report), 10.0f, 0.02f);
        if (cx + edW > atisInnerW + 0.5f) rows++;
        m.headH = rows * 19.9f + (rows - 1) * 6.0f;
        m.preH = 20.0f + (float)atisVerbatimLines(report).size() * 18.0f;
        m.h = 12.0f + m.headH + 8.0f + m.preH + 12.0f + 2.0f;
        return m;
    };
    float atisTotalH = 0.0f;
    for (size_t i = 0; i < atisCards.size(); i += (size_t)atisCols) {
        float rowH = 0.0f;
        for (size_t k = i; k < atisCards.size() && k < i + (size_t)atisCols; ++k) {
            rowH = std::max(rowH, measureAtisCard(*atisCards[k]).h);
        }
        atisTotalH += rowH + 12.0f;
    }
    if (!atisCards.empty()) atisTotalH -= 12.0f;
    float maxScroll = std::max(0.0f, atisTotalH - (body.bottom() - listTop));
    scrollAtis = std::clamp(scrollAtis, 0.0f, maxScroll);
    int atisCol = 0;
    float atisRowMax = 0.0f;
    for (const AtisReport* cardReport : atisCards) {
        const AtisReport& report = *cardReport;
        const AtisCardMetrics m = measureAtisCard(report);
        const float cardX = atisGridX + (float)atisCol * (atisCardW + 12.0f);
        Rect card(cardX, y, atisCardW, m.h);
        if (card.bottom() > listTop && card.y < body.bottom()) {
            const bool current = report.airport == airport;
            ui.fill(card, atisBg, 6.0f);
            ui.fill({card.x, card.y + 2.0f, 3.0f, card.h - 4.0f}, atisAmber, 1.5f);
            ui.stroke(card, current ? atisAmber.withAlpha(0.75f) : atisFrame, 1.0f, 6.0f);
            const AtisFields fields = parseAtisFields(report);
            const float innerX = card.x + 19.0f;
            const float innerR = innerX + atisInnerW;
            const float headTop = card.y + 13.0f;
            int row = 0;
            float cx = innerX;
            auto place = [&](float w) {
                if (cx > innerX + 0.5f && cx + w > innerR + 0.5f) { row++; cx = innerX; }
                Rect r(cx, headTop + row * 25.9f, w, 19.9f);
                cx += w + 6.0f;
                return r;
            };
            const float aptW = atisTextW(report.airport, 18.0f, 0.04f);
            {
                Rect r = place(aptW);
                atisDraw(r.x, r.y, utf8ToWide(report.airport), atisInk, 18.0f, 800, 0.04f, r.h);
            }
            const std::wstring letterText = utf8ToWide(atisLetterLabel(report));
            {
                const float w = atisTextW(atisLetterLabel(report), 10.0f, 0.06f) + 16.0f;
                Rect r = place(w);
                Rect chip(r.x, r.y + 0.95f, w, 18.0f);
                ui.fill(chip, atisAmber.withAlpha(0.14f), 3.0f);
                ui.stroke(chip, atisAmber, 1.0f, 3.0f);
                const float infoW = atisTextW(atisLetterLabel(report), 10.0f, 0.06f);
                atisDraw(chip.x + (chip.w - infoW) * 0.5f, chip.y, letterText, atisAmberHi, 10.0f, 800, 0.06f, chip.h);
            }
            auto drawValueChip = [&](const char* label, const std::string& value) {
                if (value.empty()) return;
                const std::wstring labelText = utf8ToWide(label);
                const std::wstring valueText = utf8ToWide(value);
                const float lw = atisTextW(label, 9.0f, 0.08f);
                const float vw = atisTextW(value, 10.0f, 0.0f);
                Rect r = place(lw + 4.0f + vw + 14.0f);
                ui.fill(r, atisPlateBg, 3.0f);
                ui.stroke(r, atisPlateLine, 1.0f, 3.0f);
                atisDraw(r.x + 7.0f, r.y, labelText, atisFaint, 9.0f, 400, 0.08f, r.h);
                atisDraw(r.x + 7.0f + lw + 4.0f, r.y, valueText, atisInk, 10.0f, 700, 0.0f, r.h);
            };
            std::string depText, arrText;
            for (size_t i = 0; i < fields.dep.size(); ++i) { if (i) depText += " "; depText += fields.dep[i]; }
            for (size_t i = 0; i < fields.arr.size(); ++i) { if (i) arrText += " "; arrText += fields.arr[i]; }
            drawValueChip("DEP RWY", depText);
            drawValueChip("ARR RWY", arrText);
            drawValueChip("WIND", fields.wind);
            drawValueChip("QNH", fields.qnh);
            drawValueChip("TRANS LEVEL", fields.transitionLevel);
            const std::wstring editorText = utf8ToWide(atisEditorLabel(report));
            const float editorW = atisTextW(atisEditorLabel(report), 10.0f, 0.02f);
            if (cx + editorW > innerR + 0.5f) { row++; cx = innerX; }
            if (!editorText.empty()) {
                // Right-aligned at innerR (web editor box ends exactly at
                // the card inner right edge), 10 px / 600 / 0.02em.
                const float ew = std::min(editorW, atisInnerW);
                atisDraw(innerR - ew, headTop + row * 25.9f,
                         ui.ellipsis(editorText, ew, 10.0f, false, true),
                         atisFaint, 10.0f, 600, 0.02f, 19.9f);
            }
            Rect plate(innerX, headTop + m.headH + 8.0f, atisInnerW, m.preH);
            ui.fill(plate, atisPlateBg, 3.0f);
            ui.stroke(plate, atisPlateLine, 1.0f, 3.0f);
            const auto verbatim = atisVerbatimLines(report);
            for (size_t i = 0; i < verbatim.size(); ++i) {
                atisDraw(plate.x + 11.0f, plate.y + 9.0f + (float)i * 18.0f,
                         ui.ellipsis(utf8ToWide(verbatim[i]), atisInnerW - 22.0f, 12.0f, false, true),
                         atisInk, 12.0f, 400, 0.0f, 18.0f);
            }
            hit(card, "airport:" + report.airport);
        }
        ++shown;
        atisRowMax = std::max(atisRowMax, m.h);
        ++atisCol;
        if (atisCol >= atisCols) {
            atisCol = 0;
            y += atisRowMax + 12.0f;
            atisRowMax = 0.0f;
        }
    }
    if (snap->atis.empty() || shown == 0) {
        const bool filtered = !snap->atis.empty();
        const bool atisFailed = !filtered && !snap->atisError.empty();
        const std::wstring emptyText = filtered
            ? utf8ToWide("No published ATIS for an airport code starting with " + atisQuery + ".")
            : atisFailed ? ui.ellipsis(utf8ToWide("ATIS unavailable · " + snap->atisError), body.w - 32.0f, 10.5f)
                         : L"No ATIS published at the moment.";
        ui.text(Rect(body.x, listTop + 26, body.w, 24), emptyText,
                atisFailed ? palette::WARNING : palette::DIM, 10.5f, false, Align::Center, false);
        button(Rect(body.cx() - 60, listTop + 54, 120, 26), filtered ? "CLEAR" : "REFRESH",
               filtered ? "atis:clear" : "atis:refresh", false, true);
    }
}

void App::drawFlightBoardPage(const std::shared_ptr<Snapshot>& snap, Rect body) {
    auto panel = [&](Rect r, float radius = 10.0f) {
        ui.fill(r, palette::PANEL, radius);
        ui.stroke(r, palette::BORDER, 1.0f, radius);
    };
    Rect airportChip(body.x, body.y, 92, 30);
    panel(airportChip, 6.0f);
    ui.text(airportChip, utf8ToWide(airport), palette::TEXT_COLOR, 11.0f, true, Align::Center, true, false, Align::Center);
    hit(airportChip, "airport:next");
    Rect dep(body.x + 98, body.y, 62, 30);
    Rect arr(body.x + 164, body.y, 62, 30);
    button(dep, "DEP", "board:dep", boardType == "dep", true);
    button(arr, "ARR", "board:arr", boardType == "arr", true);
    button(Rect(body.right() - 148, body.y, 70, 30), "AUTO SQK", "board:autosquawk", false, true,
           !autoSquawkAllowed(*snap));
    Rect refresh(body.right() - 74, body.y, 74, 30);
    button(refresh, "REFRESH", "board:refresh", false, true);
    std::string request = airport + ":" + boardType;
    const DWORD boardNow = GetTickCount();
    if (lastBoardRequest != request || boardRequestedAt == 0 || boardNow - boardRequestedAt >= 10000) {
        lastBoardRequest = request;
        boardRequestedAt = boardNow;
        postCommand("board:" + request);
    }
    const bool departureBoard = boardType == "dep";
    // The website's boards keep these columns in pixels and let the panel
    // scroll sideways; they never squeeze the table. Use the same widths,
    // not a fraction of the native pane (which crushed TYPE and FL).
    const float unit = 1.0f;
    float y = body.y + 42 - scrollBoard;
    const float headerH = 20.0f;
    const float rowH = compactRows ? 28.0f : 34.0f;
    const float csW = departureBoard ? 140.0f : 120.0f;
    const float typeW = 96.0f;
    const float viaW = departureBoard ? 50.0f : 54.0f;
    const float rulesW = 44.0f;
    const float rwyW = departureBoard ? 58.0f : 46.0f;
    const float sidW = 58.0f;
    const float flW = departureBoard ? 66.0f : 76.0f;
    const float sqkW = departureBoard ? 54.0f : 46.0f;
    const float cW = 30.0f;
    const float standW = 60.0f;
    const float tableW = 8.0f + csW + typeW + viaW + rwyW + flW + sqkW +
                         (departureBoard ? rulesW + sidW + cW : standW) +
                         (departureBoard ? 100.0f : 84.0f);
    const float maxScrollX = std::max(0.0f, tableW - body.w);
    scrollBoardX = std::clamp(scrollBoardX, 0.0f, maxScrollX);
    const float tableLeft = body.x + 4.0f - scrollBoardX;
    auto levelFeet = [](std::string value) -> int {
        std::string text;
        for (unsigned char c : value) {
            if (std::isalnum(c)) text.push_back((char)std::toupper(c));
        }
        if (text.empty()) return -1;
        const bool flightLevel = text.rfind("FL", 0) == 0;
        const std::string digits = flightLevel ? text.substr(2) : text;
        if (digits.empty()) return -1;
        for (unsigned char c : digits) if (!std::isdigit(c)) return -1;
        try {
            const int number = std::stoi(digits);
            if (flightLevel) return digits.size() <= 3 ? number * 100 : -1;
            if (digits.size() <= 3) return number * 100;
            if (digits.size() <= 5) return number;
        } catch (...) {}
        return -1;
    };
    auto liveAircraft = [&](const std::string& callsign) -> const Aircraft* {
        const std::string wantedKey = atc::boardKey(callsign);
        for (const auto& ac : snap->aircraft) {
            if (ac.callsign == callsign || ac.key == callsign ||
                (!wantedKey.empty() && atc::boardKey(ac.callsign) == wantedKey)) return &ac;
        }
        return nullptr;
    };
    auto column = [&](float x, float width, const wchar_t* label) {
        ui.text(Rect(x, y, width, headerH), label, palette::FAINT, 7.4f * unit, true,
                Align::Leading, true, false, Align::Center);
    };
    ui.fill(Rect(body.x, y - 2, body.w, headerH + 3), palette::DEEP.withAlpha(0.62f), 4.0f);
    column(tableLeft, csW, L"CALLSIGN");
    column(tableLeft + csW, typeW, L"TYPE");
    column(tableLeft + csW + typeW, viaW, departureBoard ? L"ARR" : L"FROM");
    if (departureBoard) column(tableLeft + csW + typeW + viaW, rulesW, L"RULES");
    const float afterVia = tableLeft + csW + typeW + viaW + (departureBoard ? rulesW : 0.0f);
    column(afterVia, rwyW, L"RWY");
    if (departureBoard) {
        column(afterVia + rwyW, sidW, L"SID");
        column(afterVia + rwyW + sidW, flW, L"FL");
        column(afterVia + rwyW + sidW + flW, sqkW, L"SQK");
        column(afterVia + rwyW + sidW + flW + sqkW, cW, L"C");
    } else {
        column(tableLeft + csW + typeW + viaW + rwyW, flW, L"FL");
        column(tableLeft + csW + typeW + viaW + rwyW + flW, sqkW, L"SQK");
        column(tableLeft + csW + typeW + viaW + rwyW + flW + sqkW, standW, L"STAND");
    }
    y += headerH + 5.0f;
    const float listTop = y;
    auto textCell = [&](float x, float width, const std::string& value, Color color,
                        bool strong = false, float size = 9.2f) {
        Rect cell(x, y + (compactRows ? 4.0f : 5.0f),
                  std::max(18.0f, width - 3.0f), compactRows ? 18.0f : 22.0f);
        ui.fill(cell, palette::PANEL.withAlpha(0.30f), 2.0f);
        ui.stroke(cell, palette::BORDER.withAlpha(0.45f), 0.8f, 2.0f);
        // The table cell is a fixed column, so a long value uses CSS's
        // text-overflow: ellipsis instead of being cut mid-glyph.
        const std::wstring shown = ui.ellipsis(utf8ToWide(value.empty() ? "-" : value),
                                                cell.w - 7.0f, size, strong, true);
        ui.text(cell.inset(4.0f, 0.0f, 3.0f, 0.0f), shown,
                value.empty() ? palette::FAINT : color, size, strong, Align::Leading, true,
                false, Align::Center);
    };
    for (const auto& row : snap->board) {
        Rect line(body.x, y, body.w, rowH);
        if (line.bottom() > listTop && line.y < body.bottom()) {
            if (hovered(line)) ui.fill(line, palette::ACCENT.withAlpha(0.06f), 0.0f);
            const Aircraft* live = liveAircraft(row.callsign);
            // Canonical key: the live aircraft's feed id (where the FPL window
            // and the web/C++ staff write), falling back to the row callsign
            // for filed-only rows with no live aircraft.
            const std::string rowKey = (live && !live->key.empty()) ? atc::boardKey(live->key) : atc::boardKey(row.callsign);
            auto record = snap->flightBoard.find(rowKey);
            const bool hasRecord = record != snap->flightBoard.end();
            const std::string rwy = hasRecord ? record->second.rwy : std::string();
            const std::string sid = hasRecord ? record->second.sid : std::string();
            const std::string stand = hasRecord ? record->second.stand : std::string();
            std::string squawk = hasRecord ? record->second.squawk : std::string();
            const std::string rmk = hasRecord ? record->second.rmk : std::string();
            std::string level = hasRecord && !record->second.fl.empty()
                ? record->second.fl : row.level;
            // Turn 27: a saved Flight Plan window edit is what the
            // DEP/ARR list shows for FL and squawk (window -> list).
            // Turn 29: DEP/ARR follow the saved window edit too, so both
            // directions cover DEP/ARR/FL/squawk.
            std::string shownDep = row.dep;
            std::string shownArr = row.arr;
            std::string shownCallsign = (hasRecord && !record->second.callsign.empty())
                ? record->second.callsign : row.callsign;
            std::string shownRules = row.rules;
            if (hasRecord) {
                if (!record->second.dep.empty()) shownDep = record->second.dep;
                if (!record->second.arr.empty()) shownArr = record->second.arr;
                if (record->second.type == "IFR" || record->second.type == "VFR" || record->second.type == "SVFR") {
                    shownRules = record->second.type;
                }
            }
            auto fpOv = fpEdits.find(rowKey);
            if (fpOv != fpEdits.end() && fpOv->second.saved) {
                if (!fpOv->second.level.empty()) level = fpOv->second.level;
                squawk = fpOv->second.squawk;
                if (!fpOv->second.dep.empty()) shownDep = fpOv->second.dep;
                if (!fpOv->second.arr.empty()) shownArr = fpOv->second.arr;
                if (!fpOv->second.callsign.empty()) shownCallsign = fpOv->second.callsign;
                if (fpOv->second.type == "IFR" || fpOv->second.type == "VFR") shownRules = fpOv->second.type;
            }
            const bool cleared = hasRecord && record->second.cleared == "1";
            if (squawk.empty() && live && !live->squawk.empty()) squawk = live->squawk;
            const int clearedFt = levelFeet(level);
            const bool onLevel = live && !live->ground && clearedFt >= 0 &&
                std::abs(live->altitude - clearedFt) <= 200;
            float x = tableLeft;
            ui.text(Rect(x, y + 4, csW - 5, 15),
                    ui.ellipsis(utf8ToWide(shownCallsign), csW - 5.0f, 9.6f * unit, true, true),
                    palette::TEXT_COLOR, 9.6f * unit, true, Align::Leading, true);
            if (!compactRows) {
                ui.text(Rect(x, y + 19, csW - 5, 12),
                        ui.ellipsis(utf8ToWide((hasRecord ? record->second.by : std::string()).empty() ? "" : "by " + record->second.by),
                                    csW - 5.0f, 6.9f, false, true),
                        palette::FAINT, 6.9f, false, Align::Leading, true);
            }
            x += csW;
            textCell(x, typeW, row.aircraft.empty() && live ? live->type : row.aircraft,
                     palette::DIM, true, 8.5f * unit);
            x += typeW;
            textCell(x, viaW, departureBoard ? shownArr : shownDep, palette::CYAN, true, 8.4f * unit);
            x += viaW;
            if (departureBoard) {
                textCell(x, rulesW, shownRules, palette::DIM, false, 8.0f * unit);
                x += rulesW;
            }
            textCell(x, rwyW, rwy, palette::TEXT_COLOR, true, 8.5f * unit);
            x += rwyW;
            if (departureBoard) {
                textCell(x, sidW, sid, palette::TEXT_COLOR, false, 8.2f * unit);
                x += sidW;
                Rect flCell(x, y + (compactRows ? 4.0f : 5.0f), std::max(18.0f, flW - 3.0f), compactRows ? 18.0f : 22.0f);
                ui.fill(flCell, onLevel ? palette::SUCCESS.withAlpha(0.16f) : palette::FIELD.withAlpha(0.55f), 4.0f);
                ui.stroke(flCell, onLevel ? palette::SUCCESS : palette::BORDER.withAlpha(0.55f),
                          onLevel ? 1.2f : 0.8f, 4.0f);
                ui.text(flCell, utf8ToWide(level.empty() ? "-" : level),
                        onLevel ? palette::SUCCESS : (level.empty() ? palette::FAINT : palette::TEXT_COLOR),
                        8.5f * unit, true, Align::Center, true, false, Align::Center);
                x += flW;
                textCell(x, sqkW, squawk, palette::WARNING, true, 8.5f * unit);
                x += sqkW;
                Rect tick(x, y + (compactRows ? 4.0f : 7.0f), std::max(16.0f, cW - 4.0f), compactRows ? 16.0f : 20.0f);
                ui.fill(tick, cleared ? palette::SUCCESS.withAlpha(0.18f) : palette::FIELD.withAlpha(0.55f), 4.0f);
                ui.stroke(tick, cleared ? palette::SUCCESS : palette::BORDER.withAlpha(0.55f), 1.0f, 4.0f);
                ui.text(tick, cleared ? L"✓" : L"", cleared ? palette::SUCCESS : palette::FAINT,
                        10.0f, true, Align::Center, true, false, Align::Center);
                x += cW;
            } else {
                Rect flCell(x, y + (compactRows ? 4.0f : 5.0f), std::max(18.0f, flW - 3.0f), compactRows ? 18.0f : 22.0f);
                ui.fill(flCell, onLevel ? palette::SUCCESS.withAlpha(0.16f) : palette::FIELD.withAlpha(0.55f), 4.0f);
                ui.stroke(flCell, onLevel ? palette::SUCCESS : palette::BORDER.withAlpha(0.55f),
                          onLevel ? 1.2f : 0.8f, 4.0f);
                ui.text(flCell, utf8ToWide(level.empty() ? "-" : level),
                        onLevel ? palette::SUCCESS : (level.empty() ? palette::FAINT : palette::TEXT_COLOR),
                        8.5f * unit, true, Align::Center, true, false, Align::Center);
                x += flW;
                textCell(x, sqkW, squawk, palette::WARNING, true, 8.5f * unit);
                x += sqkW;
                textCell(x, standW, stand, palette::TEXT_COLOR, false, 8.2f * unit);
                x += standW;
            }
            const float rmkW = std::max(22.0f, line.right() - x - 4.0f);
            textCell(x, rmkW, rmk, palette::DIM, false, 8.0f * unit);
            ui.line(line.x, line.bottom(), line.right(), line.bottom(), palette::BORDER, 0.7f);
            hit(line, "board:row:" + row.callsign);
        }
        y += rowH;
    }
    float maxScroll = std::max(0.0f, (y - listTop) - (body.bottom() - listTop));
    scrollBoard = std::clamp(scrollBoard, 0.0f, maxScroll);
    if (snap->board.empty()) {
        ui.text(Rect(body.x, listTop + 26, body.w, 24), L"No filed flights for this airport yet.",
                palette::DIM, 10.5f, false, Align::Center, false);
        button(Rect(body.cx() - 60, listTop + 54, 120, 26), "REFRESH",
               "board:refresh", false, true);
    }
    const bool shared = snap->flightBoardShared;
    ui.text(Rect(body.x, body.bottom() - 18, body.w, 12),
            utf8ToWide(shared ? "SHARED · click a row to edit the strip in the aircraft panel"
                              : "LOCAL ONLY · the shared board is unreachable; click a row to inspect"),
            shared ? palette::FAINT : palette::WARNING, 7.6f, false, Align::Leading, true);
}

void App::drawApproachesPage(const std::shared_ptr<Snapshot>& snap, Rect body) {
    auto panel = [&](Rect r, float radius = 10.0f) {
        ui.fill(r, palette::PANEL, radius);
        ui.stroke(r, palette::BORDER, 1.0f, radius);
    };
    auto runways = runwaysForAirport(airport);
    if (approachRunway.empty() || std::find(runways.begin(), runways.end(), approachRunway) == runways.end()) {
        approachRunway = runways.empty() ? "27" : runways.front();
    }
    Rect diagram(body.x, body.y, body.w, std::min(260.0f, body.h * 0.5f));
    panel(diagram, 10.0f);
    float cx = diagram.cx();
    float cy = diagram.cy() + 24;
    for (int i = 1; i <= 4; ++i) ui.circle(cx, cy, 26.0f * i, palette::RING, false, 1.0f);
    int heading = runwayHeading(airport, approachRunway);
    float rad = (float)heading * 3.14159265f / 180.0f;
    float dx = std::sin(rad), dy = -std::cos(rad);
    float length = std::min(diagram.w, diagram.h) * 0.33f;
    float colorwidth = 5.0f;
    ui.line(cx - dx * length, cy - dy * length, cx + dx * length, cy + dy * length,
            Color(0.82f, 0.85f, 0.92f, 0.9f), colorwidth);
    ui.line(cx - dx * length * 0.9f, cy - dy * length * 0.9f, cx + dx * length * 0.9f, cy + dy * length * 0.9f,
            Color(0.12f, 0.13f, 0.18f, 1.0f), colorwidth - 2.0f);
    float extend = length * 2.3f;
    float px = std::cos(rad), py = std::sin(rad);
    ui.line(cx + dx * length, cy + dy * length, cx + dx * extend, cy + dy * extend,
            palette::CYAN.withAlpha(0.85f), 1.6f);
    ui.line(cx + dx * length + px * 24, cy + dy * length + py * 24,
            cx + dx * extend + px * 14, cy + dy * extend + py * 14,
            palette::CYAN.withAlpha(0.35f), 1.0f);
    ui.line(cx + dx * length - px * 24, cy + dy * length - py * 24,
            cx + dx * extend - px * 14, cy + dy * extend - py * 14,
            palette::CYAN.withAlpha(0.35f), 1.0f);
    ui.text(Rect(cx - 80, cy + dy * length + 12, 160, 18), utf8ToWide(airport + "  RWY " + approachRunway),
            palette::TEXT_COLOR, 11.0f, true, Align::Center, true);
    ui.text(Rect(cx - 80, cy + dy * length + 30, 160, 16), L"EXTENDED CENTRELINE  ·  3.0° ADVISORY",
            palette::FAINT, 8.0f, false, Align::Center, true);

    float y = diagram.bottom() + 16;
    float colW = (body.w - 12) / 2;
    for (size_t i = 0; i < runways.size(); ++i) {
        Rect chip(body.x + (i % 2) * (colW + 12), y + (i / 2) * 38, colW, 32);
        bool active = std::find(approachRunways.begin(), approachRunways.end(), runways[i]) != approachRunways.end();
        if (approachRunways.empty()) active = runways[i] == approachRunway;
        ui.fill(chip, active ? palette::ACCENT.withAlpha(0.22f) : palette::PANEL, 6.0f);
        ui.stroke(chip, active ? palette::ACCENT : palette::BORDER, 1.0f, 6.0f);
        ui.text(Rect(chip.x + 10, chip.y, 50, chip.h), utf8ToWide("RWY " + runways[i]),
                active ? palette::TEXT_COLOR : palette::DIM, 10.0f, true, Align::Leading, true, false, Align::Center);
        ui.text(Rect(chip.right() - 80, chip.y, 70, chip.h),
                utf8ToWide(std::to_string(runwayHeading(airport, runways[i])) + "°"),
                palette::FAINT, 9.0f, false, Align::Trailing, true, false, Align::Center);
        hit(chip, "approach:" + runways[i]);
    }
    Rect charts(body.x, body.bottom() - 34, 148, 30);
    button(charts, "OPEN CHARTS", "charts:open", false, true);
    Rect web(body.x + 158, body.bottom() - 34, 170, 30);
    button(web, "APPROACHES ON WEB", "open:web-approaches", false, true);
}

} // namespace atc
