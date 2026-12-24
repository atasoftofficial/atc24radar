// ATASOFT v10.0.0 - live replay runtime check for the native client.
//
// Runs the real Client methods (Client::fetchReplayGlobal, fetchReplay,
// saveReplayEdit, fetchCsrf) against a loopback ATC24 server seeded by
// tools/seed-replay-runtime.php. ATC24_QA_ORIGIN and ATC24_QA_TOKEN select the
// server and session; normal sessions are not touched.
//
//   powershell -File desktop/tests/run-replay-runtime.ps1
#include "client.h"

#include <cstdlib>
#include <ctime>
#include <iostream>
#include <string>
#include <vector>

using namespace atc;

namespace {
int failures = 0;
int checks = 0;
void check(const std::string& label, bool ok, const std::string& detail = "") {
    checks++;
    std::cout << (ok ? "PASS " : "FAIL ") << label;
    if (!ok && !detail.empty()) std::cout << " :: " << detail;
    std::cout << "\n";
    if (!ok) failures++;
}
std::string two(int v) {
    return v < 10 ? "0" + std::to_string(v) : std::to_string(v);
}
bool globalHas(const std::vector<ReplayFlight>& flights, const ReplayFlight** out,
               const std::string& callsign) {
    for (const auto& f : flights) {
        if (upper(f.callsign) == upper(callsign)) {
            *out = &f;
            return true;
        }
    }
    return false;
}
} // namespace

int main() {
    const char* origin = std::getenv("ATC24_QA_ORIGIN");
    const char* token = std::getenv("ATC24_QA_TOKEN");
    const char* callsignEnv = std::getenv("ATC24_QA_CALLSIGN");
    if (!origin || !*origin || !token || !*token) {
        std::cout << "FAIL environment: ATC24_QA_ORIGIN and ATC24_QA_TOKEN are required\n";
        return 2;
    }
    const std::string callsign = (callsignEnv && *callsignEnv) ? callsignEnv : "QAR101";
    Client client;

    const std::time_t now = std::time(nullptr);
    std::tm utc{};
    gmtime_s(&utc, &now);
    const std::string date = std::to_string(utc.tm_year + 1900) + "-" + two(utc.tm_mon + 1) + "-" + two(utc.tm_mday);
    const std::string hour = two(utc.tm_hour);

    // 1. Global selector: date/hour/minute/window and local label.
    std::string label;
    auto global = client.fetchReplayGlobal(date, hour, "00", 1440, "UTC", &label);
    check("fetchReplayGlobal succeeds (HTTP 200)", global.ok, global.error + " status=" + std::to_string(global.status));
    if (!global.ok) {
        std::cout << "RESULT " << (checks - failures) << "/" << checks << " checks passed\n";
        return 1;
    }
    check("global label is populated", !label.empty(), label);
    const ReplayFlight* flight = nullptr;
    const bool found = globalHas(global.value, &flight, callsign);
    check("global list contains the seeded flight " + callsign, found);
    if (found) {
        check("global flight carries sample count", flight->samples > 0, std::to_string(flight->samples));
        check("global flight carries dep/arr runway (auto runway record)",
              flight->depRunway == "7L" && flight->arrRunway == "25R",
              flight->depRunway + "/" + flight->arrRunway);
    }

    // Window clamp: 9999 minutes must be clamped client-side to 24 h.
    auto clamped = client.fetchReplayGlobal(date, hour, "00", 9999, "UTC", &label);
    check("window is clamped to 24 h and still answers", clamped.ok, clamped.error);

    // 2. Track load: ground flag and points.
    auto track = client.fetchReplay(callsign);
    check("fetchReplay returns the seeded track", track.ok, track.error);
    if (track.ok) {
        check("track has points", !track.value.points.empty(), std::to_string(track.value.points.size()));
        bool sawGround = false;
        for (const auto& p : track.value.points) {
            if (p.ground) sawGround = true;
        }
        check("ground replay samples keep the ground flag", sawGround);
        check("track carries dep/arr runway",
              track.value.depRunway == "7L" && track.value.arrRunway == "25R",
              track.value.depRunway + "/" + track.value.arrRunway);
        long long from = track.value.points.front().ts;
        long long to = track.value.points.back().ts;

        // 3. EDIT / SAVE: callsign + altitude offset.
        auto saved = client.saveReplayEdit(callsign, from, to, "QAR202", 700);
        check("saveReplayEdit SAVE succeeds (CSRF + Origin accepted)", saved.ok, saved.error + " status=" + std::to_string(saved.status));
        auto afterEdit = client.fetchReplay(callsign);
        check("edit is stored on the track", afterEdit.ok && upper(afterEdit.value.editedCallsign) == "QAR202" &&
              afterEdit.value.altitudeOffset == 700,
              afterEdit.value.editedCallsign + " / " + std::to_string(afterEdit.value.altitudeOffset));
        auto globalAfter = client.fetchReplayGlobal(date, hour, "00", 1440, "UTC", &label);
        const ReplayFlight* editedFlight = nullptr;
        const bool foundEdited = globalAfter.ok && globalHas(globalAfter.value, &editedFlight, callsign);
        check("edit is visible in the global report",
              foundEdited && upper(editedFlight->editedCallsign) == "QAR202" && editedFlight->altitudeOffset == 700,
              foundEdited ? editedFlight->editedCallsign + " / " + std::to_string(editedFlight->altitudeOffset)
                          : globalAfter.error);

        // 4. CLEAR: empty callsign + zero offset removes the edit.
        auto cleared = client.saveReplayEdit(callsign, from, to, "", 0);
        check("saveReplayEdit CLEAR succeeds", cleared.ok, cleared.error);
        auto afterClear = client.fetchReplay(callsign);
        check("edit is removed after CLEAR", afterClear.ok && afterClear.value.editedCallsign.empty() &&
              afterClear.value.altitudeOffset == 0,
              afterClear.value.editedCallsign + " / " + std::to_string(afterClear.value.altitudeOffset));

        // 5. Server-side validation: bad callsign is rejected.
        auto bad = client.saveReplayEdit(callsign, from, to, "<script>", 0);
        check("invalid edited callsign is rejected (HTTP 422)", !bad.ok && bad.status == 422,
              "status=" + std::to_string(bad.status));
    }

    std::cout << "RESULT " << (checks - failures) << "/" << checks << " checks passed\n";
    return failures == 0 ? 0 : 1;
}
