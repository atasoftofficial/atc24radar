// C++ parity checks for 9.1.0 C11/C12/D16/D17/D18/E21/E22.
// Build and run with desktop/tests/run-parity-tests.ps1.
#include "parity_features.h"

#include <windows.h>

#include <cmath>
#include <cstdio>
#include <fstream>
#include <string>
#include <vector>

using namespace atc;
using namespace atc::parity;

static int failures = 0;
static int checks = 0;

#define CHECK(condition) do { \
    ++checks; \
    if (!(condition)) { \
        ++failures; \
        std::printf("FAIL %s:%d  %s\n", __FILE__, __LINE__, #condition); \
    } \
} while (0)

#define CHECK_EQ(actual, expected) do { \
    ++checks; \
    const auto _a = (actual); \
    const auto _e = (expected); \
    if (!(_a == _e)) { \
        ++failures; \
        std::printf("FAIL %s:%d  %s != %s\n", __FILE__, __LINE__, #actual, #expected); \
    } \
} while (0)

static std::wstring tempFile(const wchar_t* name) {
    wchar_t dir[MAX_PATH]{};
    GetTempPathW(MAX_PATH, dir);
    return std::wstring(dir) + name;
}

static void testRunwayChange() {
    const std::vector<std::string> chart{"09", "27"};
    auto pick = pickRunwayChange("TEST", chart, 270, 12, {"27"}, {"27"}, "09");
    CHECK(pick.valid);
    CHECK_EQ(pick.runway, std::string("27"));
    CHECK_EQ(pick.source, std::string("atis"));
    CHECK(pick.reason.find("within 5 kt") != std::string::npos);

    pick = pickRunwayChange("TEST", chart, 90, 12, {"27"}, {"27"}, "27");
    CHECK_EQ(pick.runway, std::string("09"));
    CHECK_EQ(pick.source, std::string("wind"));

    pick = pickRunwayChange("TEST", chart, 0, 0, {"27"}, {}, "09");
    CHECK_EQ(pick.runway, std::string("27"));
    CHECK_EQ(pick.source, std::string("atis"));
    CHECK(pick.reason.find("calm or variable") != std::string::npos);

    RunwayChangeWatcher watcher;
    auto event = updateRunwayChange(watcher, "TEST", chart, 270, 10, {"27"}, {}, "27");
    CHECK(event.seeded);
    CHECK(event.text.empty());
    event = updateRunwayChange(watcher, "TEST", chart, 300, 10, {"27"}, {}, "27");
    CHECK(event.windShift);
    CHECK(!event.changed);
    CHECK(event.text.find("wind shifted") != std::string::npos);
    event = updateRunwayChange(watcher, "TEST", chart, 90, 12, {"27"}, {}, "27");
    CHECK(event.changed);
    CHECK_EQ(event.from, std::string("27"));
    CHECK_EQ(event.runway, std::string("09"));
    CHECK(event.text.find("TEST runway change: 27 to 09 - wind 090 at 12 kt;") == 0);

    // ATIS can never invent a runway that is not on the chart.
    pick = pickRunwayChange("TEST", chart, 180, 12, {"18"}, {"18"}, "18");
    CHECK(pick.valid);
    CHECK(pick.runway == "09" || pick.runway == "27");

    // Queue re-order uses the published threshold of the new runway.
    std::vector<Aircraft> queue(2);
    queue[0].callsign = "FAR";
    queue[0].x = -120;
    queue[0].y = 200;
    queue[1].callsign = "NEAR";
    queue[1].x = -20;
    queue[1].y = 200;
    queue = resequenceForRunway(queue, "25L", "IRFD");
    CHECK_EQ(queue[0].callsign, std::string("NEAR"));
    CHECK_EQ(queue[1].callsign, std::string("FAR"));
}

static void testDensityFlow() {
    std::vector<FlowAircraft> traffic;
    for (int i = 0; i < 4; ++i) {
        FlowAircraft ac;
        ac.id = "A" + std::to_string(i);
        ac.callsign = "ARR" + std::to_string(i);
        ac.phase = "arrival";
        ac.etaMin = i;
        traffic.push_back(ac);
    }
    auto plan = planDensityFlow(traffic, {"27L", "27R"});
    CHECK(plan.busy);
    CHECK_EQ(plan.stage, std::string("arrivals"));
    CHECK_EQ((int)plan.sequence.size(), 4);
    CHECK_EQ(plan.sequence[0].action, std::string("land"));
    CHECK(plan.summary.find("Density flow arrivals: 4 arrival(s)") == 0);
    CHECK(plan.sequence[0].runway != plan.sequence[1].runway);

    traffic.clear();
    FlowAircraft arrival;
    arrival.id = "A";
    arrival.callsign = "ARR1";
    arrival.phase = "arrival";
    traffic.push_back(arrival);
    FlowAircraft dep;
    dep.id = "D";
    dep.callsign = "DEP1";
    dep.phase = "departure";
    dep.ground = true;
    traffic.push_back(dep);
    FlowAircraft dep2 = dep;
    dep2.id = "D2";
    dep2.callsign = "DEP2";
    traffic.push_back(dep2);
    FlowAircraft other;
    other.id = "O";
    other.callsign = "OTHER1";
    other.phase = "other";
    traffic.push_back(other);
    plan = planDensityFlow(traffic, {"27"});
    CHECK(plan.busy);
    CHECK(plan.singleRunway);
    CHECK_EQ(plan.sequence[0].action, std::string("land"));
    CHECK_EQ(plan.sequence[1].action, std::string("hold_ground"));
    CHECK_EQ(plan.sequence[1].reason, std::string("arrivals in progress"));
    CHECK(plan.gndHelp.size() >= 2);
    CHECK(plan.gndHelp[0].find("GND: hold DEP1") == 0);
    CHECK_EQ(plan.sequence[3].action, std::string("hold_air"));

    plan = planDensityFlow(traffic, {"27"}, 4, true);
    CHECK_EQ(plan.sequence[0].action, std::string("takeoff"));
    CHECK_EQ(plan.stage, std::string("departures"));
}

static void testShiftReport() {
    CHECK_EQ(formatShiftDuration(3661), std::string("1h 01m 01s"));
    std::vector<ShiftEvent> events;
    events.push_back({100, "landing", "AAL1 landed", "Airborne to ground transition."});
    events.push_back({200, "EMERGENCY", "AAL2 emergency", "Squawk 7700."});
    const auto report = buildShiftReport("test", "Doruk", 1000, 1000 + 3661 * 1000, 12, 3, 2, events);
    CHECK_EQ(report.station, std::string("TEST"));
    CHECK_EQ(report.durationSeconds, 3661LL);
    const auto lines = shiftReportLines(report);
    CHECK_EQ(lines[0], std::string("ATC24 RADAR SHIFT REPORT"));
    CHECK(lines[3].find("1h 01m 01s") != std::string::npos);
    CHECK(lines[5].find("Landings: 3") != std::string::npos);
    CHECK(lines[7].find("LANDING - AAL1 landed") != std::string::npos);
    const std::string pdf = buildShiftReportPdf(report);
    CHECK(pdf.rfind("%PDF-1.4", 0) == 0);
    CHECK(pdf.find("%%EOF") != std::string::npos);
    CHECK(pdf.find("ATC24 RADAR SHIFT REPORT") != std::string::npos);

    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    const std::wstring png = tempFile(L"atc24-parity-report.png");
    std::string error;
    const bool saved = saveShiftReportPng(report, png, error);
    CHECK(saved);
    if (saved) {
        unsigned char signature[8]{};
        FILE* file = _wfopen(png.c_str(), L"rb");
        CHECK(file != nullptr);
        if (file) {
            fread(signature, 1, 8, file);
            fclose(file);
        }
        CHECK(signature[0] == 0x89 && signature[1] == 'P' && signature[2] == 'N' && signature[3] == 'G');
        DeleteFileW(png.c_str());
    }
}

static void testPositionHistory() {
    std::vector<ShiftEvent> events;
    events.push_back({1, "LANDING", "A landed", ""});
    events.push_back({2, "DEPARTURE", "B departed", ""});
    auto rating = scorePositionSession("TEST", 0, 3600 * 1000, 10, 2, 1, events);
    CHECK_EQ(rating.score, 61);
    CHECK_EQ(rating.grade, std::string("C"));
    CHECK_EQ(rating.safetyEvents, 0);
    events.push_back({3, "EMERGENCY", "C emergency", ""});
    rating = scorePositionSession("TEST", 0, 3600 * 1000, 10, 2, 1, events);
    CHECK_EQ(rating.score, 56);
    CHECK_EQ(rating.safetyEvents, 1);

    const std::wstring path = tempFile(L"atc24-parity-history.tsv");
    DeleteFileW(path.c_str());
    PositionHistoryEntry entry;
    entry.id = "1-TEST";
    entry.station = "TEST";
    entry.controller = "Doruk";
    entry.startedAt = 0;
    entry.endedAt = 3600000;
    entry.durationSeconds = 3600;
    entry.trafficCount = 10;
    entry.landings = 2;
    entry.departures = 1;
    entry.events = 2;
    entry.score = 61;
    entry.grade = "C";
    entry.summary = rating.summary;
    CHECK(appendPositionHistory(path, entry));
    const auto loaded = loadPositionHistory(path);
    CHECK_EQ((int)loaded.size(), 1);
    CHECK_EQ(loaded[0].score, 61);
    CHECK_EQ(loaded[0].station, std::string("TEST"));
    DeleteFileW(path.c_str());
}

static void testTrafficLoad() {
    std::vector<TrafficLoadSample> samples;
    samples.push_back({1767225600000LL, 2}); // 2026-01-01 00:00 UTC
    samples.push_back({1767227400000LL, 4}); // 00:30 UTC
    samples.push_back({1767243600000LL, 1}); // 05:00 UTC
    const auto plan = buildHourlyLoad(samples);
    CHECK_EQ(plan.observedHours, 2);
    CHECK_EQ(plan.hours[0].average, 3.0);
    CHECK_EQ(plan.hours[0].peak, 4);
    CHECK_EQ(plan.busiestHour, 0);
    CHECK_EQ(plan.calmestHour, 5);
    CHECK(plan.summary.find("Busiest hour: 00:00 UTC") == 0);
    CHECK(plan.summary.find("calmest hour: 05:00 UTC") != std::string::npos);
}

static void testTeamMode() {
    CHECK_EQ(teamRoomCode("test"), std::string("TEAM-TEST"));
    std::vector<TeamMember> members;
    members.push_back({"b", "Second", "", 2, 2});
    members.push_back({"a", "First", "", 1, 1});
    const auto assigned = assignTeamRoles(members);
    CHECK_EQ(assigned[0].id, std::string("a"));
    CHECK_EQ(assigned[0].role, std::string("TOWER"));
    CHECK_EQ(assigned[1].role, std::string("GROUND"));

    const std::wstring path = tempFile(L"atc24-parity-team.tsv");
    DeleteFileW(path.c_str());
    const long long now = 1000;
    CHECK(saveTeamMember(path, "TEAM-TEST", {"a", "First", "", now, now}));
    CHECK(saveTeamMember(path, "TEAM-TEST", {"b", "Second", "", now + 1, now + 1}));
    auto loaded = loadTeamMembers(path, "TEAM-TEST", now + 2);
    CHECK_EQ((int)loaded.size(), 2);
    CHECK_EQ(loaded[0].role, std::string("TOWER"));
    CHECK_EQ(loaded[1].role, std::string("GROUND"));
    CHECK(removeTeamMember(path, "TEAM-TEST", "a"));
    loaded = loadTeamMembers(path, "TEAM-TEST", now + 2);
    CHECK_EQ((int)loaded.size(), 1);
    DeleteFileW(path.c_str());

    Aircraft ac;
    ac.callsign = "TEST1";
    ac.ground = true;
    CHECK_EQ(teamTaskText(ac), std::string("GND: taxi TEST1 to holding point / stand"));
}

static void testTraining() {
    CHECK_EQ(trainingExpected("TRN101"), std::string("land"));
    CHECK_EQ(trainingExpected("TRN102"), std::string("hold"));
    CHECK_EQ(trainingExpected("TRN203"), std::string("takeoff"));
    CHECK_EQ(trainingExpected("TRN301"), std::string("emergency"));
    CHECK_EQ(trainingExpected("TRN302"), std::string("taxi"));
    CHECK_EQ(trainingExpected("TRN303"), std::string("land"));
    TrainingScore score;
    auto result = submitTrainingAction(score, "TRN101", "land");
    CHECK(result.ok && result.correct);
    CHECK_EQ(score.score, 10);
    result = submitTrainingAction(score, "TRN102", "land");
    CHECK(!result.correct);
    CHECK_EQ(score.score, 5);
    CHECK_EQ(score.mistakes, 1);
    result = submitTrainingAction(score, "TRN101", "hold");
    CHECK(result.duplicate);
    CHECK_EQ(score.score, 5);
    result = submitTrainingAction(score, "TRN999", "land");
    CHECK(!result.ok);
    CHECK_EQ(score.score, 0);
    CHECK_EQ(trainingSummary(score, 3), std::string("TRAINING 1 - THE CONFLICT: 1/3 correct, 2 mistake(s), score 0 (D)."));
}

int main() {
    testRunwayChange();
    testDensityFlow();
    testShiftReport();
    testPositionHistory();
    testTrafficLoad();
    testTeamMode();
    testTraining();
    std::printf("%d checks, %d failure(s)\n", checks, failures);
    return failures == 0 ? 0 : 1;
}
