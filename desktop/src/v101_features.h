#pragma once

#include "client.h"

#include <string>
#include <unordered_set>
#include <utility>
#include <vector>

namespace atc::v101 {

struct TrafficRow {
    std::string id;
    std::string callsign;
    std::string type;
    std::string dep;
    std::string arr;
    double x = 0;
    double y = 0;
    int altitude = 0;
    int speed = 0;
    int heading = 0;
    bool ground = false;
    bool emergency = false;
};

struct WhatIfConflict {
    std::string callsign;
    double nm = 0;
    int seconds = 0;
};

struct WhatIfResult {
    int heading = 0;
    bool hasMin = false;
    double minNm = 0;
    double endX = 0;
    double endY = 0;
    std::vector<WhatIfConflict> conflicts;
    std::vector<WhatIfConflict> created;
    std::vector<std::string> resolved;
};

struct DeclutterState {
    std::string level = "full";
    bool showType = true;
    bool showSpeed = true;
    bool showAltitude = true;
    bool hideTags = false;
};

struct Strip {
    std::string id;
    std::string callsign;
    std::string type;
    std::string bay;
    bool emergency = false;
    int altitude = 0;
};

struct StripBoard {
    std::vector<Strip> dep;
    std::vector<Strip> taxi;
    std::vector<Strip> arr;
};

struct Profile {
    bool valid = false;
    double range = 20;
    long long savedAt = 0;
};

struct ProfileStore {
    Profile gnd;
    Profile twr;
    Profile ctr;
};

struct TaxiPoint {
    int x = 0;
    int y = 0;
};

struct TaxiRoute {
    std::string callsign;
    std::string airport;
    std::vector<TaxiPoint> points;
};

struct AtisLine {
    std::string kind;
    std::string text;
};

struct AtisDiff {
    bool changed = false;
    int added = 0;
    int removed = 0;
    std::vector<AtisLine> lines;
};

struct PersonalStats {
    std::vector<std::pair<std::string, int>> aircraft;
    std::vector<std::pair<std::string, int>> airports;
    int minutes = 0;
    long long updatedAt = 0;
};

struct TrainingScenario {
    bool valid = false;
    std::string callsign;
    std::string title;
    std::string focus;
    long long from = 0;
    long long to = 0;
    long long durationSec = 0;
    std::vector<std::string> steps;
    std::vector<std::string> events;
    std::vector<TrafficRow> traffic;
};

constexpr double NM_UNITS = 33.0714286;

std::vector<TrafficRow> trafficFromAircraft(const std::vector<Aircraft>& list);
WhatIfResult whatIfVector(const TrafficRow& target, const std::vector<TrafficRow>& traffic, int headingDeg,
                          double horizon = 90.0, double sepNm = 3.0, int sepFt = 1000);
DeclutterState declutterState(double rangeNm, int trafficCount);
std::vector<std::string> declutterTagLines(const TrafficRow& row, bool selected, const DeclutterState& state);
StripBoard buildFlightStrips(const std::vector<TrafficRow>& rows, const std::string& station);
StripBoard moveStrip(const StripBoard& board, const std::string& id, const std::string& bay);
std::string controllerProfileSlot(const std::string& position);
void saveControllerProfile(ProfileStore& store, const std::string& slot, double range, long long now);
double loadControllerProfile(const ProfileStore& store, const std::string& slot, bool& ok);
std::vector<ReplayEvent> replayTimelineEvents(const std::vector<ReplayPoint>& points);
std::vector<ReplayEvent> replayTimelineEvents(const std::vector<ReplayPoint>& points, const std::vector<ReplayEvent>& provided);
double replayEventPercent(const ReplayEvent& event, long long firstTs, long long lastTs);
TaxiRoute createTaxiRoute(const std::string& callsign, const std::string& airport);
TaxiRoute addTaxiPoint(TaxiRoute route, int x, int y);
TaxiRoute undoTaxiPoint(TaxiRoute route);
double taxiRouteLengthNm(const TaxiRoute& route);
std::string encodeTaxiRoute(const TaxiRoute& route);
TaxiRoute decodeTaxiRoute(const std::string& text, bool& ok);
std::string taxiShareUrl(const std::string& baseUrl, const TaxiRoute& route);
AtisDiff atisDiff(const std::string& previous, const std::string& current);
void recordPersonalStat(PersonalStats& stats, const std::string& type, const std::string& value, long long ts);
TrainingScenario trainingFromReplay(const std::string& callsign, const std::vector<ReplayPoint>& points,
                                    const std::vector<ReplayEvent>& events);

struct V101State {
    int tab = 0;
    int whatIfHeading = -1;
    std::string whatIfTarget;
    bool declutterEnabled = true;
    bool persistedLoaded = false;
    ProfileStore profiles;
    TaxiRoute taxi;
    bool taxiReady = false;
    std::string atisKey;
    std::string atisPrevious;
    AtisDiff lastDiff;
    PersonalStats stats;
    std::unordered_set<std::string> seenAircraft;
    StripBoard strips;
    std::vector<std::pair<std::string, std::string>> stripMoves;
    std::vector<ReplayEvent> replayEvents;
    std::string replayEventKey;
    bool trainingReady = false;
    bool trainingRunning = false;
    bool trainingComplete = false;
    int trainingStep = 0;
    TrainingScenario training;
    int profileSlot = 0;
    std::string shareText;
    long long lastStatsPollAt = 0;
};

} // namespace atc::v101
