#pragma once

// Native port of src/runwayQueue.js.
//
// It owns runway allocation, the airport arrival order and the same-runway
// 3 NM / 1,000 ft spacing test. The tables come from the generated
// runway_data.h, the numbers from the generated traffic_rules.h. It is pure
// C++ (no Win32, no App state) so the parity test can build it on its own.

#include <functional>
#include <string>
#include <unordered_map>
#include <vector>

namespace atc::runwayqueue {

struct Wind {
    bool valid = false;
    double dir = 0.0;
    double spd = 0.0;
};

struct InputRow {
    std::string id;
    std::string callsign;
    std::string type;
    std::string dep;
    std::string arr;
    double x = 0.0;
    double y = 0.0;
    double altitude = 0.0;
    double speed = 0.0;
    bool ground = false;
    bool emergency = false;
    bool priorityConflict = false;
    bool approach = false;
    bool descending = false;
    double conflictTime = -1.0;
};

struct Config {
    double highAltitudeFt = 15000.0;
    double lowAltitudeFt = 5000.0;
    double nearBandNm = 4.0;
    double farBandNm = 12.0;
    double minWindKt = 3.0;
    double headwindToleranceKt = 3.0;
    double switchWindDeltaDeg = 45.0;
    double switchWindSpeedDeltaKt = 5.0;
    double switchHeadwindMarginKt = 5.0;
    long long switchMinDwellMs = 20000;
    double separationNm = 3.0;
    double separationFt = 1000.0;
    double approachDistanceNm = 20.0;
    double approachWideDistanceNm = 40.0;
    double approachAltitudeFt = 15000.0;
    double minSpeedKt = 40.0;
    long long forgetAfterMs = 120000;
};

struct Assignment {
    std::string rwy;
    int runwaySeq = 0;
    int runwayTotal = 0;
    std::string airport;
    double runwayDistanceNm = 0.0;
    bool hasHeadwind = false;
    double headwindKt = 0.0;
    std::string source;
    std::string ahead;
    bool hasSpacing = false;
    double spacingNm = 0.0;
    bool hasSpacingFt = false;
    double spacingFt = 0.0;
    bool runwayConflict = false;
    std::string conflictWith;
    std::string conflictReason;
};

struct Item {
    InputRow row;
    std::string airport;
    std::string rwy;
    double runwayDistanceNm = 0.0;
    bool hasHeadwind = false;
    double headwindKt = 0.0;
    std::string source;
    double distanceNm = 0.0;
    int seq = 0;
    int total = 0;
    std::string ahead;
    bool hasSpacing = false;
    double spacingNm = 0.0;
    bool hasSpacingFt = false;
    double spacingFt = 0.0;
    bool runwayConflict = false;
    std::string conflictWith;
    std::string conflictReason;
};

struct AirportQueue {
    std::string airport;
    int total = 0;
    std::vector<Item> items;
};

struct Issue {
    std::string airport;
    std::string runway;
    std::string reason;
};

struct Result {
    std::unordered_map<std::string, Assignment> byId;
    std::vector<AirportQueue> airports;
    std::vector<Issue> issues;
};

class Queue {
public:
    Queue();

    void setConfig(const Config& next) { config = next; }

    // The browser passes a wind lookup per airport. rows are copied, so the
    // caller keeps ownership of its live traffic list.
    Result update(const std::vector<InputRow>& rows, long long now,
                  const std::function<Wind(const std::string&)>& windFor);

    // Calibration can move a threshold after load. The generated table is
    // static in this build, but the method keeps the browser API available.
    void resetAssignments() { assignments.clear(); }

public:
    struct Previous {
        std::string airport;
        std::string rwy;
        long long assignedAt = 0;
        std::string source;
        Wind wind;
        long long lastSeenAt = 0;
    };

    struct Scored {
        std::string rwy;
        double hdg = 0.0;
        double x = 0.0;
        double y = 0.0;
        double distanceNm = 0.0;
        bool hasHeadwind = false;
        double headwindKt = 0.0;
        std::string band;
        int distancePreference = 0;
    };

    struct Picked {
        Scored scored;
        std::string source;
    };

private:
    Config config;
    std::unordered_map<std::string, Previous> assignments;

    std::vector<Scored> scoreRunways(const std::vector<std::string>& runways,
                                      const std::string& airport, const InputRow& row,
                                      const Wind& wind) const;
    bool pickRunway(std::vector<Scored>& scored, Picked& out) const;
};

} // namespace atc::runwayqueue
