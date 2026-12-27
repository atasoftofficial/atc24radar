#include "v101_features.h"
#include "v101_shared.h"

#include <algorithm>

namespace atc::v101 {

namespace {

void bumpStat(std::vector<std::pair<std::string, int>>& list, const std::string& key) {
    if (key.empty()) return;
    for (auto& entry : list) {
        if (entry.first == key) {
            entry.second += 1;
            return;
        }
    }
    list.emplace_back(key, 1);
}

}

void recordPersonalStat(PersonalStats& stats, const std::string& type, const std::string& value, long long ts) {
    if (type == "track") {
        std::string callsign = detail::filterChars(value, true);
        if (callsign.size() > 12) callsign.resize(12);
        if (!callsign.empty()) {
            bumpStat(stats.aircraft, callsign);
            stats.updatedAt = ts;
        }
    } else if (type == "airport") {
        std::string code = detail::filterChars(value, false);
        if (code.size() > 6) code.resize(6);
        if (!code.empty()) {
            bumpStat(stats.airports, code);
            stats.updatedAt = ts;
        }
    } else if (type == "minute") {
        int amount = 1;
        try { amount = std::max(0, std::stoi(value)); } catch (...) {}
        stats.minutes += amount;
        stats.updatedAt = ts;
    }
}

}
