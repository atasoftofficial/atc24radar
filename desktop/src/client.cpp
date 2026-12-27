#include "client.h"

#include <algorithm>
#include <chrono>
#include <cstdlib>

namespace atc {

namespace {
void wipeSecret(std::string& value) {
    if (!value.empty()) SecureZeroMemory(value.data(), value.size());
    value.clear();
}
std::string str(const J& value, const char* key, const std::string& fallback = {}) {
    const J& field = value[key];
    return field.isString() ? field.text : fallback;
}
int num(const J& value, const char* key, int fallback = 0) {
    const J& field = value[key];
    return field.isNumber() ? (int)field.number : fallback;
}
double dbl(const J& value, const char* key, double fallback = 0) {
    const J& field = value[key];
    return field.isNumber() ? field.number : fallback;
}
bool flag(const J& value, const char* key, bool fallback = false) {
    const J& field = value[key];
    return field.type == J::Type::Bool ? field.boolean : fallback;
}

long long epochNow() {
    return (long long)std::chrono::duration_cast<std::chrono::seconds>(
               std::chrono::system_clock::now().time_since_epoch())
        .count();
}

std::wstring path(const wchar_t* value) { return value; }
} // namespace

std::string jsonEscape(const std::string& value) {
    std::string out;
    out.reserve(value.size() + 8);
    for (unsigned char c : value) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (c < 0x20) {
                    char buffer[8];
                    snprintf(buffer, sizeof(buffer), "\\u%04x", c);
                    out += buffer;
                } else {
                    out.push_back((char)c);
                }
        }
    }
    return out;
}

Client::Client() {
    readOriginOverride();
    loadSession();
}

void Client::readOriginOverride() {
    std::string value;
#ifdef ATC24_QA_BUILD
    // QA harness override: lets the runtime test target a loopback server
    // without touching the signed-in user's origin.txt.
    const char* envOrigin = std::getenv("ATC24_QA_ORIGIN");
    if (envOrigin && *envOrigin) {
        value = trim(envOrigin);
    } else
#endif
    {
        std::string data;
        if (!readFile(appDataFile(L"origin.txt"), data)) return;
        value = trim(data);
    }
    if (value.empty()) return;
    std::wstring wide = utf8ToWide(value);
    while (!wide.empty() && wide.back() == L'/') wide.pop_back();
    // Parse the host boundary instead of trusting a textual prefix: the old
    // check accepted "http://127.0.0.1.evil.example" as loopback and could
    // send the session cookie there. Only the canonical site or a real
    // loopback host is a valid target.
    const bool canonical = lower(wideToUtf8(wide)) == lower(wideToUtf8(DEFAULT_ORIGIN));
    const auto loopback = [&wide](const std::wstring& host) {
        if (wide.rfind(host, 0) != 0) return false;
        const wchar_t next = wide.size() == host.size() ? L'\0' : wide[host.size()];
        return next == L'\0' || next == L':';
    };
    if (!canonical && !loopback(L"http://127.0.0.1") && !loopback(L"http://localhost")) return;
    origin = wide;
}

std::wstring Client::sessionPath() const {
#ifdef ATC24_QA_BUILD
    const char* probePath = std::getenv("ATC24_QA_SESSION_FILE");
    if (probePath && *probePath) return utf8ToWide(probePath);
#endif
    return appDataFile(L"session.bin");
}

namespace {
bool validSessionToken(const std::string& token) {
    if (token.size() != 64) return false;
    for (char c : token) {
        const bool hex = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
        if (!hex) return false;
    }
    return true;
}

bool validCookieName(const std::string& name) {
    if (name.empty() || name.size() > 64) return false;
    for (char c : name) {
        const bool ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') ||
                        (c >= 'A' && c <= 'Z') || c == '_' || c == '-';
        if (!ok) return false;
    }
    return true;
}
} // namespace

std::string Client::cookieHeader() const {
    if (!validSessionToken(token) || !validCookieName(cookieName)) return {};
    return cookieName + "=" + token;
}

User Client::parseUser(const J& value) {
    User out;
    out.id = (long long)(value["id"].isNumber() ? value["id"].number : 0);
    out.username = str(value, "username");
    out.globalName = str(value, "global_name");
    out.avatarUrl = str(value, "avatar_url");
    out.robloxName = str(value, "roblox_name");
    return out;
}

bool Client::loadSession() {
#ifdef ATC24_QA_BUILD
    // QA harness override: a 64-hex session token from the environment. The
    // runtime replay test uses it against a loopback server; nothing is saved
    // to disk, so the user's real session.bin stays untouched.
    const char* envToken = std::getenv("ATC24_QA_TOKEN");
    if (envToken && validSessionToken(envToken)) {
        token = envToken;
        cookieName = "atasoft_session";
        signedIn = true;
        return true;
    }
#endif
    std::string encrypted;
    if (!readFile(sessionPath(), encrypted)) return false;
    auto plain = dpapiUnprotect(encrypted, "ATC24Radar.session.v8");
    if (!plain) return false;
    bool ok = false;
    J data = J::parse(*plain, &ok);
    if (!ok || !data.isObject()) return false;
    token = str(data, "token");
    if (!validSessionToken(token)) { token.clear(); return false; }
    cookieName = str(data, "cookie_name", "atasoft_session");
    if (!validCookieName(cookieName)) cookieName = "atasoft_session";
    expiresAt = (long long)(data["expires_at"].isNumber() ? data["expires_at"].number : 0);
    user = parseUser(data["user"]);
    signedIn = true;
    return true;
}

void Client::saveSession() {
    if (token.empty()) return;
    std::string payload = "{\"token\":\"" + jsonEscape(token) + "\",\"cookie_name\":\"" +
        jsonEscape(cookieName) + "\",\"expires_at\":" + std::to_string(expiresAt) +
        ",\"user\":{\"id\":" + std::to_string(user.id) + ",\"username\":\"" +
        jsonEscape(user.username) + "\",\"global_name\":\"" + jsonEscape(user.globalName) +
        "\",\"avatar_url\":\"" + jsonEscape(user.avatarUrl) + "\",\"roblox_name\":\"" +
        jsonEscape(user.robloxName) + "\"}}";
    std::string encrypted = dpapiProtect(payload, "ATC24Radar.session.v8");
    if (!encrypted.empty()) writeFileAtomic(sessionPath(), encrypted);
}

void Client::clearSession() {
    wipeSecret(token);
    signedIn = false;
    expiresAt = 0;
    user = {};
    position = {};
    DeleteFileW(sessionPath().c_str());
}

void Client::applySession(const J& payload, const std::string& fallbackCookie) {
    wipeSecret(token);
    token = str(payload, "token");
    cookieName = str(payload, "cookie_name", fallbackCookie);
    if (!validCookieName(cookieName)) cookieName = "atasoft_session";
    if (!validSessionToken(token)) token.clear();
    expiresAt = (long long)(payload["expires_at"].isNumber() ? payload["expires_at"].number : 0);
    user = parseUser(payload["user"]);
    signedIn = !token.empty();
    if (signedIn) saveSession();
}

std::string Client::errorFrom(const HttpResponse& response) {
    bool ok = false;
    J data = J::parse(response.body, &ok);
    if (ok && data.isObject()) {
        std::string message = str(data, "message");
        if (!message.empty()) return message;
        // The /api/* error shape is {"error":{"code","message","retry_after"}};
        // read its message so the app can show the real reason.
        const J& nested = data["error"];
        if (nested.isObject()) {
            message = str(nested, "message");
            if (!message.empty()) return message;
            std::string code = str(nested, "code");
            if (!code.empty()) return code;
        }
        std::string error = str(data, "error");
        if (!error.empty()) return error;
    }
    if (!response.error.empty()) return wideToUtf8(response.error);
    if (response.status == 0) return "The server could not be reached.";
    return "Server answered HTTP " + std::to_string(response.status) + ".";
}

bool Client::prepareLogin() {
    pendingVerifier = randomHex(32);
    pendingState = randomHex(16);
    return pendingVerifier.size() == 64 && pendingState.size() == 32;
}

std::wstring Client::loginUrl() const {
    if (pendingState.empty() || pendingVerifier.empty()) return {};
    // The approval page registers the challenge on first load, so the app can
    // open the browser without waiting for /api/v24/auth.php?action=start.
    return origin + L"/desktop-auth?state=" + utf8ToWide(pendingState) +
        L"&challenge=" + utf8ToWide(sha256Hex(pendingVerifier)) +
        L"&device=" + utf8ToWide(urlEncode(deviceName()));
}

Res<AuthStart> Client::beginLogin() {
    Res<AuthStart> result;
    if (!prepareLogin()) {
        result.error = "Could not create a secure sign-in challenge.";
        return result;
    }
    std::string body = "{\"challenge\":\"" + sha256Hex(pendingVerifier) + "\",\"state\":\"" +
        pendingState + "\",\"device\":\"" + jsonEscape(deviceName()) + "\"}";
    HttpResponse response = httpPost(url(L"/api/v24/auth.php?action=start"), body);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        return result;
    }
    J data = response.json();
    if (!data["ok"].flag()) {
        result.error = errorFrom(response);
        return result;
    }
    result.ok = true;
    result.value.authUrl = str(data, "auth_url");
    result.value.state = str(data, "state", pendingState);
    result.value.expiresAt = (long long)(data["expires_at"].isNumber() ? data["expires_at"].number : 0);
    if (result.value.authUrl.empty()) {
        result.ok = false;
        result.error = "The server did not return a sign-in URL.";
    }
    return result;
}

Res<std::string> Client::pollLogin(const std::string&, const std::string&) {
    Res<std::string> result;
    if (pendingState.empty() || pendingVerifier.empty()) {
        result.error = "No sign-in is pending.";
        return result;
    }
    std::string body = "{\"state\":\"" + pendingState + "\",\"verifier\":\"" + pendingVerifier + "\"}";
    HttpResponse response = httpPost(url(L"/api/v24/auth.php?action=poll"), body);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        return result;
    }
    J data = response.json();
    result.ok = true;
    result.value = str(data, "status");
    std::string code = str(data, "code");
    if (!code.empty()) {
        auto exchanged = exchangeCode(code, pendingVerifier);
        if (!exchanged.ok) {
            result.ok = false;
            result.status = exchanged.status;
            result.error = exchanged.error;
            return result;
        }
        result.value = "signed_in";
    }
    return result;
}

Res<User> Client::exchangeCode(const std::string& code, const std::string& verifier) {
    Res<User> result;
    std::string actualVerifier = verifier.empty() ? pendingVerifier : verifier;
    std::string body = "{\"code\":\"" + jsonEscape(code) + "\",\"verifier\":\"" + actualVerifier +
        "\",\"app_version\":\"" + APP_VERSION_A + "\"}";
    HttpResponse response = httpPost(url(L"/api/v24/auth.php?action=exchange"), body);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        securityLog("api_auth_failed", "action=exchange status=" + std::to_string(response.status));
        return result;
    }
    J data = response.json();
    if (!data["ok"].flag()) {
        result.error = errorFrom(response);
        securityLog("api_auth_failed", "action=exchange status=" + std::to_string(response.status));
        return result;
    }
    applySession(data);
    pendingVerifier.clear();
    pendingState.clear();
    result.ok = signedIn;
    result.value = user;
    if (!result.ok) result.error = "The server did not return a session.";
    if (result.ok) {
        securityLog("api_auth_success", "action=exchange");
    } else {
        securityLog("api_auth_failed", "action=exchange reason=no_session");
    }
    return result;
}

int Client::verifySession(std::string* error) {
    if (token.empty()) {
        if (error) *error = "Not signed in.";
        return 401;
    }
    HttpResponse response = httpPost(url(L"/api/v24/auth.php?action=session"), "{}", cookieHeader(), token);
    if (response.status == 401) {
        J data = response.json();
        const std::string code = str(data, "error");
        if (code == "login_required" || code == "session_expired") {
            securityLog("api_auth_failed", "action=session status=401");
            clearSession();
            if (error) *error = "Your session has expired. Sign in again.";
            return 401;
        }
        securityLog("api_auth_failed", "action=session transient status=401");
        if (error) *error = errorFrom(response);
        return 0;
    }
    if (!response.ok()) {
        securityLog("api_auth_failed", "action=session status=" + std::to_string(response.status));
        if (error) *error = errorFrom(response);
        return response.status;
    }
    J data = response.json();
    user = parseUser(data["user"]);
    signedIn = true;
    saveSession();
    securityLog("api_auth_success", "action=session");
    return 200;
}

Res<User> Client::restore() {
    Res<User> result;
    std::string error;
    const int status = verifySession(&error);
    result.status = status;
    if (status == 200) {
        fetchPosition();
        result.ok = true;
        result.value = user;
        return result;
    }
    result.error = error.empty() ? "The server could not be reached." : error;
    return result;
}

void Client::logout() {
    if (!token.empty()) {
        httpPost(url(L"/api/v24/auth.php?action=revoke"),
                 "{\"token\":\"" + token + "\"}", {}, token, 5000);
    }
    clearSession();
}

bool Client::fetchPosition() {
    HttpResponse response = httpGetAuth(url(L"/api-state.php"), cookieHeader(), token, 8000);
    if (response.status == 401) {
        if (verifySession(nullptr) != 200) return false;
        response = httpGetAuth(url(L"/api-state.php"), cookieHeader(), token, 8000);
        if (response.status == 401) return false;
    }
    if (!response.ok()) return false;
    J data = response.json();
    position = {};
    const J& primary = data["primary_position"];
    if (primary.isObject()) {
        position.airport = str(primary, "airport");
        position.position = str(primary, "position");
        position.labelText = str(primary, "label");
    }
    if (position.airport.empty()) {
        const J& positions = data["positions"];
        if (positions.isArray() && positions.size() > 0) {
            position.airport = str(positions[0], "airport");
            position.position = str(positions[0], "position");
            position.labelText = str(positions[0], "label");
        }
    }
    const J& waiting = data["queue"];
    if (waiting.isArray() && waiting.size() > 0) {
        const J& first = waiting[0];
        position.queued = true;
        position.queueAirport = str(first, "airport");
        position.queueLabel = str(first, "label");
        position.queueRank = num(first, "rank");
        if (position.queueAirport.empty() && !position.queueLabel.empty()) {
            position.queueAirport = position.queueLabel.substr(0, position.queueLabel.find('_'));
        }
    }
    return true;
}

std::vector<Aircraft> Client::parseAircraft(const J& data) {
    std::vector<Aircraft> out;
    if (!data.isObject()) return out;
    out.reserve(data.fields.size());
    for (const auto& [key, value] : data.fields) {
        if (!value.isObject()) continue;
        Aircraft ac;
        ac.key = key;
        const J& plan = value["flightPlan"];
        ac.callsign = plan.isObject() ? str(plan, "callsign", key) : key;
        if (ac.callsign.empty()) ac.callsign = key;
        ac.type = str(value, "aircraftType");
        ac.player = str(value, "playerName");
        if (plan.isObject()) {
            ac.filedCallsign = str(plan, "callsign");
            if (!ac.filedCallsign.empty()) ac.callsign = ac.filedCallsign;
            ac.dep = str(plan, "departing");
            ac.arr = str(plan, "arriving");
            ac.registration = str(plan, "registration",
                                    str(plan, "reg", str(plan, "tailNumber", str(plan, "tail"))));
            ac.route = str(plan, "route");
            ac.climb = str(plan, "climb");
            ac.level = str(plan, "flightlevel");
            ac.rules = str(plan, "flightrules");
        }
        if (ac.registration.empty()) {
            // A record without a plan still carries its registration at the
            // top level; the web watchlist matches that too.
            ac.registration = str(value, "registration", str(value, "reg", str(value, "tail")));
        }
        const J& pos = value["position"];
        ac.x = dbl(pos, "x") / 100.0;
        ac.y = dbl(pos, "y") / 100.0;
        ac.altitude = num(value, "altitude");
        ac.speed = num(value, "speed");
        ac.groundspeed = num(value, "groundSpeed");
        ac.heading = num(value, "heading");
        ac.wind = str(value, "wind");
        ac.ground = flag(value, "isOnGround") || flag(value, "isTaxiing");
        ac.emergencyFeed = flag(value, "isEmergencyOccuring") || flag(value, "emergency");
        ac.emergency = ac.emergencyFeed;
        ac.squawk = str(value, "squawk");
        ac.status = str(value, "flightStatus");
        if (ac.status.empty()) {
            if (plan.isObject()) {
                ac.status = (ac.altitude < 100 && ac.groundspeed < 100)
                    ? "Parked" : (ac.ground ? "Taxiing" : "In Flight");
            } else {
                ac.status = "No FLP";
            }
        }
        const J& trail = value["trail"];
        if (trail.isArray()) {
            size_t start = trail.size() > 3000 ? trail.size() - 3000 : 0;
            for (size_t i = start; i < trail.size(); ++i) {
                const J& point = trail[i];
                if (!point.isArray() || point.size() < 2) continue;
                std::array<double, 4> entry{point[0].num() / 100.0, point[1].num() / 100.0,
                                            point[2].num(), point[3].num()};
                ac.trail.push_back(entry);
            }
        }
        out.push_back(std::move(ac));
    }
    return out;
}

Res<std::vector<Aircraft>> Client::fetchAircraft() {
    Res<std::vector<Aircraft>> result;
    // 8.7.5 live path: the public API's prepared snapshot is one file read per
    // second and adds flightPlan + trail. data.php remains the fallback only
    // for a host that has not deployed /api/acft-data yet.
    HttpResponse response = httpGetAuth(url(L"/api/acft-data"), cookieHeader(), token, 6000);
    // 10.0.0: a rate limit, an expired session, a refused origin or an overloaded
    // host is reported as that error. Falling back to data.php on those answers
    // doubled the heavy render per second, hid the reason, and helped starve the
    // PHP pool the website shares. Only a missing route (404/405) falls back.
    if (response.status == 404 || response.status == 405) {
        return fetchAircraftLive();
    }
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        if (response.status == 429) {
            const J body = J::parse(response.body);
            const J& nested = body["error"];
            const int retry = num(nested.isObject() ? nested : body, "retry_after");
            result.retryAfter = retry < 0 ? 0 : (retry > 60 ? 60 : retry);
        }
        return result;
    }
    J data = J::parse(response.body);
    if (!data.isObject()) {
        result.error = "The traffic feed returned an invalid frame.";
        return result;
    }
    result.value = parseAircraft(data);
    result.ok = true;
    return result;
}

Res<std::vector<Aircraft>> Client::fetchAircraftLive() {
    Res<std::vector<Aircraft>> result;
    // src/main.js DATA_FETCH_TIMEOUT_MS: a slow origin gets 8 s, not the old
    // 1.8 s that turned every stale shared-host response into a dropped frame.
    HttpResponse response = httpGetAuth(url(L"/data.php"), cookieHeader(), token, 8000);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        return result;
    }
    J data = J::parse(response.body);
    if (!data.isObject()) {
        result.error = "The traffic feed returned an invalid frame.";
        return result;
    }
    result.value = parseAircraft(data);
    result.ok = true;
    return result;
}

std::vector<AtisReport> Client::parseAtis(const J& data) {
    std::vector<AtisReport> out;
    if (!data.isArray()) return out;
    for (const J& item : data.items) {
        if (!item.isObject()) continue;
        AtisReport report;
        report.airport = str(item, "airport");
        report.letter = str(item, "letter");
        report.content = str(item, "content");
        report.editor = str(item, "editor");
        const J& lines = item["lines"];
        if (lines.isArray()) {
            for (const J& line : lines.items) {
                if (line.isString()) report.lines.push_back(line.text);
            }
        }
        out.push_back(std::move(report));
    }
    // The browser's ATIS board sorts airport codes case-insensitively and a
    // report with no airport last; the native pane uses the same order.
    std::sort(out.begin(), out.end(), [](const AtisReport& a, const AtisReport& b) {
        std::string ac = upper(a.airport);
        std::string bc = upper(b.airport);
        if (ac.empty()) return false;
        if (bc.empty()) return true;
        return ac < bc;
    });
    return out;
}

Res<std::vector<AtisReport>> Client::fetchAtis() {
    Res<std::vector<AtisReport>> result;
    HttpResponse response = httpGetAuth(url(L"/api/atis"), cookieHeader(), token, 6000);
    if (response.status == 404 || response.status == 405) {
        return fetchAtisLive();
    }
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        return result;
    }
    J data = J::parse(response.body);
    if (!data.isArray()) {
        result.error = "The ATIS feed returned an invalid frame.";
        return result;
    }
    result.value = parseAtis(data);
    result.ok = true;
    return result;
}

Res<TrailHistory> Client::fetchTrails(const std::vector<std::string>& callsigns,
                                      const std::string& selected,
                                      int limit, int selectedLimit) {
    Res<TrailHistory> result;
    if (callsigns.empty()) {
        result.error = "No visible aircraft to read.";
        return result;
    }
    std::string list;
    for (const auto& callsign : callsigns) {
        if (callsign.empty()) continue;
        if (!list.empty()) list.push_back(',');
        list += callsign;
    }
    if (list.empty()) {
        result.error = "No visible aircraft to read.";
        return result;
    }
    limit = std::clamp(limit, 60, 3000);
    selectedLimit = std::clamp(selectedLimit, limit, 3000);
    const long long to = epochNow();
    std::wstring endpoint = L"/api/trails?callsigns=" + utf8ToWide(urlEncode(list)) +
        L"&from=" + std::to_wstring(to - 86400) +
        L"&to=" + std::to_wstring(to) +
        L"&limit=" + std::to_wstring(limit) +
        L"&selected_limit=" + std::to_wstring(selectedLimit);
    if (!selected.empty()) {
        endpoint += L"&selected=" + utf8ToWide(urlEncode(selected));
    }
    HttpResponse response = httpGetAuth(url(endpoint), cookieHeader(), token, 12000);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        return result;
    }
    J data = response.json();
    const J& trails = data["trails"];
    if (!trails.isObject()) {
        result.error = "The trail endpoint returned an invalid frame.";
        return result;
    }
    for (const auto& field : trails.fields) {
        const J& rows = field.second;
        if (!rows.isArray()) continue;
        std::vector<std::array<double, 4>> points;
        const size_t start = rows.size() > 3000 ? rows.size() - 3000 : 0;
        for (size_t i = start; i < rows.size(); ++i) {
            const J& point = rows[i];
            if (!point.isArray() || point.size() < 4) continue;
            points.push_back({point[0].num() / 100.0, point[1].num() / 100.0,
                              point[2].num(), point[3].num()});
        }
        // A one-point track has no segment to draw. Leaving it out also makes
        // the worker retry a new flight's empty history instead of caching a
        // successful empty answer for a minute.
        if (points.size() >= 2) result.value.trails[field.first] = std::move(points);
    }
    result.ok = true;
    return result;
}

Res<std::vector<AtisReport>> Client::fetchAtisLive() {
    Res<std::vector<AtisReport>> result;
    HttpResponse response = httpGetAuth(url(L"/atis-list.php?max_age=1"), cookieHeader(), token, 12000);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        return result;
    }
    J data = J::parse(response.body);
    if (!data.isArray()) {
        result.error = "The ATIS feed returned an invalid frame.";
        return result;
    }
    result.value = parseAtis(data);
    result.ok = true;
    return result;
}

Res<TrackedSnapshot> Client::fetchTracked() {
    Res<TrackedSnapshot> result;
    HttpResponse response = httpGetAuth(url(L"/api-track"), cookieHeader(), token, 8000);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        return result;
    }
    J data = response.json();
    result.value.watching = num(data, "watching");
    const J& ranking = data["ranking"];
    if (ranking.isArray()) {
        for (const J& item : ranking.items) {
            TrackedEntry entry;
            entry.callsign = str(item, "callsign");
            entry.viewers = num(item, "viewers");
            if (!entry.callsign.empty()) result.value.ranking.push_back(std::move(entry));
        }
    }
    result.ok = true;
    return result;
}

Res<TrackedSnapshot> Client::trackAircraft(const std::string& callsign) {
    Res<TrackedSnapshot> result;
    if (csrf.empty()) {
        Res<std::string> token = fetchCsrf();
        if (!token.ok) {
            result.status = token.status;
            result.error = token.error;
            return result;
        }
        csrf = token.value;
    }
    std::string payload = callsign.empty()
        ? std::string("{\"clear\":true}")
        : "{\"callsign\":\"" + jsonEscape(callsign) + "\",\"replace\":true}";
    const std::string origin = wideToUtf8(url(L""));
    std::string headers = "X-ATASOFT-CSRF: " + csrf + "\r\n";
    headers += "Origin: " + origin + "\r\n";
    headers += "Referer: " + origin + "/\r\n";
    HttpResponse response = httpPost(url(L"/api-track"), payload, cookieHeader(), token, 8000, headers);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        if (response.status == 403) csrf.clear();
        return result;
    }
    J data = response.json();
    result.value.watching = num(data, "watching");
    const J& ranking = data["ranking"];
    if (ranking.isArray()) {
        for (const J& item : ranking.items) {
            TrackedEntry entry;
            entry.callsign = str(item, "callsign");
            entry.viewers = num(item, "viewers");
            if (!entry.callsign.empty()) result.value.ranking.push_back(std::move(entry));
        }
    }
    result.ok = true;
    return result;
}

Res<std::string> Client::fetchCsrf() {
    Res<std::string> result;
    HttpResponse response = httpGetAuth(url(L"/api-session.php"), cookieHeader(), token, 8000);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        return result;
    }
    J data = response.json();
    result.value = str(data, "csrf");
    result.ok = !result.value.empty();
    if (!result.ok) result.error = "The session did not return a CSRF token.";
    return result;
}

Res<ChatFeed> Client::fetchChat(const std::string& scope, long long after) {
    Res<ChatFeed> result;
    // v10.0.0: chat runs over the authenticated two-way tunnel. The channel
    // name selects the same global/local chat store the website uses, so a
    // message sent here lands in the web chat and the website's messages show
    // up in the desktop client without a reload.
    const std::wstring channel = scope == "local" ? L"chat-local" : L"chat-global";
    std::wstring path = L"/api-tunnel.php?channel=" + channel +
                        L"&after=" + std::to_wstring(after > 0 ? after : 0);
    // Send the paired session as both the cookie and a Bearer token. PHP
    // accepts either; a host that strips a manual Cookie header no longer
    // turns desktop chat into a permanent 401.
    HttpResponse response = httpRequest(L"GET", url(path), {}, cookieHeader(), token, 8000);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        return result;
    }
    J data = response.json();
    if (!data["messages"].isArray()) {
        result.error = "The chat feed returned an invalid frame.";
        return result;
    }
    for (const J& item : data["messages"].items) {
        ChatMessage message;
        message.id = (long long)(item["id"].isNumber() ? item["id"].number : 0);
        message.scope = str(item, "scope", scope);
        message.group = str(item, "group");
        message.label = str(item, "label");
        message.name = str(item, "name");
        message.body = str(item, "body");
        message.createdAt = (long long)(item["created_at"].isNumber() ? item["created_at"].number : 0);
        message.mine = flag(item, "mine");
        if (message.id > 0) result.value.messages.push_back(std::move(message));
    }
    result.value.canSend = flag(data, "can_send");
    result.value.serverTime = (long long)(data["server_time"].isNumber() ? data["server_time"].number : 0);
    const J& groups = data["groups"];
    if (groups.isArray()) {
        for (const J& item : groups.items) {
            if (item.isString() && !item.text.empty()) result.value.groups.push_back(item.text);
        }
    }
    const J& positions = data["positions"];
    if (positions.isArray()) {
        for (const J& item : positions.items) {
            if (!item.isObject()) continue;
            Position position;
            position.airport = str(item, "airport");
            position.position = str(item, "position");
            position.labelText = str(item, "label");
            if (!position.airport.empty()) result.value.positions.push_back(std::move(position));
        }
    }
    result.ok = true;
    return result;
}

Res<ChatMessage> Client::sendChat(const std::string& scope, const std::string& body) {
    Res<ChatMessage> result;
    if (csrf.empty()) {
        Res<std::string> token = fetchCsrf();
        if (!token.ok) {
            result.status = token.status;
            result.error = token.error;
            return result;
        }
        csrf = token.value;
    }
    const std::string tunnelChannel = scope == "local" ? "chat-local" : "chat-global";
    std::string payload = "{\"channel\":\"" + tunnelChannel + "\",\"body\":\"" +
                          jsonEscape(body) + "\"}";
    const std::string origin = wideToUtf8(url(L""));
    std::string headers = "X-ATASOFT-CSRF: " + csrf + "\r\n";
    headers += "Origin: " + origin + "\r\n";
    headers += "Referer: " + origin + "/\r\n";
    HttpResponse response = httpPost(url(L"/api-tunnel.php"), payload, cookieHeader(), token, 8000, headers);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        if (response.status == 403) {
            // A rotated session token is the one refusal that a fresh read can
            // fix; the caller keeps the typed message and retries.
            csrf.clear();
        }
        return result;
    }
    J data = response.json();
    const J& item = data["message"];
    if (item.isObject()) {
        result.value.id = (long long)(item["id"].isNumber() ? item["id"].number : 0);
        result.value.scope = str(item, "scope", scope);
        result.value.group = str(item, "group");
        result.value.label = str(item, "label");
        result.value.name = str(item, "name");
        result.value.body = str(item, "body");
        result.value.createdAt = (long long)(item["created_at"].isNumber() ? item["created_at"].number : 0);
        result.value.mine = true;
    }
    result.ok = true;
    return result;
}

std::vector<Controller> Client::parseControllers(const J& data) {
    std::vector<Controller> out;
    if (!data.isArray()) return out;
    for (const J& item : data.items) {
        if (!item.isObject()) continue;
        Controller controller;
        controller.holder = str(item, "holder");
        controller.airport = str(item, "airport");
        controller.position = str(item, "position");
        controller.claimable = flag(item, "claimable");
        const J& queue = item["queue"];
        controller.queue = queue.isArray() ? (int)queue.size() : 0;
        if (queue.isArray() && !queue.items.empty()) {
            const J& next = queue.items.front();
            if (next.isString()) controller.queueNext = next.text;
            else if (next.isObject()) controller.queueNext = str(next, "name", str(next, "holder"));
        }
        out.push_back(std::move(controller));
    }
    return out;
}

Res<std::vector<Controller>> Client::fetchControllers() {
    Res<std::vector<Controller>> result;
    HttpResponse response = httpGetAuth(url(L"/api/controllers"), cookieHeader(), token, 6000);
    if (response.status == 404 || response.status == 405) {
        return fetchControllersLive();
    }
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        return result;
    }
    J data = J::parse(response.body);
    if (!data.isArray()) {
        result.error = "The controller feed returned an invalid frame.";
        return result;
    }
    result.value = parseControllers(data);
    result.ok = true;
    return result;
}

Res<std::vector<Controller>> Client::fetchControllersLive() {
    Res<std::vector<Controller>> result;
    HttpResponse response = httpGetAuth(url(L"/controllers.php"), cookieHeader(), token, 10000);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        return result;
    }
    J data = J::parse(response.body);
    if (!data.isArray()) {
        result.error = "The controller feed returned an invalid frame.";
        return result;
    }
    result.value = parseControllers(data);
    result.ok = true;
    return result;
}

Res<StatusSnapshot> Client::fetchStatus() {
    Res<StatusSnapshot> result;
    HttpResponse response = httpGetAuth(url(L"/api/v24/status.php"), cookieHeader(), token, 8000);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        return result;
    }
    J data = response.json();
    StatusSnapshot status;
    status.ok = data["ok"].flag();
    const J& summary = data["summary"];
    status.key = str(summary, "key", "operational");
    status.label = str(summary, "label", "All systems operational");
    status.tone = str(summary, "tone", "ok");
    // The public summary keeps maintenance=true while the switch is on, even
    // when an older auto record has already been marked resolved. The key is
    // the second, independent marker used by the v24 feed.
    status.maintenance = flag(summary, "maintenance") || status.key == "maintenance";
    status.openCount = num(summary, "open");
    status.generatedAt = (long long)(data["generated_at"].isNumber() ? data["generated_at"].number : 0);
    const J& live = data["live"];
    status.aircraft = num(live, "aircraft");
    status.airborne = num(live, "airborne");
    status.controllers = num(live, "controllers");
    const J& open = data["open"];
    if (open.isArray()) {
        for (const J& item : open.items) {
            Incident incident;
            incident.id = str(item, "id");
            incident.title = str(item, "title");
            incident.type = str(item, "type");
            incident.typeLabel = str(item, "type_label");
            incident.severity = str(item, "severity");
            incident.state = str(item, "state");
            incident.stateLabel = str(item, "state_label");
            incident.summary = str(item, "summary");
            incident.url = str(item, "url");
            incident.startedAt = (long long)(item["started_at"].isNumber() ? item["started_at"].number : 0);
            incident.expectedAt = (long long)(item["expected_end"].isNumber() ? item["expected_end"].number : 0);
            incident.resolved = incident.state == "resolved";
            std::string haystack = lower(incident.title + " " + incident.summary + " " + status.label);
            if (haystack.find("overload") != std::string::npos) status.overloaded = true;
            status.open.push_back(std::move(incident));
        }
    }
    if (lower(status.label).find("overload") != std::string::npos) status.overloaded = true;
    result.ok = true;
    result.value = std::move(status);
    return result;
}

Res<std::vector<BoardRow>> Client::fetchBoard(const std::string& airport, const std::string& type) {
    Res<std::vector<BoardRow>> result;
    std::wstring endpoint = L"/airport-flights.php?airport=" + utf8ToWide(urlEncode(airport)) +
        L"&type=" + utf8ToWide(urlEncode(type));
    HttpResponse response = httpGetAuth(url(endpoint), cookieHeader(), token, 12000);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        return result;
    }
    J data = J::parse(response.body);
    if (!data.isArray()) {
        result.error = "The flight board returned an invalid frame.";
        return result;
    }
    for (const J& item : data.items) {
        BoardRow row;
        row.callsign = str(item, "callsign");
        // The filed-plan feed may only carry the plan callsign; the website
        // uses it as the fallback key for the strip.
        if (row.callsign.empty()) row.callsign = str(item, "filedCallsign");
        row.aircraft = str(item, "aircraft");
        row.dep = str(item, "departing");
        row.arr = str(item, "arriving");
        row.level = str(item, "flightlevel");
        row.route = str(item, "route");
        row.rules = str(item, "flightrules");
        row.player = str(item, "robloxName");
        row.filedAt = (long long)(item["filedAt"].isNumber() ? item["filedAt"].number : 0);
        result.value.push_back(std::move(row));
    }
    result.ok = true;
    return result;
}

namespace {
FlightOpsRecord flightOpsFromJson(const J& item) {
    FlightOpsRecord record;
    record.fl = str(item, "fl");
    record.squawk = str(item, "squawk");
    record.rwy = str(item, "rwy");
    record.sid = str(item, "sid");
    record.stand = str(item, "stand");
    record.rmk = str(item, "rmk");
    record.cleared = str(item, "cleared");
    record.dep = str(item, "dep");
    record.arr = str(item, "arr");
    record.type = str(item, "type");
    record.callsign = str(item, "callsign");
    record.route = str(item, "route");
    record.climb = str(item, "climb");
    record.published = str(item, "published");
    if (record.published.empty() && flag(item, "published")) record.published = "1";
    record.publishedBy = str(item, "publishedBy");
    const J& pubAt = item["publishedAt"];
    record.publishedAt = pubAt.isNumber() ? std::to_string((long long)pubAt.num(0)) : str(item, "publishedAt");
    record.fplRev = (long long)(item.has("fplRev") ? item["fplRev"].num(0) : 0);
    record.by = str(item, "by");
    record.updatedAt = (long long)(item.has("updatedAt") ? item["updatedAt"].num(0) : 0);
    return record;
}
} // namespace

Res<std::unordered_map<std::string, FlightOpsRecord>> Client::fetchFlightBoard() {
    Res<std::unordered_map<std::string, FlightOpsRecord>> result;
    HttpResponse response = httpGetAuth(url(L"/flightboard.php"), cookieHeader(), token, 10000);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        return result;
    }
    J data = response.json();
    const J& flights = data["flights"];
    if (!flights.isObject()) {
        result.error = "The flight board returned an invalid frame.";
        return result;
    }
    for (const auto& entry : flights.fields) {
        if (!entry.second.isObject()) continue;
        result.value[entry.first] = flightOpsFromJson(entry.second);
    }
    result.ok = true;
    return result;
}

Res<FlightOpsRecord> Client::updateFlightBoard(const std::string& key, const std::string& by,
                                               const FlightOpsRecord& fields, bool publishFpl) {
    Res<FlightOpsRecord> result;
    if (csrf.empty()) {
        Res<std::string> tokenResult = fetchCsrf();
        if (!tokenResult.ok) {
            result.status = tokenResult.status;
            result.error = tokenResult.error;
            return result;
        }
        csrf = tokenResult.value;
    }
    std::string payload = "{\"action\":\"set\",\"key\":\"" + jsonEscape(key) +
        "\",\"by\":\"" + jsonEscape(by) + "\",\"fields\":{";
    auto addField = [&](const char* name, const std::string& value, bool comma) {
        payload += "\"" + std::string(name) + "\":\"" + jsonEscape(value) + "\"";
        if (comma) payload += ",";
    };
    addField("fl", fields.fl, true);
    addField("squawk", fields.squawk, true);
    addField("rwy", fields.rwy, true);
    addField("sid", fields.sid, true);
    addField("stand", fields.stand, true);
    addField("rmk", fields.rmk, true);
    addField("cleared", fields.cleared, true);
    addField("dep", fields.dep, true);
    addField("arr", fields.arr, true);
    // Panel-ops saves send only the ops fields; an FPL SAVE publishes the
    // whole plan and stamps PUBLISHED server-side.
    addField("type", fields.type, publishFpl);
    if (publishFpl) {
        addField("callsign", fields.callsign, true);
        addField("route", fields.route, true);
        addField("climb", fields.climb, false);
        // PUBLISHED is a top-level instruction (flightboard.php reads
        // $payload['publish']); inside "fields" it was only a stray field and
        // no C++ FPL save was ever stamped PUBLISHED.
        payload += "},\"publish\":true}";
    } else {
        payload += "}}";
    }
    // Turn 31: send the payload as JSON, the same shape the website's
    // flightBoard.js POSTs (flightboard.php reads php://input first). The old
    // form body added a second Content-Type header on top of httpRequest's
    // application/json, and WinHTTP rejects duplicate headers with
    // ERROR_ALREADY_EXISTS (183) before a single byte leaves the client - so
    // no C++ FPL save ever reached the shared board.
    const std::string origin = wideToUtf8(url(L""));
    std::string headers = "X-ATASOFT-CSRF: " + csrf + "\r\n";
    headers += "Origin: " + origin + "\r\n";
    headers += "Referer: " + origin + "/\r\n";
    HttpResponse response = httpPost(url(L"/flightboard.php"), payload,
                                     cookieHeader(), token, 10000, headers);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        // flightboard.php answers 403 with the record it did save (context
        // fields, and a squawk when only the amendment fields were blocked).
        // The website treats 403 as a decision but still lets the next poll
        // bring that accepted version back; keep it now so the strip cannot
        // look reverted until the next 10 s board refresh.
        J data = response.json();
        const J& record = data["record"];
        if (record.isObject()) {
            result.value = flightOpsFromJson(record);
            result.hasValue = true;
        }
        return result;
    }
    J data = response.json();
    const J& record = data["record"];
    if (record.isObject()) {
        result.value = flightOpsFromJson(record);
    } else {
        result.value = fields;
        result.value.by = by;
    }
    result.ok = true;
    result.hasValue = true;
    return result;
}

namespace {
// Recent and global replay lists share one row schema; parse it once.
ReplayFlight parseReplayFlight(const J& item) {
    ReplayFlight flight;
    flight.callsign = str(item, "callsign");
    flight.player = str(item, "player");
    flight.dep = str(item, "dep");
    flight.arr = str(item, "arr");
    flight.aircraft = str(item, "aircraft");
    flight.lastTs = (long long)(item["last_ts"].isNumber() ? item["last_ts"].number : 0);
    flight.samples = num(item, "samples");
    flight.from = (long long)(item["from"].isNumber() ? item["from"].number : 0);
    flight.to = (long long)(item["to"].isNumber() ? item["to"].number : 0);
    flight.depRunway = str(item, "dep_runway");
    flight.arrRunway = str(item, "arr_runway");
    flight.editedCallsign = str(item, "edited_callsign");
    flight.altitudeOffset = num(item, "altitude_offset");
    return flight;
}
} // namespace

Res<std::vector<ReplayFlight>> Client::fetchReplayRecent() {
    Res<std::vector<ReplayFlight>> result;
    HttpResponse response = httpGetAuth(url(L"/api-replay.php?recent=1"), cookieHeader(), token, 12000);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        return result;
    }
    J data = response.json();
    const J& recent = data["recent"];
    if (recent.isArray()) {
        for (const J& item : recent.items) {
            ReplayFlight flight = parseReplayFlight(item);
            flight.from = 0;
            flight.to = 0;
            result.value.push_back(std::move(flight));
        }
    }
    result.ok = true;
    return result;
}

Res<ReplayTrack> Client::fetchReplay(const std::string& callsign, long long from, long long to) {
    Res<ReplayTrack> result;
    std::wstring endpoint = L"/api-replay.php?call=" + utf8ToWide(urlEncode(callsign));
    if (from > 0) endpoint += L"&from=" + std::to_wstring(from);
    if (to > 0) endpoint += L"&to=" + std::to_wstring(to);
    HttpResponse response = httpGetAuth(url(endpoint), cookieHeader(), token, 20000);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        return result;
    }
    J data = response.json();
    ReplayTrack track;
    track.callsign = str(data, "callsign", callsign);
    track.player = str(data, "player");
    track.dep = str(data, "dep");
    track.arr = str(data, "arr");
    track.aircraft = str(data, "aircraft");
    track.route = str(data, "route");
    track.level = str(data, "level");
    track.displayCallsign = str(data, "display_callsign");
    track.editedCallsign = str(data, "edited_callsign");
    track.depRunway = str(data, "dep_runway");
    track.arrRunway = str(data, "arr_runway");
    track.altitudeOffset = num(data, "altitude_offset");
    const J& points = data["points"];
    if (points.isArray()) {
        for (const J& item : points.items) {
            ReplayPoint point;
            point.x = dbl(item, "x") / 100.0;
            point.y = dbl(item, "y") / 100.0;
            point.alt = num(item, "alt");
            point.gs = num(item, "gs");
            point.hdg = num(item, "hdg");
            point.ground = num(item, "ground") == 1;
            point.emergency = num(item, "emergency") != 0;
            point.ts = (long long)(item["ts"].isNumber() ? item["ts"].number : 0);
            track.points.push_back(point);
        }
    }
    const J& events = data["events"];
    if (events.isArray()) {
        for (const J& item : events.items) {
            ReplayEvent event;
            event.ts = (long long)(item["ts"].isNumber() ? item["ts"].number : 0);
            event.type = str(item, "type");
            event.label = str(item, "label");
            if (event.label.empty()) event.label = event.type;
            track.events.push_back(event);
        }
    }
    if (!track.points.empty()) {
        track.rangeFrom = track.points.front().ts;
        track.rangeTo = track.points.back().ts;
    }
    result.ok = true;
    result.value = std::move(track);
    return result;
}

Res<std::vector<ReplayFlight>> Client::fetchReplayGlobal(const std::string& date, const std::string& hour,
                                                         const std::string& minute, int windowMinutes,
                                                         const std::string& tz, std::string* label) {
    Res<std::vector<ReplayFlight>> result;
    std::string query = "/api-replay.php?global=1";
    if (!date.empty()) query += "&date=" + urlEncode(date);
    if (!hour.empty()) query += "&hour=" + urlEncode(hour);
    if (!minute.empty()) query += "&minute=" + urlEncode(minute);
    query += "&window=" + std::to_string(std::max(15, std::min(1440, windowMinutes)));
    if (!tz.empty()) query += "&tz=" + urlEncode(tz);
    HttpResponse response = httpGetAuth(url(utf8ToWide(query)), cookieHeader(), token, 15000);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        return result;
    }
    J data = response.json();
    if (label) {
        *label = str(data, "window_start_local") + " - " + str(data, "window_end_local");
    }
    const J& flights = data["flights"];
    if (flights.isArray()) {
        for (const J& item : flights.items) {
            result.value.push_back(parseReplayFlight(item));
        }
    }
    result.ok = true;
    return result;
}

Res<bool> Client::saveReplayEdit(const std::string& callsign, long long from, long long to,
                                 const std::string& editedCallsign, int altitudeOffset) {
    Res<bool> result;
    if (csrf.empty()) {
        Res<std::string> tokenResult = fetchCsrf();
        if (!tokenResult.ok) {
            result.status = tokenResult.status;
            result.error = tokenResult.error;
            return result;
        }
        csrf = tokenResult.value;
    }
    std::string payload = "{\"action\":\"edit\",\"callsign\":\"" + jsonEscape(callsign) +
        "\",\"from\":" + std::to_string(from) + ",\"to\":" + std::to_string(to) +
        ",\"edited_callsign\":\"" + jsonEscape(editedCallsign) +
        "\",\"altitude_offset\":" + std::to_string(altitudeOffset) + "}";
    const std::string origin = wideToUtf8(url(L""));
    std::string headers = "X-ATASOFT-CSRF: " + csrf + "\r\n";
    headers += "Origin: " + origin + "\r\n";
    headers += "Referer: " + origin + "/\r\n";
    HttpResponse response = httpPost(url(L"/api-replay.php"), payload, cookieHeader(), token, 12000, headers);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        if (response.status == 403) csrf.clear();
        return result;
    }
    result.value = true;
    result.ok = true;
    return result;
}

Res<RadarTools> Client::fetchRadarTools(const std::string& icao) {
    Res<RadarTools> result;
    const std::string field = upper(trim(icao));
    if (field.size() != 4) {
        result.error = "A four-letter airport code is required.";
        return result;
    }
    std::wstring endpoint = L"/api/radar-tools?icao=" + utf8ToWide(urlEncode(field));
    // /api/radar-tools is protected by the normal API authorisation for a
    // desktop caller. Send the session cookie and bearer token exactly like the
    // replay list; without them the API answers 401 and the page stays empty.
    HttpResponse response = httpGetAuth(url(endpoint), cookieHeader(), token, 12000);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        return result;
    }
    J data = response.json();
    if (!data.isObject()) {
        result.error = "The Radar Tools endpoint returned an invalid frame.";
        return result;
    }
    RadarTools tools;
    tools.airport = str(data, "airport", field);
    tools.generatedAt = (long long)(data["generated_at"].isNumber() ? data["generated_at"].number : 0);

    const J& landing = data["landing"];
    if (landing.isObject()) {
        tools.first = str(landing, "first");
        tools.landingRunway = str(landing, "runway");
    }
    const J& next = landing["next"];
    if (next.isArray()) {
        for (const J& item : next.items) {
            LandingCandidate row;
            row.order = num(item, "order");
            row.callsign = str(item, "callsign");
            row.type = str(item, "type");
            row.runway = str(item, "runway");
            row.distanceNm = dbl(item, "distance_nm");
            row.etaSec = item["eta_sec"].isNumber() ? num(item, "eta_sec") : -1;
            row.altitudeFt = num(item, "altitude_ft");
            row.speedKt = num(item, "speed_kt");
            row.onGround = flag(item, "on_ground");
            if (!row.callsign.empty()) tools.landing.push_back(std::move(row));
        }
    }

    const J& unplanned = data["unplanned"];
    if (unplanned.isArray()) {
        for (const J& item : unplanned.items) {
            UnplannedAircraft row;
            row.callsign = str(item, "callsign");
            row.type = str(item, "type");
            row.distanceNm = dbl(item, "distance_nm");
            row.altitudeFt = num(item, "altitude_ft");
            row.speedKt = num(item, "speed_kt");
            row.heading = num(item, "heading");
            row.onGround = flag(item, "on_ground");
            if (!row.callsign.empty()) tools.unplanned.push_back(std::move(row));
        }
    }

    const J& weather = data["weather"];
    if (weather.isObject()) {
        tools.weather.available = flag(weather, "available");
        tools.weather.source = str(weather, "source");
        tools.weather.station = str(weather, "station", field);
        tools.weather.metar = str(weather, "metar");
        tools.weather.taf = str(weather, "taf");
        tools.weather.runway = str(weather, "runway");
        tools.weather.reason = str(weather, "reason");
        const J& wind = weather["wind"];
        if (wind.isObject()) {
            tools.weather.windDirection = num(wind, "direction");
            tools.weather.windSpeedKt = num(wind, "speed_kt");
            tools.weather.windGustKt = num(wind, "gust_kt");
        }
        if (!tools.weather.available) {
            // A calm unavailable state, never a stale runway recommendation.
            tools.weather.runway.clear();
            tools.weather.reason.clear();
        }
    }

    const J& goArounds = data["go_arounds"];
    if (goArounds.isObject()) {
        tools.goArounds.date = str(goArounds, "date");
        tools.goArounds.total = num(goArounds, "total");
        auto readRows = [&](const char* name, const char* labelKey,
                            std::vector<GoAroundStatRow>& out) {
            const J& rows = goArounds[name];
            if (!rows.isArray()) return;
            for (const J& item : rows.items) {
                GoAroundStatRow row;
                row.label = str(item, labelKey);
                row.count = num(item, "count");
                if (!row.label.empty() && row.count > 0) out.push_back(std::move(row));
            }
        };
        readRows("by_runway", "runway", tools.goArounds.byRunway);
        readRows("by_type", "type", tools.goArounds.byType);
        readRows("top", "callsign", tools.goArounds.top);
    }

    const J& replay = data["replay"];
    if (replay.isObject()) {
        tools.replay.available = flag(replay, "available");
        tools.replay.from = (long long)(replay["from"].isNumber() ? replay["from"].number : 0);
        tools.replay.to = (long long)(replay["to"].isNumber() ? replay["to"].number : 0);
        tools.replay.frames = num(replay, "frames");
    }

    result.value = std::move(tools);
    result.ok = true;
    return result;
}

Res<std::vector<std::string>> Client::fetchApproachCharts(const std::string& icao) {
    Res<std::vector<std::string>> result;
    const std::string code = upper(trim(icao));
    if (code.size() != 4) {
        result.error = "A four-letter airport code is required.";
        return result;
    }
    HttpResponse response = httpGetAuth(url(L"/approaches.php?icao=" + utf8ToWide(urlEncode(code))),
                                        cookieHeader(), token, 10000);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        return result;
    }
    J data = response.json();
    if (!data.isArray()) {
        result.error = "The chart list was not an array.";
        return result;
    }
    for (const J& item : data.items) {
        if (!item.isString()) continue;
        std::string file = item.text;
        if (file.size() > 4 && lower(file.substr(file.size() - 4)) == ".svg") {
            result.value.push_back(std::move(file));
        }
    }
    result.ok = true;
    return result;
}

Res<bool> Client::recordGoAround(const std::string& airportCode, const std::string& runway,
                                 const std::string& callsign, const std::string& type) {
    Res<bool> result;
    const std::string field = upper(trim(airportCode));
    const std::string cleanCallsign = trim(callsign);
    if (field.size() != 4 || cleanCallsign.empty()) {
        result.error = "A go-around needs an airport and a callsign.";
        return result;
    }
    // The API accepts only letters/digits/hyphen for the type. Feed types are
    // usually clean, but a slash suffix must not silently discard the event.
    std::string cleanType;
    for (char c : trim(type)) {
        if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
            (c >= '0' && c <= '9') || c == '-') {
            cleanType.push_back(c);
            if (cleanType.size() == 8) break;
        }
    }
    if (csrf.empty()) {
        Res<std::string> token = fetchCsrf();
        if (!token.ok) {
            result.status = token.status;
            result.error = token.error;
            return result;
        }
        csrf = token.value;
    }
    const std::string payload = "{\"airport\":\"" + jsonEscape(field) +
        "\",\"runway\":\"" + jsonEscape(trim(runway)) +
        "\",\"callsign\":\"" + jsonEscape(cleanCallsign) +
        "\",\"type\":\"" + jsonEscape(cleanType) +
        "\",\"ts\":" + std::to_string(epochNow()) + "}";
    const std::string origin = wideToUtf8(url(L""));
    std::string headers = "Content-Type: application/json\r\n";
    headers += "Accept: application/json\r\n";
    headers += "X-ATASOFT-CSRF: " + csrf + "\r\n";
    headers += "Origin: " + origin + "\r\n";
    headers += "Referer: " + origin + "/\r\n";
    HttpResponse response = httpPost(url(L"/api/goarounds"), payload, cookieHeader(), token,
                                     8000, headers);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        if (response.status == 403) csrf.clear();
        return result;
    }
    result.value = true;
    result.ok = true;
    return result;
}

Res<UpdateInfo> Client::fetchUpdate() {
    Res<UpdateInfo> result;
    std::wstring endpoint = L"/api/v24/update.php?channel=stable&version=" + std::wstring(APP_VERSION);
    HttpResponse response = httpGet(url(endpoint), {}, 10000);
    result.status = response.status;
    if (!response.ok()) {
        result.error = errorFrom(response);
        return result;
    }
    J data = response.json();
    UpdateInfo info;
    info.ok = flag(data, "ok");
    info.available = flag(data, "update_available");
    info.mandatory = flag(data, "mandatory");
    info.version = str(data, "version");
    info.installerUrl = str(data, "installer_url");
    const J& notes = data["notes"];
    if (notes.isArray()) {
        for (const J& note : notes.items) {
            if (!info.notes.empty()) info.notes += "\n";
            info.notes += note.str();
        }
    }
    const J& files = data["files"];
    if (files.isArray()) {
        for (const J& item : files.items) {
            UpdateFile file;
            file.path = str(item, "path");
            file.url = str(item, "url");
            file.sha256 = str(item, "sha256");
            file.size = (uint64_t)(item["size"].isNumber() ? item["size"].number : 0);
            info.files.push_back(std::move(file));
        }
    }
    result.ok = true;
    result.value = std::move(info);
    return result;
}

} // namespace atc
