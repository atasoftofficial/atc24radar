#pragma once

#include "client.h"
#include "parity_features.h"
#include "ui.h"

#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace atc {

// ---------------------------------------------------------------------------
// Native parity for eight website features. The data lives here so the page
// renderer, the scope and the background worker agree on one copy.
// ---------------------------------------------------------------------------

struct RoutePoint {
    float x = 0.0f;
    float y = 0.0f;
};

// One controller-drawn Centre airway. Points are feed/map units, the same
// coordinates the scope and the website's Fixes table use.
struct CentreRoute {
    std::string airport;
    std::string kind = "ARR"; // ARR, DEP, OFT
    std::string name;
    int color = 0;
    bool visible = true;
    std::vector<RoutePoint> points;
    long long savedAt = 0;
};

// The web planner keeps a live session after the plan is filed. The native
// session uses the same callsign match the radar feed already provides.
struct PlannerSessionState {
    bool active = false;
    bool paused = false;
    bool ended = false;
    bool follow = true;
    long long startedAt = 0;
    long long endedAt = 0;
    std::string callsign;
    std::string matchedKey;
    int fixIndex = 0;
    float progress = 0.0f;
    double x = 0.0, y = 0.0;
    int altitude = 0, speed = 0, heading = 0;
    std::string error;
};

struct SoundLogEvent {
    int kind = 0;
    std::string label;
    DWORD at = 0;
};

struct OpsConflict {
    std::string first;
    std::string second;
    double distanceNm = 0.0;
    double cpaNm = 0.0;
    int verticalFt = 0;
    int secondsToCpa = 0;
};

struct OpsSequenceRow {
    std::string key;
    std::string callsign;
    std::string type;
    std::string airport;
    std::string runway;
    std::string kind; // ARR or DEP
    double distanceNm = 0.0;
    int etaSeconds = 0;
    int altitude = 0;
    bool ground = false;
    // Native runway queue (src/runwayQueue.js parity).
    int runwaySeq = 0;
    int runwayTotal = 0;
    bool runwayConflict = false;
    std::string conflictReason;
};

struct SkyArtPoint {
    float x = 0.0f;
    float y = 0.0f;
};

// 9.1.0 C11/C12/D16/D17/D18/E21/E22 state. One copy is shared by the OPS
// tabs, the SHIFT page and the live notification pass.
struct ParityState {
    int shiftTab = 0; // 0 REPORT, 1 HISTORY, 2 LOAD, 3 TEAM
    long long sessionStartedAt = 0;
    bool sessionRecorded = false;
    std::string lastReportPath;
    std::string lastReportError;
    std::vector<parity::ShiftEvent> events;
    std::unordered_set<std::string> seenTraffic;
    std::unordered_map<std::string, bool> prevGround;
    int landings = 0;
    int departures = 0;
    std::vector<parity::TrafficLoadSample> loadSamples;
    long long lastLoadMinute = -1;
    parity::RunwayChangeWatcher runwayWatcher;
    parity::FlowPlan flow;
    bool flowBusyLast = false;
    std::string flowStageLast;
    parity::TrainingScore training;
    bool teamJoined = false;
    std::string teamId;
    std::string teamName;
    long long teamJoinedAt = 0;
    DWORD teamSeenAt = 0;
    DWORD teamRefreshAt = 0;
    std::vector<parity::TeamMember> teamMembers;
    std::string teamError;
    std::vector<parity::PositionHistoryEntry> historyCache;
    DWORD historyAt = 0;
};

struct ExtraState {
    // OPS -----------------------------------------------------------------
    int opsTab = 0; // 0 CONFLICTS, 1 SEQUENCE, 2 HANDOVER, 3 TRAINING, 4 TRAFFIC
    // Live traffic list filters. The browser's free-text and URL query are
    // browser navigation; the native list filters the field it is showing.
    int trafficAltitude = 0; // 0 all, 1 ground, 2 low, 3 mid, 4 high, 5 ultra
    int trafficKind = 0;     // 0 all, 1 ARR, 2 DEP, 3 OVER
    int trainingScenario = 0;
    bool trainingActive = false;
    float scrollOps = 0.0f;

    // Centre Route Workshop ----------------------------------------------
    std::vector<CentreRoute> routes;
    bool routeDrawing = false;
    std::string routeKind = "ARR";
    std::string routeName;
    std::vector<RoutePoint> routeDraft;
    int routeColor = 0;
    int suggestedRoute = -1;
    std::string suggestedText;
    float scrollRoutes = 0.0f;

    // Flight Planner session ---------------------------------------------
    PlannerSessionState planner;
    float scrollPilot = 0.0f;

    // Sounds ---------------------------------------------------------------
    std::vector<SoundLogEvent> sounds;
    int soundFilter = 0;

    // Pilot / Follow / Sky Art -------------------------------------------
    int pilotTab = 0;
    std::vector<SkyArtPoint> skyPoints;
    Rect skyCanvasRect{};
    bool skyFollow = true;
    std::string skyName;

    // Replay ---------------------------------------------------------------
    int replayMinutes = 2; // D14: default last 2 minutes; 0 means the full recording

    // Watchlist input ------------------------------------------------------
    std::string watchDraft;

    // Approach charts ------------------------------------------------------
    int chartSelected = -1;
    std::string chartSearch;
    bool chartViewer = false;
    Rect chartViewerRect{};
    std::string chartLoaded; // airport/file already sent to the viewer
};

// A watch entry matches a callsign, filed callsign, registration or tail. A
// trailing * is a prefix wildcard (DAL*). Spaces and punctuation are ignored
// exactly like src/radarTools.js watchEntryPattern().
bool watchEntryMatches(const std::string& entry, const Aircraft& ac);

// The same colour rotation the website uses for custom Centre routes.
Color centreRouteColor(int index);
int centreRouteDefaultColor(const std::string& kind);

// Window of a recording used by the replay scrub. 2 minutes is the default
// (same as web replayWindow); 0 minutes keeps the full archive.
std::vector<ReplayPoint> replayWindow(const ReplayTrack& track, int minutes);
ReplayPoint replayPointAt(const std::vector<ReplayPoint>& points, float progress);

// OPS arithmetic (pure, no UI).
std::vector<Aircraft> trainingTraffic(const std::string& airport, int scenario);
std::vector<OpsConflict> opsConflicts(const std::vector<Aircraft>& aircraft);
std::vector<OpsSequenceRow> opsSequence(const std::vector<Aircraft>& aircraft,
                                        const std::string& airport);

// 9.1.0 ATC Desk. All four read the same live frame the scope draws.
struct SectorFlow {
    int arrivals = 0;
    int departures = 0;
    int inside = 0;
    int expectedIn = 0;
    int expectedOut = 0;
    int conflicts = 0;
};
SectorFlow sectorFlow(const std::vector<Aircraft>& aircraft, const std::string& airport, double radiusNm);
std::string nearestTaxiwayName(const std::string& icao, double x, double y);
std::string sectorBriefText(const std::vector<Aircraft>& aircraft, const std::string& airport,
                            double radiusNm, const std::string& selectedKey);
std::string opsHandoverText(const std::vector<Aircraft>& aircraft,
                            const std::vector<AtisReport>& atis,
                            const std::vector<Controller>& controllers,
                            const std::string& airport);

} // namespace atc
