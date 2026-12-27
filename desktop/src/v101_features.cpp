#include "v101_features.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <sstream>

namespace atc::v101 {

namespace {

int normHeading(int value) {
    int h = value % 360;
    if (h < 0) h += 360;
    return h;
}

std::string upperAscii(std::string value) {
    for (char& c : value) {
        if (c >= 'a' && c <= 'z') c = (char)(c - 'a' + 'A');
    }
    return value;
}

std::string filterChars(const std::string& value, bool allowDash) {
    std::string out;
    for (char c : value) {
        const bool alpha = (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9');
        const bool extra = allowDash && (c == '_' || c == '-');
        if (alpha || extra) out.push_back((char)(c >= 'a' && c <= 'z' ? c - 'a' + 'A' : c));
    }
    return out;
}

double round2(double value) {
    return std::round(value * 100.0) / 100.0;
}

std::vector<std::string> splitLines(const std::string& value) {
    std::vector<std::string> lines;
    std::string current;
    for (char c : value) {
        if (c == '\r') continue;
        if (c == '\n') {
            size_t a = current.find_first_not_of(" \t");
            size_t b = current.find_last_not_of(" \t");
            if (a != std::string::npos) lines.push_back(current.substr(a, b - a + 1));
            current.clear();
        } else {
            current.push_back(c);
        }
    }
    size_t a = current.find_first_not_of(" \t");
    size_t b = current.find_last_not_of(" \t");
    if (a != std::string::npos) lines.push_back(current.substr(a, b - a + 1));
    return lines;
}

Profile* slotProfile(ProfileStore& store, const std::string& slot) {
    if (slot == "GND") return &store.gnd;
    if (slot == "TWR") return &store.twr;
    return &store.ctr;
}

const Profile* slotProfile(const ProfileStore& store, const std::string& slot) {
    if (slot == "GND") return &store.gnd;
    if (slot == "TWR") return &store.twr;
    return &store.ctr;
}

void bumpStat(std::vector<std::pair<std::string, int>>& list, const std::string& key) {
    if (key.empty()) return;
    for (auto& entry : list) {
        if (entry.first == key) {
            entry.second += 1;
            return;
        }
    }
    list.emplace_back(key, 1);
}

}

std::vector<TrafficRow> trafficFromAircraft(const std::vector<Aircraft>& list) {
    std::vector<TrafficRow> rows;
    rows.reserve(list.size());
    for (const auto& ac : list) {
        TrafficRow row;
        row.id = ac.key.empty() ? ac.callsign : ac.key;
        row.callsign = upperAscii(ac.callsign.empty() ? ac.key : ac.callsign);
        row.type = upperAscii(ac.type);
        row.dep = upperAscii(ac.dep);
        row.arr = upperAscii(ac.arr);
        row.x = ac.x;
        row.y = ac.y;
        row.altitude = ac.altitude;
        row.speed = ac.groundspeed > 0 ? ac.groundspeed : ac.speed;
        row.heading = normHeading(ac.heading);
        row.ground = ac.ground;
        row.emergency = ac.emergency || ac.emergencyFeed;
        rows.push_back(row);
    }
    return rows;
}

WhatIfResult whatIfVector(const TrafficRow& target, const std::vector<TrafficRow>& traffic, int headingDeg,
                          double horizon, double sepNm, int sepFt) {
    WhatIfResult result;
    const int heading = normHeading(headingDeg);
    result.heading = heading;
    const double selfSpeed = std::max(0, target.speed);
    const auto scan = [&](int scanHeading) {
        std::vector<WhatIfConflict> found;
        const double rad = (double)scanHeading * 3.141592653589793 / 180.0;
        const double vx = std::sin(rad) * selfSpeed / 3600.0 * NM_UNITS;
        const double vy = -std::cos(rad) * selfSpeed / 3600.0 * NM_UNITS;
        for (const auto& other : traffic) {
            if (other.id == target.id || other.callsign == target.callsign) continue;
            if (std::abs(other.altitude - target.altitude) >= sepFt) continue;
            const double orad = (double)other.heading * 3.141592653589793 / 180.0;
            const double ovx = std::sin(orad) * std::max(0, other.speed) / 3600.0 * NM_UNITS;
            const double ovy = -std::cos(orad) * std::max(0, other.speed) / 3600.0 * NM_UNITS;
            const double rx = other.x - target.x;
            const double ry = other.y - target.y;
            const double wx = vx - ovx;
            const double wy = vy - ovy;
            const double ww = wx * wx + wy * wy;
            double t = ww > 1e-12 ? (rx * wx + ry * wy) / ww : 0.0;
            t = std::max(0.0, std::min(horizon, t));
            const double dx = rx - wx * t;
            const double dy = ry - wy * t;
            const double nm = std::sqrt(dx * dx + dy * dy) / NM_UNITS;
            if (nm > sepNm) continue;
            WhatIfConflict item;
            item.callsign = other.callsign;
            item.nm = round2(nm);
            item.seconds = (int)std::lround(t);
            found.push_back(item);
        }
        std::sort(found.begin(), found.end(), [](const WhatIfConflict& a, const WhatIfConflict& b) {
            if (a.seconds != b.seconds) return a.seconds < b.seconds;
            if (a.nm != b.nm) return a.nm < b.nm;
            return a.callsign < b.callsign;
        });
        return found;
    };
    const auto baseline = scan(target.heading);
    result.conflicts = scan(heading);
    for (const auto& item : result.conflicts) {
        bool existed = false;
        for (const auto& before : baseline) {
            if (before.callsign == item.callsign) existed = true;
        }
        if (!existed) result.created.push_back(item);
        if (!result.hasMin || item.nm < result.minNm) {
            result.hasMin = true;
            result.minNm = item.nm;
        }
    }
    for (const auto& before : baseline) {
        bool remains = false;
        for (const auto& item : result.conflicts) {
            if (item.callsign == before.callsign) remains = true;
        }
        if (!remains) result.resolved.push_back(before.callsign);
    }
    const double rad = (double)heading * 3.141592653589793 / 180.0;
    const double distance = selfSpeed / 3600.0 * horizon * NM_UNITS;
    result.endX = round2(target.x + std::sin(rad) * distance);
    result.endY = round2(target.y - std::cos(rad) * distance);
    return result;
}

DeclutterState declutterState(double rangeNm, int trafficCount) {
    DeclutterState state;
    const double range = std::max(1.0, rangeNm);
    const int count = std::max(0, trafficCount);
    if (count >= 55 || range >= 220.0) {
        state.level = "minimal";
        state.showType = false;
        state.showSpeed = false;
        state.hideTags = true;
        return state;
    }
    if (count >= 28 || range >= 120.0) {
        state.level = "compact";
        state.showType = false;
        state.showSpeed = false;
        return state;
    }
    return state;
}

std::vector<std::string> declutterTagLines(const TrafficRow& row, bool selected, const DeclutterState& state) {
    std::vector<std::string> tags;
    if (row.callsign.empty()) return tags;
    tags.push_back(row.callsign);
    if (selected) {
        tags.push_back(std::to_string(row.altitude));
        if (row.speed > 0) tags.push_back(std::to_string(row.speed));
        if (!row.type.empty()) tags.push_back(row.type);
        return tags;
    }
    if (state.level == "full") {
        tags.push_back(std::to_string(row.altitude));
        if (row.speed > 0) tags.push_back(std::to_string(row.speed));
        if (!row.type.empty()) tags.push_back(row.type);
        return tags;
    }
    if (state.hideTags) return std::vector<std::string>{};
    if (state.showAltitude) tags.push_back(std::to_string(row.altitude));
    if (state.showSpeed && row.speed > 0) tags.push_back(std::to_string(row.speed));
    if (state.showType && !row.type.empty()) tags.push_back(row.type);
    return tags;
}

StripBoard buildFlightStrips(const std::vector<TrafficRow>& rows, const std::string& station) {
    StripBoard board;
    const std::string code = upperAscii(station);
    for (const auto& row : rows) {
        std::string bay = "DEP";
        if (row.ground) bay = "TAXI";
        else if (!code.empty() && row.arr == code && row.altitude < 12000) bay = "ARR";
        Strip strip;
        strip.id = row.id.empty() ? row.callsign : row.id;
        strip.callsign = row.callsign;
        strip.type = row.type;
        strip.bay = bay;
        strip.emergency = row.emergency;
        strip.altitude = row.altitude;
        if (bay == "DEP") board.dep.push_back(strip);
        else if (bay == "TAXI") board.taxi.push_back(strip);
        else board.arr.push_back(strip);
    }
    const auto order = [](std::vector<Strip>& list) {
        std::sort(list.begin(), list.end(), [](const Strip& a, const Strip& b) {
            if (a.emergency != b.emergency) return a.emergency;
            return a.callsign < b.callsign;
        });
    };
    order(board.dep);
    order(board.taxi);
    order(board.arr);
    return board;
}

StripBoard moveStrip(const StripBoard& board, const std::string& id, const std::string& bay) {
    StripBoard next;
    if (bay != "DEP" && bay != "TAXI" && bay != "ARR") return next;
    const auto copyInto = [&](const std::vector<Strip>& list, const std::string& name) {
        for (const auto& strip : list) {
            if (strip.id == id || strip.callsign == id) {
                Strip moved = strip;
                moved.bay = bay;
                if (bay == "DEP") next.dep.insert(next.dep.begin(), moved);
                else if (bay == "TAXI") next.taxi.insert(next.taxi.begin(), moved);
                else next.arr.insert(next.arr.begin(), moved);
            } else {
                Strip kept = strip;
                kept.bay = name;
                if (name == "DEP") next.dep.push_back(kept);
                else if (name == "TAXI") next.taxi.push_back(kept);
                else next.arr.push_back(kept);
            }
        }
    };
    copyInto(board.dep, "DEP");
    copyInto(board.taxi, "TAXI");
    copyInto(board.arr, "ARR");
    return next;
}

std::string controllerProfileSlot(const std::string& position) {
    const std::string value = upperAscii(position);
    const char* ground[] = {"GND", "GROUND", "DELIVERY", "APRON", "CLEARANCE"};
    for (const char* key : ground) {
        if (value.find(key) != std::string::npos) return "GND";
    }
    if (value.find("TWR") != std::string::npos || value.find("TOWER") != std::string::npos) return "TWR";
    return "CTR";
}

void saveControllerProfile(ProfileStore& store, const std::string& slot, double range, long long now) {
    Profile* profile = slotProfile(store, slot);
    profile->valid = true;
    profile->range = std::round(std::max(1.0, std::min(400.0, range)) * 10.0) / 10.0;
    profile->savedAt = now;
}

double loadControllerProfile(const ProfileStore& store, const std::string& slot, bool& ok) {
    const Profile* profile = slotProfile(store, slot);
    ok = profile->valid;
    return profile->valid ? profile->range : 20.0;
}

std::vector<ReplayEvent> replayTimelineEvents(const std::vector<ReplayPoint>& points) {
    return replayTimelineEvents(points, std::vector<ReplayEvent>{});
}

std::vector<ReplayEvent> replayTimelineEvents(const std::vector<ReplayPoint>& points, const std::vector<ReplayEvent>& provided) {
    if (!provided.empty()) {
        std::vector<ReplayEvent> events = provided;
        std::sort(events.begin(), events.end(), [](const ReplayEvent& a, const ReplayEvent& b) { return a.ts < b.ts; });
        return events;
    }
    std::vector<ReplayEvent> events;
    bool seenAir = false;
    bool havePrev = false;
    bool wasGround = false;
    bool emergencyMarked = false;
    for (const auto& point : points) {
        if (!emergencyMarked && point.emergency) {
            events.push_back({point.ts, "emergency", "EMERGENCY"});
            emergencyMarked = true;
        }
        if (havePrev && !wasGround && point.ground) {
            events.push_back({point.ts, "landing", "LANDING"});
        } else if (havePrev && wasGround && !point.ground && seenAir) {
            events.push_back({point.ts, "go-around", "GO-AROUND"});
        }
        if (!point.ground) seenAir = true;
        wasGround = point.ground;
        havePrev = true;
    }
    return events;
}

double replayEventPercent(const ReplayEvent& event, long long firstTs, long long lastTs) {
    const double span = (double)(lastTs - firstTs);
    if (!(span > 0)) return 0;
    const double pct = ((double)event.ts - (double)firstTs) / span * 100.0;
    return std::max(0.0, std::min(100.0, std::round(pct * 10.0) / 10.0));
}

TaxiRoute createTaxiRoute(const std::string& callsign, const std::string& airport) {
    TaxiRoute route;
    route.callsign = filterChars(callsign, true);
    if (route.callsign.size() > 12) route.callsign.resize(12);
    route.airport = filterChars(airport, false);
    if (route.airport.size() > 6) route.airport.resize(6);
    return route;
}

TaxiRoute addTaxiPoint(TaxiRoute route, int x, int y) {
    const int nx = std::max(0, std::min(100, x));
    const int ny = std::max(0, std::min(100, y));
    if (route.points.empty() || route.points.back().x != nx || route.points.back().y != ny) {
        route.points.push_back({nx, ny});
    }
    return route;
}

TaxiRoute undoTaxiPoint(TaxiRoute route) {
    if (!route.points.empty()) route.points.pop_back();
    return route;
}

double taxiRouteLengthNm(const TaxiRoute& route) {
    double total = 0;
    for (size_t i = 1; i < route.points.size(); ++i) {
        const double dx = route.points[i].x - route.points[i - 1].x;
        const double dy = route.points[i].y - route.points[i - 1].y;
        total += std::sqrt(dx * dx + dy * dy);
    }
    return std::round(total * 0.05 * 100.0) / 100.0;
}

std::string encodeTaxiRoute(const TaxiRoute& route) {
    std::string callsign = filterChars(route.callsign, true);
    if (callsign.size() > 12) callsign.resize(12);
    std::string airport = filterChars(route.airport, false);
    if (airport.size() > 6) airport.resize(6);
    std::string points;
    for (const auto& point : route.points) {
        if (!points.empty()) points.push_back(';');
        points += std::to_string(std::max(0, std::min(100, point.x))) + "," + std::to_string(std::max(0, std::min(100, point.y)));
    }
    return callsign + "@" + airport + "@" + points;
}

TaxiRoute decodeTaxiRoute(const std::string& text, bool& ok) {
    TaxiRoute route;
    ok = false;
    const size_t first = text.find('@');
    if (first == std::string::npos) return route;
    const size_t second = text.find('@', first + 1);
    if (second == std::string::npos) return route;
    route.callsign = filterChars(text.substr(0, first), true);
    if (route.callsign.size() > 12) route.callsign.resize(12);
    if (route.callsign.empty()) return route;
    route.airport = filterChars(text.substr(first + 1, second - first - 1), false);
    if (route.airport.size() > 6) route.airport.resize(6);
    std::stringstream stream(text.substr(second + 1));
    std::string chunk;
    while (std::getline(stream, chunk, ';')) {
        const size_t comma = chunk.find(',');
        if (comma == std::string::npos) continue;
        try {
            int x = std::stoi(chunk.substr(0, comma));
            int y = std::stoi(chunk.substr(comma + 1));
            route.points.push_back({std::max(0, std::min(100, x)), std::max(0, std::min(100, y))});
        } catch (...) {
        }
    }
    ok = true;
    return route;
}

std::string taxiShareUrl(const std::string& baseUrl, const TaxiRoute& route) {
    std::string base = baseUrl;
    const size_t hash = base.find('#');
    if (hash != std::string::npos) base = base.substr(0, hash);
    const char sep = base.find('?') != std::string::npos ? '&' : '?';
    return base + sep + "taxi=" + encodeTaxiRoute(route);
}

AtisDiff atisDiff(const std::string& previous, const std::string& current) {
    AtisDiff diff;
    const auto before = splitLines(previous);
    const auto after = splitLines(current);
    if (before.empty()) {
        for (const auto& line : after) diff.lines.push_back({"same", line});
        return diff;
    }
    const size_t rows = before.size();
    const size_t cols = after.size();
    std::vector<std::vector<int>> table(rows + 1, std::vector<int>(cols + 1, 0));
    for (size_t i = rows; i-- > 0;) {
        for (size_t j = cols; j-- > 0;) {
            table[i][j] = before[i] == after[j] ? table[i + 1][j + 1] + 1
                                                : std::max(table[i + 1][j], table[i][j + 1]);
        }
    }
    size_t i = 0;
    size_t j = 0;
    while (i < rows && j < cols) {
        if (before[i] == after[j]) {
            diff.lines.push_back({"same", after[j]});
            ++i;
            ++j;
        } else if (table[i + 1][j] >= table[i][j + 1]) {
            diff.lines.push_back({"removed", before[i]});
            diff.removed += 1;
            ++i;
        } else {
            diff.lines.push_back({"added", after[j]});
            diff.added += 1;
            ++j;
        }
    }
    while (i < rows) {
        diff.lines.push_back({"removed", before[i]});
        diff.removed += 1;
        ++i;
    }
    while (j < cols) {
        diff.lines.push_back({"added", after[j]});
        diff.added += 1;
        ++j;
    }
    diff.changed = diff.added + diff.removed > 0;
    return diff;
}

void recordPersonalStat(PersonalStats& stats, const std::string& type, const std::string& value, long long ts) {
    if (type == "track") {
        std::string callsign = filterChars(value, true);
        if (callsign.size() > 12) callsign.resize(12);
        if (!callsign.empty()) {
            bumpStat(stats.aircraft, callsign);
            stats.updatedAt = ts;
        }
    } else if (type == "airport") {
        std::string code = filterChars(value, false);
        if (code.size() > 6) code.resize(6);
        if (!code.empty()) {
            bumpStat(stats.airports, code);
            stats.updatedAt = ts;
        }
    } else if (type == "minute") {
        int amount = 1;
        try { amount = std::max(0, std::stoi(value)); } catch (...) {}
        stats.minutes += amount;
        stats.updatedAt = ts;
    }
}

TrainingScenario trainingFromReplay(const std::string& callsign, const std::vector<ReplayPoint>& points,
                                    const std::vector<ReplayEvent>& events) {
    TrainingScenario scenario;
    if (points.size() < 2) return scenario;
    const auto first = points.front();
    const auto last = points.back();
    std::string name = filterChars(callsign, true);
    if (name.size() > 12) name.resize(12);
    if (name.empty()) name = "TRAIN";
    const auto timeline = replayTimelineEvents(points, events);
    bool hasEmergency = false;
    bool hasGoAround = false;
    bool hasLanding = false;
    for (const auto& event : timeline) {
        if (event.type == "emergency") hasEmergency = true;
        if (event.type == "go-around") hasGoAround = true;
        if (event.type == "landing") hasLanding = true;
        scenario.events.push_back(event.label);
    }
    std::string focus = "Vector and sequencing";
    if (hasEmergency) focus = "Emergency priority handling";
    else if (hasGoAround) focus = "Go-around and re-sequencing";
    else if (hasLanding) focus = "Approach to landing sequence";
    else if (first.ground || last.ground) focus = "Ground movement and taxi";
    scenario.valid = true;
    scenario.callsign = name;
    scenario.focus = focus;
    scenario.title = "TRAINING " + name + ": " + focus;
    scenario.from = first.ts;
    scenario.to = last.ts;
    scenario.durationSec = std::max(0LL, last.ts - first.ts);
    scenario.steps = {
        "Identify " + name + " and confirm position and altitude.",
        "Issue the next heading or altitude change the recording calls for.",
        "Check separation with neighbouring traffic and resolve any conflict.",
        focus,
    };
    const size_t step = std::max<size_t>(1, points.size() / 12);
    for (size_t i = 0; i < points.size() && scenario.traffic.size() < 12; i += step) {
        const auto& point = points[i];
        TrafficRow row;
        row.callsign = name + "-" + std::to_string(scenario.traffic.size() + 1);
        row.x = point.x;
        row.y = point.y;
        row.altitude = point.alt;
        row.heading = normHeading(point.hdg);
        row.speed = std::max(0, point.gs);
        row.ground = point.ground;
        scenario.traffic.push_back(row);
    }
    return scenario;
}

}
