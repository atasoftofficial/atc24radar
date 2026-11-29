#pragma once

#include "common.h"
#include "planner_data.h"

namespace atc {

struct FlightPlanDraft {
    std::string ingameCallsign;
    std::string callsign;
    std::string robloxName;
    std::string aircraft;
    std::string flightRules = "IFR";
    std::string depIcao = "IRFD";
    std::string depRunway = "25L";
    std::string arrIcao = "IPPH";
    std::string arrRunway = "15";
    std::string flightLevel = "180";
    bool airportIdent = false;
    std::vector<std::string> fixes;
};

struct FlightPlanResult {
    bool ok = false;
    std::vector<std::string> errors;
    std::string command;
    std::string route;
};

/** Normalise the flight-level field the same way the web planner does for the
 *  values pilots actually type: FL180, 180, 60, any, VFR. Returns an empty
 *  string when the value is not a level this network accepts. */
std::string normalizeFlightLevel(const std::string& value);

/** Validate against the exact AirportInfo/fixes records and build the
 *  /createflightplan command in the documented field order. */
FlightPlanResult validateFlightPlan(const FlightPlanDraft& draft);

} // namespace atc
