#include "layout_data.h"

#include "common.h"

#include <unordered_map>

namespace atc {
namespace {

std::unordered_map<std::string, LayoutAirport> g_layouts;
bool g_loaded = false;

std::vector<float> readPoints(const J& value) {
    std::vector<float> out;
    if (!value.isArray()) return out;
    for (const J& item : value.items) {
        // airport-layouts.json stores points as [x, y] pairs. Keep the flat
        // form working too, so a future generator change cannot empty a field.
        if (item.isArray() && item.items.size() >= 2 &&
            item.items[0].isNumber() && item.items[1].isNumber()) {
            out.push_back((float)item.items[0].number);
            out.push_back((float)item.items[1].number);
        } else if (item.isNumber()) {
            out.push_back((float)item.number);
        }
    }
    if (out.size() % 2 != 0) out.pop_back();
    return out;
}

std::vector<LayoutPath> readPaths(const J& value) {
    std::vector<LayoutPath> out;
    if (!value.isArray()) return out;
    for (const J& item : value.items) {
        LayoutPath path;
        path.points = readPoints(item["points"]);
        path.closed = item["closed"].flag(false);
        if (path.points.size() >= 4) out.push_back(std::move(path));
    }
    return out;
}

} // namespace

bool loadAirportLayouts(const std::wstring& path) {
    g_layouts.clear();
    g_loaded = false;
    std::string raw;
    if (!readFile(path, raw) || raw.empty()) return false;
    bool ok = false;
    J root = J::parse(raw, &ok);
    if (!ok || !root.isObject()) return false;
    const J& airports = root["airports"];
    if (!airports.isObject()) return false;
    for (const auto& entry : airports.fields) {
        const std::string code = upper(entry.first);
        if (code.size() != 4) continue;
        const J& value = entry.second;
        LayoutAirport airport;
        airport.icao = code;
        const J& view = value["view"];
        airport.viewX = (float)view["x"].num(0.0);
        airport.viewY = (float)view["y"].num(0.0);
        airport.viewW = (float)view["width"].num(0.0);
        airport.viewH = (float)view["height"].num(0.0);
        airport.rotation = (float)view["rotation"].num(0.0);
        const J& radarView = value["chart"]["radar"]["viewBox"];
        if (radarView.isObject()) {
            airport.radarX = (float)radarView["x"].num(0.0);
            airport.radarY = (float)radarView["y"].num(0.0);
            airport.radarW = (float)radarView["width"].num(0.0);
            airport.radarH = (float)radarView["height"].num(0.0);
            airport.hasRadarView = airport.radarW > 0.0f && airport.radarH > 0.0f;
        }
        const J& world = value["chart"]["world"];
        if (world.isObject()) {
            airport.hasWorld = true;
            airport.worldA = (float)world["a"].num(1.0);
            airport.worldB = (float)world["b"].num(0.0);
            airport.worldC = (float)world["c"].num(0.0);
            airport.worldD = (float)world["d"].num(1.0);
            airport.worldE = (float)world["e"].num(0.0);
            airport.worldF = (float)world["f"].num(0.0);
        }
        const J& frequency = value["frequency"];
        if (frequency.isObject()) {
            airport.freqCtr = (float)frequency["CTR"].num(-1.0);
            airport.freqTwr = (float)frequency["TWR"].num(-1.0);
            airport.freqGnd = (float)frequency["GND"].num(-1.0);
        }
        const J& bounds = value["bounds"];
        airport.minX = (float)bounds["minX"].num(0.0);
        airport.minY = (float)bounds["minY"].num(0.0);
        airport.maxX = (float)bounds["maxX"].num(0.0);
        airport.maxY = (float)bounds["maxY"].num(0.0);
        const J& elements = value["elements"];
        airport.taxiwayLines = readPaths(elements["taxiwayLines"]);
        airport.aprons = readPaths(elements["aprons"]);
        airport.pavements = readPaths(elements["pavements"]);
        const J& labels = elements["labels"];
        if (labels.isArray()) {
            for (const J& item : labels.items) {
                LayoutLabel label;
                label.x = (float)item["x"].num(0.0);
                label.y = (float)item["y"].num(0.0);
                label.rotate = (float)item["rotate"].num(0.0);
                label.text = item["text"].str();
                label.kind = lower(item["kind"].str());
                label.centered = item["centered"].flag(false);
                if (!label.text.empty() && !label.kind.empty()) airport.labels.push_back(std::move(label));
            }
        }
        const J& counts = value["counts"];
        airport.taxiwayCount = counts["taxiwayLines"].integer((int)airport.taxiwayLines.size());
        airport.letterCount = counts["taxiwayLabels"].integer(0);
        airport.gateCount = counts["gates"].integer(0);
        airport.fuelCount = counts["fuel"].integer(0);
        airport.hangarCount = counts["hangars"].integer(0);
        airport.apronCount = counts["aprons"].integer((int)airport.aprons.size());
        if (airport.viewW <= 0.0f || airport.viewH <= 0.0f) continue;
        // 9.1.0: keep heliport and minimal fields too. The original chart is
        // shown as the bottom layer even when the overlay has no taxiways.
        g_layouts[code] = std::move(airport);
    }
    g_loaded = true;
    return true;
}

const LayoutAirport* findAirportLayout(const std::string& icao) {
    if (!g_loaded) return nullptr;
    auto it = g_layouts.find(upper(trim(icao)));
    return it == g_layouts.end() ? nullptr : &it->second;
}

} // namespace atc
