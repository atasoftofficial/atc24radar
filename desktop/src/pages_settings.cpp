#include "pages_internal.h"

namespace atc {
using namespace pages_detail;

void App::drawSettingsOverlay() {
    if (!settingsOpen) return;
    auto snap = snapshot();
    palette::apply(theme);

    const float margin = std::max(14.0f, (float)ui.width() * 0.04f);
    const float panelW = std::min(410.0f, (float)ui.width() - 28.0f);
    const float panelH = std::max(120.0f, (float)ui.height() - 100.0f);
    const DWORD settingsNow = GetTickCount();
    float settingsReveal = 1.0f;
    if (settingsOpenedAt != 0) {
        settingsReveal = std::clamp((float)(settingsNow - settingsOpenedAt) / 170.0f, 0.0f, 1.0f);
        if (settingsReveal < 1.0f) animationUntil = settingsNow + 60;
    }
    const float settingsEase = 1.0f - (1.0f - settingsReveal) * (1.0f - settingsReveal);
    Rect panel((float)ui.width() - margin - panelW, 88.0f + (1.0f - settingsEase) * 12.0f, panelW, panelH);
    if (!panel.valid()) return;
    settingsPanelRect = panel;
    settingsSelectRects.clear();
    // An empty part of the panel must not let a click fall through to the
    // radar underneath it, and a click on it closes an open select menu. Both
    // hits are registered first so every control drawn later wins.
    hit(panel, "settings:block");
    hit(panel, "settings:menu:close");

    // #settings-overlay is an .overlay; the final CSS layer sets 10 px.
    ui.fill(panel, palette::PANEL, 10.0f);
    ui.stroke(panel, palette::BORDER_STRONG, 1.0f, 10.0f);
    ui.clip(panel);

    const float x = panel.x + 16.0f;
    const float cw = panel.w - 32.0f;
    const float right = x + cw;
    float y = panel.y + 16.0f - scrollSettings;
    auto visible = [&](float h) { return y + h > panel.y + 8.0f && y < panel.bottom() - 8.0f; };

    auto section = [&](const wchar_t* title, bool first = false) {
        y += first ? 2.0f : 12.0f;
        if (!first) {
            if (visible(1)) ui.line(x, y, right, y, palette::BORDER, 0.7f);
            y += 10.0f;
        }
        if (visible(16)) {
            ui.fill({x, y + 2, 2, 10}, palette::CYAN, 1.0f);
            ui.text(Rect(x + 8, y, cw - 8, 15), title, palette::DIM, 10.2f, true,
                    Align::Leading, true);
        }
        y += 20.0f;
    };
    auto note = [&](const std::string& text) {
        if (text.empty()) return;
        const std::wstring wide = utf8ToWide(text);
        const float width = ui.textWidth(wide, 13.1f, false, false);
        const int lines = std::max(1, (int)std::ceil(width / std::max(1.0f, cw)));
        const float h = (float)lines * 20.8f + 3.0f;
        if (visible(h)) {
            ui.text(Rect(x, y, cw, h), wide, palette::DIM, 13.1f, false,
                    Align::Leading, false, true, Align::Leading);
        }
        y += h + 2.0f;
    };
    auto toggleRow = [&](const wchar_t* label, bool value, const std::string& id) {
        const float h = 27.0f;
        Rect row(x, y, cw, h);
        if (visible(h)) {
            if (hovered(row)) ui.fill(row, palette::PANEL_ALT.withAlpha(0.55f), 4.0f);
            ui.text(Rect(x, y, cw - 24, h), label, palette::TEXT_COLOR, 11.2f, false,
                    Align::Leading, false, false, Align::Center);
            Rect box(right - 13, y + 7, 13, 13);
            ui.fill(box, value ? palette::CYAN.withAlpha(0.20f) : palette::FIELD, 2.0f);
            ui.stroke(box, value ? palette::CYAN : palette::BORDER_STRONG, 1.0f, 2.0f);
            if (value) ui.text(box, L"✓", palette::CYAN, 10.0f, true, Align::Center, true, false, Align::Center);
            hit(row, id);
        }
        y += h;
    };
    auto numberRow = [&](const wchar_t* label, const std::wstring& value,
                         const std::string& minus, const std::string& plus) {
        const float h = 29.0f;
        if (visible(h)) {
            ui.text(Rect(x, y, cw - 68, h), label, palette::TEXT_COLOR, 11.2f, false,
                    Align::Leading, false, false, Align::Center);
            Rect box(right - 60, y + 3, 60, 22);
            ui.fill(box, palette::FIELD, 4.0f);
            ui.stroke(box, palette::BORDER, 1.0f, 4.0f);
            ui.text(Rect(box.x + 2, box.y, 40, box.h), value, palette::TEXT_COLOR, 11.0f,
                    false, Align::Center, true, false, Align::Center);
            Rect up(box.right() - 17, box.y + 1, 16, 10);
            Rect down(box.right() - 17, box.y + 11, 16, 10);
            ui.text(up, L"▴", hovered(up) ? palette::CYAN : palette::DIM, 7.5f, false,
                    Align::Center, false, false, Align::Center);
            ui.text(down, L"▾", hovered(down) ? palette::CYAN : palette::DIM, 7.5f, false,
                    Align::Center, false, false, Align::Center);
            hit(up, plus);
            hit(down, minus);
        }
        y += h;
    };
    auto selectRow = [&](const wchar_t* label, const std::string& key, const std::wstring& value) {
        const float h = 31.0f;
        if (visible(h)) {
            ui.text(Rect(x, y, cw - 154, h), label, palette::TEXT_COLOR, 11.2f, false,
                    Align::Leading, false, false, Align::Center);
            Rect control(right - 148, y + 4, 148, 24);
            ui.fill(control, settingsMenu == key ? palette::ACCENT.withAlpha(0.16f) : palette::FIELD, 4.0f);
            ui.stroke(control, settingsMenu == key ? palette::ACCENT : palette::BORDER, 1.0f, 4.0f);
            ui.text(Rect(control.x + 7, control.y, control.w - 24, control.h), value,
                    palette::TEXT_COLOR, 11.5f, false, Align::Leading, false, false, Align::Center);
            ui.text(Rect(control.right() - 18, control.y, 12, control.h), L"▾", palette::CYAN, 7.5f,
                    false, Align::Center, false, false, Align::Center);
            settingsSelectRects[key] = control;
            hit(Rect(x, y, cw, h), "settings:menu:" + key);
            hit(control, "settings:menu:" + key);
        }
        y += h;
    };
    auto linkRow = [&](const wchar_t* label, const wchar_t* caption, const std::string& id) {
        const float h = 27.0f;
        if (visible(h)) {
            ui.text(Rect(x, y, cw - 130, h), label, palette::TEXT_COLOR, 11.2f, false,
                    Align::Leading, false, false, Align::Center);
            Rect link(right - 124, y, 124, h);
            ui.text(link, caption, hovered(link) ? palette::TEXT_COLOR : palette::CYAN, 11.5f, true,
                    Align::Trailing, false, false, Align::Center);
            hit(link, id);
        }
        y += h;
    };
    auto sliderRow = [&](const wchar_t* label, bool enabled, const std::string& toggleId,
                         int volume, const std::string& key) {
        // Website .notification-item: 7 px vertical / 9 px horizontal padding,
        // 1 px border, 4 px radius, then a head row and a full-width range.
        const float h = 57.0f;
        if (visible(h)) {
            Rect card(x, y, cw, h - 7.0f);
            ui.fill(card, Color(1, 1, 1, 0.025f), 4.0f);
            ui.stroke(card, palette::BORDER, 1.0f, 4.0f);
            const float ix = card.x + 9.0f;
            const float iw = card.w - 18.0f;
            const float ir = ix + iw;
            Rect head(ix, card.y + 5.0f, iw, 20);
            if (hovered(head)) ui.fill(head, palette::PANEL_ALT.withAlpha(0.45f), 4.0f);
            ui.text(Rect(ix, head.y, iw - 20, head.h), label, palette::TEXT_COLOR, 11.8f, false,
                    Align::Leading, false, false, Align::Center);
            Rect box(ir - 13, head.y + 3, 13, 13);
            ui.fill(box, enabled ? palette::CYAN.withAlpha(0.20f) : palette::FIELD, 2.0f);
            ui.stroke(box, enabled ? palette::CYAN : palette::BORDER_STRONG, 1.0f, 2.0f);
            if (enabled) ui.text(box, L"✓", palette::CYAN, 10.0f, true, Align::Center, true, false, Align::Center);
            hit(head, toggleId);
            Rect track(ix, card.y + 31.0f, iw - 44.0f, 5);
            const Color sliderTone = enabled ? palette::CYAN : palette::DIM.withAlpha(0.42f);
            ui.fill(track, palette::FIELD, 2.5f);
            const float t = (float)std::clamp(volume, 0, 100) / 100.0f;
            ui.fill(Rect(track.x, track.y, std::max(2.0f, track.w * t), track.h), sliderTone, 2.5f);
            ui.circle(track.x + track.w * t, track.y + 2.5f, 4.0f, sliderTone);
            ui.text(Rect(ir - 38, card.y + 25.0f, 38, 16), utf8ToWide(std::to_string(volume) + "%"),
                    enabled ? palette::DIM : palette::FAINT, 10.0f, false, Align::Trailing, true, false, Align::Center);
            settingsSelectRects["slider:" + key] = track;
            if (enabled) hit(Rect(track.x, track.y - 6, track.w, 18), "settings:slide:" + key);
        }
        y += h;
    };
    auto modeLabel = [](int mode) -> const wchar_t* {
        switch (mode) {
            case 0: return L"Full dark";
            case 1: return L"Transparent";
            case 2: return L"Cyan black";
            case 3: return L"Gold";
            default: return L"Gold transparent (Suggested)";
        }
    };
    // The five Advanced surface selects call the same mode "Gold transparent";
    // only the primary Radar Mode option in index.php carries "(Suggested)".
    auto surfaceModeLabel = [](int mode) -> const wchar_t* {
        switch (mode) {
            case 0: return L"Full dark";
            case 1: return L"Transparent";
            case 2: return L"Cyan black";
            case 3: return L"Gold";
            default: return L"Gold transparent";
        }
    };

    // Header. The website's header scrolls with its panel, while the red close
    // control is absolutely positioned and stays put.
    if (visible(34)) {
        ui.text(Rect(x, y, cw - 154, 26), L"SETTINGS", palette::CYAN, 11.5f, true,
                Align::Leading, true, false, Align::Center);
        Rect suggested(right - 138, y, 106, 24);
        const bool hover = hovered(suggested);
        ui.fill(suggested, hover ? palette::CYAN.withAlpha(0.14f) : Color(0, 0, 0, 0), 4.0f);
        ui.stroke(suggested, palette::CYAN, 1.0f, 4.0f);
        ui.text(suggested, L"SUGGESTED", hover ? palette::TEXT_COLOR : palette::CYAN, 10.2f, true,
                Align::Center, true, false, Align::Center);
        hit(suggested, "settings:reset");
    }
    y += 32.0f;
    if (visible(1)) ui.line(x, y, right, y, palette::BORDER, 0.8f);
    y += 10.0f;

    section(L"UPDATES", true);
    {
        const float h = 98.0f;
        if (visible(h)) {
            Rect card(x, y, cw, h - 8);
            ui.fill(card, palette::CARD, 7.0f);
            ui.stroke(card, palette::BORDER, 1.0f, 7.0f);
            ui.text(Rect(card.x + 10, card.y + 8, 160, 12), L"INSTALLED VERSION", palette::FAINT,
                    7.6f, true, Align::Leading, true);
            ui.text(Rect(card.x + 10, card.y + 20, 110, 22), utf8ToWide(std::string("v") + APP_VERSION_A),
                    palette::TEXT_COLOR, 15.0f, true, Align::Leading, true);
            std::string stateText = "You are on the latest version";
            Color tone = palette::SUCCESS;
            if (snap->updateDownloading) { stateText = "Downloading v" + snap->update.version; tone = palette::CYAN; }
            else if (snap->updateDownloaded) { stateText = "v" + snap->update.version + " ready to install"; tone = palette::SUCCESS; }
            else if (snap->update.available) { stateText = "v" + snap->update.version + " available"; tone = palette::ACCENT; }
            else if (!snap->update.ok) { stateText = "Update feed unavailable"; tone = palette::WARNING; }
            ui.text(Rect(card.x + 118, card.y + 20, card.w - 128, 20), utf8ToWide(stateText),
                    tone, 8.5f, true, Align::Trailing, true, false, Align::Center);
            float bx = card.x + 10;
            Rect check(bx, card.y + 52, 92, 24);
            button(check, "CHECK NOW", "update:check", false, true);
            bx += 100;
            if (snap->update.available && !snap->updateDownloaded && !snap->updateDownloading) {
                button(Rect(bx, card.y + 52, 104, 24), "DOWNLOAD", "update:download", false, true);
                bx += 112;
            }
            if (snap->update.available || snap->updateDownloaded) {
                button(Rect(bx, card.y + 52, 106, 24), "INSTALL", "update:install", true, true);
            }
        }
        y += h;
    }

    section(L"OPERATIONS");
    toggleRow(L"Centre Mode", centreMode, "settings:centre");
    note("En-route view: pick an airspace, see its traffic and build temporary routes.");
    toggleRow(L"Debug (console)", centreDebug, "settings:centredebug");
    note("Draws the Centre page's live route and scope values in a debug card.");
    toggleRow(L"FPL Callsign on Radar", fplCallsignOnRadar, "settings:fpl");
    note("On: filed callsign on the tag. Off: ICAO code. The panel always shows both.");
    {
        const std::wstring identity = snap->user.robloxName.empty() ? L"not set" : utf8ToWide(snap->user.robloxName);
        std::string held;
        if (!snap->user.robloxName.empty()) {
            for (const auto& controller : snap->controllers) {
                if (lower(controller.holder).find(lower(snap->user.robloxName)) == std::string::npos) continue;
                if (!held.empty()) held += ", ";
                held += controller.airport + " " + controller.position;
                if (held.size() > 28) break;
            }
        }
        std::wstring status = snap->user.robloxName.empty() ? L"not set"
            : (held.empty() ? L"no position" : utf8ToWide(held));
        if (visible(20)) {
            ui.text(Rect(x, y, cw - 150, 18), L"ATC24 Identity (linked)", palette::TEXT_COLOR,
                    11.2f, false, Align::Leading, false, false, Align::Center);
            ui.text(Rect(right - 146, y, 146, 18), status,
                    snap->user.robloxName.empty() ? palette::FAINT : (held.empty() ? palette::WARNING : palette::SUCCESS),
                    9.5f, true, Align::Trailing, true, false, Align::Center);
        }
        y += 20.0f;
        Rect identityBox(x, y, cw, 25);
        ui.fill(identityBox, palette::FIELD, 4.0f);
        ui.stroke(identityBox, palette::BORDER, 1.0f, 4.0f);
        ui.text(Rect(identityBox.x + 8, identityBox.y, identityBox.w - 16, identityBox.h), identity,
                snap->user.robloxName.empty() ? palette::FAINT : palette::TEXT_COLOR, 11.5f, false,
                Align::Leading, true, false, Align::Center);
        y += 28.0f;
        note("Set automatically from Discord through Bloxlink; it cannot be typed here. Without a position for a flight's airport, the shared board stays read-only for it.");
        note("When this name is claiming a NEW position, the radar sets itself up once: a CTR claim opens its field and turns Centre Mode on.");
    }
    linkRow(L"Account", L"Manage account", "open:web-account");
    linkRow(L"Email Notifications", L"Manage", "open:email-settings");
    note(snap->user.username.empty() ? "No email address on this device session."
        : ("@" + snap->user.username + " · queue and ATC emails are managed on the website. Verification and security messages are always sent."));

    section(L"VIEW");
    toggleRow(L"Colour-safe traffic symbols", colorSafeTraffic, "settings:colorsafe");
    note("Adds a shape before departure, arrival and VFR callsigns.");
    toggleRow(L"Compact tables", compactRows, "settings:compact");
    note("Tighter rows on the board, ATIS and status lists.");
    section(L"SIZES");
    numberRow(L"Label Font Size (Radar)", std::to_wstring(labelSize * 10), "settings:label-", "settings:label+");
    numberRow(L"Label Font Size (Ground)", std::to_wstring(groundLabelSize * 10), "settings:ground-", "settings:ground+");
    numberRow(L"Ground Labels Within (NM)", std::to_wstring(groundLabelsNm), "settings:groundnm-", "settings:groundnm+");
    toggleRow(L"Auto Label Layout", autoLabelLayout, "settings:autolabel");
    note("Keeps tags apart automatically, like the website. Off: automatic placement stops.");
    linkRow(L"Dragged Tags", L"Reset positions", "settings:labelreset");
    note("Drag a tag on the radar to move it. The app keeps it there, and Reset puts every tag back.");

    section(L"WAYPOINTS / FIXES");
    note("Navigation fixes, their colours and optional type tags.");
    toggleRow(L"Draw Fixes", showFixes, "settings:fix");
    selectRow(L"Fix Colours", "fixcolor",
              fixColorMode == 0 ? L"By type (cyan / amber / green)" : fixColorMode == 1 ? L"Classic white" : L"High contrast");
    toggleRow(L"Fix Names", fixLabels, "settings:fixlabels");
    toggleRow(L"Fix Type Tags (WPT / VOR)", fixTypes, "settings:fixtypes");
    numberRow(L"Fixes Font Size", std::to_wstring(fixFontTenths), "settings:fixfont-", "settings:fixfont+");
    numberRow(L"Fixes Size", std::to_wstring(fixSizePercent), "settings:fixsize-", "settings:fixsize+");
    note("WPT · VOR/DME · VORTAC — names keep a dark halo so they stay legible over the chart.");

    section(L"GRAPHICS");
    note("The airport layout is not drawn on the radar. Open the GROUND tab (or the website's GROUND button) to see taxiways, gates, fuel points and hangars on the separate published chart.");
    toggleRow(L"Airspace Bounds", airspaceBounds, "settings:bounds");
    toggleRow(L"Minimalistic Toolbar", minimalToolbar, "settings:mintool");
    selectRow(L"Radar Mode", "radarmode", std::wstring(modeLabel(theme)));
    {
        const float h = 29.0f;
        if (visible(h)) {
            Rect advanced(x, y, cw, 26);
            ui.fill(advanced, hovered(advanced) ? palette::PANEL_ALT : palette::CARD, 4.0f);
            ui.stroke(advanced, palette::BORDER, 1.0f, 4.0f);
            ui.text(Rect(advanced.x + 9, advanced.y, advanced.w - 18, advanced.h),
                    settingsAdvanced ? L"Advanced...  ▴" : L"Advanced...  ▾", palette::TEXT_COLOR,
                    11.5f, true, Align::Leading, false, false, Align::Center);
            hit(advanced, "settings:advanced");
        }
        y += h;
    }
    if (settingsAdvanced) {
        const float startY = y;
        y += 4.0f;
        Rect inner(x, y, cw, 0);
        const float innerH = 260.0f;
        if (visible(innerH)) {
            inner.h = innerH;
            ui.fill(inner, palette::DEEP, 4.0f);
            ui.stroke(inner, palette::BORDER, 1.0f, 4.0f);
            ui.fill({inner.x, inner.y, 2, inner.h}, palette::CYAN, 1.0f);
        }
        y += 6.0f;
        const float oldX = x;
        (void)oldX;
        const float insetX = x + 9.0f;
        const float insetW = cw - 18.0f;
        (void)insetW;
        auto surfaceSelect = [&](const wchar_t* label, const std::string& key, int surface) {
            if (visible(29)) {
                ui.text(Rect(insetX, y, cw - 165, 27), label, palette::TEXT_COLOR, 10.8f, false,
                        Align::Leading, false, false, Align::Center);
                Rect control(x + cw - 156, y + 3, 147, 22);
                ui.fill(control, settingsMenu == key ? palette::ACCENT.withAlpha(0.16f) : palette::FIELD, 4.0f);
                ui.stroke(control, settingsMenu == key ? palette::ACCENT : palette::BORDER, 1.0f, 4.0f);
                ui.text(Rect(control.x + 6, control.y, control.w - 22, control.h),
                        surfaceModeLabel(surfaceMode(surface)), palette::TEXT_COLOR, 11.0f, false,
                        Align::Leading, false, false, Align::Center);
                ui.text(Rect(control.right() - 16, control.y, 12, control.h), L"▾", palette::CYAN,
                        7.2f, false, Align::Center, false, false, Align::Center);
                settingsSelectRects[key] = control;
                hit(control, "settings:menu:" + key);
            }
            y += 29.0f;
        };
        note("Set one surface at a time. Changing Radar Mode above sets all five together; these overrides let the map stay dark while the aircraft panel or chat is transparent, gold or cyan.");
        surfaceSelect(L"Map / scope", "thememap", 0);
        surfaceSelect(L"Aircraft panel", "themepanel", 1);
        surfaceSelect(L"Chat", "themechat", 2);
        surfaceSelect(L"ARR / DEP boards", "themeboards", 3);
        surfaceSelect(L"Notifications", "themetoasts", 4);
        if (visible(28)) {
            Rect reset(x + 9, y, cw - 18, 25);
            ui.fill(reset, palette::CARD, 4.0f);
            ui.stroke(reset, palette::BORDER, 1.0f, 4.0f);
            ui.text(reset, L"Use Radar Mode for all surfaces", palette::CYAN, 10.5f, true,
                    Align::Center, true, false, Align::Center);
            hit(reset, "settings:themereset");
        }
        y += 29.0f;
        (void)startY;
        y += 4.0f;
    }

    section(L"RADAR AIDS");
    toggleRow(L"Predictive Speed Vector", speedVectors, "settings:speed");
    selectRow(L"Vector Length", "vectormin", utf8ToWide(std::to_string(vectorMinutes) + " min"));
    toggleRow(L"Predicted Track (2 min)", predictedTrack, "settings:predictedtrack");
    toggleRow(L"Wind Arrow (selected airport)", windArrow, "settings:wind");
    selectRow(L"Flight Trails", "trail", trailMode == 0 ? L"Off" : trailMode == 1 ? L"Last 60 s" : L"Full flight");
    toggleRow(L"Selected + Visible Trails", trailSelectedOnly, "settings:trailselected");
    toggleRow(L"Approach Centerlines", approachLines, "settings:approach");
    toggleRow(L"ILS Cones", ilsCones, "settings:ils");
    toggleRow(L"Follow ATIS (auto show/hide)", followAtis, "settings:followatis");
    note("Centerlines and ILS cones toggled separately. Follow ATIS also picks the arrival runway from the report; a manual tick always wins.");
    note("Trails show the last 60 seconds or the full flight. The trail switch includes every on-screen aircraft, or narrows the scope to the selected aircraft only.");

    section(L"ALERTS & AUDIO");
    selectRow(L"Alert Scope", "alertscope",
              alertScope == 0 ? L"This station" : alertScope == 1 ? L"All stations" : L"Off");
    note("This station, the whole network, or no alerts at all.");
    toggleRow(L"Voice Alerts (Traffic)", voiceAlerts, "settings:voice");
    toggleRow(L"Robotic Voice (master switch)", voiceAtis, "settings:voiceatis");
    note("Voice Alerts enables the traffic alert tones; the traffic nudge also follows the Airspace chime. The Robotic Voice master switch and the Notifications rows below control the spoken readback.");
    {
        static const char* labels[] = {"Auto (online ATC list)", "TWR (Tower)", "APP (Approach)",
                                       "CTR (Centre)", "GND (Ground)", "DEL (Delivery)"};
        int choice = 0;
        for (int i = 1; i < 6; ++i) if (scopePosition == (i == 1 ? "TWR" : i == 2 ? "APP" : i == 3 ? "CTR" : i == 4 ? "GND" : "DEL")) choice = i;
        selectRow(L"My Position", "scopepos", utf8ToWide(labels[choice]));
    }
    toggleRow(L"Pop-up Notifications", scopeToasts, "settings:toasts");
    toggleRow(L"ATIS Change Chime", atisChime, "settings:atischime");
    toggleRow(L"Airspace In/Out Chime (TWR/APP/CTR)", airspaceChime, "settings:airchime");
    numberRow(L"Airspace Range Cap (NM)", std::to_wstring(airspaceCapNm), "settings:cap-", "settings:cap+");
    toggleRow(L"Filed Route Preview", routePreview, "settings:routepreview");
    toggleRow(L"Only Selected Aircraft Route", routeSelectedOnly, "settings:routeselected");
    note("Selected route draws just the tagged aircraft's waypoints; off shows every filed route on the scope.");
    note("Pop-up Notifications controls the cards; the two chime rows control the sounds. Everything is scoped to the airport open in the radar and to your position.");
    linkRow(L"Windows speech", L"VOICE CHECK", "settings:voicetest");

    section(L"NOTIFICATIONS");
    note("Every event can be read by the same robotic voice. Switch an event off here to silence its voice only; the cards and chimes stay under Alerts & Audio. The volume slider is per event.");
    sliderRow(L"ATIS change - full readback", notifyAtis, "settings:notify-atis", volumeAtis, "atis");
    sliderRow(L"Position claim - \"You're now ...\"", notifyClaim, "settings:notify-claim", volumeClaim, "claim");
    sliderRow(L"Queue position", notifyQueue, "settings:notify-queue", volumeQueue, "queue");
    sliderRow(L"ATC online", notifyOnline, "settings:notify-online", volumeOnline, "online");
    sliderRow(L"Airspace entry / exit", notifyAirspace, "settings:notify-airspace", volumeAirspace, "airspace");
    sliderRow(L"Traffic advisory", notifyTraffic, "settings:notify-traffic", volumeTraffic, "traffic");
    sliderRow(L"Flight plan filed", notifyFpl, "settings:notify-fpl", volumeFpl, "fpl");
    sliderRow(L"Runway / surface / handoff", notifySurface, "settings:notify-surface", volumeSurface, "surface");
    note("The voice master switch is in Alerts & Audio. Even with it off, TEST VOICE on /atis remains available so the installed voice can always be checked.");

    section(L"ATC HELPER");
    toggleRow(L"Sentence Helper (aircraft panel)", sentenceHelperEnabled, "settings:sentence");
    note("Ready-made radio phrases for the selected aircraft, filled from its flight plan. Copying only copies - nothing is sent.");
    linkRow(L"Flight Planner", L"Open the Flight Planner →", "open:planner");

    section(L"WEB & ACCOUNT");
    linkRow(L"Web radar", L"OPEN WEB RADAR", "open:web");
    linkRow(L"System status", L"OPEN STATUS", "open:status");
    linkRow(L"Privacy Policy", L"OPEN", "open:privacy");
    linkRow(L"Terms of Service", L"OPEN", "open:terms");
    linkRow(L"Download page", L"OPEN", "open:download");
    note("Discord Rich Presence: " + rpcStatus);
    y += 6.0f;

    settingsContentH = (y + scrollSettings) - panel.y;
    const float maxScroll = std::max(0.0f, settingsContentH - panel.h + 28.0f);
    scrollSettings = std::clamp(scrollSettings, 0.0f, maxScroll);
    ui.clipPop();

    // A6: the settings overlay uses the same shared pageScrollbar helper as
    // the pages, chat and notepad. The helper's max scroll is content minus
    // view; the overlay keeps its 28 px footer slack by passing that extra.
    settingsScrollTrack = pageScrollbar(panel, settingsContentH + 28.0f, panel.h, scrollSettings, "settings:scroll");

    // The close control is a direct child of the overlay in index.php and stays
    // 14×14 at top/right 12, independent of the scroll position.
    Rect close(panel.right() - 26, panel.y + 12, 14, 14);
    ui.circle(close.cx(), close.cy(), 7.0f, Color::hex("#fd5754"));
    ui.line(close.x + 4, close.y + 4, close.right() - 4, close.bottom() - 4, Color::hex("#80060d"), 1.6f);
    ui.line(close.right() - 4, close.y + 4, close.x + 4, close.bottom() - 4, Color::hex("#80060d"), 1.6f);
    hit(Rect(close.x - 5, close.y - 5, close.w + 10, close.h + 10), "settings:close");

    if (!settingsMenu.empty()) {
        auto it = settingsSelectRects.find(settingsMenu);
        if (it != settingsSelectRects.end()) {
            std::vector<std::wstring> options;
            int selected = 0;
            if (settingsMenu == "radarmode") {
                options = {L"Gold transparent (Suggested)", L"Gold", L"Full dark", L"Transparent", L"Cyan black"};
                for (int i = 0; i < 5; ++i) if (theme == (i == 0 ? 4 : i == 1 ? 3 : i == 2 ? 0 : i == 3 ? 1 : 2)) selected = i;
            } else if (settingsMenu.rfind("theme", 0) == 0 && settingsMenu != "themereset") {
                options = {L"Gold transparent", L"Gold", L"Full dark", L"Transparent", L"Cyan black"};
                const int surface = settingsMenu == "thememap" ? 0 : settingsMenu == "themepanel" ? 1
                    : settingsMenu == "themechat" ? 2 : settingsMenu == "themeboards" ? 3 : 4;
                const int mode = surfaceMode(surface);
                for (int i = 0; i < 5; ++i) if (mode == (i == 0 ? 4 : i == 1 ? 3 : i == 2 ? 0 : i == 3 ? 1 : 2)) selected = i;
            } else if (settingsMenu == "fixcolor") {
                options = {L"By type (cyan / amber / green)", L"Classic white", L"High contrast"};
                selected = fixColorMode;
            } else if (settingsMenu == "vectormin") {
                options = {L"1 min", L"2 min", L"3 min"};
                selected = std::clamp(vectorMinutes - 1, 0, 2);
            } else if (settingsMenu == "trail") {
                options = {L"Off", L"Last 60 s", L"Full flight"};
                selected = trailMode;
            } else if (settingsMenu == "alertscope") {
                options = {L"This station", L"All stations", L"Off"};
                selected = alertScope;
            } else if (settingsMenu == "scopepos") {
                options = {L"Auto (online ATC list)", L"TWR (Tower)", L"APP (Approach)",
                           L"CTR (Centre)", L"GND (Ground)", L"DEL (Delivery)"};
                selected = scopePosition.empty() ? 0 : scopePosition == "TWR" ? 1 : scopePosition == "APP" ? 2
                    : scopePosition == "CTR" ? 3 : scopePosition == "GND" ? 4 : 5;
            }
            if (!options.empty()) {
                const float itemH = 22.0f;
                const float menuW = std::min(std::max(it->second.w, 248.0f), panel.w - 16.0f);
                const float menuH = (float)options.size() * itemH + 6.0f;
                float mx = std::min(it->second.x, (float)ui.width() - menuW - 8.0f);
                float my = it->second.bottom() + 2.0f;
                if (my + menuH > (float)ui.height() - 8.0f) my = it->second.y - menuH - 2.0f;
                my = std::max(8.0f, my);
                Rect menu(mx, my, menuW, menuH);
                ui.fill(menu, palette::CARD, 5.0f);
                ui.stroke(menu, palette::BORDER_STRONG, 1.0f, 5.0f);
                for (size_t i = 0; i < options.size(); ++i) {
                    Rect item(menu.x + 3, menu.y + 3 + (float)i * itemH, menu.w - 6, itemH);
                    if ((int)i == selected) ui.fill(item, palette::ACCENT.withAlpha(0.18f), 3.0f);
                    else if (hovered(item)) ui.fill(item, palette::PANEL_ALT, 3.0f);
                    ui.text(Rect(item.x + 7, item.y, item.w - 14, item.h), options[i],
                            (int)i == selected ? palette::ACCENT : palette::TEXT_COLOR, 11.5f, false,
                            Align::Leading, false, false, Align::Center);
                    hit(item, "settings:pick:" + settingsMenu + ":" + std::to_string(i));
                }
            }
        }
    }
}

} // namespace atc
