#pragma once

#include <string>

namespace atc {

// True only for the radar origin and its subdomains. This is checked twice:
// once when the address bar resolves an address and again from WebView2's
// NavigationStarting / NewWindowRequested events, so a redirect or a popup
// cannot bypass the address bar.
bool browserUrlBlocked(const std::wstring& url);

// True only for the shared ground page on the radar origin. The native split
// may load this one document; ATC24Browser still blocks the radar host.
bool browserGroundDocumentUrl(const std::wstring& url);

// Only HTTP(S) navigation and the internal about:blank document are allowed.
// file:, javascript: and data: URLs are not accepted from the address bar.
bool browserUrlNavigable(const std::wstring& url);

// "youtube.com" -> https://youtube.com; a search phrase -> YouTube results.
// An empty input returns an empty string (the caller shows the home page).
std::wstring browserResolveInput(const std::wstring& input);

// The ATC24Browser start page. It is loaded with NavigateToString, so it needs
// no local origin, cookies or external assets.
std::wstring browserHomeHtml();

// The page shown instead of a blocked or disallowed address. The requested URL
// is escaped before it is inserted into the document.
std::wstring browserBlockedHtml(const std::wstring& url, const std::wstring& reason = {});

} // namespace atc
