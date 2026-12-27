#include "v101_features.h"
#include "v101_shared.h"

#include <algorithm>

namespace atc::v101 {

StripBoard buildFlightStrips(const std::vector<TrafficRow>& rows, const std::string& station) {
    StripBoard board;
    const std::string code = detail::upperAscii(station);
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

}
