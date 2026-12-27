#include "app_internal.h"

namespace atc {
using namespace app_detail;

void App::create(HWND window) {
    hwnd = window;
    if (!ui.init(window)) {
        MessageBoxW(window, L"Direct2D could not be initialized. Windows 10 or later is required.",
                    L"ATC24 Radar", MB_ICONERROR);
        return;
    }
    // Appearance is a user setting, not a build-time choice: read it once at
    // startup. The Suggested theme is offered once; nothing changes by itself.
    // A choice is saved only when the controller picks Use or Keep.
    std::wstring savedTheme = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"Theme");
    if (!savedTheme.empty()) {
        try { theme = std::clamp(std::stoi(savedTheme), 0, 4); } catch (...) { theme = 1; }
    }
    std::wstring savedSplit = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"Split");
    split = savedSplit == L"1";
    pageOnly = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"PageOnly") == L"1";
    if (pageOnly) split = true;
    std::wstring savedRatio = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"SplitRatio");
    if (!savedRatio.empty()) {
        try { splitRatio = std::clamp(std::stof(savedRatio), 0.30f, 0.70f); } catch (...) {}
    }
    backgroundUpdates = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"BackgroundUpdates") == L"1";
    std::wstring savedTutorial = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"TutorialProgress");
    if (!savedTutorial.empty()) {
        try { tutorialProgress = std::max(0, std::stoi(savedTutorial)); } catch (...) { tutorialProgress = 0; }
    }
    loadUiPrefs();
    loadWatchlist();
    loadExtras();
    // v10.0.0 replay parity: start the global selector on the local date and
    // hour, exactly like the website's "now" default. Both fields stay
    // editable; an empty field falls back to the server default.
    {
        std::time_t now = std::time(nullptr);
        std::tm local{};
        localtime_s(&local, &now);
        char dateBuf[16] = {};
        std::snprintf(dateBuf, sizeof(dateBuf), "%04d-%02d-%02d", local.tm_year + 1900, local.tm_mon + 1, local.tm_mday);
        replayDate = dateBuf;
        char hourBuf[4] = {};
        std::snprintf(hourBuf, sizeof(hourBuf), "%02d", local.tm_hour);
        replayHour = hourBuf;
        replayMinute = "00";
    }
    parity.sessionStartedAt = (long long)std::time(nullptr);
    if (teamWindow) joinTeam();
    introSuppressed = !regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"Page").empty() ||
                      !regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"TutorialProgress").empty() ||
                      !regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"Station").empty() ||
                      !regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"Theme").empty();
    {
        // A first launch and a version change both get the short "what's new"
        // card once. The key is written only when the card is closed, so a crash
        // does not hide the notes forever; a close without an answer keeps it.
        const std::wstring seen = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"UxWhatsNewSeen");
        whatsNewPending = seen != APP_VERSION;
    }
    // An update must never change the controller's look on its own. Offer the
    // Suggested theme once and keep every current value until the user chooses.
    // The theme offer belongs to the release that introduced the Suggested
    // look (SUGGESTED_AUTO_VERSION), not to every later version. Bumping the
    // app must not ask a controller to choose a theme again.
    themeOfferPending = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"UxThemeOfferSeen") != SUGGESTED_AUTO_VERSION;
    // ATC24Browser is optional at runtime: if WebView2 is missing, this records
    // an error that the BROWSER page shows instead of blocking the radar.
    // The hidden QA self-test skips WebView2 entirely: a child HWND cannot
    // appear in offscreen frames, and the ground split then exercises the
    // native Direct2D chart instead of hiding it behind browser.groundPageActive().
#ifdef ATC24_QA_BUILD
    if (!qaSelfTest)
#endif
    browser.init(window, joinPath(dataDir(), L"WebView2"));
    palette::apply(surfaceMode(1));
    registerProtocol(exePath());
    rpcClientId = desktopDiscordClientId();
    if (rpcClientId.empty()) rpcStatus = "not configured";
    startWorker();
    SetTimer(window, TIMER_TICK, 120, nullptr);
    // The feed only changes once a second; the scope still has to glide at a
    // screen refresh rate, which is what this timer is for.
    SetTimer(window, TIMER_FRAME, 16, nullptr);

    // The updater is a separate process by design. If it is already running its
    // own single-instance guard keeps this launch cheap.
    std::wstring updater = joinPath(appDir(), L"ATC24RadarUpdater.exe");
    bool startUpdater = fileExists(updater);
#ifdef ATC24_QA_BUILD
    if (qaSelfTest) startUpdater = false;
#endif
    if (startUpdater) {
        STARTUPINFOW startup{};
        startup.cb = sizeof(startup);
        PROCESS_INFORMATION process{};
        std::wstring command = L"\"" + updater + L"\" --background";
        if (CreateProcessW(nullptr, command.data(), nullptr, nullptr, FALSE, 0, nullptr,
                           appDir().c_str(), &startup, &process)) {
            CloseHandle(process.hThread);
            CloseHandle(process.hProcess);
        }
    }
}

void App::shutdown() {
    // D17: one position-history entry per session, written before the worker
    // and window are torn down. The END SESSION button uses the same guard.
    recordPositionSession();
    if (parity.teamJoined) leaveTeam();
    // Persist the local-only surfaces (notepad, station, split) before the
    // window and its worker are torn down. Every interactive setting already
    // saves on change; this catches text still in the notepad when the app is
    // closed with the window button.
    saveUiPrefs();
    running = false;
    {
        std::lock_guard<std::mutex> lock(commandMutex);
        commands.clear();
    }
    stopLiveFeed();
    if (worker.joinable()) worker.join();
    if (rpc) {
        rpc->stop();
        delete rpc;
        rpc = nullptr;
    }
    browser.shutdown();
    saveCentreRoutes();
    saveSkyArt();
    savePlannerSession();
    ui.shutdown();
}

namespace {
LRESULT CALLBACK windowProc(HWND hwnd, UINT message, WPARAM wParam, LPARAM lParam) {
    App* app = g_app;
    switch (message) {
        case WM_APP_BROWSER_RESTART: {
            auto* url = reinterpret_cast<std::wstring*>(lParam);
            if (app && url) {
                // A connection-level failure leaves the browser process holding
                // the old proxy/DNS state; rebuild it and retry after the
                // NavigationCompleted callback has returned. Ignore a queued
                // recovery if a later navigation already succeeded.
                if (app->browser.navigationFailed() && app->browser.failedUrl() == *url) {
                    app->browser.restartTo(*url);
                    app->invalidate();
                }
                delete url;
            }
            return 0;
        }
        case WM_APP_BROWSER_BLOCK:
        case WM_APP_BROWSER_INVALID: {
            auto* url = reinterpret_cast<std::wstring*>(lParam);
            if (app && url) {
                // Never bounce our own NavigateToString document back into
                // showBlocked(): that feedback loop spammed browser.log.
                if (url->rfind(L"data:text/html", 0) == 0) {
                    delete url;
                    return 0;
                }
                app->browserAddress = *url;
                app->browserAddressEditing = false;
                app->focusField = 0;
                if (message == WM_APP_BROWSER_INVALID) {
                    app->browser.showBlocked(*url, L"Only HTTP and HTTPS addresses can be opened in ATC24Browser.");
                } else {
                    app->browser.showBlocked(*url);
                }
                app->invalidate();
            }
            delete url;
            return 0;
        }
        case WM_APP_BROWSER_FOCUS:
            if (app) {
                app->focusField = 0;
                app->browserAddressEditing = false;
                app->invalidate();
            }
            return 0;
        case WM_APP_BROWSER_READY:
            if (app) {
                // The shared ground page has installed its message listener.
                // Reset the throttle so the next draw pushes the current
                // snapshot immediately instead of waiting for a data change.
                app->groundTrafficDataAt = -1;
                app->groundTrafficPushAt = 0;
                app->groundTrafficPageActive = false;
                app->invalidate();
            }
            return 0;
        case WM_APP_BROWSER_CLOSE:
            if (app) {
                if (app->page == 22 && (app->pageOnly || app->split)) {
                    app->handleAction("nav:radar");
                } else {
                    app->browserViewRect = {};
                    app->invalidate();
                }
                // Reset the one-message latch after every close so reopening
                // the split and pressing CLOSE/Esc works again.
                app->browser.resetGroundClose();
            }
            return 0;
        case WM_NCCALCSIZE:
            if (wParam == TRUE) return 0;
            break;
        case WM_NCHITTEST: {
            if (!app) break;
            POINT cursor{GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam)};
            POINT gearClient = cursor; ScreenToClient(hwnd, &gearClient);
            const float gearScale = app->ui.scale() > 0.0f ? app->ui.scale() : 1.0f;
            if (app->settingsGearRect.contains((float)gearClient.x / gearScale,
                                               (float)gearClient.y / gearScale)) return HTCLIENT;
            // Fullscreen has no drag borders: every pixel reaches the app.
            if (app->fullscreen) return HTCLIENT;
            RECT window{};
            GetWindowRect(hwnd, &window);
            const int border = 6;
            bool left = cursor.x < window.left + border;
            bool right = cursor.x >= window.right - border;
            bool top = cursor.y < window.top + border;
            bool bottom = cursor.y >= window.bottom - border;
            if (top && left) return HTTOPLEFT;
            if (top && right) return HTTOPRIGHT;
            if (bottom && left) return HTBOTTOMLEFT;
            if (bottom && right) return HTBOTTOMRIGHT;
            if (left) return HTLEFT;
            if (right) return HTRIGHT;
            if (top) return HTTOP;
            if (bottom) return HTBOTTOM;
            return HTCLIENT;
        }
        case WM_GETMINMAXINFO: {
            MINMAXINFO* info = (MINMAXINFO*)lParam;
            UINT dpi = GetDpiForWindow(hwnd);
            if (dpi == 0) dpi = 96;
            info->ptMinTrackSize.x = MulDiv(1100, dpi, 96);
            info->ptMinTrackSize.y = MulDiv(700, dpi, 96);
            return 0;
        }
        case WM_DPICHANGED: {
            const RECT* suggested = (const RECT*)lParam;
            if (suggested) {
                SetWindowPos(hwnd, nullptr, suggested->left, suggested->top,
                             suggested->right - suggested->left, suggested->bottom - suggested->top,
                             SWP_NOZORDER | SWP_NOACTIVATE);
            }
            if (app) {
                RECT client{};
                GetClientRect(hwnd, &client);
                app->ui.resize((UINT)(client.right - client.left), (UINT)(client.bottom - client.top));
                app->invalidate();
            }
            return 0;
        }
        case WM_SIZE:
            if (app) {
                app->ui.resize(LOWORD(lParam), HIWORD(lParam));
                app->invalidate();
            }
            return 0;
        case WM_PAINT: {
            PAINTSTRUCT paint{};
            HDC dc = BeginPaint(hwnd, &paint);
            (void)dc;
            // Item 1: the queued paint is being served now; an invalidate()
            // issued from draw() (animation, layout change) queues the next one.
            if (app) app->paintPending = false;
            if (app && app->ui.begin()) {
                app->draw();
                app->ui.end();
            }
            EndPaint(hwnd, &paint);
            return 0;
        }
        case WM_ERASEBKGND:
            return 1;
        case WM_TIMER:
            if (app && wParam == TIMER_TICK) app->tick();
            else if (app && wParam == TIMER_FRAME) app->frame();
            return 0;
        case WM_MOUSEACTIVATE:
            // A real click on an inactive window activates it and still counts
            // as a click on the control underneath (never swallow it).
            return MA_ACTIVATE;
        case WM_CAPTURECHANGED:
            // Item 1: if capture moves to another window (alt-tab, a WebView2
            // child focus change, a system dialog) clear every drag state so a
            // stale "dragging" flag can never eat the next button click.
            if (app && hwnd && (HWND)lParam != hwnd) {
                app->draggingRadar = false;
                app->draggingSplit = false;
                app->aircraftPanelGripDown = false;
                app->aircraftPanelDragging = false;
                app->draggingSettingsScroll = false;
                app->draggingTrafficScroll = false;
                app->draggingOpsScroll = false;
                app->draggingAirportScroll = false;
                app->draggingChatScroll = false;
                app->draggingNotepadScroll = false;
                app->draggingSlider.clear();
                app->layoutDragging = false;
                app->settingsGearPressed = false;
                const bool labelWasActive = app->labelDrag.active;
                if (labelWasActive) app->finishLabelDrag();
                app->mouseDown = false;
            }
            return 0;
        case WM_MOUSEMOVE: {
            if (!app) break;
            const float s = app->ui.scale() > 0.0f ? app->ui.scale() : 1.0f;
            app->mouseX = (float)GET_X_LPARAM(lParam) / s;
            app->mouseY = (float)GET_Y_LPARAM(lParam) / s;
            if (app->fpDragging) {
                app->fpRect.x = app->mouseX - app->fpDragDx;
                app->fpRect.y = app->mouseY - app->fpDragDy;
                app->fpClampRect();
                app->invalidate();
                return 0;
            }
            if (app->aircraftPanelGripDown) {
                if (!app->aircraftPanelDragging &&
                    std::abs(app->mouseX - app->aircraftPanelDownX) + std::abs(app->mouseY - app->aircraftPanelDownY) > 4.0f) {
                    app->aircraftPanelDragging = true;
                    app->aircraftPanelFloating = true;
                    app->aircraftPanelCollapsed = false;
                }
                if (app->aircraftPanelDragging) {
                    const Rect area = app->radarOverlayRect.valid() ? app->radarOverlayRect : app->radarRect;
                    const float w = app->aircraftPanelRect.w;
                    const float h = 80.0f;
                    float nx = app->mouseX - app->aircraftPanelDragDx;
                    float ny = app->mouseY - app->aircraftPanelDragDy;
                    nx = std::clamp(nx, area.x, std::max(area.x, area.right() - w));
                    ny = std::clamp(ny, area.y, std::max(area.y, area.bottom() - h));
                    app->aircraftPanelX = nx;
                    app->aircraftPanelY = ny;
                    app->invalidate();
                    UpdateWindow(hwnd);
                }
                return 0;
            }
            if (app->layoutDragging) {
                const LayoutAirport* layout = findAirportLayout(app->airport);
                const float scale = layout ? std::min(app->layoutRect.w / std::max(0.001f, app->layoutViewW),
                                                      app->layoutRect.h / std::max(0.001f, app->layoutViewH)) : 0.0f;
                if (layout && scale > 0.0f) {
                    const float dx = (app->mouseX - app->layoutDragX) / scale;
                    const float dy = (app->mouseY - app->layoutDragY) / scale;
                    // Turn 23: inverse of the shared camera (rot Z, fit, flip,
                    // rotateX foreshorten; perspective at the stage centre is 1)
                    // via the same helper the web remapPointer uses.
                    const float camRotDeg = layout->rotation + (float)app->groundRot;
                    const float camFit = App::groundCameraFit(app->layoutRect.w, app->layoutRect.h, camRotDeg, app->groundTilt);
                    float rx = 0.0f, ry = 0.0f;
                    App::groundUnprojectDelta(dx, dy, camRotDeg, app->groundTilt, app->groundFlip, camFit, rx, ry);
                    app->layoutViewX -= rx;
                    app->layoutViewY -= ry;
                    app->layoutDragX = app->mouseX;
                    app->layoutDragY = app->mouseY;
                    app->invalidate();
                    UpdateWindow(hwnd);
                }
                return 0;
            }
            if (app->labelDrag.active && app->mouseDown) {
                app->dragLabelTo(app->mouseX, app->mouseY);
                return 0;
            }
            if (app->draggingSettingsScroll) {
                app->scrollSettings = App::scrollbarValueForY(app->settingsScrollTrack, app->mouseY, app->settingsContentH + 28.0f, app->settingsPanelRect.h);
                app->scrollSettingsTarget = app->scrollSettings;
                app->invalidate();
            } else if (app->draggingTrafficScroll) {
                app->scrollTraffic = App::scrollbarValueForY(app->trafficScrollTrack, app->mouseY, app->trafficContentH, app->trafficViewH);
                app->invalidate();
            } else if (app->draggingOpsScroll) {
                app->scrollOps = App::scrollbarValueForY(app->opsScrollTrack, app->mouseY, app->opsContentH, app->opsViewH);
                app->invalidate();
            } else if (app->draggingAirportScroll) {
                app->scrollAirport = App::scrollbarValueForY(app->airportScrollTrack, app->mouseY, app->airportContentH, app->airportViewH);
                app->invalidate();
            } else if (app->draggingChatScroll) {
                const float chatMax = std::max(0.0f, app->chatContentH - app->chatViewH);
                app->scrollChat = std::clamp(chatMax - App::scrollbarValueForY(app->chatScrollTrack, app->mouseY, app->chatContentH, app->chatViewH), 0.0f, chatMax);
                app->invalidate();
            } else if (app->draggingNotepadScroll) {
                app->notepadScroll = App::scrollbarValueForY(app->notepadScrollTrack, app->mouseY, app->notepadContentH, app->notepadViewH);
                app->notepadFollow = app->notepadScroll >= std::max(0.0f, app->notepadContentH - app->notepadViewH) - 0.5f;
                app->invalidate();
            } else if (app->draggingSplit) {
                float ratio = (app->mouseX - app->contentRect.x) / std::max(1.0f, app->contentRect.w);
                app->splitRatio = std::clamp(ratio, 0.30f, 0.70f);
                app->invalidate();
            } else if (app->mouseDown && !app->draggingSlider.empty()) {
                app->handleAction(app->draggingSlider);
            } else if (app->mouseDown && app->draggingRadar) {
                float dx = app->mouseX - app->downX;
                float dy = app->mouseY - app->downY;
                if (std::abs(dx) + std::abs(dy) > 4) {
                    const DWORD now = GetTickCount();
                    const float dt = (float)std::max<DWORD>(1, now - app->panLastAt);
                    app->panVelX = app->panVelX * 0.55f + (dx * 16.0f / dt) * 0.45f;
                    app->panVelY = app->panVelY * 0.55f + (dy * 16.0f / dt) * 0.45f;
                    app->panLastAt = now;
                    app->panX += dx;
                    app->panY += dy;
                    app->downX = app->mouseX;
                    app->downY = app->mouseY;
                    app->invalidate();
                    // Force the scope frame out now. A stream of mouse moves
                    // can otherwise starve the low-priority WM_PAINT and make
                    // the pane being dragged look frozen.
                    UpdateWindow(hwnd);
                }
            } else {
                app->invalidate();
            }
            return 0;
        }
        case WM_LBUTTONDBLCLK: {
            if (!app) break;
            const float s = app->ui.scale() > 0.0f ? app->ui.scale() : 1.0f;
            const float x = (float)GET_X_LPARAM(lParam) / s;
            const float y = (float)GET_Y_LPARAM(lParam) / s;
            for (const auto& hit : app->hits) {
                if (hit.id == "acpanel:grip" && hit.rect.contains(x, y)) {
                    if (app->aircraftPanelFloating) {
                        app->aircraftPanelFloating = false;
                        app->aircraftPanelX = 0.0f;
                        app->aircraftPanelY = 0.0f;
                        app->aircraftPanelCollapsed = false;
                    } else {
                        app->aircraftPanelCollapsed = !app->aircraftPanelCollapsed;
                    }
                    app->invalidate();
                    return 0;
                }
            }
            bool onAircraft = false;
            for (const auto& hit : app->hits) {
                if (hit.rect.contains(x, y) &&
                    (hit.id.rfind("ac:", 0) == 0 || hit.id.rfind("label:", 0) == 0)) {
                    onAircraft = true;
                    break;
                }
            }
            if (!onAircraft && app->radarRect.contains(x, y)) {
                // Website behaviour: two clicks on the scope close the aircraft
                // panel. A single click must never do it (it is how the scope
                // is panned). With no panel open the old double-click zoom
                // reset is kept.
                if (!app->selected.empty()) {
                    app->handleAction("ac:close");
                } else {
                    app->panX = app->panY = 0.0f;
                    app->panVelX = app->panVelY = 0.0f;
                    app->zoomAnchorValid = false;
                    app->zoomTo(20.0f);
                }
            }
            return 0;
        }
        case WM_LBUTTONDOWN: {
            if (!app) break;
            // A click on the native toolbar must take keyboard focus back from
            // the WebView2 child, or the address field would draw a caret but
            // never receive WM_CHAR. The hidden self-test never takes focus.
#ifdef ATC24_QA_BUILD
            if (!app->qaSelfTest && !app->qaHidden) SetFocus(hwnd);
#else
            SetFocus(hwnd);
#endif
            const float s = app->ui.scale() > 0.0f ? app->ui.scale() : 1.0f;
            app->mouseDown = true;
            app->pressedAction.clear();
            app->downX = (float)GET_X_LPARAM(lParam) / s;
            app->downY = (float)GET_Y_LPARAM(lParam) / s;
            app->mouseX = app->downX;
            app->mouseY = app->downY;
            for (auto it = app->hits.rbegin(); it != app->hits.rend(); ++it) {
                if (it->id == "acpanel:grip" && it->rect.contains(app->mouseX, app->mouseY)) {
                    app->aircraftPanelGripDown = true;
                    app->aircraftPanelDragging = false;
                    app->aircraftPanelDownX = app->mouseX;
                    app->aircraftPanelDownY = app->mouseY;
                    app->aircraftPanelDragDx = app->mouseX - app->aircraftPanelRect.x;
                    app->aircraftPanelDragDy = app->mouseY - app->aircraftPanelRect.y;
                    app->aircraftPanelX = app->aircraftPanelRect.x;
                    app->aircraftPanelY = app->aircraftPanelRect.y;
                    SetCapture(hwnd);
                    return 0;
                }
            }
            // Turn 27: the Flight Plan title bar owns the press (drag), above
            // the scope pan and the aircraft underneath.
            for (auto it = app->hits.rbegin(); it != app->hits.rend(); ++it) {
                if (it->id == "fp:drag" && it->rect.contains(app->mouseX, app->mouseY)) {
                    app->fpDragging = true;
                    app->fpDragDx = app->mouseX - app->fpRect.x;
                    app->fpDragDy = app->mouseY - app->fpRect.y;
                    SetCapture(hwnd);
                    return 0;
                }
            }
            if (app->extras.routeDrawing && app->radarRect.contains(app->mouseX, app->mouseY)) {
                // A data block owns its click, like the website: drawing only
                // appends on empty map. Otherwise a route would steal selection.
                bool onAircraft = false;
                for (const auto& hit : app->hits) {
                    if (hit.rect.contains(app->mouseX, app->mouseY) && hit.id.rfind("ac:", 0) == 0) {
                        onAircraft = true;
                        break;
                    }
                }
                double wx = 0.0, wy = 0.0;
                if (!onAircraft && app->scopeToWorld(app->mouseX, app->mouseY, wx, wy) && app->extras.routeDraft.size() < 64) {
                    app->extras.routeDraft.push_back({(float)wx, (float)wy});
                    app->toastMessage(std::to_string(app->extras.routeDraft.size()) + " point(s) - FINISH on the Centre page to save.");
                    app->invalidate();
                    return 0;
                }
            }
            // Turn 25: with the ground view as ONE full-window panel, layoutRect
            // lies under the bar dropdowns (airport menu at y=52.., TOOLS sheet
            // at y=46..120). An open dropdown owns the press: do not start a
            // chart pan under it (it used to swallow airport:IBTH on page 22).
            const bool topOverlayOpen = app->airportMenu || app->toolsOpen || app->searchOpen || app->shortcutsOpen;
            if (app->page == 22 && !topOverlayOpen && app->layoutRect.contains(app->mouseX, app->mouseY)) {
                app->layoutDragging = true;
                app->layoutDragX = app->mouseX;
                app->layoutDragY = app->mouseY;
                app->panVelX = app->panVelY = 0.0f;
                SetCapture(hwnd);
                return 0;
            }
            if (app->settingsGearRect.contains(app->mouseX, app->mouseY)) {
                app->settingsGearPressed = true;
                app->handleAction("settings:open");
                return 0;
            }
            if (app->splitterRect.contains(app->mouseX, app->mouseY)) {
                app->draggingSplit = true;
                SetCapture(hwnd);
                return 0;
            }
            for (auto it = app->hits.rbegin(); it != app->hits.rend(); ++it) {
                if (!it->rect.contains(app->mouseX, app->mouseY) || it->id != "settings:scroll") continue;
                app->draggingSettingsScroll = true;
                app->scrollSettings = App::scrollbarValueForY(app->settingsScrollTrack, app->mouseY, app->settingsContentH + 28.0f, app->settingsPanelRect.h);
                app->scrollSettingsTarget = app->scrollSettings;
                SetCapture(hwnd);
                app->invalidate();
                return 0;
            }
            // Interactive page scrollbars (Live traffic, Airport overview):
            // pressing the track jumps the scroll to that point and captures
            // the mouse, so dragging keeps the pane under the pointer.
            for (auto it = app->hits.rbegin(); it != app->hits.rend(); ++it) {
                if (!it->rect.contains(app->mouseX, app->mouseY)) continue;
                const bool trafficBar = it->id == "traffic:scroll";
                const bool overviewBar = it->id == "airport:scroll";
                const bool opsBar = it->id == "ops:scroll";
                const bool chatBar = it->id == "chat:scroll";
                const bool notepadBar = it->id == "notepad:scroll";
                // Topmost hit wins: a button drawn above the scrollbar strip
                // (e.g. the notepad close dot inside the track rect) must not
                // lose its press to the scrollbar drag below it.
                if (!trafficBar && !overviewBar && !opsBar && !chatBar && !notepadBar) break;
                if (trafficBar) {
                    app->draggingTrafficScroll = true;
                    app->scrollTraffic = App::scrollbarValueForY(app->trafficScrollTrack, app->mouseY, app->trafficContentH, app->trafficViewH);
                } else if (opsBar) {
                    app->draggingOpsScroll = true;
                    app->scrollOps = App::scrollbarValueForY(app->opsScrollTrack, app->mouseY, app->opsContentH, app->opsViewH);
                } else if (overviewBar) {
                    app->draggingAirportScroll = true;
                    app->scrollAirport = App::scrollbarValueForY(app->airportScrollTrack, app->mouseY, app->airportContentH, app->airportViewH);
                } else if (chatBar) {
                    app->draggingChatScroll = true;
                    const float chatMax = std::max(0.0f, app->chatContentH - app->chatViewH);
                    app->scrollChat = std::clamp(chatMax - App::scrollbarValueForY(app->chatScrollTrack, app->mouseY, app->chatContentH, app->chatViewH), 0.0f, chatMax);
                } else {
                    app->draggingNotepadScroll = true;
                    app->notepadScroll = App::scrollbarValueForY(app->notepadScrollTrack, app->mouseY, app->notepadContentH, app->notepadViewH);
                    app->notepadFollow = app->notepadScroll >= std::max(0.0f, app->notepadContentH - app->notepadViewH) - 0.5f;
                }
                SetCapture(hwnd);
                app->invalidate();
                return 0;
            }
            for (auto it = app->hits.rbegin(); it != app->hits.rend(); ++it) {
                if (it->rect.contains(app->mouseX, app->mouseY) && it->id.rfind("settings:slide:", 0) == 0) {
                    app->draggingSlider = it->id;
                    app->handleAction(it->id);
                    SetCapture(hwnd);
                    return 0;
                }
            }
            // A press on a data block starts a tag drag, not a scope pan.
            // With an overlay open the block underneath is not a target.
            if (!app->settingsOpen && !app->notepadOpen &&
                !app->chatPanelRect.contains(app->mouseX, app->mouseY) &&
                !app->chatToggleRect.contains(app->mouseX, app->mouseY)) {
                for (auto it = app->hits.rbegin(); it != app->hits.rend(); ++it) {
                    if (!it->rect.contains(app->mouseX, app->mouseY) || it->id.rfind("label:", 0) != 0) continue;
                    app->beginLabelDrag(it->id.substr(6), app->mouseX, app->mouseY);
                    if (app->labelDrag.active) {
                        SetCapture(hwnd);
                        app->invalidate();
                        return 0;
                    }
                }
            }
            bool control = false;
            for (const auto& hit : app->hits) {
                if (hit.rect.contains(app->mouseX, app->mouseY) &&
                    (hit.id.rfind("window:", 0) == 0 || hit.id.rfind("field:", 0) == 0 ||
                     hit.id.rfind("disabled:", 0) == 0 || hit.id.rfind("stats:", 0) == 0 ||
                     hit.id.rfind("tools:", 0) == 0 || hit.id == "nav:account" ||
                     hit.id == "nav:tools" || hit.id == "nav:page:22" || hit.id == "time:toggle" ||
                     hit.id == "airport:menu" || hit.id == "find:callsign" || hit.id == "alerts:mute" ||
                     hit.id == "open:airport-overview" ||
                     hit.id == "signin" || hit.id == "settings:open")) {
                    control = true;
                    break;
                }
            }
#ifdef ATC24_QA_BUILD
            const bool qaHiddenWindow = app->qaSelfTest || app->qaHidden;
#else
            const bool qaHiddenWindow = app->qaHidden;
#endif
            if (!control && !qaHiddenWindow && app->mouseY < 46 && app->mouseX < (float)app->ui.width() - 192) {
                ReleaseCapture();
                SendMessageW(hwnd, WM_NCLBUTTONDOWN, HTCAPTION, 0);
                return 0;
            }
            // Item 1: remember the control under the pointer at press time.
            // WM_LBUTTONUP resolves the action at the release point first and
            // falls back to this, so a click still fires when the hit list was
            // rebuilt between press and release (hover, new frame, toast).
            for (auto it = app->hits.rbegin(); it != app->hits.rend(); ++it) {
                if (it->rect.contains(app->mouseX, app->mouseY)) {
                    app->pressedAction = it->id;
                    break;
                }
            }
            if (app->pressedAction.rfind("disabled:", 0) == 0) app->pressedAction.clear();
            if (app->radarRect.contains(app->mouseX, app->mouseY) &&
                !app->chatPanelRect.contains(app->mouseX, app->mouseY) &&
                !app->chatToggleRect.contains(app->mouseX, app->mouseY)) {
                app->draggingRadar = true;
                app->zoomAnchorValid = false;
                app->panVelX = app->panVelY = 0.0f;
                app->panLastAt = GetTickCount();
                SetCapture(hwnd);
            }
            return 0;
        }
        case WM_LBUTTONUP: {
            if (!app) break;
            const float s = app->ui.scale() > 0.0f ? app->ui.scale() : 1.0f;
            float x = (float)GET_X_LPARAM(lParam) / s;
            float y = (float)GET_Y_LPARAM(lParam) / s;
            bool moved = std::abs(x - app->downX) + std::abs(y - app->downY) > 5;
            if (app->aircraftPanelGripDown) {
                app->aircraftPanelGripDown = false;
                if (app->aircraftPanelDragging) {
                    app->aircraftPanelDragging = false;
                    if (app->aircraftPanelFloating && app->radarOverlayRect.valid() &&
                        app->aircraftPanelX + app->aircraftPanelRect.w >= app->radarOverlayRect.right() - 28.0f) {
                        app->aircraftPanelFloating = false;
                        app->aircraftPanelX = 0.0f;
                        app->aircraftPanelY = 0.0f;
                    }
                } else {
                    app->aircraftPanelCollapsed = !app->aircraftPanelCollapsed;
                }
                app->mouseDown = false;
                ReleaseCapture();
                app->invalidate();
                return 0;
            }
            if (app->fpDragging) {
                app->fpDragging = false;
                app->mouseDown = false;
                ReleaseCapture();
                app->invalidate();
                return 0;
            }
            if (app->layoutDragging) {
                app->layoutDragging = false;
                app->mouseDown = false;
                ReleaseCapture();
                app->invalidate();
                return 0;
            }
            if (app->labelDrag.active) {
                app->finishLabelDrag();
                app->mouseDown = false;
                ReleaseCapture();
                app->invalidate();
                return 0;
            }
            bool wasGear = app->settingsGearPressed;
            app->settingsGearPressed = false;
            bool wasSplit = app->draggingSplit;
            bool wasScroll = app->draggingSettingsScroll;
            bool wasTrafficScroll = app->draggingTrafficScroll;
            bool wasAirportScroll = app->draggingAirportScroll;
            bool wasChatScroll = app->draggingChatScroll;
            bool wasNotepadScroll = app->draggingNotepadScroll;
            bool wasRadar = app->draggingRadar;
            app->draggingSplit = false;
            app->draggingSettingsScroll = false;
            app->draggingTrafficScroll = false;
            app->draggingOpsScroll = false;
            app->draggingAirportScroll = false;
            app->draggingChatScroll = false;
            app->draggingNotepadScroll = false;
            app->draggingRadar = false;
            app->draggingSlider.clear();
            app->mouseDown = false;
            ReleaseCapture();
            if (wasSplit) app->saveUiPrefs();
            if (wasRadar && !moved) app->panVelX = app->panVelY = 0.0f;
            if (!wasSplit && !wasScroll && !wasTrafficScroll && !wasAirportScroll && !wasChatScroll && !wasNotepadScroll && !wasGear && !moved) {
                std::string action;
                for (auto it = app->hits.rbegin(); it != app->hits.rend(); ++it) {
                    if (it->rect.contains(x, y)) {
                        action = it->id;
                        break;
                    }
                }
                if (action.empty() && !app->pressedAction.empty()) action = app->pressedAction;
                if (action.rfind("disabled:", 0) == 0) action.clear();
                if (action.empty() && wasRadar &&
                    !app->aircraftPanelRect.contains(x, y)) {
                    // Last resort: a short click next to the planform still
                    // selects it. A tag can be missing (a dimmed search hit, a
                    // block that could not be placed) while the symbol is on
                    // the scope, and a click on a visible aircraft must never
                    // do nothing.
                    float best = 28.0f;
                    std::string nearest; // `near` is a Windows macro
                    for (const auto& hit : app->hits) {
                        if (hit.id.rfind("ac:", 0) != 0) continue;
                        const float dx = x - (hit.rect.x + hit.rect.w * 0.5f);
                        const float dy = y - (hit.rect.y + hit.rect.h * 0.5f);
                        const float d = std::sqrt(dx * dx + dy * dy);
                        if (d < best) { best = d; nearest = hit.id; }
                    }
                    if (!nearest.empty()) action = nearest;
                }
                if (!action.empty()) {
                    app->lastClickX = x;
                    app->lastClickY = y;
                    app->handleAction(action);
                    // Turn 25: any action taken in the TOOLS sheet closes it.
                    if (app->toolsOpen && action != "nav:tools" && action != "tools:close") app->toolsOpen = false;
                } else if (wasRadar && app->hdgTool && !app->selected.empty()) {
                    // Keep the vector-to-point tool working. Every other
                    // empty single click does nothing: the panel now closes on
                    // a double click, not on one stray click.
                    app->handleAction("ac:clear");
                }
            }
            app->invalidate();
            return 0;
        }
        case WM_MBUTTONDOWN: {
            if (!app) break;
            const float s = app->ui.scale() > 0.0f ? app->ui.scale() : 1.0f;
            app->togglePinnedAt((float)GET_X_LPARAM(lParam) / s, (float)GET_Y_LPARAM(lParam) / s);
            return 0;
        }
        case WM_MOUSEWHEEL: {
            if (!app) break;
            POINT point{GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam)};
            ScreenToClient(hwnd, &point);
            const float s = app->ui.scale() > 0.0f ? app->ui.scale() : 1.0f;
            app->wheel((float)GET_WHEEL_DELTA_WPARAM(wParam), (float)point.x / s, (float)point.y / s);
            return 0;
        }
        case WM_CHAR:
            if (app) app->handleChar((wchar_t)wParam);
            return 0;
        case WM_KEYDOWN:
            if (app) app->handleKey(wParam);
            return 0;
        case WM_SETCURSOR: {
            if (!app) break;
            POINT point{};
            GetCursorPos(&point);
            ScreenToClient(hwnd, &point);
            const float s = app->ui.scale() > 0.0f ? app->ui.scale() : 1.0f;
            const float mx = (float)point.x / s;
            const float my = (float)point.y / s;
            if (app->splitterRect.contains(mx, my)) {
                SetCursor(LoadCursorW(nullptr, IDC_SIZEWE));
                return TRUE;
            }
            for (const auto& hit : app->hits) {
                if (hit.rect.contains(mx, my) && hit.id.rfind("label:", 0) == 0) {
                    SetCursor(LoadCursorW(nullptr, IDC_SIZEALL));
                    return TRUE;
                }
            }
            for (const auto& hit : app->hits) {
                if (hit.rect.contains(mx, my)) {
                    if (hit.id.rfind("disabled:", 0) == 0) SetCursor(LoadCursorW(nullptr, IDC_NO));
                    else if (hit.id.rfind("field:", 0) == 0) SetCursor(LoadCursorW(nullptr, IDC_IBEAM));
                    else if (hit.id.rfind("ac:", 0) != 0) SetCursor(LoadCursorW(nullptr, IDC_HAND));
                    else SetCursor(LoadCursorW(nullptr, IDC_ARROW));
                    return TRUE;
                }
            }
            // Radar keeps the normal Windows arrow. The old crosshair made
            // ordinary panning and aircraft clicks feel like a drawing tool.
            break;
        }
        case WM_COPYDATA: {
            if (!app) break;
            auto* data = (COPYDATASTRUCT*)lParam;
            // Only our own short protocol URL is expected. Refusing oversized
            // or empty payloads keeps a local sender from allocating an
            // arbitrarily large command string inside the UI process.
            if (data && data->lpData && data->cbData >= 8 && data->cbData <= 8192) {
                std::string url((const char*)data->lpData, data->cbData);
                app->deepLink(url);
            }
            return TRUE;
        }
        case WM_APP_STATE:
            if (app) app->invalidate();
            return 0;
        case WM_APP_AUTH_URL: {
            auto* url = (std::wstring*)lParam;
            if (url) {
                // Copy before launching: even a shell association that lies
                // about success leaves the user one paste away from sign-in.
                copyToClipboard(*url);
                bool opened = openUrl(*url);
                if (!opened && app) {
                    app->toastMessage("Windows could not open a browser. The sign-in link is on your clipboard - paste it into Chrome or Edge.");
                } else if (app) {
                    app->toastMessage("Browser opened. The sign-in link is also on your clipboard if it opened behind this window.");
                }
                delete url;
            }
            if (app) app->loginBusy = false;
            return 0;
        }
        case WM_DESTROY:
            if (app) app->shutdown();
            PostQuitMessage(0);
            return 0;
        case WM_CLOSE:
            DestroyWindow(hwnd);
            return 0;
        default:
            break;
    }
    return DefWindowProcW(hwnd, message, wParam, lParam);
}
} // namespace

int runApp(HINSTANCE instance, const std::string& initialDeepLink, bool teamWindow) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);

    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.style = CS_HREDRAW | CS_VREDRAW | CS_DBLCLKS;
    wc.lpfnWndProc = windowProc;
    wc.hInstance = instance;
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hIcon = LoadIconW(instance, MAKEINTRESOURCEW(1));
    wc.hIconSm = wc.hIcon;
    wc.hbrBackground = nullptr;
    wc.lpszClassName = CLASS_NAME;
    RegisterClassExW(&wc);

    App app;
#ifdef ATC24_QA_BUILD
    // Headless self-test: read the output folder before create() so the QA
    // path skips WebView2 (no child HWND in offscreen frames; the ground split
    // must exercise the native Direct2D chart) and never starts the updater.
    // Before, qaSelfTest was set after create() and browser.init() had already
    // run: WebView2 navigated the mock ground-view.html, groundPageActive()
    // became true and drawGroundLayout() early-returned, leaving the right
    // pane blank in every ground frame.
    {
        const char* selfDir = std::getenv("ATC24_SELFTEST_DIR");
        if (selfDir && *selfDir) {
            app.qaSelfTest = true;
            app.qaSelfTestDir = selfDir;
        }
        const char* restartDir = std::getenv("ATC24_SELFTEST_RESTART_DIR");
        if (restartDir && *restartDir) {
            app.qaSelfTest = true;
            app.qaSelfTestDir = restartDir;
            app.qaRestartProbe = true;
        }
    }
#endif
    app.teamWindow = teamWindow;
    g_app = &app;
    // 9.1.0: one layout file drives the web ground view and this app. The
    // installer places it beside the executable; a dev build copies it too.
    loadAirportLayouts(joinPath(appDir(), L"airport-layouts.json"));
    UINT dpi = GetDpiForSystem();
    if (dpi == 0) dpi = 96;
    RECT work{};
    SystemParametersInfoW(SPI_GETWORKAREA, 0, &work, 0);
    const int workW = std::max(1, (int)(work.right - work.left));
    const int workH = std::max(1, (int)(work.bottom - work.top));
    int width = std::min(MulDiv(1440, (int)dpi, 96), std::max(800, workW - 80));
    int height = std::min(MulDiv(900, (int)dpi, 96), std::max(600, workH - 80));
    width = std::max(width, std::min(MulDiv(1100, (int)dpi, 96), workW));
    height = std::max(height, std::min(MulDiv(700, (int)dpi, 96), workH));
    int x = work.left + (workW - width) / 2;
    int y = work.top + (workH - height) / 2;
#ifdef ATC24_QA_BUILD
    // Turn 26 hidden measurement path: ATC24_QA_HIDDEN=1 keeps the window
    // hidden for its whole life (never shown, never focused);
    // ATC24_QA_WINDOW=WxH forces the exact client size so the 1280 / 1440 /
    // 1920 bar layouts can be measured without showing a window;
    // ATC24_QA_SHOT=<png> renders an offscreen frame when hits.txt is written.
    if (const char* hideEnv = std::getenv("ATC24_QA_HIDDEN"); hideEnv && *hideEnv && std::string(hideEnv) != "0") app.qaHidden = true;
    if (const char* winEnv = std::getenv("ATC24_QA_WINDOW"); winEnv && *winEnv) {
        int ww = 0, wh = 0;
        if (std::sscanf(winEnv, "%dx%d", &ww, &wh) == 2 && ww >= 800 && wh >= 600) {
            width = MulDiv(ww, (int)dpi, 96);
            height = MulDiv(wh, (int)dpi, 96);
            x = work.left;
            y = work.top;
        }
    }
#endif
    HWND hwnd = CreateWindowExW(0, CLASS_NAME, L"ATC24 Radar", WS_POPUP | WS_THICKFRAME | WS_CLIPCHILDREN,
                                x, y, width, height, nullptr, nullptr, instance, nullptr);
    if (!hwnd) return 1;
    app.create(hwnd);
    MARGINS margins{1, 1, 1, 1};
    DwmExtendFrameIntoClientArea(hwnd, &margins);
    int corner = 2;
    DwmSetWindowAttribute(hwnd, 33, &corner, sizeof(corner));
#ifdef ATC24_QA_BUILD
    // Headless self-test: start the window hidden (never shown, never focused)
    // and drive it with posted messages. ATC24_SELFTEST_DIR selects the
    // output folder for frames, JSON state and metrics (read before create()).
    ShowWindow(hwnd, (app.qaSelfTest || app.qaHidden) ? SW_HIDE : SW_SHOW);
#else
    ShowWindow(hwnd, SW_SHOW);
#endif
    UpdateWindow(hwnd);
    if (!initialDeepLink.empty()) app.deepLink(initialDeepLink);

    MSG message{};
    while (GetMessageW(&message, nullptr, 0, 0) > 0) {
        // 9.1.3: in the split ground view the WebView2 pane can own focus or
        // sit under the pointer. Route scope wheel/zoom keys before the child
        // window sees them; the embedded ground page keeps its own wheel/pan.
        if (g_app && g_app->routeSplitGroundInput(message)) continue;
        TranslateMessage(&message);
        DispatchMessageW(&message);
    }
    g_app = nullptr;
    CoUninitialize();
    return 0;
}

} // namespace atc
