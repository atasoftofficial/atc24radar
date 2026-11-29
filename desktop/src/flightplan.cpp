#include "flightplan.h"

#include <cctype>
#include <sstream>

namespace atc {

namespace {
std::string upperCopy(std::string value) {
    for (char& c : value) c = (char)std::toupper((unsigned char)c);
    return value;
}

std::string threeDigits(const std::string& value) {
    if (value.empty()) return {};
    try {
        const int n = std::stoi(value);
        if (n < 1 || n > 450) return {};
        char buffer[8];
        std::snprintf(buffer, sizeof(buffer), "%03d", n);
        return buffer;
    } catch (...) {
        return {};
    }
}

bool onlyDigits(const std::string& value) {
    if (value.empty()) return false;
    for (unsigned char c : value) {
        if (!std::isdigit(c)) return false;
    }
    return true;
}

std::string airportValue(const PlannerAirport* airport, const std::string& code, bool ident) {
    if (!airport) return {};
    return ident ? code : plannerAirportName(airport);
}

std::string routeString(const FlightPlanDraft& draft, const PlannerAirport* dep,
                        const PlannerAirport* arr) {
    std::vector<std::string> tokens;
    const std::string depCode = upperCopy(trim(draft.depIcao));
    const std::string arrCode = upperCopy(trim(draft.arrIcao));
    const std::string depRwy = upperCopy(trim(draft.depRunway));
    const std::string arrRwy = upperCopy(trim(draft.arrRunway));
    if (dep && !depCode.empty()) {
        tokens.push_back(depCode);
        if (plannerHasRunway(dep, depRwy)) tokens.push_back("RWY" + depRwy);
    }
    for (const auto& raw : draft.fixes) {
        const std::string fix = upperCopy(trim(raw));
        if (!fix.empty()) tokens.push_back(fix);
    }
    if (arr && !arrCode.empty()) {
        tokens.push_back(arrCode);
        if (plannerHasRunway(arr, arrRwy)) tokens.push_back("RWY" + arrRwy);
    }
    std::string out;
    for (const auto& token : tokens) {
        if (!out.empty()) out += ' ';
        out += token;
    }
    return out;
}
} // namespace

std::string normalizeFlightLevel(const std::string& value) {
    std::string raw = upperCopy(trim(value));
    if (raw.rfind("FL", 0) == 0) raw = trim(raw.substr(2));
    if (raw == "ANY") return "any";
    if (raw == "VFR" || raw == "IFR" || raw == "SVFR") return raw;

    // Block level, e.g. 010-020, accepted by the network feed.
    const auto dash = raw.find('-');
    if (dash != std::string::npos) {
        const std::string low = trim(raw.substr(0, dash));
        const std::string high = trim(raw.substr(dash + 1));
        if (onlyDigits(low) && onlyDigits(high)) {
            const std::string low3 = threeDigits(low);
            const std::string high3 = threeDigits(high);
            if (!low3.empty() && !high3.empty() && std::stoi(low3) < std::stoi(high3)) {
                return low3 + "-" + high3;
            }
        }
        return {};
    }

    // The feed also contains "Below 030" and "At or Below 020". Keep that
    // wording rather than pretending it is a single cruise level.
    const std::string atOr = "AT OR ";
    for (const std::string& prefix : {std::string("BELOW "), std::string("ABOVE "), atOr + "BELOW ", atOr + "ABOVE "}) {
        if (raw.rfind(prefix, 0) == 0) {
            const std::string digits = threeDigits(trim(raw.substr(prefix.size())));
            if (digits.empty()) return {};
            std::string word = lower(prefix);
            if (!word.empty()) word[0] = (char)std::toupper((unsigned char)word[0]);
            return word + digits;
        }
    }

    if (!onlyDigits(raw)) return {};
    return threeDigits(raw);
}

FlightPlanResult validateFlightPlan(const FlightPlanDraft& draft) {
    FlightPlanResult result;
    const std::string ingame = trim(draft.ingameCallsign);
    const std::string callsign = trim(draft.callsign);
    const std::string roblox = trim(draft.robloxName);
    const std::string aircraft = trim(draft.aircraft);
    const std::string rules = upperCopy(trim(draft.flightRules));
    const std::string depCode = upperCopy(trim(draft.depIcao));
    const std::string arrCode = upperCopy(trim(draft.arrIcao));
    const std::string depRwy = upperCopy(trim(draft.depRunway));
    const std::string arrRwy = upperCopy(trim(draft.arrRunway));
    const PlannerAirport* dep = findPlannerAirport(depCode);
    const PlannerAirport* arr = findPlannerAirport(arrCode);
    const std::string level = normalizeFlightLevel(draft.flightLevel);

    auto error = [&](std::string message) { result.errors.push_back(std::move(message)); };
    if (ingame.empty()) error("In-game callsign is required.");
    else if (ingame.size() > 24) error("In-game callsign must be 24 characters or fewer.");
    if (callsign.empty()) error("Flight-plan callsign is required.");
    else if (callsign.size() > 24) error("Flight-plan callsign must be 24 characters or fewer.");
    if (roblox.empty()) error("Roblox / in-game name is required.");
    else if (roblox.size() > 32) error("Roblox name must be 32 characters or fewer.");
    if (aircraft.empty()) error("Aircraft is required.");
    if (rules != "IFR" && rules != "VFR") error("Flight rules must be IFR or VFR.");
    if (!dep) error(depCode.empty() ? "Departure airport is required." : "No records for departure airport " + depCode + ".");
    if (!arr) error(arrCode.empty() ? "Arrival airport is required." : "No records for arrival airport " + arrCode + ".");
    if (dep && !plannerHasRunway(dep, depRwy)) error("Departure runway is not listed for " + depCode + ".");
    if (arr && !plannerHasRunway(arr, arrRwy)) error("Arrival runway is not listed for " + arrCode + ".");
    if (level.empty()) error("Flight level must be 1-450 (e.g. 060), ANY or a filed wording.");

    if (draft.fixes.size() > 200) error("The route can contain at most 200 waypoints.");
    for (size_t i = 0; i < draft.fixes.size(); ++i) {
        const std::string fix = upperCopy(trim(draft.fixes[i]));
        if (fix.empty()) continue;
        if (!plannerHasFix(fix)) error("Waypoint " + fix + " is not in the Fixes table.");
    }

    if (!result.errors.empty()) return result;

    const std::string depValue = airportValue(dep, depCode, draft.airportIdent);
    const std::string arrValue = airportValue(arr, arrCode, draft.airportIdent);
    const std::string route = routeString(draft, dep, arr);
    result.route = route;
    result.command = "/createflightplan ingamecallsign:" + ingame +
        " callsign:" + callsign +
        " aircraft:" + aircraft +
        " flightrules:" + rules +
        " departing:" + depValue +
        " arriving:" + arrValue +
        " flightlevel:" + level +
        " ingamename:" + roblox +
        " route:" + route;
    if (result.command.size() > 2000) {
        result.errors.push_back("The command is over Discord's 2,000-character limit; remove waypoints.");
        return result;
    }
    result.ok = true;
    return result;
}

} // namespace atc
