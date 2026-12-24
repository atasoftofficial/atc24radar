#pragma once

#include "ui.h"

#include <memory>
#include <string>

namespace atc {

// The browser's NavigationStarting handler cannot call back into the page
// while WebView2 is inside that event, so a blocked address is posted to the
// UI thread and rendered after the event returns.
constexpr UINT WM_APP_BROWSER_BLOCK = WM_APP + 40;
constexpr UINT WM_APP_BROWSER_INVALID = WM_APP + 42;
constexpr UINT WM_APP_BROWSER_FOCUS = WM_APP + 43;
// A connection-level navigation failure asks the UI thread to rebuild the
// WebView2 environment, which re-reads the system proxy and DNS state.
constexpr UINT WM_APP_BROWSER_RESTART = WM_APP + 44;
// The embedded ground view asks the app to close its page (CLOSE button / Esc).
constexpr UINT WM_APP_BROWSER_CLOSE = WM_APP + 45;
constexpr UINT WM_APP_BROWSER_READY = WM_APP + 46;

// A WebView2/Chromium child window embedded in the split workspace. The rest
// of the app is plain Direct2D; this class owns the one native child HWND and
// lays it out in DIPs, converting to physical pixels at the current DPI.
class AtcBrowser {
public:
    AtcBrowser();
    ~AtcBrowser();
    AtcBrowser(const AtcBrowser&) = delete;
    AtcBrowser& operator=(const AtcBrowser&) = delete;

    // Starts the asynchronous WebView2 environment/controller creation. The
    // loader stays next to ATC24Radar.exe; no runtime is downloaded here.
    bool init(HWND parent, const std::wstring& userDataDir);
    void shutdown();
    bool restart();
    // Rebuilds the environment and navigates straight back to `url`. This is
    // the recovery path for ERR_CONNECTION_REFUSED after a VPN/proxy change or
    // a stale Chromium network service.
    bool restartTo(const std::wstring& url);
    bool navigationFailed() const;
    std::wstring failedUrl() const;

    bool ready() const;
    bool failed() const;
    // True when the embedded page is already at (or loading) this address.
    bool showing(const std::wstring& address) const;
    // True while the ground-view.html page is the active WebView2 document.
    bool groundPageActive() const;
    // Posts one traffic snapshot into the active ground page. The page is the
    // same public/ground-view.html the web split embeds, so the JSON shape is
    // shared by both hosts.
    void postTraffic(const std::string& json);
    // Clears the one-message close latch after a close/reopen cycle.
    void resetGroundClose();
    std::wstring error() const;

    // rect is in DIPs and includes the main window's client origin. It is
    // multiplied by scale (DPI / 96) before put_Bounds, because WebView2's
    // bounds are physical pixels.
    void setBounds(Rect rect, float scale);
    void setVisible(bool visible);

    // Resolves a typed address, a bare domain or a search phrase. Empty input
    // returns to the ATC24Browser start page.
    void navigate(const std::wstring& input);
    void navigateUrl(const std::wstring& url);
    // The native split's one trusted radar-origin document. ATC24Browser still
    // uses navigateUrl(), which keeps the radar host blocked.
    void navigateGroundUrl(const std::wstring& url);
#ifdef ATC24_QA_BUILD
    void qaLogProbe(const std::wstring& address, const std::wstring& note);
#endif
    void home();
    void back();
    void forward();
    void reload();
    bool canGoBack() const;
    bool canGoForward() const;

    std::wstring url() const;

    // Called on the UI thread by WM_APP_BROWSER_BLOCK / INVALID.
    void showBlocked(const std::wstring& url, const std::wstring& reason = {});
    // Offscreen PNG of the embedded document via ICoreWebView2::CapturePreview
    // (QA capture while the Windows session is locked).
    bool capturePreview(const std::wstring& file);

private:
    struct Impl;
    std::unique_ptr<Impl> m_impl;

    friend class EnvCompletedHandler;
    friend class ControllerCompletedHandler;
    friend class NavigationStartingHandler;
    friend class NewWindowRequestedHandler;
    friend class SourceChangedHandler;
    friend class FocusChangedHandler;
    friend class NavigationCompletedHandler;
    friend class WebMessageReceivedHandler;
    friend class AcceleratorKeyPressedHandler;
    friend class ProcessFailedHandler;
    friend class CapturePreviewHandler;
};

} // namespace atc
