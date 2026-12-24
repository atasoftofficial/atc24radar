#include "app_internal.h"

namespace atc {
using namespace app_detail;

void App::browseTo(const std::wstring& input) {
    if (input.empty()) browserAddress.clear();
    browser.navigate(input);
    browserAddressEditing = false;
    focusField = 0;
    if (hwnd) SetFocus(hwnd);
    invalidate();
}

void App::initNotifications() {
    if (!hwnd) return;
    if (taskbarCreatedMessage == 0) taskbarCreatedMessage = RegisterWindowMessageW(L"TaskbarCreated");
    if (trayReady) Shell_NotifyIconW(NIM_DELETE, &trayIcon);
    trayIcon = {};
    trayIcon.cbSize = sizeof(trayIcon);
    trayIcon.hWnd = hwnd;
    trayIcon.uID = 1;
    // A version-4 icon with a callback is the supported tray registration on
    // Windows 10/11; without NIF_MESSAGE some shells silently drop the balloon.
    trayIcon.uFlags = NIF_ICON | NIF_TIP | NIF_MESSAGE;
    trayIcon.uCallbackMessage = WM_APP + 42;
    HINSTANCE instance = GetModuleHandleW(nullptr);
    trayIcon.hIcon = (HICON)LoadImageW(instance, MAKEINTRESOURCEW(1), IMAGE_ICON, 0, 0,
                                       LR_DEFAULTSIZE | LR_SHARED);
    if (!trayIcon.hIcon) trayIcon.hIcon = LoadIconW(nullptr, IDI_APPLICATION);
    lstrcpynW(trayIcon.szTip, L"ATC24 Radar", ARRAYSIZE(trayIcon.szTip));
    trayReady = Shell_NotifyIconW(NIM_ADD, &trayIcon) != FALSE;
    if (trayReady) {
        NOTIFYICONDATAW version = trayIcon;
        version.uVersion = NOTIFYICON_VERSION_4;
        Shell_NotifyIconW(NIM_SETVERSION, &version);
    }
}

void App::shutdownNotifications() {
    if (trayReady) Shell_NotifyIconW(NIM_DELETE, &trayIcon);
    trayReady = false;
}

void App::ensureTrayIcon() {
    if (trayReady || !hwnd) return;
    initNotifications();
}

// True only while the ATC24 window (or one of its WebView2 child surfaces) is
// the active window. A minimised or covered window reports false, which is
// exactly when a queue move or an ATC claim needs a Windows notification.
bool App::windowInForeground() const {
    if (!hwnd || IsIconic(hwnd) || !IsWindowVisible(hwnd)) return false;
    const HWND foreground = GetForegroundWindow();
    if (!foreground) return false;
    return foreground == hwnd || GetAncestor(foreground, GA_ROOT) == hwnd ||
           GetAncestor(foreground, GA_ROOTOWNER) == hwnd;
}

void App::notifyDesktop(const std::string& title, const std::string& body, bool warning) {
    if (!hwnd) return;
    // The foreground window already shows the in-app card above the scope, so
    // the Windows notification exists for the background/minimised case only.
    if (windowInForeground()) return;
    // Flash the taskbar even when notifications are suppressed by Focus Assist;
    // the voice alert still fires independently.
    FLASHWINFO flash{};
    flash.cbSize = sizeof(flash);
    flash.hwnd = hwnd;
    flash.dwFlags = FLASHW_TRAY | FLASHW_TIMERNOFG;
    flash.uCount = 3;
    FlashWindowEx(&flash);
    ensureTrayIcon();
    if (!trayReady) return;

    NOTIFYICONDATAW data = trayIcon;
    data.uFlags = NIF_INFO;
    data.dwInfoFlags = warning ? NIIF_WARNING : NIIF_INFO;
    data.uTimeout = 10000;
    const std::wstring wideTitle = utf8ToWide(title);
    const std::wstring wideBody = utf8ToWide(body);
    lstrcpynW(data.szInfoTitle, wideTitle.c_str(), ARRAYSIZE(data.szInfoTitle));
    lstrcpynW(data.szInfo, wideBody.c_str(), ARRAYSIZE(data.szInfo));
    Shell_NotifyIconW(NIM_MODIFY, &data);
}

void App::postCommand(const std::string& command) {
#ifdef ATC24_QA_BUILD
    qaPostCommands++;
#endif
    {
        std::lock_guard<std::mutex> lock(commandMutex);
        commands.push_back(command);
    }
}

void App::signIn() {
    loginBusy = true;
    postCommand("signin");
}

void App::signOut() {
    loginBusy = false;
    signingOut = true;
    chatOpen = false;
    chatSending = false;
    chatUnreadGlobal = chatUnreadLocal = 0;
    chatPrimedGlobal = chatPrimedLocal = false;
    chatSeenGlobal = chatSeenLocal = 0;
    stopRpc();
    postCommand("logout");
}

int App::surfaceMode(int surface) const {
    if (surface < 0 || surface >= 5) return theme;
    const int mode = themeSurfaces[surface];
    return (mode >= 0 && mode <= 4) ? mode : theme;
}

void App::setTheme(int mode) {
    theme = std::clamp(mode, 0, 4);
    // The website's primary Radar Mode is a complete look: it writes every
    // surface. Advanced overrides are opt-in and survive until the next
    // primary change, exactly like src/radarTheme.js.
    for (int& surface : themeSurfaces) surface = theme;
    palette::apply(surfaceMode(1));
    saveUiPrefs();
    static const char* names[] = {"Full dark", "Transparent", "Cyan black", "Gold", "Gold transparent"};
    toastMessage(std::string("Radar theme: ") + names[theme]);
    invalidate();
}

void App::setSurfaceTheme(int surface, int mode) {
    if (surface < 0 || surface >= 5) return;
    themeSurfaces[surface] = std::clamp(mode, 0, 4);
    palette::apply(surfaceMode(1));
    saveUiPrefs();
    static const char* names[] = {"Full dark", "Transparent", "Cyan black", "Gold", "Gold transparent"};
    static const char* surfaces[] = {"Map / scope", "Aircraft panel", "Chat", "ARR / DEP boards", "Notifications"};
    toastMessage(std::string(surfaces[surface]) + " theme: " + names[themeSurfaces[surface]]);
    invalidate();
}

void App::toggleBackgroundUpdates() {
    bool next = !backgroundUpdates.load();
    backgroundUpdates = next;
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"BackgroundUpdates", next ? L"1" : L"0");
    toastMessage(next ? "Background downloads on. Installing still needs your click."
                      : "Background downloads off. Updates wait for your click.");
    publish(*snapshot());
    invalidate();
}

void App::applySuggestedSettings() {
    labelSize = 12; groundLabelSize = 12; groundLabelsNm = 5;
    autoLabelLayout = true;
    userLabelOffsets.clear();
    autoLabelPlacements.clear();
    labelDrag = LabelDragState{};
    fplCallsignOnRadar = true; showFixes = true; fixLabels = true; fixTypes = false; fixColorMode = 0;
    fixFontTenths = 104; fixSizePercent = 90; airspaceBounds = true; speedVectors = true;
    vectorMinutes = 1; windArrow = true; trailMode = 2; trailSelectedOnly = true; predictedTrack = false;
    approachLines = true; ilsCones = true; followAtis = true;
    approachRunwayManual = false; atisApproachAllowed = true;
    approachRunways.clear(); approachRunwaysAuto.clear(); approachRunwaysManual.clear();
    // The website's Suggested values (src/main.js applySuggestedSettings):
    // Voice Alerts off, robotic master on, My Position CTR, ATIS/claim
    // 70%, queue 76%, the rest 20%, traffic voice off.
    centreMode = true; centreDebug = false; scopePosition = "CTR";
    voiceAlerts = false; voiceAtis = true; scopeToasts = true; atisChime = true;
    airspaceChime = true; routePreview = true; routeSelectedOnly = true;
    airspaceCapNm = 40; alertScope = 0;
    notifyAtis = notifyClaim = notifyQueue = notifyOnline = true;
    // 9.1.0: the preset a new controller flies with. Traffic Advisory is on
    // and every channel starts at 20%, like the web Suggested preset.
    notifyAirspace = true; notifyTraffic = true; notifyFpl = true;
    notifySurface = true;
    volumeAtis = volumeClaim = volumeQueue = 20;
    volumeOnline = volumeAirspace = volumeTraffic = volumeFpl = volumeSurface = 20;
    masterVolume = 20;
    minimalToolbar = true;
    sentenceHelperEnabled = false;
    theme = 1;
    for (int& surface : themeSurfaces) surface = 1;
    settingsAdvanced = false;
    settingsMenu.clear();
    palette::apply(surfaceMode(1));
}

void App::openUpdater(const std::string& version) {
    std::wstring updater = joinPath(appDir(), L"ATC24RadarUpdater.exe");
    if (!fileExists(updater)) {
        openUrl(client.origin + L"/download");
        return;
    }
    // --install carries the version the app offered. The updater opens its
    // window, verifies the signed manifest and the staged files, closes the
    // app and replaces only the changed files. Without the version INSTALL
    // used to open a second window and wait for another click.
    std::wstring args = L"--show";
    if (!version.empty() && validReleaseVersion(version)) {
        args += L" --install " + utf8ToWide(version);
    }
    launchProcess(updater, args, false);
}

void App::deepLink(const std::string& url) {
    std::string query = url;
    size_t question = query.find('?');
    if (question == std::string::npos) return;
    query = query.substr(question + 1);
    std::string code;
    for (const auto& part : atc::split(query, '&')) {
        auto eq = part.find('=');
        if (eq == std::string::npos) continue;
        if (part.substr(0, eq) == "code") code = part.substr(eq + 1);
    }
    if (code.empty()) {
        toastMessage("The browser did not return a sign-in code. Try again.");
        return;
    }
    postCommand("deep:" + code);
    loginBusy = false;
}

std::string App::rpcActivityText(const Snapshot& snap) const {
    const std::string seat = snap.position.label();
    if (!seat.empty()) return "Controlling " + seat + " at ATC24";
    if (snap.position.queued) {
        std::string queued = "Queued in " + snap.position.queueAirport;
        if (snap.position.queueRank > 0) queued += " (#" + std::to_string(snap.position.queueRank) + ")";
        return queued + " at ATC24";
    }
    // Privacy mode 1 shares nothing except the seat/queue line above. Mode 0
    // also shares the page and what the controller is doing on it, which is
    // what the website's own Rich Presence is for.
    if (rpcPrivacy == 1) return "ATC24 Radar - desktop scope";

    if (!split && !pageOnly) {
        if (!selected.empty()) {
            for (const auto& ac : snap.aircraft) {
                if (ac.key != selected && ac.callsign != selected) continue;
                const std::string callsign = ac.callsign.empty() ? ac.key : ac.callsign;
                return "Tracking " + callsign + " on the scope";
            }
        }
        return "Watching the radar at " + airport;
    }

    std::string activity;
    switch (page) {
        case 0: activity = "Reading the ATIS board"; break;
        case 1: activity = "Watching the arrival / departure board"; break;
        case 2: activity = "Checking approaches for " + airport +
                            (approachRunway.empty() ? std::string() : " RWY " + approachRunway); break;
        case 3:
            activity = "Planning a flight";
            if (!planDep.empty() && !planArr.empty()) activity = "Planning " + planDep + " to " + planArr;
            break;
        case 4:
            activity = snap.replay.callsign.empty() ? "Browsing the replay archive"
                                                     : "Replaying " + snap.replay.callsign;
            break;
        case 5: activity = "Checking the system status"; break;
        case 6: activity = "Reading the desktop guide"; break;
        case 7: activity = "Reading release notes"; break;
        case 8: activity = "Managing the account"; break;
        case 9: activity = "Adjusting radar settings"; break;
        case 10: activity = chatLocal ? "Talking in local chat" : "Talking in global chat"; break;
        case 11: activity = "Working the " + airport + " airspace"; break;
        case 12: activity = "Browsing the live traffic list"; break;
        case 13: activity = "Viewing online ATC positions"; break;
        case 24: activity = "Reading the " + airport + " airport overview"; break;
        case 14: activity = "In the app settings"; break;
        case 15: activity = "In ATC24Browser"; break;
        case 16: activity = "Reviewing landing sequence and watchlist"; break;
        default: activity = "On the radar page"; break;
    }
    return pageOnly ? activity + " · page only" : activity + " · split view";
}

std::string App::rpcDetailsText(const Snapshot& snap) const {
    if (rpcPrivacy == 1 || snap.position.queued || !snap.position.label().empty()) return "ATC24 Radar";
    return "ATC24 Radar · " + airport + " · " + wideToUtf8(scopeRangeText(range));
}

std::string App::rpcStatusLabel() const {
    if (rpcPrivacy == 2) return "off - privacy";
    if (rpcClientId.empty()) return "not configured";
    if (!rpc) return "off";
    const std::string state = rpc->status();
    if (state == "live") return "live";
    if (state == "ready") return "connected";
    if (state == "connecting") return "connecting to Discord";
    if (state == "disconnected") return "Discord closed - retrying";
    if (state == "error") return "Discord offline - retrying";
    return "off";
}

void App::stopRpc() {
    if (rpc) {
        rpc->stop();
        delete rpc;
        rpc = nullptr;
    }
    rpcLastDetails.clear();
    rpcLastState.clear();
    rpcStatus = rpcPrivacy == 2 ? "off - privacy" : "off";
}

void App::restartRpc() {
    stopRpc();
    if (rpcPrivacy == 2 || rpcClientId.empty()) return;
    auto snap = snapshot();
    if (!snap->signedIn) return;
    rpc = new RpcClient();
    if (!rpc->start(rpcClientId)) {
        delete rpc;
        rpc = nullptr;
        rpcStatus = "not configured";
        return;
    }
    rpcRetryAt = GetTickCount() + 15000;
    rpcLastUpdate = 0;
    rpcStatus = rpc->status();
}

void App::setRpcPrivacy(int mode) {
    rpcPrivacy = std::clamp(mode, 0, 2);
    saveUiPrefs();
    stopRpc();
    if (rpcPrivacy != 2) restartRpc();
    static const char* names[] = {
        "Discord Rich Presence: sharing everything",
        "Discord Rich Presence: only your ATC seat or queue place",
        "Discord Rich Presence: sharing nothing",
    };
    toastMessage(names[rpcPrivacy]);
    invalidate();
}

void App::refreshAirspaceZone() {
    if (scopeMarkAirport != airport) {
        scopeMarkAirport = airport;
        scopeMarks.clear();
    }
    const AirportPoint* field = findAirport(airport);
    if (!field) {
        if (!airspaceOutline.empty() || !airspaceOutlineKey.empty()) {
            airspaceOutline.clear();
            airspaceOutlineKey.clear();
            airspaceChartDerived = false;
            airspaceInside.clear();
            ++airspaceOutlineVersion;
        }
        return;
    }

    const std::string zoneKey = airport + "#" + std::to_string(airspaceCapNm);
    if (airspaceOutlineKey == zoneKey && airspaceOutline.size() >= 3) return;

    struct AirspaceZoneCache {
        std::vector<std::pair<float, float>> polygon;
        bool chartDerived = false;
    };
    static std::map<std::string, AirspaceZoneCache> zones;
    auto zone = zones.find(zoneKey);
    if (zone == zones.end()) {
        // Port of src/airspace.js buildAirspaceZone(): 3-degree rays, the
        // Settings radius as a STARTING cap and a 4x search limit, gap
        // interpolation, and the documented circle fallback when the chart
        // draws no usable boundary around the field.
        const float cap = std::max(5, airspaceCapNm) * 33.0714286f;
        const float search = cap * 4.0f;
        const int rays = 120;
        std::vector<float> reach((size_t)rays, -1.0f);
        int bounded = 0;
        for (int r = 0; r < rays; ++r) {
            const float angle = (float)r * 3.14159265f / 180.0f * 3.0f;
            const float dx = std::sin(angle), dy = -std::cos(angle);
            float nearest = search;
            for (int b = 0; b < mapdata::BOUNDARY_COUNT; ++b) {
                const auto& shape = mapdata::BOUNDARIES[b];
                for (int i = 1; i < shape.count; ++i) {
                    const float ax = shape.points[i - 1].x;
                    const float ay = shape.points[i - 1].y;
                    const float sx = shape.points[i].x - ax;
                    const float sy = shape.points[i].y - ay;
                    const float den = dx * sy - dy * sx;
                    if (std::fabs(den) < 1e-7f) continue;
                    const float qx = ax - field->x;
                    const float qy = ay - field->y;
                    const float t = (qx * sy - qy * sx) / den;
                    const float u = (qx * dy - qy * dx) / den;
                    if (t > 0.5f && t < nearest && u >= 0.0f && u <= 1.0f) nearest = t;
                }
            }
            if (nearest < search - 1e-3f) {
                reach[(size_t)r] = nearest;
                ++bounded;
            }
        }
        const bool chartDerived = bounded >= std::max(3, (int)std::ceil(rays * 0.25f));
        if (!chartDerived) {
            for (int r = 0; r < rays; ++r) reach[(size_t)r] = cap;
        } else {
            for (int r = 0; r < rays; ++r) {
                if (reach[(size_t)r] >= 0.0f) continue;
                int back = 0, ahead = 0;
                while (back < rays && reach[(size_t)((r - back + rays) % rays)] < 0.0f) ++back;
                while (ahead < rays && reach[(size_t)((r + ahead) % rays)] < 0.0f) ++ahead;
                const float prev = reach[(size_t)((r - back + rays) % rays)];
                const float next = reach[(size_t)((r + ahead) % rays)];
                if (back < rays && ahead < rays) {
                    reach[(size_t)r] = prev + (next - prev) * ((float)back / (float)(back + ahead));
                } else {
                    reach[(size_t)r] = cap;
                }
            }
        }
        AirspaceZoneCache cached;
        cached.chartDerived = chartDerived;
        cached.polygon.reserve((size_t)rays);
        for (int r = 0; r < rays; ++r) {
            const float angle = (float)r * 3.14159265f / 180.0f * 3.0f;
            const float dx = std::sin(angle), dy = -std::cos(angle);
            cached.polygon.push_back({field->x + dx * reach[(size_t)r], field->y + dy * reach[(size_t)r]});
        }
        zone = zones.emplace(zoneKey, std::move(cached)).first;
    }

    // The map shades the same polygon the entry/exit test uses, so the
    // controller can see the sector the alerts are talking about. It is built
    // even with no aircraft on the feed, exactly like the website: selecting a
    // field draws its airspace regardless of traffic or ATC position.
    airspaceOutline = zone->second.polygon;
    airspaceChartDerived = zone->second.chartDerived;
    airspaceOutlineKey = zoneKey;
    airspaceInside.clear();
    ++airspaceOutlineVersion;
}

void App::loadWatchlist() {
    watchlist.clear();
    std::string content;
    if (!readFile(appDataFile(L"watchlist.txt"), content)) return;
    std::istringstream lines(content);
    std::string line;
    while (std::getline(lines, line)) {
        line = upper(trim(line));
        if (line.empty() || line[0] == '#') continue;
        if (line.size() > 16) line.resize(16);
        if (std::find(watchlist.begin(), watchlist.end(), line) == watchlist.end()) {
            watchlist.push_back(line);
            if (watchlist.size() >= 50) break;
        }
    }
}

void App::saveWatchlist() {
    std::string content;
    for (const auto& entry : watchlist) {
        if (!content.empty()) content += "\n";
        content += entry;
    }
    writeFileAtomic(appDataFile(L"watchlist.txt"), content);
}

void App::recordPositionSession() {
    if (parity.sessionRecorded || parity.sessionStartedAt <= 0) return;
    parity.sessionRecorded = true;
    auto snap = snapshot();
    const long long endedAt = (long long)std::time(nullptr);
    const auto report = parity::buildShiftReport(airport, snap->user.displayName(),
                                                 parity.sessionStartedAt, endedAt,
                                                 (int)parity.seenTraffic.size(), parity.landings,
                                                 parity.departures, parity.events);
    const auto rating = parity::scorePositionSession(airport, parity.sessionStartedAt, endedAt,
                                                     (int)parity.seenTraffic.size(), parity.landings,
                                                     parity.departures, parity.events);
    parity::PositionHistoryEntry entry;
    entry.id = std::to_string(endedAt) + "-" + upper(airport);
    entry.station = upper(airport);
    entry.controller = snap->user.displayName();
    entry.startedAt = parity.sessionStartedAt;
    entry.endedAt = endedAt;
    entry.durationSeconds = report.durationSeconds;
    entry.trafficCount = (int)parity.seenTraffic.size();
    entry.landings = parity.landings;
    entry.departures = parity.departures;
    entry.events = (int)parity.events.size();
    entry.score = rating.score;
    entry.grade = rating.grade;
    entry.summary = rating.summary;
    parity::appendPositionHistory(appDataFile(L"position_history.tsv"), entry);
}

void App::joinTeam() {
    if (parity.teamJoined) return;
    auto snap = snapshot();
    parity.teamError.clear();
    parity.teamJoined = true;
    parity.teamId = "ATC-" + std::to_string(GetCurrentProcessId()) + "-" + std::to_string(GetTickCount());
    parity.teamName = snap->user.displayName();
    if (parity.teamName.empty()) parity.teamName = "ATC " + std::to_string(GetCurrentProcessId());
    parity.teamJoinedAt = (long long)std::time(nullptr);
    parity.teamSeenAt = 0;
    parity::TeamMember me;
    me.id = parity.teamId;
    me.name = parity.teamName;
    me.joinedAt = parity.teamJoinedAt;
    me.lastSeen = parity.teamJoinedAt;
    parity::saveTeamMember(appDataFile(L"team_room.tsv"), parity::teamRoomCode(airport), me);
    refreshTeam();
    toastMessage("Joined " + parity::teamRoomCode(airport) + " as a team controller.");
}

void App::leaveTeam() {
    if (!parity.teamJoined) return;
    parity::removeTeamMember(appDataFile(L"team_room.tsv"), parity::teamRoomCode(airport), parity.teamId);
    parity.teamJoined = false;
    parity.teamMembers.clear();
    toastMessage("Left the team room.");
}

void App::refreshTeam() {
    parity.teamMembers = parity::loadTeamMembers(appDataFile(L"team_room.tsv"),
                                                 parity::teamRoomCode(airport),
                                                 (long long)std::time(nullptr));
}

} // namespace atc
