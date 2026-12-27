#include "v101_features.h"
#include "v101_shared.h"

#include <algorithm>
#include <cmath>

namespace atc::v101 {

WhatIfResult whatIfVector(const TrafficRow& target, const std::vector<TrafficRow>& traffic, int headingDeg,
                          double horizon, double sepNm, int sepFt) {
    WhatIfResult result;
    const int heading = detail::normHeading(headingDeg);
    result.heading = heading;
    const double selfSpeed = std::max(0, target.speed);
    const auto scan = [&](int scanHeading) {
        std::vector<WhatIfConflict> found;
        const double rad = (double)scanHeading * 3.141592653589793 / 180.0;
        const double vx = std::sin(rad) * selfSpeed / 3600.0 * NM_UNITS;
        const double vy = -std::cos(rad) * selfSpeed / 3600.0 * NM_UNITS;
        for (const auto& other : traffic) {
            if (other.id == target.id || other.callsign == target.callsign) continue;
            if (std::abs(other.altitude - target.altitude) >= sepFt) continue;
            const double orad = (double)other.heading * 3.141592653589793 / 180.0;
            const double ovx = std::sin(orad) * std::max(0, other.speed) / 3600.0 * NM_UNITS;
            const double ovy = -std::cos(orad) * std::max(0, other.speed) / 3600.0 * NM_UNITS;
            const double rx = other.x - target.x;
            const double ry = other.y - target.y;
            const double wx = vx - ovx;
            const double wy = vy - ovy;
            const double ww = wx * wx + wy * wy;
            double t = ww > 1e-12 ? (rx * wx + ry * wy) / ww : 0.0;
            t = std::max(0.0, std::min(horizon, t));
            const double dx = rx - wx * t;
            const double dy = ry - wy * t;
            const double nm = std::sqrt(dx * dx + dy * dy) / NM_UNITS;
            if (nm > sepNm) continue;
            WhatIfConflict item;
            item.callsign = other.callsign;
            item.nm = detail::round2(nm);
            item.seconds = (int)std::lround(t);
            found.push_back(item);
        }
        std::sort(found.begin(), found.end(), [](const WhatIfConflict& a, const WhatIfConflict& b) {
            if (a.seconds != b.seconds) return a.seconds < b.seconds;
            if (a.nm != b.nm) return a.nm < b.nm;
            return a.callsign < b.callsign;
        });
        return found;
    };
    const auto baseline = scan(target.heading);
    result.conflicts = scan(heading);
    for (const auto& item : result.conflicts) {
        bool existed = false;
        for (const auto& before : baseline) {
            if (before.callsign == item.callsign) existed = true;
        }
        if (!existed) result.created.push_back(item);
        if (!result.hasMin || item.nm < result.minNm) {
            result.hasMin = true;
            result.minNm = item.nm;
        }
    }
    for (const auto& before : baseline) {
        bool remains = false;
        for (const auto& item : result.conflicts) {
            if (item.callsign == before.callsign) remains = true;
        }
        if (!remains) result.resolved.push_back(before.callsign);
    }
    const double rad = (double)heading * 3.141592653589793 / 180.0;
    const double distance = selfSpeed / 3600.0 * horizon * NM_UNITS;
    result.endX = detail::round2(target.x + std::sin(rad) * distance);
    result.endY = detail::round2(target.y - std::cos(rad) * distance);
    return result;
}

}
