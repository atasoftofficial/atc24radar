#include "pages_internal.h"

namespace atc {
using namespace pages_detail;

void App::drawSystemStatusPage(const std::shared_ptr<Snapshot>& snap, Rect body) {
    auto panel = [&](Rect r, float radius = 10.0f) {
        ui.fill(r, palette::PANEL, radius);
        ui.stroke(r, palette::BORDER, 1.0f, radius);
    };
    Rect card(body.x, body.y, body.w, 92);
    panel(card, 10.0f);
    Color tone = toneColor(snap->status.tone);
    ui.fill({card.x, card.y, 4, card.h}, tone, 2.0f);
    ui.text(Rect(card.x + 16, card.y + 12, card.w - 32, 14), L"CURRENT STATE", palette::FAINT, 8.0f, true, Align::Leading, true);
    ui.text(Rect(card.x + 16, card.y + 28, card.w - 32, 26), utf8ToWide(snap->status.label), tone, 18.0f, true, Align::Leading, false);
    ui.text(Rect(card.x + 16, card.y + 60, card.w - 32, 18),
            utf8ToWide("Open records " + std::to_string(snap->status.openCount) + "  ·  Aircraft " +
                       std::to_string(snap->aircraft.size()) + "  ·  Controllers " + std::to_string(snap->controllers.size())),
            palette::DIM, 9.0f, false, Align::Leading, true);
    float y = body.y + 106 - scrollStatus;
    for (const auto& incident : snap->status.open) {
        Rect row(body.x, y, body.w, compactRows ? 78.0f : 86.0f);
        if (row.bottom() > body.y && row.y < body.bottom()) {
            panel(row, 8.0f);
            ui.fill({row.x, row.y, 3, row.h}, severityColor(incident.severity), 2.0f);
            ui.text(Rect(row.x + 12, row.y + 8, row.w - 24, 18), utf8ToWide(incident.title), palette::TEXT_COLOR, 11.0f, true, Align::Leading, true);
            ui.text(Rect(row.x + 12, row.y + 26, row.w - 24, 14),
                    utf8ToWide(incident.stateLabel + "  ·  " + incident.severity + "  ·  " + incident.typeLabel),
                    severityColor(incident.severity), 8.5f, true, Align::Leading, true);
            ui.text(Rect(row.x + 12, row.y + 43, row.w - 24, 30), utf8ToWide(fitText(incident.summary, 150)),
                    palette::DIM, 9.0f, false, Align::Leading, false, true);
            hit(row, "open:status");
        }
        y += compactRows ? 84.0f : 94.0f;
    }
    if (snap->status.open.empty()) {
        ui.text(Rect(body.x, body.y + 112, body.w, 24), L"No open incidents. All systems operational.",
                palette::SUCCESS.withAlpha(0.8f), 10.0f, false, Align::Center, false);
    }
    float maxScroll = std::max(0.0f, 106.0f + snap->status.open.size() * (compactRows ? 84.0f : 94.0f) - body.h);
    scrollStatus = std::clamp(scrollStatus, 0.0f, maxScroll);
    button(Rect(body.x, body.bottom() - 34, 132, 30), "REFRESH STATUS", "status:refresh", false, true);
    button(Rect(body.x + 142, body.bottom() - 34, 150, 30), "OPEN STATUS PAGE", "open:status", false, true);
}

void App::drawTutorialsPage(const std::shared_ptr<Snapshot>& snap, Rect body) {
    auto panel = [&](Rect r, float radius = 10.0f) {
        ui.fill(r, palette::PANEL, radius);
        ui.stroke(r, palette::BORDER, 1.0f, radius);
    };
    struct TutorialStep {
        const char* title;
        const char* body;
        const char* tip;
    };
    struct TutorialLesson {
        const char* label;
        const char* title;
        TutorialStep steps[3];
    };
    static const TutorialLesson lessons[6] = {
        {"SIGN IN", "Sign in with Discord", {
            {"Open the browser link",
             "Click SIGN IN at the top right. ATC24 Radar opens atc24radar.atasoft.xyz in your default browser. Your password is typed on the website, never in the app.",
             "The app stays on the sign-in screen until a session is approved."},
            {"Approve this PC",
             "Sign in with Discord in the browser. When the page asks, approve ATC24 Radar for Windows. Approval is a separate step, so a stolen link cannot add a device.",
             "If you close the browser too early, press SIGN IN again to make a new link."},
            {"Return with a one-time code",
             "The browser sends a one-time code back to the app. The app exchanges it for a 15-day session encrypted with Windows DPAPI. The code is useless after one use.",
             "Open ACCOUNT to sign this PC out and revoke its session at any time."},
        }},
        {"SCOPE", "Read the radar", {
            {"What the scope draws",
             "The scope draws the coast, sector boundaries, fixes, runways and every live aircraft from the same data as the website. The rings are range rings around your selected field.",
             "The range readout sits at the bottom of the scope."},
            {"Move and zoom",
             "Use the mouse wheel over the scope to zoom in and out. Drag the map to move the view. One wheel notch is a 10% step. The closest view is a 0.015 NM range (about a 0.034 NM window), so an apron can fill the scope for ground work.",
             "The view is clamped to the fitted whole map, so the scope cannot scroll into empty space."},
            {"Pick an aircraft",
             "Click an aircraft to select it. The aircraft panel opens with its photo, route, altitude and airline logo. Drag the top bar to move the whole window.",
             "Use the search box for a callsign, an airport code or an airport name."},
        }},
        {"TRAFFIC", "Read a data block", {
            {"The three lines",
             "Line one is the callsign, line two is the altitude with a climb or descent arrow and the ground speed, and line three is the heading and the aircraft type.",
             "A filed callsign can replace the ICAO code on the tag. The panel always shows both."},
            {"Colours have meaning",
             "Departures, arrivals and VFR traffic each have their own colour.",
             "The same colours and thresholds are used on the website."},
            {"Open the panel",
             "Click the tag to open the panel. The route, the airline logo and the airport photos come from the same public sources as the website.",
             "Photos fall back only inside the same aircraft family."},
        }},
        {"WORKSPACE", "Use the split screen", {
            {"Three layouts",
             "RADAR shows only the scope. SPLIT shows the scope and one page side by side. PAGE shows only the page. The switch is at the top right.",
             "The app remembers the layout and the split ratio on the next launch."},
            {"Choose the page",
             "The nav bar opens ATIS, BOARD, APPROACHES, PLANNER, REPLAY, STATUS, TUTORIALS, UPDATES, ACCOUNT, CHAT, CENTRE, TRACKED and ONLINE ATCS. BROWSER opens YouTube in the same pane.",
             "The page keeps updating while you work the scope."},
            {"Resize the halves",
             "Drag the divider between the scope and the page. A narrow pane is useful on a laptop, and a wide pane fits the planner and the boards.",
             "ATC24Browser blocks the radar origin, so the site cannot open inside its own pane."},
        }},
        {"ATIS", "Read ATIS and the boards", {
            {"The ATIS board",
             "ATIS lists every published report on the network. The letter, the runway and the approach cue are read from the report text, not guessed.",
             "A field with no published ATIS shows NONE instead of every runway."},
            {"Generate a report",
             "The ATIS window builds a station report from the live weather and your selected runway. USE PUBLISHED copies the official text, and COPY COMMAND puts it on the clipboard.",
             "Follow ATIS moves the ILS cones when the report changes."},
            {"The flight board",
             "BOARD shows departures and arrivals with the strip actions. Type in a cell to set a value; the same change reaches the website's board.",
             "A level check compares the filed level with the live strip."},
        }},
        {"UPDATES", "Keep the app current", {
            {"Automatic checks",
             "ATC24RadarUpdater runs beside the app and checks the release feed every 30 seconds. It compares SHA-256 hashes, so only changed files are downloaded.",
             "The UPDATES page shows the installed version and the published version."},
            {"Signed releases",
             "Every update manifest is signed with Ed25519 and checked before a single file is read. A download host cannot pair a changed EXE with a matching hash.",
             "The same check runs again before any file is replaced."},
            {"When an update fails",
             "Use CHECK NOW, then DOWNLOAD and INSTALL. If the feed is unreachable, DOWNLOAD PAGE opens the full installer; it keeps your settings and sign-in.",
             "A full installer is the safe fallback when a delta update cannot replace a locked file."},
        }},
    };
    constexpr int lessonCount = 6;
    constexpr int stepCount = 3;
    tutorialLesson = std::clamp(tutorialLesson, 0, lessonCount - 1);
    tutorialStep = std::clamp(tutorialStep, 0, stepCount - 1);
    const TutorialLesson& lesson = lessons[tutorialLesson];
    const TutorialStep& step = lesson.steps[tutorialStep];

    ui.clip(body);
    float y = body.y - scrollGuide;
    const float gap = 8.0f;
    const float chipW = std::max(64.0f, (body.w - gap * 2.0f) / 3.0f);
    for (int i = 0; i < lessonCount; ++i) {
        const int row = i / 3;
        const int col = i % 3;
        Rect chip(body.x + (float)col * (chipW + gap), y + (float)row * 34.0f, chipW, 30.0f);
        const bool active = i == tutorialLesson;
        const bool done = (tutorialProgress & (1 << i)) != 0;
        ui.fill(chip, active ? palette::ACCENT.withAlpha(0.18f) : palette::CONTROL, 5.0f);
        ui.stroke(chip, active ? palette::ACCENT : palette::BORDER, 1.0f, 5.0f);
        std::wstring chipText = utf8ToWide(std::to_string(i + 1) + "  " + lessons[i].label);
        if (done) chipText = std::wstring(L"\u2713 ") + chipText;
        ui.text(chip, chipText, active ? palette::TEXT_COLOR : (done ? palette::SUCCESS : palette::DIM),
                8.6f, true, Align::Center, false, false, Align::Center);
        hit(chip, "tutorial:lesson:" + std::to_string(i));
    }
    y += 34.0f * 2.0f + 10.0f;

    int completed = 0;
    for (int i = 0; i < lessonCount; ++i) {
        if ((tutorialProgress & (1 << i)) != 0) ++completed;
    }
    ui.text(Rect(body.x, y, body.w, 16),
            utf8ToWide(std::to_string(completed) + " of " + std::to_string(lessonCount) + " lessons complete"),
            palette::FAINT, 8.6f, false, Align::Leading, true);
    y += 22.0f;

    const float cardTop = y;
    const float cardH = 238.0f;
    Rect card(body.x, cardTop, body.w, cardH);
    ui.fill(card, palette::PANEL, 9.0f);
    ui.stroke(card, palette::BORDER, 1.0f, 9.0f);
    const float cx = card.x + 16.0f;
    const float cw = card.w - 32.0f;
    ui.text(Rect(cx, card.y + 12, cw - 60, 14),
            utf8ToWide("LESSON " + std::to_string(tutorialLesson + 1) + "  /  " + lesson.title),
            palette::CYAN, 8.6f, true, Align::Leading, true);
    for (int i = 0; i < stepCount; ++i) {
        const bool on = i <= tutorialStep;
        ui.circle(card.right() - 18.0f - (float)(stepCount - 1 - i) * 12.0f, card.y + 19.0f, 3.0f,
                  on ? palette::ACCENT : palette::BORDER_STRONG, true);
    }
    ui.text(Rect(cx, card.y + 32, cw, 22), utf8ToWide(step.title), palette::TEXT_COLOR, 15.5f, true);
    ui.text(Rect(cx, card.y + 58, cw, 102), utf8ToWide(step.body), palette::DIM, 9.8f, false,
            Align::Leading, false, true);
    Rect tip(cx, card.bottom() - 50, cw, 36);
    ui.fill(tip, palette::ACCENT.withAlpha(0.07f), 5.0f);
    ui.stroke(tip, palette::BORDER, 1.0f, 5.0f);
    ui.text(Rect(tip.x + 8, tip.y + 3, tip.w - 16, tip.h - 6),
            utf8ToWide(std::string("TIP  ") + step.tip),
            palette::ACCENT, 8.6f, false, Align::Leading, false, true);
    ui.clipPop();

    const float maxScroll = std::max(0.0f, (cardTop + cardH) - (body.bottom() - 76.0f));
    scrollGuide = std::clamp(scrollGuide, 0.0f, maxScroll);

    const float barY = body.bottom() - 66.0f;
    const float third = (body.w - 16.0f) / 3.0f;
    const bool lastStep = tutorialStep + 1 >= stepCount;
    const bool finalStep = lastStep && tutorialLesson == lessonCount - 1;
    button(Rect(body.x, barY, third, 28), "PREV", "tutorial:prev", false, true,
           tutorialLesson == 0 && tutorialStep == 0);
    button(Rect(body.x + third + 8, barY, third, 28),
           finalStep ? "DONE" : (lastStep ? "FINISH" : "NEXT"), "tutorial:next", true, true);
    button(Rect(body.x + (third + 8) * 2, barY, third, 28), "RESET", "tutorial:reset", false, true);
    const float halfW = (body.w - 8.0f) / 2.0f;
    button(Rect(body.x, body.bottom() - 32, halfW, 26), "FULL WEB GUIDE", "open:guide", false, true);
    button(Rect(body.x + halfW + 8, body.bottom() - 32, halfW, 26), "ABOUT & CREDITS", "open:about", false, true);
}

void App::drawUpdatesPage(const std::shared_ptr<Snapshot>& snap, Rect body) {
    auto panel = [&](Rect r, float radius = 10.0f) {
        ui.fill(r, palette::PANEL, radius);
        ui.stroke(r, palette::BORDER, 1.0f, radius);
    };
    Rect card(body.x, body.y, body.w, 92);
    panel(card, 10.0f);
    ui.text(Rect(card.x + 16, card.y + 12, card.w - 32, 14), L"INSTALLED VERSION", palette::FAINT, 8.0f, true, Align::Leading, true);
    ui.text(Rect(card.x + 16, card.y + 28, 140, 28), utf8ToWide(std::string("v") + APP_VERSION_A), palette::TEXT_COLOR, 21.0f, true, Align::Leading, true);
    std::string updateState;
    Color updateTone = palette::FAINT;
    if (snap->updateDownloading) {
        updateState = "Downloading update: v" + snap->update.version;
        updateTone = palette::CYAN;
    } else if (snap->updateDownloaded) {
        updateState = "v" + snap->update.version + " downloaded - ready to install";
        updateTone = palette::SUCCESS;
    } else if (snap->update.available) {
        updateState = "Update available: v" + snap->update.version;
        updateTone = palette::ACCENT;
    } else {
        updateState = snap->update.ok ? "You are on the latest version" : "Update feed unavailable";
        updateTone = snap->update.ok ? palette::SUCCESS : palette::WARNING;
    }
    ui.text(Rect(card.x + 160, card.y + 30, card.w - 176, 18), utf8ToWide(updateState),
            updateTone, 10.0f, true, Align::Leading, true);
    ui.text(Rect(card.x + 16, card.y + 62, card.w - 32, 16),
            L"ATC24RadarUpdater checks every 30 seconds and downloads only changed files.",
            palette::DIM, 8.5f, false, Align::Leading, true);
    float y = body.y + 108 - scrollUpdates;
    if (!snap->update.notes.empty()) {
        ui.text(Rect(body.x, y, body.w, 18), L"WHAT'S NEW", palette::CYAN, 8.5f, true, Align::Leading, true);
        y += 22;
        auto lines = atc::split(snap->update.notes, '\n');
        for (const auto& line : lines) {
            ui.text(Rect(body.x, y, body.w - 8, 40), utf8ToWide("· " + line), palette::DIM, 9.2f, false,
                    Align::Leading, false, true);
            y += 36;
        }
    }
    float maxScroll = std::max(0.0f, y - body.y - body.h + 60);
    scrollUpdates = std::clamp(scrollUpdates, 0.0f, maxScroll);
    button(Rect(body.x, body.bottom() - 34, 120, 30), "CHECK NOW", "update:check", false, true);
    float updateButtonX = body.x + 130;
    if (snap->update.available && !snap->updateDownloaded && !snap->updateDownloading) {
        button(Rect(updateButtonX, body.bottom() - 34, 130, 30), "DOWNLOAD NOW", "update:download", false, true);
        updateButtonX += 140;
    }
    if (snap->update.available || snap->updateDownloaded) {
        button(Rect(updateButtonX, body.bottom() - 34, 130, 30), "INSTALL UPDATE", "update:install", true, true);
        updateButtonX += 140;
    }
    button(Rect(updateButtonX, body.bottom() - 34, 130, 30), "DOWNLOAD PAGE", "open:download", false, true);
}

void App::drawAccountPage(const std::shared_ptr<Snapshot>& snap, Rect body) {
    auto panel = [&](Rect r, float radius = 10.0f) {
        ui.fill(r, palette::PANEL, radius);
        ui.stroke(r, palette::BORDER, 1.0f, radius);
    };
    Rect card(body.x, body.y, body.w, 140);
    panel(card, 10.0f);
    std::string name = snap->user.displayName();
    ui.circle(card.x + 42, card.y + 44, 24.0f, palette::AVATAR);
    ui.text(Rect(card.x + 22, card.y + 28, 40, 32), utf8ToWide(name.empty() ? "A" : name.substr(0, 1)),
            palette::CYAN, 19.0f, true, Align::Center, true, false, Align::Center);
    ui.text(Rect(card.x + 80, card.y + 18, card.w - 96, 22), utf8ToWide(name), palette::TEXT_COLOR, 16.0f, true, Align::Leading, false);
    ui.text(Rect(card.x + 80, card.y + 42, card.w - 96, 16), utf8ToWide("@" + snap->user.username), palette::DIM, 9.5f, false, Align::Leading, true);
    ui.text(Rect(card.x + 80, card.y + 62, card.w - 96, 16), utf8ToWide("ROBLOX  " + (snap->user.robloxName.empty() ? "not linked" : snap->user.robloxName)),
            palette::CYAN, 9.0f, true, Align::Leading, true);
    ui.text(Rect(card.x + 16, card.y + 92, card.w - 32, 16),
            utf8ToWide("ATC POSITION  " + (snap->position.label().empty() ? std::string("not claimed") : snap->position.label())),
            palette::DIM, 9.0f, false, Align::Leading, true);
    ui.text(Rect(card.x + 16, card.y + 112, card.w - 32, 16),
            L"DEVICE SESSION  Revocable · encrypted with Windows DPAPI", palette::FAINT, 8.5f, false, Align::Leading, true);
    float y = card.bottom() + 18;
    button(Rect(body.x, y, 150, 32), "OPEN WEB ACCOUNT", "open:web-account", false, true);
    button(Rect(body.x + 160, y, 150, 32), "PRIVACY POLICY", "open:privacy", false, true);
    button(Rect(body.x + 320, y, 150, 32), "TERMS OF SERVICE", "open:terms", false, true);
    y += 48;
    Rect danger(body.x, y, 168, 32);
    ui.fill(danger, palette::DANGER.withAlpha(0.12f), 6.0f);
    ui.stroke(danger, palette::DANGER.withAlpha(0.45f), 1.0f, 6.0f);
    ui.text(danger, L"SIGN OUT THIS DEVICE", palette::DANGER, 9.5f, true, Align::Center, true, false, Align::Center);
    hit(danger, "logout");
    ui.text(Rect(body.x, y + 46, body.w, 60),
            L"Signing out revokes this device's session on the server. Your Discord account and website session are untouched.",
            palette::FAINT, 9.0f, false, Align::Leading, false, true);
    float themeY = std::max(y + 70, body.bottom() - 220);
    ui.text(Rect(body.x, themeY, body.w, 14), L"APPEARANCE  ·  RADAR THEME", palette::ACCENT, 8.5f, true,
            Align::Leading, true);
    button(Rect(body.right() - 104, themeY - 5, 104, 25), "SUGGESTED", "appearance:suggested", false, true);
    ui.text(Rect(body.x, themeY + 17, body.w, 14),
            L"Transparent is suggested. An update offers it once; your current look stays until you choose it.",
            palette::FAINT, 8.4f, false, Align::Leading, false);
    struct ThemeChoice { const wchar_t* label; int value; };
    const ThemeChoice choices[] = {
        {L"GOLD TRANSPARENT", 4}, {L"GOLD", 3}, {L"FULL DARK", 0},
        {L"TRANSPARENT", 1}, {L"CYAN BLACK", 2},
    };
    float bw = std::min(118.0f, (body.w - 16.0f) / 3.0f);
    for (int i = 0; i < 5; ++i) {
        int row = i / 3;
        int col = i % 3;
        Rect choice(body.x + col * (bw + 8), themeY + 40 + row * 36, bw, 30);
        button(choice, wideToUtf8(choices[i].label), "theme:" + std::to_string(choices[i].value),
               theme == choices[i].value, true);
    }
    Rect rpc(body.x, body.bottom() - 92, body.w, 40);
    panel(rpc, 7.0f);
    ui.text(Rect(rpc.x + 12, rpc.y, rpc.w - 24, 40),
            utf8ToWide("DISCORD RICH PRESENCE  ·  " + rpcStatus), palette::DIM, 9.0f, true,
            Align::Leading, true, false, Align::Center);
}

void App::drawAppSettingsPage(const std::shared_ptr<Snapshot>& snap, Rect body) {
    auto panel = [&](Rect r, float radius = 10.0f) {
        ui.fill(r, palette::PANEL, radius);
        ui.stroke(r, palette::BORDER, 1.0f, radius);
    };
    float y = body.y - scrollSettings;
    Rect card(body.x, y, body.w, 116);
    panel(card, 9.0f);
    ui.text(Rect(card.x + 14, card.y + 10, 200, 14), L"INSTALLED VERSION", palette::FAINT, 7.8f, true,
            Align::Leading, true);
    ui.text(Rect(card.x + 14, card.y + 24, 150, 28), utf8ToWide(std::string("v") + APP_VERSION_A),
            palette::TEXT_COLOR, 20.0f, true, Align::Leading, true);
    std::string stateText = snap->update.ok ? "You are on the latest version" : "Update feed unavailable";
    Color stateTone = snap->update.ok ? palette::SUCCESS : palette::WARNING;
    if (snap->updateDownloading) { stateText = "Downloading v" + snap->update.version; stateTone = palette::CYAN; }
    else if (snap->updateDownloaded) { stateText = "v" + snap->update.version + " ready to install"; stateTone = palette::SUCCESS; }
    else if (snap->update.available) { stateText = "v" + snap->update.version + " available"; stateTone = palette::ACCENT; }
    ui.text(Rect(card.x + 14, card.y + 56, card.w - 28, 16), utf8ToWide(stateText), stateTone, 9.0f, true,
            Align::Leading, true);
    button(Rect(card.x + 14, card.y + 80, 96, 26), "CHECK NOW", "update:check", false, true);
    float bx = card.x + 118;
    if (snap->update.available && !snap->updateDownloaded && !snap->updateDownloading) {
        button(Rect(bx, card.y + 80, 104, 26), "DOWNLOAD", "update:download", false, true);
        bx += 112;
    }
    if (snap->update.available || snap->updateDownloaded) {
        button(Rect(bx, card.y + 80, 112, 26), "INSTALL", "update:install", true, true);
    }
    y += 130;
    ui.text(Rect(body.x, y, body.w, 14), L"APP UPDATES", palette::ACCENT, 8.5f, true, Align::Leading, true);
    y += 18;
    if (y + 30 > body.y && y < body.bottom()) {
        ui.text(Rect(body.x, y, body.w - 140, 30), L"Background downloads", palette::TEXT_COLOR, 10.0f, false,
                Align::Leading, false, false, Align::Center);
        button(Rect(body.right() - 126, y + 2, 126, 26), snap->backgroundUpdates ? "ON" : "OFF",
               "settings:background", snap->backgroundUpdates, true);
    }
    y += 36;
    ui.text(Rect(body.x, y, body.w, 44),
            L"The radar settings (sizes, fixes, aids, alerts, notifications, themes) are the website's own Settings; they open from the bottom-right SETTINGS button. This page controls the desktop client: updates, background downloads, Discord Rich Presence privacy and the session.",
            palette::DIM, 8.8f, false, Align::Leading, false, true);
    y += 52;

    // Discord Rich Presence: the desktop app's own privacy surface. The
    // website never sees this setting; it only changes what the local
    // Discord IPC client is allowed to publish.
    ui.text(Rect(body.x, y, body.w, 14), L"DISCORD RICH PRESENCE", palette::ACCENT, 8.5f, true,
            Align::Leading, true);
    y += 18;
    {
        Rect card(body.x, y, body.w, 202);
        panel(card, 9.0f);
        const std::string state = rpcStatus;
        const bool live = state == "live";
        const bool waiting = state == "connecting" || state == "ready";
        const bool failed = state == "error" || state == "disconnected";
        const Color dot = rpcPrivacy == 2 ? palette::FAINT
                        : live ? palette::SUCCESS
                        : waiting ? palette::WARNING
                        : failed ? palette::DANGER : palette::FAINT;
        ui.circle(card.x + 18, card.y + 18, 3.6f, dot);
        ui.text(Rect(card.x + 28, card.y + 8, card.w - 200, 20),
                utf8ToWide("Connection: " + rpcStatusLabel()), dot, 9.4f, true,
                Align::Leading, true, false, Align::Center);
        ui.text(Rect(card.right() - 230, card.y + 8, 216, 20),
                utf8ToWide(rpcUpdatedAt ? "Last presence update " + wideToUtf8(shortTime((long long)rpcUpdatedAt))
                                        : std::string("No presence sent yet")),
                palette::FAINT, 8.0f, false, Align::Trailing, true, false, Align::Center);

        ui.text(Rect(card.x + 14, card.y + 34, card.w - 28, 14), L"WHAT TO SHARE", palette::FAINT,
                7.6f, true, Align::Leading, true);
        const float gap = 8.0f;
        const float choiceW = (card.w - 28 - gap * 2) / 3.0f;
        const struct { const wchar_t* label; int mode; } choices[] = {
            {L"EVERYTHING", 0}, {L"ATC / QUEUE ONLY", 1}, {L"SHOW NOTHING", 2},
        };
        for (int i = 0; i < 3; ++i) {
            Rect choice(card.x + 14 + i * (choiceW + gap), card.y + 50, choiceW, 28);
            button(choice, wideToUtf8(choices[i].label), "rpc:privacy:" + std::to_string(choices[i].mode),
                   rpcPrivacy == choices[i].mode, true);
        }

        if (rpcPrivacy == 2) {
            ui.text(Rect(card.x + 14, card.y + 88, card.w - 28, 18),
                    L"Presence is disconnected and cleared. Nothing about this app is sent to Discord.",
                    palette::DIM, 8.8f, false, Align::Leading, true);
        } else if (!snap->signedIn) {
            ui.text(Rect(card.x + 14, card.y + 88, card.w - 28, 18),
                    L"Sign in to publish a presence; the privacy choice is saved for the next session.",
                    palette::DIM, 8.8f, false, Align::Leading, true);
        } else {
            ui.text(Rect(card.x + 14, card.y + 86, card.w - 28, 16),
                    utf8ToWide("Details: " + rpcDetailsText(*snap)), palette::TEXT_COLOR, 8.8f, false,
                    Align::Leading, true);
            ui.text(Rect(card.x + 14, card.y + 103, card.w - 28, 16),
                    utf8ToWide("State: " + rpcActivityText(*snap)), palette::CYAN, 8.8f, false,
                    Align::Leading, true);
        }
        ui.text(Rect(card.x + 14, card.y + 124, card.w - 28, 32),
                rpcPrivacy == 0
                    ? L"Everything shares the page you are on (ATIS, board, planner, replay, chat and so on), the airport, range, aircraft count and the aircraft you have selected. Your account name, email and full flight plan are never shared."
                    : rpcPrivacy == 1
                        ? L"ATC / queue only shares your current seat or queue place. When you are neither controlling nor queued, Discord shows the generic ATC24 Radar line."
                        : L"Show nothing disconnects the IPC client and clears the card from your Discord profile.",
                palette::FAINT, 8.2f, false, Align::Leading, false, true);
        button(Rect(card.x + 14, card.y + 164, 132, 26), "RECONNECT", "rpc:reconnect", false, true);
        ui.text(Rect(card.x + 158, card.y + 164, card.w - 172, 26),
                utf8ToWide(rpcEverLive ? "Discord has accepted a presence from this session."
                                       : "Waiting for the first accepted presence."),
                rpcEverLive ? palette::SUCCESS : palette::FAINT, 8.0f, false,
                Align::Leading, true, false, Align::Center);
        y += 214;
    }

    button(Rect(body.x, y, 150, 30), "RADAR SETTINGS", "nav:page:9", false, true);
    button(Rect(body.x + 160, y, 150, 30), "MANAGE ACCOUNT", "open:web-account", false, true);
    y += 44;
    ui.text(Rect(body.x, y, body.w, 30), utf8ToWide("Discord Rich Presence: " + rpcStatusLabel() +
            "  ·  Feed: " + (snap->dataStatus ? std::to_string(snap->dataStatus) : std::string("waiting"))),
            palette::FAINT, 8.5f, false, Align::Leading, true);
    settingsContentH = (y + scrollSettings) - body.y;
    const float maxScroll = std::max(0.0f, settingsContentH - body.h + 16.0f);
    scrollSettings = std::clamp(scrollSettings, 0.0f, maxScroll);
    scrollSettingsTarget = std::clamp(scrollSettingsTarget, 0.0f, maxScroll);
}

} // namespace atc
