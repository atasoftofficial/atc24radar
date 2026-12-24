#pragma once

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <winhttp.h>
#include <wincrypt.h>
#include <bcrypt.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shlwapi.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <cctype>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <functional>
#include <map>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <thread>
#include <unordered_map>
#include <vector>

#pragma comment(lib, "winhttp.lib")
#pragma comment(lib, "crypt32.lib")
#pragma comment(lib, "bcrypt.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "shlwapi.lib")
#pragma comment(lib, "ole32.lib")

namespace atc {

constexpr const wchar_t* APP_NAME = L"ATC24 Radar";
constexpr const wchar_t* APP_VERSION = L"10.0.0";
constexpr const wchar_t* APP_PUBLISHER = L"ATASOFT";
constexpr const char* APP_VERSION_A = "10.0.0";
// Feature marker, not the app version: the release that introduced the
// optional Suggested theme. Keep it pinned so an update does not ask every
// controller to choose a theme again.
constexpr const wchar_t* SUGGESTED_AUTO_VERSION = L"9.1.2.1";
constexpr const wchar_t* DEFAULT_ORIGIN = L"https://atc24radar.atasoft.xyz";
constexpr const wchar_t* DOWNLOAD_URL = L"https://atc24radar.atasoft.xyz/download/latest-version";
constexpr const wchar_t* PROTOCOL = L"atc24radar";

// Ground/airport scope zoom. The scope range maps to 44% of the short side, so
// 0.015 NM shows about a 0.034 NM window: every published apron can fill the
// scope for ground work, including the smallest pads. The web scope keeps its
// own one-NM floor; only the Windows scope goes this close.
constexpr float MIN_SCOPE_RANGE_NM = 0.015f;
constexpr float OLD_SCOPE_FLOOR_NM = 0.5f;
constexpr float SCOPE_NM_UNITS = 33.0714286f;

// Screen pixels per world unit at a scope range. The projection, the zoom
// anchor and the heading tool all call this, so the range floor cannot drift
// between them (a 1 NM clamp in the projection used to cancel the closer floor
// in App::zoomTo).
inline float scopePixelsPerUnit(float radiusPx, float rangeNm) {
    return radiusPx / (std::max(MIN_SCOPE_RANGE_NM, rangeNm) * SCOPE_NM_UNITS);
}

// One range-button or +/- key step. Above the old 0.5 NM floor the fixed NM
// step is unchanged; inside the new ground band the zoom halves/doubles so a
// single press cannot jump straight to the apron floor.
inline float steppedScopeRange(float current, float stepNm, bool zoomIn) {
    if (current <= 0.0f) current = MIN_SCOPE_RANGE_NM;
    if (zoomIn) {
        const float additive = current - stepNm;
        return additive >= OLD_SCOPE_FLOOR_NM ? additive : current * 0.5f;
    }
    return current < 1.0f ? current * 2.0f : current + stepNm;
}

// Range label for the scale bar and the Discord detail line ("20 NM",
// "2.5 NM", "0.015 NM").
inline std::wstring scopeRangeText(float rangeNm) {
    wchar_t text[24];
    swprintf(text, 24, L"%g NM", (double)rangeNm);
    return text;
}

std::wstring utf8ToWide(const std::string& value);
std::string wideToUtf8(const std::wstring& value);
std::string trim(std::string value);
std::string lower(std::string value);
std::string upper(std::string value);
// Same key the shared flight board uses: upper case, whitespace/_/- runs
// collapsed to one dash, ends trimmed.
std::string boardKey(std::string value);
std::vector<std::string> split(const std::string& value, char sep);
std::string urlEncode(const std::string& value);
std::wstring formatBytes(uint64_t bytes);
std::string isoUtcNow();

// ---------------------------------------------------------------------------
// Minimal JSON DOM. The public API returns a few kB of well-formed JSON, so a
// focused parser is preferable to a heavyweight third-party dependency in an
// unsigned desktop binary.
// ---------------------------------------------------------------------------
struct J {
    enum class Type { Null, Bool, Number, String, Array, Object };
    Type type = Type::Null;
    bool boolean = false;
    double number = 0.0;
    std::string text;
    std::vector<J> items;
    std::vector<std::pair<std::string, J>> fields;

    bool isNull() const { return type == Type::Null; }
    bool isObject() const { return type == Type::Object; }
    bool isArray() const { return type == Type::Array; }
    bool isString() const { return type == Type::String; }
    bool isNumber() const { return type == Type::Number; }
    size_t size() const { return type == Type::Array ? items.size() : fields.size(); }

    const J& operator[](const std::string& key) const;
    const J& operator[](size_t index) const;
    const J& at(const std::string& key) const { return (*this)[key]; }
    bool has(const std::string& key) const;
    std::string str(const std::string& fallback = "") const {
        return type == Type::String ? text : fallback;
    }
    double num(double fallback = 0.0) const {
        return type == Type::Number ? number : fallback;
    }
    int integer(int fallback = 0) const {
        return type == Type::Number ? static_cast<int>(number) : fallback;
    }
    bool flag(bool fallback = false) const {
        return type == Type::Bool ? boolean : fallback;
    }

    static J parse(const std::string& body, bool* ok = nullptr);
};

// ---------------------------------------------------------------------------
// HTTP (WinHTTP). Certificate validation stays on and redirects are refused:
// every endpoint this client uses is a fixed HTTPS URL that never redirects.
// ---------------------------------------------------------------------------
struct HttpResponse {
    int status = 0;
    std::string body;
    std::wstring error;
    // E19: true once WinHttpSendRequest accepted the request, so a transport
    // failure before that point can safely retry directly (even for POST).
    bool sent = false;

    bool ok() const { return status >= 200 && status < 300; }
    J json() const { return J::parse(body); }
};

HttpResponse httpRequest(const std::wstring& method, const std::wstring& url,
                         const std::string& body = {}, const std::string& cookie = {},
                         const std::string& bearer = {}, int timeoutMs = 20000,
                         const std::string& extraHeaders = {});

inline HttpResponse httpGet(const std::wstring& url, const std::string& cookie = {}, int timeoutMs = 20000) {
    return httpRequest(L"GET", url, {}, cookie, {}, timeoutMs);
}
// Reads that need the paired desktop session even when the host strips a
// manual Cookie header. Mirrors httpGet's argument order, with the bearer
// token explicit so an ordinary public read cannot accidentally send it.
inline HttpResponse httpGetAuth(const std::wstring& url, const std::string& cookie,
                                const std::string& bearer, int timeoutMs = 20000) {
    return httpRequest(L"GET", url, {}, cookie, bearer, timeoutMs);
}
inline HttpResponse httpPost(const std::wstring& url, const std::string& body,
                             const std::string& cookie = {}, const std::string& bearer = {},
                             int timeoutMs = 20000, const std::string& extraHeaders = {}) {
    return httpRequest(L"POST", url, body, cookie, bearer, timeoutMs, extraHeaders);
}

// One long-lived SSE connection (WinHTTP). It is deliberately small: open,
// read one event, close. The caller owns reconnect/backoff, so a dropped
// stream can never block the UI or the ordinary 1 s polling path.
struct SseStream {
    // 10.0.0: handles are atomic so App::stopLiveFeed() can cancel a read that
    // is blocked in WinHttpQueryDataAvailable from the worker thread (logout,
    // sign-in swap, session expiry) instead of waiting up to a full receive
    // timeout for the stream thread to notice liveRunning=false.
    std::atomic<HINTERNET> session{nullptr};
    std::atomic<HINTERNET> connection{nullptr};
    std::atomic<HINTERNET> request{nullptr};
    std::atomic<bool> cancelled{false};
    std::string buffer;
    int status = 0;

    SseStream() = default;
    ~SseStream() { close(); }
    SseStream(const SseStream&) = delete;
    SseStream& operator=(const SseStream&) = delete;

    bool open(const std::wstring& url, const std::string& cookie, const std::string& bearer,
              int receiveTimeoutMs, std::wstring& error);
    // 1 = event returned, 0 = no complete event yet (timeout), -1 = closed.
    int read(std::string& eventName, std::string& data, std::wstring& error);
    void close();
    // Thread-safe: abort a blocked read without touching the read buffer.
    void cancel();
};

// Origin/URL trust helpers shared by the updater and installer.
// isTrustedOrigin: the canonical site or a real loopback development server.
// isTrustedUpdateUrl: an HTTPS URL whose scheme/host/port match a trusted origin.
// isAllowedMediaUrl: HTTPS image/API URL on the site or a known media CDN.
bool isTrustedOrigin(const std::wstring& origin);
bool isTrustedUpdateUrl(const std::wstring& url, const std::wstring& origin);
bool isAllowedMediaUrl(const std::wstring& url);

using DownloadProgress = std::function<void(uint64_t received, uint64_t total)>;
bool httpDownload(const std::wstring& url, const std::wstring& filePath,
                  DownloadProgress progress, std::wstring& error, int timeoutMs = 120000,
                  uint64_t maxBytes = 0);

// Release versions are dotted digits only ("8.7.1"). They are also used as a
// staging directory name, so a slash, dot segment or space must never reach
// the filesystem.
bool validReleaseVersion(const std::string& version);
// Dotted release versions compare numerically, component by component.
// Missing components count as zero: 8.7.3.1 > 8.7.3 and 8.7.0 == 8.7.
int compareReleaseVersions(const std::string& a, const std::string& b);

// ---------------------------------------------------------------------------
// Crypto and storage
// ---------------------------------------------------------------------------
std::string sha256Hex(const std::string& data);
std::string sha256FileHex(const std::wstring& path);
std::string randomHex(size_t bytes);
bool constantTimeEqual(const std::string& a, const std::string& b);
std::string dpapiProtect(const std::string& plain, const std::string& entropy);
std::optional<std::string> dpapiUnprotect(const std::string& cipher, const std::string& entropy);

bool readFile(const std::wstring& path, std::string& out);
bool writeFileAtomic(const std::wstring& path, const std::string& data);
// Turn 29: private temporary script for the updater/uninstaller. The name is
// prefix + 32 random hex chars + ext, the file is created with CREATE_NEW
// (an existing path is never reused or overwritten) and marked temporary.
// The script deletes itself when it ends, so it cannot be run again.
bool writePrivateTempScript(const std::wstring& dir, const std::wstring& prefix, const std::wstring& ext,
                            const std::string& content, std::wstring& outPath);
// Appends bytes to a UTF-16 path with CreateFileW (safe for Turkish/non-ASCII
// user profile paths); locks the file so concurrent log lines do not interleave.
bool appendUtf8File(const std::wstring& path, const std::string& data);
// Age in seconds, treating a negative difference (system clock moved backward)
// as stale instead of fresh.
long long ageSeconds(long long now, long long then);
bool fileExists(const std::wstring& path);
uint64_t fileSize(const std::wstring& path);
std::wstring appDir();
std::wstring dataDir();
std::wstring joinPath(const std::wstring& a, const std::wstring& b);
std::wstring exePath();
// True for a UNC/network/device path (\\server\share, //server/share or
// \\?\UNC\...). Local drive paths, including \\?\C:\..., and relative paths are
// false. Used before loading the WebView2 loader DLL so a network path can
// never be used to force a DLL load.
bool isNetworkPath(const std::wstring& path);
std::wstring knownFolder(REFKNOWNFOLDERID id);
std::wstring defaultInstallDir();

std::wstring regGetString(HKEY root, const std::wstring& key, const std::wstring& name);
bool regSetString(HKEY root, const std::wstring& key, const std::wstring& name, const std::wstring& value);
bool regDeleteTree(HKEY root, const std::wstring& key);
bool registerProtocol(const std::wstring& exe);
bool openUrl(const std::wstring& url);
void openPath(const std::wstring& path);
bool launchProcess(const std::wstring& exe, const std::wstring& args, bool elevated = false);
void createShortcut(const std::wstring& linkPath, const std::wstring& target,
                    const std::wstring& args, const std::wstring& iconPath,
                    const std::wstring& description, const std::wstring& workingDir);

std::string deviceName();
std::string machineId();

void debugLog(const std::string& line);
// Local security/access event log: %LOCALAPPDATA%\ATC24 Radar\logs\
// local-YYYY-MM-DD-HH-MM-<event>.log. Secrets are masked and the folder is
// bounded (per-file rotation + total size/file cap).
void securityLog(const std::string& event, const std::string& details = "");
std::string maskDesktopSecrets(std::string text);
std::wstring appDataFile(const std::wstring& name);

// Single-instance helper: returns an existing window for the class, or nullptr.
HWND findOtherInstance(const wchar_t* windowClass);

} // namespace atc
