#pragma once

#include "client.h"
#include "ui.h"

#include <string>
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
    int replayMinutes = 120; // 0 means the full recording

    // Watchlist input ------------------------------------------------------
    std::string watchDraft;

    // Approach charts ------------------------------------------------------
    int chartSelected = -1;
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

// Window of a recording used by the 2-hour replay scrub. 0 minutes keeps all.
std::vector<ReplayPoint> replayWindow(const ReplayTrack& track, int minutes);

// OPS arithmetic (pure, no UI).
std::vector<Aircraft> trainingTraffic(const std::string& airport, int scenario);
std::vector<OpsConflict> opsConflicts(const std::vector<Aircraft>& aircraft);
std::vector<OpsSequenceRow> opsSequence(const std::vector<Aircraft>& aircraft,
                                        const std::string& airport);
std::string opsHandoverText(const std::vector<Aircraft>& aircraft,
                            const std::vector<AtisReport>& atis,
                            const std::vector<Controller>& controllers,
                            const std::string& airport);

} // namespace atc
