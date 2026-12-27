#include "v101_features.h"
#include "v101_shared.h"

#include <cmath>

namespace atc::v101 {

namespace detail {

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
        if (c >= 'a' && c <= 'z') c = (char)(c - 'a' + 'A');
        const bool alpha = (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9');
        const bool extra = allowDash && (c == '_' || c == '-');
        if (alpha || extra) out.push_back(c);
    }
    return out;
}

double round2(double value) {
    return std::round(value * 100.0) / 100.0;
}

std::string percentDecode(const std::string& value) {
    auto hex = [](char c) -> int {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        return -1;
    };
    std::string out;
    for (size_t i = 0; i < value.size(); ++i) {
        if (value[i] == '%' && i + 2 < value.size()) {
            const int hi = hex(value[i + 1]);
            const int lo = hex(value[i + 2]);
            if (hi >= 0 && lo >= 0) {
                out.push_back((char)(hi * 16 + lo));
                i += 2;
                continue;
            }
        }
        out.push_back(value[i]);
    }
    return out;
}

std::string percentEncode(const std::string& value) {
    static const char* hex = "0123456789ABCDEF";
    std::string out;
    for (unsigned char c : value) {
        const bool safe = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
                          c == '-' || c == '_' || c == '.' || c == '~';
        if (safe) {
            out.push_back((char)c);
        } else {
            out.push_back('%');
            out.push_back(hex[(c >> 4) & 15]);
            out.push_back(hex[c & 15]);
        }
    }
    return out;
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

}

std::vector<TrafficRow> trafficFromAircraft(const std::vector<Aircraft>& list) {
    std::vector<TrafficRow> rows;
    rows.reserve(list.size());
    for (const auto& ac : list) {
        TrafficRow row;
        row.id = ac.key.empty() ? ac.callsign : ac.key;
        row.callsign = detail::upperAscii(ac.callsign.empty() ? ac.key : ac.callsign);
        row.type = detail::upperAscii(ac.type);
        row.dep = detail::upperAscii(ac.dep);
        row.arr = detail::upperAscii(ac.arr);
        row.x = ac.x;
        row.y = ac.y;
        row.altitude = ac.altitude;
        row.speed = ac.groundspeed > 0 ? ac.groundspeed : ac.speed;
        row.heading = detail::normHeading(ac.heading);
        row.ground = ac.ground;
        row.emergency = ac.emergency || ac.emergencyFeed;
        rows.push_back(row);
    }
    return rows;
}

}
