#pragma once

#include "client.h"

#include <windows.h>

#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace atc {

// One airport centre, in the same world units the scope uses.
struct TrafficField {
    std::string code;
    double x = 0;
    double y = 0;
};

// A live pair warning, reconciled on every poll. The title and detail use the
// website's own wording (src/emergency.js), so the native card says the same
// thing as the browser card.
struct TrafficConflict {
    std::string key;
    std::string ownKey;
    std::string otherKey;
    std::string ownCallsign;
    std::string otherCallsign;
    std::string title;
    std::string detail;
    // The resolution in the same words the website card uses: a turn away from
    // the other aircraft outside 1 NM, a vertical split inside it.
    std::string advice;
    bool critical = false;
    // Inside 0.2 NM, or a closest approach inside 0.3 NM within 15 s.
    bool acute = false;
    bool isNew = false;
    bool nudge = false;
    bool alertSound = false;
    double midX = 0;
    double midY = 0;
    double distanceNm = 0;
    int altDiffFt = 0;
    int clock12 = 12;
    int clock21 = 12;
};

// Map geometry for an active pair. It is kept separately from the card so a
// closed card or a pop-up setting cannot remove the warning from the scope.
struct TrafficMarker {
    std::string key;
    double midX = 0;
    double midY = 0;
    bool critical = false;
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

// The website's two-tier TCAS engine (emergency.js v2), ported one-to-one:
//   * two consecutive airborne frames before an aircraft can pair;
//   * a quiet Traffic Advisory inside 1 NM or a <=45 s CPA below 1 NM;
//   * a Traffic Alert only with both speeds >= 30 kt, not a slow pair near an
//     airport, <=300 ft, and either <=0.35 NM or a <=30 s CPA below 0.45 NM;
//   * the Alert must hold for 1.2 s and the pair must appear on two cycles;
//   * scope: this station (nearest field within 25 NM), all stations, or off;
//   * per-pair 10 s nudge, 6 s across pairs (5 s / 3 s for an acute pair),
//     and dismissed pairs stay quiet until they separate;
//   * a resolution on every card: turn away from the other aircraft outside
//     1 NM, climb/descend split inside it (see resolutionAdvice below).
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
    struct PairState {
        DWORD raSince = 0;
        DWORD lastNudge = 0;
        bool alerted = false;
    };

    std::unordered_map<std::string, int> airborneFrames_;
    std::unordered_set<std::string> previousPairs_;
    std::unordered_set<std::string> previousActive_;
    std::unordered_map<std::string, PairState> pairs_;
    DWORD lastNudgeAt_ = 0;
};

} // namespace atc
