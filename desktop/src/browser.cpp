#include "browser.h"

#include "browser_url.h"
#include "common.h"

#include "WebView2.h"

#include <cmath>
#include <cstdio>
#include <string>

namespace atc {
namespace {

std::wstring lowerW(std::wstring value) {
    for (wchar_t& character : value) {
        if (character >= L'A' && character <= L'Z') character = (wchar_t)(character + 32);
    }
    return value;
}

// 10.0.0: NavigateToString (the home page and the blocked-address card) is
// delivered by current WebView2 runtimes as a data:text/html navigation.
// It is the app's own in-memory document, not a user address.
bool isInternalDocumentUri(const std::wstring& uri) {
    return lowerW(uri).rfind(L"data:text/html", 0) == 0;
}

std::wstring hresultText(HRESULT result) {
    wchar_t buffer[32]{};
    std::swprintf(buffer, 32, L"0x%08lX", (unsigned long)result);
    return buffer;
}

using GetVersionFn = HRESULT(STDMETHODCALLTYPE*)(PCWSTR, LPWSTR*);
using CreateEnvironmentFn = HRESULT(STDMETHODCALLTYPE*)(
    PCWSTR, PCWSTR, ICoreWebView2EnvironmentOptions*,
    ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler*);

template <typename T>
class ComBase : public T {
public:
    explicit ComBase(AtcBrowser* browser) : owner(browser) {}
    virtual ~ComBase() = default;

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == IID_IUnknown || riid == interfaceIid()) {
            *ppv = static_cast<T*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = nullptr;
        return E_NOINTERFACE;
    }

    ULONG STDMETHODCALLTYPE AddRef() override {
        return (ULONG)InterlockedIncrement(&references);
    }

    ULONG STDMETHODCALLTYPE Release() override {
        const ULONG remaining = (ULONG)InterlockedDecrement(&references);
        if (remaining == 0) delete this;
        return remaining;
    }

protected:
    // MinGW does not instantiate __uuidof for the WebView2 interfaces, so each
    // concrete handler returns the IID constant from WebView2.h explicitly.
    virtual const IID& interfaceIid() const = 0;

    AtcBrowser* owner = nullptr;

private:
    LONG references = 1;
};

} // namespace

struct AtcBrowser::Impl {
    AtcBrowser* owner = nullptr;
    HWND parent = nullptr;
    std::wstring userDataDir;
    HMODULE loader = nullptr;

    ICoreWebView2Controller* controller = nullptr;
    ICoreWebView2* webview = nullptr;

    EventRegistrationToken navigationToken{};
    EventRegistrationToken newWindowToken{};
    EventRegistrationToken sourceToken{};
    EventRegistrationToken focusToken{};
    EventRegistrationToken navigationDoneToken{};
    EventRegistrationToken webMessageToken{};
    EventRegistrationToken acceleratorToken{};
    bool navigationAdded = false;
    bool newWindowAdded = false;
    bool sourceAdded = false;
    bool focusAdded = false;
    bool navigationDoneAdded = false;
    bool webMessageAdded = false;
    bool acceleratorAdded = false;
    bool processFailedAdded = false;
    EventRegistrationToken processFailedToken{};
    // 10.0.0 crash recovery throttle: at most 3 environment rebuilds a minute.
    int processRecoveries = 0;
    DWORD processRecoveryWindowAt = 0;

    RECT bounds{};
    bool hasBounds = false;
    float scale = 1.0f;
    float appliedScale = 0.0f;
    bool visible = false;
    bool ready = false;
    bool shuttingDown = false;
    // One ground:close message is enough per page load (CLOSE click and Esc
    // can arrive together); reset on the next navigation.
    bool closePosted = false;
    // 9.1.3: set only from the committed source so the split draw loop can
    // check the active ground page without a COM get_Source() call per frame.
    bool groundPage = false;
    // True while the native split is loading/owning the shared ground page.
    // Kept across restartTo() so a failed ground load can be retried.
    bool groundNavigation = false;
    // The next navigation is a NavigateToString document (home / blocked).
    bool internalDocument = false;
    // The navigation in flight is a NavigateToString document; completion
    // must not be logged as a failure or trigger a browser restart.
    bool navigationIsInternal = false;
    int generation = 0;
    std::wstring url;
    std::wstring error;
    // Navigation recovery. A connection-level failure (ERR_CONNECTION_REFUSED
    // and friends) is usually a stale proxy/DNS answer held by the browser
    // process, so the environment is rebuilt once and the same address is
    // retried before the Chromium error page is left on screen.
    bool navigationFailed = false;
    bool restartScheduled = false;
    std::wstring lastRequestedUrl;
    std::wstring lastFailedUrl;
    std::wstring pendingUrl;

    bool init(HWND window, const std::wstring& directory);
    void shutdown();
    bool restart();
    bool restartTo(const std::wstring& address);
    void setBounds(Rect rect, float dpiScale);
    void setVisible(bool shown);
    void navigate(const std::wstring& input);
    void navigateUrl(const std::wstring& address);
    void navigateGroundUrl(const std::wstring& address);
    void navigateUrlInternal(const std::wstring& address, bool allowGround);
    void home();
    void back();
    void forward();
    void reload();
    bool canGoBack() const;
    bool canGoForward() const;
    void showBlocked(const std::wstring& address, const std::wstring& reason = {});

    void onEnvironment(HRESULT result, ICoreWebView2Environment* environment, int generation);
    void onController(HRESULT result, ICoreWebView2Controller* created, int generation);
    void onNavigationStarting(ICoreWebView2NavigationStartingEventArgs* args);
    void onNavigationCompleted(ICoreWebView2NavigationCompletedEventArgs* args);
    void onNewWindow(ICoreWebView2NewWindowRequestedEventArgs* args);
    void onSourceChanged();
    void onFocus();
    void onWebMessage(ICoreWebView2WebMessageReceivedEventArgs* args);
    void onAcceleratorKey(ICoreWebView2AcceleratorKeyPressedEventArgs* args);
    void onProcessFailed(ICoreWebView2ProcessFailedEventArgs* args);
    std::wstring currentAddress() const;
    bool isGroundPage() const;
    void postClose();
    bool capturePreview(const std::wstring& file);
    void postReady();
    void postTraffic(const std::string& json);
    void resetGroundClose();
    void postBlocked(const std::wstring& address);
    void postInvalid(const std::wstring& address);
    void postRestart(const std::wstring& address);
    void logNavigationFailure(const std::wstring& address, int status);
    void logNote(const std::wstring& text);
    void setError(const std::wstring& text);
    void applyRasterization();
};

class EnvCompletedHandler final
    : public ComBase<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler> {
public:
    EnvCompletedHandler(AtcBrowser* browser, int generation) : ComBase(browser), generation(generation) {}
    HRESULT STDMETHODCALLTYPE Invoke(HRESULT result, ICoreWebView2Environment* environment) override {
        if (owner) owner->m_impl->onEnvironment(result, environment, generation);
        return S_OK;
    }
protected:
    const IID& interfaceIid() const override { return IID_ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler; }
private:
    int generation = 0;
};

class ControllerCompletedHandler final
    : public ComBase<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler> {
public:
    ControllerCompletedHandler(AtcBrowser* browser, int generation) : ComBase(browser), generation(generation) {}
    HRESULT STDMETHODCALLTYPE Invoke(HRESULT result, ICoreWebView2Controller* controller) override {
        if (owner) owner->m_impl->onController(result, controller, generation);
        return S_OK;
    }
protected:
    const IID& interfaceIid() const override { return IID_ICoreWebView2CreateCoreWebView2ControllerCompletedHandler; }
private:
    int generation = 0;
};

class NavigationStartingHandler final
    : public ComBase<ICoreWebView2NavigationStartingEventHandler> {
public:
    explicit NavigationStartingHandler(AtcBrowser* browser) : ComBase(browser) {}
    HRESULT STDMETHODCALLTYPE Invoke(ICoreWebView2*,
                                     ICoreWebView2NavigationStartingEventArgs* args) override {
        if (owner) owner->m_impl->onNavigationStarting(args);
        return S_OK;
    }
protected:
    const IID& interfaceIid() const override { return IID_ICoreWebView2NavigationStartingEventHandler; }
};

class NewWindowRequestedHandler final
    : public ComBase<ICoreWebView2NewWindowRequestedEventHandler> {
public:
    explicit NewWindowRequestedHandler(AtcBrowser* browser) : ComBase(browser) {}
    HRESULT STDMETHODCALLTYPE Invoke(ICoreWebView2*,
                                     ICoreWebView2NewWindowRequestedEventArgs* args) override {
        if (owner) owner->m_impl->onNewWindow(args);
        return S_OK;
    }
protected:
    const IID& interfaceIid() const override { return IID_ICoreWebView2NewWindowRequestedEventHandler; }
};

class SourceChangedHandler final
    : public ComBase<ICoreWebView2SourceChangedEventHandler> {
public:
    explicit SourceChangedHandler(AtcBrowser* browser) : ComBase(browser) {}
    HRESULT STDMETHODCALLTYPE Invoke(ICoreWebView2*,
                                     ICoreWebView2SourceChangedEventArgs*) override {
        if (owner) owner->m_impl->onSourceChanged();
        return S_OK;
    }
protected:
    const IID& interfaceIid() const override { return IID_ICoreWebView2SourceChangedEventHandler; }
};

class NavigationCompletedHandler final
    : public ComBase<ICoreWebView2NavigationCompletedEventHandler> {
public:
    explicit NavigationCompletedHandler(AtcBrowser* browser) : ComBase(browser) {}
    HRESULT STDMETHODCALLTYPE Invoke(ICoreWebView2*,
                                     ICoreWebView2NavigationCompletedEventArgs* args) override {
        if (owner) owner->m_impl->onNavigationCompleted(args);
        return S_OK;
    }
protected:
    const IID& interfaceIid() const override { return IID_ICoreWebView2NavigationCompletedEventHandler; }
};

class FocusChangedHandler final
    : public ComBase<ICoreWebView2FocusChangedEventHandler> {
public:
    explicit FocusChangedHandler(AtcBrowser* browser) : ComBase(browser) {}
    HRESULT STDMETHODCALLTYPE Invoke(ICoreWebView2Controller*, IUnknown*) override {
        if (owner) owner->m_impl->onFocus();
        return S_OK;
    }
protected:
    const IID& interfaceIid() const override { return IID_ICoreWebView2FocusChangedEventHandler; }
};

class WebMessageReceivedHandler final
    : public ComBase<ICoreWebView2WebMessageReceivedEventHandler> {
public:
    explicit WebMessageReceivedHandler(AtcBrowser* browser) : ComBase(browser) {}
    HRESULT STDMETHODCALLTYPE Invoke(ICoreWebView2*,
                                     ICoreWebView2WebMessageReceivedEventArgs* args) override {
        if (owner) owner->m_impl->onWebMessage(args);
        return S_OK;
    }
protected:
    const IID& interfaceIid() const override { return IID_ICoreWebView2WebMessageReceivedEventHandler; }
};

class ProcessFailedHandler final
    : public ComBase<ICoreWebView2ProcessFailedEventHandler> {
public:
    explicit ProcessFailedHandler(AtcBrowser* browser) : ComBase(browser) {}
    HRESULT STDMETHODCALLTYPE Invoke(ICoreWebView2*,
                                     ICoreWebView2ProcessFailedEventArgs* args) override {
        if (owner) owner->m_impl->onProcessFailed(args);
        return S_OK;
    }
protected:
    const IID& interfaceIid() const override { return IID_ICoreWebView2ProcessFailedEventHandler; }
};

class AcceleratorKeyPressedHandler final
    : public ComBase<ICoreWebView2AcceleratorKeyPressedEventHandler> {
public:
    explicit AcceleratorKeyPressedHandler(AtcBrowser* browser) : ComBase(browser) {}
    HRESULT STDMETHODCALLTYPE Invoke(ICoreWebView2Controller*,
                                     ICoreWebView2AcceleratorKeyPressedEventArgs* args) override {
        if (owner) owner->m_impl->onAcceleratorKey(args);
        return S_OK;
    }
protected:
    const IID& interfaceIid() const override { return IID_ICoreWebView2AcceleratorKeyPressedEventHandler; }
};

class CapturePreviewHandler final
    : public ComBase<ICoreWebView2CapturePreviewCompletedHandler> {
public:
    CapturePreviewHandler(AtcBrowser* browser, HANDLE event) : ComBase(browser), done(event) {}
    HRESULT STDMETHODCALLTYPE Invoke(HRESULT hr) override {
        result = hr;
        if (done) SetEvent(done);
        return S_OK;
    }
    HRESULT result = E_FAIL;
protected:
    const IID& interfaceIid() const override { return IID_ICoreWebView2CapturePreviewCompletedHandler; }
private:
    HANDLE done = nullptr;
};

bool AtcBrowser::Impl::init(HWND window, const std::wstring& directory) {
    shutdown();
    parent = window;
    userDataDir = directory;
    shuttingDown = false;
    const int currentGeneration = ++generation;
    error.clear();
    ready = false;
    visible = false;
    hasBounds = false;
    appliedScale = 0.0f;

    if (!parent) {
        setError(L"ATC24Browser has no parent window.");
        return false;
    }
    if (!userDataDir.empty()) CreateDirectoryW(userDataDir.c_str(), nullptr);
    // A long-lived install can accumulate a very large browser.log (blocked
    // data: URLs used to be logged at full length). Keep the newest entries by
    // starting fresh once the file passes 4 MB.
    {
        const std::wstring logPath = joinPath(dataDir(), L"browser.log");
        WIN32_FILE_ATTRIBUTE_DATA info{};
        if (GetFileAttributesExW(logPath.c_str(), GetFileExInfoStandard, &info) && info.nFileSizeHigh == 0 &&
            info.nFileSizeLow > 4u * 1024u * 1024u) {
            DeleteFileW(logPath.c_str());
        }
    }

    const std::wstring programDir = appDir();
    // Never resolve the loader from a UNC/network or device path: a crafted
    // executable location must not turn WebView2Loader.dll into a remote load.
    if (isNetworkPath(programDir)) {
        setError(L"ATC24 Radar cannot load WebView2Loader.dll from a network location. Install it on a local drive.");
        return false;
    }
    const std::wstring loaderPath = joinPath(programDir, L"WebView2Loader.dll");
    // Keep the loader resident across RETRY: a pending WebView2 callback may
    // still return after the old controller was closed. The module is small
    // and the process owns it until exit. Load only from the DLL's own folder
    // and System32 (no current directory or PATH search for its dependencies).
    if (!loader) {
        loader = LoadLibraryExW(loaderPath.c_str(), nullptr,
                                LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
    }
    if (!loader) {
        setError(L"WebView2Loader.dll is missing next to ATC24Radar.exe. Reinstall ATC24 Radar, then press RETRY.");
        return false;
    }

    auto getVersion = reinterpret_cast<GetVersionFn>(
        GetProcAddress(loader, "GetAvailableCoreWebView2BrowserVersionString"));
    auto createEnvironment = reinterpret_cast<CreateEnvironmentFn>(
        GetProcAddress(loader, "CreateCoreWebView2EnvironmentWithOptions"));
    if (!getVersion || !createEnvironment) {
        setError(L"WebView2Loader.dll does not expose the WebView2 entry points. Reinstall ATC24 Radar.");
        return false;
    }

    LPWSTR version = nullptr;
    const HRESULT versionResult = getVersion(nullptr, &version);
    if (version) CoTaskMemFree(version);
    if (FAILED(versionResult) || !version) {
        setError(L"Microsoft Edge WebView2 Runtime is not installed. Install it from Microsoft, then press RETRY.");
        return false;
    }

    auto* handler = new EnvCompletedHandler(owner, currentGeneration);
    const HRESULT result = createEnvironment(nullptr, userDataDir.c_str(), nullptr, handler);
    handler->Release();
    if (FAILED(result)) {
        setError(L"WebView2 could not start (" + hresultText(result) + L").");
        return false;
    }
    return true;
}

void AtcBrowser::Impl::shutdown() {
    shuttingDown = true;
    ++generation;
    if (webview) {
        if (navigationAdded) webview->remove_NavigationStarting(navigationToken);
        if (navigationDoneAdded) webview->remove_NavigationCompleted(navigationDoneToken);
        if (processFailedAdded) webview->remove_ProcessFailed(processFailedToken);
        if (newWindowAdded) webview->remove_NewWindowRequested(newWindowToken);
        if (sourceAdded) webview->remove_SourceChanged(sourceToken);
        if (webMessageAdded) webview->remove_WebMessageReceived(webMessageToken);
    }
    if (controller && focusAdded) controller->remove_GotFocus(focusToken);
    if (controller && acceleratorAdded) controller->remove_AcceleratorKeyPressed(acceleratorToken);
    navigationAdded = newWindowAdded = sourceAdded = focusAdded = navigationDoneAdded = false;
    webMessageAdded = acceleratorAdded = processFailedAdded = false;
    if (controller) {
        controller->Close();
        controller->Release();
        controller = nullptr;
    }
    if (webview) {
        webview->Release();
        webview = nullptr;
    }
    // loader stays loaded until process exit; see init().
    ready = false;
    visible = false;
    hasBounds = false;
    appliedScale = 0.0f;
    url.clear();
    lastRequestedUrl.clear();
    groundPage = false;
    closePosted = false;
    internalDocument = false;
    navigationIsInternal = false;
    error.clear();
}

bool AtcBrowser::Impl::restart() {
    const HWND window = parent;
    const std::wstring directory = userDataDir;
    shutdown();
    return init(window, directory);
}

bool AtcBrowser::Impl::restartTo(const std::wstring& address) {
    // restartScheduled deliberately stays set: the rebuilt environment retries
    // the address once, and a second failure must not rebuild it forever.
    groundNavigation = browserGroundDocumentUrl(address);
    pendingUrl = address;
    return restart();
}

void AtcBrowser::Impl::setBounds(Rect rect, float dpiScale) {
    if (!rect.valid() || dpiScale <= 0.0f) {
        hasBounds = false;
        return;
    }
    const int left = (int)std::lround(rect.x * dpiScale);
    const int top = (int)std::lround(rect.y * dpiScale);
    const int right = (int)std::lround((rect.x + rect.w) * dpiScale);
    const int bottom = (int)std::lround((rect.y + rect.h) * dpiScale);
    if (right <= left || bottom <= top) {
        hasBounds = false;
        return;
    }
    const RECT next{left, top, right, bottom};
    const bool changed = !hasBounds || !EqualRect(&bounds, &next);
    bounds = next;
    hasBounds = true;
    scale = dpiScale;
    if (!controller) return;
    if (changed) controller->put_Bounds(bounds);
    if (std::fabs(appliedScale - scale) > 0.001f) applyRasterization();
}

void AtcBrowser::Impl::applyRasterization() {
    if (!controller) return;
    ICoreWebView2Controller3* controller3 = nullptr;
    if (SUCCEEDED(controller->QueryInterface(IID_ICoreWebView2Controller3, (void**)&controller3)) &&
        controller3) {
        controller3->put_ShouldDetectMonitorScaleChanges(FALSE);
        controller3->put_RasterizationScale((double)(scale > 0.0f ? scale : 1.0f));
        controller3->Release();
        appliedScale = scale;
    }
}

void AtcBrowser::Impl::setVisible(bool shown) {
    if (visible == shown) return;
    visible = shown;
    if (!controller) return;
    controller->put_IsVisible(shown ? TRUE : FALSE);
    if (shown) {
        // Give the embedded chart the keyboard so Esc/arrow/shortcut input is
        // captured by the page instead of leaking to the scope underneath.
        controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
    } else {
        HWND focus = GetFocus();
        if (focus && (focus == parent || IsChild(parent, focus))) SetFocus(parent);
    }
}

void AtcBrowser::Impl::navigate(const std::wstring& input) {
    if (!ready || !webview) return;
    restartScheduled = false;
    navigationFailed = false;
    groundNavigation = false;
    pendingUrl.clear();
    const std::wstring address = browserResolveInput(input);
    if (address.empty()) {
        home();
        return;
    }
    navigateUrl(address);
}

void AtcBrowser::Impl::navigateUrl(const std::wstring& address) {
    navigateUrlInternal(address, false);
}

void AtcBrowser::Impl::navigateGroundUrl(const std::wstring& address) {
    navigateUrlInternal(address, true);
}

void AtcBrowser::Impl::navigateUrlInternal(const std::wstring& address, bool allowGround) {
    if (!ready || !webview) return;
    const bool groundDocument = allowGround && browserGroundDocumentUrl(address);
    groundNavigation = groundDocument;
    if (browserUrlBlocked(address) && !groundDocument) {
        showBlocked(address);
        return;
    }
    if (!browserUrlNavigable(address) && !groundDocument) {
        showBlocked(address, L"Only HTTP and HTTPS addresses can be opened in ATC24Browser.");
        return;
    }
    navigationFailed = false;
    // 10.0.0: a new navigation supersedes the previous failure. Keeping the old
    // lastFailedUrl made failedUrl()==chartUrl suppress every later ground
    // retry and made the browser page treat a fresh load as a failure.
    lastFailedUrl.clear();
    lastRequestedUrl = address;
    internalDocument = false;
    navigationIsInternal = false;
    webview->Navigate(address.c_str());
}

void AtcBrowser::Impl::home() {
    if (!webview) return;
    restartScheduled = false;
    navigationFailed = false;
    groundNavigation = false;
    groundPage = false;
    pendingUrl.clear();
    internalDocument = true;
    navigationIsInternal = false;
    webview->NavigateToString(browserHomeHtml().c_str());
    url.clear();
    InvalidateRect(parent, nullptr, FALSE);
}

void AtcBrowser::Impl::back() {
    if (webview) webview->GoBack();
}

void AtcBrowser::Impl::forward() {
    if (webview) webview->GoForward();
}

void AtcBrowser::Impl::reload() {
    if (webview) webview->Reload();
}

bool AtcBrowser::Impl::canGoBack() const {
    BOOL value = FALSE;
    return webview && SUCCEEDED(webview->get_CanGoBack(&value)) && value;
}

bool AtcBrowser::Impl::canGoForward() const {
    BOOL value = FALSE;
    return webview && SUCCEEDED(webview->get_CanGoForward(&value)) && value;
}

void AtcBrowser::Impl::showBlocked(const std::wstring& address, const std::wstring& reason) {
    if (!webview) return;
    groundNavigation = false;
    groundPage = false;
    internalDocument = true;
    navigationIsInternal = false;
    webview->NavigateToString(browserBlockedHtml(address, reason).c_str());
    url.clear();
    InvalidateRect(parent, nullptr, FALSE);
}

void AtcBrowser::Impl::onEnvironment(HRESULT result, ICoreWebView2Environment* environment, int callbackGeneration) {
    if (shuttingDown || !owner || callbackGeneration != generation) return;
    if (FAILED(result) || !environment) {
        setError(L"The WebView2 environment could not be created (" + hresultText(result) + L").");
        return;
    }
    auto* handler = new ControllerCompletedHandler(owner, generation);
    const HRESULT created = environment->CreateCoreWebView2Controller(parent, handler);
    handler->Release();
    if (FAILED(created)) {
        setError(L"The WebView2 controller could not be created (" + hresultText(created) + L").");
    }
}

void AtcBrowser::Impl::onController(HRESULT result, ICoreWebView2Controller* created, int callbackGeneration) {
    if (shuttingDown || callbackGeneration != generation) {
        if (created) created->Close();
        return;
    }
    if (FAILED(result) || !created) {
        setError(L"The WebView2 controller could not start (" + hresultText(result) + L").");
        return;
    }

    created->AddRef();
    controller = created;
    if (FAILED(controller->get_CoreWebView2(&webview)) || !webview) {
        setError(L"The WebView2 page surface could not be created.");
        controller->Close();
        controller->Release();
        controller = nullptr;
        return;
    }

    controller->put_IsVisible(FALSE);
    ICoreWebView2Controller2* controller2 = nullptr;
    if (SUCCEEDED(controller->QueryInterface(IID_ICoreWebView2Controller2, (void**)&controller2)) &&
        controller2) {
        const COREWEBVIEW2_COLOR background{255, 7, 11, 20};
        controller2->put_DefaultBackgroundColor(background);
        controller2->Release();
    }
    if (hasBounds) controller->put_Bounds(bounds);
    applyRasterization();

    ICoreWebView2Settings* settings = nullptr;
    if (SUCCEEDED(webview->get_Settings(&settings)) && settings) {
        settings->put_IsStatusBarEnabled(FALSE);
        settings->put_AreDevToolsEnabled(FALSE);
        settings->put_AreDefaultContextMenusEnabled(TRUE);
        settings->put_IsZoomControlEnabled(TRUE);
        settings->put_IsBuiltInErrorPageEnabled(TRUE);
        settings->Release();
    }

    auto* navigation = new NavigationStartingHandler(owner);
    if (SUCCEEDED(webview->add_NavigationStarting(navigation, &navigationToken))) navigationAdded = true;
    navigation->Release();

    auto* popup = new NewWindowRequestedHandler(owner);
    if (SUCCEEDED(webview->add_NewWindowRequested(popup, &newWindowToken))) newWindowAdded = true;
    popup->Release();

    auto* source = new SourceChangedHandler(owner);
    if (SUCCEEDED(webview->add_SourceChanged(source, &sourceToken))) sourceAdded = true;
    source->Release();

    auto* focus = new FocusChangedHandler(owner);
    if (SUCCEEDED(controller->add_GotFocus(focus, &focusToken))) focusAdded = true;
    focus->Release();

    auto* completed = new NavigationCompletedHandler(owner);
    if (SUCCEEDED(webview->add_NavigationCompleted(completed, &navigationDoneToken))) {
        navigationDoneAdded = true;
    }
    completed->Release();

    auto* message = new WebMessageReceivedHandler(owner);
    if (SUCCEEDED(webview->add_WebMessageReceived(message, &webMessageToken))) {
        webMessageAdded = true;
    }
    message->Release();

    auto* accelerator = new AcceleratorKeyPressedHandler(owner);
    if (SUCCEEDED(controller->add_AcceleratorKeyPressed(accelerator, &acceleratorToken))) {
        acceleratorAdded = true;
    }
    accelerator->Release();

    // 10.0.0: recover from a crashed renderer / GPU / utility process instead
    // of leaving a permanently blank pane.
    auto* processFailed = new ProcessFailedHandler(owner);
    if (SUCCEEDED(webview->add_ProcessFailed(processFailed, &processFailedToken))) {
        processFailedAdded = true;
    }
    processFailed->Release();

    error.clear();
    ready = true;
    navigationFailed = false;
    if (!pendingUrl.empty()) {
        const std::wstring target = pendingUrl;
        pendingUrl.clear();
        navigateUrlInternal(target, groundNavigation);
    } else {
        home();
    }
    controller->put_IsVisible(visible ? TRUE : FALSE);
    InvalidateRect(parent, nullptr, FALSE);
}

void AtcBrowser::Impl::onNavigationStarting(ICoreWebView2NavigationStartingEventArgs* args) {
    if (!args) return;
    LPWSTR raw = nullptr;
    if (FAILED(args->get_Uri(&raw)) || !raw) return;
    const std::wstring uri(raw);
    CoTaskMemFree(raw);
    if (isInternalDocumentUri(uri)) {
        // Our own NavigateToString page (home / blocked card). Recent WebView2
        // runtimes deliver it as data:text/html; treating it as an invalid
        // address cancelled it, posted WM_APP_BROWSER_INVALID, which called
        // showBlocked() -> NavigateToString again: an endless loop that never
        // displayed home or the blocked card, kept the WebView2 busy and
        // wrote hundreds of MB of "status=14 data:..." lines to browser.log.
        internalDocument = false;
        navigationIsInternal = true;
        closePosted = false;
        return;
    }
    internalDocument = false;
    navigationIsInternal = false;
    // Remember the address that is actually being loaded: on a network error
    // webview->get_Source can still hold the previous page. Recording it before
    // the block checks also keeps a cancelled radar navigation from looking
    // like a failure of the page that was already open.
    lastRequestedUrl = uri;
    closePosted = false;
    const bool groundDocument = groundNavigation && browserGroundDocumentUrl(uri);
    if (!groundDocument) groundNavigation = false;
    if (browserUrlBlocked(uri) && !groundDocument) {
        args->put_Cancel(TRUE);
        postBlocked(uri);
        return;
    }
    if (!browserUrlNavigable(uri) && !groundDocument) {
        args->put_Cancel(TRUE);
        postInvalid(uri);
        return;
    }
    if (groundDocument) {
        groundPage = false;
        navigationFailed = false;
    }
}

void AtcBrowser::Impl::onNavigationCompleted(ICoreWebView2NavigationCompletedEventArgs* args) {
    if (!args) return;
    BOOL success = FALSE;
    COREWEBVIEW2_WEB_ERROR_STATUS status = COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN;
    args->get_IsSuccess(&success);
    args->get_WebErrorStatus(&status);
    if (navigationIsInternal) {
        // Completion of a NavigateToString document: never a navigation
        // failure of the pane (success just clears the recovery latch).
        navigationIsInternal = false;
        if (success) {
            restartScheduled = false;
            lastFailedUrl.clear();
        }
        return;
    }
    navigationFailed = success == FALSE;
    if (!success) groundPage = false;
    if (success) {
        restartScheduled = false;
        lastFailedUrl.clear();
        return;
    }

    lastFailedUrl = lastRequestedUrl;
    if (lastFailedUrl.empty() && webview) {
        LPWSTR raw = nullptr;
        if (SUCCEEDED(webview->get_Source(&raw)) && raw) {
            lastFailedUrl = raw;
            CoTaskMemFree(raw);
        }
    }
    logNavigationFailure(lastFailedUrl, (int)status);
    // A blocked or non-HTTP address never came from the network; do not reset
    // the embedded browser for it.
    const bool groundDocument = browserGroundDocumentUrl(lastFailedUrl);
    if (lastFailedUrl.empty() ||
        (!groundDocument && (browserUrlBlocked(lastFailedUrl) || !browserUrlNavigable(lastFailedUrl)))) {
        return;
    }

    // ERR_CONNECTION_REFUSED arrives as UNKNOWN on some WebView2 runtimes, so
    // every failed load that is not a user cancel, a certificate problem or an
    // authentication prompt is treated as a network-state failure. The retry
    // runs at most once per navigation; a genuine outage still shows the
    // Chromium error page afterwards.
    const bool recoverable =
        status == COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN ||
        status == COREWEBVIEW2_WEB_ERROR_STATUS_CANNOT_CONNECT ||
        status == COREWEBVIEW2_WEB_ERROR_STATUS_SERVER_UNREACHABLE ||
        status == COREWEBVIEW2_WEB_ERROR_STATUS_TIMEOUT ||
        status == COREWEBVIEW2_WEB_ERROR_STATUS_ERROR_HTTP_INVALID_SERVER_RESPONSE ||
        status == COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED ||
        status == COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_RESET ||
        status == COREWEBVIEW2_WEB_ERROR_STATUS_DISCONNECTED ||
        status == COREWEBVIEW2_WEB_ERROR_STATUS_HOST_NAME_NOT_RESOLVED ||
        status == COREWEBVIEW2_WEB_ERROR_STATUS_REDIRECT_FAILED;
    if (!recoverable || restartScheduled || lastFailedUrl.empty()) return;
    restartScheduled = true;
    postRestart(lastFailedUrl);
}

void AtcBrowser::Impl::onNewWindow(ICoreWebView2NewWindowRequestedEventArgs* args) {
    if (!args) return;
    args->put_Handled(TRUE);
    LPWSTR raw = nullptr;
    if (FAILED(args->get_Uri(&raw)) || !raw) return;
    const std::wstring uri(raw);
    CoTaskMemFree(raw);
    const bool groundDocument = groundNavigation && browserGroundDocumentUrl(uri);
    if (browserUrlBlocked(uri) && !groundDocument) {
        postBlocked(uri);
        return;
    }
    if (!browserUrlNavigable(uri) && !groundDocument) {
        postInvalid(uri);
        return;
    }
    if (webview) webview->Navigate(uri.c_str());
}

void AtcBrowser::Impl::onSourceChanged() {
    if (!webview) return;
    LPWSTR raw = nullptr;
    if (FAILED(webview->get_Source(&raw)) || !raw) return;
    const std::wstring source(raw);
    CoTaskMemFree(raw);
    if (isInternalDocumentUri(source)) {
        // NavigateToString document: no real address to show or compare.
        url.clear();
        groundPage = false;
        InvalidateRect(parent, nullptr, FALSE);
        return;
    }
    const bool groundDocument = groundNavigation && browserGroundDocumentUrl(source);
    if (browserUrlBlocked(source) && !groundDocument) {
        postBlocked(source);
        return;
    }
    url = lowerW(source) == L"about:blank" ? std::wstring() : source;
    groundPage = groundDocument;
    InvalidateRect(parent, nullptr, FALSE);
}

void AtcBrowser::Impl::onFocus() {
    if (parent) PostMessageW(parent, WM_APP_BROWSER_FOCUS, 0, 0);
}

std::wstring AtcBrowser::Impl::currentAddress() const {
    // The source is authoritative once the page commits; lastRequestedUrl
    // covers the navigation window before SourceChanged fires.
    if (webview) {
        LPWSTR raw = nullptr;
        if (SUCCEEDED(webview->get_Source(&raw)) && raw) {
            std::wstring source(raw);
            CoTaskMemFree(raw);
            if (!source.empty() && lowerW(source) != L"about:blank" && !isInternalDocumentUri(source)) return source;
        }
    }
    if (!lastRequestedUrl.empty()) return lastRequestedUrl;
    return url;
}

bool AtcBrowser::Impl::isGroundPage() const {
    // 9.1.3: called from the split draw loop through groundPageActive().
    // Use the flag updated by onSourceChanged() from the committed source:
    // no get_Source() COM call per frame and no stale requested-URL match.
    return groundPage && !navigationFailed;
}

void AtcBrowser::Impl::onWebMessage(ICoreWebView2WebMessageReceivedEventArgs* args) {
    // Accept the message while the document is committed OR while its
    // navigation is still being recorded: a fast CLOSE/Esc can race
    // onSourceChanged(). Reject only messages from an unrelated page.
    if (!args || (!isGroundPage() && !groundNavigation)) return;
    LPWSTR raw = nullptr;
    std::wstring message;
    if (SUCCEEDED(args->TryGetWebMessageAsString(&raw)) && raw) {
        message = raw;
        CoTaskMemFree(raw);
    } else {
        raw = nullptr;
        if (FAILED(args->get_WebMessageAsJson(&raw)) || !raw) return;
        message = raw;
        CoTaskMemFree(raw);
        // chrome.webview.postMessage('ground:close') can arrive as the JSON
        // string literal "ground:close"; strip the outer quotes.
        if (message.size() >= 2 && message.front() == L'"' && message.back() == L'"') {
            message = message.substr(1, message.size() - 2);
        }
    }
    if (message == L"ground:close") postClose();
    else if (message == L"ground:ready") postReady();
    else if (message.rfind(L"ground:diag:", 0) == 0) logNote(message);
}

void AtcBrowser::Impl::onAcceleratorKey(ICoreWebView2AcceleratorKeyPressedEventArgs* args) {
    if (!args) return;
    COREWEBVIEW2_KEY_EVENT_KIND kind = COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN;
    args->get_KeyEventKind(&kind);
    if (kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN &&
        kind != COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN) return;
    UINT key = 0;
    args->get_VirtualKey(&key);
    if (key != VK_ESCAPE) return;
    // Esc is the native way out of the split ground view. Accept it while the
    // document is committed or still navigating, so a focus change cannot
    // leave the user trapped in the ground pane.
    if (!isGroundPage() && !groundNavigation) return;
    args->put_Handled(TRUE);
    postClose();
}

void AtcBrowser::Impl::onProcessFailed(ICoreWebView2ProcessFailedEventArgs* args) {
    if (shuttingDown) return;
    COREWEBVIEW2_PROCESS_FAILED_KIND kind = COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED;
    if (args) args->get_ProcessFailedKind(&kind);
    // 10.0.0 root fix: no ProcessFailed handler existed, so a crashed WebView2
    // process left the right pane blank until the app restarted. Log the event
    // with its URL, then rebuild the environment through the existing
    // navigation-recovery path (WM_APP_BROWSER_RESTART), throttled to three
    // recoveries a minute so a crashing page cannot loop forever.
    const std::wstring target = !currentAddress().empty() ? currentAddress()
        : (!pendingUrl.empty() ? pendingUrl : lastRequestedUrl);
    logNavigationFailure(target.empty() ? L"(process-failed)" : target, 9000 + (int)kind);
    if (target.empty() || shuttingDown) return;
    const DWORD now = GetTickCount();
    if (processRecoveryWindowAt == 0 || (DWORD)(now - processRecoveryWindowAt) > 60000) {
        processRecoveryWindowAt = now;
        processRecoveries = 0;
    }
    if (restartScheduled || processRecoveries >= 3) return;
    ++processRecoveries;
    restartScheduled = true;
    navigationFailed = true;
    lastFailedUrl = target;
    postRestart(target);
}

void AtcBrowser::Impl::postClose() {
    if (!parent || closePosted) return;
    closePosted = true;
    if (!PostMessageW(parent, WM_APP_BROWSER_CLOSE, 0, 0)) closePosted = false;
}

void AtcBrowser::Impl::resetGroundClose() {
    closePosted = false;
}

void AtcBrowser::Impl::postReady() {
    if (parent) PostMessageW(parent, WM_APP_BROWSER_READY, 0, 0);
}

void AtcBrowser::Impl::postTraffic(const std::string& json) {
    if (!ready || !webview || !isGroundPage()) return;
    const std::wstring wide = utf8ToWide(json);
    webview->PostWebMessageAsJson(wide.c_str());
}

void AtcBrowser::Impl::postBlocked(const std::wstring& address) {
    if (!parent) return;
    auto* copy = new std::wstring(address);
    if (!PostMessageW(parent, WM_APP_BROWSER_BLOCK, 0, (LPARAM)copy)) delete copy;
}

void AtcBrowser::Impl::postInvalid(const std::wstring& address) {
    if (!parent) return;
    auto* copy = new std::wstring(address);
    if (!PostMessageW(parent, WM_APP_BROWSER_INVALID, 0, (LPARAM)copy)) delete copy;
}

void AtcBrowser::Impl::postRestart(const std::wstring& address) {
    if (!parent) return;
    auto* copy = new std::wstring(address);
    if (!PostMessageW(parent, WM_APP_BROWSER_RESTART, 0, (LPARAM)copy)) delete copy;
}

void AtcBrowser::Impl::logNavigationFailure(const std::wstring& address, int status) {
    const std::wstring path = joinPath(dataDir(), L"browser.log");
    HANDLE file = CreateFileW(path.c_str(), FILE_APPEND_DATA,
                              FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr,
                              OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return;
    SYSTEMTIME now{};
    GetLocalTime(&now);
    const std::string narrow = maskDesktopSecrets(wideToUtf8(address));
    // 10.0.0: cap the logged address. Blocked data: URLs are tens of MB of

    // base64 HTML; logging them whole grew browser.log to hundreds of MB.
    char line[420];
    const int length = std::snprintf(
        line, sizeof line, "%04d-%02d-%02d %02d:%02d:%02d webview2 status=%d %.240s%s\r\n",
        now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute, now.wSecond,
        status, narrow.c_str(), narrow.size() > 240 ? "..." : "");
    if (length > 0) {
        DWORD written = 0;
        const DWORD count = (DWORD)(length < (int)sizeof line ? length : (int)sizeof line - 1);
        WriteFile(file, line, count, &written, nullptr);
    }
    CloseHandle(file);
}

void AtcBrowser::Impl::logNote(const std::wstring& text) {
    // Short, bounded diagnostic line (ground view chart/load notes) appended to
    // the same browser.log the navigation failures use.
    const std::wstring path = joinPath(dataDir(), L"browser.log");
    HANDLE file = CreateFileW(path.c_str(), FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr,
                              OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return;
    SYSTEMTIME now{};
    GetLocalTime(&now);
    const std::string narrow = maskDesktopSecrets(wideToUtf8(text));
    char line[320];
    const int length = std::snprintf(line, sizeof line, "%04d-%02d-%02d %02d:%02d:%02d webview2 %.240s\r\n",
                                     now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute, now.wSecond,
                                     narrow.c_str());
    if (length > 0) {
        DWORD written = 0;
        WriteFile(file, line, (DWORD)(length < (int)sizeof line ? length : (int)sizeof line - 1), &written, nullptr);
    }
    CloseHandle(file);
}

void AtcBrowser::Impl::setError(const std::wstring& text) {
    error = text;
    ready = false;
    if (parent) InvalidateRect(parent, nullptr, FALSE);
}

bool AtcBrowser::Impl::capturePreview(const std::wstring& file) {
    if (!ready || !webview) return false;
    IStream* stream = nullptr;
    if (FAILED(CreateStreamOnHGlobal(nullptr, TRUE, &stream)) || !stream) return false;
    HANDLE done = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    auto* handler = new CapturePreviewHandler(owner, done);
    const HRESULT started = webview->CapturePreview(
        COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG, stream, handler);
    bool ok = false;
    if (SUCCEEDED(started) && done) {
        const DWORD begin = GetTickCount();
        while (WaitForSingleObject(done, 10) == WAIT_TIMEOUT && GetTickCount() - begin < 6000) {
            MSG msg;
            while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
        if (WaitForSingleObject(done, 0) == WAIT_OBJECT_0 && SUCCEEDED(handler->result)) {
            HGLOBAL memory = nullptr;
            if (SUCCEEDED(GetHGlobalFromStream(stream, &memory)) && memory) {
                const SIZE_T size = GlobalSize(memory);
                const void* bytes = GlobalLock(memory);
                if (bytes && size > 0) {
                    ok = writeFileAtomic(file, std::string(static_cast<const char*>(bytes), size));
                }
                if (bytes) GlobalUnlock(memory);
            }
        }
    }
    if (done) CloseHandle(done);
    handler->Release();
    stream->Release();
    return ok;
}

bool AtcBrowser::capturePreview(const std::wstring& file) {
    return m_impl->capturePreview(file);
}

AtcBrowser::AtcBrowser() : m_impl(std::make_unique<Impl>()) {
    m_impl->owner = this;
}

AtcBrowser::~AtcBrowser() = default;

bool AtcBrowser::init(HWND parent, const std::wstring& userDataDir) {
    return m_impl->init(parent, userDataDir);
}

void AtcBrowser::shutdown() {
    m_impl->shutdown();
}

bool AtcBrowser::restart() {
    return m_impl->restart();
}

bool AtcBrowser::restartTo(const std::wstring& url) {
    return m_impl->restartTo(url);
}

bool AtcBrowser::navigationFailed() const {
    return m_impl->navigationFailed;
}

std::wstring AtcBrowser::failedUrl() const {
    return m_impl->lastFailedUrl;
}

bool AtcBrowser::ready() const {
    return m_impl->ready;
}

bool AtcBrowser::failed() const {
    return !m_impl->error.empty();
}

bool AtcBrowser::showing(const std::wstring& address) const {
    if (!m_impl->ready || m_impl->navigationFailed) return false;
    if (m_impl->url == address) return true;
    return !m_impl->lastRequestedUrl.empty() &&
           lowerW(m_impl->lastRequestedUrl) == lowerW(address) &&
           !m_impl->navigationFailed;
}

bool AtcBrowser::groundPageActive() const {
#ifdef ATC24_QA_BUILD
    static const bool qaNativeGround = []() {
        char value[8] = {};
        const DWORD n = GetEnvironmentVariableA("ATC24_QA_NATIVE_GROUND", value, (DWORD)sizeof value);
        return n > 0 && value[0] == '1';
    }();
    if (qaNativeGround) return false;
#endif
    return m_impl->isGroundPage();
}

void AtcBrowser::postTraffic(const std::string& json) {
    m_impl->postTraffic(json);
}

void AtcBrowser::resetGroundClose() {
    m_impl->resetGroundClose();
}

std::wstring AtcBrowser::error() const {
    return m_impl->error;
}

void AtcBrowser::setBounds(Rect rect, float scale) {
    m_impl->setBounds(rect, scale);
}

void AtcBrowser::setVisible(bool visible) {
    m_impl->setVisible(visible);
}

void AtcBrowser::navigate(const std::wstring& input) {
    m_impl->navigate(input);
}

void AtcBrowser::navigateUrl(const std::wstring& url) {
    m_impl->navigateUrl(url);
}

void AtcBrowser::navigateGroundUrl(const std::wstring& url) {
    m_impl->navigateGroundUrl(url);
}

#ifdef ATC24_QA_BUILD
void AtcBrowser::qaLogProbe(const std::wstring& address, const std::wstring& note) {
    if (!m_impl) return;
    m_impl->logNavigationFailure(address, 9042);
    m_impl->logNote(note);
}
#endif

void AtcBrowser::home() {
    m_impl->home();
}

void AtcBrowser::back() {
    m_impl->back();
}

void AtcBrowser::forward() {
    m_impl->forward();
}

void AtcBrowser::reload() {
    m_impl->reload();
}

bool AtcBrowser::canGoBack() const {
    return m_impl->canGoBack();
}

bool AtcBrowser::canGoForward() const {
    return m_impl->canGoForward();
}

std::wstring AtcBrowser::url() const {
    return m_impl->url;
}

void AtcBrowser::showBlocked(const std::wstring& url, const std::wstring& reason) {
    m_impl->showBlocked(url, reason);
}

} // namespace atc
