// Generated from src/data/AirportInfo.js and src/data/fixes.js for v8.1.0.
// Do not hand-edit: the web planner and the native planner must agree.
#include "planner_data.h"

namespace atc {
namespace {
const char* const RUNWAYS_IRFD[] = {"25L", "25C", "25R", "7L", "7C", "7R"};
const char* const RUNWAYS_IMLR[] = {"25", "7"};
const char* const RUNWAYS_IGAR[] = {"22", "4"};
const char* const RUNWAYS_IBLT[] = {"19", "1"};
const char* const RUNWAYS_ILAR[] = {"6", "27"};
const char* const RUNWAYS_IPAP[] = {"17", "35"};
const char* const RUNWAYS_IIAB[] = {"9", "27"};
const char* const RUNWAYS_IHEN[] = {"17", "35"};
const char* const RUNWAYS_IBAR[] = {"n/a"};
const char* const RUNWAYS_IZOL[] = {"10", "28"};
const char* const RUNWAYS_IJAF[] = {"7", "25"};
const char* const RUNWAYS_ISCM[] = {"13", "31"};
const char* const RUNWAYS_ITKO[] = {"13", "31", "20", "2"};
const char* const RUNWAYS_IDCS[] = {"7", "25"};
const char* const RUNWAYS_IPPH[] = {"15", "33", "11", "29"};
const char* const RUNWAYS_ILKL[] = {"09", "27"};
const char* const RUNWAYS_IBTH[] = {"09", "27"};
const char* const RUNWAYS_ISKP[] = {"5", "23"};
const char* const RUNWAYS_IGRV[] = {"6", "24"};
const char* const RUNWAYS_ISAU[] = {"8", "26"};

const PlannerAirport AIRPORTS[] = {
    {"IRFD", "Rockford", "Greater Rockford", RUNWAYS_IRFD, 6},
    {"IMLR", "Mellor", "Mellor Intl.", RUNWAYS_IMLR, 2},
    {"IGAR", "Garry", "Air Base Garry", RUNWAYS_IGAR, 2},
    {"IBLT", "Boltic", "Boltic Airfield", RUNWAYS_IBLT, 2},
    {"ILAR", "Larnaca", "Larnaca Intl.", RUNWAYS_ILAR, 2},
    {"IPAP", "Paphos", "Paphos Intl.", RUNWAYS_IPAP, 2},
    {"IIAB", "McConnell", "McConnell AFB", RUNWAYS_IIAB, 2},
    {"IHEN", "Henstridge", "Henstridge Airfield", RUNWAYS_IHEN, 2},
    {"IBAR", "Barra", "Barra Airport", RUNWAYS_IBAR, 1},
    {"IZOL", "Izolirani", "Izolirani Intl.", RUNWAYS_IZOL, 2},
    {"IJAF", "Al Najaf", "Al Najaf", RUNWAYS_IJAF, 2},
    {"ISCM", "RAF Scampton", "RAF Scampton", RUNWAYS_ISCM, 2},
    {"ITKO", "Tokyo", "Tokyo Intl.", RUNWAYS_ITKO, 4},
    {"IDCS", "Saba", "Saba Airport", RUNWAYS_IDCS, 2},
    {"IPPH", "Perth", "Perth Intl.", RUNWAYS_IPPH, 4},
    {"ILKL", "Lukla", "Lukla Airport", RUNWAYS_ILKL, 2},
    {"IBTH", "Saint Barthélemy", "Saint Barthelemy", RUNWAYS_IBTH, 2},
    {"ISKP", "Skopelos", "Skopelos Airfield", RUNWAYS_ISKP, 2},
    {"IGRV", "Grindavik", "Keflavik Intl.", RUNWAYS_IGRV, 2},
    {"ISAU", "Sauthamptona", "Sauthamptona Airport", RUNWAYS_ISAU, 2},
};

const PlannerFix FIXES[] = {
    {"SHELL", "waypoint"},
    {"NIKON", "waypoint"},
    {"CHILY", "waypoint"},
    {"SHIBA", "waypoint"},
    {"LETSE", "waypoint"},
    {"HONDA", "waypoint"},
    {"ASTRO", "waypoint"},
    {"HME", "vordme"},
    {"GULEG", "waypoint"},
    {"PIPER", "waypoint"},
    {"ONDER", "waypoint"},
    {"KNIFE", "waypoint"},
    {"TUDEP", "waypoint"},
    {"ALLRY", "waypoint"},
    {"CRAZY", "waypoint"},
    {"WOTAN", "waypoint"},
    {"WAGON", "waypoint"},
    {"COC", "vortac"},
    {"WELLS", "waypoint"},
    {"SQUID", "waypoint"},
    {"ZESTA", "waypoint"},
    {"TINDR", "waypoint"},
    {"PER", "vordme"},
    {"BTM", "vortac"},
    {"NOONU", "waypoint"},
    {"KELLA", "waypoint"},
    {"STRAX", "waypoint"},
    {"ORG", "vortac"},
    {"TALIS", "waypoint"},
    {"SISTA", "waypoint"},
    {"UDMUG", "waypoint"},
    {"ROSMO", "waypoint"},
    {"LLIME", "waypoint"},
    {"CAMEL", "waypoint"},
    {"DUNKS", "waypoint"},
    {"HOT", "vortac"},
    {"MORRD", "waypoint"},
    {"CYRIL", "waypoint"},
    {"TRE", "vortac"},
    {"NJF", "vordme"},
    {"IZO", "vordme"},
    {"DIZ", "vortac"},
    {"DOGGO", "waypoint"},
    {"ABSRS", "waypoint"},
    {"BILLO", "waypoint"},
    {"JUSTY", "waypoint"},
    {"DET", "vortac"},
    {"CHAIN", "waypoint"},
    {"RENTS", "waypoint"},
    {"GRASS", "waypoint"},
    {"KIN", "vortac"},
    {"JACKI", "waypoint"},
    {"DEBUG", "waypoint"},
    {"LCK", "vordme"},
    {"PFO", "vordme"},
    {"BOBUX", "waypoint"},
    {"NUBER", "waypoint"},
    {"AQWRT", "waypoint"},
    {"CAN", "vortac"},
    {"FORIA", "waypoint"},
    {"DIR", "vortac"},
    {"HUT", "vortac"},
    {"MUONE", "waypoint"},
    {"JAZZR", "waypoint"},
    {"FORCE", "waypoint"},
    {"MASEV", "waypoint"},
    {"ALTRS", "waypoint"},
    {"CAWZE", "waypoint"},
    {"DEL", "vortac"},
    {"CLR", "vortac"},
    {"ANYMS", "waypoint"},
    {"GERLD", "waypoint"},
    {"RENDR", "waypoint"},
    {"JOOPY", "waypoint"},
    {"PROBE", "waypoint"},
    {"DINER", "waypoint"},
    {"ROM", "vortac"},
    {"WELSH", "waypoint"},
    {"RES", "vortac"},
    {"VOX", "vortac"},
    {"INDEX", "waypoint"},
    {"GAVIN", "waypoint"},
    {"SILVA", "waypoint"},
    {"OCEEN", "waypoint"},
    {"ENDER", "waypoint"},
    {"SUNST", "waypoint"},
    {"KENED", "waypoint"},
    {"SETHR", "waypoint"},
    {"BUCFA", "waypoint"},
    {"KUNAV", "waypoint"},
    {"SAWPE", "waypoint"},
    {"ICTAM", "waypoint"},
    {"HAWFA", "waypoint"},
    {"MLR", "vordme"},
    {"BLA", "vordme"},
    {"QUEEN", "waypoint"},
    {"BEANS", "waypoint"},
    {"LOGAN", "waypoint"},
    {"LAVNO", "waypoint"},
    {"ATPEV", "waypoint"},
    {"RFD", "vordme"},
    {"JAMSI", "waypoint"},
    {"MOGTA", "waypoint"},
    {"GRY", "vortac"},
    {"EXMOR", "waypoint"},
    {"PEPUL", "waypoint"},
    {"TRN", "vordme"},
    {"GODLU", "waypoint"},
    {"LAZER", "waypoint"},
    {"EMJAY", "waypoint"},
    {"ODOKU", "waypoint"},
    {"TRELN", "waypoint"},
    {"REAPR", "waypoint"},
    {"HACKE", "waypoint"},
    {"GEORG", "waypoint"},
    {"KRT", "vortac"},
    {"SAU", "vordme"},
    {"SEEKS", "waypoint"},
    {"HECKS", "waypoint"},
    {"PACKT", "waypoint"},
    {"BAR", "vortac"},
    {"ALDER", "waypoint"},
    {"STACK", "waypoint"},
    {"WASTE", "waypoint"},
    {"HOGGS", "waypoint"},
    {"BULLY", "waypoint"},
    {"FROOT", "waypoint"},
    {"EURAD", "waypoint"},
    {"BOBOS", "waypoint"},
    {"BLANK", "waypoint"},
    {"THENR", "waypoint"},
    {"ACRES", "waypoint"},
    {"YOUTH", "waypoint"},
    {"UWAIS", "waypoint"},
    {"GVK", "vordme"},
    {"HAW", "vortac"},
    {"EZYDB", "waypoint"},
    {"GOL", "vortac"},
    {"FRANK", "waypoint"},
    {"CELAR", "waypoint"},
    {"THACC", "waypoint"},
    {"SHREK", "waypoint"},
    {"SPACE", "waypoint"},
};
} // namespace

const PlannerAirport* plannerAirports(size_t& count) {
    count = sizeof(AIRPORTS) / sizeof(AIRPORTS[0]);
    return AIRPORTS;
}

const PlannerFix* plannerFixes(size_t& count) {
    count = sizeof(FIXES) / sizeof(FIXES[0]);
    return FIXES;
}

const PlannerAirport* findPlannerAirport(const std::string& code) {
    const std::string wanted = upper(trim(code));
    size_t count = 0;
    const PlannerAirport* all = plannerAirports(count);
    for (size_t i = 0; i < count; ++i) {
        if (wanted == all[i].code) return &all[i];
    }
    return nullptr;
}

bool plannerHasRunway(const PlannerAirport* airport, const std::string& runway) {
    if (!airport) return false;
    const std::string wanted = upper(trim(runway));
    if (wanted.empty() || wanted == "N/A") return false;
    for (size_t i = 0; i < airport->runwayCount; ++i) {
        if (wanted == airport->runways[i]) return true;
    }
    return false;
}

bool plannerHasFix(const std::string& fix) {
    const std::string wanted = upper(trim(fix));
    size_t count = 0;
    const PlannerFix* all = plannerFixes(count);
    for (size_t i = 0; i < count; ++i) {
        if (wanted == all[i].id) return true;
    }
    return false;
}

std::string plannerAirportName(const PlannerAirport* airport) {
    if (!airport) return {};
    return airport->fullName && *airport->fullName ? airport->fullName : airport->name;
}

} // namespace atc
