// C++ scope checks for 9.1.5 alert isolation.
// Build and run with desktop/tests/run-alert-scope-tests.ps1.
#include "traffic.h"

#include <cmath>
#include <cstdio>
#include <string>
#include <unordered_set>
#include <utility>
#include <vector>

using namespace atc;

static int failures = 0;
static int checks = 0;

#define CHECK(condition) do { \
    ++checks; \
    if (!(condition)) { \
        ++failures; \
        std::printf("FAIL %s:%d  %s\n", __FILE__, __LINE__, #condition); \
    } \
} while (0)

int main() {
    // IBTH and IRFD are close neighbours (~7.8 NM), so a wide 40 NM sector
    // around IBTH covers IRFD. The nearest field must still own its traffic.
    std::vector<TrafficField> fields = {
        {"IBTH", 0.0, 0.0},
        {"IRFD", 200.0, 0.0},
        {"ITKO", 5000.0, 5000.0},
    };
    std::vector<std::pair<float, float>> wideSector = {
        {-1000.0f, -1000.0f}, {1000.0f, -1000.0f},
        {1000.0f, 1000.0f}, {-1000.0f, 1000.0f},
    };

    // Selected station owns its own field and rejects a neighbour inside its
    // overbroad fallback sector.
    CHECK(trafficPointInScope(5.0, 5.0, fields, "IBTH", &wideSector, 0));
    CHECK(!trafficPointInScope(200.0, 0.0, fields, "IBTH", &wideSector, 0));
    CHECK(trafficPointInScope(200.0, 0.0, fields, "IRFD", &wideSector, 0));

    // Centre seats alias to their field (IBCC -> IBTH).
    CHECK(trafficPointInScope(5.0, 5.0, fields, "IBCC", &wideSector, 0));
    CHECK(!trafficPointInScope(200.0, 0.0, fields, "IBCC", &wideSector, 0));

    // Far from every field: only the selected sector claims the point.
    CHECK(trafficPointInScope(900.0, 900.0, fields, "IBTH", &wideSector, 0));
    CHECK(!trafficPointInScope(900.0, 900.0, fields, "IBTH", nullptr, 0));
    CHECK(!trafficPointInScope(4000.0, 0.0, fields, "IBTH", &wideSector, 0));

    // Alert Scope: All watches every station; Off silences even the own field.
    CHECK(trafficPointInScope(200.0, 0.0, fields, "IBTH", &wideSector, 1));
    CHECK(!trafficPointInScope(5.0, 5.0, fields, "IBTH", &wideSector, 2));

    // Filed-plan alerts keep the CTR/TWR/GND rule and never include APP.
    CHECK(isFplAlertPosition("CTR"));
    CHECK(isFplAlertPosition("TWR"));
    CHECK(isFplAlertPosition("GND"));
    CHECK(isFplAlertPosition("twr"));
    CHECK(!isFplAlertPosition("APP"));
    CHECK(!isFplAlertPosition("APPROACH"));
    CHECK(!isFplAlertPosition("DEL"));
    CHECK(!isFplAlertPosition(""));

    // --- TrafficEngine: distance, clock and two-aircraft scope -------------
    constexpr double NM = 33.0714286;
    constexpr double RAD = 3.14159265358979323846 / 180.0;
    auto makePair = [&](double distanceNM) {
        Aircraft a;
        a.key = "AAL-1549";
        a.callsign = "AAL-1549";
        a.x = 0.0; a.y = 0.0;
        a.altitude = 5050;
        a.speed = 311;
        a.heading = 170;
        Aircraft b;
        b.key = "Emirates-1233";
        b.callsign = "Emirates-1233";
        b.x = distanceNM * NM * std::sin(238.0 * RAD);
        b.y = -distanceNM * NM * std::cos(238.0 * RAD);
        b.altitude = 4104;
        b.speed = 566;
        b.heading = 31;
        return std::vector<Aircraft>{a, b};
    };
    const std::vector<TrafficField> oneField = {{"IRFD", 0.0, 0.0}};
    const std::unordered_set<std::string> noneDismissed;
    auto runEngine = [&](TrafficEngine& engine, const std::vector<Aircraft>& aircraft,
                         const std::vector<TrafficField>& fieldList, const std::string& station) {
        std::vector<TrafficConflict> out;
        for (DWORD now : {1000u, 2000u, 3000u, 5000u}) {
            out = engine.update(aircraft, fieldList, station, nullptr, 0, now, noneDismissed);
        }
        return out;
    };

    // The screenshot pair at 4.3 NM: far beyond the 4 NM TA range, no card.
    {
        TrafficEngine engine;
        const auto out = runEngine(engine, makePair(4.3), oneField, "IRFD");
        CHECK(out.empty());
    }
    // A genuinely close pair: correct current distance and clock position.
    {
        TrafficEngine engine;
        const auto out = runEngine(engine, makePair(1.2), oneField, "IRFD");
        CHECK(out.size() == 1);
        if (!out.empty()) {
            const TrafficConflict& c = out.front();
            CHECK(std::fabs(c.distanceNm - 1.2) < 0.05);
            CHECK(c.clock12 == 2);
            CHECK(c.clock21 == 1);
            CHECK(c.title.find("TRAFFIC") != std::string::npos);
            CHECK(c.detail.find("2 o'clock") != std::string::npos);
            CHECK(c.detail.find("1.2 NM") != std::string::npos);
        }
    }
    // One aircraft in the selected field's scope, the other at a neighbour:
    // the midpoint-only old test would accept this; both must be in scope.
    {
        const double threeNm = 3.0 * NM;
        const std::vector<TrafficField> twoFields = {{"IBTH", 0.0, 0.0}, {"IRFD", threeNm, 0.0}};
        Aircraft a;
        a.key = "AAL-1549"; a.callsign = "AAL-1549"; a.x = 0.0; a.y = 0.0;
        a.altitude = 5000; a.speed = 250; a.heading = 90;
        Aircraft b;
        b.key = "Emirates-1233"; b.callsign = "Emirates-1233"; b.x = threeNm; b.y = 0.0;
        b.altitude = 5000; b.speed = 250; b.heading = 270;
        TrafficEngine engine;
        const auto out = runEngine(engine, std::vector<Aircraft>{a, b}, twoFields, "IBTH");
        CHECK(out.empty());
    }

    // --- Tokyo-like large/multi-point polygon with a close neighbour --------
    {
        constexpr double UNIT_NM = 33.0714286;
        constexpr double TWO_PI = 6.28318530717958647692;
        // ITKO (Tokyo) and IDCS (Saba) are ~3.5 NM apart on the real map.
        const std::vector<TrafficField> tokyoFields = {
            {"ITKO", 0.0, 0.0},
            {"IDCS", 0.0, 116.4},
        };
        std::vector<std::pair<float, float>> tokyo;
        const double radius = 5.0 * UNIT_NM;
        for (int i = 0; i < 121; ++i) {
            const double angle = TWO_PI * (double)i / 121.0;
            tokyo.push_back({(float)(std::sin(angle) * radius), (float)(std::cos(angle) * radius)});
        }
        const double nearSaba = 3.0 * UNIT_NM; // 0.52 NM from IDCS, 3 NM from ITKO
        const double nearTokyo = -3.0 * UNIT_NM; // 3 NM from ITKO, 6.5 NM from IDCS

        // Chart polygon is authoritative: inside Tokyo is inside, even when
        // the nearest-field traffic rule would assign this point to IDCS.
        CHECK(airspacePointInScope(0.0, nearSaba, tokyo, true, tokyoFields, "ITKO"));
        CHECK(!airspacePointInScope(0.0, nearSaba, tokyo, false, tokyoFields, "ITKO"));
        CHECK(airspacePointInScope(0.0, nearTokyo, tokyo, true, tokyoFields, "ITKO"));
        CHECK(airspacePointInScope(0.0, nearTokyo, tokyo, false, tokyoFields, "ITKO"));
        // The traffic engine keeps its existing nearest-field gate.
        CHECK(!trafficPointInScope(0.0, nearSaba, tokyoFields, "ITKO", &tokyo, 0));
        CHECK(trafficPointInScope(0.0, nearTokyo, tokyoFields, "ITKO", &tokyo, 0));

        // Every vertex and edge midpoint of the 121-point polygon is inside.
        bool verticesInside = true, midpointsInside = true;
        for (size_t i = 0; i < tokyo.size(); ++i) {
            const auto& a = tokyo[i];
            const auto& b = tokyo[(i + 1) % tokyo.size()];
            if (!airspacePointInScope(a.first, a.second, tokyo, true, tokyoFields, "ITKO")) {
                verticesInside = false;
            }
            const double mx = ((double)a.first + (double)b.first) / 2.0;
            const double my = ((double)a.second + (double)b.second) / 2.0;
            if (!airspacePointInScope(mx, my, tokyo, true, tokyoFields, "ITKO")) {
                midpointsInside = false;
            }
        }
        CHECK(verticesInside);
        CHECK(midpointsInside);
        CHECK(!airspacePointInScope(0.0, radius + 1.0, tokyo, true, tokyoFields, "ITKO"));
    }

    // ATASOFT v10.0.0: automatic squawk assignment on the native scope.
    {
        std::unordered_map<std::string, std::string> assigned;
        std::vector<Aircraft> list(3);
        list[0].key = "A-1"; list[0].callsign = "A-1";
        list[1].key = "B-2"; list[1].callsign = "B-2"; list[1].squawk = "1234";
        list[2].key = "C-3"; list[2].callsign = "C-3"; list[2].squawk = "7700";
        assignAutoSquawks(list, assigned);
        CHECK(!list[0].squawk.empty());
        CHECK(list[0].squawk.size() == 4 && list[0].squawk[0] != '7' && list[0].squawk[0] != '1');
        CHECK(list[0].squawk != "1234" && list[0].squawk != "7700");
        CHECK(list[1].squawk == "1234");
        CHECK(list[2].squawk == "7700");
        const std::string first = list[0].squawk;
        assignAutoSquawks(list, assigned);
        CHECK(list[0].squawk == first);
        Aircraft extra;
        extra.key = "D-4"; extra.callsign = "D-4";
        list.push_back(extra);
        assignAutoSquawks(list, assigned);
        CHECK(!list[3].squawk.empty() && list[3].squawk != list[0].squawk && list[3].squawk != "1234");
        list.erase(list.begin());
        assignAutoSquawks(list, assigned);
        CHECK(assigned.count("A-1") == 0);
        std::vector<Aircraft> many;
        for (int i = 0; i < 300; ++i) {
            Aircraft ac;
            ac.key = "K" + std::to_string(i);
            ac.callsign = ac.key;
            many.push_back(ac);
        }
        std::unordered_map<std::string, std::string> manyAssigned;
        assignAutoSquawks(many, manyAssigned);
        std::unordered_set<std::string> seen;
        bool allUnique = true;
        for (const auto& ac : many) {
            if (ac.squawk.size() != 4 || ac.squawk[0] == '7' || ac.squawk[0] == '1' || !seen.insert(ac.squawk).second) {
                allUnique = false;
            }
        }
        CHECK(allUnique);
        // A used code is skipped and exhausted space returns empty.
        std::unordered_set<std::string> taken{"0200"};
        CHECK(nextAutoSquawk(taken) != "0200");
        std::unordered_set<std::string> full;
        static const char f1[] = "023456";
        for (char first : std::string(f1)) {
            for (int n = 0; n < 512; ++n) {
                char b[8];
                std::snprintf(b, sizeof b, "%c%c%c%c", first, '0' + ((n >> 6) & 7), '0' + ((n >> 3) & 7), '0' + (n & 7));
                full.insert(b);
            }
        }
        CHECK(nextAutoSquawk(full).empty());
    }

    if (failures) {
        std::printf("FAIL (%d of %d checks failed)\n", failures, checks);
        return 1;
    }
    std::printf("PASS (%d checks)\n", checks);
    return 0;
}
