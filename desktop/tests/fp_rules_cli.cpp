#include "flightplan_window.h"

#include <iostream>
#include <sstream>
#include <string>
#include <unordered_set>
#include <vector>

int main() {
    using namespace atc::fpwin;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty()) continue;
        std::vector<std::string> parts;
        std::stringstream ss(line);
        std::string item;
        while (std::getline(ss, item, '|')) parts.push_back(item);
        if (parts.empty()) continue;
        if (parts[0] == "AIRPORTS") {
            std::string out;
            for (const auto& code : airports()) { if (!out.empty()) out += ","; out += code; }
            std::cout << out << "\n";
        } else if (parts[0] == "EDIT") {
            std::string raw = parts.size() > 1 ? parts[1] : "";
            std::string key = parts.size() > 2 ? parts[2] : "";
            std::unordered_set<std::string> used;
            if (parts.size() > 3 && !parts[3].empty()) {
                std::stringstream us(parts[3]);
                std::string u;
                while (std::getline(us, u, ',')) if (!u.empty()) used.insert(u);
            }
            const SquawkEdit r = editSquawk(raw, used, key);
            std::cout << (r.ok ? "1" : "0") << "|" << (r.autoAssigned ? "1" : "0") << "|" << r.value << "|"
                      << r.rejected << "|" << r.note << "\n";
        } else if (parts[0] == "GEN") {
            unsigned seed = parts.size() > 1 ? (unsigned)std::stoul(parts[1]) : 1u;
            std::unordered_set<std::string> used;
            if (parts.size() > 2 && !parts[2].empty()) {
                std::stringstream us(parts[2]);
                std::string u;
                while (std::getline(us, u, ',')) if (!u.empty()) used.insert(u);
            }
            std::cout << generateSquawk(seed, used) << "\n";
        } else if (parts[0] == "SEED") {
            std::cout << seedFor(parts.size() > 1 ? parts[1] : "") << "\n";
        } else if (parts[0] == "CLAMP") {
            const float x = std::stof(parts[1]), y = std::stof(parts[2]);
            const float w = std::stof(parts[3]), h = std::stof(parts[4]);
            const float vw = std::stof(parts[5]), vh = std::stof(parts[6]);
            const auto pos = clampWindowToBars(x, y, w, h, vw, vh);
            std::cout << pos.first << "|" << pos.second << "\n";
        } else if (parts[0] == "LIST") {
            std::cout << listSel(parts.size() > 1 ? parts[1] : "", airports()) << "\n";
        } else if (parts[0] == "ALLOWSCODE") {
            const int focus = std::stoi(parts[1]);
            const int code = std::stoi(parts[2]);
            std::cout << (allowsChar(focus, (char)code) ? "1" : "0") << "\n";
        } else if (parts[0] == "ALLOWS") {
            const int focus = std::stoi(parts[1]);
            const char c = parts.size() > 2 && !parts[2].empty() ? parts[2][0] : '\0';
            std::cout << (allowsChar(focus, c) ? "1" : "0") << "\n";
        }
    }
    return 0;
}
