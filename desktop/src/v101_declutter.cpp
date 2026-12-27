#include "v101_features.h"

#include <algorithm>
#include <string>

namespace atc::v101 {

DeclutterState declutterState(double rangeNm, int trafficCount) {
    DeclutterState state;
    const double range = std::max(1.0, rangeNm);
    const int count = std::max(0, trafficCount);
    if (count >= 30 || range >= 150.0) {
        state.level = "minimal";
        state.showType = false;
        state.showSpeed = false;
        state.hideTags = true;
        return state;
    }
    if (count >= 12 || range >= 60.0) {
        state.level = "compact";
        state.showType = false;
        state.showSpeed = false;
        return state;
    }
    return state;
}

std::vector<std::string> declutterTagLines(const TrafficRow& row, bool selected, const DeclutterState& state) {
    std::vector<std::string> tags;
    if (row.callsign.empty()) return tags;
    tags.push_back(row.callsign);
    if (selected) {
        tags.push_back(std::to_string(row.altitude));
        if (row.speed > 0) tags.push_back(std::to_string(row.speed));
        if (!row.type.empty()) tags.push_back(row.type);
        return tags;
    }
    if (state.level == "full") {
        tags.push_back(std::to_string(row.altitude));
        if (row.speed > 0) tags.push_back(std::to_string(row.speed));
        if (!row.type.empty()) tags.push_back(row.type);
        return tags;
    }
    if (state.hideTags) return std::vector<std::string>{};
    if (state.showAltitude) tags.push_back(std::to_string(row.altitude));
    if (state.showSpeed && row.speed > 0) tags.push_back(std::to_string(row.speed));
    if (state.showType && !row.type.empty()) tags.push_back(row.type);
    return tags;
}

}
