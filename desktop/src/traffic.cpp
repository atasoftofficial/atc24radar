#include "traffic.h"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdio>
#include <limits>

namespace atc {
namespace {

constexpr double NM = 33.0714286;
constexpr double PI = 3.14159265358979323846;
constexpr double INF = std::numeric_limits<double>::infinity();

// --- Traffic engine windows (src/trafficEngine.js) -------------------------
constexpr int TA_ALT_FT = 1200;
constexpr int RA_ALT_FT = 300;
constexpr int RA_KEEP_ALT_FT = 450;
constexpr double TA_RANGE_NM = 4.0;
constexpr double TA_CLOSE_NM = 1.0;
constexpr double RA_CLOSE_NM = 0.35;
constexpr double RA_KEEP_CLOSE_NM = 0.5;
constexpr double TA_CPA_NM = 1.0;
constexpr double RA_CPA_NM = 0.45;
constexpr double RA_KEEP_CPA_NM = 0.6;
constexpr int TA_HORIZON_SEC = 45;
constexpr int RA_HORIZON_SEC = 30;
constexpr int RA_KEEP_HORIZON_SEC = 38;
constexpr double VERTICAL_TAU_S = 15.0;
constexpr double VERTICAL_KEEP_TAU_S = 22.0;
constexpr double ACUTE_NM = 0.2;
constexpr double TRAIL_DEG = 20.0;
constexpr double ABEAM_MIN_DEG = 70.0;
constexpr double ABEAM_MAX_DEG = 110.0;
constexpr double CLEAR_ABOVE_NM = 3.0;
constexpr int CLEAR_ABOVE_FT = 1500;
constexpr DWORD RA_CONFIRM_MS = 1200;
constexpr DWORD NUDGE_REPEAT_MS = 10000;
constexpr DWORD NUDGE_GAP_MS = 6000;
constexpr DWORD URGENT_NUDGE_REPEAT_MS = 5000;
constexpr DWORD URGENT_NUDGE_GAP_MS = 3000;

// --- Advice rule (src/trafficAdvice.js) ------------------------------------
constexpr int TURN_DEGREES = 30;
constexpr int TURN_SECONDS = 10;     // standard rate: 3 degrees a second
constexpr int REACTION_SECONDS = 6;  // see it, decide, start the turn
constexpr int RESERVE_SECONDS = 4;   // margin before the closest approach
constexpr int CLIMB_FT = 1000;
constexpr int CEILING_FT = 40000;
constexpr int SAME_LEVEL_FT = 300;
constexpr int STOP_CLIMB_FPM = 300;
constexpr int URGENT_MIN_SPEED_KT = 180;
constexpr int URGENT_CLOSURE_KT = 420;
constexpr int URGENT_SECONDS = 16;
// Below this closest approach a turn has to prove that it improves the gap.
constexpr double TIGHT_CPA_NM = 0.45;
// The option search (mirror of solvePair in src/trafficAdvice.js).
constexpr int SEARCH_SECONDS = 60;
constexpr int FLOOR_FT = 800;
constexpr int MIN_SPEED_KT = 120;
constexpr int MAX_SPEED_KT = 340;
constexpr int SPEED_STEP_KT = 20;
constexpr double SAFE_NM = 1.0;
constexpr double SAFE_FT = 1000.0;
constexpr double VERTICAL_FPS = 25.0;
constexpr double SPEED_FPS = 1.0;

constexpr double STATION_RADIUS_NM = 25.0;
constexpr double AIRPORT_RADIUS_NM = 1.0;
// Map-unit tolerance for a point lying on an airspace polygon edge. The
// desktop polygon stores float vertices, so this is a little wider than the
// web's double-precision epsilon; it is still about 5 cm on the world map.
constexpr double POLYGON_EDGE_EPSILON = 1e-3;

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

std::string oneDecimal(double value)
{
    char buffer[32];
    std::snprintf(buffer, sizeof buffer, "%.1f", value);
    return buffer;
}

int whole(double value)
{
    return (int)std::lround(value);
}

double normalise360(double value)
{
    double out = std::fmod(value, 360.0);
    if (out < 0) out += 360.0;
    return out;
}

/** Absolute difference of two bearings, 0..180. */
double angleDiff(double a, double b)
{
    const double raw = std::fabs(std::fmod(a - b, 360.0));
    return raw > 180.0 ? 360.0 - raw : raw;
}

/** True bearing from A to B, 0 = north (the map's y axis points south). */
double bearingTo(double ax, double ay, double bx, double by)
{
    return normalise360(std::atan2(bx - ax, -(by - ay)) * 180.0 / PI);
}

int clockOf(double bearing, double heading)
{
    const double relative = normalise360(bearing - heading);
    const int sector = ((int)std::lround(relative / 30.0)) % 12;
    return sector == 0 ? 12 : sector;
}

struct Measure {
    double dist = 0;
    double closingKt = 0;
    double tcpa = -1; // seconds, -1 when the pair is already opening
    bool hasTcpa = false;
    double cpaNM = 0;
};

/**
 * Relative geometry of one pair. The same formula as pairMeasure() in
 * src/trafficAdvice.js: x = sin, y = -cos, closing is the negative range rate.
 */
Measure pairMeasure(double distanceNM, double bearingAB, double headingA, double headingB,
                    double speedA, double speedB)
{
    Measure out;
    const double dist = std::max(0.0, distanceNM);
    out.dist = dist;
    out.cpaNM = dist;
    const double rad = bearingAB * PI / 180.0;
    const double relX = std::sin(rad) * dist;
    const double relY = -std::cos(rad) * dist;
    const double radA = headingA * PI / 180.0;
    const double radB = headingB * PI / 180.0;
    const double vxA = std::sin(radA) * speedA / 3600.0;
    const double vyA = -std::cos(radA) * speedA / 3600.0;
    const double vxB = std::sin(radB) * speedB / 3600.0;
    const double vyB = -std::cos(radB) * speedB / 3600.0;
    const double relVx = vxB - vxA;
    const double relVy = vyB - vyA;
    const double dot = relX * relVx + relY * relVy;
    const double relV2 = relVx * relVx + relVy * relVy;
    out.closingKt = dist > 1e-9 ? (-dot / dist) * 3600.0 : 0.0;
    if (relV2 > 1e-12) {
        const double t = -dot / relV2;
        if (t > 0) {
            const double cpaX = relX + relVx * t;
            const double cpaY = relY + relVy * t;
            out.tcpa = t;
            out.hasTcpa = true;
            out.cpaNM = std::hypot(cpaX, cpaY);
        }
    }
    return out;
}

double turnNeedNM(double closureKt)
{
    return std::max(0.0, closureKt) * (TURN_SECONDS + REACTION_SECONDS + RESERVE_SECONDS) / 3600.0;
}

bool turnIsPossible(double distanceNM, double closureKt, bool hasTcpa, double tcpa)
{
    if (distanceNM <= turnNeedNM(closureKt)) return false;
    if (hasTcpa && tcpa <= TURN_SECONDS + REACTION_SECONDS) return false;
    return true;
}

double timeToCpa(double distanceNM, double closureKt, bool hasTcpa, double tcpa)
{
    if (hasTcpa && tcpa > 0) return tcpa;
    if (closureKt <= 1) return INF;
    return (std::max(0.0, distanceNM) / closureKt) * 3600.0;
}

bool turnLeft(int clock)
{
    return clock >= 1 && clock <= 5;
}

int turnHeading(int heading, int clock)
{
    const int base = heading;
    const int next = base + (turnLeft(clock) ? -TURN_DEGREES : TURN_DEGREES);
    int out = next % 360;
    if (out < 0) out += 360;
    return out;
}

std::string pad3(int value)
{
    char buffer[8];
    std::snprintf(buffer, sizeof buffer, "%03d", value);
    return buffer;
}

std::string turnInstruction(int heading, int clock)
{
    const bool left = turnLeft(clock);
    return std::string(left ? "left" : "right") + " HDG " + pad3(turnHeading(heading, clock));
}

/** "Vertical: ..." tells the controller the answer is height, not heading. */
std::string verticalLabel(const std::string& text, bool urgent)
{
    return std::string(urgent ? "VERTICAL: " : "Vertical: ") + text;
}

/** True when at least one aircraft is told to change level. */
bool hasVerticalMove(const std::string& a, const std::string& b)
{
    return a == "climb" || a == "descend" || b == "climb" || b == "descend";
}

/** The urgent instruction is written in capitals. */
std::string upperCase(const std::string& text, bool urgent)
{
    if (!urgent) return text;
    std::string out;
    out.reserve(text.size());
    size_t i = 0;
    while (i < text.size()) {
        const size_t start = i;
        while (i < text.size() && std::isalpha((unsigned char)text[i])) ++i;
        if (i == start) {
            out += text[i++];
            continue;
        }
        std::string word = text.substr(start, i - start);
        if (word == "climb" || word == "descend" || word == "maintain" || word == "stop"
            || word == "ft" || word == "nm") {
            for (char& ch : word) ch = (char)std::toupper((unsigned char)ch);
        }
        out += word;
    }
    return out;
}

struct PlanInput {
    std::string nameA = "A";
    std::string nameB = "B";
    double headingA = 0;
    double headingB = 0;
    int altitudeA = 0;
    int altitudeB = 0;
    int clockA = 12;
    int clockB = 12;
    double distanceNM = 0;
    int altDiff = -1;
    double speedA = 0;
    double speedB = 0;
    bool hasBearing = false;
    double bearingAB = 0;
    double rateA = 0;
    double rateB = 0;
    bool vertical = false;
    // Keep the same answer TYPE while the conflict lasts: the numbers are
    // recomputed, the choice of height or heading is not flickering.
    bool preferTurn = false;
    bool preferVertical = false;
    bool inTrail = false;
    bool abeam = false;
    bool separating = false;
    bool blockedAbove = false;
    bool urgent = false;
    bool holdA = false;
    bool holdB = false;
    // The option search: the rest of the sector, so a climb into somebody else
    // is never offered.
    struct Other { double x = 0, y = 0, alt = 0; };
    std::vector<Other> others;
    bool hasOthers = false;
    // Real map positions, so the third-aircraft check is about these aircraft
    // and not about the origin.
    double xA = 0, yA = 0, xB = 0, yB = 0;
    double closingKt = 0;
    double tcpa = -1;
    bool hasTcpa = false;
};

struct Move {
    bool a = true;
    std::string verb;
};

struct Plan {
    std::string kind = "turn";
    std::string text;
    bool urgent = false;
    std::vector<Move> moves;
};

bool sameLevelGap(int gap)
{
    return gap < SAME_LEVEL_FT;
}

/** The vertical split, shared by the Alert, the urgent case and the no-time case. */
Plan verticalPlan(const PlanInput& in, int altitudeA, int altitudeB, int gap, bool aIsHigh)
{
    Plan out;
    out.kind = "vertical";
    const std::string highName = aIsHigh ? in.nameA : in.nameB;
    const std::string lowName = aIsHigh ? in.nameB : in.nameA;
    const int highAlt = aIsHigh ? altitudeA : altitudeB;
    const int lowAlt = aIsHigh ? altitudeB : altitudeA;
    const std::string climber = in.nameA <= in.nameB ? in.nameA : in.nameB;
    const std::string descender = in.nameA <= in.nameB ? in.nameB : in.nameA;
    const bool aClimbs = climber == in.nameA;
    const double rateLow = aIsHigh ? in.rateB : in.rateA;

    // The arbiter gave this aircraft a manoeuvre from a worse pair: it holds
    // its level here and the other aircraft takes the whole avoidance, moving
    // AWAY from it (a climb into a held aircraft would close the gap).
    if ((in.holdA || in.holdB) && !(in.holdA && in.holdB)) {
        const bool heldIsA = in.holdA;
        const bool moverIsHigh = heldIsA ? !aIsHigh : aIsHigh;
        const bool aFirst = in.nameA <= in.nameB;
        const std::string verb = sameLevelGap(gap)
            ? (heldIsA == aFirst ? std::string("descend") : std::string("climb"))
            : (moverIsHigh ? std::string("climb") : std::string("descend"));
        out.moves.push_back({!heldIsA, verb});
        out.moves.push_back({heldIsA, "maintain"});
        const std::string moverName = heldIsA ? in.nameB : in.nameA;
        const std::string heldName = heldIsA ? in.nameA : in.nameB;
        const int heldAlt = heldIsA ? altitudeA : altitudeB;
        out.text = upperCase(moverName + " " + verb + " " + std::to_string(CLIMB_FT)
            + " ft, " + heldName + " maintain " + std::to_string(heldAlt) + " ft.", in.urgent);
        return out;
    }

    if (sameLevelGap(gap)) {
        // Same level: a fixed split. The callsign order keeps the same aircraft
        // climbing on every poll.
        out.text = climber + " climb " + std::to_string(CLIMB_FT) + " ft, "
            + descender + " descend " + std::to_string(CLIMB_FT) + " ft.";
        out.moves.push_back({aClimbs, "climb"});
        out.moves.push_back({!aClimbs, "descend"});
    } else if (in.urgent && !in.blockedAbove && highAlt < CEILING_FT) {
        // No time to turn and both fast: BOTH aircraft move, one up one down,
        // so the height gap doubles instead of staying where it is.
        out.text = highName + " climb " + std::to_string(CLIMB_FT) + " ft, "
            + lowName + " descend " + std::to_string(CLIMB_FT) + " ft.";
        out.moves.push_back({aIsHigh, "climb"});
        out.moves.push_back({!aIsHigh, "descend"});
    } else if (in.blockedAbove || highAlt >= CEILING_FT) {
        // No room above (another aircraft, or the ceiling): the lower one goes
        // down instead of sending the higher one up.
        out.text = lowName + " descend " + std::to_string(CLIMB_FT) + " ft, "
            + highName + " maintain " + std::to_string(highAlt) + " ft.";
        out.moves.push_back({!aIsHigh, "descend"});
        out.moves.push_back({aIsHigh, "maintain"});
    } else if (rateLow >= STOP_CLIMB_FPM) {
        // The lower aircraft is climbing into the higher one: telling it to
        // "maintain" would let it keep closing the gap.
        out.text = lowName + " stop climb at " + std::to_string(lowAlt) + " ft, "
            + highName + " climb " + std::to_string(CLIMB_FT) + " ft.";
        out.moves.push_back({!aIsHigh, "stop-climb"});
        out.moves.push_back({aIsHigh, "climb"});
    } else {
        out.text = highName + " climb " + std::to_string(CLIMB_FT) + " ft, "
            + lowName + " maintain " + std::to_string(lowAlt) + " ft.";
        out.moves.push_back({aIsHigh, "climb"});
        out.moves.push_back({!aIsHigh, "maintain"});
    }
    out.text = upperCase(out.text, in.urgent);
    return out;
}

double headingIn(double heading, const std::string& action, int seconds)
{
    if (action != "left" && action != "right") return heading;
    const double turned = std::min((double)TURN_DEGREES, 3.0 * seconds);
    const double value = heading + (action == "left" ? -turned : turned);
    const double wrapped = std::fmod(value + 720.0, 360.0);
    return wrapped < 0 ? wrapped + 360.0 : wrapped;
}

bool actionBlocked(const std::string& action, double alt, double x, double y,
                   const std::vector<PlanInput::Other>& others)
{
    if (action != "climb" && action != "descend") return false;
    const double target = alt + (action == "climb" ? CLIMB_FT : -CLIMB_FT);
    for (const auto& other : others) {
        const double d = std::hypot(other.x - x, other.y - y) / NM;
        if (d > 3.0) continue;
        if (std::fabs(other.alt - target) < 500.0) return true;
    }
    return false;
}

bool actionAllowed(const std::string& action, double alt, double spd, double x, double y,
                   const std::vector<PlanInput::Other>& others, bool isRA)
{
    if (isRA && action != "climb" && action != "descend" && action != "hold") return false;
    if (action == "climb") {
        if (alt + CLIMB_FT > CEILING_FT) return false;
        return !actionBlocked(action, alt, x, y, others);
    }
    if (action == "descend") {
        if (alt - CLIMB_FT < FLOOR_FT) return false;
        return !actionBlocked(action, alt, x, y, others);
    }
    if (action == "slow") return spd - SPEED_STEP_KT >= MIN_SPEED_KT;
    if (action == "fast") return spd + SPEED_STEP_KT <= MAX_SPEED_KT;
    return true;
}

struct Score { double miss = -1, h = 0, v = 0; };

/** How close the pair comes over the next minute if both fly their action. */
Score simulateOption(const PlanInput& in, double dist, const std::string& actA, const std::string& actB)
{
    const double rad = in.bearingAB * 3.14159265358979323846 / 180.0;
    double ax = 0, ay = 0, bx = std::sin(rad) * dist, by = -std::cos(rad) * dist;
    double altA = in.altitudeA, altB = in.altitudeB;
    const double targetA = actA == "climb" ? altA + CLIMB_FT : actA == "descend" ? altA - CLIMB_FT : altA;
    const double targetB = actB == "climb" ? altB + CLIMB_FT : actB == "descend" ? altB - CLIMB_FT : altB;
    double spdA = in.speedA, spdB = in.speedB;
    const double spdTargetA = actA == "slow" ? std::max((double)MIN_SPEED_KT, spdA - SPEED_STEP_KT)
        : actA == "fast" ? std::min((double)MAX_SPEED_KT, spdA + SPEED_STEP_KT) : spdA;
    const double spdTargetB = actB == "slow" ? std::max((double)MIN_SPEED_KT, spdB - SPEED_STEP_KT)
        : actB == "fast" ? std::min((double)MAX_SPEED_KT, spdB + SPEED_STEP_KT) : spdB;
    Score worst;
    worst.miss = INF;
    for (int t = 1; t <= SEARCH_SECONDS; ++t) {
        const double hA = headingIn(in.headingA, actA, t);
        const double hB = headingIn(in.headingB, actB, t);
        ax += std::sin(hA * 3.14159265358979323846 / 180.0) * spdA / 3600.0;
        ay += -std::cos(hA * 3.14159265358979323846 / 180.0) * spdA / 3600.0;
        bx += std::sin(hB * 3.14159265358979323846 / 180.0) * spdB / 3600.0;
        by += -std::cos(hB * 3.14159265358979323846 / 180.0) * spdB / 3600.0;
        altA += std::max(-VERTICAL_FPS, std::min(VERTICAL_FPS, targetA - altA));
        altB += std::max(-VERTICAL_FPS, std::min(VERTICAL_FPS, targetB - altB));
        spdA += std::max(-SPEED_FPS, std::min(SPEED_FPS, spdTargetA - spdA));
        spdB += std::max(-SPEED_FPS, std::min(SPEED_FPS, spdTargetB - spdB));
        if (t < 5) continue;
        const double h = std::hypot(bx - ax, by - ay);
        const double v = std::fabs(altB - altA) / SAFE_FT;
        // The separation the manoeuvre ACHIEVES in either dimension (1000 ft =
        // 1 NM), so a split that reaches 500 ft scores 0.5 where flying on
        // scores 0.
        const double miss = std::max(h, v);
        if (miss < worst.miss) { worst.miss = miss; worst.h = h; worst.v = v * SAFE_FT; }
    }
    return worst;
}

std::string renderAction(const std::string& name, const std::string& action, double heading, int altitude)
{
    if (action == "climb") return name + " climb " + std::to_string(CLIMB_FT) + " ft";
    if (action == "descend") return name + " descend " + std::to_string(CLIMB_FT) + " ft";
    if (action == "left" || action == "right") {
        int value = (int)std::lround(heading) + (action == "left" ? -TURN_DEGREES : TURN_DEGREES);
        value %= 360;
        if (value < 0) value += 360;
        return name + " " + action + " HDG " + pad3(value);
    }
    if (action == "slow") return name + " reduce " + std::to_string(SPEED_STEP_KT) + " kt";
    if (action == "fast") return name + " increase " + std::to_string(SPEED_STEP_KT) + " kt";
    return name + " maintain " + std::to_string(altitude) + " ft";
}

double actionCost(const std::string& action)
{
    if (action == "climb") return 1.0;
    if (action == "descend") return 1.2;
    if (action == "left" || action == "right") return 2.0;
    if (action == "slow") return 2.5;
    return 0.0;
}

/** The best and safest combination for one pair (the option search). */
Plan solvePair(const PlanInput& in, double dist, double& missOut)
{
    // Speeding UP into a conflict is never the right answer.
    static const char* kForward[6] = {"climb", "descend", "hold", "left", "right", "slow"};
    static const char* kReverse[6] = {"descend", "climb", "hold", "left", "right", "slow"};
    const bool aFirst = in.nameA <= in.nameB;
    const char* const* orderA = aFirst ? kForward : kReverse;
    const char* const* orderB = aFirst ? kReverse : kForward;
    const bool isRA = in.vertical;
    const bool turnOk = turnIsPossible(dist, in.closingKt, in.hasTcpa, in.tcpa);

    Plan out;
    bool found = false;
    double bestMiss = -1, bestCost = 0, bestH = 0, bestV = 0;
    std::string bestA, bestB;
    for (int i = 0; i < 6; ++i) {
        const std::string actA = orderA[i];
        if (in.holdA && actA != "hold") continue;
        if (!turnOk && (actA == "left" || actA == "right")) continue;
        if (!actionAllowed(actA, in.altitudeA, in.speedA, in.xA, in.yA, in.others, isRA)) continue;
        for (int j = 0; j < 6; ++j) {
            const std::string actB = orderB[j];
            if (actA == "hold" && actB == "hold") continue;
            if (in.holdB && actB != "hold") continue;
            if (!turnOk && (actB == "left" || actB == "right")) continue;
            if (!actionAllowed(actB, in.altitudeB, in.speedB, in.xB, in.yB, in.others, isRA)) continue;
            const Score score = simulateOption(in, dist, actA, actB);
            const double cost = actionCost(actA) + actionCost(actB);
            if (!found || score.miss > bestMiss + 1e-9
                || (std::fabs(score.miss - bestMiss) <= 1e-9 && cost < bestCost)) {
                found = true;
                bestMiss = score.miss;
                bestH = score.h;
                bestV = score.v;
                bestCost = cost;
                bestA = actA;
                bestB = actB;
            }
        }
    }
    if (!found) return out;
    missOut = bestMiss;
    // The urgent line stays short: it is read out, and "arrow 0.5 NM" is not a
    // sentence a crew should hear at that range.
    // Print the dimension that keeps the pair apart: a 600 ft split is not
    // "0.6 NM" and must not read as one.
    const std::string amount = bestV > bestH * SAFE_FT
        ? std::to_string(static_cast<int>(std::max(200.0, std::round(bestV / 100.0) * 100.0))) + " ft"
        : oneDecimal(std::max(bestH, 0.0)) + " NM";
    out.text = renderAction(in.nameA, bestA, in.headingA, in.altitudeA) + ", "
        + renderAction(in.nameB, bestB, in.headingB, in.altitudeB)
        + (in.urgent ? "." : " -> " + amount + ".");
    out.moves.push_back({true, bestA});
    out.moves.push_back({false, bestB});
    out.text = upperCase(out.text, in.urgent);
    if (in.vertical || in.urgent || hasVerticalMove(bestA, bestB)) {
        out.text = verticalLabel(out.text, in.urgent);
    }
    return out;
}

/**
 * The full plan for one pair: an option search first, then the plain rule
 * (a split in height for a confirmed Alert, a turn only while the closure
 * leaves time for it).
 */
Plan pairPlan(const PlanInput& in)
{
    Plan out;
    const double dist = std::max(0.0, in.distanceNM);
    const int altA = in.altitudeA;
    const int altB = in.altitudeB;
    const int gap = in.altDiff >= 0 ? in.altDiff : std::abs(altA - altB);

    Measure measure;
    if (in.hasBearing) {
        measure = pairMeasure(dist, in.bearingAB, in.headingA, in.headingB, in.speedA, in.speedB);
    } else {
        measure.dist = dist;
        measure.cpaNM = dist;
    }
    const bool hasClosure = in.hasBearing;
    const double closingKt = hasClosure ? measure.closingKt : 0.0;
    const bool hasTcpa = hasClosure && measure.hasTcpa;
    const double tcpa = hasClosure ? measure.tcpa : -1;
    const double cpaNM = hasClosure ? measure.cpaNM : dist;
    const double timeLeft = hasClosure ? timeToCpa(dist, closingKt, hasTcpa, tcpa) : INF;
    const bool turnPossible = hasClosure
        ? turnIsPossible(dist, closingKt, hasTcpa, tcpa)
        : dist > 1.0;

    // Both aircraft fast, closing faster than a turn can solve, and inside the
    // turn time itself: the vertical split is the only instruction left.
    out.urgent = hasClosure
        && std::min(in.speedA, in.speedB) >= URGENT_MIN_SPEED_KT
        && closingKt >= URGENT_CLOSURE_KT
        && !turnPossible
        && timeLeft <= URGENT_SECONDS;
    // A turn is kept only while it still works and the pair is not urgent.
    const bool keepTurn = in.preferTurn && !in.vertical && !out.urgent && turnPossible;

    // How much of the gap is left at the closest approach, at the current
    // vertical rates. A climb into the other aircraft flips who is "high".
    const double horizon = std::isfinite(timeLeft) ? std::min(timeLeft, 30.0) : 0.0;
    const double altAtCpaA = altA + in.rateA * horizon / 60.0;
    const double altAtCpaB = altB + in.rateB * horizon / 60.0;
    const bool aIsHigh = altAtCpaA >= altAtCpaB;

    // Parallel tracks: side by side on the same course is a parallel approach,
    // not a conflict. Checked before "separating" - a parallel pair never
    // closes, so the passing wording would describe it as if it had gone by.
    if (in.abeam && !in.vertical) {
        out.kind = "abeam";
        out.text = "parallel traffic " + oneDecimal(dist) + " NM abeam - maintain heading and level.";
        return out;
    }

    // A pair that is already opening needs no manoeuvre; the ring is enough.
    if (in.separating && !in.vertical) {
        out.kind = "passing";
        std::string interval;
        if (hasClosure && std::fabs(closingKt) >= 5) {
            interval = ", opening " + std::to_string(std::abs(whole(closingKt))) + " kt";
        }
        out.text = "passing " + oneDecimal(dist) + " NM" + interval + " - no action needed.";
        return out;
    }

    // One behind the other on the same track: the answer is spacing (speed),
    // not a turn - a following pair that turns together stays a following pair.
    if (in.inTrail && !in.vertical) {
        const bool bAhead = in.clockA == 12 || in.clockA == 11 || in.clockA == 1;
        const std::string leader = bAhead ? in.nameB : in.nameA;
        const std::string follower = bAhead ? in.nameA : in.nameB;
        const bool closing = hasClosure && closingKt >= 40;
        out.kind = "spacing";
        out.text = leader + " " + oneDecimal(dist) + " NM ahead - " + follower
            + (closing ? " reduce 20 kt." : " maintain spacing.");
        out.moves.push_back({bAhead, closing ? "reduce" : "maintain"});
        return out;
    }

    // Try every chance first (the same search as src/trafficAdvice.js
    // solvePair): hold, climb, descend, turn or change speed for both
    // aircraft, scored over the next minute. It only replaces the plain rule
    // when it clearly does better.
    if (in.hasOthers && !keepTurn && !in.preferVertical) {
        double miss = 0;
        // The search has to know that this pair is urgent, or it writes the
        // separated lower-case sentence with a number and kind "search" where
        // the plain rule writes the urgent one. Same input, same sentence.
        PlanInput searchInput = in;
        searchInput.urgent = out.urgent;
        Plan solved = solvePair(searchInput, dist, miss);
        if (!solved.text.empty() && miss > std::max(cpaNM, dist * 0.15) + 0.05) {
            solved.kind = (in.vertical || out.urgent) ? "vertical" : "search";
            solved.urgent = out.urgent;
            return solved;
        }
    }

    // time left; any other pair takes a turn only while it still can.
    const bool vertical = in.vertical;
    const bool urgent = out.urgent;
    if (vertical || urgent || !turnPossible || in.preferVertical) {
        PlanInput splitInput = in;
        splitInput.urgent = urgent;
        Plan split = verticalPlan(splitInput, altA, altB, gap, aIsHigh);
        split.urgent = urgent;
        split.text = verticalLabel(split.text, split.urgent);
        return split;
    }

    // A turn still works. Each aircraft turns 30 degrees away from the other,
    // and the sentence reports the closest approach those turns produce.
    const int headingA2 = turnHeading((int)std::lround(in.headingA), in.clockA);
    const int headingB2 = turnHeading((int)std::lround(in.headingB), in.clockB);
    double after = -1;
    if (in.hasBearing) {
        after = pairMeasure(dist, in.bearingAB, headingA2, headingB2, in.speedA, in.speedB).cpaNM;
    }
    // The turn has to actually open the gap. If the closest approach is already
    // tight and the two turns do not improve it, the pair is split in height
    // instead of promising a number the turn does not produce.
    if (after >= 0 && cpaNM < TIGHT_CPA_NM && after <= cpaNM) {
        PlanInput splitInput = in;
        splitInput.urgent = false;
        Plan split = verticalPlan(splitInput, altA, altB, gap, aIsHigh);
        split.urgent = false;
        split.text = verticalLabel(split.text, split.urgent);
        return split;
    }
    // The number printed is the closest approach these turns produce - never a
    // flattering maximum of it and the number before the turn.
    const std::string afterText = after >= 0
        ? " -> " + oneDecimal(after) + " NM"
        : std::string();

    out.kind = "turn";
    if (in.holdA && !in.holdB) {
        out.moves.push_back({true, "hold"});
        out.moves.push_back({false, "turn"});
        out.text = in.nameA + " maintain heading, " + in.nameB + " "
            + turnInstruction((int)std::lround(in.headingB), in.clockB) + afterText + ".";
    } else if (in.holdB && !in.holdA) {
        out.moves.push_back({true, "turn"});
        out.moves.push_back({false, "hold"});
        out.text = in.nameA + " " + turnInstruction((int)std::lround(in.headingA), in.clockA)
            + afterText + ", " + in.nameB + " maintain heading.";
    } else {
        out.moves.push_back({true, "turn"});
        out.moves.push_back({false, "turn"});
        out.text = in.nameA + " " + turnInstruction((int)std::lround(in.headingA), in.clockA)
            + ", " + in.nameB + " " + turnInstruction((int)std::lround(in.headingB), in.clockB)
            + afterText + ".";
    }
    return out;
}

std::string moveDirection(const std::string& verb)
{
    if (verb == "climb" || verb == "stop-climb") return "up";
    if (verb == "descend") return "down";
    if (verb == "maintain" || verb == "hold") return "level";
    return "other";
}

std::string verbFor(const Plan& plan, bool isA)
{
    for (const auto& move : plan.moves) {
        if (move.a == isA) return move.verb;
    }
    return std::string();
}

/** The answer TYPE: any level change is vertical, everything else is horizontal. */
std::string planFamily(const Plan& plan)
{
    if (plan.kind == "vertical") return "vertical";
    for (const auto& move : plan.moves) {
        if (move.verb == "climb" || move.verb == "descend" || move.verb == "stop-climb") {
            return "vertical";
        }
    }
    return "horizontal";
}

bool quietPlanKind(const std::string& kind)
{
    return kind == "passing" || kind == "abeam" || kind == "spacing";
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
        // Same tie-break as the website's sorted GroundOffsets table, so an
        // exact midpoint between two fields resolves to the same station.
        if (distance < bestDistance - 1e-9
            || (std::fabs(distance - bestDistance) <= 1e-9
                && (best.empty() || field.code < best))) {
            bestDistance = distance;
            best = field.code;
        }
    }
    return bestDistance <= STATION_RADIUS_NM ? best : std::string();
}

bool pointInPolygon(double x, double y, const std::vector<std::pair<float, float>>& polygon)
{
    if (polygon.size() < 3) return false;
    // Boundary points count as inside. The strict crossing test alone flipped
    // points sitting on a drawn edge (and vertices) to "outside", which made a
    // multi-point sector report an exit while the aircraft was still on its line.
    for (size_t i = 0, j = polygon.size() - 1; i < polygon.size(); j = i++) {
        const double x1 = polygon[j].first, y1 = polygon[j].second;
        const double x2 = polygon[i].first, y2 = polygon[i].second;
        const double dx = x2 - x1, dy = y2 - y1;
        const double length2 = dx * dx + dy * dy;
        const double t = length2 > 0.0
            ? std::clamp(((x - x1) * dx + (y - y1) * dy) / length2, 0.0, 1.0)
            : 0.0;
        if (std::hypot(x - (x1 + dx * t), y - (y1 + dy * t)) <= POLYGON_EDGE_EPSILON) {
            return true;
        }
    }
    bool inside = false;
    for (size_t i = 0, j = polygon.size() - 1; i < polygon.size(); j = i++) {
        const double xi = polygon[i].first, yi = polygon[i].second;
        const double xj = polygon[j].first, yj = polygon[j].second;
        if (((yi > y) != (yj > y)) &&
            (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) {
            inside = !inside;
        }
    }
    return inside;
}

std::string fieldCodeForStation(const std::string& code, const std::vector<TrafficField>& fields)
{
    std::string raw;
    raw.reserve(code.size());
    for (unsigned char ch : code) raw.push_back((char)std::toupper(ch));
    if (raw.empty()) return raw;
    for (const auto& field : fields) {
        if (field.code == raw) return raw;
    }
    static const std::pair<const char*, const char*> centreAliases[] = {
        {"IOCC", "ITKO"}, {"IBCC", "IBTH"}, {"IPCC", "IPPH"}, {"IGCC", "IGRV"},
    };
    for (const auto& entry : centreAliases) {
        if (raw == entry.first) return entry.second;
    }
    if (raw.size() == 4 && raw.substr(2) == "CC") {
        const std::string prefix = raw.substr(0, 2);
        std::string best;
        for (const auto& field : fields) {
            if (field.code.size() == 4 && field.code.substr(0, 2) == prefix) {
                if (best.empty() || field.code < best) best = field.code;
            }
        }
        if (!best.empty()) return best;
    }
    return raw;
}

bool pointInArea(double x, double y, const std::vector<TrafficField>& fields,
                 const std::string& airport,
                 const std::vector<std::pair<float, float>>* sector, int scope)
{
    if (scope == 2) return false;
    if (scope == 1) return true;
    const std::string station = fieldCodeForStation(airport, fields);
    if (station.empty()) return false;
    const std::string nearestField = nearestFieldCode(x, y, fields);
    // Nearest field owns a conflict near any field: the selected station's
    // sector can be a wide fallback circle covering a neighbouring field
    // (IBTH/IBCC and IRFD are only ~7.8 NM apart), so this test runs FIRST.
    // The sector only claims a conflict far from every field.
    if (!nearestField.empty()) return nearestField == station;
    if (sector != nullptr && sector->size() >= 3 && pointInPolygon(x, y, *sector)) return true;
    return false;
}

} // namespace

bool trafficPointInScope(double x, double y, const std::vector<TrafficField>& fields,
                         const std::string& station,
                         const std::vector<std::pair<float, float>>* sector,
                         int alertScope)
{
    return pointInArea(x, y, fields, station, sector, alertScope);
}

bool airspacePointInScope(double x, double y,
                          const std::vector<std::pair<float, float>>& outline,
                          bool chartDerived,
                          const std::vector<TrafficField>& fields,
                          const std::string& station)
{
    if (outline.size() < 3 || !pointInPolygon(x, y, outline)) return false;
    if (chartDerived) return true;
    // Circle fallback: keep nearest-field ownership so the wide radius does not
    // claim a neighbouring field's traffic. The traffic engine's own gate in
    // pointInArea() is unchanged.
    return pointInArea(x, y, fields, station, &outline, 0);
}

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
        reset();
        return out;
    }

    struct PoolItem {
        const Aircraft* ac = nullptr;
        std::string id;
        std::string name;
        double x = 0;
        double y = 0;
        double alt = 0;
        double spd = 0;
        double hdg = 0;
        double rate = 0;
    };

    // Vertical rate (ft/min) from the last few polls: a climb into the other
    // aircraft is the trend the vertical split has to see.
    auto track = [&](const std::string& id, const Aircraft& ac) {
        std::deque<Sample>& list = samples_[id];
        list.push_back({now, (double)ac.altitude});
        while (list.size() > 8) list.pop_front();
        while (list.size() > 2 && (DWORD)(now - list.front().at) > 12000) list.pop_front();
        double rate = 0;
        if (list.size() >= 2) {
            const double dt = (double)(now - list.front().at) / 1000.0;
            if (dt >= 1.5) {
                rate = ((double)ac.altitude - list.front().alt) / dt * 60.0;
                rate = std::max(-6000.0, std::min(6000.0, rate));
            }
        }
        return rate;
    };

    std::vector<PoolItem> pool;
    std::unordered_set<std::string> seen;
    pool.reserve(aircraft.size());
    for (const auto& ac : aircraft) {
        const std::string id = keyOf(ac);
        if (id.empty() || seen.count(id)) continue;
        seen.insert(id);
        if (ac.ground) {
            airborneFrames_[id] = 0;
        } else {
            airborneFrames_[id] = std::min(airborneFrames_[id] + 1, 1000);
        }
        const double rate = track(id, ac);
        if (ac.ground || airborneFrames_[id] < 2) continue;
        PoolItem item;
        item.ac = &ac;
        item.id = id;
        item.name = callsignOf(ac);
        item.x = ac.x;
        item.y = ac.y;
        item.alt = ac.altitude;
        item.spd = ac.speed;
        item.hdg = ac.heading;
        item.rate = rate;
        pool.push_back(std::move(item));
    }

    struct Candidate {
        const PoolItem* a = nullptr;
        const PoolItem* b = nullptr;
        std::string key;
        std::string pairKey;
        int altDiff = 0;
        double distNM = 0;
        double midX = 0;
        double midY = 0;
        double bearingAB = 0;
        Measure measure;
        bool isRA = false;
        bool inTrail = false;
        bool abeam = false;
        bool blockedAbove = false;
        bool separating = false;
    };

    std::vector<Candidate> candidates;
    std::unordered_set<std::string> currentSeen;
    for (size_t i = 0; i < pool.size(); ++i) {
        for (size_t j = i + 1; j < pool.size(); ++j) {
            const PoolItem& a = pool[i];
            const PoolItem& b = pool[j];
            const int altDiff = std::abs(whole(a.alt) - whole(b.alt));
            if (altDiff > TA_ALT_FT) continue;

            const double dx = a.x - b.x;
            const double dy = a.y - b.y;
            const double distNM = std::hypot(dx, dy) / NM;
            if (distNM > TA_RANGE_NM) continue;

            const double midX = (a.x + b.x) / 2.0;
            const double midY = (a.y + b.y) / 2.0;
            if (!pointInArea(midX, midY, fields, airport, sector, scope)) continue;
            // Both aircraft must belong to the selected airspace, not just
            // their midpoint: one aircraft outside cannot borrow a neighbour's
            // scope for its alert.
            if (!pointInArea(a.x, a.y, fields, airport, sector, scope)
                || !pointInArea(b.x, b.y, fields, airport, sector, scope)) continue;

            const double bearingAB = bearingTo(a.x, a.y, b.x, b.y);
            const Measure measure = pairMeasure(distNM, bearingAB, a.hdg, b.hdg, a.spd, b.spd);
            const bool separating = measure.closingKt <= 0;
            if (separating && distNM > RA_CLOSE_NM) continue;

            const bool isTA = distNM <= TA_CLOSE_NM
                || (measure.hasTcpa && measure.tcpa <= TA_HORIZON_SEC && measure.cpaNM < TA_CPA_NM);
            if (!isTA) continue;

            const std::string pairKey = a.id < b.id ? a.id + "-vs-" + b.id : b.id + "-vs-" + a.id;
            const std::string key = "traffic-" + pairKey;
            currentSeen.insert(key);

            // Two-cycle confirmation: one bad frame can never card a pair.
            if (!previousSeen_.count(key)) {
                pendingRa_.erase(key);
                continue;
            }

            // Vertical trend: a pair that runs out of height separation within
            // 15 s is an Alert even while the gap still looks wide.
            const double rateDiff = a.rate - b.rate;
            const bool verticalClosing = (a.alt >= b.alt ? -rateDiff : rateDiff) >= 300;
            const double verticalTau = verticalClosing && std::fabs(rateDiff) > 0
                ? (altDiff / std::fabs(rateDiff)) * 60.0
                : INF;

            const bool bothHaveRealSpeed = a.spd >= 30 && b.spd >= 30;
            const bool nearAirportAtLowSpeed = (a.spd < 60 && b.spd < 60)
                && (nearAnyAirport(a.x, a.y, fields, 0.5) || nearAnyAirport(b.x, b.y, fields, 0.5));
            const bool wasRa = raHeld_.count(pairKey) > 0;

            const bool altCapture = altDiff <= RA_ALT_FT || verticalTau <= VERTICAL_TAU_S;
            const bool altKeep = altDiff <= RA_KEEP_ALT_FT || verticalTau <= VERTICAL_KEEP_TAU_S;
            const bool horizCapture = distNM <= RA_CLOSE_NM
                || (measure.hasTcpa && measure.tcpa <= RA_HORIZON_SEC && measure.cpaNM < RA_CPA_NM);
            const bool horizKeep = distNM <= RA_KEEP_CLOSE_NM
                || (measure.hasTcpa && measure.tcpa <= RA_KEEP_HORIZON_SEC && measure.cpaNM < RA_KEEP_CPA_NM);

            const bool eligible = bothHaveRealSpeed && !nearAirportAtLowSpeed
                && !(separating && distNM > ACUTE_NM);
            const bool isRA = eligible && ((altCapture && horizCapture) || (wasRa && altKeep && horizKeep));

            // In trail on one track, or side by side on parallel tracks.
            const double offA = angleDiff(bearingAB, a.hdg);
            const double offB = angleDiff(bearingAB + 180.0, b.hdg);
            const bool sameCourse = angleDiff(a.hdg, b.hdg) <= 25;
            const bool trailB = offA <= TRAIL_DEG && offB >= 180 - TRAIL_DEG;
            const bool trailA = offA >= 180 - TRAIL_DEG && offB <= TRAIL_DEG;
            const bool inTrail = sameCourse && (trailA || trailB);
            const bool abeam = sameCourse
                && offA >= ABEAM_MIN_DEG && offA <= ABEAM_MAX_DEG
                && offB >= ABEAM_MIN_DEG && offB <= ABEAM_MAX_DEG;

            // "Clear above": is the climb the higher aircraft would make
            // blocked by somebody else? Then the split reverses.
            bool blockedAbove = false;
            if (!isRA || altDiff >= RA_ALT_FT) {
                const PoolItem& high = a.alt >= b.alt ? a : b;
                for (const auto& other : pool) {
                    if (other.id == a.id || other.id == b.id) continue;
                    const double hd = std::hypot(other.x - high.x, other.y - high.y) / NM;
                    if (hd > CLEAR_ABOVE_NM) continue;
                    if (other.alt > high.alt + 300 && other.alt <= high.alt + CLEAR_ABOVE_FT) {
                        blockedAbove = true;
                        break;
                    }
                }
            }

            Candidate cand;
            cand.a = &a;
            cand.b = &b;
            cand.key = key;
            cand.pairKey = pairKey;
            cand.altDiff = altDiff;
            cand.distNM = distNM;
            cand.midX = midX;
            cand.midY = midY;
            cand.bearingAB = bearingAB;
            cand.measure = measure;
            cand.isRA = isRA;
            cand.inTrail = inTrail;
            cand.abeam = abeam;
            cand.blockedAbove = blockedAbove;
            cand.separating = separating;
            candidates.push_back(std::move(cand));
        }
    }

    // Worst first: an Alert before an Advisory, then the closer pair. The
    // arbiter below relies on this order.
    std::sort(candidates.begin(), candidates.end(), [](const Candidate& x, const Candidate& y) {
        if (x.isRA != y.isRA) return x.isRA && !y.isRA;
        if (std::fabs(x.distNM - y.distNM) > 1e-9) return x.distNM < y.distNM;
        return x.key < y.key;
    });

    std::unordered_map<std::string, std::string> committed;
    for (const auto& cand : candidates) {
        const PoolItem& a = *cand.a;
        const PoolItem& b = *cand.b;
        const int clockA = clockOf(cand.bearingAB, a.hdg);
        const int clockB = clockOf(cand.bearingAB + 180.0, b.hdg);

        // The Alert has to hold for 1.2 s before it is called out.
        std::string tier = cand.isRA ? "RA" : "TA";
        PairState& state = pairs_[cand.key];
        if (cand.isRA) {
            if (state.raSince == 0) state.raSince = now;
            if ((DWORD)(now - state.raSince) < RA_CONFIRM_MS) tier = "TA";
        } else {
            state.raSince = 0;
            pendingRa_.erase(cand.key);
        }
        if (tier == "RA") raHeld_.insert(cand.pairKey);
        else if (!cand.isRA) raHeld_.erase(cand.pairKey);

        PlanInput input;
        input.nameA = a.name;
        input.nameB = b.name;
        input.headingA = a.hdg;
        input.headingB = b.hdg;
        input.altitudeA = (int)std::lround(a.alt);
        input.altitudeB = (int)std::lround(b.alt);
        input.clockA = clockA;
        input.clockB = clockB;
        input.distanceNM = cand.distNM;
        input.altDiff = cand.altDiff;
        input.speedA = a.spd;
        input.speedB = b.spd;
        input.hasBearing = true;
        input.bearingAB = cand.bearingAB;
        input.rateA = a.rate;
        input.rateB = b.rate;
        input.vertical = tier == "RA";
        input.inTrail = cand.inTrail;
        input.abeam = cand.abeam;
        input.separating = tier != "RA" && cand.separating;
        input.blockedAbove = cand.blockedAbove;
        input.hasOthers = true;
        input.xA = a.x; input.yA = a.y; input.xB = b.x; input.yB = b.y;
        input.closingKt = cand.measure.closingKt;
        input.tcpa = cand.measure.tcpa;
        input.hasTcpa = cand.measure.hasTcpa;
        for (const auto& other : pool) {
            if (other.id == a.id || other.id == b.id) continue;
            input.others.push_back({other.x, other.y, other.alt});
        }

        Plan plan = pairPlan(input);

        // 8.8.0: do not change the decision type while the situation is
        // unchanged. A pair answered in height stays in height (the altitudes
        // are recomputed), and a pair answered with headings stays on headings
        // while turning still works. Urgent cases always win.
        auto latched = families_.find(cand.pairKey);
        if (latched != families_.end() && !plan.urgent
            && !quietPlanKind(plan.kind)) {
            const std::string family = planFamily(plan);
            if (family != latched->second) {
                PlanInput stable = input;
                if (latched->second == "horizontal") {
                    const bool turnOk = turnIsPossible(cand.distNM, cand.measure.closingKt,
                                                       cand.measure.hasTcpa, cand.measure.tcpa);
                    if (turnOk) {
                        stable.preferTurn = true;
                        plan = pairPlan(stable);
                    }
                } else {
                    stable.preferVertical = true;
                    plan = pairPlan(stable);
                }
            }
        }

        // A pair that is only passing (already opening) or abeam (parallel
        // tracks) is not a conflict: no card, no tone, no voice - the ring and
        // the alert row are enough.
        if (tier == "TA" && (plan.kind == "passing" || plan.kind == "abeam")) tier = "PROXIMITY";

        // The arbiter: this aircraft already has a vertical manoeuvre from a
        // worse pair, so it holds its level here and the other aircraft takes
        // the whole avoidance.
        bool holdA = false;
        bool holdB = false;
        auto committedA = committed.find(a.id);
        if (committedA != committed.end()
            && (committedA->second == "up" || committedA->second == "down")) {
            const std::string direction = moveDirection(verbFor(plan, true));
            if (!direction.empty() && direction != committedA->second) holdA = true;
        }
        auto committedB = committed.find(b.id);
        if (committedB != committed.end()
            && (committedB->second == "up" || committedB->second == "down")) {
            const std::string direction = moveDirection(verbFor(plan, false));
            if (!direction.empty() && direction != committedB->second) holdB = true;
        }
        if ((plan.kind == "vertical" || plan.kind == "search") && (holdA || holdB)) {
            PlanInput held = input;
            held.holdA = holdA;
            held.holdB = holdB;
            plan = pairPlan(held);
        }
        if (!quietPlanKind(plan.kind)) families_[cand.pairKey] = planFamily(plan);

        for (const auto& move : plan.moves) {
            const std::string& id = move.a ? a.id : b.id;
            const std::string direction = moveDirection(move.verb);
            if (direction == "other") continue;
            auto it = committed.find(id);
            if (it == committed.end() || it->second == "level") committed[id] = direction;
        }

        // The sentence is recomputed every poll: the tier and the kind are what
        // stay stable (see the RA hold above), the distance and the resulting
        // closest approach must not be frozen at the moment of detection.
        const std::string adviceText = plan.text;

        double minSepNm = cand.distNM;
        auto previousMin = minSep_.find(cand.key);
        if (previousMin != minSep_.end()) {
            minSepNm = std::min(previousMin->second.first, minSepNm);
        }
        minSep_[cand.key] = {minSepNm, (double)cand.altDiff};

        const bool acute = tier == "RA" && (cand.distNM <= ACUTE_NM
            || (cand.measure.hasTcpa && cand.measure.tcpa <= 15 && cand.measure.cpaNM < 0.3));

        // The nudge: per pair, with a floor across pairs.
        const DWORD repeatMs = plan.urgent ? URGENT_NUDGE_REPEAT_MS : NUDGE_REPEAT_MS;
        const DWORD gapMs = plan.urgent ? URGENT_NUDGE_GAP_MS : NUDGE_GAP_MS;
        bool nudge = false;
        if (tier != "PROXIMITY" && !dismissed.count(cand.key)
            && (state.lastNudge == 0 || (DWORD)(now - state.lastNudge) >= repeatMs)
            && (lastNudgeAt_ == 0 || (DWORD)(now - lastNudgeAt_) >= gapMs)) {
            state.lastNudge = now;
            lastNudgeAt_ = now;
            nudge = true;
        }

        // The trend is what a controller acts on: a range with no trend says
        // nothing about whether the pair is getting worse.
        // "opening" is only the truth when the range really grows: a 3 kt
        // closure used to be printed as "opening".
        std::string trend = (cand.measure.closingKt > 0.5
            ? "closing " + std::to_string(std::max(1, whole(cand.measure.closingKt))) + " kt"
            : std::string("opening"))
            + ", CPA " + oneDecimal(cand.measure.cpaNM) + " NM"
            + (cand.measure.hasTcpa ? " in " + std::to_string(whole(cand.measure.tcpa)) + " s" : "");
        // Short card: the other aircraft's clock and range, the trend, then the
        // instruction. The reverse clock and the historical minimum separation
        // made the card longer without changing the next action.
        // The reference aircraft stays on the card: "1 o'clock" alone does not
        // say whose clock. "of <own callsign>" is the shortest way to say it.
        const std::string contact = b.name + " " + std::to_string(clockA) + " o'clock of " + a.name;
        const bool verticalAdvice = plan.text.rfind("VERTICAL:", 0) == 0
            || plan.text.rfind("Vertical:", 0) == 0;
        const std::string lead = tier == "RA"
            ? (plan.urgent ? "No turn time. " : (verticalAdvice ? "" : "Resolve: "))
            : tier == "PROXIMITY" ? "" : (verticalAdvice ? "" : "Suggest: ");

        TrafficConflict conflict;
        conflict.key = cand.key;
        conflict.ownKey = a.id;
        conflict.otherKey = b.id;
        conflict.ownCallsign = a.name;
        conflict.otherCallsign = b.name;
        conflict.title = tier == "RA" ? "TRAFFIC ALERT - CONVERGING"
            : tier == "PROXIMITY" ? "TRAFFIC - PASSING" : "TRAFFIC - CLOSE";
        conflict.detail = tier == "PROXIMITY"
            ? contact + ". " + adviceText
            : contact + ", " + oneDecimal(cand.distNM) + " NM, " + std::to_string(cand.altDiff)
                + " ft. " + trend + ". " + lead + adviceText;
        conflict.advice = adviceText;
        conflict.kind = plan.kind;
        conflict.critical = tier == "RA";
        conflict.urgent = plan.urgent;
        conflict.acute = acute;
        conflict.isNew = previousActive_.count(cand.key) == 0;
        conflict.midX = cand.midX;
        conflict.midY = cand.midY;
        conflict.distanceNm = cand.distNM;
        conflict.altDiffFt = cand.altDiff;
        conflict.clock12 = clockA;
        conflict.clock21 = clockB;
        conflict.closingKt = cand.measure.closingKt;
        conflict.cpaNm = cand.measure.cpaNM;
        conflict.tcpaSec = cand.measure.hasTcpa ? cand.measure.tcpa : -1;
        conflict.minSepNm = minSepNm;
        conflict.nudge = nudge;
        if (tier == "RA" && !state.alerted) {
            state.alerted = true;
            conflict.alertSound = true;
        } else if (tier != "RA") {
            state.alerted = false;
        }
        out.push_back(std::move(conflict));
    }

    previousSeen_ = currentSeen;
    previousActive_.clear();
    for (const auto& conflict : out) previousActive_.insert(conflict.key);

    // A pair that separated forgets everything about itself, so the next one
    // starts clean.
    for (auto it = pairs_.begin(); it != pairs_.end();) {
        if (!currentSeen.count(it->first)) it = pairs_.erase(it);
        else ++it;
    }
    for (auto it = minSep_.begin(); it != minSep_.end();) {
        if (!currentSeen.count(it->first)) it = minSep_.erase(it);
        else ++it;
    }
    for (auto it = pendingRa_.begin(); it != pendingRa_.end();) {
        if (!currentSeen.count(it->first)) it = pendingRa_.erase(it);
        else ++it;
    }
    for (auto it = raHeld_.begin(); it != raHeld_.end();) {
        if (!currentSeen.count("traffic-" + *it)) it = raHeld_.erase(it);
        else ++it;
    }
    for (auto it = families_.begin(); it != families_.end();) {
        if (!currentSeen.count("traffic-" + it->first)) it = families_.erase(it);
        else ++it;
    }
    // Tracks for aircraft that left the feed must not live forever.
    for (auto it = samples_.begin(); it != samples_.end();) {
        if (!seen.count(it->first)
            || (it->second.empty() || (DWORD)(now - it->second.back().at) > 30000)) {
            it = samples_.erase(it);
        } else {
            ++it;
        }
    }
    for (auto it = airborneFrames_.begin(); it != airborneFrames_.end();) {
        if (!seen.count(it->first)) it = airborneFrames_.erase(it);
        else ++it;
    }
    return out;
}

namespace {

bool isAutoSquawk(const std::string& code)
{
    if (code.size() != 4) return false;
    for (char ch : code) {
        if (ch < '0' || ch > '7') return false;
    }
    if (code[0] == '7' || code[0] == '1') return false;
    return code != "7500" && code != "7600" && code != "7700";
}

} // namespace

std::string nextAutoSquawk(const std::unordered_set<std::string>& used)
{
    static const char firsts[] = "023456";
    for (char first : std::string(firsts)) {
        for (int n = 0; n < 512; ++n) {
            char buffer[8];
            std::snprintf(buffer, sizeof buffer, "%c%c%c%c", first,
                          '0' + ((n >> 6) & 7), '0' + ((n >> 3) & 7), '0' + (n & 7));
            std::string code(buffer);
            if (!isAutoSquawk(code)) continue;
            if (!used.count(code)) return code;
        }
    }
    return {};
}

// Item 12: the same code the website derives for this aircraft key. The web
// (src/squawkAssign.js autoSquawkForKey) hashes the upper-cased key with
// FNV-1a and draws digits from an LCG; this is the identical integer maths.
std::string autoSquawkForKey(const std::string& rawKey, const std::unordered_set<std::string>& used)
{
    std::string text = atc::trim(rawKey);
    for (char& ch : text) ch = (char)std::toupper((unsigned char)ch);
    std::uint32_t hash = 0x811c9dc5u;
    for (unsigned char c : text) {
        hash ^= (std::uint32_t)c;
        hash *= 0x01000193u;
    }
    std::uint32_t state = hash ? hash : 1u;
    static const char firsts[] = "023456";
    static const char all[] = "01234567";
    for (int attempt = 0; attempt < 128; ++attempt) {
        state = state * 1664525u + 1013904223u;
        char code[5];
        code[0] = firsts[(std::uint32_t)(((std::uint64_t)state * 6u) >> 32)];
        for (int d = 1; d < 4; ++d) {
            state = state * 1664525u + 1013904223u;
            code[d] = all[(std::uint32_t)(((std::uint64_t)state * 8u) >> 32)];
        }
        code[4] = '\0';
        std::string out(code);
        if (isAutoSquawk(out) && !used.count(out)) return out;
    }
    return nextAutoSquawk(used);
}

void assignAutoSquawks(std::vector<Aircraft>& aircraft,
                       std::unordered_map<std::string, std::string>& assigned)
{
    std::unordered_set<std::string> live;
    for (const auto& ac : aircraft) {
        const std::string key = ac.key.empty() ? ac.callsign : ac.key;
        if (!key.empty()) live.insert(key);
    }
    for (auto it = assigned.begin(); it != assigned.end();) {
        if (!live.count(it->first)) it = assigned.erase(it);
        else ++it;
    }
    std::unordered_set<std::string> used;
    for (auto& ac : aircraft) {
        if (!ac.squawk.empty()) used.insert(ac.squawk);
    }
    std::vector<std::string> pending;
    for (auto& ac : aircraft) {
        const std::string key = ac.key.empty() ? ac.callsign : ac.key;
        if (key.empty()) continue;
        if (!ac.squawk.empty()) {
            // The feed or the board owns this code; drop any stale auto mark.
            auto it = assigned.find(key);
            if (it != assigned.end() && it->second != ac.squawk) assigned.erase(it);
            continue;
        }
        auto kept = assigned.find(key);
        if (kept != assigned.end() && isAutoSquawk(kept->second) && !used.count(kept->second)) {
            ac.squawk = kept->second;
            used.insert(ac.squawk);
            continue;
        }
        if (kept != assigned.end()) assigned.erase(kept);
        pending.push_back(key);
    }
    // Item 12: stable sorted order, deterministic per-key code - identical to
    // the website's pending.sort() + autoSquawkForKey(id, used).
    std::sort(pending.begin(), pending.end());
    for (const auto& key : pending) {
        const std::string fresh = autoSquawkForKey(key, used);
        if (fresh.empty()) continue;
        assigned[key] = fresh;
        used.insert(fresh);
        for (auto& ac : aircraft) {
            const std::string k = ac.key.empty() ? ac.callsign : ac.key;
            if (k == key && ac.squawk.empty()) { ac.squawk = fresh; break; }
        }
    }
}

void TrafficEngine::reset()
{
    airborneFrames_.clear();
    samples_.clear();
    previousSeen_.clear();
    previousActive_.clear();
    raHeld_.clear();
    minSep_.clear();
    pendingRa_.clear();
    pairs_.clear();
    families_.clear();
    lastNudgeAt_ = 0;
}

} // namespace atc
