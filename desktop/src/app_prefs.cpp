// ATASOFT v10.0.0 - UI preference persistence module.
// Extracted from app.cpp (turn 24): saveUiPrefs / loadUiPrefs own the registry
// schema under PREFS_KEY (declared in app.h). Everything else in app.cpp stays.
#include "app.h"

#include <algorithm>
#include <cmath>
#include <string>

namespace atc {

void App::saveUiPrefs() {
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"Theme", std::to_wstring(theme));
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"SurfaceMap", std::to_wstring(themeSurfaces[0]));
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"SurfacePanel", std::to_wstring(themeSurfaces[1]));
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"SurfaceChat", std::to_wstring(themeSurfaces[2]));
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"SurfaceBoards", std::to_wstring(themeSurfaces[3]));
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"SurfaceToasts", std::to_wstring(themeSurfaces[4]));
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"ScopePosition", utf8ToWide(scopePosition).c_str());
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"Station", utf8ToWide(airport).c_str());
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"Notepad", utf8ToWide(notepadText).c_str());
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"Split", split ? L"1" : L"0");
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"PageOnly", pageOnly ? L"1" : L"0");
    wchar_t ratio[16];
    swprintf(ratio, 16, L"%.3f", splitRatio);
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"SplitRatio", ratio);
    auto number = [&](const wchar_t* name, int value) {
        regSetString(HKEY_CURRENT_USER, PREFS_KEY, name, std::to_wstring(value));
    };
    auto toggle = [&](const wchar_t* name, bool value) {
        regSetString(HKEY_CURRENT_USER, PREFS_KEY, name, value ? L"1" : L"0");
    };
    number(L"Page", page);
    number(L"ScrollAtis", (int)std::lround(scrollAtis));
    number(L"ScrollBoard", (int)std::lround(scrollBoard));
    number(L"ScrollBoardX", (int)std::lround(scrollBoardX));
    number(L"ScrollStatus", (int)std::lround(scrollStatus));
    number(L"ScrollReplay", (int)std::lround(scrollReplay));
    number(L"ScrollUpdates", (int)std::lround(scrollUpdates));
    number(L"ScrollGuide", (int)std::lround(scrollGuide));
    number(L"ScrollPlanner", (int)std::lround(scrollPlanner));
    number(L"ScrollRadarTools", (int)std::lround(scrollRadarTools));
    number(L"TutorialLesson", tutorialLesson);
    number(L"TutorialStep", tutorialStep);
    toggle(L"IntroDismissed", introDismissed);
    toggle(L"ResumeDismissed", resumeDismissed);
    toggle(L"ColorSafeTraffic", colorSafeTraffic);
    toggle(L"CompactRows", compactRows);
    toggle(L"SoundMuted", soundMuted);
    number(L"CentreRadius", centreRadius);
    toggle(L"CentreAutoRoute", centreAutoRoute);
    number(L"LabelSize", labelSize);
    number(L"GroundLabelSize", groundLabelSize);
    number(L"GroundLabelsNm", groundLabelsNm);
    toggle(L"AutoLabelLayout", autoLabelLayout);
    number(L"FixColorMode", fixColorMode);
    number(L"FixFontSizeTenths", fixFontTenths);
    number(L"FixSizePercent", fixSizePercent);
    number(L"VectorMinutes", vectorMinutes);
    number(L"TrailMode", trailMode);
    number(L"AirspaceCapNm", airspaceCapNm);
    number(L"AlertScope", alertScope);
    number(L"RpcPrivacy", rpcPrivacy);
    number(L"MasterVolume", masterVolume);
    number(L"VolAtis", volumeAtis);
    number(L"VolClaim", volumeClaim);
    number(L"VolQueue", volumeQueue);
    number(L"VolOnline", volumeOnline);
    number(L"VolAirspace", volumeAirspace);
    number(L"VolTraffic", volumeTraffic);
    number(L"VolFpl", volumeFpl);
    number(L"VolSurface", volumeSurface);
    toggle(L"NotifyAtis", notifyAtis);
    toggle(L"NotifyClaim", notifyClaim);
    toggle(L"NotifyQueue", notifyQueue);
    toggle(L"NotifyOnline", notifyOnline);
    toggle(L"NotifyAirspace", notifyAirspace);
    toggle(L"NotifyTraffic", notifyTraffic);
    toggle(L"NotifyFpl", notifyFpl);
    toggle(L"NotifySurface", notifySurface);
    toggle(L"AllAirports", showAllAirports);
    toggle(L"GroundAircraft", showGroundAircraft);
    // Turn 23: web ground camera persistence (--gv-flip / --gv-rot / --gv-tilt).
    toggle(L"GroundFlip", groundFlip);
    number(L"GroundTilt", groundTilt);
    number(L"GroundRot", groundRot);
    toggle(L"UtcClock", utcClock);
    toggle(L"FplCallsignOnRadar", fplCallsignOnRadar);
    toggle(L"CentreMode", centreMode);
    toggle(L"CentreDebug", centreDebug);
    toggle(L"SentenceHelper", sentenceHelperEnabled);
    toggle(L"ShowFixes", showFixes);
    toggle(L"FixLabels", fixLabels);
    toggle(L"FixTypes", fixTypes);
    toggle(L"AirspaceBounds", airspaceBounds);
    toggle(L"MinimalToolbar", minimalToolbar);
    toggle(L"SpeedVectors", speedVectors);
    toggle(L"WindArrow", windArrow);
    toggle(L"TrailSelected", trailSelectedOnly);
    toggle(L"TrailPrefV3", true);
    toggle(L"GhostTracks", ghostTracks);
    toggle(L"PredictedTrack", predictedTrack);
    toggle(L"ApproachLines", approachLines);
    toggle(L"IlsCones", ilsCones);
    toggle(L"FollowAtis", followAtis);
    toggle(L"VoiceAlerts", voiceAlerts);
    toggle(L"VoiceAtis", voiceAtis);
    toggle(L"ScopeToasts", scopeToasts);
    toggle(L"AtisChime", atisChime);
    toggle(L"AirspaceChime", airspaceChime);
    toggle(L"RoutePreview", routePreview);
    toggle(L"RouteSelectedOnly", routeSelectedOnly);
    toggle(L"ChatOpen", chatOpen);
    toggle(L"ChatMuted", chatMuted);
}

void App::loadUiPrefs() {
    auto number = [&](const wchar_t* name, int& target, int fallback, int low, int high) {
        std::wstring raw = regGetString(HKEY_CURRENT_USER, PREFS_KEY, name);
        if (raw.empty()) { target = fallback; return; }
        try { target = std::clamp(std::stoi(raw), low, high); } catch (...) { target = fallback; }
    };
    auto toggle = [&](const wchar_t* name, bool& target, bool fallback) {
        std::wstring raw = regGetString(HKEY_CURRENT_USER, PREFS_KEY, name);
        target = raw.empty() ? fallback : raw == L"1";
    };
    auto fnumber = [&](const wchar_t* name, float& target) {
        std::wstring raw = regGetString(HKEY_CURRENT_USER, PREFS_KEY, name);
        if (raw.empty()) return;
        try { target = std::max(0.0f, std::stof(raw)); } catch (...) {}
    };
    number(L"Page", resumePage, 0, 0, 24);
    number(L"TutorialLesson", tutorialLesson, 0, 0, 5);
    number(L"TutorialStep", tutorialStep, 0, 0, 2);
    toggle(L"IntroDismissed", introDismissed, false);
    toggle(L"ResumeDismissed", resumeDismissed, false);
    toggle(L"ColorSafeTraffic", colorSafeTraffic, false);
    toggle(L"CompactRows", compactRows, false);
    toggle(L"SoundMuted", soundMuted, false);
    fnumber(L"ScrollAtis", scrollAtis);
    fnumber(L"ScrollBoard", scrollBoard);
    fnumber(L"ScrollBoardX", scrollBoardX);
    fnumber(L"ScrollStatus", scrollStatus);
    fnumber(L"ScrollReplay", scrollReplay);
    fnumber(L"ScrollUpdates", scrollUpdates);
    fnumber(L"ScrollGuide", scrollGuide);
    fnumber(L"ScrollPlanner", scrollPlanner);
    fnumber(L"ScrollRadarTools", scrollRadarTools);
    number(L"LabelSize", labelSize, 12, 9, 16);
    number(L"GroundLabelSize", groundLabelSize, 12, 9, 16);
    number(L"GroundLabelsNm", groundLabelsNm, 5, 0, 500);
    toggle(L"AutoLabelLayout", autoLabelLayout, true);
    number(L"SurfaceMap", themeSurfaces[0], theme, 0, 4);
    number(L"SurfacePanel", themeSurfaces[1], theme, 0, 4);
    number(L"SurfaceChat", themeSurfaces[2], theme, 0, 4);
    number(L"SurfaceBoards", themeSurfaces[3], theme, 0, 4);
    number(L"SurfaceToasts", themeSurfaces[4], theme, 0, 4);
    {
        std::wstring raw = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"ScopePosition");
        scopePosition = wideToUtf8(raw);
        if (scopePosition != "TWR" && scopePosition != "APP" && scopePosition != "CTR" &&
            scopePosition != "GND" && scopePosition != "DEL") scopePosition.clear();
    }
    number(L"FixColorMode", fixColorMode, 0, 0, 2);
    number(L"FixFontSizeTenths", fixFontTenths, 96, 40, 200);
    number(L"FixSizePercent", fixSizePercent, 72, 40, 200);
    number(L"VectorMinutes", vectorMinutes, 1, 1, 3);
    number(L"TrailMode", trailMode, 2, 0, 2);
    number(L"AirspaceCapNm", airspaceCapNm, 40, 5, 200);
    number(L"CentreRadius", centreRadius, 40, 10, 150);
    number(L"AlertScope", alertScope, 0, 0, 2);
    number(L"RpcPrivacy", rpcPrivacy, 0, 0, 2);
    // The website has no separate master volume row: Voice Alerts and the
    // robotic master switch in Alerts & Audio are the switches, and each
    // notification's slider is its volume. Keep the mixer at 100% so those
    // sliders mean exactly what they say.
    masterVolume = 100;
    number(L"VolAtis", volumeAtis, 95, 0, 100);
    number(L"VolClaim", volumeClaim, 95, 0, 100);
    number(L"VolQueue", volumeQueue, 95, 0, 100);
    number(L"VolOnline", volumeOnline, 95, 0, 100);
    number(L"VolAirspace", volumeAirspace, 50, 0, 100);
    number(L"VolTraffic", volumeTraffic, 100, 0, 100);
    number(L"VolFpl", volumeFpl, 90, 0, 100);
    number(L"VolSurface", volumeSurface, 90, 0, 100);
    toggle(L"NotifyAtis", notifyAtis, true);
    toggle(L"NotifyClaim", notifyClaim, true);
    toggle(L"NotifyQueue", notifyQueue, true);
    toggle(L"NotifyOnline", notifyOnline, true);
    toggle(L"NotifyAirspace", notifyAirspace, true);
    toggle(L"NotifyTraffic", notifyTraffic, true);
    toggle(L"NotifyFpl", notifyFpl, true);
    toggle(L"NotifySurface", notifySurface, true);
    toggle(L"AllAirports", showAllAirports, false);
    toggle(L"GroundAircraft", showGroundAircraft, true);
    toggle(L"UtcClock", utcClock, false);
    toggle(L"FplCallsignOnRadar", fplCallsignOnRadar, true);
    toggle(L"CentreMode", centreMode, false);
    toggle(L"CentreDebug", centreDebug, false);
    toggle(L"CentreAutoRoute", centreAutoRoute, true);
    toggle(L"SentenceHelper", sentenceHelperEnabled, false);
    toggle(L"GroundFlip", groundFlip, false);
    number(L"GroundTilt", groundTilt, 0, 0, 60);
    number(L"GroundRot", groundRot, 0, 0, 270);
    groundRot = ((groundRot / 90) * 90 + 360) % 360;
    groundTilt = (groundTilt / 15) * 15;
    toggle(L"ShowFixes", showFixes, true);
    toggle(L"FixLabels", fixLabels, true);
    toggle(L"FixTypes", fixTypes, false);
    toggle(L"AirspaceBounds", airspaceBounds, true);
    toggle(L"MinimalToolbar", minimalToolbar, true);
    toggle(L"SpeedVectors", speedVectors, true);
    toggle(L"WindArrow", windArrow, true);
    toggle(L"TrailSelected", trailSelectedOnly, true);
    // ATASOFT: one-time migration matching web atasoft_trail_pref_v3. Old
    // installs saved selected-only; show every visible trail by default now.
    if (regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"TrailPrefV3") != L"1") {
        trailSelectedOnly = true;
        regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"TrailPrefV3", L"1");
    }
    toggle(L"GhostTracks", ghostTracks, false);
    toggle(L"PredictedTrack", predictedTrack, false);
    toggle(L"ApproachLines", approachLines, true);
    toggle(L"IlsCones", ilsCones, true);
    toggle(L"FollowAtis", followAtis, true);
    toggle(L"VoiceAlerts", voiceAlerts, true);
    toggle(L"VoiceAtis", voiceAtis, true);
    toggle(L"ScopeToasts", scopeToasts, true);
    toggle(L"AtisChime", atisChime, true);
    toggle(L"AirspaceChime", airspaceChime, true);
    toggle(L"RoutePreview", routePreview, true);
    toggle(L"RouteSelectedOnly", routeSelectedOnly, true);
    toggle(L"ChatOpen", chatOpen, false);
    toggle(L"ChatMuted", chatMuted, false);
    // 8.4.0 shrinks the Suggested waypoint set. Existing installs still hold
    // the old 104/90 pair in the registry, so move only that pair once; a
    // controller who chose other values keeps them.
    if (regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"SuggestedWaypointDefaults") != L"2") {
        if (fixFontTenths == 104 && fixSizePercent == 90) {
            fixFontTenths = 104;
            fixSizePercent = 90;
        }
        regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"SuggestedWaypointDefaults", L"2");
    }
    {
        std::wstring savedStation = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"Station");
        const std::string code = upper(wideToUtf8(savedStation));
        if (code.size() == 4 && findAirport(code)) airport = code;
    }
    {
        std::wstring savedNote = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"Notepad");
        notepadText = wideToUtf8(savedNote);
        if (notepadText.size() > 4000) notepadText.resize(4000);
    }
    if (pageOnly && resumePage > 0 && resumePage != 10) page = resumePage;
    // Turn 25: the ground view is ONE full-window panel like the web ground
    // view. A saved page 22 always restores as PAGE (full panel, no split).
    if (page == 22) { split = false; pageOnly = true; }
    if (resumePage == 10) resumePage = 0;
    if (tutorialProgress > 0 && tutorialLesson >= 0 && tutorialLesson < 6 &&
        (tutorialProgress & (1 << tutorialLesson)) != 0) {
        for (int i = 0; i < 6; ++i) {
            if ((tutorialProgress & (1 << i)) == 0) {
                tutorialLesson = i;
                tutorialStep = 0;
                break;
            }
        }
    }
    if (chatOpen) focusField = 20;
}
} // namespace atc
