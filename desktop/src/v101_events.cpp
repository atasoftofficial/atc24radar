#include "v101_features.h"

#include <algorithm>
#include <cmath>

namespace atc::v101 {

std::vector<ReplayEvent> replayTimelineEvents(const std::vector<ReplayPoint>& points, const std::vector<ReplayEvent>& provided) {
    if (!provided.empty()) {
        std::vector<ReplayEvent> events = provided;
        std::sort(events.begin(), events.end(), [](const ReplayEvent& a, const ReplayEvent& b) { return a.ts < b.ts; });
        return events;
    }
    std::vector<ReplayEvent> events;
    bool seenAir = false;
    bool havePrev = false;
    bool wasGround = false;
    bool emergencyMarked = false;
    for (const auto& point : points) {
        if (!emergencyMarked && point.emergency) {
            events.push_back({point.ts, "emergency", "EMERGENCY"});
            emergencyMarked = true;
        }
        if (havePrev && !wasGround && point.ground) {
            events.push_back({point.ts, "landing", "LANDING"});
        } else if (havePrev && wasGround && !point.ground && seenAir) {
            events.push_back({point.ts, "go-around", "GO-AROUND"});
        }
        if (!point.ground) seenAir = true;
        wasGround = point.ground;
        havePrev = true;
    }
    return events;
}

double replayEventPercent(const ReplayEvent& event, long long firstTs, long long lastTs) {
    const double span = (double)(lastTs - firstTs);
    if (!(span > 0)) return 0;
    const double pct = ((double)event.ts - (double)firstTs) / span * 100.0;
    return std::max(0.0, std::min(100.0, std::round(pct * 10.0) / 10.0));
}

}
