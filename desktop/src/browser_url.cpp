#include "browser_url.h"

#include <windows.h>

#include <cctype>
#include <cstdio>
#include <cwctype>
#include <string>

namespace atc {
namespace {

constexpr const wchar_t* BLOCKED_HOST = L"atc24radar.atasoft.xyz";

std::wstring trim(std::wstring value) {
    size_t first = 0;
    while (first < value.size() && std::iswspace((wint_t)value[first])) ++first;
    size_t last = value.size();
    while (last > first && std::iswspace((wint_t)value[last - 1])) --last;
    return value.substr(first, last - first);
}

std::wstring lowerAscii(std::wstring value) {
    for (wchar_t& character : value) {
        if (character >= L'A' && character <= L'Z') character = (wchar_t)(character + 32);
    }
    return value;
}

int hexDigit(wchar_t value) {
    if (value >= L'0' && value <= L'9') return (int)(value - L'0');
    if (value >= L'a' && value <= L'f') return (int)(value - L'a') + 10;
    if (value >= L'A' && value <= L'F') return (int)(value - L'A') + 10;
    return -1;
}

// Browsers normalise IDNA dot variants, full-width ASCII and percent-encoded
// host characters before resolving a URL. Canonicalise the authority the same
// way so a radar address cannot slip past the address-bar check by spelling
// its host with a full-width colon, dot or letter.
std::wstring canonicalAuthority(std::wstring value) {
    std::wstring out;
    out.reserve(value.size());
    for (size_t i = 0; i < value.size(); ++i) {
        wchar_t character = value[i];
        if (character >= 0xFF01 && character <= 0xFF5E) {
            character = (wchar_t)(character - 0xFF01 + 0x21);
        }
        if (character == 0x3002 || character == 0xFF0E || character == 0xFF61) {
            character = L'.';
        }
        if (character == L'%' && i + 2 < value.size()) {
            const int high = hexDigit(value[i + 1]);
            const int low = hexDigit(value[i + 2]);
            if (high >= 0 && low >= 0) {
                const wchar_t decoded = (wchar_t)((high << 4) | low);
                if ((decoded >= L'a' && decoded <= L'z') ||
                    (decoded >= L'A' && decoded <= L'Z') ||
                    (decoded >= L'0' && decoded <= L'9') ||
                    decoded == L'.' || decoded == L'-' || decoded == L'_') {
                    character = decoded;
                    i += 2;
                }
            }
        }
        out.push_back(character);
    }
    return lowerAscii(out);
}

bool startsWith(const std::wstring& value, const wchar_t* prefix) {
    return value.rfind(prefix, 0) == 0;
}

std::string toUtf8(const std::wstring& value) {
    if (value.empty()) return {};
    const int size = WideCharToMultiByte(CP_UTF8, 0, value.data(), (int)value.size(),
                                         nullptr, 0, nullptr, nullptr);
    if (size <= 0) return {};
    std::string result((size_t)size, '\0');
    WideCharToMultiByte(CP_UTF8, 0, value.data(), (int)value.size(),
                        result.data(), size, nullptr, nullptr);
    return result;
}

std::wstring toWide(const std::string& value) {
    if (value.empty()) return {};
    const int size = MultiByteToWideChar(CP_UTF8, 0, value.data(), (int)value.size(), nullptr, 0);
    if (size <= 0) return {};
    std::wstring result((size_t)size, L'\0');
    MultiByteToWideChar(CP_UTF8, 0, value.data(), (int)value.size(), result.data(), size);
    return result;
}

std::string percentEncode(const std::string& value) {
    static const char* hex = "0123456789ABCDEF";
    std::string result;
    result.reserve(value.size() * 3);
    for (unsigned char character : value) {
        if ((character >= 'a' && character <= 'z') ||
            (character >= 'A' && character <= 'Z') ||
            (character >= '0' && character <= '9') ||
            character == '-' || character == '_' || character == '.' || character == '~') {
            result.push_back((char)character);
        } else {
            result.push_back('%');
            result.push_back(hex[(character >> 4) & 0x0F]);
            result.push_back(hex[character & 0x0F]);
        }
    }
    return result;
}

std::wstring escapeHtml(const std::wstring& value) {
    std::wstring result;
    result.reserve(value.size() + 16);
    for (wchar_t character : value) {
        switch (character) {
            case L'&': result += L"&amp;"; break;
            case L'<': result += L"&lt;"; break;
            case L'>': result += L"&gt;"; break;
            case L'"': result += L"&quot;"; break;
            case L'\'': result += L"&#39;"; break;
            default: result.push_back(character); break;
        }
    }
    return result;
}

// The host component of an absolute URL, lower-cased and without a trailing
// dot. User-info, port and IPv6 brackets are handled so a crafted address
// cannot make the radar host look like a different site.
std::wstring hostOf(const std::wstring& url) {
    const std::wstring value = trim(url);
    const size_t scheme = value.find(L"://");
    if (scheme == std::wstring::npos) return {};
    const size_t start = scheme + 3;
    const size_t end = value.find_first_of(L"/?#", start);
    std::wstring authority = value.substr(start, end == std::wstring::npos ? std::wstring::npos : end - start);
    authority = canonicalAuthority(authority);
    const size_t at = authority.rfind(L'@');
    if (at != std::wstring::npos) authority.erase(0, at + 1);
    if (!authority.empty() && authority.front() == L'[') {
        const size_t close = authority.find(L']');
        if (close == std::wstring::npos) return {};
        authority = authority.substr(1, close - 1);
    } else {
        const size_t colon = authority.find(L':');
        if (colon != std::wstring::npos) authority.erase(colon);
    }
    while (!authority.empty() && authority.back() == L'.') authority.pop_back();
    return authority;
}

bool isHttpUrl(const std::wstring& lowerUrl) {
    return startsWith(lowerUrl, L"http://") || startsWith(lowerUrl, L"https://");
}

// The chart viewer is the only native surface that needs a radar-origin
// document. It may read a published SVG plate and nothing else: the app shell,
// the API and every HTML page stay blocked in ATC24Browser.
bool isGroundDocumentPath(const std::wstring& lowerUrl) {
    const size_t scheme = lowerUrl.find(L"://");
    if (scheme == std::wstring::npos) return false;
    const size_t slash = lowerUrl.find(L'/', scheme + 3);
    if (slash == std::wstring::npos) return false;
    size_t end = lowerUrl.find_first_of(L"?#", slash);
    const std::wstring path = lowerUrl.substr(slash, end == std::wstring::npos ? std::wstring::npos : end - slash);
    return path == L"/public/ground-view.html";
}

bool isChartAssetUrl(const std::wstring& lowerUrl) {
    const size_t scheme = lowerUrl.find(L"://");
    if (scheme == std::wstring::npos) return false;
    const size_t slash = lowerUrl.find(L'/', scheme + 3);
    if (slash == std::wstring::npos) return false;
    size_t end = lowerUrl.find_first_of(L"?#", slash);
    const std::wstring path = lowerUrl.substr(slash, end == std::wstring::npos ? std::wstring::npos : end - slash);
    // 10.0.0: the ground view reads the clean radar chart from
    // /public/assets/radar-charts/ (the same published airport plate family),
    // so the chart allow-list covers both directories.
    return (startsWith(path, L"/public/assets/maps/") || startsWith(path, L"/public/assets/radar-charts/")) &&
           path.size() > 4 && path.compare(path.size() - 4, 4, L".svg") == 0;
}

} // namespace

bool browserUrlBlocked(const std::wstring& url) {
    const std::wstring lowerUrl = lowerAscii(trim(url));
    if (!isHttpUrl(lowerUrl)) return false;
    const std::wstring host = hostOf(lowerUrl);
    const std::wstring suffix = std::wstring(L".") + BLOCKED_HOST;
    const bool blockedHost = host == BLOCKED_HOST ||
        (host.size() > suffix.size() && host.compare(host.size() - suffix.size(), suffix.size(), suffix) == 0);
    if (!blockedHost) return false;
    return !isChartAssetUrl(lowerUrl);
}

bool browserGroundDocumentUrl(const std::wstring& url) {
    const std::wstring lowerUrl = lowerAscii(trim(url));
    if (!isHttpUrl(lowerUrl)) return false;
    const std::wstring host = hostOf(lowerUrl);
    const std::wstring suffix = std::wstring(L".") + BLOCKED_HOST;
    const bool blockedHost = host == BLOCKED_HOST ||
        (host.size() > suffix.size() && host.compare(host.size() - suffix.size(), suffix.size(), suffix) == 0);
    // The app also accepts a loopback origin override for local testing. The
    // shared ground page must stay an embedded ground document there too, so
    // the native split uses the same WebView2 page as the live site.
    const bool loopbackHost = host == L"127.0.0.1" || host == L"localhost";
    return (blockedHost || loopbackHost) && isGroundDocumentPath(lowerUrl);
}

bool browserUrlNavigable(const std::wstring& url) {
    const std::wstring lowerUrl = lowerAscii(trim(url));
    if (isHttpUrl(lowerUrl)) return !browserUrlBlocked(lowerUrl);
    return lowerUrl == L"about:blank";
}

std::wstring browserResolveInput(const std::wstring& input) {
    const std::wstring value = trim(input);
    if (value.empty()) return {};
    const std::wstring lower = lowerAscii(value);
    if (startsWith(lower, L"http://") || startsWith(lower, L"https://")) return value;
    if (startsWith(lower, L"//")) return L"https:" + value;

    bool hasSpace = false;
    for (wchar_t character : value) {
        if (std::iswspace((wint_t)character)) { hasSpace = true; break; }
    }
    if (!hasSpace && value.find(L'.') != std::wstring::npos) return L"https://" + value;

    // A search phrase is a YouTube search, not a Google search. The browser
    // needs no account for either the search or playback.
    return L"https://www.youtube.com/results?search_query=" + toWide(percentEncode(toUtf8(value)));
}

std::wstring browserHomeHtml() {
    return toWide(R"HTML(<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ATC24Browser</title>
<style>
:root {
  color-scheme: dark;
  --bg: #070b14;
  --panel: #0d1524;
  --panel2: #111c2f;
  --line: #26364c;
  --text: #edf2f8;
  --dim: #8fa0b8;
  --faint: #66758a;
  --gold: #e7c56a;
  --gold2: #f5dc95;
  --red: #ff4d5e;
  --cyan: #5fd4ff;
}
* { box-sizing: border-box; }
html, body { min-height: 100%; }
body {
  margin: 0;
  background:
    radial-gradient(circle at 84% 8%, rgba(231,197,106,.12), transparent 35%),
    radial-gradient(circle at 8% 90%, rgba(95,212,255,.08), transparent 35%),
    var(--bg);
  color: var(--text);
  font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
}
.wrap { max-width: 900px; margin: 0 auto; padding: 42px 28px 34px; }
.brand { display: flex; align-items: center; gap: 12px; font-weight: 800; letter-spacing: 2.8px; font-size: 13px; }
.mark {
  width: 34px; height: 34px; border-radius: 9px; display: grid; place-items: center;
  border: 1px solid rgba(231,197,106,.55); color: var(--gold2);
  background: linear-gradient(145deg, rgba(231,197,106,.22), rgba(231,197,106,.04));
  font-family: Georgia, serif; font-size: 19px; letter-spacing: 0;
}
.badge {
  display: inline-flex; align-items: center; gap: 7px; margin-left: auto;
  padding: 6px 10px; border: 1px solid rgba(95,212,255,.3); border-radius: 999px;
  color: var(--cyan); font-size: 10px; font-weight: 700; letter-spacing: 1.4px;
  background: rgba(95,212,255,.06);
}
.badge i { width: 6px; height: 6px; border-radius: 50%; background: var(--cyan); display: inline-block; }
h1 {
  margin: 38px 0 12px; font-family: Georgia, "Times New Roman", serif;
  font-size: clamp(34px, 5.3vw, 58px); line-height: 1.02; font-weight: 400; letter-spacing: -.8px;
}
h1 em { color: var(--gold2); font-style: italic; }
.lead { max-width: 640px; margin: 0; color: var(--dim); font-size: 14px; line-height: 1.65; }
.lead strong { color: #ffd9dd; font-weight: 600; }
.blocknote {
  display: flex; gap: 11px; align-items: flex-start; margin: 24px 0 22px; padding: 12px 14px;
  border: 1px solid rgba(255,77,94,.25); border-radius: 9px; background: rgba(255,77,94,.055);
  color: #ffb9c1; font-size: 12px; line-height: 1.55;
}
.blocknote b { color: #fff; font-weight: 600; }
.search {
  display: flex; gap: 8px; padding: 7px; margin: 0 0 26px;
  border: 1px solid var(--line); border-radius: 12px; background: var(--panel);
  box-shadow: 0 18px 50px rgba(0,0,0,.22);
}
.search input {
  flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--text);
  padding: 10px 12px; font-size: 14px;
}
.search input::placeholder { color: var(--faint); }
.search button {
  border: 0; border-radius: 8px; padding: 0 18px; cursor: pointer;
  background: linear-gradient(180deg, var(--gold2), var(--gold)); color: #17120a;
  font-size: 10px; font-weight: 800; letter-spacing: 1.2px;
}
.grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.card {
  position: relative; display: block; min-height: 94px; padding: 17px 18px;
  border: 1px solid var(--line); border-radius: 10px; background: var(--panel);
  text-decoration: none; color: var(--text); overflow: hidden;
  transition: transform .16s ease, border-color .16s ease, background .16s ease;
}
.card::after {
  content: ""; position: absolute; right: -34px; top: -34px; width: 100px; height: 100px;
  border-radius: 50%; background: var(--glow, rgba(231,197,106,.10)); filter: blur(2px);
}
.card:hover { transform: translateY(-2px); border-color: #3a4d69; background: var(--panel2); }
.card .kicker { font-size: 9px; font-weight: 800; letter-spacing: 1.8px; color: var(--tone, var(--gold)); }
.card .name { margin: 6px 0 3px; font-size: 18px; font-weight: 700; letter-spacing: -.2px; }
.card .copy { color: var(--dim); font-size: 11.5px; line-height: 1.45; }
.youtube { --tone: #ff6b75; --glow: rgba(255,77,94,.12); }
.music { --tone: #ff9f6b; --glow: rgba(255,159,107,.12); }
.google { --tone: #7cb8ff; --glow: rgba(124,184,255,.12); }
.wiki { --tone: #d3d9e3; --glow: rgba(211,217,227,.10); }
.note { margin: 20px 0 0; color: var(--faint); font-size: 11px; line-height: 1.55; }
footer {
  display: flex; justify-content: space-between; gap: 12px; margin-top: 30px; padding-top: 16px;
  border-top: 1px solid rgba(38,54,76,.7); color: var(--faint);
  font-size: 9px; font-weight: 700; letter-spacing: 1.5px;
}
@media (max-width: 640px) {
  .wrap { padding: 26px 18px; }
  .grid { grid-template-columns: 1fr; }
  .badge { display: none; }
  footer { flex-direction: column; }
}
</style>
</head>
<body>
<div class="wrap">
  <div class="brand"><span class="mark">A</span> ATC24BROWSER <span class="badge"><i></i> CHROMIUM / WEBVIEW2</span></div>
  <h1>YouTube and the web,<br><em>inside your radar.</em></h1>
  <p class="lead">A separate Chromium surface for the split workspace. No Google account is needed to watch YouTube, and the radar website is kept out of this browser.</p>

  <div class="blocknote"><span>&#9888;</span><div><b>atc24radar.atasoft.xyz is blocked here.</b> The radar belongs to the main ATC24 Radar window. Use the toolbar Home button to return to this page at any time.</div></div>

  <form class="search" action="https://www.youtube.com/results" method="get">
    <input name="search_query" type="search" placeholder="Search YouTube without signing in" autocomplete="off" spellcheck="false">
    <button type="submit">SEARCH</button>
  </form>

  <section class="grid">
    <a class="card youtube" href="https://www.youtube.com">
      <div class="kicker">VIDEO</div>
      <div class="name">YouTube</div>
      <div class="copy">Watch live streams, music and videos inside the split pane.</div>
    </a>
    <a class="card music" href="https://music.youtube.com">
      <div class="kicker">AUDIO</div>
      <div class="name">YouTube Music</div>
      <div class="copy">Long mixes and radio for the quiet stretches between arrivals.</div>
    </a>
    <a class="card google" href="https://www.google.com">
      <div class="kicker">WEB</div>
      <div class="name">Google</div>
      <div class="copy">The open web, without linking a Google account to the radar.</div>
    </a>
    <a class="card wiki" href="https://en.wikipedia.org">
      <div class="kicker">REFERENCE</div>
      <div class="name">Wikipedia</div>
      <div class="copy">Aircraft, airports, procedures and everything in between.</div>
    </a>
  </section>

  <p class="note">This browser keeps its own cookies and history in the local ATC24 Radar data folder. It is not the radar, and it never receives your radar session. Some YouTube videos may still ask for sign-in because the uploader restricted them.</p>
  <footer><span>ATC24BROWSER</span><span>ATC24 RADAR &middot; ATASOFT</span></footer>
</div>
</body>
</html>)HTML");
}

std::wstring browserBlockedHtml(const std::wstring& url, const std::wstring& reason) {
    const std::wstring shownUrl = url.empty() ? L"(empty address)" : url;
    const std::wstring shownReason = reason.empty()
        ? L"The radar domain is blocked in ATC24Browser by design."
        : reason;
    std::wstring page = toWide(R"HTML(<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Blocked - ATC24Browser</title>
<style>
:root { color-scheme: dark; }
* { box-sizing: border-box; }
body {
  margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 28px;
  background: radial-gradient(circle at 78% 12%, rgba(255,77,94,.12), transparent 38%), #070b14;
  color: #edf2f8; font-family: "Segoe UI", system-ui, sans-serif;
}
.card {
  width: min(660px, 100%); padding: 34px 34px 28px; border: 1px solid #3a2833;
  border-radius: 14px; background: #0d1524; box-shadow: 0 24px 80px rgba(0,0,0,.35);
}
.kicker { color: #ff7b86; font-size: 9px; font-weight: 800; letter-spacing: 2px; }
h1 { margin: 14px 0 10px; font-family: Georgia, serif; font-size: 34px; font-weight: 400; line-height: 1.1; }
p { color: #93a2b8; font-size: 13px; line-height: 1.65; }
.url {
  margin: 20px 0; padding: 12px 14px; border: 1px solid #26364c; border-radius: 8px;
  background: #0a111d; color: #ffc7cc; font-family: Consolas, monospace; font-size: 12px;
  word-break: break-all;
}
.reason { color: #f1cb8a; font-size: 12px; }
.actions { display: flex; gap: 9px; flex-wrap: wrap; margin-top: 24px; }
.actions a {
  display: inline-block; padding: 10px 15px; border-radius: 8px; text-decoration: none;
  font-size: 10px; font-weight: 800; letter-spacing: 1.1px;
  border: 1px solid #35465e; color: #edf2f8; background: #111c2f;
}
.actions a.primary { border-color: #e7c56a; background: #e7c56a; color: #17120a; }
.small { margin-top: 22px; color: #66758a; font-size: 10px; }
</style>
</head>
<body>
<div class="card">
  <div class="kicker">ATC24BROWSER &middot; ACCESS BLOCKED</div>
  <h1>This address is not available here.</h1>
  <p>The radar website <strong style="color:#fff">atc24radar.atasoft.xyz</strong> cannot be opened in ATC24Browser. Keep the radar in the main ATC24 Radar window; this pane is for YouTube and the open web.</p>
  <div class="url">__URL__</div>
  <p class="reason">__REASON__</p>
  <div class="actions">
    <a class="primary" href="https://www.youtube.com">OPEN YOUTUBE</a>
    <a href="https://www.google.com">OPEN GOOGLE</a>
    <a href="https://en.wikipedia.org">OPEN WIKIPEDIA</a>
  </div>
  <p class="small">Use the Home button in the ATC24Browser toolbar to return to the start page.</p>
</div>
</body>
</html>)HTML");

    auto replaceAll = [](std::wstring& text, const std::wstring& needle, const std::wstring& value) {
        size_t at = 0;
        while ((at = text.find(needle, at)) != std::wstring::npos) {
            text.replace(at, needle.size(), value);
            at += value.size();
        }
    };
    replaceAll(page, L"__URL__", escapeHtml(shownUrl));
    replaceAll(page, L"__REASON__", escapeHtml(shownReason));
    return page;
}

} // namespace atc
