#include "app.h"
#include "layout_data.h"
#include "map_data.h"
#include "runway_data.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <ctime>
#include <sstream>
#include <shellapi.h>

namespace atc {

namespace {

constexpr float NM_UNITS = 33.0714286f;
constexpr double kPi = 3.14159265358979323846;

std::string normalWatch(const std::string& value) {
    std::string out;
    for (unsigned char c : value) {
        if (std::isalnum(c)) out.push_back((char)std::toupper(c));
    }
    return out;
}

double distanceNm(const Aircraft& a, const Aircraft& b) {
    return std::hypot(a.x - b.x, a.y - b.y) / NM_UNITS;
}

int headingDiff(int a, int b) {
    int diff = (a - b) % 360;
    if (diff > 180) diff -= 360;
    if (diff < -180) diff += 360;
    return diff;
}

std::string flightKey(const Aircraft& ac) {
    return ac.key.empty() ? ac.callsign : ac.key;
}

std::string clockFromEpoch(long long epoch) {
    if (epoch <= 0) return "--:--";
    std::time_t value = (std::time_t)epoch;
    std::tm tm{};
    gmtime_s(&tm, &value);
    char buffer[16];
    std::snprintf(buffer, sizeof(buffer), "%02d:%02dZ", tm.tm_hour, tm.tm_min);
    return buffer;
}

void copyText(const std::string& text) {
    if (!OpenClipboard(nullptr)) return;
    EmptyClipboard();
    std::wstring wide = utf8ToWide(text);
    const size_t bytes = (wide.size() + 1) * sizeof(wchar_t);
    HGLOBAL memory = GlobalAlloc(GMEM_MOVEABLE, bytes);
    if (memory) {
        void* target = GlobalLock(memory);
        if (target) {
            std::memcpy(target, wide.c_str(), bytes);
            GlobalUnlock(memory);
            SetClipboardData(CF_UNICODETEXT, memory);
        }
    }
    CloseClipboard();
}

std::string controllerField(const std::string& code) {
    static const std::pair<const char*, const char*> overrides[] = {
        {"IOCC", "ITKO"}, {"IBCC", "IBTH"}, {"IPCC", "IPPH"}, {"IGCC", "IGRV"},
    };
    const std::string station = upper(trim(code));
    if (findAirport(station)) return station;
    for (const auto& entry : overrides) {
        if (station == entry.first) return entry.second;
    }
    if (station.size() == 4 && station.substr(2) == "CC") {
        const std::string prefix = station.substr(0, 2);
        size_t count = 0;
        const AirportPoint* airports = airportTable(count);
        for (size_t i = 0; i < count; ++i) {
            if (std::string(airports[i].code).rfind(prefix, 0) == 0) return airports[i].code;
        }
    }
    return {};
}

std::string firstLine(const AtisReport& report) {
    return report.lines.empty() ? report.content : report.lines.front();
}

std::string routeNameClean(std::string value) {
    value = trim(value);
    if (value.size() > 16) value.resize(16);
    for (char& c : value) {
        if (c == '|' || c == ';' || c == '\n' || c == '\r') c = ' ';
        c = (char)std::toupper((unsigned char)c);
    }
    return value;
}

std::string routePointText(const std::vector<RoutePoint>& points) {
    std::string out;
    for (const auto& point : points) {
        if (!out.empty()) out += ";";
        char buffer[48];
        std::snprintf(buffer, sizeof(buffer), "%.2f,%.2f", point.x, point.y);
        out += buffer;
    }
    return out;
}

std::vector<RoutePoint> parseRoutePoints(const std::string& text) {
    std::vector<RoutePoint> points;
    for (const auto& part : split(text, ';')) {
        const auto comma = part.find(',');
        if (comma == std::string::npos) continue;
        try {
            RoutePoint point;
            point.x = std::stof(part.substr(0, comma));
            point.y = std::stof(part.substr(comma + 1));
            points.push_back(point);
        } catch (...) {
        }
    }
    return points;
}

bool routeNear(const CentreRoute& route, const Aircraft& ac, double& nm, int& heading) {
    if (route.points.size() < 2) return false;
    double best = 1e18;
    int bestHeading = 0;
    for (size_t i = 1; i < route.points.size(); ++i) {
        const double ax = route.points[i - 1].x, ay = route.points[i - 1].y;
        const double bx = route.points[i].x, by = route.points[i].y;
        const double dx = bx - ax, dy = by - ay;
        const double len2 = dx * dx + dy * dy;
        double t = len2 > 0 ? ((ac.x - ax) * dx + (ac.y - ay) * dy) / len2 : 0.0;
        t = std::clamp(t, 0.0, 1.0);
        const double px = ax + dx * t, py = ay + dy * t;
        const double d = std::hypot(ac.x - px, ac.y - py);
        if (d < best) {
            best = d;
            bestHeading = (int)std::lround(std::atan2(dx, -dy) * 180.0 / kPi + 360.0) % 360;
        }
    }
    nm = best / NM_UNITS;
    heading = bestHeading;
    return true;
}

const char* trainingTitle(int index) {
    switch (index) {
        case 0: return "TRAINING 1 - THE CONFLICT";
        case 1: return "TRAINING 2 - THE SEQUENCE";
        default: return "TRAINING 3 - THE EMERGENCY";
    }
}

const char* trainingBody(int index) {
    switch (index) {
        case 0:
            return "Two arrivals converge at the same level. Read the CONFLICTS tab, then put the lower aircraft on a "
                   "heading that keeps 5 NM and 1000 ft. Watch the CPA countdown and say the instruction aloud before "
                   "you click anything.";
        case 1:
            return "Three arrivals are inside 25 NM with a departing aircraft between them. Build the arrival order on "
                   "the SEQUENCE tab, then vector the departure through the gap. The first row is the aircraft with the "
                   "smallest direct ETA, not simply the closest one.";
        default:
            return "A shift change is due. Use the HANDOVER tab to read the field, ATIS letter, active traffic and the "
                   "next three arrivals. Copy the brief and hand it over in one message, including every aircraft that "
                   "is still inside the sector.";
    }
}

} // namespace

bool watchEntryMatches(const std::string& entry, const Aircraft& ac) {
    std::string clean = upper(trim(entry));
    clean.erase(std::remove_if(clean.begin(), clean.end(), [](unsigned char c) { return std::isspace(c); }), clean.end());
    if (clean.empty()) return false;
    const bool wildcard = clean.back() == '*';
    if (wildcard) clean.pop_back();
    const std::string base = normalWatch(clean);
    if (base.empty()) return false;
    const std::string candidates[] = {
        upper(ac.callsign), upper(ac.filedCallsign), upper(ac.registration), upper(ac.key)
    };
    for (const auto& candidate : candidates) {
        if (candidate.empty()) continue;
        const std::string plain = normalWatch(candidate);
        if (wildcard) {
            if (plain.rfind(base, 0) == 0) return true;
        } else if (candidate == clean || plain == base) {
            return true;
        }
    }
    return false;
}

Color centreRouteColor(int index) {
    static const Color colors[] = {
        Color(0.310f, 0.839f, 1.000f), // ARR - #4fd6ff
        Color(1.000f, 0.784f, 0.341f), // OFT - #ffc857
        Color(0.490f, 1.000f, 0.604f), // DEP - #7dff9a
        Color(1.000f, 0.373f, 0.427f),
        Color(0.690f, 0.580f, 1.000f),
    };
    return colors[std::clamp(index, 0, 4)];
}

int centreRouteDefaultColor(const std::string& kind) {
    const std::string value = upper(kind);
    if (value == "DEP") return 2;
    if (value == "OFT") return 1;
    return 0;
}

std::vector<ReplayPoint> replayWindow(const ReplayTrack& track, int minutes) {
    if (track.points.size() < 2 || minutes <= 0) return track.points;
    const long long cutoff = track.points.back().ts - (long long)minutes * 60;
    std::vector<ReplayPoint> out;
    for (const auto& point : track.points) {
        if (point.ts >= cutoff) out.push_back(point);
    }
    if (out.size() < 2) return track.points;
    return out;
}

ReplayPoint replayPointAt(const std::vector<ReplayPoint>& points, float progress) {
    if (points.empty()) return ReplayPoint{};
    if (points.size() == 1) return points.front();
    const long long firstTs = points.front().ts;
    const long long lastTs = points.back().ts;
    const double span = (double)(lastTs - firstTs);
    const double t = std::clamp((double)progress, 0.0, 1.0);
    if (span <= 0.0) {
        const size_t index = std::min(points.size() - 1,
            (size_t)std::llround(t * (double)(points.size() - 1)));
        return points[index];
    }
    const double target = (double)firstTs + span * t;
    size_t low = 0;
    size_t high = points.size() - 1;
    while (low + 1 < high) {
        const size_t mid = (low + high) / 2;
        if ((double)points[mid].ts <= target) low = mid;
        else high = mid;
    }
    const ReplayPoint& a = points[low];
    const ReplayPoint& b = points[high];
    const double segment = (double)(b.ts - a.ts);
    const double ratio = segment > 0.0 ? std::clamp((target - (double)a.ts) / segment, 0.0, 1.0) : 0.0;
    auto mix = [ratio](double x, double y) { return x + (y - x) * ratio; };
    const double hdgDelta = std::fmod((double)b.hdg - (double)a.hdg + 540.0, 360.0) - 180.0;
    ReplayPoint out;
    out.x = mix(a.x, b.x);
    out.y = mix(a.y, b.y);
    out.alt = (int)std::lround(mix((double)a.alt, (double)b.alt));
    out.gs = (int)std::lround(mix((double)a.gs, (double)b.gs));
    out.hdg = (((int)std::lround((double)a.hdg + hdgDelta * ratio) % 360) + 360) % 360;
    out.ground = a.ground;
    out.ts = (long long)std::llround(target);
    return out;
}

std::vector<Aircraft> trainingTraffic(const std::string& airport, int scenario) {
    std::vector<Aircraft> out;
    const auto* field = findAirport(airport);
    if (!field) return out;
    auto add = [&](const char* callsign, const char* type, double dx, double dy, int altitude,
                   int speed, int heading, const char* dep, const char* arr, bool ground) {
        Aircraft ac;
        ac.key = callsign;
        ac.callsign = callsign;
        ac.filedCallsign = callsign;
        ac.type = type;
        ac.x = field->x + dx * NM_UNITS;
        ac.y = field->y + dy * NM_UNITS;
        ac.altitude = altitude;
        ac.speed = speed;
        ac.groundspeed = speed;
        ac.heading = heading;
        ac.dep = dep;
        ac.arr = arr;
        ac.ground = ground;
        out.push_back(std::move(ac));
    };
    switch (std::clamp(scenario, 0, 2)) {
        case 0:
            add("TRN101", "B738", -18, -5, 10000, 240, 90, "ITKO", airport.c_str(), false);
            add("TRN102", "A320", -3, -5, 10000, 230, 270, airport.c_str(), "IPPH", false);
            add("TRN103", "E190", -30, 8, 7000, 180, 120, "IZOL", airport.c_str(), false);
            break;
        case 1:
            add("TRN201", "B738", -20, 0, 6000, 180, 90, "ITKO", airport.c_str(), false);
            add("TRN202", "A320", -30, 8, 5000, 160, 120, "IBTH", airport.c_str(), false);
            add("TRN203", "C172", 1, 1, 0, 0, 90, airport.c_str(), "IRFD", true);
            break;
        default:
            add("TRN301", "B738", -24, -4, 8000, 220, 90, "ITKO", airport.c_str(), false);
            add("TRN302", "A320", 1.5, 1.5, 0, 0, 180, airport.c_str(), "IPPH", true);
            add("TRN303", "B77W", -10, 14, 34000, 480, 150, "IRFD", "IBLT", false);
            break;
    }
    return out;
}

std::vector<OpsConflict> opsConflicts(const std::vector<Aircraft>& aircraft) {
    std::vector<OpsConflict> out;
    for (size_t i = 0; i < aircraft.size(); ++i) {
        const auto& a = aircraft[i];
        if (a.ground || a.speed < 40) continue;
        for (size_t j = i + 1; j < aircraft.size(); ++j) {
            const auto& b = aircraft[j];
            if (b.ground || b.speed < 40) continue;
            const double dx = b.x - a.x, dy = b.y - a.y;
            const double distance = std::hypot(dx, dy) / NM_UNITS;
            if (distance > 80.0) continue;
            const int vertical = std::abs(a.altitude - b.altitude);
            if (vertical >= 1000) continue;
            const double aSpeed = a.groundspeed > 0 ? a.groundspeed : a.speed;
            const double bSpeed = b.groundspeed > 0 ? b.groundspeed : b.speed;
            const double va = aSpeed / 3600.0, vb = bSpeed / 3600.0;
            const double ax = std::sin(a.heading * kPi / 180.0) * va;
            const double ay = -std::cos(a.heading * kPi / 180.0) * va;
            const double bx = std::sin(b.heading * kPi / 180.0) * vb;
            const double by = -std::cos(b.heading * kPi / 180.0) * vb;
            const double rx = dx / NM_UNITS, ry = dy / NM_UNITS;
            const double vx = bx - ax, vy = by - ay;
            const double vv = vx * vx + vy * vy;
            double t = vv > 0.000001 ? -(rx * vx + ry * vy) / vv : 0.0;
            t = std::clamp(t, 0.0, 90.0);
            const double cpa = std::hypot(rx + vx * t, ry + vy * t);
            if (cpa >= 3.0) continue;
            OpsConflict row;
            row.first = a.callsign.empty() ? a.key : a.callsign;
            row.second = b.callsign.empty() ? b.key : b.callsign;
            row.distanceNm = distance;
            row.cpaNm = cpa;
            row.verticalFt = vertical;
            row.secondsToCpa = (int)std::lround(t);
            out.push_back(row);
        }
    }
    std::sort(out.begin(), out.end(), [](const OpsConflict& a, const OpsConflict& b) {
        if (a.cpaNm != b.cpaNm) return a.cpaNm < b.cpaNm;
        return a.secondsToCpa < b.secondsToCpa;
    });
    return out;
}

std::vector<OpsSequenceRow> opsSequence(const std::vector<Aircraft>& aircraft,
                                        const std::string& airport) {
    std::vector<OpsSequenceRow> out;
    const auto* field = findAirport(airport);
    if (!field) return out;
    for (const auto& ac : aircraft) {
        const double distanceNm = std::hypot(ac.x - field->x, ac.y - field->y) / NM_UNITS;
        if (distanceNm > 60.0) continue;
        const bool plannedArrival = upper(ac.arr) == airport;
        const bool plannedDeparture = upper(ac.dep) == airport;
        // The website also lists unplanned arrivals and ground traffic near
        // the field; a missing plan must not make an aircraft disappear.
        const bool arrival = plannedArrival || (!ac.ground && ac.arr.empty());
        const bool departure = plannedDeparture || ac.ground;
        if (!arrival && !departure) continue;
        OpsSequenceRow row;
        row.key = flightKey(ac);
        row.callsign = ac.callsign.empty() ? ac.key : ac.callsign;
        row.type = ac.type;
        row.airport = arrival ? ac.dep : ac.arr;
        row.runway = "";
        row.kind = arrival ? "ARR" : "DEP";
        row.distanceNm = distanceNm;
        row.altitude = ac.altitude;
        row.ground = ac.ground;
        row.etaSeconds = ac.speed > 0 ? (int)std::lround(distanceNm / ac.speed * 3600.0) : -1;
        out.push_back(row);
    }
    std::sort(out.begin(), out.end(), [](const OpsSequenceRow& a, const OpsSequenceRow& b) {
        if (a.etaSeconds < 0) return false;
        if (b.etaSeconds < 0) return true;
        return a.etaSeconds < b.etaSeconds;
    });
    return out;
}

// ---------------------------------------------------------------------------
// 9.1.0 ATC Desk: one picture of the sector. The numbers are computed from the
// frame the scope already draws, so opening the desk sends no extra request.
// ---------------------------------------------------------------------------

SectorFlow sectorFlow(const std::vector<Aircraft>& aircraft, const std::string& airport, double radiusNm) {
    SectorFlow flow;
    const auto* field = findAirport(airport);
    if (!field) return flow;
    const double radius = std::max(1.0, radiusNm);
    for (const auto& ac : aircraft) {
        if (upper(ac.arr) == airport) ++flow.arrivals;
        if (upper(ac.dep) == airport) ++flow.departures;
        const double dx = ac.x - field->x;
        const double dy = ac.y - field->y;
        const double distance = std::hypot(dx, dy) / NM_UNITS;
        const bool inside = distance <= radius;
        if (inside) ++flow.inside;
        if (ac.speed <= 40) continue;
        // Bearing FROM the field TO the aircraft. The opposite course points
        // back at the field.
        const double bearing = std::atan2(dx, -dy) * 180.0 / kPi;
        const int outbound = (int)std::lround(bearing + 360.0) % 360;
        const int inbound = (outbound + 180) % 360;
        if (!inside && distance <= radius + 45.0 &&
            std::abs(headingDiff(ac.heading, inbound)) <= 75) {
            ++flow.expectedIn;
        }
        if (inside && std::abs(headingDiff(ac.heading, outbound)) <= 75) {
            ++flow.expectedOut;
        }
    }
    flow.conflicts = (int)opsConflicts(aircraft).size();
    return flow;
}

std::string nearestTaxiwayName(const std::string& icao, double x, double y) {
    const LayoutAirport* layout = findAirportLayout(icao);
    if (!layout) return {};
    // 1.1 world units is about 200 ft: a taxiway name is only useful when the
    // aircraft is actually on that pavement. The labels come from the same
    // airport-layouts.json the web ground view draws.
    double best = 1.1;
    std::string name;
    for (const auto& label : layout->labels) {
        if (label.kind != "taxiway" || label.text.empty()) continue;
        const double distance = std::hypot((double)label.x - x, (double)label.y - y);
        if (distance < best) {
            best = distance;
            name = label.text;
        }
    }
    return name;
}

std::string sectorBriefText(const std::vector<Aircraft>& aircraft, const std::string& airport,
                            double radiusNm, const std::string& selectedKey) {
    const SectorFlow flow = sectorFlow(aircraft, airport, radiusNm);
    char line[240];
    std::string report = "ATC24 SECTOR BRIEF - " + airport + "\n";
    std::snprintf(line, sizeof(line),
                  "Flow: %d in field, %d expected in, %d expected out | %d arrivals, %d departures | %d conflict(s)\n",
                  flow.inside, flow.expectedIn, flow.expectedOut, flow.arrivals, flow.departures, flow.conflicts);
    report += line;
    const auto sequence = opsSequence(aircraft, airport);
    if (!sequence.empty()) {
        report += "Sequence:\n";
        int count = 0;
        for (const auto& row : sequence) {
            if (count++ >= 20) break;
            std::snprintf(line, sizeof(line), "  %s %s %s %s %s  ETA %d:%02d  %d ft\n",
                          row.kind.c_str(), row.callsign.c_str(), row.type.c_str(),
                          row.airport.c_str(), row.ground ? "GROUND" : "",
                          std::max(0, row.etaSeconds) / 60, std::max(0, row.etaSeconds) % 60,
                          row.altitude);
            report += line;
        }
    } else {
        report += "No planned arrivals or departures for this field.\n";
    }
    const auto conflicts = opsConflicts(aircraft);
    if (!conflicts.empty()) {
        report += "Conflicts:\n";
        for (size_t i = 0; i < conflicts.size() && i < 6; ++i) {
            const auto& row = conflicts[i];
            std::snprintf(line, sizeof(line), "  %s / %s  CPA %.1f NM in %d s\n",
                          row.first.c_str(), row.second.c_str(), row.cpaNm, row.secondsToCpa);
            report += line;
        }
    }
    for (const auto& ac : aircraft) {
        if (flightKey(ac) != selectedKey) continue;
        std::snprintf(line, sizeof(line), "Selected: %s %s %s-%s  %d ft  %d kt  HDG %03d\n",
                      ac.callsign.c_str(), ac.type.c_str(), ac.dep.c_str(), ac.arr.c_str(),
                      ac.altitude, ac.groundspeed > 0 ? ac.groundspeed : ac.speed, ac.heading);
        report += line;
        const std::string taxiway = nearestTaxiwayName(airport, ac.x, ac.y);
        if (!taxiway.empty()) report += "Taxiway: " + taxiway + "\n";
        break;
    }
    return report;
}

std::string opsHandoverText(const std::vector<Aircraft>& aircraft,
                            const std::vector<AtisReport>& atis,
                            const std::vector<Controller>& controllers,
                            const std::string& airport) {
    std::string report = "ATC24 OPS HANDOVER - " + airport + "\n";
    for (const auto& entry : atis) {
        if (entry.airport == airport) {
            report += "ATIS " + entry.letter + ": " + firstLine(entry) + "\n";
            break;
        }
    }
    int airborne = 0;
    for (const auto& ac : aircraft) {
        if (!ac.ground) ++airborne;
    }
    const auto sequence = opsSequence(aircraft, airport);
    int arrivals = 0, departures = 0;
    for (const auto& row : sequence) {
        if (row.kind == "ARR") ++arrivals; else ++departures;
    }
    report += "Traffic: " + std::to_string(aircraft.size()) + " (" + std::to_string(airborne) +
              " airborne, " + std::to_string((int)aircraft.size() - airborne) + " ground)\n";
    report += "Arrivals: " + std::to_string(arrivals) + " - Departures: " + std::to_string(departures) +
              " - Conflicts: " + std::to_string(opsConflicts(aircraft).size()) + "\n";
    report += "Positions: ";
    std::string positions;
    for (const auto& c : controllers) {
        if (c.airport != airport && controllerField(c.airport) != airport) continue;
        if (!positions.empty()) positions += ", ";
        positions += c.holder + " " + c.position;
    }
    report += positions.empty() ? "none online\n" : positions + "\n";
    report += "Next arrivals:\n";
    int count = 0;
    for (const auto& row : sequence) {
        if (row.kind != "ARR") continue;
        report += "  " + row.callsign + " " + row.type + " - " +
                  std::to_string((int)std::lround(row.distanceNm)) + " NM, ETA " +
                  std::to_string(std::max(0, row.etaSeconds / 60)) + " min\n";
        if (++count == 4) break;
    }
    if (!count) report += "  none\n";
    return report;
}

// ---------------------------------------------------------------------------
// Loading and saving
// ---------------------------------------------------------------------------

void App::loadExtras() {
    extras.routes.clear();
    std::string data;
    if (readFile(appDataFile(L"centre-routes.txt"), data)) {
        std::istringstream lines(data);
        std::string line;
        while (std::getline(lines, line)) {
            if (line.rfind("R|", 0) != 0) continue;
            const auto parts = atc::split(line, '|');
            if (parts.size() < 7) continue;
            CentreRoute route;
            route.airport = parts[1];
            route.kind = parts[2];
            route.name = parts[3];
            try {
                route.color = std::stoi(parts[4]);
                route.visible = std::stoi(parts[5]) != 0;
            } catch (...) {
                continue;
            }
            route.points = parseRoutePoints(parts[6]);
            if (route.points.size() >= 2 && !route.airport.empty()) extras.routes.push_back(std::move(route));
        }
    }
    std::string sky;
    if (readFile(appDataFile(L"sky-art.txt"), sky)) {
        std::istringstream lines(sky);
        std::string line;
        while (std::getline(lines, line)) {
            if (line.rfind("N|", 0) == 0) extras.skyName = line.substr(2);
            else if (line.rfind("P|", 0) == 0) {
                for (const auto& point : parseRoutePoints(line.substr(2))) {
                    extras.skyPoints.push_back({point.x, point.y});
                }
            }
        }
    }
    std::string session;
    if (readFile(appDataFile(L"planner-session.txt"), session)) {
        const auto parts = atc::split(session, '|');
        if (parts.size() >= 4 && parts[0] == "S") {
            extras.planner.callsign = parts[1];
            try { extras.planner.startedAt = std::stoll(parts[2]); } catch (...) {}
            extras.planner.active = parts[3] == "1";
        }
    }
}

void App::saveCentreRoutes() {
    std::string data;
    for (const auto& route : extras.routes) {
        data += "R|" + route.airport + "|" + route.kind + "|" + route.name + "|" +
                std::to_string(route.color) + "|" + (route.visible ? "1" : "0") + "|" +
                routePointText(route.points) + "\n";
    }
    writeFileAtomic(appDataFile(L"centre-routes.txt"), data);
}

void App::saveSkyArt() {
    std::string data = "N|" + extras.skyName + "\n";
    std::vector<RoutePoint> points;
    for (const auto& point : extras.skyPoints) points.push_back({point.x, point.y});
    data += "P|" + routePointText(points) + "\n";
    writeFileAtomic(appDataFile(L"sky-art.txt"), data);
}

void App::savePlannerSession() {
    const std::string data = "S|" + extras.planner.callsign + "|" +
                             std::to_string(extras.planner.startedAt) + "|" +
                             (extras.planner.active ? "1" : "0") + "\n";
    writeFileAtomic(appDataFile(L"planner-session.txt"), data);
}

// ---------------------------------------------------------------------------
// OPS page
// ---------------------------------------------------------------------------

namespace {

// dAlt over the last two server trail points. The feed appends one point per
// ~3 s refresh, so this is the same trend the website derives from fpm.
int trailFpm(const Aircraft& ac) {
    if (ac.trail.size() < 2) return 0;
    const auto& last = ac.trail.back();
    const auto& previous = ac.trail[ac.trail.size() - 2];
    const double dAlt = last[2] - previous[2];
    return (int)std::lround(dAlt / 3.0 * 60.0);
}

int trailAgeSeconds(const Aircraft& ac) {
    if (ac.trail.size() < 2) return -1;
    return (int)(ac.trail.size() - 1) * 3;
}

std::string trafficKind(const Aircraft& ac, const std::string& station) {
    const std::string dep = upper(ac.dep);
    const std::string arr = upper(ac.arr);
    if (!station.empty()) {
        if (arr == station) return "ARR";
        if (dep == station) return "DEP";
        return dep.empty() && arr.empty() ? "" : "OVER";
    }
    if (!dep.empty() && !arr.empty()) return "OVER";
    if (!arr.empty()) return "ARR";
    if (!dep.empty()) return "DEP";
    return "";
}

struct OpsTrafficRow {
    std::string key;
    std::string callsign;
    std::string type;
    std::string dep;
    std::string arr;
    std::string kind;
    std::string runway;
    std::string conflictReason;
    int altitude = 0;
    int speed = 0;
    int heading = 0;
    int fpm = 0;
    int trailAge = -1;
    int runwaySeq = 0;
    int runwayTotal = 0;
    int rank = 4;
    double distanceNm = 0.0;
    double conflictCpa = 0.0;
    bool hasDistance = false;
    bool ground = false;
    bool emergency = false;
    bool conflict = false;
    bool approach = false;
    bool descending = false;
    bool runwayConflict = false;
    double conflictTime = 1e9;
};

int opsTrafficRank(const OpsTrafficRow& row) {
    if (row.emergency) return 0;
    if (row.conflict) return 1;
    if (row.approach) return 2;
    if (row.descending) return 3;
    if (row.ground) return 5;
    return 4;
}

std::string altitudeBandId(const OpsTrafficRow& row) {
    if (row.ground) return "ground";
    if (row.altitude < 5000) return "low";
    if (row.altitude < 15000) return "mid";
    if (row.altitude < 25000) return "high";
    return "ultra";
}

// src/trafficList.js asks findConflicts() for a 90 s / 40 NM horizon. The
// OPS CONFLICTS tab shares the 90 s / 80 NM view; the live list uses this
// closer copy so a row's CONFLICT badge means the same pair the website shows.
std::vector<OpsConflict> trafficListConflicts(const std::vector<Aircraft>& traffic) {
    std::vector<OpsConflict> out;
    for (size_t i = 0; i < traffic.size(); ++i) {
        const auto& a = traffic[i];
        if (a.ground) continue;
        for (size_t j = i + 1; j < traffic.size(); ++j) {
            const auto& b = traffic[j];
            if (b.ground) continue;
            const double dx = b.x - a.x, dy = b.y - a.y;
            const double current = std::hypot(dx, dy) / NM_UNITS;
            if (current > 40.0) continue;
            const int vertical = std::abs(a.altitude - b.altitude);
            if (vertical >= 1000) continue;
            const double aSpeed = a.groundspeed > 0 ? a.groundspeed : a.speed;
            const double bSpeed = b.groundspeed > 0 ? b.groundspeed : b.speed;
            const double va = aSpeed / 3600.0, vb = bSpeed / 3600.0;
            const double ax = std::sin(a.heading * kPi / 180.0) * va;
            const double ay = -std::cos(a.heading * kPi / 180.0) * va;
            const double bx = std::sin(b.heading * kPi / 180.0) * vb;
            const double by = -std::cos(b.heading * kPi / 180.0) * vb;
            const double rx = dx / NM_UNITS, ry = dy / NM_UNITS;
            const double vx = bx - ax, vy = by - ay;
            const double vv = vx * vx + vy * vy;
            double t = vv > 0.000001 ? -(rx * vx + ry * vy) / vv : 0.0;
            t = std::clamp(t, 0.0, 90.0);
            const double cpa = std::hypot(rx + vx * t, ry + vy * t);
            if (cpa >= 3.0) continue;
            OpsConflict row;
            row.first = a.callsign.empty() ? a.key : a.callsign;
            row.second = b.callsign.empty() ? b.key : b.callsign;
            row.distanceNm = current;
            row.cpaNm = cpa;
            row.verticalFt = vertical;
            row.secondsToCpa = (int)std::lround(t);
            out.push_back(row);
        }
    }
    std::sort(out.begin(), out.end(), [](const OpsConflict& a, const OpsConflict& b) {
        if (a.secondsToCpa != b.secondsToCpa) return a.secondsToCpa < b.secondsToCpa;
        if (a.cpaNm != b.cpaNm) return a.cpaNm < b.cpaNm;
        return a.first < b.first;
    });
    return out;
}

// The same field-wind rule as radar.cpp's airportWind(): a ground report
// inside 2 NM first, then any aircraft report inside 8 NM.
runwayqueue::Wind windForField(const Snapshot& snap, const std::string& icao) {
    const AirportPoint* field = findAirport(icao);
    runwayqueue::Wind result;
    if (!field) return result;
    float bestGround = 1e9f, bestAny = 1e9f;
    runwayqueue::Wind ground, any;
    for (const auto& ac : snap.aircraft) {
        if (ac.wind.empty()) continue;
        const size_t slash = ac.wind.find('/');
        if (slash == std::string::npos) continue;
        int dir = 0, spd = 0;
        try {
            dir = std::stoi(ac.wind.substr(0, slash));
            spd = std::stoi(ac.wind.substr(slash + 1));
        } catch (...) { continue; }
        const float dx = (float)(ac.x - field->x);
        const float dy = (float)(ac.y - field->y);
        const float distance = std::sqrt(dx * dx + dy * dy) / NM_UNITS;
        runwayqueue::Wind candidate;
        candidate.valid = true;
        candidate.dir = dir;
        candidate.spd = spd;
        if (ac.ground && distance <= 2.0f && distance < bestGround) {
            bestGround = distance;
            ground = candidate;
        }
        if (distance <= 8.0f && distance < bestAny) {
            bestAny = distance;
            any = candidate;
        }
    }
    return ground.valid ? ground : any;
}

// One queue refresh for the frame. The queue is stateful (runway hysteresis),
// so it must live on App; this function only converts the feed to its input.
runwayqueue::Result updateOpsQueue(App& app, const Snapshot& snap,
                                   const std::vector<Aircraft>& traffic) {
    const auto pairs = trafficListConflicts(traffic);
    std::unordered_map<std::string, OpsConflict> conflictByCallsign;
    for (const auto& pair : pairs) {
        auto keep = [&](const std::string& callsign) {
            auto found = conflictByCallsign.find(callsign);
            if (found == conflictByCallsign.end() || pair.secondsToCpa < found->second.secondsToCpa) {
                conflictByCallsign[callsign] = pair;
            }
        };
        keep(pair.first);
        keep(pair.second);
    }

    std::vector<runwayqueue::InputRow> rows;
    rows.reserve(traffic.size());
    for (const auto& ac : traffic) {
        const std::string key = flightKey(ac);
        if (key.empty() || upper(ac.arr).empty()) continue;
        runwayqueue::InputRow row;
        row.id = key;
        row.callsign = ac.callsign.empty() ? key : ac.callsign;
        row.type = ac.type;
        row.dep = ac.dep;
        row.arr = ac.arr;
        // App::Aircraft stores world units; the feed fixture and the browser
        // queue use position * 100.
        row.x = ac.x * 100.0;
        row.y = ac.y * 100.0;
        row.altitude = ac.altitude;
        row.speed = ac.groundspeed > 0 ? ac.groundspeed : ac.speed;
        row.ground = ac.ground;
        row.emergency = ac.emergency || ac.emergencyFeed;
        row.descending = trailFpm(ac) <= -300;
        auto conflict = conflictByCallsign.find(row.callsign);
        row.priorityConflict = conflict != conflictByCallsign.end();
        row.conflictTime = row.priorityConflict ? conflict->second.secondsToCpa : -1.0;
        const AirportPoint* arrival = findAirport(upper(ac.arr));
        if (arrival && !ac.ground) {
            const double distance = std::hypot(ac.x - arrival->x, ac.y - arrival->y) / NM_UNITS;
            row.approach = distance <= 20.0
                || (distance <= 40.0 && (row.descending || ac.altitude <= 15000));
        }
        rows.push_back(std::move(row));
    }
    app.opsRunwayResult = app.opsRunwayQueue.update(rows, (long long)GetTickCount64(),
        [&](const std::string& icao) { return windForField(snap, icao); });
    return app.opsRunwayResult;
}

std::vector<OpsTrafficRow> buildOpsTrafficRows(App& app, const Snapshot& snap,
                                                const std::vector<Aircraft>& traffic) {
    updateOpsQueue(app, snap, traffic);
    const auto pairs = trafficListConflicts(traffic);
    std::unordered_map<std::string, OpsConflict> conflicts;
    auto consider = [&](const std::string& callsign, const OpsConflict& pair) {
        auto found = conflicts.find(callsign);
        if (found == conflicts.end()
            || pair.secondsToCpa < found->second.secondsToCpa
            || (pair.secondsToCpa == found->second.secondsToCpa && pair.cpaNm < found->second.cpaNm)) {
            conflicts[callsign] = pair;
        }
    };
    for (const auto& pair : pairs) {
        consider(pair.first, pair);
        consider(pair.second, pair);
    }
    const AirportPoint* field = findAirport(app.airport);
    const std::string station = upper(app.airport);
    std::vector<OpsTrafficRow> rows;
    rows.reserve(traffic.size());
    for (const auto& ac : traffic) {
        OpsTrafficRow row;
        row.key = flightKey(ac);
        if (row.key.empty()) continue;
        row.callsign = ac.callsign.empty() ? row.key : ac.callsign;
        row.type = ac.type;
        row.dep = upper(ac.dep);
        row.arr = upper(ac.arr);
        row.kind = trafficKind(ac, station);
        row.emergency = ac.emergency || ac.emergencyFeed;
        row.altitude = ac.altitude;
        row.speed = ac.groundspeed > 0 ? ac.groundspeed : ac.speed;
        row.heading = ac.heading;
        row.fpm = trailFpm(ac);
        row.trailAge = trailAgeSeconds(ac);
        row.ground = ac.ground;
        if (field) {
            row.distanceNm = std::hypot(ac.x - field->x, ac.y - field->y) / NM_UNITS;
            row.hasDistance = true;
        }
        const AirportPoint* arrival = findAirport(row.arr);
        if (arrival && !ac.ground) {
            const double distance = std::hypot(ac.x - arrival->x, ac.y - arrival->y) / NM_UNITS;
            row.approach = distance <= 20.0
                || (distance <= 40.0 && (row.fpm <= -300 || ac.altitude <= 15000));
        }
        auto conflict = conflicts.find(row.callsign);
        if (conflict != conflicts.end()) {
            row.conflict = true;
            row.conflictCpa = conflict->second.cpaNm;
            row.conflictTime = conflict->second.secondsToCpa;
        }
        row.descending = row.fpm <= -300 && !row.ground;
        row.rank = opsTrafficRank(row);
        auto assignment = app.opsRunwayResult.byId.find(row.key);
        if (assignment != app.opsRunwayResult.byId.end()) {
            row.runway = assignment->second.rwy;
            row.runwaySeq = assignment->second.runwaySeq;
            row.runwayTotal = assignment->second.runwayTotal;
            row.runwayConflict = assignment->second.runwayConflict;
            row.conflictReason = assignment->second.conflictReason;
        }
        rows.push_back(std::move(row));
    }
    std::sort(rows.begin(), rows.end(), [](const OpsTrafficRow& a, const OpsTrafficRow& b) {
        if (a.rank != b.rank) return a.rank < b.rank;
        if (a.conflictTime != b.conflictTime) return a.conflictTime < b.conflictTime;
        if (a.conflictCpa != b.conflictCpa) return a.conflictCpa < b.conflictCpa;
        if (a.hasDistance != b.hasDistance) return a.hasDistance;
        if (a.distanceNm != b.distanceNm) return a.distanceNm < b.distanceNm;
        return a.callsign < b.callsign;
    });
    return rows;
}

} // namespace

void App::drawOps(Rect body) {
    auto snap = snapshot();
    std::vector<Aircraft> synthetic;
    if (extras.trainingActive) synthetic = trainingTraffic(airport, extras.trainingScenario);
    const std::vector<Aircraft>& traffic = extras.trainingActive ? synthetic : snap->aircraft;
    float y = body.y;
    const char* tabs[] = {"CONFLICTS", "SEQUENCE", "HANDOVER", "TRAINING", "TRAFFIC", "FLOW", "RUNWAY"};
    float x = body.x;
    for (int i = 0; i < 7; ++i) {
        const float width = ui.textWidth(utf8ToWide(tabs[i]), 8.2f, true, false) + 24.0f;
        Rect tab(x, y, width, 28);
        const bool active = extras.opsTab == i;
        ui.fill(tab, active ? palette::ACCENT.withAlpha(0.16f) : palette::CONTROL, 6.0f);
        ui.stroke(tab, active ? palette::ACCENT.withAlpha(0.55f) : palette::BORDER, 1.0f, 6.0f);
        ui.text(tab, utf8ToWide(tabs[i]), active ? palette::TEXT_COLOR : palette::DIM, 8.2f, true,
                Align::Center, false, false, Align::Center);
        hit(tab, "opsw:tab:" + std::to_string(i));
        x += width + 4.0f;
    }
    button(Rect(body.right() - 96, y, 96, 28), "COPY", "opsw:copy", false, true);
    if (extras.trainingActive) {
        button(Rect(body.right() - 214, y, 112, 28), "STOP TRAINING", "opsw:training:stop", true, true);
    }
    y += 38;

    if (extras.trainingActive) {
        ui.text(Rect(body.x, y, body.w, 16),
                utf8ToWide("TRAINING DATA - THE LIVE RADAR AND FEED ARE NOT CHANGED"),
                palette::WARNING, 8.0f, true, Align::Leading, true);
        y += 22;
    }

    if (extras.opsTab == 0) {
        const auto conflicts = opsConflicts(traffic);
        Rect card(body.x, y, body.w, 40);
        ui.fill(card, palette::PANEL, 8.0f);
        ui.stroke(card, conflicts.empty() ? palette::SUCCESS.withAlpha(0.45f) : palette::WARNING.withAlpha(0.45f), 1.0f, 8.0f);
        ui.text(Rect(card.x + 14, card.y + 6, card.w - 28, 14), L"PAIRWISE LOSS-OF-SEPARATION PREDICTIONS", palette::FAINT, 7.8f, true, Align::Leading, true);
        ui.text(Rect(card.x + 14, card.y + 20, card.w - 28, 16),
                conflicts.empty() ? L"No predicted loss of separation inside 3 NM / 1000 ft."
                                  : utf8ToWide(std::to_string(conflicts.size()) + " pair(s) need a look."),
                conflicts.empty() ? palette::SUCCESS : palette::WARNING, 9.4f, true, Align::Leading, true);
        y += 48;
        const char* headers[] = {"PAIR", "NOW", "CPA", "VERT", "TIME"};
        const float widths[] = {0.40f, 0.14f, 0.14f, 0.14f, 0.14f};
        float hx = body.x;
        for (int i = 0; i < 5; ++i) {
            ui.text(Rect(hx, y, body.w * widths[i], 16), utf8ToWide(headers[i]), palette::FAINT, 7.4f, true, Align::Leading, true);
            hx += body.w * widths[i];
        }
        y += 18;
        ui.clip(Rect(body.x, y, body.w, body.bottom() - y - 20));
        for (const auto& row : conflicts) {
            Rect line(body.x, y, body.w, 32);
            if (line.bottom() < body.y || line.y > body.bottom()) { y += 34; continue; }
            ui.fill(line, palette::PANEL_SOFT, 6.0f);
            ui.fill({line.x, line.y, 3, line.h}, row.cpaNm < 1.0 ? palette::DANGER : palette::WARNING, 1.5f);
            float cx = line.x + 10;
            ui.text(Rect(cx, line.y, line.w * 0.39f, line.h), utf8ToWide(row.first + "  /  " + row.second), palette::TEXT_COLOR, 9.2f, true, Align::Leading, true, false, Align::Center);
            cx += line.w * 0.40f;
            char buffer[40];
            std::snprintf(buffer, sizeof(buffer), "%.1f NM", row.distanceNm);
            ui.text(Rect(cx, line.y, line.w * 0.14f, line.h), utf8ToWide(buffer), palette::DIM, 8.6f, false, Align::Leading, true, false, Align::Center);
            cx += line.w * 0.14f;
            std::snprintf(buffer, sizeof(buffer), "%.1f NM", row.cpaNm);
            ui.text(Rect(cx, line.y, line.w * 0.14f, line.h), utf8ToWide(buffer), row.cpaNm < 2.0 ? palette::DANGER : palette::WARNING, 8.6f, true, Align::Leading, true, false, Align::Center);
            cx += line.w * 0.14f;
            std::snprintf(buffer, sizeof(buffer), "%d ft", row.verticalFt);
            ui.text(Rect(cx, line.y, line.w * 0.14f, line.h), utf8ToWide(buffer), palette::DIM, 8.6f, false, Align::Leading, true, false, Align::Center);
            cx += line.w * 0.14f;
            std::snprintf(buffer, sizeof(buffer), "%02d:%02d", row.secondsToCpa / 60, row.secondsToCpa % 60);
            ui.text(Rect(cx, line.y, line.w * 0.14f, line.h), utf8ToWide(buffer), palette::CYAN, 8.6f, true, Align::Leading, true, false, Align::Center);
            y += 34;
        }
        ui.clipPop();
    } else if (extras.opsTab == 1) {
        auto rows = opsSequence(traffic, airport);
        const auto queue = updateOpsQueue(*this, *snap, traffic);
        for (auto& row : rows) {
            auto assignment = queue.byId.find(row.key);
            if (assignment == queue.byId.end()) continue;
            row.runway = assignment->second.rwy;
            row.runwaySeq = assignment->second.runwaySeq;
            row.runwayTotal = assignment->second.runwayTotal;
            row.runwayConflict = assignment->second.runwayConflict;
            row.conflictReason = assignment->second.conflictReason;
        }
        // The RWY column must read 1, 2, 3 top to bottom even when the old
        // ETA order would put a later queue number first. Unqueued departures
        // follow in ETA order.
        std::sort(rows.begin(), rows.end(), [](const OpsSequenceRow& a, const OpsSequenceRow& b) {
            const bool qa = a.runwaySeq > 0, qb = b.runwaySeq > 0;
            if (qa != qb) return qa;
            if (qa && a.runwaySeq != b.runwaySeq) return a.runwaySeq < b.runwaySeq;
            if (a.etaSeconds < 0) return false;
            if (b.etaSeconds < 0) return true;
            return a.etaSeconds < b.etaSeconds;
        });
        const int runwayRows = (int)std::count_if(rows.begin(), rows.end(),
            [](const OpsSequenceRow& row) { return !row.runway.empty(); });
        const int runwayWarnings = (int)std::count_if(rows.begin(), rows.end(),
            [](const OpsSequenceRow& row) { return row.runwayConflict; });
        ui.text(Rect(body.x, y, body.w, 18), utf8ToWide("ARRIVALS AND DEPARTURES - " + airport),
                palette::ACCENT, 8.6f, true, Align::Leading, true);
        ui.text(Rect(body.x, y, body.w, 18),
                utf8ToWide(std::to_string(runwayRows) + " RUNWAY QUEUED" +
                           (runwayWarnings ? "  ·  " + std::to_string(runwayWarnings) + " SPACING WARNING" : "")),
                runwayWarnings ? palette::WARNING : palette::FAINT, 7.8f, true,
                Align::Trailing, true);
        y += 22;
        const char* headers[] = {"KIND", "CALLSIGN", "TYPE", "FROM/TO", "DIST", "ETA", "ALT", "RWY  #n/m"};
        const float widths[] = {0.08f, 0.15f, 0.10f, 0.13f, 0.11f, 0.10f, 0.11f, 0.22f};
        float hx = body.x;
        for (int i = 0; i < 8; ++i) {
            ui.text(Rect(hx, y, body.w * widths[i], 14), utf8ToWide(headers[i]), palette::FAINT, 7.2f, true, Align::Leading, true);
            hx += body.w * widths[i];
        }
        y += 16;
        ui.clip(Rect(body.x, y, body.w, body.bottom() - y - 12));
        for (const auto& row : rows) {
            Rect line(body.x, y, body.w, 30);
            if (line.y + line.h > body.y && line.y < body.bottom()) {
                ui.fill(line, row.runwayConflict ? palette::DANGER.withAlpha(0.12f)
                          : (row.kind == "ARR" ? palette::PANEL_SOFT : palette::PANEL), 5.0f);
                float cx = line.x + 8;
                ui.text(Rect(cx, line.y, line.w * 0.08f, line.h), utf8ToWide(row.kind), row.kind == "ARR" ? palette::CYAN : palette::WARNING, 8.2f, true, Align::Leading, true, false, Align::Center);
                cx += line.w * 0.08f;
                ui.text(Rect(cx, line.y, line.w * 0.15f, line.h), utf8ToWide(row.callsign), palette::TEXT_COLOR, 9.0f, true, Align::Leading, true, false, Align::Center);
                cx += line.w * 0.15f;
                ui.text(Rect(cx, line.y, line.w * 0.10f, line.h), utf8ToWide(row.type), palette::DIM, 8.4f, false, Align::Leading, true, false, Align::Center);
                cx += line.w * 0.10f;
                ui.text(Rect(cx, line.y, line.w * 0.13f, line.h), utf8ToWide(row.airport), palette::DIM, 8.4f, false, Align::Leading, true, false, Align::Center);
                cx += line.w * 0.13f;
                char buffer[32];
                std::snprintf(buffer, sizeof(buffer), "%.1f NM", row.distanceNm);
                ui.text(Rect(cx, line.y, line.w * 0.11f, line.h), utf8ToWide(buffer), palette::DIM, 8.4f, false, Align::Leading, true, false, Align::Center);
                cx += line.w * 0.11f;
                std::snprintf(buffer, sizeof(buffer), "%d:%02d", std::max(0, row.etaSeconds) / 60, std::max(0, row.etaSeconds) % 60);
                ui.text(Rect(cx, line.y, line.w * 0.10f, line.h), utf8ToWide(buffer), palette::CYAN, 8.4f, true, Align::Leading, true, false, Align::Center);
                cx += line.w * 0.10f;
                std::snprintf(buffer, sizeof(buffer), "%d ft", row.altitude);
                ui.text(Rect(cx, line.y, line.w * 0.11f, line.h), utf8ToWide(buffer), palette::DIM, 8.4f, false, Align::Leading, true, false, Align::Center);
                cx += line.w * 0.11f;
                std::string runwayText = "—";
                if (!row.runway.empty()) {
                    runwayText = "RWY " + row.runway;
                    if (row.runwaySeq > 0) runwayText += "  ·  #" + std::to_string(row.runwaySeq) + "/" + std::to_string(row.runwayTotal);
                    if (row.runwayConflict) runwayText += "  ⚠";
                }
                ui.text(Rect(cx, line.y, line.w * 0.22f - 8, line.h), utf8ToWide(runwayText),
                        row.runwayConflict ? palette::DANGER : (row.runway.empty() ? palette::FAINT : palette::SUCCESS),
                        8.2f, true, Align::Leading, true, false, Align::Center);
            }
            y += 32;
        }
        if (rows.empty()) {
            ui.text(Rect(body.x, y + 12, body.w, 24), L"No planned traffic for this field in the live feed.",
                    palette::DIM, 9.5f, false, Align::Leading, true);
        }
        ui.clipPop();
    } else if (extras.opsTab == 2) {
        const std::string brief = opsHandoverText(traffic, snap->atis, snap->controllers, airport);
        Rect card(body.x, y, body.w, body.h - 34);
        ui.fill(card, palette::PANEL, 9.0f);
        ui.stroke(card, palette::BORDER, 1.0f, 9.0f);
        ui.text(Rect(card.x + 14, card.y + 10, card.w - 28, body.h - 24),
                utf8ToWide(brief), palette::TEXT_COLOR, 9.6f, false, Align::Leading, false, true,
                Align::Leading, palette::uiFont());
    } else if (extras.opsTab == 3) {
        const int index = std::clamp(extras.trainingScenario, 0, 2);
        for (int i = 0; i < 3; ++i) {
            Rect tab(body.x + i * (body.w / 3.0f), y, body.w / 3.0f - 6, 30);
            const bool active = i == index;
            ui.fill(tab, active ? palette::ACCENT.withAlpha(0.20f) : palette::PANEL_SOFT, 6.0f);
            ui.stroke(tab, active ? palette::ACCENT.withAlpha(0.5f) : palette::BORDER, 1.0f, 6.0f);
            ui.text(tab, utf8ToWide(trainingTitle(i)), active ? palette::TEXT_COLOR : palette::DIM, 8.2f, true, Align::Center, false, false, Align::Center);
            hit(tab, "opsw:training:" + std::to_string(i));
        }
        y += 40;
        Rect card(body.x, y, body.w, body.bottom() - y - 8);
        ui.fill(card, palette::PANEL, 9.0f);
        ui.stroke(card, palette::BORDER, 1.0f, 9.0f);
        const auto training = trainingTraffic(airport, index);
        const int total = (int)training.size();
        const std::string summary = parity::trainingSummary(parity.training, total);
        ui.text(Rect(card.x + 16, card.y + 10, card.w - 32, 20), utf8ToWide(trainingTitle(index)), palette::ACCENT, 10.5f, true, Align::Leading, true);
        ui.text(Rect(card.x + 16, card.y + 32, card.w - 32, 18),
                utf8ToWide("SCORE " + std::to_string(parity.training.score) + "  ·  " +
                           std::to_string(parity.training.correct) + "/" + std::to_string(total) +
                           " correct  ·  " + std::to_string(parity.training.mistakes) + " mistake(s)"),
                parity.training.mistakes ? palette::WARNING : palette::SUCCESS, 9.0f, true, Align::Leading, true);
        float rowY = card.y + 56;
        for (const auto& ac : training) {
            Rect row(card.x + 12, rowY, card.w - 24, 66);
            ui.fill(row, palette::PANEL_SOFT, 6.0f);
            ui.stroke(row, palette::BORDER, 1.0f, 6.0f);
            const bool answered = std::find(parity.training.answered.begin(), parity.training.answered.end(), ac.callsign) != parity.training.answered.end();
            ui.text(Rect(row.x + 10, row.y + 6, 90, 18), utf8ToWide(ac.callsign), palette::TEXT_COLOR, 9.4f, true, Align::Leading, true);
            ui.text(Rect(row.x + 100, row.y + 6, row.w - 110, 18),
                    utf8ToWide(ac.type + "  ·  " + std::to_string(ac.altitude) + " ft  ·  " +
                               std::to_string(ac.speed) + " kt  ·  " + (ac.ground ? "GROUND" : "AIR")),
                    palette::DIM, 8.0f, false, Align::Leading, true);
            ui.text(Rect(row.x + 10, row.y + 24, row.w - 20, 16), utf8ToWide(parity::trainingInstruction(ac.callsign)),
                    palette::TEXT_COLOR, 8.2f, false, Align::Leading, true);
            const char* actions[] = {"land", "takeoff", "taxi", "hold", "emergency"};
            float bx = row.x + 10;
            for (const char* action : actions) {
                const float width = ui.textWidth(utf8ToWide(upper(action)), 7.4f, true, false) + 18.0f;
                button(Rect(bx, row.y + 42, width, 20), upper(action),
                       "opsw:training:act:" + ac.callsign + ":" + action, false, true, answered);
                bx += width + 4.0f;
            }
            if (answered) {
                const bool correct = std::none_of(parity.training.mistakeList.begin(), parity.training.mistakeList.end(),
                    [&](const std::string& line) { return line.rfind(ac.callsign + ":", 0) == 0; });
                ui.text(Rect(row.right() - 120, row.y + 6, 110, 18), correct ? L"CORRECT (+10)" : L"MISTAKE (-5)",
                        correct ? palette::SUCCESS : palette::DANGER, 7.8f, true, Align::Trailing, true);
            }
            rowY += 72;
        }
        const float footer = card.bottom() - 58;
        ui.text(Rect(card.x + 16, footer, card.w - 32, 16), L"MISTAKES", palette::FAINT, 7.4f, true, Align::Leading, true);
        if (parity.training.mistakeList.empty()) {
            ui.text(Rect(card.x + 16, footer + 16, card.w - 32, 16), L"No mistakes yet.", palette::DIM, 8.0f, false, Align::Leading, true);
        } else {
            float my = footer + 16;
            for (size_t i = 0; i < parity.training.mistakeList.size() && i < 3; ++i) {
                ui.text(Rect(card.x + 16, my, card.w - 32, 16), utf8ToWide(parity.training.mistakeList[i]),
                        palette::WARNING, 7.8f, false, Align::Leading, true);
                my += 16;
            }
        }
        button(Rect(card.x + 16, card.bottom() - 32, 150, 24), "OPEN CONFLICTS", "opsw:tab:0", false, true);
        ui.text(Rect(card.x + 176, card.bottom() - 28, card.w - 192, 18), utf8ToWide(summary),
                palette::DIM, 7.8f, false, Align::Leading, true);
    } else if (extras.opsTab == 5) {
        const auto& plan = parity.flow;
        Rect card(body.x, y, body.w, 62);
        ui.fill(card, palette::PANEL, 8.0f);
        ui.stroke(card, plan.busy ? palette::WARNING.withAlpha(0.5f) : palette::SUCCESS.withAlpha(0.4f), 1.0f, 8.0f);
        ui.text(Rect(card.x + 14, card.y + 8, card.w - 28, 16), L"DENSITY FLOW - ARRIVALS FIRST, THEN DEPARTURES",
                palette::FAINT, 7.8f, true, Align::Leading, true);
        ui.text(Rect(card.x + 14, card.y + 26, card.w - 28, 26), utf8ToWide(plan.summary),
                plan.busy ? palette::WARNING : palette::SUCCESS, 9.6f, true, Align::Leading, true);
        y += 70;
        const char* headers[] = {"PHASE", "CALLSIGN", "ACTION", "RWY", "REASON"};
        const float widths[] = {0.13f, 0.18f, 0.16f, 0.12f, 0.41f};
        float hx = body.x;
        for (int i = 0; i < 5; ++i) {
            ui.text(Rect(hx, y, body.w * widths[i], 14), utf8ToWide(headers[i]), palette::FAINT, 7.2f, true, Align::Leading, true);
            hx += body.w * widths[i];
        }
        y += 18;
        ui.clip(Rect(body.x, y, body.w, body.bottom() - y - 8));
        for (const auto& row : plan.sequence) {
            Rect line(body.x, y, body.w, 30);
            if (line.y + line.h > body.y && line.y < body.bottom()) {
                ui.fill(line, row.action.rfind("hold", 0) == 0 ? palette::WARNING.withAlpha(0.12f) : palette::PANEL_SOFT, 5.0f);
                float cx = line.x + 8;
                ui.text(Rect(cx, line.y, line.w * 0.13f, line.h), utf8ToWide(upper(row.phase)),
                        row.phase == "arrival" ? palette::CYAN : palette::WARNING, 8.2f, true, Align::Leading, true, false, Align::Center);
                cx += line.w * 0.13f;
                ui.text(Rect(cx, line.y, line.w * 0.18f, line.h), utf8ToWide(row.callsign), palette::TEXT_COLOR, 9.0f, true, Align::Leading, true, false, Align::Center);
                cx += line.w * 0.18f;
                ui.text(Rect(cx, line.y, line.w * 0.16f, line.h), utf8ToWide(upper(row.action)),
                        row.action.rfind("hold", 0) == 0 ? palette::WARNING : palette::SUCCESS, 8.2f, true, Align::Leading, true, false, Align::Center);
                cx += line.w * 0.16f;
                ui.text(Rect(cx, line.y, line.w * 0.12f, line.h), utf8ToWide(row.runway), palette::DIM, 8.2f, false, Align::Leading, true, false, Align::Center);
                cx += line.w * 0.12f;
                ui.text(Rect(cx, line.y, line.w * 0.41f - 8, line.h), utf8ToWide(row.reason), palette::DIM, 8.0f, false, Align::Leading, true, false, Align::Center);
            }
            y += 32;
        }
        if (plan.sequence.empty()) {
            ui.text(Rect(body.x, y + 12, body.w, 24), L"No live flow plan yet. The next feed frame fills this tab.",
                    palette::DIM, 9.2f, false, Align::Leading, true);
        }
        ui.clipPop();
        y = std::max(y, body.bottom() - 96);
        ui.text(Rect(body.x, y, body.w, 16), L"GND HELP", palette::FAINT, 7.6f, true, Align::Leading, true);
        y += 18;
        for (size_t i = 0; i < plan.gndHelp.size() && i < 4; ++i) {
            ui.text(Rect(body.x, y, body.w, 18), utf8ToWide(plan.gndHelp[i]), palette::DIM, 8.2f, false, Align::Leading, true);
            y += 18;
        }
    } else if (extras.opsTab == 6) {
        int windDir = 0, windSpeed = 0;
        const bool hasWind = fieldWind(*snap, windDir, windSpeed);
        std::vector<std::string> chartRunways;
        if (const auto* field = runwaydata::findAirport(airport.c_str())) {
            for (int i = 0; i < field->count; ++i) chartRunways.emplace_back(field->runways[i]);
        }
        const auto atisDep = atisRunwaysFor(*snap, airport, true);
        const auto atisArr = atisRunwaysFor(*snap, airport, false);
        std::string current = lastRecommendedRunway;
        if (current.empty()) current = snap->radarTools.weather.runway;
        if (current.empty() && !chartRunways.empty()) current = chartRunways.front();
        const auto pick = parity::pickRunwayChange(airport, chartRunways, windDir, windSpeed, atisDep, atisArr, current);
        Rect card(body.x, y, body.w, 118);
        ui.fill(card, palette::PANEL, 9.0f);
        ui.stroke(card, palette::BORDER, 1.0f, 9.0f);
        ui.fill({card.x, card.y, 4, card.h}, palette::CYAN, 2.0f);
        ui.text(Rect(card.x + 18, card.y + 10, card.w - 36, 20), L"WIND / RUNWAY CHANGE", palette::CYAN, 11.0f, true, Align::Leading, true);
        ui.text(Rect(card.x + 18, card.y + 36, card.w - 36, 18),
                utf8ToWide("Wind " + (hasWind ? std::string("available") : std::string("unavailable")) +
                           "  ·  " + (hasWind ? std::to_string(windDir) + " at " + std::to_string(windSpeed) + " kt" : "----")),
                palette::TEXT_COLOR, 9.0f, false, Align::Leading, true);
        ui.text(Rect(card.x + 18, card.y + 56, card.w - 36, 18),
                utf8ToWide("ATIS DEP " + (atisDep.empty() ? "----" : atisDep.front()) +
                           "  ·  ATIS ARR " + (atisArr.empty() ? "----" : atisArr.front())),
                palette::DIM, 8.8f, false, Align::Leading, true);
        ui.text(Rect(card.x + 18, card.y + 78, card.w - 36, 30),
                utf8ToWide(pick.valid ? "RUNWAY " + pick.runway + "  ·  " + pick.reason : "No published chart runway for this field."),
                pick.valid ? palette::SUCCESS : palette::WARNING, 9.2f, true, Align::Leading, true);
        y += 128;
        ui.text(Rect(body.x, y, body.w, 18), L"CHART RUNWAYS", palette::FAINT, 7.6f, true, Align::Leading, true);
        y += 20;
        float rx = body.x;
        for (const auto& rwy : chartRunways) {
            const float width = ui.textWidth(utf8ToWide(rwy), 8.4f, true, false) + 24.0f;
            Rect chip(rx, y, width, 26);
            const bool chosen = pick.valid && pick.runway == rwy;
            ui.fill(chip, chosen ? palette::SUCCESS.withAlpha(0.22f) : palette::PANEL_SOFT, 5.0f);
            ui.stroke(chip, chosen ? palette::SUCCESS : palette::BORDER, 1.0f, 5.0f);
            ui.text(chip, utf8ToWide(rwy), chosen ? palette::SUCCESS : palette::DIM, 8.4f, true, Align::Center, false, false, Align::Center);
            rx += width + 6.0f;
        }
        y += 38;
        ui.text(Rect(body.x, y, body.w, 18), L"QUEUE AFTER RUNWAY CHANGE", palette::FAINT, 7.6f, true, Align::Leading, true);
        y += 20;
        std::vector<Aircraft> queue = traffic;
        if (pick.valid) queue = parity::resequenceForRunway(queue, pick.runway, airport);
        for (size_t i = 0; i < queue.size() && i < 12; ++i) {
            const std::string callsign = queue[i].callsign.empty() ? queue[i].key : queue[i].callsign;
            ui.text(Rect(body.x, y, body.w, 20), utf8ToWide(std::to_string(i + 1) + ".  " + callsign +
                    (pick.valid ? "  ·  RWY " + pick.runway : std::string())),
                    i == 0 ? palette::CYAN : palette::DIM, 8.6f, i == 0, Align::Leading, true);
            y += 20;
        }
    } else {
        const auto rows = buildOpsTrafficRows(*this, *snap, traffic);
        const long long age = snap->dataAt > 0 ? ageSeconds((long long)time(nullptr), snap->dataAt) : -1;
        const bool stale = age > 15;
        const char* kindLabels[] = {"ALL", "ARR", "DEP", "OVER"};
        const char* altLabels[] = {"ALL ALT", "GND", "LOW", "MID", "HIGH", "ULTRA"};
        const std::string station = upper(airport);
        std::vector<const OpsTrafficRow*> visible;
        visible.reserve(rows.size());
        for (const auto& row : rows) {
            if (extras.trafficKind == 1 && row.kind != "ARR") continue;
            if (extras.trafficKind == 2 && row.kind != "DEP") continue;
            if (extras.trafficKind == 3 && row.kind != "OVER") continue;
            const std::string band = altitudeBandId(row);
            const char* wanted = extras.trafficAltitude == 1 ? "ground"
                : extras.trafficAltitude == 2 ? "low"
                : extras.trafficAltitude == 3 ? "mid"
                : extras.trafficAltitude == 4 ? "high"
                : extras.trafficAltitude == 5 ? "ultra" : "";
            if (*wanted && band != wanted) continue;
            visible.push_back(&row);
        }
        const int shown = (int)visible.size();

        ui.text(Rect(body.x, y, body.w * 0.48f, 20),
                utf8ToWide("LIVE TRAFFIC - " + airport), palette::ACCENT, 10.0f, true,
                Align::Leading, true);
        ui.text(Rect(body.x + body.w * 0.48f, y, body.w * 0.52f, 20),
                utf8ToWide(std::to_string(shown) + "/" + std::to_string(rows.size()) + " ROWS" +
                           (stale ? "  ·  FEED STALE " + std::to_string(std::max<long long>(age, 0)) + "s" : "")),
                stale ? palette::WARNING : palette::FAINT, 8.0f, true, Align::Trailing, true);
        y += 25;

        float chipX = body.x;
        float chipY = y;
        auto placeChip = [&](float width, float& outX, float& outY) {
            if (chipX > body.x && chipX + width > body.right()) {
                chipX = body.x;
                chipY += 26.0f;
            }
            outX = chipX;
            outY = chipY;
            chipX += width + 4.0f;
        };
        for (int i = 0; i < 4; ++i) {
            float cx0 = 0, cy0 = 0;
            placeChip(64.0f, cx0, cy0);
            const bool active = extras.trafficKind == i;
            Rect chip(cx0, cy0, 64, 22);
            ui.fill(chip, active ? palette::ACCENT.withAlpha(0.20f) : palette::CONTROL, 4.0f);
            ui.stroke(chip, active ? palette::ACCENT.withAlpha(0.55f) : palette::BORDER, 1.0f, 4.0f);
            ui.text(chip, utf8ToWide(kindLabels[i]), active ? palette::TEXT_COLOR : palette::DIM,
                    7.6f, true, Align::Center, false, false, Align::Center);
            hit(chip, "opsw:traffic:kind:" + std::to_string(i));
        }
        chipX += 4.0f;
        for (int i = 0; i < 6; ++i) {
            const float width = i == 0 ? 68.0f : 58.0f;
            float cx0 = 0, cy0 = 0;
            placeChip(width, cx0, cy0);
            const bool active = extras.trafficAltitude == i;
            Rect chip(cx0, cy0, width, 22);
            ui.fill(chip, active ? palette::CYAN.withAlpha(0.18f) : palette::CONTROL, 4.0f);
            ui.stroke(chip, active ? palette::CYAN.withAlpha(0.52f) : palette::BORDER, 1.0f, 4.0f);
            ui.text(chip, utf8ToWide(altLabels[i]), active ? palette::TEXT_COLOR : palette::DIM,
                    7.6f, true, Align::Center, false, false, Align::Center);
            hit(chip, "opsw:traffic:alt:" + std::to_string(i));
        }
        y = chipY + 30.0f;

        if (rows.empty() || shown == 0) {
            Rect card(body.x, y, body.w, 92);
            ui.fill(card, palette::PANEL, 8.0f);
            ui.stroke(card, palette::BORDER, 1.0f, 8.0f);
            const std::string kindText = kindLabels[std::clamp(extras.trafficKind, 0, 3)];
            const std::string altText = altLabels[std::clamp(extras.trafficAltitude, 0, 5)];
            const std::string title = rows.empty()
                ? std::string("NO LIVE TRAFFIC IN THE CURRENT FEED.")
                : ("NO ROWS MATCH THE CURRENT FILTERS: TYPE " + kindText + "  ·  ALT " + altText + "  ·  REF " + station);
            ui.text(Rect(card.x + 16, card.y + 14, card.w - 32, 20), utf8ToWide(title),
                    palette::DIM, 9.4f, true, Align::Leading, true);
            const std::string hint = rows.empty()
                ? (stale ? std::string("The last feed update is older than 15 seconds; the list is the last good frame.")
                         : std::string("The list shares the radar poll; opening it sends no extra request."))
                : ("Reference field " + station + " decides ARR/DEP/OVER; overflights that do not touch it stay listed under OVER. Clear a filter to widen the list.");
            ui.text(Rect(card.x + 16, card.y + 38, card.w - 32, 44), utf8ToWide(hint),
                    stale && rows.empty() ? palette::WARNING : palette::FAINT, 8.2f, false, Align::Leading, true, true);
            return;
        }

        const float listTop = y;
        const float viewH = std::max(40.0f, body.bottom() - listTop - 8.0f);
        opsViewH = viewH;
        opsContentH = (float)visible.size() * 58.0f + 8.0f;
        scrollOps = std::clamp(scrollOps, 0.0f, std::max(0.0f, opsContentH - opsViewH));
        ui.clip(Rect(body.x, listTop, body.w, viewH));
        float rowY = listTop - scrollOps;
        for (const OpsTrafficRow* item : visible) {
            const OpsTrafficRow& row = *item;
            Rect card(body.x, rowY, body.w, 54);
            if (card.y + card.h <= listTop || card.y >= listTop + viewH) { rowY += 58; continue; }
            const bool critical = row.emergency || row.conflict || row.runwayConflict;
            ui.fill(card, row.emergency ? palette::DANGER.withAlpha(0.12f)
                                        : (critical ? palette::WARNING.withAlpha(0.09f) : palette::PANEL_SOFT), 6.0f);
            ui.stroke(card, critical ? palette::DANGER.withAlpha(0.45f) : palette::BORDER, 1.0f, 6.0f);
            ui.fill({card.x, card.y, 3, card.h},
                    row.emergency ? palette::DANGER : (row.conflict ? palette::WARNING : palette::CYAN), 1.5f);

            const char* label = row.emergency ? "EMERGENCY"
                : row.conflict ? "CONFLICT"
                : row.approach ? "APPROACH"
                : row.descending ? "DESCENDING"
                : row.ground ? "ON GROUND" : "EN ROUTE";
            const Color labelColor = row.emergency ? palette::DANGER
                : row.conflict ? palette::WARNING
                : row.approach ? palette::CYAN
                : row.descending ? palette::SUCCESS : palette::DIM;

            float cx = card.x + 12;
            ui.text(Rect(cx, card.y + 7, 96, 16), utf8ToWide(row.callsign), palette::TEXT_COLOR,
                    10.0f, true, Align::Leading, true);
            ui.text(Rect(cx + 100, card.y + 8, 92, 15), utf8ToWide(label), labelColor, 7.4f,
                    true, Align::Leading, true);
            ui.text(Rect(cx + 198, card.y + 8, 90, 15), utf8ToWide(row.type), palette::DIM, 8.0f,
                    false, Align::Leading, true);
            ui.text(Rect(cx + 292, card.y + 8, 160, 15),
                    utf8ToWide(row.dep.empty() && row.arr.empty() ? "—" : row.dep + " → " + row.arr),
                    palette::DIM, 8.0f, false, Align::Leading, true);
            ui.text(Rect(card.right() - 220, card.y + 7, 208, 16),
                    utf8ToWide(row.runway.empty() ? "RWY —"
                        : "RWY " + row.runway + "  ·  #" + std::to_string(row.runwaySeq) + "/" +
                          std::to_string(row.runwayTotal) + (row.runwayConflict ? "  ⚠" : "")),
                    row.runwayConflict ? palette::DANGER : (row.runway.empty() ? palette::FAINT : palette::SUCCESS),
                    8.0f, true, Align::Trailing, true);

            char line2[160];
            std::snprintf(line2, sizeof(line2), "%s  %d ft  %d kt  %03d°  %s  trail %s",
                          row.ground ? "GND" : (row.fpm > 100 ? "CLB" : (row.fpm < -100 ? "DES" : "LVL")),
                          row.altitude, row.speed, ((row.heading % 360) + 360) % 360,
                          row.hasDistance ? (std::to_string((int)std::lround(row.distanceNm)) + " NM").c_str() : "—",
                          row.trailAge < 0 ? "—" : (std::to_string(row.trailAge) + "s").c_str());
            ui.text(Rect(cx, card.y + 29, card.w - 250, 16), utf8ToWide(line2), palette::DIM, 8.1f,
                    false, Align::Leading, true);
            if (row.runwayConflict && !row.conflictReason.empty()) {
                ui.text(Rect(card.right() - 360, card.y + 29, 348, 16), utf8ToWide(row.conflictReason),
                        palette::DANGER, 7.6f, true, Align::Trailing, true);
            } else if (row.conflict) {
                char warning[64];
                std::snprintf(warning, sizeof(warning), "CPA %.1f NM", row.conflictCpa);
                ui.text(Rect(card.right() - 160, card.y + 29, 148, 16), utf8ToWide(warning),
                        palette::WARNING, 8.0f, true, Align::Trailing, true);
            }
            hit(card, "ac:" + row.key);
            rowY += 58;
        }
        ui.clipPop();
        opsScrollTrack = pageScrollbar(Rect(body.x, listTop, body.w, viewH), opsContentH, opsViewH, scrollOps, "ops:scroll");
    }
}

// ---------------------------------------------------------------------------
// Pilot / Follow / Sky Art
// ---------------------------------------------------------------------------

void App::drawPilot(Rect body) {
    auto snap = snapshot();
    float y = body.y;
    const char* tabs[] = {"PILOT BOARD", "FOLLOW FLIGHT", "SKY ART"};
    float x = body.x;
    for (int i = 0; i < 3; ++i) {
        const float width = ui.textWidth(utf8ToWide(tabs[i]), 8.2f, true, false) + 24.0f;
        Rect tab(x, y, width, 28);
        const bool active = extras.pilotTab == i;
        ui.fill(tab, active ? palette::ACCENT.withAlpha(0.16f) : palette::CONTROL, 6.0f);
        ui.stroke(tab, active ? palette::ACCENT.withAlpha(0.55f) : palette::BORDER, 1.0f, 6.0f);
        ui.text(tab, utf8ToWide(tabs[i]), active ? palette::TEXT_COLOR : palette::DIM, 8.2f, true,
                Align::Center, false, false, Align::Center);
        hit(tab, "pilot:tab:" + std::to_string(i));
        x += width + 4.0f;
    }
    y += 38;

    if (extras.pilotTab == 0) {
        Rect head(body.x, y, body.w, 48);
        ui.fill(head, palette::PANEL.withAlpha(0.97f), 16.0f);
        ui.stroke(head, palette::BORDER, 1.0f, 16.0f);
        ui.text(Rect(head.x + 14, head.y + 7, head.w - 230, 18), utf8ToWide("PUBLIC PILOT BOARD - " + airport),
                palette::GOLD_SOFT, 10.5f, true, Align::Leading, true, false, Align::Leading, nullptr, 800);
        ui.text(Rect(head.x + 14, head.y + 27, head.w - 230, 14), L"Filed departures and arrivals, live from the same board the website shows.",
                palette::DIM, 8.2f, false, Align::Leading, true);
        button(Rect(head.right() - 204, head.y + 10, 92, 28), "DEPARTURES", "pilot:board:dep", boardType == "dep", true);
        button(Rect(head.right() - 106, head.y + 10, 92, 28), "ARRIVALS", "pilot:board:arr", boardType == "arr", true);
        y += 58;
        // Same 10 s cadence as the BOARD page, but keyed to this tab and its
        // DEP/ARR switch so the pilot board is never a stale copy.
        const std::string request = airport + ":" + boardType;
        const DWORD boardNow = GetTickCount();
        if (lastBoardRequest != request || boardRequestedAt == 0 || boardNow - boardRequestedAt >= 10000) {
            lastBoardRequest = request;
            boardRequestedAt = boardNow;
            postCommand("board:" + request);
        }
        if (snap->board.empty()) {
            ui.text(Rect(body.x, y + 16, body.w, 32), L"No filed flights for this field. The board refreshes every ten seconds.",
                    palette::DIM, 9.5f, false, Align::Leading, true);
        } else {
            for (const auto& row : snap->board) {
                Rect line(body.x, y, body.w, 48);
                if (line.y + line.h > body.y && line.y < body.bottom()) {
                    ui.fill(line, palette::PANEL_SOFT, 6.0f);
                    ui.text(Rect(line.x + 10, line.y + 5, 140, 16), utf8ToWide(row.callsign), palette::TEXT_COLOR, 9.6f, true, Align::Leading, true);
                    ui.text(Rect(line.x + 10, line.y + 22, 300, 16), utf8ToWide(row.dep + " -> " + row.arr + "  " + row.route), palette::DIM, 8.2f, false, Align::Leading, true);
                    ui.text(Rect(line.right() - 210, line.y + 5, 190, 16), utf8ToWide(row.aircraft + "  FL" + row.level), palette::CYAN, 8.6f, true, Align::Trailing, true);
                    ui.text(Rect(line.right() - 210, line.y + 22, 190, 16), utf8ToWide(row.player), palette::FAINT, 7.8f, false, Align::Trailing, true);
                    hit(line, "board:row:" + row.callsign);
                }
                y += 52;
            }
        }
    } else if (extras.pilotTab == 1) {
        Rect card(body.x, y, body.w, 190);
        ui.fill(card, palette::PANEL.withAlpha(0.97f), 16.0f);
        ui.stroke(card, palette::BORDER, 1.0f, 16.0f);
        const auto& session = extras.planner;
        ui.text(Rect(card.x + 14, card.y + 10, card.w - 28, 18), L"FOLLOW FLIGHT", palette::GOLD_SOFT, 9.0f, true, Align::Leading, true);
        if (session.callsign.empty()) {
            ui.text(Rect(card.x + 14, card.y + 36, card.w - 28, 80),
                    L"No live session yet. Open PLANNER, build a plan and press START SESSION. The exact callsign match then follows the aircraft here and on the scope.",
                    palette::TEXT_COLOR, 9.8f, false, Align::Leading, false, true);
        } else {
            ui.text(Rect(card.x + 14, card.y + 34, card.w - 28, 24), utf8ToWide(session.callsign), palette::TEXT_COLOR, 18.0f, true, Align::Leading, false);
            ui.text(Rect(card.x + 14, card.y + 62, card.w - 28, 18), utf8ToWide(session.matchedKey.empty() ? "WAITING FOR THE CALLSIGN ON THE FEED" : "LIVE ON THE FEED"),
                    session.matchedKey.empty() ? palette::WARNING : palette::SUCCESS, 8.4f, true, Align::Leading, true);
            char buffer[160];
            std::snprintf(buffer, sizeof(buffer), "%d ft  ·  %d kt  ·  HDG %03d  ·  %s", session.altitude, session.speed, session.heading,
                          session.paused ? "PAUSED" : (session.ended ? "ENDED" : "FOLLOWING"));
            ui.text(Rect(card.x + 14, card.y + 88, card.w - 28, 18), utf8ToWide(buffer), palette::DIM, 9.0f, false, Align::Leading, true);
            std::snprintf(buffer, sizeof(buffer), "Route progress %.0f%%  ·  next point %d / %d", session.progress * 100.0f,
                          std::min((int)planFixes.size(), session.fixIndex + 1), (int)planFixes.size());
            ui.text(Rect(card.x + 14, card.y + 110, card.w - 28, 18), utf8ToWide(buffer), palette::CYAN, 9.0f, true, Align::Leading, true);
            button(Rect(card.x + 14, card.y + 144, 110, 28), session.paused ? "RESUME" : "PAUSE", "plan:live:pause", false, true);
            button(Rect(card.x + 132, card.y + 144, 96, 28), "END", "plan:live:end", false, true);
            button(Rect(card.x + 238, card.y + 144, 128, 28), "SHOW ON RADAR", "plan:live:radar", true, true);
        }
        y += 200;
        if (!planFixes.empty()) {
            ui.text(Rect(body.x, y, body.w, 16), L"PLANNED ROUTE", palette::FAINT, 8.0f, true, Align::Leading, true);
            y += 20;
            for (size_t i = 0; i < planFixes.size() && y < body.bottom(); ++i) {
                const bool passed = (int)i < extras.planner.fixIndex;
                ui.circle(body.x + 6, y + 8, 3.0f, passed ? palette::SUCCESS : palette::FAINT);
                ui.text(Rect(body.x + 18, y, body.w - 20, 16), utf8ToWide(planFixes[i]),
                        passed ? palette::SUCCESS : palette::TEXT_COLOR, 9.0f, passed, Align::Leading, true);
                y += 20;
            }
        }
    } else {
        Rect canvas(body.x, y, body.w, std::max(120.0f, body.h - 132));
        extras.skyCanvasRect = canvas;
        ui.fill(canvas, palette::DEEP, 10.0f);
        ui.stroke(canvas, extras.skyPoints.empty() ? palette::BORDER : palette::ACCENT.withAlpha(0.45f), 1.0f, 10.0f);
        ui.text(Rect(canvas.x + 12, canvas.y + 10, canvas.w - 24, 16),
                L"SKY ART - click the map to add a waypoint", palette::FAINT, 8.0f, true, Align::Leading, true);
        const auto* field = findAirport(airport);
        float cx = field ? field->x : 0.0f;
        float cy = field ? field->y : 0.0f;
        if (extras.skyFollow && !extras.planner.matchedKey.empty()) {
            cx = (float)extras.planner.x;
            cy = (float)extras.planner.y;
        }
        const float scale = std::min(canvas.w, canvas.h) / (80.0f * NM_UNITS);
        auto place = [&](float wx, float wy) {
            return std::pair<float, float>{canvas.cx() + (wx - cx) * scale, canvas.cy() + (wy - cy) * scale};
        };
        for (size_t i = 1; i < extras.skyPoints.size(); ++i) {
            auto a = place(extras.skyPoints[i - 1].x, extras.skyPoints[i - 1].y);
            auto b = place(extras.skyPoints[i].x, extras.skyPoints[i].y);
            ui.line(a.first, a.second, b.first, b.second, palette::ACCENT, 2.0f);
        }
        for (size_t i = 0; i < extras.skyPoints.size(); ++i) {
            auto p = place(extras.skyPoints[i].x, extras.skyPoints[i].y);
            ui.circle(p.first, p.second, 4.0f, palette::ACCENT, true);
            ui.text(Rect(p.first + 7, p.second - 8, 60, 14), utf8ToWide(std::to_string(i + 1)), palette::TEXT_COLOR, 7.4f, true, Align::Leading, true);
        }
        if (extras.skyFollow && !extras.planner.matchedKey.empty()) {
            ui.circle(canvas.cx(), canvas.cy(), 5.0f, palette::TEXT_COLOR, true);
            ui.text(Rect(canvas.cx() + 9, canvas.cy() - 8, 150, 14), L"FOLLOWING SESSION", palette::CYAN, 7.4f, true, Align::Leading, true);
        }
        hit(canvas, "pilot:sky:canvas");
        button(Rect(body.x, body.bottom() - 30, 80, 28), "UNDO", "pilot:sky:undo", false, true);
        button(Rect(body.x + 88, body.bottom() - 30, 80, 28), "CLEAR", "pilot:sky:clear", false, true);
        button(Rect(body.x + 176, body.bottom() - 30, 128, 28), extras.skyFollow ? "FOLLOW ON" : "FOLLOW OFF",
               "pilot:sky:follow", extras.skyFollow, true);
        ui.text(Rect(body.x + 316, body.bottom() - 30, body.w - 316, 28),
                utf8ToWide(std::to_string(extras.skyPoints.size()) + " waypoints · " + airport),
                palette::FAINT, 8.2f, false, Align::Trailing, true, false, Align::Center);
    }
}

// ---------------------------------------------------------------------------
// Sounds page
// ---------------------------------------------------------------------------

void App::drawSounds(Rect body) {
    struct Legend { const char* name; const char* sound; const char* meaning; };
    static const Legend legend[] = {
        {"ATIS change", "two rising notes", "The ATIS letter of the airport you are working has changed."},
        {"Airspace entry", "a rising pair of notes", "An aircraft has crossed into your airspace."},
        {"Airspace exit", "a falling pair of notes", "An aircraft has crossed out of your airspace."},
        {"Traffic alert", "two short identical beeps", "Two aircraft are close enough to each other to need a look."},
        {"Position set up", "a soft rising three-note chime", "ATC24 shows you holding a new position, so the radar configured itself."},
        {"ILS cone entry", "a short low pair opening upward", "An arrival entered the ILS cone of the runway you are working."},
        {"Established on the approach", "two equal mid notes", "The aircraft is established on the approach line and closing the runway."},
        {"Handoff due", "two long notes, the second falling", "A frequency change is due - contact Tower, Ground or Centre."},
        {"Landed", "two low soft notes", "An arrival reached the runway and is rolling out."},
        {"ATC position ended", "a falling pair ending low", "ATC24 no longer shows you holding the position you were working."},
        {"Your turn in the queue", "three rising notes", "ATC24 handed you the position you were waiting for."},
        {"Flight plan filed", "two quick taps, then a step up", "A new flight plan was filed to or out of the airport you are working."},
    };
    auto snap = snapshot();
    float y = body.y;
    ui.text(Rect(body.x, y, body.w - 120, 20), L"SOUNDS ON THIS SCOPE", palette::TEXT_COLOR, 13.0f, true, Align::Leading, true);
    ui.text(Rect(body.x, y + 22, body.w, 16), L"Every tone the radar can make, and the tones this session actually played.",
            palette::DIM, 8.6f, false, Align::Leading, true);
    button(Rect(body.right() - 96, y + 2, 96, 26), "CLEAR", "sound:clear", false, true);
    y += 48;
    const float legendW = body.w * 0.58f;
    Rect legendCard(body.x, y, legendW, body.h - 58);
    ui.fill(legendCard, palette::PANEL, 9.0f);
    ui.stroke(legendCard, palette::BORDER, 1.0f, 9.0f);
    ui.text(Rect(legendCard.x + 12, legendCard.y + 9, legendCard.w - 24, 16), L"LEGEND", palette::FAINT, 8.0f, true, Align::Leading, true);
    float ly = legendCard.y + 30;
    for (const auto& item : legend) {
        if (ly > legendCard.bottom() - 18) break;
        ui.circle(legendCard.x + 18, ly + 7, 3.0f, palette::CYAN);
        ui.text(Rect(legendCard.x + 28, ly, 100, 15), utf8ToWide(item.name), palette::TEXT_COLOR, 8.4f, true, Align::Leading, true);
        ui.text(Rect(legendCard.x + 130, ly, 100, 15), utf8ToWide(item.sound), palette::FAINT, 7.6f, false, Align::Leading, true);
        ui.text(Rect(legendCard.x + 236, ly, legendCard.w - 244, 15), utf8ToWide(item.meaning), palette::DIM, 7.9f, false, Align::Leading, true);
        ly += 22;
    }
    Rect recent(body.x + legendW + 10, y, body.w - legendW - 10, body.h - 58);
    ui.fill(recent, palette::PANEL, 9.0f);
    ui.stroke(recent, palette::BORDER, 1.0f, 9.0f);
    ui.text(Rect(recent.x + 12, recent.y + 9, recent.w - 24, 16), L"HEARD THIS SESSION", palette::FAINT, 8.0f, true, Align::Leading, true);
    float ry = recent.y + 30;
    if (extras.sounds.empty()) {
        ui.text(Rect(recent.x + 12, ry, recent.w - 24, 40), L"Nothing yet. Keep this page open and the next tone will appear here.",
                palette::DIM, 8.4f, false, Align::Leading, false, true);
    } else {
        for (auto it = extras.sounds.rbegin(); it != extras.sounds.rend() && ry < recent.bottom() - 18; ++it) {
            ui.text(Rect(recent.x + 12, ry, 70, 15), utf8ToWide(clockFromEpoch((long long)it->at)), palette::FAINT, 7.4f, false, Align::Leading, true);
            ui.text(Rect(recent.x + 76, ry, recent.w - 88, 15), utf8ToWide(it->label), palette::TEXT_COLOR, 8.4f, true, Align::Leading, true);
            ry += 21;
        }
    }
}

// ---------------------------------------------------------------------------
// 9.1.0 ATC Desk
// ---------------------------------------------------------------------------

void App::drawSectorDesk(Rect body) {
    auto snap = snapshot();
    const std::vector<Aircraft>& traffic = snap->aircraft;
    const double radius = std::max(5, centreRadius);
    const SectorFlow flow = sectorFlow(traffic, airport, radius);
    auto sequence = opsSequence(traffic, airport);
    const auto conflicts = opsConflicts(traffic);

    float y = body.y;
    ui.text(Rect(body.x, y, body.w - 260, 20), utf8ToWide("ATC DESK - " + airport),
            palette::ACCENT, 11.0f, true, Align::Leading, true);
    ui.text(Rect(body.x, y, body.w - 260, 20),
            utf8ToWide("SECTOR " + std::to_string((int)std::lround(radius)) + " NM  ·  LIVE FRAME"),
            palette::FAINT, 7.8f, false, Align::Trailing, true);
    button(Rect(body.right() - 250, y - 4, 132, 26), "COPY BRIEF", "desk:copy", false, true);
    button(Rect(body.right() - 110, y - 4, 110, 26), "OPEN OPS", "nav:page:17", false, true);
    y += 32;

    struct Stat { const wchar_t* label; int value; Color color; };
    const Stat stats[] = {
        {L"IN FIELD", flow.inside, palette::CYAN},
        {L"EXPECTED IN", flow.expectedIn, palette::SUCCESS},
        {L"EXPECTED OUT", flow.expectedOut, palette::WARNING},
        {L"ARRIVALS", flow.arrivals, palette::CYAN},
        {L"DEPARTURES", flow.departures, palette::TEXT_COLOR},
        {L"CONFLICTS", flow.conflicts, flow.conflicts ? palette::DANGER : palette::SUCCESS},
    };
    const float gap = 6.0f;
    const float cardW = (body.w - gap * 5.0f) / 6.0f;
    for (int i = 0; i < 6; ++i) {
        Rect card(body.x + i * (cardW + gap), y, cardW, 54);
        ui.fill(card, palette::PANEL, 7.0f);
        ui.stroke(card, stats[i].color.withAlpha(0.35f), 1.0f, 7.0f);
        ui.text(Rect(card.x + 9, card.y + 7, card.w - 18, 12), stats[i].label,
                palette::FAINT, 6.9f, true, Align::Leading, true);
        ui.text(Rect(card.x + 9, card.y + 20, card.w - 18, 28), utf8ToWide(std::to_string(stats[i].value)),
                stats[i].color, 19.0f, true, Align::Leading, false);
    }
    y += 64;

    const float leftW = std::floor(body.w * 0.58f);
    const float rightX = body.x + leftW + 10.0f;
    const float rightW = body.w - leftW - 10.0f;

    Rect list(body.x, y, leftW, body.bottom() - y);
    ui.fill(list, palette::PANEL, 9.0f);
    ui.stroke(list, palette::BORDER, 1.0f, 9.0f);
    ui.text(Rect(list.x + 12, list.y + 8, list.w - 24, 16),
            L"ARRIVALS AND DEPARTURES", palette::TEXT_COLOR, 9.6f, true, Align::Leading, true);
    ui.text(Rect(list.x + 12, list.y + 8, list.w - 24, 16),
            utf8ToWide(std::to_string(sequence.size()) + " ROWS"), palette::FAINT, 7.6f, true,
            Align::Trailing, true);
    float rowY = list.y + 30;
    const char* headers[] = {"KIND", "CALLSIGN", "TYPE", "FROM/TO", "ALT", "SPD", "ETA", "STATUS"};
    const float widths[] = {0.08f, 0.19f, 0.12f, 0.14f, 0.11f, 0.10f, 0.11f, 0.15f};
    float hx = list.x + 10;
    for (int i = 0; i < 8; ++i) {
        ui.text(Rect(hx, rowY, (list.w - 20) * widths[i], 13), utf8ToWide(headers[i]),
                palette::FAINT, 7.0f, true, Align::Leading, true);
        hx += (list.w - 20) * widths[i];
    }
    rowY += 16;
    ui.clip(Rect(list.x + 4, rowY, list.w - 8, list.bottom() - rowY - 6));
    int shown = 0;
    for (const auto& row : sequence) {
        if (rowY > list.bottom() - 26) break;
        const std::string status = row.ground ? "GROUND"
            : (row.kind == "ARR" && row.distanceNm <= 20.0) ? "APPROACH" : "EN ROUTE";
        Rect line(list.x + 10, rowY, list.w - 20, 25);
        ui.fill(line, shown % 2 ? palette::PANEL_SOFT : palette::PANEL, 4.0f);
        float cx = line.x;
        ui.text(Rect(cx, line.y, line.w * widths[0], line.h), utf8ToWide(row.kind),
                row.kind == "ARR" ? palette::CYAN : palette::WARNING, 8.0f, true,
                Align::Leading, true, false, Align::Center);
        cx += line.w * widths[0];
        ui.text(Rect(cx, line.y, line.w * widths[1], line.h), utf8ToWide(row.callsign),
                palette::TEXT_COLOR, 8.4f, true, Align::Leading, true, false, Align::Center);
        cx += line.w * widths[1];
        ui.text(Rect(cx, line.y, line.w * widths[2], line.h), utf8ToWide(row.type),
                palette::DIM, 8.0f, false, Align::Leading, true, false, Align::Center);
        cx += line.w * widths[2];
        ui.text(Rect(cx, line.y, line.w * widths[3], line.h), utf8ToWide(row.airport),
                palette::DIM, 8.0f, false, Align::Leading, true, false, Align::Center);
        cx += line.w * widths[3];
        char buffer[48];
        std::snprintf(buffer, sizeof(buffer), "%d", row.altitude);
        ui.text(Rect(cx, line.y, line.w * widths[4], line.h), utf8ToWide(buffer),
                palette::DIM, 8.0f, false, Align::Leading, true, false, Align::Center);
        cx += line.w * widths[4];
        ui.text(Rect(cx, line.y, line.w * widths[5], line.h), utf8ToWide("—"),
                palette::FAINT, 8.0f, false, Align::Leading, true, false, Align::Center);
        cx += line.w * widths[5];
        std::snprintf(buffer, sizeof(buffer), "%d:%02d", std::max(0, row.etaSeconds) / 60,
                      std::max(0, row.etaSeconds) % 60);
        ui.text(Rect(cx, line.y, line.w * widths[6], line.h), utf8ToWide(buffer),
                palette::CYAN, 8.0f, true, Align::Leading, true, false, Align::Center);
        cx += line.w * widths[6];
        ui.text(Rect(cx, line.y, line.w * widths[7] - 4, line.h), utf8ToWide(status),
                row.ground ? palette::WARNING : palette::SUCCESS, 7.6f, true,
                Align::Leading, true, false, Align::Center);
        rowY += 27;
        ++shown;
    }
    if (sequence.empty()) {
        ui.text(Rect(list.x + 14, rowY + 4, list.w - 28, 40),
                L"No planned traffic for this field in the live feed.", palette::DIM, 9.0f,
                false, Align::Leading, true);
    }
    ui.clipPop();

    Rect side(rightX, y, rightW, body.bottom() - y);
    ui.fill(side, palette::PANEL, 9.0f);
    ui.stroke(side, palette::BORDER, 1.0f, 9.0f);
    ui.text(Rect(side.x + 12, side.y + 8, side.w - 24, 16),
            L"SELECTED FLIGHT", palette::TEXT_COLOR, 9.6f, true, Align::Leading, true);
    float dy = side.y + 30;
    const Aircraft* chosen = nullptr;
    for (const auto& ac : traffic) {
        if (!selected.empty() && flightKey(ac) == selected) { chosen = &ac; break; }
    }
    if (!chosen) {
        ui.text(Rect(side.x + 14, dy, side.w - 28, 34),
                L"Select an aircraft on the scope to read its flight here.", palette::DIM, 8.8f,
                false, Align::Leading, true);
        dy += 40;
    } else {
        auto row = [&](const char* name, const std::string& value, Color color) {
            ui.text(Rect(side.x + 14, dy, 88, 18), utf8ToWide(name), palette::FAINT, 7.8f, true,
                    Align::Leading, true);
            ui.text(Rect(side.x + 104, dy, side.w - 118, 18), utf8ToWide(value), color, 8.8f,
                    true, Align::Leading, true);
            dy += 20;
        };
        char buffer[64];
        row("CALLSIGN", chosen->callsign.empty() ? chosen->key : chosen->callsign, palette::TEXT_COLOR);
        row("TYPE", chosen->type.empty() ? "—" : chosen->type, palette::DIM);
        row("ROUTE", (chosen->dep.empty() ? "????" : chosen->dep) + " - " +
                      (chosen->arr.empty() ? "????" : chosen->arr), palette::CYAN);
        std::snprintf(buffer, sizeof(buffer), "%d ft", chosen->altitude);
        row("ALTITUDE", buffer, palette::TEXT_COLOR);
        std::snprintf(buffer, sizeof(buffer), "%d kt", chosen->groundspeed > 0 ? chosen->groundspeed : chosen->speed);
        row("SPEED", buffer, palette::TEXT_COLOR);
        std::snprintf(buffer, sizeof(buffer), "%03d", chosen->heading);
        row("HEADING", buffer, palette::TEXT_COLOR);
        const auto* field = findAirport(airport);
        if (field) {
            const double distance = std::hypot(chosen->x - field->x, chosen->y - field->y) / 33.0714286;
            std::snprintf(buffer, sizeof(buffer), "%.1f NM", distance);
            row("DISTANCE", buffer, palette::DIM);
            const int eta = chosen->speed > 0 ? (int)std::lround(distance / chosen->speed * 3600.0) : -1;
            if (eta >= 0) {
                std::snprintf(buffer, sizeof(buffer), "%d:%02d", eta / 60, eta % 60);
                row("ETA", buffer, palette::CYAN);
            }
        }
        const std::string taxiway = nearestTaxiwayName(airport, chosen->x, chosen->y);
        if (!taxiway.empty()) row("TAXIWAY", taxiway, palette::WARNING);
    }

    // Alerts: the desk does not repeat the whole OPS list, only what needs a
    // decision now.
    dy += 4;
    ui.text(Rect(side.x + 12, dy, side.w - 24, 16), L"ALERTS", palette::TEXT_COLOR, 8.6f,
            true, Align::Leading, true);
    dy += 20;
    bool anyAlert = false;
    int alertRows = 0;
    for (const auto& row : conflicts) {
        if (alertRows++ >= 4) break;
        char buffer[96];
        std::snprintf(buffer, sizeof(buffer), "%s / %s  CPA %.1f NM  %ds",
                      row.first.c_str(), row.second.c_str(), row.cpaNm, row.secondsToCpa);
        ui.text(Rect(side.x + 14, dy, side.w - 28, 18), utf8ToWide(buffer), palette::WARNING,
                8.0f, true, Align::Leading, true);
        dy += 19;
        anyAlert = true;
    }
    if (!anyAlert) {
        ui.text(Rect(side.x + 14, dy, side.w - 28, 18), L"No separation or spacing alerts.",
                palette::SUCCESS, 8.2f, false, Align::Leading, true);
    }
}

// ---------------------------------------------------------------------------
// Approach charts
// ---------------------------------------------------------------------------

void App::drawCharts(Rect body) {
    auto snap = snapshot();
    float y = body.y;
    ui.text(Rect(body.x, y, body.w - 210, 18), utf8ToWide("APPROACH CHARTS - " + airport), palette::TEXT_COLOR, 12.0f, true, Align::Leading, true);
    button(Rect(body.right() - 196, y, 90, 26), "REFRESH", "chart:refresh", false, true);
    button(Rect(body.right() - 98, y, 98, 26), "BACK", "nav:2", false, true);
    y += 32;
    ui.text(Rect(body.x, y, body.w, 14),
            L"Every original published plate for this field, unchanged. The original ground chart opens with the layout overlay in GROUND.",
            palette::FAINT, 7.8f, false, Align::Leading, true);
    y += 20;
    field(Rect(body.x, y, std::min(340.0f, body.w), 28), extras.chartSearch,
          "Search runway, taxiway or plate", "field:chartsearch", 45, false);
    y += 36;
    if (snap->approachChartError.size()) {
        ui.text(Rect(body.x, y, body.w, 34), utf8ToWide(snap->approachChartError), palette::DANGER, 9.0f, false, Align::Leading, true);
        y += 40;
    }

    auto kindOf = [](const std::string& file) -> std::string {
        const std::string name = upper(file);
        if (name == "GROUND.SVG" ||
            name.find(" GROUND CHART.SVG") != std::string::npos ||
            name.find(" HELIPORT CHART.SVG") != std::string::npos) return "GROUND";
        if (name == "TAXIWAYS.SVG") return "TAXIWAYS";
        if (name.rfind("RWY_", 0) == 0) return "RUNWAY";
        return "APPROACH";
    };
    std::vector<std::string> plates;
    // approaches.php now returns the unchanged original plates including the
    // original <ICAO> Ground Chart.svg. Keep a safety fallback for an older
    // host that still omits the ground plate: add the original file, never the
    // old derived GROUND.svg.
    for (const auto& file : snap->approachCharts) plates.push_back(file);
    bool hasGroundPlate = false;
    for (const auto& file : plates) if (kindOf(file) == "GROUND") { hasGroundPlate = true; break; }
    if (!hasGroundPlate && findAirportLayout(airport)) {
        plates.push_back(airport + " Ground Chart.svg");
    }
    const std::string query = lower(extras.chartSearch);
    std::vector<std::string> visible;
    for (const auto& file : plates) {
        const std::string haystack = lower(airport + " " + file + " " + kindOf(file));
        if (query.empty() || haystack.find(query) != std::string::npos) visible.push_back(file);
    }
    if (extras.chartSelected >= (int)visible.size()) extras.chartSelected = visible.empty() ? -1 : 0;

    const float listW = std::min(250.0f, body.w * 0.38f);
    Rect list(body.x, y, listW, body.bottom() - y);
    ui.fill(list, palette::PANEL, 8.0f);
    ui.stroke(list, palette::BORDER, 1.0f, 8.0f);
    ui.text(Rect(list.x + 10, list.y + 8, list.w - 20, 14),
            utf8ToWide(std::to_string(visible.size()) + "/" + std::to_string(plates.size()) + " PLATES"),
            palette::FAINT, 7.8f, true, Align::Leading, true);
    float ly = list.y + 28;
    for (size_t i = 0; i < visible.size() && ly < list.bottom() - 26; ++i) {
        Rect row(list.x + 6, ly, list.w - 12, 30);
        const bool active = (int)i == extras.chartSelected;
        ui.fill(row, active ? palette::ACCENT.withAlpha(0.18f) : palette::PANEL_SOFT, 5.0f);
        const std::string kind = kindOf(visible[i]);
        ui.text(Rect(row.x + 8, row.y + 2, row.w - 16, 14), utf8ToWide(visible[i]),
                active ? palette::TEXT_COLOR : palette::DIM, 7.8f, active, Align::Leading, true, false, Align::Center);
        ui.text(Rect(row.x + 8, row.y + 15, row.w - 16, 12), utf8ToWide(kind),
                kind == "TAXIWAYS" ? palette::WARNING : palette::FAINT, 6.6f, true,
                Align::Leading, true, false, Align::Center);
        hit(row, "chart:select:" + std::to_string(i));
        ly += 33;
    }
    if (plates.empty()) {
        ui.text(Rect(list.x + 12, list.y + 36, list.w - 24, 60),
                snap->approachChartsLoaded ? L"No SVG plates published for this field." : L"Loading the plate list...",
                palette::DIM, 8.6f, false, Align::Leading, false, true);
    } else if (visible.empty()) {
        ui.text(Rect(list.x + 12, list.y + 36, list.w - 24, 60),
                L"No plate matches this search.", palette::DIM, 8.6f, false,
                Align::Leading, false, true);
    }
    Rect viewer(list.right() + 10, y, body.right() - list.right() - 10, body.bottom() - y);
    ui.fill(viewer, palette::PANEL_SOFT, 8.0f);
    ui.stroke(viewer, palette::BORDER, 1.0f, 8.0f);
    if (extras.chartViewer && extras.chartSelected >= 0 && extras.chartSelected < (int)visible.size()) {
        extras.chartViewerRect = viewer;
        browserViewRect = viewer;
        const std::string file = visible[(size_t)extras.chartSelected];
        const std::string key = airport + "/" + file;
        if (browser.ready() && extras.chartLoaded != key) {
            std::string encoded = file;
            for (size_t i = 0; i < encoded.size(); ++i) {
                if (encoded[i] == ' ') encoded.replace(i, 1, "%20");
            }
            browser.navigateUrl(client.origin + L"/public/assets/maps/" + utf8ToWide(airport) +
                                L"/" + utf8ToWide(encoded));
            extras.chartLoaded = key;
        }
        if (!browser.ready()) {
            ui.text(Rect(viewer.x + 16, viewer.y + 20, viewer.w - 32, 80),
                    L"The embedded WebView2 viewer is still starting. The plate opens as soon as it is ready.",
                    palette::DIM, 9.0f, false, Align::Leading, false, true);
        }
    } else {
        ui.text(Rect(viewer.x + 16, viewer.y + 20, viewer.w - 32, 80),
                L"Select a plate on the left. It opens in the embedded viewer exactly as published; the address bar is not used.",
                palette::DIM, 9.2f, false, Align::Leading, false, true);
    }
}

// ---------------------------------------------------------------------------

bool App::handleExtraAction(const std::string& id) {
    if (handleV101Action(id)) return true;
    if (id.rfind("shift:tab:", 0) == 0) {
        try { parity.shiftTab = std::clamp(std::stoi(id.substr(10)), 0, 3); } catch (...) {}
        invalidate();
        return true;
    }
    if (id == "shift:report:png" || id == "shift:report:pdf") {
        auto snap = snapshot();
        const long long now = (long long)std::time(nullptr);
        const auto report = parity::buildShiftReport(airport, snap->user.displayName(),
                                                     parity.sessionStartedAt > 0 ? parity.sessionStartedAt : now,
                                                     now, (int)parity.seenTraffic.size(), parity.landings,
                                                     parity.departures, parity.events);
        const bool png = id == "shift:report:png";
        const std::wstring path = parity::shiftReportPath(report, png ? L"png" : L"pdf");
        bool ok = false;
        parity.lastReportError.clear();
        if (png) {
            ok = parity::saveShiftReportPng(report, path, parity.lastReportError);
        } else {
            ok = writeFileAtomic(path, parity::buildShiftReportPdf(report));
            if (!ok) parity.lastReportError = "Could not write the PDF file.";
        }
        if (ok) {
            parity.lastReportPath = wideToUtf8(path);
            toastMessage("Shift report saved to Downloads.");
        } else {
            toastMessage("Shift report failed: " + parity.lastReportError);
        }
        invalidate();
        return true;
    }
    if (id == "shift:session:end") {
        recordPositionSession();
        parity.historyAt = 0;
        toastMessage("Position session saved to history.");
        invalidate();
        return true;
    }
    if (id == "shift:team:join") {
        joinTeam();
        parity.teamRefreshAt = 0;
        invalidate();
        return true;
    }
    if (id == "shift:team:leave") {
        leaveTeam();
        parity.teamRefreshAt = 0;
        invalidate();
        return true;
    }
    if (id == "shift:team:open") {
        wchar_t exe[MAX_PATH]{};
        if (GetModuleFileNameW(nullptr, exe, MAX_PATH)) {
            HINSTANCE result = ShellExecuteW(nullptr, L"open", exe, L"--team", nullptr, SW_SHOWNORMAL);
            if ((INT_PTR)result <= 32) {
                parity.teamError = "Could not start the second window.";
            } else {
                parity.teamError.clear();
                toastMessage("Second team window started.");
            }
        }
        invalidate();
        return true;
    }
    if (id.rfind("opsw:tab:", 0) == 0) {
        try { extras.opsTab = std::clamp(std::stoi(id.substr(9)), 0, 6); } catch (...) {}
        scrollOps = 0.0f;
        invalidate();
        return true;
    }
    if (id.rfind("opsw:traffic:kind:", 0) == 0) {
        try { extras.trafficKind = std::clamp(std::stoi(id.substr(18)), 0, 3); } catch (...) {}
        scrollOps = 0.0f;
        invalidate();
        return true;
    }
    if (id.rfind("opsw:traffic:alt:", 0) == 0) {
        try { extras.trafficAltitude = std::clamp(std::stoi(id.substr(17)), 0, 5); } catch (...) {}
        scrollOps = 0.0f;
        invalidate();
        return true;
    }
    if (id.rfind("opsw:training:", 0) == 0) {
        const std::string value = id.substr(14);
        if (value == "stop") {
            extras.trainingActive = false;
        } else if (value.rfind("act:", 0) == 0) {
            const std::string rest = value.substr(4);
            const size_t split = rest.find(':');
            if (split != std::string::npos) {
                const std::string callsign = rest.substr(0, split);
                const std::string action = rest.substr(split + 1);
                const auto result = parity::submitTrainingAction(parity.training, callsign, action);
                if (result.duplicate) toastMessage("Already answered; no double score.");
                else if (result.correct) toastMessage(callsign + " correct. +10");
                else toastMessage(callsign + ": " + result.reason + " -5");
            }
        } else {
            if (value == "next") extras.trainingScenario = (extras.trainingScenario + 1) % 3;
            else {
                try { extras.trainingScenario = std::clamp(std::stoi(value), 0, 2); } catch (...) {}
            }
            extras.trainingActive = true;
            parity.training = parity::TrainingScore{};
            parity.training.scenario = extras.trainingScenario;
        }
        invalidate();
        return true;
    }
    if (id == "desk:copy") {
        auto snap = snapshot();
        copyText(sectorBriefText(snap->aircraft, airport, std::max(5, centreRadius), selected));
        toastMessage("Sector brief copied to the clipboard.");
        return true;
    }
    if (id == "opsw:copy") {
        auto snap = snapshot();
        std::vector<Aircraft> training = extras.trainingActive
            ? trainingTraffic(airport, extras.trainingScenario) : std::vector<Aircraft>{};
        const std::vector<Aircraft>& traffic = extras.trainingActive ? training : snap->aircraft;
        std::string text;
        if (extras.opsTab == 2) text = opsHandoverText(traffic, snap->atis, snap->controllers, airport);
        else if (extras.opsTab == 1) {
            const auto queue = updateOpsQueue(*this, *snap, traffic);
            for (const auto& row : opsSequence(traffic, airport)) {
                std::string runway = "";
                auto assignment = queue.byId.find(row.key);
                if (assignment != queue.byId.end()) {
                    runway = " RWY " + assignment->second.rwy + " #" +
                             std::to_string(assignment->second.runwaySeq) + "/" +
                             std::to_string(assignment->second.runwayTotal);
                }
                text += row.kind + " " + row.callsign + " " + row.type + " " + row.airport + runway + "\n";
            }
        } else if (extras.opsTab == 4) {
            const auto rows = buildOpsTrafficRows(*this, *snap, traffic);
            for (const auto& row : rows) {
                text += row.callsign + " " + row.type + " " + row.dep + "-" + row.arr +
                        "  RWY " + (row.runway.empty() ? "—" : row.runway) + "\n";
            }
        } else {
            for (const auto& row : opsConflicts(traffic)) {
                text += row.first + " / " + row.second + "  CPA " + std::to_string((int)std::lround(row.cpaNm)) + " NM\n";
            }
        }
        copyText(text.empty() ? "No OPS rows selected." : text);
        toastMessage("OPS text copied to the clipboard.");
        return true;
    }
    if (id.rfind("pilot:tab:", 0) == 0) {
        try { extras.pilotTab = std::clamp(std::stoi(id.substr(10)), 0, 2); } catch (...) {}
        extras.chartViewer = false;
        invalidate();
        return true;
    }
    if (id == "pilot:board:dep") { boardType = "dep"; lastBoardRequest.clear(); page = 18; invalidate(); return true; }
    if (id == "pilot:board:arr") { boardType = "arr"; lastBoardRequest.clear(); page = 18; invalidate(); return true; }
    if (id == "pilot:sky:undo") {
        if (!extras.skyPoints.empty()) extras.skyPoints.pop_back();
        saveSkyArt();
        invalidate();
        return true;
    }
    if (id == "pilot:sky:clear") {
        extras.skyPoints.clear();
        saveSkyArt();
        invalidate();
        return true;
    }
    if (id == "pilot:sky:follow") { extras.skyFollow = !extras.skyFollow; invalidate(); return true; }
    if (id == "pilot:sky:canvas") {
        double wx = 0.0, wy = 0.0;
        if (extras.skyCanvasRect.contains(lastClickX, lastClickY)) {
            const auto* field = findAirport(airport);
            float cx = field ? field->x : 0.0f;
            float cy = field ? field->y : 0.0f;
            if (extras.skyFollow && !extras.planner.matchedKey.empty()) {
                cx = (float)extras.planner.x;
                cy = (float)extras.planner.y;
            }
            const float scale = std::min(extras.skyCanvasRect.w, extras.skyCanvasRect.h) / (80.0f * NM_UNITS);
            wx = cx + (lastClickX - extras.skyCanvasRect.cx()) / scale;
            wy = cy + (lastClickY - extras.skyCanvasRect.cy()) / scale;
            extras.skyPoints.push_back({(float)wx, (float)wy});
            saveSkyArt();
            invalidate();
        }
        return true;
    }
    if (id == "sound:clear") { extras.sounds.clear(); invalidate(); return true; }
    if (id == "charts:open") {
        page = 20;
        extras.chartViewer = false;
        extras.chartSelected = -1;
        auto snap = snapshot();
        if (!snap->approachChartsLoaded || snap->approachChartAirport != airport) {
            postCommand("charts:" + airport);
        }
        invalidate();
        return true;
    }
    if (id.rfind("chart:select:", 0) == 0) {
        try { extras.chartSelected = std::stoi(id.substr(13)); } catch (...) { extras.chartSelected = -1; }
        extras.chartLoaded.clear();
        extras.chartViewer = extras.chartSelected >= 0;
        invalidate();
        return true;
    }
    if (id == "chart:refresh") {
        postCommand("charts:" + airport);
        extras.chartSelected = -1;
        extras.chartViewer = false;
        return true;
    }
    if (id == "chart:close") {
        extras.chartViewer = false;
        extras.chartSelected = -1;
        extras.chartLoaded.clear();
        invalidate();
        return true;
    }
    if (id.rfind("replay:window:", 0) == 0) {
        try { extras.replayMinutes = std::stoi(id.substr(14)); } catch (...) { extras.replayMinutes = 2; }
        replayProgress = std::min(replayProgress, 1.0f);
        invalidate();
        return true;
    }
    if (id == "plan:live:start") {
        const std::string wanted = upper(trim(planCallsign.empty() ? planIngameCallsign : planCallsign));
        if (wanted.empty()) {
            toastMessage("Enter the CALLSIGN field before starting a live session.");
            return true;
        }
        extras.planner = PlannerSessionState{};
        extras.planner.callsign = wanted;
        extras.planner.active = true;
        extras.planner.startedAt = (long long)time(nullptr);
        extras.planner.paused = false;
        extras.planner.ended = false;
        extras.planner.follow = true;
        savePlannerSession();
        toastMessage("Live session started for " + extras.planner.callsign + ".");
        invalidate();
        return true;
    }
    if (id == "plan:live:pause") {
        if (extras.planner.active) extras.planner.paused = !extras.planner.paused;
        savePlannerSession();
        invalidate();
        return true;
    }
    if (id == "plan:live:end") {
        extras.planner.active = false;
        extras.planner.ended = true;
        extras.planner.paused = false;
        extras.planner.endedAt = (long long)time(nullptr);
        savePlannerSession();
        invalidate();
        return true;
    }
    if (id == "plan:live:radar") {
        if (!extras.planner.matchedKey.empty()) handleAction("ac:" + extras.planner.matchedKey);
        else toastMessage("The callsign is not on the feed yet.");
        return true;
    }
    if (id.rfind("route:kind:", 0) == 0) {
        extras.routeKind = id.substr(11);
        invalidate();
        return true;
    }
    if (id == "route:draw") {
        extras.routeDrawing = true;
        extras.routeDraft.clear();
        extras.routeName = routeNameClean(routeNameClean(extras.routeName).empty()
            ? extras.routeKind + std::to_string(extras.routes.size() + 1) : extras.routeName);
        toastMessage("Route drawing on: click the scope to add points, then FINISH.");
        invalidate();
        return true;
    }
    if (id == "route:cancel") {
        extras.routeDrawing = false;
        extras.routeDraft.clear();
        invalidate();
        return true;
    }
    if (id == "route:finish") {
        int fieldRoutes = 0;
        for (const auto& route : extras.routes) if (route.airport == airport) ++fieldRoutes;
        if (fieldRoutes >= 24) {
            toastMessage("This field already has the maximum 24 workshop routes.");
            extras.routeDrawing = false;
            extras.routeDraft.clear();
            invalidate();
            return true;
        }
        if (extras.routeDraft.size() >= 2) {
            CentreRoute route;
            route.airport = airport;
            route.kind = extras.routeKind;
            route.name = routeNameClean(extras.routeName.empty() ? extras.routeKind + std::to_string(extras.routes.size() + 1) : extras.routeName);
            route.color = centreRouteDefaultColor(route.kind);
            route.points = extras.routeDraft;
            route.savedAt = (long long)time(nullptr);
            extras.routes.push_back(route);
            extras.suggestedRoute = -1;
            extras.suggestedText.clear();
            saveCentreRoutes();
            toastMessage("Route " + route.kind + " " + route.name + " saved.");
        } else {
            toastMessage("A route needs at least two points.");
        }
        extras.routeDrawing = false;
        extras.routeDraft.clear();
        invalidate();
        return true;
    }
    if (id.rfind("route:visible:", 0) == 0) {
        try {
            const size_t index = (size_t)std::stoul(id.substr(14));
            if (index < extras.routes.size()) {
                extras.routes[index].visible = !extras.routes[index].visible;
                extras.suggestedRoute = -1;
                extras.suggestedText.clear();
                saveCentreRoutes();
            }
        } catch (...) {}
        invalidate();
        return true;
    }
    if (id.rfind("route:delete:", 0) == 0) {
        try {
            const size_t index = (size_t)std::stoul(id.substr(13));
            if (index < extras.routes.size()) {
                extras.routes.erase(extras.routes.begin() + (long)index);
                extras.suggestedRoute = -1;
                extras.suggestedText.clear();
                saveCentreRoutes();
            }
        } catch (...) {}
        invalidate();
        return true;
    }
    if (id == "route:suggest") {
        auto snap = snapshot();
        const Aircraft* selectedAc = nullptr;
        for (const auto& ac : snap->aircraft) {
            if (!selected.empty() && (ac.key == selected || ac.callsign == selected)) { selectedAc = &ac; break; }
        }
        if (!selectedAc) {
            toastMessage("Select an aircraft on the scope first.");
        } else {
            const std::string kind = upper(selectedAc->arr) == airport ? "ARR"
                                   : (upper(selectedAc->dep) == airport ? "DEP" : "OFT");
            int bestIndex = -1;
            double bestNm = 1e9;
            int bestHeading = 0;
            std::string bestTurn;
            for (size_t i = 0; i < extras.routes.size(); ++i) {
                const auto& route = extras.routes[i];
                if (route.airport != airport || !route.visible || route.kind != kind) continue;
                double nm = 0; int unused = 0;
                if (!routeNear(route, *selectedAc, nm, unused) || nm >= bestNm) continue;
                // Join ahead: the vertex at the far end of the nearest leg, not
                // just the perpendicular foot. This is the same target the web
                // workshop emphasises.
                double segBest = 1e18;
                size_t targetIndex = route.points.size() - 1;
                for (size_t p = 1; p < route.points.size(); ++p) {
                    const double ax = route.points[p - 1].x, ay = route.points[p - 1].y;
                    const double bx = route.points[p].x, by = route.points[p].y;
                    const double dx = bx - ax, dy = by - ay;
                    const double len2 = dx * dx + dy * dy;
                    double t = len2 > 0 ? ((selectedAc->x - ax) * dx + (selectedAc->y - ay) * dy) / len2 : 0.0;
                    t = std::clamp(t, 0.0, 1.0);
                    const double d = std::hypot(selectedAc->x - (ax + dx * t), selectedAc->y - (ay + dy * t));
                    if (d < segBest) { segBest = d; targetIndex = p; }
                }
                const auto& target = route.points[targetIndex];
                const double dx = target.x - selectedAc->x, dy = target.y - selectedAc->y;
                if (std::hypot(dx, dy) < 1.0) continue;
                int heading = (int)std::lround(std::atan2(dx, -dy) * 180.0 / kPi + 360.0) % 360;
                int turn = heading - selectedAc->heading;
                while (turn > 180) turn -= 360;
                while (turn < -180) turn += 360;
                bestIndex = (int)i;
                bestNm = nm;
                bestHeading = heading;
                bestTurn = std::abs(turn) < 4 ? "" : (turn < 0 ? "L " : "R ");
            }
            extras.suggestedRoute = bestIndex;
            if (bestIndex >= 0) {
                char buffer[24];
                std::snprintf(buffer, sizeof(buffer), "%03d", bestHeading);
                extras.suggestedText = extras.routes[(size_t)bestIndex].kind + " " +
                    extras.routes[(size_t)bestIndex].name + " - join " + bestTurn + buffer +
                    " (" + std::to_string((int)std::lround(bestNm)) + " NM)";
                toastMessage(extras.suggestedText);
            } else {
                extras.suggestedText = "No " + kind + " route for " + airport + " yet.";
                toastMessage(extras.suggestedText);
            }
        }
        invalidate();
        return true;
    }
    if (id == "radartools:watchtext:add") {
        // The web box accepts a pasted list. Commas and whitespace separate
        // entries; each one keeps the callsign / registration / DAL* grammar.
        std::string text = extras.watchDraft;
        for (char& c : text) if (c == ',') c = ' ';
        std::istringstream tokens(text);
        std::string token;
        int added = 0;
        while (tokens >> token) {
            const std::string entry = upper(trim(token));
            if (entry.empty()) continue;
            if (std::find(watchlist.begin(), watchlist.end(), entry) == watchlist.end()) {
                watchlist.push_back(entry);
                if (watchlist.size() > 50) watchlist.erase(watchlist.begin());
                ++added;
            }
        }
        if (added > 0) {
            watchSeen.clear();
            watchSeeded = false;
            saveWatchlist();
            toastMessage(std::to_string(added) + " entries added to the watchlist.");
        }
        extras.watchDraft.clear();
        focusField = 0;
        invalidate();
        return true;
    }
    return false;
}

// ---------------------------------------------------------------------------
// Planner session tick
// ---------------------------------------------------------------------------

void App::updatePlannerSession(const Snapshot& snap) {
    auto& session = extras.planner;
    if (!session.active || session.paused || session.ended) return;
    if (session.callsign.empty()) return;
    const std::string wanted = normalWatch(session.callsign);
    for (const auto& ac : snap.aircraft) {
        const std::string candidates[] = {ac.callsign, ac.filedCallsign, ac.key};
        bool match = false;
        for (const auto& candidate : candidates) {
            if (!candidate.empty() && (normalWatch(candidate) == wanted || boardKey(candidate) == boardKey(session.callsign))) {
                match = true;
                break;
            }
        }
        if (!match) continue;
        session.matchedKey = flightKey(ac);
        session.x = ac.x;
        session.y = ac.y;
        session.altitude = ac.altitude;
        session.speed = ac.speed;
        session.heading = ac.heading;
        // Waypoint progress is the nearest remaining planned fix, using the
        // same map units as the scope.
        if (!planFixes.empty()) {
            int bestIndex = session.fixIndex;
            double best = 1e18;
            for (size_t i = (size_t)std::max(0, session.fixIndex); i < planFixes.size(); ++i) {
                for (int j = 0; j < mapdata::FIX_COUNT; ++j) {
                    const auto& fix = mapdata::FIXES[j];
                    if (!fix.id || upper(planFixes[i]) != upper(fix.id)) continue;
                    const double d = std::hypot(ac.x - fix.x, ac.y - fix.y);
                    if (d < best) { best = d; bestIndex = (int)i; }
                }
            }
            // 12 NM, not 12 map units: the planner fixes are stored in the
            // same feed units the scope uses (33.07 units per NM).
            if (best < 12.0 * NM_UNITS) session.fixIndex = std::min<int>((int)planFixes.size(), bestIndex + 1);
            session.progress = planFixes.empty() ? 0.0f : (float)session.fixIndex / (float)planFixes.size();
        }
        return;
    }
    session.matchedKey.clear();
}

} // namespace atc
