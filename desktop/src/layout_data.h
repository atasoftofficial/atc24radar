#pragma once

#include <string>
#include <vector>

namespace atc {

// One airport's published ground layout, loaded from the same JSON file the
// website reads: public/assets/maps/airport-layouts.json. Nothing is generated
// or invented in C++; the file is the single source for both applications.
struct LayoutLabel {
    float x = 0.0f;
    float y = 0.0f;
    float rotate = 0.0f;
    std::string text;
    std::string kind; // taxiway, stand, fuel, hangar, apron, building
    bool centered = false;
};

struct LayoutPath {
    std::vector<float> points; // flat x,y pairs in world units
    bool closed = false;
};

struct LayoutAirport {
    std::string icao;
    float viewX = 0.0f;
    float viewY = 0.0f;
    float viewW = 0.0f;
    float viewH = 0.0f;
    float rotation = 0.0f;
    bool hasRadarView = false;
    float radarX = 0.0f, radarY = 0.0f;
    float radarW = 0.0f, radarH = 0.0f;
    // chart.world maps page -> world (wx = a*x + c*y + e, wy = b*x + d*y + f).
    // The ground fallback uses the inverse to place live traffic on the chart.
    bool hasWorld = false;
    float worldA = 1.0f, worldB = 0.0f, worldC = 0.0f;
    float worldD = 1.0f, worldE = 0.0f, worldF = 0.0f;
    // Published frequencies from the same airport-layouts.json record the web
    // ground view reads. -1 means the field does not publish that position.
    float freqCtr = -1.0f;
    float freqTwr = -1.0f;
    float freqGnd = -1.0f;
    float minX = 0.0f;
    float minY = 0.0f;
    float maxX = 0.0f;
    float maxY = 0.0f;
    std::vector<LayoutPath> taxiwayLines;
    std::vector<LayoutPath> aprons;
    std::vector<LayoutPath> pavements;
    std::vector<LayoutLabel> labels;
    int taxiwayCount = 0;
    int letterCount = 0;
    int gateCount = 0;
    int fuelCount = 0;
    int hangarCount = 0;
    int apronCount = 0;
};

// Loads the file once. Returns false when the file is missing or unreadable;
// the ground page then says so instead of drawing a guessed layout.
bool loadAirportLayouts(const std::wstring& path);

const LayoutAirport* findAirportLayout(const std::string& icao);

} // namespace atc
