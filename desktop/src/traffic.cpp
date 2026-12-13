#include "traffic.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <limits>

namespace atc {
namespace {

constexpr double NM = 33.0714286;
constexpr int TA_ALT_FT = 1200;
constexpr int RA_ALT_FT = 300;
constexpr double TA_RANGE_NM = 4.0;
constexpr double TA_CLOSE_NM = 1.0;
constexpr double RA_CLOSE_NM = 0.35;
constexpr double RA_CPA_NM = 0.45;
constexpr double TA_CPA_NM = 1.0;
constexpr int TA_HORIZON_SEC = 45;
constexpr int RA_HORIZON_SEC = 30;
constexpr DWORD RA_CONFIRM_MS = 1200;
constexpr DWORD NUDGE_REPEAT_MS = 10000;
constexpr DWORD NUDGE_GAP_MS = 6000;
// A very close pair is reminded twice as often: at 0.2 NM the situation can
// change inside the normal ten-second reminder gap.
constexpr DWORD URGENT_NUDGE_REPEAT_MS = 5000;
constexpr DWORD URGENT_NUDGE_GAP_MS = 3000;
constexpr double STATION_RADIUS_NM = 25.0;
constexpr double AIRPORT_RADIUS_NM = 1.0;

std::string callsignOf(const Aircraft& ac)
{
    if (!ac.filedCallsign.empty()) return ac.filedCallsign;
    if (!ac.callsign.empty()) return ac.callsign;
    return ac.key;
}

std::string keyOf(const Aircraft& ac)
{
    if (!ac.key.empty()) return ac.key;
    return ac.callsign;
}

int clockPosition(const Aircraft& own, const Aircraft& other)
{
    const double bearing = std::atan2(other.x - own.x, -(other.y - own.y)) * 180.0 / 3.14159265358979323846;
    double relative = std::fmod(bearing - (double)own.heading + 720.0, 360.0);
    int sector = (int)std::lround(relative / 30.0) % 12;
    return sector == 0 ? 12 : sector;
}

std::string oneDecimal(double value)
{
    char buffer[32];
    std::snprintf(buffer, sizeof buffer, "%.1f", value);
    return buffer;
}

std::string turnInstruction(const Aircraft& own, int clock)
{
    // Turn away from the other aircraft: 1..5 o'clock is on the right of the
    // nose, so the own ship turns left; 6..11 is on the left or dead astern,
    // so it turns right. 12 (dead ahead) also breaks right, the standard pass.
    const bool left = clock >= 1 && clock <= 5;
    int heading = (own.heading + (left ? -30 : 30)) % 360;
    if (heading < 0) heading += 360;
    char buffer[64];
    std::snprintf(buffer, sizeof buffer, "turn %s 30 to HDG %03d",
                  left ? "left" : "right", heading);
    return buffer;
}

// The resolution printed on the card (and spoken with it). This is the same
// rule as src/emergency.js trafficAdvice(), so both scopes say the same words:
//   * a confirmed Alert is always split in the vertical - even at 1-2 NM, a
//     turn cannot open the gap in the last seconds;
//   * inside 1 NM a turn cannot open the gap in time either, so the pair is
//     split in the vertical - the higher aircraft climbs 1000 ft and the
//     lower keeps its level; at the same level the first callsign climbs and
//     the other descends 1000 ft;
//   * outside 1 NM, on an advisory, each aircraft turns 30 degrees away from
//     the other.
std::string resolutionAdvice(const Aircraft& a, const Aircraft& b, int clockAB, int clockBA,
                             double distNm, int altDiff, bool vertical)
{
    const std::string nameA = callsignOf(a);
    const std::string nameB = callsignOf(b);

    if (vertical || distNm <= 1.0) {
        if (altDiff >= 300) {
            const bool aIsHigh = a.altitude >= b.altitude;
            const Aircraft& high = aIsHigh ? a : b;
            const Aircraft& low = aIsHigh ? b : a;
            const std::string highName = callsignOf(high);
            const std::string lowName = callsignOf(low);
            // Climbing into the other's level is only right when the higher
            // one has room; near the ceiling the lower one goes down instead.
            if (high.altitude < 40000) {
                return highName + " climb 1000 ft, " + lowName + " maintain "
                    + std::to_string(low.altitude) + " ft.";
            }
            return lowName + " descend 1000 ft, " + highName + " maintain "
                + std::to_string(high.altitude) + " ft.";
        }
        // Same level (under 300 ft apart): a fixed, stable split. The callsign
        // order keeps the same aircraft climbing on every poll.
        const std::string& climber = nameA <= nameB ? nameA : nameB;
        const std::string& descender = nameA <= nameB ? nameB : nameA;
        return climber + " climb 1000 ft, " + descender + " descend 1000 ft.";
    }

    return nameA + " " + turnInstruction(a, clockAB) + ", "
        + nameB + " " + turnInstruction(b, clockBA) + ".";
}

bool nearAnyAirport(double x, double y, const std::vector<TrafficField>& fields, double paddingNm)
{
    const double radius = (AIRPORT_RADIUS_NM + paddingNm) * NM;
    for (const auto& field : fields) {
        const double dx = x - field.x;
        const double dy = y - field.y;
        if (dx * dx + dy * dy <= radius * radius) return true;
    }
    return false;
}

std::string nearestFieldCode(double x, double y, const std::vector<TrafficField>& fields)
{
    std::string best;
    double bestDistance = std::numeric_limits<double>::infinity();
    for (const auto& field : fields) {
        const double distance = std::hypot(x - field.x, y - field.y) / NM;
        if (distance < bestDistance) {
            bestDistance = distance;
            best = field.code;
        }
    }
    return bestDistance <= STATION_RADIUS_NM ? best : std::string();
}

bool pointInPolygon(double x, double y, const std::vector<std::pair<float, float>>& polygon)
{
    bool inside = false;
    for (size_t i = 0, j = polygon.size() - 1; i < polygon.size(); j = i++) {
        const double xi = polygon[i].first, yi = polygon[i].second;
        const double xj = polygon[j].first, yj = polygon[j].second;
        if (((yi > y) != (yj > y)) &&
            (x < (xj - xi) * (y - yi) / ((yj - yi) == 0 ? 1e-9 : (yj - yi)) + xi)) {
            inside = !inside;
        }
    }
    return inside;
}

bool pointInArea(double x, double y, const std::vector<TrafficField>& fields,
                 const std::string& airport,
                 const std::vector<std::pair<float, float>>* sector, int scope)
{
    if (scope == 2) return false;
    if (scope == 1) return true;
    // The website's first rule: a conflict inside the selected sector is the
    // controller's even when the nearest field is more than 25 NM away.
    if (sector != nullptr && sector->size() >= 3 && pointInPolygon(x, y, *sector)) return true;
    return nearestFieldCode(x, y, fields) == airport;
}

} // namespace

std::vector<TrafficConflict> TrafficEngine::update(
    const std::vector<Aircraft>& aircraft,
    const std::vector<TrafficField>& fields,
    const std::string& airport,
    const std::vector<std::pair<float, float>>* sector,
    int scope,
    DWORD now,
    const std::unordered_set<std::string>& dismissed)
{
    std::vector<TrafficConflict> out;
    if (scope == 2) {
        airborneFrames_.clear();
        previousPairs_.clear();
        previousActive_.clear();
        pairs_.clear();
        return out;
    }

    struct Candidate {
        const Aircraft* ac = nullptr;
        double x = 0;
        double y = 0;
        int alt = 0;
        int spd = 0;
    };
    std::vector<Candidate> pool;
    pool.reserve(aircraft.size());
    for (const auto& ac : aircraft) {
        const std::string key = keyOf(ac);
        if (key.empty()) continue;
        if (ac.ground) {
            airborneFrames_[key] = 0;
        } else {
            int& frames = airborneFrames_[key];
            frames = std::min(frames + 1, 1000);
            if (frames >= 2) {
                pool.push_back({&ac, ac.x, ac.y, ac.altitude, ac.speed});
            }
        }
    }

    std::unordered_set<std::string> currentPairs;
    for (size_t i = 0; i < pool.size(); ++i) {
        for (size_t j = i + 1; j < pool.size(); ++j) {
            const Candidate& a = pool[i];
            const Candidate& b = pool[j];
            const int altDiff = std::abs(a.alt - b.alt);
            if (altDiff > TA_ALT_FT) continue;

            const double dx = a.x - b.x;
            const double dy = a.y - b.y;
            const double distNm = std::hypot(dx, dy) / NM;
            if (distNm > TA_RANGE_NM) continue;

            const double midX = (a.x + b.x) / 2.0;
            const double midY = (a.y + b.y) / 2.0;
            if (!pointInArea(midX, midY, fields, airport, sector, scope)) continue;

            // Velocity in NM/s, the website's own unit.
            const double rad1 = (double)a.ac->heading * 3.14159265358979323846 / 180.0;
            const double rad2 = (double)b.ac->heading * 3.14159265358979323846 / 180.0;
            const double vx1 = (std::sin(rad1) * a.spd) / 3600.0;
            const double vy1 = (-std::cos(rad1) * a.spd) / 3600.0;
            const double vx2 = (std::sin(rad2) * b.spd) / 3600.0;
            const double vy2 = (-std::cos(rad2) * b.spd) / 3600.0;

            const double relX = dx / NM;
            const double relY = dy / NM;
            const double relVx = vx1 - vx2;
            const double relVy = vy1 - vy2;
            const double dot = relX * relVx + relY * relVy;
            if (dot >= 0 && distNm > 0.35) continue;

            double tcpa = -1.0;
            double cpaDist = std::numeric_limits<double>::infinity();
            const double relV2 = relVx * relVx + relVy * relVy;
            if (relV2 > 0.000001) {
                const double t = -dot / relV2;
                if (t > 0 && t <= TA_HORIZON_SEC) {
                    const double cpaX = relX + relVx * t;
                    const double cpaY = relY + relVy * t;
                    tcpa = t;
                    cpaDist = std::hypot(cpaX, cpaY);
                }
            }

            const bool isTA = distNm <= TA_CLOSE_NM || (tcpa > 0 && tcpa <= TA_HORIZON_SEC && cpaDist < TA_CPA_NM);
            if (!isTA) continue;

            const std::string keyA = keyOf(*a.ac);
            const std::string keyB = keyOf(*b.ac);
            const std::string pairKey = keyA < keyB ? keyA + "-vs-" + keyB : keyB + "-vs-" + keyA;
            const std::string key = "traffic-" + pairKey;
            currentPairs.insert(key);

            // Two-cycle confirmation: one bad frame can never card a pair.
            if (previousPairs_.count(key) == 0) continue;

            const bool bothHaveRealSpeed = a.spd >= 30 && b.spd >= 30;
            const bool nearAirportAtLowSpeed = (a.spd < 60 && b.spd < 60)
                && (nearAnyAirport(a.x, a.y, fields, 0.5) || nearAnyAirport(b.x, b.y, fields, 0.5));
            const bool raEligible = bothHaveRealSpeed && !nearAirportAtLowSpeed && altDiff <= RA_ALT_FT;
            const bool criticalProximity = raEligible && distNm <= RA_CLOSE_NM;
            const bool collisionCourse = raEligible && tcpa > 0 && tcpa <= RA_HORIZON_SEC && cpaDist < RA_CPA_NM;
            const bool isRA = criticalProximity || collisionCourse;
            // Acute: inside 0.2 NM, or a closest approach inside 0.3 NM within
            // 15 s. The reminder may then repeat faster (see below).
            const bool acute = isRA && (distNm <= 0.2
                || (tcpa > 0 && tcpa <= 15 && cpaDist < 0.3));

            // Both tiers say where the other aircraft is and what to do about
            // it. The clocks and the resolution are computed once per pair.
            const int clock12 = clockPosition(*a.ac, *b.ac);
            const int clock21 = clockPosition(*b.ac, *a.ac);
            const std::string name1 = callsignOf(*a.ac);
            const std::string name2 = callsignOf(*b.ac);
            // A confirmed Alert takes the vertical advice at any range; an
            // advisory takes it inside 1 NM and a turn outside.
            const std::string advice = resolutionAdvice(*a.ac, *b.ac, clock12, clock21,
                                                        distNm, altDiff, isRA);

            PairState& state = pairs_[key];
            if (isRA) {
                if (state.raSince == 0) state.raSince = now;
                if ((DWORD)(now - state.raSince) < RA_CONFIRM_MS) {
                    // Not held long enough yet: the advisory below still speaks.
                } else {
                    TrafficConflict conflict;
                    conflict.key = key;
                    conflict.ownKey = keyA;
                    conflict.otherKey = keyB;
                    conflict.ownCallsign = name1;
                    conflict.otherCallsign = name2;
                    conflict.title = "Traffic alert - converging";
                    conflict.detail = name2 + " at " + std::to_string(clock12) + " o'clock of " + name1
                        + ", " + oneDecimal(distNm) + " NM (" + std::to_string(altDiff)
                        + " ft apart). " + name1 + " at " + std::to_string(clock21)
                        + " o'clock of " + name2 + ". Resolve: " + advice;
                    conflict.critical = true;
                    conflict.acute = acute;
                    conflict.isNew = previousActive_.count(key) == 0;
                    conflict.midX = midX;
                    conflict.midY = midY;
                    conflict.distanceNm = distNm;
                    conflict.altDiffFt = altDiff;
                    conflict.clock12 = clock12;
                    conflict.clock21 = clock21;
                    if (!state.alerted) {
                        state.alerted = true;
                        conflict.alertSound = true;
                    }
                    const DWORD nudgeRepeat = acute ? URGENT_NUDGE_REPEAT_MS : NUDGE_REPEAT_MS;
                    const DWORD nudgeGap = acute ? URGENT_NUDGE_GAP_MS : NUDGE_GAP_MS;
                    if (!dismissed.count(key)
                        && (state.lastNudge == 0 || (DWORD)(now - state.lastNudge) >= nudgeRepeat)
                        && (lastNudgeAt_ == 0 || (DWORD)(now - lastNudgeAt_) >= nudgeGap)) {
                        state.lastNudge = now;
                        lastNudgeAt_ = now;
                        conflict.nudge = true;
                    }
                    out.push_back(std::move(conflict));
                    continue;
                }
            } else {
                state.raSince = 0;
            }

            // Quieter Traffic Advisory. It owns a sticky card, but no siren.
            TrafficConflict conflict;
            conflict.key = key;
            conflict.ownKey = keyA;
            conflict.otherKey = keyB;
            conflict.ownCallsign = name1;
            conflict.otherCallsign = name2;
            conflict.title = "Traffic - close";
            conflict.detail = name2 + " at " + std::to_string(clock12) + " o'clock of " + name1
                + ", " + oneDecimal(distNm) + " NM / " + std::to_string(altDiff) + " ft. Suggest: " + advice;
            conflict.critical = false;
            conflict.isNew = previousActive_.count(key) == 0;
            conflict.midX = midX;
            conflict.midY = midY;
            conflict.distanceNm = distNm;
            conflict.altDiffFt = altDiff;
            conflict.clock12 = clock12;
            conflict.clock21 = clock21;
            if (!dismissed.count(key)
                && (state.lastNudge == 0 || (DWORD)(now - state.lastNudge) >= NUDGE_REPEAT_MS)
                && (lastNudgeAt_ == 0 || (DWORD)(now - lastNudgeAt_) >= NUDGE_GAP_MS)) {
                state.lastNudge = now;
                lastNudgeAt_ = now;
                conflict.nudge = true;
            }
            out.push_back(std::move(conflict));
        }
    }

    previousPairs_ = currentPairs;
    for (auto it = pairs_.begin(); it != pairs_.end();) {
        if (currentPairs.count(it->first) == 0) it = pairs_.erase(it);
        else ++it;
    }
    previousActive_.clear();
    for (const auto& conflict : out) previousActive_.insert(conflict.key);
    return out;
}

void TrafficEngine::reset()
{
    airborneFrames_.clear();
    previousPairs_.clear();
    previousActive_.clear();
    pairs_.clear();
    lastNudgeAt_ = 0;
}

} // namespace atc
