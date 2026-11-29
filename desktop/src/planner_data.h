#pragma once

#include "common.h"

namespace atc {

struct PlannerAirport {
    const char* code;
    const char* name;
    const char* fullName;
    const char* const* runways;
    size_t runwayCount;
};

struct PlannerFix {
    const char* id;
    const char* type;
};

const PlannerAirport* plannerAirports(size_t& count);
const PlannerFix* plannerFixes(size_t& count);
const PlannerAirport* findPlannerAirport(const std::string& code);
bool plannerHasRunway(const PlannerAirport* airport, const std::string& runway);
bool plannerHasFix(const std::string& fix);
std::string plannerAirportName(const PlannerAirport* airport);

} // namespace atc
