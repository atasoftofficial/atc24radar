#include "runway_queue.h"

#include "runway_data.h"
#include "traffic_rules.h"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdio>
#include <limits>
#include <map>

namespace atc::runwayqueue {
namespace {

constexpr double kPi = 3.14159265358979323846;
constexpr double kUnitsPerNm = 3307.14286 / 100.0;

std::string upper(std::string value) {
    for (char& c : value) {
        if (c >= 'a' && c <= 'z') c = (char)(c - 'a' + 'A');
    }
    return value;
}

bool finite(double value) {
    return std::isfinite(value);
}

double norm360(double value) {
    double out = std::fmod(value, 360.0);
    if (out < 0.0) out += 360.0;
    return out;
}

double angleDiff(double a, double b) {
    return std::fabs(std::fmod(a - b + 540.0, 360.0) - 180.0);
}

double runwayHeading(const runwaydata::Threshold* threshold) {
    if (threshold && finite(threshold->heading)) return norm360(threshold->heading);
    return 0.0;
}

std::string altitudeBand(double altitude, const Config& config) {
    if (!finite(altitude)) return "unknown";
    if (altitude >= config.highAltitudeFt) return "high";
    if (altitude <= config.lowAltitudeFt) return "low";
    return "mid";
}

int distancePreference(double distanceNm, const std::string& band, const Config& config) {
    if (band == "high") {
        if (distanceNm >= config.farBandNm) return 2;
        if (distanceNm >= config.nearBandNm) return 1;
        return 0;
    }
    if (distanceNm <= config.nearBandNm) return 2;
    if (distanceNm <= config.farBandNm) return 1;
    return 0;
}

double headwindKt(double heading, const Wind& wind, const Config& config) {
    if (!wind.valid || !finite(wind.dir) || wind.spd < config.minWindKt) return std::numeric_limits<double>::quiet_NaN();
    return wind.spd * std::cos((heading - wind.dir) * kPi / 180.0);
}

} // namespace

Queue::Queue() {
    config.highAltitudeFt = trafficrules::RUNWAY_HIGH_ALTITUDE_FT;
    config.lowAltitudeFt = trafficrules::RUNWAY_LOW_ALTITUDE_FT;
    config.nearBandNm = trafficrules::RUNWAY_NEAR_BAND_NM;
    config.farBandNm = trafficrules::RUNWAY_FAR_BAND_NM;
    config.minWindKt = trafficrules::RUNWAY_MIN_WIND_KT;
    config.headwindToleranceKt = trafficrules::RUNWAY_HEADWIND_TOLERANCE_KT;
    config.switchWindDeltaDeg = trafficrules::RUNWAY_SWITCH_WIND_DELTA_DEG;
    config.switchWindSpeedDeltaKt = trafficrules::RUNWAY_SWITCH_WIND_SPEED_DELTA_KT;
    config.switchHeadwindMarginKt = trafficrules::RUNWAY_SWITCH_HEADWIND_MARGIN_KT;
    config.switchMinDwellMs = trafficrules::RUNWAY_SWITCH_MIN_DWELL_MS;
    config.separationNm = trafficrules::RUNWAY_SEPARATION_NM;
    config.separationFt = trafficrules::RUNWAY_SEPARATION_FT;
    config.approachDistanceNm = trafficrules::RUNWAY_APPROACH_DISTANCE_NM;
    config.approachWideDistanceNm = trafficrules::RUNWAY_APPROACH_WIDE_DISTANCE_NM;
    config.approachAltitudeFt = trafficrules::RUNWAY_APPROACH_ALTITUDE_FT;
    config.minSpeedKt = trafficrules::RUNWAY_MIN_SPEED_KT;
    config.forgetAfterMs = trafficrules::RUNWAY_FORGET_AFTER_MS;
}

std::vector<Queue::Scored> Queue::scoreRunways(const std::vector<std::string>& runways,
                                               const std::string& airport,
                                               const InputRow& row, const Wind& wind) const {
    std::vector<Scored> scored;
    if (!finite(row.x) || !finite(row.y)) return scored;
    const std::string band = altitudeBand(row.altitude, config);
    for (const auto& rwy : runways) {
        if (rwy.empty()) continue;
        const auto* threshold = runwaydata::findThreshold(airport.c_str(), rwy.c_str());
        if (!threshold) continue;
        const double dx = row.x / 100.0 - threshold->x;
        const double dy = row.y / 100.0 - threshold->y;
        const double distanceNm = std::sqrt(dx * dx + dy * dy) / kUnitsPerNm;
        const double hdg = runwayHeading(threshold);
        const double hw = headwindKt(hdg, wind, config);
        Scored entry;
        entry.rwy = rwy;
        entry.hdg = hdg;
        entry.x = threshold->x;
        entry.y = threshold->y;
        entry.distanceNm = distanceNm;
        entry.hasHeadwind = finite(hw);
        entry.headwindKt = entry.hasHeadwind ? hw : 0.0;
        entry.band = band;
        entry.distancePreference = distancePreference(distanceNm, band, config);
        scored.push_back(std::move(entry));
    }
    return scored;
}

bool Queue::pickRunway(std::vector<Scored>& scored, Picked& out) const {
    if (scored.empty()) return false;

    bool windSource = false;
    std::vector<Scored> pool;
    pool.reserve(scored.size());
    std::vector<Scored> withWind;
    for (const auto& row : scored) {
        if (row.hasHeadwind) withWind.push_back(row);
    }
    if (!withWind.empty()) {
        double best = withWind.front().headwindKt;
        for (const auto& row : withWind) best = std::max(best, row.headwindKt);
        if (best >= config.minWindKt) {
            for (const auto& row : scored) {
                if (row.hasHeadwind && row.headwindKt >= best - config.headwindToleranceKt) {
                    pool.push_back(row);
                }
            }
            windSource = !pool.empty();
        }
    }
    if (!windSource) pool = scored;

    const std::string band = pool.front().band;
    const bool farFirst = band == "high";
    std::sort(pool.begin(), pool.end(), [farFirst](const Scored& a, const Scored& b) {
        if (a.distancePreference != b.distancePreference) {
            return a.distancePreference > b.distancePreference;
        }
        if (farFirst) {
            if (a.distanceNm != b.distanceNm) return a.distanceNm > b.distanceNm;
        } else if (a.distanceNm != b.distanceNm) {
            return a.distanceNm < b.distanceNm;
        }
        return a.rwy < b.rwy;
    });
    if (pool.empty()) return false;

    out.scored = pool.front();
    if (windSource) {
        out.source = "wind";
    } else if (band == "high") {
        out.source = "high-far";
    } else if (band == "low") {
        out.source = "low-near";
    } else {
        out.source = "nearest";
    }
    return true;
}

namespace {

struct Active {
    InputRow row;
    std::string airport;
    Queue::Scored chosen;
    std::string source;
    double distanceNm = 0.0;
    int seq = 0;
    int total = 0;
    std::string ahead;
    bool hasSpacing = false;
    double spacingNm = 0.0;
    bool hasSpacingFt = false;
    double spacingFt = 0.0;
    bool conflict = false;
    std::string conflictWith;
    std::string conflictReason;
};

int queueRank(const Active& item, const Config& config) {
    if (item.row.emergency) return trafficrules::URGENCY_EMERGENCY;
    if (item.row.priorityConflict) return trafficrules::URGENCY_CONFLICT;
    const bool approach = item.row.approach
        || item.distanceNm <= config.approachDistanceNm
        || (item.distanceNm <= config.approachWideDistanceNm
            && (item.row.descending
                || (finite(item.row.altitude) && item.row.altitude <= config.approachAltitudeFt)));
    if (approach) return trafficrules::URGENCY_APPROACH;
    if (item.row.descending) return trafficrules::URGENCY_DESCEND;
    return trafficrules::URGENCY_NORMAL;
}

double etaSeconds(const InputRow& row, double distanceNm, const Config& config) {
    if (!finite(distanceNm)) return std::numeric_limits<double>::infinity();
    if (!finite(row.speed) || row.speed < config.minSpeedKt) return std::numeric_limits<double>::infinity();
    return distanceNm / row.speed * 3600.0;
}

bool queueLess(const Active& a, const Active& b, const Config& config) {
    const int rankA = queueRank(a, config);
    const int rankB = queueRank(b, config);
    if (rankA != rankB) return rankA < rankB;
    const bool hasA = finite(a.row.conflictTime);
    const bool hasB = finite(b.row.conflictTime);
    const double conflictA = hasA ? a.row.conflictTime : 99.0;
    const double conflictB = hasB ? b.row.conflictTime : 99.0;
    if (conflictA != conflictB) return conflictA < conflictB;
    if (a.distanceNm != b.distanceNm) return a.distanceNm < b.distanceNm;
    const double etaA = etaSeconds(a.row, a.distanceNm, config);
    const double etaB = etaSeconds(b.row, b.distanceNm, config);
    if (etaA != etaB) return etaA < etaB;
    return a.row.callsign < b.row.callsign;
}

bool windMoved(const Wind& previous, const Wind& wind, const Config& config) {
    if (!wind.valid) return false;
    // The browser treats a previous null/calm reading as "moved" once a real
    // wind appears. A default-constructed native Wind is the same null state.
    if (!previous.valid || !finite(previous.dir) || previous.spd < config.minWindKt) {
        return finite(wind.dir) && wind.spd >= config.minWindKt;
    }
    if (!finite(wind.dir)) return false;
    const double delta = angleDiff(previous.dir, wind.dir);
    return delta >= config.switchWindDeltaDeg
        || std::fabs(wind.spd - previous.spd) >= config.switchWindSpeedDeltaKt;
}

} // namespace

Result Queue::update(const std::vector<InputRow>& rows, long long now,
                     const std::function<Wind(const std::string&)>& windFor) {
    Result result;
    std::vector<Active> active;

    for (const InputRow& source : rows) {
        if (source.id.empty() || source.ground) continue;
        const std::string airport = upper(source.arr);
        if (airport.empty()) continue;
        const auto* field = runwaydata::findAirport(airport.c_str());
        if (!field || field->count <= 0) continue;
        const auto* center = runwaydata::findCenter(airport.c_str());
        if (!center) continue;
        if (!finite(source.x) || !finite(source.y)) continue;

        Wind wind = windFor ? windFor(airport) : Wind{};
        if (wind.valid) {
            wind.dir = norm360(wind.dir);
            if (!finite(wind.spd) || wind.spd < 0.0) wind.valid = false;
        }

        std::vector<std::string> runways;
        for (int i = 0; i < field->count; ++i) {
            const char* name = field->runways[i];
            if (name && *name) runways.emplace_back(name);
        }
        std::vector<std::string> landing;
        for (const auto& name : runways) {
            if (runwaydata::isLandingRunway(field, name.c_str())) landing.push_back(name);
        }
        if (landing.empty()) landing = runways;
        auto scored = scoreRunways(landing, airport, source, wind);
        Picked picked;
        if (!pickRunway(scored, picked)) continue;

        const auto previous = assignments.find(source.id);
        Scored chosen = picked.scored;
        std::string pickedSource = picked.source;
        long long assignedAt = now;
        Wind windAtAssignment = wind;
        if (previous != assignments.end()) {
            const Previous& old = previous->second;
            if (old.airport == airport && old.rwy == chosen.rwy) {
                assignedAt = old.assignedAt;
                pickedSource = old.source;
                windAtAssignment = old.wind.valid ? old.wind : wind;
            } else if (old.airport == airport) {
                const auto held = std::find_if(scored.begin(), scored.end(),
                    [&](const Scored& candidate) { return candidate.rwy == old.rwy; });
                const bool moved = windMoved(old.wind, wind, config);
                double gain = -1.0;
                if (held != scored.end() && chosen.hasHeadwind && held->hasHeadwind) {
                    gain = chosen.headwindKt - held->headwindKt;
                }
                const bool dwellOk = now - old.assignedAt >= config.switchMinDwellMs;
                if (held != scored.end() &&
                    !(moved && gain >= config.switchHeadwindMarginKt && dwellOk)) {
                    chosen = *held;
                    pickedSource = old.source;
                    assignedAt = old.assignedAt;
                    windAtAssignment = old.wind.valid ? old.wind : wind;
                }
            }
        }

        Previous next;
        next.airport = airport;
        next.rwy = chosen.rwy;
        next.assignedAt = assignedAt;
        next.source = pickedSource;
        next.wind = windAtAssignment;
        next.lastSeenAt = now;
        assignments[source.id] = next;

        const double dx = source.x / 100.0 - center->x;
        const double dy = source.y / 100.0 - center->y;
        Active item;
        item.row = source;
        item.airport = airport;
        item.chosen = chosen;
        item.source = pickedSource;
        item.distanceNm = std::sqrt(dx * dx + dy * dy) / kUnitsPerNm;
        active.push_back(std::move(item));
    }

    for (auto it = assignments.begin(); it != assignments.end();) {
        if (now - it->second.lastSeenAt > config.forgetAfterMs) {
            it = assignments.erase(it);
        } else {
            ++it;
        }
    }

    std::map<std::string, std::vector<Active>> grouped;
    for (auto& item : active) grouped[item.airport].push_back(std::move(item));

    for (auto& [airport, queue] : grouped) {
        std::sort(queue.begin(), queue.end(),
            [this](const Active& a, const Active& b) { return queueLess(a, b, config); });
        const int total = (int)queue.size();
        for (int i = 0; i < total; ++i) {
            queue[(size_t)i].seq = i + 1;
            queue[(size_t)i].total = total;
        }

        std::map<std::string, std::vector<Active*>> runways;
        for (auto& item : queue) runways[item.chosen.rwy].push_back(&item);
        for (auto& [rwy, group] : runways) {
            std::sort(group.begin(), group.end(), [](const Active* a, const Active* b) {
                if (a->chosen.distanceNm != b->chosen.distanceNm) {
                    return a->chosen.distanceNm < b->chosen.distanceNm;
                }
                return a->row.callsign < b->row.callsign;
            });
            for (size_t i = 1; i < group.size(); ++i) {
                Active& ahead = *group[i - 1];
                Active& behind = *group[i];
                const double spacingNm = std::fabs(ahead.chosen.distanceNm - behind.chosen.distanceNm);
                behind.ahead = ahead.row.callsign.empty() ? ahead.row.id : ahead.row.callsign;
                behind.hasSpacing = true;
                behind.spacingNm = spacingNm;
                if (finite(ahead.row.altitude) && finite(behind.row.altitude)) {
                    behind.hasSpacingFt = true;
                    behind.spacingFt = std::fabs(ahead.row.altitude - behind.row.altitude);
                }
                if (spacingNm < config.separationNm
                    && behind.hasSpacingFt && behind.spacingFt < config.separationFt) {
                    char reason[180];
                    std::snprintf(reason, sizeof(reason), "RWY %s: %s %.1f NM / %.0f ft ahead",
                                  rwy.c_str(),
                                  behind.ahead.empty() ? behind.row.id.c_str() : behind.ahead.c_str(),
                                  spacingNm, behind.spacingFt);
                    behind.conflict = true;
                    behind.conflictWith = behind.ahead;
                    behind.conflictReason = reason;
                    ahead.conflict = true;
                    ahead.conflictWith = behind.row.callsign.empty() ? behind.row.id : behind.row.callsign;
                    ahead.conflictReason = reason;
                }
            }
        }

        AirportQueue out;
        out.airport = airport;
        out.total = total;
        for (auto& item : queue) {
            Assignment assignment;
            assignment.rwy = item.chosen.rwy;
            assignment.runwaySeq = item.seq;
            assignment.runwayTotal = item.total;
            assignment.airport = airport;
            assignment.runwayDistanceNm = item.chosen.distanceNm;
            assignment.hasHeadwind = item.chosen.hasHeadwind;
            assignment.headwindKt = item.chosen.headwindKt;
            assignment.source = item.source;
            assignment.ahead = item.ahead;
            assignment.hasSpacing = item.hasSpacing;
            assignment.spacingNm = item.spacingNm;
            assignment.hasSpacingFt = item.hasSpacingFt;
            assignment.spacingFt = item.spacingFt;
            assignment.runwayConflict = item.conflict;
            assignment.conflictWith = item.conflictWith;
            assignment.conflictReason = item.conflictReason;
            result.byId[item.row.id] = assignment;

            Item row;
            row.row = item.row;
            row.airport = airport;
            row.rwy = item.chosen.rwy;
            row.runwayDistanceNm = item.chosen.distanceNm;
            row.hasHeadwind = item.chosen.hasHeadwind;
            row.headwindKt = item.chosen.headwindKt;
            row.source = item.source;
            row.distanceNm = item.distanceNm;
            row.seq = item.seq;
            row.total = item.total;
            row.ahead = item.ahead;
            row.hasSpacing = item.hasSpacing;
            row.spacingNm = item.spacingNm;
            row.hasSpacingFt = item.hasSpacingFt;
            row.spacingFt = item.spacingFt;
            row.runwayConflict = item.conflict;
            row.conflictWith = item.conflictWith;
            row.conflictReason = item.conflictReason;
            out.items.push_back(std::move(row));
        }
        result.airports.push_back(std::move(out));
    }

    for (int i = 0; i < runwaydata::AIRPORT_COUNT; ++i) {
        const auto& field = runwaydata::AIRPORTS[i];
        if (field.count <= 0) continue;
        if (!runwaydata::findCenter(field.airport)) {
            result.issues.push_back({field.airport, "", "airport point missing"});
        }
    }
    return result;
}

} // namespace atc::runwayqueue
