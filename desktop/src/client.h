#pragma once

#include "common.h"

namespace atc {

struct User {
    long long id = 0;
    std::string username;
    std::string globalName;
    std::string avatarUrl;
    std::string robloxName;
    std::string displayName() const {
        if (!globalName.empty()) return globalName;
        if (!username.empty()) return username;
        return "Controller";
    }
};

struct Position {
    std::string airport;
    std::string position;
    // The human label the auth API puts on a claim (for example
    // "Rockford Approach"). Chat's account row prints this; label() above is
    // the internal AIRPORT_POSITION key used by the feed and RPC.
    std::string labelText;
    // A waiting queue entry is separate from a held seat. The RPC status uses
    // the airport code (IBCC), not the internal chat label (IBCC_TWR).
    bool queued = false;
    std::string queueAirport;
    std::string queueLabel;
    int queueRank = 0;
    std::string label() const {
        if (airport.empty()) return {};
        return position.empty() ? airport : (airport + "_" + position);
    }
};

struct Aircraft {
    std::string key;
    std::string callsign;
    std::string filedCallsign;
    std::string type;
    // Filed registration/tail. The web watchlist matches this as well as the
    // callsign; older feeds leave it empty.
    std::string registration;
    std::string player;
    std::string dep;
    std::string arr;
    std::string route;
    std::string climb;
    std::string level;
    std::string rules;
    std::string status;
    std::string squawk;
    // Board-published flight plan state (flightboard.php "PUBLISHED").
    bool fplPublished = false;
    std::string fplPublishedBy;
    double x = 0;
    double y = 0;
    int altitude = 0;
    int speed = 0;
    int groundspeed = 0;
    int heading = 0;
    // Drawn nose direction: eased through a turn over the same 900 ms glide
    // as the position. `heading` stays the feed value the tag prints.
    int displayHeading = 0;
    std::string wind;
    bool ground = false;
    // A filed-only strip selected from the board: no live telemetry, but the
    // aircraft panel can still edit its FL/squawk/route fields like the web.
    bool boardOnly = false;
    bool emergency = false;
    bool emergencyFeed = false;
    std::vector<std::array<double, 4>> trail;
};

struct AtisReport {
    std::string airport;
    std::string letter;
    std::string content;
    std::string editor;
    std::vector<std::string> lines;
};

struct Controller {
    std::string holder;
    std::string airport;
    std::string position;
    int queue = 0;
    // First handle in the upstream queue. The website prints this as
    // "next NAME" beside "N waiting".
    std::string queueNext;
    bool claimable = false;
};

// Same shape /api-chat.php returns. `mine` is the server's own comparison
// against the signed-in user, never a name comparison on the client.
struct ChatMessage {
    long long id = 0;
    std::string scope = "global";
    std::string group;
    std::string label;
    std::string name;
    std::string body;
    long long createdAt = 0;
    bool mine = false;
};

// The complete /api-chat.php GET frame. The browser keeps the same fields in
// state.messages / state.cursors / state.canSend / state.groups / state.positions
// / state.serverNow; the desktop keeps them per scope so both tabs stay live.
struct ChatFeed {
    std::vector<ChatMessage> messages;
    bool canSend = false;
    std::vector<std::string> groups;
    std::vector<Position> positions;
    long long serverTime = 0;
};

struct TrackedEntry {
    std::string callsign;
    int viewers = 0;
};

struct TrackedSnapshot {
    int watching = 0;
    std::vector<TrackedEntry> ranking;
};

struct BoardRow {
    std::string callsign;
    std::string aircraft;
    std::string dep;
    std::string arr;
    std::string level;
    std::string route;
    std::string rules;
    std::string player;
    long long filedAt = 0;
};

// One record of /flightboard.php: the operator-entered values that the live
// feed does not carry. The panel only edits FL and squawk, but every field is
// kept so the shared status line can say who set what and when.
struct FlightOpsRecord {
    std::string fl;
    std::string squawk;
    std::string rwy;
    std::string sid;
    std::string stand;
    std::string rmk;
    std::string cleared;
    std::string dep;
    std::string arr;
    std::string type;
    // Turn 31: the flight plan's own fields live in the same shared record,
    // so one source (flightboard.php) feeds the web window, both boards, the
    // right panel and C++.
    std::string callsign;
    std::string route;
    std::string climb;
    std::string published;
    std::string publishedAt;
    std::string publishedBy;
    long long fplRev = 0;
    std::string by;
    long long updatedAt = 0;
    bool empty() const {
        return fl.empty() && squawk.empty() && rwy.empty() && sid.empty() &&
               stand.empty() && rmk.empty() && cleared.empty() && by.empty() &&
               callsign.empty() && route.empty() && climb.empty() && published.empty();
    }
};

struct Incident {
    std::string id;
    std::string title;
    std::string type;
    std::string typeLabel;
    std::string severity;
    std::string state;
    std::string stateLabel;
    std::string summary;
    std::string url;
    long long startedAt = 0;
    long long expectedAt = 0;
    bool resolved = false;
};

struct StatusSnapshot {
    bool ok = false;
    std::string key = "operational";
    std::string label = "All systems operational";
    std::string tone = "ok";
    bool maintenance = false;
    bool overloaded = false;
    int openCount = 0;
    int aircraft = 0;
    int airborne = 0;
    int controllers = 0;
    long long generatedAt = 0;
    std::vector<Incident> open;
};

// One row of /api/radar-tools: the next aircraft to land, already ordered by
// the API's ETA. The desktop does no second sort, so it cannot disagree with
// the website about who is first.
struct LandingCandidate {
    int order = 0;
    std::string callsign;
    std::string type;
    std::string runway;
    double distanceNm = 0.0;
    int etaSec = -1;
    int altitudeFt = 0;
    int speedKt = 0;
    bool onGround = false;
};

struct UnplannedAircraft {
    std::string callsign;
    std::string type;
    double distanceNm = 0.0;
    int altitudeFt = 0;
    int speedKt = 0;
    int heading = 0;
    bool onGround = false;
};

struct RadarWeather {
    bool available = false;
    std::string source;
    std::string station;
    std::string metar;
    std::string taf;
    int windDirection = 0;
    int windSpeedKt = 0;
    int windGustKt = 0;
    std::string runway;
    std::string reason;
};

struct GoAroundStatRow {
    std::string label;
    int count = 0;
};

struct GoAroundStats {
    std::string date;
    int total = 0;
    std::vector<GoAroundStatRow> byRunway;
    std::vector<GoAroundStatRow> byType;
    std::vector<GoAroundStatRow> top;
};

struct RadarReplayWindow {
    bool available = false;
    long long from = 0;
    long long to = 0;
    int frames = 0;
};

// GET /api/radar-tools?icao=... The web Radar Tools panel reads the same
// document, so the sequence, unplanned list, weather runway and statistics
// have one owner (the PHP API) and cannot drift between the clients.
struct RadarTools {
    std::string airport;
    long long generatedAt = 0;
    std::string first;
    std::string landingRunway;
    std::vector<LandingCandidate> landing;
    std::vector<UnplannedAircraft> unplanned;
    RadarWeather weather;
    GoAroundStats goArounds;
    RadarReplayWindow replay;
};

struct ReplayFlight {
    std::string callsign;
    std::string player;
    std::string dep;
    std::string arr;
    std::string aircraft;
    long long lastTs = 0;
    int samples = 0;
    long long from = 0;
    long long to = 0;
    // 10.0.0 replay parity: server-decorated fields from api-replay.php.
    std::string depRunway;
    std::string arrRunway;
    std::string editedCallsign;
    int altitudeOffset = 0;
};

struct ReplayPoint {
    double x = 0;
    double y = 0;
    int alt = 0;
    int gs = 0;
    int hdg = 0;
    bool ground = false;
    bool emergency = false;
    long long ts = 0;
};

struct ReplayEvent {
    long long ts = 0;
    std::string type;
    std::string label;
};

struct ReplayTrack {
    std::string callsign;
    std::string player;
    std::string dep;
    std::string arr;
    std::string aircraft;
    std::string route;
    std::string level;
    std::string displayCallsign;
    std::string editedCallsign;
    std::string depRunway;
    std::string arrRunway;
    int altitudeOffset = 0;
    long long rangeFrom = 0;
    long long rangeTo = 0;
    std::vector<ReplayPoint> points;
    std::vector<ReplayEvent> events;
};

// A bounded server history for the visible scope. Keys are live feed keys
// (Aircraft::key), not filed callsigns, because flight_tracks uses the live
// callsign as its archive key.
struct TrailHistory {
    std::unordered_map<std::string, std::vector<std::array<double, 4>>> trails;
};

struct UpdateFile {
    std::string path;
    std::string url;
    std::string sha256;
    uint64_t size = 0;
};

struct UpdateInfo {
    bool ok = false;
    bool available = false;
    bool mandatory = false;
    std::string version;
    std::string notes;
    std::string installerUrl;
    std::vector<UpdateFile> files;
};

struct AuthStart {
    std::string state;
    std::string authUrl;
    long long expiresAt = 0;
};

template <typename T>
struct Res {
    bool ok = false;
    // Some 403s (flightboard.php amendment gate) still carry the record with
    // the fields the server did accept; this lets the caller show that truth
    // instead of discarding a partially accepted save.
    bool hasValue = false;
    T value{};
    int status = 0;
    // Seconds the server asked the client to wait (429 retry_after), 0 when
    // the answer carried no hint.
    int retryAfter = 0;
    std::string error;
    bool unauthorized() const { return status == 401; }
};

class Client {
public:
    Client();

    std::wstring origin = DEFAULT_ORIGIN;
    std::string cookieName = "atasoft_session";
    std::string token;
    User user;
    Position position;
    bool signedIn = false;
    long long expiresAt = 0;

    std::wstring url(const std::wstring& path) const { return origin + path; }
    std::wstring authUrl() const { return url(L"/desktop-auth"); }

    bool loadSession();
    void saveSession();
    void clearSession();
    void applySession(const J& payload, const std::string& fallbackCookie = "atasoft_session");

    bool prepareLogin();
    std::wstring loginUrl() const;
    Res<AuthStart> beginLogin();
    Res<std::string> pollLogin(const std::string& state, const std::string& verifier);
    Res<User> exchangeCode(const std::string& code, const std::string& verifier);
    Res<User> restore();
    int verifySession(std::string* error = nullptr);
    void logout();

    // Parsers are shared by the polling calls, so a frame from the public API
    // and a frame from the older site endpoints produce exactly the same
    // Aircraft list.
    static std::vector<Aircraft> parseAircraft(const J& data);
    static std::vector<AtisReport> parseAtis(const J& data);
    static std::vector<Controller> parseControllers(const J& data);

    Res<std::vector<Aircraft>> fetchAircraft();
    Res<std::vector<AtisReport>> fetchAtis();
    Res<std::vector<Controller>> fetchControllers();
    // 1 Hz live aircraft read for the dedicated desktop feed worker. It uses
    // the public API first and falls back to data.php only when that API route
    // is not deployed on the host.
    Res<std::vector<Aircraft>> fetchAircraftLive();
    // Last 24 h from flight_tracks for the selected + visible aircraft only.
    // limit is the visible budget, selectedLimit the selected aircraft budget.
    Res<TrailHistory> fetchTrails(const std::vector<std::string>& callsigns,
                                  const std::string& selected,
                                  int limit = 600, int selectedLimit = 3000);
    Res<std::vector<AtisReport>> fetchAtisLive();
    Res<std::vector<Controller>> fetchControllersLive();
    Res<TrackedSnapshot> fetchTracked();
    Res<TrackedSnapshot> trackAircraft(const std::string& callsign);
    Res<ChatFeed> fetchChat(const std::string& scope, long long after);
    Res<ChatMessage> sendChat(const std::string& scope, const std::string& body);
    Res<std::string> fetchCsrf();

    // Per-session CSRF token, fetched once from /api-session.php. The chat
    // POST is the only state-changing endpoint the desktop calls.
    std::string csrf;
    Res<StatusSnapshot> fetchStatus();
    Res<std::vector<BoardRow>> fetchBoard(const std::string& airport, const std::string& type);
    Res<std::unordered_map<std::string, FlightOpsRecord>> fetchFlightBoard();
    // Writes the whole operator record, not just FL/squawk: the website's
    // board also carries runway, SID, stand, remarks and the cleared tick in
    // the same shared per-flight record.
    Res<FlightOpsRecord> updateFlightBoard(const std::string& key, const std::string& by,
                                           const FlightOpsRecord& fields, bool publishFpl = false);
    Res<std::vector<ReplayFlight>> fetchReplayRecent();
    Res<std::vector<ReplayFlight>> fetchReplayGlobal(const std::string& date, const std::string& hour,
                                                     const std::string& minute, int windowMinutes,
                                                     const std::string& tz, std::string* label = nullptr);
    Res<ReplayTrack> fetchReplay(const std::string& callsign, long long from = 0, long long to = 0);
    Res<bool> saveReplayEdit(const std::string& callsign, long long from, long long to,
                             const std::string& editedCallsign, int altitudeOffset);
    // Radar Tools (v8.8.0). GET is public like the live feed; the go-around
    // write uses the session CSRF exactly like chat and flight-plan saves.
    Res<RadarTools> fetchRadarTools(const std::string& icao);
    // /approaches.php?icao=... returns the SVG chart filenames for the field.
    Res<std::vector<std::string>> fetchApproachCharts(const std::string& icao);
    Res<bool> recordGoAround(const std::string& airport, const std::string& runway,
                             const std::string& callsign, const std::string& type);
    Res<UpdateInfo> fetchUpdate();
    bool fetchPosition();

    std::string cookieHeader() const;
    static User parseUser(const J& value);

private:
    std::string pendingVerifier;
    std::string pendingState;
    std::wstring sessionPath() const;
    void readOriginOverride();
    static std::string errorFrom(const HttpResponse& response);
};

std::string jsonEscape(const std::string& value);

} // namespace atc
