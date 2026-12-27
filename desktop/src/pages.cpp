#include "pages_internal.h"

namespace atc {
using namespace pages_detail;

void App::drawBrowser(Rect rect) {
    if (!rect.valid()) return;

    // Keep the address bar in step with redirects and clicked links, but never
    // overwrite what the user is currently typing in focusField 40.
    if (focusField != 40 && browser.ready()) {
        const std::wstring live = browser.url();
        if (!live.empty() && live != browserAddress) browserAddress = live;
    }

    Rect toolbar(rect.x, rect.y, rect.w, 34);
    ui.fill(toolbar, palette::PANEL, 8.0f);
    ui.stroke(toolbar, palette::BORDER, 1.0f, 8.0f);

    float x = toolbar.x + 6.0f;
    auto nav = [&](const char* label, const char* id, bool enabled) {
        Rect box(x, toolbar.y + 4, 28, 26);
        button(box, label, id, false, true, !enabled);
        x += 30.0f;
    };
    nav("<", "browser:back", browser.canGoBack());
    nav(">", "browser:forward", browser.canGoForward());
    nav("R", "browser:reload", true);
    nav("H", "browser:home", true);

    const float goWidth = 46.0f;
    Rect go(toolbar.right() - goWidth - 6.0f, toolbar.y + 4, goWidth, 26);
    Rect address(x + 3.0f, toolbar.y + 4, std::max(60.0f, go.x - x - 11.0f), 26);
    field(address, wideToUtf8(browserAddress), "Search YouTube or enter an address", "browser", 40, true);
    button(go, "GO", "browser:go", false, true);

    Rect info(rect.x, toolbar.bottom() + 5.0f, rect.w, 18);
    ui.text(info, L"ATC24BROWSER  |  YOUTUBE + WEB  |  RADAR DOMAIN BLOCKED",
            palette::FAINT, 7.6f, true, Align::Leading, true, false, Align::Center);

    Rect content(rect.x, info.bottom() + 5.0f, rect.w, rect.bottom() - info.bottom() - 5.0f);
    if (!content.valid()) return;
    ui.fill(content, palette::DEEP, 7.0f);
    ui.stroke(content, palette::BORDER, 1.0f, 7.0f);
    browserViewRect = content.inset(1.0f);

    if (browser.ready()) return;

    Rect card = content.inset(22.0f);
    if (!card.valid()) return;
    ui.fill(card, palette::PANEL, 10.0f);
    ui.stroke(card, browser.failed() ? palette::DANGER.withAlpha(0.55f) : palette::BORDER, 1.0f, 10.0f);
    const bool failed = browser.failed();
    ui.text(Rect(card.x + 20, card.y + 18, card.w - 40, 14),
            failed ? L"ATC24BROWSER COULD NOT START" : L"STARTING ATC24BROWSER",
            failed ? palette::DANGER : palette::CYAN, 8.5f, true, Align::Leading, true);
    ui.text(Rect(card.x + 20, card.y + 38, card.w - 40, 32),
            failed ? L"The Chromium surface is unavailable on this PC." : L"Chromium is preparing the split browser.",
            palette::TEXT_COLOR, 17.0f, false, Align::Leading, false);
    const std::wstring detail = failed
        ? browser.error()
        : L"YouTube and the open web open here. atc24radar.atasoft.xyz stays blocked in this pane.";
    ui.text(Rect(card.x + 20, card.y + 78, card.w - 40, std::max(28.0f, card.h - 138)),
            detail, palette::DIM, 10.0f, false, Align::Leading, false, true);

    const float buttonY = card.bottom() - 42.0f;
    button(Rect(card.x + 20, buttonY, 92, 26), "RETRY", "browser:retry", false, true);
    if (failed) {
        button(Rect(card.x + 120, buttonY, 138, 26), "GET WEBVIEW2", "browser:runtime", false, true);
    }
}

void App::drawPane(Rect rect) {
    if (!rect.valid()) return;
    auto snap = snapshot();
    ui.clip(rect);
    ui.fill(rect, palette::BG);
    ui.line(rect.x + 0.5f, rect.y, rect.x + 0.5f, rect.bottom(), palette::BORDER, 1.0f);

    std::string title;
    std::string kicker = "WORKSPACE";
    switch (page) {
        case 0: title = "ATIS BOARD"; break;
        case 1: title = "FLIGHT BOARD"; break;
        case 2: title = "APPROACHES"; break;
        case 3: title = "FLIGHT PLANNER"; break;
        case 4: title = "REPLAY ARCHIVE"; break;
        case 5: title = "SYSTEM STATUS"; break;
        case 6: title = "DESKTOP TUTORIALS"; break;
        case 7: title = "UPDATES"; break;
        case 8: title = "ACCOUNT"; break;
        case 9: title = "SETTINGS"; break;
        case 10: title = "CHAT"; break;
        case 11: title = "CENTRE MODE"; break;
        case 12: title = "LIVE TRAFFIC"; break;
        case 13: title = "ONLINE ATCS"; break;
        case 14: title = "APP SETTINGS"; break;
        case 15: title = "ATC24BROWSER"; break;
        case 16: title = "RADAR TOOLS"; break;
        case 17: title = "OPS DESK"; break;
        case 18: title = "PILOT / FOLLOW / SKY ART"; break;
        case 19: title = "SOUNDS"; break;
        case 20: title = "APPROACH CHARTS"; break;
        case 21: title = "ATC DESK"; break;
        case 22: title = "GROUND VIEW"; break;
        case 23: title = "SHIFT"; break;
        case 24: title = "AIRPORT OVERVIEW"; break;
        case 25: title = "V10.1 TOOLS"; break;
        default: title = "WORKSPACE"; break;
    }
    // Turn 22 ground panel density: the ground pane has its own compact web
    // #bar header ("GROUND VIEW - IRFD" + controls), so skip the generic
    // WORKSPACE kicker/title that used to stack a third header row on top.
    if (page == 22) {
        // Turn 25: the ground view is a single full-window panel (web ground
        // view parity). The old 665x620 split pane and its extra RADAR button
        // are gone; the ground toolbar's own CLOSE returns to the scope.
        // Turn 26: the ground panel paints its own #070d18 page and the
        // 10 px inset web #bar card, so it gets the full pane rect (an inset
        // body would clip the card's top 4 px and leave a 14 px BG strip).
        Rect gbody(rect.x, rect.y, rect.w, rect.h);
        if (gbody.w >= 40 && gbody.h >= 40) {
            drawGroundLayout(gbody);
            drawGroundTaxiOverlay(gbody);
        }
        ui.clipPop();
        return;
    }
    ui.text(Rect(rect.x + 20, rect.y + 14, rect.w - 40, 13), utf8ToWide(kicker), palette::CYAN, 8.5f, true, Align::Leading, true);
    ui.text(Rect(rect.x + 20, rect.y + 29, rect.w - 40, 26), utf8ToWide(title), palette::TEXT_COLOR, 22.0f,
            false, Align::Leading, false, false, Align::Leading, palette::headingFont());
    if (pageOnly) {
        button(Rect(rect.right() - 86, rect.y + 14, 66, 24), "RADAR",
               "nav:mode:radar", false, true);
    }

    Rect body(rect.x + 20, rect.y + 70, rect.w - 40, rect.h - 86);
    if (body.w < 40 || body.h < 40) { ui.clipPop(); return; }

    if (page == 15) {
        drawBrowser(body);
        ui.clipPop();
        return;
    }

    auto panel = [&](Rect r, float radius = 10.0f) {
        ui.fill(r, palette::PANEL, radius);
        ui.stroke(r, palette::BORDER, 1.0f, radius);
    };

    if (page == 0) {
        drawAtisBoardPage(snap, body);
    } else if (page == 1) {
        drawFlightBoardPage(snap, body);
    } else if (page == 2) {
        drawApproachesPage(snap, body);
    } else if (page == 3) {
        drawFlightPlannerPage(snap, body);
    } else if (page == 4) {
        drawReplayArchivePage(snap, body);
    } else if (page == 5) {
        drawSystemStatusPage(snap, body);
    } else if (page == 6) {
        drawTutorialsPage(snap, body);
    } else if (page == 7) {
        drawUpdatesPage(snap, body);
    } else if (page == 8) {
        drawAccountPage(snap, body);
    } else if (page == 9) {
        // Settings is the docked overlay (drawSettingsOverlay); the old
        // full-page controls live there now. Keep this route harmless for
        // any legacy shortcut that still points at page 9.
        ui.text(Rect(body.x, body.y, body.w, 24), L"Settings opens in the docked panel.",
                palette::DIM, 10.0f, false, Align::Leading, true);
    } else if (page == 16) {
        drawRadarToolsPage(snap, body);
    } else if (page == 17) {
        drawOps(body);
    } else if (page == 18) {
        drawPilot(body);
    } else if (page == 19) {
        drawSounds(body);
    } else if (page == 20) {
        drawCharts(body);
    } else if (page == 21) {
        drawSectorDesk(body);
    } else if (page == 23) {
        drawShiftDesk(body);
    } else if (page == 24) {
        drawAirportOverview(body);
    } else if (page == 25) {
        drawV101(body);
    } else if (page == 11) {
        drawCentre(body);
    } else if (page == 12) {
        drawTracked(body);
    } else if (page == 13) {
        drawOnlineAtcs(body);
    } else if (page == 14) {
        drawAppSettingsPage(snap, body);
    }

    ui.clipPop();
}

} // namespace atc
