// ATASOFT 9.1.0 - B6 emergency mode data for the Windows app.
//
// Same codes, labels, checklist steps and wording as src/emergencyMode.js.
// Header-only so both app.cpp (detection) and shell.cpp (drawing) read one
// table; tools/verify-emergency-mode.mjs checks it against the web source.
#pragma once

#include <string>

namespace atc {

struct EmergencyModeDefinition {
    const char* code;
    const char* label;
    const char* steps[5];
    int stepCount;
};

inline const EmergencyModeDefinition* emergencyModeFor(const std::string& code) {
    static const EmergencyModeDefinition k7700 = {
        "7700", "General Emergency",
        {
            "Confirm squawk 7700 and the callsign on the scope.",
            "Clear the frequency for the crew.",
            "Ask intentions, souls on board, fuel and endurance.",
            "Vector to the nearest suitable airport and give priority.",
            "Notify Approach, Tower and emergency services; keep traffic clear.",
        },
        5,
    };
    static const EmergencyModeDefinition k7600 = {
        "7600", "Radio Failure",
        {
            "Attempt contact on the current and backup frequencies.",
            "Check light-gun, route and level compliance.",
            "Keep traffic clear and expect a NORDO aircraft.",
            "Vector to a suitable airport and watch for the published route.",
        },
        4,
    };
    static const EmergencyModeDefinition k7500 = {
        "7500", "Unlawful Interference",
        {
            "Do not alarm the crew; acknowledge discreetly.",
            "Follow the security checklist and notify the supervisor.",
            "Keep other traffic clear; do not query intentions openly.",
            "Coordinate with Approach, Tower and emergency services.",
        },
        4,
    };
    if (code == "7700") return &k7700;
    if (code == "7600") return &k7600;
    if (code == "7500") return &k7500;
    return nullptr;
}

inline std::string emergencyCodeFor(bool emergencyFlag, const std::string& squawk) {
    std::string digits;
    for (char c : squawk) if (c >= '0' && c <= '9') digits += c;
    if (digits.size() == 3) digits = "0" + digits;
    if (digits.size() == 4 && emergencyModeFor(digits)) return digits;
    if (emergencyFlag) return "7700";
    return {};
}

} // namespace atc
