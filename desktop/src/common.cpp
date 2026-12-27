#include "common.h"

#include <cmath>
#include <cstdlib>
#include <ctime>
#include <fstream>
#include <regex>
#include <sstream>

namespace atc {

std::wstring utf8ToWide(const std::string& value) {
    if (value.empty()) return {};
    int length = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(), (int)value.size(), nullptr, 0);
    if (length <= 0) {
        length = MultiByteToWideChar(CP_UTF8, 0, value.data(), (int)value.size(), nullptr, 0);
    }
    std::wstring out(length > 0 ? length : 0, L'\0');
    if (length > 0) {
        MultiByteToWideChar(CP_UTF8, 0, value.data(), (int)value.size(), out.data(), length);
    }
    return out;
}

std::string wideToUtf8(const std::wstring& value) {
    if (value.empty()) return {};
    int length = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value.data(), (int)value.size(), nullptr, 0, nullptr, nullptr);
    if (length <= 0) {
        length = WideCharToMultiByte(CP_UTF8, 0, value.data(), (int)value.size(), nullptr, 0, nullptr, nullptr);
    }
    std::string out(length > 0 ? length : 0, '\0');
    if (length > 0) {
        WideCharToMultiByte(CP_UTF8, 0, value.data(), (int)value.size(), out.data(), length, nullptr, nullptr);
    }
    return out;
}

std::string trim(std::string value) {
    while (!value.empty() && (unsigned char)value.front() <= ' ') value.erase(value.begin());
    while (!value.empty() && (unsigned char)value.back() <= ' ') value.pop_back();
    return value;
}

bool validReleaseVersion(const std::string& version) {
    if (version.empty() || version.size() > 40) return false;
    if (version.front() == '.' || version.back() == '.') return false;
    if (version.find("..") != std::string::npos) return false;
    for (char c : version) {
        if (!(std::isdigit((unsigned char)c) || c == '.')) return false;
    }
    return true;
}

int compareReleaseVersions(const std::string& a, const std::string& b) {
    size_t i = 0;
    size_t j = 0;
    while (i < a.size() || j < b.size()) {
        unsigned long long left = 0;
        unsigned long long right = 0;
        while (i < a.size() && a[i] != '.') left = left * 10 + (unsigned long long)(a[i++] - '0');
        while (j < b.size() && b[j] != '.') right = right * 10 + (unsigned long long)(b[j++] - '0');
        if (left != right) return left < right ? -1 : 1;
        if (i < a.size()) ++i;
        if (j < b.size()) ++j;
    }
    return 0;
}

std::string lower(std::string value) {
    std::transform(value.begin(), value.end(), value.begin(),
                   [](unsigned char c) { return (char)std::tolower(c); });
    return value;
}

std::string boardKey(std::string value) {
    value = upper(trim(value));
    std::string out;
    bool dash = false;
    for (unsigned char ch : value) {
        if (std::isspace(ch) || ch == (unsigned char)0x5F || ch == (unsigned char)0x2D) { dash = !out.empty(); continue; }
        if (dash) { out.push_back((char)0x2D); dash = false; }
        out.push_back((char)ch);
    }
    // flightboard.php board_key(): the server only accepts 2-24 characters
    // matching ^[A-Z0-9][A-Z0-9-]{1,23}$. Returning an invalid native key made
    // a lookup/update possible where the web silently has no record.
    if (out.size() < 2 || out.size() > 24) return {};
    for (unsigned char ch : out) {
        if (!((ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '-')) return {};
    }
    return out;
}

std::string upper(std::string value) {
    std::transform(value.begin(), value.end(), value.begin(),
                   [](unsigned char c) { return (char)std::toupper(c); });
    return value;
}

std::vector<std::string> split(const std::string& value, char sep) {
    std::vector<std::string> out;
    std::string current;
    for (char c : value) {
        if (c == sep) {
            out.push_back(current);
            current.clear();
        } else {
            current.push_back(c);
        }
    }
    out.push_back(current);
    return out;
}

std::string urlEncode(const std::string& value) {
    static const char* hex = "0123456789ABCDEF";
    std::string out;
    for (unsigned char c : value) {
        if (std::isalnum(c) || c == '-' || c == '_' || c == '.' || c == '~') {
            out.push_back((char)c);
        } else {
            out.push_back('%');
            out.push_back(hex[c >> 4]);
            out.push_back(hex[c & 15]);
        }
    }
    return out;
}

std::wstring formatBytes(uint64_t bytes) {
    wchar_t buffer[64];
    if (bytes >= 1024ull * 1024ull * 1024ull) {
        swprintf(buffer, 64, L"%.2f GB", bytes / 1073741824.0);
    } else if (bytes >= 1024ull * 1024ull) {
        swprintf(buffer, 64, L"%.1f MB", bytes / 1048576.0);
    } else if (bytes >= 1024ull) {
        swprintf(buffer, 64, L"%.0f KB", bytes / 1024.0);
    } else {
        swprintf(buffer, 64, L"%llu B", (unsigned long long)bytes);
    }
    return buffer;
}

std::string isoUtcNow() {
    SYSTEMTIME st{};
    GetSystemTime(&st);
    char out[32];
    snprintf(out, sizeof(out), "%04u-%02u-%02uT%02u:%02u:%02uZ",
             st.wYear, st.wMonth, st.wDay, st.wHour, st.wMinute, st.wSecond);
    return out;
}

// ---------------------------------------------------------------------------
// JSON
// ---------------------------------------------------------------------------
const J& J::operator[](const std::string& key) const {
    static const J nullValue{};
    if (type != Type::Object) return nullValue;
    for (const auto& [name, value] : fields) {
        if (name == key) return value;
    }
    return nullValue;
}

const J& J::operator[](size_t index) const {
    static const J nullValue{};
    if (type != Type::Array || index >= items.size()) return nullValue;
    return items[index];
}

bool J::has(const std::string& key) const {
    if (type != Type::Object) return false;
    for (const auto& [name, value] : fields) {
        (void)value;
        if (name == key) return true;
    }
    return false;
}

namespace {
struct JsonParser {
    const char* p;
    const char* end;
    bool ok = true;
    int depth = 0;

    void skip() {
        while (p < end && (*p == ' ' || *p == '\n' || *p == '\r' || *p == '\t')) ++p;
    }
    bool consume(char c) {
        skip();
        if (p < end && *p == c) { ++p; return true; }
        return false;
    }
    void fail() { ok = false; }

    void appendUtf8(std::string& out, uint32_t cp) {
        if (cp <= 0x7F) {
            out.push_back((char)cp);
        } else if (cp <= 0x7FF) {
            out.push_back((char)(0xC0 | (cp >> 6)));
            out.push_back((char)(0x80 | (cp & 0x3F)));
        } else if (cp <= 0xFFFF) {
            out.push_back((char)(0xE0 | (cp >> 12)));
            out.push_back((char)(0x80 | ((cp >> 6) & 0x3F)));
            out.push_back((char)(0x80 | (cp & 0x3F)));
        } else {
            out.push_back((char)(0xF0 | (cp >> 18)));
            out.push_back((char)(0x80 | ((cp >> 12) & 0x3F)));
            out.push_back((char)(0x80 | ((cp >> 6) & 0x3F)));
            out.push_back((char)(0x80 | (cp & 0x3F)));
        }
    }

    uint32_t hex4() {
        uint32_t value = 0;
        for (int i = 0; i < 4; ++i) {
            if (p >= end) { fail(); return 0; }
            char c = *p++;
            value <<= 4;
            if (c >= '0' && c <= '9') value |= (uint32_t)(c - '0');
            else if (c >= 'a' && c <= 'f') value |= (uint32_t)(c - 'a' + 10);
            else if (c >= 'A' && c <= 'F') value |= (uint32_t)(c - 'A' + 10);
            else { fail(); return 0; }
        }
        return value;
    }

    std::string parseString() {
        std::string out;
        if (!consume('"')) { fail(); return {}; }
        while (p < end && ok) {
            unsigned char c = (unsigned char)*p++;
            if (c == '"') return out;
            if (c == '\\') {
                if (p >= end) { fail(); break; }
                char esc = *p++;
                switch (esc) {
                    case '"': out.push_back('"'); break;
                    case '\\': out.push_back('\\'); break;
                    case '/': out.push_back('/'); break;
                    case 'b': out.push_back('\b'); break;
                    case 'f': out.push_back('\f'); break;
                    case 'n': out.push_back('\n'); break;
                    case 'r': out.push_back('\r'); break;
                    case 't': out.push_back('\t'); break;
                    case 'u': {
                        uint32_t cp = hex4();
                        if (cp >= 0xD800 && cp <= 0xDBFF) {
                            if (p + 1 < end && p[0] == '\\' && p[1] == 'u') {
                                const char* save = p;
                                p += 2;
                                const uint32_t low = hex4();
                                if (low >= 0xDC00 && low <= 0xDFFF) {
                                    cp = 0x10000 + ((cp - 0xD800) << 10) + (low - 0xDC00);
                                } else {
                                    // Not a valid low surrogate: keep the next escape
                                    // for the parser and replace the lone high one.
                                    p = save;
                                    cp = 0xFFFD;
                                }
                            } else {
                                cp = 0xFFFD;
                            }
                        } else if (cp >= 0xDC00 && cp <= 0xDFFF) {
                            cp = 0xFFFD;
                        }
                        appendUtf8(out, cp);
                        break;
                    }
                    default: fail(); break;
                }
            } else if (c < 0x20) {
                fail();
            } else {
                out.push_back((char)c);
            }
        }
        fail();
        return out;
    }

    J parseValue() {
        if (++depth > 64) { fail(); return {}; }
        skip();
        if (p >= end) { fail(); return {}; }
        J value;
        if (*p == '{') {
            ++p;
            value.type = J::Type::Object;
            skip();
            if (consume('}')) { --depth; return value; }
            while (ok) {
                std::string key = parseString();
                if (!consume(':')) { fail(); break; }
                J child = parseValue();
                value.fields.emplace_back(std::move(key), std::move(child));
                if (consume(',')) continue;
                if (consume('}')) break;
                fail();
            }
        } else if (*p == '[') {
            ++p;
            value.type = J::Type::Array;
            skip();
            if (consume(']')) { --depth; return value; }
            while (ok) {
                value.items.push_back(parseValue());
                if (consume(',')) continue;
                if (consume(']')) break;
                fail();
            }
        } else if (*p == '"') {
            value.type = J::Type::String;
            value.text = parseString();
        } else if (*p == 't' && end - p >= 4 && std::strncmp(p, "true", 4) == 0) {
            p += 4;
            value.type = J::Type::Bool;
            value.boolean = true;
        } else if (*p == 'f' && end - p >= 5 && std::strncmp(p, "false", 5) == 0) {
            p += 5;
            value.type = J::Type::Bool;
            value.boolean = false;
        } else if (*p == 'n' && end - p >= 4 && std::strncmp(p, "null", 4) == 0) {
            p += 4;
            value.type = J::Type::Null;
        } else if (*p == '-' || (*p >= '0' && *p <= '9')) {
            // Strict RFC 8259 number grammar: no leading '+', no leading zero
            // like 01, no hex, no NaN/Infinity and no overflow to infinity.
            const char* start = p;
            if (*p == '-') ++p;
            if (p >= end) { fail(); return {}; }
            if (*p == '0') {
                ++p;
            } else if (*p >= '1' && *p <= '9') {
                while (p < end && *p >= '0' && *p <= '9') ++p;
            } else {
                fail();
                return {};
            }
            if (p < end && *p == '.') {
                ++p;
                if (p >= end || *p < '0' || *p > '9') { fail(); return {}; }
                while (p < end && *p >= '0' && *p <= '9') ++p;
            }
            if (p < end && (*p == 'e' || *p == 'E')) {
                ++p;
                if (p < end && (*p == '+' || *p == '-')) ++p;
                if (p >= end || *p < '0' || *p > '9') { fail(); return {}; }
                while (p < end && *p >= '0' && *p <= '9') ++p;
            }
            const std::string numberText(start, p);
            char* stop = nullptr;
            const double d = std::strtod(numberText.c_str(), &stop);
            if (stop != numberText.c_str() + numberText.size() || !std::isfinite(d)) {
                fail();
            } else {
                value.type = J::Type::Number;
                value.number = d;
            }
        } else {
            fail();
        }
        --depth;
        return value;
    }
};
} // namespace

J J::parse(const std::string& body, bool* okOut) {
    JsonParser parser{body.data(), body.data() + body.size()};
    J value = parser.parseValue();
    parser.skip();
    bool ok = parser.ok && parser.p == parser.end;
    if (okOut) *okOut = ok;
    if (!ok) return {};
    return value;
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
namespace {
struct InternetHandle {
    HINTERNET value = nullptr;
    ~InternetHandle() { if (value) WinHttpCloseHandle(value); }
    InternetHandle(const InternetHandle&) = delete;
    InternetHandle& operator=(const InternetHandle&) = delete;
    InternetHandle() = default;
};

std::wstring lastErrorText(const wchar_t* prefix) {
    DWORD code = GetLastError();
    wchar_t* message = nullptr;
    FormatMessageW(FORMAT_MESSAGE_ALLOCATE_BUFFER | FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS,
                   nullptr, code, 0, (LPWSTR)&message, 0, nullptr);
    std::wstring out = prefix;
    if (message) {
        out += L": ";
        out += message;
        LocalFree(message);
    } else {
        out += L" (error " + std::to_wstring(code) + L")";
    }
    return out;
}

struct ParsedUrl {
    std::wstring host;
    std::wstring path;
    INTERNET_PORT port = 443;
    bool secure = true;
    bool valid = false;
};

ParsedUrl parseUrl(const std::wstring& url) {
    ParsedUrl out;
    size_t scheme = url.find(L"://");
    if (scheme == std::wstring::npos) return out;
    std::wstring proto = url.substr(0, scheme);
    for (auto& c : proto) c = (wchar_t)towlower(c);
    out.secure = proto == L"https";
    if (!out.secure && proto != L"http") return out;
    size_t hostStart = scheme + 3;
    size_t slash = url.find(L'/', hostStart);
    std::wstring authority = url.substr(hostStart, slash == std::wstring::npos ? std::wstring::npos : slash - hostStart);
    out.path = slash == std::wstring::npos ? L"/" : url.substr(slash);
    if (out.path.empty()) out.path = L"/";
    size_t colon = authority.find(L':');
    if (colon != std::wstring::npos) {
        out.host = authority.substr(0, colon);
        int port = _wtoi(authority.substr(colon + 1).c_str());
        if (port > 0 && port < 65536) out.port = (INTERNET_PORT)port;
    } else {
        out.host = authority;
        out.port = out.secure ? 443 : 80;
    }
    out.valid = !out.host.empty();
    return out;
}

std::wstring hostOnly(const std::wstring& url) {
    ParsedUrl parsed = parseUrl(url);
    return parsed.host;
}

bool isLoopbackHost(const std::wstring& host) {
    return _wcsicmp(host.c_str(), L"127.0.0.1") == 0 ||
           _wcsicmp(host.c_str(), L"localhost") == 0 ||
           host == L"::1";
}
} // namespace

bool isTrustedOrigin(const std::wstring& origin) {
    std::wstring value = origin;
    while (!value.empty() && value.back() == L'/') value.pop_back();
    if (value.empty()) return false;
    ParsedUrl parsed = parseUrl(value + L"/");
    if (!parsed.valid) return false;
    ParsedUrl canonical = parseUrl(DEFAULT_ORIGIN);
    if (!canonical.valid || parsed.secure != canonical.secure || parsed.port != canonical.port) return false;
    if (lower(wideToUtf8(parsed.host)) == lower(wideToUtf8(canonical.host))) return true;
    return !parsed.secure && isLoopbackHost(parsed.host);
}

bool isTrustedUpdateUrl(const std::wstring& url, const std::wstring& origin) {
    std::wstring base = origin;
    while (!base.empty() && base.back() == L'/') base.pop_back();
    if (!isTrustedOrigin(base)) return false;
    ParsedUrl target = parseUrl(url);
    ParsedUrl expected = parseUrl(base + L"/");
    if (!target.valid || !expected.valid) return false;
    if (!target.secure && !isLoopbackHost(target.host)) return false;
    return target.secure == expected.secure
        && target.port == expected.port
        && lower(wideToUtf8(target.host)) == lower(wideToUtf8(expected.host));
}

bool isAllowedMediaUrl(const std::wstring& url) {
    ParsedUrl parsed = parseUrl(url);
    if (!parsed.valid || !parsed.secure) return false;
    const std::string host = lower(wideToUtf8(parsed.host));
    ParsedUrl canonical = parseUrl(DEFAULT_ORIGIN);
    if (canonical.valid && host == lower(wideToUtf8(canonical.host))) return true;
    auto endsWith = [&host](const std::string& suffix) {
        return host.size() >= suffix.size()
            && host.compare(host.size() - suffix.size(), suffix.size(), suffix) == 0;
    };
    return host == "upload.wikimedia.org" || host == "en.wikipedia.org"
        || endsWith(".wikimedia.org") || endsWith(".wikipedia.org")
        || endsWith(".discordapp.com") || endsWith(".discordapp.net");
}

static HttpResponse httpRequestOnce(const std::wstring& method, const std::wstring& url,
                                    const std::string& body, const std::string& cookie,
                                    const std::string& bearer, int timeoutMs,
                                    const std::string& extraHeaders, DWORD accessType) {
    HttpResponse result;
    ParsedUrl parsed = parseUrl(url);
    if (!parsed.valid) {
        result.error = L"Invalid request URL";
        return result;
    }
    // Loopback HTTP exists only for local development. Every remote endpoint
    // must be TLS; a redirect cannot be used to downgrade this either because
    // redirects are disabled below.
    if (!parsed.secure && !isLoopbackHost(parsed.host)) {
        result.error = L"Refusing a non-HTTPS request";
        return result;
    }

    InternetHandle session;
    const std::wstring userAgent = std::wstring(L"ATC24Radar/") + APP_VERSION +
                                   L" (Windows NT 10.0; Win64; x64)";
    session.value = WinHttpOpen(userAgent.c_str(), accessType,
                                WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!session.value) {
        result.error = lastErrorText(L"WinHttpOpen");
        return result;
    }
    // TLS 1.2 is the floor. Some Windows installations still start WinHTTP
    // with older protocols, and the update host then closes the connection
    // before a request can receive a response. TLS 1.3 is added when the SDK
    // and the OS know it; a rejected option leaves the system defaults intact.
#ifdef WINHTTP_OPTION_SECURE_PROTOCOLS
    DWORD secureProtocols = WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2;
#ifdef WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_3
    secureProtocols |= WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_3;
#endif
    WinHttpSetOption(session.value, WINHTTP_OPTION_SECURE_PROTOCOLS,
                     &secureProtocols, sizeof(secureProtocols));
#endif
    // A proxy auto-detection failure must not consume the whole check timeout.
    // The direct fallback in httpRequest gets its own full budget.
    const int resolveTimeout = timeoutMs < 6000 ? timeoutMs : 6000;
    const int connectTimeout = timeoutMs < 8000 ? timeoutMs : 8000;
    WinHttpSetTimeouts(session.value, resolveTimeout, connectTimeout, timeoutMs, timeoutMs);
    DWORD decompression = WINHTTP_DECOMPRESSION_FLAG_ALL;
    WinHttpSetOption(session.value, WINHTTP_OPTION_DECOMPRESSION, &decompression, sizeof(decompression));

    InternetHandle connection;
    connection.value = WinHttpConnect(session.value, parsed.host.c_str(), parsed.port, 0);
    if (!connection.value) {
        result.error = lastErrorText(L"WinHttpConnect");
        return result;
    }

    InternetHandle request;
    request.value = WinHttpOpenRequest(connection.value, method.c_str(), parsed.path.c_str(),
                                       nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES,
                                       parsed.secure ? WINHTTP_FLAG_SECURE : 0);
    if (!request.value) {
        result.error = lastErrorText(L"WinHttpOpenRequest");
        return result;
    }

    DWORD redirectPolicy = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
    WinHttpSetOption(request.value, WINHTTP_OPTION_REDIRECT_POLICY, &redirectPolicy, sizeof(redirectPolicy));

    std::wstring headers = L"Accept: application/json, text/plain, */*\r\n";
    headers += L"X-ATC24-Client: desktop/" + std::wstring(APP_VERSION) + L"\r\n";
    headers += L"Cache-Control: no-cache\r\n";
    if (!cookie.empty()) headers += L"Cookie: " + utf8ToWide(cookie) + L"\r\n";
    if (!bearer.empty()) {
        headers += L"Authorization: Bearer " + utf8ToWide(bearer) + L"\r\n";
        // ATASOFT: hosts that strip Authorization still expose this header to
        // PHP; the public API and the session layer accept the same token here.
        headers += L"X-ATASOFT-KEY: " + utf8ToWide(bearer) + L"\r\n";
    }
    if (!body.empty()) headers += L"Content-Type: application/json\r\n";
    // Callers that need a state-changing request (chat) supply the website's
    // CSRF and same-origin headers. They are kept out of the ordinary reads.
    if (!extraHeaders.empty()) headers += utf8ToWide(extraHeaders);

    BOOL sent = WinHttpSendRequest(request.value,
                                   headers.c_str(), (DWORD)-1L,
                                   body.empty() ? WINHTTP_NO_REQUEST_DATA : (LPVOID)body.data(),
                                   (DWORD)body.size(), (DWORD)body.size(), 0);
    if (!sent) {
        result.error = lastErrorText(L"WinHttpSendRequest");
        return result;
    }
    result.sent = true;
    if (!WinHttpReceiveResponse(request.value, nullptr)) {
        result.error = lastErrorText(L"WinHttpReceiveResponse");
        return result;
    }

    DWORD status = 0;
    DWORD statusSize = sizeof(status);
    WinHttpQueryHeaders(request.value, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                        WINHTTP_HEADER_NAME_BY_INDEX, &status, &statusSize, WINHTTP_NO_HEADER_INDEX);
    result.status = (int)status;

    std::string response;
    DWORD available = 0;
    do {
        available = 0;
        if (!WinHttpQueryDataAvailable(request.value, &available)) {
            result.error = lastErrorText(L"WinHttpQueryDataAvailable");
            result.status = 0;
            break;
        }
        if (available == 0) break;
        if (response.size() + available > 16 * 1024 * 1024) {
            result.error = L"Response larger than 16 MB";
            result.status = 0;
            break;
        }
        size_t offset = response.size();
        response.resize(offset + available);
        DWORD read = 0;
        if (!WinHttpReadData(request.value, response.data() + offset, available, &read)) {
            result.error = lastErrorText(L"WinHttpReadData");
            result.status = 0;
            response.resize(offset);
            break;
        }
        response.resize(offset + read);
    } while (available > 0);
    result.body = std::move(response);
    if (!result.ok() && result.error.empty()) {
        result.error = result.status > 0
            ? L"The server answered HTTP " + std::to_wstring(result.status)
            : L"The server returned no response";
    }

    (void)hostOnly;
    return result;
}

HttpResponse httpRequest(const std::wstring& method, const std::wstring& url,
                         const std::string& body, const std::string& cookie,
                         const std::string& bearer, int timeoutMs,
                         const std::string& extraHeaders) {
    ParsedUrl parsed = parseUrl(url);
    const bool loopback = parsed.valid && isLoopbackHost(parsed.host);
    // Windows can fail inside WPAD/proxy auto-detection even when a direct
    // HTTPS connection works. Try the system proxy first with a short budget,
    // then retry the same request directly. A real HTTP response (403, 404,
    // 500) is not a transport failure and is returned without retrying.
    // A request that changes state (POST) is never replayed automatically: the
    // first attempt may have reached the server even when its response was
    // lost. Only reads get the transport fallback.
    const bool safeToRetry = method == L"GET" || method == L"HEAD";
    const int proxyTimeout = timeoutMs > 12000 ? 10000 : timeoutMs;
    HttpResponse result = httpRequestOnce(method, url, body, cookie, bearer,
                                          proxyTimeout, extraHeaders,
                                          WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY);
    // E19: a POST whose connection never opened (WinHttpOpen / Connect /
    // OpenRequest / SendRequest failed before the server saw it) is also safe
    // to retry directly. Previously a failing WPAD proxy made sign-in and
    // every write fail while reads recovered.
    const bool retryDirect = safeToRetry || (!result.sent && result.status == 0);
    if (!retryDirect || result.ok() || result.status > 0 || loopback) return result;
    HttpResponse direct = httpRequestOnce(method, url, body, cookie, bearer,
                                          timeoutMs, extraHeaders,
                                          WINHTTP_ACCESS_TYPE_NO_PROXY);
    if (direct.ok() || direct.status > 0) return direct;
    return direct.error.empty() ? result : direct;
}

void SseStream::close() {
    HINTERNET req = request.exchange(nullptr);
    if (req) WinHttpCloseHandle(req);
    HINTERNET conn = connection.exchange(nullptr);
    if (conn) WinHttpCloseHandle(conn);
    HINTERNET ses = session.exchange(nullptr);
    if (ses) WinHttpCloseHandle(ses);
    buffer.clear();
}

void SseStream::cancel() {
    // Set the flag first so read() reports cancellation rather than a generic
    // transport error, then close the request handle. WinHTTP aborts a
    // synchronous QueryDataAvailable/ReadData wait on a closed handle.
    cancelled.store(true);
    HINTERNET req = request.exchange(nullptr);
    if (req) WinHttpCloseHandle(req);
}

bool SseStream::open(const std::wstring& url, const std::string& cookie, const std::string& bearer,
                     int receiveTimeoutMs, std::wstring& error) {
    close();
    cancelled.store(false);
    ParsedUrl parsed = parseUrl(url);
    if (!parsed.valid) { error = L"Invalid stream URL"; return false; }
    if (!parsed.secure && !isLoopbackHost(parsed.host)) { error = L"Refusing a non-HTTPS stream"; return false; }

    const std::wstring userAgent = std::wstring(L"ATC24Radar/") + APP_VERSION +
                                   L" (Windows NT 10.0; Win64; x64)";
    auto attempt = [&](DWORD accessType) -> bool {
        close();
        status = 0;
        session = WinHttpOpen(userAgent.c_str(), accessType,
                              WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
        if (!session) { error = lastErrorText(L"WinHttpOpen"); return false; }
#ifdef WINHTTP_OPTION_SECURE_PROTOCOLS
        DWORD secureProtocols = WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2;
#ifdef WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_3
        secureProtocols |= WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_3;
#endif
        WinHttpSetOption(session, WINHTTP_OPTION_SECURE_PROTOCOLS, &secureProtocols, sizeof(secureProtocols));
#endif
        // The stream is normally busy every second, and a quiet heartbeat is
        // 15 s. A receive timeout returns 0 from read() and simply loops, so
        // keeping it at the caller's 8 s means a quiet stream is never torn
        // down AND a thread that was not cancelled still checks liveRunning
        // at least every 8 s. (The old 60 s floor froze logout behind a read.)
        WinHttpSetTimeouts(session, 5000, 5000, 10000, std::max(5000, receiveTimeoutMs));
        DWORD decompression = WINHTTP_DECOMPRESSION_FLAG_ALL;
        WinHttpSetOption(session, WINHTTP_OPTION_DECOMPRESSION, &decompression, sizeof(decompression));

        connection = WinHttpConnect(session, parsed.host.c_str(), parsed.port, 0);
        if (!connection) { error = lastErrorText(L"WinHttpConnect"); close(); status = 0; return false; }
        request = WinHttpOpenRequest(connection, L"GET", parsed.path.c_str(), nullptr,
                                     WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES,
                                     parsed.secure ? WINHTTP_FLAG_SECURE : 0);
        if (!request) { error = lastErrorText(L"WinHttpOpenRequest"); close(); status = 0; return false; }
        DWORD redirectPolicy = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
        WinHttpSetOption(request, WINHTTP_OPTION_REDIRECT_POLICY, &redirectPolicy, sizeof(redirectPolicy));

        std::wstring headers = L"Accept: text/event-stream\r\n";
        headers += L"Cache-Control: no-cache\r\n";
        headers += L"X-ATC24-Client: desktop/" + std::wstring(APP_VERSION) + L"\r\n";
        if (!cookie.empty()) headers += L"Cookie: " + utf8ToWide(cookie) + L"\r\n";
        if (!bearer.empty()) {
            headers += L"Authorization: Bearer " + utf8ToWide(bearer) + L"\r\n";
            headers += L"X-ATASOFT-KEY: " + utf8ToWide(bearer) + L"\r\n";
        }
        if (!WinHttpSendRequest(request, headers.c_str(), (DWORD)-1L,
                                WINHTTP_NO_REQUEST_DATA, 0, 0, 0) ||
            !WinHttpReceiveResponse(request, nullptr)) {
            error = lastErrorText(L"SSE request");
            close();
            status = 0;
            return false;
        }
        DWORD code = 0, size = sizeof(code);
        WinHttpQueryHeaders(request, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                            WINHTTP_HEADER_NAME_BY_INDEX, &code, &size, WINHTTP_NO_HEADER_INDEX);
        status = (int)code;
        if (status != 200) {
            error = L"The live stream answered HTTP " + std::to_wstring(status);
            close();
            return false;
        }
        error.clear();
        return true;
    };
    // E19: the same direct fallback as httpRequest. If the system proxy/WPAD
    // path cannot even open the stream, retry once with no proxy.
    if (attempt(WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY)) return true;
    if (status > 0) return false;
    close();
    return attempt(WINHTTP_ACCESS_TYPE_NO_PROXY);
}

int SseStream::read(std::string& eventName, std::string& data, std::wstring& error) {
    eventName.clear();
    data.clear();
    if (cancelled.load()) { error = L"The live stream was cancelled"; return -1; }
    const HINTERNET req = request.load();
    if (!req) { error = L"The live stream is closed"; return -1; }
    // One frame is a compact JSON dataset. A server or proxy that never sends
    // the frame terminator must not grow this buffer until the process dies.
    constexpr size_t kMaxSseBuffer = 8u * 1024u * 1024u;

    auto takeFrame = [&]() -> bool {
        // A heartbeat is a comment frame with no data. Consume it and look at
        // the next complete frame in the same call; otherwise a queued event
        // would wait for the next network read.
        for (;;) {
            size_t split = buffer.find("\n\n");
            if (split == std::string::npos) return false;
            std::string frame = buffer.substr(0, split);
            buffer.erase(0, split + 2);
            std::string name = "message";
            std::string payload;
            size_t start = 0;
            while (start <= frame.size()) {
                size_t end = frame.find('\n', start);
                std::string line = frame.substr(start, end == std::string::npos ? std::string::npos : end - start);
                if (!line.empty() && line.back() == '\r') line.pop_back();
                if (line.rfind("event:", 0) == 0) {
                    name = trim(line.substr(6));
                } else if (line.rfind("data:", 0) == 0) {
                    std::string chunk = line.substr(5);
                    if (!chunk.empty() && chunk.front() == ' ') chunk.erase(0, 1);
                    if (!payload.empty()) payload += '\n';
                    payload += chunk;
                }
                if (end == std::string::npos) break;
                start = end + 1;
            }
            if (payload.empty()) continue;
            eventName = name;
            data = std::move(payload);
            return true;
        }
    };

    for (;;) {
        if (takeFrame()) return 1;
        DWORD available = 0;
        if (cancelled.load() || !request.load()) { error = L"The live stream was cancelled"; return -1; }
        if (!WinHttpQueryDataAvailable(req, &available)) {
            DWORD code = GetLastError();
            if (cancelled.load()) { error = L"The live stream was cancelled"; return -1; }
            if (code == ERROR_WINHTTP_TIMEOUT) return 0;
            error = lastErrorText(L"WinHttpQueryDataAvailable");
            return -1;
        }
        if (available == 0) {
            error = L"The live stream closed";
            return -1;
        }
        if (buffer.size() > kMaxSseBuffer || available > kMaxSseBuffer - buffer.size()) {
            error = L"The live stream frame is larger than 8 MB";
            return -1;
        }
        size_t offset = buffer.size();
        buffer.resize(offset + available);
        DWORD read = 0;
        if (!WinHttpReadData(req, buffer.data() + offset, available, &read)) {
            DWORD code = GetLastError();
            buffer.resize(offset);
            if (cancelled.load()) { error = L"The live stream was cancelled"; return -1; }
            if (code == ERROR_WINHTTP_TIMEOUT) return 0;
            error = lastErrorText(L"WinHttpReadData");
            return -1;
        }
        buffer.resize(offset + read);
        if (buffer.size() > kMaxSseBuffer) {
            error = L"The live stream frame is larger than 8 MB";
            return -1;
        }
        // Keep the frame parser on one newline form.
        if (buffer.find('\r') != std::string::npos) {
            buffer.erase(std::remove(buffer.begin(), buffer.end(), '\r'), buffer.end());
        }
        if (read == 0) {
            error = L"The live stream closed";
            return -1;
        }
    }
}

static bool httpDownloadOnce(const std::wstring& url, const std::wstring& filePath,
                  DownloadProgress progress, std::wstring& error, int timeoutMs,
                  DWORD accessType, uint64_t maxBytes) {
    ParsedUrl parsed = parseUrl(url);
    if (!parsed.valid || (!parsed.secure && !isLoopbackHost(parsed.host))) {
        error = L"Refusing a non-HTTPS download";
        return false;
    }
    // Never write more than the signed manifest's expected size (or a hard
    // 512 MB ceiling when no size was supplied) to disk.
    const uint64_t hardMax = maxBytes > 0 ? maxBytes : (512ull << 20);
    InternetHandle session;
    const std::wstring userAgent = std::wstring(L"ATC24RadarInstaller/") + APP_VERSION;
    session.value = WinHttpOpen(userAgent.c_str(), accessType,
                                WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!session.value) { error = lastErrorText(L"WinHttpOpen"); return false; }
#ifdef WINHTTP_OPTION_SECURE_PROTOCOLS
    DWORD secureProtocols = WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2;
#ifdef WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_3
    secureProtocols |= WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_3;
#endif
    WinHttpSetOption(session.value, WINHTTP_OPTION_SECURE_PROTOCOLS,
                     &secureProtocols, sizeof(secureProtocols));
#endif
    const int resolveTimeout = timeoutMs < 6000 ? timeoutMs : 6000;
    const int connectTimeout = timeoutMs < 8000 ? timeoutMs : 8000;
    WinHttpSetTimeouts(session.value, resolveTimeout, connectTimeout, timeoutMs, timeoutMs);
    InternetHandle connection;
    connection.value = WinHttpConnect(session.value, parsed.host.c_str(), parsed.port, 0);
    if (!connection.value) { error = lastErrorText(L"WinHttpConnect"); return false; }
    InternetHandle request;
    request.value = WinHttpOpenRequest(connection.value, L"GET", parsed.path.c_str(), nullptr,
                                       WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES,
                                       parsed.secure ? WINHTTP_FLAG_SECURE : 0);
    if (!request.value) { error = lastErrorText(L"WinHttpOpenRequest"); return false; }
    DWORD redirectPolicy = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
    WinHttpSetOption(request.value, WINHTTP_OPTION_REDIRECT_POLICY, &redirectPolicy, sizeof(redirectPolicy));
    std::wstring headers = L"Accept: application/octet-stream\r\nX-ATC24-Client: installer/" + std::wstring(APP_VERSION) + L"\r\n";
    if (!WinHttpSendRequest(request.value, headers.c_str(), (DWORD)-1L, WINHTTP_NO_REQUEST_DATA, 0, 0, 0)
        || !WinHttpReceiveResponse(request.value, nullptr)) {
        error = lastErrorText(L"download request");
        return false;
    }
    DWORD status = 0, size = sizeof(status);
    WinHttpQueryHeaders(request.value, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                        WINHTTP_HEADER_NAME_BY_INDEX, &status, &size, WINHTTP_NO_HEADER_INDEX);
    if (status < 200 || status >= 300) {
        error = L"The server answered HTTP " + std::to_wstring(status);
        return false;
    }
    uint64_t total = 0;
    DWORD length = 0, lengthSize = sizeof(length);
    if (WinHttpQueryHeaders(request.value, WINHTTP_QUERY_CONTENT_LENGTH | WINHTTP_QUERY_FLAG_NUMBER,
                            WINHTTP_HEADER_NAME_BY_INDEX, &length, &lengthSize, WINHTTP_NO_HEADER_INDEX)) {
        total = length;
    }
    if (total > hardMax) {
        error = L"The download is larger than the signed manifest says";
        return false;
    }

    HANDLE file = CreateFileW(filePath.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS,
                              FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) {
        error = L"Could not create " + filePath;
        return false;
    }
    bool ok = true;
    uint64_t received = 0;
    std::vector<unsigned char> buffer(256 * 1024);
    for (;;) {
        DWORD available = 0;
        if (!WinHttpQueryDataAvailable(request.value, &available)) { ok = false; break; }
        if (available == 0) break;
        DWORD toRead = std::min<DWORD>(available, (DWORD)buffer.size());
        DWORD read = 0;
        if (!WinHttpReadData(request.value, buffer.data(), toRead, &read)) { ok = false; break; }
        if (read == 0) break;
        if (received + read > hardMax) {
            error = L"The download is larger than the signed manifest says";
            ok = false;
            break;
        }
        DWORD written = 0;
        if (!WriteFile(file, buffer.data(), read, &written, nullptr) || written != read) { ok = false; break; }
        received += read;
        if (progress) progress(received, total);
    }
    CloseHandle(file);
    if (!ok) {
        error = lastErrorText(L"Download interrupted");
        DeleteFileW(filePath.c_str());
        return false;
    }
    if (total > 0 && received != total) {
        error = L"Download ended early (" + std::to_wstring(received) + L" of " + std::to_wstring(total) + L" bytes)";
        DeleteFileW(filePath.c_str());
        return false;
    }
    return true;
}

bool httpDownload(const std::wstring& url, const std::wstring& filePath,
                  DownloadProgress progress, std::wstring& error, int timeoutMs,
                  uint64_t maxBytes) {
    for (int attempt = 1; attempt <= 3; ++attempt) {
        std::wstring attemptError;
        // The second attempt bypasses the system proxy. A failed automatic
        // proxy must not stop a valid update from downloading.
        const DWORD accessType = attempt == 2
            ? WINHTTP_ACCESS_TYPE_NO_PROXY : WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY;
        if (httpDownloadOnce(url, filePath, progress, attemptError, timeoutMs, accessType, maxBytes)) {
            error.clear();
            return true;
        }
        error = attemptError;
        if (attempt < 3) {
            // A failed attempt deletes its partial file before returning.
            DeleteFileW(filePath.c_str());
            Sleep(900 * attempt);
        }
    }
    return false;
}

// ---------------------------------------------------------------------------
// SHA-256
// ---------------------------------------------------------------------------
namespace {
constexpr uint32_t SHA_K[64] = {
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};

inline uint32_t rotr(uint32_t x, uint32_t n) { return (x >> n) | (x << (32 - n)); }

std::array<uint8_t, 32> sha256(const std::string& data) {
    uint32_t h[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                     0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
    std::vector<uint8_t> msg(data.begin(), data.end());
    uint64_t bitLength = (uint64_t)data.size() * 8;
    msg.push_back(0x80);
    while (msg.size() % 64 != 56) msg.push_back(0);
    for (int i = 7; i >= 0; --i) msg.push_back((uint8_t)(bitLength >> (i * 8)));

    for (size_t chunk = 0; chunk < msg.size(); chunk += 64) {
        uint32_t w[64]{};
        for (int i = 0; i < 16; ++i) {
            w[i] = ((uint32_t)msg[chunk + i * 4] << 24) | ((uint32_t)msg[chunk + i * 4 + 1] << 16) |
                   ((uint32_t)msg[chunk + i * 4 + 2] << 8) | (uint32_t)msg[chunk + i * 4 + 3];
        }
        for (int i = 16; i < 64; ++i) {
            uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
            uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16] + s0 + w[i - 7] + s1;
        }
        uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
        for (int i = 0; i < 64; ++i) {
            uint32_t s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            uint32_t ch = (e & f) ^ (~e & g);
            uint32_t temp1 = hh + s1 + ch + SHA_K[i] + w[i];
            uint32_t s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
            uint32_t temp2 = s0 + maj;
            hh = g; g = f; f = e; e = d + temp1; d = c; c = b; b = a; a = temp1 + temp2;
        }
        h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
    }
    std::array<uint8_t, 32> out{};
    for (int i = 0; i < 8; ++i) {
        out[i * 4] = (uint8_t)(h[i] >> 24);
        out[i * 4 + 1] = (uint8_t)(h[i] >> 16);
        out[i * 4 + 2] = (uint8_t)(h[i] >> 8);
        out[i * 4 + 3] = (uint8_t)h[i];
    }
    return out;
}
} // namespace

std::string sha256Hex(const std::string& data) {
    auto digest = sha256(data);
    static const char* hex = "0123456789abcdef";
    std::string out;
    out.reserve(64);
    for (uint8_t byte : digest) {
        out.push_back(hex[byte >> 4]);
        out.push_back(hex[byte & 15]);
    }
    return out;
}

std::string sha256FileHex(const std::wstring& path) {
    HANDLE file = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING,
                              FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return {};
    std::string data;
    std::vector<char> buffer(256 * 1024);
    DWORD read = 0;
    while (ReadFile(file, buffer.data(), (DWORD)buffer.size(), &read, nullptr) && read > 0) {
        data.append(buffer.data(), read);
    }
    CloseHandle(file);
    return sha256Hex(data);
}

std::string randomHex(size_t bytes) {
    std::vector<unsigned char> buffer(bytes);
    if (!BCRYPT_SUCCESS(BCryptGenRandom(nullptr, buffer.data(), (ULONG)buffer.size(),
                                       BCRYPT_USE_SYSTEM_PREFERRED_RNG))) {
        return {};
    }
    static const char* hex = "0123456789abcdef";
    std::string out;
    out.reserve(bytes * 2);
    for (unsigned char byte : buffer) {
        out.push_back(hex[byte >> 4]);
        out.push_back(hex[byte & 15]);
    }
    return out;
}

bool constantTimeEqual(const std::string& a, const std::string& b) {
    if (a.size() != b.size()) return false;
    unsigned char diff = 0;
    for (size_t i = 0; i < a.size(); ++i) diff |= (unsigned char)(a[i] ^ b[i]);
    return diff == 0;
}

std::string dpapiProtect(const std::string& plain, const std::string& entropy) {
    DATA_BLOB in{(DWORD)plain.size(), (BYTE*)plain.data()};
    DATA_BLOB extra{(DWORD)entropy.size(), (BYTE*)entropy.data()};
    DATA_BLOB out{};
    if (!CryptProtectData(&in, L"ATC24 Radar session", &extra, nullptr, nullptr,
                          CRYPTPROTECT_UI_FORBIDDEN, &out)) {
        return {};
    }
    std::string result((char*)out.pbData, out.cbData);
    LocalFree(out.pbData);
    return result;
}

std::optional<std::string> dpapiUnprotect(const std::string& cipher, const std::string& entropy) {
    if (cipher.empty()) return std::nullopt;
    DATA_BLOB in{(DWORD)cipher.size(), (BYTE*)cipher.data()};
    DATA_BLOB extra{(DWORD)entropy.size(), (BYTE*)entropy.data()};
    DATA_BLOB out{};
    if (!CryptUnprotectData(&in, nullptr, &extra, nullptr, nullptr,
                            CRYPTPROTECT_UI_FORBIDDEN, &out)) {
        return std::nullopt;
    }
    std::string result((char*)out.pbData, out.cbData);
    LocalFree(out.pbData);
    return result;
}

// ---------------------------------------------------------------------------
// Files and paths
// ---------------------------------------------------------------------------
bool readFile(const std::wstring& path, std::string& out) {
    HANDLE file = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE,
                              nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return false;
    LARGE_INTEGER size{};
    if (!GetFileSizeEx(file, &size) || size.QuadPart > 64 * 1024 * 1024) {
        CloseHandle(file);
        return false;
    }
    out.resize((size_t)size.QuadPart);
    DWORD read = 0;
    size_t offset = 0;
    while (offset < out.size()) {
        DWORD chunk = (DWORD)std::min<size_t>(out.size() - offset, 1 << 20);
        if (!ReadFile(file, out.data() + offset, chunk, &read, nullptr) || read == 0) break;
        offset += read;
    }
    CloseHandle(file);
    out.resize(offset);
    return offset == (size_t)size.QuadPart;
}

bool writeFileAtomic(const std::wstring& path, const std::string& data) {
    std::wstring tmp = path + L".tmp";
    HANDLE file = CreateFileW(tmp.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS,
                              FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return false;
    DWORD written = 0;
    BOOL ok = WriteFile(file, data.data(), (DWORD)data.size(), &written, nullptr);
    CloseHandle(file);
    if (!ok || written != data.size()) {
        DeleteFileW(tmp.c_str());
        return false;
    }
    if (!MoveFileExW(tmp.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
        DeleteFileW(tmp.c_str());
        return false;
    }
    return true;
}

bool appendUtf8File(const std::wstring& path, const std::string& data) {
    HANDLE file = CreateFileW(path.c_str(), FILE_APPEND_DATA,
                              FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                              nullptr, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return false;
    bool ok = true;
    size_t offset = 0;
    while (offset < data.size()) {
        const DWORD chunk = (DWORD)std::min<size_t>(data.size() - offset, 1024u * 1024u);
        DWORD written = 0;
        if (!WriteFile(file, data.data() + offset, chunk, &written, nullptr) || written == 0) {
            ok = false;
            break;
        }
        offset += written;
    }
    CloseHandle(file);
    return ok;
}

long long ageSeconds(long long now, long long then) {
    if (then <= 0) return 999999999LL;
    if (now < then) return 999999999LL;
    return now - then;
}

bool fileExists(const std::wstring& path) {
    DWORD attrs = GetFileAttributesW(path.c_str());
    return attrs != INVALID_FILE_ATTRIBUTES && !(attrs & FILE_ATTRIBUTE_DIRECTORY);
}

uint64_t fileSize(const std::wstring& path) {
    WIN32_FILE_ATTRIBUTE_DATA data{};
    if (!GetFileAttributesExW(path.c_str(), GetFileExInfoStandard, &data)) return 0;
    return ((uint64_t)data.nFileSizeHigh << 32) | data.nFileSizeLow;
}

std::wstring exePath() {
    wchar_t buffer[MAX_PATH * 4];
    DWORD length = GetModuleFileNameW(nullptr, buffer, (DWORD)std::size(buffer));
    return std::wstring(buffer, length);
}

std::wstring appDir() {
    std::wstring path = exePath();
    size_t slash = path.find_last_of(L"\\/");
    return slash == std::wstring::npos ? L"." : path.substr(0, slash);
}

std::wstring dataDir() {
    std::wstring base = knownFolder(FOLDERID_LocalAppData);
    std::wstring dir = joinPath(joinPath(base, L"ATC24 Radar"), L"");
    CreateDirectoryW(joinPath(base, L"ATC24 Radar").c_str(), nullptr);
    return dir;
}

bool isNetworkPath(const std::wstring& path) {
    if (path.empty()) return false;
    std::wstring p = path;
    for (wchar_t& c : p) {
        if (c == L'/') c = L'\\';
        if (c >= L'A' && c <= L'Z') c = (wchar_t)(c + 32);
    }
    // Extended-length UNC form: \\?\UNC\server\share...
    if (p.rfind(L"\\\\?\\unc\\", 0) == 0) return true;
    // Extended-length local path (\\?\C:\...) is not a network path.
    if (p.rfind(L"\\\\?\\", 0) == 0) return false;
    // A leading double backslash is a UNC path or a device namespace.
    return p.rfind(L"\\\\", 0) == 0;
}

std::wstring joinPath(const std::wstring& a, const std::wstring& b) {
    if (a.empty()) return b;
    if (b.empty()) return a;
    wchar_t last = a.back();
    if (last == L'\\' || last == L'/') return a + b;
    return a + L"\\" + b;
}

std::wstring knownFolder(REFKNOWNFOLDERID id) {
    wchar_t* path = nullptr;
    if (SUCCEEDED(SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, nullptr, &path)) && path) {
        std::wstring out(path);
        CoTaskMemFree(path);
        return out;
    }
    return {};
}

std::wstring defaultInstallDir() {
    std::wstring base = knownFolder(FOLDERID_ProgramFilesX86);
    if (base.empty()) base = L"C:\\Program Files (x86)";
    return joinPath(base, L"ATC24 Radar");
}

std::wstring appDataFile(const std::wstring& name) {
    return joinPath(dataDir(), name);
}

// ---------------------------------------------------------------------------
// Registry, shell and process helpers
// ---------------------------------------------------------------------------
std::wstring regGetString(HKEY root, const std::wstring& key, const std::wstring& name) {
    HKEY handle = nullptr;
    if (RegOpenKeyExW(root, key.c_str(), 0, KEY_READ, &handle) != ERROR_SUCCESS) return {};
    wchar_t buffer[2048];
    DWORD size = sizeof(buffer);
    DWORD type = 0;
    std::wstring out;
    if (RegQueryValueExW(handle, name.c_str(), nullptr, &type, (LPBYTE)buffer, &size) == ERROR_SUCCESS
        && (type == REG_SZ || type == REG_EXPAND_SZ)) {
        out.assign(buffer, size / sizeof(wchar_t));
        while (!out.empty() && out.back() == L'\0') out.pop_back();
    }
    RegCloseKey(handle);
    return out;
}

bool regSetString(HKEY root, const std::wstring& key, const std::wstring& name, const std::wstring& value) {
    HKEY handle = nullptr;
    if (RegCreateKeyExW(root, key.c_str(), 0, nullptr, 0, KEY_WRITE, nullptr, &handle, nullptr) != ERROR_SUCCESS) {
        return false;
    }
    LSTATUS status = RegSetValueExW(handle, name.c_str(), 0, REG_SZ, (const BYTE*)value.c_str(),
                                    (DWORD)((value.size() + 1) * sizeof(wchar_t)));
    RegCloseKey(handle);
    return status == ERROR_SUCCESS;
}

bool regDeleteTree(HKEY root, const std::wstring& key) {
    LSTATUS status = RegDeleteTreeW(root, key.c_str());
    return status == ERROR_SUCCESS || status == ERROR_FILE_NOT_FOUND;
}

bool registerProtocol(const std::wstring& exe) {
    std::wstring base = std::wstring(L"Software\\Classes\\") + PROTOCOL;
    bool ok = regSetString(HKEY_CURRENT_USER, base, L"", L"URL:ATC24 Radar Protocol");
    ok = regSetString(HKEY_CURRENT_USER, base, L"URL Protocol", L"") && ok;
    ok = regSetString(HKEY_CURRENT_USER, base + L"\\DefaultIcon", L"", L"\"" + exe + L"\",0") && ok;
    ok = regSetString(HKEY_CURRENT_USER, base + L"\\shell\\open\\command", L"",
                      L"\"" + exe + L"\" \"%1\"") && ok;
    return ok;
}

namespace {
std::wstring environmentValue(const wchar_t* name) {
    DWORD length = GetEnvironmentVariableW(name, nullptr, 0);
    if (length == 0) return {};
    std::wstring value(length, L'\0');
    DWORD written = GetEnvironmentVariableW(name, value.data(), length);
    if (written == 0 || written >= length) return {};
    value.resize(written);
    return value;
}

bool launchBrowser(const std::wstring& exe, const std::wstring& url) {
    if (exe.empty() || !fileExists(exe)) return false;
    SHELLEXECUTEINFOW info{};
    info.cbSize = sizeof(info);
    info.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_FLAG_NO_UI;
    info.lpVerb = L"open";
    info.lpFile = exe.c_str();
    info.lpParameters = url.c_str();
    info.nShow = SW_SHOWNORMAL;
    if (!ShellExecuteExW(&info)) return false;
    if (info.hProcess) CloseHandle(info.hProcess);
    return true;
}

bool launchDetached(const std::wstring& command) {
    // Used only for the final `cmd /c start` browser fallback. CreateProcessW
    // avoids ShellExecuteEx, so a broken shell association in one branch does
    // not block the fallback that Windows itself uses from Explorer.
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    PROCESS_INFORMATION process{};
    std::wstring mutableCommand = command;
    if (!CreateProcessW(nullptr, mutableCommand.data(), nullptr, nullptr, FALSE,
                        CREATE_NO_WINDOW, nullptr, nullptr, &startup, &process)) {
        return false;
    }
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);
    return true;
}
} // namespace

bool openUrl(const std::wstring& url) {
    if (url.empty()) return false;
    const bool http = url.rfind(L"https://", 0) == 0 || url.rfind(L"http://", 0) == 0;
    if (!http || url.find(L'"') != std::wstring::npos) return false;
    // Default browser first: the controller's own choice is the least
    // surprising target and is usually Chrome or Edge. If Windows has no
    // usable http(s) association (or it fails), fall back to the two browsers
    // this desktop release explicitly supports instead of leaving the user on
    // the "waiting for your browser" panel.
    SHELLEXECUTEINFOW info{};
    info.cbSize = sizeof(info);
    info.fMask = SEE_MASK_NOCLOSEPROCESS;
    info.lpVerb = L"open";
    info.lpFile = url.c_str();
    info.nShow = SW_SHOWNORMAL;
    if (ShellExecuteExW(&info)) {
        if (info.hProcess) CloseHandle(info.hProcess);
        return true;
    }

    // The Unicode ShellExecute path is a second chance for hosts where the
    // extended call returns without an association (some locked-down shells).
    HINSTANCE plain = ShellExecuteW(nullptr, L"open", url.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
    if (reinterpret_cast<INT_PTR>(plain) > 32) return true;

    const std::wstring programFiles = environmentValue(L"ProgramFiles");
    const std::wstring programFilesX86 = environmentValue(L"ProgramFiles(x86)");
    const std::wstring localAppData = environmentValue(L"LOCALAPPDATA");
    const std::wstring candidates[] = {
        programFiles + L"\\Google\\Chrome\\Application\\chrome.exe",
        programFilesX86 + L"\\Google\\Chrome\\Application\\chrome.exe",
        localAppData + L"\\Google\\Chrome\\Application\\chrome.exe",
        programFilesX86 + L"\\Microsoft\\Edge\\Application\\msedge.exe",
        programFiles + L"\\Microsoft\\Edge\\Application\\msedge.exe",
        localAppData + L"\\Microsoft\\Edge\\Application\\msedge.exe",
    };
    for (const auto& candidate : candidates) {
        if (launchBrowser(candidate, url)) return true;
    }
    // Last resort: the URL protocol handler itself. This still opens the
    // user's default browser in environments where the shell association is
    // registered but ShellExecuteEx could not resolve it directly.
    std::wstring rundll = environmentValue(L"SystemRoot") + L"\\System32\\rundll32.exe";
    if (fileExists(rundll)) {
        std::wstring args = L"url.dll,FileProtocolHandler \"" + url + L"\"";
        if (launchProcess(rundll, args, false)) return true;
    }
    // Final fallback: the same command Explorer's address bar uses. It is
    // deliberately last and the URL is http(s)-checked above; the empty title
    // keeps cmd from treating the URL as the window title.
    const std::wstring comspec = environmentValue(L"ComSpec");
    if (!comspec.empty() && fileExists(comspec)) {
        std::wstring command = L"\"" + comspec + L"\" /d /s /c start \"\" \"" + url + L"\"";
        if (launchDetached(command)) return true;
    }
    return false;
}

void openPath(const std::wstring& path) {
    ShellExecuteW(nullptr, L"open", path.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
}

bool launchProcess(const std::wstring& exe, const std::wstring& args, bool elevated) {
    SHELLEXECUTEINFOW info{};
    info.cbSize = sizeof(info);
    info.fMask = SEE_MASK_NOCLOSEPROCESS;
    info.lpVerb = elevated ? L"runas" : L"open";
    info.lpFile = exe.c_str();
    info.lpParameters = args.empty() ? nullptr : args.c_str();
    info.lpDirectory = appDir().c_str();
    info.nShow = SW_SHOWNORMAL;
    if (!ShellExecuteExW(&info)) return false;
    if (info.hProcess) CloseHandle(info.hProcess);
    return true;
}

void createShortcut(const std::wstring& linkPath, const std::wstring& target,
                    const std::wstring& args, const std::wstring& iconPath,
                    const std::wstring& description, const std::wstring& workingDir) {
    IShellLinkW* link = nullptr;
    if (FAILED(CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER,
                                IID_IShellLinkW, (void**)&link))) {
        return;
    }
    link->SetPath(target.c_str());
    if (!args.empty()) link->SetArguments(args.c_str());
    if (!workingDir.empty()) link->SetWorkingDirectory(workingDir.c_str());
    if (!iconPath.empty()) link->SetIconLocation(iconPath.c_str(), 0);
    if (!description.empty()) link->SetDescription(description.c_str());
    IPersistFile* file = nullptr;
    if (SUCCEEDED(link->QueryInterface(IID_IPersistFile, (void**)&file))) {
        file->Save(linkPath.c_str(), TRUE);
        file->Release();
    }
    link->Release();
}

std::string deviceName() {
    wchar_t buffer[256];
    DWORD size = (DWORD)std::size(buffer);
    if (GetComputerNameW(buffer, &size)) {
        return wideToUtf8(std::wstring(buffer, size)) + " (Windows)";
    }
    return "Windows PC";
}

std::string machineId() {
    std::wstring guid = regGetString(HKEY_LOCAL_MACHINE, L"SOFTWARE\\Microsoft\\Cryptography", L"MachineGuid");
    if (guid.empty()) guid = utf8ToWide(deviceName());
    return sha256Hex(wideToUtf8(guid)).substr(0, 32);
}

std::string maskDesktopSecrets(std::string text) {
    try {
        static const std::regex keyRe(
            R"((password|passwd|pass|secret|access_token|refresh_token|token|api_key|apikey|key|cookie|authorization|csrf|session_id|session|code|state)=([^&\s;,\"]+))",
            std::regex::icase);
        text = std::regex_replace(text, keyRe, "$1=[redacted]");
        static const std::regex bearerRe(R"(Bearer\s+[A-Za-z0-9._~+/\-]+=*)", std::regex::icase);
        text = std::regex_replace(text, bearerRe, "Bearer [redacted]");
        static const std::regex hexRe(R"(\b[a-fA-F0-9]{32,}\b)");
        text = std::regex_replace(text, hexRe, "[redacted]");
    } catch (...) {
        // Masking must never stop a log write.
    }
    std::string clean;
    clean.reserve(text.size());
    for (unsigned char c : text) {
        clean.push_back((c == '\r' || c == '\n' || c < 0x20) ? ' ' : (char)c);
    }
    if (clean.size() > 500) clean.resize(500);
    return clean;
}

static void trimDesktopLogs(const std::wstring& logsDir) {
    static std::atomic<unsigned long long> lastTrim{0};
    // Monotonic uptime clock: a backward system-clock change must not disable
    // log trimming for hours.
    const unsigned long long now = GetTickCount64();
    const unsigned long long prev = lastTrim.load();
    if (prev != 0 && now >= prev && now - prev < 300000ull) return;
    unsigned long long expected = prev;
    if (!lastTrim.compare_exchange_strong(expected, now)) return;

    struct LogEntry { std::wstring path; uint64_t size; uint64_t stamp; };
    std::vector<LogEntry> entries;
    uint64_t total = 0;
    WIN32_FIND_DATAW fd{};
    HANDLE handle = FindFirstFileW(joinPath(logsDir, L"*.log").c_str(), &fd);
    if (handle == INVALID_HANDLE_VALUE) return;
    do {
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
        LogEntry entry;
        entry.path = joinPath(logsDir, fd.cFileName);
        entry.size = ((uint64_t)fd.nFileSizeHigh << 32) | fd.nFileSizeLow;
        entry.stamp = ((uint64_t)fd.ftLastWriteTime.dwHighDateTime << 32) | fd.ftLastWriteTime.dwLowDateTime;
        entries.push_back(entry);
        total += entry.size;
    } while (FindNextFileW(handle, &fd));
    FindClose(handle);
    if (entries.empty()) return;
    std::sort(entries.begin(), entries.end(), [](const LogEntry& a, const LogEntry& b) {
        return a.stamp < b.stamp;
    });
    const uint64_t maxBytes = 50ull * 1024ull * 1024ull;
    const size_t maxFiles = 3000;
    const uint64_t maxAge = 30ull * 86400ull * 10000000ull;
    const uint64_t newest = entries.back().stamp;
    size_t count = entries.size();
    for (const auto& entry : entries) {
        bool tooOld = newest > entry.stamp && (newest - entry.stamp) > maxAge;
        if (total <= maxBytes && count <= maxFiles && !tooOld) break;
        if (DeleteFileW(entry.path.c_str())) {
            total = total > entry.size ? total - entry.size : 0;
            count--;
        }
    }
}

void securityLog(const std::string& event, const std::string& details) {
    std::string safeEvent;
    safeEvent.reserve(std::min<size_t>(event.size(), 80));
    for (unsigned char c : event) {
        if (safeEvent.size() >= 80) break;
        if (c >= 'A' && c <= 'Z') c = (unsigned char)(c - 'A' + 'a');
        safeEvent.push_back((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-' ? (char)c : '_');
    }
    if (safeEvent.empty()) safeEvent = "event";

    std::wstring logsDir = joinPath(dataDir(), L"logs");
    CreateDirectoryW(logsDir.c_str(), nullptr);

    SYSTEMTIME local{};
    GetLocalTime(&local);
    wchar_t name[160];
    swprintf(name, 160, L"local-%04u-%02u-%02u-%02u-%02u-%S.log",
             local.wYear, local.wMonth, local.wDay, local.wHour, local.wMinute, safeEvent.c_str());
    std::wstring logPath = joinPath(logsDir, name);

    uint64_t size = fileSize(logPath);
    if (size > 2ull * 1024ull * 1024ull) {
        std::string raw;
        if (readFile(logPath, raw) && !raw.empty()) {
            size_t keepFrom = raw.size() > 524288 ? raw.size() - 524288 : 0;
            size_t newline = raw.find('\n', keepFrom);
            if (newline != std::string::npos) keepFrom = newline + 1;
            writeFileAtomic(logPath, raw.substr(keepFrom));
        }
    }

    std::string line = isoUtcNow() + " ip=local event=" + safeEvent + " details="
        + (details.empty() ? std::string("{}") : maskDesktopSecrets(details)) + "\r\n";
    appendUtf8File(logPath, line);
    trimDesktopLogs(logsDir);
}

void debugLog(const std::string& line) {
    std::string masked = maskDesktopSecrets(line);
    std::wstring logPath = appDataFile(L"desktop.log");
    uint64_t size = fileSize(logPath);
    if (size > 1024ull * 1024ull) {
        std::string raw;
        if (readFile(logPath, raw) && !raw.empty()) {
            size_t keepFrom = raw.size() > 524288 ? raw.size() - 524288 : 0;
            size_t newline = raw.find('\n', keepFrom);
            if (newline != std::string::npos) keepFrom = newline + 1;
            writeFileAtomic(logPath, raw.substr(keepFrom));
        }
    }
    appendUtf8File(logPath, isoUtcNow() + " ip=local event=debug details=" + masked + "\r\n");
    // Mirror diagnostics into the per-minute local event log as well.
    securityLog("desktop_event", masked);
}

HWND findOtherInstance(const wchar_t* windowClass) {
    return FindWindowW(windowClass, nullptr);
}

bool writePrivateTempScript(const std::wstring& dir, const std::wstring& prefix, const std::wstring& ext,
                            const std::string& content, std::wstring& outPath) {
    if (dir.empty() || content.empty()) return false;
    const std::wstring folder = (!dir.empty() && (dir.back() == L'\\' || dir.back() == L'/')) ? dir : dir + L"\\";
    for (int attempt = 0; attempt < 16; ++attempt) {
        const std::string token = randomHex(16);
        if (token.size() < 16) continue;
        const std::wstring name = prefix + utf8ToWide(token) + ext;
        const std::wstring path = folder + name;
        HANDLE file = CreateFileW(path.c_str(), GENERIC_WRITE | DELETE, 0, nullptr, CREATE_NEW,
                                  FILE_ATTRIBUTE_TEMPORARY, nullptr);
        if (file == INVALID_HANDLE_VALUE) {
            if (GetLastError() == ERROR_FILE_EXISTS || GetLastError() == ERROR_ALREADY_EXISTS) continue;
            return false;
        }
        size_t offset = 0;
        bool wrote = true;
        while (offset < content.size()) {
            DWORD chunk = (DWORD)std::min<size_t>(content.size() - offset, 64u * 1024u);
            DWORD written = 0;
            if (!WriteFile(file, content.data() + offset, chunk, &written, nullptr) || written == 0) { wrote = false; break; }
            offset += written;
        }
        if (wrote) FlushFileBuffers(file);
        CloseHandle(file);
        if (!wrote) { DeleteFileW(path.c_str()); return false; }
        outPath = path;
        return true;
    }
    return false;
}

} // namespace atc
