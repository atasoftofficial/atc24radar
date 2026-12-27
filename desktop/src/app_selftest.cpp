// ATASOFT v10.0.0 - hidden QA self-test module.
// Extracted from app.cpp (turn 24) so the product file keeps the UI logic and
// the offscreen QA scenario lives in its own translation unit. The whole body
// is under ATC24_QA_BUILD; the release build compiles an empty unit.
#include "app.h"
#include "common.h"
#include "flightplan_window.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

namespace atc {

#ifdef ATC24_QA_BUILD
namespace {
struct QaSelfStep {
    std::string op;
    std::string arg;
    float a = 0.0f;
    float b = 0.0f;
    float c = 0.0f;
};

// One deterministic scenario covers the open items: tabs/pages/zoom/ground/
// fullscreen clicks (B1, B3), HDG click round-trip (B6), native ground frames
// for four airports (A1, B2), shared scrollbars (A6), frame timing and idle
// CPU/redraw counters (A3). Every action goes through real window messages.
std::vector<QaSelfStep> qaSelfScenario() {
    std::vector<QaSelfStep> steps;
    auto add = [&](const char* op, const std::string& arg = {}, float a = 0.0f, float b = 0.0f, float c = 0.0f) {
        QaSelfStep s;
        s.op = op;
        s.arg = arg;
        s.a = a;
        s.b = b;
        s.c = c;
        steps.push_back(s);
    };
    // Turn 25: tabs, mode switch and scope chips live in the TOOLS dropdown
    // of the single command bar. Open it before clicking one of those ids;
    // any action taken inside closes it again.
    auto tools = [&]() { add("click", "nav:tools"); add("wait", {}, 160.0f); };
    add("wait", {}, 6500.0f);
    add("state", "00-start");
    add("shot", "radar-20nm");
    tools(); add("click", "nav:page:1"); add("state", "01-board");
    add("wait", {}, 250.0f);
    tools(); add("click", "nav:radar"); add("state", "02-radar");
    add("click", "stats:aircraft"); add("state", "03-traffic");
    add("wait", {}, 300.0f);
    add("shot", "page12-traffic");
    tools(); add("click", "nav:radar"); add("state", "04-radar-after-traffic");
    add("click", "airport:menu"); add("wait", {}, 450.0f);
    add("click", "airport:IRFD"); add("state", "05-airport-overview");
    add("wait", {}, 300.0f);
    add("shot", "page24-airport");
    tools(); add("click", "nav:radar"); add("state", "06-radar-after-overview");
    tools(); add("click", "nav:page:12"); add("wait", {}, 350.0f);
    add("state", "03b-tracked");
    tools(); add("click", "nav:radar"); add("wait", {}, 350.0f);
    tools(); add("click", "nav:page:22"); add("wait", {}, 650.0f);
    add("state", "07-ground-IRFD"); add("shot", "ground-IRFD");
    // Turn 22: ground view camera controls (ground FIT, LAYOUT, FLIP, TILT).
    add("groundwheel", {}, 240.0f); add("wait", {}, 450.0f);
    add("state", "29-ground-zoomed"); add("shot", "ground-zoomed");
    add("click", "layout:fit"); add("wait", {}, 400.0f);
    add("state", "30-ground-fit");
    add("click", "layout:toggle"); add("wait", {}, 350.0f);
    add("state", "31-ground-layout-off"); add("shot", "ground-layout-off");
    add("click", "layout:toggle"); add("wait", {}, 300.0f);
    add("state", "32-ground-layout-on");
    add("click", "layout:flip"); add("wait", {}, 350.0f);
    add("state", "33-ground-flip"); add("shot", "ground-flipped");
    add("click", "layout:flip"); add("wait", {}, 300.0f);
    add("click", "layout:tilt"); add("wait", {}, 350.0f);
    add("state", "34-ground-tilt"); add("shot", "ground-tilted");
    for (int i = 0; i < 4; ++i) { add("click", "layout:tilt"); add("wait", {}, 180.0f); }
    add("wait", {}, 250.0f);
    add("state", "35-ground-camera-reset");
    // Turn 23: ROT 90, TILT 15/30 with the shared 3D perspective and RESET.
    add("click", "layout:rotcw"); add("wait", {}, 350.0f);
    add("state", "37-ground-rot90"); add("shot", "ground-rot90");
    add("click", "layout:tilt"); add("wait", {}, 350.0f);
    add("state", "38-ground-rot90-tilt15"); add("shot", "ground-rot90-tilt15");
    add("click", "layout:reset"); add("wait", {}, 350.0f);
    add("click", "layout:tilt"); add("wait", {}, 200.0f);
    add("click", "layout:tilt"); add("wait", {}, 350.0f);
    add("state", "39-ground-tilt30"); add("shot", "ground-tilt30");
    add("click", "layout:flip"); add("wait", {}, 300.0f);
    add("click", "layout:rotccw"); add("wait", {}, 350.0f);
    add("state", "40-ground-flip-rot270-tilt30"); add("shot", "ground-flip-rot270-tilt30");
    add("click", "layout:reset"); add("wait", {}, 350.0f);
    add("state", "41-ground-camera-reset2");
    tools(); add("click", "nav:radar"); add("wait", {}, 450.0f);
    add("key", {}, 187.0f); add("wait", {}, 950.0f); // VK_OEM_PLUS: zoom in 2 NM
    add("state", "08-range-in");
    add("key", {}, 189.0f); add("wait", {}, 950.0f); // VK_OEM_MINUS: zoom back out
    add("state", "09-range-out");
    // Turn 22 design capture: zoom to exactly 10 NM (5 x 2 NM keys) to match
    // the web 10 NM frame, then back to the fitted 20 NM view.
    for (int i = 0; i < 4; ++i) { add("key", {}, 187.0f); add("wait", {}, 120.0f); }
    add("key", {}, 187.0f); add("wait", {}, 950.0f);
    add("state", "27-radar-10nm"); add("shot", "radar-10nm");
    for (int i = 0; i < 4; ++i) { add("key", {}, 189.0f); add("wait", {}, 120.0f); }
    add("key", {}, 189.0f); add("wait", {}, 950.0f);
    add("state", "28-radar-back-20nm");
    add("clickprefix", "ac:"); add("wait", {}, 400.0f);
    add("state", "10-selected"); add("shot", "radar-selected");
    // Turn 27: Flight Plan window (open from the per-aircraft FPL button,
    // squawk conflict -> auto, empty squawk accepted, DEP/ARR list two-way,
    // drag + screen clamp, close).
    add("clickprefix", "acplan:"); add("wait", {}, 350.0f);
    add("state", "44-fp-open"); add("shot", "flight-plan-open");
    add("click", "field:fp-squawk"); add("wait", {}, 150.0f);
    add("typeothersquawk"); add("click", "fp:save"); add("wait", {}, 250.0f);
    add("state", "45-fp-squawk-conflict"); add("shot", "flight-plan-auto");
    add("click", "field:fp-squawk"); add("wait", {}, 150.0f);
    add("clearfield"); add("click", "fp:save"); add("wait", {}, 250.0f);
    add("state", "46-fp-squawk-empty");
    add("click", "field:fp-dep"); add("wait", {}, 150.0f);
    add("clearfield"); add("type", "ITKO"); add("wait", {}, 150.0f);
    add("state", "47-fp-dep-typed");
    add("click", "fp:arr:list"); add("wait", {}, 200.0f);
    add("state", "48-fp-arr-list-open"); add("shot", "flight-plan-dep-arr");
    add("click", "fp:pick:arr:ITKO"); add("wait", {}, 200.0f);
    add("state", "49-fp-arr-picked");
    add("dragfp", {}, 520.0f, 220.0f); add("wait", {}, 250.0f);
    add("state", "50-fp-dragged");
    add("dragfp", {}, 5000.0f, 5000.0f); add("wait", {}, 250.0f);
    add("state", "51-fp-drag-clamped-br");
    add("dragfp", {}, -5000.0f, -5000.0f); add("wait", {}, 250.0f);
    add("state", "52-fp-drag-clamped-tl");
    add("click", "fp:close"); add("wait", {}, 250.0f);
    add("state", "53-fp-closed");
    // Turn 28: the window is clamped above the bottom bar; click the
    // bottom-right corner of SAVE and CLOSE ("fpclickbtn") at both screen
    // clamps to prove the window owns the pointer and no bar hit wins.
    add("clickprefix", "acplan:"); add("wait", {}, 350.0f);
    add("dragfp", {}, 5000.0f, 5000.0f); add("wait", {}, 250.0f);
    add("fpclickbtn", "fp:save"); add("wait", {}, 250.0f);
    add("state", "54-fp-br-save");
    add("fpclickbtn", "fp:close"); add("wait", {}, 250.0f);
    add("state", "55-fp-br-close");
    add("clickprefix", "acplan:"); add("wait", {}, 350.0f);
    add("dragfp", {}, -5000.0f, -5000.0f); add("wait", {}, 250.0f);
    add("fpclickbtn", "fp:save"); add("wait", {}, 250.0f);
    add("state", "56-fp-tl-save");
    add("fpclickbtn", "fp:close"); add("wait", {}, 250.0f);
    add("state", "57-fp-tl-close");
    // Turn 29: board -> window live merge (58 pre, 59 merged), window -> board
    // (60: DEP picked in the window shows on the board row), close (61), and
    // the private temp-script probe (scriptprobe.json).
    add("clickprefix", "acplan:"); add("wait", {}, 350.0f);
    add("state", "58-fp-pre-merge");
    add("boardedit", "IBTH|IGAR|6042|FL250"); add("wait", {}, 300.0f);
    add("state", "59-fp-board-merge");
    add("click", "fp:dep:list"); add("wait", {}, 200.0f);
    add("click", "fp:pick:dep:IPPH"); add("wait", {}, 250.0f);
    add("state", "60-fp-window-board");
    add("fpclickbtn", "fp:close"); add("wait", {}, 250.0f);
    add("state", "61-fp-closed");
    // Turn 29 audit fix: Settings drawn above the Flight Plan window at the
    // bottom-right clamp. The window's hits are emitted at its draw position
    // (inside drawRadar), so Settings hits come later in the hit list and win
    // the reverse scan; the window stays open underneath and closes cleanly.
    add("clickprefix", "acplan:"); add("wait", {}, 350.0f);
    add("dragfp", {}, 5000.0f, 5000.0f); add("wait", {}, 250.0f);
    add("click", "settings:open"); add("wait", {}, 650.0f);
    add("state", "62-fp-settings-overlap");
    add("click", "settings:close"); add("wait", {}, 350.0f);
    add("fpclickbtn", "fp:close"); add("wait", {}, 250.0f);
    add("state", "63-fp-overlap-closed");
    // Turn 31: FPL single-source sync (C++ side). Forget the window cache and
    // QA overlay, reopen from the server record, edit EVERY field, save twice
    // (idempotent), reopen from the server (persisted), merge a web edit,
    // save again, then land and watch the plan disappear.
    add("fpforget"); add("wait", {}, 250.0f);
    add("clickprefix", "acplan:"); add("wait", {}, 450.0f);
    add("state", "64-fp-sync-open");
    add("click", "field:fp-callsign"); add("wait", {}, 150.0f); add("clearfield"); add("type", "QA9001"); add("wait", {}, 120.0f);
    add("click", "field:fp-route"); add("wait", {}, 150.0f); add("clearfield"); add("type", "IPPH DCT IRFD"); add("wait", {}, 120.0f);
    add("click", "field:fp-climb"); add("wait", {}, 150.0f); add("clearfield"); add("type", "FL140"); add("wait", {}, 120.0f);
    add("click", "field:fp-level"); add("wait", {}, 150.0f); add("clearfield"); add("type", "FL280"); add("wait", {}, 120.0f);
    add("click", "field:fp-squawk"); add("wait", {}, 150.0f); add("clearfield"); add("type", "6042"); add("wait", {}, 120.0f);
    add("click", "field:fp-dep"); add("wait", {}, 150.0f); add("clearfield"); add("type", "IPPH"); add("wait", {}, 120.0f);
    add("click", "field:fp-arr"); add("wait", {}, 150.0f); add("clearfield"); add("type", "IRFD"); add("wait", {}, 120.0f);
    add("click", "field:fp-squawk"); add("wait", {}, 150.0f); add("clearfield"); add("type", "A7B7"); add("wait", {}, 120.0f);
    add("click", "field:fp-dep"); add("wait", {}, 150.0f); add("clearfield"); add("type", "I12P3"); add("wait", {}, 120.0f);
    add("click", "field:fp-arr"); add("wait", {}, 150.0f); add("clearfield"); add("type", "9IR4FD5"); add("wait", {}, 120.0f);
    add("state", "64a-fp-typing-probe");
    add("click", "field:fp-squawk"); add("wait", {}, 150.0f); add("clearfield"); add("type", "6042"); add("wait", {}, 120.0f);
    add("click", "field:fp-dep"); add("wait", {}, 150.0f); add("clearfield"); add("type", "IPPH"); add("wait", {}, 120.0f);
    add("click", "field:fp-arr"); add("wait", {}, 150.0f); add("clearfield"); add("type", "IRFD"); add("wait", {}, 120.0f);
    add("click", "fp:type:vfr"); add("wait", {}, 150.0f);
    add("click", "fp:save"); add("wait", {}, 900.0f);
    add("state", "64b-fp-cpp-saved"); add("shot", "fpl-cpp-published");
    add("click", "fp:save"); add("wait", {}, 500.0f);
    add("state", "65-fp-double-save");
    add("click", "fp:close"); add("wait", {}, 250.0f);
    add("fpforget"); add("wait", {}, 150.0f);
    add("clickprefix", "acplan:"); add("wait", {}, 450.0f);
    add("state", "66-fp-reopened");
    add("state", "67-fp-remote-pre"); add("wait", {}, 4200.0f);
    add("state", "68-fp-remote-merged");
    add("click", "field:fp-level"); add("wait", {}, 150.0f); add("clearfield"); add("type", "FL330"); add("wait", {}, 120.0f);
    add("click", "fp:save"); add("wait", {}, 900.0f);
    add("state", "69-fp-cpp-remerge"); add("shot", "fpl-cpp-remote-merged");
    add("state", "70-fp-landing-pre"); add("wait", {}, 4200.0f);
    add("state", "71-fp-landed"); add("shot", "fpl-cpp-landed");
    add("click", "fp:close"); add("wait", {}, 250.0f);
    add("state", "72-fp-landed-closed");
    add("scriptprobe"); add("wait", {}, 400.0f);
    add("sessionprobe"); add("wait", {}, 300.0f);
    add("logprobe"); add("wait", {}, 250.0f);
    add("tokenwipe"); add("wait", {}, 200.0f);

    tools(); add("click", "hdg:toggle"); add("wait", {}, 350.0f);
    add("state", "11-hdg-armed");
    add("hdgclick", {}, 150.0f, 80.0f); add("wait", {}, 350.0f);
    add("state", "12-hdg-aimed"); add("shot", "radar-hdg-aimed");
    add("click", "acpanel:grip"); add("wait", {}, 250.0f);
    add("state", "12a-panel-collapsed"); add("shot", "aircraft-panel-collapsed");
    add("click", "acpanel:grip"); add("wait", {}, 250.0f);
    add("state", "12b-panel-expanded");
    add("dragpanel", {}, 800.0f, 150.0f); add("wait", {}, 300.0f);
    add("state", "12c-panel-floating"); add("shot", "aircraft-panel-floating");
    add("click", "acpanel:grip"); add("wait", {}, 250.0f);
    add("state", "12d-panel-collapsed-floating");
    add("click", "acpanel:grip"); add("wait", {}, 250.0f);
    add("dockpanel"); add("wait", {}, 300.0f);
    add("state", "12e-panel-docked");
    tools(); add("click", "hdg:toggle"); add("wait", {}, 250.0f);
    add("dblclick"); add("wait", {}, 450.0f);
    add("state", "13-panel-closed");
    add("wheelcenter", {}, 120.0f); add("wait", {}, 1200.0f);
    add("state", "14-wheel-in"); add("shot", "radar-zoom-in");
    add("wheelcenter", {}, -120.0f); add("wait", {}, 1200.0f);
    add("state", "15-wheel-out");
    add("click", "window:fullscreen"); add("wait", {}, 900.0f);
    add("state", "16-fullscreen"); add("shot", "fullscreen");
    add("key", {}, 122.0f); add("wait", {}, 900.0f);
    add("state", "17-fullscreen-off");
    add("click", "airport:menu"); add("wait", {}, 450.0f);
    add("click", "airport:ITKO"); add("wait", {}, 500.0f);
    tools(); add("click", "nav:page:22"); add("wait", {}, 700.0f);
    add("state", "18-ground-ITKO"); add("shot", "ground-ITKO");
    add("click", "airport:menu"); add("wait", {}, 450.0f);
    // Turn 26: the station menu is an overlay on the ground panel; a station
    // switch keeps the ground view on the new field, so no GROUND re-click
    // here (that would toggle the panel closed).
    add("click", "airport:IBTH"); add("wait", {}, 650.0f);
    add("state", "19-ground-IBTH"); add("shot", "ground-IBTH");
    tools(); add("click", "nav:radar"); add("wait", {}, 550.0f);
    add("state", "19a-radar-IBTH"); add("shot", "radar-IBTH-20nm");
    for (int i = 0; i < 17; ++i) { add("wheelcenter", {}, 120.0f); add("wait", {}, 180.0f); }
    add("wait", {}, 900.0f);
    add("state", "19b-radar-IBTH-zoom"); add("shot", "radar-IBTH-zoom");
    for (int i = 0; i < 16; ++i) { add("wheelcenter", {}, 120.0f); add("wait", {}, 180.0f); }
    add("wait", {}, 900.0f);
    add("state", "19c-radar-IBTH-close"); add("shot", "radar-IBTH-close");
    for (int i = 0; i < 10; ++i) { add("key", {}, 189.0f); add("wait", {}, 120.0f); }
    add("key", {}, 189.0f); add("wait", {}, 950.0f);
    tools(); add("click", "nav:page:22"); add("wait", {}, 650.0f);
    add("click", "airport:menu"); add("wait", {}, 450.0f);
    add("click", "airport:IPPH"); add("wait", {}, 650.0f);
    add("state", "20-ground-IPPH"); add("shot", "ground-IPPH");
    add("click", "airport:menu"); add("wait", {}, 450.0f);
    add("click", "airport:IHEN"); add("wait", {}, 600.0f);
    tools(); add("click", "nav:radar"); add("wait", {}, 450.0f);
    for (int i = 0; i < 10; ++i) { add("key", {}, 187.0f); add("wait", {}, 120.0f); }
    add("key", {}, 187.0f); add("wait", {}, 950.0f);
    add("state", "20a-radar-IHEN-close"); add("shot", "radar-IHEN-close");
    for (int i = 0; i < 10; ++i) { add("key", {}, 189.0f); add("wait", {}, 120.0f); }
    add("key", {}, 189.0f); add("wait", {}, 950.0f);
    add("state", "20b-radar-IHEN-back");
    tools(); add("click", "nav:page:22"); add("wait", {}, 650.0f);
    add("click", "airport:menu"); add("wait", {}, 450.0f);
    add("click", "airport:IRFD"); add("wait", {}, 500.0f);
    tools(); add("click", "nav:radar"); add("wait", {}, 500.0f);
    add("splitratio", {}, 0.5f); // web 50/50 split so the card is the full 445.3 px track
    // Turn 22: ATIS board list (page 0) with the three published reports.
    tools(); add("click", "nav:page:0"); add("wait", {}, 650.0f);
    add("state", "36-atis-board"); add("shot", "atis-board");
    // Turn 26: full-width ATIS board (PAGE mode, same as the web 3-column
    // board at 1440). TOOLS opens the sheet, then the PAGE tab enters the
    // single-pane layout with the board using the full window width.
    tools(); add("click", "nav:mode:page"); add("wait", {}, 650.0f);
    add("state", "36b-atis-board-full"); add("shot", "atis-board-full");
    tools(); add("click", "nav:radar"); add("wait", {}, 500.0f);
    // Turn 23: hover the IRFD C/T/G/ATIS badge: web .map-posture-pop popover.
    add("hoverbadge"); add("wait", {}, 350.0f);
    add("state", "42-badge-hover"); add("shot", "badge-popover");
    add("hoverclear"); add("wait", {}, 300.0f);
    add("state", "43-badge-hover-off");
    add("click", "settings:open"); add("wait", {}, 650.0f);
    add("state", "21-settings-open"); add("shot", "settings-open");
    add("clicktrack", "settings:scroll", 0.6f); add("wait", {}, 550.0f);
    add("state", "22-settings-scrolled");
    add("click", "settings:close"); add("wait", {}, 450.0f);
    add("seednotepad"); add("click", "notepad:toggle"); add("wait", {}, 550.0f);
    add("state", "23-notepad-open"); add("shot", "notepad-open");
    add("clicktrack", "notepad:scroll", 0.5f); add("wait", {}, 450.0f);
    add("state", "24-notepad-scrolled");
    add("click", "notepad:close"); add("wait", {}, 350.0f);
    add("click", "chat:toggle-open"); add("wait", {}, 650.0f);
    add("state", "25-chat-open"); add("shot", "chat-open");
    add("clicktrack", "chat:scroll", 0.5f); add("wait", {}, 450.0f);
    add("state", "26-chat-scrolled");
    add("click", "chat:close"); add("wait", {}, 350.0f);
    add("click", "ac:PGS12"); add("wait", {}, 500.0f);
    add("shot", "altitude-history-pgs12-top"); add("wait", {}, 300.0f);
    add("wheel", {}, -1200.0f, 1254.0f, 400.0f); add("wait", {}, 900.0f);
    add("state", "73-history-pgs12"); add("shot", "altitude-history-pgs12");
    add("click", "ac:close"); add("wait", {}, 350.0f);
    tools(); add("click", "nav:mode:split"); add("wait", {}, 450.0f);
    add("state", "74-split");
    tools(); add("click", "nav:page:25"); add("wait", {}, 550.0f);
    add("state", "75-v101-whatif"); add("shot", "v101-whatif");
    add("click", "v101:tab:5"); add("wait", {}, 450.0f);
    add("state", "76-v101-taxi"); add("shot", "v101-taxi");
    add("click", "v101:taxi:pad"); add("wait", {}, 350.0f);
    add("state", "77-v101-taxi-point"); add("shot", "v101-taxi-point");
    add("click", "v101:tab:8"); add("wait", {}, 450.0f);
    add("state", "78-v101-training"); add("shot", "v101-training");
    add("wait", {}, 600.0f);
    add("freeze"); add("wait", {}, 300.0f);
    add("metrics", "frames");
    add("idle", "idle", 6000.0f);
    add("quit");
    return steps;
}

std::vector<QaSelfStep>& qaSelfSteps() {
    static std::vector<QaSelfStep> steps = qaSelfScenario();
    return steps;
}

std::string qaJsonText(const std::string& text) {
    std::string out;
    for (char ch : text) {
        if (ch == '"' || ch == '\\') { out.push_back('\\'); out.push_back(ch); }
        else if (ch == '\n') out += "\\n";
        else if (ch == '\r') out += "\\r";
        else if ((unsigned char)ch >= 0x20) out.push_back(ch);
    }
    return out;
}

std::string qaRectJson(const Rect& r) {
    char buf[160];
    std::snprintf(buf, sizeof(buf), "{\"x\":%.2f,\"y\":%.2f,\"w\":%.2f,\"h\":%.2f}", r.x, r.y, r.w, r.h);
    return buf;
}

unsigned long long qaFileTime(const FILETIME& ft) {
    return ((unsigned long long)ft.dwHighDateTime << 32) | (unsigned long long)ft.dwLowDateTime;
}
} // namespace

void App::selfTestClickAt(float lx, float ly) {
    const float s = ui.scale() > 0.0f ? ui.scale() : 1.0f;
    const LPARAM lp = MAKELPARAM((int)std::lround(lx * s), (int)std::lround(ly * s));
    SendMessageW(hwnd, WM_MOUSEMOVE, 0, lp);
    SendMessageW(hwnd, WM_LBUTTONDOWN, MK_LBUTTON, lp);
    SendMessageW(hwnd, WM_LBUTTONUP, 0, lp);
}

#ifdef ATC24_QA_BUILD
// Turn 23: synchronous onscreen paint for the hidden selftest. In hidden mode
// the normal WM_PAINT dispatch can lag behind scripted steps, so hover probes
// repaint explicitly (same body as the WM_PAINT handler).
void App::qaPaintNow() {
    paintPending = false;
    if (ui.begin()) {
        draw();
        ui.end();
    }
}
#endif

void App::selfTestState(const std::string& name) {
    FILE* f = std::fopen((qaSelfTestDir + "/" + name + ".json").c_str(), "wb");
    if (!f) return;
    float baseCx = 0.0f, baseCy = 0.0f, scale = 0.0f;
    const bool hasFrame = scopeFrame(baseCx, baseCy, scale);
    const AirportPoint* field = findAirport(airport);
    RECT client{}, windowRect{};
    GetClientRect(hwnd, &client);
    GetWindowRect(hwnd, &windowRect);
    std::string probeJson = "[";
    for (int i = 0; i < layoutProbeCount && i < 4; ++i) {
        char pb[128];
        std::snprintf(pb, sizeof pb, "%s[%.3f,%.3f,%.4f,%.4f]", i ? "," : "", layoutProbe[i][0], layoutProbe[i][1], layoutProbe[i][2], layoutProbe[i][3]);
        probeJson += pb;
    }
    probeJson += "]";
    std::string groundLabelsJson = "[";
    for (size_t i = 0; i < qaGroundLabels.size(); ++i) {
        const auto& lb = qaGroundLabels[i];
        char gb[512];
        std::snprintf(gb, sizeof gb, "%s{\"text\":\"%s\",\"kind\":\"%s\",\"x\":%.2f,\"y\":%.2f,\"w\":%.2f,\"h\":%.2f}",
                      i ? "," : "", qaJsonText(lb.text).c_str(), qaJsonText(lb.kind).c_str(), lb.x, lb.y, lb.w, lb.h);
        groundLabelsJson += gb;
    }
    groundLabelsJson += "]";
    const auto v101Score = v101.training.scenario.valid
        ? v101::trainingScore(v101.training.scenario, v101.training.answers) : v101::TrainingScore{};
    std::fprintf(f,
        "{\"page\":%d,\"split\":%s,\"pageOnly\":%s,\"fullscreen\":%s,\"airport\":\"%s\","
        "\"contentTop\":%.1f,\"toolsOpen\":%s,"
        "\"range\":%.4f,\"targetRange\":%.4f,\"selected\":\"%s\",\"hdgTool\":%s,\"hdgAim\":%s,"
        "\"hdgAimX\":%.4f,\"hdgAimY\":%.4f,\"lastClickX\":%.2f,\"lastClickY\":%.2f,"
        "\"panX\":%.3f,\"panY\":%.3f,\"radarRect\":%s,\"radarScopeRect\":%s,"
        "\"scopeFrame\":{\"ok\":%s,\"baseCx\":%.4f,\"baseCy\":%.4f,\"scale\":%.6f},"
        "\"airportWorld\":{\"x\":%.4f,\"y\":%.4f},"
        "\"window\":{\"visible\":%s,\"iconic\":%s,\"clientW\":%ld,\"clientH\":%ld,\"left\":%ld,\"top\":%ld,\"right\":%ld,\"bottom\":%ld,\"dpi\":%u},"
        "\"overlays\":{\"chatOpen\":%s,\"notepadOpen\":%s,\"settingsOpen\":%s},"
        "\"scroll\":{\"chatContentH\":%.2f,\"chatViewH\":%.2f,\"scrollChat\":%.2f,\"chatTrack\":%s,"
        "\"notepadContentH\":%.2f,\"notepadViewH\":%.2f,\"notepadScroll\":%.2f,\"notepadTrack\":%s,"
        "\"settingsContentH\":%.2f,\"scrollSettings\":%.2f,\"settingsTrack\":%s},"
        "\"groundNativeFrames\":%lld,\"atisCount\":%d,\"labelBadgeOverlaps\":%d,"
        "\"ground\":{\"layoutOn\":%s,\"flip\":%s,\"tilt\":%d,\"rot\":%d,\"viewX\":%.3f,\"viewY\":%.3f,\"viewW\":%.3f,\"viewH\":%.3f,\"zoom\":%.5f,\"canvas\":%s,\"labels\":%s,"
        "\"camera\":{\"w\":%.2f,\"h\":%.2f,\"fit\":%.5f,\"rot\":%.2f,\"tilt\":%d,\"flip\":%s,\"probes\":%s},"
        "\"popover\":{\"visible\":%s,\"w\":%.2f,\"h\":%.2f}},"
        "\"counters\":{\"invalidates\":%lld,\"draws\":%lld,\"ticks\":%lld,\"postCommands\":%lld,\"bridgePosts\":%lld},"
        "\"mouse\":{\"x\":%.2f,\"y\":%.2f},\"badgeHoverRect\":%s,"
        "\"hitCount\":%zu,\"hitIds\":[",
        page, split ? "true" : "false", pageOnly ? "true" : "false", fullscreen ? "true" : "false",
        qaJsonText(airport).c_str(), contentRect.y, toolsOpen ? "true" : "false",
        range, targetRange, qaJsonText(selected).c_str(),
        hdgTool ? "true" : "false", hdgAim ? "true" : "false", hdgAimX, hdgAimY, lastClickX, lastClickY,
        panX, panY, qaRectJson(radarRect).c_str(), qaRectJson(radarScopeRect).c_str(),
        hasFrame ? "true" : "false", baseCx, baseCy, scale,
        field ? field->x : 0.0f, field ? field->y : 0.0f,
        IsWindowVisible(hwnd) ? "true" : "false", IsIconic(hwnd) ? "true" : "false",
        (long)client.right, (long)client.bottom, (long)windowRect.left, (long)windowRect.top,
        (long)windowRect.right, (long)windowRect.bottom, (unsigned)GetDpiForWindow(hwnd),
        chatOpen ? "true" : "false", notepadOpen ? "true" : "false", settingsOpen ? "true" : "false",
        chatContentH, chatViewH, scrollChat, qaRectJson(chatScrollTrack).c_str(),
        notepadContentH, notepadViewH, notepadScroll, qaRectJson(notepadScrollTrack).c_str(),
        settingsContentH, scrollSettings, qaRectJson(settingsScrollTrack).c_str(),
        qaGroundNativeFrames, (int)snapshot()->atis.size(), labelBadgeOverlaps,
        groundLayoutOn ? "true" : "false", groundFlip ? "true" : "false", groundTilt, groundRot,
        layoutViewX, layoutViewY, layoutViewW, layoutViewH, qaGroundZoom, qaRectJson(layoutRect).c_str(),
        groundLabelsJson.c_str(),
        layoutCamW, layoutCamH, layoutCamFit, layoutCamRot, layoutCamTilt, layoutCamFlip ? "true" : "false", probeJson.c_str(),
        posturePopoverVisible ? "true" : "false", posturePopoverW, posturePopoverH,
        qaInvalidates, qaDraws, qaTicks, qaPostCommands, qaBridgePosts,
        mouseX, mouseY, qaRectJson(postureBadgeHoverRect).c_str(), hits.size());
    for (size_t i = 0; i < hits.size(); ++i) {
        std::fprintf(f, "%s\"%s\"", i ? "," : "", qaJsonText(hits[i].id).c_str());
    }
    // Turn 25: full hit boxes (x, y, w, h) so the evidence scripts can measure
    // the drawn card boxes (ATIS board cards) straight from the hidden run.
    std::fprintf(f, "],\"hits\":[");
    for (size_t i = 0; i < hits.size(); ++i) {
        const Rect& hr = hits[i].rect;
        std::fprintf(f, "%s{\"id\":\"%s\",\"x\":%.1f,\"y\":%.1f,\"w\":%.1f,\"h\":%.1f}", i ? "," : "",
                     qaJsonText(hits[i].id).c_str(), hr.x, hr.y, hr.w, hr.h);
    }
    std::fprintf(f, "],\"v101\":{\"tab\":%d,\"taxiPoints\":%d,\"trainingRunning\":%s,\"trainingComplete\":%s,\"trainingStep\":%d,"
                 "\"trainingCorrect\":%d,\"trainingTotal\":%d,\"trainingPercent\":%d},\"aircraftPanel\":{\"open\":%s,\"collapsed\":%s,\"floating\":%s,\"rect\":%s},\"flightPlan\":%s}\n",
                 v101.tab, (int)v101.taxi.route.points.size(),
                 v101.training.running ? "true" : "false", v101.training.complete ? "true" : "false", v101.training.step,
                 v101Score.correct, v101Score.total, v101Score.percent,
                 (!selected.empty() && aircraftPanelRect.valid()) ? "true" : "false",
                 aircraftPanelCollapsed ? "true" : "false", aircraftPanelFloating ? "true" : "false",
                 qaRectJson(aircraftPanelRect).c_str(), fpStateJson().c_str());
    std::fclose(f);
}

// Turn 27: Flight Plan window state for the hidden QA JSON.
// Turn 29: also dumps the board record (board -> window proof) and the
// DEP/ARR board row as pages.cpp renders it (window -> board proof).
std::string App::fpStateJson() {
    if (fpOpen.empty()) return "{\"open\":false}";
    FpEdit& e = fpEnsure(fpOpen);
    const auto& list = atc::fpwin::airports();
    const std::string typeW = e.type == "VFR" ? "VFR" : "IFR";
    auto snap = snapshot();
    FlightOpsRecord rec{};
    const bool hasRec = snap && fpBoardRecord(*snap, fpOpen, rec);
    std::string boardJson = "null";
    if (hasRec) {
        char bb[1024];
        std::snprintf(bb, sizeof(bb),
            "{\"dep\":\"%s\",\"arr\":\"%s\",\"squawk\":\"%s\",\"fl\":\"%s\",\"callsign\":\"%s\",\"route\":\"%s\","
            "\"climb\":\"%s\",\"type\":\"%s\",\"published\":\"%s\",\"publishedBy\":\"%s\",\"fplRev\":%lld}",
            qaJsonText(rec.dep).c_str(), qaJsonText(rec.arr).c_str(), qaJsonText(rec.squawk).c_str(),
            qaJsonText(rec.fl).c_str(), qaJsonText(rec.callsign).c_str(), qaJsonText(rec.route).c_str(),
            qaJsonText(rec.climb).c_str(), qaJsonText(rec.type).c_str(), qaJsonText(rec.published).c_str(),
            qaJsonText(rec.publishedBy).c_str(), rec.fplRev);
        boardJson = bb;
    }
    // Board row as pages_pane_board draws it: record wins, then the window's
    // saved value.
    const std::string rowCallsign = (hasRec && !rec.callsign.empty()) ? rec.callsign
        : ((e.saved && !e.callsign.empty()) ? e.callsign : fpOpen);
    const std::string rowDep = (e.saved && !e.dep.empty()) ? e.dep : (hasRec ? rec.dep : std::string());
    const std::string rowArr = (e.saved && !e.arr.empty()) ? e.arr : (hasRec ? rec.arr : std::string());
    const std::string rowFl = (e.saved && !e.level.empty()) ? e.level : (hasRec ? rec.fl : std::string());
    const std::string rowSq = e.saved ? e.squawk : (hasRec ? rec.squawk : std::string());
    // Right-panel view: the live aircraft with the published board overlay
    // applied (the same rule shell.cpp uses), so states prove the panel data.
    std::string vCallsign, vRoute, vClimb, vLevel, vDep, vArr, vRules, vSquawk;
    bool vHasPlan = false, vPublished = false;
    if (snap) {
        for (const auto& ac : snap->aircraft) {
            if (atc::boardKey(ac.key) != fpOpen && atc::boardKey(ac.callsign) != fpOpen &&
                atc::boardKey(ac.filedCallsign) != fpOpen) continue;
            vCallsign = ac.callsign.empty() ? ac.key : ac.callsign;
            vRoute = ac.route; vClimb = ac.climb; vLevel = ac.level; vDep = ac.dep; vArr = ac.arr;
            vRules = ac.rules; vSquawk = ac.squawk;
            vHasPlan = !ac.filedCallsign.empty() || !ac.route.empty() || !ac.dep.empty() || !ac.arr.empty();
            break;
        }
    }
    if (hasRec) {
        const bool pub = rec.published == "1";
        const std::string rules = atc::fpwin::trimUpper(rec.type);
        if (!rec.callsign.empty()) vCallsign = rec.callsign;
        if (pub) {
            vRoute = rec.route; vClimb = rec.climb; vLevel = rec.fl; vDep = rec.dep; vArr = rec.arr;
            vSquawk = rec.squawk;
            if (rules == "IFR" || rules == "VFR" || rules == "SVFR") vRules = rules;
        } else {
            if (!rec.route.empty()) vRoute = rec.route;
            if (!rec.climb.empty()) vClimb = rec.climb;
            if (!rec.fl.empty()) vLevel = rec.fl;
            if (!rec.dep.empty()) vDep = rec.dep;
            if (!rec.arr.empty()) vArr = rec.arr;
            if (!rec.squawk.empty()) vSquawk = rec.squawk;
            if (rules == "IFR" || rules == "VFR") vRules = rules;
        }
        vPublished = pub;
        if (!rec.callsign.empty() || !rec.route.empty() || pub) vHasPlan = true;
    }
    char buf[4096];
    std::snprintf(buf, sizeof(buf),
        "{\"open\":true,\"key\":\"%s\",\"type\":\"%s\",\"callsign\":\"%s\",\"route\":\"%s\",\"climb\":\"%s\","
        "\"level\":\"%s\",\"dep\":\"%s\",\"arr\":\"%s\",\"squawk\":\"%s\",\"rejected\":\"%s\","
        "\"autoSquawk\":%s,\"saved\":%s,\"note\":\"%s\",\"published\":%s,\"publishedBy\":\"%s\","
        "\"listOpen\":%d,\"depListSel\":\"%s\",\"arrListSel\":\"%s\",\"rect\":%s,"
        "\"boardRecord\":%s,\"boardRow\":{\"callsign\":\"%s\",\"dep\":\"%s\",\"arr\":\"%s\",\"fl\":\"%s\",\"squawk\":\"%s\"},"
        "\"view\":{\"hasPlan\":%s,\"callsign\":\"%s\",\"route\":\"%s\",\"climb\":\"%s\",\"level\":\"%s\","
        "\"dep\":\"%s\",\"arr\":\"%s\",\"rules\":\"%s\",\"squawk\":\"%s\",\"published\":%s}}",
        qaJsonText(fpOpen).c_str(), typeW.c_str(), qaJsonText(e.callsign).c_str(), qaJsonText(e.route).c_str(),
        qaJsonText(e.climb).c_str(), qaJsonText(e.level).c_str(), qaJsonText(e.dep).c_str(), qaJsonText(e.arr).c_str(),
        qaJsonText(e.squawk).c_str(), qaJsonText(e.rejected).c_str(), e.autoSquawk ? "true" : "false",
        e.saved ? "true" : "false", qaJsonText(e.note).c_str(), e.published ? "true" : "false",
        qaJsonText(e.publishedBy).c_str(), fpListOpen,
        atc::fpwin::listSel(e.dep, list).c_str(), atc::fpwin::listSel(e.arr, list).c_str(),
        qaRectJson(fpRect).c_str(), boardJson.c_str(),
        qaJsonText(rowCallsign).c_str(), qaJsonText(rowDep).c_str(), qaJsonText(rowArr).c_str(),
        qaJsonText(rowFl).c_str(), qaJsonText(rowSq).c_str(),
        vHasPlan ? "true" : "false", qaJsonText(vCallsign).c_str(), qaJsonText(vRoute).c_str(),
        qaJsonText(vClimb).c_str(), qaJsonText(vLevel).c_str(), qaJsonText(vDep).c_str(),
        qaJsonText(vArr).c_str(), qaJsonText(vRules).c_str(), qaJsonText(vSquawk).c_str(),
        vPublished ? "true" : "false");
    return std::string(buf);
}

void App::saveOffscreenPng(const std::string& path) {
    Ui off;
    if (!off.initOffscreen(ui.width(), ui.height())) return;
    std::swap(ui, off);
    if (ui.begin()) { draw(); ui.end(); }
    ui.savePng(utf8ToWide(path));
    std::swap(ui, off);
    off.shutdown();
}

void App::selfTestShot(const std::string& name) {
    saveOffscreenPng(qaSelfTestDir + "/" + name + ".png");
}

void App::selfTestMetrics() {
    const int frameCount = 90;
    std::vector<double> times;
    std::vector<double> cpuTimes;
    std::vector<double> mainTimes;
    times.reserve(frameCount);
    cpuTimes.reserve(frameCount);
    mainTimes.reserve(frameCount);
    Ui off;
    if (!off.initOffscreen(ui.width(), ui.height())) return;
    LARGE_INTEGER freq{}, t0{}, t1{};
    QueryPerformanceFrequency(&freq);
    FILETIME sysIdle0{}, sysKernel0{}, sysUser0{}, sysIdle1{}, sysKernel1{}, sysUser1{};
    GetSystemTimes(&sysIdle0, &sysKernel0, &sysUser0);
    const DWORD loopStart = GetTickCount();
    qaProfiling = true;
    for (double& v : qaProfAcc) v = 0.0;
    qaProfLast = 0;
    std::swap(ui, off);
    for (int i = 0; i < frameCount; i++) {
        FILETIME created{}, exitedAt{}, k0{}, u0{}, k1{}, u1{};
        FILETIME tcreated{}, texit{}, tk0{}, tu0{}, tk1{}, tu1{};
        GetProcessTimes(GetCurrentProcess(), &created, &exitedAt, &k0, &u0);
        GetThreadTimes(GetCurrentThread(), &tcreated, &texit, &tk0, &tu0);
        QueryPerformanceCounter(&t0);
        if (ui.begin()) { draw(); ui.end(); }
        QueryPerformanceCounter(&t1);
        GetProcessTimes(GetCurrentProcess(), &created, &exitedAt, &k1, &u1);
        GetThreadTimes(GetCurrentThread(), &tcreated, &texit, &tk1, &tu1);
        times.push_back((double)(t1.QuadPart - t0.QuadPart) * 1000.0 / (double)freq.QuadPart);
        cpuTimes.push_back((double)((qaFileTime(k1) - qaFileTime(k0)) + (qaFileTime(u1) - qaFileTime(u0))) / 10000.0);
        mainTimes.push_back((double)((qaFileTime(tk1) - qaFileTime(tk0)) + (qaFileTime(tu1) - qaFileTime(tu0))) / 10000.0);
    }
    qaProfiling = false;
    const DWORD loopMs = (DWORD)(GetTickCount() - loopStart);
    GetSystemTimes(&sysIdle1, &sysKernel1, &sysUser1);
    // Same state with the QA preview flag (what the old capture bench used),
    // to tell a state-content slowdown from an environment slowdown.
    double previewTotal = 0.0;
    const bool prevQaPreview = qaPreview;
    qaPreview = true;
    for (int i = 0; i < 10; i++) {
        QueryPerformanceCounter(&t0);
        if (ui.begin()) { draw(); ui.end(); }
        QueryPerformanceCounter(&t1);
        previewTotal += (double)(t1.QuadPart - t0.QuadPart) * 1000.0 / (double)freq.QuadPart;
    }
    qaPreview = prevQaPreview;
    const double snapshot0 = [&]() {
        QueryPerformanceCounter(&t0);
        auto s = snapshot();
        QueryPerformanceCounter(&t1);
        return (double)(t1.QuadPart - t0.QuadPart) * 1000.0 / (double)freq.QuadPart;
    }();
    std::swap(ui, off);
    off.shutdown();
    std::vector<double> sorted = times;
    std::sort(sorted.begin(), sorted.end());
    auto pct = [&](const std::vector<double>& values, double q) {
        if (values.empty()) return 0.0;
        const size_t idx = std::min(values.size() - 1, (size_t)(q * (double)(values.size() - 1)));
        return values[idx];
    };
    std::vector<double> cpuSorted = cpuTimes;
    std::sort(cpuSorted.begin(), cpuSorted.end());
    std::vector<double> mainSorted = mainTimes;
    std::sort(mainSorted.begin(), mainSorted.end());
    double sum = 0.0;
    for (double v : times) sum += v;
    double cpuSum = 0.0;
    for (double v : cpuTimes) cpuSum += v;
    double mainSum = 0.0;
    for (double v : mainTimes) mainSum += v;
    const double avg = times.empty() ? 0.0 : sum / (double)times.size();
    const double cpuAvg = cpuTimes.empty() ? 0.0 : cpuSum / (double)cpuTimes.size();
    const double cpuP95 = pct(cpuSorted, 0.95);
    const double mainAvg = mainTimes.empty() ? 0.0 : mainSum / (double)mainTimes.size();
    const double mainP95 = pct(mainSorted, 0.95);
    const double profDiv = (double)std::max(1, frameCount);
    auto ftDelta = [](const FILETIME& a, const FILETIME& b) { return (double)(qaFileTime(b) - qaFileTime(a)); };
    const double sysTotal = ftDelta(sysKernel0, sysKernel1) + ftDelta(sysUser0, sysUser1);
    const double sysIdle = ftDelta(sysIdle0, sysIdle1);
    const double sysBusy = sysTotal > 0.0 ? std::max(0.0, std::min(100.0, (sysTotal - sysIdle) / sysTotal * 100.0)) : 0.0;
    const double procCpu = loopMs > 0 ? cpuSum / (double)loopMs * 100.0 : 0.0;
    // The 60 FPS budget is measured on the process CPU time per frame
    // (kernel+user, all threads), not on wall time: another busy app only
    // delays the scheduler (wall time) and does not change the CPU time the
    // app itself spends on a frame. Wall p95/max and system load are recorded
    // as context; bench_valid means the 90-frame sample is complete.
    const bool machineBusy = sysBusy >= 50.0;
    const bool benchValid = frameCount == 90 && cpuP95 > 0.0 && avg > 0.0;
    const bool meets60 = cpuP95 < 16.667;
    const bool software = std::getenv("ATC24_D2D_SOFTWARE") && *std::getenv("ATC24_D2D_SOFTWARE");
    FILE* f = std::fopen((qaSelfTestDir + "/frames.json").c_str(), "wb");
    if (!f) return;
    // Wall time includes scheduler starvation from other processes; CPU time
    // (process kernel+user for the frame) is the app's own frame cost and is
    // what the 60 FPS budget is measured against. Both are written.
    std::fprintf(f,
        "{\"frames\":%d,\"avg_ms\":%.3f,\"p50_ms\":%.3f,\"p95_ms\":%.3f,\"p99_ms\":%.3f,\"max_ms\":%.3f,"
        "\"cpu_avg_ms\":%.3f,\"cpu_p95_ms\":%.3f,\"cpu_max_ms\":%.3f,\"wall_p95_ms\":%.3f,"
        "\"main_avg_ms\":%.3f,\"main_p95_ms\":%.3f,\"main_max_ms\":%.3f,"
        "\"prof_chrome_ms\":%.3f,\"prof_main_ms\":%.3f,\"prof_rest_ms\":%.3f,"
        "\"preview_avg_ms\":%.3f,\"snapshot_ms\":%.3f,\"focus_field\":%d,"
        "\"system_cpu_percent\":%.1f,\"process_cpu_percent\":%.1f,\"machine_busy\":%s,\"bench_valid\":%s,"
        "\"target_fps\":60,\"budget_ms\":16.667,\"meets_60fps\":%s,\"software_d2d\":%s,\"view\":\"%ux%u\"}\n",
        frameCount, avg, pct(sorted, 0.50), pct(sorted, 0.95), pct(sorted, 0.99), pct(sorted, 1.0),
        cpuAvg, cpuP95, pct(cpuSorted, 1.0), pct(sorted, 0.95),
        mainAvg, mainP95, pct(mainSorted, 1.0),
        qaProfAcc[0] / profDiv, qaProfAcc[1] / profDiv, qaProfAcc[2] / profDiv,
        previewTotal / 10.0, snapshot0, focusField,
        sysBusy, procCpu, machineBusy ? "true" : "false", benchValid ? "true" : "false",
        meets60 ? "true" : "false", software ? "true" : "false", ui.width(), ui.height());
    std::fclose(f);
}

void App::selfTestRunStep() {
    if (!qaSelfTest || !hwnd) return;
    // Turn 24: restart probe. A second hidden launch with
    // ATC24_SELFTEST_RESTART_DIR set loads the persisted camera (loadUiPrefs
    // ran in create()) and dumps one state JSON, then closes normally.
    if (qaRestartProbe) {
        qaRestartProbe = false;
        selfTestState("restart-prefs");
        SendMessageW(hwnd, WM_CLOSE, 0, 0);
        return;
    }
    const DWORD now = GetTickCount();
    if (!qaSelfBuilt) {
        qaSelfBuilt = true;
        qaSelfWaitUntil = now + 1200;
        return;
    }
    // A hidden window never receives WM_PAINT, so hit rects and layout state
    // would stay stale. Paint one offscreen frame only when the next step
    // needs fresh geometry (click targets or a state snapshot); the hidden
    // HWND render target cannot present (EndDraw fails), so it is not used.
    auto& steps = qaSelfSteps();
    const bool needPaint = qaSelfStep < (int)steps.size() &&
        (steps[qaSelfStep].op == "click" || steps[qaSelfStep].op == "clickprefix" ||
         steps[qaSelfStep].op == "clicktrack" || steps[qaSelfStep].op == "state");
    if (paintPending && needPaint) {
        paintPending = false;
        Ui off;
        if (off.initOffscreen(ui.width(), ui.height())) {
            std::swap(ui, off);
            if (ui.begin()) { draw(); ui.end(); }
            std::swap(ui, off);
            off.shutdown();
        }
    }
    if (qaIdleProbe) {
        if ((DWORD)(now - qaIdleProbeAt) < qaIdleDuration) return;
        FILETIME creation{}, exitTime{}, kernel{}, user{};
        GetProcessTimes(GetCurrentProcess(), &creation, &exitTime, &kernel, &user);
        const double wallMs = (double)(DWORD)(now - qaIdleProbeAt);
        const double cpuMs = (double)((qaFileTime(kernel) - qaIdleStartKernel) + (qaFileTime(user) - qaIdleStartUser)) / 10000.0;
        FILE* f = std::fopen((qaSelfTestDir + "/" + qaIdleName + ".json").c_str(), "wb");
        if (f) {
            std::fprintf(f,
                "{\"wall_ms\":%.0f,\"cpu_ms\":%.2f,\"cpu_percent\":%.3f,\"redraw_requests\":%lld,\"redraws_per_sec\":%.2f,"
                "\"invalidates\":%lld,\"draws\":%lld,\"ticks\":%lld,\"post_commands\":%lld,\"bridge_posts\":%lld,\"draws_per_sec\":%.2f,\"page\":%d,"
                "\"split\":%s,\"airport\":\"%s\"}\n",
                wallMs, cpuMs, wallMs > 0.0 ? cpuMs / wallMs * 100.0 : 0.0,
                qaRedraws - qaIdleStartRedraws,
                wallMs > 0.0 ? (double)(qaRedraws - qaIdleStartRedraws) * 1000.0 / wallMs : 0.0,
                qaInvalidates - qaIdleStartInvalidates, qaDraws - qaIdleStartDraws,
                qaTicks - qaIdleStartTicks, qaPostCommands - qaIdleStartPost, qaBridgePosts - qaIdleStartBridge,
                wallMs > 0.0 ? (double)(qaDraws - qaIdleStartDraws) * 1000.0 / wallMs : 0.0,
                page, split ? "true" : "false", qaJsonText(airport).c_str());
            std::fclose(f);
        }
        qaIdleProbe = false;
        qaSelfWaitUntil = now + 250;
        return;
    }
    if ((long)(now - qaSelfWaitUntil) < 0) return;
    if (qaSelfStep >= (int)steps.size()) return;
    QaSelfStep step = steps[qaSelfStep++];
    DWORD delay = 350;
    auto findHit = [&](const std::string& id, float& cx, float& cy, bool prefix) {
        for (auto it = hits.rbegin(); it != hits.rend(); ++it) {
            const bool match = prefix ? (it->id.rfind(id, 0) == 0) : (it->id == id);
            if (match) {
                cx = it->rect.cx();
                cy = it->rect.cy();
                return true;
            }
        }
        return false;
    };
    if (step.op == "wait") {
        delay = (DWORD)step.a;
    } else if (step.op == "click") {
        float cx = 0.0f, cy = 0.0f;
        if (findHit(step.arg, cx, cy, false)) selfTestClickAt(cx, cy);
    } else if (step.op == "clickprefix") {
        float cx = 0.0f, cy = 0.0f;
        if (findHit(step.arg, cx, cy, true)) selfTestClickAt(cx, cy);
        delay = 380;
    } else if (step.op == "type") {
        for (char ch : step.arg) handleChar((wchar_t)(unsigned char)ch);
        delay = 140;
    } else if (step.op == "clearfield") {
        for (int i = 0; i < 12; ++i) handleChar((wchar_t)8);
        delay = 140;
    } else if (step.op == "typeothersquawk") {
        // Deterministic conflict: type the live squawk of another aircraft.
        auto snap = snapshot();
        const std::string own = atc::boardKey(fpOpen);
        for (const auto& ac : snap->aircraft) {
            if (atc::boardKey(ac.callsign.empty() ? ac.key : ac.callsign) == own) continue;
            if (!atc::fpwin::validSquawk(ac.squawk)) continue;
            for (int i = 0; i < 8; ++i) handleChar((wchar_t)8);
            for (char ch : ac.squawk) handleChar((wchar_t)(unsigned char)ch);
            break;
        }
        delay = 160;
    } else if (step.op == "dragpanel") {
        qaPaintNow();
        float gx = 0.0f, gy = 0.0f;
        for (auto it = hits.rbegin(); it != hits.rend(); ++it) {
            if (it->id == "acpanel:grip") { gx = it->rect.cx(); gy = it->rect.cy(); break; }
        }
        if (gx > 0.0f) {
            const float sc = ui.scale() > 0.0f ? ui.scale() : 1.0f;
            const LPARAM down = MAKELPARAM((int)std::lround(gx * sc), (int)std::lround(gy * sc));
            SendMessageW(hwnd, WM_MOUSEMOVE, 0, down);
            SendMessageW(hwnd, WM_LBUTTONDOWN, MK_LBUTTON, down);
            const LPARAM up = MAKELPARAM((int)std::lround(step.a * sc), (int)std::lround(step.b * sc));
            SendMessageW(hwnd, WM_MOUSEMOVE, MK_LBUTTON, up);
            SendMessageW(hwnd, WM_LBUTTONUP, 0, up);
        }
        delay = 240;
    } else if (step.op == "dockpanel") {
        qaPaintNow();
        float gx = 0.0f, gy = 0.0f;
        for (auto it = hits.rbegin(); it != hits.rend(); ++it) {
            if (it->id == "acpanel:grip") { gx = it->rect.cx(); gy = it->rect.cy(); break; }
        }
        if (gx > 0.0f) {
            const float sc = ui.scale() > 0.0f ? ui.scale() : 1.0f;
            const LPARAM lp = MAKELPARAM((int)std::lround(gx * sc), (int)std::lround(gy * sc));
            SendMessageW(hwnd, WM_LBUTTONDOWN, MK_LBUTTON, lp);
            SendMessageW(hwnd, WM_LBUTTONUP, 0, lp);
            SendMessageW(hwnd, WM_LBUTTONDBLCLK, MK_LBUTTON, lp);
            SendMessageW(hwnd, WM_LBUTTONUP, 0, lp);
        }
        delay = 240;
    } else if (step.op == "fpclickbtn") {
        // Click the bottom-right corner (3 px in) of a Flight Plan button:
        // the exact strip that the bottom bar used to steal at the clamp.
        qaPaintNow();
        for (auto it = hits.rbegin(); it != hits.rend(); ++it) {
            if (it->id != step.arg) continue;
            selfTestClickAt(it->rect.right() - 3.0f, it->rect.bottom() - 3.0f);
            break;
        }
        delay = 220;
    } else if (step.op == "dragfp") {
        // Hidden windows do not get WM_PAINT on invalidate: repaint once so
        // the hit list carries the current window position (a stale list made
        // the press on the title bar miss and panned the scope instead).
        qaPaintNow();
        const float sc = ui.scale() > 0.0f ? ui.scale() : 1.0f;
        const float sx = fpRect.x + 60.0f, sy = fpRect.y + 14.0f;
        const LPARAM down = MAKELPARAM((int)std::lround(sx * sc), (int)std::lround(sy * sc));
        SendMessageW(hwnd, WM_MOUSEMOVE, 0, down);
        SendMessageW(hwnd, WM_LBUTTONDOWN, MK_LBUTTON, down);
        const LPARAM up = MAKELPARAM((int)std::lround(step.a * sc), (int)std::lround(step.b * sc));
        SendMessageW(hwnd, WM_MOUSEMOVE, MK_LBUTTON, up);
        SendMessageW(hwnd, WM_LBUTTONUP, 0, up);
        delay = 220;
    } else if (step.op == "boardedit") {
        // Turn 29: emulate a remote board update for the open flight
        // (arg "dep|arr|squawk|fl") -> App::fpSyncBoard merges it live.
        auto nextPart = [](const std::string& text, size_t& pos) {
            size_t bar = text.find('|', pos);
            std::string part = text.substr(pos, bar == std::string::npos ? std::string::npos : bar - pos);
            pos = bar == std::string::npos ? text.size() + 1 : bar + 1;
            return part;
        };
        size_t pos = 0;
        const std::string bdep = nextPart(step.arg, pos);
        const std::string barr = nextPart(step.arg, pos);
        const std::string bsq = nextPart(step.arg, pos);
        const std::string bfl = nextPart(step.arg, pos);
        if (!fpOpen.empty() && pos > step.arg.size()) {
            FlightOpsRecord rec;
            rec.dep = bdep;
            rec.arr = barr;
            rec.squawk = bsq;
            rec.fl = bfl;
            rec.by = "QA";
            rec.updatedAt = (long long)GetTickCount64();
            qaBoardEdits[fpOpen] = rec;
            ++boardOverlayRev;
            invalidate();
        }
        delay = 220;
    } else if (step.op == "fpforget") {
        // Turn 31 QA helper: clear the in-memory FPL window cache, the local
        // optimistic board overlay and the QA board override, so the next
        // open seeds ONLY from the server's flightboard.php record.
        fpEdits.clear();
        localBoardEdits.clear();
        qaBoardEdits.clear();
        ++boardOverlayRev;
        invalidate();
        delay = 120;
    } else if (step.op == "sessionprobe") {
        const std::string probeToken(64, 'b');
        const char* envTokenSaved = std::getenv("ATC24_QA_TOKEN");
        const std::string savedToken = envTokenSaved ? envTokenSaved : std::string();
        _putenv_s("ATC24_QA_TOKEN", "");
        Client probe;
        probe.clearSession();
        probe.token = probeToken;
        probe.cookieName = "atasoft_session";
        probe.expiresAt = 1893456000LL;
        probe.user.id = 424242;
        probe.user.username = "qa-session";
        probe.user.robloxName = "QAProbe";
        probe.signedIn = true;
        probe.saveSession();
        Client restoredProbe;
        restoredProbe.token.clear();
        restoredProbe.signedIn = false;
        const bool loaded = restoredProbe.loadSession() && restoredProbe.signedIn &&
            restoredProbe.token == probeToken && restoredProbe.user.username == "qa-session" &&
            restoredProbe.expiresAt == 1893456000LL;
        const char* sessionFile = std::getenv("ATC24_QA_SESSION_FILE");
        const std::wstring sessionWide = sessionFile && *sessionFile ? atc::utf8ToWide(sessionFile) : std::wstring();
        std::string raw;
        const bool fileRead = !sessionWide.empty() && atc::readFile(sessionWide, raw) && raw.size() > 32;
        const bool encrypted = fileRead && raw.find(probeToken) == std::string::npos && raw.find("qa-session") == std::string::npos;
        if (!sessionWide.empty()) DeleteFileW(sessionWide.c_str());
        const bool removed = sessionWide.empty() || !atc::fileExists(sessionWide);
        _putenv_s("ATC24_QA_TOKEN", savedToken.c_str());
        FILE* f = std::fopen((qaSelfTestDir + "/sessionprobe.json").c_str(), "wb");
        if (f) {
            std::fprintf(f, "{\"ok\":%s,\"loaded\":%s,\"fileRead\":%s,\"encrypted\":%s,\"removed\":%s,\"bytes\":%zu}\n",
                (loaded && fileRead && encrypted && removed) ? "true" : "false",
                loaded ? "true" : "false", fileRead ? "true" : "false", encrypted ? "true" : "false",
                removed ? "true" : "false", raw.size());
            std::fclose(f);
        }
        delay = 200;
    } else if (step.op == "tokenwipe") {
        Client wipeProbe;
        wipeProbe.token = std::string(64, 'b');
        const char* tokenBuffer = wipeProbe.token.data();
        const size_t tokenLength = wipeProbe.token.size();
        wipeProbe.cookieName = "atasoft_session";
        wipeProbe.signedIn = true;
        wipeProbe.clearSession();
        size_t zeroed = 0;
        for (size_t i = 0; i < tokenLength; ++i) if (tokenBuffer[i] == '\0') ++zeroed;
        FILE* wf = std::fopen((qaSelfTestDir + "/tokenwipe.json").c_str(), "wb");
        if (wf) {
            std::fprintf(wf, "{\"ok\":%s,\"bytes\":%zu,\"zeroed\":%zu,\"length\":%zu,\"signedIn\":%s}\n",
                (tokenLength == 64 && zeroed == tokenLength && wipeProbe.token.empty() && !wipeProbe.signedIn) ? "true" : "false",
                tokenLength, zeroed, wipeProbe.token.size(), wipeProbe.signedIn ? "true" : "false");
            std::fclose(wf);
        }
        delay = 150;
    } else if (step.op == "logprobe") {
        const std::string secretHex(64, 'c');
        const std::string bareHex(64, 'd');
        const std::wstring hexWide = atc::utf8ToWide(secretHex);
        browser.qaLogProbe(L"http://127.0.0.1:9/ground?token=" + hexWide + L"&password=QaSecret42&api_key=QaKey99",
                           L"ground:diag:chart load http://127.0.0.1:9/ground?access_token=" + hexWide +
                           L"&code=QaCode77 Bearer QaBearer88 bare " + atc::utf8ToWide(bareHex));
        delay = 150;
    } else if (step.op == "scriptprobe") {
        // Turn 29: test the private temp-script helper used by the updater
        // and the uninstaller: random 128-bit name, CREATE_NEW, self-deleting,
        // cannot run again afterwards.
        wchar_t tp[MAX_PATH]{};
        DWORD tn = GetTempPathW(MAX_PATH, tp);
        const std::wstring dir(tp, tn > 0 && tn < MAX_PATH ? tn : 0);
        auto toCmd = [](std::string s) { for (char& c : s) if (c == '/') c = '\\'; return s; };
        const std::string marker = qaSelfTestDir + "/script-marker.txt";
        DeleteFileW(atc::utf8ToWide(marker).c_str());
        std::wstring p1, p2;
        const std::string script = "@echo off\r\necho ran> \"" + toCmd(marker) + "\"\r\ndel \"%~f0\" 2>nul\r\n";
        const bool c1 = atc::writePrivateTempScript(dir, L"atc24-probe-", L".cmd", script, p1);
        const bool c2 = atc::writePrivateTempScript(dir, L"atc24-probe-", L".cmd", script, p2);
        auto fileBase = [](const std::wstring& p) { size_t s = p.find_last_of(L"\\/"); return s == std::wstring::npos ? p : p.substr(s + 1); };
        const std::wstring n1 = fileBase(p1), n2 = fileBase(p2);
        const bool distinct = c1 && c2 && p1 != p2 && n1 != n2;
        const bool inTemp = c1 && !dir.empty() && p1.rfind(dir, 0) == 0;
        const std::wstring prefix = L"atc24-probe-";
        size_t tokenLen = 0;
        if (c1 && n1.rfind(prefix, 0) == 0 && n1.size() > prefix.size() + 4) tokenLen = n1.size() - prefix.size() - 4;
        bool markerRan = false, selfDeleted = false, rerunBlocked = false;
        if (c1) {
            std::wstring cmd = L"cmd.exe /d /c \"\"" + p1 + L"\"\"";
            STARTUPINFOW si{};
            si.cb = sizeof(si);
            si.dwFlags = STARTF_USESHOWWINDOW;
            si.wShowWindow = SW_HIDE;
            PROCESS_INFORMATION pi{};
            if (CreateProcessW(nullptr, cmd.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi)) {
                WaitForSingleObject(pi.hProcess, 8000);
                CloseHandle(pi.hThread);
                CloseHandle(pi.hProcess);
                markerRan = atc::fileExists(atc::utf8ToWide(marker));
                selfDeleted = !atc::fileExists(p1);
                HANDLE again = CreateFileW(p1.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, 0, nullptr);
                rerunBlocked = !atc::fileExists(p1) && again == INVALID_HANDLE_VALUE;
                if (again != INVALID_HANDLE_VALUE) CloseHandle(again);
            }
        }
        if (c2) DeleteFileW(p2.c_str());
        DeleteFileW(atc::utf8ToWide(marker).c_str());
        const bool ok = c1 && c2 && distinct && inTemp && tokenLen >= 32 && markerRan && selfDeleted && rerunBlocked;
        FILE* f = std::fopen((qaSelfTestDir + "/scriptprobe.json").c_str(), "wb");
        if (f) {
            std::fprintf(f, "{\"ok\":%s,\"created\":%s,\"distinct\":%s,\"inTemp\":%s,\"tokenLen\":%zu,\"markerRan\":%s,\"selfDeleted\":%s,\"rerunBlocked\":%s,\"name\":\"%s\"}\n",
                ok ? "true" : "false", (c1 && c2) ? "true" : "false", distinct ? "true" : "false", inTemp ? "true" : "false",
                tokenLen, markerRan ? "true" : "false", selfDeleted ? "true" : "false", rerunBlocked ? "true" : "false",
                qaJsonText(atc::wideToUtf8(n1)).c_str());
            std::fclose(f);
        }
        delay = 200;
    } else if (step.op == "clicktrack") {
        float cx = 0.0f, cy = 0.0f;
        bool found = false;
        for (auto it = hits.rbegin(); it != hits.rend(); ++it) {
            if (it->id == step.arg) {
                cx = it->rect.cx();
                cy = it->rect.y + it->rect.h * step.a;
                found = true;
                break;
            }
        }
        if (found) selfTestClickAt(cx, cy);
    } else if (step.op == "clickxy" || step.op == "hdgclick") {
        const float cx = step.op == "hdgclick" ? radarScopeRect.cx() + step.a : step.a;
        const float cy = step.op == "hdgclick" ? radarScopeRect.cy() + step.b : step.b;
        selfTestClickAt(cx, cy);
    } else if (step.op == "dblclick") {
        // Empty scope point away from the aircraft glyph at the centre.
        const float lx = radarScopeRect.cx() + 150.0f;
        const float ly = radarScopeRect.cy() + 80.0f;
        const float s = ui.scale() > 0.0f ? ui.scale() : 1.0f;
        const LPARAM lp = MAKELPARAM((int)std::lround(lx * s), (int)std::lround(ly * s));
        SendMessageW(hwnd, WM_LBUTTONDOWN, MK_LBUTTON, lp);
        SendMessageW(hwnd, WM_LBUTTONUP, 0, lp);
        SendMessageW(hwnd, WM_LBUTTONDBLCLK, MK_LBUTTON, lp);
        SendMessageW(hwnd, WM_LBUTTONUP, 0, lp);
    } else if (step.op == "wheelcenter" || step.op == "wheel" || step.op == "groundwheel") {
        const float cx = step.op == "groundwheel" ? layoutRect.cx()
            : step.op == "wheelcenter" ? radarScopeRect.cx() : step.b;
        const float cy = step.op == "groundwheel" ? layoutRect.cy()
            : step.op == "wheelcenter" ? radarScopeRect.cy() : step.c;
        const float s = ui.scale() > 0.0f ? ui.scale() : 1.0f;
        POINT pt{(LONG)std::lround(cx * s), (LONG)std::lround(cy * s)};
        ClientToScreen(hwnd, &pt);
        SendMessageW(hwnd, WM_MOUSEWHEEL, MAKEWPARAM(0, (short)step.a), MAKELPARAM(pt.x, pt.y));
        delay = 400;
    } else if (step.op == "hoverbadge") {
        // Turn 23: hover the posture badge so the web-style popover opens.
        // Repaint synchronously first so the hover rect belongs to the
        // current frame, then set the pointer and repaint the open popover.
        qaPaintNow();
        mouseX = postureBadgeHoverRect.cx();
        mouseY = postureBadgeHoverRect.cy();
        qaPaintNow();
        delay = 300;
    } else if (step.op == "hoverclear") {
        mouseX = 300.0f;
        mouseY = 760.0f;
        qaPaintNow();
        delay = 300;
    } else if (step.op == "key") {
        SendMessageW(hwnd, WM_KEYDOWN, (WPARAM)step.a, 0);
    } else if (step.op == "splitratio") {
        // Turn 25: the web ATIS board opens at the 50/50 split; the HKCU
        // SplitRatio can hold a user layout (0.68), so pin it for the parity
        // frame and the card measurements after it.
        splitRatio = step.a;
        delay = 120;
    } else if (step.op == "seednotepad") {
        std::string text;
        for (int i = 1; i <= 70; ++i) {
            char line[64];
            std::snprintf(line, sizeof(line), "QA notepad line %02d\n", i);
            text += line;
        }
        notepadText = text;
        notepadFollow = true;
        delay = 150;
    } else if (step.op == "state") {
        selfTestState(step.arg);
        delay = 260;
    } else if (step.op == "shot") {
        selfTestShot(step.arg);
        delay = 260;
    } else if (step.op == "freeze") {
        FILE* ff = std::fopen((qaSelfTestDir + "/freeze.flag").c_str(), "wb");
        if (ff) std::fclose(ff);
        delay = 150;
    } else if (step.op == "metrics") {
        selfTestMetrics();
        delay = 250;
    } else if (step.op == "idle") {
        qaIdleName = step.arg;
        qaIdleProbeAt = now;
        qaIdleDuration = (DWORD)step.a;
        qaIdleStartInvalidates = qaInvalidates;
        qaIdleStartRedraws = qaRedraws;
        qaIdleStartDraws = qaDraws;
        qaIdleStartTicks = qaTicks;
        qaIdleStartBridge = qaBridgePosts;
        qaIdleStartPost = qaPostCommands;
        FILETIME creation{}, exitTime{}, kernel{}, user{};
        GetProcessTimes(GetCurrentProcess(), &creation, &exitTime, &kernel, &user);
        qaIdleStartKernel = qaFileTime(kernel);
        qaIdleStartUser = qaFileTime(user);
        qaIdleProbe = true;
        return;
    } else if (step.op == "quit") {
        // Use the normal close path (WM_CLOSE -> WM_DESTROY -> App::shutdown)
        // so worker threads, WebView2 and D2D are released while COM is still
        // initialized. Posting WM_QUIT directly skipped shutdown and crashed
        // in the App destructor after CoUninitialize.
        SendMessageW(hwnd, WM_CLOSE, 0, 0);
        return;
    }
    qaSelfWaitUntil = GetTickCount() + delay;
}
#endif
} // namespace atc
