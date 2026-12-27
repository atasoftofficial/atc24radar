#include "app_internal.h"

namespace atc {
using namespace app_detail;

void App::tick() {
#ifdef ATC24_QA_BUILD
    qaTrace("tick %llu\n", (unsigned long long)GetTickCount64());
    qaTicks++;
    selfTestRunStep();
    // QA capture trigger: when ATC24_CAPTURE_DIR is set, a capture.req file in
    // that folder saves the current window pixels once and is removed.
    {
        const char* capDir = std::getenv("ATC24_CAPTURE_DIR");
        if (capDir && *capDir) {
            std::string req = std::string(capDir) + "/capture.req";
            if (GetFileAttributesA(req.c_str()) != INVALID_FILE_ATTRIBUTES) {
                DeleteFileA(req.c_str());
                static int captureSeq = 0;
                captureSeq++;
                char name[64] = {};
                std::snprintf(name, sizeof(name), "/frame-%02d.png", captureSeq);
                const std::wstring dest = utf8ToWide(std::string(capDir) + name);
                // Render the live application state through the same draw()
                // path into an offscreen WIC target, then restore the window
                // target. The window itself cannot be read back while the
                // workstation is locked (DXGI present is suspended).
                // ATC24_CAPTURE_VIEW in capture.view selects a QA workspace:
                // radar (default, includes the seasonal card), chat, browser or pilot.
                std::string view = "radar";
                {
                    FILE* f = std::fopen((std::string(capDir) + "/capture.view").c_str(), "rb");
                    if (f) {
                        char buf[32] = {};
                        const size_t n = std::fread(buf, 1, sizeof(buf) - 1, f);
                        std::fclose(f);
                        if (n > 0) view = trim(std::string(buf));
                    }
                }
                const bool prevQa = qaPreview;
                const int prevPage = page;
                const bool prevSplit = split, prevPageOnly = pageOnly, prevChat = chatOpen;
                const bool prevSettings = settingsOpen, prevNotepad = notepadOpen;
                const bool prevAirportMenu = airportMenu, prevSearch = searchOpen, prevShortcuts = shortcutsOpen;
                const float prevRatio = splitRatio;
                const std::string prevSelected = selected;
                qaPreview = true;
                settingsOpen = notepadOpen = airportMenu = searchOpen = shortcutsOpen = false;
                page = 0; split = false; pageOnly = false; chatOpen = false;
                if (view == "chat") {
                    chatOpen = true;
                } else if (view == "browser") {
                    page = 15; split = true; splitRatio = 0.52f;
                } else if (view == "pilot") {
                    // QA capture of the public pilot board workspace.
                    page = 18; split = true; splitRatio = 0.34f;
                } else if (view == "ground") {
                    // QA capture of the shared GROUND VIEW split workspace
                    // (radar left, WebView2 ground page right).
                    page = 22; split = true; splitRatio = 0.5f;
                } else if (view == "handoff") {
                    // QA capture of the native handoff panel. Seed the same row
                    // shapes the live alerts push, using the stub feed aircraft.
                    if (handoffRows.empty()) {
                        auto hs = snapshot();
                        for (const auto& ac : hs->aircraft) {
                            if (ac.callsign == "QFA2376") pushHandoffRow("approach", ac, airport, "25L");
                            else if (ac.callsign == "ACA3465") pushHandoffRow("tower", ac, airport, "25R");
                            else if (ac.callsign == "VFR01") pushHandoffRow("centre", ac, airport, "25L");
                        }
                    }
                } else if (view == "traffic") {
                    // QA capture of the live traffic list (A/C counter page):
                    // radar on the left, the ranked live feed on the right.
                    page = 12; split = true; splitRatio = 0.42f;
                } else if (view == "atcs") {
                    // QA capture of the Online ATCs page (ATC counter page).
                    page = 13; split = true; splitRatio = 0.42f;
                } else if (view == "airport") {
                    // QA capture of the AIRPORT OVERVIEW page (web
                    // airportPanel.js parity: runways, airspace, frequencies
                    // with the regional TWR list and the published ATIS).
                    page = 24; split = true; splitRatio = 0.42f;
                } else if (view == "panel") {
                    // QA capture of the docked aircraft panel: select the first
                    // aircraft in the snapshot so the screenshot does not
                    // depend on a pointer click in the locked workstation.
                    auto panelSnap = snapshot();
                    if (panelSnap && !panelSnap->aircraft.empty()) {
                        selected = panelSnap->aircraft.front().callsign.empty()
                            ? panelSnap->aircraft.front().key
                            : panelSnap->aircraft.front().callsign;
                    }
                }
                Ui off;
                if (off.initOffscreen(ui.width(), ui.height())) {
                    std::swap(ui, off);
                    if (ui.begin()) { draw(); ui.end(); }
                    // QA frame-time benchmark: draw the same state N times and
                    // append the average to bench.txt (ms per frame).
                    const char* benchEnv = std::getenv("ATC24_BENCH_FRAMES");
                    const int benchFrames = benchEnv ? std::atoi(benchEnv) : 0;
                    if (benchFrames > 0) {
                        LARGE_INTEGER freq{}, t0{}, t1{};
                        QueryPerformanceFrequency(&freq);
                        double totalMs = 0.0;
                        for (int i = 0; i < benchFrames; i++) {
                            QueryPerformanceCounter(&t0);
                            if (ui.begin()) { draw(); ui.end(); }
                            QueryPerformanceCounter(&t1);
                            totalMs += (double)(t1.QuadPart - t0.QuadPart) * 1000.0 / (double)freq.QuadPart;
                        }
                        FILE* bench = std::fopen((std::string(capDir) + "/bench.txt").c_str(), "ab");
                        if (bench) {
                            const bool cacheOff = std::getenv("ATC24_QA_NO_SNAPSHOT_CACHE") && *std::getenv("ATC24_QA_NO_SNAPSHOT_CACHE");
                            std::fprintf(bench, "view=%s cache=%s frames=%d avg_ms=%.2f\n", view.c_str(),
                                cacheOff ? "off" : "on", benchFrames, totalMs / benchFrames);
                            std::fclose(bench);
                        }
                    }
                    ui.savePng(dest);
                    std::swap(ui, off);
                    off.shutdown();
                    if ((view == "browser" || view == "ground") && browser.ready()) {
                        // Load a real page in the embedded WebView2, then use
                        // ICoreWebView2::CapturePreview on a later tick. The
                        // child HWND is not part of the Direct2D offscreen target.
                        static DWORD webCapAt = 0;
                        static bool webCapDone = false;
                        static std::wstring webCapPath;
                        // A new browser capture starts only after the previous
                        // CapturePreview completed; repeated capture.req ticks
                        // wait for the 4 s load and then take the image.
                        if (webCapDone) {
                            webCapDone = false;
                            webCapAt = 0;
                        }
                        if (!webCapDone) {
                            if (webCapAt == 0) {
                                webCapPath = utf8ToWide(std::string(capDir) +
                                    "/webview-" + (captureSeq < 10 ? "0" : "") + std::to_string(captureSeq) + ".png");
                                if (view == "browser") browser.navigateUrl(L"http://127.0.0.1:8126/guide.php");
                                webCapAt = GetTickCount() + (view == "ground" ? 7000 : 4000);
                            } else if ((long)(GetTickCount() - webCapAt) >= 0) {
                                const bool capOk = browser.capturePreview(webCapPath);
                                FILE* log = std::fopen((std::string(capDir) + "/webview-status.txt").c_str(), "wb");
                                if (log) {
                                    std::fprintf(log, "%s\n", capOk ? "ok" : "failed");
                                    std::fclose(log);
                                }
                                webCapDone = true;
                            }
                        }
                    }
                }
                // The traffic/atcs captures keep their workspace after the
                // frame so a following wheel over the pane reaches the real
                // page scroll instead of a reset radar view.
                const bool keepWorkspace = (view == "traffic" || view == "atcs" || view == "airport");
                qaPreview = prevQa;
                chatOpen = prevChat;
                settingsOpen = prevSettings; notepadOpen = prevNotepad;
                airportMenu = prevAirportMenu; searchOpen = prevSearch; shortcutsOpen = prevShortcuts;
                selected = prevSelected;
                if (!keepWorkspace) {
                    page = prevPage; split = prevSplit; pageOnly = prevPageOnly;
                    splitRatio = prevRatio;
                }
                invalidate();
            }
        }
    }
    // QA-only hit-list dump for tools/verify-click-controls.mjs: touch
    // `<capture dir>/hits.req` and the next tick writes hits.txt with the live
    // hit rectangles from the last paint plus the UI state, so the click test
    // can press real controls by their id at any window size or DPI.
    {
        const char* capDir = std::getenv("ATC24_CAPTURE_DIR");
        if (capDir && *capDir) {
            std::string req = std::string(capDir) + "/hits.req";
            if (GetFileAttributesA(req.c_str()) != INVALID_FILE_ATTRIBUTES) {
                DeleteFileA(req.c_str());
                // Turn 26: a hidden window never receives WM_PAINT, so paint
                // synchronously before dumping the hit list. Hidden captures
                // then see the current state after every click, exactly like
                // a visible window would after invalidate().
                qaPaintNow();
                if (const char* shotPath = std::getenv("ATC24_QA_SHOT"); shotPath && *shotPath) saveOffscreenPng(shotPath);
                FILE* out = std::fopen((std::string(capDir) + "/hits.txt").c_str(), "wb");
                if (out) {
                    // The live feed state rides along so a hidden QA run can
                    // assert the error label and reason without pixels.
                    auto jsonEsc = [](const std::string& value) {
                        std::string clean;
                        for (unsigned char c : value) {
                            if (c == '"' || c == '\\') { clean += '\\'; clean += (char)c; }
                            else if (c < 0x20) clean += ' ';
                            else clean += (char)c;
                        }
                        return clean;
                    };
                    auto capSnap = snapshot();
                    const std::string feedLine = capSnap ? wideToUtf8(liveFeedErrorLine(*capSnap)) : std::string();
                    std::fprintf(out, "{\"page\":%d,\"split\":%s,\"pageOnly\":%s,\"fullscreen\":%s,\"range\":%.2f,\"airport\":\"%s\",\"dataStatus\":%d,\"dataAt\":%lld,\"feedError\":\"%s\",\"feedErrorLine\":\"%s\",\"hits\":[",
                                 page, split ? "true" : "false", pageOnly ? "true" : "false",
                                 fullscreen ? "true" : "false", range, airport.c_str(),
                                 capSnap ? capSnap->dataStatus : 0,
                                 capSnap ? (long long)capSnap->dataAt : 0LL,
                                 jsonEsc(capSnap ? capSnap->feedError : std::string()).c_str(),
                                 jsonEsc(feedLine).c_str());
                    for (size_t i = 0; i < hits.size(); ++i) {
                        std::string esc;
                        for (char c : hits[i].id) {
                            if (c == '"' || c == '\\') esc += '\\';
                            esc += c;
                        }
                        std::fprintf(out, "%s{\"id\":\"%s\",\"x\":%.1f,\"y\":%.1f,\"w\":%.1f,\"h\":%.1f}",
                                     i ? "," : "", esc.c_str(), hits[i].rect.x, hits[i].rect.y,
                                     hits[i].rect.w, hits[i].rect.h);
                    }
                    std::fprintf(out, "]}\n");
                    std::fclose(out);
                }
            }
        }
    }
#endif
    if (rpc) rpc->tick();
    auto snap = snapshot();
    updatePlannerSession(*snap);
    // The selected sector is static chart geometry, not traffic data: build
    // and shade it on selection even with an empty feed, like the website.
    refreshAirspaceZone();
    if (!snap->signedIn) {
        signingOut = false;
        notificationDataAt = -1;
    } else if (snap->dataAt != notificationDataAt) {
        notificationDataAt = snap->dataAt;
        checkLiveNotifications(*snap);
    }
    checkRadarToolsAlerts(*snap);
    if (rpcPrivacy == 2) {
        if (rpc) stopRpc();
        rpcStatus = "off - privacy";
    } else if (snap->signedIn && !signingOut && !rpcClientId.empty()) {
        const DWORD now = GetTickCount();
        if (!rpc) {
            restartRpc();
        } else if (!rpc->ready() && now >= rpcRetryAt) {
            // Discord may have been closed when the app started, or it may have
            // restarted. The RPC library does not reconnect on its own, so the
            // client is rebuilt on a 15 s cadence until READY is observed.
            restartRpc();
        }
        // Presence has to follow a queue join or an ATC claim promptly; 10 s made
        // the queue look broken on a Discord profile. Two seconds is the website's
        // own cadence and update() still de-duplicates unchanged state.
        if (rpc && now - rpcLastUpdate > 2000) {
            rpcLastUpdate = now;
            const std::string details = rpcDetailsText(*snap);
            const std::string state = rpcActivityText(*snap);
            rpc->update(details, state);
            rpcStatus = rpc->status();
            if (rpcStatus == "live") {
                rpcUpdatedAt = (DWORD)time(nullptr);
                rpcEverLive = true;
                rpcLastDetails = details;
                rpcLastState = state;
            }
        }
        if (rpc) rpcStatus = rpc->status();
    } else if ((!snap->signedIn || signingOut) && rpc) {
        stopRpc();
    }
    if (replayPlaying && snap->replay.points.size() > 1) {
        DWORD now = GetTickCount();
        if (replayLastTick == 0) replayLastTick = now;
        const auto points = replayWindow(snap->replay, extras.replayMinutes);
        // Web replay plays the recording's own clock. A long flight therefore
        // takes its real duration instead of every clip being squeezed into
        // the old fixed 120 seconds.
        const long long span = points.back().ts - points.front().ts;
        const float seconds = span > 0 ? (float)span : 120.0f;
        const float speed = (float)std::clamp(replaySpeed, 1, 120);
        float delta = (now - replayLastTick) / 1000.0f * speed / seconds;
        replayLastTick = now;
        replayProgress = std::min(1.0f, replayProgress + delta);
        if (replayProgress >= 1.0f) replayPlaying = false;
    } else {
        replayLastTick = 0;
    }
    if (GetTickCount() > toastUntil) toast.clear();
    {
        DWORD nowTicks = GetTickCount();
        while (!toasts.empty() && nowTicks > toasts.front().until) toasts.pop_front();
    }
    // chat.js polls both scopes every 2 s; the native client keeps the same
    // cadence so a signed-in window adds no more chat load than a browser tab.
    // Both cursors stay live even while the other tab is selected so its
    // unread badge is truthful.
    if (snap->signedIn && GetTickCount() - chatPollAt > 2000) {
        chatPollAt = GetTickCount();
        postCommand("chat:poll:global");
        postCommand("chat:poll:local");
    }
    // The runway change alert must work while the controller is looking at the
    // scope, not only when the RADAR TOOLS page happens to be open. The page
    // requests more often (30 s); this is the background baseline.
    if (snap->signedIn && page != 16 && !airport.empty() &&
        GetTickCount() - radarToolsRequestAt > 60000) {
        radarToolsRequestAt = GetTickCount();
        postCommand("radartools:" + airport);
    }
    if (chatSending) {
        const bool sent = snap->chatSentCount > chatSendBase;
        const bool failed = snap->chatErrorCount > chatErrorBase;
        if (sent) {
            chatDraft.clear();
            chatSending = false;
            chatError.clear();
            focusField = 20;
        } else if (failed) {
            chatSending = false;
            focusField = 20;
            pushToast("MESSAGE NOT SENT", snap->chatError.empty() ? "The server refused the message." : snap->chatError, 3);
        } else if (GetTickCount() - chatSendAt > 12000) {
            chatSending = false;
            focusField = 20;
            pushToast("MESSAGE NOT SENT", "The connection dropped. Try again.", 3);
        }
    }
    scanChatNotifications(*snap);
    const DWORD repaintNow = GetTickCount();
    if (IsIconic(hwnd)) return;
    // The ground page lives in a separate WebView2 process. Push its traffic
    // from the timer, not only from draw(): while the user drags or holds the
    // pointer in either pane, Windows can delay WM_PAINT, and the right pane
    // must still receive every new live snapshot.
    if (page == 22 && (split || pageOnly)) pushGroundTraffic(*snap);
    // Split ground view: live animation keeps its own repaint (invalidate on
    // every tick while animationUntil is in the future, so frame() can run the
    // glide loop), and the idle repaint is throttled to 500 ms. This is the
    // pre-existing split budget; it returns before the idle signature check
    // below, which governs the plain radar.
    if (page == 22 && split) {
        if (repaintNow < animationUntil) { invalidate(); return; }
        if (repaintNow - splitIdlePaintAt >= 500) {
            splitIdlePaintAt = repaintNow;
            invalidate();
        }
        return;
    }
    // Item 1: an idle window stops drawing. The tick used to invalidate the
    // whole window every 120 ms (8 full repaints a second even with no feed
    // change), on top of the 60 Hz glide loop. Repaint only when a visible
    // input changed: the wall-clock second, new feed data, an overlay, a
    // toast, a focused text caret, a running animation or the RPC line.
    const DWORD tickNow = GetTickCount();
    const bool animating = tickNow < animationUntil;
    unsigned long long sig = 1469598103934665603ULL;
    auto mix = [&sig](unsigned long long value) {
        sig ^= value;
        sig *= 1099511628211ULL;
    };
    mix((unsigned long long)time(nullptr));
    mix((unsigned long long)snap->dataAt);
    mix((unsigned long long)snap->dataFrameSeq);
    mix((unsigned long long)snap->aircraft.size());
    mix((unsigned long long)(snap->signedIn ? 1 : 0));
    mix((unsigned long long)snap->dataStatus);
    mix((unsigned long long)page);
    mix((unsigned long long)((split ? 1 : 0) | (pageOnly ? 2 : 0) | (chatOpen ? 4 : 0) | (settingsOpen ? 8 : 0) |
                             (notepadOpen ? 16 : 0) | (airportMenu ? 32 : 0) | (searchOpen ? 64 : 0) |
                             (shortcutsOpen ? 128 : 0) |
                             (replayPlaying ? 512 : 0) | (chatSending ? 1024 : 0) | (signingOut ? 2048 : 0) |
                             (animating ? 4096 : 0)));
    mix((unsigned long long)selected.size() ^ ((unsigned long long)rpcStatus.size() << 8));
    mix((unsigned long long)(toastUntil > tickNow ? toastUntil : 0));
    mix((unsigned long long)(toasts.empty() ? 0 : toasts.front().until));
    if (focusField != 0) mix((unsigned long long)(tickNow / 500));
    if (sig != tickSignature) {
        tickSignature = sig;
#ifdef ATC24_QA_BUILD
        qaRedraws++;
#endif
        invalidate();
    }
}

void App::pushGroundTraffic(const Snapshot& snap) {
    if (page != 22 || !(split || pageOnly) || !browser.ready() || !browser.groundPageActive()) {
        groundTrafficPageActive = false;
        groundTrafficDataAt = -1;
        groundTrafficPushAt = 0;
        groundTaxiKey.clear();
        return;
    }
    const DWORD now = GetTickCount();
    if (groundTrafficPageActive && snap.dataAt == groundTrafficDataAt && now - groundTrafficPushAt < 900) return;
    groundTrafficPageActive = true;
    groundTrafficDataAt = snap.dataAt;
    groundTrafficPushAt = now;
    std::ostringstream json;
    json << "{\"type\":\"traffic\",\"aircraft\":[";
    bool first = true;
    for (const auto& ac : snap.aircraft) {
        if (ac.callsign.empty()) continue;
        if (!first) json << ',';
        first = false;
        const bool depHere = !ac.dep.empty() && ac.dep == airport;
        const bool arrHere = !ac.arr.empty() && ac.arr == airport;
        const char* tone = (upper(ac.rules) == "VFR" && (depHere || arrHere)) ? "vfr"
                          : arrHere ? "arr" : depHere ? "dep" : "neutral";
        json << "{\"callsign\":\"" << jsonEscapeText(ac.callsign) << "\","
             << "\"x\":" << std::fixed << std::setprecision(2) << ac.x << ','
             << "\"y\":" << ac.y << ','
             << "\"heading\":" << ac.displayHeading << ','
             << "\"altitude\":" << ac.altitude << ','
             << "\"speed\":" << ac.groundspeed << ','
             << "\"type\":\"" << jsonEscapeText(ac.type) << "\","
             << "\"squawk\":\"" << jsonEscapeText(ac.squawk) << "\","
             << "\"tone\":\"" << tone << "\","
             << "\"ground\":" << (ac.ground ? "true" : "false") << '}';
    }
    json << "]}";
#ifdef ATC24_QA_BUILD
    qaBridgePosts++;
#endif
    browser.postTraffic(json.str());
    std::string taxiKey = v101.taxi.route.callsign + "@" + v101.taxi.route.airport + "@";
    for (const auto& point : v101.taxi.route.points) {
        taxiKey += std::to_string(point.x) + "," + std::to_string(point.y) + ";";
    }
    if (taxiKey != groundTaxiKey) {
        groundTaxiKey = taxiKey;
        std::ostringstream taxi;
        if (v101.taxi.route.points.empty()) {
            taxi << "{\"type\":\"taxi\",\"route\":null}";
        } else {
            taxi << "{\"type\":\"taxi\",\"route\":{\"callsign\":\"" << jsonEscapeText(v101.taxi.route.callsign)
                 << "\",\"airport\":\"" << jsonEscapeText(v101.taxi.route.airport) << "\",\"points\":[";
            for (size_t i = 0; i < v101.taxi.route.points.size(); ++i) {
                if (i) taxi << ',';
                taxi << "{\"x\":" << v101.taxi.route.points[i].x << ",\"y\":" << v101.taxi.route.points[i].y << '}';
            }
            taxi << "]}}";
        }
        browser.postTraffic(taxi.str());
    }
}

void App::frame() {
    // The feed changes about once a second but the scope must draw the 900 ms
    // glide at screen refresh rate, not on the 120 ms tick. snapshot() already
    // advances every glide; this keeps repainting until the last one lands.
    // Only a live glide drives the loop - the selection pulse's animationUntil
    // is deliberately not enough on its own to burn 60 Hz forever.
    const DWORD frameNow = GetTickCount();
    if (IsIconic(hwnd)) return;
    const bool splitGround = page == 22 && split;
    // 9.1.3: in the split ground view the D2D scope shares the window with
    // WebView2. Cap the animation loop at ~30 Hz there so the scope stays
    // responsive instead of queueing full-window paints on every 16 ms tick.
    if (splitGround && splitFrameAt != 0 && (DWORD)(frameNow - splitFrameAt) < 30) return;
    const DWORD previousFrameAt = lastFrameAt;
    lastFrameAt = frameNow;
    // 9.1.3: keep the 60 Hz easing/inertia constants time-based when the split
    // loop runs at ~30 Hz, so panning, wheel scrolling and zoom feel the same.
    const float frameScale = splitGround && previousFrameAt != 0
        ? std::clamp((float)(DWORD)(frameNow - previousFrameAt) / 16.0f, 0.8f, 2.5f)
        : 1.0f;
    bool active = false;
    for (const auto& entry : aircraftGlides) {
        const AircraftGlide& glide = entry.second;
        if (glide.duration > 0 && (DWORD)(frameNow - glide.start) < glide.duration) {
            active = true;
            break;
        }
    }
    // Range easing. The world point captured at the wheel event stays under
    // the pointer while the radius changes, so a zoom never slides the chart.
    if (std::fabs(targetRange - range) > 0.002f) {
        const float next = std::fabs(targetRange - range) < 0.06f
            ? targetRange
            : range + (targetRange - range) * (1.0f - std::pow(0.68f, frameScale));
        float baseCx = 0.0f, baseCy = 0.0f, oldScale = 0.0f, newScale = 0.0f;
        if (zoomAnchorValid && scopeFrame(baseCx, baseCy, oldScale) &&
            scopeFrame(baseCx, baseCy, newScale, next)) {
            panX = zoomAnchorX - baseCx - (float)zoomWorldX * newScale;
            panY = zoomAnchorY - baseCy - (float)zoomWorldY * newScale;
        }
        range = next;
        active = true;
    } else if (range != targetRange) {
        range = targetRange;
        active = true;
    } else if (zoomAnchorValid) {
        zoomAnchorValid = false;
    }
    // Fling inertia after a pan drag. 0.90 per 16 ms is a short, controlled
    // coast, not a scroll that keeps running after the hand has stopped.
    if (!draggingRadar && (std::fabs(panVelX) > 0.015f || std::fabs(panVelY) > 0.015f)) {
        panX += panVelX * frameScale;
        panY += panVelY * frameScale;
        const float panDecay = std::pow(0.90f, frameScale);
        panVelX *= panDecay;
        panVelY *= panDecay;
        if (std::fabs(panVelX) < 0.015f) panVelX = 0.0f;
        if (std::fabs(panVelY) < 0.015f) panVelY = 0.0f;
        active = true;
    } else if (panVelX != 0.0f || panVelY != 0.0f) {
        panVelX = panVelY = 0.0f;
    }
    // Wheel targets were previously written but never consumed: settings and
    // the aircraft panel only drew scrollSettings/scrollAircraftPanel. Ease
    // the visible value towards the target here, on the 60 Hz frame timer.
    const float settingsMax = settingsOpen
        ? std::max(0.0f, settingsContentH - settingsPanelRect.h + 28.0f)
        : std::max(0.0f, settingsContentH - contentRect.h + 16.0f);
    scrollSettingsTarget = std::clamp(scrollSettingsTarget, 0.0f, settingsMax);
    const float settingsDelta = scrollSettingsTarget - scrollSettings;
    if (std::fabs(settingsDelta) > 0.05f) {
        scrollSettings += settingsDelta * (1.0f - std::pow(0.70f, frameScale));
        if (std::fabs(scrollSettingsTarget - scrollSettings) < 0.05f) scrollSettings = scrollSettingsTarget;
        active = true;
    } else if (scrollSettings != scrollSettingsTarget) {
        scrollSettings = scrollSettingsTarget;
        active = true;
    }
    const float aircraftMax = std::max(0.0f, aircraftPanelContentH - (aircraftPanelRect.h - 28.0f));
    scrollAircraftTarget = std::clamp(scrollAircraftTarget, 0.0f, aircraftMax);
    const float aircraftDelta = scrollAircraftTarget - scrollAircraftPanel;
    if (std::fabs(aircraftDelta) > 0.05f) {
        scrollAircraftPanel += aircraftDelta * (1.0f - std::pow(0.70f, frameScale));
        if (std::fabs(scrollAircraftTarget - scrollAircraftPanel) < 0.05f) scrollAircraftPanel = scrollAircraftTarget;
        active = true;
    } else if (scrollAircraftPanel != scrollAircraftTarget) {
        scrollAircraftPanel = scrollAircraftTarget;
        active = true;
    }
    if (active) {
        if (splitGround) splitFrameAt = frameNow;
        invalidate();
    }
}

bool App::routeSplitGroundInput(MSG& message) {
    if (page != 22 || !split) return false;
    if (message.message == WM_MOUSEWHEEL) {
        POINT screen{GET_X_LPARAM(message.lParam), GET_Y_LPARAM(message.lParam)};
        POINT client = screen;
        ScreenToClient(hwnd, &client);
        const float scale = ui.scale() > 0.0f ? ui.scale() : 1.0f;
        const float x = (float)client.x / scale;
        const float y = (float)client.y / scale;
        if (radarRect.contains(x, y)) {
            // 10.0.0 root fix: the wheel belongs to the radar whenever the
            // pointer is over the left pane, even if the WebView2 child owns
            // the keyboard focus (Windows sends wheel input to the focus
            // window, so the old message.hwnd == hwnd gate let the ground page
            // zoom instead of the scope).
            wheel((float)GET_WHEEL_DELTA_WPARAM(message.wParam), x, y);
            return true;
        }
        if (browser.ready() && browserViewRect.contains(x, y)) {
            // The pointer is over the WebView2 ground pane. If the main window
            // has focus, hand the wheel to the child so the embedded page can
            // zoom; if the child already has focus the message is its own.
            if (message.hwnd == hwnd) {
                HWND child = ChildWindowFromPointEx(hwnd, client,
                                                    CWP_SKIPINVISIBLE | CWP_SKIPDISABLED | CWP_SKIPTRANSPARENT);
                if (child && child != hwnd) {
                    SendMessageW(child, WM_MOUSEWHEEL, message.wParam, message.lParam);
                    return true;
                }
            }
            return false;
        }
        return false;
    }
    if (message.message == WM_KEYDOWN && message.hwnd != hwnd) {
        const WPARAM key = message.wParam;
        if (key == VK_ESCAPE) {
            if (!browserOverlayOpen()) {
                handleAction("nav:radar");
                return true;
            }
            return false;
        }
        const bool radarKey = key == VK_OEM_PLUS || key == VK_ADD ||
                              key == VK_OEM_MINUS || key == VK_SUBTRACT ||
                              key == VK_HOME || key == VK_LEFT || key == VK_RIGHT ||
                              key == VK_UP || key == VK_DOWN;
        if (!radarKey) return false;
        POINT cursor{};
        if (!GetCursorPos(&cursor)) return false;
        ScreenToClient(hwnd, &cursor);
        const float scale = ui.scale() > 0.0f ? ui.scale() : 1.0f;
        if (!radarRect.contains((float)cursor.x / scale, (float)cursor.y / scale)) return false;
        handleKey(key);
        return true;
    }
    return false;
}

} // namespace atc
