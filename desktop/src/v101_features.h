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

struct TrainingQuestion {
    std::string prompt;
    std::vector<std::string> options;
    int correct = 0;
};

struct TrainingScore {
    int correct = 0;
    int total = 0;
    int percent = 0;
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
    std::vector<double> stepAt;
    std::vector<std::string> events;
    std::vector<TrafficRow> traffic;
    std::vector<TrainingQuestion> questions;
};

constexpr double NM_UNITS = 33.0714286;

std::vector<TrafficRow> trafficFromAircraft(const std::vector<Aircraft>& list);
WhatIfResult whatIfVector(const TrafficRow& target, const std::vector<TrafficRow>& traffic, int headingDeg,
                          double horizon = 90.0, double sepNm = 3.0, int sepFt = 1000);
DeclutterState declutterState(double rangeNm, int trafficCount);
std::vector<std::string> declutterTagLines(const TrafficRow& row, bool selected, const DeclutterState& state);
StripBoard buildFlightStrips(const std::vector<TrafficRow>& rows, const std::string& station);
StripBoard moveStrip(const StripBoard& board, const std::string& id, const std::string& bay);
void saveControllerProfile(ProfileStore& store, const std::string& slot, double range, long long now);
double loadControllerProfile(const ProfileStore& store, const std::string& slot, bool& ok);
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
TrainingScore trainingScore(const TrainingScenario& scenario, const std::vector<int>& answers);
void answerTraining(std::vector<int>& answers, const TrainingScenario& scenario, int step, int optionIndex);

struct WhatIfState {
    int heading = -1;
    std::string target;
};

struct DeclutterPrefs {
    bool enabled = true;
};

struct StripsState {
    StripBoard board;
    std::vector<std::pair<std::string, std::string>> moves;
};

struct ProfilesState {
    ProfileStore store;
    int slot = 0;
};

struct EventsState {
    std::vector<ReplayEvent> events;
    std::string key;
};

struct TaxiState {
    TaxiRoute route;
    bool ready = false;
    bool locked = false;
    std::string shareText;
};

struct AtisState {
    std::string key;
    std::string previous;
    AtisDiff lastDiff;
};

struct StatsState {
    PersonalStats stats;
    std::unordered_set<std::string> seenAircraft;
    long long lastPollAt = 0;
};

struct TrainingRunState {
    bool ready = false;
    bool running = false;
    bool complete = false;
    int step = 0;
    std::vector<int> answers;
    TrainingScenario scenario;
};

struct V101State {
    int tab = 0;
    bool persistedLoaded = false;
    WhatIfState whatIf;
    DeclutterPrefs declutter;
    StripsState strips;
    ProfilesState profiles;
    EventsState replayEvents;
    TaxiState taxi;
    AtisState atis;
    StatsState stats;
    TrainingRunState training;
};

}

namespace atc {
void v101LoadPrefs(v101::V101State& state);
}
