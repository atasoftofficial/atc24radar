#pragma once

// ATASOFT 9.1.3: shared go-around rule, mirrored by src/goAroundRule.js.
// Both conditions must happen in order:
//   1. steep descent: VS <= -1200 ft/min;
//   2. then a climb of at least +500 ft above the lowest altitude after it.
namespace goaround {
inline constexpr double kMinDescentFpm = 1200.0;
inline constexpr double kMinRiseFt = 500.0;

inline bool isSteepDescent(double fpm) {
    return fpm <= -kMinDescentFpm;
}

inline bool isRise(double riseFt) {
    return riseFt >= kMinRiseFt;
}

inline bool isReversal(bool steepDescentSeen, double riseFt) {
    return steepDescentSeen && isRise(riseFt);
}

// Stateful per-aircraft tracker shared by the Windows approach watcher.
struct Tracker {
    bool steepDescent = false;
    bool hasMinAltitude = false;
    double minAltitude = 0.0;

    bool confirmed(double altitude) const {
        return hasMinAltitude && isReversal(steepDescent, altitude - minAltitude);
    }

    bool observe(double altitude, double fpm) {
        if (isSteepDescent(fpm)) {
            if (!steepDescent) {
                steepDescent = true;
                minAltitude = altitude;
                hasMinAltitude = true;
            } else if (!hasMinAltitude || altitude < minAltitude) {
                minAltitude = altitude;
                hasMinAltitude = true;
            }
        } else if (steepDescent && (!hasMinAltitude || altitude < minAltitude)) {
            minAltitude = altitude;
            hasMinAltitude = true;
        }
        return confirmed(altitude);
    }

    void reset() {
        steepDescent = false;
        hasMinAltitude = false;
        minAltitude = 0.0;
    }
};
} // namespace goaround
