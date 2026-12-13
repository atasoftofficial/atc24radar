// Cross-language runner for tools/verify-port-parity.mjs.
// Reads the same line-based fixture the website queue test reads, runs the
// native Queue, and prints one stable record per frame, airport and aircraft.
#include "runway_queue.h"

#include <iostream>
#include <sstream>
#include <string>
#include <unordered_map>
#include <vector>

int main() {
    using namespace atc::runwayqueue;
    using WindMap = std::unordered_map<std::string, Wind>;
    std::vector<WindMap> winds(1);
    std::vector<std::vector<InputRow>> frames(1);
    size_t frameIndex = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.empty() || line[0] == '#') continue;
        std::istringstream in(line);
        std::string kind;
        in >> kind;
        if (kind == "frame") {
            size_t next = 1;
            if (!(in >> next) || next == 0) continue;
            frameIndex = next - 1;
            if (winds.size() <= frameIndex) winds.resize(frameIndex + 1);
            if (frames.size() <= frameIndex) frames.resize(frameIndex + 1);
        } else if (kind == "wind") {
            std::string airport;
            Wind wind;
            if (in >> airport >> wind.dir >> wind.spd) {
                wind.valid = true;
                winds[frameIndex][airport] = wind;
            }
        } else if (kind == "row") {
            InputRow row;
            int ground = 0, emergency = 0, conflict = 0, approach = 0, descending = 0;
            in >> row.id >> row.callsign >> row.arr >> row.x >> row.y >> row.altitude
               >> row.speed >> ground >> emergency >> conflict >> approach >> descending;
            row.ground = ground != 0;
            row.emergency = emergency != 0;
            row.priorityConflict = conflict != 0;
            row.approach = approach != 0;
            row.descending = descending != 0;
            if (!row.id.empty()) frames[frameIndex].push_back(row);
        }
    }

    Queue queue;
    for (size_t frame = 0; frame < frames.size(); ++frame) {
        const auto& frameWinds = frame < winds.size() ? winds[frame] : WindMap{};
        const Result result = queue.update(frames[frame], 1000000 + (long long)frame * 100000,
            [&](const std::string& airport) {
                auto found = frameWinds.find(airport);
                return found == frameWinds.end() ? Wind{} : found->second;
            });
        std::cout << "FRAME|" << frame + 1 << '\n';
        for (const auto& airport : result.airports) {
            std::cout << "AIRPORT|" << airport.airport << '|' << airport.total << '\n';
            for (const auto& item : airport.items) {
                std::cout << "ITEM|" << airport.airport << '|' << item.row.id << '|'
                          << item.rwy << '|' << item.seq << '|' << item.total << '|'
                          << item.source << '|' << (item.runwayConflict ? 1 : 0) << '\n';
            }
        }
    }
    return 0;
}
