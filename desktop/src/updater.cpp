#include "ui.h"
#include "manifest_verify.h"

#include <dwmapi.h>
#include <shellapi.h>
#include <shlobj.h>
#include <windowsx.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <ctime>
#include <chrono>
#include <mutex>
#include <thread>

#pragma comment(lib, "dwmapi.lib")

namespace {

using namespace atc;

constexpr wchar_t CLASS_NAME[] = L"ATC24RadarUpdaterWindow";
constexpr wchar_t APP_CLASS[] = L"ATC24RadarMainWindow";
constexpr UINT WM_UPDATER_STATE = WM_APP + 1;
constexpr UINT WM_UPDATER_PROGRESS = WM_APP + 2;
constexpr UINT WM_UPDATER_SHOW = WM_APP + 3;
constexpr UINT WM_TRAY = WM_APP + 4;
constexpr int TIMER_POLL = 1;
constexpr int TIMER_ANIMATE = 2;
constexpr UINT_PTR TRAY_ID = 1;

enum Phase {
    IDLE = 0,
    CHECKING = 1,
    AVAILABLE = 2,
    DOWNLOADING = 3,
    APPLYING = 4,
    DONE = 5,
    FAILED = 6,
};

struct RemoteFile {
    std::string path;
    std::string url;
    std::string sha256;
    uint64_t size = 0;
};

struct Update {
    bool available = false;
    std::string version;
    std::vector<std::string> notes;
    std::vector<RemoteFile> files;
    std::vector<RemoteFile> changed;
    uint64_t changedBytes = 0;
};

int runDownloadOnly();

struct Hit {
    Rect rect;
    std::string id;
};

bool safeFilename(const std::string& name) {
    if (name.empty() || name.size() > 120 || name[0] == '.') return false;
    if (name.find("..") != std::string::npos) return false;
    for (char c : name) {
        if (!(std::isalnum((unsigned char)c) || c == '.' || c == '_' || c == '-' || c == ' ')) {
            return false;
        }
    }
    return true;
}

// Program Files gives normal users read-only access, so the installer has to
// run with administrator rights to replace the app. A write probe tells us
// whether this process already has them without relying on token APIs.
bool canWriteAppDir() {
    std::wstring probe = joinPath(appDir(), L".update-write-test");
    HANDLE file = CreateFileW(probe.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS,
                              FILE_ATTRIBUTE_TEMPORARY | FILE_FLAG_DELETE_ON_CLOSE, nullptr);
    if (file == INVALID_HANDLE_VALUE) return false;
    CloseHandle(file);
    return true;
}

std::string jsonString(const std::string& value) {
    std::string out = "\"";
    for (char c : value) {
        switch (c) {
        case '\\': out += "\\\\"; break;
        case '"': out += "\\\""; break;
        case '\n': out += "\\n"; break;
        case '\r': out += "\\r"; break;
        case '\t': out += "\\t"; break;
        default: out += c; break;
        }
    }
    return out + "\"";
}

std::string signatureJson(const J& signature) {
    return "{\"alg\": " + jsonString(signature["alg"].str())
        + ", \"key_id\": " + jsonString(signature["key_id"].str())
        + ", \"value\": " + jsonString(signature["value"].str()) + "}";
}

std::string readLocalJson(const std::wstring& path, std::string& raw) {
    raw.clear();
    readFile(path, raw);
    return raw;
}

std::wstring originFromManifest(const J& data) {
    std::string value = data["origin"].str("https://atc24radar.atasoft.xyz");
    while (!value.empty() && value.back() == '/') value.pop_back();
    // install.json is a local file. Treating an arbitrary host from it as the
    // update origin would let a local edit replay a different signed release or
    // turn the updater into a request generator. Only the compiled-in site and
    // a real loopback development server are valid.
    const std::wstring wide = utf8ToWide(value);
    const bool canonical = lower(value) == lower(wideToUtf8(DEFAULT_ORIGIN));
    const auto loopback = [&wide](const std::wstring& prefix) {
        if (wide.rfind(prefix, 0) != 0) return false;
        return wide.size() == prefix.size() || wide[prefix.size()] == L':' ||
               wide[prefix.size()] == L'/' || wide[prefix.size()] == L'?';
    };
    if (!canonical && !loopback(L"http://127.0.0.1") && !loopback(L"http://localhost")) {
        return DEFAULT_ORIGIN;
    }
    return wide;
}

std::wstring currentVersionFromManifest(const J& data) {
    std::string version = data["version"].str(APP_VERSION_A);
    return utf8ToWide(version.empty() ? APP_VERSION_A : version);
}

std::wstring shortTimeLabel(long long epoch) {
    if (epoch <= 0) return L"never";
    std::time_t when = (std::time_t)epoch;
    std::tm utc{};
    gmtime_s(&utc, &when);
    wchar_t buffer[32]{};
    wcsftime(buffer, 32, L"%H:%M UTC", &utc);
    return buffer;
}

std::wstring updaterUrl(const std::wstring& origin, const std::wstring& version) {
    return origin + L"/api/v24/update.php?version=" + version + L"&channel=stable";
}

void showTray(HWND hwnd, HINSTANCE instance, bool add) {
    NOTIFYICONDATAW data{};
    data.cbSize = sizeof(data);
    data.hWnd = hwnd;
    data.uID = TRAY_ID;
    if (!add) {
        Shell_NotifyIconW(NIM_DELETE, &data);
        return;
    }
    data.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP;
    data.uCallbackMessage = WM_TRAY;
    data.hIcon = LoadIconW(instance, MAKEINTRESOURCEW(1));
    lstrcpynW(data.szTip, L"ATC24 Radar Updater", ARRAYSIZE(data.szTip));
    Shell_NotifyIconW(NIM_ADD, &data);
}

void trayMenu(HWND hwnd) {
    HMENU menu = CreatePopupMenu();
    AppendMenuW(menu, MF_STRING, 1, L"Open updater");
    AppendMenuW(menu, MF_STRING, 2, L"Check for updates now");
    AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
    AppendMenuW(menu, MF_STRING, 3, L"Open ATC24 Radar");
    AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
    AppendMenuW(menu, MF_STRING, 4, L"Exit");
    POINT point{};
    GetCursorPos(&point);
    SetForegroundWindow(hwnd);
    TrackPopupMenu(menu, TPM_RIGHTBUTTON, point.x, point.y, 0, hwnd, nullptr);
    DestroyMenu(menu);
}

bool scheduleUninstall(const std::wstring& target) {
    // Turn 29: random 128-bit script name, CREATE_NEW (a pre-created path is
    // never reused) and a self-deleting script, so the helper cannot be
    // planted before the run or executed again afterwards.
    wchar_t path[MAX_PATH]{};
    DWORD length = GetTempPathW(MAX_PATH, path);
    if (length == 0 || length >= MAX_PATH) return false;
    const std::wstring dir(path, length);
    std::wstring scriptPath;
    std::string script;
    script += "@echo off\r\n";
    script += "timeout /t 3 /nobreak >nul\r\n";
    script += "rmdir /s /q \"" + wideToUtf8(target) + "\" 2>nul\r\n";
    script += "del \"%~f0\" 2>nul\r\n";
    if (!writePrivateTempScript(dir, L"atc24-uninstall-", L".cmd", script, scriptPath)) return false;
    std::wstring command = L"cmd.exe /c \"" + scriptPath + L"\"";
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    startup.dwFlags = STARTF_USESHOWWINDOW;
    startup.wShowWindow = SW_HIDE;
    PROCESS_INFORMATION process{};
    if (!CreateProcessW(nullptr, command.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW,
                        nullptr, nullptr, &startup, &process)) {
        return false;
    }
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);
    return true;
}

void uninstallElevated() {
    HWND app = FindWindowW(APP_CLASS, nullptr);
    if (app) {
        PostMessageW(app, WM_CLOSE, 0, 0);
        for (int i = 0; i < 24 && FindWindowW(APP_CLASS, nullptr); ++i) {
            Sleep(250);
        }
    }
    // The background instance owns the files being removed. Ask it to exit
    // before the folder is scheduled for deletion.
    HWND updater = FindWindowW(CLASS_NAME, nullptr);
    if (updater) {
        PostMessageW(updater, WM_COMMAND, 4, 0);
        for (int i = 0; i < 24 && FindWindowW(CLASS_NAME, nullptr); ++i) {
            Sleep(250);
        }
    }
    const std::wstring uninstallKey = L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\ATC24 Radar";
    regDeleteTree(HKEY_LOCAL_MACHINE, uninstallKey);
    regDeleteTree(HKEY_LOCAL_MACHINE, L"Software\\Classes\\atc24radar");
    regDeleteTree(HKEY_CURRENT_USER, L"Software\\Classes\\atc24radar");
    HKEY run = nullptr;
    if (RegOpenKeyExW(HKEY_LOCAL_MACHINE, L"Software\\Microsoft\\Windows\\CurrentVersion\\Run",
                      0, KEY_SET_VALUE, &run) == ERROR_SUCCESS) {
        RegDeleteValueW(run, L"ATC24RadarUpdater");
        RegCloseKey(run);
    }
    if (RegOpenKeyExW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Run",
                      0, KEY_SET_VALUE, &run) == ERROR_SUCCESS) {
        RegDeleteValueW(run, L"ATC24RadarUpdater");
        RegCloseKey(run);
    }
    std::wstring desktop = knownFolder(FOLDERID_Desktop);
    if (!desktop.empty()) DeleteFileW(joinPath(desktop, L"ATC24 Radar.lnk").c_str());
    std::wstring programs = knownFolder(FOLDERID_CommonPrograms);
    if (!programs.empty()) DeleteFileW(joinPath(programs, L"ATC24 Radar.lnk").c_str());
    std::wstring programsUser = knownFolder(FOLDERID_Programs);
    if (!programsUser.empty()) DeleteFileW(joinPath(programsUser, L"ATC24 Radar.lnk").c_str());
    scheduleUninstall(appDir());
}

struct Updater {
    HWND hwnd = nullptr;
    HINSTANCE instance = nullptr;
    HICON icon = nullptr;
    Ui ui;
    std::atomic<bool> running{true};
    std::atomic<bool> busy{false};
    std::atomic<int> phase{IDLE};
    std::atomic<int> progress{0};
    std::atomic<bool> startHidden{false};
    std::mutex mutex;
    Update update;
    std::wstring currentVersion = APP_VERSION;
    std::wstring origin = DEFAULT_ORIGIN;
    std::string error;
    std::wstring detail;
    long long lastCheck = 0;
    long long snoozeUntil = 0;
    std::thread worker;
    std::vector<Hit> hits;
    float mouseX = -1, mouseY = -1;
    bool trayAdded = false;
    bool appWasRunning = false;
    std::atomic<bool> pendingReboot{false};
    std::string stagedInstall;
    bool installPending = false;

    void loadManifest() {
        std::string raw;
        if (!readFile(joinPath(appDir(), L"install.json"), raw)) return;
        J data = J::parse(raw);
        currentVersion = currentVersionFromManifest(data);
        origin = originFromManifest(data);
    }

    void post() {
        if (hwnd) PostMessageW(hwnd, WM_UPDATER_STATE, 0, 0);
    }

    void fail(const std::string& message) {
        {
            std::lock_guard<std::mutex> lock(mutex);
            error = message;
        }
        phase = FAILED;
        busy = false;
        if (installPending && !stagedInstall.empty()) {
            installPending = false;
            startStagedInstall();
            return;
        }
        if (!startHidden.load()) showWindow();
        post();
    }

    void showWindow() {
        if (!hwnd) return;
        startHidden = false;
        ShowWindow(hwnd, SW_SHOW);
        ShowWindow(hwnd, SW_RESTORE);
        SetForegroundWindow(hwnd);
        InvalidateRect(hwnd, nullptr, FALSE);
    }

    void hideWindow() {
        if (hwnd) ShowWindow(hwnd, SW_HIDE);
    }

    void joinWorker() {
        if (worker.joinable()) worker.join();
    }

    void startCheck(bool manual) {
        if (busy.exchange(true)) return;
        if (manual) {
            startHidden = false;
            showWindow();
        }
        joinWorker();
        if (!manual && (long long)time(nullptr) < snoozeUntil) {
            busy = false;
            return;
        }
        phase = CHECKING;
        {
            std::lock_guard<std::mutex> lock(mutex);
            error.clear();
            detail = L"Contacting atc24radar.atasoft.xyz...";
        }
        post();
        worker = std::thread([this] { checkFlow(); });
    }

    void checkFlow() {
        std::wstring version;
        std::wstring endpoint;
        std::wstring originCopy;
        {
            std::lock_guard<std::mutex> lock(mutex);
            version = currentVersion;
            originCopy = origin;
            endpoint = updaterUrl(origin, version);
        }
        HttpResponse response = httpGet(endpoint, {}, 25000);
        // A transient 5xx or 429 is worth one short retry. A transport error is
        // already retried over a direct connection inside httpRequest.
        for (int attempt = 0; !response.ok() && attempt < 1; ++attempt) {
            if (response.status != 429 && response.status < 500) break;
            Sleep(700);
            response = httpGet(endpoint, {}, 25000);
        }
        if (!response.ok()) {
            std::string reason = response.error.empty()
                ? "The update server is unavailable." : wideToUtf8(response.error);
            if (response.status > 0) {
                reason += " (HTTP " + std::to_string(response.status) + ")";
            }
            debugLog("updater: check failed: " + reason + " [" + wideToUtf8(endpoint) + "]");
            fail(reason);
            return;
        }
        bool parsed = false;
        J root = J::parse(response.body, &parsed);
        if (!parsed || !root["ok"].flag()) {
            fail("The update server returned an invalid manifest.");
            return;
        }
        std::string signatureError;
        if (!verifyManifestSignature(root, &signatureError)) {
            fail(signatureError.empty() ? "The update manifest signature is invalid." : signatureError);
            return;
        }
        Update next;
        next.version = root["version"].str();
        if (!validReleaseVersion(next.version)) {
            fail("The update server returned an invalid version.");
            return;
        }
        for (const auto& note : root["notes"].items) {
            if (note.isString() && !note.text.empty()) next.notes.push_back(note.text);
        }
        for (const auto& file : root["files"].items) {
            RemoteFile entry;
            entry.path = file["path"].str();
            entry.url = file["url"].str();
            entry.sha256 = lower(file["sha256"].str());
            entry.size = (uint64_t)file["size"].num();
            if (!safeFilename(entry.path) || entry.url.empty() || entry.sha256.size() != 64) continue;
            // files[].url is not covered by the Ed25519 signature; never let a
            // tampered feed point the downloader at another host.
            if (!isTrustedUpdateUrl(utf8ToWide(entry.url), originCopy)) {
                fail("The update manifest names an untrusted download address.");
                return;
            }
            next.files.push_back(entry);
            if (entry.path == "install.json" || entry.path == "uninstall.cmd") continue;
            std::wstring localPath = joinPath(appDir(), utf8ToWide(entry.path));
            std::string localSha = lower(sha256FileHex(localPath));
            if (localSha != entry.sha256) {
                next.changed.push_back(entry);
                next.changedBytes += entry.size;
            }
        }
        // Trust the server's version comparison, not just file hashes: a
        // rebuilt binary with the same version must never be offered as an
        // update (that would overwrite a newer local build with an older one).
        next.available = root["update_available"].flag() && !next.changed.empty();
        {
            std::lock_guard<std::mutex> lock(mutex);
            update = next;
            error.clear();
            lastCheck = (long long)time(nullptr);
            detail.clear();
        }
        phase = next.available ? AVAILABLE : IDLE;
        busy = false;
        if (installPending && !stagedInstall.empty()) {
            installPending = false;
            startStagedInstall();
            return;
        }
        // A background check never pops the window, not even when a build is
        // waiting: the app surfaces it, and installing is always a separate
        // user click. Manual opens (--show / tray) still show the result.
        if (!startHidden.load()) showWindow();
        post();
    }

    // The app's INSTALL button passes --show --install <version>. The window
    // opens at once, the staged build is verified and copied in the worker,
    // and the same bar that downloads an update now shows the install.
    void startStagedInstall() {
        if (stagedInstall.empty() || busy.exchange(true)) return;
        joinWorker();
        installPending = false;
        if (!appWasRunning) appWasRunning = FindWindowW(APP_CLASS, nullptr) != nullptr;
        phase = APPLYING;
        progress = 1;
        {
            std::lock_guard<std::mutex> lock(mutex);
            error.clear();
            detail = L"Verifying the downloaded update...";
        }
        showWindow();
        post();
        const std::string version = stagedInstall;
        worker = std::thread([this, version] {
            bool ok = installStaged(version);
            progress = 100;
            {
                std::lock_guard<std::mutex> lock(mutex);
                if (ok) {
                    detail = pendingReboot
                        ? L"Windows will finish the update when you restart."
                        : L"Update complete. ATC24 Radar is restarting.";
                    error.clear();
                } else {
                    error = "The downloaded update could not be installed. Open ATC24 Radar and try again.";
                }
            }
            phase = ok ? DONE : FAILED;
            busy = false;
            post();
        });
    }

    // Called on the UI thread from WM_COPYDATA. If a check is running, keep
    // the request and start the install when checkFlow releases busy.
    void queueInstall(const std::string& version) {
        stagedInstall = version;
        installPending = true;
        if (!busy.load()) {
            installPending = false;
            startStagedInstall();
        }
    }

    void startApply() {
        if (busy.exchange(true)) return;
        joinWorker();
        if (!appWasRunning) appWasRunning = FindWindowW(APP_CLASS, nullptr) != nullptr;
        phase = DOWNLOADING;
        progress = 0;
        {
            std::lock_guard<std::mutex> lock(mutex);
            error.clear();
            detail = L"Preparing update...";
        }
        showWindow();
        post();
        worker = std::thread([this] { applyFlow(); });
    }

    void closeApp() {
        HWND app = FindWindowW(APP_CLASS, nullptr);
        if (!app) return;
        appWasRunning = true;
        PostMessageW(app, WM_CLOSE, 0, 0);
        for (int i = 0; i < 40 && FindWindowW(APP_CLASS, nullptr); ++i) {
            Sleep(250);
        }
    }

    bool replaceFile(const std::wstring& from, const std::wstring& to, const std::string& sha, bool& scheduled) {
        std::wstring next = to + L".new";
        DeleteFileW(next.c_str());
        if (!CopyFileW(from.c_str(), next.c_str(), FALSE)) return false;
        if (lower(sha256FileHex(next)) != sha) {
            DeleteFileW(next.c_str());
            return false;
        }
        if (MoveFileExW(next.c_str(), to.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
            return true;
        }
        // A running executable cannot be overwritten, but Windows does allow
        // its image to be renamed. This is the normal path for the updater
        // replacing itself: move the running image aside, move the verified
        // new one to the real path, and let the old image disappear after reboot.
        std::wstring previous = to + L".old";
        DeleteFileW(previous.c_str());
        if (MoveFileExW(to.c_str(), previous.c_str(),
                        MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
            if (MoveFileExW(next.c_str(), to.c_str(), MOVEFILE_WRITE_THROUGH)) {
                if (!DeleteFileW(previous.c_str())) {
                    MoveFileExW(previous.c_str(), nullptr, MOVEFILE_DELAY_UNTIL_REBOOT);
                }
                return true;
            }
            // Put the original back if the verified move failed.
            MoveFileExW(previous.c_str(), to.c_str(), MOVEFILE_REPLACE_EXISTING);
        }
        const bool cleared = !fileExists(to)
            || MoveFileExW(to.c_str(), previous.c_str(),
                           MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH);
        if (cleared && MoveFileExW(next.c_str(), to.c_str(), MOVEFILE_DELAY_UNTIL_REBOOT)) {
            if (fileExists(previous)) {
                MoveFileExW(previous.c_str(), nullptr, MOVEFILE_DELAY_UNTIL_REBOOT);
            }
            scheduled = true;
            return true;
        }
        if (fileExists(previous)) {
            MoveFileExW(previous.c_str(), to.c_str(), MOVEFILE_REPLACE_EXISTING);
        }
        DeleteFileW(next.c_str());
        return false;
    }

    void writeVersion(const std::string& version) {
        std::string raw;
        readFile(joinPath(appDir(), L"install.json"), raw);
        J old = J::parse(raw);
        std::string json = "{\n";
        json += "  \"version\": " + jsonString(version) + ",\n";
        json += "  \"origin\": " + jsonString(old["origin"].str(wideToUtf8(origin))) + ",\n";
        json += "  \"discord_client_id\": " + jsonString(old["discord_client_id"].str()) + ",\n";
        json += "  \"install_dir\": " + jsonString(old["install_dir"].str(wideToUtf8(appDir()))) + ",\n";
        json += "  \"installed_at\": " + jsonString(old["installed_at"].str(isoUtcNow())) + ",\n";
        json += "  \"updated_at\": " + jsonString(isoUtcNow()) + ",\n";
        json += "  \"app\": \"ATC24Radar.exe\",\n";
        json += "  \"updater\": \"ATC24RadarUpdater.exe\",\n";
        json += "  \"uninstaller\": \"ATC24Uninstaller.exe\"\n";
        json += "}\n";
        writeFileAtomic(joinPath(appDir(), L"install.json"), json);
        currentVersion = utf8ToWide(version);
    }

    void launchApp() {
        std::wstring app = joinPath(appDir(), L"ATC24Radar.exe");
        if (!fileExists(app)) return;
        // Go through Explorer so an elevated installer does not leave the
        // restarted app running with administrator rights.
        STARTUPINFOW startup{};
        startup.cb = sizeof(startup);
        PROCESS_INFORMATION process{};
        std::wstring command = L"explorer.exe \"" + app + L"\"";
        if (CreateProcessW(nullptr, command.data(), nullptr, nullptr, FALSE, 0, nullptr,
                           appDir().c_str(), &startup, &process)) {
            CloseHandle(process.hThread);
            CloseHandle(process.hProcess);
        }
    }

    // Installs a build that --download already put in the staging folder.
    // Every file is re-hashed first, the running app and the background
    // updater are closed, and only then are files replaced. Nothing is
    // fetched here, so the install works even if the network is down.
    bool installStaged(const std::string& version) {
        if (!validReleaseVersion(version)) return false;
        // Never install the same or an older build. A locally written ready.json
        // for an old signed release must not downgrade a newer installation.
        const std::string installed = wideToUtf8(currentVersion);
        if (validReleaseVersion(installed) && compareReleaseVersions(version, installed) <= 0) return false;
        if (!canWriteAppDir()) {
            // Relaunch with a UAC prompt; the elevated copy does the actual
            // file replacement. The app stays open until that copy closes it.
            return launchProcess(exePath(), L"--install " + utf8ToWide(version), true);
        }
        std::wstring staging = joinPath(joinPath(dataDir(), L"updates"), utf8ToWide(version));
        std::wstring readyPath = joinPath(staging, L"ready.json");
        std::string raw;
        if (!readFile(readyPath, raw)) {
            // Install pressed before the download finished (or with background
            // downloads off): fetch the changed files first, then verify.
            if (runDownloadOnly() != 0) return false;
            if (!readFile(readyPath, raw)) return false;
        }
        J data = J::parse(raw);
        if (data["version"].str() != version) return false;
        std::string signatureError;
        if (!verifyManifestSignature(data, &signatureError)) {
            debugLog("updater: " + signatureError);
            // An older updater wrote only the changed files into ready.json.
            // The signature covers the whole manifest, so that file can never
            // verify. Delete it and fetch the full signed response once more.
            DeleteFileW(readyPath.c_str());
            if (runDownloadOnly() != 0) return false;
            if (!readFile(readyPath, raw)) return false;
            data = J::parse(raw);
            if (data["version"].str() != version) return false;
            if (!verifyManifestSignature(data, &signatureError)) {
                debugLog("updater: " + signatureError);
                return false;
            }
        }
        struct Staged { std::wstring from; std::wstring to; std::string sha; };
        std::vector<Staged> files;
        for (const auto& file : data["files"].items) {
            std::string path = file["path"].str();
            std::string sha = lower(file["sha256"].str());
            uint64_t size = (uint64_t)file["size"].num(0);
            if (!safeFilename(path) || sha.size() != 64 || size == 0) return false;
            std::wstring from = joinPath(staging, utf8ToWide(path));
            std::wstring to = joinPath(appDir(), utf8ToWide(path));
            if (fileExists(from)) {
                if (fileSize(from) != size || lower(sha256FileHex(from)) != sha) return false;
                files.push_back({from, to, sha});
            } else {
                // --download stages only files whose local hash differs. A file
                // this build did not need to download must already match the
                // signed manifest, or the install would leave a partial build.
                if (!fileExists(to) || fileSize(to) != size || lower(sha256FileHex(to)) != sha) return false;
            }
            progress = 2 + (int)((files.size() * 15) / std::max<size_t>(1, data["files"].items.size()));
            if (hwnd) PostMessageW(hwnd, WM_UPDATER_PROGRESS, 0, 0);
        }
        if (files.empty()) {
            writeVersion(version);
            return true;
        }
        HWND other = FindWindowW(CLASS_NAME, nullptr);
        if (other && other != hwnd) {
            PostMessageW(other, WM_CLOSE, 0, 0);
            for (int i = 0; i < 30 && FindWindowW(CLASS_NAME, nullptr); ++i) Sleep(100);
        }
        closeApp();
        pendingReboot = false;
        bool scheduled = false;
        int copied = 0;
        for (const auto& file : files) {
            progress = 20 + (int)((copied * 75) / std::max<size_t>(1, files.size()));
            if (hwnd) PostMessageW(hwnd, WM_UPDATER_PROGRESS, 0, 0);
            if (!replaceFile(file.from, file.to, file.sha, scheduled)) return false;
            ++copied;
        }
        progress = 97;
        if (scheduled) {
            // Some file is still the old image until Windows restarts. Keep
            // install.json on the old version so the next session can repeat
            // or finish the update; the UI reports the pending reboot.
            pendingReboot = true;
            debugLog("updater: update " + version + " is waiting for a Windows restart");
        } else {
            writeVersion(version);
        }
        appWasRunning = true;
        launchApp();
        return true;
    }

    void applyFlow() {
        Update local;
        {
            std::lock_guard<std::mutex> lock(mutex);
            local = update;
        }
        closeApp();
        std::wstring stagingRoot = joinPath(dataDir(), L"updates");
        CreateDirectoryW(stagingRoot.c_str(), nullptr);
        std::wstring staging = joinPath(stagingRoot, utf8ToWide(local.version.empty() ? "current" : local.version));
        CreateDirectoryW(staging.c_str(), nullptr);
        uint64_t total = local.changedBytes;
        uint64_t done = 0;

        for (const auto& file : local.changed) {
            if (!running) return;
            {
                std::lock_guard<std::mutex> lock(mutex);
                detail = L"Downloading " + utf8ToWide(file.path);
            }
            post();
            if (!isTrustedUpdateUrl(utf8ToWide(file.url), origin)) {
                fail("The update manifest names an untrusted download address.");
                return;
            }
            std::wstring destination = joinPath(staging, utf8ToWide(file.path));
            std::wstring errorText;
            uint64_t baseDone = done;
            bool ok = httpDownload(utf8ToWide(file.url), destination,
                [this, baseDone, total](uint64_t received, uint64_t) {
                    int pct = total ? (int)(((baseDone + received) * 100) / total) : 0;
                    progress = std::min(pct, 79);
                    if (hwnd) PostMessageW(hwnd, WM_UPDATER_PROGRESS, 0, 0);
                }, errorText, 180000, file.size);
            if (!ok) {
                fail(wideToUtf8(errorText));
                return;
            }
            if (fileSize(destination) != file.size || lower(sha256FileHex(destination)) != file.sha256) {
                DeleteFileW(destination.c_str());
                fail("SHA-256 verification failed for " + file.path);
                return;
            }
            done += file.size;
            progress = 80;
        }

        phase = APPLYING;
        {
            std::lock_guard<std::mutex> lock(mutex);
            detail = L"Installing changed files";
        }
        post();
        bool scheduled = false;
        bool allApplied = true;
        int applied = 0;
        for (const auto& file : local.changed) {
            if (!running) return;
            std::wstring source = joinPath(staging, utf8ToWide(file.path));
            std::wstring target = joinPath(appDir(), utf8ToWide(file.path));
            if (!replaceFile(source, target, file.sha256, scheduled)) {
                allApplied = false;
                debugLog("updater: could not replace " + file.path);
            } else {
                ++applied;
            }
            progress = local.changed.empty() ? 100
                : 80 + (int)((applied * 20) / (int)local.changed.size());
        }

        if (allApplied && !scheduled) writeVersion(local.version);
        pendingReboot = allApplied && scheduled;
        {
            std::lock_guard<std::mutex> lock(mutex);
            if (allApplied && !scheduled) {
                detail = L"ATC24 Radar is up to date.";
            } else if (allApplied && scheduled) {
                detail = L"Windows will replace the remaining files when it restarts.";
            } else {
                detail = L"Some files could not be replaced. Close ATC24 Radar and try again.";
            }
            lastCheck = (long long)time(nullptr);
        }
        phase = allApplied ? DONE : FAILED;
        progress = 100;
        busy = false;
        if (appWasRunning) launchApp();
        post();
    }

    void later() {
        snoozeUntil = (long long)time(nullptr) + 1800;
        startHidden = true;
        hideWindow();
    }

    // ---- 10.0.0 visual kit: one calm operations-console language ----------
    void drawBackdrop() {
        const float w = (float)ui.width();
        const float h = (float)ui.height();
        ui.clear(palette::BG);
        // Cool top wash, faint 48 px grid, a thin accent rail on the left edge
        // and one slow sweep line keep the window alive without any noise.
        ui.gradient({0, 0, w, 240}, palette::ACCENT.withAlpha(0.085f), palette::BG.withAlpha(0.0f));
        for (float x = 0; x < w; x += 48) ui.line(x, 0, x, h, palette::BORDER.withAlpha(0.07f), 1);
        for (float y = 0; y < h; y += 48) ui.line(0, y, w, y, palette::BORDER.withAlpha(0.07f), 1);
        ui.fill({0, 0, 3, h}, palette::GOLD.withAlpha(0.75f));
        float sweep = (float)((GetTickCount64() % 6000) / 6000.0);
        float sweepY = sweep * (h + 120.0f) - 120.0f;
        ui.gradient({0, sweepY, w, 120}, palette::ACCENT.withAlpha(0.0f), palette::ACCENT.withAlpha(0.035f));
    }

    void drawSpinner(float cx, float cy, float radius, Color color) {
        double angle = (double)(GetTickCount64() % 1200) / 1200.0 * 6.2831853;
        for (int i = 0; i < 10; ++i) {
            double a = angle + i * 0.6283185;
            float alpha = 0.16f + 0.84f * ((float)i / 9.0f);
            ui.circle(cx + (float)cos(a) * radius, cy + (float)sin(a) * radius,
                      2.4f + (float)i * 0.12f, color.withAlpha(alpha), true);
        }
    }

    // state: 0 pending, 1 active, 2 done.
    void drawStep(Rect row, int number, const wchar_t* label, int state) {
        Color tone = state == 2 ? palette::SUCCESS : (state == 1 ? palette::ACCENT : palette::DIM);
        float pulse = state == 1 ? 0.62f + 0.38f * (float)((GetTickCount64() % 900) / 900.0) : 1.0f;
        Rect badge{row.x, row.y + 2, 24, 24};
        ui.fill(badge, tone.withAlpha(state == 1 ? 0.16f * pulse + 0.08f : 0.10f), 6);
        ui.stroke(badge, tone.withAlpha(state == 1 ? pulse : 0.55f), 1, 6);
        ui.text(badge, state == 2 ? L"\u2713" : utf8ToWide(std::to_string(number)), tone,
                9.5f, true, Align::Center, false, false, Align::Center);
        ui.text({row.x + 34, row.y + 4, row.w - 34, 20}, label,
                state == 0 ? palette::DIM.withAlpha(0.7f) : palette::TEXT_COLOR,
                10.0f, state != 0, Align::Leading, true);
        if (state == 1) {
            float barW = (float)((GetTickCount64() % 1100) / 1100.0) * (float)(row.w - 34);
            ui.fill({row.x + 34, row.y + 26, (float)(row.w - 34), 2}, palette::BORDER.withAlpha(0.5f), 1);
            ui.fill({row.x + 34, row.y + 26, std::max(14.0f, barW), 2}, palette::ACCENT, 1);
        }
    }

    void drawBar(Rect bar, int pct, bool indeterminate) {
        ui.fill(bar, palette::DEEP, bar.h * 0.5f);
        ui.stroke(bar, palette::BORDER.withAlpha(0.7f), 1, bar.h * 0.5f);
        if (indeterminate) {
            float span = bar.w * 0.30f;
            float t = (float)((GetTickCount64() % 1300) / 1300.0);
            float x = bar.x - span + t * (bar.w + span);
            float x0 = std::max(bar.x, x);
            float x1 = std::min(bar.right(), x + span);
            if (x1 > x0 + 1.0f) ui.fill({x0, bar.y, x1 - x0, bar.h}, palette::ACCENT.withAlpha(0.85f), bar.h * 0.5f);
            return;
        }
        float fillW = std::max(3.0f, bar.w * std::clamp(pct / 100.0f, 0.0f, 1.0f));
        ui.fill({bar.x, bar.y, fillW, bar.h}, palette::ACCENT, bar.h * 0.5f);
        if (fillW > 18.0f) {
            float shine = (float)((GetTickCount64() % 1400) / 1400.0) * (fillW + 40.0f) - 40.0f;
            float sx = bar.x + std::clamp(shine, 0.0f, fillW - 24.0f);
            ui.fill({sx, bar.y + 1, 24, bar.h - 2}, palette::TEXT_COLOR.withAlpha(0.28f), bar.h * 0.5f);
        }
    }

    float drawChip(float x, float y, const std::wstring& text, Color tone) {
        float cw = std::max(56.0f, ui.textWidth(text, 8.0f, true, true) + 22.0f);
        Rect r{x, y, cw, 22};
        ui.fill(r, tone.withAlpha(0.12f), 11);
        ui.stroke(r, tone.withAlpha(0.45f), 1, 11);
        ui.text(r, ui.ellipsis(text, cw - 8, 8.0f, true, true), tone, 8.0f, true, Align::Center, true, false, Align::Center);
        return x + cw + 7.0f;
    }

    void drawButton(Rect rect, const std::wstring& label, const std::string& id,
                    bool primary, bool disabled = false) {
        bool hot = !disabled && rect.contains(mouseX, mouseY);
        Color fill = primary ? palette::ACCENT : palette::PANEL_ALT;
        if (disabled) fill = palette::PANEL_ALT.withAlpha(0.6f);
        else if (hot) fill = primary ? palette::ACCENT.withAlpha(0.88f) : palette::PANEL_ALT.withAlpha(0.98f);
        ui.fill(rect, fill, 10);
        if (!primary) ui.stroke(rect, hot ? palette::BORDER_STRONG : palette::BORDER, 1, 10);
        ui.text(rect, label, disabled ? palette::DIM : (primary ? palette::ON_ACCENT : palette::TEXT_COLOR),
                11, true, Align::Center, true, false, Align::Center);
        if (!disabled) hits.push_back({rect, id});
    }

    void draw() {
        if (!ui.begin()) return;
        hits.clear();
        drawBackdrop();
        const float w = (float)ui.width();
        const float h = (float)ui.height();

        // Header: logo, product line, version pill.
        ui.drawLogo({24, 18, 108, 36});
        ui.text({142, 25, 300, 16}, L"DESKTOP UPDATER  /  ATASOFT", palette::GOLD_SOFT,
                8.5f, true, Align::Leading, true);
        ui.text({142, 40, 300, 14}, L"SIGNED MANIFEST  \u00b7  DELTA UPDATES", palette::DIM,
                7.5f, true, Align::Leading, true);
        Rect versionPill{w - 146, 22, 122, 26};
        ui.fill(versionPill, palette::PANEL.withAlpha(0.9f), 13);
        ui.stroke(versionPill, palette::BORDER, 1, 13);
        ui.text(versionPill, L"v" + currentVersion, palette::DIM, 10, true, Align::Center, true, false, Align::Center);
        ui.line(24, 68, w - 24, 68, palette::BORDER.withAlpha(0.8f), 1);

        Phase page = (Phase)phase.load();
        const float left = 188;
        const float contentW = w - left - 24;
        const float top = 92;
        int pct = progress.load();
        std::wstring detailCopy;
        std::string errorCopy;
        Update updateCopy;
        long long last = 0;
        {
            std::lock_guard<std::mutex> lock(mutex);
            detailCopy = detail;
            errorCopy = error;
            updateCopy = update;
            last = lastCheck;
        }
        const uint64_t tick = GetTickCount64();

        // Left rail: a three-step pipeline. It gives the window structure in
        // every phase, so the updater never shows an empty panel.
        int step = 0;
        if (page == DOWNLOADING) step = 1;
        else if (page == APPLYING || page == DONE) step = 2;
        int checkState = 1;
        if (page == IDLE || page == AVAILABLE) checkState = 2;
        else if (page == FAILED) checkState = 0;
        int downloadState = step == 1 ? 1 : ((step > 1 || page == DONE) ? 2 : 0);
        int applyState = step == 2 ? (page == DONE ? 2 : 1) : 0;
        ui.text({28, top - 18, 132, 14}, L"UPDATE PIPELINE", palette::DIM, 8, true,
                Align::Leading, true);
        drawStep({28, top, 132, 34}, 1, L"CHECK MANIFEST", checkState);
        drawStep({28, top + 48, 132, 34}, 2, L"DOWNLOAD FILES", downloadState);
        drawStep({28, top + 96, 132, 34}, 3, L"VERIFY + APPLY", applyState);
        Rect livePill{28, h - 96, 132, 28};
        ui.fill(livePill, palette::PANEL.withAlpha(0.75f), 7);
        ui.stroke(livePill, palette::BORDER, 1, 7);
        float dotPulse = 0.45f + 0.55f * (float)((tick % 1000) / 1000.0);
        Color dotTone = page == FAILED ? palette::DANGER : (page == DONE ? palette::SUCCESS : palette::CYAN);
        ui.circle(livePill.x + 14, livePill.y + 14, 3.4f, dotTone.withAlpha(dotPulse), true);
        const wchar_t* liveText = page == FAILED ? L"ACTION NEEDED"
            : (page == DONE ? L"COMPLETE"
            : ((page == CHECKING || page == DOWNLOADING || page == APPLYING) ? L"WORKING" : L"READY"));
        ui.text({livePill.x + 26, livePill.y, 100, 28}, liveText, palette::DIM, 8.5f, true,
                Align::Leading, true, false, Align::Center);

        // Content card on the right.
        Rect card{164, 80, w - 164 - 24, h - 80 - 76};
        ui.fill(card, palette::PANEL.withAlpha(0.97f), 16);
        ui.stroke(card, palette::BORDER.withAlpha(0.9f), 1, 16);
        ui.fill({card.x, card.y + 18, 3, 36}, palette::GOLD.withAlpha(0.90f), 2);

        if (page == IDLE || page == CHECKING) {
            const bool working = page == CHECKING;
            drawSpinner(card.right() - 30, card.y + 28, 9.0f, palette::CYAN);
            ui.circle(card.right() - 30, card.y + 28, 2.4f, palette::CYAN.withAlpha(working ? 0.95f : 0.55f), true);
            ui.text({left, top, contentW, 34}, working ? L"Checking for updates" : L"You're up to date",
                    palette::TEXT_COLOR, 24, true, Align::Leading, false, false, Align::Leading, nullptr, 800);
            ui.text({left, top + 40, contentW, 22},
                    working ? L"Comparing this installation with the published manifest."
                            : L"ATC24 Radar is ready. The updater checks again automatically.",
                    palette::DIM, 11.0f);
            float chipX = left;
            chipX = drawChip(chipX, top + 72, L"INSTALLED v" + currentVersion, palette::ACCENT);
            chipX = drawChip(chipX, top + 72, L"CHANNEL STABLE", palette::CYAN);
            drawChip(chipX, top + 72, last > 0 ? L"LAST CHECK " + shortTimeLabel(last) : L"NOT CHECKED YET", palette::DIM);
            Rect bar{left, top + 110, contentW, 8};
            drawBar(bar, pct, true);
            ui.text({left, top + 128, contentW, 18},
                    working ? L"Manifest signature and file hashes are verified before anything is downloaded."
                            : L"Automatic checks run every 30 seconds in the background.",
                    palette::DIM, 9.5f);
            drawButton({left, h - 62, 150, 40}, working ? L"CHECKING..." : L"CHECK NOW", "check", true, working);
            drawButton({left + 166, h - 62, 166, 40}, L"OPEN ATC24 RADAR", "open", false);
        } else if (page == AVAILABLE) {
            ui.text({left, top - 4, contentW, 16}, L"UPDATE AVAILABLE", palette::CYAN, 9.0f, true,
                    Align::Leading, true);
            ui.text({left, top + 14, contentW, 34}, L"ATC24 Radar v" + utf8ToWide(updateCopy.version),
                    palette::TEXT_COLOR, 24, true, Align::Leading, false, false, Align::Leading, nullptr, 800);
            ui.text({left, top + 52, contentW, 18},
                    L"Only changed files are downloaded (" + formatBytes(updateCopy.changedBytes) + L").",
                    palette::DIM, 10.5f);
            float chipX = left;
            chipX = drawChip(chipX, top + 76, std::to_wstring(updateCopy.changed.size()) + L" FILES", palette::ACCENT);
            chipX = drawChip(chipX, top + 76, L"SIGNED", palette::SUCCESS);
            drawChip(chipX, top + 76, L"RESTART REQUIRED", palette::WARNING);
            float noteY = top + 108;
            int shown = 0;
            if (updateCopy.notes.empty()) {
                ui.circle(left + 5, noteY + 10, 2.2f, palette::ACCENT.withAlpha(0.85f), true);
                ui.text({left + 16, noteY, contentW - 16, 20}, L"Bug fixes and performance improvements.",
                        palette::TEXT_COLOR.withAlpha(0.86f), 10.5f);
            }
            for (const auto& note : updateCopy.notes) {
                if (shown >= 3) break;
                ui.circle(left + 5, noteY + 10, 2.2f, palette::ACCENT.withAlpha(0.85f), true);
                std::wstring lineCopy = ui.ellipsis(utf8ToWide(note), contentW - 16, 10.5f);
                ui.text({left + 16, noteY, contentW - 16, 20}, lineCopy, palette::TEXT_COLOR.withAlpha(0.86f), 10.5f);
                noteY += 21;
                ++shown;
            }
            drawButton({left, h - 112, 132, 34}, L"UPDATE NOW", "update", true);
            drawButton({left + 140, h - 112, 190, 34}, L"CLOSE APP AND UPDATE", "update-close", true);
            drawButton({left + 338, h - 112, 86, 34}, L"LATER", "later", false);
            ui.text({left, h - 64, contentW, 16},
                    L"The app restarts after the update. Discord Rich Presence reconnects automatically.",
                    palette::DIM, 9.0f);
        } else if (page == DOWNLOADING || page == APPLYING) {
            const bool applying = page == APPLYING;
            drawSpinner(card.right() - 30, card.y + 28, 9.0f, palette::ACCENT);
            ui.text({left, top, contentW, 34}, applying ? L"Installing update" : L"Downloading update",
                    palette::TEXT_COLOR, 24, true, Align::Leading, false, false, Align::Leading, nullptr, 800);
            ui.text({left, top + 38, contentW, 18},
                    applying ? L"STEP 2 OF 2  /  VERIFY AND REPLACE"
                             : L"STEP 1 OF 2  /  DOWNLOAD AND VERIFY",
                    palette::CYAN.withAlpha(0.8f), 9.0f, true, Align::Leading, true);
            Rect bar{left, top + 94, contentW - 74, 12};
            drawBar(bar, pct, false);
            ui.text({bar.right() + 8, top + 72, 66, 46}, std::to_wstring(pct) + L"%", palette::ACCENT,
                    24, true, Align::Trailing, true);
            std::wstring detailLine = detailCopy.empty()
                ? (applying ? L"Replacing application files and checking every signature..."
                            : L"Fetching changed files from the release manifest...")
                : detailCopy;
            ui.text({left, top + 122, contentW, 22}, ui.ellipsis(detailLine, contentW, 11.0f), palette::DIM, 11.0f);
            float chipX = left;
            chipX = drawChip(chipX, top + 154, L"SHA-256 VERIFIED", palette::SUCCESS);
            chipX = drawChip(chipX, top + 154, applying ? L"ATOMIC REPLACE" : L"SIGNED MANIFEST", palette::ACCENT);
            drawChip(chipX, top + 154, L"NO USER ACTION NEEDED", palette::DIM);
            ui.text({left, top + 186, contentW, 18},
                    L"Every file is checked against the signed manifest. The app restarts when the copy is done.",
                    palette::DIM, 9.0f);
            ui.text({left, h - 62, contentW, 18}, L"Keep this window open. Direct2D and WebView2 surfaces stay untouched while files are replaced.",
                    palette::DIM, 9.0f);
        } else if (page == DONE) {
            Rect mark{left, top - 4, 38, 38};
            ui.fill(mark, palette::SUCCESS.withAlpha(0.14f), 19);
            ui.stroke(mark, palette::SUCCESS.withAlpha(0.7f), 1.2f, 19);
            ui.text(mark, L"\u2713", palette::SUCCESS, 17, true, Align::Center, false, false, Align::Center);
            ui.text({left + 52, top - 2, contentW - 52, 34}, L"Update complete", palette::TEXT_COLOR, 24, true, Align::Leading, false, false, Align::Leading, nullptr, 800);
            std::wstring doneLine = detailCopy.empty() ? L"ATC24 Radar is now running the latest published build." : detailCopy;
            ui.text({left + 52, top + 38, contentW - 52, 52}, doneLine, palette::SUCCESS, 11.5f, false,
                    Align::Leading, false, true);
            float chipX = left;
            chipX = drawChip(chipX, top + 100, L"VERSION " + currentVersion, palette::ACCENT);
            chipX = drawChip(chipX, top + 100, L"SIGNATURES OK", palette::SUCCESS);
            drawChip(chipX, top + 100, pendingReboot.load() ? L"RESTART PENDING" : L"READY TO RUN", palette::WARNING);
            ui.text({left, top + 136, contentW, 40},
                    pendingReboot.load() ? L"Windows will finish the update when you restart the computer."
                                         : L"Discord Rich Presence reconnects automatically on the next launch.",
                    palette::DIM, 10.0f, false, Align::Leading, false, true);
            drawButton({left, h - 62, 120, 40}, L"CLOSE", "later", true);
            drawButton({left + 136, h - 62, 166, 40}, L"OPEN ATC24 RADAR", "open", false);
        } else {
            Rect mark{left, top - 4, 38, 38};
            ui.fill(mark, palette::DANGER.withAlpha(0.14f), 19);
            ui.stroke(mark, palette::DANGER.withAlpha(0.7f), 1.2f, 19);
            ui.text(mark, L"!", palette::DANGER, 17, true, Align::Center, false, false, Align::Center);
            ui.text({left + 52, top - 2, contentW - 52, 34}, L"Update check failed", palette::TEXT_COLOR, 24, true, Align::Leading, false, false, Align::Leading, nullptr, 800);
            std::wstring failLine = errorCopy.empty() ? L"The update service could not be reached." : utf8ToWide(errorCopy);
            ui.text({left + 52, top + 38, contentW - 52, 60}, failLine, palette::DANGER, 11.5f, false,
                    Align::Leading, false, true);
            float chipX = left;
            chipX = drawChip(chipX, top + 110, L"NO FILES CHANGED", palette::DIM);
            chipX = drawChip(chipX, top + 110, L"SAFE TO RETRY", palette::CYAN);
            drawChip(chipX, top + 110, L"OFFLINE OR SERVER ERROR", palette::WARNING);
            ui.text({left, top + 146, contentW, 40},
                    L"Your installation stays untouched. The next automatic check runs in 30 seconds.",
                    palette::DIM, 10.0f, false, Align::Leading, false, true);
            drawButton({left, h - 62, 150, 40}, L"TRY AGAIN", "check", true);
            drawButton({left + 166, h - 62, 120, 40}, L"CLOSE", "later", false);
        }

        ui.line(0, h - 1, w, h - 1, palette::BORDER, 1);
        ui.end();
    }

    void click(float x, float y) {
        for (auto it = hits.rbegin(); it != hits.rend(); ++it) {
            if (!it->rect.contains(x, y)) continue;
            const std::string& id = it->id;
            if (id == "check") {
                startCheck(true);
            } else if (id == "update" || id == "update-close") {
                startApply();
            } else if (id == "open") {
                std::wstring app = joinPath(appDir(), L"ATC24Radar.exe");
                if (fileExists(app)) {
                    STARTUPINFOW startup{};
                    startup.cb = sizeof(startup);
                    PROCESS_INFORMATION process{};
                    std::wstring command = L"\"" + app + L"\"";
                    if (CreateProcessW(nullptr, command.data(), nullptr, nullptr, FALSE, 0, nullptr,
                                       appDir().c_str(), &startup, &process)) {
                        CloseHandle(process.hThread);
                        CloseHandle(process.hProcess);
                    }
                }
            } else if (id == "later") {
                later();
            }
            return;
        }
    }

    void shutdown() {
        running = false;
        joinWorker();
        if (trayAdded) {
            showTray(hwnd, instance, false);
            trayAdded = false;
        }
        ui.shutdown();
    }
};

Updater* g_updater = nullptr;

LRESULT CALLBACK windowProc(HWND hwnd, UINT message, WPARAM wParam, LPARAM lParam) {
    Updater* state = g_updater;
    switch (message) {
    case WM_CREATE:
        if (state) SetWindowLongPtrW(hwnd, GWLP_USERDATA, (LONG_PTR)state);
        return 0;
    case WM_SIZE:
        if (state) state->ui.resize(LOWORD(lParam), HIWORD(lParam));
        return 0;
    case WM_PAINT: {
        PAINTSTRUCT paint{};
        BeginPaint(hwnd, &paint);
        if (state) state->draw();
        EndPaint(hwnd, &paint);
        return 0;
    }
    case WM_ERASEBKGND:
        return 1;
    case WM_MOUSEMOVE:
        if (state) {
            state->mouseX = (float)GET_X_LPARAM(lParam);
            state->mouseY = (float)GET_Y_LPARAM(lParam);
            TRACKMOUSEEVENT track{sizeof(track), TME_LEAVE, hwnd, 0};
            TrackMouseEvent(&track);
            InvalidateRect(hwnd, nullptr, FALSE);
        }
        return 0;
    case WM_MOUSELEAVE:
        if (state) {
            state->mouseX = -1;
            state->mouseY = -1;
            InvalidateRect(hwnd, nullptr, FALSE);
        }
        return 0;
    case WM_LBUTTONDOWN:
        if (state) state->click((float)GET_X_LPARAM(lParam), (float)GET_Y_LPARAM(lParam));
        return 0;
    case WM_TIMER:
        if (!state) return 0;
        if (wParam == TIMER_ANIMATE) {
            InvalidateRect(hwnd, nullptr, FALSE);
        } else if (wParam == TIMER_POLL) {
            if (!state->busy.load() && (long long)time(nullptr) >= state->snoozeUntil) {
                state->startCheck(false);
            }
        }
        return 0;
    case WM_UPDATER_STATE:
        if (state) {
            // Background checks stay invisible; only a manual open sets
            // startHidden to false, and only then may the window appear.
            if (state->phase == AVAILABLE && !state->startHidden.load()) state->showWindow();
            InvalidateRect(hwnd, nullptr, FALSE);
        }
        return 0;
    case WM_UPDATER_PROGRESS:
        InvalidateRect(hwnd, nullptr, FALSE);
        return 0;
    case WM_COPYDATA: {
        if (!state) return 0;
        auto* data = reinterpret_cast<const COPYDATASTRUCT*>(lParam);
        if (data && data->dwData == 1 && data->lpData && data->cbData > 0 && data->cbData < 64) {
            std::string version(static_cast<const char*>(data->lpData), data->cbData);
            while (!version.empty() &&
                   (version.back() == '\0' || version.back() == '\r' || version.back() == '\n')) {
                version.pop_back();
            }
            if (validReleaseVersion(version)) state->queueInstall(version);
        }
        return TRUE;
    }
    case WM_UPDATER_SHOW:
        if (state) state->showWindow();
        return 0;
    case WM_TRAY:
        if (state && lParam == WM_RBUTTONUP) trayMenu(hwnd);
        if (state && lParam == WM_LBUTTONDBLCLK) state->showWindow();
        return 0;
    case WM_COMMAND:
        if (!state) return 0;
        if (LOWORD(wParam) == 1) state->showWindow();
        else if (LOWORD(wParam) == 2) state->startCheck(true);
        else if (LOWORD(wParam) == 3) {
            std::wstring app = joinPath(appDir(), L"ATC24Radar.exe");
            if (fileExists(app)) {
                STARTUPINFOW si{};
                si.cb = sizeof(si);
                PROCESS_INFORMATION pi{};
                std::wstring command = L"\"" + app + L"\"";
                if (CreateProcessW(nullptr, command.data(), nullptr, nullptr, FALSE, 0, nullptr,
                                   appDir().c_str(), &si, &pi)) {
                    CloseHandle(pi.hThread);
                    CloseHandle(pi.hProcess);
                }
            }
        } else if (LOWORD(wParam) == 4) {
            DestroyWindow(hwnd);
        }
        return 0;
    case WM_CLOSE:
        if (state) {
            state->startHidden = true;
            state->hideWindow();
        }
        return 0;
    case WM_DESTROY:
        if (state) state->shutdown();
        PostQuitMessage(0);
        return 0;
    default:
        return DefWindowProcW(hwnd, message, wParam, lParam);
    }
}

// Windowless download pass used by the app's background-download setting and
// by its Download button. It writes only the files that differ into
// %LOCALAPPDATA%\ATC24 Radar\updates\<version> and finishes with ready.json;
// it never stops the app and never replaces a single installed file.
int downloadOnlyImpl() {
    std::string raw;
    if (!readFile(joinPath(appDir(), L"install.json"), raw)) return 1;
    J meta = J::parse(raw);
    const std::wstring origin = originFromManifest(meta);
    HttpResponse response = httpGet(
        updaterUrl(origin, currentVersionFromManifest(meta)), {}, 25000);
    if (!response.ok()) return 1;
    bool parsed = false;
    J root = J::parse(response.body, &parsed);
    if (!parsed || !root["ok"].flag()) return 1;
    std::string signatureError;
    if (!verifyManifestSignature(root, &signatureError)) {
        debugLog("updater: " + signatureError);
        return 1;
    }
    if (!root["update_available"].flag()) return 0;
    const std::string version = root["version"].str();
    if (!validReleaseVersion(version) || version == wideToUtf8(currentVersionFromManifest(meta))) return 0;
    std::wstring stagingRoot = joinPath(dataDir(), L"updates");
    std::wstring staging = joinPath(stagingRoot, utf8ToWide(version));
    std::wstring readyPath = joinPath(staging, L"ready.json");
    if (fileExists(readyPath)) {
        // Only reuse a complete, signed manifest. An older updater wrote a
        // changed-files subset with the whole-manifest signature, which can
        // never verify; re-download that instead of failing forever.
        std::string existing;
        bool valid = readFile(readyPath, existing);
        J ready = J::parse(existing);
        std::string readyError;
        if (valid && ready["version"].str() == version && verifyManifestSignature(ready, &readyError)) {
            return 0;
        }
        DeleteFileW(readyPath.c_str());
    }
    std::vector<RemoteFile> changed;
    for (const auto& file : root["files"].items) {
        RemoteFile entry;
        entry.path = file["path"].str();
        entry.url = file["url"].str();
        entry.sha256 = lower(file["sha256"].str());
        entry.size = (uint64_t)file["size"].num(0);
        if (!safeFilename(entry.path) || entry.url.empty() || entry.sha256.size() != 64) continue;
        if (!isTrustedUpdateUrl(utf8ToWide(entry.url), origin)) continue;
        if (entry.path == "install.json" || entry.path == "uninstall.cmd") continue;
        if (lower(sha256FileHex(joinPath(appDir(), utf8ToWide(entry.path)))) != entry.sha256) {
            changed.push_back(entry);
        }
    }
    if (changed.empty()) return 0;
    CreateDirectoryW(stagingRoot.c_str(), nullptr);
    CreateDirectoryW(staging.c_str(), nullptr);
    for (const auto& file : changed) {
        std::wstring destination = joinPath(staging, utf8ToWide(file.path));
        std::wstring errorText;
        if (!httpDownload(utf8ToWide(file.url), destination, {}, errorText, 180000, file.size)) return 1;
        if (fileSize(destination) != file.size || lower(sha256FileHex(destination)) != file.sha256) {
            DeleteFileW(destination.c_str());
            return 1;
        }
    }
    // The update response is the signed manifest itself. Keep every file in
    // it, including the assets this delta did not download, so the Ed25519
    // signature verifies before a single file is replaced.
    return writeFileAtomic(readyPath, response.body) ? 0 : 1;
}
int runDownloadOnly() {
    // Wait out a background download instead of writing the same staging
    // files twice. An abandoned mutex means the other process crashed.
    HANDLE guard = CreateMutexW(nullptr, FALSE, L"Local\\ATC24RadarUpdaterDownload");
    if (guard) {
        DWORD wait = WaitForSingleObject(guard, 180000);
        if (wait != WAIT_OBJECT_0 && wait != WAIT_ABANDONED) {
            CloseHandle(guard);
            return 1;
        }
    }
    int result = downloadOnlyImpl();
    if (guard) {
        ReleaseMutex(guard);
        CloseHandle(guard);
    }
    return result;
}

} // namespace

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);

    bool background = false;
    bool show = false;
    bool downloadOnly = false;
#ifdef ATC24_QA_BUILD
    std::string renderPreviewPath;
    std::string previewPhase;
#endif
    std::string installVersion;
    std::string verifyManifestPath;
    std::string verifyResultPath;
    int argc = 0;
    LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    if (argv) {
        for (int i = 1; i < argc; ++i) {
            std::wstring arg = argv[i];
            if (arg == L"--background") background = true;
            else if (arg == L"--show") show = true;
            else if (arg == L"--download") downloadOnly = true;
#ifdef ATC24_QA_BUILD
            else if (arg == L"--render-preview") {
                if (i + 1 < argc) renderPreviewPath = wideToUtf8(argv[++i]);
            }
            else if (arg == L"--phase") {
                if (i + 1 < argc) previewPhase = wideToUtf8(argv[++i]);
            }
#endif
            else if (arg == L"--verify-manifest") {
                if (i + 1 < argc) verifyManifestPath = wideToUtf8(argv[++i]);
            }
            else if (arg == L"--verify-result") {
                if (i + 1 < argc) verifyResultPath = wideToUtf8(argv[++i]);
            }
            else if (arg == L"--install") {
                if (i + 1 < argc) installVersion = wideToUtf8(argv[++i]);
            }
            else if (arg == L"--uninstall-elevated") {
                LocalFree(argv);
                uninstallElevated();
                return 0;
            } else if (arg == L"--uninstall") {
                LocalFree(argv);
                // Entries written before 8.2.0.2 point here. Hand the job to
                // the dedicated uninstaller when this install has it, and keep
                // the internal path only for a payload that predates it.
                std::wstring uninstaller = joinPath(appDir(), L"ATC24Uninstaller.exe");
                if (fileExists(uninstaller)) {
                    launchProcess(uninstaller, L"", true);
                } else {
                    launchProcess(exePath(), L"--uninstall-elevated", true);
                }
                return 0;
            }
        }
        LocalFree(argv);
    }

#ifdef ATC24_QA_BUILD
    // QA offscreen capture: ATC24_CAPTURE_DIR plus ATC24_CAPTURE_VIEW/NAME
    // writes the same real-draw() PNG as --render-preview without arguments.
    if (renderPreviewPath.empty()) {
        const char* capDir = std::getenv("ATC24_CAPTURE_DIR");
        if (capDir && *capDir) {
            const char* view = std::getenv("ATC24_CAPTURE_VIEW");
            const char* capName = std::getenv("ATC24_CAPTURE_NAME");
            renderPreviewPath = std::string(capDir) + "/" + (capName && *capName ? capName : "updater.png");
            if (view && *view) previewPhase = view;
        }
    }

    if (!renderPreviewPath.empty()) {
        // 10.0.0: render the redesigned window with the real draw() code into
        // an offscreen WIC bitmap and save it as a PNG, then exit.
        Updater preview;
        preview.currentVersion = APP_VERSION;
        preview.lastCheck = (long long)time(nullptr) - 45;
        const std::string want = previewPhase.empty() ? "idle" : previewPhase;
        if (want == "checking") {
            preview.phase = CHECKING;
        } else if (want == "available") {
            preview.phase = AVAILABLE;
            preview.update.version = "10.0.1";
            preview.update.changedBytes = 2458624;
            preview.update.changed = {RemoteFile{}, RemoteFile{}, RemoteFile{}};
            preview.update.notes = {
                "Faster replay scrubbing and a clearer ground camera toolbar.",
                "Ground pane retries after a network drop instead of falling back.",
                "Status, profile and replay pages follow the v10 design language."};
        } else if (want == "downloading") {
            preview.phase = DOWNLOADING;
            preview.progress = 62;
            preview.detail = L"ATC24Radar.exe  \u00b7  3.1 MB / 5.0 MB";
        } else if (want == "applying") {
            preview.phase = APPLYING;
            preview.progress = 88;
            preview.detail = L"Replacing 4 files after SHA-256 verification";
        } else if (want == "done") {
            preview.phase = DONE;
            preview.detail = L"Updated to v10.0.1. The app will restart when you close the updater.";
        } else if (want == "failed") {
            preview.phase = FAILED;
            preview.error = "The update service could not be reached (network timeout).";
        } else {
            preview.phase = IDLE;
        }
        bool ok = preview.ui.initOffscreen(660, 430);
        atc::palette::apply((int)atc::palette::Theme::Full);
        if (ok) preview.draw();
        if (ok) ok = preview.ui.savePng(atc::utf8ToWide(renderPreviewPath));
        preview.ui.shutdown();
        CoUninitialize();
        return ok ? 0 : 2;
    }

#endif
    if (!verifyManifestPath.empty()) {
        std::string raw;
        std::string result;
        bool ok = readFile(utf8ToWide(verifyManifestPath), raw);
        if (!ok) {
            result = "READ_FAILED";
        } else {
            J root = J::parse(raw);
            std::string error;
            ok = verifyManifestSignature(root, &error);
            result = ok ? "OK" : (error.empty() ? "INVALID" : error);
        }
        if (verifyResultPath.empty()) verifyResultPath = "manifest-verify.txt";
        writeFileAtomic(utf8ToWide(verifyResultPath), result + "\n");
        CoUninitialize();
        return ok ? 0 : 1;
    }

    if (downloadOnly) {
        int result = runDownloadOnly();
        CoUninitialize();
        return result;
    }
    if (!installVersion.empty() && !show) {
        Updater installer;
        installer.loadManifest();
        bool installed = installer.installStaged(installVersion);
        if (!installed) {
            MessageBoxW(nullptr,
                        L"The downloaded update could not be installed. Open ATC24 Radar and try again.",
                        L"ATC24 Radar", MB_ICONERROR | MB_OK);
        }
        CoUninitialize();
        return installed ? 0 : 1;
    }

    HANDLE mutex = CreateMutexW(nullptr, TRUE, L"Local\\ATC24RadarUpdater");
    bool existing = GetLastError() == ERROR_ALREADY_EXISTS;
    if (existing) {
        HWND other = FindWindowW(CLASS_NAME, nullptr);
        if (other && show) {
            PostMessageW(other, WM_UPDATER_SHOW, 0, 0);
            if (!installVersion.empty()) {
                COPYDATASTRUCT data{};
                data.dwData = 1;
                data.cbData = (DWORD)installVersion.size();
                data.lpData = (void*)installVersion.data();
                SendMessageW(other, WM_COPYDATA, 0, reinterpret_cast<LPARAM>(&data));
            }
        }
        if (mutex) CloseHandle(mutex);
        return 0;
    }

    Updater state;
    state.instance = instance;
    state.startHidden = background && !show;
    state.loadManifest();
    state.stagedInstall = installVersion;
    state.icon = LoadIconW(instance, MAKEINTRESOURCEW(1));

    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.style = CS_HREDRAW | CS_VREDRAW;
    wc.lpfnWndProc = windowProc;
    wc.hInstance = instance;
    wc.hIcon = state.icon;
    wc.hIconSm = state.icon;
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hbrBackground = CreateSolidBrush(RGB(6, 11, 20));
    wc.lpszClassName = CLASS_NAME;
    if (!RegisterClassExW(&wc)) return 1;

    RECT desired{0, 0, 660, 430};
    AdjustWindowRectEx(&desired, WS_OVERLAPPEDWINDOW, FALSE, 0);
    g_updater = &state;
    HWND hwnd = CreateWindowExW(0, CLASS_NAME, L"ATC24 Radar Updater", WS_OVERLAPPEDWINDOW,
                                CW_USEDEFAULT, CW_USEDEFAULT, desired.right - desired.left,
                                desired.bottom - desired.top, nullptr, nullptr, instance, nullptr);
    if (!hwnd) return 1;
    state.hwnd = hwnd;
    state.ui.init(hwnd);
    palette::apply((int)palette::Theme::Full);
    state.ui.resize(660, 430);
    BOOL dark = TRUE;
    DwmSetWindowAttribute(hwnd, 20, &dark, sizeof(dark));
    showTray(hwnd, instance, true);
    state.trayAdded = true;
    if (!state.startHidden) ShowWindow(hwnd, SW_SHOW);
    UpdateWindow(hwnd);
    if (!state.stagedInstall.empty()) state.startStagedInstall();

    // 30 s: the website's manifest can be rebuilt at any time and the app now
    // offers every build as a delta; a minute left the desktop behind.
    SetTimer(hwnd, TIMER_POLL, 30000, nullptr);
    SetTimer(hwnd, TIMER_ANIMATE, 80, nullptr);
    // First check runs on the next loop turn, after the window exists.
    PostMessageW(hwnd, WM_TIMER, TIMER_POLL, 0);

    MSG message{};
    while (GetMessageW(&message, nullptr, 0, 0) > 0) {
        TranslateMessage(&message);
        DispatchMessageW(&message);
    }
    g_updater = nullptr;
    if (mutex) CloseHandle(mutex);
    CoUninitialize();
    return 0;
}
