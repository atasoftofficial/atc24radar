#include "pages_internal.h"

namespace atc {
using namespace pages_detail;

void App::drawRadarToolsPage(const std::shared_ptr<Snapshot>& snap, Rect body) {
    // Radar Tools is API-backed so the website and the desktop show the
    // same sequence, unplanned list, weather runway and statistics. The
    // page only requests; the worker owns the network call.
    const bool stale = snap->radarToolsAirport != airport || snap->radarToolsAt <= 0 ||
                       ageSeconds((long long)time(nullptr), snap->radarToolsAt) > 30;
    if ((snap->radarToolsAirport != airport || stale) &&
        GetTickCount() - radarToolsRequestAt > 12000) {
        radarToolsRequestAt = GetTickCount();
        postCommand("radartools:" + airport);
    }

    bool hasSelected = !selected.empty();
    for (const auto& ac : snap->aircraft) {
        if (!selected.empty() && (ac.key == selected || ac.callsign == selected)) {
            hasSelected = true;
            break;
        }
    }

    const float headerH = 32.0f;
    Rect header(body.x, body.y, body.w, headerH);
    if (header.w > 430) {
        ui.text(Rect(header.x, header.y, header.w - 310, 18),
                utf8ToWide("LIVE TOOLS  ·  " + airport + "  ·  " +
                           (snap->radarToolsAt > 0 ? wideToUtf8(ageLabel(snap->radarToolsAt)) : std::string("waiting"))),
                palette::CYAN, 8.7f, true, Align::Leading, true, false, Align::Center);
    }
    button(Rect(header.right() - 76, header.y - 2, 76, 26), "REFRESH", "radartools:refresh", false, true);
    button(Rect(header.right() - 184, header.y - 2, 104, 26),
           ghostTracks ? "GHOST 30s" : "GHOST OFF", "radartools:ghost", ghostTracks, true);
    button(Rect(header.right() - 306, header.y - 2, 118, 26), "WATCH SELECTED",
           "radartools:watch:add", false, true, !hasSelected);

    Rect content(body.x, body.y + headerH + 4, body.w, body.h - headerH - 4);
    if (content.h < 40) { ui.clipPop(); return; }
    ui.clip(content);
    float used = 0.0f;
    float y = content.y - scrollRadarTools;
    auto panel = [&](Rect r, float radius = 9.0f) {
        ui.fill(r, palette::PANEL, radius);
        ui.stroke(r, palette::BORDER, 1.0f, radius);
    };
    auto etaText = [](int seconds) {
        if (seconds < 0) return std::string("ETA --");
        char buffer[24];
        snprintf(buffer, sizeof(buffer), "%d:%02d", seconds / 60, seconds % 60);
        return std::string("ETA ") + buffer;
    };
    auto nmText = [](double value) {
        char buffer[24];
        snprintf(buffer, sizeof(buffer), "%.1f NM", value);
        return std::string(buffer);
    };

    const RadarTools& tools = snap->radarTools;
    const bool current = snap->radarToolsAirport == airport;
    static const std::vector<LandingCandidate> emptyLanding;
    static const std::vector<UnplannedAircraft> emptyUnplanned;
    const auto& landing = current ? tools.landing : emptyLanding;
    const auto& unplanned = current ? tools.unplanned : emptyUnplanned;
    const RadarWeather& weather = tools.weather;
    const GoAroundStats emptyGo;
    const GoAroundStats& goStats = current ? tools.goArounds : emptyGo;

    // LANDING SEQUENCE ------------------------------------------------
    {
        const bool tight = content.w < 520.0f;
        const int rows = std::min<int>(5, (int)landing.size());
        const float h = 48.0f + std::max(1, rows) * 21.0f;
        Rect card(content.x, y, content.w, h);
        panel(card);
        ui.text(Rect(card.x + 14, card.y + 10, 240, 18),
                utf8ToWide(tight && current && !tools.first.empty() ? "FIRST  " + tools.first
                                                                    : std::string("LANDING SEQUENCE")),
                palette::ACCENT, 9.0f, true, Align::Leading, true);
        if (!tight) {
            ui.text(Rect(card.right() - 250, card.y + 10, 236, 18),
                    utf8ToWide(current && !tools.first.empty() ? "FIRST  " + tools.first
                                                               : std::string("NO ARRIVALS")),
                    tools.first.empty() ? palette::FAINT : palette::SUCCESS, 8.6f, true,
                    Align::Trailing, true);
        }
        if (rows == 0) {
            ui.text(Rect(card.x + 14, card.y + 30, card.w - 28, 30),
                    current ? L"No aircraft within 60 NM of this field. The sequence stays empty."
                            : L"Waiting for the Radar Tools frame...",
                    palette::DIM, 9.0f, false, Align::Leading, false, true);
        } else {
            ui.text(Rect(card.x + 44, card.y + 29, 110, 12), L"CALLSIGN", palette::FAINT, 7.2f, true, Align::Leading, true);
            if (!tight) ui.text(Rect(card.x + 190, card.y + 29, 54, 12), L"TYPE", palette::FAINT, 7.2f, true, Align::Leading, true);
            ui.text(Rect(card.x + (tight ? 146 : 258), card.y + 29, 54, 12), L"RWY", palette::FAINT, 7.2f, true, Align::Leading, true);
            ui.text(Rect(card.right() - 152, card.y + 29, 64, 12), L"DIST", palette::FAINT, 7.2f, true, Align::Trailing, true);
            ui.text(Rect(card.right() - 76, card.y + 29, 62, 12), L"ETA", palette::FAINT, 7.2f, true, Align::Trailing, true);
            for (int i = 0; i < rows; ++i) {
                const auto& row = landing[(size_t)i];
                const float ry = card.y + 46.0f + i * 21.0f;
                if (i > 0) ui.line(card.x + 14, ry - 3, card.right() - 14, ry - 3, palette::BORDER.withAlpha(0.55f), 1.0f);
                ui.text(Rect(card.x + 14, ry, 24, 16), utf8ToWide(std::to_string(row.order > 0 ? row.order : i + 1)),
                        palette::ACCENT, 9.6f, true, Align::Leading, true);
                ui.text(Rect(card.x + 44, ry, tight ? 96 : 140, 16), utf8ToWide(row.callsign), palette::TEXT_COLOR,
                        9.6f, true, Align::Leading, true);
                if (!tight) ui.text(Rect(card.x + 190, ry, 60, 16), utf8ToWide(row.type.empty() ? "----" : row.type),
                                    palette::DIM, 8.7f, false, Align::Leading, true);
                ui.text(Rect(card.x + (tight ? 146 : 258), ry, 46, 16), utf8ToWide(row.runway.empty() ? "--" : row.runway),
                        palette::CYAN, 8.7f, true, Align::Leading, true);
                ui.text(Rect(card.right() - 152, ry, 64, 16), utf8ToWide(nmText(row.distanceNm)),
                        palette::DIM, 8.7f, false, Align::Trailing, true);
                ui.text(Rect(card.right() - 76, ry, 62, 16), utf8ToWide(etaText(row.etaSec)),
                        palette::TEXT_COLOR, 8.7f, true, Align::Trailing, true);
            }
        }
        y += h + 9.0f;
        used += h + 9.0f;
    }

    // WEATHER / RUNWAY ------------------------------------------------
    {
        const float h = 138.0f;
        Rect card(content.x, y, content.w, h);
        panel(card);
        ui.text(Rect(card.x + 14, card.y + 10, 220, 18), L"WEATHER / RUNWAY", palette::ACCENT,
                9.0f, true, Align::Leading, true);
        if (!current) {
            ui.text(Rect(card.x + 14, card.y + 34, card.w - 28, 60),
                    L"The weather layer is waiting for the Radar Tools endpoint.", palette::DIM,
                    9.0f, false, Align::Leading, false, true);
        } else if (!weather.available) {
            ui.text(Rect(card.x + 14, card.y + 32, card.w - 28, 18), L"Weather unavailable",
                    palette::TEXT_COLOR, 11.0f, true, Align::Leading, false);
            ui.text(Rect(card.x + 14, card.y + 54, card.w - 28, 50),
                    utf8ToWide("No METAR/TAF or ATIS wind for " + airport +
                               ". The runway layer stays silent instead of guessing."),
                    palette::DIM, 9.0f, false, Align::Leading, false, true);
        } else {
            std::string wind = std::string("WIND ") + (weather.windDirection < 10 ? "00" : "") +
                               std::to_string(weather.windDirection) + "/" +
                               std::to_string(weather.windSpeedKt) + " KT";
            if (weather.windGustKt > 0) wind += " G" + std::to_string(weather.windGustKt);
            ui.text(Rect(card.x + 14, card.y + 30, card.w - 200, 18), utf8ToWide(wind),
                    palette::TEXT_COLOR, 9.3f, true, Align::Leading, true);
            ui.text(Rect(card.right() - 174, card.y + 26, 160, 28),
                    utf8ToWide(weather.runway.empty() ? "NO RWY" : "RWY " + weather.runway),
                    weather.runway.empty() ? palette::FAINT : palette::SUCCESS, 18.0f, true,
                    Align::Trailing, true);
            ui.text(Rect(card.x + 14, card.y + 50, card.w - 28, 30), utf8ToWide(weather.reason),
                    palette::DIM, 8.5f, false, Align::Leading, false, true);
            ui.text(Rect(card.x + 14, card.y + 80, 54, 14), utf8ToWide(weather.source.empty() ? "METAR" : weather.source),
                    palette::FAINT, 7.2f, true, Align::Leading, true);
            ui.text(Rect(card.x + 70, card.y + 80, card.w - 84, 14),
                    utf8ToWide(weather.metar.empty() ? "METAR not returned" : weather.metar),
                    palette::DIM, 7.8f, false, Align::Leading, true);
            ui.text(Rect(card.x + 14, card.y + 98, 54, 14), L"TAF", palette::FAINT, 7.2f, true,
                    Align::Leading, true);
            ui.text(Rect(card.x + 70, card.y + 98, card.w - 84, 14),
                    utf8ToWide(weather.taf.empty() ? "TAF not returned" : weather.taf),
                    palette::DIM, 7.8f, false, Align::Leading, true);
            if (GetTickCount() < runwayChangeUntil && !runwayChangeBanner.empty()) {
                ui.text(Rect(card.x + 14, card.y + 116, card.w - 28, 14),
                        utf8ToWide(runwayChangeBanner), palette::WARNING, 7.8f, true,
                        Align::Leading, true);
            } else {
                ui.text(Rect(card.x + 14, card.y + 116, card.w - 28, 14),
                        L"Change logic: the panel and voice announce only when the recommended runway moves.",
                        palette::FAINT, 7.4f, false, Align::Leading, true);
            }
        }
        y += h + 9.0f;
        used += h + 9.0f;
    }

    // UNPLANNED TRAFFIC -----------------------------------------------
    {
        const bool tight = content.w < 520.0f;
        const int rows = std::min<int>(6, (int)unplanned.size());
        const float h = 46.0f + std::max(1, rows) * 19.0f;
        Rect card(content.x, y, content.w, h);
        panel(card);
        ui.text(Rect(card.x + 14, card.y + 10, 230, 18), L"UNPLANNED TRAFFIC", palette::ACCENT,
                9.0f, true, Align::Leading, true);
        ui.text(Rect(card.right() - 120, card.y + 10, 106, 18),
                utf8ToWide(std::to_string((int)unplanned.size()) + " WITHIN 60 NM"),
                unplanned.empty() ? palette::FAINT : palette::WARNING, 8.2f, true,
                Align::Trailing, true);
        if (rows == 0) {
            ui.text(Rect(card.x + 14, card.y + 30, card.w - 28, 22),
                    current ? L"Every aircraft in range has a flight plan." : L"Waiting for the Radar Tools frame...",
                    palette::DIM, 9.0f, false, Align::Leading, true);
        } else {
            for (int i = 0; i < rows; ++i) {
                const auto& row = unplanned[(size_t)i];
                const float ry = card.y + 31.0f + i * 19.0f;
                ui.text(Rect(card.x + 14, ry, tight ? 118 : 150, 16), utf8ToWide(row.callsign), palette::TEXT_COLOR,
                        9.2f, true, Align::Leading, true);
                ui.text(Rect(card.x + (tight ? 140 : 166), ry, 52, 16), utf8ToWide(row.type.empty() ? "----" : row.type),
                        palette::DIM, 8.2f, false, Align::Leading, true);
                ui.text(Rect(card.x + (tight ? 200 : 238), ry, 80, 16), utf8ToWide(nmText(row.distanceNm)),
                        palette::DIM, 8.2f, false, Align::Leading, true);
                ui.text(Rect(card.x + (tight ? 284 : 310), ry, 70, 16), utf8ToWide(std::to_string(row.altitudeFt) + " ft"),
                        palette::DIM, 8.2f, false, Align::Leading, true);
                if (!tight) {
                    ui.text(Rect(card.right() - 124, ry, 110, 16),
                            utf8ToWide(std::to_string(row.speedKt) + " kt  /  " + std::to_string(row.heading) + "\u00b0"),
                            palette::FAINT, 8.0f, false, Align::Trailing, true);
                }
            }
        }
        y += h + 9.0f;
        used += h + 9.0f;
    }

    // GO-AROUND STATISTICS -------------------------------------------
    {
        const int topRows = std::min<int>(5, (int)goStats.top.size());
        const float h = 96.0f + std::max(1, topRows) * 18.0f;
        Rect card(content.x, y, content.w, h);
        panel(card);
        ui.text(Rect(card.x + 14, card.y + 10, 230, 18), L"GO-AROUNDS TODAY", palette::ACCENT,
                9.0f, true, Align::Leading, true);
        ui.text(Rect(card.right() - 130, card.y + 8, 116, 28),
                utf8ToWide(std::to_string(goStats.total)),
                palette::WARNING, 19.0f, true, Align::Trailing, true);
        auto joined = [](const std::vector<GoAroundStatRow>& rows) {
            std::string out;
            for (const auto& row : rows) {
                if (!out.empty()) out += "   ";
                out += row.label + " " + std::to_string(row.count);
            }
            return out.empty() ? std::string("No events yet") : out;
        };
        ui.text(Rect(card.x + 14, card.y + 34, card.w - 28, 14),
                utf8ToWide("BY RUNWAY  " + joined(goStats.byRunway)), palette::DIM,
                8.0f, false, Align::Leading, true);
        ui.text(Rect(card.x + 14, card.y + 50, card.w - 28, 14),
                utf8ToWide("BY TYPE    " + joined(goStats.byType)), palette::DIM,
                8.0f, false, Align::Leading, true);
        ui.text(Rect(card.x + 14, card.y + 66, 140, 14), L"TOP AIRCRAFT", palette::FAINT, 7.4f,
                true, Align::Leading, true);
        if (topRows == 0) {
            ui.text(Rect(card.x + 14, card.y + 82, card.w - 28, 16), L"No go-arounds recorded today.",
                    palette::DIM, 8.4f, false, Align::Leading, true);
        } else {
            for (int i = 0; i < topRows; ++i) {
                const auto& row = goStats.top[(size_t)i];
                const float ry = card.y + 80.0f + i * 18.0f;
                ui.text(Rect(card.x + 14, ry, 26, 15), utf8ToWide(std::to_string(i + 1)), palette::FAINT,
                        8.0f, true, Align::Leading, true);
                ui.text(Rect(card.x + 38, ry, 150, 15), utf8ToWide(row.label), palette::TEXT_COLOR,
                        8.6f, true, Align::Leading, true);
                ui.text(Rect(card.right() - 70, ry, 56, 15),
                        utf8ToWide("x" + std::to_string(row.count)), palette::WARNING, 8.4f,
                        true, Align::Trailing, true);
            }
        }
        button(Rect(card.x + 14, card.bottom() - 30, 128, 24), "REPLAY ARCHIVE",
               "radartools:replay", false, true);
        ui.text(Rect(card.x + 152, card.bottom() - 26, card.w - 170, 16),
                utf8ToWide(current && tools.replay.available
                               ? std::to_string(tools.replay.frames) + " frames in the last 2 h"
                               : std::string("Replay archive unavailable")),
                palette::FAINT, 7.8f, false, Align::Leading, true);
        y += h + 9.0f;
        used += h + 9.0f;
    }

    // WATCHLIST -------------------------------------------------------
    {
        const bool tight = content.w < 520.0f;
        const int rows = std::min<int>(6, (int)watchlist.size());
        const float h = 76.0f + std::max(1, rows) * 24.0f;
        Rect card(content.x, y, content.w, h);
        panel(card);
        ui.text(Rect(card.x + 14, card.y + 10, 230, 18), L"WATCHLIST", palette::ACCENT,
                9.0f, true, Align::Leading, true);
        if (!tight) {
            ui.text(Rect(card.right() - 210, card.y + 10, 196, 18),
                    utf8ToWide(watchlist.empty() ? "Select a target, then WATCH SELECTED"
                                                 : std::to_string((int)watchlist.size()) + " watched"),
                    palette::FAINT, 8.0f, false, Align::Trailing, true);
        }
        {
            const float addW = card.w > 430 ? 72.0f : 54.0f;
            field(Rect(card.x + 14, card.y + 30, card.w - 28 - addW - 8, 26), extras.watchDraft,
                  "DAL*  /  DAL123  /  N12345  /  tail", "field:watch-add", 44, false);
            button(Rect(card.right() - 14 - addW, card.y + 30, addW, 26), "ADD", "radartools:watchtext:add", false, true);
        }
        if (watchlist.empty()) {
            ui.text(Rect(card.x + 14, card.y + 62, card.w - 28, 20),
                    L"Type DAL* for a prefix, or a callsign, registration or tail. A match gives a scope card and a spoken call.",
                    palette::DIM, 8.4f, false, Align::Leading, true);
        } else {
            for (int i = 0; i < rows; ++i) {
                const std::string& entry = watchlist[(size_t)i];
                const float ry = card.y + 64.0f + i * 24.0f;
                bool live = false;
                for (const auto& ac : snap->aircraft) {
                    if (watchEntryMatches(entry, ac)) { live = true; break; }
                }
                ui.circle(card.x + 20, ry + 7, 3.2f, live ? palette::SUCCESS : palette::FAINT);
                ui.text(Rect(card.x + 30, ry, tight ? 140 : 160, 16), utf8ToWide(entry),
                        live ? palette::TEXT_COLOR : palette::DIM, 9.0f, true, Align::Leading, true);
                if (!tight) {
                    ui.text(Rect(card.x + 196, ry, 70, 16), live ? L"LIVE" : L"WAITING",
                            live ? palette::SUCCESS : palette::FAINT, 7.4f, true, Align::Leading, true);
                }
                button(Rect(card.right() - 74, ry - 2, 60, 21), "REMOVE",
                       "radartools:watch:remove:" + std::to_string(i), false, true);
            }
            if ((int)watchlist.size() > rows) {
                ui.text(Rect(card.x + 14, card.y + 64.0f + rows * 24.0f, card.w - 28, 14),
                        utf8ToWide("+" + std::to_string((int)watchlist.size() - rows) + " more in the file"),
                        palette::FAINT, 7.6f, false, Align::Leading, true);
            }
        }
        y += h + 9.0f;
        used += h + 9.0f;
    }

    if (!snap->radarToolsError.empty() && current) {
        ui.text(Rect(content.x, y, content.w, 28), utf8ToWide(snap->radarToolsError),
                palette::WARNING, 8.5f, false, Align::Leading, true);
        used += 28.0f;
    }
    scrollRadarTools = std::clamp(scrollRadarTools, 0.0f, std::max(0.0f, used - content.h));
    ui.clipPop();
}

} // namespace atc
