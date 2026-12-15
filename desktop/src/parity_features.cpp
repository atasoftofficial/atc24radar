#include "parity_features.h"

#include "common.h"
#include "runway_data.h"

#include <windows.h>
#include <shlobj.h>
#include <wincodec.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <ctime>
#include <fstream>
#include <map>
#include <set>
#include <sstream>

namespace atc::parity {
namespace {

std::string upper(std::string value) {
    value = trim(value);
    for (char& c : value) c = (char)std::toupper((unsigned char)c);
    return value;
}

std::string stripRunway(std::string value) {
    value = upper(value);
    if (value.rfind("RWY", 0) == 0) value = trim(value.substr(3));
    return value;
}

int norm360(int value) {
    value %= 360;
    return value < 0 ? value + 360 : value;
}

int angleDiff(int a, int b) {
    const int d = std::abs(norm360(a) - norm360(b));
    return d > 180 ? 360 - d : d;
}

int runwayHeading(const std::string& runway) {
    const std::string r = stripRunway(runway);
    if (r.empty()) return 0;
    int number = 0;
    for (char c : r) {
        if (c < '0' || c > '9') break;
        number = number * 10 + (c - '0');
    }
    return norm360(number * 10);
}

std::string paddedWind(int direction) {
    char buffer[8];
    std::snprintf(buffer, sizeof(buffer), "%03d", norm360(direction));
    return buffer;
}

std::string clockUtc(long long epochSeconds) {
    std::time_t value = (std::time_t)epochSeconds;
    std::tm tm{};
    gmtime_s(&tm, &value);
    char buffer[16];
    std::strftime(buffer, sizeof(buffer), "%H:%M:%S", &tm);
    return buffer;
}

std::string trimField(std::string value) {
    for (char& c : value) if (c == '\t' || c == '\n' || c == '\r') c = ' ';
    return trim(value);
}

std::vector<std::string> splitTabs(const std::string& line) {
    std::vector<std::string> out;
    std::string part;
    std::istringstream stream(line);
    while (std::getline(stream, part, '\t')) out.push_back(part);
    return out;
}

std::wstring widen(const std::string& value) {
    return utf8ToWide(value);
}

} // namespace

// ---------------------------------------------------------------------------
// C11
// ---------------------------------------------------------------------------
RunwayPick pickRunwayChange(const std::string& airport,
                            const std::vector<std::string>& chartRunways,
                            int windDir, int windSpeed,
                            const std::vector<std::string>& atisDep,
                            const std::vector<std::string>& atisArr,
                            const std::string& current,
                            const RunwayChangeSettings& settings) {
    RunwayPick pick;
    std::vector<std::string> candidates;
    for (const auto& raw : chartRunways) {
        const std::string name = stripRunway(raw);
        if (name.empty()) continue;
        if (std::find(candidates.begin(), candidates.end(), name) == candidates.end()) {
            candidates.push_back(name);
        }
    }
    if (candidates.empty()) return pick;

    std::vector<std::string> atis;
    for (const auto& value : atisDep) {
        const std::string name = stripRunway(value);
        if (!name.empty()) atis.push_back(name);
    }
    for (const auto& value : atisArr) {
        const std::string name = stripRunway(value);
        if (!name.empty()) atis.push_back(name);
    }
    std::string atisPick;
    for (const auto& name : atis) {
        if (std::find(candidates.begin(), candidates.end(), name) != candidates.end()) {
            atisPick = name;
            break;
        }
    }
    const std::string cur = stripRunway(current);
    const bool currentValid = std::find(candidates.begin(), candidates.end(), cur) != candidates.end();
    pick.windDir = norm360(windDir);
    pick.windSpeed = std::max(0, windSpeed);

    if (pick.windSpeed < settings.minWindKt) {
        pick.runway = !atisPick.empty() ? atisPick : (currentValid ? cur : candidates.front());
        pick.source = !atisPick.empty() ? "atis" : (currentValid ? "current" : "chart");
        pick.reason = !atisPick.empty()
            ? "ATIS active runway; wind is calm or variable"
            : "wind is calm or variable; keep the chart runway";
        pick.valid = true;
        return pick;
    }

    struct Ranked { std::string runway; double headwind; double crosswind; };
    std::vector<Ranked> ranked;
    for (const auto& name : candidates) {
        const int diff = angleDiff(runwayHeading(name), pick.windDir);
        const double rad = diff * 3.14159265358979323846 / 180.0;
        ranked.push_back({name, pick.windSpeed * std::cos(rad), std::abs(pick.windSpeed * std::sin(rad))});
    }
    std::sort(ranked.begin(), ranked.end(), [](const Ranked& a, const Ranked& b) {
        if (std::abs(a.headwind - b.headwind) > 1e-9) return a.headwind > b.headwind;
        if (std::abs(a.crosswind - b.crosswind) > 1e-9) return a.crosswind < b.crosswind;
        return a.runway < b.runway;
    });
    const Ranked& best = ranked.front();
    Ranked chosen = best;
    std::string source = "wind";
    std::string reason;
    if (!atisPick.empty()) {
        auto it = std::find_if(ranked.begin(), ranked.end(), [&](const Ranked& row) { return row.runway == atisPick; });
        if (it != ranked.end() && it->headwind >= -0.5 && best.headwind - it->headwind < settings.advantageKt) {
            chosen = *it;
            source = "atis";
            reason = "ATIS runway " + atisPick + " is within " + std::to_string(settings.advantageKt) +
                     " kt of the best wind runway";
        }
    }
    if (reason.empty()) {
        reason = "wind " + paddedWind(pick.windDir) + " at " + std::to_string(pick.windSpeed) +
                 " kt favours runway " + chosen.runway;
    }
    pick.valid = true;
    pick.runway = chosen.runway;
    pick.source = source;
    pick.reason = reason;
    return pick;
}

std::string runwayChangeText(const RunwayChangeEvent& event) {
    const std::string wind = event.windSpeed > 0
        ? "wind " + paddedWind(event.windDir) + " at " + std::to_string(event.windSpeed) + " kt"
        : "wind unavailable";
    return event.airport + " runway change: " + (event.from.empty() ? "----" : event.from) +
           " to " + event.runway + " - " + wind + "; " + event.reason + ".";
}

RunwayChangeEvent updateRunwayChange(RunwayChangeWatcher& watcher,
                                     const std::string& airport,
                                     const std::vector<std::string>& chartRunways,
                                     int windDir, int windSpeed,
                                     const std::vector<std::string>& atisDep,
                                     const std::vector<std::string>& atisArr,
                                     const std::string& current,
                                     const RunwayChangeSettings& settings) {
    RunwayChangeEvent event;
    const std::string code = upper(airport);
    if (code.empty()) return event;
    const RunwayPick pick = pickRunwayChange(code, chartRunways, windDir, windSpeed, atisDep, atisArr, current, settings);
    if (!pick.valid) return event;
    std::string atisPick;
    for (const auto& value : atisDep) {
        const std::string name = stripRunway(value);
        if (name == pick.runway) { atisPick = name; break; }
    }
    if (atisPick.empty()) {
        for (const auto& value : atisArr) {
            const std::string name = stripRunway(value);
            if (name == pick.runway) { atisPick = name; break; }
        }
    }
    if (atisPick.empty() && !atisDep.empty()) atisPick = stripRunway(atisDep.front());
    if (atisPick.empty() && !atisArr.empty()) atisPick = stripRunway(atisArr.front());

    event.airport = code;
    event.runway = pick.runway;
    event.source = pick.source;
    event.reason = pick.reason;
    event.windDir = pick.windDir;
    event.windSpeed = pick.windSpeed;
    event.atisRunway = atisPick;

    if (!watcher.seeded || watcher.airport != code) {
        watcher.seeded = true;
        watcher.airport = code;
        watcher.runway = pick.runway;
        watcher.windDir = pick.windDir;
        watcher.windSpeed = pick.windSpeed;
        watcher.hasWind = pick.windSpeed >= settings.minWindKt;
        watcher.atisRunway = atisPick;
        event.seeded = true;
        return event;
    }

    const bool directionShift = watcher.hasWind && pick.windSpeed >= settings.minWindKt &&
        angleDiff(pick.windDir, watcher.windDir) >= settings.windShiftDeg;
    const bool speedShift = std::abs(pick.windSpeed - watcher.windSpeed) >= settings.speedChangeKt;
    const bool becameUsable = watcher.windSpeed < settings.minWindKt && pick.windSpeed >= settings.minWindKt;
    event.windShift = directionShift || speedShift || becameUsable;
    event.atisChanged = !atisPick.empty() && atisPick != watcher.atisRunway;
    event.changed = pick.runway != watcher.runway;
    event.from = watcher.runway;

    watcher.runway = pick.runway;
    watcher.windDir = pick.windDir;
    watcher.windSpeed = pick.windSpeed;
    watcher.hasWind = pick.windSpeed >= settings.minWindKt;
    watcher.atisRunway = atisPick;

    if (!event.changed && !event.windShift && !event.atisChanged) {
        event.quiet = true;
        return event;
    }
    if (event.changed) {
        event.text = runwayChangeText(event);
    } else {
        const std::string wind = pick.windSpeed > 0
            ? paddedWind(pick.windDir) + " at " + std::to_string(pick.windSpeed) + " kt"
            : "unavailable";
        event.text = code + " wind shifted to " + wind + "; runway " + pick.runway + " remains in use.";
    }
    return event;
}

std::vector<std::string> resequenceRunways(const std::vector<std::string>& queue, const std::string& runway) {
    std::vector<std::string> out;
    const std::string wanted = stripRunway(runway);
    for (const auto& item : queue) if (stripRunway(item) == wanted) out.push_back(item);
    for (const auto& item : queue) if (stripRunway(item) != wanted) out.push_back(item);
    return out;
}

std::vector<Aircraft> resequenceForRunway(std::vector<Aircraft> items,
                                          const std::string& runway,
                                          const std::string& airport) {
    const std::string code = upper(airport);
    const std::string rwy = stripRunway(runway);
    const auto* threshold = runwaydata::findThreshold(code.c_str(), rwy.c_str());
    if (!threshold && rwy.size() == 1) {
        threshold = runwaydata::findThreshold(code.c_str(), ("0" + rwy).c_str());
    }
    if (!threshold && rwy.size() == 2 && rwy[0] == '0') {
        threshold = runwaydata::findThreshold(code.c_str(), rwy.substr(1).c_str());
    }
    if (!threshold) return items;
    std::stable_sort(items.begin(), items.end(), [&](const Aircraft& a, const Aircraft& b) {
        auto distance = [&](const Aircraft& ac) {
            const double scale = std::max(std::abs(ac.x), std::abs(ac.y)) > 1000.0 ? 100.0 : 1.0;
            return std::hypot(ac.x / scale - threshold->x, ac.y / scale - threshold->y);
        };
        return distance(a) < distance(b);
    });
    return items;
}

// ---------------------------------------------------------------------------
// C12
// ---------------------------------------------------------------------------
FlowPlan planDensityFlow(const std::vector<FlowAircraft>& aircraft,
                         const std::vector<std::string>& runways,
                         int busyThreshold,
                         bool clearancePhase) {
    FlowPlan plan;
    const int threshold = std::max(1, busyThreshold);
    for (const auto& raw : runways) {
        const std::string name = upper(raw);
        if (!name.empty() && std::find(plan.activeRunways.begin(), plan.activeRunways.end(), name) == plan.activeRunways.end()) {
            plan.activeRunways.push_back(name);
        }
    }
    if (plan.activeRunways.empty()) plan.activeRunways.push_back("RWY");
    plan.singleRunway = plan.activeRunways.size() == 1;

    std::vector<FlowAircraft> active;
    int activeAllCount = 0;
    for (const auto& ac : aircraft) {
        if (ac.id.empty() && ac.callsign.empty()) continue;
        if (ac.landed) continue;
        ++activeAllCount;
        if (clearancePhase && ac.phase == "arrival") continue;
        active.push_back(ac);
    }
    std::vector<FlowAircraft> arrivals;
    std::vector<FlowAircraft> departures;
    std::vector<FlowAircraft> others;
    for (const auto& ac : active) {
        if (ac.phase == "arrival") arrivals.push_back(ac);
        else if (ac.phase == "departure") departures.push_back(ac);
        else others.push_back(ac);
    }
    auto sortEmergency = [](const FlowAircraft& a, const FlowAircraft& b) {
        if (a.emergency != b.emergency) return a.emergency;
        return a.callsign < b.callsign;
    };
    std::sort(arrivals.begin(), arrivals.end(), [&](const FlowAircraft& a, const FlowAircraft& b) {
        if (a.emergency != b.emergency) return a.emergency;
        if (std::abs(a.etaMin - b.etaMin) > 1e-9) return a.etaMin < b.etaMin;
        return a.callsign < b.callsign;
    });
    std::sort(departures.begin(), departures.end(), sortEmergency);
    std::sort(others.begin(), others.end(), [](const FlowAircraft& a, const FlowAircraft& b) {
        if (std::abs(a.etaMin - b.etaMin) > 1e-9) return a.etaMin < b.etaMin;
        return a.callsign < b.callsign;
    });

    plan.busy = activeAllCount >= threshold;
    plan.stage = plan.busy ? "arrivals" : "normal";
    std::map<std::string, int> loadArrivals;
    std::map<std::string, int> loadDepartures;
    std::map<std::string, int> loadOthers;
    for (const auto& ac : active) {
        const std::string wanted = upper(ac.runway);
        if (std::find(plan.activeRunways.begin(), plan.activeRunways.end(), wanted) == plan.activeRunways.end()) continue;
        if (ac.phase == "arrival") ++loadArrivals[wanted];
        else if (ac.phase == "departure") ++loadDepartures[wanted];
        else ++loadOthers[wanted];
    }
    std::map<std::string, int> stageCount;
    std::map<std::string, std::string> usedRunway;
    auto preferred = [&](const FlowAircraft& ac) -> std::string {
        const std::string name = upper(ac.runway);
        return std::find(plan.activeRunways.begin(), plan.activeRunways.end(), name) != plan.activeRunways.end() ? name : "";
    };
    auto leastLoaded = [&](const std::string& phase) {
        std::vector<std::string> sorted = plan.activeRunways;
        auto primaryLoad = [&](const std::string& rwy) {
            if (phase == "arrival") return loadArrivals[rwy];
            if (phase == "departure") return loadDepartures[rwy];
            return loadOthers[rwy];
        };
        std::sort(sorted.begin(), sorted.end(), [&](const std::string& a, const std::string& b) {
            const int pa = primaryLoad(a), pb = primaryLoad(b);
            if (pa != pb) return pa < pb;
            const int ca = stageCount[a], cb = stageCount[b];
            if (ca != cb) return ca < cb;
            return a < b;
        });
        std::string pick = sorted.front();
        if (!plan.singleRunway) {
            auto conflicts = [&](const std::string& rwy) {
                const std::string used = usedRunway[rwy];
                return (phase == "departure" && used == "arrival") || (phase == "arrival" && used == "departure");
            };
            if (conflicts(pick)) {
                for (const auto& other : sorted) {
                    if (other != pick && !conflicts(other)) { pick = other; break; }
                }
            }
        }
        usedRunway[pick] = phase;
        stageCount[pick] += 1;
        return pick;
    };
    auto runwayFor = [&](const FlowAircraft& ac, const std::string& phase) {
        const std::string wanted = preferred(ac);
        return !wanted.empty() ? wanted : leastLoaded(phase);
    };
    auto callsign = [](const FlowAircraft& ac) { return ac.callsign.empty() ? ac.id : ac.callsign; };

    auto place = [&](const std::vector<FlowAircraft>& list, const std::string& phase,
                     const std::string& action) {
        for (const auto& ac : list) {
            const std::string runway = runwayFor(ac, phase);
            if (plan.busy && phase == "departure" && !arrivals.empty() && !clearancePhase) {
                plan.sequence.push_back({ac.id, callsign(ac), phase, ac.ground ? "hold_ground" : "hold_air",
                                         runway, "arrivals in progress"});
                if (ac.ground) {
                    plan.gndHelp.push_back("GND: hold " + callsign(ac) + " at the holding point RWY " + runway +
                                           ", expect departure after arrivals.");
                }
            } else {
                plan.sequence.push_back({ac.id, callsign(ac), phase, action, runway,
                                         plan.busy ? "density flow " + plan.stage : "normal flow"});
                if (ac.ground && phase == "departure") {
                    plan.gndHelp.push_back("GND: taxi " + callsign(ac) + " to holding point RWY " + runway +
                                           ", expect departure in sequence.");
                }
                if (ac.ground && phase == "arrival") {
                    plan.gndHelp.push_back("GND: " + callsign(ac) + " vacated RWY " + runway + ", taxi to stand.");
                }
            }
        }
    };

    if (!arrivals.empty()) place(arrivals, "arrival", "land");
    if (!departures.empty()) place(departures, "departure", "takeoff");
    const bool afterClearance = arrivals.empty() && departures.empty();
    for (const auto& ac : others) {
        const std::string runway = runwayFor(ac, "other");
        if (plan.busy && !afterClearance) {
            plan.sequence.push_back({ac.id, callsign(ac), "other", ac.ground ? "hold_ground" : "hold_air",
                                     runway, "after arrivals and departures"});
            if (ac.ground) {
                plan.gndHelp.push_back("GND: hold " + callsign(ac) + " short of RWY " + runway + "; flow is busy.");
            }
        } else {
            plan.sequence.push_back({ac.id, callsign(ac), "other", ac.ground ? "taxi" : "land",
                                     runway, "sequence complete"});
            if (ac.ground) {
                plan.gndHelp.push_back("GND: taxi " + callsign(ac) + " to RWY " + runway + ".");
            }
        }
    }

    if (plan.busy) {
        plan.stage = !arrivals.empty() && !clearancePhase ? "arrivals"
                   : (!departures.empty() ? "departures" : "others");
    } else {
        plan.stage = "normal";
    }
    if (plan.busy) {
        std::string joined;
        for (const auto& rwy : plan.activeRunways) {
            if (!joined.empty()) joined += ", ";
            joined += rwy;
        }
        plan.summary = "Density flow " + plan.stage + ": " + std::to_string(arrivals.size()) +
                       " arrival(s), " + std::to_string(departures.size()) + " departure(s), " +
                       std::to_string(others.size()) + " other(s) on " + joined + ".";
    } else {
        plan.summary = "Normal flow.";
    }
    return plan;
}

// ---------------------------------------------------------------------------
// D16
// ---------------------------------------------------------------------------
std::string formatShiftDuration(long long seconds) {
    const long long s = std::max(0LL, seconds);
    const long long h = s / 3600;
    const long long m = (s % 3600) / 60;
    const long long sec = s % 60;
    char buffer[64];
    std::snprintf(buffer, sizeof(buffer), "%lldh %02lldm %02llds", h, m, sec);
    return buffer;
}

std::string isoUtc(long long epoch) {
    std::time_t value = (std::time_t)epoch;
    std::tm tm{};
    gmtime_s(&tm, &value);
    char buffer[32];
    std::strftime(buffer, sizeof(buffer), "%Y-%m-%d %H:%M:%SZ", &tm);
    return buffer;
}

ShiftReport buildShiftReport(const std::string& station, const std::string& controller,
                             long long startedAt, long long endedAt,
                             int trafficCount, int landings, int departures,
                             const std::vector<ShiftEvent>& events) {
    ShiftReport report;
    report.station = upper(station.empty() ? "----" : station);
    report.controller = controller.empty() ? "----" : controller;
    report.startedAt = startedAt;
    report.endedAt = endedAt;
    report.durationSeconds = std::max(0LL, (endedAt - startedAt) / 1000);
    report.trafficCount = std::max(0, trafficCount);
    report.landings = std::max(0, landings);
    report.departures = std::max(0, departures);
    report.events = events;
    std::sort(report.events.begin(), report.events.end(), [](const ShiftEvent& a, const ShiftEvent& b) {
        return a.time < b.time;
    });
    report.generatedAt = isoUtc((long long)std::time(nullptr));
    return report;
}

std::vector<std::string> shiftReportLines(const ShiftReport& report) {
    std::vector<std::string> lines;
    lines.push_back("ATC24 RADAR SHIFT REPORT");
    lines.push_back("Station: " + (report.station.empty() ? "----" : report.station) +
                    "    Controller: " + (report.controller.empty() ? "----" : report.controller));
    lines.push_back("Period: " + isoUtc(report.startedAt) + " to " + isoUtc(report.endedAt));
    lines.push_back("Duration: " + formatShiftDuration(report.durationSeconds));
    lines.push_back("Traffic seen: " + std::to_string(report.trafficCount));
    lines.push_back("Landings: " + std::to_string(report.landings) +
                    "    Departures: " + std::to_string(report.departures));
    lines.push_back("Events: " + std::to_string(report.events.size()));
    for (const auto& event : report.events) {
        lines.push_back("[" + clockUtc(event.time) + "Z] " + upper(event.type) + " - " + event.title +
                        (event.detail.empty() ? "" : " (" + event.detail + ")"));
    }
    lines.push_back("Generated: " + report.generatedAt);
    return lines;
}

std::string buildShiftReportPdf(const ShiftReport& report) {
    std::vector<std::string> lines = shiftReportLines(report);
    const size_t maxLines = 42;
    if (lines.size() > maxLines) {
        const size_t extra = lines.size() - maxLines + 1;
        lines.resize(maxLines - 1);
        lines.push_back("... and " + std::to_string(extra) + " more line(s)");
    }
    auto escape = [](const std::string& value) {
        std::string out;
        for (unsigned char c : value) {
            if (c < 0x20 || c > 0x7e) out += ' ';
            else if (c == '\\' || c == '(' || c == ')') { out += '\\'; out += (char)c; }
            else out += (char)c;
        }
        return out;
    };
    std::string stream = "BT\n/F2 18 Tf\n48 780 Td\n20 TL\n";
    for (size_t i = 0; i < lines.size(); ++i) {
        if (i == 0) stream += "(" + escape(lines[i]) + ") Tj\n";
        else stream += "/F1 10 Tf\nT* (" + escape(lines[i]) + ") Tj\n";
    }
    stream += "ET";
    std::vector<std::string> objects = {
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
        "<< /Length " + std::to_string(stream.size()) + " >>\nstream\n" + stream + "\nendstream",
    };
    std::string pdf = "%PDF-1.4\n";
    std::vector<size_t> offsets{0};
    for (size_t i = 0; i < objects.size(); ++i) {
        offsets.push_back(pdf.size());
        pdf += std::to_string(i + 1) + " 0 obj\n" + objects[i] + "\nendobj\n";
    }
    const size_t xrefAt = pdf.size();
    pdf += "xref\n0 " + std::to_string(objects.size() + 1) + "\n0000000000 65535 f \n";
    for (size_t i = 1; i < offsets.size(); ++i) {
        char buffer[32];
        std::snprintf(buffer, sizeof(buffer), "%010zu 00000 n \n", offsets[i]);
        pdf += buffer;
    }
    pdf += "trailer\n<< /Size " + std::to_string(objects.size() + 1) + " /Root 1 0 R >>\nstartxref\n" +
           std::to_string(xrefAt) + "\n%%EOF\n";
    return pdf;
}

std::wstring downloadsFolder() {
    PWSTR path = nullptr;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Downloads, KF_FLAG_DEFAULT, nullptr, &path)) && path) {
        std::wstring out(path);
        CoTaskMemFree(path);
        return out;
    }
    wchar_t profile[MAX_PATH]{};
    if (GetEnvironmentVariableW(L"USERPROFILE", profile, MAX_PATH)) {
        std::wstring out(profile);
        out += L"\\Downloads";
        CreateDirectoryW(out.c_str(), nullptr);
        return out;
    }
    return L".";
}

std::wstring shiftReportPath(const ShiftReport& report, const wchar_t* extension) {
    std::string stamp = report.generatedAt;
    for (char& c : stamp) if (c == ':' || c == ' ') c = '-';
    if (!stamp.empty() && stamp.back() == 'Z') stamp.pop_back();
    std::string station = report.station.empty() ? "SHIFT" : report.station;
    for (char& c : station) if (c == '\\' || c == '/' || c == ':') c = '-';
    std::wstring name = L"atc24radar-shift-report-" + widen(station) + L"-" + widen(stamp) + L"." + extension;
    return joinPath(downloadsFolder(), name);
}

bool saveShiftReportPng(const ShiftReport& report, const std::wstring& path, std::string& error) {
    const std::vector<std::string> lines = shiftReportLines(report);
    const int width = 920;
    const int lineHeight = 24;
    const int height = std::max(420, 150 + (int)lines.size() * lineHeight);

    HDC screen = GetDC(nullptr);
    HDC memory = CreateCompatibleDC(screen);
    BITMAPINFO info{};
    info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
    info.bmiHeader.biWidth = width;
    info.bmiHeader.biHeight = -height;
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    info.bmiHeader.biCompression = BI_RGB;
    void* bits = nullptr;
    HBITMAP bitmap = CreateDIBSection(memory, &info, DIB_RGB_COLORS, &bits, nullptr, 0);
    if (!bitmap) {
        DeleteDC(memory);
        ReleaseDC(nullptr, screen);
        error = "CreateDIBSection failed";
        return false;
    }
    HGDIOBJ oldBitmap = SelectObject(memory, bitmap);
    RECT full{0, 0, width, height};
    HBRUSH background = CreateSolidBrush(RGB(11, 18, 32));
    FillRect(memory, &full, background);
    DeleteObject(background);
    RECT accent{0, 0, width, 6};
    HBRUSH accentBrush = CreateSolidBrush(RGB(56, 189, 248));
    FillRect(memory, &accent, accentBrush);
    DeleteObject(accentBrush);
    SetBkMode(memory, TRANSPARENT);
    SetTextColor(memory, RGB(103, 232, 249));
    HFONT titleFont = CreateFontW(-24, 0, 0, 0, FW_BOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                                  OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
                                  DEFAULT_PITCH | FF_SWISS, L"Segoe UI");
    HFONT bodyFont = CreateFontW(-15, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                                 OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
                                 DEFAULT_PITCH | FF_SWISS, L"Segoe UI");
    HGDIOBJ oldFont = SelectObject(memory, titleFont);
    RECT titleRect{36, 32, width - 72, 70};
    DrawTextW(memory, widen(lines.empty() ? "ATC24 RADAR SHIFT REPORT" : lines[0]).c_str(), -1, &titleRect,
              DT_LEFT | DT_SINGLELINE | DT_NOPREFIX | DT_END_ELLIPSIS);
    SelectObject(memory, bodyFont);
    int y = 82;
    for (size_t i = 1; i < lines.size(); ++i) {
        SetTextColor(memory, i <= 6 ? RGB(226, 232, 240) : RGB(148, 163, 184));
        RECT lineRect{36, y, width - 72, y + lineHeight};
        DrawTextW(memory, widen(lines[i]).c_str(), -1, &lineRect,
                  DT_LEFT | DT_SINGLELINE | DT_NOPREFIX | DT_END_ELLIPSIS);
        y += lineHeight;
    }
    SelectObject(memory, oldFont);
    DeleteObject(titleFont);
    DeleteObject(bodyFont);

    bool ok = false;
    IWICImagingFactory* factory = nullptr;
    IWICBitmap* wicBitmap = nullptr;
    IWICStream* stream = nullptr;
    IWICBitmapEncoder* encoder = nullptr;
    IWICBitmapFrameEncode* frame = nullptr;
    IPropertyBag2* properties = nullptr;
    if (SUCCEEDED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER,
                                   IID_PPV_ARGS(&factory)))) {
        if (SUCCEEDED(factory->CreateBitmapFromHBITMAP(bitmap, nullptr, WICBitmapIgnoreAlpha, &wicBitmap)) &&
            SUCCEEDED(factory->CreateStream(&stream)) &&
            SUCCEEDED(stream->InitializeFromFilename(path.c_str(), GENERIC_WRITE)) &&
            SUCCEEDED(factory->CreateEncoder(GUID_ContainerFormatPng, nullptr, &encoder)) &&
            SUCCEEDED(encoder->Initialize(stream, WICBitmapEncoderNoCache)) &&
            SUCCEEDED(encoder->CreateNewFrame(&frame, &properties)) &&
            SUCCEEDED(frame->Initialize(properties)) &&
            SUCCEEDED(frame->WriteSource(wicBitmap, nullptr)) &&
            SUCCEEDED(frame->Commit()) &&
            SUCCEEDED(encoder->Commit())) {
            ok = true;
        } else {
            error = "PNG encoder failed";
        }
    } else {
        error = "WIC factory unavailable";
    }
    if (properties) properties->Release();
    if (frame) frame->Release();
    if (encoder) encoder->Release();
    if (stream) stream->Release();
    if (wicBitmap) wicBitmap->Release();
    if (factory) factory->Release();
    SelectObject(memory, oldBitmap);
    DeleteObject(bitmap);
    DeleteDC(memory);
    ReleaseDC(nullptr, screen);
    return ok;
}

// ---------------------------------------------------------------------------
// D17
// ---------------------------------------------------------------------------
PositionRating scorePositionSession(const std::string& station, long long startedAt, long long endedAt,
                                    int trafficCount, int landings, int departures,
                                    const std::vector<ShiftEvent>& events) {
    PositionRating rating;
    const int traffic = std::max(0, trafficCount);
    const int ops = std::max(0, landings) + std::max(0, departures);
    const long long seconds = std::max(0LL, (endedAt - startedAt) / 1000);
    int safetyEvents = 0;
    for (const auto& event : events) {
        const std::string type = upper(event.type);
        if (type != "LANDING" && type != "DEPARTURE") ++safetyEvents;
    }
    const int trafficPoints = std::min(20, traffic);
    const int operationPoints = std::min(25, ops * 2);
    const int durationPoints = std::min(15, (int)std::llround((seconds / 3600.0) * 5.0));
    const int safetyPoints = std::max(0, 25 - safetyEvents * 5);
    rating.score = std::clamp(15 + trafficPoints + operationPoints + durationPoints + safetyPoints, 0, 100);
    rating.safetyEvents = safetyEvents;
    rating.grade = rating.score >= 90 ? "A+" : rating.score >= 80 ? "A"
                 : rating.score >= 70 ? "B" : rating.score >= 60 ? "C" : "D";
    rating.summary = upper(station.empty() ? "----" : station) + ": " + std::to_string(traffic) +
                     " aircraft, " + std::to_string(std::max(0, landings)) + " landings, " +
                     std::to_string(std::max(0, departures)) + " departures, " +
                     std::to_string(safetyEvents) + " event(s) in " + formatShiftDuration(seconds) +
                     " - score " + std::to_string(rating.score) + " (" + rating.grade + ").";
    return rating;
}

std::string positionHistoryLine(const PositionHistoryEntry& entry) {
    std::ostringstream out;
    out << trimField(entry.id) << '\t' << trimField(entry.station) << '\t' << trimField(entry.controller)
        << '\t' << entry.startedAt << '\t' << entry.endedAt << '\t' << entry.durationSeconds
        << '\t' << entry.trafficCount << '\t' << entry.landings << '\t' << entry.departures
        << '\t' << entry.events << '\t' << entry.score << '\t' << trimField(entry.grade)
        << '\t' << trimField(entry.summary);
    return out.str();
}

std::vector<PositionHistoryEntry> loadPositionHistory(const std::wstring& path) {
    std::vector<PositionHistoryEntry> out;
    std::string data;
    if (!readFile(path, data)) return out;
    std::istringstream file(data);
    std::string line;
    while (std::getline(file, line)) {
        const auto fields = splitTabs(line);
        if (fields.size() < 13) continue;
        PositionHistoryEntry entry;
        entry.id = fields[0];
        entry.station = fields[1];
        entry.controller = fields[2];
        try {
            entry.startedAt = std::stoll(fields[3]);
            entry.endedAt = std::stoll(fields[4]);
            entry.durationSeconds = std::stoll(fields[5]);
            entry.trafficCount = std::stoi(fields[6]);
            entry.landings = std::stoi(fields[7]);
            entry.departures = std::stoi(fields[8]);
            entry.events = std::stoi(fields[9]);
            entry.score = std::stoi(fields[10]);
        } catch (...) { continue; }
        entry.grade = fields[11];
        entry.summary = fields[12];
        out.push_back(entry);
    }
    std::sort(out.begin(), out.end(), [](const PositionHistoryEntry& a, const PositionHistoryEntry& b) {
        return a.endedAt > b.endedAt;
    });
    if (out.size() > 50) out.resize(50);
    return out;
}

bool appendPositionHistory(const std::wstring& path, const PositionHistoryEntry& entry) {
    std::vector<PositionHistoryEntry> list = loadPositionHistory(path);
    list.erase(std::remove_if(list.begin(), list.end(), [&](const PositionHistoryEntry& row) {
        return row.id == entry.id;
    }), list.end());
    list.insert(list.begin(), entry);
    if (list.size() > 50) list.resize(50);
    std::string data;
    for (const auto& row : list) data += positionHistoryLine(row) + "\n";
    return writeFileAtomic(path, data);
}

// ---------------------------------------------------------------------------
// D18
// ---------------------------------------------------------------------------
TrafficLoadPlan buildHourlyLoad(const std::vector<TrafficLoadSample>& samples) {
    TrafficLoadPlan plan;
    plan.hours.resize(24);
    std::vector<double> sums(24, 0.0);
    std::vector<int> counts(24, 0);
    for (int h = 0; h < 24; ++h) {
        plan.hours[h].hour = h;
        char label[4];
        std::snprintf(label, sizeof(label), "%02d", h);
        plan.hours[h].label = label;
    }
    for (const auto& sample : samples) {
        long long ts = sample.ts;
        if (ts < 100000000000LL) ts *= 1000;
        std::time_t value = (std::time_t)(ts / 1000);
        std::tm tm{};
        gmtime_s(&tm, &value);
        const int hour = tm.tm_hour;
        const int count = std::max(0, sample.count);
        plan.hours[hour].samples += 1;
        sums[hour] += count;
        counts[hour] += 1;
        plan.hours[hour].peak = std::max(plan.hours[hour].peak, count);
    }
    for (int h = 0; h < 24; ++h) {
        plan.hours[h].average = counts[h] ? std::round((sums[h] / counts[h]) * 10.0) / 10.0 : 0.0;
        plan.maxAverage = std::max(plan.maxAverage, plan.hours[h].average);
    }
    int busiest = -1, calmest = -1;
    for (int h = 0; h < 24; ++h) {
        if (!plan.hours[h].samples) continue;
        plan.hours[h].level = plan.maxAverage > 0
            ? std::clamp((int)std::ceil((plan.hours[h].average / plan.maxAverage) * 5.0), 1, 5) : 1;
        if (busiest < 0 || plan.hours[h].average > plan.hours[busiest].average) busiest = h;
        if (calmest < 0 || plan.hours[h].average < plan.hours[calmest].average) calmest = h;
        ++plan.observedHours;
    }
    plan.busiestHour = busiest;
    plan.calmestHour = calmest;
    plan.summary = trafficLoadSummary(plan);
    return plan;
}

std::string trafficLoadSummary(const TrafficLoadPlan& plan) {
    if (plan.observedHours <= 0 || plan.busiestHour < 0 || plan.calmestHour < 0) {
        return "No traffic samples recorded yet.";
    }
    auto number = [](double value) {
        std::ostringstream out;
        out << value;
        return out.str();
    };
    return "Busiest hour: " + plan.hours[plan.busiestHour].label + ":00 UTC (" +
           number(plan.hours[plan.busiestHour].average) + " aircraft avg) - calmest hour: " +
           plan.hours[plan.calmestHour].label + ":00 UTC (" +
           number(plan.hours[plan.calmestHour].average) + " aircraft avg).";
}

// ---------------------------------------------------------------------------
// E21
// ---------------------------------------------------------------------------
std::string teamRoomCode(const std::string& station) {
    return "TEAM-" + upper(station.empty() ? "----" : station);
}

std::vector<TeamMember> assignTeamRoles(std::vector<TeamMember> members) {
    std::sort(members.begin(), members.end(), [](const TeamMember& a, const TeamMember& b) {
        if (a.joinedAt != b.joinedAt) return a.joinedAt < b.joinedAt;
        return a.id < b.id;
    });
    std::set<std::string> used;
    for (size_t i = 0; i < members.size(); ++i) {
        std::string role;
        if (i == 0) role = "TOWER";
        else if (i == 1) role = "GROUND";
        else if (members[i].role == "TOWER" && !used.count("TOWER")) role = "TOWER";
        else if (members[i].role == "GROUND" && !used.count("GROUND")) role = "GROUND";
        else if (!used.count("GROUND")) role = "GROUND";
        else role = "OBSERVER";
        if (used.count(role) && role != "OBSERVER") role = used.count("TOWER") ? "GROUND" : "TOWER";
        used.insert(role);
        members[i].role = role;
    }
    return members;
}

std::vector<TeamMember> loadTeamMembers(const std::wstring& path, const std::string& room, long long now) {
    std::vector<TeamMember> out;
    std::string data;
    if (!readFile(path, data)) return out;
    std::istringstream file(data);
    std::string line;
    while (std::getline(file, line)) {
        const auto fields = splitTabs(line);
        if (fields.size() < 6 || fields[0] != room) continue;
        TeamMember member;
        member.id = fields[1];
        member.name = fields[2];
        member.role = fields[3];
        try {
            member.joinedAt = std::stoll(fields[4]);
            member.lastSeen = std::stoll(fields[5]);
        } catch (...) { continue; }
        if (now - member.lastSeen > 15000) continue;
        out.push_back(member);
    }
    return assignTeamRoles(out);
}

bool saveTeamMember(const std::wstring& path, const std::string& room, const TeamMember& member) {
    std::vector<std::string> lines;
    std::string existing;
    readFile(path, existing);
    std::istringstream file(existing);
    std::string line;
    while (std::getline(file, line)) {
        const auto fields = splitTabs(line);
        if (fields.size() >= 2 && fields[0] == room && fields[1] == member.id) continue;
        if (!line.empty()) lines.push_back(line);
    }
    std::ostringstream row;
    row << room << '\t' << member.id << '\t' << trimField(member.name) << '\t' << member.role
        << '\t' << member.joinedAt << '\t' << member.lastSeen;
    lines.push_back(row.str());
    std::string data;
    for (const auto& item : lines) data += item + "\n";
    return writeFileAtomic(path, data);
}

bool removeTeamMember(const std::wstring& path, const std::string& room, const std::string& id) {
    std::vector<std::string> lines;
    std::string existing;
    readFile(path, existing);
    std::istringstream file(existing);
    std::string line;
    while (std::getline(file, line)) {
        const auto fields = splitTabs(line);
        if (fields.size() >= 2 && fields[0] == room && fields[1] == id) continue;
        if (!line.empty()) lines.push_back(line);
    }
    std::string data;
    for (const auto& item : lines) data += item + "\n";
    return writeFileAtomic(path, data);
}

std::string teamTaskText(const Aircraft& ac) {
    const std::string callsign = ac.callsign.empty() ? ac.key : ac.callsign;
    if (ac.ground) return "GND: taxi " + callsign + " to holding point / stand";
    return "TWR: " + callsign + (ac.altitude <= 3000 ? " clear to land / sequence" : " sequence approach");
}

// ---------------------------------------------------------------------------
// E22
// ---------------------------------------------------------------------------
std::string trainingExpected(const std::string& callsign) {
    const std::string code = upper(callsign);
    if (code == "TRN101" || code == "TRN103" || code == "TRN201" || code == "TRN303") return "land";
    if (code == "TRN102" || code == "TRN202") return "hold";
    if (code == "TRN203") return "takeoff";
    if (code == "TRN301") return "emergency";
    if (code == "TRN302") return "taxi";
    return "";
}

std::string trainingInstruction(const std::string& callsign) {
    const std::string code = upper(callsign);
    if (code == "TRN101") return "TRN101 is inbound; clear it to land.";
    if (code == "TRN102") return "TRN102 conflicts with TRN101; hold or sequence it.";
    if (code == "TRN103") return "TRN103 is sequenced behind; clear it to land.";
    if (code == "TRN201") return "TRN201 is first on final; clear it to land.";
    if (code == "TRN202") return "TRN202 is behind TRN201; hold it.";
    if (code == "TRN203") return "TRN203 is holding; clear it for takeoff after TRN201 lands.";
    if (code == "TRN301") return "TRN301 reports an emergency; acknowledge it.";
    if (code == "TRN302") return "TRN302 is on the ground; give it a taxi instruction.";
    if (code == "TRN303") return "TRN303 is inbound; clear it to land.";
    return "";
}

TrainingResult submitTrainingAction(TrainingScore& score, const std::string& callsign, const std::string& action) {
    TrainingResult result;
    const std::string code = upper(callsign);
    const std::string act = upper(action);
    const std::string expected = trainingExpected(code);
    result.expected = expected;
    if (expected.empty()) {
        result.reason = "Unknown training aircraft.";
        result.points = -5;
        score.score -= 5;
        score.mistakes += 1;
        score.mistakeList.push_back(code + ": " + result.reason + " (-5)");
        return result;
    }
    if (std::find(score.answered.begin(), score.answered.end(), code) != score.answered.end()) {
        result.duplicate = true;
        result.reason = "Already answered; no double score.";
        return result;
    }
    score.answered.push_back(code);
    if (act == upper(expected)) {
        result.ok = true;
        result.correct = true;
        result.points = 10;
        score.score += 10;
        score.correct += 1;
        return result;
    }
    result.reason = "Expected " + upper(expected) + ", got " + (act.empty() ? "NOTHING" : act) + ".";
    result.points = -5;
    score.score -= 5;
    score.mistakes += 1;
    score.mistakeList.push_back(code + ": " + result.reason + " (-5)");
    return result;
}

std::string trainingSummary(const TrainingScore& score, int total) {
    const char* titles[] = {"TRAINING 1 - THE CONFLICT", "TRAINING 2 - THE SEQUENCE", "TRAINING 3 - THE EMERGENCY"};
    const int index = std::clamp(score.scenario, 0, 2);
    std::string grade = score.score >= 25 ? "A" : score.score >= 15 ? "B" : score.score >= 5 ? "C" : "D";
    return std::string(titles[index]) + ": " + std::to_string(score.correct) + "/" + std::to_string(total) +
           " correct, " + std::to_string(score.mistakes) + " mistake(s), score " +
           std::to_string(score.score) + " (" + grade + ").";
}

} // namespace atc::parity
