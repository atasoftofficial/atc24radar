#pragma once

#include "client.h"

#include <windows.h>

#include <cctype>
#include <deque>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace atc {

// One airport centre, in the same world units the scope uses.
struct TrafficField {
    std::string code;
    double x = 0;
    double y = 0;
};

// The same nearest-field-then-sector rule the traffic engine uses, exposed for
// every other traffic alert (speed, dive, emergency, flight plan) so sound and
// the notification box always share one airspace scope.
bool trafficPointInScope(double x, double y, const std::vector<TrafficField>& fields,
                         const std::string& station,
                         const std::vector<std::pair<float, float>>* sector,
                         int alertScope);

// Airspace entry/exit membership for the selected field. The chart-drawn
// polygon is authoritative even when another field's centre is closer (Tokyo
// ITKO and Saba IDCS overlap); only the circle fallback applies the nearest-
// field ownership rule used by traffic alerts.
bool airspacePointInScope(double x, double y,
                          const std::vector<std::pair<float, float>>& outline,
                          bool chartDerived,
                          const std::vector<TrafficField>& fields,
                          const std::string& station);

// ATASOFT v10.0.0: unique automatic squawk assignment for every aircraft on
// the scope (the same rule as src/squawkAssign.js): four octal digits, first
// digit never 7 or 1, never a reserved emergency code, never duplicated. An
// existing feed or board squawk is always kept.
std::string nextAutoSquawk(const std::unordered_set<std::string>& used);
// Deterministic per-aircraft code (FNV-1a + LCG) mirroring src/squawkAssign.js.
std::string autoSquawkForKey(const std::string& key, const std::unordered_set<std::string>& used);
void assignAutoSquawks(std::vector<Aircraft>& aircraft,
                       std::unordered_map<std::string, std::string>& assigned);

// The filed-plan alert positions: CTR, TWR and GND only. APP never gets a
// filed-plan card or voice (the same rule as src/fplAlerts.js).
inline bool isFplAlertPosition(const std::string& position)
{
    std::string code;
    code.reserve(position.size());
    for (unsigned char ch : position) code.push_back((char)std::toupper(ch));
    return code == "CTR" || code == "TWR" || code == "GND";
}

// A live pair warning, reconciled on every poll. The title and detail use the
// website's own wording (src/trafficEngine.js), so the native card says the
// same thing as the browser card.
struct TrafficConflict {
    std::string key;
    std::string ownKey;
    std::string otherKey;
    std::string ownCallsign;
    std::string otherCallsign;
    std::string title;
    std::string detail;
    // The resolution sentence alone (no position/trend), so the voice can read
    // just the instruction.
    std::string advice;
    // turn | vertical | spacing | abeam | passing - the kind of manoeuvre the
    // sentence gives.
    std::string kind;
    bool critical = false;
    // Inside 0.2 NM, or a closest approach inside 0.3 NM within 15 s. The
    // card ring is drawn stronger and the nudge repeats faster.
    bool acute = false;
    // Both fast, no turn time left: BOTH aircraft are told to move vertically
    // and the scope reads that sentence out.
    bool urgent = false;
    bool isNew = false;
    bool nudge = false;
    bool alertSound = false;
    double midX = 0;
    double midY = 0;
    double distanceNm = 0;
    int altDiffFt = 0;
    int clock12 = 12;
    int clock21 = 12;
    // Trend, for the card and the log: positive closing speed, the closest
    // point of approach and the time to it (-1 when already opening).
    double closingKt = 0;
    double cpaNm = 0;
    double tcpaSec = -1;
    // Smallest range seen while the pair stayed active.
    double minSepNm = 0;
};

// Map geometry for an active pair. It is kept separately from the card so a
// closed card or a pop-up setting cannot remove the warning from the scope.
struct TrafficMarker {
    std::string key;
    double midX = 0;
    double midY = 0;
    bool critical = false;
    bool acute = false;
    DWORD at = 0;
};

struct TrafficCard {
    std::string key;
    std::string title;
    std::string detail;
    bool critical = false;
    double midX = 0;
    double midY = 0;
    DWORD at = 0;
};

// The website's traffic engine (src/trafficEngine.js + src/trafficAdvice.js),
// ported one-to-one:
//   * two consecutive airborne frames before an aircraft can pair;
//   * per-aircraft trend kept here: vertical rate (ft/min), so a climb into
//     the other aircraft can be seen;
//   * a quiet Traffic Advisory inside 1 NM or a <=45 s CPA below 1 NM;
//   * a Traffic Alert only with both speeds >= 30 kt, not a slow pair near an
//     airport, and the capture/keep windows from the web engine (300/450 ft,
//     0.35/0.5 NM, CPA 0.45/0.6 NM, 30/38 s, vertical tau 15/22 s);
//   * a third PROXIMITY tier for a pair that is already opening inside
//     0.35 NM: a quiet card, no tone;
//   * the Alert must hold for 1.2 s and the pair must appear on two cycles;
//   * scope: this station (nearest field within 25 NM), all stations, or off;
//   * per-pair 10 s nudge, 6 s across pairs (5 s / 3 s for an acute pair),
//     and dismissed pairs stay quiet until they separate;
//   * one manoeuvre per aircraft per poll (the arbiter); the sentence is
//     recomputed every poll, because its distance must not be frozen;
//   * a resolution on every card: a turn only when the closure leaves time
//     for it, otherwise a climb/descend split - and when there is no time at
//     all, both aircraft move vertically, in capitals, and the scope speaks it.
class TrafficEngine {
public:
    std::vector<TrafficConflict> update(const std::vector<Aircraft>& aircraft,
                                        const std::vector<TrafficField>& fields,
                                        const std::string& airport,
                                        const std::vector<std::pair<float, float>>* sector,
                                        int scope,
                                        DWORD now,
                                        const std::unordered_set<std::string>& dismissed);

    void reset();

private:
    struct Sample {
        DWORD at = 0;
        double alt = 0;
    };

    struct PairState {
        DWORD raSince = 0;
        DWORD lastNudge = 0;
        bool alerted = false;
    };

    std::unordered_map<std::string, int> airborneFrames_;
    std::unordered_map<std::string, std::deque<Sample>> samples_;
    std::unordered_set<std::string> previousSeen_;
    std::unordered_set<std::string> previousActive_;
    std::unordered_set<std::string> raHeld_;
    std::unordered_map<std::string, std::pair<double, double>> minSep_;
    std::unordered_map<std::string, DWORD> pendingRa_;
    std::unordered_map<std::string, PairState> pairs_;
    // pair key -> "vertical" | "horizontal": the answer type is kept while the
    // conflict lasts, so the card does not flip between height and heading.
    std::unordered_map<std::string, std::string> families_;
    DWORD lastNudgeAt_ = 0;
};

} // namespace atc
