#include "v101_features.h"
#include "v101_shared.h"

#include <algorithm>
#include <cmath>
#include <sstream>

namespace atc::v101 {

TaxiRoute createTaxiRoute(const std::string& callsign, const std::string& airport) {
    TaxiRoute route;
    route.callsign = detail::filterChars(callsign, true);
    if (route.callsign.size() > 12) route.callsign.resize(12);
    route.airport = detail::filterChars(airport, false);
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
    std::string callsign = detail::filterChars(route.callsign, true);
    if (callsign.size() > 12) callsign.resize(12);
    std::string airport = detail::filterChars(route.airport, false);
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
    const std::string value = detail::percentDecode(text);
    const size_t first = value.find('@');
    if (first == std::string::npos) return route;
    const size_t second = value.find('@', first + 1);
    if (second == std::string::npos) return route;
    route.callsign = detail::filterChars(value.substr(0, first), true);
    if (route.callsign.size() > 12) route.callsign.resize(12);
    if (route.callsign.empty()) return route;
    route.airport = detail::filterChars(value.substr(first + 1, second - first - 1), false);
    if (route.airport.size() > 6) route.airport.resize(6);
    std::stringstream stream(value.substr(second + 1));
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
    return base + sep + "taxi=" + detail::percentEncode(encodeTaxiRoute(route));
}

}
