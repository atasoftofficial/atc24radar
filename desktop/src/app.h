#pragma once
#include <cmath>
#include <cstdint>

#include "browser.h"
#include "client.h"
#include "goaround_rule.h"
#include "extras.h"
#include "runway_queue.h"
#include "traffic.h"
#include "media.h"
#include "ui.h"
#include "v101_features.h"

#include <chrono>
#include <condition_variable>
#include <deque>
#include <memory>
#include <optional>
#include <set>
#include <unordered_set>

namespace atc {

// Registry key for the UI preferences (app_prefs.cpp, restore in create()).
inline constexpr wchar_t PREFS_KEY[] = L"Software\\ATASOFT\\ATC24 Radar";

struct Snapshot {
    bool signedIn = false;
    bool restoring = true;
    User user;
    Position position;
    std::string sessionError;
    std::string loginState = "idle"; // idle | waiting | error | signed_out
    std::string loginError;
    std::string authUrl;

    std::vector<Aircraft> aircraft;
    std::vector<AtisReport> atis;
    std::vector<Controller> controllers;
    StatusSnapshot status;
    std::vector<BoardRow> board;
    std::string boardType = "dep";
    std::string boardAirport;
    // /api-chat.php is polled per scope, exactly like chat.js's
    // state.messages/cursors pair. Both tabs stay live while the panel is open.
    std::vector<ChatMessage> chatGlobal;
    std::vector<ChatMessage> chatLocalMessages;
    long long chatAfterGlobal = 0;
    long long chatAfterLocal = 0;
    bool chatLoadedGlobal = false;
    bool chatLoadedLocal = false;
    std::vector<std::string> chatGroups;
    std::vector<Position> chatPositions;
    long long chatServerTime = 0;
    TrackedSnapshot tracked;
    std::unordered_map<std::string, FlightOpsRecord> flightBoard;
    bool flightBoardShared = false;
    std::string flightBoardError;
    long long flightBoardAt = 0;
    // Last failed flight-board write (worker -> UI): the pending flight key
    // and a rising sequence so the open window can drop its optimistic
    // PUBLISHED state and let SAVE retry the same plan.
    std::string flightBoardFailedKey;
    unsigned long long flightBoardFailSeq = 0;
    long long trackedAt = 0;
    bool chatCanSend = false;
    std::string chatError;
    // Live poll health, separate from a failed POST. A 401 is visible.
    std::string chatConnectionError;
    bool chatOnline = false;
    // Monotonic counters let the main thread consume a worker POST result
    // without the worker touching the composer's text.
    long long chatSentCount = 0;
    long long chatErrorCount = 0;
    std::vector<ReplayFlight> replays;
    ReplayTrack replay;
    // /api/radar-tools, shared by the RADAR TOOLS page. It is a normal worker
    // result, not a UI-thread network call.
    RadarTools radarTools;
    // Approach chart filenames, fetched by the worker for the page.
    std::vector<std::string> approachCharts;
    std::string approachChartAirport;
    std::string approachChartError;
    bool approachChartsLoaded = false;
    std::string radarToolsError;
    std::string radarToolsAirport;
    long long radarToolsAt = 0;
    // The archive read is a normal signed-in request; a failure is shown on
    // the Replay page instead of an empty list that looks like "no flights".
    std::string replayError;
    // Request key (callsign|from|to) of the last load and the key that finished
    // successfully. The card binds SAVE/CLEAR only when both match the selection.
    std::string replayRequestKey;
    std::string replayReadyKey;
    // v10.0.0 global replay: true while `replays` holds the flights of a
    // date/hour/minute window instead of the recent archive list.
    std::string replayGlobalLabel;
    UpdateInfo update;
    bool updateDownloading = false;
    bool updateDownloaded = false;
    bool backgroundUpdates = false;
    long long updateCheckedAt = 0;

    long long dataAt = 0;
    long long dataFrameSeq = 0;
    long long atisAt = 0;
    long long statusAt = 0;
    // The dedicated live feed writes these. The scope draws them on top of the
    // published snapshot, so a slow board or status call can never delay
    // aircraft again. feedError is the last feed failure and its reason; the
    // next good frame clears it.
    std::string feedError;
    // Last successful /controllers.php frame. The website refuses to infer
    // "Tower is offline" from an empty/stale roster (20 s), so native duty
    // absorption and AUTO SQK have to know the same age.
    long long controllersAt = 0;
    int dataStatus = 0;
    int atisStatus = 0;
    std::string atisError;
    std::string error;
    bool rpcEnabled = true;
};

struct SharedState {
    std::mutex mutex;
    std::shared_ptr<Snapshot> snap = std::make_shared<Snapshot>();
};

// The 1 Hz live half of the app. Three dedicated workers own it (aircraft,
// controllers+ATIS, visible trail history) so the main worker's chat, board,
// status and update calls can never hold the scope back. The UI thread merges
// this into the snapshot it draws; no other thread touches
// App::renderSnapshot.
struct LiveFeed {
    std::mutex mutex;
    std::vector<Aircraft> aircraft;
    std::vector<AtisReport> atis;
    std::vector<Controller> controllers;
    std::unordered_map<std::string, std::vector<std::array<double, 4>>> trails;
    long long dataAt = 0;
    long long dataFrameSeq = 0;
    long long atisAt = 0;
    long long controllersAt = 0;
    int dataStatus = 0;
    int atisStatus = 0;
    std::string dataError;
    std::string atisError;
};

std::wstring liveFeedErrorLabel(int status);
std::wstring liveFeedErrorLine(const Snapshot& snap);

struct Hit {
    Rect rect;
    std::string id;
};

struct AirportPoint {
    const char* code;
    const char* name;
    float x;
    float y;
    // Published VHF frequencies from src/data/AirportInfo.js, in MHz. A
    // negative value means the field publishes no such position. The exit and
    // surface cards name these exactly like the website does.
    float twr = -1.0f;
    float gnd = -1.0f;
    float ctr = -1.0f;
    // Trail airport-over radius from src/data/GroundOffsets.js zoom:
    // clamp(22, 45, 1 / (zoom * 2)). A trail segment touching this circle is
    // drawn grey and dashed, matching the browser isPointOverAirport().
    float overRadius = 0.0f;
};

const AirportPoint* airportTable(size_t& count);
const AirportPoint* findAirport(const std::string& code);

struct App {
    // One glide per aircraft. src/aircraftMotion.js keeps the same state in the
    // browser: linear position, shortest-turn heading, and a hold for reports
    // that would drag a fixed-wing aircraft backwards.
    struct AircraftGlide {
        double fromX = 0, fromY = 0, toX = 0, toY = 0;
        double fromHeading = 0, turn = 0;
        DWORD start = 0, duration = 0;
        int backwardPolls = 0;
    };
    HWND hwnd = nullptr;
    Ui ui;
    Client client;
    // The split workspace's Chromium surface. It is hidden unless page 15 is
    // actually on screen and no overlay is covering it; WebView2 owns a native
    // child HWND that always paints above Direct2D.
    AtcBrowser browser;
    SharedState shared;
    std::thread worker;
    // Live feed workers. They use their own Client objects so the session
    // token is read once, on the worker thread, and never raced.
    LiveFeed liveFeed;
    std::thread feedAircraftThread;
    std::thread feedMetaThread;
    // Visible/selected history reader. It never sits in front of the 1 Hz
    // aircraft poll: one slow 24 h query cannot hold the scope still.
    std::thread feedTrailThread;
    // start/stop run on the worker and on the UI shutdown path. One lock keeps
    // a join from racing a new thread assignment.
    std::mutex liveThreadMutex;
    std::atomic<bool> liveRunning{false};
    // 10.0.0: interruptible feed waits. stopLiveFeed() wakes every worker, so
    // logout / sign-in swap / session expiry never freeze behind a backoff
    // sleep or a blocked network read.
    std::condition_variable liveStopCv;
    std::mutex liveStopMutex;
    std::atomic<bool> running{true};
    std::mutex commandMutex;
    std::deque<std::string> commands;

    // 0 ATIS, 1 BOARD, 2 APPROACHES, 3 PLANNER, 4 REPLAY, 5 STATUS, 6 TUTORIALS,
    // 7 UPDATES, 8 ACCOUNT, 9 SETTINGS, 10 CHAT, 11 CENTRE, 12 TRACKED,
    // 13 ONLINE ATCS, 14 APP SETTINGS, 15 ATC24BROWSER, 16 RADAR TOOLS,
    // 17 OPS, 18 PILOT / FOLLOW / SKY ART, 19 SOUNDS, 20 APPROACH CHARTS,
    // 21 ATC DESK (the whole sector on one page), 22 GROUND VIEW (the published
    // airport layout with live traffic, split beside the airspace scope),
    // 23 SHIFT (report, history, traffic load and team mode).
    int page = 0;
    // Turn 26: hidden QA measurements (ATC24_QA_HIDDEN=1). The QA harness
    // drives the real window, but it must never appear on the user's desktop:
    // every show path checks this flag and the frame comes from offscreen
    // renders or PrintWindow-style captures of the hidden client area.
    bool qaHidden = false;
#ifdef ATC24_QA_BUILD
    // QA offscreen capture (QA build only): present a clean signed-in frame
    // for the QA view screenshots (chat, browser, seasonal, pilot).
    bool qaPreview = false;
    // Tracks whether the cached snapshot was built with the QA preview
    // overrides, so a cached live frame can never leak into a QA capture.
    bool snapshotQa = false;
    // Headless self-test (QA build only): hidden window, posted mouse/key
    // messages, offscreen frames, JSON state and perf metrics. Enabled with
    // the ATC24_SELFTEST_DIR environment variable; the product build has none
    // of this and never shows a hidden test surface.
    bool qaSelfTest = false;
    std::string qaSelfTestDir;
    int qaSelfStep = 0;
    bool qaRestartProbe = false;
    bool qaSelfBuilt = false;
    DWORD qaSelfWaitUntil = 0;
    long long qaInvalidates = 0;
    long long qaGroundNativeFrames = 0;
    struct QaLabelBox {
        std::string text;
        std::string kind;
        float x = 0.0f;
        float y = 0.0f;
        float w = 0.0f;
        float h = 0.0f;
    };
    std::vector<QaLabelBox> qaGroundLabels;
    float qaGroundZoom = 1.0f;
    long long qaRedraws = 0;
    bool qaProfiling = false;
    double qaProfAcc[4] = {0.0, 0.0, 0.0, 0.0};
    long long qaProfLast = 0;
    void qaProfMark(int slot);
    long long qaDraws = 0;
    long long qaTicks = 0;
    long long qaPostCommands = 0;
    long long qaBridgePosts = 0;
    bool qaIdleProbe = false;
    std::string qaIdleName;
    DWORD qaIdleProbeAt = 0;
    DWORD qaIdleDuration = 0;
    long long qaIdleStartInvalidates = 0;
    long long qaIdleStartRedraws = 0;
    long long qaIdleStartDraws = 0;
    long long qaIdleStartTicks = 0;
    long long qaIdleStartBridge = 0;
    long long qaIdleStartPost = 0;
    unsigned long long qaIdleStartKernel = 0;
    unsigned long long qaIdleStartUser = 0;
    void selfTestRunStep();
    void selfTestState(const std::string& name);
    void qaPaintNow();
    void selfTestShot(const std::string& name);
    void saveOffscreenPng(const std::string& path);
    void selfTestMetrics();
    void selfTestClickAt(float lx, float ly);
#endif
    // The website's three screen layouts: radar only, radar + page (split),
    // page only. `split` is kept as the second case so every existing draw
    // path keeps working; pageOnly is the third.
    bool pageOnly = false;
    int theme = (int)palette::Theme::Transparent; // Settings -> Appearance
    // Settings -> Sizes / Waypoints / Graphics / Radar Aids. The values are
    // the website's own; the scope reads them every frame.
    int labelSize = 12;
    int groundLabelSize = 12;
    int groundLabelsNm = 5;
    // 8.7.5: keep tags apart automatically (the website's labelDeconflict.js).
    // A tag the controller drags is stored below and is never moved by this.
    bool autoLabelLayout = true;
    struct UserLabelOffset { float dx = 0.0f, dy = 0.0f; };
    struct AutoLabelPlacement {
        float dy = 0.0f;
        bool right = true;
        DWORD changedAt = 0;
        bool seen = false;
        float drawDX = 0.0f, drawDY = 0.0f;
    };
    struct LabelDragState {
        bool active = false;
        std::string key;
        float startMouseX = 0.0f, startMouseY = 0.0f;
        float startDX = 0.0f, startDY = 0.0f;
        bool moved = false;
    };
    LabelDragState labelDrag;
    std::unordered_map<std::string, UserLabelOffset> userLabelOffsets;
    std::unordered_map<std::string, AutoLabelPlacement> autoLabelPlacements;
    bool fplCallsignOnRadar = true;
    bool showFixes = true;
    int fixColorMode = 0; // 0 by type, 1 classic white, 2 high contrast
    bool fixLabels = true;
    bool fixTypes = false;
    int fixFontTenths = 104;
    int fixSizePercent = 90;
    bool airspaceBounds = true;
    bool showGroundChart = true;
    // Ground layout page camera. The view is the JSON file's own fitted view;
    // wheel and drag change it exactly like the website overlay.
    std::string layoutIcao;
    float layoutViewX = 0.0f, layoutViewY = 0.0f;
    float layoutViewW = 0.0f, layoutViewH = 0.0f;
    Rect layoutRect{};
    Rect v101TaxiPadRect{};
    bool layoutDragging = false;
    // Turn 22: web ground-view camera parity. LAYOUT hides only the layout
    // overlay (taxiway lines, labels, markers); FLIP mirrors the chart left
    // to right; TILT foreshortens the chart vertically (0..60 degrees, step
    // 15), like public/ground-view.html #cam-flip / #cam-tilt.
    bool groundLayoutOn = true;
    bool groundFlip = false;
    int groundTilt = 0;
    int groundRot = 0; // camera ROT stop: 0 / 90 / 180 / 270, like the web cam-rot-cw/ccw
    // Turn 23: one camera transform for web and desktop. These two functions
    // mirror public/assets/ground-camera-math.js exactly (fit stage, flip,
    // rotateX with perspective 1300 px, rotateZ). The native ground chart
    // (pages.cpp), the drag inverse (app.cpp) and the QA probe log all call
    // them, and tools/verify-camera-math-parity.mjs compares the C++ log with
    // the JavaScript module at tilt 0 / 15 / 30 and rot 0 / 90.
    // zoom: view-box zoom factor (1 = published view); dpi: physical pixel
    // ratio (1 = 96 DPI, 1.25 = 120 DPI, 1.5 = 144 DPI). Both default to 1.
    static float groundCameraFit(float stageW, float stageH, float rotDeg, int tilt,
                                 float zoom = 1.0f, float dpi = 1.0f) {
        const int rot = (((int)std::lround(rotDeg / 90.0f) * 90 % 360) + 360) % 360;
        const int t = std::clamp(tilt, 0, 60);
        const float w = stageW > 0.0f ? stageW : 1.0f;
        const float h = stageH > 0.0f ? stageH : 1.0f;
        const float z = zoom > 0.0f ? zoom : 1.0f;
        const float d = dpi > 0.0f ? dpi : 1.0f;
        float s = 1.0f;
        if ((rot % 180) != 0) s = std::min(w / h, h / w) * 0.96f;
        if (t > 0) s *= std::max(0.62f, 1.0f - (float)t / 180.0f);
        return s * z * d;
    }
    static float groundTotalScale(float fit, float zoom, float dpi) {
        return fit * (zoom > 0.0f ? zoom : 1.0f) * (dpi > 0.0f ? dpi : 1.0f);
    }
    static void groundProjectPoint(float localX, float localY, float stageW, float stageH,
                                   float rotDeg, int tilt, bool flip, float fit,
                                   float& outX, float& outY, float zoom = 1.0f, float dpi = 1.0f) {
        const float t = (float)std::clamp(tilt, 0, 60);
        const float tiltRad = t * 3.14159265f / 180.0f;
        const float rotRad = rotDeg * 3.14159265f / 180.0f;
        // Same order as the CSS chain: flip -> rotateX -> rotateZ ->
        // scale(fit) -> stage perspective (z from the unscaled rotateX depth).
        const float dx = (localX - stageW * 0.5f) * (flip ? -1.0f : 1.0f);
        const float dy = localY - stageH * 0.5f;
        const float y1 = dy * std::cos(tiltRad);
        const float z1 = dy * std::sin(tiltRad);
        const float xr = dx * std::cos(rotRad) - y1 * std::sin(rotRad);
        const float yr = dx * std::sin(rotRad) + y1 * std::cos(rotRad);
        const float persp = t > 0.0f ? 1300.0f / (1300.0f - z1) : 1.0f;
        const float s = groundTotalScale(fit, zoom, dpi) * persp;
        outX = stageW * 0.5f + xr * s;
        outY = stageH * 0.5f + yr * s;
    }
    // Inverse of the camera for a screen-pixel delta at the stage centre
    // (mirror of ATAGroundCameraMath.unprojectDelta; used by the drag pan).
    static void groundUnprojectDelta(float stageDx, float stageDy, float rotDeg, int tilt, bool flip, float fit,
                                     float& outX, float& outY, float zoom = 1.0f, float dpi = 1.0f) {
        const float t = (float)std::clamp(tilt, 0, 60);
        const float rad = -rotDeg * 3.14159265f / 180.0f;
        const float f = std::max(0.05f, groundTotalScale(fit, zoom, dpi));
        float ux = (stageDx * std::cos(rad) - stageDy * std::sin(rad)) / f;
        float uy = (stageDx * std::sin(rad) + stageDy * std::cos(rad)) / f;
        if (flip) ux = -ux;
        outX = ux;
        outY = uy / std::max(0.2f, std::cos(t * 3.14159265f / 180.0f));
    }
    // QA probe log filled by the native ground draw: canvas size, camera and
    // four projected chart points (local x/y, screen x/y).
    float layoutCamW = 0.0f, layoutCamH = 0.0f, layoutCamFit = 1.0f, layoutCamRot = 0.0f;
    int layoutCamTilt = 0;
    bool layoutCamFlip = false;
    int layoutProbeCount = 0;
    float layoutProbe[4][4] = {};
    // Turn 23: hover popover state of the IRFD C/T/G/ATIS badge (web
    // .map-posture-pop): hover rect, visibility and measured box.
    Rect postureBadgeHoverRect{};
    bool posturePopoverVisible = false;
    float posturePopoverW = 0.0f, posturePopoverH = 0.0f;
    // Turn 22 (B4): data blocks that overlap the C/T/G/ATIS posture badge in
    // the last paint. The badge is a fixed obstacle in the label solver.
    int labelBadgeOverlaps = 0;
    float layoutDragX = 0.0f, layoutDragY = 0.0f;
    bool minimalToolbar = true;
    // Turn 25: TOOLS dropdown under the single command bar (tabs + scope row).
    bool toolsOpen = false;
    bool speedVectors = true;
    int vectorMinutes = 1;
    bool windArrow = true;
    int trailMode = 2; // 0 off, 1 last 60 s, 2 full flight
    // Trail scope. True (default) is the requested selected + every on-screen
    // aircraft rule; false narrows it to the selected aircraft only. The saved
    // registry key stays TrailSelected for existing installs.
    bool trailSelectedOnly = true;
    // Radar Tools ghost track: an independent 30 s faint overlay. It does not
    // change trailMode or the controller's existing trail selection.
    bool ghostTracks = false;
    bool predictedTrack = false; // Settings -> Radar Aids (Ctrl+P)
    bool approachLines = true;
    bool ilsCones = true;
    bool followAtis = true;
    // Traffic alert tones only. The spoken readback is voiceAtis plus the
    // per-event notifyX rows; never gate a speak() call on this flag.
    bool voiceAlerts = true;
    bool voiceAtis = true;
    bool scopeToasts = true;
    bool atisChime = true;
    bool airspaceChime = true;
    bool routePreview = true;
    bool routeSelectedOnly = true;
    // Settings -> Notifications. Each event has its own switch AND its own
    // volume, exactly like the website's notification list; the master switch
    // stays Voice Alerts above.
    bool notifyAtis = true;
    bool notifyClaim = true;
    bool notifyQueue = true;
    bool notifyOnline = true;
    bool notifyAirspace = true;
    bool notifyTraffic = true;
    bool notifyFpl = true;
    bool notifySurface = true;
    int volumeAtis = 95;
    int volumeClaim = 95;
    int volumeQueue = 95;
    int volumeOnline = 95;
    int volumeAirspace = 50;
    int volumeTraffic = 100;
    int volumeFpl = 90;
    int volumeSurface = 90;
    int masterVolume = 90;
    // Centre Mode (website header CENTRE): airspace picker, radius and the
    // auto-route switch. The scope already draws the derived sector; these are
    // the controls the header exposes for it.
    bool centreMode = false;
    bool centreAutoRoute = true;
    int centreRadius = 40;
    // Chat drawer state.
    std::string chatDraft;
    std::string chatError;
    bool chatLocal = false;
    bool chatOpen = false;
    bool chatMuted = false;
    bool chatSending = false;
    long long chatSendBase = 0;
    long long chatErrorBase = 0;
    DWORD chatSendAt = 0;
    long long chatSeenGlobal = 0;
    long long chatSeenLocal = 0;
    long long chatLastDrawnGlobal = 0;
    long long chatLastDrawnLocal = 0;
    bool chatPrimedGlobal = false;
    bool chatPrimedLocal = false;
    int chatUnreadGlobal = 0;
    int chatUnreadLocal = 0;
    std::string lastChatError;
    float scrollChat = 0;
    float chatContentH = 0;
    Rect chatPanelRect{};
    Rect chatToggleRect{};
    Rect chatListRect{};
    // A6: chat scrollbar shares pageScrollbar geometry and dragging.
    Rect chatScrollTrack{};
    float chatViewH = 0.0f;
    bool draggingChatScroll = false;
    DWORD chatPollAt = 0;
    int airspaceCapNm = 40;
    int alertScope = 0; // 0 station, 1 all, 2 off
    bool split = false;
    // ATC24Browser (page 15). The pane rect is recomputed on every draw and
    // handed to WebView2 in physical pixels; focusField 40 owns the address
    // bar, exactly like the other native text fields.
    Rect browserViewRect;
    // 10.0.0: split divider drag range matches the web split (30-70 %).
    std::wstring browserAddress;
    bool browserAddressEditing = false;
    bool airportMenu = false;
    bool showAllAirports = false;
    bool showGroundAircraft = true;
    bool utcClock = false;
    float splitRatio = 0.34f;
    // 9.1.3: the ground split pushes the live snapshot into WebView2 at most
    // once per data change (and no faster than 900 ms), so the page stays live
    // without a second feed request.
    DWORD groundTrafficPushAt = 0;
    long long groundTrafficDataAt = -1;
    bool groundTrafficPageActive = false;
    std::string groundTaxiKey;
    // 10.0.0: when a ground-page load fails, the native fallback retries the
    // WebView2 navigation after this cooldown instead of staying on D2D forever.
    DWORD groundRetryAt = 0;
    bool draggingSplit = false;
    bool draggingWindow = false;
    bool draggingRadar = false;
    bool maximized = false;
    WINDOWPLACEMENT savedPlacement{};
    // 10.0.0 item 3: true borderless fullscreen (F11 / title-bar button) on the
    // current monitor. Kept separate from the work-area maximize state so
    // leaving fullscreen restores the exact previous placement.
    bool fullscreen = false;
    WINDOWPLACEMENT fullscreenPlacement{};
    // Item 1: coalesce repaints. invalidate() queues at most one paint; the
    // WM_PAINT handler clears the flag before draw() so an invalidate issued
    // during a frame still schedules the next one.
    bool paintPending = false;
    // Item 1: idle tick signature (clock second, data revision, overlay and
    // animation state). tick() only repaints when it changes, so an idle
    // window stops drawing instead of repainting 8 times a second.
    unsigned long long tickSignature = 0;
    // Item 1: action resolved at mouse-down. WM_LBUTTONUP uses the release
    // point first and falls back to this, so a click still fires when the
    // hit list was rebuilt between press and release.
    std::string pressedAction;

    std::string airport = "IRFD";
    // Per-aircraft scratchpad, kept like the website's local scratchpad: it is
    // a controller note, never sent to the feed.
    std::unordered_map<std::string, std::string> scratchpads;
    float range = 20.0f;
    float targetRange = 20.0f;
    float panX = 0.0f;
    float panY = 0.0f;
    // Smooth zoom keeps the world point under the cursor pinned while the
    // range eases to the wheel target, like the animated browser viewBox.
    float zoomAnchorX = 0.0f, zoomAnchorY = 0.0f;
    double zoomWorldX = 0.0, zoomWorldY = 0.0;
    bool zoomAnchorValid = false;
    // Drag inertia, in screen pixels per 16 ms frame.
    float panVelX = 0.0f, panVelY = 0.0f;
    DWORD panLastAt = 0;
    float wheelAccum = 0.0f;
    std::string selected;
    // Synthetic panel target for a filed-only board strip that has no live
    // Aircraft in the feed (the website can still edit those strips).
    std::optional<Aircraft> boardSelection;
    // Aircraft the controller pinned with the website's middle click. A star
    // is printed in the first label line and the symbol keeps a warning rim.
    std::unordered_set<std::string> pinned;
    std::shared_ptr<MediaCache> media = std::make_shared<MediaCache>();
    // Drafts for the shared FL / squawk fields. The server record is the
    // source unless the controller is typing in that field.
    struct PanelOpsDraft {
        std::string level;
        std::string squawk;
        std::string rwy;
        std::string sid;
        std::string stand;
        std::string rmk;
        bool cleared = false;
    };
    std::unordered_map<std::string, PanelOpsDraft> panelOpsDrafts;
    // Turn 27: per-aircraft Flight Plan window (web src/flightPlanWindow.js).
    // One edited plan per aircraft, keyed by atc::boardKey(callsign).
    struct FpEdit {
        bool present = false;
        bool saved = false;
        bool autoSquawk = false;
        std::string type = "IFR";
        std::string callsign;
        std::string route;
        std::string climb;
        std::string level;
        std::string dep;
        std::string arr;
        std::string squawk;
        std::string rejected;
        std::string note;
        // Turn 29: last board record values merged into the window (board ->
        // window live merge, App::fpSyncBoard).
        bool boardSynced = false;
        bool boardSeen = false;
        std::string boardDep;
        std::string boardArr;
        std::string boardSquawk;
        std::string boardFl;
        // Turn 31: same baseline for the full FPL field set + PUBLISHED meta.
        std::string boardCallsign;
        std::string boardRoute;
        std::string boardClimb;
        std::string boardType;
        std::string boardPublished;
        std::string boardPublishedBy;
        std::string boardPublishedAt;
        long long boardFplRev = 0;
        bool published = false;
        std::string publishedBy;
        std::string publishedAt;
        long long fplRev = 0;
        // Signature of the plan last sent to the shared board; a second SAVE
        // with nothing changed is a no-op (idempotent double save).
        std::string lastPostedSig;
        unsigned long long lastFailSeq = 0;
    };
    std::unordered_map<std::string, FpEdit> fpEdits;
    // Item 13: optimistic board overlay written by fpSave (UI thread only), so
    // an FPL save reaches the panel and datablock before the next board poll.
    struct LocalBoardEdit { FlightOpsRecord rec; DWORD at = 0; };
    std::unordered_map<std::string, LocalBoardEdit> localBoardEdits;
    unsigned long long boardOverlayRev = 0;
    std::string fpOpen;
    Rect fpRect;
    bool fpPlaced = false;
    bool fpDragging = false;
    float fpDragDx = 0.0f;
    float fpDragDy = 0.0f;
    int fpListOpen = 0;
    FpEdit& fpEnsure(const std::string& key);
    void fpOpenFor(const std::string& id);
    void fpSave();
    void fpClampRect();
    void fpSyncBoard(const Snapshot& snap);
    bool fpBoardRecord(const Snapshot& snap, const std::string& key, FlightOpsRecord& out) const;
    // Turn 29: Flight Plan hit ownership. Every window hit is collected here
    // and appended after all other hits at the end of App::draw(), so a bar
    // hit can never win an overlap with the window.
    void fpHit(Rect rect, const std::string& id);
    void fpDrawHeader(const Rect& r, FpEdit& e);
    void fpDrawFields(const Rect& r, FpEdit& e, Rect& depInput, Rect& arrInput);
    void fpDrawListMenu(const Rect& r, FpEdit& e, const Rect& anchor);
    void drawFlightPlanWindow();
    std::string fpStateJson();
#ifdef ATC24_QA_BUILD
    // Hidden self-test only: emulates a remote board update for one flight.
    std::unordered_map<std::string, FlightOpsRecord> qaBoardEdits;
#endif
    bool sentenceHelperEnabled = false;
    // Settings is the website's docked overlay, not a workspace page. The
    // panel keeps its own scroll and an open select menu, exactly as the web
    // <select> does; both are UI state and are not persisted.
    bool settingsOpen = false;
    bool settingsAdvanced = false;
    std::string settingsMenu;
    std::string draggingSlider;
    std::unordered_map<std::string, Rect> settingsSelectRects;
    Rect settingsPanelRect{};
    Rect settingsGearRect{};
    bool settingsGearPressed = false;
    Rect settingsScrollTrack{};
    bool draggingSettingsScroll = false;
    Rect settingsBodyRect{};
    float settingsContentH = 0.0f;
    // Website #notepad-overlay: a free-text scratchpad docked above the
    // bottom-left half of the scope. It is local-only, never sent to the feed.
    // Published ATIS full-text viewer, opened from a report card's VIEW
    // button. Empty means closed; the card preview stays on the ATIS page.
    std::string atisReportAirport;
    bool notepadOpen = false;
    std::string notepadText;
    float notepadScroll = 0.0f;
    bool notepadFollow = true;
    Rect notepadRect{};
    float notepadContentH = 0.0f;
    // A6: notepad scrollbar shares pageScrollbar geometry and dragging.
    Rect notepadScrollTrack{};
    float notepadViewH = 0.0f;
    bool draggingNotepadScroll = false;
    // Web Operations: Centre Mode, the debug readout and the flight-plan tag
    // switch. Debug draws live route/field values in the Centre page.
    bool centreDebug = false;
    // Web Alerts & Audio -> My Position. Empty means Auto (online ATC list),
    // otherwise TWR / APP / CTR / GND / DEL. Airspace in/out alerts only run
    // for the surface positions the website supports.
    std::string scopePosition;
    // Web Graphics -> Advanced: five independent surfaces. 0 Full dark,
    // 1 Transparent, 2 Cyan black, 3 Gold, 4 Gold transparent.
    int themeSurfaces[5] = {1, 1, 1, 1, 1};
    float scrollAircraftPanel = 0.0f;
    Rect aircraftPanelRect;
    float aircraftPanelContentH = 0.0f;
    std::string aircraftPanelKey;
    bool aircraftPanelFloating = false;
    bool aircraftPanelCollapsed = false;
    bool aircraftPanelDragging = false;
    bool aircraftPanelGripDown = false;
    float aircraftPanelX = 0.0f;
    float aircraftPanelY = 0.0f;
    float aircraftPanelDragDx = 0.0f;
    float aircraftPanelDragDy = 0.0f;
    float aircraftPanelDownX = 0.0f;
    float aircraftPanelDownY = 0.0f;
    Rect radarOverlayRect{};
    // Website vector-to-point (HDG) tool: with an aircraft selected, HDG arms
    // the scope and the next empty click stores a world aim point. The native
    // side previously had no such tool, so there was nothing to read.
    bool hdgTool = false;
    bool hdgAim = false;
    float hdgAimX = 0.0f;
    float hdgAimY = 0.0f;
    std::string hoverCallsign;
    std::string search;
    bool searchFocus = false;
    int focusField = 0; // 0 none, 1 radar search, 2 atis search, 3 planner callsign, ...
    std::string atisSearch;
    // ATIS Generator (the website's #atis-overlay). QNH, the ticked runways
    // and the charts choice are UI state; the generated text is the exact
    // report and /updateatis command the Copy button puts on the clipboard.
    // Nothing is published by the desktop client itself.
    std::string atisQnh = "1013";
    std::vector<std::string> atisDepRunways;
    std::vector<std::string> atisArrRunways;
    bool atisChartsOfficial = false;
    std::string atisGenerated;
    std::string atisCommand;
    std::string atisGeneratedAirport;
    std::string planCallsign;
    std::string planIngameCallsign;
    std::string planRobloxName;
    std::string planAircraft;
    std::string planFlightRules = "IFR";
    std::string planDep = "IRFD";
    std::string planArr = "IPPH";
    std::string planDepRunway = "25L";
    std::string planArrRunway = "15";
    std::string planLevel = "180";
    std::string planFixQuery;
    std::vector<std::string> planFixes;
    bool planAirportIdent = false;
    float scrollPlanner = 0;

    float scrollAtis = 0;
    float scrollTraffic = 0;
    // Page 12 (Live traffic) and page 24 (Airport overview) scrollbars: track
    // rectangle, content/view heights and the drag flag. Same interactive
    // pattern as the settings overlay scrollbar.
    Rect trafficScrollTrack{};
    float trafficContentH = 0.0f;
    float trafficViewH = 0.0f;
    bool draggingTrafficScroll = false;
    float scrollAirport = 0;
    Rect airportScrollTrack{};
    float airportContentH = 0.0f;
    float airportViewH = 0.0f;
    bool draggingAirportScroll = false;
    float scrollOps = 0;
    Rect opsScrollTrack{};
    float opsContentH = 0.0f;
    float opsViewH = 0.0f;
    bool draggingOpsScroll = false;
    float scrollBoard = 0;
    float scrollBoardX = 0;
    float scrollStatus = 0;
    float scrollReplay = 0;
    float scrollGuide = 0;
    // Step-by-step desktop tutorials. tutorialProgress is a bitmask of the six
    // lessons; a finished lesson sets its bit and saves the mask in the registry.
    int tutorialLesson = 0;
    int tutorialStep = 0;
    int tutorialProgress = 0;
    // User-experience surfaces: first-run cards, command search, keyboard
    // help, safe traffic symbols and compact tables. They are local UI state;
    // every choice is saved with the rest of the preferences.
    bool introDismissed = false;
    bool resumeDismissed = false;
    int resumePage = 0;
    bool whatsNewPending = false;
    bool uxCardShown = false;
    bool themeOfferPending = false;
    bool searchOpen = false;
    std::string searchQuery;
    int searchIndex = 0;
    std::vector<std::string> searchLabels;
    std::vector<std::string> searchActions;
    bool shortcutsOpen = false;
    bool colorSafeTraffic = false;
    bool compactRows = false;
    bool soundMuted = false;
    bool introSuppressed = false;
    float scrollUpdates = 0;
    float scrollSettings = 0;
    float scrollSettingsTarget = 0;
    float scrollAircraftTarget = 0;

    std::string boardType = "dep";
    std::string replaySelected;
    long long replaySelFrom = 0;
    long long replaySelTo = 0;
    DWORD replayListAt = 0;
    // v10.0.0 replay parity: global window selector and controller edit form.
    bool replayGlobalMode = false;
    std::string replayDate;
    std::string replayHour;
    std::string replayMinute = "00";
    std::string replayWindowSel = "60";
    std::string replayEditCallsign;
    std::string replayEditAlt;
    std::string replayEditSeeded;
    // Native parity surfaces: OPS, Centre routes, planner session, sound log,
    // Pilot board, Follow Flight, Sky Art, replay window and chart viewer.
    ExtraState extras;
    ParityState parity;
    v101::V101State v101;
    // --team opens a second window on the same PC. It skips the single-instance
    // mutex and joins the shared TEAM-<station> room file.
    bool teamWindow = false;
    // RADAR TOOLS page state. The watchlist is a plain text file in app data,
    // one entry per line, so it survives updates without a database.
    std::vector<std::string> watchlist;
    std::unordered_set<std::string> watchSeen;
    bool watchSeeded = false;
    DWORD radarToolsRequestAt = 0;
    long long lastRadarToolsAt = -1;
    std::string radarToolsAlertAirport;
    std::string lastRecommendedRunway;
    std::string runwayChangeBanner;
    DWORD runwayChangeUntil = 0;
    bool radarToolsAlertSeeded = false;
    float scrollRadarTools = 0.0f;
    bool replayOnScope = false;
    float replayProgress = 0.0f;
    bool replayPlaying = false;
    int replaySpeed = 32; // D14: 1, 8, 32, 120 - same as the web player
    DWORD replayLastTick = 0;

    float mouseX = -1, mouseY = -1;
    bool mouseDown = false;
    float downX = 0, downY = 0;
    float lastClickX = 0, lastClickY = 0;
    DWORD lastClickTick = 0;
    std::vector<Hit> hits;
    std::vector<Hit> pinHits;
    Rect radarRect;
    // The scope area inside radarRect: with the aircraft panel docked the
    // projection uses this narrower rect. Every screen<->world transform
    // (HDG aim, zoom anchor, route drawing) reads it so a click lands under
    // the pointer.
    Rect radarScopeRect;
    Rect splitterRect;
    Rect contentRect;
    bool showLoginOverlay = false;
    // Written by the UI thread (button) and the worker (failed start/timeout),
    // so keep the flag atomic. It is only a paint hint; loginState is the
    // authoritative state shown on the sign-in card.
    std::atomic<bool> loginBusy{false};
    // Settings -> Updates. Off by default: an update is downloaded only when
    // the user asks for it. When on, new builds download silently but are
    // still installed only after the user presses Update.
    std::atomic<bool> backgroundUpdates{false};
    std::string lastBoardRequest;
    // The website refreshes the filed DEP/ARR lists every ten seconds; the
    // native board used to fetch only when the airport or type changed.
    DWORD boardRequestedAt = 0;
    std::string approachRunway;
    std::vector<std::string> approachRunways; // every runway drawn: auto (ATIS) + manual
    // Follow ATIS owns the automatic half and a manual APP SEL tick owns the
    // rest, exactly like the website's runwayAidsAuto / runwayAidsManual sets.
    // The old single latch froze the whole selection after one click, so a new
    // ATIS stopped moving the ILS cones.
    std::vector<std::string> approachRunwaysAuto;
    std::vector<std::string> approachRunwaysManual;
    bool approachRunwayManual = false;
    std::unordered_map<std::string, AircraftGlide> aircraftGlides;
    // v10.0.0: stable automatic squawk per aircraft key, released on removal.
    std::unordered_map<std::string, std::string> autoSquawks;
    std::shared_ptr<Snapshot> renderSnapshot;
    long long glideDataAt = -1;
    long long glideDataSeq = -1;
    // 9.1.3: snapshot() is called from several panels during one paint. Cache
    // the evaluated frame for the current tick and raw snapshot pointer so a
    // split-ground frame copies the fleet once instead of five times.
    const Snapshot* snapshotRaw = nullptr;
    DWORD snapshotTick = 0;
    unsigned long long snapshotOverlayRev = 0;
    // 9.1.3: split-ground repaint budget (30 Hz animation, 2 Hz idle tick).
    DWORD splitFrameAt = 0;
    DWORD splitIdlePaintAt = 0;
    DWORD lastFrameAt = 0;
    DWORD animationUntil = 0;
    DWORD aircraftPanelOpenedAt = 0;
    DWORD settingsOpenedAt = 0;
    std::string aircraftPanelShown;
    // Website trail-fading: a track whose flight ended stays on the scope for
    // one minute, fading linearly, instead of vanishing between two polls.
    struct FadingTrail { std::vector<std::array<double, 4>> points; DWORD until = 0; };
    std::unordered_map<std::string, FadingTrail> fadingTrails;
    std::unordered_map<std::string, std::vector<std::array<double, 4>>> lastTrails;
    long long trailDataAt = -1;
    std::string trailAirport;
    // The scope publishes the selected + on-screen callsigns here. The worker
    // reads a copy and requests history only for those keys, never the whole
    // fleet. trailWantedVersion changes when the set or the selected aircraft
    // changes, so a pan or a new selection refreshes the history.
    std::mutex trailWantedMutex;
    std::unordered_set<std::string> trailWanted;
    std::string trailWantedSelected;
    long long trailWantedVersion = 0;
    size_t trailWantedSignature = 0;
    // Set by the ATIS approach cue: a visual/VFR report hides the centreline
    // and cone while Follow ATIS is on, an instrument report shows them.
    bool atisApproachAllowed = true;
    bool replayListRequested = false;
    std::string toast;
    DWORD toastUntil = 0;
    struct ToastCard {
        std::string text;
        std::string title;
        int tone = 0; // 0 notice, 1 success, 2 warning, 3 danger
        DWORD until = 0;
    };
    std::deque<ToastCard> toasts;
    TrafficEngine trafficEngine;
    // Native runway queue for the OPS SEQUENCE and TRAFFIC tabs. Its result
    // is refreshed with the live snapshot, never in a background thread, so
    // the table and the cards always describe the same frame.
    runwayqueue::Queue opsRunwayQueue;
    runwayqueue::Result opsRunwayResult;
    std::vector<TrafficCard> trafficCards;
    std::vector<TrafficMarker> trafficMarkers;
    std::unordered_set<std::string> trafficDismissed;
    std::unordered_map<std::string, DWORD> trafficSpokenAt;
    Rect toastBlock_;

    // Data-block trend (the website's ↥ / ↧ fpm readout) and alert memory.
    struct AltSample { int alt = 0; DWORD at = 0; int fpm = 0; };
    std::unordered_map<std::string, AltSample> altTrack;
    struct RouteCursor { std::string route; int cursor = 0; };
    std::unordered_map<std::string, RouteCursor> routeCursors;
    std::unordered_map<std::string, std::vector<int>> routeFixCache;
    std::unordered_map<std::string, std::string> atisSeen;
    // letter + full report text, so an edited ATIS is applied even when the
    // information letter did not move (the website does the same on every poll).
    std::unordered_map<std::string, std::string> atisAppliedSignature;
    std::unordered_map<std::string, bool> airspaceInside;
    std::vector<std::pair<float, float>> airspaceOutline;
    std::string airspaceOutlineKey;
    bool airspaceChartDerived = false;
    int airspaceOutlineVersion = 0;
    // Website SCOPE_MARK_MS: a 5 s IN / OUT / EM ring around the aircraft
    // that just crossed the selected sector. The key follows the live
    // symbol, so the ring moves with it.
    struct ScopeMark { std::string key; int kind = 0; DWORD until = 0; };
    std::vector<ScopeMark> scopeMarks;
    std::string scopeMarkAirport;
    // Flight-plan-filed alerts: a new filed plan is a new strip, not a
    // position change. Seeded on the first frame so opening the app does not
    // read every plan already on the feed.
    std::unordered_set<std::string> fplSeen;
    bool fplSeeded = false;

    // Item 2: native port of the web handoff panel. One row per field, kind
    // and aircraft; every tick rebuilds the target frequency and drops an
    // aircraft that ended its flight and is parked on the ground (or left the
    // feed), exactly like src/handoffPanel.js on the website.
    struct HandoffRow {
        std::string key;
        std::string station;
        std::string kind;      // tower / ground / centre / approach
        std::string callsign;
        std::string aircraftKey;
        std::string runway;
        DWORD at = 0;
    };
    std::vector<HandoffRow> handoffRows;
    std::string handoffPanelStation;

    // Website src/handoffAlerts.js: holding-point, runway-vacated and
    // departure-through-1500 surface handoffs, derived from the same feed.
    struct SurfaceWatch {
        bool onRunway = false;
        bool wasRolling = false;
        bool seenOnGround = false;
        bool stopped = false;
        bool vacated = false;
        bool departed = false;
    };
    std::unordered_map<std::string, SurfaceWatch> surfaceWatches;
    std::string surfaceAirport;
    bool surfaceSeeded = false;

    // Website src/approachAlerts.js: cone / established / Tower handoff /
    // touchdown / go-around. One runway per aircraft at a time, like the site.
    struct ApproachWatch {
        std::string runway;
        int stage = 0;
        // Shared go-around tracker: steep descent (VS <= -1200 ft/min) then
        // a +500 ft climb above the lowest altitude after it.
        goaround::Tracker tracker;
        // A go-around locks the arrival stages while the aircraft stays in the
        // corridor, so a corrected go-around cannot re-announce "established".
        bool goAround = false;
    };
    std::unordered_map<std::string, ApproachWatch> approachWatches;
    // Approach-alert altitude rate, independent of the radar draw loop so an
    // off-screen aircraft still gets the same steep-descent go-around check.
    struct ApproachRateSample { int altitude = 0; DWORD at = 0; double fpm = 0; bool valid = false; };
    std::unordered_map<std::string, ApproachRateSample> approachRates;
    std::string approachWatchAirport;
    bool approachSeeded = false;
    std::unordered_map<std::string, bool> onlineSeen;
    bool onlineSeeded = false;
    std::string lastPositionLabel;
    std::string lastQueueLabel;
    std::string lastQueueAirport;
    int lastQueueRank = 0;
    DWORD lastAlertSound = 0;
    // checkLiveNotifications() runs once per successful aircraft snapshot, not
    // once per 16 ms paint: it owns the airspace transitions and every other
    // live card, and it was previously never called at all.
    long long notificationDataAt = -1;

    // Discord Rich Presence privacy. 0 = share the page/activity too,
    // 1 = only the ATC seat or queue place, 2 = share nothing and disconnect.
    int rpcPrivacy = 0;
    std::string rpcStatus = "off";
    class RpcClient* rpc = nullptr;
    std::string rpcClientId;
    DWORD rpcLastUpdate = 0;
    DWORD rpcRetryAt = 0;
    DWORD rpcUpdatedAt = 0;
    bool rpcEverLive = false;
    bool signingOut = false;
    std::string rpcLastDetails;
    std::string rpcLastState;
    Rect replayScrubRect;

    void create(HWND window);
    void shutdown();
    void startWorker();
    void startLiveFeed();
    void stopLiveFeed();
    void liveWaitFor(std::chrono::milliseconds duration);
    void applyLiveAircraft(std::vector<Aircraft> aircraft, bool appendTrail);
    void applyLiveTrails(const std::unordered_map<std::string, std::vector<std::array<double, 4>>>& trails);
    void applyLiveAtis(std::vector<AtisReport> atis);
    void applyLiveControllers(std::vector<Controller> controllers);
    void postCommand(const std::string& command);
    void invalidate();
    void toggleFullscreen();
    // One scrollbar helper for the native pages (Live traffic, Airport
    // overview): geometry, drawing and hit registration live here only.
    Rect pageScrollbar(const Rect& body, float contentH, float viewH, float scroll, const std::string& id);
    void draw();
    void drawTopBar();
    void drawNav(float y0);
    void drawScopeBar(float y0);
    void drawToolsSheet();
    void drawStatusBar();
    void drawToasts();
    void drawTrafficCards();
    void drawTooltip();
    void drawAirportMenu(Rect rect);
    void drawChatOverlay();
    void drawSettingsOverlay();
    void drawNotepadOverlay();
    void drawAtisReportOverlay();
    void drawUxCards(Rect rect);
    void drawSearchOverlay();
    void drawShortcutsOverlay();
    void buildSearchResults();
    void runSearchResult(int index);    void scanChatNotifications(const Snapshot& snap);
    void drawOnlineAtcs(Rect rect);
    void drawCentre(Rect rect);
    void drawOps(Rect rect);
    void drawV101(Rect rect);
    bool handleV101Action(const std::string& id);
    void drawV101WhatIf(Rect content, const Snapshot& snap, const std::vector<v101::TrafficRow>& rows);
    void drawV101Declutter(Rect content, const Snapshot& snap, const std::vector<v101::TrafficRow>& rows);
    void drawV101Strips(Rect content, const Snapshot& snap, const std::vector<v101::TrafficRow>& rows);
    void drawV101Profiles(Rect content, const Snapshot& snap, const std::vector<v101::TrafficRow>& rows);
    void drawV101Events(Rect content, const Snapshot& snap, const std::vector<v101::TrafficRow>& rows);
    void drawV101Taxi(Rect content, const Snapshot& snap, const std::vector<v101::TrafficRow>& rows);
    void drawV101Atis(Rect content, const Snapshot& snap, const std::vector<v101::TrafficRow>& rows);
    void drawV101Stats(Rect content, const Snapshot& snap, const std::vector<v101::TrafficRow>& rows);
    void drawV101Training(Rect content, const Snapshot& snap, const std::vector<v101::TrafficRow>& rows);
    bool handleV101WhatIf(const std::string& id);
    bool handleV101Declutter(const std::string& id);
    bool handleV101Strips(const std::string& id);
    bool handleV101Profiles(const std::string& id);
    bool handleV101Taxi(const std::string& id);
    bool handleV101Training(const std::string& id);
    void drawGroundTaxiOverlay(Rect body);
    void drawShiftDesk(Rect rect);
    void drawSectorDesk(Rect rect);
    // 9.1.0: dedicated airport layout page. Reads the same JSON file as the
    // website; the radar itself draws no ground chart.
    void drawGroundLayout(Rect rect);
    bool browserOverlayOpen() const;
    void pushGroundTraffic(const Snapshot& snap);
    void drawPilot(Rect rect);
    void drawSounds(Rect rect);
    void drawCharts(Rect rect);
    bool handleExtraAction(const std::string& id);
    void loadExtras();
    void saveCentreRoutes();
    void saveSkyArt();
    void savePlannerSession();
    void updatePlannerSession(const Snapshot& snap);
    bool scopeToWorld(float sx, float sy, double& wx, double& wy) const;
    // Projection centre (without pan) and scale for the scope rect; the one
    // transform source shared by draws, HDG aim and zoom anchoring.
    bool scopeFrame(float& baseCx, float& baseCy, float& scale, float rangeNm = -1.0f) const;
    void drawTracked(Rect rect);
    void drawAirportOverview(Rect rect);
    void drawLogin(Rect rect);
    void drawPane(Rect rect);
    void drawAtisBoardPage(const std::shared_ptr<Snapshot>& snap, Rect body);
    void drawFlightBoardPage(const std::shared_ptr<Snapshot>& snap, Rect body);
    void drawApproachesPage(const std::shared_ptr<Snapshot>& snap, Rect body);
    void drawFlightPlannerPage(const std::shared_ptr<Snapshot>& snap, Rect body);
    void drawReplayArchivePage(const std::shared_ptr<Snapshot>& snap, Rect body);
    void drawSystemStatusPage(const std::shared_ptr<Snapshot>& snap, Rect body);
    void drawTutorialsPage(const std::shared_ptr<Snapshot>& snap, Rect body);
    void drawUpdatesPage(const std::shared_ptr<Snapshot>& snap, Rect body);
    void drawAccountPage(const std::shared_ptr<Snapshot>& snap, Rect body);
    void drawAppSettingsPage(const std::shared_ptr<Snapshot>& snap, Rect body);
    void drawRadarToolsPage(const std::shared_ptr<Snapshot>& snap, Rect body);
    void drawBrowser(Rect rect);
    void syncBrowser();
    // Single place for pane wheel scrolling math shared by the scrolling pages.
    static float wheelScroll(float scroll, float contentH, float viewH, float delta);
    // Scroll value for a pointer at y on a scrollbar track returned by pageScrollbar().
    static float scrollbarValueForY(const Rect& track, float y, float contentH, float viewH);
    void browseTo(const std::wstring& input);
    void drawBanner(Rect rect);
    void drawMaintenanceLock(Rect rect);
    void drawRadar(Rect rect);
    void drawReplayOverlay(Rect rect);
    void drawAircraftPanel(Rect rect, const Aircraft& ac);
    void togglePinnedAt(float x, float y);
    // 8.7.5 data-block dragging: a tag the controller moved is kept in screen
    // pixels from its own symbol and is never moved by the automatic layout.
    void beginLabelDrag(const std::string& key, float x, float y);
    void dragLabelTo(float x, float y);
    void finishLabelDrag();
    void resetLabelLayout();
    std::vector<std::string> panelPhrases(const Aircraft& ac);
    void copyPanelPhrase(int index);
    void savePanelOps();
    void regenerateAtis();
    void usePublishedAtis();
    void handleAction(const std::string& id);
    void handleChar(wchar_t character);
    void handleKey(WPARAM key);
    // 9.1.3: route wheel/zoom/pan keys to the native scope while the split
    // ground page (WebView2) holds focus or sits under the pointer.
    bool routeSplitGroundInput(MSG& message);
    void groundZoomAt(float factor, float x, float y);
    void groundZoomBy(float factor);
    void wheel(float delta, float x, float y);
    void zoomTo(float value, float anchorX = -1.0f, float anchorY = -1.0f);
    void tick();
    void frame();
    void publish(const Snapshot& snapshot);
    std::shared_ptr<Snapshot> snapshot();
    void toastMessage(const std::string& message);
    // A queue move or ATC claim flashes the taskbar whenever ATC24 is in the
    // background or minimised, because the in-app card is not on screen then.
    bool windowInForeground() const;
    void notifyDesktop(const std::string& title, const std::string& body, bool warning = false);
    std::string selectedAirportName() const;
    // src/positionClaim.js airspaceFieldFor(): the field whose airspace a CTR
    // code covers (IOCC -> ITKO and the pinned IBCC/IPCC/IGCC cases).
    std::string fieldForController(const std::string& code) const;
    // Mirrors the website's disabled state for .board-auto-squawk: the same
    // Ground/Tower/CTR coverage rule the action itself enforces. It takes the
    // already-copied frame snapshot so drawing does not clone the whole feed a
    // second time.
    bool autoSquawkAllowed(const Snapshot& snap);
    void openUpdater(const std::string& version = {});
    void signIn();
    void signOut();
    void deepLink(const std::string& url);
    void setTheme(int mode);
    int surfaceMode(int surface) const;
    void setSurfaceTheme(int surface, int mode);
    void toggleBackgroundUpdates();
    std::string rpcActivityText(const Snapshot& snap) const;
    std::string rpcDetailsText(const Snapshot& snap) const;
    std::string rpcStatusLabel() const;
    void setRpcPrivacy(int mode);
    void restartRpc();
    void stopRpc();
    void applySuggestedSettings();
    void saveUiPrefs();
    void loadUiPrefs();
    void speak(const std::string& text, int volume = -1, bool force = false, int rate = -1, int priority = 1, bool agingExempt = false);
    // A3: 250 kt below 3000 ft repeat guard, key -> GetTickCount64() of last read.
    std::unordered_map<std::string, unsigned long long> speedLimitSpoken;
    // B8: steep-dive sample (altitude, tick) and 20 s repeat guard per aircraft.
    struct DiveSample { int altitude = 0; unsigned long long tick = 0; };
    std::unordered_map<std::string, DiveSample> diveSamples;
    std::unordered_map<std::string, unsigned long long> diveSpoken;
    void pushToast(const std::string& title, const std::string& text, int tone = 0);
    void alertTone(int kind);
    void refreshAirspaceZone();
    // ATIS-published arrival runways for one field (empty when no report).
    std::vector<std::string> atisArrivalRunways(const Snapshot& snap, const std::string& field) const;
    void refreshApproachRunways();
    std::vector<TrafficField> alertScopeFields() const;
    bool aircraftInAlertScope(const Aircraft& ac) const;
    bool hasFplAlertPosition(const Snapshot& snap) const;
    void resetAlertQueue();
    void resetStationAlerts();
    void checkLiveNotifications(const Snapshot& snap);
    void checkSurfaceAlerts(const Snapshot& snap);
    void checkApproachAlerts(const Snapshot& snap);
    void pushHandoffRow(const std::string& kind, const Aircraft& ac, const std::string& field,
                        const std::string& runway);
    void refreshHandoffPanel(const Snapshot& snap);
    static std::string handoffFromRole(const std::string& kind);
    static std::string handoffToRole(const std::string& kind);
    static std::wstring handoffTargetText(const std::string& station, const std::string& kind);
    void drawHandoffPanel(Rect area);
    void checkWatchlistAlerts(const Snapshot& snap);
    void checkRadarToolsAlerts(const Snapshot& snap);
    // C11/C12/D16/D17/D18 live tracking. They read the same snapshot the scope
    // draws and never change the feed.
    bool fieldWind(const Snapshot& snap, int& direction, int& speed) const;
    std::vector<std::string> atisRunwaysFor(const Snapshot& snap, const std::string& field,
                                            bool departure) const;
    void recordParityEvent(const std::string& type, const std::string& title,
                           const std::string& detail = {});
    void observeParity(const Snapshot& snap);
    void recordPositionSession();
    void joinTeam();
    void leaveTeam();
    void refreshTeam();
    void loadWatchlist();
    void saveWatchlist();

    void button(Rect rect, const std::string& label, const std::string& id, bool primary = false,
                bool small = false, bool disabled = false);
    // Lesson navigation, completion bits and reset for the Tutorials page.
    void handleTutorialAction(const std::string& id);
    void hit(Rect rect, const std::string& id);
    void sectionTitle(Rect rect, const std::string& kicker, const std::string& title);
    void field(Rect rect, const std::string& value, const std::string& placeholder,
               const std::string& id, int fieldId, bool mono = false);
    void pill(Rect rect, const std::string& text, Color color, const std::string& id = {});
    bool hovered(Rect rect) const { return rect.contains(mouseX, mouseY); }
    std::wstring W(const std::string& value) const { return utf8ToWide(value); }
    const wchar_t* brandFamily() const { return palette::brandFont(); }
    Color toneColor(const std::string& tone) const;
};

int runApp(HINSTANCE instance, const std::string& initialDeepLink, bool teamWindow = false);

std::wstring clockUtc();
std::wstring ageLabel(long long epoch);
std::wstring shortTime(long long epoch);
std::string fmtInt(int value);

} // namespace atc
