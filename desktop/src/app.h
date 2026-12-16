#pragma once

#include "browser.h"
#include "client.h"
#include "goaround_rule.h"
#include "extras.h"
#include "runway_queue.h"
#include "traffic.h"
#include "media.h"
#include "ui.h"

#include <deque>
#include <memory>
#include <optional>
#include <set>
#include <unordered_set>

namespace atc {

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
    UpdateInfo update;
    bool updateDownloading = false;
    bool updateDownloaded = false;
    bool backgroundUpdates = false;
    long long updateCheckedAt = 0;

    long long dataAt = 0;
    long long atisAt = 0;
    long long statusAt = 0;
    // The dedicated live feed writes these. The scope draws them on top of the
    // published snapshot, so a slow board or status call can never delay
    // aircraft again. feedStream is true while the SSE connection is open.
    bool feedStream = false;
    int feedReconnects = 0;
    // Last successful /controllers.php frame. The website refuses to infer
    // "Tower is offline" from an empty/stale roster (20 s), so native duty
    // absorption and AUTO SQK have to know the same age.
    long long controllersAt = 0;
    int dataStatus = 0;
    int atisStatus = 0;
    std::string error;
    bool rpcEnabled = true;
};

struct SharedState {
    std::mutex mutex;
    std::shared_ptr<Snapshot> snap = std::make_shared<Snapshot>();
};

// The 1 Hz live half of the app. Four dedicated workers own it (aircraft,
// controllers+ATIS, SSE, visible trail history) so the main worker's chat,
// board, status and update calls can never hold the scope back. The UI thread
// merges this into the snapshot it draws; no other thread touches
// App::renderSnapshot.
struct LiveFeed {
    std::mutex mutex;
    std::vector<Aircraft> aircraft;
    std::vector<AtisReport> atis;
    std::vector<Controller> controllers;
    std::unordered_map<std::string, std::vector<std::array<double, 4>>> trails;
    std::vector<EmergencyMark> emergencyMarks;
    long long dataAt = 0;
    long long atisAt = 0;
    long long controllersAt = 0;
    int dataStatus = 0;
    int atisStatus = 0;
    bool sseConnected = false;
    long long sseAt = 0;
    int sseReconnects = 0;
};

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
    std::thread feedStreamThread;
    // Visible/selected history reader. It never sits in front of the 1 Hz
    // aircraft poll: one slow 24 h query cannot hold the scope still.
    std::thread feedTrailThread;
    // start/stop run on the worker and on the UI shutdown path. One lock keeps
    // a join from racing a new thread assignment.
    std::mutex liveThreadMutex;
    std::atomic<bool> liveRunning{false};
    std::atomic<bool> liveAuthLost{false};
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
    bool layoutDragging = false;
    float layoutDragX = 0.0f, layoutDragY = 0.0f;
    bool minimalToolbar = true;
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
    // Emergency/traffic TONES only. The spoken readback is voiceAtis plus the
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
    bool notifyEmergency = true;
    int volumeAtis = 95;
    int volumeClaim = 95;
    int volumeQueue = 95;
    int volumeOnline = 95;
    int volumeAirspace = 50;
    int volumeTraffic = 100;
    int volumeFpl = 90;
    int volumeSurface = 90;
    int volumeEmergency = 100;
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
    DWORD chatPollAt = 0;
    int airspaceCapNm = 40;
    int alertScope = 0; // 0 station, 1 all, 2 off
    bool split = false;
    // ATC24Browser (page 15). The pane rect is recomputed on every draw and
    // handed to WebView2 in physical pixels; focusField 40 owns the address
    // bar, exactly like the other native text fields.
    Rect browserViewRect;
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
    bool draggingSplit = false;
    bool draggingWindow = false;
    bool draggingRadar = false;
    bool maximized = false;
    WINDOWPLACEMENT savedPlacement{};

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
    bool sentenceHelperEnabled = false;
    // The website asks for confirmation before publishing a global 7700. The
    // native OPS SAVE is the same two-step: the first SAVE arms this, the
    // second within 15 s publishes and saves the strip.
    std::string emergencyArmKey;
    DWORD emergencyArmUntil = 0;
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
    DWORD replayListAt = 0;
    // Native parity surfaces: OPS, Centre routes, planner session, sound log,
    // Pilot board, Follow Flight, Sky Art, replay window and chart viewer.
    ExtraState extras;
    ParityState parity;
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
    std::shared_ptr<Snapshot> renderSnapshot;
    long long glideDataAt = -1;
    // 9.1.3: snapshot() is called from several panels during one paint. Cache
    // the evaluated frame for the current tick and raw snapshot pointer so a
    // split-ground frame copies the fleet once instead of five times.
    const Snapshot* snapshotRaw = nullptr;
    DWORD snapshotTick = 0;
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
    int airspaceOutlineVersion = 0;
    // Website SCOPE_MARK_MS: a 5 s IN / OUT / EM ring around the aircraft
    // that just crossed the selected sector. The key follows the live
    // symbol, so the ring moves with it.
    struct ScopeMark { std::string key; int kind = 0; DWORD until = 0; };
    std::vector<ScopeMark> scopeMarks;
    std::string scopeMarkAirport;
    std::unordered_map<std::string, bool> emergencySeen;
    bool emergencySeeded = false;
    // Flight-plan-filed alerts: a new filed plan is a new strip, not a
    // position change. Seeded on the first frame so opening the app does not
    // read every plan already on the feed.
    std::unordered_set<std::string> fplSeen;
    bool fplSeeded = false;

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
    NOTIFYICONDATAW trayIcon{};
    bool trayReady = false;
    // Explorer broadcasts TaskbarCreated after a restart; the tray icon has to
    // be added again or every balloon silently disappears for the session.
    UINT taskbarCreatedMessage = 0;
    std::string rpcLastDetails;
    std::string rpcLastState;
    Rect replayScrubRect;

    void create(HWND window);
    void shutdown();
    void startWorker();
    void startLiveFeed();
    void stopLiveFeed();
    void applyLiveAircraft(std::vector<Aircraft> aircraft, bool appendTrail);
    void applyLiveTrails(const std::unordered_map<std::string, std::vector<std::array<double, 4>>>& trails);
    void applyLiveAtis(std::vector<AtisReport> atis);
    void applyLiveControllers(std::vector<Controller> controllers);
    void applyLiveEmergencies(const std::vector<EmergencyMark>& marks);
    void postCommand(const std::string& command);
    void invalidate();
    void draw();
    void drawTopBar();
    void drawNav();
    void drawScopeBar();
    void drawStatusBar();
    void drawToasts();
    void drawEmergencyMode();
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
    void drawTracked(Rect rect);
    void drawLogin(Rect rect);
    void drawPane(Rect rect);
    void drawBrowser(Rect rect);
    void syncBrowser();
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
    void wheel(float delta, float x, float y);
    void zoomTo(float value, float anchorX = -1.0f, float anchorY = -1.0f);
    void tick();
    void frame();
    void publish(const Snapshot& snapshot);
    std::shared_ptr<Snapshot> snapshot();
    void toastMessage(const std::string& message);
    // A queue move or ATC claim is raised as a Windows notification whenever
    // ATC24 is in the background or minimised, because the in-app card is not
    // on screen then. The taskbar also flashes as a fallback.
    void initNotifications();
    void shutdownNotifications();
    void ensureTrayIcon();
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
    void speak(const std::string& text, int volume = -1, bool force = false, int rate = -1, int priority = 1);
    // A3: 250 kt below 3000 ft repeat guard, key -> GetTickCount64() of last read.
    std::unordered_map<std::string, unsigned long long> speedLimitSpoken;
    // B8: steep-dive sample (altitude, tick) and 20 s repeat guard per aircraft.
    struct DiveSample { int altitude = 0; unsigned long long tick = 0; };
    std::unordered_map<std::string, DiveSample> diveSamples;
    std::unordered_map<std::string, unsigned long long> diveSpoken;
    // B6: UI-thread snapshot of aircraft in a 7700/7600/7500 emergency.
    struct EmergencyModeItem { std::string callsign; std::string code; };
    std::vector<EmergencyModeItem> emergencyModeItems;
    bool emergencyModeDismissed = false;
    std::set<std::string> emergencyModeDismissedKeys;
    void dismissEmergencyMode();
    void pushToast(const std::string& title, const std::string& text, int tone = 0);
    void alertTone(int kind);
    void refreshAirspaceZone();
    // ATIS-published arrival runways for one field (empty when no report).
    std::vector<std::string> atisArrivalRunways(const Snapshot& snap, const std::string& field) const;
    void refreshApproachRunways();
    void checkLiveNotifications(const Snapshot& snap);
    void checkSurfaceAlerts(const Snapshot& snap);
    void checkApproachAlerts(const Snapshot& snap);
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
