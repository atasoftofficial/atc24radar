#pragma once

#include "app.h"
#include "airline_data.h"
#include "goaround_rule.h"
#include "layout_data.h"
#include "map_data.h"

#include <cmath>
#include "flightplan.h"
#include "flightplan_window.h"
#include "presence.h"
#include "runway_data.h"

#include <dwmapi.h>
#include <windowsx.h>
#include <mmsystem.h>
#include <sapi.h>

#include "spoken_text.h"

#include <condition_variable>
#include <cstdio>
#include <cstdarg>
#include <cstdlib>
#include <cstring>
#include <iomanip>
#include <ctime>
#include <mutex>
#include <random>
#include <regex>
#include <sstream>
#include <vector>

#pragma comment(lib, "dwmapi.lib")
#pragma comment(lib, "winmm.lib")

namespace atc {
namespace app_detail {

#ifdef ATC24_QA_BUILD
constexpr wchar_t CLASS_NAME[] = L"ATC24RadarQaWindow";
#else
constexpr wchar_t CLASS_NAME[] = L"ATC24RadarMainWindow";
#endif

constexpr UINT WM_APP_STATE = WM_APP + 1;

constexpr UINT WM_APP_AUTH_URL = WM_APP + 2;

constexpr int TIMER_TICK = 1;

constexpr int TIMER_FRAME = 2;

extern App* g_app;

#ifdef ATC24_QA_BUILD
FILE* qaTraceFile();
#endif

#ifdef ATC24_QA_BUILD
void qaTrace(const char* format, ...);
#endif

std::string jsonEscapeText(const std::string& value);

extern std::mutex g_voiceMutex;

extern std::condition_variable g_voiceCv;

constexpr int kVoiceVolumeMax = 100;

constexpr int kSapiRateSlow = -1;

constexpr int kSapiRateMin = -10;

constexpr int kSapiRateMax = 10;

constexpr int kSapiRateTrafficThreshold = 2;

struct VoiceItem {
    std::wstring text;
    int volume = kVoiceVolumeMax;
    int rate = kSapiRateSlow; // SAPI: -10..10, -1 is the browser's 0.84
    int priority = 1; // 2 traffic, 1 ordinary
    unsigned long long epoch = 0; // station/scope generation; stale queued items are dropped
    unsigned long long queuedAt = 0; // GetTickCount64 at enqueue (item 7 aging)
    bool agingExempt = false; // queue / queue-order changes never expire
};

extern std::deque<VoiceItem> g_voiceQueue;

extern std::atomic<unsigned long long> g_voiceEpoch;

extern bool g_voiceStarted;

constexpr size_t kVoiceQueueLimit = 7;

int voiceDensityEnv(const char* name, int fallback);

extern std::atomic<int> g_activeAircraftCount;

extern std::atomic<int> g_voiceDensityThreshold;

extern std::atomic<int> g_voiceDensityVoiceRate;

extern std::atomic<int> g_voiceDensityTrafficRate;

ISpObjectToken* pickRobotVoice();

void voiceWorker();

std::string natoLetter(char c);

std::string spokenCallsign(const Aircraft& ac);

bool atisWindFor(const Snapshot& snap, const std::string& code, int& dir, int& spd);

std::string atisChartsPath(const std::string& code);

std::string spokenField(const std::string& code);

std::string spokenPosition(const std::string& label, const std::string& currentStation);

std::string summariseCallsigns(const std::vector<std::string>& callsigns);

std::string ordinal(int value);

std::string fieldForCentre(const std::string& code, const std::string& currentStation);

std::string stationGroupFor(const std::string& code);

std::string frequencyText(float value);

std::string fieldLabel(const std::string& code);

std::string contactForField(const std::string& icao);

std::string positionContact(const std::string& icao, const std::string& role);

using AirspacePolygon = std::vector<std::pair<float, float>>;

const AirspacePolygon& airspacePolygonFor(const AirportPoint& field, int capNm);

bool airspaceContains(const AirspacePolygon& polygon, double x, double y);

float airspaceEdgeDistance(const AirspacePolygon& polygon, double x, double y);

std::string outboundContactFor(const Aircraft& ac, const std::string& ownField, float limitNm);

std::string atisReportText(const AtisReport& report);

std::string atisRunwaySection(const std::string& raw, bool arrival);

std::vector<std::string> atisRunwaysIn(const std::string& section);

int atisApproachCue(const std::string& raw);

void copyToClipboard(const std::wstring& value);

std::wstring updateStagingDir(const std::string& version);

bool updateIsReady(const std::string& version);

bool startUpdater(const std::wstring& args);

void clearVoiceQueue();

void playScopeTone(const std::vector<double>& frequencies, double noteSeconds, double gapSeconds, double gain, int waveform);

} // namespace app_detail
} // namespace atc
