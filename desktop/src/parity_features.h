#pragma once

#include "client.h"

#include <string>
#include <vector>

namespace atc::parity {

// ---------------------------------------------------------------------------
// C11 - wind / runway change. Same thresholds and wording as
// src/runwayChange.js. Only chart runways are candidates.
// ---------------------------------------------------------------------------
struct RunwayChangeSettings {
    int windShiftDeg = 30;
    int minWindKt = 3;
    int advantageKt = 5;
    int speedChangeKt = 8;
};

struct RunwayPick {
    bool valid = false;
    std::string runway;
    std::string source; // wind | atis | current | chart
    std::string reason;
    int windDir = 0;
    int windSpeed = 0;
};

struct RunwayChangeWatcher {
    bool seeded = false;
    std::string airport;
    std::string runway;
    std::string atisRunway;
    int windDir = 0;
    int windSpeed = 0;
    bool hasWind = false;
};

struct RunwayChangeEvent {
    bool seeded = false;
    bool changed = false;
    bool windShift = false;
    bool atisChanged = false;
    bool quiet = false;
    std::string airport;
    std::string from;
    std::string runway;
    std::string source;
    std::string reason;
    std::string atisRunway;
    std::string text;
    int windDir = 0;
    int windSpeed = 0;
};

RunwayPick pickRunwayChange(const std::string& airport,
                            const std::vector<std::string>& chartRunways,
                            int windDir, int windSpeed,
                            const std::vector<std::string>& atisDep,
                            const std::vector<std::string>& atisArr,
                            const std::string& current,
                            const RunwayChangeSettings& settings = {});
RunwayChangeEvent updateRunwayChange(RunwayChangeWatcher& watcher,
                                     const std::string& airport,
                                     const std::vector<std::string>& chartRunways,
                                     int windDir, int windSpeed,
                                     const std::vector<std::string>& atisDep,
                                     const std::vector<std::string>& atisArr,
                                     const std::string& current,
                                     const RunwayChangeSettings& settings = {});
std::string runwayChangeText(const RunwayChangeEvent& event);
std::vector<std::string> resequenceRunways(const std::vector<std::string>& queue,
                                           const std::string& runway);
// Re-order a landing queue after a runway change: closest to the new chart
// threshold first, exactly like resequenceForRunway() in src/runwayChange.js.
std::vector<Aircraft> resequenceForRunway(std::vector<Aircraft> items,
                                          const std::string& runway,
                                          const std::string& airport);

// ---------------------------------------------------------------------------
// C12 - density flow. Same stages and wording as src/densityFlow.js.
// ---------------------------------------------------------------------------
struct FlowAircraft {
    std::string id;
    std::string callsign;
    std::string phase; // arrival | departure | other
    bool ground = false;
    std::string runway;
    bool emergency = false;
    bool landed = false;
    double etaMin = 1e9;
};

struct FlowTask {
    std::string id;
    std::string callsign;
    std::string phase;
    std::string action; // land | takeoff | hold_air | hold_ground | taxi
    std::string runway;
    std::string reason;
};

struct FlowPlan {
    bool busy = false;
    bool singleRunway = true;
    std::string stage = "normal";
    std::vector<std::string> activeRunways;
    std::vector<FlowTask> sequence;
    std::vector<std::string> gndHelp;
    std::string summary;
};

FlowPlan planDensityFlow(const std::vector<FlowAircraft>& aircraft,
                         const std::vector<std::string>& runways,
                         int busyThreshold = 4,
                         bool clearancePhase = false);

// ---------------------------------------------------------------------------
// D16 - shift report. Same rows as src/shiftReport.js.
// ---------------------------------------------------------------------------
struct ShiftEvent {
    long long time = 0;
    std::string type;
    std::string title;
    std::string detail;
};

struct ShiftReport {
    std::string title = "ATC24 RADAR SHIFT REPORT";
    std::string station = "----";
    std::string controller = "----";
    long long startedAt = 0;
    long long endedAt = 0;
    long long durationSeconds = 0;
    int trafficCount = 0;
    int landings = 0;
    int departures = 0;
    std::vector<ShiftEvent> events;
    std::string generatedAt;
};

std::string formatShiftDuration(long long seconds);
std::string isoUtc(long long epoch);
ShiftReport buildShiftReport(const std::string& station, const std::string& controller,
                             long long startedAt, long long endedAt,
                             int trafficCount, int landings, int departures,
                             const std::vector<ShiftEvent>& events);
std::vector<std::string> shiftReportLines(const ShiftReport& report);
std::string buildShiftReportPdf(const ShiftReport& report);
bool saveShiftReportPng(const ShiftReport& report, const std::wstring& path, std::string& error);
std::wstring downloadsFolder();
std::wstring shiftReportPath(const ShiftReport& report, const wchar_t* extension);

// ---------------------------------------------------------------------------
// D17 - position history + rating. Same rules as src/positionHistory.js.
// ---------------------------------------------------------------------------
struct PositionRating {
    int score = 0;
    std::string grade = "D";
    int safetyEvents = 0;
    std::string summary;
};

struct PositionHistoryEntry {
    std::string id;
    std::string station;
    std::string controller;
    long long startedAt = 0;
    long long endedAt = 0;
    long long durationSeconds = 0;
    int trafficCount = 0;
    int landings = 0;
    int departures = 0;
    int events = 0;
    int score = 0;
    std::string grade;
    std::string summary;
};

PositionRating scorePositionSession(const std::string& station, long long startedAt, long long endedAt,
                                    int trafficCount, int landings, int departures,
                                    const std::vector<ShiftEvent>& events);
std::vector<PositionHistoryEntry> loadPositionHistory(const std::wstring& path);
bool appendPositionHistory(const std::wstring& path, const PositionHistoryEntry& entry);
std::string positionHistoryLine(const PositionHistoryEntry& entry);

// ---------------------------------------------------------------------------
// D18 - traffic load heat map. Same hourly buckets as src/trafficHeatmap.js.
// ---------------------------------------------------------------------------
struct TrafficLoadSample {
    long long ts = 0; // milliseconds
    int count = 0;
};

struct TrafficLoadHour {
    int hour = 0;
    std::string label;
    int samples = 0;
    double average = 0;
    int peak = 0;
    int level = 0;
};

struct TrafficLoadPlan {
    std::vector<TrafficLoadHour> hours;
    double maxAverage = 0;
    int observedHours = 0;
    int busiestHour = -1;
    int calmestHour = -1;
    std::string summary;
};

TrafficLoadPlan buildHourlyLoad(const std::vector<TrafficLoadSample>& samples);
std::string trafficLoadSummary(const TrafficLoadPlan& plan);

// ---------------------------------------------------------------------------
// E21 - team mode. Two windows on one PC share one room file.
// ---------------------------------------------------------------------------
struct TeamMember {
    std::string id;
    std::string name;
    std::string role;
    long long joinedAt = 0;
    long long lastSeen = 0;
};

std::string teamRoomCode(const std::string& station);
std::vector<TeamMember> assignTeamRoles(std::vector<TeamMember> members);
std::vector<TeamMember> loadTeamMembers(const std::wstring& path, const std::string& room, long long now);
bool saveTeamMember(const std::wstring& path, const std::string& room, const TeamMember& member);
bool removeTeamMember(const std::wstring& path, const std::string& room, const std::string& id);
std::string teamTaskText(const Aircraft& ac);

// ---------------------------------------------------------------------------
// E22 - training mode. Same scenarios, expected actions and scoring as
// src/trainingMode.js.
// ---------------------------------------------------------------------------
struct TrainingResult {
    bool ok = false;
    bool correct = false;
    bool duplicate = false;
    int points = 0;
    std::string expected;
    std::string reason;
};

struct TrainingScore {
    int scenario = 0;
    int score = 0;
    int correct = 0;
    int mistakes = 0;
    std::vector<std::string> mistakeList;
    std::vector<std::string> answered;
};

std::string trainingExpected(const std::string& callsign);
std::string trainingInstruction(const std::string& callsign);
TrainingResult submitTrainingAction(TrainingScore& score, const std::string& callsign, const std::string& action);
std::string trainingSummary(const TrainingScore& score, int total);

} // namespace atc::parity
