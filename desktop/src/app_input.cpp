#include "app_internal.h"

namespace atc {
using namespace app_detail;

void App::handleChar(wchar_t character) {
    if (searchOpen) {
        if (character == 8) {
            while (!searchQuery.empty() && ((unsigned char)searchQuery.back() & 0xC0) == 0x80) searchQuery.pop_back();
            if (!searchQuery.empty()) searchQuery.pop_back();
            searchIndex = 0;
            buildSearchResults();
        } else if (character == 27) {
            searchOpen = false;
        } else if (character >= 32 && character != 127 && searchQuery.size() < 64) {
            const std::string encoded = wideToUtf8(std::wstring(1, character));
            if (searchQuery.size() + encoded.size() <= 64) searchQuery += encoded;
            searchIndex = 0;
            buildSearchResults();
        }
        invalidate();
        return;
    }
    if (shortcutsOpen) {
        if (character == 27) shortcutsOpen = false;
        invalidate();
        return;
    }
    if (focusField == 0) {
        if (character == '?') {
            shortcutsOpen = true;
            invalidate();
        }
        return;
    }
    if (focusField == 24) {
        if (character == 8) {
            while (!notepadText.empty() && ((unsigned char)notepadText.back() & 0xC0) == 0x80) notepadText.pop_back();
            if (!notepadText.empty()) notepadText.pop_back();
        } else if (character == 13) {
            if (notepadText.size() < 4000) notepadText.push_back('\n');
        } else if (character >= 32 && !(character >= 0xD800 && character <= 0xDFFF)) {
            const std::string encoded = wideToUtf8(std::wstring(1, character));
            if (notepadText.size() + encoded.size() <= 4000) notepadText += encoded;
        }
        notepadFollow = true;
        invalidate();
        return;
    }
    if (focusField == 40) {
        // The ATC24Browser address bar is a native D2D field above WebView2.
        // It accepts a URL, a bare domain, or a search phrase; browseTo()
        // applies the same radar-domain guard as the page itself.
        if (character == 8) {
            if (!browserAddress.empty()) browserAddress.pop_back();
        } else if (character == 13) {
            browseTo(browserAddress);
            return;
        } else if (character == 27) {
            browserAddress = browser.url();
            browserAddressEditing = false;
            focusField = 0;
        } else if (character >= 32 && character != 127 && browserAddress.size() < 512) {
            browserAddress.push_back(character);
        }
        invalidate();
        return;
    }
    if (focusField == 20 && chatSending) return;
    if (focusField == 20) {
        if (character == 8) {
            while (!chatDraft.empty() && ((unsigned char)chatDraft.back() & 0xC0) == 0x80) chatDraft.pop_back();
            if (!chatDraft.empty()) chatDraft.pop_back();
        } else if (character == 13) {
            handleAction("chat:send");
        } else if (character == 27) {
            focusField = 0;
        } else if (character >= 32 && !(character >= 0xD800 && character <= 0xDFFF) &&
                   utf8ToWide(chatDraft).size() < 280) {
            chatDraft += wideToUtf8(std::wstring(1, character));
        }
        if (character != 13) invalidate();
        return;
    }
    if (focusField == 1 && character == 13) {
        // The website's callsign search submits on Enter; the FIND button and
        // Enter run the same path.
        handleAction("find:callsign");
        focusField = 0;
        invalidate();
        return;
    }
    std::string* target = nullptr;
    size_t limit = 40;
    if (focusField == 1) { target = &search; limit = 40; }
    else if (focusField == 2) { target = &atisSearch; limit = 40; }
    else if (focusField == 3) { target = &planIngameCallsign; limit = 24; }
    else if (focusField == 4) { target = &planCallsign; limit = 24; }
    else if (focusField == 5) { target = &planRobloxName; limit = 32; }
    else if (focusField == 6) { target = &planAircraft; limit = 32; }
    else if (focusField == 7) { target = &planFlightRules; limit = 3; }
    else if (focusField == 8) { target = &planLevel; limit = 12; }
    else if (focusField == 9) { target = &planDep; limit = 4; }
    else if (focusField == 10) { target = &planArr; limit = 4; }
    else if (focusField == 11) { target = &planDepRunway; limit = 4; }
    else if (focusField == 12) { target = &planArrRunway; limit = 4; }
    else if (focusField == 13) { target = &planFixQuery; limit = 12; }
    else if (focusField == 30) { target = &atisQnh; limit = 4; }
    else if (focusField == 20) { target = &chatDraft; limit = 280; }
    else if (focusField == 21) { target = &scratchpads[selected]; limit = 14; }
    else if (focusField == 22) { target = &panelOpsDrafts[selected].level; limit = 6; }
    else if (focusField == 23) { target = &panelOpsDrafts[selected].squawk; limit = 4; }
    else if (focusField == 31) { target = &panelOpsDrafts[selected].rwy; limit = 8; }
    else if (focusField == 32) { target = &panelOpsDrafts[selected].sid; limit = 12; }
    else if (focusField == 33) { target = &panelOpsDrafts[selected].stand; limit = 10; }
    else if (focusField == 34) { target = &panelOpsDrafts[selected].rmk; limit = 40; }
    else if (focusField == 43) { target = &extras.routeName; limit = 20; }
    else if (focusField == 44) { target = &extras.watchDraft; limit = 64; }
    else if (focusField == 45) { target = &extras.chartSearch; limit = 32; }
    else if (focusField == 50) { target = &replayDate; limit = 10; }
    else if (focusField == 51) { target = &replayHour; limit = 2; }
    else if (focusField == 52) { target = &replayMinute; limit = 2; }
    // Match the server contract: callsign 1..16 chars [A-Z0-9 _-], altitude
    // delta -50000..50000 (6 chars incl. the optional minus).
    else if (focusField == 53) { target = &replayEditCallsign; limit = 16; }
    else if (focusField == 54) { target = &replayEditAlt; limit = 6; }
    else if (atc::fpwin::isFpFocus(focusField) && !fpOpen.empty()) {
        // Turn 29: named focus ids (atc::fpwin::FieldFocus) instead of 61..67.
        FpEdit& fe = fpEnsure(fpOpen);
        switch (focusField) {
            case atc::fpwin::FocusFpCallsign: target = &fe.callsign; limit = 16; break;
            case atc::fpwin::FocusFpRoute:    target = &fe.route;    limit = 64; break;
            case atc::fpwin::FocusFpClimb:    target = &fe.climb;    limit = 8;  break;
            case atc::fpwin::FocusFpLevel:    target = &fe.level;    limit = 6;  break;
            case atc::fpwin::FocusFpDep:      target = &fe.dep;      limit = 4;  break;
            case atc::fpwin::FocusFpArr:      target = &fe.arr;      limit = 4;  break;
            case atc::fpwin::FocusFpSquawk:   target = &fe.squawk;   limit = 4;  break;
            default: break;
        }
    }
    if (!target) return;
    if (focusField == 20) chatError.clear();
    if (character == 8) {
        if (!target->empty()) target->pop_back();
        if (focusField == 30) regenerateAtis();
    } else if (character == 13) {
        if (focusField == 20) {
            handleAction("chat:send");
        } else if (focusField == 30) {
            regenerateAtis();
            focusField = 0;
        } else if (focusField == 44) {
            handleAction("radartools:watchtext:add");
        } else if (atc::fpwin::isFpFocus(focusField)) {
            fpSave();
            focusField = 0;
        } else if ((focusField >= 22 && focusField <= 23) || (focusField >= 31 && focusField <= 34)) {
            savePanelOps();
            focusField = 0;
        } else {
            focusField = 0;
        }
    } else if (character == 27) {
        focusField = 0;
    } else if (character >= 32 && character < 127 && target->size() < limit) {
        char c = (char)character;
        if (focusField == 30 && !std::isdigit((unsigned char)c)) return;
        if ((focusField == 51 || focusField == 52) && !std::isdigit((unsigned char)c)) return;
        if (focusField == 50 && !(std::isdigit((unsigned char)c) || c == '-')) return;
        if (focusField == 54 && !(std::isdigit((unsigned char)c) || (c == '-' && target->empty()))) return;
        if (focusField == 53 && !(std::isalnum((unsigned char)c) || c == ' ' || c == '_' || c == '-')) return;
        if (focusField >= 3 && focusField != 20) c = (char)std::toupper((unsigned char)c);
        if (atc::fpwin::isFpFocus(focusField)) {
            if (!atc::fpwin::allowsChar(focusField, c)) return;
        } else if (focusField >= 3 && focusField != 20 &&
            !(std::isalnum((unsigned char)c) || c == ' ' || c == '-' || c == '.' || c == '/' ||
              (focusField == 44 && (c == '*' || c == ',')))) {
            return;
        }
        target->push_back(c);
        if (focusField == 30) regenerateAtis();
    }
    invalidate();
}

// Item 3: borderless fullscreen on the monitor the window is on. The previous
// placement is saved first, so F11 / the title-bar button / Esc always return
// to the exact windowed (or maximized) geometry. The taskbar is covered while
// the window is topmost on the monitor rectangle and comes back on exit.
void App::toggleFullscreen() {
    if (!hwnd) return;
    if (!fullscreen) {
        fullscreenPlacement.length = sizeof(fullscreenPlacement);
        GetWindowPlacement(hwnd, &fullscreenPlacement);
        HMONITOR monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        MONITORINFO info{};
        info.cbSize = sizeof(info);
        if (!GetMonitorInfoW(monitor, &info)) return;
        fullscreen = true;
        maximized = false;
        const LONG_PTR style = GetWindowLongPtrW(hwnd, GWL_STYLE);
        SetWindowLongPtrW(hwnd, GWL_STYLE, (style & ~(WS_THICKFRAME | WS_CAPTION | WS_MAXIMIZEBOX)) | WS_POPUP);
        // Headless self-test: never reveal the hidden window on a fullscreen
        // toggle, so the test cannot pop over the user's desktop.
#ifdef ATC24_QA_BUILD
        const UINT showFlag = (qaSelfTest || qaHidden) ? 0 : SWP_SHOWWINDOW;
#else
        const UINT showFlag = SWP_SHOWWINDOW;
#endif
        SetWindowPos(hwnd, HWND_TOPMOST, info.rcMonitor.left, info.rcMonitor.top,
                     info.rcMonitor.right - info.rcMonitor.left,
                     info.rcMonitor.bottom - info.rcMonitor.top,
                     SWP_FRAMECHANGED | showFlag);
    } else {
        fullscreen = false;
        const LONG_PTR style = GetWindowLongPtrW(hwnd, GWL_STYLE);
        SetWindowLongPtrW(hwnd, GWL_STYLE, (style & ~WS_POPUP) | WS_THICKFRAME | WS_MAXIMIZEBOX);
#ifdef ATC24_QA_BUILD
        const UINT showFlag = (qaSelfTest || qaHidden) ? 0 : SWP_SHOWWINDOW;
#else
        const UINT showFlag = SWP_SHOWWINDOW;
#endif
        RECT target = fullscreenPlacement.rcNormalPosition;
        SetWindowPos(hwnd, HWND_NOTOPMOST, target.left, target.top, target.right - target.left,
                     target.bottom - target.top, SWP_FRAMECHANGED | showFlag);
        if (fullscreenPlacement.showCmd == SW_SHOWMAXIMIZED) {
#ifdef ATC24_QA_BUILD
            if (!qaSelfTest && !qaHidden) ShowWindow(hwnd, SW_SHOWMAXIMIZED);
#else
            ShowWindow(hwnd, SW_SHOWMAXIMIZED);
#endif
            maximized = true;
        }
    }
    RECT client{};
    GetClientRect(hwnd, &client);
    ui.resize((UINT)std::max<LONG>(1, client.right - client.left), (UINT)std::max<LONG>(1, client.bottom - client.top));
    invalidate();
    UpdateWindow(hwnd);
}

void App::handleKey(WPARAM key) {
    if (key == VK_F11) { toggleFullscreen(); return; }
    if (searchOpen) {
        if (key == VK_ESCAPE) { searchOpen = false; focusField = 0; invalidate(); }
        else if (key == VK_RETURN) { runSearchResult(searchIndex); }
        else if (key == VK_UP) {
            searchIndex = std::max(0, searchIndex - 1);
            invalidate();
        } else if (key == VK_DOWN) {
            searchIndex = std::min((int)searchActions.size() - 1, searchIndex + 1);
            if (searchIndex < 0) searchIndex = 0;
            invalidate();
        }
        return;
    }
    if (shortcutsOpen) {
        if (key == VK_ESCAPE) { shortcutsOpen = false; invalidate(); }
        return;
    }
    if (key == VK_ESCAPE && extras.routeDrawing) {
        extras.routeDrawing = false;
        extras.routeDraft.clear();
        toastMessage("Route drawing cancelled.");
        invalidate();
        return;
    }
    if (key == VK_ESCAPE && fullscreen && !settingsOpen && !chatOpen && !notepadOpen && !airportMenu) {
        toggleFullscreen();
        return;
    }
    if ((GetKeyState(VK_CONTROL) & 0x8000) != 0 && key == 'K') {
        handleAction("search:open");
        return;
    }
    // Reliable settings entry even if the bottom-right pill is covered.
    if (key == VK_F9) { handleAction("settings:open"); return; }
    if (focusField == 40) {
        if (key == VK_RETURN) {
            browseTo(browserAddress);
            return;
        }
        if (key == VK_ESCAPE) {
            browserAddress = browser.url();
            browserAddressEditing = false;
            focusField = 0;
            invalidate();
            return;
        }
        if (key == 'V' && (GetKeyState(VK_CONTROL) & 0x8000) != 0) {
            if (OpenClipboard(hwnd)) {
                if (HANDLE data = GetClipboardData(CF_UNICODETEXT)) {
                    if (const wchar_t* text = (const wchar_t*)GlobalLock(data)) {
                        for (size_t i = 0; text[i] && browserAddress.size() < 512; ++i) {
                            if (text[i] >= 32) browserAddress.push_back(text[i]);
                        }
                        GlobalUnlock(data);
                    }
                }
                CloseClipboard();
            }
            invalidate();
            return;
        }
    }
    if (focusField == 0 && pageOnly && key == 'R') {
        handleAction("nav:mode:radar");
        return;
    }
    if (focusField == 0) {
        if (key == VK_OEM_PLUS || key == VK_ADD) { zoomTo(steppedScopeRange(targetRange, 2.0f, true)); return; }
        if (key == VK_OEM_MINUS || key == VK_SUBTRACT) { zoomTo(steppedScopeRange(targetRange, 2.0f, false)); return; }
        if (key == VK_HOME) { panX = panY = 0.0f; panVelX = panVelY = 0.0f; zoomAnchorValid = false; zoomTo(20.0f); return; }
        if (key == VK_LEFT || key == VK_RIGHT || key == VK_UP || key == VK_DOWN) {
            const float step = 48.0f;
            if (key == VK_LEFT) panX += step;
            if (key == VK_RIGHT) panX -= step;
            if (key == VK_UP) panY += step;
            if (key == VK_DOWN) panY -= step;
            zoomAnchorValid = false;
            animationUntil = GetTickCount() + 120;
            invalidate();
            return;
        }
    }
    if (key == VK_ESCAPE) {
        // Escape closes the topmost transient surface, one step at a time,
        // exactly like the website's overlays and vector tool.
        if (!atisReportAirport.empty()) {
            atisReportAirport.clear();
            invalidate();
        } else if (focusField == 24) {
            focusField = 0;
            saveUiPrefs();
        } else if (focusField != 0) {
            focusField = 0;
        } else if (notepadOpen) {
            notepadOpen = false;
            saveUiPrefs();
        } else if (settingsOpen) {
            settingsOpen = false;
            settingsMenu.clear();
        } else if (airportMenu) {
            airportMenu = false;
        } else if (hdgAim) {
            hdgAim = false;
        } else if (hdgTool) {
            hdgTool = false;
        } else if (chatOpen) {
            chatOpen = false;
            saveUiPrefs();
        } else if (page == 22 && (pageOnly || split)) {
            handleAction("nav:radar");
            return;
        }
        invalidate();
        return;
    }
    if ((GetKeyState(VK_CONTROL) & 0x8000) != 0) {
        if (key == 'F') {
            focusField = 1;
            invalidate();
            return;
        }
        if (key == 'N') {
            handleAction("notepad:toggle");
            return;
        }
        if (key == 'G' || key == 'L') {
            chatOpen = true;
            chatLocal = key == 'L';
            scrollChat = 0.0f;
            focusField = 20;
            if (chatLocal) chatUnreadLocal = 0; else chatUnreadGlobal = 0;
            saveUiPrefs();
            invalidate();
            return;
        }
        if (key == 'M') {
            chatMuted = !chatMuted;
            saveUiPrefs();
            invalidate();
            return;
        }
    }
    if ((GetKeyState(VK_CONTROL) & 0x8000) != 0 && key == 'P') {
        predictedTrack = !predictedTrack;
        saveUiPrefs();
        toastMessage(predictedTrack ? "Predicted track on (2 min)" : "Predicted track off");
        invalidate();
        return;
    }
    if (key == VK_F5) {
        postCommand("status");
        postCommand("update:check");
        toastMessage("Refreshing feeds…");
    }
}

void App::zoomTo(float value, float anchorX, float anchorY) {
    // The website fits the whole map at the 20 NM ring (the fitted viewBox is
    // 40 NM across), so 20 NM range is the zoom-out ceiling; like
    // clampMapViewBoxWidth() on the fitted view, a further zoom-out clamps
    // here. The old radius/SCOPE_NM_UNITS ceiling clamped every zoom-out to
    // 9.87 NM at 1360x900 and made the 20 NM view unreachable after a wheel.
    // Zooming in goes down to MIN_SCOPE_RANGE_NM for ground work.
    const float maxRange = 20.0f;
    const float next = std::clamp(value, MIN_SCOPE_RANGE_NM, maxRange);
    if (anchorX < 0.0f || anchorY < 0.0f) {
        anchorX = radarScopeRect.valid() ? radarScopeRect.cx() : radarRect.cx();
        anchorY = radarScopeRect.valid() ? radarScopeRect.cy() : radarRect.cy();
    }
    float baseCx = 0.0f, baseCy = 0.0f, scale = 0.0f;
    if (scopeFrame(baseCx, baseCy, scale)) {
        zoomAnchorX = anchorX;
        zoomAnchorY = anchorY;
        zoomWorldX = (anchorX - (baseCx + panX)) / scale;
        zoomWorldY = (anchorY - (baseCy + panY)) / scale;
        zoomAnchorValid = true;
    }
    targetRange = next;
    animationUntil = GetTickCount() + 800;
    invalidate();
}

void App::groundZoomAt(float factor, float x, float y) {
    const LayoutAirport* layout = findAirportLayout(airport);
    if (!layout || layoutViewW <= 0.0f || !(factor > 0.0f)) return;
    const float baseW = layout->hasRadarView ? layout->radarW : layout->viewW;
    const float nextW = layoutViewW * factor;
    if (nextW < baseW * 0.18f || nextW > baseW * 9.0f) return;
    const float scale = std::min(layoutRect.w / std::max(0.001f, layoutViewW),
                                 layoutRect.h / std::max(0.001f, layoutViewH));
    const float rad = -layout->rotation * 3.14159265f / 180.0f;
    const float dx = (x - layoutRect.cx()) / std::max(0.001f, scale);
    const float dy = (y - layoutRect.cy()) / std::max(0.001f, scale);
    const float cx = layoutViewX + layoutViewW * 0.5f;
    const float cy = layoutViewY + layoutViewH * 0.5f;
    const float wx = cx + dx * std::cos(rad) - dy * std::sin(rad);
    const float wy = cy + dx * std::sin(rad) + dy * std::cos(rad);
    layoutViewW = nextW;
    layoutViewH = layoutViewH * factor;
    const float ndx = dx * factor;
    const float ndy = dy * factor;
    const float newCx = wx - (ndx * std::cos(rad) - ndy * std::sin(rad));
    const float newCy = wy - (ndx * std::sin(rad) + ndy * std::cos(rad));
    layoutViewX = newCx - layoutViewW * 0.5f;
    layoutViewY = newCy - layoutViewH * 0.5f;
    invalidate();
}

void App::groundZoomBy(float factor) {
    if (!layoutRect.valid()) return;
    groundZoomAt(factor, layoutRect.cx(), layoutRect.cy());
}

void App::wheel(float delta, float x, float y) {
    if (notepadOpen && notepadRect.contains(x, y)) {
        // A6: one wheel step/clamp (wheelScroll) for every scrolling surface.
        notepadScroll = wheelScroll(notepadScroll, notepadContentH, notepadViewH, delta);
        const float maxScroll = std::max(0.0f, notepadContentH - notepadViewH);
        notepadFollow = notepadScroll >= maxScroll - 0.5f;
        invalidate();
        return;
    }
    // The settings overlay owns the wheel while it is open. The website's
    // #settings-overlay scrolls its own body, so a pointer a few pixels outside
    // the panel (or over the header it is anchored to) still scrolls instead of
    // falling through and changing the scope range.
    if (settingsOpen) {
        scrollSettingsTarget = wheelScroll(scrollSettingsTarget, settingsContentH + 28.0f, settingsPanelRect.h, delta);
        animationUntil = GetTickCount() + 500;
        invalidate();
        return;
    }
    if (chatOpen && chatListRect.contains(x, y)) {
        // Chat is bottom-anchored (0 = newest). Invert into the shared
        // wheelScroll so wheel-up shows older messages with the same step.
        const float maxScroll = std::max(0.0f, chatContentH - chatViewH);
        scrollChat = maxScroll - wheelScroll(maxScroll - scrollChat, chatContentH, chatViewH, delta);
        invalidate();
        return;
    }
    if (page == 22 && (pageOnly || split) && layoutRect.contains(x, y)) {
        groundZoomAt(delta > 0.0f ? 0.9f : 1.1f, x, y);
        return;
    }
    if (page == 14 && (pageOnly || (split && x > splitterRect.x)) && contentRect.contains(x, y)) {
        scrollSettingsTarget = wheelScroll(scrollSettingsTarget, settingsContentH + 16.0f, contentRect.h, delta);
        animationUntil = GetTickCount() + 500;
        invalidate();
        return;
    }
    if (!selected.empty() && aircraftPanelRect.contains(x, y)) {
        // Match drawAircraftPanel exactly so the last row is reachable.
        const float maxScroll = std::max(0.0f, aircraftPanelContentH - (aircraftPanelRect.h - 28.0f));
        scrollAircraftTarget = std::clamp(scrollAircraftTarget - delta / 120.0f * 64.0f, 0.0f, maxScroll);
        animationUntil = GetTickCount() + 500;
        invalidate();
        return;
    }
    // The fixed board columns overflow sideways instead of shrinking, like
    // the website's overflow-x: auto overlays. Shift+wheel moves that axis.
    if (page == 1 && GetKeyState(VK_SHIFT) < 0 && contentRect.contains(x, y)) {
        const float amount = -delta / 120.0f * 64.0f;
        scrollBoardX = std::max(0.0f, scrollBoardX + amount);
        invalidate();
        return;
    }
    // Page 12 (Live traffic) scrolls its own list in split or page mode.
    if (page == 12 && ((split && x > splitterRect.x) || pageOnly) && contentRect.contains(x, y)) {
        scrollTraffic = wheelScroll(scrollTraffic, trafficContentH, trafficViewH, delta);
        invalidate();
        return;
    }
    // Page 17 OPS TRAFFIC scrolls its own list; 20 rows must all be reachable.
    if (page == 17 && extras.opsTab == 4 && ((split && x > splitterRect.x) || pageOnly)
        && contentRect.contains(x, y) && opsContentH > opsViewH) {
        scrollOps = wheelScroll(scrollOps, opsContentH, opsViewH, delta);
        invalidate();
        return;
    }
    // Page 24 (Airport overview) scrolls its own content in split or page mode.
    if (page == 24 && ((split && x > splitterRect.x) || pageOnly) && contentRect.contains(x, y)) {
        scrollAirport = wheelScroll(scrollAirport, airportContentH, airportViewH, delta);
        invalidate();
        return;
    }
    if (split && x > splitterRect.x && y > contentRect.y) {
        float amount = -delta / 120.0f * 64.0f;
        if (page == 0) scrollAtis = std::max(0.0f, scrollAtis + amount);
        else if (page == 1) scrollBoard = std::max(0.0f, scrollBoard + amount);
        else if (page == 4) scrollReplay = std::max(0.0f, scrollReplay + amount);
        else if (page == 3) scrollPlanner = std::max(0.0f, scrollPlanner + amount);
        else if (page == 5) scrollStatus = std::max(0.0f, scrollStatus + amount);
        else if (page == 6) scrollGuide = std::max(0.0f, scrollGuide + amount);
        else if (page == 7) scrollUpdates = std::max(0.0f, scrollUpdates + amount);
        else if (page == 16) scrollRadarTools = std::max(0.0f, scrollRadarTools + amount);
        else if (page == 11) extras.scrollRoutes = std::max(0.0f, extras.scrollRoutes - amount / 64.0f);
        invalidate();
    } else if (radarRect.contains(x, y)) {
        // The website applies a fixed 10% step per notch (main.js wheel:
        // 1 - zoomIntensity for wheel-up, 1 + zoomIntensity for wheel-down).
        // The native scope used a flat 2 NM step, so one notch moved the view
        // by a different amount at every range and never felt like the browser.
        wheelAccum += delta / 120.0f;
        if (std::fabs(wheelAccum) >= 0.10f) {
            const float factor = wheelAccum > 0.0f ? 0.9f : 1.1f;
            zoomTo(targetRange * factor, x, y);
            wheelAccum = 0.0f;
        }
    }
}

void App::togglePinnedAt(float x, float y) {
    for (auto it = pinHits.rbegin(); it != pinHits.rend(); ++it) {
        if (!it->rect.contains(x, y)) continue;
        if (it->id.rfind("pin:", 0) != 0) return;
        const std::string key = it->id.substr(4);
        if (pinned.count(key)) {
            pinned.erase(key);
        } else {
            pinned.insert(key);
        }
        invalidate();
        return;
    }
}

// 8.7.5: data-block dragging. The block is kept as a screen-pixel offset from
// its own aircraft, so it follows the target while the scope is panned or
// zoomed, and the automatic layout treats it as locked (the website's
// dataset.userOffset rule).
void App::beginLabelDrag(const std::string& key, float x, float y) {
    if (key.empty()) return;
    auto placement = autoLabelPlacements.find(key);
    if (placement == autoLabelPlacements.end()) return;
    labelDrag.active = true;
    labelDrag.key = key;
    labelDrag.startMouseX = x;
    labelDrag.startMouseY = y;
    labelDrag.startDX = placement->second.drawDX;
    labelDrag.startDY = placement->second.drawDY;
    labelDrag.moved = false;
}

void App::dragLabelTo(float x, float y) {
    if (!labelDrag.active) return;
    // A press that stays within a few pixels is a click, not a drag. Moving the
    // offset only after the threshold means a shaky click cannot lock the tag
    // away from its automatic place.
    // The same 5 px the window uses to tell a click from a scope drag.
    if (std::abs(x - labelDrag.startMouseX) + std::abs(y - labelDrag.startMouseY) <= 5.0f) return;
    labelDrag.moved = true;
    userLabelOffsets[labelDrag.key] = {
        labelDrag.startDX + (x - labelDrag.startMouseX),
        labelDrag.startDY + (y - labelDrag.startMouseY),
    };
    invalidate();
}

void App::finishLabelDrag() {
    if (!labelDrag.active) return;
    const bool moved = labelDrag.moved;
    const std::string key = labelDrag.key;
    labelDrag = LabelDragState{};
    if (!moved) {
        // A press that never moved the tag is the website's tag click: open
        // the aircraft panel, exactly as clicking the symbol does.
        handleAction("ac:" + key);
        return;
    }
    invalidate();
}

void App::resetLabelLayout() {
    userLabelOffsets.clear();
    autoLabelPlacements.clear();
    labelDrag = LabelDragState{};
    invalidate();
}

} // namespace atc
