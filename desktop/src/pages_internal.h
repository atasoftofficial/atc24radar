#pragma once

#include "app.h"
#include "airport_info_data.h"
#include "aircraft_shapes.h"
#include "flightplan.h"
#include "layout_data.h"
#include "runway_data.h"

#include <cmath>
#include <cstdio>
#include <ctime>
#include <map>
#include <regex>
#include <sstream>

namespace atc {
namespace pages_detail {

std::string atcFieldForController(const std::string& code, const std::string& currentStation);

std::vector<std::string> runwaysForAirport(const std::string& code);

int runwayHeading(const std::string& airport, const std::string& runway);

struct AtisFields {
    std::vector<std::string> dep;
    std::vector<std::string> arr;
    std::string wind;
    std::string qnh;
    std::string transitionLevel;
};

std::vector<std::string> atisWords(const std::string& value);

AtisFields parseAtisFields(const AtisReport& report);

std::vector<std::string> atisVerbatimLines(const AtisReport& report);

std::string fitText(const std::string& value, size_t max);

Color severityColor(const std::string& severity);

FlightPlanDraft planDraftFor(const App& app);

constexpr float kChatFont = 11.0f;

constexpr float kChatLine = 16.0f;

std::vector<std::wstring> wrapChatBody(const std::wstring& body, float firstWidth, float width, Ui& ui);

std::wstring chatClock(long long epoch);

} // namespace pages_detail
} // namespace atc
