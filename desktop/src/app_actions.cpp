#include "app_internal.h"

namespace atc {
using namespace app_detail;

namespace {
long long parseReplayNumber(const std::string& value) {
    try {
        return std::stoll(value);
    } catch (...) {
        return 0;
    }
}

std::string localTimezoneOffset(const std::string& date, const std::string& hour, const std::string& minute) {
    int year = 0, month = 0, day = 0;
    if (std::sscanf(date.c_str(), "%d-%d-%d", &year, &month, &day) != 3 || year < 1970
        || month < 1 || month > 12 || day < 1 || day > 31) {
        const std::time_t now = std::time(nullptr);
        std::tm local{};
        localtime_s(&local, &now);
        year = local.tm_year + 1900;
        month = local.tm_mon + 1;
        day = local.tm_mday;
    }
    int hh = (int)parseReplayNumber(hour);
    int mm = (int)parseReplayNumber(minute);
    hh = std::clamp(hh, 0, 23);
    mm = std::clamp(mm, 0, 59);
    std::tm localFields{};
    localFields.tm_year = year - 1900;
    localFields.tm_mon = month - 1;
    localFields.tm_mday = day;
    localFields.tm_hour = hh;
    localFields.tm_min = mm;
    localFields.tm_isdst = -1;
    const __time64_t localEpoch = _mktime64(&localFields);
    std::tm utcFields{};
    utcFields.tm_year = year - 1900;
    utcFields.tm_mon = month - 1;
    utcFields.tm_mday = day;
    utcFields.tm_hour = hh;
    utcFields.tm_min = mm;
    utcFields.tm_isdst = 0;
    const __time64_t utcEpoch = _mkgmtime64(&utcFields);
    long long offsetMinutes = (long long)std::llround(std::difftime(utcEpoch, localEpoch) / 60.0);
    offsetMinutes = std::max(-14 * 60LL, std::min(14 * 60LL, offsetMinutes));
    const char sign = offsetMinutes < 0 ? '-' : '+';
    const long long absMinutes = std::llabs(offsetMinutes);
    char buffer[16];
    std::snprintf(buffer, sizeof(buffer), "%c%02lld:%02lld", sign, absMinutes / 60, absMinutes % 60);
    return buffer;
}

std::string replayRequestKey(const std::string& callsign, long long from, long long to) {
    return callsign + "|" + std::to_string(from) + "|" + std::to_string(to);
}
} // namespace

void App::handleAction(const std::string& id) {
    if (handleExtraAction(id)) return;
    // Settings is the website's docked overlay. The status-bar gear toggles
    // it without moving the radar into a split workspace.
    if (id == "notepad:toggle") {
        if (!snapshot()->signedIn) {
            toastMessage("Sign in to use the notepad.");
            return;
        }
        notepadOpen = !notepadOpen;
        if (notepadOpen) {
            notepadFollow = true;
            focusField = 24;
        } else {
            if (focusField == 24) focusField = 0;
            saveUiPrefs();
        }
        invalidate();
        return;
    }
    if (id == "notepad:close") {
        notepadOpen = false;
        if (focusField == 24) focusField = 0;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "notepad:block") return;
    if (id == "settings:open") {
        toolsOpen = false;
        settingsOpen = !settingsOpen;
        if (settingsOpen) { scrollSettings = 0.0f; scrollSettingsTarget = 0.0f; settingsOpenedAt = GetTickCount(); animationUntil = settingsOpenedAt + 260; }
        settingsMenu.clear();
        focusField = 0;
        invalidate();
        return;
    }
    if (id == "open:airport-overview") {
        toolsOpen = false;
        if (page != 24) scrollAirport = 0.0f;
        page = 24;
        split = true;
        pageOnly = false;
        airportMenu = false;
        focusField = 0;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "nav:page:9") {
        settingsOpen = true;
        scrollSettings = 0.0f;
        scrollSettingsTarget = 0.0f;
        settingsMenu.clear();
        focusField = 0;
        invalidate();
        return;
    }
    if (id == "settings:block" || id == "ux:block" || id == "search:block" ||
        id == "shortcuts:block") return;
    if (id == "search:open") {
        if (!snapshot()->signedIn) return;
        searchOpen = true;
        searchQuery.clear();
        searchIndex = 0;
        focusField = 0;
        buildSearchResults();
        invalidate();
        return;
    }
    if (id == "search:close") {
        searchOpen = false;
        focusField = 0;
        invalidate();
        return;
    }
    if (id.rfind("search:result:", 0) == 0) {
        int index = 0;
        try { index = std::stoi(id.substr(14)); } catch (...) { index = 0; }
        runSearchResult(index);
        return;
    }
    if (id == "help:shortcuts") {
        if (!snapshot()->signedIn) return;
        shortcutsOpen = true;
        searchOpen = false;
        focusField = 0;
        invalidate();
        return;
    }
    if (id == "shortcuts:close") {
        shortcutsOpen = false;
        invalidate();
        return;
    }
    if (id == "intro:start") {
        introDismissed = true;
        tutorialLesson = 0;
        tutorialStep = 0;
        scrollGuide = 0;
        page = 6;
        split = true;
        pageOnly = false;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "intro:later") {
        introDismissed = true;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "resume:open") {
        if (resumePage >= 0 && resumePage <= 24) {
            page = resumePage;
            split = true;
            pageOnly = false;
        }
        resumeDismissed = true;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "resume:dismiss") {
        resumeDismissed = true;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "theme:preview") {
        setTheme(1);
        themeOfferPending = false;
        regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"UxThemeOfferSeen", SUGGESTED_AUTO_VERSION);
        saveUiPrefs();
        toastMessage("Transparent theme applied.");
        invalidate();
        return;
    }
    if (id == "theme:keep") {
        themeOfferPending = false;
        regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"UxThemeOfferSeen", SUGGESTED_AUTO_VERSION);
        saveUiPrefs();
        toastMessage("Your current theme is kept.");
        invalidate();
        return;
    }
    if (id == "whatsnew:details") {
        whatsNewPending = false;
        regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"UxWhatsNewSeen", APP_VERSION);
        page = 7;
        split = true;
        pageOnly = false;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "whatsnew:close") {
        whatsNewPending = false;
        regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"UxWhatsNewSeen", APP_VERSION);
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "alerts:mute") {
        if ((GetKeyState(VK_SHIFT) & 0x8000) != 0) {
            handleAction("settings:open");
            return;
        }
        soundMuted = !soundMuted;
        if (soundMuted) {
            std::lock_guard<std::mutex> lock(g_voiceMutex);
            g_voiceQueue.clear();
        }
        saveUiPrefs();
        toastMessage(soundMuted ? "New alerts are muted." : "Alerts are on.");
        invalidate();
        return;
    }
    if (id == "settings:colorsafe") {
        colorSafeTraffic = !colorSafeTraffic;
        saveUiPrefs();
        toastMessage(colorSafeTraffic ? "Colour-safe traffic symbols are on." : "Colour-safe traffic symbols are off.");
        invalidate();
        return;
    }
    if (id == "settings:compact") {
        compactRows = !compactRows;
        saveUiPrefs();
        toastMessage(compactRows ? "Compact tables are on." : "Comfortable tables are on.");
        invalidate();
        return;
    }
    if (id == "settings:close") {
        settingsOpen = false;
        settingsMenu.clear();
        focusField = 0;
        invalidate();
        return;
    }
    if (id == "settings:menu:close") {
        if (!settingsMenu.empty()) { settingsMenu.clear(); invalidate(); }
        return;
    }
    if (id == "settings:advanced") {
        settingsAdvanced = !settingsAdvanced;
        invalidate();
        return;
    }
    if (id == "settings:themereset") {
        for (int& surface : themeSurfaces) surface = theme;
        saveUiPrefs();
        toastMessage("Every surface now uses the Radar Mode theme.");
        invalidate();
        return;
    }
    if (id.rfind("settings:slide:", 0) == 0) {
        const std::string key = id.substr(15);
        auto found = settingsSelectRects.find("slider:" + key);
        if (found != settingsSelectRects.end() && found->second.valid()) {
            const float t = std::clamp((mouseX - found->second.x) / std::max(1.0f, found->second.w), 0.0f, 1.0f);
            const int value = std::clamp((int)std::lround(t * 20.0f) * 5, 0, 100);
            int* target = nullptr;
            if (key == "atis") target = &volumeAtis;
            else if (key == "claim") target = &volumeClaim;
            else if (key == "queue") target = &volumeQueue;
            else if (key == "online") target = &volumeOnline;
            else if (key == "airspace") target = &volumeAirspace;
            else if (key == "traffic") target = &volumeTraffic;
            else if (key == "fpl") target = &volumeFpl;
            else if (key == "surface") target = &volumeSurface;
            if (target) {
                *target = value;
                saveUiPrefs();
                invalidate();
            }
        }
        return;
    }
    if (id.rfind("settings:menu:", 0) == 0) {
        const std::string key = id.substr(14);
        settingsMenu = settingsMenu == key ? std::string() : key;
        invalidate();
        return;
    }
    if (id.rfind("settings:pick:", 0) == 0) {
        const std::string rest = id.substr(14);
        const size_t splitAt = rest.rfind(':');
        if (splitAt == std::string::npos) return;
        const std::string key = rest.substr(0, splitAt);
        int choice = 0;
        try { choice = std::stoi(rest.substr(splitAt + 1)); } catch (...) { return; }
        static const int primaryModes[] = {4, 3, 0, 1, 2};
        if (key == "radarmode") {
            if (choice >= 0 && choice < 5) setTheme(primaryModes[choice]);
        } else if (key == "thememap" || key == "themepanel" || key == "themechat" ||
                   key == "themeboards" || key == "themetoasts") {
            static const int surfaceIndex[] = {0, 1, 2, 3, 4};
            const std::string keys[] = {"thememap", "themepanel", "themechat", "themeboards", "themetoasts"};
            for (int i = 0; i < 5; ++i) {
                if (key == keys[i] && choice >= 0 && choice < 5) setSurfaceTheme(surfaceIndex[i], primaryModes[choice]);
            }
        } else if (key == "fixcolor") {
            fixColorMode = std::clamp(choice, 0, 2);
        } else if (key == "vectormin") {
            vectorMinutes = std::clamp(choice + 1, 1, 3);
        } else if (key == "trail") {
            trailMode = std::clamp(choice, 0, 2);
        } else if (key == "alertscope") {
            const int next = std::clamp(choice, 0, 2);
            if (next != alertScope) {
                alertScope = next;
                resetAlertQueue();
            }
        } else if (key == "scopepos") {
            static const char* positions[] = {"", "TWR", "APP", "CTR", "GND", "DEL"};
            scopePosition = (choice >= 0 && choice < 6) ? positions[choice] : "";
        }
        settingsMenu.clear();
        saveUiPrefs();
        invalidate();
        return;
    }
    // The website's CHAT button is a floating panel toggle, not a page. Keep
    // the existing nav id so old shortcuts still land on the real component.
    if (id == "nav:page:10") {
        chatOpen = true;
        focusField = 20;
        if (chatLocal) chatUnreadLocal = 0; else chatUnreadGlobal = 0;
        scrollChat = 0.0f;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "layout:fit") {
        layoutViewW = 0.0f;
        layoutViewH = 0.0f;
        invalidate();
        return;
    }
    // Turn 26: web ground bar zoom buttons (#zoom-in / #zoom-out). They reuse
    // the wheel zoom step anchored at the centre of the chart.
    if (id == "ground:zoom:in" || id == "ground:zoom:out") {
        if (page == 22 && layoutRect.valid())
            wheel(id == "ground:zoom:in" ? 120.0f : -120.0f, layoutRect.cx(), layoutRect.cy());
        return;
    }
    // Turn 22: the web ground view camera controls (#layout-toggle, #cam-flip,
    // #cam-tilt). LAYOUT hides only the layout overlay; FLIP mirrors X; TILT
    // steps 0 -> 15 -> 30 -> 45 -> 60 -> 0 degrees, like the web range input.
    if (id == "layout:toggle") {
        groundLayoutOn = !groundLayoutOn;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "layout:flip") {
        groundFlip = !groundFlip;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "layout:tilt") {
        groundTilt += 15;
        if (groundTilt > 60) groundTilt = 0;
        saveUiPrefs();
        invalidate();
        return;
    }
    // Turn 23: web cam-rot-cw / cam-rot-ccw / cam-reset. The camera persists
    // in the registry (GroundFlip / GroundTilt / GroundRot), like the web
    // localStorage atasoft_ground_camera_v1.
    if (id == "layout:rotcw") {
        groundRot = (groundRot + 90) % 360;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "layout:rotccw") {
        groundRot = (groundRot + 270) % 360;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "layout:reset") {
        groundFlip = false;
        groundTilt = 0;
        groundRot = 0;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "nav:tools") {
        // Turn 25: the single bar's long tail (tabs, scope row, VOL, DOWNLOAD
        // APP) opens in one dropdown sheet under the bar; the chrome height
        // stays 46 px.
        toolsOpen = !toolsOpen;
        if (toolsOpen) airportMenu = false;
        invalidate();
        return;
    }
    if (id == "tools:close") { toolsOpen = false; invalidate(); return; }
    if (id == "nav:page:22") {
        // Turn 25: the ground view is ONE full-window panel like the web
        // ground view (no 665x620 split pane, no radar beside it). A second
        // GROUND click from the ground view returns to the scope.
        if (page == 22 && pageOnly && !split) {
            handleAction("nav:radar");
            return;
        }
        page = 22;
        split = false;
        pageOnly = true;
        focusField = 0;
        airportMenu = false;
        introDismissed = true;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id.rfind("nav:page:", 0) == 0 || id.rfind("stats:", 0) == 0) {
        if (id == "stats:aircraft") page = 12;
        else if (id == "stats:atc") page = 13;
        else if (id == "stats:issues") page = 5;
        else if (id.rfind("nav:page:", 0) == 0) page = std::clamp(std::stoi(id.substr(9)), 0, 25);
        else return;
        // Turn 25: page 22 is always the single full-window ground panel.
        if (page == 22) { split = false; pageOnly = true; } else { split = true; pageOnly = false; }
        focusField = 0;
        airportMenu = false;
        if (page == 4) replayListRequested = false;
        if (page == 16) radarToolsRequestAt = 0;
        if (page == 1 || page == 18) lastBoardRequest.clear();
        if (page == 10) { chatPollAt = 0; focusField = 20; }
        introDismissed = true;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "browser:back") { browser.back(); invalidate(); return; }
    if (id == "browser:forward") { browser.forward(); invalidate(); return; }
    if (id == "browser:reload") {
        // After a connection error a plain reload keeps the same stale proxy/
        // DNS state inside WebView2, so rebuild the environment and retry the
        // address instead. Normal reloads keep working as before.
        if (browser.navigationFailed()) {
            const std::wstring failed = browser.failedUrl();
            browser.restartTo(failed.empty() ? L"https://www.youtube.com" : failed);
        } else {
            browser.reload();
        }
        invalidate();
        return;
    }
    if (id == "browser:home") {
        browser.home();
        browserAddress.clear();
        browserAddressEditing = false;
        focusField = 0;
        invalidate();
        return;
    }
    if (id == "browser:go") { browseTo(browserAddress); return; }
    if (id == "browser:youtube") { browseTo(L"https://www.youtube.com"); return; }
    if (id == "browser:music") { browseTo(L"https://music.youtube.com"); return; }
    if (id == "browser:google") { browseTo(L"https://www.google.com"); return; }
    if (id == "browser:wikipedia") { browseTo(L"https://en.wikipedia.org"); return; }
    if (id == "browser:retry") {
        browser.restart();
        browserAddressEditing = false;
        focusField = 0;
        invalidate();
        return;
    }
    if (id == "browser:runtime") {
        openUrl(L"https://go.microsoft.com/fwlink/p/?LinkId=2124703");
        return;
    }
    if (id == "nav:radar") {
        split = false;
        pageOnly = false;
        page = 0;
        focusField = 0;
        browserViewRect = {};
        layoutDragging = false;
        layoutRect = {};
        if (mouseDown || draggingRadar || draggingSplit) ReleaseCapture();
        mouseDown = false;
        draggingRadar = false;
        draggingSplit = false;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "nav:mode:radar") { split = false; pageOnly = false; page = 0; focusField = 0; airportMenu = false; browserViewRect = {}; groundRetryAt = 0; layoutDragging = false; layoutRect = {}; if (mouseDown || draggingRadar || draggingSplit) ReleaseCapture(); mouseDown = false; draggingRadar = false; draggingSplit = false; saveUiPrefs(); invalidate(); return; }
    if (id == "nav:mode:split") { if (page == 22) { split = false; pageOnly = true; } else { split = true; pageOnly = false; } saveUiPrefs(); invalidate(); return; }
    if (id == "nav:mode:page") {
        // Turn 25: the ground view is always the single full-window panel.
        if (page == 22) { split = false; pageOnly = true; }
        else { split = true; pageOnly = true; }
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "nav:split") {
        split = !split;
        pageOnly = false;
        if (split && page < 0) page = 0;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "time:toggle") { utcClock = !utcClock; saveUiPrefs(); invalidate(); return; }
    if (id == "ground:toggle") { showGroundAircraft = !showGroundAircraft; saveUiPrefs(); invalidate(); return; }
    if (id == "apts:toggle") { showAllAirports = !showAllAirports; saveUiPrefs(); invalidate(); return; }
    if (id == "airport:menu") { airportMenu = !airportMenu; if (airportMenu) toolsOpen = false; invalidate(); return; }
    if (id == "airport:menu:close") { airportMenu = false; invalidate(); return; }
    if (id == "toast:close" || id.rfind("toast:close:", 0) == 0) {
        if (id == "toast:close") {
            if (!toasts.empty()) toasts.pop_front();
        } else {
            try {
                const size_t index = (size_t)std::stoul(id.substr(12));
                if (index < toasts.size()) toasts.erase(toasts.begin() + (long)index);
            } catch (...) {}
        }
        if (toasts.empty()) toast.clear();
        invalidate();
        return;
    }
    if (id == "handoff:clear") {
        handoffRows.clear();
        invalidate();
        return;
    }
    if (id.rfind("traffic:close:", 0) == 0) {
        const std::string prefix = "traffic:close:";
        const std::string key = id.substr(prefix.size());
        trafficDismissed.insert(key);
        trafficCards.erase(std::remove_if(trafficCards.begin(), trafficCards.end(),
                                          [&](const TrafficCard& card) { return card.key == key; }),
                           trafficCards.end());
        invalidate();
        return;
    }
    if (id == "find:callsign") {
        // The website search box takes an airport code or name as well as a
        // callsign, so "IBTH", "Barthelemy" or "Perth" selects that field
        // instead of reporting "No aircraft match".
        const std::string query = lower(trim(search));
        if (!query.empty()) {
            size_t count = 0;
            const AirportPoint* airports = airportTable(count);
            const AirportPoint* match = nullptr;
            for (size_t i = 0; i < count && !match; ++i) {
                if (lower(airports[i].code) == query) match = &airports[i];
            }
            for (size_t i = 0; i < count && !match; ++i) {
                const std::string name = lower(airports[i].name ? airports[i].name : "");
                if (!name.empty() && name.find(query) != std::string::npos) match = &airports[i];
            }
            if (match) {
                const std::string name = match->name ? match->name : match->code;
                handleAction("airport:" + std::string(match->code));
                toastMessage(name + " selected.");
                invalidate();
                return;
            }
        }
        auto snap = snapshot();
        int matches = 0;
        std::string first;
        for (const auto& ac : snap->aircraft) {
            const std::string haystack = lower(ac.callsign + " " + ac.key + " " + ac.type + " " +
                                               ac.dep + " " + ac.arr + " " + ac.player);
            if (!search.empty() && haystack.find(lower(search)) != std::string::npos) {
                ++matches;
                if (first.empty()) first = ac.key;
            }
        }
        if (!first.empty()) selected = first;
        toastMessage(matches == 0 ? "No aircraft match that search."
                                  : std::to_string(matches) + " aircraft match. First one selected.");
        invalidate();
        return;
    }
    if (id.rfind("airport:", 0) == 0) {
        airportMenu = false;
        invalidate();
    }
    if (id == "nav:account") {
        page = 8;
        split = true;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id.rfind("rpc:privacy:", 0) == 0) {
        try { setRpcPrivacy(std::stoi(id.substr(12))); } catch (...) {}
        return;
    }
    if (id == "rpc:reconnect") {
        restartRpc();
        toastMessage(rpcStatus == "connecting" ? "Reconnecting Discord Rich Presence..." : "Discord Rich Presence restarted.");
        invalidate();
        return;
    }
    if (id == "atis:clear") { atisSearch.clear(); focusField = 0; invalidate(); return; }
    if (id == "atis:refresh") { postCommand("atis:refresh"); toastMessage("Fetching the published ATIS now."); return; }
    if (id == "atisgen:copy") {
        regenerateAtis();
        copyToClipboard(utf8ToWide(atisCommand));
        toastMessage(atisCommand.empty() ? "Nothing to copy yet." : "ATIS command copied to the clipboard.");
        invalidate();
        return;
    }
    if (id == "atisgen:use") {
        usePublishedAtis();
        invalidate();
        return;
    }
    if (id == "atisgen:charts") {
        atisChartsOfficial = !atisChartsOfficial;
        regenerateAtis();
        invalidate();
        return;
    }
    if (id.rfind("atisgen:dep:", 0) == 0 || id.rfind("atisgen:arr:", 0) == 0) {
        const bool departure = id.rfind("atisgen:dep:", 0) == 0;
        const std::string runway = id.substr(std::string("atisgen:dep:").size());
        auto& list = departure ? atisDepRunways : atisArrRunways;
        auto found = std::find(list.begin(), list.end(), runway);
        if (found != list.end()) list.erase(found); else list.push_back(runway);
        regenerateAtis();
        invalidate();
        return;
    }
    if (id == "atisgen:qnh") {
        focusField = 30;
        invalidate();
        return;
    }
    if (id.rfind("atis:view:", 0) == 0) {
        atisReportAirport = id.substr(10);
        invalidate();
        return;
    }
    if (id == "atis:report-close") {
        atisReportAirport.clear();
        invalidate();
        return;
    }
    if (id == "atis:report-block") return;
    if (id.rfind("atis:read:", 0) == 0) {
        const std::string code = id.substr(10);
        auto snap = snapshot();
        for (const auto& report : snap->atis) {
            if (report.airport != code) continue;
            // Item 2: READ ATIS speaks the same FAA/NATO broadcast the ATIS
            // change announcement uses (spoken_text.h atisBroadcast): the
            // NATO letter, ICAO letters, runway and altimeter in words - not
            // the raw report text with its abbreviations.
            speak(atc::spoken::atisBroadcast(report));
            toastMessage("Reading " + code + " ATIS " + report.letter);
            break;
        }
        return;
    }
    if (id == "airport:next") {
        size_t count = 0;
        const AirportPoint* airports = airportTable(count);
        size_t index = 0;
        for (size_t i = 0; i < count; ++i) {
            if (airport == airports[i].code) { index = i; break; }
        }
        airport = airports[(index + 1) % count].code;
        resetStationAlerts();
        panX = panY = 0;
        selected.clear();
        approachRunway.clear();
        approachRunways.clear();
        approachRunwaysAuto.clear();
        approachRunwaysManual.clear();
        approachRunwayManual = false;
        atisSeen.clear();
        atisAppliedSignature.clear();
        atisDepRunways.clear();
        atisArrRunways.clear();
        atisGeneratedAirport.clear();
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id.rfind("airport:", 0) == 0) {
        std::string code = id.substr(8);
        if (findAirport(code)) {
            airport = code;
            resetStationAlerts();
            atisReportAirport.clear();
            panX = panY = 0;
            selected.clear();
            approachRunway.clear();
            approachRunways.clear();
            approachRunwaysAuto.clear();
            approachRunwaysManual.clear();
            approachRunwayManual = false;
            atisSeen.clear();
            atisAppliedSignature.clear();
            atisDepRunways.clear();
            atisArrRunways.clear();
            atisGeneratedAirport.clear();
            // A workshop draft belongs to the field it was started on.
            extras.routeDrawing = false;
            extras.routeDraft.clear();
            extras.suggestedRoute = -1;
            extras.suggestedText.clear();
            extras.chartSelected = -1;
            extras.chartViewer = false;
            extras.chartLoaded.clear();
            // Web parity: selecting an airport opens the airport overview
            // panel (src/airportPanel.js). Native shows the same content on
            // the AIRPORT OVERVIEW page beside the scope. Turn 26: on the
            // full-window ground panel the station menu is an overlay, so a
            // station switch keeps the ground view on the new field instead
            // of jumping to the overview page.
            if (page == 22 && (pageOnly || split)) {
                layoutRect = {};
            } else {
                if (page != 24) scrollAirport = 0.0f;
                page = 24;
                split = true;
                pageOnly = false;
            }
            saveUiPrefs();
            invalidate();
        }
        return;
    }
    // Zoom out (+) / in (-) in 5 NM steps. The fixed step is kept above the
    // old 0.5 NM floor; inside the ground band the view halves/doubles so one
    // press cannot jump straight to the apron floor.
    if (id == "range:+") { zoomTo(steppedScopeRange(range, 5.0f, false)); return; }
    if (id == "range:-") { zoomTo(steppedScopeRange(range, 5.0f, true)); return; }
    if (id.rfind("field:", 0) == 0) {
        std::string fieldName = id.substr(6);
        if (fieldName == "radar") focusField = 1;
        else if (fieldName == "atis") focusField = 2;
        else if (fieldName == "plan-callsign") focusField = 3;
        else if (fieldName == "plan-dep") focusField = 4;
        else if (fieldName == "plan-arr") focusField = 5;
        else if (fieldName == "plan-route") focusField = 6;
        else if (fieldName == "plan-level") focusField = 7;
        else if (fieldName == "chat") focusField = 20;
        else if (fieldName == "browser") {
            focusField = 40;
            browserAddressEditing = true;
            if (browserAddress.empty()) browserAddress = browser.url();
            SetFocus(hwnd);
        }
        else if (fieldName == "atisqnh") focusField = 30;
        else if (fieldName == "scratchpad") focusField = 21;
        else if (fieldName == "fp-callsign") focusField = atc::fpwin::FocusFpCallsign;
        else if (fieldName == "fp-route") focusField = atc::fpwin::FocusFpRoute;
        else if (fieldName == "fp-climb") focusField = atc::fpwin::FocusFpClimb;
        else if (fieldName == "fp-level") focusField = atc::fpwin::FocusFpLevel;
        else if (fieldName == "fp-dep") focusField = atc::fpwin::FocusFpDep;
        else if (fieldName == "fp-arr") focusField = atc::fpwin::FocusFpArr;
        else if (fieldName == "fp-squawk") focusField = atc::fpwin::FocusFpSquawk;
        else if (fieldName == "ops-fl") focusField = 22;
        else if (fieldName == "ops-squawk") focusField = 23;
        else if (fieldName == "ops-rwy") focusField = 31;
        else if (fieldName == "ops-sid") focusField = 32;
        else if (fieldName == "ops-stand") focusField = 33;
        else if (fieldName == "ops-rmk") focusField = 34;
        else if (fieldName == "route-name") focusField = 43;
        else if (fieldName == "watch-add") focusField = 44;
        else if (fieldName == "replay-date") focusField = 50;
        else if (fieldName == "replay-hour") focusField = 51;
        else if (fieldName == "replay-minute") focusField = 52;
        else if (fieldName == "replay-edit-callsign") focusField = 53;
        else if (fieldName == "replay-edit-alt") focusField = 54;
        else if (fieldName == "notepad") {
            focusField = 24;
            notepadFollow = true;
        }
        if ((focusField >= 22 && focusField <= 23) || (focusField >= 31 && focusField <= 34)) {
            auto draft = panelOpsDrafts.find(selected);
            if (draft == panelOpsDrafts.end()) {
                PanelOpsDraft value;
                auto snap = snapshot();
                auto record = snap->flightBoard.find(selected);
                if (record == snap->flightBoard.end()) {
                    for (const auto& ac : snap->aircraft) {
                        if (ac.key != selected && ac.callsign != selected) continue;
                        record = snap->flightBoard.find(ac.key.empty() ? ac.callsign : ac.key);
                        break;
                    }
                }
                if (record != snap->flightBoard.end()) {
                    value.level = record->second.fl;
                    value.squawk = record->second.squawk;
                    value.rwy = record->second.rwy;
                    value.sid = record->second.sid;
                    value.stand = record->second.stand;
                    value.rmk = record->second.rmk;
                    value.cleared = record->second.cleared == "1";
                }
                panelOpsDrafts[selected] = value;
            }
        }
        SetFocus(hwnd);
        invalidate();
        return;
    }
    if (id == "signin") {
        signIn();
        invalidate();
        return;
    }
    if (id == "signin:open") {
        // Reopen the exact challenge that is already pending. Starting a new
        // sign-in here would invalidate the page the user may still have open.
        auto snap = snapshot();
        if (snap->authUrl.empty()) {
            signIn();
        } else {
            copyToClipboard(utf8ToWide(snap->authUrl));
            if (!openUrl(utf8ToWide(snap->authUrl))) {
                toastMessage("Windows could not open a browser. The sign-in link is on your clipboard.");
            }
        }
        invalidate();
        return;
    }
    if (id.rfind("theme:", 0) == 0) {
        try { setTheme(std::stoi(id.substr(6))); } catch (...) {}
        return;
    }
    if (id == "appearance:suggested") {
        // The website's Suggested reset returns to the gold-transparent look
        // and a full radar, so the native client offers the same one-click
        // reset instead of making the user find both controls separately.
        setTheme(1);
        split = false;
        page = -1;
        saveUiPrefs();
        toastMessage("Suggested appearance restored: Transparent, full radar.");
        invalidate();
        return;
    }
    if (id == "signin:cancel") {
        loginBusy = false;
        postCommand("signin:cancel");
        invalidate();
        return;
    }
    if (id == "signin:copy") {
        auto snap = snapshot();
        if (!snap->authUrl.empty()) {
            copyToClipboard(utf8ToWide(snap->authUrl));
            toastMessage("Sign-in link copied. Paste it into any browser.");
        } else {
            toastMessage("Start sign-in first, then copy the link.");
        }
        invalidate();
        return;
    }
    if (id == "window:min") { ShowWindow(hwnd, SW_MINIMIZE); return; }
    if (id == "window:fullscreen") { toggleFullscreen(); return; }
    if (id == "window:max") {
        // From fullscreen the maximize button returns to the normal window
        // (same as pressing F11 a second time).
        if (fullscreen) { toggleFullscreen(); return; }
        if (!maximized) {
            savedPlacement.length = sizeof(savedPlacement);
            GetWindowPlacement(hwnd, &savedPlacement);
            MONITORINFO monitor{};
            monitor.cbSize = sizeof(monitor);
            GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &monitor);
            SetWindowPos(hwnd, nullptr, monitor.rcWork.left, monitor.rcWork.top,
                         monitor.rcWork.right - monitor.rcWork.left, monitor.rcWork.bottom - monitor.rcWork.top,
                         SWP_NOZORDER | SWP_FRAMECHANGED);
            maximized = true;
        } else {
            SetWindowPos(hwnd, nullptr, savedPlacement.rcNormalPosition.left, savedPlacement.rcNormalPosition.top,
                         savedPlacement.rcNormalPosition.right - savedPlacement.rcNormalPosition.left,
                         savedPlacement.rcNormalPosition.bottom - savedPlacement.rcNormalPosition.top,
                         SWP_NOZORDER | SWP_FRAMECHANGED);
            maximized = false;
        }
        return;
    }
    if (id == "window:close") { DestroyWindow(hwnd); return; }
    if (id == "board:dep") { boardType = "dep"; lastBoardRequest.clear(); invalidate(); return; }
    if (id == "board:arr") { boardType = "arr"; lastBoardRequest.clear(); invalidate(); return; }
    if (id == "board:refresh") { lastBoardRequest.clear(); invalidate(); return; }
    if (id == "board:autosquawk") {
        auto snap = snapshot();
        const std::string me = snap->user.robloxName.empty() ? snap->user.displayName() : snap->user.robloxName;
        if (me.empty() || !snap->signedIn) {
            toastMessage("Sign in to assign shared squawks.");
            return;
        }
        auto mentionsMe = [&](const std::string& holder) {
            const std::string mine = trim(me);
            return !mine.empty() && lower(trim(holder)) == lower(mine);
        };
        bool ground = false, tower = false, centre = false, otherSurface = false;
        for (const auto& controller : snap->controllers) {
            // The online list publishes a centre under its own "CC" code.
            // IOCC CTR is the centre over ITKO, so a raw code comparison
            // silently denied AUTO SQK to exactly the controller covering
            // the field while Tower/Ground were offline.
            if (fieldForController(controller.airport) != airport) continue;
            const std::string position = upper(controller.position);
            if (mentionsMe(controller.holder)) {
                if (position == "GND") ground = true;
                else if (position == "TWR") tower = true;
                else if (position == "CTR") centre = true;
            } else if (position == "GND" || position == "TWR") {
                otherSurface = true;
            }
        }
        // scopeRosterKnown(): an empty or older-than-20 s roster cannot prove
        // that Tower/Ground are offline, so a CTR must not absorb the surface.
        const long long rosterAge = ageSeconds((long long)time(nullptr), snap->controllersAt);
        const bool rosterFresh = !snap->controllers.empty() && rosterAge <= 20;
        const bool allowed = ground || tower || (centre && !otherSurface && rosterFresh);
        if (!allowed) {
            toastMessage(centre
                ? "AUTO SQK: the online roster is stale, so CTR coverage of the surface cannot be confirmed."
                : "AUTO SQK needs Ground/Tower at " + airport + ", or a CTR while both are offline.");
            return;
        }
        std::unordered_set<std::string> used;
        for (const auto& entry : snap->flightBoard) {
            std::string digits;
            for (unsigned char c : entry.second.squawk) if (std::isdigit(c)) digits.push_back((char)c);
            if (!digits.empty()) used.insert(digits);
        }
        // A code already on the scope is just as taken as one typed on the board.
        for (const auto& ac : snap->aircraft) {
            std::string digits;
            for (unsigned char c : ac.squawk) if (std::isdigit(c)) digits.push_back((char)c);
            if (!digits.empty()) used.insert(digits);
        }
        std::mt19937 rng((unsigned)GetTickCount() ^ (unsigned)std::hash<std::string>{}(me));
        auto makeSquawk = [&]() {
            static const char* first = "023456";
            static const char* next = "01234567";
            for (int attempt = 0; attempt < 256; ++attempt) {
                std::string code;
                code.push_back(first[rng() % 6]);
                for (int i = 0; i < 3; ++i) code.push_back(next[rng() % 8]);
                if (code != "7500" && code != "7600" && code != "7700" && !used.count(code)) return code;
            }
            for (const char* f = first; *f; ++f) {
                for (int n = 0; n < 512; ++n) {
                    char buffer[8];
                    snprintf(buffer, sizeof(buffer), "%c%03o", *f, n);
                    if (!used.count(buffer)) return std::string(buffer);
                }
            }
            return std::string();
        };
        // src/flightBoard.js claimFromPositions(): a row may only be amended
        // when a position this controller holds is at one of the flight's
        // airports, or is a CTR. AUTO SQK must use the same rule as a typed
        // squawk; otherwise it reports assignments the server will reject.
        auto canAmendRow = [&](const BoardRow& row) {
            const std::string dep = upper(row.dep);
            const std::string arr = upper(row.arr);
            for (const auto& controller : snap->controllers) {
                if (!mentionsMe(controller.holder)) continue;
                const std::string position = upper(controller.position);
                const std::string field = fieldForController(controller.airport);
                if (position == "CTR") return true;
                if ((!dep.empty() && field == dep) || (!arr.empty() && field == arr)) return true;
            }
            // No filed airports: the website accepts any held controlling seat.
            return dep.empty() && arr.empty() &&
                std::any_of(snap->controllers.begin(), snap->controllers.end(),
                            [&](const Controller& controller) { return mentionsMe(controller.holder); });
        };
        auto cleanField = [](std::string value) {
            std::string out;
            for (unsigned char c : value) {
                if (c == '|' || c == 10 || c == 13) continue;
                out.push_back((char)std::toupper(c));
            }
            return trim(out);
        };
        int assigned = 0;
        for (const auto& row : snap->board) {
            const std::string key = atc::boardKey(row.callsign);
            if (key.empty() || !canAmendRow(row)) continue;
            auto record = snap->flightBoard.find(key);
            if (record != snap->flightBoard.end() && !record->second.squawk.empty()) continue;
            const std::string code = makeSquawk();
            if (code.empty()) break;
            used.insert(code);
            FlightOpsRecord fields = record == snap->flightBoard.end() ? FlightOpsRecord() : record->second;
            fields.squawk = code;
            fields.dep = row.dep;
            fields.arr = row.arr;
            fields.type = row.aircraft;
            postCommand("flightops:" + key + "|" + cleanField(fields.fl) + "|" + code + "|" +
                        cleanField(fields.dep) + "|" + cleanField(fields.arr) + "|" + cleanField(fields.rwy) +
                        "|" + cleanField(fields.sid) + "|" + cleanField(fields.stand) + "|" +
                        cleanField(fields.rmk) + "|" + (fields.cleared == "1" ? "1" : "") + "|" +
                        cleanField(fields.type));
            ++assigned;
        }
        toastMessage(assigned == 0 ? "Every flight on this board already has a squawk."
                                   : "AUTO SQK: assigning " + std::to_string(assigned) + " shared squawks.");
        invalidate();
        return;
    }
    if (id.rfind("board:row:", 0) == 0) {
        const std::string callsign = id.substr(10);
        const std::string wantedKey = atc::boardKey(callsign);
        auto snap = snapshot();
        for (const auto& ac : snap->aircraft) {
            if (ac.callsign == callsign || ac.key == callsign ||
                (!wantedKey.empty() && atc::boardKey(ac.callsign) == wantedKey)) {
                handleAction("ac:" + (ac.key.empty() ? ac.callsign : ac.key));
                return;
            }
        }
        // A filed-only strip has no live scope target, but the website still
        // opens its flight board row and lets the controller edit FL/squawk/
        // route remarks. Build the same panel target from the board record so
        // the footer's "click a row to edit the strip" is true for it too.
        if (!wantedKey.empty()) {
            for (const auto& row : snap->board) {
                if (atc::boardKey(row.callsign) != wantedKey) continue;
                Aircraft strip;
                strip.key = wantedKey;
                strip.callsign = row.callsign;
                strip.filedCallsign = row.callsign;
                strip.type = row.aircraft;
                strip.dep = row.dep;
                strip.arr = row.arr;
                strip.route = row.route;
                strip.rules = row.rules;
                strip.player = row.player;
                strip.level = row.level;
                strip.boardOnly = true;
                boardSelection = strip;
                handleAction("ac:" + wantedKey);
                return;
            }
        }
        toastMessage(callsign + " is not on the scope at this range.");
        invalidate();
        return;
    }
    if (id == "replay:list") {
        if (replayGlobalMode) { handleAction("replay:gload"); return; }
        replayListRequested = false;
        postCommand("replaylist");
        invalidate();
        return;
    }
    if (id == "replay:mode:local") {
        replayGlobalMode = false;
        replayListRequested = false;
        scrollReplay = 0.0f;
        postCommand("replaylist");
        invalidate();
        return;
    }
    if (id == "replay:mode:global") {
        replayGlobalMode = true;
        replayEditSeeded.clear();
        scrollReplay = 0.0f;
        handleAction("replay:gload");
        return;
    }
    if (id.rfind("replay:gwindow:", 0) == 0) {
        replayWindowSel = id.substr(15);
        if (replayWindowSel.empty()) replayWindowSel = "60";
        invalidate();
        return;
    }
    if (id == "replay:gload") {
        std::string hour = replayHour;
        int hourNumber = -1;
        try { hourNumber = std::stoi(hour); } catch (...) { hourNumber = -1; }
        if (hourNumber < 0 || hourNumber > 23) hour.clear();
        std::string minute = replayMinute;
        int minuteNumber = -1;
        try { minuteNumber = std::stoi(minute); } catch (...) { minuteNumber = -1; }
        if (minuteNumber < 0 || minuteNumber > 59) minute.clear();
        int windowNumber = 60;
        try { windowNumber = std::stoi(replayWindowSel); } catch (...) { windowNumber = 60; }
        replayListRequested = true;
        replayListAt = GetTickCount();
        scrollReplay = 0.0f;
        postCommand("replayglobal:" + replayDate + "|" + hour + "|" + minute + "|" + std::to_string(windowNumber) +
                    "|" + localTimezoneOffset(replayDate, hour, minute));
        invalidate();
        return;
    }
    if (id == "replay:edit-save" || id == "replay:edit-clear") {
        auto snap = snapshot();
        const std::string key = replayRequestKey(replaySelected, replaySelFrom, replaySelTo);
        const bool loaded = !replaySelected.empty() && !snap->replay.points.empty()
            && snap->replay.callsign == replaySelected
            && snap->replayRequestKey == key && snap->replayReadyKey == key;
        if (loaded) {
            const bool clear = id == "replay:edit-clear";
            const std::string edited = clear ? std::string("-") : (replayEditCallsign.empty() ? std::string("-") : replayEditCallsign);
            std::string alt = "0";
            if (!clear) {
                try { alt = std::to_string(std::stoi(replayEditAlt)); } catch (...) { alt = "0"; }
            }
            if (clear) { replayEditCallsign.clear(); replayEditAlt.clear(); }
            focusField = 0;
            postCommand("replayedit:" + snap->replay.callsign + "|" + edited + "|" + alt + "|" +
                        std::to_string(snap->replay.rangeFrom) + "|" + std::to_string(snap->replay.rangeTo) + "|" + key);
        }
        invalidate();
        return;
    }
    if (id.rfind("replay:load:", 0) == 0) {
        std::vector<std::string> parts = atc::split(id.substr(12), '|');
        while (parts.size() < 3) parts.push_back("0");
        replaySelected = parts[0];
        replaySelFrom = parseReplayNumber(parts[1]);
        replaySelTo = parseReplayNumber(parts[2]);
        replayEditSeeded.clear();
        postCommand("replay:load:" + replayRequestKey(replaySelected, replaySelFrom, replaySelTo));
        replayProgress = 0;
        // The web player draws the recording on the live scope at once. Do the
        // same here, so a click never looks like it did nothing.
        replayOnScope = true;
        replayPlaying = false;
        invalidate();
        return;
    }
    if (id.rfind("replay:speed:", 0) == 0) {
        try { replaySpeed = std::clamp(std::stoi(id.substr(13)), 1, 120); } catch (...) { replaySpeed = 32; }
        invalidate();
        return;
    }
    if (id == "replay:play") {
        if (replayProgress >= 1.0f) replayProgress = 0;
        replayPlaying = !replayPlaying;
        replayLastTick = GetTickCount();
        invalidate();
        return;
    }
    if (id == "replay:scrub") {
        if (replayScrubRect.valid()) {
            replayProgress = std::clamp((mouseX - replayScrubRect.x) / replayScrubRect.w, 0.0f, 1.0f);
            invalidate();
        }
        return;
    }
    if (id == "replay:scope") {
        replayOnScope = !replayOnScope;
        if (replayOnScope && replayProgress <= 0) replayProgress = 0.01f;
        invalidate();
        return;
    }
    if (id == "replay:close") { replayOnScope = false; replayPlaying = false; invalidate(); return; }
    if (id == "radartools:refresh") {
        radarToolsRequestAt = 0;
        postCommand("radartools:" + airport);
        invalidate();
        return;
    }
    if (id == "radartools:ghost") {
        ghostTracks = !ghostTracks;
        saveUiPrefs();
        toastMessage(ghostTracks ? "Ghost tracks on: last 30 seconds of every target."
                                 : "Ghost tracks off.");
        invalidate();
        return;
    }
    if (id == "radartools:watch:add") {
        auto snap = snapshot();
        std::string callsign = selected;
        for (const auto& ac : snap->aircraft) {
            if (!selected.empty() && (ac.key == selected || ac.callsign == selected)) {
                callsign = ac.callsign.empty() ? ac.key : ac.callsign;
                break;
            }
        }
        callsign = upper(trim(callsign));
        if (callsign.empty()) {
            toastMessage("Select an aircraft on the scope first.");
            invalidate();
            return;
        }
        if (std::find(watchlist.begin(), watchlist.end(), callsign) == watchlist.end()) {
            watchlist.push_back(callsign);
            if (watchlist.size() > 50) watchlist.erase(watchlist.begin());
            watchSeeded = true;
            saveWatchlist();
            toastMessage(callsign + " added to the watchlist.");
        } else {
            toastMessage(callsign + " is already on the watchlist.");
        }
        invalidate();
        return;
    }
    if (id.rfind("radartools:watch:remove:", 0) == 0) {
        try {
            const size_t index = (size_t)std::stoul(id.substr(std::string("radartools:watch:remove:").size()));
            if (index < watchlist.size()) {
                const std::string removed = watchlist[index];
                watchlist.erase(watchlist.begin() + (long)index);
                for (auto it = watchSeen.begin(); it != watchSeen.end();) {
                    if (it->rfind(removed + "|", 0) == 0) it = watchSeen.erase(it); else ++it;
                }
                saveWatchlist();
                toastMessage(removed + " removed from the watchlist.");
            }
        } catch (...) {}
        invalidate();
        return;
    }
    if (id == "radartools:replay") {
        page = 4;
        split = true;
        pageOnly = false;
        replayListRequested = false;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "status:refresh") { postCommand("status"); toastMessage("Refreshing status…"); invalidate(); return; }
    if (id == "status:block") return;
    if (id == "status:retry") {
        postCommand("status");
        toastMessage("Retrying the radar feed…");
        invalidate();
        return;
    }
    if (id == "update:check") { postCommand("update:check"); toastMessage("Checking for updates…"); invalidate(); return; }
    if (id == "update:open") { page = 7; split = true; invalidate(); return; }
    if (id == "update:install") {
        // One window owns the progress. The updater checks, verifies and
        // installs with a percentage, so the app never copies files silently.
        // Opening the existing background updater is also safe: a second
        // --install process would stop at its single-instance mutex.
        openUpdater(snapshot()->update.version);
        return;
    }
    if (id == "update:download") {
        postCommand("update:download");
        toastMessage("Downloading the update in the background…");
        invalidate();
        return;
    }
    if (id == "settings:background") { toggleBackgroundUpdates(); return; }
    if (id.rfind("tutorial:", 0) == 0) { handleTutorialAction(id); return; }
    if (id.rfind("settings:", 0) == 0) {
        const std::string key = id.substr(9);
        if (key == "label+") labelSize = std::min(16, labelSize + 1);
        else if (key == "label-") labelSize = std::max(9, labelSize - 1);
        else if (key == "ground+") groundLabelSize = std::min(16, groundLabelSize + 1);
        else if (key == "ground-") groundLabelSize = std::max(9, groundLabelSize - 1);
        else if (key == "groundnm+") groundLabelsNm = std::min(500, groundLabelsNm + 1);
        else if (key == "groundnm-") groundLabelsNm = std::max(0, groundLabelsNm - 1);
        else if (key == "fixfont+") fixFontTenths = std::min(200, fixFontTenths + 4);
        else if (key == "fixfont-") fixFontTenths = std::max(40, fixFontTenths - 4);
        else if (key == "fixsize+") fixSizePercent = std::min(200, fixSizePercent + 10);
        else if (key == "fixsize-") fixSizePercent = std::max(40, fixSizePercent - 10);
        else if (key == "cap+") airspaceCapNm = std::min(200, airspaceCapNm + 5);
        else if (key == "cap-") airspaceCapNm = std::max(5, airspaceCapNm - 5);
        else if (key == "fpl") fplCallsignOnRadar = !fplCallsignOnRadar;
        else if (key == "fix") showFixes = !showFixes;
        else if (key == "fixlabels") fixLabels = !fixLabels;
        else if (key == "fixtypes") fixTypes = !fixTypes;
        else if (key == "fixcolor") fixColorMode = (fixColorMode + 1) % 3;
        else if (key == "bounds") airspaceBounds = !airspaceBounds;

        else if (key == "mintool") minimalToolbar = !minimalToolbar;
        else if (key == "speed") speedVectors = !speedVectors;
        else if (key == "vectormin") vectorMinutes = vectorMinutes >= 3 ? 1 : vectorMinutes + 1;
        else if (key == "wind") windArrow = !windArrow;
        else if (key == "trail") trailMode = (trailMode + 1) % 3;
        else if (key == "trailselected") trailSelectedOnly = !trailSelectedOnly;
        else if (key == "predictedtrack") predictedTrack = !predictedTrack;
        else if (key == "approach") approachLines = !approachLines;
        else if (key == "ils") ilsCones = !ilsCones;
        else if (key == "followatis") {
            followAtis = !followAtis;
            atisSeen.clear();
        }
        else if (key == "voice") soundMuted = !soundMuted;
        else if (key == "voiceatis") voiceAtis = !voiceAtis;
        else if (key == "toasts") scopeToasts = !scopeToasts;
        else if (key == "atischime") atisChime = !atisChime;
        else if (key == "airchime") airspaceChime = !airspaceChime;
        else if (key == "routepreview") routePreview = !routePreview;
        else if (key == "routeselected") routeSelectedOnly = !routeSelectedOnly;
        else if (key == "alertscope") { alertScope = (alertScope + 1) % 3; resetAlertQueue(); }
        else if (key == "master+") masterVolume = std::min(100, masterVolume + 5);
        else if (key == "master-") masterVolume = std::max(0, masterVolume - 5);
        else if (key.rfind("notify-", 0) == 0) {
            const std::string name = key.substr(7);
            if (name == "atis") notifyAtis = !notifyAtis;
            else if (name == "claim") notifyClaim = !notifyClaim;
            else if (name == "queue") notifyQueue = !notifyQueue;
            else if (name == "online") notifyOnline = !notifyOnline;
            else if (name == "airspace") notifyAirspace = !notifyAirspace;
            else if (name == "traffic") notifyTraffic = !notifyTraffic;
            else if (name == "fpl") notifyFpl = !notifyFpl;
            else if (name == "surface") notifySurface = !notifySurface;
        } else if (key.rfind("vol-", 0) == 0) {
            const bool up = !key.empty() && key.back() == '+';
            const std::string name = key.substr(4, key.size() - 5);
            int* target = nullptr;
            if (name == "atis") target = &volumeAtis;
            else if (name == "claim") target = &volumeClaim;
            else if (name == "queue") target = &volumeQueue;
            else if (name == "online") target = &volumeOnline;
            else if (name == "airspace") target = &volumeAirspace;
            else if (name == "traffic") target = &volumeTraffic;
            else if (name == "fpl") target = &volumeFpl;
            else if (name == "surface") target = &volumeSurface;
            if (target) *target = std::clamp(*target + (up ? 5 : -5), 0, 100);
        }
        else if (key == "autolabel") {
            autoLabelLayout = !autoLabelLayout;
            // Start the first automatic pass from a clean memory, so the tag
            // positions are re-derived for the new mode at once.
            autoLabelPlacements.clear();
        }
        else if (key == "labelreset") resetLabelLayout();
        else if (key == "centre") centreMode = !centreMode;
        else if (key == "centredebug") centreDebug = !centreDebug;
        else if (key == "scopeauto") scopePosition.clear();
        else if (key == "sentence") sentenceHelperEnabled = !sentenceHelperEnabled;
        else if (key == "voicetest") {
            speak("ATC24 Radar voice check. Information Bravo, wind two five zero at eight knots, runway two five left.", -1, true);
            toastMessage("Voice check sent to Windows speech.");
        } else if (key == "reset") {
            applySuggestedSettings();
            toastMessage("Suggested settings applied.");
        }
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "plan:copy") {
        FlightPlanDraft draft;
        draft.ingameCallsign = planIngameCallsign;
        draft.callsign = planCallsign;
        draft.robloxName = planRobloxName;
        draft.aircraft = planAircraft;
        draft.flightRules = planFlightRules;
        draft.depIcao = planDep;
        draft.depRunway = planDepRunway;
        draft.arrIcao = planArr;
        draft.arrRunway = planArrRunway;
        draft.flightLevel = planLevel;
        draft.airportIdent = planAirportIdent;
        draft.fixes = planFixes;
        const FlightPlanResult result = validateFlightPlan(draft);
        if (!result.ok) {
            toastMessage(result.errors.empty() ? "Complete the flight plan first." : result.errors.front());
        } else {
            copyToClipboard(utf8ToWide(result.command));
            toastMessage("The /createflightplan command was copied. Paste it into ATC24 Discord.");
        }
        invalidate();
        return;
    }
    if (id == "plan:mode") {
        planAirportIdent = !planAirportIdent;
        invalidate();
        return;
    }
    if (id == "plan:clearfix") {
        planFixes.clear();
        planFixQuery.clear();
        invalidate();
        return;
    }
    if (id.rfind("plan:fix:", 0) == 0) {
        const std::string fix = id.substr(9);
        if (!plannerHasFix(fix)) {
            toastMessage("That identifier is not in the Fixes table.");
        } else if (std::find(planFixes.begin(), planFixes.end(), fix) != planFixes.end()) {
            toastMessage(fix + " is already on the route.");
        } else if (planFixes.size() >= 200) {
            toastMessage("The route has reached its 200-waypoint limit.");
        } else {
            planFixes.push_back(fix);
            planFixQuery.clear();
            focusField = 0;
            toastMessage(fix + " added to the route.");
        }
        invalidate();
        return;
    }
    if (id.rfind("plan:remove:", 0) == 0) {
        try {
            const size_t index = (size_t)std::stoul(id.substr(12));
            if (index < planFixes.size()) planFixes.erase(planFixes.begin() + (long)index);
        } catch (...) {
        }
        invalidate();
        return;
    }
    if (id.rfind("plan:moveup:", 0) == 0 || id.rfind("plan:movedown:", 0) == 0) {
        const bool upwards = id.rfind("plan:moveup:", 0) == 0;
        const size_t offset = upwards ? 12 : 14;
        try {
            const size_t index = (size_t)std::stoul(id.substr(offset));
            const size_t target = upwards ? (index > 0 ? index - 1 : index)
                                          : (index + 1 < planFixes.size() ? index + 1 : index);
            if (index < planFixes.size() && target != index) std::swap(planFixes[index], planFixes[target]);
        } catch (...) {
        }
        invalidate();
        return;
    }
    if (id == "logout") {
        signOut();
        toastMessage("Signing out…");
        invalidate();
        return;
    }
    // A data-block click that does not start a drag is the same target as the
    // symbol, so both routes select the aircraft.
    if (id.rfind("label:", 0) == 0) {
        handleAction("ac:" + id.substr(6));
        return;
    }
    if (id == "ac:close") { selected.clear(); boardSelection.reset(); hdgAim = false; focusField = 0; aircraftPanelCollapsed = false; aircraftPanelFloating = false; aircraftPanelX = 0.0f; aircraftPanelY = 0.0f; invalidate(); return; }
    if (id == "ac:copytag") {
        copyToClipboard(utf8ToWide(selected));
        toastMessage("Callsign copied: " + selected);
        invalidate();
        return;
    }
    if (id == "open:web-aircraft") {
        if (!selected.empty()) openUrl(client.origin + L"/?aircraft=" + utf8ToWide(selected));
        return;
    }
    if (id == "panel:ops-save") {
        savePanelOps();
        invalidate();
        return;
    }
    if (id == "panel:ops-cleared") {
        auto snap = snapshot();
        auto draft = panelOpsDrafts.find(selected);
        if (draft == panelOpsDrafts.end()) {
            PanelOpsDraft value;
            auto record = snap->flightBoard.find(selected);
            if (record == snap->flightBoard.end()) {
                for (const auto& ac : snap->aircraft) {
                    if (ac.key != selected && ac.callsign != selected) continue;
                    record = snap->flightBoard.find(ac.key.empty() ? ac.callsign : ac.key);
                    break;
                }
            }
            if (record != snap->flightBoard.end()) {
                value.level = record->second.fl;
                value.squawk = record->second.squawk;
                value.rwy = record->second.rwy;
                value.sid = record->second.sid;
                value.stand = record->second.stand;
                value.rmk = record->second.rmk;
                value.cleared = record->second.cleared == "1";
            }
            draft = panelOpsDrafts.emplace(selected, value).first;
        }
        draft->second.cleared = !draft->second.cleared;
        invalidate();
        return;
    }
    if (id == "sh:toggle") {
        sentenceHelperEnabled = !sentenceHelperEnabled;
        toastMessage(sentenceHelperEnabled ? "Sentence helper on: real ATC phrases for this flight."
                                          : "Sentence helper off.");
        invalidate();
        return;
    }
    if (id.rfind("sh:copy:", 0) == 0) {
        try { copyPanelPhrase(std::stoi(id.substr(8))); } catch (...) {}
        invalidate();
        return;
    }
    if (id == "hdg:arm") {
        if (!selected.empty()) {
            hdgTool = true;
            hdgAim = false;
            toastMessage("HDG armed for " + selected + ". Click the map to aim.");
        } else {
            toastMessage("Select an aircraft first, then press HDG.");
        }
        invalidate();
        return;
    }
    if (id == "ac:clear") {
        // In HDG mode an empty scope click aims the vector instead of clearing
        // the selection, matching the website's vector-to-point tool.
        if (hdgTool && !selected.empty() && radarScopeRect.contains(mouseX, mouseY)) {
            // Same projection that drew the scope (scopeToWorld), so the aim
            // point is the world point under the click even when the aircraft
            // panel is docked and the scope is narrower than radarRect.
            double wy = 0.0, wx = 0.0;
            if (scopeToWorld(mouseX, mouseY, wx, wy)) {
                lastClickX = mouseX;
                lastClickY = mouseY;
                hdgAimX = (float)wx;
                hdgAimY = (float)wy;
                hdgAim = true;
                invalidate();
                return;
            }
        }
        selected.clear();
        boardSelection.reset();
        hdgAim = false;
        postCommand("track:");
        invalidate();
        return;
    }
    if (id == "hdg:toggle") {
        hdgTool = !hdgTool;
        if (!hdgTool) hdgAim = false;
        invalidate();
        return;
    }
    if (id.rfind("acplan:", 0) == 0) {
        fpOpenFor(id.substr(7));
        return;
    }
    if (id == "fp:close") {
        fpOpen.clear();
        fpListOpen = 0;
        focusField = 0;
        invalidate();
        return;
    }
    if (id == "fp:type:ifr" || id == "fp:type:vfr") {
        if (!fpOpen.empty()) {
            fpEnsure(fpOpen).type = id == "fp:type:vfr" ? "VFR" : "IFR";
            invalidate();
        }
        return;
    }
    if (id == "fp:dep:list") { fpListOpen = fpListOpen == 1 ? 0 : 1; invalidate(); return; }
    if (id == "fp:arr:list") { fpListOpen = fpListOpen == 2 ? 0 : 2; invalidate(); return; }
    if (id.rfind("fp:pick:", 0) == 0) {
        if (fpOpen.empty()) return;
        const size_t c1 = id.find(':', 8);
        if (c1 == std::string::npos) return;
        const std::string which = id.substr(8, c1 - 8);
        const std::string code = id.substr(c1 + 1);
        FpEdit& e = fpEnsure(fpOpen);
        if (which == "dep") e.dep = code;
        else if (which == "arr") e.arr = code;
        e.note = std::string(which == "dep" ? atc::fpwin::kNoteDepSet : atc::fpwin::kNoteArrSet) + code;
        fpListOpen = 0;
        invalidate();
        return;
    }
    if (id == "fp:save") { fpSave(); return; }
    if (id.rfind("ac:", 0) == 0) {
        const std::string next = id.substr(3);
        // A direct live selection clears a previous filed-only panel, but the
        // board:row handler sets boardSelection first and then calls ac:<key>;
        // keep it when it is the row that was just selected.
        if (!boardSelection ||
            (boardSelection->key != next && boardSelection->callsign != next)) {
            boardSelection.reset();
        }
        selected = next;
        scrollAircraftPanel = 0.0f;
        scrollAircraftTarget = 0.0f;
        aircraftPanelKey.clear();
        // Selecting an aircraft is a tracking heartbeat on the website, and it
        // feeds the same Most Tracked ranking all clients read.
        auto snap = snapshot();
        for (const auto& ac : snap->aircraft) {
            if (ac.key == selected || ac.callsign == selected) {
                if (!ac.callsign.empty()) postCommand("track:" + ac.callsign);
                // The live feed now owns this target; the synthetic filed-only
                // panel must not reappear if the contact later drops out.
                boardSelection.reset();
                break;
            }
        }
        invalidate();
        return;
    }
    if (id.rfind("approach:", 0) == 0) {
        const std::string runway = id.substr(9);
        // APP SEL is a set, not a radio button: tick as many runways as the
        // field has and every one of them draws its own centreline and cone.
        // Manual ticks live in their own set, so a later ATIS replaces only
        // the automatic half instead of being ignored (the website keeps
        // runwayAidsManual and runwayAidsAuto separately for the same reason).
        auto ticked = std::find(approachRunwaysManual.begin(), approachRunwaysManual.end(), runway);
        if (ticked != approachRunwaysManual.end()) approachRunwaysManual.erase(ticked);
        else approachRunwaysManual.push_back(runway);
        refreshApproachRunways();
        if (approachRunway.empty()) approachRunway = runway;
        invalidate();
        return;
    }
    if (id == "open:web") { openUrl(client.origin); return; }
    if (id == "open:web-account") { openUrl(client.origin + L"/account"); return; }
    if (id == "open:web-approaches" || id == "open:approaches") {
        // /approaches is the JSON file listing, not a page. Open the radar
        // itself; the approach overlay lives there (APP Sel / ALL APT).
        openUrl(client.origin);
        toastMessage("Approach charts open from APP Sel and ALL APT in the web radar.");
        return;
    }
    if (id == "open:planner") { openUrl(client.origin + L"/flight-planner"); return; }
    if (id == "open:guide") { openUrl(client.origin + L"/guide"); return; }
    if (id == "open:about") { openUrl(client.origin + L"/about"); return; }
    if (id == "open:terms") { openUrl(client.origin + L"/terms"); return; }
    if (id == "open:privacy") { openUrl(client.origin + L"/privacy"); return; }
    if (id == "open:status") { openUrl(client.origin + L"/status"); return; }
    if (id == "open:download") { openUrl(client.origin + L"/download"); return; }
    if (id == "open:docs") { openUrl(client.origin + L"/docs"); return; }
    if (id == "open:skyart") { openUrl(client.origin + L"/sky-art-maker"); return; }
    if (id == "open:email-settings") { openUrl(client.origin + L"/verify-email?settings=1"); return; }
    if (id == "open:replay") { page = 4; split = true; pageOnly = false; replayListRequested = false; invalidate(); return; }
    if (id == "open:replayweb") { openUrl(client.origin + L"/replay"); return; }
    if (id == "chat:toggle-open") {
        chatOpen = true;
        focusField = 20;
        if (chatLocal) chatUnreadLocal = 0; else chatUnreadGlobal = 0;
        scrollChat = 0.0f;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "chat:close") {
        chatOpen = false;
        if (focusField == 20) focusField = 0;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "chat:panel") return;
    if (id == "chat:toggle-mute") {
        chatMuted = !chatMuted;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "chat:scope:global" || id == "chat:scope:local") {
        chatLocal = id == "chat:scope:local";
        if (chatLocal) chatUnreadLocal = 0; else chatUnreadGlobal = 0;
        scrollChat = 0.0f;
        focusField = 20;
        chatPollAt = 0;
        invalidate();
        return;
    }
    if (id == "chat:send") {
        if (chatDraft.empty() || chatSending) return;
        auto snap = snapshot();
        chatSendBase = snap->chatSentCount;
        chatErrorBase = snap->chatErrorCount;
        chatSendAt = GetTickCount();
        chatSending = true;
        chatError.clear();
        postCommand(std::string("chat:send:") + (chatLocal ? "local:" : "global:") + chatDraft);
        focusField = 20;
        invalidate();
        return;
    }
    if (id == "chat:local") {
        chatLocal = !chatLocal;
        scrollChat = 0.0f;
        focusField = 20;
        invalidate();
        return;
    }
    if (id == "centre:auto") { centreAutoRoute = !centreAutoRoute; saveUiPrefs(); invalidate(); return; }
    if (id == "centre:radius-") { centreRadius = std::max(10, centreRadius - 5); saveUiPrefs(); invalidate(); return; }
    if (id == "centre:radius+") { centreRadius = std::min(150, centreRadius + 5); saveUiPrefs(); invalidate(); return; }
    if (id == "centre:emergency" || id == "centre:regenerate") {
        auto snap = snapshot();
        const Aircraft* selectedAircraft = nullptr;
        for (const auto& ac : snap->aircraft) {
            if (ac.key == selected || ac.callsign == selected) { selectedAircraft = &ac; break; }
        }
        if (!selectedAircraft) {
            toastMessage("Select an aircraft first, then use the Centre action.");
            invalidate();
            return;
        }
        auto bearingTo = [&](float x, float y) {
            const float dx = x - (float)selectedAircraft->x;
            const float dy = y - (float)selectedAircraft->y;
            return (int)std::lround(std::atan2(dx, -dy) * 180.0f / 3.14159265f + 360.0f) % 360;
        };
        if (id == "centre:emergency") {
            // Nearest field by great-circle distance in the same world units
            // as the scope. The advisory names the field, range and the heading
            // to fly; it never mutates the filed plan behind the controller.
            const AirportPoint* nearest = nullptr;
            float best = 1e18f;
            size_t count = 0;
            const AirportPoint* airports = airportTable(count);
            for (size_t i = 0; i < count; ++i) {
                const float dx = airports[i].x - (float)selectedAircraft->x;
                const float dy = airports[i].y - (float)selectedAircraft->y;
                const float distance = dx * dx + dy * dy;
                if (distance < best) { best = distance; nearest = &airports[i]; }
            }
            if (!nearest) { toastMessage("No diversion field is available."); invalidate(); return; }
            const float nm = std::sqrt(best) / 33.0714286f;
            char message[160];
            snprintf(message, sizeof(message), "DIVERT %s · %.1f NM · HDG %03d · advise ATC and amend the plan.",
                     nearest->code, nm, bearingTo(nearest->x, nearest->y));
            pushToast("EMERGENCY DIVERT", message, 3);
            invalidate();
            return;
        }

        // REGENERATE: walk the filed route in order and report the next fix
        // still ahead of the aircraft, with its range and join heading. The
        // preview cursor is reset so the dashed line is redrawn from that fix.
        std::string token;
        const Aircraft* ac = selectedAircraft;
        auto flush = [&]() -> bool {
            if (token.empty()) return false;
            const std::string current = token;
            token.clear();
            for (int i = 0; i < mapdata::FIX_COUNT; ++i) {
                if (!mapdata::FIXES[i].id || current != mapdata::FIXES[i].id) continue;
                const auto& fix = mapdata::FIXES[i];
                const float dx = fix.x - (float)ac->x;
                const float dy = fix.y - (float)ac->y;
                const float nm = std::sqrt(dx * dx + dy * dy) / 33.0714286f;
                if (nm > 3.0f) {
                    char message[160];
                    snprintf(message, sizeof(message), "Route regenerated for %s · next %s · %.1f NM · HDG %03d.",
                             ac->callsign.c_str(), fix.id, nm, bearingTo(fix.x, fix.y));
                    toastMessage(message);
                    return true;
                }
                return false;
            }
            return false;
        };
        bool found = false;
        for (char c : upper(ac->route)) {
            if (std::isalnum((unsigned char)c)) {
                token.push_back(c);
            } else if (flush()) {
                found = true;
                break;
            }
        }
        if (!found && !ac->route.empty()) found = flush();
        if (!found) {
            toastMessage(ac->route.empty() ? ac->callsign + " has no filed route to regenerate."
                                           : "No upcoming fix is left on " + ac->callsign + "'s route.");
        }
        invalidate();
        return;
    }
}

} // namespace atc
