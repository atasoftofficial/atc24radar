#include "app.h"
#include "airline_data.h"
#include "goaround_rule.h"
#include "layout_data.h"
#include "map_data.h"

#include <cmath>
#include "flightplan.h"
#include "presence.h"
#include "runway_data.h"

#include <dwmapi.h>
#include <windowsx.h>
#include <mmsystem.h>
#include <sapi.h>

#include "spoken_text.h"
#include "emergency_mode.h"

#include <cmath>
#include <condition_variable>
#include <cstdio>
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

namespace {
constexpr wchar_t CLASS_NAME[] = L"ATC24RadarMainWindow";
constexpr UINT WM_APP_STATE = WM_APP + 1;
constexpr UINT WM_APP_AUTH_URL = WM_APP + 2;
constexpr int TIMER_TICK = 1;
constexpr int TIMER_FRAME = 2;

App* g_app = nullptr;
constexpr wchar_t PREFS_KEY[] = L"Software\\ATASOFT\\ATC24 Radar";

std::string jsonEscapeText(const std::string& value) {
    std::string out;
    out.reserve(value.size() + 8);
    for (char c : value) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if ((unsigned char)c < 0x20) {
                    char buffer[7];
                    std::snprintf(buffer, sizeof(buffer), "\\u%04x", (unsigned char)c);
                    out += buffer;
                } else {
                    out += c;
                }
        }
    }
    return out;
}


// ---------------------------------------------------------------------------
// Robotic voice: the website uses speechSynthesis with Microsoft David (US
// male), rate 0.84 and a flat pitch. PowerShell per sentence could not keep
// the same voice, took seconds to start, and sometimes lost a sentence when
// two alerts fired together. A single SAPI worker owns one ISpVoice for the
// life of the process and speaks queued sentences sequentially, so every
// announcement sounds the same and nothing waits on the UI thread.
// ---------------------------------------------------------------------------
std::mutex g_voiceMutex;
std::condition_variable g_voiceCv;
struct VoiceItem {
    std::wstring text;
    int volume = 100;
    int rate = -1; // SAPI: -10..10, -1 is the browser's 0.84
    int priority = 1; // 3 emergency, 2 traffic, 1 ordinary
};
std::deque<VoiceItem> g_voiceQueue;
bool g_voiceStarted = false;
// src/voiceDensity.js and src/speechQueue.js parity: seven is the hard queue
// limit, and ten or more airborne targets speed the voice up.
constexpr size_t kVoiceQueueLimit = 7;
int voiceDensityEnv(const char* name, int fallback) {
    const char* raw = std::getenv(name);
    if (!raw || !*raw) return fallback;
    try { return std::stoi(raw); } catch (...) { return fallback; }
}
std::atomic<int> g_activeAircraftCount{0};
// Adjustable exactly like A4: threshold in aircraft, SAPI rate steps for the
// ordinary and traffic multipliers (defaults 2 = 1.5x and 6 = 1.7x).
std::atomic<int> g_voiceDensityThreshold{voiceDensityEnv("ATASOFT_VOICE_DENSITY_THRESHOLD", 10)};
std::atomic<int> g_voiceDensityVoiceRate{voiceDensityEnv("ATASOFT_VOICE_DENSITY_VOICE_RATE", 2)};
std::atomic<int> g_voiceDensityTrafficRate{voiceDensityEnv("ATASOFT_VOICE_DENSITY_TRAFFIC_RATE", 6)};

ISpObjectToken* pickRobotVoice() {
    ISpObjectTokenCategory* category = nullptr;
    if (FAILED(CoCreateInstance(CLSID_SpObjectTokenCategory, nullptr, CLSCTX_INPROC_SERVER,
                                IID_ISpObjectTokenCategory, (void**)&category)) || !category) {
        return nullptr;
    }
    ISpObjectToken* selected = nullptr;
    if (SUCCEEDED(category->SetId(SPCAT_VOICES, FALSE))) {
        IEnumSpObjectTokens* tokens = nullptr;
        if (SUCCEEDED(category->EnumTokens(nullptr, nullptr, &tokens)) && tokens) {
            const wchar_t* preferred[] = {L"David", L"Guy", L"Mark", L"Christopher", L"Eric"};
            ISpObjectToken* fallback = nullptr;
            ULONG count = 0;
            tokens->GetCount(&count);
            for (ULONG i = 0; i < count; ++i) {
                ISpObjectToken* token = nullptr;
                if (FAILED(tokens->Item(i, &token)) || !token) continue;
                LPWSTR description = nullptr;
                if (FAILED(token->GetStringValue(nullptr, &description)) || !description) {
                    token->Release();
                    continue;
                }
                const bool english = wcsstr(description, L"English") != nullptr ||
                                     wcsstr(description, L"en-US") != nullptr;
                // NEVER let Windows' cloud/natural voices in. They are the
                // "AI" delivery the website sometimes switched to: one
                // sentence in David, the next in Aria Online (Natural). The
                // native voice must stay one flat, desktop SAPI male voice.
                const bool natural = wcsstr(description, L"Natural") != nullptr ||
                                     wcsstr(description, L"Online") != nullptr ||
                                     wcsstr(description, L"Neural") != nullptr;
                const bool female = wcsstr(description, L"Zira") != nullptr ||
                                    wcsstr(description, L"Hazel") != nullptr ||
                                    wcsstr(description, L"Aria") != nullptr ||
                                    wcsstr(description, L"Jenny") != nullptr ||
                                    wcsstr(description, L"Sonia") != nullptr ||
                                    wcsstr(description, L"Libby") != nullptr ||
                                    wcsstr(description, L"Michelle") != nullptr ||
                                    wcsstr(description, L"Eva") != nullptr ||
                                    wcsstr(description, L"Susan") != nullptr ||
                                    wcsstr(description, L"Linda") != nullptr ||
                                    wcsstr(description, L"Heera") != nullptr;
                LPWSTR gender = nullptr;
                const bool male = SUCCEEDED(token->GetStringValue(L"Gender", &gender)) &&
                                  gender && wcsstr(gender, L"Male");
                if (gender) CoTaskMemFree(gender);
                if (!english || natural || female) {
                    CoTaskMemFree(description);
                    token->Release();
                    continue;
                }
                if (!selected) {
                    for (const wchar_t* name : preferred) {
                        if (wcsstr(description, name)) { selected = token; break; }
                    }
                }
                // Hold an OWN reference for the fallback. Storing the raw
                // pointer and releasing the token below left `fallback`
                // dangling, which could hand SAPI a freed token or release it
                // twice on the first non-preferred voice.
                if (!fallback && selected != token && male) {
                    fallback = token;
                    fallback->AddRef();
                }
                CoTaskMemFree(description);
                if (selected == token) break;
                token->Release();
            }
            if (!selected && fallback) selected = fallback;
            if (fallback && fallback != selected) fallback->Release();
            tokens->Release();
        }
    }
    category->Release();
    return selected;
}

void voiceWorker() {
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    ISpVoice* voice = nullptr;
    if (SUCCEEDED(CoCreateInstance(CLSID_SpVoice, nullptr, CLSCTX_INPROC_SERVER,
                                   IID_ISpVoice, (void**)&voice)) && voice) {
        if (ISpObjectToken* token = pickRobotVoice()) {
            voice->SetVoice(token);
            token->Release();
        }
        // Browser VOICE_RATE 0.84 maps to SAPI -1 (its slower step); David is
        // already the flat, synthetic delivery the website prefers.
        voice->SetRate(-1);
    }
    for (;;) {
        VoiceItem item;
        {
            std::unique_lock<std::mutex> lock(g_voiceMutex);
            g_voiceCv.wait(lock, [] { return !g_voiceQueue.empty(); });
            item = std::move(g_voiceQueue.front());
            g_voiceQueue.pop_front();
        }
        if (!voice || item.text.empty()) continue;
        voice->SetVolume((USHORT)std::clamp(item.volume, 0, 100));
        // Traffic is read 0.5x faster (the website's TRAFFIC_RATE). SAPI rate
        // 2 is the closest step to 1.26x; every other event stays at -1.
        voice->SetRate(std::clamp(item.rate, -10, 10));
        voice->Speak(item.text.c_str(), SPF_DEFAULT, nullptr);
    }
}
// Port of src/airlineSpeech.js, scoped to what the desktop voice announces:
// a callsign is the airline's radio name plus a digit-by-digit flight number,
// and an unknown three-letter designator is read in the NATO alphabet. The
// airline registry is the same CallsignMap/AirlineMap data the radar already
// uses for the tag's ICAO callsign.
std::string natoLetter(char c) {
    switch (std::toupper((unsigned char)c)) {
        case 'A': return "Alpha"; case 'B': return "Bravo"; case 'C': return "Charlie";
        case 'D': return "Delta"; case 'E': return "Echo"; case 'F': return "Foxtrot";
        case 'G': return "Golf"; case 'H': return "Hotel"; case 'I': return "India";
        case 'J': return "Juliett"; case 'K': return "Kilo"; case 'L': return "Lima";
        case 'M': return "Mike"; case 'N': return "November"; case 'O': return "Oscar";
        case 'P': return "Papa"; case 'Q': return "Quebec"; case 'R': return "Romeo";
        case 'S': return "Sierra"; case 'T': return "Tango"; case 'U': return "Uniform";
        case 'V': return "Victor"; case 'W': return "Whiskey"; case 'X': return "X-ray";
        case 'Y': return "Yankee"; case 'Z': return "Zulu";
        default: return std::string(1, c);
    }
}

std::string spokenDigits(const std::string& value) {
    static const char* words[] = {"zero", "one", "two", "three", "four",
                                  "five", "six", "seven", "eight", "nine"};
    std::string out;
    for (char c : value) {
        if (!std::isdigit((unsigned char)c)) continue;
        if (!out.empty()) out += ' ';
        out += words[c - '0'];
    }
    return out;
}

std::string spokenCallsign(const Aircraft& ac) {
    // src/callsignSpeech.js: NATO letters, digit-by-digit registrations and
    // the Hotel/Heavy suffix. Heavy is read only from a known heavy type; when
    // the type is missing the trailing H is Hotel.
    const std::string source = ac.callsign.empty() ? ac.key : ac.callsign;
    const std::string spoken = atc::spoken::spokenCallsignText(source, atc::spoken::isHeavyType(ac.type));
    return spoken.empty() ? source : spoken;
}

// The browser's spokenLabel() reads the published airport name (Rockford),
// not the four-letter station code, and spells an unknown code in the NATO
// alphabet. The Windows voice used to say "I R F D airspace", which is the
// most obvious difference from the website readback.
// ATIS Generator wind: same source the website's generateATIS() reads. The
// feed carries wind only on aircraft, so use a ground reading within 2 NM
// first, then any aircraft within 8 NM of the field.
bool atisWindFor(const Snapshot& snap, const std::string& code, int& dir, int& spd) {
    const AirportPoint* field = findAirport(code);
    if (!field) return false;
    float bestGround = 1e9f, bestAny = 1e9f;
    bool groundOk = false, anyOk = false;
    int groundDir = 0, groundSpd = 0, anyDir = 0, anySpd = 0;
    for (const auto& ac : snap.aircraft) {
        if (ac.wind.empty()) continue;
        const size_t slash = ac.wind.find('/');
        if (slash == std::string::npos) continue;
        int d = 0, s = 0;
        try { d = std::stoi(ac.wind.substr(0, slash)); s = std::stoi(ac.wind.substr(slash + 1)); }
        catch (...) { continue; }
        const float dx = (float)(ac.x - field->x), dy = (float)(ac.y - field->y);
        const float distance = std::sqrt(dx * dx + dy * dy) / 33.0714286f;
        if (ac.ground && distance <= 2.0f && distance < bestGround) {
            bestGround = distance; groundOk = true; groundDir = d; groundSpd = s;
        }
        if (distance <= 8.0f && distance < bestAny) {
            bestAny = distance; anyOk = true; anyDir = d; anySpd = s;
        }
    }
    if (groundOk) { dir = groundDir; spd = groundSpd; return true; }
    if (anyOk) { dir = anyDir; spd = anySpd; return true; }
    return false;
}

std::string atisChartsPath(const std::string& code) {
    static const std::pair<const char*, const char*> paths[] = {
        {"IRFD", "Rockford/Greater%20Rockford"}, {"IMLR", "Rockford/Mellor"},
        {"IGAR", "Rockford/Air%20Base%20Garry"}, {"IBLT", "Rockford/Boltic%20Airfield"},
        {"ILAR", "Cyprus/Larnaca"}, {"IPAP", "Cyprus/Paphos"},
        {"IIAB", "Cyprus/McConnell"}, {"IHEN", "Cyprus/Henstridge"},
        {"IBAR", "Cyprus/Barra"}, {"IZOL", "Izolirani/Izolirani"},
        {"IJAF", "Izolirani/AL%20Najaf"}, {"ISCM", "Izolirani/RAF%20Scampton"},
        {"ITKO", "Orenji/Tokyo"}, {"IDCS", "Orenji/Saba"},
        {"IPPH", "Perth/Perth"}, {"ILKL", "Perth/Lukla"},
        {"IBTH", "Saint%20Barthelemy/Saint%20Barthelemy"},
        {"ISKP", "Skopelos/Skopelos%20Airfield"},
        {"IGRV", "Grindavik/Grindavik"}, {"ISAU", "Sauthemptona/Sauthemptona"},
    };
    for (const auto& path : paths) if (code == path.first) return path.second;
    return {};
}

std::string spokenField(const std::string& code) {
    if (const AirportPoint* field = findAirport(code)) {
        if (field->name && *field->name) return field->name;
    }
    std::string out;
    for (char c : code) {
        if (!out.empty()) out += ' ';
        out += natoLetter(c);
    }
    return out.empty() ? code : out;
}

std::string fieldForCentre(const std::string& code, const std::string& currentStation);

// src/voice.js spokenLabel() reads a controller seat as "Rockford Tower".
// The native claim card stores IRFD_TWR, so expand the suffix rather than
// saying the underscore; a centre code resolves to the field it covers.
std::string spokenPosition(const std::string& label, const std::string& currentStation) {
    const size_t underscore = label.find('_');
    if (underscore == std::string::npos) {
        // A centre queue label is the bare centre code (IRCC), not a field
        // code; read it as the field it covers, then "Center".
        if (label.size() == 4 && label.substr(2) == "CC") {
            const std::string field = fieldForCentre(label, currentStation);
            if (!field.empty()) return spokenField(field) + " Center";
        }
        return spokenField(label);
    }
    std::string out = spokenField(label.substr(0, underscore));
    const std::string role = label.substr(underscore + 1);
    if (role == "CTR") {
        const std::string field = fieldForCentre(label.substr(0, underscore), currentStation);
        if (!field.empty()) out = spokenField(field);
        out += " Center";
    } else if (role == "TWR") out += " Tower";
    else if (role == "GND") out += " Ground";
    else if (role == "APP") out += " Approach";
    else if (role == "DEL") out += " Delivery";
    else if (!role.empty()) out += " " + role;
    return out;
}

std::string summariseCallsigns(const std::vector<std::string>& callsigns) {
    const size_t shown = std::min<size_t>(4, callsigns.size());
    std::string out;
    for (size_t i = 0; i < shown; ++i) {
        if (!out.empty()) out += ", ";
        out += callsigns[i];
    }
    if (callsigns.size() > shown) out += " +" + std::to_string(callsigns.size() - shown) + " more";
    return out;
}

// src/voice.js ordinal(): 1st, 2nd, 3rd, 4th ... 11th, not 11st.
std::string ordinal(int value) {
    const int lastTwo = value % 100;
    const int last = value % 10;
    const char* suffix = "th";
    if (lastTwo < 11 || lastTwo > 13) {
        if (last == 1) suffix = "st";
        else if (last == 2) suffix = "nd";
        else if (last == 3) suffix = "rd";
    }
    return std::to_string(value) + suffix;
}

// src/positionClaim.js airspaceFieldFor(): the online list publishes a centre
// under its own code (IRCC over IRFD, IBCC over IBTH), so comparing that code
// to the selected field would hide every centre controller. The explicit
// exceptions are the same ones the website pins.
std::string fieldForCentre(const std::string& code, const std::string& currentStation) {
    static const std::pair<const char*, const char*> overrides[] = {
        {"IOCC", "ITKO"}, {"IBCC", "IBTH"}, {"IPCC", "IPPH"}, {"IGCC", "IGRV"},
    };
    const std::string station = upper(code);
    if (station.empty()) return {};
    if (findAirport(station)) return station;
    for (const auto& entry : overrides) {
        if (station == entry.first) return entry.second;
    }
    if (station.size() != 4 || station.substr(2) != "CC") return {};
    const std::string prefix = station.substr(0, 2);
    std::string best;
    size_t count = 0;
    const AirportPoint* airports = airportTable(count);
    for (size_t i = 0; i < count; ++i) {
        const std::string field = airports[i].code;
        if (field.size() != 4 || field.substr(0, 2) != prefix) continue;
        if (field == currentStation) return field;
        if (best.empty() || field < best) best = field;
    }
    return best;
}

// ---------------------------------------------------------------------------
// Published contacts, ported from src/main.js (stationGroupFor,
// frequencyFor, fieldLabelFor, contactForField, outboundContactsFor).
// The exit and surface cards used to say only "left the airspace" or "contact
// Tower"; the website names the field, the position and the VHF frequency.
// ---------------------------------------------------------------------------
std::string stationGroupFor(const std::string& code) {
    static const std::pair<const char*, const char*> groups[] = {
        {"IMLR", "IRFD"}, {"IGAR", "IRFD"}, {"IBLT", "IRFD"}, {"ITRC", "IRFD"},
        {"IPAP", "ILAR"}, {"IIAB", "ILAR"}, {"IHEN", "ILAR"},
        {"IJAF", "IZOL"}, {"ISCM", "IZOL"},
        {"IDCS", "ITKO"},
        {"ILKL", "IPPH"},
        {"ISKP", "UNICOM"},
    };
    const std::string field = upper(code);
    for (const auto& group : groups) if (field == group.first) return group.second;
    return field;
}

std::string frequencyText(float value) {
    if (value <= 0.0f) return {};
    char buffer[16];
    std::snprintf(buffer, sizeof buffer, "%.3f", value);
    return buffer;
}

std::string fieldLabel(const std::string& code) {
    if (const AirportPoint* field = findAirport(upper(code))) {
        if (field->name && *field->name) return field->name;
    }
    return upper(code);
}

// "Perth Control 135.250", or the field name when nothing is published. The
// frequency belongs to the STATION that works the field, the same lookup the
// website uses (ILKL -> IPPH Control, not Lukla Tower).
std::string contactForField(const std::string& icao) {
    const std::string code = upper(icao);
    if (code.empty()) return {};
    const std::string station = stationGroupFor(code);
    if (const AirportPoint* hub = findAirport(station)) {
        const std::string ctr = frequencyText(hub->ctr);
        if (!ctr.empty()) return fieldLabel(station) + " Control " + ctr;
    }
    if (const AirportPoint* field = findAirport(code)) {
        const std::string twr = frequencyText(field->twr);
        if (!twr.empty()) return fieldLabel(code) + " Tower " + twr;
    }
    return fieldLabel(code);
}

// "Tower 118.100" / "Ground 120.400" / "Centre 124.850" for the surface and
// arrival cards. An unpublished frequency leaves the position word alone;
// Ground falls back to Tower (via TWR) when the field has no GND, then to
// Centre (via CTR) when Tower is missing too.
std::string positionContact(const std::string& icao, const std::string& role) {
    const std::string code = upper(icao);
    const AirportPoint* field = findAirport(code);
    std::string frequency;
    std::string word = role == "GND" ? "Ground" : role == "CTR" ? "Centre" : "Tower";
    if (role == "CTR") {
        if (const AirportPoint* hub = findAirport(stationGroupFor(code))) frequency = frequencyText(hub->ctr);
    } else if (field) {
        if (role == "GND") {
            frequency = frequencyText(field->gnd);
            if (frequency.empty()) {
                frequency = frequencyText(field->twr);
                if (!frequency.empty()) frequency += " (via TWR)";
            }
            if (frequency.empty()) {
                frequency = frequencyText(field->ctr);
                if (!frequency.empty()) frequency += " (via CTR)";
            }
        } else {
            frequency = frequencyText(field->twr);
        }
    }
    return frequency.empty() ? word : word + " " + frequency;
}

// The same ray-cast sector src/airspace.js builds, so an exit can test the
// DRAWN boundary of every neighbouring field, not just a radius. Cached per
// field and cap: the build runs once, on the first exit that needs that field.
using AirspacePolygon = std::vector<std::pair<float, float>>;
const AirspacePolygon& airspacePolygonFor(const AirportPoint& field, int capNm) {
    static std::map<std::string, AirspacePolygon> zones;
    const std::string key = std::string(field.code) + "#" + std::to_string(capNm);
    auto found = zones.find(key);
    if (found != zones.end()) return found->second;
    const float cap = std::max(5, capNm) * 33.0714286f;
    const float search = cap * 4.0f;
    const int rays = 120;
    std::vector<float> reach((size_t)rays, -1.0f);
    int bounded = 0;
    for (int r = 0; r < rays; ++r) {
        const float angle = (float)r * 3.14159265f / 180.0f * 3.0f;
        const float dx = std::sin(angle), dy = -std::cos(angle);
        float nearest = search;
        for (int b = 0; b < mapdata::BOUNDARY_COUNT; ++b) {
            const auto& shape = mapdata::BOUNDARIES[b];
            for (int i = 1; i < shape.count; ++i) {
                const float ax = shape.points[i - 1].x;
                const float ay = shape.points[i - 1].y;
                const float sx = shape.points[i].x - ax;
                const float sy = shape.points[i].y - ay;
                const float den = dx * sy - dy * sx;
                if (std::fabs(den) < 1e-7f) continue;
                const float qx = ax - field.x;
                const float qy = ay - field.y;
                const float t = (qx * sy - qy * sx) / den;
                const float u = (qx * dy - qy * dx) / den;
                if (t > 0.5f && t < nearest && u >= 0.0f && u <= 1.0f) nearest = t;
            }
        }
        if (nearest < search - 1e-3f) { reach[(size_t)r] = nearest; ++bounded; }
    }
    const bool chartDerived = bounded >= std::max(3, (int)std::ceil(rays * 0.25f));
    if (!chartDerived) {
        for (int r = 0; r < rays; ++r) reach[(size_t)r] = cap;
    } else {
        for (int r = 0; r < rays; ++r) {
            if (reach[(size_t)r] >= 0.0f) continue;
            int back = 0, ahead = 0;
            while (back < rays && reach[(size_t)((r - back + rays) % rays)] < 0.0f) ++back;
            while (ahead < rays && reach[(size_t)((r + ahead) % rays)] < 0.0f) ++ahead;
            const float prev = reach[(size_t)((r - back + rays) % rays)];
            const float next = reach[(size_t)((r + ahead) % rays)];
            reach[(size_t)r] = (back < rays && ahead < rays)
                ? prev + (next - prev) * ((float)back / (float)(back + ahead))
                : cap;
        }
    }
    AirspacePolygon polygon;
    polygon.reserve((size_t)rays);
    for (int r = 0; r < rays; ++r) {
        const float angle = (float)r * 3.14159265f / 180.0f * 3.0f;
        const float dx = std::sin(angle), dy = -std::cos(angle);
        polygon.push_back({field.x + dx * reach[(size_t)r], field.y + dy * reach[(size_t)r]});
    }
    return zones.emplace(key, std::move(polygon)).first->second;
}

bool airspaceContains(const AirspacePolygon& polygon, double x, double y) {
    bool inside = false;
    for (size_t i = 0, j = polygon.size() - 1; i < polygon.size(); j = i++) {
        const double xi = polygon[i].first, yi = polygon[i].second;
        const double xj = polygon[j].first, yj = polygon[j].second;
        if (((yi > y) != (yj > y)) &&
            (x < (xj - xi) * (y - yi) / ((yj - yi) == 0.0 ? 1e-6 : (yj - yi)) + xi)) {
            inside = !inside;
        }
    }
    return inside;
}

float airspaceEdgeDistance(const AirspacePolygon& polygon, double x, double y) {
    float best = 1e18f;
    for (size_t i = 0, j = polygon.size() - 1; i < polygon.size(); j = i++) {
        const double ax = polygon[j].first, ay = polygon[j].second;
        const double bx = polygon[i].first, by = polygon[i].second;
        const double dx = bx - ax, dy = by - ay;
        const double length2 = dx * dx + dy * dy;
        const double t = length2 > 0.0
            ? std::clamp(((x - ax) * dx + (y - ay) * dy) / length2, 0.0, 1.0)
            : 0.0;
        const double px = ax + dx * t, py = ay + dy * t;
        best = std::min(best, (float)std::hypot(x - px, y - py));
    }
    return best;
}

// The field whose airspace an aircraft is flying into, using the website's own
// rules: never the field just left, never another field of the same station
// group, a field whose DRAWN sector contains the aircraft wins (closest
// boundary first), otherwise the nearest field ahead and within range.
std::string outboundContactFor(const Aircraft& ac, const std::string& ownField, float limitNm) {
    const std::string own = upper(ownField);
    const std::string ownGroup = stationGroupFor(own);
    struct Candidate {
        const AirportPoint* field = nullptr;
        double distance = 0;
        bool inside = false;
        float edge = 1e18f;
    };
    std::vector<Candidate> candidates;
    size_t count = 0;
    const AirportPoint* fields = airportTable(count);
    for (size_t i = 0; i < count; ++i) {
        const AirportPoint& field = fields[i];
        const std::string code = upper(field.code);
        if (code.empty() || code == own || stationGroupFor(code) == ownGroup) continue;
        if (!findAirport(stationGroupFor(code))) continue;
        const double dx = field.x - ac.x;
        const double dy = field.y - ac.y;
        const double distance = std::sqrt(dx * dx + dy * dy) / 33.0714286;
        if (distance > limitNm) continue;
        int bearing = (int)std::lround(std::atan2(dx, -dy) * 180.0 / 3.14159265358979323846);
        bearing = (bearing + 360) % 360;
        const int off = std::abs(((bearing - ac.heading + 540) % 360) - 180);
        if (off > 100) continue;
        Candidate candidate{&field, distance, false, 1e18f};
        const AirspacePolygon& polygon = airspacePolygonFor(field, (int)std::lround(limitNm));
        if (polygon.size() >= 3) {
            candidate.inside = airspaceContains(polygon, ac.x, ac.y);
            if (candidate.inside) candidate.edge = airspaceEdgeDistance(polygon, ac.x, ac.y);
        }
        candidates.push_back(candidate);
    }
    const Candidate* best = nullptr;
    for (const auto& candidate : candidates) {
        if (!candidate.inside) continue;
        if (!best || candidate.edge < best->edge) best = &candidate;
    }
    if (!best) {
        for (const auto& candidate : candidates) {
            if (!best || candidate.distance < best->distance) best = &candidate;
        }
    }
    return best ? contactForField(best->field->code) : std::string();
}

// Port of src/approachAtis.js. The browser reads the published ARR/DEP runway
// sections instead of guessing from the first runway number anywhere in the
// report; that is why "DEP RWY 8 ARR RWY 26" never selects 26 as a departure.
std::string atisReportText(const AtisReport& report) {
    std::string raw = report.content;
    for (const auto& line : report.lines) {
        raw += "\n";
        raw += line;
    }
    return upper(raw);
}

std::string atisRunwaySection(const std::string& raw, bool arrival) {
    const std::regex start(arrival ? "\\bARR(?:IVAL|IVALS)?\\b" : "\\bDEP(?:ARTURE|ARTURES)?\\b");
    const std::regex other(arrival ? "\\bDEP(?:ARTURE|ARTURES)?\\b" : "\\bARR(?:IVAL|IVALS)?\\b");
    std::istringstream stream(raw);
    std::string line;
    while (std::getline(stream, line)) {
        std::smatch match;
        if (!std::regex_search(line, match, start)) continue;
        std::string rest = line.substr((size_t)match.position() + (size_t)match.length());
        std::smatch cut;
        if (std::regex_search(rest, cut, other)) rest = rest.substr(0, (size_t)cut.position());
        size_t p = rest.find_first_not_of(" \t");
        if (p == std::string::npos) return {};
        rest = rest.substr(p);
        static const std::regex prefix("^(?:RWYS?|RUNWAYS?)\\b");
        rest = std::regex_replace(rest, prefix, "");
        return rest;
    }
    return {};
}

std::vector<std::string> atisRunwaysIn(const std::string& section) {
    std::vector<std::string> result;
    std::string cleaned = section;
    for (char& c : cleaned) {
        if (c == ',' || c == '/' || c == '&' || c == '+') c = ' ';
    }
    std::istringstream stream(cleaned);
    std::string token;
    static const std::regex runwayPattern("^(?:RWY)?(0?[1-9]|[12][0-9]|3[0-6])([LCR])?$");
    while (stream >> token) {
        std::string normalized;
        for (char c : token) {
            if (std::isalnum((unsigned char)c)) normalized.push_back(c);
        }
        if (normalized.empty()) continue;
        std::smatch match;
        if (std::regex_match(normalized, match, runwayPattern)) {
            std::string runway = std::to_string(std::stoi(match[1].str()));
            if (match[2].matched) runway += match[2].str();
            if (std::find(result.begin(), result.end(), runway) == result.end()) result.push_back(runway);
            if (result.size() >= 4) break;
            continue;
        }
        if (normalized == "AND" || normalized == "RWY" || normalized == "RWYS" ||
            normalized == "RUNWAY" || normalized == "RUNWAYS") continue;
        break;
    }
    return result;
}

// 0 = no cue, 1 = instrument, 2 = visual. Mirrors atisApproachCue().
int atisApproachCue(const std::string& raw) {
    static const std::regex instrument("\\b(ILS|LOC|LOCALIZER|RNAV|RNP|INSTRUMENT|IAP)\\b");
    static const std::regex visual("\\b(VISUAL|VFR)\\b");
    if (std::regex_search(raw, instrument)) return 1;
    if (std::regex_search(raw, visual)) return 2;
    return 0;
}

void copyToClipboard(const std::wstring& value) {
    if (!OpenClipboard(nullptr)) return;
    EmptyClipboard();
    size_t bytes = (value.size() + 1) * sizeof(wchar_t);
    HGLOBAL memory = GlobalAlloc(GMEM_MOVEABLE, bytes);
    if (memory) {
        void* target = GlobalLock(memory);
        if (target) {
            memcpy(target, value.c_str(), bytes);
            GlobalUnlock(memory);
            SetClipboardData(CF_UNICODETEXT, memory);
        }
    }
    CloseClipboard();
}

// A downloaded build lives next to the app's data, not in Program Files:
// the updater writes the changed files and a ready.json marker there, and the
// app only offers Install once that marker exists. Installing is still a
// separate click; nothing here replaces files on its own.
std::wstring updateStagingDir(const std::string& version) {
    return joinPath(joinPath(dataDir(), L"updates"), utf8ToWide(version));
}

bool updateIsReady(const std::string& version) {
    return !version.empty() && fileExists(joinPath(updateStagingDir(version), L"ready.json"));
}

bool startUpdater(const std::wstring& args) {
    std::wstring updater = joinPath(appDir(), L"ATC24RadarUpdater.exe");
    return fileExists(updater) && launchProcess(updater, args, false);
}
} // namespace

void App::create(HWND window) {
    hwnd = window;
    if (!ui.init(window)) {
        MessageBoxW(window, L"Direct2D could not be initialized. Windows 10 or later is required.",
                    L"ATC24 Radar", MB_ICONERROR);
        return;
    }
    // Appearance is a user setting, not a build-time choice: read it once at
    // startup. The Suggested theme is offered once; nothing changes by itself.
    // A choice is saved only when the controller picks Use or Keep.
    std::wstring savedTheme = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"Theme");
    if (!savedTheme.empty()) {
        try { theme = std::clamp(std::stoi(savedTheme), 0, 4); } catch (...) { theme = 1; }
    }
    std::wstring savedSplit = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"Split");
    split = savedSplit == L"1";
    pageOnly = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"PageOnly") == L"1";
    if (pageOnly) split = true;
    std::wstring savedRatio = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"SplitRatio");
    if (!savedRatio.empty()) {
        try { splitRatio = std::clamp(std::stof(savedRatio), 0.22f, 0.68f); } catch (...) {}
    }
    backgroundUpdates = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"BackgroundUpdates") == L"1";
    std::wstring savedTutorial = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"TutorialProgress");
    if (!savedTutorial.empty()) {
        try { tutorialProgress = std::max(0, std::stoi(savedTutorial)); } catch (...) { tutorialProgress = 0; }
    }
    loadUiPrefs();
    loadWatchlist();
    loadExtras();
    parity.sessionStartedAt = (long long)std::time(nullptr);
    if (teamWindow) joinTeam();
    introSuppressed = !regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"Page").empty() ||
                      !regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"TutorialProgress").empty() ||
                      !regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"Station").empty() ||
                      !regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"Theme").empty();
    {
        // A first launch and a version change both get the short "what's new"
        // card once. The key is written only when the card is closed, so a crash
        // does not hide the notes forever; a close without an answer keeps it.
        const std::wstring seen = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"UxWhatsNewSeen");
        whatsNewPending = seen != APP_VERSION;
    }
    // An update must never change the controller's look on its own. Offer the
    // Suggested theme once and keep every current value until the user chooses.
    // The theme offer belongs to the release that introduced the Suggested
    // look (SUGGESTED_AUTO_VERSION), not to every later version. Bumping the
    // app must not ask a controller to choose a theme again.
    themeOfferPending = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"UxThemeOfferSeen") != SUGGESTED_AUTO_VERSION;
    // ATC24Browser is optional at runtime: if WebView2 is missing, this records
    // an error that the BROWSER page shows instead of blocking the radar.
    browser.init(window, joinPath(dataDir(), L"WebView2"));
    initNotifications();
    palette::apply(surfaceMode(1));
    registerProtocol(exePath());
    rpcClientId = desktopDiscordClientId();
    if (rpcClientId.empty()) rpcStatus = "not configured";
    startWorker();
    SetTimer(window, TIMER_TICK, 120, nullptr);
    // The feed only changes once a second; the scope still has to glide at a
    // screen refresh rate, which is what this timer is for.
    SetTimer(window, TIMER_FRAME, 16, nullptr);

    // The updater is a separate process by design. If it is already running its
    // own single-instance guard keeps this launch cheap.
    std::wstring updater = joinPath(appDir(), L"ATC24RadarUpdater.exe");
    if (fileExists(updater)) {
        STARTUPINFOW startup{};
        startup.cb = sizeof(startup);
        PROCESS_INFORMATION process{};
        std::wstring command = L"\"" + updater + L"\" --background";
        if (CreateProcessW(nullptr, command.data(), nullptr, nullptr, FALSE, 0, nullptr,
                           appDir().c_str(), &startup, &process)) {
            CloseHandle(process.hThread);
            CloseHandle(process.hProcess);
        }
    }
}

void App::shutdown() {
    // D17: one position-history entry per session, written before the worker
    // and window are torn down. The END SESSION button uses the same guard.
    recordPositionSession();
    if (parity.teamJoined) leaveTeam();
    // Persist the local-only surfaces (notepad, station, split) before the
    // window and its worker are torn down. Every interactive setting already
    // saves on change; this catches text still in the notepad when the app is
    // closed with the window button.
    saveUiPrefs();
    running = false;
    {
        std::lock_guard<std::mutex> lock(commandMutex);
        commands.clear();
    }
    stopLiveFeed();
    if (worker.joinable()) worker.join();
    if (rpc) {
        rpc->stop();
        delete rpc;
        rpc = nullptr;
    }
    browser.shutdown();
    saveCentreRoutes();
    saveSkyArt();
    savePlannerSession();
    shutdownNotifications();
    ui.shutdown();
}

void App::browseTo(const std::wstring& input) {
    if (input.empty()) browserAddress.clear();
    browser.navigate(input);
    browserAddressEditing = false;
    focusField = 0;
    if (hwnd) SetFocus(hwnd);
    invalidate();
}

void App::initNotifications() {
    if (!hwnd) return;
    if (taskbarCreatedMessage == 0) taskbarCreatedMessage = RegisterWindowMessageW(L"TaskbarCreated");
    if (trayReady) Shell_NotifyIconW(NIM_DELETE, &trayIcon);
    trayIcon = {};
    trayIcon.cbSize = sizeof(trayIcon);
    trayIcon.hWnd = hwnd;
    trayIcon.uID = 1;
    // A version-4 icon with a callback is the supported tray registration on
    // Windows 10/11; without NIF_MESSAGE some shells silently drop the balloon.
    trayIcon.uFlags = NIF_ICON | NIF_TIP | NIF_MESSAGE;
    trayIcon.uCallbackMessage = WM_APP + 42;
    HINSTANCE instance = GetModuleHandleW(nullptr);
    trayIcon.hIcon = (HICON)LoadImageW(instance, MAKEINTRESOURCEW(1), IMAGE_ICON, 0, 0,
                                       LR_DEFAULTSIZE | LR_SHARED);
    if (!trayIcon.hIcon) trayIcon.hIcon = LoadIconW(nullptr, IDI_APPLICATION);
    lstrcpynW(trayIcon.szTip, L"ATC24 Radar", ARRAYSIZE(trayIcon.szTip));
    trayReady = Shell_NotifyIconW(NIM_ADD, &trayIcon) != FALSE;
    if (trayReady) {
        NOTIFYICONDATAW version = trayIcon;
        version.uVersion = NOTIFYICON_VERSION_4;
        Shell_NotifyIconW(NIM_SETVERSION, &version);
    }
}

void App::shutdownNotifications() {
    if (trayReady) Shell_NotifyIconW(NIM_DELETE, &trayIcon);
    trayReady = false;
}

void App::ensureTrayIcon() {
    if (trayReady || !hwnd) return;
    initNotifications();
}

// True only while the ATC24 window (or one of its WebView2 child surfaces) is
// the active window. A minimised or covered window reports false, which is
// exactly when a queue move or an ATC claim needs a Windows notification.
bool App::windowInForeground() const {
    if (!hwnd || IsIconic(hwnd) || !IsWindowVisible(hwnd)) return false;
    const HWND foreground = GetForegroundWindow();
    if (!foreground) return false;
    return foreground == hwnd || GetAncestor(foreground, GA_ROOT) == hwnd ||
           GetAncestor(foreground, GA_ROOTOWNER) == hwnd;
}

void App::notifyDesktop(const std::string& title, const std::string& body, bool warning) {
    if (!hwnd) return;
    // The foreground window already shows the in-app card above the scope, so
    // the Windows notification exists for the background/minimised case only.
    if (windowInForeground()) return;
    // Flash the taskbar even when notifications are suppressed by Focus Assist;
    // the voice alert still fires independently.
    FLASHWINFO flash{};
    flash.cbSize = sizeof(flash);
    flash.hwnd = hwnd;
    flash.dwFlags = FLASHW_TRAY | FLASHW_TIMERNOFG;
    flash.uCount = 3;
    FlashWindowEx(&flash);
    ensureTrayIcon();
    if (!trayReady) return;

    NOTIFYICONDATAW data = trayIcon;
    data.uFlags = NIF_INFO;
    data.dwInfoFlags = warning ? NIIF_WARNING : NIIF_INFO;
    data.uTimeout = 10000;
    const std::wstring wideTitle = utf8ToWide(title);
    const std::wstring wideBody = utf8ToWide(body);
    lstrcpynW(data.szInfoTitle, wideTitle.c_str(), ARRAYSIZE(data.szInfoTitle));
    lstrcpynW(data.szInfo, wideBody.c_str(), ARRAYSIZE(data.szInfo));
    Shell_NotifyIconW(NIM_MODIFY, &data);
}

void App::postCommand(const std::string& command) {
    {
        std::lock_guard<std::mutex> lock(commandMutex);
        commands.push_back(command);
    }
}

void App::startWorker() {
    worker = std::thread([this] {
        Snapshot work;
        work.user = client.user;
        work.signedIn = client.signedIn;
        work.position = client.position;
        work.restoring = client.signedIn;
        work.loginState = client.signedIn ? "idle" : "signed_out";
        publish(work);

        bool restored = false;
        bool loginPending = false;
        auto nextLoginPoll = std::chrono::steady_clock::now();
        auto nextTracked = std::chrono::steady_clock::now();
        auto nextBoard = std::chrono::steady_clock::now();
        auto nextStatus = std::chrono::steady_clock::now();
        auto nextPosition = std::chrono::steady_clock::now();
        auto nextUpdate = std::chrono::steady_clock::now();
        auto loginStarted = std::chrono::steady_clock::now();
        auto lastPublish = std::chrono::steady_clock::now();

        auto persistUser = [&] {
            loginBusy = false;
            work.signedIn = client.signedIn;
            work.user = client.user;
            work.position = client.position;
            work.loginState = client.signedIn ? "idle" : "signed_out";
            work.authUrl.clear();
            work.loginError.clear();
            if (client.signedIn) startLiveFeed();
            publish(work);
        };

        auto downloadStarted = std::chrono::steady_clock::now();
        auto nextReadyPoll = std::chrono::steady_clock::now();
        auto beginDownload = [&] {
            if (work.update.version.empty()) return;
            if (startUpdater(L"--download")) {
                work.updateDownloading = true;
                work.updateDownloaded = false;
                downloadStarted = std::chrono::steady_clock::now();
            }
        };
        auto refreshUpdate = [&] {
            auto result = client.fetchUpdate();
            if (!result.ok) return;
            const bool sameDownload = work.updateDownloading && work.update.version == result.value.version;
            work.update = result.value;
            work.updateCheckedAt = (long long)time(nullptr);
            if (sameDownload) return;
            work.updateDownloading = false;
            work.updateDownloaded = false;
            if (!work.update.available) return;
            if (updateIsReady(work.update.version)) {
                work.updateDownloaded = true;
            } else if (backgroundUpdates.load()) {
                beginDownload();
            }
        };

        while (running) {
            auto now = std::chrono::steady_clock::now();

            // A live feed worker that got a 401/403 ends its generation. Sign
            // out once, from this single thread, so the UI and chat cannot be
            // left half-authenticated.
            if (liveAuthLost.exchange(false)) {
                stopLiveFeed();
                client.clearSession();
                work = Snapshot{};
                work.restoring = false;
                work.loginState = "signed_out";
                work.sessionError = "Your session expired. Sign in again.";
                publish(work);
            }

            if (!restored) {
                restored = true;
                if (client.signedIn) {
                    auto result = client.restore();
                    if (result.ok) {
                        work.signedIn = true;
                        work.user = client.user;
                        work.position = client.position;
                        work.sessionError.clear();
                        work.loginState = "idle";
                        startLiveFeed();
                    } else if (result.status == 401 || result.status == 403) {
                        work.signedIn = false;
                        work.loginState = result.status == 401 ? "signed_out" : "error";
                        work.loginError = result.error;
                        work.sessionError = result.error;
                    } else {
                        // Offline is not the same as signed out; keep the token
                        // and let the next poll recover.
                        work.signedIn = client.signedIn;
                        work.sessionError = result.error;
                    }
                }
                work.restoring = false;
                publish(work);
                nextBoard = now;
                nextStatus = now;
                nextPosition = now;
                nextUpdate = now;
            }

            std::string command;
            {
                std::lock_guard<std::mutex> lock(commandMutex);
                if (!commands.empty()) {
                    command = commands.front();
                    commands.pop_front();
                }
            }
            if (!command.empty()) {
                if (command == "signin") {
                    // Hand the browser the link before any network round trip.
                    // The approval page registers the pending challenge itself,
                    // so a slow API, a 503 or an old upload can never leave the
                    // SIGN IN button looking dead again.
                    if (!client.prepareLogin()) {
                        work.loginState = "error";
                        work.loginError = "Could not create a secure sign-in challenge.";
                        loginBusy = false;
                    } else {
                        work.loginState = "waiting";
                        work.loginError.clear();
                        work.authUrl = wideToUtf8(client.loginUrl());
                        loginPending = true;
                        loginStarted = now;
                        nextLoginPoll = now;
                        loginBusy = false;
                        auto message = std::make_unique<std::wstring>(utf8ToWide(work.authUrl));
                        if (PostMessageW(hwnd, WM_APP_AUTH_URL, 0, (LPARAM)message.get())) {
                            message.release(); // the window procedure owns and deletes it
                        }
                    }
                    publish(work);
                } else if (command == "signin:cancel") {
                    loginPending = false;
                    work.loginState = "idle";
                    work.loginError.clear();
                    publish(work);
                } else if (command.rfind("deep:", 0) == 0) {
                    std::string code = command.substr(5);
                    auto result = client.exchangeCode(code, {});
                    if (result.ok) {
                        persistUser();
                        nextStatus = now;
                        loginPending = false;
                    } else {
                        work.loginState = "error";
                        work.loginError = result.error;
                        publish(work);
                    }
                } else if (command == "logout") {
                    stopLiveFeed();
                    client.logout();
                    loginPending = false;
                    work = Snapshot{};
                    work.restoring = false;
                    work.loginState = "signed_out";
                    publish(work);
                } else if (command.rfind("board:", 0) == 0) {
                    auto rest = command.substr(6);
                    auto colon = rest.find(':');
                    if (colon != std::string::npos) {
                        std::string icao = rest.substr(0, colon);
                        std::string type = rest.substr(colon + 1);
                        auto result = client.fetchBoard(icao, type);
                        if (result.ok) {
                            work.board = result.value;
                            work.boardAirport = icao;
                            work.boardType = type;
                        } else {
                            work.error = result.error;
                        }
                        publish(work);
                    }
                } else if (command.rfind("charts:", 0) == 0) {
                    const std::string icao = command.substr(7);
                    auto result = client.fetchApproachCharts(icao);
                    if (result.ok) {
                        work.approachCharts = std::move(result.value);
                        work.approachChartAirport = icao;
                        work.approachChartError.clear();
                        work.approachChartsLoaded = true;
                    } else {
                        work.approachChartError = result.error;
                        work.approachChartsLoaded = true;
                    }
                    publish(work);
                } else if (command == "replaylist") {
                    auto result = client.fetchReplayRecent();
                    if (result.ok) {
                        work.replays = result.value;
                        work.replayError.clear();
                    } else {
                        work.replayError = result.error;
                    }
                    publish(work);
                } else if (command.rfind("replay:load:", 0) == 0) {
                    auto result = client.fetchReplay(command.substr(12));
                    if (result.ok) {
                        work.replay = result.value;
                        work.replayError.clear();
                    } else {
                        work.replayError = result.error;
                    }
                    publish(work);
                } else if (command.rfind("radartools:", 0) == 0) {
                    const std::string icao = upper(command.substr(11));
                    auto result = client.fetchRadarTools(icao);
                    if (result.ok) {
                        work.radarTools = result.value;
                        work.radarToolsAirport = icao;
                        work.radarToolsAt = (long long)time(nullptr);
                        work.radarToolsError.clear();
                    } else {
                        work.radarToolsAirport = icao;
                        work.radarTools = RadarTools{};
                        work.radarToolsError = result.error;
                    }
                    publish(work);
                } else if (command.rfind("goaround:", 0) == 0) {
                    // Fire-and-forget. The stage detector has already spoken and
                    // drawn its card; a statistics write must not feed back into
                    // approach state or block the UI if the host is offline.
                    std::vector<std::string> parts = atc::split(command.substr(9), '|');
                    if (parts.size() >= 4) {
                        client.recordGoAround(parts[0], parts[1], parts[2], parts[3]);
                    }
                } else if (command == "status") {
                    auto result = client.fetchStatus();
                    if (result.ok) {
                        work.status = result.value;
                        work.statusAt = (long long)time(nullptr);
                    } else if (result.status == 503) {
                        work.status.ok = true;
                        work.status.maintenance = true;
                        work.status.key = "maintenance";
                        work.status.label = "Maintenance in progress";
                    }
                    publish(work);
                } else if (command.rfind("chat:poll", 0) == 0) {
                    const std::string scope = command.size() > 10 ? command.substr(10) : "global";
                    auto& messages = scope == "local" ? work.chatLocalMessages : work.chatGlobal;
                    auto& cursor = scope == "local" ? work.chatAfterLocal : work.chatAfterGlobal;
                    auto result = client.fetchChat(scope, cursor);
                    if (result.ok) {
                        work.chatOnline = true;
                        work.chatConnectionError.clear();
                        for (auto& message : result.value.messages) {
                            if (message.id <= cursor) continue;
                            cursor = std::max(cursor, message.id);
                            messages.push_back(std::move(message));
                        }
                        // The browser trims a channel to its last 200 messages.
                        if (messages.size() > 260) {
                            messages.erase(messages.begin(), messages.begin() + (long)(messages.size() - 200));
                        }
                        if (scope == "local") work.chatLoadedLocal = true;
                        else work.chatLoadedGlobal = true;
                        work.chatCanSend = result.value.canSend;
                        work.chatGroups = std::move(result.value.groups);
                        work.chatPositions = std::move(result.value.positions);
                        if (result.value.serverTime > 0) work.chatServerTime = result.value.serverTime;
                    } else {
                        work.chatOnline = false;
                        if (result.status == 401) {
                            work.chatConnectionError = "Chat session expired - sign in again.";
                        } else if (result.status == 403) {
                            work.chatConnectionError = result.error.empty()
                                ? "Verify your Discord account to use chat."
                                : result.error;
                        } else if (result.status == 0) {
                            work.chatConnectionError = "Chat is offline - retrying.";
                        } else {
                            work.chatConnectionError = "Chat is unavailable (HTTP " +
                                std::to_string(result.status) + ") - retrying.";
                        }
                    }
                    publish(work);
                } else if (command.rfind("track:", 0) == 0) {
                    auto result = client.trackAircraft(command.substr(6));
                    if (result.ok) {
                        work.tracked = result.value;
                        work.trackedAt = (long long)time(nullptr);
                    }
                    publish(work);
                } else if (command == "chat:reset") {
                    work.chatGlobal.clear();
                    work.chatLocalMessages.clear();
                    work.chatAfterGlobal = 0;
                    work.chatAfterLocal = 0;
                    work.chatLoadedGlobal = false;
                    work.chatLoadedLocal = false;
                    work.chatGroups.clear();
                    work.chatPositions.clear();
                    work.chatServerTime = 0;
                    work.chatError.clear();
                    work.chatConnectionError.clear();
                    work.chatOnline = false;
                    publish(work);
                } else if (command.rfind("chat:send:", 0) == 0) {
                    std::string rest = command.substr(10);
                    const bool local = rest.rfind("local:", 0) == 0;
                    const size_t prefix = local ? 6 : 7;
                    const std::string text = rest.size() > prefix ? rest.substr(prefix) : std::string();
                    auto result = client.sendChat(local ? "local" : "global", text);
                    if (result.ok) {
                        auto& messages = local ? work.chatLocalMessages : work.chatGlobal;
                        auto& cursor = local ? work.chatAfterLocal : work.chatAfterGlobal;
                        work.chatOnline = true;
                        work.chatConnectionError.clear();
                        if (result.value.id > cursor) {
                            cursor = result.value.id;
                            messages.push_back(result.value);
                        }
                        ++work.chatSentCount;
                        work.chatError.clear();
                    } else {
                        work.chatError = result.error;
                        ++work.chatErrorCount;
                    }
                    publish(work);
                } else if (command == "atis:refresh") {
                    auto result = client.fetchAtis();
                    if (result.ok) {
                        work.atis = std::move(result.value);
                        work.atisAt = (long long)time(nullptr);
                        work.atisStatus = 200;
                    } else {
                        work.atisStatus = result.status;
                    }
                    publish(work);
                } else if (command.rfind("flightops:", 0) == 0) {
                    // key|fl|squawk|dep|arr|rwy|sid|stand|rmk|cleared|type.
                    // The panel sanitises every value before it queues this, so
                    // the separator is unambiguous.
                    auto parts = atc::split(command.substr(10), '|');
                    if (parts.size() >= 11) {
                        const std::string by = client.user.robloxName.empty()
                            ? client.user.displayName() : client.user.robloxName;
                        FlightOpsRecord fields;
                        fields.fl = parts[1];
                        fields.squawk = parts[2];
                        fields.dep = parts[3];
                        fields.arr = parts[4];
                        fields.rwy = parts[5];
                        fields.sid = parts[6];
                        fields.stand = parts[7];
                        fields.rmk = parts[8];
                        fields.cleared = parts[9];
                        fields.type = parts[10];
                        auto result = client.updateFlightBoard(parts[0], by, fields);
                        if (result.ok) {
                            work.flightBoard[parts[0]] = result.value;
                            work.flightBoardShared = true;
                            work.flightBoardError.clear();
                            work.flightBoardAt = (long long)time(nullptr);
                        } else {
                            if (result.hasValue) {
                                // A 403 amendment gate can still have saved the
                                // context fields and the ungated squawk. Show
                                // what the server accepted, alongside the reason.
                                work.flightBoard[parts[0]] = result.value;
                                work.flightBoardShared = true;
                                work.flightBoardAt = (long long)time(nullptr);
                            } else {
                                work.flightBoardShared = false;
                            }
                            work.flightBoardError = result.error.empty()
                                ? "The shared flight board did not accept the change."
                                : result.error;
                        }
                        publish(work);
                    }
                } else if (command.rfind("emergency:", 0) == 0) {
                    // callsign:1 publishes 7700, callsign:0 clears the mark.
                    // The dialog is on the UI thread (savePanelOps); this is
                    // only the network half, on the same worker as board saves.
                    auto parts = atc::split(command.substr(10), ':');
                    if (!parts.empty()) {
                        const bool active = parts.size() > 1 && parts[1] == "1";
                        auto result = client.setEmergency(parts[0], active);
                        if (result.ok) {
                            work.flightBoardError.clear();
                            applyLiveEmergencies(client.emergencies);
                            auto hasMark = [&](const Aircraft& ac) {
                                for (const auto& mark : client.emergencies) {
                                    const std::string marked = upper(mark.callsign);
                                    if ((!ac.callsign.empty() && upper(ac.callsign) == marked) ||
                                        (!ac.filedCallsign.empty() && upper(ac.filedCallsign) == marked) ||
                                        (!ac.key.empty() && upper(ac.key) == marked)) return true;
                                }
                                return false;
                            };
                            for (auto& ac : work.aircraft) {
                                if (upper(ac.callsign) != upper(parts[0]) &&
                                    upper(ac.filedCallsign) != upper(parts[0]) &&
                                    upper(ac.key) != upper(parts[0])) continue;
                                // Clearing a published mark must not erase a 7700
                                // that /data.php itself still reports.
                                ac.emergency = ac.emergencyFeed || hasMark(ac);
                            }
                        } else {
                            work.flightBoardShared = false;
                            work.flightBoardError = result.error.empty()
                                ? "The 7700 mark was not published." : result.error;
                        }
                        publish(work);
                    }
                } else if (command == "update:check") {
                    refreshUpdate();
                    publish(work);
                } else if (command == "update:download") {
                    beginDownload();
                    publish(work);
                }
            }

            if (loginPending && now >= nextLoginPoll) {
                nextLoginPoll = now + std::chrono::seconds(2);
                auto poll = client.pollLogin({}, {});
                if (poll.ok && poll.value == "signed_in") {
                    persistUser();
                    loginPending = false;
                    nextStatus = now;
                } else if (!poll.ok && poll.status != 0 && poll.status != 429) {
                    if (poll.unauthorized()) {
                        work.loginState = "error";
                        work.loginError = poll.error;
                        loginPending = false;
                        publish(work);
                    }
                }
                if (now - loginStarted > std::chrono::minutes(10)) {
                    loginPending = false;
                    loginBusy = false;
                    work.loginState = "error";
                    work.loginError = "The sign-in request expired. Try again.";
                    publish(work);
                }
            }

            if (client.signedIn) {
                // Aircraft, ATIS and controllers live in the dedicated feed
                // workers above. This thread keeps chat, board, status, tracked
                // and updates responsive without ever queueing in front of a
                // 1 s aircraft frame.
                if (now >= nextTracked) {
                    nextTracked = now + std::chrono::seconds(10);
                    auto result = client.fetchTracked();
                    if (result.ok) {
                        work.tracked = result.value;
                        work.trackedAt = (long long)time(nullptr);
                    } else if (result.status == 503) {
                        work.tracked = TrackedSnapshot{};
                        work.trackedAt = 0;
                    }
                }
                if (now >= nextBoard) {
                    nextBoard = now + std::chrono::seconds(8);
                    auto result = client.fetchFlightBoard();
                    if (result.ok) {
                        work.flightBoard = std::move(result.value);
                        work.flightBoardShared = true;
                        work.flightBoardError.clear();
                        work.flightBoardAt = (long long)time(nullptr);
                    } else {
                        work.flightBoardShared = false;
                        work.flightBoardError = result.error;
                        if (result.status == 503) {
                            work.flightBoard.clear();
                            work.flightBoardAt = 0;
                        }
                    }
                }
                if (now >= nextStatus) {
                    nextStatus = now + std::chrono::seconds(20);
                    auto result = client.fetchStatus();
                    if (result.ok) {
                        work.status = result.value;
                        work.statusAt = (long long)time(nullptr);
                    } else if (result.status == 503) {
                        work.status.ok = true;
                        work.status.maintenance = true;
                        work.status.key = "maintenance";
                        work.status.label = "Maintenance in progress";
                    }
                }
                if (now >= nextPosition) {
                    // A queue join or an ATC claim has to appear on Discord and
                    // in the scope within a couple of seconds, not on the next
                    // half-minute tick.
                    nextPosition = now + std::chrono::seconds(3);
                    client.fetchPosition();
                    work.position = client.position;
                    if (!client.signedIn) {
                        stopLiveFeed();
                        work.signedIn = false;
                        work.loginState = "signed_out";
                        work.sessionError = "Your session expired. Sign in again.";
                    } else {
                        applyLiveEmergencies(client.emergencies);
                    }
                }
            }

            // The manifest is checked every 30 s even when the session has
            // expired: the update feed is public and Settings stays useful.
            if (now >= nextUpdate) {
                nextUpdate = now + std::chrono::seconds(30);
                refreshUpdate();
            }
            if (now >= nextReadyPoll) {
                nextReadyPoll = now + std::chrono::seconds(2);
                if (work.updateDownloading) {
                    if (updateIsReady(work.update.version)) {
                        work.updateDownloading = false;
                        work.updateDownloaded = true;
                        publish(work);
                    } else if (now - downloadStarted > std::chrono::minutes(5)) {
                        // A stuck download must not keep the card spinning
                        // forever; the next minute retries.
                        work.updateDownloading = false;
                        publish(work);
                    }
                }
            }

            if (now - lastPublish > std::chrono::milliseconds(300)) {
                lastPublish = now;
                publish(work);
            }
            std::this_thread::sleep_for(std::chrono::milliseconds(100));
        }
    });
}

void App::applyLiveAircraft(std::vector<Aircraft> aircraft, bool appendTrail) {
    std::lock_guard<std::mutex> lock(liveFeed.mutex);
    const long long now = (long long)time(nullptr);
    std::unordered_map<std::string, std::vector<std::array<double, 4>>> nextTrails;
    for (auto& ac : aircraft) {
        const std::string key = ac.key.empty() ? ac.callsign : ac.key;
        auto old = liveFeed.trails.find(key);
        if (appendTrail) {
            std::vector<std::array<double, 4>> trail =
                old != liveFeed.trails.end() ? old->second : ac.trail;
            const std::array<double, 4> point{ac.x, ac.y, (double)ac.altitude, ac.ground ? 1.0 : 0.0};
            if (trail.empty() || std::abs(trail.back()[0] - point[0]) > 1e-6 ||
                std::abs(trail.back()[1] - point[1]) > 1e-6) {
                trail.push_back(point);
            }
            if (trail.size() > 3000) {
                trail.erase(trail.begin(), trail.begin() + (long)(trail.size() - 3000));
            }
            ac.trail = trail;
        } else if (ac.trail.empty() && old != liveFeed.trails.end()) {
            ac.trail = old->second;
        }
        if (!ac.trail.empty()) nextTrails[key] = ac.trail;
        for (const auto& mark : liveFeed.emergencyMarks) {
            const std::string marked = upper(mark.callsign);
            if ((!ac.callsign.empty() && upper(ac.callsign) == marked) ||
                (!ac.filedCallsign.empty() && upper(ac.filedCallsign) == marked) ||
                (!ac.key.empty() && upper(ac.key) == marked)) {
                ac.emergency = true;
                break;
            }
        }
    }
    liveFeed.trails.swap(nextTrails);
    liveFeed.aircraft = std::move(aircraft);
    liveFeed.dataAt = now;
    liveFeed.dataStatus = 200;
}

void App::applyLiveTrails(
    const std::unordered_map<std::string, std::vector<std::array<double, 4>>>& trails) {
    std::lock_guard<std::mutex> lock(liveFeed.mutex);
    for (const auto& entry : trails) {
        if (entry.first.empty() || entry.second.size() < 2) continue;
        // The server answer is authoritative for the flight boundary: its
        // 900 s session split must replace a longer local vector, otherwise a
        // reused callsign could be joined across two flights. The live poll
        // appends the newest point again on its next frame.
        liveFeed.trails[entry.first] = entry.second;
    }
    for (auto& ac : liveFeed.aircraft) {
        const std::string key = ac.key.empty() ? ac.callsign : ac.key;
        auto stored = liveFeed.trails.find(key);
        if (stored != liveFeed.trails.end()) {
            ac.trail = stored->second;
        }
    }
}

void App::applyLiveAtis(std::vector<AtisReport> atis) {
    std::lock_guard<std::mutex> lock(liveFeed.mutex);
    liveFeed.atis = std::move(atis);
    liveFeed.atisAt = (long long)time(nullptr);
    liveFeed.atisStatus = 200;
}

void App::applyLiveControllers(std::vector<Controller> controllers) {
    std::lock_guard<std::mutex> lock(liveFeed.mutex);
    liveFeed.controllers = std::move(controllers);
    liveFeed.controllersAt = (long long)time(nullptr);
}

void App::applyLiveEmergencies(const std::vector<EmergencyMark>& marks) {
    std::lock_guard<std::mutex> lock(liveFeed.mutex);
    liveFeed.emergencyMarks = marks;
    for (auto& ac : liveFeed.aircraft) {
        ac.emergency = ac.emergencyFeed;
        for (const auto& mark : liveFeed.emergencyMarks) {
            const std::string marked = upper(mark.callsign);
            if ((!ac.callsign.empty() && upper(ac.callsign) == marked) ||
                (!ac.filedCallsign.empty() && upper(ac.filedCallsign) == marked) ||
                (!ac.key.empty() && upper(ac.key) == marked)) {
                ac.emergency = true;
                break;
            }
        }
    }
}

void App::startLiveFeed() {
    // A sign-in change starts a new generation. Joining the old threads here
    // is safe: this method runs on the main worker, never on a feed thread.
    stopLiveFeed();
    std::lock_guard<std::mutex> life(liveThreadMutex);
    if (!running || liveRunning.exchange(true)) return;
    liveAuthLost = false;

    const std::string token = client.token;
    const std::string cookieName = client.cookieName;
    const std::wstring origin = client.origin;
    const std::string cookie = token.empty() ? std::string() : cookieName + "=" + token;
    {
        std::lock_guard<std::mutex> lock(liveFeed.mutex);
        liveFeed.sseConnected = false;
        liveFeed.sseReconnects = 0;
    }

    auto makeClient = [origin, token, cookieName]() {
        Client net;
        net.origin = origin;
        net.token = token;
        net.cookieName = cookieName;
        net.signedIn = true;
        return net;
    };

    // 1 Hz aircraft poll. It always reads the public API first; the SSE thread
    // adds the same frames a moment sooner when the host allows a stream.
    feedAircraftThread = std::thread([this, makeClient] {
        Client net = makeClient();
        auto next = std::chrono::steady_clock::now();
        while (liveRunning && running) {
            auto result = net.fetchAircraft();
            if (result.ok) {
                applyLiveAircraft(std::move(result.value), true);
            } else {
                {
                    std::lock_guard<std::mutex> lock(liveFeed.mutex);
                    liveFeed.dataStatus = result.status;
                }
                // Only 401 means the session is gone. A 403 can be a
                // consent/ban/WAF answer; clearing the token for it would
                // force a needless sign-in and lose the desktop pairing.
                if (result.status == 401) {
                    liveAuthLost = true;
                    liveRunning = false;
                    break;
                }
            }
            auto now = std::chrono::steady_clock::now();
            next += std::chrono::seconds(1);
            if (next < now - std::chrono::seconds(2)) next = now + std::chrono::seconds(1);
            std::this_thread::sleep_until(next);
        }
    });

    // Visible/selected history gets its own worker. It requests only the
    // scope's own callsigns, at most once every five seconds, so a 24 h query
    // can never sit in front of the 1 Hz aircraft poll.
    feedTrailThread = std::thread([this, makeClient] {
        Client net = makeClient();
        long long lastVersion = -1;
        long long lastAttempt = 0;
        long long lastSuccess = 0;
        while (liveRunning && running) {
            std::unordered_set<std::string> wanted;
            std::string selected;
            long long version = 0;
            {
                std::lock_guard<std::mutex> lock(trailWantedMutex);
                wanted = trailWanted;
                selected = trailWantedSelected;
                version = trailWantedVersion;
            }
            const long long now = (long long)time(nullptr);
            const bool changed = version != lastVersion;
            const bool refresh = lastSuccess > 0 && now - lastSuccess >= 60;
            if (!wanted.empty() && (changed || refresh) && now - lastAttempt >= 5) {
                std::vector<std::string> list;
                list.reserve(wanted.size() + 1);
                if (!selected.empty() && wanted.count(selected)) list.push_back(selected);
                for (const auto& callsign : wanted) {
                    if (!selected.empty() && callsign == selected) continue;
                    list.push_back(callsign);
                }
                if (list.size() > 24) list.resize(24);
                auto result = net.fetchTrails(list, selected);
                lastAttempt = now;
                if (result.ok) {
                    bool any = false;
                    for (const auto& entry : result.value.trails) {
                        if (entry.second.size() >= 2) {
                            any = true;
                            break;
                        }
                    }
                    if (any) {
                        applyLiveTrails(result.value.trails);
                        lastVersion = version;
                        lastSuccess = now;
                    } else {
                        // A new flight may have no archive rows for a second or
                        // two. Do not treat the empty answer as a 60 s success;
                        // retry on the normal five second cadence.
                        lastVersion = -1;
                    }
                } else {
                    // A transient 429/5xx must not wait for the one-minute
                    // refresh; retry on the same bounded cadence.
                    lastVersion = -1;
                }
            }
            std::this_thread::sleep_for(std::chrono::milliseconds(500));
        }
    });

    // Controllers and ATIS get their own worker: every second while the
    // stream is down, and otherwise straight from the stream. A slow roster
    // or ATIS call can never delay a single aircraft frame.
    feedMetaThread = std::thread([this, makeClient] {
        Client controllersNet = makeClient();
        Client atisNet = makeClient();
        auto nextControllers = std::chrono::steady_clock::now();
        auto nextAtis = std::chrono::steady_clock::now();
        while (liveRunning && running) {
            auto now = std::chrono::steady_clock::now();
            bool streamUp = false;
            {
                std::lock_guard<std::mutex> lock(liveFeed.mutex);
                const long long nowSeconds = (long long)time(nullptr);
                streamUp = liveFeed.sseConnected && liveFeed.sseAt > 0 &&
                           nowSeconds - liveFeed.sseAt <= 10;
            }
            // While the stream is up it already pushes controllers and ATIS
            // the moment their shared cache changes; polling them too would
            // spend three API requests a second per controller for the same
            // bytes. When the stream drops, this worker becomes the 1 s
            // polling fallback until it reconnects.
            if (!streamUp && now >= nextControllers) {
                nextControllers = now + std::chrono::seconds(1);
                auto result = controllersNet.fetchControllers();
                if (result.ok) applyLiveControllers(std::move(result.value));
            }
            if (!streamUp && now >= nextAtis) {
                nextAtis = now + std::chrono::seconds(1);
                auto result = atisNet.fetchAtis();
                if (result.ok) applyLiveAtis(std::move(result.value));
            }
            std::this_thread::sleep_for(std::chrono::milliseconds(100));
        }
    });

    // One multiplexed SSE connection carries aircraft, controllers, ATIS and
    // flight plans. It reconnects with a short backoff on any close. A 401/403
    // only slows the retry: the 1 Hz poll decides whether the session is gone.
    feedStreamThread = std::thread([this, origin, cookie, token] {
        using namespace std::chrono;
        int backoff = 500;
        while (liveRunning && running) {
            SseStream stream;
            std::wstring error;
            if (!stream.open(origin + L"/api/sse/acft-data", cookie, token, 8000, error)) {
                const int status = stream.status;
                {
                    std::lock_guard<std::mutex> lock(liveFeed.mutex);
                    liveFeed.sseConnected = false;
                }
                // A missing desktop API path (old host) also answers 401 here.
                // Polling decides whether the session is really gone, so the
                // stream backs off instead of signing the app out by itself.
                const int wait = (status == 401 || status == 403) ? 30000 : backoff;
                std::this_thread::sleep_for(milliseconds(wait));
                backoff = std::min(8000, backoff * 2);
                continue;
            }
            {
                std::lock_guard<std::mutex> lock(liveFeed.mutex);
                liveFeed.sseConnected = true;
                liveFeed.sseAt = (long long)time(nullptr);
                liveFeed.sseReconnects++;
            }
            backoff = 750;
            bool upstreamOk = true;
            while (liveRunning && running) {
                std::string eventName, data;
                const int got = stream.read(eventName, data, error);
                if (got < 0) break;
                if (got == 0) continue;
                {
                    std::lock_guard<std::mutex> lock(liveFeed.mutex);
                    liveFeed.sseAt = (long long)time(nullptr);
                }
                J json = J::parse(data);
                if (eventName == "status") {
                    upstreamOk = json["upstream"].flag(true);
                } else if (eventName == "aircraft") {
                    // An empty map with upstream down is not "no traffic"; keep
                    // the last good scope until the status event says OK again.
                    if (upstreamOk || json.size() > 0) {
                        applyLiveAircraft(Client::parseAircraft(json), false);
                    }
                } else if (eventName == "controllers") {
                    applyLiveControllers(Client::parseControllers(json));
                } else if (eventName == "atis") {
                    applyLiveAtis(Client::parseAtis(json));
                }
            }
            {
                std::lock_guard<std::mutex> lock(liveFeed.mutex);
                liveFeed.sseConnected = false;
            }
            if (liveRunning && running) {
                std::this_thread::sleep_for(milliseconds(backoff));
                backoff = std::min(8000, backoff * 2);
            }
        }
    });
}

void App::stopLiveFeed() {
    std::lock_guard<std::mutex> life(liveThreadMutex);
    liveRunning = false;
    if (feedAircraftThread.joinable()) feedAircraftThread.join();
    if (feedTrailThread.joinable()) feedTrailThread.join();
    if (feedMetaThread.joinable()) feedMetaThread.join();
    if (feedStreamThread.joinable()) feedStreamThread.join();
    {
        std::lock_guard<std::mutex> wanted(trailWantedMutex);
        trailWanted.clear();
        trailWantedSelected.clear();
        ++trailWantedVersion;
    }
    // A signed-out window must not keep drawing the previous account's last
    // frame. Clear every dataset, not just the stream flag.
    std::lock_guard<std::mutex> lock(liveFeed.mutex);
    liveFeed.aircraft.clear();
    liveFeed.atis.clear();
    liveFeed.controllers.clear();
    liveFeed.trails.clear();
    liveFeed.emergencyMarks.clear();
    liveFeed.dataAt = 0;
    liveFeed.atisAt = 0;
    liveFeed.controllersAt = 0;
    liveFeed.dataStatus = 0;
    liveFeed.atisStatus = 0;
    liveFeed.sseConnected = false;
    liveFeed.sseAt = 0;
}

void App::signIn() {
    loginBusy = true;
    postCommand("signin");
}

void App::signOut() {
    loginBusy = false;
    signingOut = true;
    chatOpen = false;
    chatSending = false;
    chatUnreadGlobal = chatUnreadLocal = 0;
    chatPrimedGlobal = chatPrimedLocal = false;
    chatSeenGlobal = chatSeenLocal = 0;
    stopRpc();
    postCommand("logout");
}

int App::surfaceMode(int surface) const {
    if (surface < 0 || surface >= 5) return theme;
    const int mode = themeSurfaces[surface];
    return (mode >= 0 && mode <= 4) ? mode : theme;
}

void App::setTheme(int mode) {
    theme = std::clamp(mode, 0, 4);
    // The website's primary Radar Mode is a complete look: it writes every
    // surface. Advanced overrides are opt-in and survive until the next
    // primary change, exactly like src/radarTheme.js.
    for (int& surface : themeSurfaces) surface = theme;
    palette::apply(surfaceMode(1));
    saveUiPrefs();
    static const char* names[] = {"Full dark", "Transparent", "Cyan black", "Gold", "Gold transparent"};
    toastMessage(std::string("Radar theme: ") + names[theme]);
    invalidate();
}

void App::setSurfaceTheme(int surface, int mode) {
    if (surface < 0 || surface >= 5) return;
    themeSurfaces[surface] = std::clamp(mode, 0, 4);
    palette::apply(surfaceMode(1));
    saveUiPrefs();
    static const char* names[] = {"Full dark", "Transparent", "Cyan black", "Gold", "Gold transparent"};
    static const char* surfaces[] = {"Map / scope", "Aircraft panel", "Chat", "ARR / DEP boards", "Notifications"};
    toastMessage(std::string(surfaces[surface]) + " theme: " + names[themeSurfaces[surface]]);
    invalidate();
}

void App::toggleBackgroundUpdates() {
    bool next = !backgroundUpdates.load();
    backgroundUpdates = next;
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"BackgroundUpdates", next ? L"1" : L"0");
    toastMessage(next ? "Background downloads on. Installing still needs your click."
                      : "Background downloads off. Updates wait for your click.");
    publish(*snapshot());
    invalidate();
}

void App::applySuggestedSettings() {
    labelSize = 12; groundLabelSize = 12; groundLabelsNm = 5;
    autoLabelLayout = true;
    userLabelOffsets.clear();
    autoLabelPlacements.clear();
    labelDrag = LabelDragState{};
    fplCallsignOnRadar = true; showFixes = true; fixLabels = true; fixTypes = false; fixColorMode = 0;
    fixFontTenths = 104; fixSizePercent = 90; airspaceBounds = true; speedVectors = true;
    vectorMinutes = 1; windArrow = true; trailMode = 2; trailSelectedOnly = true; predictedTrack = false;
    approachLines = true; ilsCones = true; followAtis = true;
    approachRunwayManual = false; atisApproachAllowed = true;
    approachRunways.clear(); approachRunwaysAuto.clear(); approachRunwaysManual.clear();
    // The website's Suggested values (src/main.js applySuggestedSettings):
    // Voice Alerts off, robotic master on, My Position CTR, ATIS/claim
    // 70%, queue 76%, the rest 20% (emergency 50%), traffic voice off.
    centreMode = true; centreDebug = false; scopePosition = "CTR";
    voiceAlerts = false; voiceAtis = true; scopeToasts = true; atisChime = true;
    airspaceChime = true; routePreview = true; routeSelectedOnly = true;
    airspaceCapNm = 40; alertScope = 0;
    notifyAtis = notifyClaim = notifyQueue = notifyOnline = true;
    // 9.1.0: the preset a new controller flies with. Traffic Advisory is on
    // and every channel starts at 20%, like the web Suggested preset.
    notifyAirspace = true; notifyTraffic = true; notifyFpl = true;
    notifySurface = true; notifyEmergency = true;
    volumeAtis = volumeClaim = volumeQueue = 20;
    volumeOnline = volumeAirspace = volumeTraffic = volumeFpl = volumeSurface = 20;
    volumeEmergency = 20; masterVolume = 20;
    minimalToolbar = true;
    sentenceHelperEnabled = false;
    theme = 1;
    for (int& surface : themeSurfaces) surface = 1;
    settingsAdvanced = false;
    settingsMenu.clear();
    palette::apply(surfaceMode(1));
}

void App::saveUiPrefs() {
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"Theme", std::to_wstring(theme));
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"SurfaceMap", std::to_wstring(themeSurfaces[0]));
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"SurfacePanel", std::to_wstring(themeSurfaces[1]));
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"SurfaceChat", std::to_wstring(themeSurfaces[2]));
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"SurfaceBoards", std::to_wstring(themeSurfaces[3]));
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"SurfaceToasts", std::to_wstring(themeSurfaces[4]));
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"ScopePosition", utf8ToWide(scopePosition).c_str());
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"Station", utf8ToWide(airport).c_str());
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"Notepad", utf8ToWide(notepadText).c_str());
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"Split", split ? L"1" : L"0");
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"PageOnly", pageOnly ? L"1" : L"0");
    wchar_t ratio[16];
    swprintf(ratio, 16, L"%.3f", splitRatio);
    regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"SplitRatio", ratio);
    auto number = [&](const wchar_t* name, int value) {
        regSetString(HKEY_CURRENT_USER, PREFS_KEY, name, std::to_wstring(value));
    };
    auto toggle = [&](const wchar_t* name, bool value) {
        regSetString(HKEY_CURRENT_USER, PREFS_KEY, name, value ? L"1" : L"0");
    };
    number(L"Page", page);
    number(L"ScrollAtis", (int)std::lround(scrollAtis));
    number(L"ScrollBoard", (int)std::lround(scrollBoard));
    number(L"ScrollBoardX", (int)std::lround(scrollBoardX));
    number(L"ScrollStatus", (int)std::lround(scrollStatus));
    number(L"ScrollReplay", (int)std::lround(scrollReplay));
    number(L"ScrollUpdates", (int)std::lround(scrollUpdates));
    number(L"ScrollGuide", (int)std::lround(scrollGuide));
    number(L"ScrollPlanner", (int)std::lround(scrollPlanner));
    number(L"ScrollRadarTools", (int)std::lround(scrollRadarTools));
    number(L"TutorialLesson", tutorialLesson);
    number(L"TutorialStep", tutorialStep);
    toggle(L"IntroDismissed", introDismissed);
    toggle(L"ResumeDismissed", resumeDismissed);
    toggle(L"ColorSafeTraffic", colorSafeTraffic);
    toggle(L"CompactRows", compactRows);
    toggle(L"SoundMuted", soundMuted);
    number(L"CentreRadius", centreRadius);
    toggle(L"CentreAutoRoute", centreAutoRoute);
    number(L"LabelSize", labelSize);
    number(L"GroundLabelSize", groundLabelSize);
    number(L"GroundLabelsNm", groundLabelsNm);
    toggle(L"AutoLabelLayout", autoLabelLayout);
    number(L"FixColorMode", fixColorMode);
    number(L"FixFontSizeTenths", fixFontTenths);
    number(L"FixSizePercent", fixSizePercent);
    number(L"VectorMinutes", vectorMinutes);
    number(L"TrailMode", trailMode);
    number(L"AirspaceCapNm", airspaceCapNm);
    number(L"AlertScope", alertScope);
    number(L"RpcPrivacy", rpcPrivacy);
    number(L"MasterVolume", masterVolume);
    number(L"VolAtis", volumeAtis);
    number(L"VolClaim", volumeClaim);
    number(L"VolQueue", volumeQueue);
    number(L"VolOnline", volumeOnline);
    number(L"VolAirspace", volumeAirspace);
    number(L"VolTraffic", volumeTraffic);
    number(L"VolFpl", volumeFpl);
    number(L"VolSurface", volumeSurface);
    number(L"VolEmergency", volumeEmergency);
    toggle(L"NotifyAtis", notifyAtis);
    toggle(L"NotifyClaim", notifyClaim);
    toggle(L"NotifyQueue", notifyQueue);
    toggle(L"NotifyOnline", notifyOnline);
    toggle(L"NotifyAirspace", notifyAirspace);
    toggle(L"NotifyTraffic", notifyTraffic);
    toggle(L"NotifyFpl", notifyFpl);
    toggle(L"NotifySurface", notifySurface);
    toggle(L"NotifyEmergency", notifyEmergency);
    toggle(L"AllAirports", showAllAirports);
    toggle(L"GroundAircraft", showGroundAircraft);
    toggle(L"UtcClock", utcClock);
    toggle(L"FplCallsignOnRadar", fplCallsignOnRadar);
    toggle(L"CentreMode", centreMode);
    toggle(L"CentreDebug", centreDebug);
    toggle(L"SentenceHelper", sentenceHelperEnabled);
    toggle(L"ShowFixes", showFixes);
    toggle(L"FixLabels", fixLabels);
    toggle(L"FixTypes", fixTypes);
    toggle(L"AirspaceBounds", airspaceBounds);
    toggle(L"MinimalToolbar", minimalToolbar);
    toggle(L"SpeedVectors", speedVectors);
    toggle(L"WindArrow", windArrow);
    toggle(L"TrailSelected", trailSelectedOnly);
    toggle(L"GhostTracks", ghostTracks);
    toggle(L"PredictedTrack", predictedTrack);
    toggle(L"ApproachLines", approachLines);
    toggle(L"IlsCones", ilsCones);
    toggle(L"FollowAtis", followAtis);
    toggle(L"VoiceAlerts", voiceAlerts);
    toggle(L"VoiceAtis", voiceAtis);
    toggle(L"ScopeToasts", scopeToasts);
    toggle(L"AtisChime", atisChime);
    toggle(L"AirspaceChime", airspaceChime);
    toggle(L"RoutePreview", routePreview);
    toggle(L"RouteSelectedOnly", routeSelectedOnly);
    toggle(L"ChatOpen", chatOpen);
    toggle(L"ChatMuted", chatMuted);
}

void App::loadUiPrefs() {
    auto number = [&](const wchar_t* name, int& target, int fallback, int low, int high) {
        std::wstring raw = regGetString(HKEY_CURRENT_USER, PREFS_KEY, name);
        if (raw.empty()) { target = fallback; return; }
        try { target = std::clamp(std::stoi(raw), low, high); } catch (...) { target = fallback; }
    };
    auto toggle = [&](const wchar_t* name, bool& target, bool fallback) {
        std::wstring raw = regGetString(HKEY_CURRENT_USER, PREFS_KEY, name);
        target = raw.empty() ? fallback : raw == L"1";
    };
    auto fnumber = [&](const wchar_t* name, float& target) {
        std::wstring raw = regGetString(HKEY_CURRENT_USER, PREFS_KEY, name);
        if (raw.empty()) return;
        try { target = std::max(0.0f, std::stof(raw)); } catch (...) {}
    };
    number(L"Page", resumePage, 0, 0, 23);
    number(L"TutorialLesson", tutorialLesson, 0, 0, 5);
    number(L"TutorialStep", tutorialStep, 0, 0, 2);
    toggle(L"IntroDismissed", introDismissed, false);
    toggle(L"ResumeDismissed", resumeDismissed, false);
    toggle(L"ColorSafeTraffic", colorSafeTraffic, false);
    toggle(L"CompactRows", compactRows, false);
    toggle(L"SoundMuted", soundMuted, false);
    fnumber(L"ScrollAtis", scrollAtis);
    fnumber(L"ScrollBoard", scrollBoard);
    fnumber(L"ScrollBoardX", scrollBoardX);
    fnumber(L"ScrollStatus", scrollStatus);
    fnumber(L"ScrollReplay", scrollReplay);
    fnumber(L"ScrollUpdates", scrollUpdates);
    fnumber(L"ScrollGuide", scrollGuide);
    fnumber(L"ScrollPlanner", scrollPlanner);
    fnumber(L"ScrollRadarTools", scrollRadarTools);
    number(L"LabelSize", labelSize, 12, 9, 16);
    number(L"GroundLabelSize", groundLabelSize, 12, 9, 16);
    number(L"GroundLabelsNm", groundLabelsNm, 5, 0, 500);
    toggle(L"AutoLabelLayout", autoLabelLayout, true);
    number(L"SurfaceMap", themeSurfaces[0], theme, 0, 4);
    number(L"SurfacePanel", themeSurfaces[1], theme, 0, 4);
    number(L"SurfaceChat", themeSurfaces[2], theme, 0, 4);
    number(L"SurfaceBoards", themeSurfaces[3], theme, 0, 4);
    number(L"SurfaceToasts", themeSurfaces[4], theme, 0, 4);
    {
        std::wstring raw = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"ScopePosition");
        scopePosition = wideToUtf8(raw);
        if (scopePosition != "TWR" && scopePosition != "APP" && scopePosition != "CTR" &&
            scopePosition != "GND" && scopePosition != "DEL") scopePosition.clear();
    }
    number(L"FixColorMode", fixColorMode, 0, 0, 2);
    number(L"FixFontSizeTenths", fixFontTenths, 96, 40, 200);
    number(L"FixSizePercent", fixSizePercent, 72, 40, 200);
    number(L"VectorMinutes", vectorMinutes, 1, 1, 3);
    number(L"TrailMode", trailMode, 2, 0, 2);
    number(L"AirspaceCapNm", airspaceCapNm, 40, 5, 200);
    number(L"CentreRadius", centreRadius, 40, 10, 150);
    number(L"AlertScope", alertScope, 0, 0, 2);
    number(L"RpcPrivacy", rpcPrivacy, 0, 0, 2);
    // The website has no separate master volume row: Voice Alerts and the
    // robotic master switch in Alerts & Audio are the switches, and each
    // notification's slider is its volume. Keep the mixer at 100% so those
    // sliders mean exactly what they say.
    masterVolume = 100;
    number(L"VolAtis", volumeAtis, 95, 0, 100);
    number(L"VolClaim", volumeClaim, 95, 0, 100);
    number(L"VolQueue", volumeQueue, 95, 0, 100);
    number(L"VolOnline", volumeOnline, 95, 0, 100);
    number(L"VolAirspace", volumeAirspace, 50, 0, 100);
    number(L"VolTraffic", volumeTraffic, 100, 0, 100);
    number(L"VolFpl", volumeFpl, 90, 0, 100);
    number(L"VolSurface", volumeSurface, 90, 0, 100);
    number(L"VolEmergency", volumeEmergency, 100, 0, 100);
    toggle(L"NotifyAtis", notifyAtis, true);
    toggle(L"NotifyClaim", notifyClaim, true);
    toggle(L"NotifyQueue", notifyQueue, true);
    toggle(L"NotifyOnline", notifyOnline, true);
    toggle(L"NotifyAirspace", notifyAirspace, true);
    toggle(L"NotifyTraffic", notifyTraffic, true);
    toggle(L"NotifyFpl", notifyFpl, true);
    toggle(L"NotifySurface", notifySurface, true);
    toggle(L"NotifyEmergency", notifyEmergency, true);
    toggle(L"AllAirports", showAllAirports, false);
    toggle(L"GroundAircraft", showGroundAircraft, true);
    toggle(L"UtcClock", utcClock, false);
    toggle(L"FplCallsignOnRadar", fplCallsignOnRadar, true);
    toggle(L"CentreMode", centreMode, false);
    toggle(L"CentreDebug", centreDebug, false);
    toggle(L"CentreAutoRoute", centreAutoRoute, true);
    toggle(L"SentenceHelper", sentenceHelperEnabled, false);
    toggle(L"ShowFixes", showFixes, true);
    toggle(L"FixLabels", fixLabels, true);
    toggle(L"FixTypes", fixTypes, false);
    toggle(L"AirspaceBounds", airspaceBounds, true);
    toggle(L"MinimalToolbar", minimalToolbar, true);
    toggle(L"SpeedVectors", speedVectors, true);
    toggle(L"WindArrow", windArrow, true);
    toggle(L"TrailSelected", trailSelectedOnly, true);
    toggle(L"GhostTracks", ghostTracks, false);
    toggle(L"PredictedTrack", predictedTrack, false);
    toggle(L"ApproachLines", approachLines, true);
    toggle(L"IlsCones", ilsCones, true);
    toggle(L"FollowAtis", followAtis, true);
    toggle(L"VoiceAlerts", voiceAlerts, true);
    toggle(L"VoiceAtis", voiceAtis, true);
    toggle(L"ScopeToasts", scopeToasts, true);
    toggle(L"AtisChime", atisChime, true);
    toggle(L"AirspaceChime", airspaceChime, true);
    toggle(L"RoutePreview", routePreview, true);
    toggle(L"RouteSelectedOnly", routeSelectedOnly, true);
    toggle(L"ChatOpen", chatOpen, false);
    toggle(L"ChatMuted", chatMuted, false);
    // 8.4.0 shrinks the Suggested waypoint set. Existing installs still hold
    // the old 104/90 pair in the registry, so move only that pair once; a
    // controller who chose other values keeps them.
    if (regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"SuggestedWaypointDefaults") != L"2") {
        if (fixFontTenths == 104 && fixSizePercent == 90) {
            fixFontTenths = 104;
            fixSizePercent = 90;
        }
        regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"SuggestedWaypointDefaults", L"2");
    }
    {
        std::wstring savedStation = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"Station");
        const std::string code = upper(wideToUtf8(savedStation));
        if (code.size() == 4 && findAirport(code)) airport = code;
    }
    {
        std::wstring savedNote = regGetString(HKEY_CURRENT_USER, PREFS_KEY, L"Notepad");
        notepadText = wideToUtf8(savedNote);
        if (notepadText.size() > 4000) notepadText.resize(4000);
    }
    if (pageOnly && resumePage > 0 && resumePage != 10) page = resumePage;
    // 9.1.3: the ground view is always a split. An old saved PAGE state on
    // page 22 must not hide the airspace scope.
    if (page == 22 && pageOnly) { pageOnly = false; split = true; }
    // 9.1.3: a resumed ground view opens at 50/50, matching the web 50vw pane.
    if (page == 22) splitRatio = 0.5f;
    if (resumePage == 10) resumePage = 0;
    if (tutorialProgress > 0 && tutorialLesson >= 0 && tutorialLesson < 6 &&
        (tutorialProgress & (1 << tutorialLesson)) != 0) {
        for (int i = 0; i < 6; ++i) {
            if ((tutorialProgress & (1 << i)) == 0) {
                tutorialLesson = i;
                tutorialStep = 0;
                break;
            }
        }
    }
    if (chatOpen) focusField = 20;
}

void App::openUpdater(const std::string& version) {
    std::wstring updater = joinPath(appDir(), L"ATC24RadarUpdater.exe");
    if (!fileExists(updater)) {
        openUrl(client.origin + L"/download");
        return;
    }
    // --install carries the version the app offered. The updater opens its
    // window, verifies the signed manifest and the staged files, closes the
    // app and replaces only the changed files. Without the version INSTALL
    // used to open a second window and wait for another click.
    std::wstring args = L"--show";
    if (!version.empty() && validReleaseVersion(version)) {
        args += L" --install " + utf8ToWide(version);
    }
    launchProcess(updater, args, false);
}

void App::deepLink(const std::string& url) {
    std::string query = url;
    size_t question = query.find('?');
    if (question == std::string::npos) return;
    query = query.substr(question + 1);
    std::string code;
    for (const auto& part : atc::split(query, '&')) {
        auto eq = part.find('=');
        if (eq == std::string::npos) continue;
        if (part.substr(0, eq) == "code") code = part.substr(eq + 1);
    }
    if (code.empty()) {
        toastMessage("The browser did not return a sign-in code. Try again.");
        return;
    }
    postCommand("deep:" + code);
    loginBusy = false;
}

std::string App::rpcActivityText(const Snapshot& snap) const {
    const std::string seat = snap.position.label();
    if (!seat.empty()) return "Controlling " + seat + " at ATC24";
    if (snap.position.queued) {
        std::string queued = "Queued in " + snap.position.queueAirport;
        if (snap.position.queueRank > 0) queued += " (#" + std::to_string(snap.position.queueRank) + ")";
        return queued + " at ATC24";
    }
    // Privacy mode 1 shares nothing except the seat/queue line above. Mode 0
    // also shares the page and what the controller is doing on it, which is
    // what the website's own Rich Presence is for.
    if (rpcPrivacy == 1) return "ATC24 Radar - desktop scope";

    if (!split && !pageOnly) {
        if (!selected.empty()) {
            for (const auto& ac : snap.aircraft) {
                if (ac.key != selected && ac.callsign != selected) continue;
                const std::string callsign = ac.callsign.empty() ? ac.key : ac.callsign;
                return "Tracking " + callsign + " on the scope";
            }
        }
        return "Watching the radar at " + airport;
    }

    std::string activity;
    switch (page) {
        case 0: activity = "Reading the ATIS board"; break;
        case 1: activity = "Watching the arrival / departure board"; break;
        case 2: activity = "Checking approaches for " + airport +
                            (approachRunway.empty() ? std::string() : " RWY " + approachRunway); break;
        case 3:
            activity = "Planning a flight";
            if (!planDep.empty() && !planArr.empty()) activity = "Planning " + planDep + " to " + planArr;
            break;
        case 4:
            activity = snap.replay.callsign.empty() ? "Browsing the replay archive"
                                                     : "Replaying " + snap.replay.callsign;
            break;
        case 5: activity = "Checking the system status"; break;
        case 6: activity = "Reading the desktop guide"; break;
        case 7: activity = "Reading release notes"; break;
        case 8: activity = "Managing the account"; break;
        case 9: activity = "Adjusting radar settings"; break;
        case 10: activity = chatLocal ? "Talking in local chat" : "Talking in global chat"; break;
        case 11: activity = "Working the " + airport + " airspace"; break;
        case 12: activity = "Browsing the most tracked aircraft"; break;
        case 13: activity = "Viewing online ATC positions"; break;
        case 14: activity = "In the app settings"; break;
        case 15: activity = "In ATC24Browser"; break;
        case 16: activity = "Reviewing landing sequence and watchlist"; break;
        default: activity = "On the radar page"; break;
    }
    return pageOnly ? activity + " · page only" : activity + " · split view";
}

std::string App::rpcDetailsText(const Snapshot& snap) const {
    if (rpcPrivacy == 1 || snap.position.queued || !snap.position.label().empty()) return "ATC24 Radar";
    return "ATC24 Radar · " + airport + " · " + wideToUtf8(scopeRangeText(range));
}

std::string App::rpcStatusLabel() const {
    if (rpcPrivacy == 2) return "off - privacy";
    if (rpcClientId.empty()) return "not configured";
    if (!rpc) return "off";
    const std::string state = rpc->status();
    if (state == "live") return "live";
    if (state == "ready") return "connected";
    if (state == "connecting") return "connecting to Discord";
    if (state == "disconnected") return "Discord closed - retrying";
    if (state == "error") return "Discord offline - retrying";
    return "off";
}

void App::stopRpc() {
    if (rpc) {
        rpc->stop();
        delete rpc;
        rpc = nullptr;
    }
    rpcLastDetails.clear();
    rpcLastState.clear();
    rpcStatus = rpcPrivacy == 2 ? "off - privacy" : "off";
}

void App::restartRpc() {
    stopRpc();
    if (rpcPrivacy == 2 || rpcClientId.empty()) return;
    auto snap = snapshot();
    if (!snap->signedIn) return;
    rpc = new RpcClient();
    if (!rpc->start(rpcClientId)) {
        delete rpc;
        rpc = nullptr;
        rpcStatus = "not configured";
        return;
    }
    rpcRetryAt = GetTickCount() + 15000;
    rpcLastUpdate = 0;
    rpcStatus = rpc->status();
}

void App::setRpcPrivacy(int mode) {
    rpcPrivacy = std::clamp(mode, 0, 2);
    saveUiPrefs();
    stopRpc();
    if (rpcPrivacy != 2) restartRpc();
    static const char* names[] = {
        "Discord Rich Presence: sharing everything",
        "Discord Rich Presence: only your ATC seat or queue place",
        "Discord Rich Presence: sharing nothing",
    };
    toastMessage(names[rpcPrivacy]);
    invalidate();
}

void App::tick() {
    if (rpc) rpc->tick();
    auto snap = snapshot();
    updatePlannerSession(*snap);
    // The selected sector is static chart geometry, not traffic data: build
    // and shade it on selection even with an empty feed, like the website.
    refreshAirspaceZone();
    if (!snap->signedIn) {
        signingOut = false;
        notificationDataAt = -1;
    } else if (snap->dataAt != notificationDataAt) {
        notificationDataAt = snap->dataAt;
        checkLiveNotifications(*snap);
    }
    checkRadarToolsAlerts(*snap);
    if (rpcPrivacy == 2) {
        if (rpc) stopRpc();
        rpcStatus = "off - privacy";
    } else if (snap->signedIn && !signingOut && !rpcClientId.empty()) {
        const DWORD now = GetTickCount();
        if (!rpc) {
            restartRpc();
        } else if (!rpc->ready() && now >= rpcRetryAt) {
            // Discord may have been closed when the app started, or it may have
            // restarted. The RPC library does not reconnect on its own, so the
            // client is rebuilt on a 15 s cadence until READY is observed.
            restartRpc();
        }
        // Presence has to follow a queue join or an ATC claim promptly; 10 s made
        // the queue look broken on a Discord profile. Two seconds is the website's
        // own cadence and update() still de-duplicates unchanged state.
        if (rpc && now - rpcLastUpdate > 2000) {
            rpcLastUpdate = now;
            const std::string details = rpcDetailsText(*snap);
            const std::string state = rpcActivityText(*snap);
            rpc->update(details, state);
            rpcStatus = rpc->status();
            if (rpcStatus == "live") {
                rpcUpdatedAt = (DWORD)time(nullptr);
                rpcEverLive = true;
                rpcLastDetails = details;
                rpcLastState = state;
            }
        }
        if (rpc) rpcStatus = rpc->status();
    } else if ((!snap->signedIn || signingOut) && rpc) {
        stopRpc();
    }
    if (replayPlaying && snap->replay.points.size() > 1) {
        DWORD now = GetTickCount();
        if (replayLastTick == 0) replayLastTick = now;
        const auto points = replayWindow(snap->replay, extras.replayMinutes);
        // Web replay plays the recording's own clock. A long flight therefore
        // takes its real duration instead of every clip being squeezed into
        // the old fixed 120 seconds.
        const long long span = points.back().ts - points.front().ts;
        const float seconds = span > 0 ? (float)span : 120.0f;
        const float speed = (float)std::clamp(replaySpeed, 1, 120);
        float delta = (now - replayLastTick) / 1000.0f * speed / seconds;
        replayLastTick = now;
        replayProgress = std::min(1.0f, replayProgress + delta);
        if (replayProgress >= 1.0f) replayPlaying = false;
    } else {
        replayLastTick = 0;
    }
    if (GetTickCount() > toastUntil) toast.clear();
    {
        DWORD nowTicks = GetTickCount();
        while (!toasts.empty() && nowTicks > toasts.front().until) toasts.pop_front();
    }
    // chat.js polls both scopes every 2 s; the native client now polls every
    // second so a delivered message appears within one beat instead of two.
    // Both cursors stay live even while the other tab is selected so its
    // unread badge is truthful.
    if (snap->signedIn && GetTickCount() - chatPollAt > 1000) {
        chatPollAt = GetTickCount();
        postCommand("chat:poll:global");
        postCommand("chat:poll:local");
    }
    // The runway change alert must work while the controller is looking at the
    // scope, not only when the RADAR TOOLS page happens to be open. The page
    // requests more often (30 s); this is the background baseline.
    if (snap->signedIn && page != 16 && !airport.empty() &&
        GetTickCount() - radarToolsRequestAt > 60000) {
        radarToolsRequestAt = GetTickCount();
        postCommand("radartools:" + airport);
    }
    if (chatSending) {
        const bool sent = snap->chatSentCount > chatSendBase;
        const bool failed = snap->chatErrorCount > chatErrorBase;
        if (sent) {
            chatDraft.clear();
            chatSending = false;
            chatError.clear();
            focusField = 20;
        } else if (failed) {
            chatSending = false;
            focusField = 20;
            pushToast("MESSAGE NOT SENT", snap->chatError.empty() ? "The server refused the message." : snap->chatError, 3);
        } else if (GetTickCount() - chatSendAt > 12000) {
            chatSending = false;
            focusField = 20;
            pushToast("MESSAGE NOT SENT", "The connection dropped. Try again.", 3);
        }
    }
    scanChatNotifications(*snap);
    const DWORD repaintNow = GetTickCount();
    if (IsIconic(hwnd)) return;
    // The ground page lives in a separate WebView2 process. Push its traffic
    // from the timer, not only from draw(): while the user drags or holds the
    // pointer in either pane, Windows can delay WM_PAINT, and the right pane
    // must still receive every new live snapshot.
    if (page == 22 && (split || pageOnly)) pushGroundTraffic(*snap);
    if (page == 22 && split) {
        // 9.1.3: the split ground view combines D2D and WebView2. Do not force
        // a full-window repaint every tick; glides/zoom/pan use frame(), and
        // the idle clock/alerts refresh twice a second.
        if (repaintNow < animationUntil) { invalidate(); return; }
        if (splitIdlePaintAt == 0 || repaintNow - splitIdlePaintAt >= 500) {
            splitIdlePaintAt = repaintNow;
            invalidate();
        }
        return;
    }
    invalidate();
}

void App::pushGroundTraffic(const Snapshot& snap) {
    if (page != 22 || !(split || pageOnly) || !browser.ready() || !browser.groundPageActive()) {
        groundTrafficPageActive = false;
        groundTrafficDataAt = -1;
        groundTrafficPushAt = 0;
        return;
    }
    const DWORD now = GetTickCount();
    if (groundTrafficPageActive && snap.dataAt == groundTrafficDataAt && now - groundTrafficPushAt < 900) return;
    groundTrafficPageActive = true;
    groundTrafficDataAt = snap.dataAt;
    groundTrafficPushAt = now;
    std::ostringstream json;
    json << "{\"type\":\"traffic\",\"aircraft\":[";
    bool first = true;
    for (const auto& ac : snap.aircraft) {
        if (ac.callsign.empty()) continue;
        if (!first) json << ',';
        first = false;
        json << "{\"callsign\":\"" << jsonEscapeText(ac.callsign) << "\","
             << "\"x\":" << std::fixed << std::setprecision(2) << ac.x << ','
             << "\"y\":" << ac.y << ','
             << "\"heading\":" << ac.displayHeading << ','
             << "\"altitude\":" << ac.altitude << ','
             << "\"speed\":" << ac.groundspeed << ','
             << "\"ground\":" << (ac.ground ? "true" : "false") << ','
             << "\"emergency\":" << (ac.emergency ? "true" : "false") << '}';
    }
    json << "]}";
    browser.postTraffic(json.str());
}

void App::frame() {
    // The feed changes about once a second but the scope must draw the 900 ms
    // glide at screen refresh rate, not on the 120 ms tick. snapshot() already
    // advances every glide; this keeps repainting until the last one lands.
    // Only a live glide drives the loop - the selection pulse's animationUntil
    // is deliberately not enough on its own to burn 60 Hz forever.
    const DWORD frameNow = GetTickCount();
    if (IsIconic(hwnd)) return;
    const bool splitGround = page == 22 && split;
    // 9.1.3: in the split ground view the D2D scope shares the window with
    // WebView2. Cap the animation loop at ~30 Hz there so the scope stays
    // responsive instead of queueing full-window paints on every 16 ms tick.
    if (splitGround && splitFrameAt != 0 && (DWORD)(frameNow - splitFrameAt) < 30) return;
    const DWORD previousFrameAt = lastFrameAt;
    lastFrameAt = frameNow;
    // 9.1.3: keep the 60 Hz easing/inertia constants time-based when the split
    // loop runs at ~30 Hz, so panning, wheel scrolling and zoom feel the same.
    const float frameScale = splitGround && previousFrameAt != 0
        ? std::clamp((float)(DWORD)(frameNow - previousFrameAt) / 16.0f, 0.8f, 2.5f)
        : 1.0f;
    bool active = false;
    for (const auto& entry : aircraftGlides) {
        const AircraftGlide& glide = entry.second;
        if (glide.duration > 0 && (DWORD)(frameNow - glide.start) < glide.duration) {
            active = true;
            break;
        }
    }
    // Range easing. The world point captured at the wheel event stays under
    // the pointer while the radius changes, so a zoom never slides the chart.
    if (std::fabs(targetRange - range) > 0.002f) {
        const float next = std::fabs(targetRange - range) < 0.06f
            ? targetRange
            : range + (targetRange - range) * (1.0f - std::pow(0.68f, frameScale));
        if (zoomAnchorValid && radarRect.valid()) {
            const float radius = std::min(radarRect.w, radarRect.h) * 0.44f;
            const float oldScale = scopePixelsPerUnit(radius, range);
            const float newScale = scopePixelsPerUnit(radius, next);
            if (oldScale > 0.0f && newScale > 0.0f) {
                panX = zoomAnchorX - radarRect.cx() - (float)zoomWorldX * newScale;
                panY = zoomAnchorY - radarRect.cy() - (float)zoomWorldY * newScale;
            }
        }
        range = next;
        active = true;
    } else if (range != targetRange) {
        range = targetRange;
        active = true;
    } else if (zoomAnchorValid) {
        zoomAnchorValid = false;
    }
    // Fling inertia after a pan drag. 0.90 per 16 ms is a short, controlled
    // coast, not a scroll that keeps running after the hand has stopped.
    if (!draggingRadar && (std::fabs(panVelX) > 0.015f || std::fabs(panVelY) > 0.015f)) {
        panX += panVelX * frameScale;
        panY += panVelY * frameScale;
        const float panDecay = std::pow(0.90f, frameScale);
        panVelX *= panDecay;
        panVelY *= panDecay;
        if (std::fabs(panVelX) < 0.015f) panVelX = 0.0f;
        if (std::fabs(panVelY) < 0.015f) panVelY = 0.0f;
        active = true;
    } else if (panVelX != 0.0f || panVelY != 0.0f) {
        panVelX = panVelY = 0.0f;
    }
    // Wheel targets were previously written but never consumed: settings and
    // the aircraft panel only drew scrollSettings/scrollAircraftPanel. Ease
    // the visible value towards the target here, on the 60 Hz frame timer.
    const float settingsMax = settingsOpen
        ? std::max(0.0f, settingsContentH - settingsPanelRect.h + 28.0f)
        : std::max(0.0f, settingsContentH - contentRect.h + 16.0f);
    scrollSettingsTarget = std::clamp(scrollSettingsTarget, 0.0f, settingsMax);
    const float settingsDelta = scrollSettingsTarget - scrollSettings;
    if (std::fabs(settingsDelta) > 0.05f) {
        scrollSettings += settingsDelta * (1.0f - std::pow(0.70f, frameScale));
        if (std::fabs(scrollSettingsTarget - scrollSettings) < 0.05f) scrollSettings = scrollSettingsTarget;
        active = true;
    } else if (scrollSettings != scrollSettingsTarget) {
        scrollSettings = scrollSettingsTarget;
        active = true;
    }
    const float aircraftMax = std::max(0.0f, aircraftPanelContentH - (aircraftPanelRect.h - 28.0f));
    scrollAircraftTarget = std::clamp(scrollAircraftTarget, 0.0f, aircraftMax);
    const float aircraftDelta = scrollAircraftTarget - scrollAircraftPanel;
    if (std::fabs(aircraftDelta) > 0.05f) {
        scrollAircraftPanel += aircraftDelta * (1.0f - std::pow(0.70f, frameScale));
        if (std::fabs(scrollAircraftTarget - scrollAircraftPanel) < 0.05f) scrollAircraftPanel = scrollAircraftTarget;
        active = true;
    } else if (scrollAircraftPanel != scrollAircraftTarget) {
        scrollAircraftPanel = scrollAircraftTarget;
        active = true;
    }
    if (active) {
        if (splitGround) splitFrameAt = frameNow;
        invalidate();
    }
}

bool App::routeSplitGroundInput(MSG& message) {
    if (page != 22 || !split) return false;
    if (message.message == WM_MOUSEWHEEL) {
        POINT screen{GET_X_LPARAM(message.lParam), GET_Y_LPARAM(message.lParam)};
        POINT client = screen;
        ScreenToClient(hwnd, &client);
        const float scale = ui.scale() > 0.0f ? ui.scale() : 1.0f;
        const float x = (float)client.x / scale;
        const float y = (float)client.y / scale;
        if (radarRect.contains(x, y)) {
            wheel((float)GET_WHEEL_DELTA_WPARAM(message.wParam), x, y);
            return true;
        }
        if (browser.ready() && browserViewRect.contains(x, y) && message.hwnd == hwnd) {
            // The main window has focus but the pointer is over the WebView2
            // ground pane: hand the wheel to the embedded page so its own
            // zoom still works.
            HWND child = ChildWindowFromPointEx(hwnd, client,
                                                CWP_SKIPINVISIBLE | CWP_SKIPDISABLED | CWP_SKIPTRANSPARENT);
            if (child && child != hwnd) {
                SendMessageW(child, WM_MOUSEWHEEL, message.wParam, message.lParam);
                return true;
            }
        }
        return false;
    }
    if (message.message == WM_KEYDOWN && message.hwnd != hwnd) {
        const WPARAM key = message.wParam;
        if (key == VK_ESCAPE) {
            if (!browserOverlayOpen()) {
                handleAction("nav:radar");
                return true;
            }
            return false;
        }
        const bool radarKey = key == VK_OEM_PLUS || key == VK_ADD ||
                              key == VK_OEM_MINUS || key == VK_SUBTRACT ||
                              key == VK_HOME || key == VK_LEFT || key == VK_RIGHT ||
                              key == VK_UP || key == VK_DOWN;
        if (!radarKey) return false;
        POINT cursor{};
        if (!GetCursorPos(&cursor)) return false;
        ScreenToClient(hwnd, &cursor);
        const float scale = ui.scale() > 0.0f ? ui.scale() : 1.0f;
        if (!radarRect.contains((float)cursor.x / scale, (float)cursor.y / scale)) return false;
        handleKey(key);
        return true;
    }
    return false;
}

void App::speak(const std::string& text, int volume, bool force, int rate, int priority) {
    if (text.empty()) return;
    if (soundMuted && !force) return;
    // Web Alerts & Audio -> Robotic Voice is the master switch for every
    // spoken notification; Voice Alerts only gates emergency/traffic channels.
    // TEST VOICE is the documented exception and still speaks with the master
    // switch off, exactly like /atis TEST VOICE on the website.
    if (!voiceAtis && !force) return;
    if (masterVolume <= 0 && !force) return;
    if (volume < 0) volume = force ? 95 : masterVolume;
    volume = std::clamp(volume * (force ? 100 : masterVolume) / 100, 0, 100);
    if (volume <= 0) return;
    // src/voice.js speak(): every sentence goes through expandForSpeech(), so
    // bare ICAO codes, position labels, frequencies, flight levels and any
    // callsign are read exactly as the website reads them.
    std::wstring sentence = utf8ToWide(atc::spoken::expandForSpeech(text));
    if (sentence.empty()) return;
    {
        std::lock_guard<std::mutex> lock(g_voiceMutex);
        if (!g_voiceStarted) {
            g_voiceStarted = true;
            std::thread(voiceWorker).detach();
        }
        // Busy airspace (>= threshold airborne) reads faster: ordinary 0.84 ->
        // 1.26 (SAPI 2), traffic 1.26 -> 1.9 step (SAPI 6). Same multiplier
        // policy as src/voiceDensity.js; threshold is adjustable.
        int effectiveRate = rate;
        if (g_activeAircraftCount.load() >= g_voiceDensityThreshold.load()) {
            effectiveRate = rate >= 2 ? g_voiceDensityTrafficRate.load() : g_voiceDensityVoiceRate.load();
        }
        // src/speechQueue.js: at seven items drop the oldest low-priority
        // sentence and keep the newest important one. Never drop a higher or
        // equal-priority item for a new low-priority sentence.
        const int entryPriority = std::max(1, priority);
        bool dropNew = false;
        if (g_voiceQueue.size() >= kVoiceQueueLimit) {
            size_t victim = 0;
            bool foundLower = false;
            for (size_t i = 0; i < g_voiceQueue.size(); ++i) {
                if (g_voiceQueue[i].priority < entryPriority) {
                    victim = i;
                    foundLower = true;
                    break;
                }
            }
            if (!foundLower) {
                int lowest = 99;
                for (size_t i = 0; i < g_voiceQueue.size(); ++i) {
                    if (g_voiceQueue[i].priority < lowest) {
                        lowest = g_voiceQueue[i].priority;
                        victim = i;
                    }
                }
                if (lowest > entryPriority) dropNew = true;
            }
            if (!dropNew) g_voiceQueue.erase(g_voiceQueue.begin() + (long long)victim);
        }
        if (!dropNew) g_voiceQueue.push_back({std::move(sentence), volume, effectiveRate, entryPriority});
    }
    g_voiceCv.notify_one();
}

void playScopeTone(const std::vector<double>& frequencies, double noteSeconds,
                   double gapSeconds, double gain, int waveform);

void App::scanChatNotifications(const Snapshot& snap) {
    if (!snap.signedIn) {
        chatPrimedGlobal = chatPrimedLocal = false;
        chatSeenGlobal = chatSeenLocal = 0;
        chatUnreadGlobal = chatUnreadLocal = 0;
        return;
    }
    auto announce = [&](const std::string& scope, const ChatMessage& message) {
        if (!chatOpen || chatLocal != (scope == "local")) {
            if (scope == "local") ++chatUnreadLocal; else ++chatUnreadGlobal;
        }
        const std::string who = (message.label.empty() ? std::string("ATC") : message.label) +
                                (message.name.empty() ? std::string() : " " + message.name);
        pushToast(scope == "local" ? "LOCAL CHAT" : "GLOBAL CHAT", who + ": " + message.body, 0);
        if (!chatMuted && !soundMuted) {
            // The chat's own two-note bell, rendered with the same oscillator
            // path as the scope chimes instead of the PC buzzer.
            if (scope == "local") playScopeTone({784.0, 988.0}, 0.11, 0.02, 0.14, 0);
            else playScopeTone({880.0, 1175.0}, 0.11, 0.02, 0.14, 0);
        }
    };

    if (snap.chatLoadedGlobal) {
        long long newest = chatSeenGlobal;
        for (const auto& message : snap.chatGlobal) newest = std::max(newest, message.id);
        if (!chatPrimedGlobal) {
            chatSeenGlobal = newest;
            chatPrimedGlobal = true;
        } else {
            for (const auto& message : snap.chatGlobal) {
                if (message.id <= chatSeenGlobal) continue;
                chatSeenGlobal = std::max(chatSeenGlobal, message.id);
                if (!message.mine) announce("global", message);
            }
        }
    }
    if (snap.chatLoadedLocal) {
        long long newest = chatSeenLocal;
        for (const auto& message : snap.chatLocalMessages) newest = std::max(newest, message.id);
        if (!chatPrimedLocal) {
            chatSeenLocal = newest;
            chatPrimedLocal = true;
        } else {
            for (const auto& message : snap.chatLocalMessages) {
                if (message.id <= chatSeenLocal) continue;
                chatSeenLocal = std::max(chatSeenLocal, message.id);
                if (!message.mine) announce("local", message);
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Web Audio chimes, rendered as PCM and played by winmm.
//
// The old Beep() calls used the motherboard buzzer: on most machines they are
// a harsh click, on some they are silent, and they cannot carry the website's
// waveform or envelope. This renders the exact CHIME_SPECS from
// src/scopeAlerts.js - same frequencies, note lengths, gaps, waveform (sine /
// triangle / square) and gain - into a short 44.1 kHz mono WAV and plays it.
// The exponential attack/decay is the web envelope, so a scope chime sounds
// like the browser instead of a PC speaker beep.
// ---------------------------------------------------------------------------
void playScopeTone(const std::vector<double>& frequencies, double noteSeconds,
                   double gapSeconds, double gain, int waveform) {
    constexpr int sampleRate = 44100;
    constexpr double twoPi = 6.28318530717958647692;
    const double note = std::max(0.02, noteSeconds);
    const double gap = std::max(0.0, gapSeconds);
    const size_t noteSamples = (size_t)std::lround(note * sampleRate);
    const size_t gapSamples = (size_t)std::lround(gap * sampleRate);
    const size_t total = std::max<size_t>(1, (noteSamples + gapSamples) * frequencies.size());
    std::vector<short> pcm(total, 0);
    size_t cursor = 0;
    for (double frequency : frequencies) {
        for (size_t i = 0; i < noteSamples; ++i) {
            const double t = (double)i / sampleRate;
            const double phase = twoPi * frequency * t;
            double sample = std::sin(phase);
            if (waveform == 1) sample = (2.0 / 3.14159265358979323846) * std::asin(sample);
            else if (waveform == 2) sample = sample >= 0.0 ? 1.0 : -1.0;
            // Exponential ramp to 1/10000, plus a 20 ms attack: the web
            // envelope, and a square-edged start would click.
            double envelope = gain * std::pow(0.0001 / std::max(0.0002, gain), t / note);
            if (t < 0.02) envelope *= t / 0.02;
            if (cursor < pcm.size()) pcm[cursor++] = (short)std::clamp(sample * envelope * 32767.0, -32767.0, 32767.0);
        }
        cursor += gapSamples;
    }

    const size_t dataBytes = pcm.size() * sizeof(short);
    std::vector<unsigned char> wav(44 + dataBytes, 0);
    auto put32 = [&](size_t at, std::uint32_t value) {
        wav[at] = (unsigned char)(value & 0xFF);
        wav[at + 1] = (unsigned char)((value >> 8) & 0xFF);
        wav[at + 2] = (unsigned char)((value >> 16) & 0xFF);
        wav[at + 3] = (unsigned char)((value >> 24) & 0xFF);
    };
    auto put16 = [&](size_t at, std::uint16_t value) {
        wav[at] = (unsigned char)(value & 0xFF);
        wav[at + 1] = (unsigned char)((value >> 8) & 0xFF);
    };
    std::memcpy(wav.data(), "RIFF", 4);
    put32(4, (std::uint32_t)(36 + dataBytes));
    std::memcpy(wav.data() + 8, "WAVEfmt ", 8);
    put32(16, 16);
    put16(20, 1);
    put16(22, 1);
    put32(24, sampleRate);
    put32(28, sampleRate * 2);
    put16(32, 2);
    put16(34, 16);
    std::memcpy(wav.data() + 36, "data", 4);
    put32(40, (std::uint32_t)dataBytes);
    std::memcpy(wav.data() + 44, pcm.data(), dataBytes);

    static std::mutex audioMutex;
    std::thread([wav = std::move(wav)]() mutable {
        std::lock_guard<std::mutex> lock(audioMutex);
        PlaySoundW(reinterpret_cast<LPCWSTR>(wav.data()), nullptr,
                   SND_MEMORY | SND_SYNC | SND_NODEFAULT);
    }).detach();
}

void App::alertTone(int kind) {
    if (soundMuted) return;
    DWORD now = GetTickCount();
    if (now - lastAlertSound < 900) return;
    lastAlertSound = now;
    static const char* soundNames[] = {
        "Position set up", "Airspace entry", "Airspace exit", "ATIS change", "Emergency entry",
        "ILS cone entry", "Established on the approach", "Handoff due", "Landed", "ATC position ended",
        "Traffic alert", "Flight plan filed",
    };
    if (kind >= 0 && kind <= 11) {
        extras.sounds.push_back({kind, soundNames[kind], (DWORD)time(nullptr)});
        if (extras.sounds.size() > 100) extras.sounds.erase(extras.sounds.begin());
    }
    // src/scopeAlerts.js CHIME_SPECS. 0 claim, 1 enter, 2 exit, 3 atis,
    // 4 emergency, 5 cone, 6 approach, 7 handoff, 8 landed, 9 lost,
    // 10 traffic nudge, 11 flight plan filed.
    switch (kind) {
        case 3: playScopeTone({880.0, 1174.7}, 0.17, 0.0, 0.14, 0); break;
        case 1: playScopeTone({587.3, 880.0}, 0.13, 0.0, 0.17, 1); break;
        case 2: playScopeTone({880.0, 587.3}, 0.13, 0.0, 0.17, 1); break;
        case 4: playScopeTone({1046.5, 784.0, 1046.5, 784.0, 1046.5, 784.0}, 0.075, 0.0, 0.13, 2); break;
        case 5: playScopeTone({523.25, 698.46}, 0.10, 0.02, 0.13, 1); break;
        case 6: playScopeTone({880.0, 880.0}, 0.09, 0.10, 0.12, 0); break;
        case 7: playScopeTone({1046.5, 880.0}, 0.19, 0.02, 0.14, 0); break;
        case 8: playScopeTone({440.0, 392.0}, 0.16, 0.02, 0.11, 0); break;
        case 9: playScopeTone({659.25, 349.23}, 0.20, 0.02, 0.15, 0); break;
        case 10: playScopeTone({680.0, 680.0}, 0.075, 0.075, 0.11, 2); break;
        case 11: playScopeTone({659.25, 659.25, 880.0}, 0.07, 0.07, 0.12, 1); break;
        default: playScopeTone({523.25, 659.25, 783.99}, 0.14, 0.01, 0.12, 0); break;
    }
}

void App::refreshAirspaceZone() {
    if (scopeMarkAirport != airport) {
        scopeMarkAirport = airport;
        scopeMarks.clear();
    }
    const AirportPoint* field = findAirport(airport);
    if (!field) {
        if (!airspaceOutline.empty() || !airspaceOutlineKey.empty()) {
            airspaceOutline.clear();
            airspaceOutlineKey.clear();
            airspaceInside.clear();
            ++airspaceOutlineVersion;
        }
        return;
    }

    const std::string zoneKey = airport + "#" + std::to_string(airspaceCapNm);
    if (airspaceOutlineKey == zoneKey && airspaceOutline.size() >= 3) return;

    static std::map<std::string, std::vector<std::pair<float, float>>> zones;
    auto zone = zones.find(zoneKey);
    if (zone == zones.end()) {
        // Port of src/airspace.js buildAirspaceZone(): 3-degree rays, the
        // Settings radius as a STARTING cap and a 4x search limit, gap
        // interpolation, and the documented circle fallback when the chart
        // draws no usable boundary around the field.
        const float cap = std::max(5, airspaceCapNm) * 33.0714286f;
        const float search = cap * 4.0f;
        const int rays = 120;
        std::vector<float> reach((size_t)rays, -1.0f);
        int bounded = 0;
        for (int r = 0; r < rays; ++r) {
            const float angle = (float)r * 3.14159265f / 180.0f * 3.0f;
            const float dx = std::sin(angle), dy = -std::cos(angle);
            float nearest = search;
            for (int b = 0; b < mapdata::BOUNDARY_COUNT; ++b) {
                const auto& shape = mapdata::BOUNDARIES[b];
                for (int i = 1; i < shape.count; ++i) {
                    const float ax = shape.points[i - 1].x;
                    const float ay = shape.points[i - 1].y;
                    const float sx = shape.points[i].x - ax;
                    const float sy = shape.points[i].y - ay;
                    const float den = dx * sy - dy * sx;
                    if (std::fabs(den) < 1e-7f) continue;
                    const float qx = ax - field->x;
                    const float qy = ay - field->y;
                    const float t = (qx * sy - qy * sx) / den;
                    const float u = (qx * dy - qy * dx) / den;
                    if (t > 0.5f && t < nearest && u >= 0.0f && u <= 1.0f) nearest = t;
                }
            }
            if (nearest < search - 1e-3f) {
                reach[(size_t)r] = nearest;
                ++bounded;
            }
        }
        const bool chartDerived = bounded >= std::max(3, (int)std::ceil(rays * 0.25f));
        if (!chartDerived) {
            for (int r = 0; r < rays; ++r) reach[(size_t)r] = cap;
        } else {
            for (int r = 0; r < rays; ++r) {
                if (reach[(size_t)r] >= 0.0f) continue;
                int back = 0, ahead = 0;
                while (back < rays && reach[(size_t)((r - back + rays) % rays)] < 0.0f) ++back;
                while (ahead < rays && reach[(size_t)((r + ahead) % rays)] < 0.0f) ++ahead;
                const float prev = reach[(size_t)((r - back + rays) % rays)];
                const float next = reach[(size_t)((r + ahead) % rays)];
                if (back < rays && ahead < rays) {
                    reach[(size_t)r] = prev + (next - prev) * ((float)back / (float)(back + ahead));
                } else {
                    reach[(size_t)r] = cap;
                }
            }
        }
        std::vector<std::pair<float, float>> polygon;
        polygon.reserve((size_t)rays);
        for (int r = 0; r < rays; ++r) {
            const float angle = (float)r * 3.14159265f / 180.0f * 3.0f;
            const float dx = std::sin(angle), dy = -std::cos(angle);
            polygon.push_back({field->x + dx * reach[(size_t)r], field->y + dy * reach[(size_t)r]});
        }
        zone = zones.emplace(zoneKey, std::move(polygon)).first;
    }

    // The map shades the same polygon the entry/exit test uses, so the
    // controller can see the sector the alerts are talking about. It is built
    // even with no aircraft on the feed, exactly like the website: selecting a
    // field draws its airspace regardless of traffic or ATC position.
    airspaceOutline = zone->second;
    airspaceOutlineKey = zoneKey;
    airspaceInside.clear();
    ++airspaceOutlineVersion;
}

// Port of src/handoffAlerts.js. The website derives these from position,
// altitude, ground speed and isOnGround only; the same feed fields drive this
// watcher. It is seeded on the first populated frame so opening the scope
// does not announce every aircraft already parked or rolling.
// Port of src/approachAlerts.js: the four arrival stages the website cards
// announce (cone, established, Tower handoff, touchdown), plus the go-around.
// The geometry and thresholds are the website's own. The shared go-around rule
// (goaround_rule.h / src/goAroundRule.js) needs BOTH a steep descent
// (VS <= -1200 ft/min) and then a +500 ft climb above the lowest altitude
// after it. It locks the arrival stages until the aircraft leaves the corridor.
void App::checkApproachAlerts(const Snapshot& snap) {
    // The Runway / surface / handoff row is a VOICE switch. Keep the detector
    // alive when the cards and the chime are off, or that row would have
    // nothing to read.
    // The go-around voice can also come from the Traffic advisory row, so keep
    // the detector alive for that row too.
    const bool wanted = scopeToasts || airspaceChime || notifySurface || notifyTraffic;
    if (!wanted || airport.empty() || (!approachLines && !ilsCones) ||
        (followAtis && !atisApproachAllowed)) {
        approachWatches.clear();
        approachRates.clear();
        approachSeeded = false;
        return;
    }
    if (approachWatchAirport != airport) {
        approachWatchAirport = airport;
        approachWatches.clear();
        approachRates.clear();
        approachSeeded = false;
    }
    const auto* fieldRunways = runwaydata::findAirport(airport.c_str());
    if (!fieldRunways) return;
    std::vector<std::string> selection;
    for (const auto& name : approachRunways) {
        if (name.empty()) continue;
        for (int i = 0; i < fieldRunways->count; ++i) {
            if (name == fieldRunways->runways[i] &&
                std::find(selection.begin(), selection.end(), name) == selection.end()) {
                selection.push_back(name);
            }
        }
    }
    if (selection.empty() && !approachRunway.empty()) selection.push_back(approachRunway);
    if (selection.empty() && fieldRunways->count > 0) selection.push_back(fieldRunways->runways[0]);
    if (selection.empty()) return;
    const bool seed = !approachSeeded && !snap.aircraft.empty();
    auto normHeading = [](int value) { return ((value % 360) + 360) % 360; };
    auto headingOff = [&](int a, int b) {
        const int diff = std::abs(normHeading(a) - normHeading(b));
        return diff > 180 ? 360 - diff : diff;
    };
    std::unordered_set<std::string> present;
    const DWORD rateNow = GetTickCount();
    for (const auto& ac : snap.aircraft) {
        if (ac.key.empty()) continue;
        // src/approachAlerts.js arrivalsForFields(): a filed destination that
        // names another field of this build is not an arrival to this one.
        if (!ac.arr.empty() && upper(ac.arr) != airport && findAirport(upper(ac.arr))) continue;
        present.insert(ac.key);
        // Compute the approach vertical speed here, from the snapshot stream,
        // not from radar.cpp's draw loop (which skips off-screen aircraft and
        // can lag one paint behind a new snapshot).
        ApproachRateSample& rate = approachRates[ac.key];
        if (rate.valid) {
            const double dt = (double)(DWORD)(rateNow - rate.at) / 1000.0;
            if (dt >= 0.4 && dt <= 10.0) {
                rate.fpm = (double)(ac.altitude - rate.altitude) * 60.0 / dt;
                if (std::fabs(rate.fpm) < 60.0) rate.fpm = 0.0;
            } else if (dt > 10.0) {
                rate.fpm = 0.0;
            }
        }
        rate.altitude = ac.altitude;
        rate.at = rateNow;
        rate.valid = true;
        const double fpm = rate.fpm;
        struct Candidate {
            const runwaydata::Threshold* threshold = nullptr;
            const char* runway = nullptr;
            double along = 0, perp = 0, distanceNm = 0;
            bool cone = false, corridor = false, landing = false;
        };
        Candidate best;
        double bestPerp = 1e18;
        for (const auto& runway : selection) {
            const auto* threshold = runwaydata::findThreshold(airport.c_str(), runway.c_str());
            if (!threshold) continue;
            const int outward = ((int)std::lround(threshold->heading) + 180) % 360;
            const double rad = (double)outward * 3.14159265358979323846 / 180.0;
            const double dirX = std::sin(rad), dirY = -std::cos(rad);
            const double dx = ac.x - threshold->x, dy = ac.y - threshold->y;
            const double along = (dx * dirX + dy * dirY) / 33.0714286;
            const double perp = (dx * -dirY + dy * dirX) / 33.0714286;
            const double absPerp = std::fabs(perp);
            const double halfWidth = std::max(0.15, std::tan(5.0 * 3.14159265358979323846 / 180.0) * std::max(0.0, along));
            const double corridor = std::min(1.5, std::max(0.7, std::tan(10.0 * 3.14159265358979323846 / 180.0) * std::max(0.0, along)));
            const bool cone = along >= 0.0 && along <= 15.0 && absPerp <= halfWidth;
            const bool corridorOk = along >= 0.0 && along <= 15.0 && absPerp <= corridor;
            const bool landing = absPerp <= 0.8 && along <= 1.5 && along >= -1.0;
            if (!cone && !corridorOk && !landing) continue;
            if (absPerp >= bestPerp) continue;
            bestPerp = absPerp;
            best = {threshold, runway.c_str(), along, perp,
                    std::sqrt(dx * dx + dy * dy) / 33.0714286, cone, corridorOk, landing};
        }
        auto goAround = [&](const char* runway, double distanceNm) {
            // One statistics event per detected go-around. The POST is queued
            // for the worker; the approach state below is unchanged by it.
            if (snap.signedIn) {
                postCommand("goaround:" + airport + "|" + std::string(runway) + "|" +
                            ac.callsign + "|" + ac.type);
            }
            if (scopeToasts) {
                pushToast("GO AROUND", ac.callsign + " climbing away from runway " + runway +
                          " - go around.", 2);
            }
            if (airspaceChime || voiceAlerts) alertTone(10);
            // A go-around is a final-approach event as much as a traffic one.
            // The website files it under traffic, but Suggested leaves that row
            // off, so a visible GO AROUND card was silent. Either row can read
            // it; the louder of the two volumes is used. The web maps it to the
            // traffic row, which is read 0.5x faster, so the native voice uses
            // the same rate.
            if (notifyTraffic || notifySurface)
                speak(spokenCallsign(ac) + ", going around.", std::max(volumeTraffic, volumeSurface), false, 2);
        };
        auto previous = approachWatches.find(ac.key);
        if (!best.threshold) {
            // The aircraft left the corridor. A steep descent (VS <= -1200)
            // followed by a +500 ft climb above the lowest altitude after it
            // is still a go-around.
            if (previous != approachWatches.end() && previous->second.stage >= 1 &&
                ac.altitude >= 0 && previous->second.tracker.confirmed((double)ac.altitude)) {
                goAround(previous->second.runway.c_str(), 0.0);
            }
            approachWatches.erase(ac.key);
            continue;
        }
        ApproachWatch& row = approachWatches[ac.key];
        if (row.runway != best.runway) {
            row.runway = best.runway;
            row.stage = 0;
            row.tracker.reset();
            row.goAround = false;
        }
        // A corrected go-around stays in the corridor. Do not repeat the
        // established or handoff stage until the aircraft leaves it.
        if (row.goAround) continue;
        const bool confirmedGoAround = ac.altitude >= 0
            && row.tracker.observe((double)ac.altitude, fpm);
        if (row.stage >= 1 && confirmedGoAround) {
            goAround(best.runway, best.distanceNm);
            row.stage = 0;
            row.tracker.reset();
            row.goAround = true;
            continue;
        }
        const bool looksLikeArrival = [&]() {
            if (fpm > 250) return false;
            if (headingOff(ac.heading, (int)std::lround(best.threshold->heading)) > 35) return false;
            const double speed = ac.groundspeed > 0 ? ac.groundspeed : ac.speed;
            if (best.distanceNm >= 0.2) {
                const double bearing = std::atan2(best.threshold->x - ac.x, ac.y - best.threshold->y) *
                                       180.0 / 3.14159265358979323846;
                const double closing = speed * std::cos((bearing - ac.heading) *
                                                        3.14159265358979323846 / 180.0);
                if (closing < 15.0) return false;
            }
            return true;
        }();
        int stage = 0;
        if (best.landing && (ac.ground || ac.altitude <= 2000) && row.stage >= 1) {
            stage = 4;
        } else if (!ac.ground && looksLikeArrival) {
            if (best.cone && best.along >= 1.0 && std::fabs(best.perp) <= 0.7) {
                stage = best.along <= 6.0 ? 3 : 2;
            } else if (best.corridor && best.along <= 6.0) {
                stage = 3;
            } else if (best.cone) {
                stage = 1;
            }
        }
        if (ac.ground && stage < 4) stage = 0;
        if (stage <= row.stage) continue;
        row.stage = stage;
        if (seed) continue;
        const std::string prefix = ac.callsign + " ";
        if (stage == 1) {
            if (scopeToasts) pushToast("ILS CONE", prefix + "entered the " + best.runway + " ILS cone, " +
                                       std::to_string((int)std::lround(best.distanceNm)) + " NM.", 1);
            if (airspaceChime) alertTone(5);
            if (notifySurface) speak(spokenCallsign(ac) + ", entering the " + best.runway + " ILS cone.", volumeSurface);
        } else if (stage == 2) {
            if (scopeToasts) pushToast("ESTABLISHED", prefix + "established on the " + best.runway +
                                       " approach.", 1);
            if (airspaceChime) alertTone(6);
            if (notifySurface) speak(spokenCallsign(ac) + ", established on the " + best.runway + " approach.", volumeSurface);
        } else if (stage == 3) {
            if (scopeToasts) pushToast("HANDOFF TO TOWER", prefix + "on last approach, " +
                                       std::to_string((int)std::lround(best.distanceNm)) +
                                       " NM - advise contact " + positionContact(airport, "TWR") + ".", 2);
            if (airspaceChime) alertTone(7);
            if (notifySurface) speak(spokenCallsign(ac) + ", contact " + positionContact(airport, "TWR") + ".", volumeSurface);
        } else if (stage == 4) {
            if (scopeToasts) pushToast("LANDED", prefix + "down runway " + best.runway + ".", 1);
            if (airspaceChime) alertTone(8);
            if (notifySurface) speak(spokenCallsign(ac) + ", landed runway " + best.runway + ".", volumeSurface);
        }
    }
    for (auto it = approachWatches.begin(); it != approachWatches.end();) {
        if (!present.count(it->first)) it = approachWatches.erase(it); else ++it;
    }
    for (auto it = approachRates.begin(); it != approachRates.end();) {
        if (!present.count(it->first)) it = approachRates.erase(it); else ++it;
    }
    if (!snap.aircraft.empty()) approachSeeded = true;
}

void App::loadWatchlist() {
    watchlist.clear();
    std::string content;
    if (!readFile(appDataFile(L"watchlist.txt"), content)) return;
    std::istringstream lines(content);
    std::string line;
    while (std::getline(lines, line)) {
        line = upper(trim(line));
        if (line.empty() || line[0] == '#') continue;
        if (line.size() > 16) line.resize(16);
        if (std::find(watchlist.begin(), watchlist.end(), line) == watchlist.end()) {
            watchlist.push_back(line);
            if (watchlist.size() >= 50) break;
        }
    }
}

void App::saveWatchlist() {
    std::string content;
    for (const auto& entry : watchlist) {
        if (!content.empty()) content += "\n";
        content += entry;
    }
    writeFileAtomic(appDataFile(L"watchlist.txt"), content);
}

void App::checkWatchlistAlerts(const Snapshot& snap) {
    if (!snap.signedIn) return;
    if (watchlist.empty()) {
        watchSeen.clear();
        watchSeeded = false;
        return;
    }
    const bool seed = !watchSeeded && !snap.aircraft.empty();
    if (!snap.aircraft.empty()) watchSeeded = true;
    std::unordered_set<std::string> present;
    for (const auto& ac : snap.aircraft) {
        const std::string id = ac.key.empty() ? ac.callsign : ac.key;
        if (id.empty()) continue;
        for (const auto& entry : watchlist) {
            if (!watchEntryMatches(entry, ac)) continue;
            const std::string key = entry + "|" + id;
            present.insert(key);
            if (!watchSeen.insert(key).second) continue;
            if (seed) continue;
            pushToast("WATCHLIST", ac.callsign + " is on your watchlist", 1);
            if (notifyTraffic) speak(spokenCallsign(ac) + ", watchlist.", volumeTraffic);
            break;
        }
    }
    // A target that leaves the feed can be announced again if it returns.
    for (auto it = watchSeen.begin(); it != watchSeen.end();) {
        if (!present.count(*it)) it = watchSeen.erase(it); else ++it;
    }
}

void App::checkRadarToolsAlerts(const Snapshot& snap) {
    if (!snap.signedIn) {
        lastRadarToolsAt = -1;
        lastRecommendedRunway.clear();
        radarToolsAlertSeeded = false;
        return;
    }
    if (snap.radarToolsAt <= 0 || snap.radarToolsAt == lastRadarToolsAt) return;
    lastRadarToolsAt = snap.radarToolsAt;
    if (snap.radarTools.airport != radarToolsAlertAirport) {
        // A station change is a new baseline, not a runway change.
        radarToolsAlertAirport = snap.radarTools.airport;
        lastRecommendedRunway.clear();
        radarToolsAlertSeeded = false;
        runwayChangeBanner.clear();
        runwayChangeUntil = 0;
    }
    const RadarWeather& weather = snap.radarTools.weather;
    if (!weather.available || weather.runway.empty()) return;
    if (!radarToolsAlertSeeded) {
        // The first document after opening the app is the baseline, not a
        // change. Otherwise every launch would announce the current runway.
        lastRecommendedRunway = weather.runway;
        radarToolsAlertSeeded = true;
        return;
    }
    if (!lastRecommendedRunway.empty() && lastRecommendedRunway != weather.runway) {
        runwayChangeBanner = "RUNWAY CHANGE  " + lastRecommendedRunway + " \u2192 " + weather.runway +
                             "  \u00b7  now into wind";
        runwayChangeUntil = GetTickCount() + 60000;
        pushToast("RUNWAY CHANGE", "Runway " + weather.runway + " is now into wind", 2);
        if (airspaceChime) alertTone(7);
        if (notifyTraffic || notifySurface) {
            speak("Runway change. Runway " + spoken::spokenRunway(weather.runway) + " is now into wind.",
                  std::max(volumeTraffic, volumeSurface));
        }
    }
    lastRecommendedRunway = weather.runway;
}

void App::checkSurfaceAlerts(const Snapshot& snap) {
    // notifySurface is a VOICE switch (Settings -> Notifications), not a card
    // switch: the handoff card and its chime belong to Alerts & Audio. This
    // used to return here, so switching the voice off also removed the card.
    if (airport.empty()) return;
    auto mentionsMe = [&](const std::string& holder) {
        const std::string me = trim(snap.user.robloxName.empty() ? snap.user.displayName() : snap.user.robloxName);
        // src/scopeAlerts.js positionsHeldBy(): exact case-insensitive name,
        // not a substring. "Sam" must not inherit "Samuel"'s Tower seat.
        return !me.empty() && lower(trim(holder)) == lower(me);
    };
    // src/scopeAlerts.js dutyPositionsFor(): a CTR owns Tower and Ground while
    // nobody else is working them, and a Tower owns an unstaffed Ground. The
    // old gate only accepted a literal TWR/GND seat, so the centre covering a
    // field (IOCC -> ITKO) got no surface handoffs at all.
    bool ownGnd = false, ownTwr = false, ownCtr = false;
    bool staffGnd = false, staffTwr = false;
    for (const auto& controller : snap.controllers) {
        if (fieldForController(controller.airport) != airport) continue;
        const bool mine = mentionsMe(controller.holder);
        const std::string position = upper(controller.position);
        if (position == "GND") {
            if (mine) ownGnd = true; else staffGnd = true;
        } else if (position == "TWR") {
            if (mine) ownTwr = true; else staffTwr = true;
        } else if (position == "CTR" && mine) {
            ownCtr = true;
        }
    }
    // src/scopeAlerts.js resolveScopePositions(): when the roster has no entry
    // for this controller at this field, the manual Settings -> My Position is
    // the fallback (not only when the whole roster is empty). It never proves
    // that the other seat is offline; rosterFresh below still blocks absorption.
    if (!ownGnd && !ownTwr && !ownCtr) {
        if (scopePosition == "GND") ownGnd = true;
        else if (scopePosition == "TWR") ownTwr = true;
        else if (scopePosition == "CTR") ownCtr = true;
    }
    // scopeRosterKnown(): an empty/stale roster cannot prove that Tower or
    // Ground is offline, so a centre must not silently absorb either job.
    const long long rosterAge = snap.controllersAt > 0
        ? (long long)time(nullptr) - snap.controllersAt : 999;
    const bool rosterFresh = !snap.controllers.empty() && rosterAge <= 20;
    const bool towerSeat = ownTwr || (ownCtr && rosterFresh && !staffTwr);
    const bool groundSeat = ownGnd || (towerSeat && rosterFresh && !staffGnd);
    if (!groundSeat && !towerSeat) {
        surfaceWatches.clear();
        surfaceSeeded = false;
        return;
    }
    if (surfaceAirport != airport) {
        surfaceAirport = airport;
        surfaceWatches.clear();
        surfaceSeeded = false;
    }
    const auto* runways = runwaydata::findAirport(airport.c_str());
    if (!runways) return;
    const bool seed = !surfaceSeeded && !snap.aircraft.empty();
    std::unordered_set<std::string> present;
    for (const auto& ac : snap.aircraft) {
        if (ac.key.empty()) continue;
        present.insert(ac.key);
        // Nearest runway of the selected field. `along` is positive out on
        // final and negative behind the threshold, exactly like the website.
        struct Candidate {
            const runwaydata::Threshold* threshold = nullptr;
            double along = 0, perp = 0, thresholdNm = 0;
        };
        Candidate nearest;
        double best = 1e18;
        for (int i = 0; i < runways->count; ++i) {
            const auto* threshold = runwaydata::findThreshold(airport.c_str(), runways->runways[i]);
            if (!threshold) continue;
            const int outward = ((int)std::lround(threshold->heading) + 180) % 360;
            const double rad = (double)outward * 3.14159265358979323846 / 180.0;
            const double dirX = std::sin(rad), dirY = -std::cos(rad);
            const double dx = ac.x - threshold->x, dy = ac.y - threshold->y;
            const double along = (dx * dirX + dy * dirY) / 33.0714286;
            const double perp = (dx * -dirY + dy * dirX) / 33.0714286;
            const double distance = std::sqrt(along * along + perp * perp);
            if (distance >= best) continue;
            best = distance;
            nearest = {threshold, along, perp, std::sqrt(dx * dx + dy * dy) / 33.0714286};
        }
        if (!nearest.threshold) continue;
        const bool onRunway = ac.ground && std::fabs(nearest.perp) <= 0.06 &&
                              nearest.along <= 0.15 && nearest.along >= -2.0;
        SurfaceWatch& row = surfaceWatches[ac.key];
        const bool wasOnRunway = row.onRunway;
        row.onRunway = onRunway;
        if (onRunway) { row.vacated = false; row.departed = false; }
        const bool rolling = ac.ground && ac.groundspeed > 8;
        const bool stoppedNow = ac.ground && ac.groundspeed <= 2;
        if (!ac.ground || rolling) row.stopped = false;
        if (!seed && ac.ground && !onRunway && stoppedNow && row.wasRolling && !row.stopped &&
            nearest.thresholdNm <= 0.9 && groundSeat) {
            row.stopped = true;
            pushToast("HANDOFF TO TOWER", ac.callsign + " stopped at the " + nearest.threshold->runway +
                      " holding point - advise contact " + positionContact(airport, "TWR") + ".", 2);
            alertTone(7);
            if (notifySurface) speak(spokenCallsign(ac) + ", contact " + positionContact(airport, "TWR") + ".", volumeSurface);
        }
        row.wasRolling = rolling;
        if (!seed && ac.ground && wasOnRunway && !onRunway && !row.vacated && towerSeat) {
            row.vacated = true;
            pushToast("HANDOFF TO GROUND", ac.callsign + " vacated runway " + nearest.threshold->runway +
                      " - advise contact " + positionContact(airport, "GND") + ".", 2);
            alertTone(7);
            if (notifySurface) speak(spokenCallsign(ac) + ", contact " + positionContact(airport, "GND") + ".", volumeSurface);
        }
        if (ac.ground) { row.seenOnGround = true; row.departed = false; }
        if (!seed && !ac.ground && row.seenOnGround && !row.departed && towerSeat &&
            ac.altitude >= 1500 && nearest.thresholdNm <= 15.0) {
            row.departed = true;
            pushToast("HANDOFF TO CENTRE", ac.callsign + " airborne through 1,500 ft - advise contact " +
                      positionContact(airport, "CTR") + ".", 2);
            alertTone(7);
            if (notifySurface) speak(spokenCallsign(ac) + ", contact " + positionContact(airport, "CTR") + ".", volumeSurface);
        }
    }
    for (auto it = surfaceWatches.begin(); it != surfaceWatches.end();) {
        if (!present.count(it->first)) it = surfaceWatches.erase(it); else ++it;
    }
    if (!snap.aircraft.empty()) surfaceSeeded = true;
}

// The arrival runways the field actually publishes for arrivals. The briefing
// card uses this as its only source for alternatives: a runway the report does
// not name is never offered as one.
std::vector<std::string> App::atisArrivalRunways(const Snapshot& snap, const std::string& field) const {
    for (const auto& report : snap.atis) {
        if (report.airport != field || report.letter.empty()) continue;
        const std::string raw = atisReportText(report);
        std::vector<std::string> arrival = atisRunwaysIn(atisRunwaySection(raw, true));
        if (arrival.empty()) arrival = atisRunwaysIn(atisRunwaySection(raw, false));
        return arrival;
    }
    return {};
}

// Rebuilds the drawn APP SEL set from its two owners: Follow ATIS and the
// controller's manual ticks. The website draws the union of runwayAidsAuto and
// runwayAidsManual; the native selector used to keep one list plus a latch, so
// one click froze the ILS cones and a later ATIS could not move them.
void App::refreshApproachRunways() {
    approachRunways.clear();
    auto add = [&](const std::vector<std::string>& list) {
        for (const auto& name : list) {
            if (name.empty()) continue;
            if (std::find(approachRunways.begin(), approachRunways.end(), name) == approachRunways.end()) {
                approachRunways.push_back(name);
            }
        }
    };
    add(approachRunwaysAuto);
    add(approachRunwaysManual);
    if (!approachRunwaysAuto.empty()) approachRunway = approachRunwaysAuto.front();
    else if (!approachRunwaysManual.empty()) approachRunway = approachRunwaysManual.front();
    approachRunwayManual = !approachRunwaysManual.empty();
}

bool App::fieldWind(const Snapshot& snap, int& direction, int& speed) const {
    return atisWindFor(snap, airport, direction, speed);
}

std::vector<std::string> App::atisRunwaysFor(const Snapshot& snap, const std::string& field,
                                             bool departure) const {
    std::vector<std::string> out;
    const std::string code = upper(field);
    std::regex pattern("\\b(DEP|ARR)\\b[^\\n]{0,32}?\\bRWY\\s*([0-9]{1,2}[LCR]?)",
                       std::regex::icase);
    std::regex shortPattern("\\b(DEP|ARR)\\b\\s*[: ]\\s*([0-9]{1,2}[LCR]?)", std::regex::icase);
    for (const auto& report : snap.atis) {
        if (!code.empty() && upper(report.airport) != code) continue;
        std::string text = report.content;
        for (const auto& line : report.lines) text += "\n" + line;
        auto scan = [&](const std::regex& re) {
            for (std::sregex_iterator it(text.begin(), text.end(), re), end; it != end; ++it) {
                const std::string kind = upper((*it)[1].str());
                if ((departure && kind != "DEP") || (!departure && kind != "ARR")) continue;
                std::string runway = upper((*it)[2].str());
                if (!runway.empty() && std::find(out.begin(), out.end(), runway) == out.end()) {
                    out.push_back(runway);
                }
            }
        };
        scan(pattern);
        if (out.empty()) scan(shortPattern);
        if (!out.empty()) break;
    }
    return out;
}

void App::recordParityEvent(const std::string& type, const std::string& title,
                            const std::string& detail) {
    parity::ShiftEvent event;
    event.time = (long long)std::time(nullptr);
    event.type = upper(type);
    event.title = title;
    event.detail = detail;
    parity.events.push_back(event);
    if (parity.events.size() > 200) parity.events.erase(parity.events.begin());
}

void App::observeParity(const Snapshot& snap) {
    if (parity.sessionStartedAt <= 0) parity.sessionStartedAt = (long long)std::time(nullptr);
    const long long now = (long long)std::time(nullptr);
    for (const auto& ac : snap.aircraft) {
        const std::string callsign = upper(ac.callsign.empty() ? ac.key : ac.callsign);
        if (callsign.empty()) continue;
        parity.seenTraffic.insert(callsign);
        const bool ground = ac.ground;
        auto previous = parity.prevGround.find(callsign);
        if (previous != parity.prevGround.end()) {
            if (!previous->second && ground) {
                ++parity.landings;
                recordParityEvent("LANDING", callsign + " landed", "Airborne to ground transition.");
            } else if (previous->second && !ground) {
                ++parity.departures;
                recordParityEvent("DEPARTURE", callsign + " departed", "Ground to airborne transition.");
            }
        }
        parity.prevGround[callsign] = ground;
        const std::string squawk = trim(ac.squawk);
        const bool emergency = ac.emergency || squawk == "7700" || squawk == "7600" || squawk == "7500";
        if (emergency && parity.emergencyLogged.insert(callsign).second) {
            recordParityEvent("EMERGENCY", callsign + " emergency" +
                              (squawk.empty() ? "" : " (squawk " + squawk + ")"),
                              "Emergency or special squawk observed on the scope.");
        }
    }

    // D18: one sample per minute, keeping the peak of that minute.
    const long long minute = now / 60;
    if (minute != parity.lastLoadMinute) {
        parity.lastLoadMinute = minute;
        parity.loadSamples.push_back({now * 1000, (int)snap.aircraft.size()});
        if (parity.loadSamples.size() > 20000) parity.loadSamples.erase(parity.loadSamples.begin());
    }

    // C11: chart runways only, ATIS first, wind shift threshold 30 degrees.
    std::vector<std::string> chartRunways;
    if (const auto* field = runwaydata::findAirport(airport.c_str())) {
        for (int i = 0; i < field->count; ++i) chartRunways.emplace_back(field->runways[i]);
    }
    if (!chartRunways.empty()) {
        int windDir = 0, windSpeed = 0;
        fieldWind(snap, windDir, windSpeed);
        const std::vector<std::string> atisDep = atisRunwaysFor(snap, airport, true);
        const std::vector<std::string> atisArr = atisRunwaysFor(snap, airport, false);
        std::string current = lastRecommendedRunway;
        if (current.empty()) current = snap.radarTools.weather.runway;
        if (current.empty()) current = chartRunways.front();
        const auto event = parity::updateRunwayChange(parity.runwayWatcher, airport, chartRunways,
                                                      windDir, windSpeed, atisDep, atisArr, current);
        if (!event.text.empty()) {
            runwayChangeBanner = "RUNWAY CHANGE  " + (event.from.empty() ? std::string("----") : event.from) +
                                 " \u2192 " + event.runway;
            runwayChangeUntil = GetTickCount() + 60000;
            pushToast("RUNWAY CHANGE", event.text, 2);
            if (notifyTraffic || notifySurface) speak(event.text, std::max(volumeTraffic, volumeSurface));
            recordParityEvent("RUNWAY CHANGE", event.text, event.reason);
        }
    }

    // C12: strict arrivals -> departures -> others, two-runway spread.
    std::vector<parity::FlowAircraft> flow;
    for (const auto& ac : snap.aircraft) {
        parity::FlowAircraft row;
        row.id = ac.key.empty() ? ac.callsign : ac.key;
        row.callsign = ac.callsign.empty() ? ac.key : ac.callsign;
        row.phase = ac.ground ? "departure" : "arrival";
        row.ground = ac.ground;
        row.emergency = ac.emergency;
        row.runway = snap.radarTools.weather.runway;
        flow.push_back(row);
    }
    std::vector<std::string> activeRunways;
    for (const auto& rwy : atisRunwaysFor(snap, airport, false)) {
        if (std::find(activeRunways.begin(), activeRunways.end(), rwy) == activeRunways.end()) activeRunways.push_back(rwy);
    }
    for (const auto& rwy : atisRunwaysFor(snap, airport, true)) {
        if (std::find(activeRunways.begin(), activeRunways.end(), rwy) == activeRunways.end()) activeRunways.push_back(rwy);
    }
    if (activeRunways.empty()) {
        for (const auto& rwy : chartRunways) {
            if (activeRunways.size() >= 2) break;
            activeRunways.push_back(rwy);
        }
    }
    parity.flow = parity::planDensityFlow(flow, activeRunways);
    if (parity.flow.busy && (!parity.flowBusyLast || parity.flow.stage != parity.flowStageLast)) {
        const std::string text = "FLOW CONTROL. " + parity.flow.summary;
        pushToast("FLOW CONTROL", parity.flow.summary, 1);
        if (notifyTraffic) speak(text, volumeTraffic);
        recordParityEvent("FLOW CONTROL", parity.flow.summary, "Density flow stage change.");
    }
    parity.flowBusyLast = parity.flow.busy;
    parity.flowStageLast = parity.flow.stage;

    // E21: heartbeat and role refresh. The room file is shared by both windows.
    if (parity.teamJoined) {
        const DWORD tick = GetTickCount();
        if (tick - parity.teamSeenAt >= 4000) {
            parity.teamSeenAt = tick;
            parity::TeamMember me;
            me.id = parity.teamId;
            me.name = parity.teamName;
            me.role = "";
            me.joinedAt = parity.teamJoinedAt;
            me.lastSeen = now;
            parity::saveTeamMember(appDataFile(L"team_room.tsv"), parity::teamRoomCode(airport), me);
            refreshTeam();
        }
    }
}

void App::recordPositionSession() {
    if (parity.sessionRecorded || parity.sessionStartedAt <= 0) return;
    parity.sessionRecorded = true;
    auto snap = snapshot();
    const long long endedAt = (long long)std::time(nullptr);
    const auto report = parity::buildShiftReport(airport, snap->user.displayName(),
                                                 parity.sessionStartedAt, endedAt,
                                                 (int)parity.seenTraffic.size(), parity.landings,
                                                 parity.departures, parity.events);
    const auto rating = parity::scorePositionSession(airport, parity.sessionStartedAt, endedAt,
                                                     (int)parity.seenTraffic.size(), parity.landings,
                                                     parity.departures, parity.events);
    parity::PositionHistoryEntry entry;
    entry.id = std::to_string(endedAt) + "-" + upper(airport);
    entry.station = upper(airport);
    entry.controller = snap->user.displayName();
    entry.startedAt = parity.sessionStartedAt;
    entry.endedAt = endedAt;
    entry.durationSeconds = report.durationSeconds;
    entry.trafficCount = (int)parity.seenTraffic.size();
    entry.landings = parity.landings;
    entry.departures = parity.departures;
    entry.events = (int)parity.events.size();
    entry.score = rating.score;
    entry.grade = rating.grade;
    entry.summary = rating.summary;
    parity::appendPositionHistory(appDataFile(L"position_history.tsv"), entry);
}

void App::joinTeam() {
    if (parity.teamJoined) return;
    auto snap = snapshot();
    parity.teamError.clear();
    parity.teamJoined = true;
    parity.teamId = "ATC-" + std::to_string(GetCurrentProcessId()) + "-" + std::to_string(GetTickCount());
    parity.teamName = snap->user.displayName();
    if (parity.teamName.empty()) parity.teamName = "ATC " + std::to_string(GetCurrentProcessId());
    parity.teamJoinedAt = (long long)std::time(nullptr);
    parity.teamSeenAt = 0;
    parity::TeamMember me;
    me.id = parity.teamId;
    me.name = parity.teamName;
    me.joinedAt = parity.teamJoinedAt;
    me.lastSeen = parity.teamJoinedAt;
    parity::saveTeamMember(appDataFile(L"team_room.tsv"), parity::teamRoomCode(airport), me);
    refreshTeam();
    toastMessage("Joined " + parity::teamRoomCode(airport) + " as a team controller.");
}

void App::leaveTeam() {
    if (!parity.teamJoined) return;
    parity::removeTeamMember(appDataFile(L"team_room.tsv"), parity::teamRoomCode(airport), parity.teamId);
    parity.teamJoined = false;
    parity.teamMembers.clear();
    toastMessage("Left the team room.");
}

void App::refreshTeam() {
    parity.teamMembers = parity::loadTeamMembers(appDataFile(L"team_room.tsv"),
                                                 parity::teamRoomCode(airport),
                                                 (long long)std::time(nullptr));
}

void App::checkLiveNotifications(const Snapshot& snap) {
    int activeAirborne = 0;
    emergencyModeItems.clear();
    for (const auto& ac : snap.aircraft) {
        if (!ac.ground && !ac.key.empty()) ++activeAirborne;
        if (ac.key.empty()) continue;
        // B6: feed squawk, or the shared flight-board squawk when the feed has
        // none. Same 7700 / 7600 / 7500 rule as src/emergencyMode.js.
        std::string squawk = ac.squawk;
        if (squawk.empty()) {
            auto boardSquawk = [&](const std::string& key) {
                auto found = snap.flightBoard.find(key);
                return found == snap.flightBoard.end() ? std::string() : found->second.squawk;
            };
            squawk = boardSquawk(ac.key);
            if (squawk.empty() && !ac.callsign.empty()) squawk = boardSquawk(ac.callsign);
        }
        const std::string code = atc::emergencyCodeFor(ac.emergency, squawk);
        if (!code.empty()) {
            emergencyModeItems.push_back({ac.callsign.empty() ? ac.key : ac.callsign, code});
        }
    }
    std::stable_sort(emergencyModeItems.begin(), emergencyModeItems.end(),
                     [](const App::EmergencyModeItem& a, const App::EmergencyModeItem& b) {
                         return (a.code == "7500") > (b.code == "7500");
                     });
    std::set<std::string> activeEmergencyKeys;
    for (const auto& item : emergencyModeItems) {
        activeEmergencyKeys.insert(item.callsign + '\x1f' + item.code);
    }
    for (auto it = emergencyModeDismissedKeys.begin(); it != emergencyModeDismissedKeys.end();) {
        if (activeEmergencyKeys.count(*it) == 0) it = emergencyModeDismissedKeys.erase(it);
        else ++it;
    }
    if (emergencyModeItems.empty()) {
        emergencyModeDismissed = false;
        emergencyModeDismissedKeys.clear();
    } else if (emergencyModeDismissed) {
        bool hasNewEmergency = false;
        for (const auto& key : activeEmergencyKeys) {
            if (emergencyModeDismissedKeys.count(key) == 0) {
                hasNewEmergency = true;
                break;
            }
        }
        if (hasNewEmergency) {
            emergencyModeDismissed = false;
            emergencyModeDismissedKeys.clear();
        }
    }
    g_activeAircraftCount.store(activeAirborne);
    if (!snap.signedIn) return;
    observeParity(snap);
    // A3: 250 kt below 3000 ft. First sample speaks, then at most once every
    // 20 s while it persists; climbing, slowing or landing clears the guard.
    const unsigned long long nowTick = GetTickCount64();
    for (const auto& ac : snap.aircraft) {
        if (ac.key.empty()) continue;
        const int speed = ac.speed > 0 ? ac.speed : ac.groundspeed;
        if (!ac.ground && ac.altitude >= 1 && ac.altitude < 3000 && speed > 250) {
            auto it = speedLimitSpoken.find(ac.key);
            if (it == speedLimitSpoken.end() || nowTick - it->second >= 20000ULL) {
                speedLimitSpoken[ac.key] = nowTick;
                if (notifyTraffic) {
                    speak(spokenCallsign(ac) + " passed 250 kts below 3000 ft", volumeTraffic, false, 2, 2);
                }
            }
        } else {
            speedLimitSpoken.erase(ac.key);
        }
    }
    // B8: steep-dive warning. Same thresholds and wording as src/diveAlert.js:
    // 3200 fpm OR a 12 degree dive angle, repeated at most every 20 s.
    const unsigned long long nowDive = GetTickCount64();
    for (const auto& ac : snap.aircraft) {
        if (ac.key.empty()) continue;
        const int speed = ac.speed > 0 ? ac.speed : ac.groundspeed;
        if (ac.ground || ac.altitude <= 0 || speed < 30) {
            diveSamples.erase(ac.key);
            diveSpoken.erase(ac.key);
            continue;
        }
        const auto prev = diveSamples.find(ac.key);
        diveSamples[ac.key] = {ac.altitude, nowDive};
        if (prev == diveSamples.end()) continue;
        const double dt = (nowDive - prev->second.tick) / 1000.0;
        if (dt < 0.8 || dt > 10.0) continue;
        const double fpm = ((prev->second.altitude - ac.altitude) / dt) * 60.0;
        const double forwardFpm = std::max(1.0, speed * 101.27);
        const double angle = std::atan2(std::max(0.0, fpm), forwardFpm) * 180.0 / 3.14159265358979323846;
        if (fpm >= 3200.0 || angle >= 12.0) {
            auto last = diveSpoken.find(ac.key);
            if (last == diveSpoken.end() || nowDive - last->second >= 20000ULL) {
                diveSpoken[ac.key] = nowDive;
                if (notifyTraffic) {
                    speak(spokenCallsign(ac) + " nose down too steep, descending very fast, " +
                              std::to_string((int)std::llround(fpm)) + " feet per minute",
                          volumeTraffic, false, 2, 2);
                }
            }
        } else {
            diveSpoken.erase(ac.key);
        }
    }
    // Emergencies are never scoped away: the website shows the red EM card and
    // sounds the klaxon whatever Alert Scope says (src/scopeAlerts.js). The
    // first full frame only seeds the map, so a session that opens onto an
    // existing 7700 does not shout at the controller for every aircraft.
    const bool seedEmergencies = !emergencySeeded;
    emergencySeeded = true;
    for (const auto& ac : snap.aircraft) {
        if (ac.key.empty()) continue;
        auto known = emergencySeen.find(ac.key);
        if (ac.emergency) {
            if (known != emergencySeen.end()) continue;
            emergencySeen[ac.key] = true;
            if (seedEmergencies) continue;
            pushToast("EMERGENCY", ac.callsign + " squawking 7700", 3);
            if (voiceAlerts) alertTone(4);
            if (notifyEmergency)
                speak("Emergency. " + spokenCallsign(ac) + " squawking seven seven hundred.", volumeEmergency, false, -1, 3);
        } else if (known != emergencySeen.end()) {
            emergencySeen.erase(known);
            if (seedEmergencies) continue;
            pushToast("EMERGENCY ENDED", ac.callsign + " is no longer squawking 7700", 1);
            if (voiceAlerts) alertTone(0);
            if (notifyEmergency)
                speak("Emergency ended. " + spokenCallsign(ac) +
                      " is no longer squawking seven seven hundred.", volumeEmergency, false, -1, 3);
        }
    }

    // Do not seed on the empty first frame after sign-in: the first real
    // traffic frame then looks like a plan filed for every aircraft.
    checkSurfaceAlerts(snap);
    checkApproachAlerts(snap);
    checkWatchlistAlerts(snap);

    const bool seedFpl = !fplSeeded && !snap.aircraft.empty();
    if (!snap.aircraft.empty()) fplSeeded = true;
    for (const auto& ac : snap.aircraft) {
        if (ac.route.empty() && ac.dep.empty() && ac.arr.empty()) continue;
        const std::string id = ac.key.empty() ? ac.callsign : ac.key;
        if (id.empty()) continue;
        const bool fresh = fplSeen.insert(id).second;
        if (!fresh || seedFpl) continue;
        const std::string callsign = ac.callsign.empty() ? id : ac.callsign;
        const std::string route = (ac.dep.empty() ? "----" : ac.dep) + " to " +
                                  (ac.arr.empty() ? "----" : ac.arr);
        pushToast("FLIGHT PLAN FILED", callsign + " · " + route, 1);
        if (airspaceChime) alertTone(11);
        if (notifyFpl)
            speak("Flight plan filed. " + spokenCallsign(ac) + ", " +
                  spokenField(ac.dep) + " to " + spokenField(ac.arr) + ".", volumeFpl);
    }

    const std::string position = snap.position.label();
    if (position != lastPositionLabel) {
        if (!position.empty()) {
            pushToast("POSITION CLAIM", "You are now " + position, 1);
            alertTone(0);
            if (notifyClaim) {
                speak("You're now " + spokenPosition(position, airport) + ".", volumeClaim);
                notifyDesktop("ATC24 RADAR - ATC POSITION", "You are now " + position + ".", false);
            }
        } else if (!lastPositionLabel.empty()) {
            const std::string ended = lastPositionLabel;
            pushToast("POSITION", "ATC position released", 2);
            // The website announces a lost seat with the 'lost' chime and the
            // claim voice row; the native card was silent.
            alertTone(9);
            if (notifyClaim)
                speak("ATC position ended. You no longer hold " +
                      spokenPosition(ended, airport) + ".", volumeClaim);
        }
        lastPositionLabel = position;
    }
    if (snap.position.queued) {
        const int rank = snap.position.queueRank;
        const std::string queue = snap.position.queueAirport + "#" +
                                  std::to_string(rank) + "#" + snap.position.queueLabel;
        if (queue != lastQueueLabel) {
            const std::string label = snap.position.queueLabel.empty()
                ? snap.position.queueAirport
                : snap.position.queueLabel;
            const bool joined = lastQueueRank <= 0;
            const bool movedUp = !joined && rank > 0 && rank < lastQueueRank &&
                                 snap.position.queueAirport == lastQueueAirport;
            const std::string place = rank > 0 ? ordinal(rank) : std::string("queued");
            std::string title = joined ? "QUEUED - " : (movedUp ? "QUEUE MOVED UP - " : "QUEUE UPDATE - ");
            title += label;
            std::string body;
            if (joined) {
                body = "You are " + place + " in line for " + label + ".";
            } else if (movedUp) {
                body = "You moved up from " + ordinal(lastQueueRank) + " to " + place +
                       " in line for " + label + ".";
            } else {
                body = "You are now " + place + " in line for " + label + ".";
            }
            pushToast(title, body, movedUp ? 1 : 0);
            alertTone(0);
            if (notifyQueue) {
                if (movedUp) {
                    speak("Queue moved up. You're now " + place + " in line for " +
                          spokenPosition(label, airport) + ".", volumeQueue);
                } else {
                    speak("You're Queued " + spokenPosition(label, airport) + ", " +
                          place + " in line.", volumeQueue);
                }
                notifyDesktop("ATC24 RADAR - QUEUE", body, false);
            }
            lastQueueLabel = queue;
            lastQueueRank = rank;
            lastQueueAirport = snap.position.queueAirport;
        }
    } else {
        lastQueueLabel.clear();
        lastQueueRank = 0;
        lastQueueAirport.clear();
    }

    // ATC online: the website announces a controller who appears on the
    // online list, but only when that controller's station maps to the field
    // currently open on the scope. The desktop used to announce every centre
    // and tower on the network, which is why its cards did not match the web.
    {
        std::unordered_map<std::string, bool> previous = onlineSeen;
        onlineSeen.clear();
        for (const auto& controller : snap.controllers) {
            const std::string key = controller.holder + "|" + controller.airport + "|" + controller.position;
            onlineSeen[key] = true;
            if (!onlineSeeded || previous.find(key) != previous.end()) continue;
            const std::string mapped = fieldForCentre(controller.airport, airport);
            const std::string field = mapped.empty() ? upper(controller.airport) : mapped;
            if (field != airport) continue;
            const std::string who = controller.holder.empty() ? std::string("A controller") : controller.holder;
            const std::string label = controller.position.empty()
                ? controller.airport
                : controller.airport + "_" + controller.position;
            if (scopeToasts) pushToast(label + " is online", who + " is now controlling " + label + ".", 0);
            if (notifyOnline) speak(spokenPosition(label, airport) + " is online.", volumeOnline);
        }
        onlineSeeded = true;
    }

    // Traffic detection engine: the website's two-tier TCAS logic, ported
    // one-to-one from src/emergency.js (v2). Aircraft need two consecutive
    // airborne frames; a Traffic Advisory is quieter than a confirmed Traffic
    // Alert, which needs both speeds, no low-speed airport pair, 300 ft and a
    // 1.2 s hold on two cycles. Cards stay until the pair separates.
    {
        std::vector<TrafficField> fields;
        size_t fieldCount = 0;
        const AirportPoint* airports = airportTable(fieldCount);
        fields.reserve(fieldCount);
        for (size_t i = 0; i < fieldCount; ++i) {
            fields.push_back({airports[i].code, airports[i].x, airports[i].y});
        }
        const DWORD now = GetTickCount();
        // The published polygon is the website's first area rule; the nearest
        // field inside 25 NM is only the fallback when no sector is drawn.
        std::vector<std::pair<float, float>> sector;
        if (airspaceOutline.size() >= 3 && airspaceOutlineKey.rfind(airport + "#", 0) == 0) {
            sector = airspaceOutline;
        }
        const auto conflicts = trafficEngine.update(snap.aircraft, fields, airport,
                                                    sector.empty() ? nullptr : &sector,
                                                    alertScope, now, trafficDismissed);
        std::unordered_set<std::string> active;
        std::unordered_set<std::string> quietCards;
        for (const auto& conflict : conflicts) {
            active.insert(conflict.key);
            // A pair that is only passing or abeam is not a conflict: the ring
            // stays, but it gets no card, no toast and no voice.
            const bool quiet = conflict.kind == "passing" || conflict.kind == "abeam";
            if (quiet) quietCards.insert(conflict.key);
            auto marker = std::find_if(trafficMarkers.begin(), trafficMarkers.end(),
                                       [&](const TrafficMarker& item) { return item.key == conflict.key; });
            if (marker == trafficMarkers.end()) {
                trafficMarkers.push_back({conflict.key, conflict.midX, conflict.midY,
                                          conflict.critical, conflict.acute, now});
            } else {
                marker->midX = conflict.midX;
                marker->midY = conflict.midY;
                marker->critical = conflict.critical;
                marker->acute = conflict.acute;
                marker->at = now;
            }
            const bool dismissed = trafficDismissed.count(conflict.key) > 0;
            auto card = std::find_if(trafficCards.begin(), trafficCards.end(),
                                     [&](const TrafficCard& item) { return item.key == conflict.key; });
            const bool hadCard = card != trafficCards.end();
            if (card == trafficCards.end()) {
                if (!quiet && !dismissed && scopeToasts) {
                    trafficCards.push_back({conflict.key, conflict.title, conflict.detail,
                                            conflict.critical, conflict.midX, conflict.midY, now});
                    if (notifyTraffic) {
                        // announceTraffic() uses a 20 s per-pair voice cooldown.
                        const auto spoken = trafficSpokenAt.find(conflict.key);
                        if (spoken == trafficSpokenAt.end()
                            || (DWORD)(now - spoken->second) >= 20000) {
                            speak(conflict.title + ". " + conflict.detail, volumeTraffic, false, 2);
                            trafficSpokenAt[conflict.key] = now;
                        }
                    }
                }
            } else if (!dismissed) {
                card->title = conflict.title;
                card->detail = conflict.detail;
                card->critical = conflict.critical;
                card->midX = conflict.midX;
                card->midY = conflict.midY;
                card->at = now;
            }
            // ATASOFT: "AAL1 CLIMB 1000 FT, DAL2 DESCEND 1000 FT" has to be
            // HEARD, not just drawn. At that range the instruction only works
            // when both crews act on it, and the controller's eyes are on the
            // scope, not on the card. A brand-new card already speaks its
            // detail below, so only the escalation to urgent speaks here.
            if (conflict.urgent && hadCard && notifyTraffic) {
                const std::string urgentKey = conflict.key + "#urgent";
                const auto urgentSpoken = trafficSpokenAt.find(urgentKey);
                if (urgentSpoken == trafficSpokenAt.end()
                    || (DWORD)(now - urgentSpoken->second) >= 15000) {
                    speak(conflict.advice, volumeTraffic, false, 2);
                    trafficSpokenAt[urgentKey] = now;
                }
            }
            if (conflict.alertSound && voiceAlerts) alertTone(4);
            if (conflict.nudge && !dismissed && (airspaceChime || voiceAlerts)) alertTone(10);
        }
        // A pair that separated takes its card with it; a dismissed pair is
        // forgotten once its conflict is over, so the next one can be shown.
        trafficCards.erase(std::remove_if(trafficCards.begin(), trafficCards.end(),
                                          [&](const TrafficCard& card) { return active.count(card.key) == 0 || quietCards.count(card.key) > 0; }),
                           trafficCards.end());
        trafficMarkers.erase(std::remove_if(trafficMarkers.begin(), trafficMarkers.end(),
                                            [&](const TrafficMarker& marker) { return active.count(marker.key) == 0; }),
                             trafficMarkers.end());
        for (auto it = trafficDismissed.begin(); it != trafficDismissed.end();) {
            if (active.count(*it) == 0) it = trafficDismissed.erase(it);
            else ++it;
        }
        for (auto it = trafficSpokenAt.begin(); it != trafficSpokenAt.end();) {
            if ((DWORD)(now - it->second) > 300000) it = trafficSpokenAt.erase(it);
            else ++it;
        }
    }

    // ATIS changes, station or network wide. The same pass ports the browser's
    // Follow ATIS bridge (src/approachAtis.js): the ARR section picks the
    // runway, and an instrument/visual cue shows or hides the aids. That runs
    // even with Alert Scope Off - it is a display aid, not an alert. The web
    // applies the bridge on every accepted report, not only on a new letter,
    // so an edited runway is followed even when the letter did not move.
    for (const auto& report : snap.atis) {
        if (report.airport.empty() || report.letter.empty()) continue;
        const std::string raw = atisReportText(report);
        const std::string signature = report.letter + "|" + raw;
        auto seen = atisSeen.find(report.airport);
        const bool firstSighting = seen == atisSeen.end();
        const std::string previousLetter = firstSighting ? std::string() : seen->second;
        const bool letterChanged = firstSighting || previousLetter != report.letter;
        const bool contentChanged = atisAppliedSignature[report.airport] != signature;
        if (!letterChanged && !contentChanged) continue;
        if (letterChanged) atisSeen[report.airport] = report.letter;
        atisAppliedSignature[report.airport] = signature;

        if (followAtis && report.airport == airport) {
            std::vector<std::string> arrival = atisRunwaysIn(atisRunwaySection(raw, true));
            if (arrival.empty()) arrival = atisRunwaysIn(atisRunwaySection(raw, false));
            // Follow ATIS owns the automatic runways only. Rebuilding the union
            // here is why a manual APP SEL tick no longer stops the ILS cones
            // from following a new report: the native app used to skip this
            // whole block once approachRunwayManual was latched.
            approachRunwaysAuto = arrival;
            refreshApproachRunways();
            const int cue = atisApproachCue(raw);
            if (cue == 1) atisApproachAllowed = true;
            else if (cue == 2) atisApproachAllowed = false;
            else if (!arrival.empty()) atisApproachAllowed = true;
        }

        if (firstSighting || !letterChanged) continue;
        if (alertScope == 2) continue;
        if (alertScope == 0 && report.airport != airport) continue;
        if (scopeToasts || atisChime) {
            pushToast("ATIS " + report.airport + " - information " + report.letter,
                      "A new information letter is published: " + previousLetter + " to " + report.letter, 0);
        }
        if (atisChime) alertTone(3);
        if (voiceAtis && notifyAtis) {
            // src/voice.js announceAtisChange(): the whole FAA-style readback.
            // The old sentence appended the raw report lines, so the leading
            // "IBTH ATIS INFO K" was spelled out on top of the readback.
            speak(atc::spoken::atisBroadcast(report), volumeAtis);
        }
    }

    // Airspace entry / exit. refreshAirspaceZone() has already built the same
    // published polygon the scope shades, so this only tests the traffic.
    if (!snap.aircraft.empty() && airspaceOutline.size() >= 3 &&
        airspaceOutlineKey.rfind(airport + "#", 0) == 0) {
        const auto& polygon = airspaceOutline;
        auto insidePolygon = [&](float x, float y) {
            bool inside = false;
            for (size_t i = 0, j = polygon.size() - 1; i < polygon.size(); j = i++) {
                const float xi = polygon[i].first, yi = polygon[i].second;
                const float xj = polygon[j].first, yj = polygon[j].second;
                if (((yi > y) != (yj > y)) &&
                    (x < (xj - xi) * (y - yi) / ((yj - yi) == 0 ? 1e-6f : (yj - yi)) + xi)) {
                    inside = !inside;
                }
            }
            return inside;
        };
        // Web Alerts & Audio -> My Position: airspace in/out is a
        // TWR / APP / CTR alert. Auto keeps the native, station-based
        // behaviour; a GND or DEL choice is intentionally silent.
        const bool surfaceAlerts = scopePosition.empty() || scopePosition == "TWR" ||
                                   scopePosition == "APP" || scopePosition == "CTR";
        const bool audible = alertScope != 2 && surfaceAlerts &&
                             (scopeToasts || airspaceChime || notifyAirspace || notifyEmergency);
        struct AirspaceChange {
            const Aircraft* aircraft = nullptr;
            bool inside = false;
        };
        std::vector<AirspaceChange> changes;
        for (const auto& ac : snap.aircraft) {
            const std::string key = airport + "|" + ac.key;
            const bool inside = insidePolygon((float)ac.x, (float)ac.y);
            auto known = airspaceInside.find(key);
            if (known == airspaceInside.end()) {
                airspaceInside[key] = inside;
                continue;
            }
            if (known->second == inside) continue;
            known->second = inside;
            if (audible) changes.push_back({&ac, inside});
        }

        // The website turns one polling batch into ONE card, one chime and one
        // sentence per direction. The native pass used to draw a card per
        // aircraft, so a wave of arrivals produced a stack of duplicated
        // AIRSPACE cards and a burst of tones.
        const bool showCard = scopeToasts || airspaceChime || notifyAirspace || notifyEmergency;
        std::vector<std::string> entered, exited, emergencyEntered;
        std::vector<const Aircraft*> exitedAircraft;
        for (const auto& change : changes) {
            const std::string callsign = change.aircraft->callsign.empty()
                ? change.aircraft->key
                : change.aircraft->callsign;
            int kind = 0;
            if (!change.inside) { exited.push_back(callsign); exitedAircraft.push_back(change.aircraft); kind = 1; }
            else if (change.aircraft->emergency) { emergencyEntered.push_back(callsign); kind = 2; }
            else entered.push_back(callsign);
            if (showCard) {
                const std::string key = change.aircraft->key.empty()
                    ? change.aircraft->callsign
                    : change.aircraft->key;
                scopeMarks.erase(std::remove_if(scopeMarks.begin(), scopeMarks.end(),
                                                [&](const ScopeMark& mark) { return mark.key == key; }),
                                 scopeMarks.end());
                scopeMarks.push_back({key, kind, GetTickCount() + 5000});
            }
        }
        if (!entered.empty()) {
            const std::string names = summariseCallsigns(entered);
            if (showCard)
                pushToast("Airspace entry - " + airport, names + " entered " + airport + " airspace", 1);
            if (airspaceChime) alertTone(1);
            if (notifyAirspace)
                speak(names + " entered " + spokenField(airport) + " airspace.", volumeAirspace);
        }
        if (!emergencyEntered.empty()) {
            const std::string names = summariseCallsigns(emergencyEntered);
            if (showCard)
                pushToast("EMERGENCY entry - " + airport,
                          names + " in emergency entered " + airport + " airspace", 3);
            if (voiceAlerts) alertTone(4);
            if (notifyEmergency)
                speak("Emergency. " + names + " in emergency entered " + spokenField(airport) + " airspace.",
                      volumeEmergency);
        }
        if (!exited.empty()) {
            // The website groups the exiting callsigns by the contact they are
            // going to and prints the published frequency on the card. That is
            // the half of an exit a controller cannot work out from the scope:
            // "left ITKO" says nothing about whether the next call is Tokyo
            // Control or a neighbouring Tower.
            const float limitNm = (float)std::max(30, airspaceCapNm);
            std::map<std::string, std::vector<std::string>> groups;
            for (const Aircraft* ac : exitedAircraft) {
                groups[outboundContactFor(*ac, airport, limitNm)].push_back(
                    ac->callsign.empty() ? ac->key : ac->callsign);
            }
            std::string detail;
            std::string spoken = "Airspace exit " + spokenField(airport) + ". ";
            for (const auto& group : groups) {
                if (!detail.empty()) detail += "\n";
                const std::string names = summariseCallsigns(group.second);
                if (!group.first.empty()) {
                    detail += names + " - contact " + group.first;
                    spoken += names + " contact " + group.first + ". ";
                } else {
                    detail += names;
                    spoken += names + ". ";
                }
            }
            if (showCard)
                pushToast("Airspace exit - " + airport, detail, 2);
            if (airspaceChime) alertTone(2);
            if (notifyAirspace) speak(spoken, volumeAirspace);
        }
    }
}

void App::buildSearchResults() {
    searchLabels.clear();
    searchActions.clear();
    const std::string query = lower(trim(searchQuery));
    auto add = [&](const std::string& label, const std::string& action, const std::string& keywords) {
        if (searchActions.size() >= 8) return;
        if (!query.empty() && lower(label + " " + keywords).find(query) == std::string::npos) return;
        searchLabels.push_back(label);
        searchActions.push_back(action);
    };
    add("TUTORIALS - Start here", "nav:page:6", "tutorial help learn guide start");
    add("BOARD - Arrivals and departures", "nav:page:1", "board flights arrivals departures strips");
    add("ATIS - Published reports", "nav:page:0", "atis weather report information");
    add("APPROACHES - Runways and charts", "nav:page:2", "approach runway charts ils ground");
    add("PLANNER - Build a flight plan", "nav:page:3", "planner route flight plan fpl");
    add("REPLAY - Watch a flight", "nav:page:4", "replay archive history");
    add("STATUS - System health", "nav:page:5", "status incidents maintenance issues");
    add("UPDATES - Version and notes", "nav:page:7", "update version whats new release");
    add("ACCOUNT - This PC's session", "nav:page:8", "account sign out session discord");
    add("CHAT - Community radio", "nav:page:10", "chat messages radio community");
    add("CENTRE - En-route view", "nav:page:11", "centre center enroute airspace");
    add("TRACKED - Most tracked", "nav:page:12", "tracked traffic aircraft");
    add("ONLINE ATCS - Controllers", "nav:page:13", "online atc controllers roster");
    add("ATC DESK - The whole sector", "nav:page:21", "desk sector arrivals departures flow airspace");
    add("GROUND VIEW - Taxiways, gates, fuel, hangars", "nav:page:22", "ground layout taxiway gate stand fuel hangar apron");
    add("SHIFT - Report, history, traffic load, team", "nav:page:23", "shift report history rating load heatmap team");
    add("BROWSER - Web in the split pane", "nav:page:15", "browser youtube web");
    add("RADAR TOOLS - Sequence and watchlist", "nav:page:16", "radar tools sequence landing watchlist metar runway replay go around");
    add("SETTINGS - Radar and app", "settings:open", "settings preferences options audio");
    add("SHORTCUTS - Keyboard help", "help:shortcuts", "shortcuts keyboard keys help");
    add("MUTE ALERTS - Sound on or off", "alerts:mute", "mute sound audio alerts volume");
    if (!query.empty()) {
        size_t count = 0;
        const AirportPoint* airports = airportTable(count);
        for (size_t i = 0; i < count && searchActions.size() < 8; ++i) {
            const std::string code = airports[i].code;
            const std::string name = airports[i].name ? airports[i].name : "";
            if (lower(code + " " + name).find(query) == std::string::npos) continue;
            searchLabels.push_back(code + " - " + name);
            searchActions.push_back("airport:" + code);
        }
    }
    if (searchActions.empty()) {
        searchLabels.push_back("No match. Try a page, a callsign or an airport.");
        searchActions.push_back("");
    }
    searchIndex = std::clamp(searchIndex, 0, (int)searchActions.size() - 1);
}

void App::runSearchResult(int index) {
    if (index < 0 || index >= (int)searchActions.size()) return;
    const std::string action = searchActions[index];
    const std::string label = searchLabels[index];
    searchOpen = false;
    searchQuery.clear();
    focusField = 0;
    if (action.empty()) {
        invalidate();
        return;
    }
    handleAction(action);
    if (action.rfind("airport:", 0) == 0 && findAirport(action.substr(8))) {
        toastMessage(label + " selected.");
    }
    invalidate();
}

void App::dismissEmergencyMode() {
    if (emergencyModeItems.empty()) return;
    emergencyModeDismissed = true;
    emergencyModeDismissedKeys.clear();
    for (const auto& item : emergencyModeItems) {
        emergencyModeDismissedKeys.insert(item.callsign + '\x1f' + item.code);
    }
    invalidate();
}

void App::handleAction(const std::string& id) {
    if (id == "emergency:close") {
        dismissEmergencyMode();
        return;
    }
    if (id == "emergency:show") {
        if (!emergencyModeItems.empty()) {
            emergencyModeDismissed = false;
            emergencyModeDismissedKeys.clear();
            invalidate();
        }
        return;
    }
    if (handleExtraAction(id)) return;
    // Settings is the website's docked overlay. The status-bar gear toggles
    // it without moving the radar into a split workspace.
    if (id == "notepad:toggle") {
        if (!snapshot()->signedIn) {
            toastMessage("Sign in to use the notepad.");
            return;
        }
        notepadOpen = !notepadOpen;
        if (notepadOpen) {
            notepadFollow = true;
            focusField = 24;
        } else {
            if (focusField == 24) focusField = 0;
            saveUiPrefs();
        }
        invalidate();
        return;
    }
    if (id == "notepad:close") {
        notepadOpen = false;
        if (focusField == 24) focusField = 0;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "notepad:block") return;
    if (id == "settings:open") {
        settingsOpen = !settingsOpen;
        if (settingsOpen) { scrollSettings = 0.0f; scrollSettingsTarget = 0.0f; settingsOpenedAt = GetTickCount(); animationUntil = settingsOpenedAt + 260; }
        settingsMenu.clear();
        focusField = 0;
        invalidate();
        return;
    }
    if (id == "nav:page:9") {
        settingsOpen = true;
        scrollSettings = 0.0f;
        scrollSettingsTarget = 0.0f;
        settingsMenu.clear();
        focusField = 0;
        invalidate();
        return;
    }
    if (id == "settings:block" || id == "ux:block" || id == "search:block" ||
        id == "shortcuts:block") return;
    if (id == "search:open") {
        if (!snapshot()->signedIn) return;
        searchOpen = true;
        searchQuery.clear();
        searchIndex = 0;
        focusField = 0;
        buildSearchResults();
        invalidate();
        return;
    }
    if (id == "search:close") {
        searchOpen = false;
        focusField = 0;
        invalidate();
        return;
    }
    if (id.rfind("search:result:", 0) == 0) {
        int index = 0;
        try { index = std::stoi(id.substr(14)); } catch (...) { index = 0; }
        runSearchResult(index);
        return;
    }
    if (id == "help:shortcuts") {
        if (!snapshot()->signedIn) return;
        shortcutsOpen = true;
        searchOpen = false;
        focusField = 0;
        invalidate();
        return;
    }
    if (id == "shortcuts:close") {
        shortcutsOpen = false;
        invalidate();
        return;
    }
    if (id == "intro:start") {
        introDismissed = true;
        tutorialLesson = 0;
        tutorialStep = 0;
        scrollGuide = 0;
        page = 6;
        split = true;
        pageOnly = false;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "intro:later") {
        introDismissed = true;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "resume:open") {
        if (resumePage >= 0 && resumePage <= 23) {
            page = resumePage;
            split = true;
            pageOnly = false;
        }
        resumeDismissed = true;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "resume:dismiss") {
        resumeDismissed = true;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "theme:preview") {
        setTheme(1);
        themeOfferPending = false;
        regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"UxThemeOfferSeen", SUGGESTED_AUTO_VERSION);
        saveUiPrefs();
        toastMessage("Transparent theme applied.");
        invalidate();
        return;
    }
    if (id == "theme:keep") {
        themeOfferPending = false;
        regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"UxThemeOfferSeen", SUGGESTED_AUTO_VERSION);
        saveUiPrefs();
        toastMessage("Your current theme is kept.");
        invalidate();
        return;
    }
    if (id == "whatsnew:details") {
        whatsNewPending = false;
        regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"UxWhatsNewSeen", APP_VERSION);
        page = 7;
        split = true;
        pageOnly = false;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "whatsnew:close") {
        whatsNewPending = false;
        regSetString(HKEY_CURRENT_USER, PREFS_KEY, L"UxWhatsNewSeen", APP_VERSION);
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "alerts:mute") {
        if ((GetKeyState(VK_SHIFT) & 0x8000) != 0) {
            handleAction("settings:open");
            return;
        }
        soundMuted = !soundMuted;
        if (soundMuted) {
            std::lock_guard<std::mutex> lock(g_voiceMutex);
            g_voiceQueue.clear();
        }
        saveUiPrefs();
        toastMessage(soundMuted ? "New alerts are muted." : "Alerts are on.");
        invalidate();
        return;
    }
    if (id == "settings:colorsafe") {
        colorSafeTraffic = !colorSafeTraffic;
        saveUiPrefs();
        toastMessage(colorSafeTraffic ? "Colour-safe traffic symbols are on." : "Colour-safe traffic symbols are off.");
        invalidate();
        return;
    }
    if (id == "settings:compact") {
        compactRows = !compactRows;
        saveUiPrefs();
        toastMessage(compactRows ? "Compact tables are on." : "Comfortable tables are on.");
        invalidate();
        return;
    }
    if (id == "settings:close") {
        settingsOpen = false;
        settingsMenu.clear();
        focusField = 0;
        invalidate();
        return;
    }
    if (id == "settings:menu:close") {
        if (!settingsMenu.empty()) { settingsMenu.clear(); invalidate(); }
        return;
    }
    if (id == "settings:advanced") {
        settingsAdvanced = !settingsAdvanced;
        invalidate();
        return;
    }
    if (id == "settings:themereset") {
        for (int& surface : themeSurfaces) surface = theme;
        saveUiPrefs();
        toastMessage("Every surface now uses the Radar Mode theme.");
        invalidate();
        return;
    }
    if (id.rfind("settings:slide:", 0) == 0) {
        const std::string key = id.substr(15);
        auto found = settingsSelectRects.find("slider:" + key);
        if (found != settingsSelectRects.end() && found->second.valid()) {
            const float t = std::clamp((mouseX - found->second.x) / std::max(1.0f, found->second.w), 0.0f, 1.0f);
            const int value = std::clamp((int)std::lround(t * 20.0f) * 5, 0, 100);
            int* target = nullptr;
            if (key == "atis") target = &volumeAtis;
            else if (key == "claim") target = &volumeClaim;
            else if (key == "queue") target = &volumeQueue;
            else if (key == "online") target = &volumeOnline;
            else if (key == "airspace") target = &volumeAirspace;
            else if (key == "traffic") target = &volumeTraffic;
            else if (key == "fpl") target = &volumeFpl;
            else if (key == "surface") target = &volumeSurface;
            else if (key == "emergency") target = &volumeEmergency;
            if (target) {
                *target = value;
                saveUiPrefs();
                invalidate();
            }
        }
        return;
    }
    if (id.rfind("settings:menu:", 0) == 0) {
        const std::string key = id.substr(14);
        settingsMenu = settingsMenu == key ? std::string() : key;
        invalidate();
        return;
    }
    if (id.rfind("settings:pick:", 0) == 0) {
        const std::string rest = id.substr(14);
        const size_t splitAt = rest.rfind(':');
        if (splitAt == std::string::npos) return;
        const std::string key = rest.substr(0, splitAt);
        int choice = 0;
        try { choice = std::stoi(rest.substr(splitAt + 1)); } catch (...) { return; }
        static const int primaryModes[] = {4, 3, 0, 1, 2};
        if (key == "radarmode") {
            if (choice >= 0 && choice < 5) setTheme(primaryModes[choice]);
        } else if (key == "thememap" || key == "themepanel" || key == "themechat" ||
                   key == "themeboards" || key == "themetoasts") {
            static const int surfaceIndex[] = {0, 1, 2, 3, 4};
            const std::string keys[] = {"thememap", "themepanel", "themechat", "themeboards", "themetoasts"};
            for (int i = 0; i < 5; ++i) {
                if (key == keys[i] && choice >= 0 && choice < 5) setSurfaceTheme(surfaceIndex[i], primaryModes[choice]);
            }
        } else if (key == "fixcolor") {
            fixColorMode = std::clamp(choice, 0, 2);
        } else if (key == "vectormin") {
            vectorMinutes = std::clamp(choice + 1, 1, 3);
        } else if (key == "trail") {
            trailMode = std::clamp(choice, 0, 2);
        } else if (key == "alertscope") {
            alertScope = std::clamp(choice, 0, 2);
        } else if (key == "scopepos") {
            static const char* positions[] = {"", "TWR", "APP", "CTR", "GND", "DEL"};
            scopePosition = (choice >= 0 && choice < 6) ? positions[choice] : "";
        }
        settingsMenu.clear();
        saveUiPrefs();
        invalidate();
        return;
    }
    // The website's CHAT button is a floating panel toggle, not a page. Keep
    // the existing nav id so old shortcuts still land on the real component.
    if (id == "nav:page:10") {
        chatOpen = true;
        focusField = 20;
        if (chatLocal) chatUnreadLocal = 0; else chatUnreadGlobal = 0;
        scrollChat = 0.0f;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "layout:fit") {
        layoutViewW = 0.0f;
        layoutViewH = 0.0f;
        invalidate();
        return;
    }
    if (id == "nav:page:22") {
        // 9.1.3: GROUND is a split toggle, not a page swap. The airspace
        // scope stays on the left; the ground radar opens on the right.
        if (page == 22 && split && !pageOnly) {
            handleAction("nav:radar");
            return;
        }
        page = 22;
        split = true;
        pageOnly = false;
        // 9.1.3: the ground split opens at 50/50, matching the web 50vw pane.
        splitRatio = 0.5f;
        focusField = 0;
        airportMenu = false;
        introDismissed = true;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id.rfind("nav:page:", 0) == 0 || id.rfind("stats:", 0) == 0) {
        if (id == "stats:aircraft") page = 12;
        else if (id == "stats:atc") page = 13;
        else if (id == "stats:issues") page = 5;
        else if (id.rfind("nav:page:", 0) == 0) page = std::clamp(std::stoi(id.substr(9)), 0, 23);
        else return;
        split = true;
        pageOnly = false;
        focusField = 0;
        airportMenu = false;
        if (page == 4) replayListRequested = false;
        if (page == 16) radarToolsRequestAt = 0;
        if (page == 1 || page == 18) lastBoardRequest.clear();
        if (page == 10) { chatPollAt = 0; focusField = 20; }
        introDismissed = true;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "browser:back") { browser.back(); invalidate(); return; }
    if (id == "browser:forward") { browser.forward(); invalidate(); return; }
    if (id == "browser:reload") {
        // After a connection error a plain reload keeps the same stale proxy/
        // DNS state inside WebView2, so rebuild the environment and retry the
        // address instead. Normal reloads keep working as before.
        if (browser.navigationFailed()) {
            const std::wstring failed = browser.failedUrl();
            browser.restartTo(failed.empty() ? L"https://www.youtube.com" : failed);
        } else {
            browser.reload();
        }
        invalidate();
        return;
    }
    if (id == "browser:home") {
        browser.home();
        browserAddress.clear();
        browserAddressEditing = false;
        focusField = 0;
        invalidate();
        return;
    }
    if (id == "browser:go") { browseTo(browserAddress); return; }
    if (id == "browser:youtube") { browseTo(L"https://www.youtube.com"); return; }
    if (id == "browser:music") { browseTo(L"https://music.youtube.com"); return; }
    if (id == "browser:google") { browseTo(L"https://www.google.com"); return; }
    if (id == "browser:wikipedia") { browseTo(L"https://en.wikipedia.org"); return; }
    if (id == "browser:retry") {
        browser.restart();
        browserAddressEditing = false;
        focusField = 0;
        invalidate();
        return;
    }
    if (id == "browser:runtime") {
        openUrl(L"https://go.microsoft.com/fwlink/p/?LinkId=2124703");
        return;
    }
    if (id == "nav:radar") {
        split = false;
        pageOnly = false;
        page = 0;
        focusField = 0;
        browserViewRect = {};
        layoutDragging = false;
        layoutRect = {};
        if (mouseDown || draggingRadar || draggingSplit) ReleaseCapture();
        mouseDown = false;
        draggingRadar = false;
        draggingSplit = false;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "nav:mode:radar") { split = false; pageOnly = false; page = 0; focusField = 0; airportMenu = false; browserViewRect = {}; layoutDragging = false; layoutRect = {}; if (mouseDown || draggingRadar || draggingSplit) ReleaseCapture(); mouseDown = false; draggingRadar = false; draggingSplit = false; saveUiPrefs(); invalidate(); return; }
    if (id == "nav:mode:split") { split = true; pageOnly = false; if (page == 22) splitRatio = 0.5f; saveUiPrefs(); invalidate(); return; }
    if (id == "nav:mode:page") {
        // The ground view is always a split; PAGE mode on page 22 would hide
        // the airspace scope, so keep both halves visible.
        if (page == 22) { split = true; pageOnly = false; }
        else { split = true; pageOnly = true; }
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "nav:split") {
        split = !split;
        pageOnly = false;
        if (split && page < 0) page = 0;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "time:toggle") { utcClock = !utcClock; saveUiPrefs(); invalidate(); return; }
    if (id == "ground:toggle") { showGroundAircraft = !showGroundAircraft; saveUiPrefs(); invalidate(); return; }
    if (id == "apts:toggle") { showAllAirports = !showAllAirports; saveUiPrefs(); invalidate(); return; }
    if (id == "airport:menu") { airportMenu = !airportMenu; invalidate(); return; }
    if (id == "airport:menu:close") { airportMenu = false; invalidate(); return; }
    if (id == "toast:close" || id.rfind("toast:close:", 0) == 0) {
        if (id == "toast:close") {
            if (!toasts.empty()) toasts.pop_front();
        } else {
            try {
                const size_t index = (size_t)std::stoul(id.substr(12));
                if (index < toasts.size()) toasts.erase(toasts.begin() + (long)index);
            } catch (...) {}
        }
        if (toasts.empty()) toast.clear();
        invalidate();
        return;
    }
    if (id.rfind("traffic:close:", 0) == 0) {
        const std::string prefix = "traffic:close:";
        const std::string key = id.substr(prefix.size());
        trafficDismissed.insert(key);
        trafficCards.erase(std::remove_if(trafficCards.begin(), trafficCards.end(),
                                          [&](const TrafficCard& card) { return card.key == key; }),
                           trafficCards.end());
        invalidate();
        return;
    }
    if (id == "find:callsign") {
        // The website search box takes an airport code or name as well as a
        // callsign, so "IBTH", "Barthelemy" or "Perth" selects that field
        // instead of reporting "No aircraft match".
        const std::string query = lower(trim(search));
        if (!query.empty()) {
            size_t count = 0;
            const AirportPoint* airports = airportTable(count);
            const AirportPoint* match = nullptr;
            for (size_t i = 0; i < count && !match; ++i) {
                if (lower(airports[i].code) == query) match = &airports[i];
            }
            for (size_t i = 0; i < count && !match; ++i) {
                const std::string name = lower(airports[i].name ? airports[i].name : "");
                if (!name.empty() && name.find(query) != std::string::npos) match = &airports[i];
            }
            if (match) {
                const std::string name = match->name ? match->name : match->code;
                handleAction("airport:" + std::string(match->code));
                toastMessage(name + " selected.");
                invalidate();
                return;
            }
        }
        auto snap = snapshot();
        int matches = 0;
        std::string first;
        for (const auto& ac : snap->aircraft) {
            const std::string haystack = lower(ac.callsign + " " + ac.key + " " + ac.type + " " +
                                               ac.dep + " " + ac.arr + " " + ac.player);
            if (!search.empty() && haystack.find(lower(search)) != std::string::npos) {
                ++matches;
                if (first.empty()) first = ac.key;
            }
        }
        if (!first.empty()) selected = first;
        toastMessage(matches == 0 ? "No aircraft match that search."
                                  : std::to_string(matches) + " aircraft match. First one selected.");
        invalidate();
        return;
    }
    if (id.rfind("airport:", 0) == 0) {
        airportMenu = false;
        invalidate();
    }
    if (id == "nav:account") {
        page = 8;
        split = true;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id.rfind("rpc:privacy:", 0) == 0) {
        try { setRpcPrivacy(std::stoi(id.substr(12))); } catch (...) {}
        return;
    }
    if (id == "rpc:reconnect") {
        restartRpc();
        toastMessage(rpcStatus == "connecting" ? "Reconnecting Discord Rich Presence..." : "Discord Rich Presence restarted.");
        invalidate();
        return;
    }
    if (id == "atis:clear") { atisSearch.clear(); focusField = 0; invalidate(); return; }
    if (id == "atis:refresh") { postCommand("atis:refresh"); toastMessage("Fetching the published ATIS now."); return; }
    if (id == "atisgen:copy") {
        regenerateAtis();
        copyToClipboard(utf8ToWide(atisCommand));
        toastMessage(atisCommand.empty() ? "Nothing to copy yet." : "ATIS command copied to the clipboard.");
        invalidate();
        return;
    }
    if (id == "atisgen:use") {
        usePublishedAtis();
        invalidate();
        return;
    }
    if (id == "atisgen:charts") {
        atisChartsOfficial = !atisChartsOfficial;
        regenerateAtis();
        invalidate();
        return;
    }
    if (id.rfind("atisgen:dep:", 0) == 0 || id.rfind("atisgen:arr:", 0) == 0) {
        const bool departure = id.rfind("atisgen:dep:", 0) == 0;
        const std::string runway = id.substr(std::string("atisgen:dep:").size());
        auto& list = departure ? atisDepRunways : atisArrRunways;
        auto found = std::find(list.begin(), list.end(), runway);
        if (found != list.end()) list.erase(found); else list.push_back(runway);
        regenerateAtis();
        invalidate();
        return;
    }
    if (id == "atisgen:qnh") {
        focusField = 30;
        invalidate();
        return;
    }
    if (id.rfind("atis:view:", 0) == 0) {
        atisReportAirport = id.substr(10);
        invalidate();
        return;
    }
    if (id == "atis:report-close") {
        atisReportAirport.clear();
        invalidate();
        return;
    }
    if (id == "atis:report-block") return;
    if (id.rfind("atis:read:", 0) == 0) {
        const std::string code = id.substr(10);
        auto snap = snapshot();
        for (const auto& report : snap->atis) {
            if (report.airport != code) continue;
            std::string spoken = "Information " + report.letter + ", " + report.airport + ". " + report.content;
            std::replace(spoken.begin(), spoken.end(), '\n', ' ');
            speak(spoken);
            toastMessage("Reading " + code + " ATIS " + report.letter);
            break;
        }
        return;
    }
    if (id == "airport:next") {
        size_t count = 0;
        const AirportPoint* airports = airportTable(count);
        size_t index = 0;
        for (size_t i = 0; i < count; ++i) {
            if (airport == airports[i].code) { index = i; break; }
        }
        airport = airports[(index + 1) % count].code;
        panX = panY = 0;
        selected.clear();
        approachRunway.clear();
        approachRunways.clear();
        approachRunwaysAuto.clear();
        approachRunwaysManual.clear();
        approachRunwayManual = false;
        atisSeen.clear();
        atisAppliedSignature.clear();
        atisDepRunways.clear();
        atisArrRunways.clear();
        atisGeneratedAirport.clear();
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id.rfind("airport:", 0) == 0) {
        std::string code = id.substr(8);
        if (findAirport(code)) {
            airport = code;
            atisReportAirport.clear();
            panX = panY = 0;
            selected.clear();
            approachRunway.clear();
            approachRunways.clear();
            approachRunwaysAuto.clear();
            approachRunwaysManual.clear();
            approachRunwayManual = false;
            atisSeen.clear();
            atisAppliedSignature.clear();
            atisDepRunways.clear();
            atisArrRunways.clear();
            atisGeneratedAirport.clear();
            // A workshop draft belongs to the field it was started on.
            extras.routeDrawing = false;
            extras.routeDraft.clear();
            extras.suggestedRoute = -1;
            extras.suggestedText.clear();
            extras.chartSelected = -1;
            extras.chartViewer = false;
            extras.chartLoaded.clear();
            saveUiPrefs();
            invalidate();
        }
        return;
    }
    // Zoom out (+) / in (-) in 5 NM steps. The fixed step is kept above the
    // old 0.5 NM floor; inside the ground band the view halves/doubles so one
    // press cannot jump straight to the apron floor.
    if (id == "range:+") { zoomTo(steppedScopeRange(range, 5.0f, false)); return; }
    if (id == "range:-") { zoomTo(steppedScopeRange(range, 5.0f, true)); return; }
    if (id.rfind("field:", 0) == 0) {
        std::string fieldName = id.substr(6);
        if (fieldName == "radar") focusField = 1;
        else if (fieldName == "atis") focusField = 2;
        else if (fieldName == "plan-callsign") focusField = 3;
        else if (fieldName == "plan-dep") focusField = 4;
        else if (fieldName == "plan-arr") focusField = 5;
        else if (fieldName == "plan-route") focusField = 6;
        else if (fieldName == "plan-level") focusField = 7;
        else if (fieldName == "chat") focusField = 20;
        else if (fieldName == "browser") {
            focusField = 40;
            browserAddressEditing = true;
            if (browserAddress.empty()) browserAddress = browser.url();
            SetFocus(hwnd);
        }
        else if (fieldName == "atisqnh") focusField = 30;
        else if (fieldName == "scratchpad") focusField = 21;
        else if (fieldName == "ops-fl") focusField = 22;
        else if (fieldName == "ops-squawk") focusField = 23;
        else if (fieldName == "ops-rwy") focusField = 31;
        else if (fieldName == "ops-sid") focusField = 32;
        else if (fieldName == "ops-stand") focusField = 33;
        else if (fieldName == "ops-rmk") focusField = 34;
        else if (fieldName == "route-name") focusField = 43;
        else if (fieldName == "watch-add") focusField = 44;
        else if (fieldName == "notepad") {
            focusField = 24;
            notepadFollow = true;
        }
        if ((focusField >= 22 && focusField <= 23) || (focusField >= 31 && focusField <= 34)) {
            auto draft = panelOpsDrafts.find(selected);
            if (draft == panelOpsDrafts.end()) {
                PanelOpsDraft value;
                auto snap = snapshot();
                auto record = snap->flightBoard.find(selected);
                if (record == snap->flightBoard.end()) {
                    for (const auto& ac : snap->aircraft) {
                        if (ac.key != selected && ac.callsign != selected) continue;
                        record = snap->flightBoard.find(ac.key.empty() ? ac.callsign : ac.key);
                        break;
                    }
                }
                if (record != snap->flightBoard.end()) {
                    value.level = record->second.fl;
                    value.squawk = record->second.squawk;
                    value.rwy = record->second.rwy;
                    value.sid = record->second.sid;
                    value.stand = record->second.stand;
                    value.rmk = record->second.rmk;
                    value.cleared = record->second.cleared == "1";
                }
                panelOpsDrafts[selected] = value;
            }
        }
        SetFocus(hwnd);
        invalidate();
        return;
    }
    if (id == "signin") {
        signIn();
        invalidate();
        return;
    }
    if (id == "signin:open") {
        // Reopen the exact challenge that is already pending. Starting a new
        // sign-in here would invalidate the page the user may still have open.
        auto snap = snapshot();
        if (snap->authUrl.empty()) {
            signIn();
        } else {
            copyToClipboard(utf8ToWide(snap->authUrl));
            if (!openUrl(utf8ToWide(snap->authUrl))) {
                toastMessage("Windows could not open a browser. The sign-in link is on your clipboard.");
            }
        }
        invalidate();
        return;
    }
    if (id.rfind("theme:", 0) == 0) {
        try { setTheme(std::stoi(id.substr(6))); } catch (...) {}
        return;
    }
    if (id == "appearance:suggested") {
        // The website's Suggested reset returns to the gold-transparent look
        // and a full radar, so the native client offers the same one-click
        // reset instead of making the user find both controls separately.
        setTheme(1);
        split = false;
        page = -1;
        saveUiPrefs();
        toastMessage("Suggested appearance restored: Transparent, full radar.");
        invalidate();
        return;
    }
    if (id == "signin:cancel") {
        loginBusy = false;
        postCommand("signin:cancel");
        invalidate();
        return;
    }
    if (id == "signin:copy") {
        auto snap = snapshot();
        if (!snap->authUrl.empty()) {
            copyToClipboard(utf8ToWide(snap->authUrl));
            toastMessage("Sign-in link copied. Paste it into any browser.");
        } else {
            toastMessage("Start sign-in first, then copy the link.");
        }
        invalidate();
        return;
    }
    if (id == "window:min") { ShowWindow(hwnd, SW_MINIMIZE); return; }
    if (id == "window:max") {
        if (!maximized) {
            savedPlacement.length = sizeof(savedPlacement);
            GetWindowPlacement(hwnd, &savedPlacement);
            MONITORINFO monitor{};
            monitor.cbSize = sizeof(monitor);
            GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &monitor);
            SetWindowPos(hwnd, nullptr, monitor.rcWork.left, monitor.rcWork.top,
                         monitor.rcWork.right - monitor.rcWork.left, monitor.rcWork.bottom - monitor.rcWork.top,
                         SWP_NOZORDER | SWP_FRAMECHANGED);
            maximized = true;
        } else {
            SetWindowPos(hwnd, nullptr, savedPlacement.rcNormalPosition.left, savedPlacement.rcNormalPosition.top,
                         savedPlacement.rcNormalPosition.right - savedPlacement.rcNormalPosition.left,
                         savedPlacement.rcNormalPosition.bottom - savedPlacement.rcNormalPosition.top,
                         SWP_NOZORDER | SWP_FRAMECHANGED);
            maximized = false;
        }
        return;
    }
    if (id == "window:close") { DestroyWindow(hwnd); return; }
    if (id == "board:dep") { boardType = "dep"; lastBoardRequest.clear(); invalidate(); return; }
    if (id == "board:arr") { boardType = "arr"; lastBoardRequest.clear(); invalidate(); return; }
    if (id == "board:refresh") { lastBoardRequest.clear(); invalidate(); return; }
    if (id == "board:autosquawk") {
        auto snap = snapshot();
        const std::string me = snap->user.robloxName.empty() ? snap->user.displayName() : snap->user.robloxName;
        if (me.empty() || !snap->signedIn) {
            toastMessage("Sign in to assign shared squawks.");
            return;
        }
        auto mentionsMe = [&](const std::string& holder) {
            const std::string mine = trim(me);
            return !mine.empty() && lower(trim(holder)) == lower(mine);
        };
        bool ground = false, tower = false, centre = false, otherSurface = false;
        for (const auto& controller : snap->controllers) {
            // The online list publishes a centre under its own "CC" code.
            // IOCC CTR is the centre over ITKO, so a raw code comparison
            // silently denied AUTO SQK to exactly the controller covering
            // the field while Tower/Ground were offline.
            if (fieldForController(controller.airport) != airport) continue;
            const std::string position = upper(controller.position);
            if (mentionsMe(controller.holder)) {
                if (position == "GND") ground = true;
                else if (position == "TWR") tower = true;
                else if (position == "CTR") centre = true;
            } else if (position == "GND" || position == "TWR") {
                otherSurface = true;
            }
        }
        // scopeRosterKnown(): an empty or older-than-20 s roster cannot prove
        // that Tower/Ground are offline, so a CTR must not absorb the surface.
        const long long rosterAge = snap->controllersAt > 0
            ? (long long)time(nullptr) - snap->controllersAt : 999;
        const bool rosterFresh = !snap->controllers.empty() && rosterAge <= 20;
        const bool allowed = ground || tower || (centre && !otherSurface && rosterFresh);
        if (!allowed) {
            toastMessage(centre
                ? "AUTO SQK: the online roster is stale, so CTR coverage of the surface cannot be confirmed."
                : "AUTO SQK needs Ground/Tower at " + airport + ", or a CTR while both are offline.");
            return;
        }
        std::unordered_set<std::string> used;
        for (const auto& entry : snap->flightBoard) {
            std::string digits;
            for (unsigned char c : entry.second.squawk) if (std::isdigit(c)) digits.push_back((char)c);
            if (!digits.empty()) used.insert(digits);
        }
        // A code already on the scope is just as taken as one typed on the board.
        for (const auto& ac : snap->aircraft) {
            std::string digits;
            for (unsigned char c : ac.squawk) if (std::isdigit(c)) digits.push_back((char)c);
            if (!digits.empty()) used.insert(digits);
        }
        std::mt19937 rng((unsigned)GetTickCount() ^ (unsigned)std::hash<std::string>{}(me));
        auto makeSquawk = [&]() {
            static const char* first = "023456";
            static const char* next = "01234567";
            for (int attempt = 0; attempt < 256; ++attempt) {
                std::string code;
                code.push_back(first[rng() % 6]);
                for (int i = 0; i < 3; ++i) code.push_back(next[rng() % 8]);
                if (code != "7500" && code != "7600" && code != "7700" && !used.count(code)) return code;
            }
            for (const char* f = first; *f; ++f) {
                for (int n = 0; n < 512; ++n) {
                    char buffer[8];
                    snprintf(buffer, sizeof(buffer), "%c%03o", *f, n);
                    if (!used.count(buffer)) return std::string(buffer);
                }
            }
            return std::string();
        };
        // src/flightBoard.js claimFromPositions(): a row may only be amended
        // when a position this controller holds is at one of the flight's
        // airports, or is a CTR. AUTO SQK must use the same rule as a typed
        // squawk; otherwise it reports assignments the server will reject.
        auto canAmendRow = [&](const BoardRow& row) {
            const std::string dep = upper(row.dep);
            const std::string arr = upper(row.arr);
            for (const auto& controller : snap->controllers) {
                if (!mentionsMe(controller.holder)) continue;
                const std::string position = upper(controller.position);
                const std::string field = fieldForController(controller.airport);
                if (position == "CTR") return true;
                if ((!dep.empty() && field == dep) || (!arr.empty() && field == arr)) return true;
            }
            // No filed airports: the website accepts any held controlling seat.
            return dep.empty() && arr.empty() &&
                std::any_of(snap->controllers.begin(), snap->controllers.end(),
                            [&](const Controller& controller) { return mentionsMe(controller.holder); });
        };
        auto cleanField = [](std::string value) {
            std::string out;
            for (unsigned char c : value) {
                if (c == '|' || c == 10 || c == 13) continue;
                out.push_back((char)std::toupper(c));
            }
            return trim(out);
        };
        int assigned = 0;
        for (const auto& row : snap->board) {
            const std::string key = atc::boardKey(row.callsign);
            if (key.empty() || !canAmendRow(row)) continue;
            auto record = snap->flightBoard.find(key);
            if (record != snap->flightBoard.end() && !record->second.squawk.empty()) continue;
            const std::string code = makeSquawk();
            if (code.empty()) break;
            used.insert(code);
            FlightOpsRecord fields = record == snap->flightBoard.end() ? FlightOpsRecord() : record->second;
            fields.squawk = code;
            fields.dep = row.dep;
            fields.arr = row.arr;
            fields.type = row.aircraft;
            postCommand("flightops:" + key + "|" + cleanField(fields.fl) + "|" + code + "|" +
                        cleanField(fields.dep) + "|" + cleanField(fields.arr) + "|" + cleanField(fields.rwy) +
                        "|" + cleanField(fields.sid) + "|" + cleanField(fields.stand) + "|" +
                        cleanField(fields.rmk) + "|" + (fields.cleared == "1" ? "1" : "") + "|" +
                        cleanField(fields.type));
            ++assigned;
        }
        toastMessage(assigned == 0 ? "Every flight on this board already has a squawk."
                                   : "AUTO SQK: assigning " + std::to_string(assigned) + " shared squawks.");
        invalidate();
        return;
    }
    if (id.rfind("board:row:", 0) == 0) {
        const std::string callsign = id.substr(10);
        const std::string wantedKey = atc::boardKey(callsign);
        auto snap = snapshot();
        for (const auto& ac : snap->aircraft) {
            if (ac.callsign == callsign || ac.key == callsign ||
                (!wantedKey.empty() && atc::boardKey(ac.callsign) == wantedKey)) {
                handleAction("ac:" + (ac.key.empty() ? ac.callsign : ac.key));
                return;
            }
        }
        // A filed-only strip has no live scope target, but the website still
        // opens its flight board row and lets the controller edit FL/squawk/
        // route remarks. Build the same panel target from the board record so
        // the footer's "click a row to edit the strip" is true for it too.
        if (!wantedKey.empty()) {
            for (const auto& row : snap->board) {
                if (atc::boardKey(row.callsign) != wantedKey) continue;
                Aircraft strip;
                strip.key = wantedKey;
                strip.callsign = row.callsign;
                strip.filedCallsign = row.callsign;
                strip.type = row.aircraft;
                strip.dep = row.dep;
                strip.arr = row.arr;
                strip.route = row.route;
                strip.rules = row.rules;
                strip.player = row.player;
                strip.level = row.level;
                strip.boardOnly = true;
                boardSelection = strip;
                handleAction("ac:" + wantedKey);
                return;
            }
        }
        toastMessage(callsign + " is not on the scope at this range.");
        invalidate();
        return;
    }
    if (id == "replay:list") { replayListRequested = false; postCommand("replaylist"); invalidate(); return; }
    if (id.rfind("replay:load:", 0) == 0) {
        replaySelected = id.substr(12);
        postCommand(id);
        replayProgress = 0;
        // The web player draws the recording on the live scope at once. Do the
        // same here, so a click never looks like it did nothing.
        replayOnScope = true;
        replayPlaying = false;
        invalidate();
        return;
    }
    if (id.rfind("replay:speed:", 0) == 0) {
        try { replaySpeed = std::clamp(std::stoi(id.substr(13)), 1, 120); } catch (...) { replaySpeed = 32; }
        invalidate();
        return;
    }
    if (id == "replay:play") {
        if (replayProgress >= 1.0f) replayProgress = 0;
        replayPlaying = !replayPlaying;
        replayLastTick = GetTickCount();
        invalidate();
        return;
    }
    if (id == "replay:scrub") {
        if (replayScrubRect.valid()) {
            replayProgress = std::clamp((mouseX - replayScrubRect.x) / replayScrubRect.w, 0.0f, 1.0f);
            invalidate();
        }
        return;
    }
    if (id == "replay:scope") {
        replayOnScope = !replayOnScope;
        if (replayOnScope && replayProgress <= 0) replayProgress = 0.01f;
        invalidate();
        return;
    }
    if (id == "replay:close") { replayOnScope = false; replayPlaying = false; invalidate(); return; }
    if (id == "radartools:refresh") {
        radarToolsRequestAt = 0;
        postCommand("radartools:" + airport);
        invalidate();
        return;
    }
    if (id == "radartools:ghost") {
        ghostTracks = !ghostTracks;
        saveUiPrefs();
        toastMessage(ghostTracks ? "Ghost tracks on: last 30 seconds of every target."
                                 : "Ghost tracks off.");
        invalidate();
        return;
    }
    if (id == "radartools:watch:add") {
        auto snap = snapshot();
        std::string callsign = selected;
        for (const auto& ac : snap->aircraft) {
            if (!selected.empty() && (ac.key == selected || ac.callsign == selected)) {
                callsign = ac.callsign.empty() ? ac.key : ac.callsign;
                break;
            }
        }
        callsign = upper(trim(callsign));
        if (callsign.empty()) {
            toastMessage("Select an aircraft on the scope first.");
            invalidate();
            return;
        }
        if (std::find(watchlist.begin(), watchlist.end(), callsign) == watchlist.end()) {
            watchlist.push_back(callsign);
            if (watchlist.size() > 50) watchlist.erase(watchlist.begin());
            watchSeeded = true;
            saveWatchlist();
            toastMessage(callsign + " added to the watchlist.");
        } else {
            toastMessage(callsign + " is already on the watchlist.");
        }
        invalidate();
        return;
    }
    if (id.rfind("radartools:watch:remove:", 0) == 0) {
        try {
            const size_t index = (size_t)std::stoul(id.substr(std::string("radartools:watch:remove:").size()));
            if (index < watchlist.size()) {
                const std::string removed = watchlist[index];
                watchlist.erase(watchlist.begin() + (long)index);
                for (auto it = watchSeen.begin(); it != watchSeen.end();) {
                    if (it->rfind(removed + "|", 0) == 0) it = watchSeen.erase(it); else ++it;
                }
                saveWatchlist();
                toastMessage(removed + " removed from the watchlist.");
            }
        } catch (...) {}
        invalidate();
        return;
    }
    if (id == "radartools:replay") {
        page = 4;
        split = true;
        pageOnly = false;
        replayListRequested = false;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "status:refresh") { postCommand("status"); toastMessage("Refreshing status…"); invalidate(); return; }
    if (id == "status:block") return;
    if (id == "status:retry") {
        postCommand("status");
        toastMessage("Retrying the radar feed…");
        invalidate();
        return;
    }
    if (id == "update:check") { postCommand("update:check"); toastMessage("Checking for updates…"); invalidate(); return; }
    if (id == "update:open") { page = 7; split = true; invalidate(); return; }
    if (id == "update:install") {
        // One window owns the progress. The updater checks, verifies and
        // installs with a percentage, so the app never copies files silently.
        // Opening the existing background updater is also safe: a second
        // --install process would stop at its single-instance mutex.
        openUpdater(snapshot()->update.version);
        return;
    }
    if (id == "update:download") {
        postCommand("update:download");
        toastMessage("Downloading the update in the background…");
        invalidate();
        return;
    }
    if (id == "settings:background") { toggleBackgroundUpdates(); return; }
    if (id.rfind("tutorial:", 0) == 0) { handleTutorialAction(id); return; }
    if (id.rfind("settings:", 0) == 0) {
        const std::string key = id.substr(9);
        if (key == "label+") labelSize = std::min(16, labelSize + 1);
        else if (key == "label-") labelSize = std::max(9, labelSize - 1);
        else if (key == "ground+") groundLabelSize = std::min(16, groundLabelSize + 1);
        else if (key == "ground-") groundLabelSize = std::max(9, groundLabelSize - 1);
        else if (key == "groundnm+") groundLabelsNm = std::min(500, groundLabelsNm + 1);
        else if (key == "groundnm-") groundLabelsNm = std::max(0, groundLabelsNm - 1);
        else if (key == "fixfont+") fixFontTenths = std::min(200, fixFontTenths + 4);
        else if (key == "fixfont-") fixFontTenths = std::max(40, fixFontTenths - 4);
        else if (key == "fixsize+") fixSizePercent = std::min(200, fixSizePercent + 10);
        else if (key == "fixsize-") fixSizePercent = std::max(40, fixSizePercent - 10);
        else if (key == "cap+") airspaceCapNm = std::min(200, airspaceCapNm + 5);
        else if (key == "cap-") airspaceCapNm = std::max(5, airspaceCapNm - 5);
        else if (key == "fpl") fplCallsignOnRadar = !fplCallsignOnRadar;
        else if (key == "fix") showFixes = !showFixes;
        else if (key == "fixlabels") fixLabels = !fixLabels;
        else if (key == "fixtypes") fixTypes = !fixTypes;
        else if (key == "fixcolor") fixColorMode = (fixColorMode + 1) % 3;
        else if (key == "bounds") airspaceBounds = !airspaceBounds;

        else if (key == "mintool") minimalToolbar = !minimalToolbar;
        else if (key == "speed") speedVectors = !speedVectors;
        else if (key == "vectormin") vectorMinutes = vectorMinutes >= 3 ? 1 : vectorMinutes + 1;
        else if (key == "wind") windArrow = !windArrow;
        else if (key == "trail") trailMode = (trailMode + 1) % 3;
        else if (key == "trailselected") trailSelectedOnly = !trailSelectedOnly;
        else if (key == "predictedtrack") predictedTrack = !predictedTrack;
        else if (key == "approach") approachLines = !approachLines;
        else if (key == "ils") ilsCones = !ilsCones;
        else if (key == "followatis") {
            followAtis = !followAtis;
            atisSeen.clear();
        }
        else if (key == "voice") soundMuted = !soundMuted;
        else if (key == "voiceatis") voiceAtis = !voiceAtis;
        else if (key == "toasts") scopeToasts = !scopeToasts;
        else if (key == "atischime") atisChime = !atisChime;
        else if (key == "airchime") airspaceChime = !airspaceChime;
        else if (key == "routepreview") routePreview = !routePreview;
        else if (key == "routeselected") routeSelectedOnly = !routeSelectedOnly;
        else if (key == "alertscope") alertScope = (alertScope + 1) % 3;
        else if (key == "master+") masterVolume = std::min(100, masterVolume + 5);
        else if (key == "master-") masterVolume = std::max(0, masterVolume - 5);
        else if (key.rfind("notify-", 0) == 0) {
            const std::string name = key.substr(7);
            if (name == "atis") notifyAtis = !notifyAtis;
            else if (name == "claim") notifyClaim = !notifyClaim;
            else if (name == "queue") notifyQueue = !notifyQueue;
            else if (name == "online") notifyOnline = !notifyOnline;
            else if (name == "airspace") notifyAirspace = !notifyAirspace;
            else if (name == "traffic") notifyTraffic = !notifyTraffic;
            else if (name == "fpl") notifyFpl = !notifyFpl;
            else if (name == "surface") notifySurface = !notifySurface;
            else if (name == "emergency") notifyEmergency = !notifyEmergency;
        } else if (key.rfind("vol-", 0) == 0) {
            const bool up = !key.empty() && key.back() == '+';
            const std::string name = key.substr(4, key.size() - 5);
            int* target = nullptr;
            if (name == "atis") target = &volumeAtis;
            else if (name == "claim") target = &volumeClaim;
            else if (name == "queue") target = &volumeQueue;
            else if (name == "online") target = &volumeOnline;
            else if (name == "airspace") target = &volumeAirspace;
            else if (name == "traffic") target = &volumeTraffic;
            else if (name == "fpl") target = &volumeFpl;
            else if (name == "surface") target = &volumeSurface;
            else if (name == "emergency") target = &volumeEmergency;
            if (target) *target = std::clamp(*target + (up ? 5 : -5), 0, 100);
        }
        else if (key == "autolabel") {
            autoLabelLayout = !autoLabelLayout;
            // Start the first automatic pass from a clean memory, so the tag
            // positions are re-derived for the new mode at once.
            autoLabelPlacements.clear();
        }
        else if (key == "labelreset") resetLabelLayout();
        else if (key == "centre") centreMode = !centreMode;
        else if (key == "centredebug") centreDebug = !centreDebug;
        else if (key == "scopeauto") scopePosition.clear();
        else if (key == "sentence") sentenceHelperEnabled = !sentenceHelperEnabled;
        else if (key == "voicetest") {
            speak("ATC24 Radar voice check. Information Bravo, wind two five zero at eight knots, runway two five left.", -1, true);
            toastMessage("Voice check sent to Windows speech.");
        } else if (key == "reset") {
            applySuggestedSettings();
            toastMessage("Suggested settings applied.");
        }
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "plan:copy") {
        FlightPlanDraft draft;
        draft.ingameCallsign = planIngameCallsign;
        draft.callsign = planCallsign;
        draft.robloxName = planRobloxName;
        draft.aircraft = planAircraft;
        draft.flightRules = planFlightRules;
        draft.depIcao = planDep;
        draft.depRunway = planDepRunway;
        draft.arrIcao = planArr;
        draft.arrRunway = planArrRunway;
        draft.flightLevel = planLevel;
        draft.airportIdent = planAirportIdent;
        draft.fixes = planFixes;
        const FlightPlanResult result = validateFlightPlan(draft);
        if (!result.ok) {
            toastMessage(result.errors.empty() ? "Complete the flight plan first." : result.errors.front());
        } else {
            copyToClipboard(utf8ToWide(result.command));
            toastMessage("The /createflightplan command was copied. Paste it into ATC24 Discord.");
        }
        invalidate();
        return;
    }
    if (id == "plan:mode") {
        planAirportIdent = !planAirportIdent;
        invalidate();
        return;
    }
    if (id == "plan:clearfix") {
        planFixes.clear();
        planFixQuery.clear();
        invalidate();
        return;
    }
    if (id.rfind("plan:fix:", 0) == 0) {
        const std::string fix = id.substr(9);
        if (!plannerHasFix(fix)) {
            toastMessage("That identifier is not in the Fixes table.");
        } else if (std::find(planFixes.begin(), planFixes.end(), fix) != planFixes.end()) {
            toastMessage(fix + " is already on the route.");
        } else if (planFixes.size() >= 200) {
            toastMessage("The route has reached its 200-waypoint limit.");
        } else {
            planFixes.push_back(fix);
            planFixQuery.clear();
            focusField = 0;
            toastMessage(fix + " added to the route.");
        }
        invalidate();
        return;
    }
    if (id.rfind("plan:remove:", 0) == 0) {
        try {
            const size_t index = (size_t)std::stoul(id.substr(12));
            if (index < planFixes.size()) planFixes.erase(planFixes.begin() + (long)index);
        } catch (...) {
        }
        invalidate();
        return;
    }
    if (id.rfind("plan:moveup:", 0) == 0 || id.rfind("plan:movedown:", 0) == 0) {
        const bool upwards = id.rfind("plan:moveup:", 0) == 0;
        const size_t offset = upwards ? 12 : 14;
        try {
            const size_t index = (size_t)std::stoul(id.substr(offset));
            const size_t target = upwards ? (index > 0 ? index - 1 : index)
                                          : (index + 1 < planFixes.size() ? index + 1 : index);
            if (index < planFixes.size() && target != index) std::swap(planFixes[index], planFixes[target]);
        } catch (...) {
        }
        invalidate();
        return;
    }
    if (id == "logout") {
        signOut();
        toastMessage("Signing out…");
        invalidate();
        return;
    }
    // A data-block click that does not start a drag is the same target as the
    // symbol, so both routes select the aircraft.
    if (id.rfind("label:", 0) == 0) {
        handleAction("ac:" + id.substr(6));
        return;
    }
    if (id == "ac:close") { selected.clear(); boardSelection.reset(); hdgAim = false; focusField = 0; invalidate(); return; }
    if (id == "ac:copytag") {
        copyToClipboard(utf8ToWide(selected));
        toastMessage("Callsign copied: " + selected);
        invalidate();
        return;
    }
    if (id == "open:web-aircraft") {
        if (!selected.empty()) openUrl(client.origin + L"/?aircraft=" + utf8ToWide(selected));
        return;
    }
    if (id == "panel:ops-save") {
        savePanelOps();
        invalidate();
        return;
    }
    if (id == "panel:ops-cleared") {
        auto snap = snapshot();
        auto draft = panelOpsDrafts.find(selected);
        if (draft == panelOpsDrafts.end()) {
            PanelOpsDraft value;
            auto record = snap->flightBoard.find(selected);
            if (record == snap->flightBoard.end()) {
                for (const auto& ac : snap->aircraft) {
                    if (ac.key != selected && ac.callsign != selected) continue;
                    record = snap->flightBoard.find(ac.key.empty() ? ac.callsign : ac.key);
                    break;
                }
            }
            if (record != snap->flightBoard.end()) {
                value.level = record->second.fl;
                value.squawk = record->second.squawk;
                value.rwy = record->second.rwy;
                value.sid = record->second.sid;
                value.stand = record->second.stand;
                value.rmk = record->second.rmk;
                value.cleared = record->second.cleared == "1";
            }
            draft = panelOpsDrafts.emplace(selected, value).first;
        }
        draft->second.cleared = !draft->second.cleared;
        invalidate();
        return;
    }
    if (id == "sh:toggle") {
        sentenceHelperEnabled = !sentenceHelperEnabled;
        toastMessage(sentenceHelperEnabled ? "Sentence helper on: real ATC phrases for this flight."
                                          : "Sentence helper off.");
        invalidate();
        return;
    }
    if (id.rfind("sh:copy:", 0) == 0) {
        try { copyPanelPhrase(std::stoi(id.substr(8))); } catch (...) {}
        invalidate();
        return;
    }
    if (id == "hdg:arm") {
        if (!selected.empty()) {
            hdgTool = true;
            hdgAim = false;
            toastMessage("HDG armed for " + selected + ". Click the map to aim.");
        } else {
            toastMessage("Select an aircraft first, then press HDG.");
        }
        invalidate();
        return;
    }
    if (id == "ac:clear") {
        // In HDG mode an empty scope click aims the vector instead of clearing
        // the selection, matching the website's vector-to-point tool.
        if (hdgTool && !selected.empty() && radarRect.contains(mouseX, mouseY)) {
            const AirportPoint* field = findAirport(airport);
            const float cx = radarRect.cx() + panX;
            const float cy = radarRect.cy() + panY;
            const float radius = std::min(radarRect.w, radarRect.h) * 0.44f;
            const float scale = scopePixelsPerUnit(radius, range);
            if (scale > 0.0f) {
                hdgAimX = (field ? field->x : 0.0f) + (mouseX - cx) / scale;
                hdgAimY = (field ? field->y : 0.0f) + (mouseY - cy) / scale;
                hdgAim = true;
                invalidate();
                return;
            }
        }
        selected.clear();
        boardSelection.reset();
        hdgAim = false;
        postCommand("track:");
        invalidate();
        return;
    }
    if (id == "hdg:toggle") {
        hdgTool = !hdgTool;
        if (!hdgTool) hdgAim = false;
        invalidate();
        return;
    }
    if (id.rfind("ac:", 0) == 0) {
        const std::string next = id.substr(3);
        // A direct live selection clears a previous filed-only panel, but the
        // board:row handler sets boardSelection first and then calls ac:<key>;
        // keep it when it is the row that was just selected.
        if (!boardSelection ||
            (boardSelection->key != next && boardSelection->callsign != next)) {
            boardSelection.reset();
        }
        selected = next;
        scrollAircraftPanel = 0.0f;
        scrollAircraftTarget = 0.0f;
        aircraftPanelKey.clear();
        // Selecting an aircraft is a tracking heartbeat on the website, and it
        // feeds the same Most Tracked ranking all clients read.
        auto snap = snapshot();
        for (const auto& ac : snap->aircraft) {
            if (ac.key == selected || ac.callsign == selected) {
                if (!ac.callsign.empty()) postCommand("track:" + ac.callsign);
                // The live feed now owns this target; the synthetic filed-only
                // panel must not reappear if the contact later drops out.
                boardSelection.reset();
                break;
            }
        }
        invalidate();
        return;
    }
    if (id.rfind("approach:", 0) == 0) {
        const std::string runway = id.substr(9);
        // APP SEL is a set, not a radio button: tick as many runways as the
        // field has and every one of them draws its own centreline and cone.
        // Manual ticks live in their own set, so a later ATIS replaces only
        // the automatic half instead of being ignored (the website keeps
        // runwayAidsManual and runwayAidsAuto separately for the same reason).
        auto ticked = std::find(approachRunwaysManual.begin(), approachRunwaysManual.end(), runway);
        if (ticked != approachRunwaysManual.end()) approachRunwaysManual.erase(ticked);
        else approachRunwaysManual.push_back(runway);
        refreshApproachRunways();
        if (approachRunway.empty()) approachRunway = runway;
        invalidate();
        return;
    }
    if (id == "open:web") { openUrl(client.origin); return; }
    if (id == "open:web-account") { openUrl(client.origin + L"/account"); return; }
    if (id == "open:web-approaches" || id == "open:approaches") {
        // /approaches is the JSON file listing, not a page. Open the radar
        // itself; the approach overlay lives there (APP Sel / ALL APT).
        openUrl(client.origin);
        toastMessage("Approach charts open from APP Sel and ALL APT in the web radar.");
        return;
    }
    if (id == "open:planner") { openUrl(client.origin + L"/flight-planner"); return; }
    if (id == "open:guide") { openUrl(client.origin + L"/guide"); return; }
    if (id == "open:about") { openUrl(client.origin + L"/about"); return; }
    if (id == "open:terms") { openUrl(client.origin + L"/terms"); return; }
    if (id == "open:privacy") { openUrl(client.origin + L"/privacy"); return; }
    if (id == "open:status") { openUrl(client.origin + L"/status"); return; }
    if (id == "open:download") { openUrl(client.origin + L"/download"); return; }
    if (id == "open:docs") { openUrl(client.origin + L"/docs"); return; }
    if (id == "open:skyart") { openUrl(client.origin + L"/sky-art-maker"); return; }
    if (id == "open:email-settings") { openUrl(client.origin + L"/verify-email?settings=1"); return; }
    if (id == "open:replay") { page = 4; split = true; pageOnly = false; replayListRequested = false; invalidate(); return; }
    if (id == "open:replayweb") { openUrl(client.origin + L"/replay"); return; }
    if (id == "chat:toggle-open") {
        chatOpen = true;
        focusField = 20;
        if (chatLocal) chatUnreadLocal = 0; else chatUnreadGlobal = 0;
        scrollChat = 0.0f;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "chat:close") {
        chatOpen = false;
        if (focusField == 20) focusField = 0;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "chat:panel") return;
    if (id == "chat:toggle-mute") {
        chatMuted = !chatMuted;
        saveUiPrefs();
        invalidate();
        return;
    }
    if (id == "chat:scope:global" || id == "chat:scope:local") {
        chatLocal = id == "chat:scope:local";
        if (chatLocal) chatUnreadLocal = 0; else chatUnreadGlobal = 0;
        scrollChat = 0.0f;
        focusField = 20;
        chatPollAt = 0;
        invalidate();
        return;
    }
    if (id == "chat:send") {
        if (chatDraft.empty() || chatSending) return;
        auto snap = snapshot();
        chatSendBase = snap->chatSentCount;
        chatErrorBase = snap->chatErrorCount;
        chatSendAt = GetTickCount();
        chatSending = true;
        chatError.clear();
        postCommand(std::string("chat:send:") + (chatLocal ? "local:" : "global:") + chatDraft);
        focusField = 20;
        invalidate();
        return;
    }
    if (id == "chat:local") {
        chatLocal = !chatLocal;
        scrollChat = 0.0f;
        focusField = 20;
        invalidate();
        return;
    }
    if (id == "centre:auto") { centreAutoRoute = !centreAutoRoute; saveUiPrefs(); invalidate(); return; }
    if (id == "centre:radius-") { centreRadius = std::max(10, centreRadius - 5); saveUiPrefs(); invalidate(); return; }
    if (id == "centre:radius+") { centreRadius = std::min(150, centreRadius + 5); saveUiPrefs(); invalidate(); return; }
    if (id == "centre:emergency" || id == "centre:regenerate") {
        auto snap = snapshot();
        const Aircraft* selectedAircraft = nullptr;
        for (const auto& ac : snap->aircraft) {
            if (ac.key == selected || ac.callsign == selected) { selectedAircraft = &ac; break; }
        }
        if (!selectedAircraft) {
            toastMessage("Select an aircraft first, then use the Centre action.");
            invalidate();
            return;
        }
        auto bearingTo = [&](float x, float y) {
            const float dx = x - (float)selectedAircraft->x;
            const float dy = y - (float)selectedAircraft->y;
            return (int)std::lround(std::atan2(dx, -dy) * 180.0f / 3.14159265f + 360.0f) % 360;
        };
        if (id == "centre:emergency") {
            // Nearest field by great-circle distance in the same world units
            // as the scope. The advisory names the field, range and the heading
            // to fly; it never mutates the filed plan behind the controller.
            const AirportPoint* nearest = nullptr;
            float best = 1e18f;
            size_t count = 0;
            const AirportPoint* airports = airportTable(count);
            for (size_t i = 0; i < count; ++i) {
                const float dx = airports[i].x - (float)selectedAircraft->x;
                const float dy = airports[i].y - (float)selectedAircraft->y;
                const float distance = dx * dx + dy * dy;
                if (distance < best) { best = distance; nearest = &airports[i]; }
            }
            if (!nearest) { toastMessage("No diversion field is available."); invalidate(); return; }
            const float nm = std::sqrt(best) / 33.0714286f;
            char message[160];
            snprintf(message, sizeof(message), "DIVERT %s · %.1f NM · HDG %03d · advise ATC and amend the plan.",
                     nearest->code, nm, bearingTo(nearest->x, nearest->y));
            pushToast("EMERGENCY DIVERT", message, 3);
            invalidate();
            return;
        }

        // REGENERATE: walk the filed route in order and report the next fix
        // still ahead of the aircraft, with its range and join heading. The
        // preview cursor is reset so the dashed line is redrawn from that fix.
        std::string token;
        const Aircraft* ac = selectedAircraft;
        auto flush = [&]() -> bool {
            if (token.empty()) return false;
            const std::string current = token;
            token.clear();
            for (int i = 0; i < mapdata::FIX_COUNT; ++i) {
                if (!mapdata::FIXES[i].id || current != mapdata::FIXES[i].id) continue;
                const auto& fix = mapdata::FIXES[i];
                const float dx = fix.x - (float)ac->x;
                const float dy = fix.y - (float)ac->y;
                const float nm = std::sqrt(dx * dx + dy * dy) / 33.0714286f;
                if (nm > 3.0f) {
                    char message[160];
                    snprintf(message, sizeof(message), "Route regenerated for %s · next %s · %.1f NM · HDG %03d.",
                             ac->callsign.c_str(), fix.id, nm, bearingTo(fix.x, fix.y));
                    toastMessage(message);
                    return true;
                }
                return false;
            }
            return false;
        };
        bool found = false;
        for (char c : upper(ac->route)) {
            if (std::isalnum((unsigned char)c)) {
                token.push_back(c);
            } else if (flush()) {
                found = true;
                break;
            }
        }
        if (!found && !ac->route.empty()) found = flush();
        if (!found) {
            toastMessage(ac->route.empty() ? ac->callsign + " has no filed route to regenerate."
                                           : "No upcoming fix is left on " + ac->callsign + "'s route.");
        }
        invalidate();
        return;
    }
}

void App::handleChar(wchar_t character) {
    if (searchOpen) {
        if (character == 8) {
            while (!searchQuery.empty() && ((unsigned char)searchQuery.back() & 0xC0) == 0x80) searchQuery.pop_back();
            if (!searchQuery.empty()) searchQuery.pop_back();
            searchIndex = 0;
            buildSearchResults();
        } else if (character == 27) {
            searchOpen = false;
        } else if (character >= 32 && character != 127 && searchQuery.size() < 64) {
            const std::string encoded = wideToUtf8(std::wstring(1, character));
            if (searchQuery.size() + encoded.size() <= 64) searchQuery += encoded;
            searchIndex = 0;
            buildSearchResults();
        }
        invalidate();
        return;
    }
    if (shortcutsOpen) {
        if (character == 27) shortcutsOpen = false;
        invalidate();
        return;
    }
    if (focusField == 0) {
        if (character == '?') {
            shortcutsOpen = true;
            invalidate();
        }
        return;
    }
    if (focusField == 24) {
        if (character == 8) {
            while (!notepadText.empty() && ((unsigned char)notepadText.back() & 0xC0) == 0x80) notepadText.pop_back();
            if (!notepadText.empty()) notepadText.pop_back();
        } else if (character == 13) {
            if (notepadText.size() < 4000) notepadText.push_back('\n');
        } else if (character >= 32 && !(character >= 0xD800 && character <= 0xDFFF)) {
            const std::string encoded = wideToUtf8(std::wstring(1, character));
            if (notepadText.size() + encoded.size() <= 4000) notepadText += encoded;
        }
        notepadFollow = true;
        invalidate();
        return;
    }
    if (focusField == 40) {
        // The ATC24Browser address bar is a native D2D field above WebView2.
        // It accepts a URL, a bare domain, or a search phrase; browseTo()
        // applies the same radar-domain guard as the page itself.
        if (character == 8) {
            if (!browserAddress.empty()) browserAddress.pop_back();
        } else if (character == 13) {
            browseTo(browserAddress);
            return;
        } else if (character == 27) {
            browserAddress = browser.url();
            browserAddressEditing = false;
            focusField = 0;
        } else if (character >= 32 && character != 127 && browserAddress.size() < 512) {
            browserAddress.push_back(character);
        }
        invalidate();
        return;
    }
    if (focusField == 20 && chatSending) return;
    if (focusField == 20) {
        if (character == 8) {
            while (!chatDraft.empty() && ((unsigned char)chatDraft.back() & 0xC0) == 0x80) chatDraft.pop_back();
            if (!chatDraft.empty()) chatDraft.pop_back();
        } else if (character == 13) {
            handleAction("chat:send");
        } else if (character == 27) {
            focusField = 0;
        } else if (character >= 32 && !(character >= 0xD800 && character <= 0xDFFF) &&
                   utf8ToWide(chatDraft).size() < 280) {
            chatDraft += wideToUtf8(std::wstring(1, character));
        }
        if (character != 13) invalidate();
        return;
    }
    if (focusField == 1 && character == 13) {
        // The website's callsign search submits on Enter; the FIND button and
        // Enter run the same path.
        handleAction("find:callsign");
        focusField = 0;
        invalidate();
        return;
    }
    std::string* target = nullptr;
    size_t limit = 40;
    if (focusField == 1) { target = &search; limit = 40; }
    else if (focusField == 2) { target = &atisSearch; limit = 40; }
    else if (focusField == 3) { target = &planIngameCallsign; limit = 24; }
    else if (focusField == 4) { target = &planCallsign; limit = 24; }
    else if (focusField == 5) { target = &planRobloxName; limit = 32; }
    else if (focusField == 6) { target = &planAircraft; limit = 32; }
    else if (focusField == 7) { target = &planFlightRules; limit = 3; }
    else if (focusField == 8) { target = &planLevel; limit = 12; }
    else if (focusField == 9) { target = &planDep; limit = 4; }
    else if (focusField == 10) { target = &planArr; limit = 4; }
    else if (focusField == 11) { target = &planDepRunway; limit = 4; }
    else if (focusField == 12) { target = &planArrRunway; limit = 4; }
    else if (focusField == 13) { target = &planFixQuery; limit = 12; }
    else if (focusField == 30) { target = &atisQnh; limit = 4; }
    else if (focusField == 20) { target = &chatDraft; limit = 280; }
    else if (focusField == 21) { target = &scratchpads[selected]; limit = 14; }
    else if (focusField == 22) { target = &panelOpsDrafts[selected].level; limit = 6; }
    else if (focusField == 23) { target = &panelOpsDrafts[selected].squawk; limit = 4; }
    else if (focusField == 31) { target = &panelOpsDrafts[selected].rwy; limit = 8; }
    else if (focusField == 32) { target = &panelOpsDrafts[selected].sid; limit = 12; }
    else if (focusField == 33) { target = &panelOpsDrafts[selected].stand; limit = 10; }
    else if (focusField == 34) { target = &panelOpsDrafts[selected].rmk; limit = 40; }
    else if (focusField == 43) { target = &extras.routeName; limit = 20; }
    else if (focusField == 44) { target = &extras.watchDraft; limit = 64; }
    else if (focusField == 45) { target = &extras.chartSearch; limit = 32; }
    if (!target) return;
    if (focusField == 20) chatError.clear();
    if (character == 8) {
        if (!target->empty()) target->pop_back();
        if (focusField == 30) regenerateAtis();
    } else if (character == 13) {
        if (focusField == 20) {
            handleAction("chat:send");
        } else if (focusField == 30) {
            regenerateAtis();
            focusField = 0;
        } else if (focusField == 44) {
            handleAction("radartools:watchtext:add");
        } else if ((focusField >= 22 && focusField <= 23) || (focusField >= 31 && focusField <= 34)) {
            savePanelOps();
            focusField = 0;
        } else {
            focusField = 0;
        }
    } else if (character == 27) {
        focusField = 0;
    } else if (character >= 32 && character < 127 && target->size() < limit) {
        char c = (char)character;
        if (focusField == 30 && !std::isdigit((unsigned char)c)) return;
        if (focusField >= 3 && focusField != 20) c = (char)std::toupper((unsigned char)c);
        if (focusField >= 3 && focusField != 20 &&
            !(std::isalnum((unsigned char)c) || c == ' ' || c == '-' || c == '.' || c == '/' ||
              (focusField == 44 && (c == '*' || c == ',')))) {
            return;
        }
        target->push_back(c);
        if (focusField == 30) regenerateAtis();
    }
    invalidate();
}

void App::handleKey(WPARAM key) {
    if (searchOpen) {
        if (key == VK_ESCAPE) { searchOpen = false; focusField = 0; invalidate(); }
        else if (key == VK_RETURN) { runSearchResult(searchIndex); }
        else if (key == VK_UP) {
            searchIndex = std::max(0, searchIndex - 1);
            invalidate();
        } else if (key == VK_DOWN) {
            searchIndex = std::min((int)searchActions.size() - 1, searchIndex + 1);
            if (searchIndex < 0) searchIndex = 0;
            invalidate();
        }
        return;
    }
    if (shortcutsOpen) {
        if (key == VK_ESCAPE) { shortcutsOpen = false; invalidate(); }
        return;
    }
    if (key == VK_ESCAPE && !emergencyModeItems.empty() && !emergencyModeDismissed) {
        dismissEmergencyMode();
        return;
    }
    if (key == VK_ESCAPE && extras.routeDrawing) {
        extras.routeDrawing = false;
        extras.routeDraft.clear();
        toastMessage("Route drawing cancelled.");
        invalidate();
        return;
    }
    if ((GetKeyState(VK_CONTROL) & 0x8000) != 0 && key == 'K') {
        handleAction("search:open");
        return;
    }
    // Reliable settings entry even if the bottom-right pill is covered.
    if (key == VK_F9) { handleAction("settings:open"); return; }
    if (focusField == 40) {
        if (key == VK_RETURN) {
            browseTo(browserAddress);
            return;
        }
        if (key == VK_ESCAPE) {
            browserAddress = browser.url();
            browserAddressEditing = false;
            focusField = 0;
            invalidate();
            return;
        }
        if (key == 'V' && (GetKeyState(VK_CONTROL) & 0x8000) != 0) {
            if (OpenClipboard(hwnd)) {
                if (HANDLE data = GetClipboardData(CF_UNICODETEXT)) {
                    if (const wchar_t* text = (const wchar_t*)GlobalLock(data)) {
                        for (size_t i = 0; text[i] && browserAddress.size() < 512; ++i) {
                            if (text[i] >= 32) browserAddress.push_back(text[i]);
                        }
                        GlobalUnlock(data);
                    }
                }
                CloseClipboard();
            }
            invalidate();
            return;
        }
    }
    if (focusField == 0 && pageOnly && key == 'R') {
        handleAction("nav:mode:radar");
        return;
    }
    if (focusField == 0) {
        if (key == VK_OEM_PLUS || key == VK_ADD) { zoomTo(steppedScopeRange(targetRange, 2.0f, true)); return; }
        if (key == VK_OEM_MINUS || key == VK_SUBTRACT) { zoomTo(steppedScopeRange(targetRange, 2.0f, false)); return; }
        if (key == VK_HOME) { panX = panY = 0.0f; panVelX = panVelY = 0.0f; zoomAnchorValid = false; zoomTo(20.0f); return; }
        if (key == VK_LEFT || key == VK_RIGHT || key == VK_UP || key == VK_DOWN) {
            const float step = 48.0f;
            if (key == VK_LEFT) panX += step;
            if (key == VK_RIGHT) panX -= step;
            if (key == VK_UP) panY += step;
            if (key == VK_DOWN) panY -= step;
            zoomAnchorValid = false;
            animationUntil = GetTickCount() + 120;
            invalidate();
            return;
        }
    }
    if (key == VK_ESCAPE) {
        // Escape closes the topmost transient surface, one step at a time,
        // exactly like the website's overlays and vector tool.
        if (!atisReportAirport.empty()) {
            atisReportAirport.clear();
            invalidate();
        } else if (focusField == 24) {
            focusField = 0;
            saveUiPrefs();
        } else if (focusField != 0) {
            focusField = 0;
        } else if (notepadOpen) {
            notepadOpen = false;
            saveUiPrefs();
        } else if (settingsOpen) {
            settingsOpen = false;
            settingsMenu.clear();
        } else if (airportMenu) {
            airportMenu = false;
        } else if (hdgAim) {
            hdgAim = false;
        } else if (hdgTool) {
            hdgTool = false;
        } else if (chatOpen) {
            chatOpen = false;
            saveUiPrefs();
        } else if (page == 22 && (pageOnly || split)) {
            handleAction("nav:radar");
            return;
        }
        invalidate();
        return;
    }
    if ((GetKeyState(VK_CONTROL) & 0x8000) != 0) {
        if (key == 'F') {
            focusField = 1;
            invalidate();
            return;
        }
        if (key == 'N') {
            handleAction("notepad:toggle");
            return;
        }
        if (key == 'G' || key == 'L') {
            chatOpen = true;
            chatLocal = key == 'L';
            scrollChat = 0.0f;
            focusField = 20;
            if (chatLocal) chatUnreadLocal = 0; else chatUnreadGlobal = 0;
            saveUiPrefs();
            invalidate();
            return;
        }
        if (key == 'M') {
            chatMuted = !chatMuted;
            saveUiPrefs();
            invalidate();
            return;
        }
    }
    if ((GetKeyState(VK_CONTROL) & 0x8000) != 0 && key == 'P') {
        predictedTrack = !predictedTrack;
        saveUiPrefs();
        toastMessage(predictedTrack ? "Predicted track on (2 min)" : "Predicted track off");
        invalidate();
        return;
    }
    if (key == VK_F5) {
        postCommand("status");
        postCommand("update:check");
        toastMessage("Refreshing feeds…");
    }
}

void App::zoomTo(float value, float anchorX, float anchorY) {
    // The fitted whole-map width is the zoom-out ceiling, like src/main.js.
    // Zooming in goes down to MIN_SCOPE_RANGE_NM for ground work; the old 1 NM
    // clamp in the projection cancelled the closer floor here, so the wheel
    // never reached the apron. The web scope keeps its one-NM limit.
    float maxRange = 60.0f;
    if (radarRect.valid()) {
        const float radius = std::min(radarRect.w, radarRect.h) * 0.44f;
        maxRange = std::max(3.0f, radius / SCOPE_NM_UNITS);
    }
    const float next = std::clamp(value, MIN_SCOPE_RANGE_NM, maxRange);
    if (anchorX < 0.0f || anchorY < 0.0f) {
        anchorX = radarRect.cx();
        anchorY = radarRect.cy();
    }
    if (radarRect.valid()) {
        const float radius = std::min(radarRect.w, radarRect.h) * 0.44f;
        const float scale = scopePixelsPerUnit(radius, range);
        if (scale > 0.0f) {
            zoomAnchorX = anchorX;
            zoomAnchorY = anchorY;
            zoomWorldX = (anchorX - (radarRect.cx() + panX)) / scale;
            zoomWorldY = (anchorY - (radarRect.cy() + panY)) / scale;
            zoomAnchorValid = true;
        }
    }
    targetRange = next;
    animationUntil = GetTickCount() + 800;
    invalidate();
}

void App::wheel(float delta, float x, float y) {
    if (notepadOpen && notepadRect.contains(x, y)) {
        const float maxScroll = std::max(0.0f, notepadContentH - notepadRect.h + 16.0f);
        notepadScroll = std::clamp(notepadScroll - delta / 120.0f * 42.0f, 0.0f, maxScroll);
        notepadFollow = notepadScroll >= maxScroll - 0.5f;
        invalidate();
        return;
    }
    // The settings overlay owns the wheel while it is open. The website's
    // #settings-overlay scrolls its own body, so a pointer a few pixels outside
    // the panel (or over the header it is anchored to) still scrolls instead of
    // falling through and changing the scope range.
    if (settingsOpen) {
        const float maxScroll = std::max(0.0f, settingsContentH - settingsPanelRect.h + 28.0f);
        scrollSettingsTarget = std::clamp(scrollSettingsTarget - delta / 120.0f * 64.0f, 0.0f, maxScroll);
        animationUntil = GetTickCount() + 500;
        invalidate();
        return;
    }
    if (chatOpen && chatListRect.contains(x, y)) {
        const float maxScroll = std::max(0.0f, chatContentH - chatListRect.h);
        scrollChat = std::clamp(scrollChat - delta / 120.0f * 48.0f, 0.0f, maxScroll);
        invalidate();
        return;
    }
    if (page == 22 && (pageOnly || split) && layoutRect.contains(x, y)) {
        const LayoutAirport* layout = findAirportLayout(airport);
        if (!layout || layoutViewW <= 0.0f) return;
        const float factor = delta > 0.0f ? 1.1f : 0.9f;
        const float nextW = layoutViewW * factor;
        if (nextW < layout->viewW * 0.18f || nextW > layout->viewW * 9.0f) return;
        const float scale = std::min(layoutRect.w / std::max(0.001f, layoutViewW),
                                     layoutRect.h / std::max(0.001f, layoutViewH));
        const float rad = -layout->rotation * 3.14159265f / 180.0f;
        const float dx = (x - layoutRect.cx()) / std::max(0.001f, scale);
        const float dy = (y - layoutRect.cy()) / std::max(0.001f, scale);
        const float cx = layoutViewX + layoutViewW * 0.5f;
        const float cy = layoutViewY + layoutViewH * 0.5f;
        const float wx = cx + dx * std::cos(rad) - dy * std::sin(rad);
        const float wy = cy + dx * std::sin(rad) + dy * std::cos(rad);
        layoutViewW = nextW;
        layoutViewH = nextW * (layout->viewH / std::max(0.001f, layout->viewW));
        const float ndx = dx * factor;
        const float ndy = dy * factor;
        const float newCx = wx - (ndx * std::cos(rad) - ndy * std::sin(rad));
        const float newCy = wy - (ndx * std::sin(rad) + ndy * std::cos(rad));
        layoutViewX = newCx - layoutViewW * 0.5f;
        layoutViewY = newCy - layoutViewH * 0.5f;
        invalidate();
        return;
    }
    if (page == 14 && (pageOnly || (split && x > splitterRect.x)) && contentRect.contains(x, y)) {
        const float maxScroll = std::max(0.0f, settingsContentH - contentRect.h + 16.0f);
        scrollSettingsTarget = std::clamp(scrollSettingsTarget - delta / 120.0f * 64.0f, 0.0f, maxScroll);
        animationUntil = GetTickCount() + 500;
        invalidate();
        return;
    }
    if (!selected.empty() && aircraftPanelRect.contains(x, y)) {
        // Match drawAircraftPanel exactly so the last row is reachable.
        const float maxScroll = std::max(0.0f, aircraftPanelContentH - (aircraftPanelRect.h - 28.0f));
        scrollAircraftTarget = std::clamp(scrollAircraftTarget - delta / 120.0f * 64.0f, 0.0f, maxScroll);
        animationUntil = GetTickCount() + 500;
        invalidate();
        return;
    }
    // The fixed board columns overflow sideways instead of shrinking, like
    // the website's overflow-x: auto overlays. Shift+wheel moves that axis.
    if (page == 1 && GetKeyState(VK_SHIFT) < 0 && contentRect.contains(x, y)) {
        const float amount = -delta / 120.0f * 64.0f;
        scrollBoardX = std::max(0.0f, scrollBoardX + amount);
        invalidate();
        return;
    }
    if (split && x > splitterRect.x && y > contentRect.y) {
        float amount = -delta / 120.0f * 64.0f;
        if (page == 0) scrollAtis = std::max(0.0f, scrollAtis + amount);
        else if (page == 1) scrollBoard = std::max(0.0f, scrollBoard + amount);
        else if (page == 4) scrollReplay = std::max(0.0f, scrollReplay + amount);
        else if (page == 3) scrollPlanner = std::max(0.0f, scrollPlanner + amount);
        else if (page == 5) scrollStatus = std::max(0.0f, scrollStatus + amount);
        else if (page == 6) scrollGuide = std::max(0.0f, scrollGuide + amount);
        else if (page == 7) scrollUpdates = std::max(0.0f, scrollUpdates + amount);
        else if (page == 16) scrollRadarTools = std::max(0.0f, scrollRadarTools + amount);
        else if (page == 11) extras.scrollRoutes = std::max(0.0f, extras.scrollRoutes - amount / 64.0f);
        invalidate();
    } else if (radarRect.contains(x, y)) {
        // The website applies a fixed 10% step per notch (main.js wheel:
        // 1 - zoomIntensity for wheel-up, 1 + zoomIntensity for wheel-down).
        // The native scope used a flat 2 NM step, so one notch moved the view
        // by a different amount at every range and never felt like the browser.
        wheelAccum += delta / 120.0f;
        if (std::fabs(wheelAccum) >= 0.10f) {
            const float factor = wheelAccum > 0.0f ? 0.9f : 1.1f;
            zoomTo(targetRange * factor, x, y);
            wheelAccum = 0.0f;
        }
    }
}

void App::togglePinnedAt(float x, float y) {
    for (auto it = pinHits.rbegin(); it != pinHits.rend(); ++it) {
        if (!it->rect.contains(x, y)) continue;
        if (it->id.rfind("pin:", 0) != 0) return;
        const std::string key = it->id.substr(4);
        if (pinned.count(key)) {
            pinned.erase(key);
        } else {
            pinned.insert(key);
        }
        invalidate();
        return;
    }
}

// 8.7.5: data-block dragging. The block is kept as a screen-pixel offset from
// its own aircraft, so it follows the target while the scope is panned or
// zoomed, and the automatic layout treats it as locked (the website's
// dataset.userOffset rule).
void App::beginLabelDrag(const std::string& key, float x, float y) {
    if (key.empty()) return;
    auto placement = autoLabelPlacements.find(key);
    if (placement == autoLabelPlacements.end()) return;
    labelDrag.active = true;
    labelDrag.key = key;
    labelDrag.startMouseX = x;
    labelDrag.startMouseY = y;
    labelDrag.startDX = placement->second.drawDX;
    labelDrag.startDY = placement->second.drawDY;
    labelDrag.moved = false;
}

void App::dragLabelTo(float x, float y) {
    if (!labelDrag.active) return;
    // A press that stays within a few pixels is a click, not a drag. Moving the
    // offset only after the threshold means a shaky click cannot lock the tag
    // away from its automatic place.
    // The same 5 px the window uses to tell a click from a scope drag.
    if (std::abs(x - labelDrag.startMouseX) + std::abs(y - labelDrag.startMouseY) <= 5.0f) return;
    labelDrag.moved = true;
    userLabelOffsets[labelDrag.key] = {
        labelDrag.startDX + (x - labelDrag.startMouseX),
        labelDrag.startDY + (y - labelDrag.startMouseY),
    };
    invalidate();
}

void App::finishLabelDrag() {
    if (!labelDrag.active) return;
    const bool moved = labelDrag.moved;
    const std::string key = labelDrag.key;
    labelDrag = LabelDragState{};
    if (!moved) {
        // A press that never moved the tag is the website's tag click: open
        // the aircraft panel, exactly as clicking the symbol does.
        handleAction("ac:" + key);
        return;
    }
    invalidate();
}

void App::resetLabelLayout() {
    userLabelOffsets.clear();
    autoLabelPlacements.clear();
    labelDrag = LabelDragState{};
    invalidate();
}

void App::regenerateAtis() {
    auto snap = snapshot();
    std::string letter;
    for (const auto& report : snap->atis) {
        if (report.airport == airport && !report.letter.empty()) { letter = report.letter; break; }
    }
    char code = 'A';
    if (!letter.empty()) {
        const char current = (char)std::toupper((unsigned char)letter[0]);
        if (current >= 'A' && current <= 'Z') code = (char)('A' + (current - 'A' + 1) % 26);
    }
    std::string qnh;
    for (unsigned char c : atisQnh) if (std::isdigit(c) && qnh.size() < 4) qnh.push_back((char)c);
    if (qnh.empty()) qnh = "1013";
    auto joinRunways = [](const std::vector<std::string>& list) {
        std::string out;
        for (const auto& runway : list) {
            if (!out.empty()) out += ' ';
            out += runway;
        }
        return out;
    };
    int windDir = 0, windSpd = 0;
    const bool hasWind = atisWindFor(*snap, airport, windDir, windSpd);
    wchar_t wind[16];
    swprintf(wind, 16, L"%03d/%02d", hasWind ? windDir : 0, hasWind ? windSpd : 0);
    SYSTEMTIME utc{}; GetSystemTime(&utc);
    wchar_t clock[16];
    swprintf(clock, 16, L"%02u%02uz", utc.wHour, utc.wMinute);
    const AirportPoint* field = findAirport(airport);
    const std::string fieldName = field && field->name ? upper(field->name) : airport;
    const std::string dep = joinRunways(atisDepRunways);
    const std::string arr = joinRunways(atisArrRunways);
    const std::string chartPath = atisChartsPath(airport);
    const std::string charts = atisChartsOfficial && !chartPath.empty()
        ? "https://github.com/Treelon/ptfs-charts/tree/main/" + chartPath : std::string();
    const std::string info(1, code);
    atisGenerated =
        airport + " ATIS INFO " + info + " TIME " + wideToUtf8(clock) + "\r\n" +
        "DEP RWY " + dep + " ARR RWY " + arr + "\r\n" +
        wideToUtf8(wind) + " 9999 OVC045 00/06 Q" + qnh + "\r\n" +
        "ACKNOWLEDGE RECEIPT OF INFORMATION " + info + "\r\n" +
        "AND ADVISE AFCT TYPE ON FIRST CONTACT WITH " + fieldName + "\r\n" +
        "END OF INFORMATION " + info + "\r\n\r\n" +
        "Charts Link: " + charts;
    atisCommand = "/updateatis airport: " + airport + " arr_rwys: " + arr +
        " dep_rwys: " + dep + " qnh: " + qnh + " chart_link: " + charts;
    atisGeneratedAirport = airport;
}

void App::usePublishedAtis() {
    auto snap = snapshot();
    const AtisReport* current = nullptr;
    for (const auto& report : snap->atis) {
        if (report.airport == airport) { current = &report; break; }
    }
    if (!current) {
        toastMessage("No published ATIS for " + airport + " to load.");
        return;
    }
    const std::string raw = atisReportText(*current);
    std::vector<std::string> arrival = atisRunwaysIn(atisRunwaySection(raw, true));
    if (arrival.empty()) arrival = atisRunwaysIn(atisRunwaySection(raw, false));
    std::vector<std::string> departure = atisRunwaysIn(atisRunwaySection(raw, false));
    if (!arrival.empty()) atisArrRunways = arrival;
    if (!departure.empty()) atisDepRunways = departure;
    static const std::regex qnhPattern("Q(?:NH)?\\s*(\\d{3,4})", std::regex::icase);
    std::smatch match;
    if (std::regex_search(raw, match, qnhPattern) && match.size() > 1) atisQnh = match[1].str();
    regenerateAtis();
    toastMessage("Published ATIS loaded into the generator.");
}

void App::savePanelOps() {
    if (selected.empty()) return;
    auto snap = snapshot();
    auto found = std::find_if(snap->aircraft.begin(), snap->aircraft.end(), [&](const Aircraft& ac) {
        return ac.key == selected || ac.callsign == selected;
    });
    Aircraft boardOnly;
    const Aircraft* target = found != snap->aircraft.end() ? &*found : nullptr;
    if (!target && boardSelection &&
        (boardSelection->key == selected || boardSelection->callsign == selected)) {
        target = &*boardSelection;
    }
    if (!target) {
        // A filed-only row clicked on the board has no live Aircraft entry.
        // Rebuild the same minimal target here if the panel was opened from a
        // stale snapshot; the server still owns the actual strip.
        const std::string wanted = atc::boardKey(selected);
        if (wanted.empty()) return;
        for (const auto& row : snap->board) {
            if (atc::boardKey(row.callsign) != wanted) continue;
            boardOnly.key = wanted;
            boardOnly.callsign = row.callsign;
            boardOnly.filedCallsign = row.callsign;
            boardOnly.type = row.aircraft;
            boardOnly.dep = row.dep;
            boardOnly.arr = row.arr;
            boardOnly.route = row.route;
            boardOnly.rules = row.rules;
            boardOnly.player = row.player;
            boardOnly.level = row.level;
            boardOnly.boardOnly = true;
            boardSelection = boardOnly;
            target = &*boardSelection;
            break;
        }
    }
    if (!target) return;
    const std::string key = atc::boardKey(target->key.empty() ? target->callsign : target->key);
    if (key.empty()) return;
    auto draft = panelOpsDrafts.find(selected);
    PanelOpsDraft values;
    if (draft != panelOpsDrafts.end()) values = draft->second;
    auto record = snap->flightBoard.find(key);
    const bool wasEmergency = target->emergency ||
        (record != snap->flightBoard.end() && record->second.squawk == "7700");
    if (record != snap->flightBoard.end()) {
        if (draft == panelOpsDrafts.end()) {
            values.level = record->second.fl;
            values.squawk = record->second.squawk;
            values.rwy = record->second.rwy;
            values.sid = record->second.sid;
            values.stand = record->second.stand;
            values.rmk = record->second.rmk;
            values.cleared = record->second.cleared == "1";
        }
    }
    auto clean = [](std::string value) {
        std::string out;
        for (unsigned char c : value) {
            if (c == '|') continue;
            out.push_back((char)std::toupper(c));
        }
        return trim(out);
    };
    const std::string squawk = clean(values.squawk);
    const bool wantsEmergency = squawk == "7700";
    const std::string emergencyCallsign = target->callsign.empty() ? key : target->callsign;
    if (wantsEmergency && !wasEmergency) {
        // src/chat.js confirmEmergency(): publishing 7700 is global, so the
        // first SAVE arms it and a second SAVE within 15 s confirms it.
        const DWORD now = GetTickCount();
        if (emergencyArmKey != key || now > emergencyArmUntil) {
            emergencyArmKey = key;
            emergencyArmUntil = now + 15000;
            toastMessage("7700 is published on every radar. Press SAVE again to confirm for " +
                         emergencyCallsign + ".");
            invalidate();
            return;
        }
        emergencyArmKey.clear();
        emergencyArmUntil = 0;
        // The controller who published it should not hear their own siren;
        // the website adds the callsign to state.seenEmergencies the same way.
        emergencySeen[target->key.empty() ? key : target->key] = true;
        postCommand("emergency:" + emergencyCallsign + ":1");
    } else if (!wantsEmergency && wasEmergency) {
        postCommand("emergency:" + emergencyCallsign + ":0");
    }
    postCommand("flightops:" + key + "|" + clean(values.level) + "|" + squawk + "|" +
                target->dep + "|" + target->arr + "|" + clean(values.rwy) + "|" + clean(values.sid) +
                "|" + clean(values.stand) + "|" + clean(values.rmk) + "|" +
                (values.cleared ? "1" : "") + "|" + clean(target->type));
    toastMessage(wantsEmergency && !wasEmergency
        ? "Publishing 7700 for " + emergencyCallsign + " and saving the strip…"
        : "Saving the shared flight strip…");
}

std::vector<std::string> App::panelPhrases(const Aircraft& ac) {
    std::vector<std::string> phrases;
    const std::string callsign = ac.callsign.empty() ? ac.key : ac.callsign;
    if (callsign.empty()) return phrases;
    wchar_t altitude[32];
    swprintf(altitude, 32, L"%d", ac.altitude);
    wchar_t heading[16];
    swprintf(heading, 16, L"%03d", ac.heading);
    const std::string alt = wideToUtf8(altitude);
    const std::string hdg = wideToUtf8(heading);

    phrases.push_back(callsign + ", radar contact, maintain " + alt + " feet.");
    phrases.push_back(callsign + ", turn heading " + hdg + ", maintain " + alt + " feet.");
    phrases.push_back(callsign + ", speed " + std::to_string(ac.speed) + " knots.");

    std::string runway = approachRunway;
    if (runway.empty() && !ac.arr.empty()) {
        const auto* field = runwaydata::findAirport(ac.arr.c_str());
        if (field && field->count > 0) runway = field->runways[0];
    }
    if (!runway.empty()) phrases.push_back(callsign + ", expect runway " + runway + ".");

    auto board = snapshot();
    const auto record = board->flightBoard.find(atc::boardKey(ac.key));
    if (record != board->flightBoard.end() && !record->second.squawk.empty()) {
        phrases.push_back(callsign + ", squawk " + record->second.squawk + ", ident.");
    } else if (!ac.squawk.empty()) {
        phrases.push_back(callsign + ", squawk " + ac.squawk + ", ident.");
    }
    return phrases;
}

void App::copyPanelPhrase(int index) {
    auto snap = snapshot();
    auto found = std::find_if(snap->aircraft.begin(), snap->aircraft.end(), [&](const Aircraft& ac) {
        return ac.key == selected || ac.callsign == selected;
    });
    if (found == snap->aircraft.end()) return;
    auto phrases = panelPhrases(*found);
    if (index < 0 || index >= (int)phrases.size()) return;
    copyToClipboard(utf8ToWide(phrases[(size_t)index]));
    toastMessage("Phrase copied: " + phrases[(size_t)index]);
}

namespace {
LRESULT CALLBACK windowProc(HWND hwnd, UINT message, WPARAM wParam, LPARAM lParam) {
    App* app = g_app;
    if (app && app->taskbarCreatedMessage != 0 && message == app->taskbarCreatedMessage) {
        // Explorer restarted: put the tray icon back so balloons keep working.
        app->initNotifications();
        return 0;
    }
    switch (message) {
        case WM_APP_BROWSER_RESTART: {
            auto* url = reinterpret_cast<std::wstring*>(lParam);
            if (app && url) {
                // A connection-level failure leaves the browser process holding
                // the old proxy/DNS state; rebuild it and retry after the
                // NavigationCompleted callback has returned. Ignore a queued
                // recovery if a later navigation already succeeded.
                if (app->browser.navigationFailed() && app->browser.failedUrl() == *url) {
                    app->browser.restartTo(*url);
                    app->invalidate();
                }
                delete url;
            }
            return 0;
        }
        case WM_APP_BROWSER_BLOCK:
        case WM_APP_BROWSER_INVALID: {
            auto* url = reinterpret_cast<std::wstring*>(lParam);
            if (app && url) {
                app->browserAddress = *url;
                app->browserAddressEditing = false;
                app->focusField = 0;
                if (message == WM_APP_BROWSER_INVALID) {
                    app->browser.showBlocked(*url, L"Only HTTP and HTTPS addresses can be opened in ATC24Browser.");
                } else {
                    app->browser.showBlocked(*url);
                }
                app->invalidate();
            }
            delete url;
            return 0;
        }
        case WM_APP_BROWSER_FOCUS:
            if (app) {
                app->focusField = 0;
                app->browserAddressEditing = false;
                app->invalidate();
            }
            return 0;
        case WM_APP_BROWSER_READY:
            if (app) {
                // The shared ground page has installed its message listener.
                // Reset the throttle so the next draw pushes the current
                // snapshot immediately instead of waiting for a data change.
                app->groundTrafficDataAt = -1;
                app->groundTrafficPushAt = 0;
                app->groundTrafficPageActive = false;
                app->invalidate();
            }
            return 0;
        case WM_APP_BROWSER_CLOSE:
            if (app) {
                if (app->page == 22 && (app->pageOnly || app->split)) {
                    app->handleAction("nav:radar");
                } else {
                    app->browserViewRect = {};
                    app->invalidate();
                }
                // Reset the one-message latch after every close so reopening
                // the split and pressing CLOSE/Esc works again.
                app->browser.resetGroundClose();
            }
            return 0;
        case WM_NCCALCSIZE:
            if (wParam == TRUE) return 0;
            break;
        case WM_NCHITTEST: {
            if (!app) break;
            POINT cursor{GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam)};
            POINT gearClient = cursor; ScreenToClient(hwnd, &gearClient);
            const float gearScale = app->ui.scale() > 0.0f ? app->ui.scale() : 1.0f;
            if (app->settingsGearRect.contains((float)gearClient.x / gearScale,
                                               (float)gearClient.y / gearScale)) return HTCLIENT;
            RECT window{};
            GetWindowRect(hwnd, &window);
            const int border = 6;
            bool left = cursor.x < window.left + border;
            bool right = cursor.x >= window.right - border;
            bool top = cursor.y < window.top + border;
            bool bottom = cursor.y >= window.bottom - border;
            if (top && left) return HTTOPLEFT;
            if (top && right) return HTTOPRIGHT;
            if (bottom && left) return HTBOTTOMLEFT;
            if (bottom && right) return HTBOTTOMRIGHT;
            if (left) return HTLEFT;
            if (right) return HTRIGHT;
            if (top) return HTTOP;
            if (bottom) return HTBOTTOM;
            return HTCLIENT;
        }
        case WM_GETMINMAXINFO: {
            MINMAXINFO* info = (MINMAXINFO*)lParam;
            UINT dpi = GetDpiForWindow(hwnd);
            if (dpi == 0) dpi = 96;
            info->ptMinTrackSize.x = MulDiv(1100, dpi, 96);
            info->ptMinTrackSize.y = MulDiv(700, dpi, 96);
            return 0;
        }
        case WM_DPICHANGED: {
            const RECT* suggested = (const RECT*)lParam;
            if (suggested) {
                SetWindowPos(hwnd, nullptr, suggested->left, suggested->top,
                             suggested->right - suggested->left, suggested->bottom - suggested->top,
                             SWP_NOZORDER | SWP_NOACTIVATE);
            }
            if (app) {
                RECT client{};
                GetClientRect(hwnd, &client);
                app->ui.resize((UINT)(client.right - client.left), (UINT)(client.bottom - client.top));
                app->invalidate();
            }
            return 0;
        }
        case WM_SIZE:
            if (app) {
                app->ui.resize(LOWORD(lParam), HIWORD(lParam));
                app->invalidate();
            }
            return 0;
        case WM_PAINT: {
            PAINTSTRUCT paint{};
            HDC dc = BeginPaint(hwnd, &paint);
            (void)dc;
            if (app && app->ui.begin()) {
                app->draw();
                app->ui.end();
            }
            EndPaint(hwnd, &paint);
            return 0;
        }
        case WM_ERASEBKGND:
            return 1;
        case WM_TIMER:
            if (app && wParam == TIMER_TICK) app->tick();
            else if (app && wParam == TIMER_FRAME) app->frame();
            return 0;
        case WM_MOUSEMOVE: {
            if (!app) break;
            const float s = app->ui.scale() > 0.0f ? app->ui.scale() : 1.0f;
            app->mouseX = (float)GET_X_LPARAM(lParam) / s;
            app->mouseY = (float)GET_Y_LPARAM(lParam) / s;
            if (app->layoutDragging) {
                const LayoutAirport* layout = findAirportLayout(app->airport);
                const float scale = layout ? std::min(app->layoutRect.w / std::max(0.001f, app->layoutViewW),
                                                      app->layoutRect.h / std::max(0.001f, app->layoutViewH)) : 0.0f;
                if (layout && scale > 0.0f) {
                    const float dx = (app->mouseX - app->layoutDragX) / scale;
                    const float dy = (app->mouseY - app->layoutDragY) / scale;
                    const float rad = -layout->rotation * 3.14159265f / 180.0f;
                    app->layoutViewX -= dx * std::cos(rad) - dy * std::sin(rad);
                    app->layoutViewY -= dx * std::sin(rad) + dy * std::cos(rad);
                    app->layoutDragX = app->mouseX;
                    app->layoutDragY = app->mouseY;
                    app->invalidate();
                    UpdateWindow(hwnd);
                }
                return 0;
            }
            if (app->labelDrag.active && app->mouseDown) {
                app->dragLabelTo(app->mouseX, app->mouseY);
                return 0;
            }
            if (app->draggingSettingsScroll) {
                const float maxScroll = std::max(0.0f, app->settingsContentH - app->settingsPanelRect.h + 28.0f);
                const float t = std::clamp((app->mouseY - app->settingsScrollTrack.y) / std::max(1.0f, app->settingsScrollTrack.h), 0.0f, 1.0f);
                app->scrollSettings = t * maxScroll;
                app->scrollSettingsTarget = app->scrollSettings;
                app->invalidate();
            } else if (app->draggingSplit) {
                float ratio = (app->mouseX - app->contentRect.x) / std::max(1.0f, app->contentRect.w);
                app->splitRatio = std::clamp(ratio, 0.22f, 0.68f);
                app->invalidate();
            } else if (app->mouseDown && !app->draggingSlider.empty()) {
                app->handleAction(app->draggingSlider);
            } else if (app->mouseDown && app->draggingRadar) {
                float dx = app->mouseX - app->downX;
                float dy = app->mouseY - app->downY;
                if (std::abs(dx) + std::abs(dy) > 4) {
                    const DWORD now = GetTickCount();
                    const float dt = (float)std::max<DWORD>(1, now - app->panLastAt);
                    app->panVelX = app->panVelX * 0.55f + (dx * 16.0f / dt) * 0.45f;
                    app->panVelY = app->panVelY * 0.55f + (dy * 16.0f / dt) * 0.45f;
                    app->panLastAt = now;
                    app->panX += dx;
                    app->panY += dy;
                    app->downX = app->mouseX;
                    app->downY = app->mouseY;
                    app->invalidate();
                    // Force the scope frame out now. A stream of mouse moves
                    // can otherwise starve the low-priority WM_PAINT and make
                    // the pane being dragged look frozen.
                    UpdateWindow(hwnd);
                }
            } else {
                app->invalidate();
            }
            return 0;
        }
        case WM_LBUTTONDBLCLK: {
            if (!app) break;
            const float s = app->ui.scale() > 0.0f ? app->ui.scale() : 1.0f;
            const float x = (float)GET_X_LPARAM(lParam) / s;
            const float y = (float)GET_Y_LPARAM(lParam) / s;
            bool onAircraft = false;
            for (const auto& hit : app->hits) {
                if (hit.rect.contains(x, y) &&
                    (hit.id.rfind("ac:", 0) == 0 || hit.id.rfind("label:", 0) == 0)) {
                    onAircraft = true;
                    break;
                }
            }
            if (!onAircraft && app->radarRect.contains(x, y)) {
                // Website behaviour: two clicks on the scope close the aircraft
                // panel. A single click must never do it (it is how the scope
                // is panned). With no panel open the old double-click zoom
                // reset is kept.
                if (!app->selected.empty()) {
                    app->handleAction("ac:close");
                } else {
                    app->panX = app->panY = 0.0f;
                    app->panVelX = app->panVelY = 0.0f;
                    app->zoomAnchorValid = false;
                    app->zoomTo(20.0f);
                }
            }
            return 0;
        }
        case WM_LBUTTONDOWN: {
            if (!app) break;
            // A click on the native toolbar must take keyboard focus back from
            // the WebView2 child, or the address field would draw a caret but
            // never receive WM_CHAR.
            SetFocus(hwnd);
            const float s = app->ui.scale() > 0.0f ? app->ui.scale() : 1.0f;
            app->mouseDown = true;
            app->downX = (float)GET_X_LPARAM(lParam) / s;
            app->downY = (float)GET_Y_LPARAM(lParam) / s;
            app->mouseX = app->downX;
            app->mouseY = app->downY;
            if (app->extras.routeDrawing && app->radarRect.contains(app->mouseX, app->mouseY)) {
                // A data block owns its click, like the website: drawing only
                // appends on empty map. Otherwise a route would steal selection.
                bool onAircraft = false;
                for (const auto& hit : app->hits) {
                    if (hit.rect.contains(app->mouseX, app->mouseY) && hit.id.rfind("ac:", 0) == 0) {
                        onAircraft = true;
                        break;
                    }
                }
                double wx = 0.0, wy = 0.0;
                if (!onAircraft && app->scopeToWorld(app->mouseX, app->mouseY, wx, wy) && app->extras.routeDraft.size() < 64) {
                    app->extras.routeDraft.push_back({(float)wx, (float)wy});
                    app->toastMessage(std::to_string(app->extras.routeDraft.size()) + " point(s) - FINISH on the Centre page to save.");
                    app->invalidate();
                    return 0;
                }
            }
            if (app->page == 22 && app->layoutRect.contains(app->mouseX, app->mouseY)) {
                app->layoutDragging = true;
                app->layoutDragX = app->mouseX;
                app->layoutDragY = app->mouseY;
                app->panVelX = app->panVelY = 0.0f;
                SetCapture(hwnd);
                return 0;
            }
            if (app->settingsGearRect.contains(app->mouseX, app->mouseY)) {
                app->settingsGearPressed = true;
                app->handleAction("settings:open");
                return 0;
            }
            if (app->splitterRect.contains(app->mouseX, app->mouseY)) {
                app->draggingSplit = true;
                SetCapture(hwnd);
                return 0;
            }
            for (auto it = app->hits.rbegin(); it != app->hits.rend(); ++it) {
                if (!it->rect.contains(app->mouseX, app->mouseY) || it->id != "settings:scroll") continue;
                app->draggingSettingsScroll = true;
                const float maxScroll = std::max(0.0f, app->settingsContentH - app->settingsPanelRect.h + 28.0f);
                const float t = std::clamp((app->mouseY - app->settingsScrollTrack.y) / std::max(1.0f, app->settingsScrollTrack.h), 0.0f, 1.0f);
                app->scrollSettings = t * maxScroll;
                app->scrollSettingsTarget = app->scrollSettings;
                SetCapture(hwnd);
                app->invalidate();
                return 0;
            }
            for (auto it = app->hits.rbegin(); it != app->hits.rend(); ++it) {
                if (it->rect.contains(app->mouseX, app->mouseY) && it->id.rfind("settings:slide:", 0) == 0) {
                    app->draggingSlider = it->id;
                    app->handleAction(it->id);
                    SetCapture(hwnd);
                    return 0;
                }
            }
            // A press on a data block starts a tag drag, not a scope pan.
            // With an overlay open the block underneath is not a target.
            if (!app->settingsOpen && !app->notepadOpen &&
                !app->chatPanelRect.contains(app->mouseX, app->mouseY) &&
                !app->chatToggleRect.contains(app->mouseX, app->mouseY)) {
                for (auto it = app->hits.rbegin(); it != app->hits.rend(); ++it) {
                    if (!it->rect.contains(app->mouseX, app->mouseY) || it->id.rfind("label:", 0) != 0) continue;
                    app->beginLabelDrag(it->id.substr(6), app->mouseX, app->mouseY);
                    if (app->labelDrag.active) {
                        SetCapture(hwnd);
                        app->invalidate();
                        return 0;
                    }
                }
            }
            bool control = false;
            for (const auto& hit : app->hits) {
                if (hit.rect.contains(app->mouseX, app->mouseY) &&
                    (hit.id.rfind("window:", 0) == 0 || hit.id.rfind("field:", 0) == 0 ||
                     hit.id.rfind("disabled:", 0) == 0 || hit.id == "nav:account" ||
                     hit.id == "signin" || hit.id == "settings:open")) {
                    control = true;
                    break;
                }
            }
            if (!control && app->mouseY < 58 && app->mouseX < (float)app->ui.width() - 146) {
                ReleaseCapture();
                SendMessageW(hwnd, WM_NCLBUTTONDOWN, HTCAPTION, 0);
                return 0;
            }
            if (app->radarRect.contains(app->mouseX, app->mouseY) &&
                !app->chatPanelRect.contains(app->mouseX, app->mouseY) &&
                !app->chatToggleRect.contains(app->mouseX, app->mouseY)) {
                app->draggingRadar = true;
                app->zoomAnchorValid = false;
                app->panVelX = app->panVelY = 0.0f;
                app->panLastAt = GetTickCount();
                SetCapture(hwnd);
            }
            return 0;
        }
        case WM_LBUTTONUP: {
            if (!app) break;
            const float s = app->ui.scale() > 0.0f ? app->ui.scale() : 1.0f;
            float x = (float)GET_X_LPARAM(lParam) / s;
            float y = (float)GET_Y_LPARAM(lParam) / s;
            bool moved = std::abs(x - app->downX) + std::abs(y - app->downY) > 5;
            if (app->layoutDragging) {
                app->layoutDragging = false;
                app->mouseDown = false;
                ReleaseCapture();
                app->invalidate();
                return 0;
            }
            if (app->labelDrag.active) {
                app->finishLabelDrag();
                app->mouseDown = false;
                ReleaseCapture();
                app->invalidate();
                return 0;
            }
            bool wasGear = app->settingsGearPressed;
            app->settingsGearPressed = false;
            bool wasSplit = app->draggingSplit;
            bool wasScroll = app->draggingSettingsScroll;
            bool wasRadar = app->draggingRadar;
            app->draggingSplit = false;
            app->draggingSettingsScroll = false;
            app->draggingRadar = false;
            app->draggingSlider.clear();
            app->mouseDown = false;
            ReleaseCapture();
            if (wasSplit) app->saveUiPrefs();
            if (wasRadar && !moved) app->panVelX = app->panVelY = 0.0f;
            if (!wasSplit && !wasScroll && !wasGear && !moved) {
                std::string action;
                for (auto it = app->hits.rbegin(); it != app->hits.rend(); ++it) {
                    if (it->rect.contains(x, y)) {
                        action = it->id;
                        break;
                    }
                }
                if (action.empty() && wasRadar &&
                    !app->aircraftPanelRect.contains(x, y)) {
                    // Last resort: a short click next to the planform still
                    // selects it. A tag can be missing (a dimmed search hit, a
                    // block that could not be placed) while the symbol is on
                    // the scope, and a click on a visible aircraft must never
                    // do nothing.
                    float best = 28.0f;
                    std::string nearest; // `near` is a Windows macro
                    for (const auto& hit : app->hits) {
                        if (hit.id.rfind("ac:", 0) != 0) continue;
                        const float dx = x - (hit.rect.x + hit.rect.w * 0.5f);
                        const float dy = y - (hit.rect.y + hit.rect.h * 0.5f);
                        const float d = std::sqrt(dx * dx + dy * dy);
                        if (d < best) { best = d; nearest = hit.id; }
                    }
                    if (!nearest.empty()) action = nearest;
                }
                if (!action.empty()) {
                    app->lastClickX = x;
                    app->lastClickY = y;
                    app->handleAction(action);
                } else if (wasRadar && app->hdgTool && !app->selected.empty()) {
                    // Keep the vector-to-point tool working. Every other
                    // empty single click does nothing: the panel now closes on
                    // a double click, not on one stray click.
                    app->handleAction("ac:clear");
                }
            }
            app->invalidate();
            return 0;
        }
        case WM_MBUTTONDOWN: {
            if (!app) break;
            const float s = app->ui.scale() > 0.0f ? app->ui.scale() : 1.0f;
            app->togglePinnedAt((float)GET_X_LPARAM(lParam) / s, (float)GET_Y_LPARAM(lParam) / s);
            return 0;
        }
        case WM_MOUSEWHEEL: {
            if (!app) break;
            POINT point{GET_X_LPARAM(lParam), GET_Y_LPARAM(lParam)};
            ScreenToClient(hwnd, &point);
            const float s = app->ui.scale() > 0.0f ? app->ui.scale() : 1.0f;
            app->wheel((float)GET_WHEEL_DELTA_WPARAM(wParam), (float)point.x / s, (float)point.y / s);
            return 0;
        }
        case WM_CHAR:
            if (app) app->handleChar((wchar_t)wParam);
            return 0;
        case WM_KEYDOWN:
            if (app) app->handleKey(wParam);
            return 0;
        case WM_SETCURSOR: {
            if (!app) break;
            POINT point{};
            GetCursorPos(&point);
            ScreenToClient(hwnd, &point);
            const float s = app->ui.scale() > 0.0f ? app->ui.scale() : 1.0f;
            const float mx = (float)point.x / s;
            const float my = (float)point.y / s;
            if (app->splitterRect.contains(mx, my)) {
                SetCursor(LoadCursorW(nullptr, IDC_SIZEWE));
                return TRUE;
            }
            for (const auto& hit : app->hits) {
                if (hit.rect.contains(mx, my) && hit.id.rfind("label:", 0) == 0) {
                    SetCursor(LoadCursorW(nullptr, IDC_SIZEALL));
                    return TRUE;
                }
            }
            for (const auto& hit : app->hits) {
                if (hit.rect.contains(mx, my)) {
                    if (hit.id.rfind("disabled:", 0) == 0) SetCursor(LoadCursorW(nullptr, IDC_NO));
                    else if (hit.id.rfind("field:", 0) == 0) SetCursor(LoadCursorW(nullptr, IDC_IBEAM));
                    else if (hit.id.rfind("ac:", 0) != 0) SetCursor(LoadCursorW(nullptr, IDC_HAND));
                    else SetCursor(LoadCursorW(nullptr, IDC_ARROW));
                    return TRUE;
                }
            }
            // Radar keeps the normal Windows arrow. The old crosshair made
            // ordinary panning and aircraft clicks feel like a drawing tool.
            break;
        }
        case WM_COPYDATA: {
            if (!app) break;
            auto* data = (COPYDATASTRUCT*)lParam;
            // Only our own short protocol URL is expected. Refusing oversized
            // or empty payloads keeps a local sender from allocating an
            // arbitrarily large command string inside the UI process.
            if (data && data->lpData && data->cbData >= 8 && data->cbData <= 8192) {
                std::string url((const char*)data->lpData, data->cbData);
                app->deepLink(url);
            }
            return TRUE;
        }
        case WM_APP_STATE:
            if (app) app->invalidate();
            return 0;
        case WM_APP_AUTH_URL: {
            auto* url = (std::wstring*)lParam;
            if (url) {
                // Copy before launching: even a shell association that lies
                // about success leaves the user one paste away from sign-in.
                copyToClipboard(*url);
                bool opened = openUrl(*url);
                if (!opened && app) {
                    app->toastMessage("Windows could not open a browser. The sign-in link is on your clipboard - paste it into Chrome or Edge.");
                } else if (app) {
                    app->toastMessage("Browser opened. The sign-in link is also on your clipboard if it opened behind this window.");
                }
                delete url;
            }
            if (app) app->loginBusy = false;
            return 0;
        }
        case WM_DESTROY:
            if (app) app->shutdown();
            PostQuitMessage(0);
            return 0;
        case WM_CLOSE:
            DestroyWindow(hwnd);
            return 0;
        default:
            break;
    }
    return DefWindowProcW(hwnd, message, wParam, lParam);
}
} // namespace

int runApp(HINSTANCE instance, const std::string& initialDeepLink, bool teamWindow) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);

    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.style = CS_HREDRAW | CS_VREDRAW | CS_DBLCLKS;
    wc.lpfnWndProc = windowProc;
    wc.hInstance = instance;
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hIcon = LoadIconW(instance, MAKEINTRESOURCEW(1));
    wc.hIconSm = wc.hIcon;
    wc.hbrBackground = nullptr;
    wc.lpszClassName = CLASS_NAME;
    RegisterClassExW(&wc);

    App app;
    app.teamWindow = teamWindow;
    g_app = &app;
    // 9.1.0: one layout file drives the web ground view and this app. The
    // installer places it beside the executable; a dev build copies it too.
    loadAirportLayouts(joinPath(appDir(), L"airport-layouts.json"));
    UINT dpi = GetDpiForSystem();
    if (dpi == 0) dpi = 96;
    RECT work{};
    SystemParametersInfoW(SPI_GETWORKAREA, 0, &work, 0);
    const int workW = std::max(1, (int)(work.right - work.left));
    const int workH = std::max(1, (int)(work.bottom - work.top));
    int width = std::min(MulDiv(1440, (int)dpi, 96), std::max(800, workW - 80));
    int height = std::min(MulDiv(900, (int)dpi, 96), std::max(600, workH - 80));
    width = std::max(width, std::min(MulDiv(1100, (int)dpi, 96), workW));
    height = std::max(height, std::min(MulDiv(700, (int)dpi, 96), workH));
    int x = work.left + (workW - width) / 2;
    int y = work.top + (workH - height) / 2;
    HWND hwnd = CreateWindowExW(0, CLASS_NAME, L"ATC24 Radar", WS_POPUP | WS_THICKFRAME | WS_CLIPCHILDREN,
                                x, y, width, height, nullptr, nullptr, instance, nullptr);
    if (!hwnd) return 1;
    app.create(hwnd);
    MARGINS margins{1, 1, 1, 1};
    DwmExtendFrameIntoClientArea(hwnd, &margins);
    int corner = 2;
    DwmSetWindowAttribute(hwnd, 33, &corner, sizeof(corner));
    ShowWindow(hwnd, SW_SHOW);
    UpdateWindow(hwnd);
    if (!initialDeepLink.empty()) app.deepLink(initialDeepLink);

    MSG message{};
    while (GetMessageW(&message, nullptr, 0, 0) > 0) {
        // 9.1.3: in the split ground view the WebView2 pane can own focus or
        // sit under the pointer. Route scope wheel/zoom keys before the child
        // window sees them; the embedded ground page keeps its own wheel/pan.
        if (g_app && g_app->routeSplitGroundInput(message)) continue;
        TranslateMessage(&message);
        DispatchMessageW(&message);
    }
    g_app = nullptr;
    CoUninitialize();
    return 0;
}

} // namespace atc
