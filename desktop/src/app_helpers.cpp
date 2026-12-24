#include "app_internal.h"

namespace atc {
namespace app_detail {

App* g_app = nullptr;

#ifdef ATC24_QA_BUILD
// QA-only trace used by desktop/tests/run-gui-repros.mjs: tick timestamps and
// position-claim transitions for the real GUI timing runs. Not in product.
FILE* qaTraceFile() {
    static FILE* file = nullptr;
    static bool init = false;
    if (!init) {
        init = true;
        const char* path = std::getenv("ATC24_QA_TRACE");
        if (path && *path) file = std::fopen(path, "ab");
    }
    return file;
}
#endif

#ifdef ATC24_QA_BUILD
void qaTrace(const char* format, ...) {
    FILE* file = qaTraceFile();
    if (!file) return;
    va_list args;
    va_start(args, format);
    std::vfprintf(file, format, args);
    va_end(args);
    std::fflush(file);
}
#endif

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

std::deque<VoiceItem> g_voiceQueue;

std::atomic<unsigned long long> g_voiceEpoch{0};

bool g_voiceStarted = false;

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
            // Item 7: drop notifications that waited more than 8 s behind other
            // speech; queue / queue-order changes and emergencies are exempt
            // (agingExempt). Mirrors src/speechQueue.js isStaleSpeech().
            for (;;) {
                item = std::move(g_voiceQueue.front());
                g_voiceQueue.pop_front();
                const bool stale = !item.agingExempt && item.queuedAt > 0 &&
                                   GetTickCount64() - item.queuedAt > 8000ULL;
                if (!stale) break;
                if (g_voiceQueue.empty()) { item.text.clear(); break; }
            }
        }
        if (!voice || item.text.empty()) continue;
        // A station or Alert Scope change has already flushed the queue and
        // started a new generation: never read the previous field's alert.
        if (item.epoch != g_voiceEpoch.load()) continue;
        voice->SetVolume((USHORT)std::clamp(item.volume, 0, kVoiceVolumeMax));
        // Traffic is read 0.5x faster (the website's TRAFFIC_RATE). SAPI rate
        // 2 is the closest step to 1.26x; every other event stays at -1.
        voice->SetRate(std::clamp(item.rate, kSapiRateMin, kSapiRateMax));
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

} // namespace app_detail

} // namespace atc
