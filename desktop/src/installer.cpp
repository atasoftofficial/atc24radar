#include "ui.h"
#include "manifest_verify.h"

#include <dwmapi.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <windowsx.h>

#include <atomic>
#include <chrono>
#include <cmath>
#include <mutex>
#include <thread>
#include <unordered_map>

#pragma comment(lib, "dwmapi.lib")

namespace {

using namespace atc;

constexpr wchar_t CLASS_NAME[] = L"ATC24RadarSetupWindow";
constexpr wchar_t APP_CLASS[] = L"ATC24RadarMainWindow";
constexpr UINT WM_SETUP_STATE = WM_APP + 1;
constexpr UINT WM_SETUP_PROGRESS = WM_APP + 2;
constexpr int TIMER_ANIMATE = 1;

struct ReleaseFile {
    std::string path;
    std::string url;
    std::string sha256;
    uint64_t size = 0;
};

struct Theme {
    std::unordered_map<std::string, std::string> strings;
    std::vector<std::string> features;
    Color bg = Color::hex("#0a0803");
    Color panel = Color::hex("#171107");
    Color panelAlt = Color::hex("#20180a");
    Color panelDeep = Color::hex("#0c0903");
    Color border = Color::hex("#4a3a1c");
    Color text = Color::hex("#f6eddc");
    Color dim = Color::hex("#b9aa88");
    Color accent = Color::hex("#d4af37");
    Color accent2 = Color::hex("#f0d78c");
    Color success = Color::hex("#93d9a0");
    Color warning = Color::hex("#f2c66b");
    Color danger = Color::hex("#ff8877");

    std::string s(const std::string& key, const std::string& fallback) const {
        auto it = strings.find(key);
        return it == strings.end() ? fallback : it->second;
    }
};

struct Bootstrap {
    bool valid = false;
    bool localPayload = false;
    std::string version;
    std::string origin = "https://atc24radar.atasoft.xyz";
    std::string downloadUrl;
    std::string logoUrl;
    std::string discordClientId;
    std::string installDirName = "ATC24 Radar";
    std::vector<ReleaseFile> files;
    std::vector<std::string> notes;
    Theme theme;
};

struct Hit {
    Rect rect;
    std::string id;
};

enum Phase {
    FETCHING = 0,
    WELCOME = 1,
    INSTALLING = 2,
    SHORTCUT = 3,
    DONE = 4,
    ERROR_PHASE = 5,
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

std::wstring tempSetupDir() {
    wchar_t path[MAX_PATH]{};
    DWORD length = GetTempPathW(MAX_PATH, path);
    std::wstring base(path, length);
    wchar_t suffix[64]{};
    swprintf(suffix, 64, L"ATC24RadarSetup-%lu", GetCurrentProcessId());
    std::wstring dir = joinPath(base, suffix);
    CreateDirectoryW(dir.c_str(), nullptr);
    return dir;
}

void removeTree(const std::wstring& path) {
    WIN32_FIND_DATAW data{};
    HANDLE find = FindFirstFileW(joinPath(path, L"*").c_str(), &data);
    if (find != INVALID_HANDLE_VALUE) {
        do {
            if (wcscmp(data.cFileName, L".") == 0 || wcscmp(data.cFileName, L"..") == 0) continue;
            std::wstring child = joinPath(path, data.cFileName);
            if (data.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
                removeTree(child);
                RemoveDirectoryW(child.c_str());
            } else {
                SetFileAttributesW(child.c_str(), FILE_ATTRIBUTE_NORMAL);
                DeleteFileW(child.c_str());
            }
        } while (FindNextFileW(find, &data));
        FindClose(find);
    }
    RemoveDirectoryW(path.c_str());
}

bool copyReplace(const std::wstring& from, const std::wstring& to) {
    std::wstring next = to + L".new";
    DeleteFileW(next.c_str());
    if (!CopyFileW(from.c_str(), next.c_str(), FALSE)) {
        // Some installs deny CreateFile on a .new name; copy directly instead.
        return CopyFileW(from.c_str(), to.c_str(), FALSE) != 0;
    }
    if (!MoveFileExW(next.c_str(), to.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
        DeleteFileW(next.c_str());
        return false;
    }
    return true;
}

bool regDword(HKEY root, const std::wstring& key, const std::wstring& name, DWORD value) {
    HKEY handle = nullptr;
    if (RegCreateKeyExW(root, key.c_str(), 0, nullptr, 0, KEY_WRITE, nullptr, &handle, nullptr) != ERROR_SUCCESS) {
        return false;
    }
    LSTATUS status = RegSetValueExW(handle, name.c_str(), 0, REG_DWORD,
                                    reinterpret_cast<const BYTE*>(&value), sizeof(value));
    RegCloseKey(handle);
    return status == ERROR_SUCCESS;
}

bool registerMachineProtocol(const std::wstring& exe) {
    const std::wstring base = L"Software\\Classes\\atc24radar";
    bool ok = regSetString(HKEY_LOCAL_MACHINE, base, L"", L"URL:ATC24 Radar Protocol");
    ok = regSetString(HKEY_LOCAL_MACHINE, base, L"URL Protocol", L"") && ok;
    ok = regSetString(HKEY_LOCAL_MACHINE, base + L"\\DefaultIcon", L"", L"\"" + exe + L"\",0") && ok;
    ok = regSetString(HKEY_LOCAL_MACHINE, base + L"\\shell\\open\\command", L"",
                      L"\"" + exe + L"\" \"%1\"") && ok;
    return ok;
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

bool writeInstallManifest(const std::wstring& dir, const Bootstrap& boot, const std::wstring& origin) {
    std::string json = "{\n";
    json += "  \"version\": \"" + boot.version + "\",\n";
    json += "  \"origin\": " + jsonString(wideToUtf8(origin)) + ",\n";
    json += "  \"discord_client_id\": " + jsonString(boot.discordClientId) + ",\n";
    json += "  \"install_dir\": " + jsonString(wideToUtf8(dir)) + ",\n";
    json += "  \"installed_at\": \"" + isoUtcNow() + "\",\n";
    json += "  \"app\": \"ATC24Radar.exe\",\n";
    json += "  \"updater\": \"ATC24RadarUpdater.exe\",\n";
    json += "  \"uninstaller\": \"ATC24Uninstaller.exe\"\n";
    json += "}\n";
    return writeFileAtomic(joinPath(dir, L"install.json"), json);
}

std::wstring desktopShortcut() {
    std::wstring desktop = knownFolder(FOLDERID_Desktop);
    if (desktop.empty()) return {};
    return joinPath(desktop, L"ATC24 Radar.lnk");
}

std::wstring startMenuShortcut() {
    std::wstring programs = knownFolder(FOLDERID_CommonPrograms);
    if (programs.empty()) return {};
    return joinPath(programs, L"ATC24 Radar.lnk");
}

void launchDetached(const std::wstring& exe, const std::wstring& args, const std::wstring& cwd) {
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    PROCESS_INFORMATION process{};
    std::wstring command = L"\"" + exe + L"\"";
    if (!args.empty()) command += L" " + args;
    if (CreateProcessW(nullptr, command.data(), nullptr, nullptr, FALSE, 0, nullptr,
                       cwd.c_str(), &startup, &process)) {
        CloseHandle(process.hThread);
        CloseHandle(process.hProcess);
    }
}

std::wstring errorText(const Theme& theme, const std::string& key) {
    return utf8ToWide(theme.s(key, "Setup could not continue. Please try again."));
}

struct Installer {
    HWND hwnd = nullptr;
    Ui ui;
    std::atomic<bool> running{true};
    std::atomic<int> phase{FETCHING};
    std::atomic<int> progress{0};
    std::atomic<bool> shortcutAnswered{false};
    std::atomic<bool> launchAfter{true};
    bool tosAccepted = false;
    std::mutex mutex;
    Bootstrap boot;
    Theme fallbackTheme;
    std::wstring logoPath;
    std::wstring detail;
    std::string errorKey = "network_error";
    std::string errorDetail;
    std::wstring installDir;
    std::wstring bootstrapUrl = L"https://atc24radar.atasoft.xyz/api/v24/installer.php?action=bootstrap";
    std::thread fetcher;
    std::thread installer;
    std::vector<Hit> hits;
    float mouseX = -1, mouseY = -1;
    bool hoverSet = false;
    int activePage = FETCHING;

    void create(HWND window) {
        hwnd = window;
        if (!ui.init(window)) {
            MessageBoxW(window, L"Direct2D could not be initialized.", L"ATC24 Radar Setup", MB_ICONERROR);
            return;
        }
        palette::apply((int)palette::Theme::Transparent);
        SetTimer(window, TIMER_ANIMATE, 60, nullptr);
        startFetch();
    }

    const Theme& theme() const {
        return boot.valid ? boot.theme : fallbackTheme;
    }

    void shutdown() {
        running = false;
        if (fetcher.joinable()) fetcher.join();
        if (installer.joinable()) installer.join();
        ui.shutdown();
    }

    void post() {
        if (hwnd) PostMessageW(hwnd, WM_SETUP_STATE, 0, 0);
    }

    void fail(const std::string& key, const std::string& detailText = {}) {
        {
            std::lock_guard<std::mutex> lock(mutex);
            errorKey = key;
            errorDetail = detailText;
        }
        phase = ERROR_PHASE;
        post();
    }

    void joinFetch() {
        if (fetcher.joinable()) fetcher.join();
    }

    void joinInstall() {
        if (installer.joinable()) installer.join();
    }

    // A release zip carries manifest.json and every signed file beside the
    // installer. Use that payload when it is complete and signed, so a user
    // can recover a broken updater without the live feed. A damaged local
    // package is an error, not a reason to install whatever the server still
    // advertises.
    bool loadLocalBootstrap(Bootstrap& next, std::string& error) {
        const std::wstring manifestPath = joinPath(appDir(), L"manifest.json");
        if (!fileExists(manifestPath)) {
            error.clear();
            return false;
        }
        std::string raw;
        if (!readFile(manifestPath, raw)) {
            error = "The local manifest could not be read.";
            return false;
        }
        bool parsed = false;
        J root = J::parse(raw, &parsed);
        if (!parsed || !root.isObject()) {
            error = "The local manifest is not valid JSON.";
            return false;
        }
        std::string signatureError;
        if (!verifyManifestSignature(root, &signatureError)) {
            error = signatureError.empty() ? "The local manifest signature is invalid." : signatureError;
            return false;
        }
        next = Bootstrap{};
        next.version = root["version"].str();
        if (!validReleaseVersion(next.version)) {
            error = "The local manifest has an invalid version.";
            return false;
        }
        next.origin = "https://atc24radar.atasoft.xyz";
        next.installDirName = "ATC24 Radar";
        next.theme = fallbackTheme;
        for (const auto& note : root["notes"].items) {
            if (note.isString() && !note.text.empty()) next.notes.push_back(note.text);
        }
        for (const auto& file : root["files"].items) {
            ReleaseFile entry;
            entry.path = file["path"].str();
            entry.sha256 = lower(file["sha256"].str());
            entry.size = (uint64_t)file["size"].num();
            if (!safeFilename(entry.path) || entry.sha256.size() != 64 || entry.size == 0) {
                error = "The local manifest has an invalid file entry.";
                return false;
            }
            const std::wstring source = joinPath(appDir(), utf8ToWide(entry.path));
            if (!fileExists(source) || fileSize(source) != entry.size ||
                lower(sha256FileHex(source)) != entry.sha256) {
                error = "The local package is missing or damaged: " + entry.path;
                return false;
            }
            next.files.push_back(entry);
        }
        if (next.files.empty()) {
            error = "The local package has no installable files.";
            return false;
        }
        next.localPayload = true;
        next.valid = true;
        return true;
    }

    void startFetch() {
        joinFetch();
        joinInstall();
        phase = FETCHING;
        fetcher = std::thread([this] {
            if (fileExists(joinPath(appDir(), L"manifest.json"))) {
                Bootstrap local;
                std::string localError;
                if (!loadLocalBootstrap(local, localError)) {
                    fail("network_error", localError.empty()
                        ? "The local Windows package could not be verified." : localError);
                    return;
                }
                {
                    std::lock_guard<std::mutex> lock(mutex);
                    boot = std::move(local);
                    installDir = defaultInstallDir();
                }
                phase = WELCOME;
                post();
                return;
            }
            HttpResponse response = httpGet(bootstrapUrl, {}, 25000);
            if (!running) return;
            if (!response.ok()) {
                fail("network_error", wideToUtf8(response.error));
                return;
            }
            bool parsed = false;
            J root = J::parse(response.body, &parsed);
            if (!parsed || !root.isObject()) {
                fail("network_error", "The update service returned an invalid response.");
                return;
            }
            if (!root["ok"].flag()) {
                fail("network_error", "The Windows build is not published yet.");
                return;
            }
            std::string signatureError;
            if (!verifyManifestSignature(root, &signatureError)) {
                fail("network_error", signatureError.empty()
                    ? "The release manifest signature is invalid." : signatureError);
                return;
            }
            const J& meta = root["installer"];
            Bootstrap next;
            next.version = root["version"].str();
            if (!validReleaseVersion(next.version)) {
                fail("network_error", "The release manifest has an invalid version.");
                return;
            }
            next.origin = meta["website"].str("https://atc24radar.atasoft.xyz");
            next.downloadUrl = meta["download_url"].str();
            next.logoUrl = meta["logo_url"].str();
            next.discordClientId = meta["discord_client_id"].str();
            next.installDirName = meta["install_dir"].str("ATC24 Radar");
            if (next.version.empty() || next.installDirName.empty()) {
                fail("network_error", "The release manifest is incomplete.");
                return;
            }
            if (next.installDirName.find_first_of("\\/:*?\"<>|") != std::string::npos) {
                next.installDirName = "ATC24 Radar";
            }

            const J& colors = meta["theme"]["colors"];
            next.theme.bg = Color::hex(colors["bg"].str("#060814").c_str());
            next.theme.panel = Color::hex(colors["panel"].str("#11142a").c_str());
            next.theme.panelAlt = Color::hex(colors["panel_alt"].str("#171b36").c_str());
            next.theme.panelDeep = Color::hex(colors["panel_deep"].str("#08091a").c_str());
            next.theme.border = Color::hex(colors["border"].str("#2a2f55").c_str());
            next.theme.text = Color::hex(colors["text"].str("#f2f2fb").c_str());
            next.theme.dim = Color::hex(colors["dim"].str("#9aa0c0").c_str());
            next.theme.accent = Color::hex(colors["accent"].str("#8b7dff").c_str());
            next.theme.accent2 = Color::hex(colors["accent_2"].str("#4fd6ff").c_str());
            next.theme.success = Color::hex(colors["success"].str("#4fe6b3").c_str());
            next.theme.warning = Color::hex(colors["warning"].str("#ffb454").c_str());
            next.theme.danger = Color::hex(colors["danger"].str("#ff5f6d").c_str());

            const J& strings = meta["theme"]["strings"];
            for (const auto& field : strings.fields) {
                if (field.second.isString()) next.theme.strings[field.first] = field.second.text;
            }
            for (const auto& feature : meta["theme"]["features"].items) {
                if (feature.isString()) next.theme.features.push_back(feature.text);
            }
            for (const auto& file : root["files"].items) {
                ReleaseFile entry;
                entry.path = file["path"].str();
                entry.url = file["url"].str();
                entry.sha256 = lower(file["sha256"].str());
                entry.size = (uint64_t)file["size"].num();
                if (!safeFilename(entry.path) || entry.url.empty() || entry.sha256.size() != 64 || entry.size == 0) {
                    continue;
                }
                next.files.push_back(entry);
            }
            if (next.files.empty()) {
                fail("network_error", "The Windows build has no installable files yet.");
                return;
            }
            next.valid = true;
            {
                std::lock_guard<std::mutex> lock(mutex);
                boot = std::move(next);
                installDir = defaultInstallDir();
            }
            phase = WELCOME;
            post();
        });
    }

    void startInstall() {
        if (phase != WELCOME && phase != ERROR_PHASE) return;
        joinFetch();
        joinInstall();
        if (FindWindowW(APP_CLASS, nullptr)) {
            fail("already_running");
            return;
        }
        std::wstring target;
        {
            std::lock_guard<std::mutex> lock(mutex);
            target = installDir;
        }
        if (target.empty()) target = defaultInstallDir();
        if (fileExists(joinPath(target, L"ATC24Radar.exe"))) {
            std::wstring question = L"ATC24 Radar is already installed in:\n\n" + target +
                L"\n\nDo you want to reinstall and keep the existing settings, sign-in and data?";
            if (MessageBoxW(hwnd, question.c_str(), L"ATC24 Radar Setup",
                            MB_ICONQUESTION | MB_YESNO | MB_DEFBUTTON2) != IDYES) {
                return;
            }
            std::wstring confirm = L"Setup will replace the program files in:\n\n" + target +
                L"\n\nYour settings, saved session and account data are kept. The app must be closed.\n\n"
                L"Are you sure you want to reinstall?";
            if (MessageBoxW(hwnd, confirm.c_str(), L"ATC24 Radar Setup - Confirm reinstall",
                            MB_ICONWARNING | MB_YESNO | MB_DEFBUTTON2) != IDYES) {
                return;
            }
        }
        phase = INSTALLING;
        progress = 0;
        post();
        installer = std::thread([this] { installNow(); });
    }

    void installNow() {
        Bootstrap local;
        {
            std::lock_guard<std::mutex> lock(mutex);
            local = boot;
        }
        std::wstring staging = joinPath(tempSetupDir(), L"payload");
        CreateDirectoryW(staging.c_str(), nullptr);
        uint64_t total = 0;
        for (const auto& file : local.files) total += file.size;
        uint64_t done = 0;

        for (const auto& file : local.files) {
            if (!running) return;
            std::wstring destination = joinPath(staging, utf8ToWide(file.path));
            if (local.localPayload) {
                std::wstring source = joinPath(appDir(), utf8ToWide(file.path));
                if (fileSize(source) != file.size || lower(sha256FileHex(source)) != file.sha256) {
                    fail("network_error", "Local SHA-256 verification failed for " + file.path);
                    return;
                }
                if (!copyReplace(source, destination)) {
                    fail("writing", "Could not stage " + file.path);
                    return;
                }
                done += file.size;
                progress = total ? (int)((done * 100) / total) : 0;
                if (hwnd) PostMessageW(hwnd, WM_SETUP_PROGRESS, 0, 0);
                continue;
            }
            std::wstring error;
            uint64_t baseDone = done;
            bool ok = httpDownload(utf8ToWide(file.url), destination,
                [this, baseDone, total](uint64_t received, uint64_t) {
                    int pct = total ? (int)(((baseDone + received) * 100) / total) : 0;
                    if (pct > progress.load()) progress = std::min(pct, 99);
                    if (hwnd) PostMessageW(hwnd, WM_SETUP_PROGRESS, 0, 0);
                }, error, 120000);
            if (!ok) {
                fail("network_error", wideToUtf8(error));
                return;
            }
            if (fileSize(destination) != file.size || lower(sha256FileHex(destination)) != file.sha256) {
                fail("network_error", "SHA-256 verification failed for " + file.path);
                return;
            }
            done += file.size;
            progress = total ? (int)((done * 100) / total) : 0;
        }

        progress = 100;
        {
            std::lock_guard<std::mutex> lock(mutex);
            detail = utf8ToWide(theme().s("writing", "Writing files"));
        }
        post();

        std::wstring target;
        {
            std::lock_guard<std::mutex> lock(mutex);
            target = installDir;
        }
        if (target.empty()) target = defaultInstallDir();
        CreateDirectoryW(target.c_str(), nullptr);
        wchar_t selfPath[MAX_PATH]{};
        GetModuleFileNameW(nullptr, selfPath, MAX_PATH);
        for (const auto& file : local.files) {
            std::wstring source = joinPath(staging, utf8ToWide(file.path));
            std::wstring destination = joinPath(target, utf8ToWide(file.path));
            // A setup copy launched from the install folder cannot overwrite
            // its own running image; the updater refreshes it on the next poll.
            if (_wcsicmp(destination.c_str(), selfPath) == 0) continue;
            if (!copyReplace(source, destination)) {
                fail("writing", "Could not write " + file.path);
                return;
            }
        }

        if (!writeInstallManifest(target, local, utf8ToWide(local.origin))) {
            fail("writing", "Could not write install.json");
            return;
        }

        std::wstring app = joinPath(target, L"ATC24Radar.exe");
        std::wstring updater = joinPath(target, L"ATC24RadarUpdater.exe");
        std::wstring uninstaller = joinPath(target, L"ATC24Uninstaller.exe");
        if (!fileExists(app)) {
            fail("writing", "The application executable is missing.");
            return;
        }

        // Per-machine registration: the shortcut, Add/Remove Programs entry and
        // protocol all work for every Windows account, not just the installer.
        registerMachineProtocol(app);
        const std::wstring uninstallKey = L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\ATC24 Radar";
        regSetString(HKEY_LOCAL_MACHINE, uninstallKey, L"DisplayName", L"ATC24 Radar");
        regSetString(HKEY_LOCAL_MACHINE, uninstallKey, L"DisplayVersion", utf8ToWide(local.version));
        regSetString(HKEY_LOCAL_MACHINE, uninstallKey, L"Publisher", L"ATASOFT");
        regSetString(HKEY_LOCAL_MACHINE, uninstallKey, L"InstallLocation", target);
        regSetString(HKEY_LOCAL_MACHINE, uninstallKey, L"DisplayIcon", L"\"" + app + L"\",0");
        if (fileExists(uninstaller)) {
            regSetString(HKEY_LOCAL_MACHINE, uninstallKey, L"UninstallString",
                         L"\"" + uninstaller + L"\"");
            regSetString(HKEY_LOCAL_MACHINE, uninstallKey, L"QuietUninstallString",
                         L"\"" + uninstaller + L"\" --quiet");
        } else {
            // An older payload without the uninstaller keeps the legacy route.
            regSetString(HKEY_LOCAL_MACHINE, uninstallKey, L"UninstallString",
                         L"\"" + updater + L"\" --uninstall");
            regSetString(HKEY_LOCAL_MACHINE, uninstallKey, L"QuietUninstallString",
                         L"\"" + updater + L"\" --uninstall --quiet");
        }
        regDword(HKEY_LOCAL_MACHINE, uninstallKey, L"NoModify", 1);
        regDword(HKEY_LOCAL_MACHINE, uninstallKey, L"NoRepair", 1);
        DWORD estimatedKb = (DWORD)(total / 1024 + 1);
        regDword(HKEY_LOCAL_MACHINE, uninstallKey, L"EstimatedSize", estimatedKb);
        regSetString(HKEY_LOCAL_MACHINE,
                     L"Software\\Microsoft\\Windows\\CurrentVersion\\Run",
                     L"ATC24RadarUpdater", L"\"" + updater + L"\" --background");

        std::wstring startMenu = startMenuShortcut();
        if (!startMenu.empty()) {
            createShortcut(startMenu, app, L"", app, L"ATC24 Radar", target);
        }
        SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, nullptr, nullptr);
        if (fileExists(updater)) launchDetached(updater, L"--background", target);

        removeTree(staging);
        {
            std::lock_guard<std::mutex> lock(mutex);
            detail.clear();
        }
        phase = SHORTCUT;
        post();
    }

    void answerShortcut(bool create) {
        if (phase != SHORTCUT) return;
        if (create) {
            std::wstring target;
            {
                std::lock_guard<std::mutex> lock(mutex);
                target = installDir;
            }
            std::wstring app = joinPath(target, L"ATC24Radar.exe");
            std::wstring link = desktopShortcut();
            if (!link.empty()) createShortcut(link, app, L"", app, L"ATC24 Radar", target);
        }
        shortcutAnswered = true;
        phase = DONE;
        post();
    }

    void finish() {
        bool launch = launchAfter.load();
        std::wstring target;
        {
            std::lock_guard<std::mutex> lock(mutex);
            target = installDir;
        }
        if (launch && !target.empty()) {
            launchDetached(joinPath(target, L"ATC24Radar.exe"), L"", target);
        }
        DestroyWindow(hwnd);
    }

    void drawButton(Rect rect, const std::string& label, const std::string& id,
                    bool primary, bool disabled = false) {
        const Theme& t = theme();
        bool hot = !disabled && rect.contains(mouseX, mouseY);
        Color fill = primary ? t.accent : t.panelAlt;
        if (disabled) fill = t.panelAlt.withAlpha(0.55f);
        else if (hot) fill = primary ? t.accent.withAlpha(0.88f) : t.panelAlt.withAlpha(0.96f);
        ui.fill(rect, fill, 9);
        if (!primary) ui.stroke(rect, hot ? t.border.withAlpha(0.55f) : t.border, 1, 9);
        ui.text(rect, utf8ToWide(label), disabled ? t.dim.withAlpha(0.55f) : t.text,
                11.5f, true, Align::Center, true, false, Align::Center);
        if (!disabled) hits.push_back({rect, id});
    }

    void drawBackdrop() {
        const Theme& t = theme();
        ui.clear(t.bg);
        // Soft top glow and a faint grid keep the setup visually connected to
        // the scope without shipping a skin file.
        ui.gradient({0, 0, (float)ui.width(), 300}, t.accent.withAlpha(0.055f), t.bg.withAlpha(0.0f));
        for (int x = 0; x < (int)ui.width(); x += 64) {
            ui.line((float)x, 0, (float)x, (float)ui.height(), t.border.withAlpha(0.09f), 1);
        }
        for (int y = 0; y < (int)ui.height(); y += 64) {
            ui.line(0, (float)y, (float)ui.width(), (float)y, t.border.withAlpha(0.09f), 1);
        }
    }

    void drawBrand(float x, float y) {
        const Theme& t = theme();
        // The original radar + wordmark, embedded as RCDATA by build.ps1.
        ui.drawLogo({x, y, 214, 71});
        ui.text({x, y + 82, 300, 16}, L"ATASOFT  /  WINDOWS DESKTOP", t.dim.withAlpha(0.7f), 9.5f,
                true, Align::Leading, true);
    }

    void drawFetching() {
        const Theme& t = theme();
        float cx = (float)ui.width() * 0.5f;
        float cy = (float)ui.height() * 0.48f;
        float angle = (float)((GetTickCount64() / 3) % 360);
        for (int i = 0; i < 4; ++i) {
            float a = (angle + i * 90.0f) * 3.14159265f / 180.0f;
            ui.circle(cx + cosf(a) * 20, cy + sinf(a) * 20, 3.2f, t.accent2.withAlpha(0.35f + i * 0.15f), true);
        }
        ui.text({0, cy + 40, (float)ui.width(), 24}, utf8ToWide(t.s("preparing", "Preparing the installer...")),
                t.text, 15, true, Align::Center);
        ui.text({0, cy + 68, (float)ui.width(), 20},
                utf8ToWide(t.s("downloading", "Downloading application files")), t.dim, 11,
                false, Align::Center);
    }

    void drawWelcome() {
        const Theme& t = theme();
        drawBrand(44, 32);
        float left = 48;
        float top = 150;
        float contentWidth = (float)ui.width() - 392;
        ui.text({left, top, contentWidth, 20}, utf8ToWide(t.s("welcome_eyebrow", "ATASOFT DESKTOP")),
                t.accent2, 10, true, Align::Leading, true);
        ui.text({left, top + 22, contentWidth, 90},
                utf8ToWide(t.s("welcome_title", "ATC24 Radar for Windows")), t.text, 33, true,
                Align::Leading, false, true);
        ui.text({left, top + 112, contentWidth, 70},
                utf8ToWide(t.s("welcome_body", "")), t.dim, 12.5f, false, Align::Leading, false, true);

        float featureY = top + 196;
        for (const auto& feature : t.features) {
            if (featureY > (float)ui.height() - 160) break;
            ui.circle(left + 6, featureY + 8, 4, t.success, true);
            ui.text({left + 20, featureY, contentWidth - 20, 22}, utf8ToWide(feature), t.text.withAlpha(0.9f),
                    11, false, Align::Leading);
            featureY += 25;
        }

        Rect card{(float)ui.width() - 308, 46, 260, (float)ui.height() - 146};
        ui.fill(card, t.panel.withAlpha(0.92f), 14);
        ui.stroke(card, t.border, 1, 14);
        ui.text({card.x + 18, card.y + 20, card.w - 36, 16}, utf8ToWide(t.s("version_label", "VERSION")),
                t.dim, 9.5f, true, Align::Leading, true);
        ui.text({card.x + 18, card.y + 36, card.w - 36, 34}, utf8ToWide(boot.version), t.text, 22, true);
        ui.line(card.x + 18, card.y + 82, card.right() - 18, card.y + 82, t.border, 1);

        uint64_t total = 0;
        for (const auto& file : boot.files) total += file.size;
        ui.text({card.x + 18, card.y + 96, card.w - 36, 16}, utf8ToWide(t.s("size_label", "DOWNLOAD")),
                t.dim, 9.5f, true, Align::Leading, true);
        ui.text({card.x + 18, card.y + 112, card.w - 36, 20}, formatBytes(total), t.text, 12, true);
        ui.line(card.x + 18, card.y + 148, card.right() - 18, card.y + 148, t.border, 1);

        ui.text({card.x + 18, card.y + 162, card.w - 36, 16}, utf8ToWide(t.s("path_label", "INSTALL LOCATION")),
                t.dim, 9.5f, true, Align::Leading, true);
        ui.text({card.x + 18, card.y + 180, card.w - 36, 40}, installDir, t.text.withAlpha(0.86f), 10.5f,
                false, Align::Leading, false, true);
        Rect tosBox{card.x + 18, card.y + 232, 16, 16};
        ui.fill(tosBox, tosAccepted ? t.accent.withAlpha(0.20f) : t.panelDeep, 4);
        ui.stroke(tosBox, tosAccepted ? t.accent : t.border, tosAccepted ? 1.5f : 1, 4);
        if (tosAccepted) {
            ui.line(tosBox.x + 3, tosBox.y + 8, tosBox.x + 7, tosBox.y + 12, t.accent, 2);
            ui.line(tosBox.x + 7, tosBox.y + 12, tosBox.x + 13, tosBox.y + 4, t.accent, 2);
        }
        hits.push_back({Rect{card.x + 12, card.y + 226, card.w - 24, 28}, "tos"});
        ui.text({card.x + 42, card.y + 232, card.w - 58, 18},
                L"I accept the Terms of Service and Privacy Policy", t.text.withAlpha(0.92f),
                9.5f, false, Align::Leading, false, true);
        ui.text({card.x + 18, card.y + 258, 108, 16}, L"TERMS OF SERVICE", t.accent2, 8.5f, true,
                Align::Leading, true);
        hits.push_back({Rect{card.x + 16, card.y + 254, 112, 20}, "tos:terms"});
        ui.text({card.x + 138, card.y + 258, 104, 16}, L"PRIVACY POLICY", t.accent2, 8.5f, true,
                Align::Leading, true);
        hits.push_back({Rect{card.x + 136, card.y + 254, 108, 20}, "tos:privacy"});
        ui.text({card.x + 18, card.y + 280, card.w - 36, 52},
                utf8ToWide(t.s("legal", "")), t.dim.withAlpha(0.62f), 9.0f, false, Align::Leading, false, true);
        if (!boot.discordClientId.empty()) {
            ui.text({card.x + 18, card.bottom() - 40, card.w - 36, 20}, L"Discord Rich Presence ready",
                    t.success.withAlpha(0.85f), 9.5f, false, Align::Leading);
        }

        drawButton({left, (float)ui.height() - 76, 218, 42}, t.s("install", "INSTALL ATC24 RADAR"),
                   "install", true, !tosAccepted);
        drawButton({left + 234, (float)ui.height() - 76, 110, 42}, t.s("cancel", "CANCEL"),
                   "cancel", false);
        ui.text({left + 362, (float)ui.height() - 64, contentWidth - 340, 22},
                tosAccepted ? utf8ToWide(t.s("sign_in_hint", ""))
                            : L"Accept the Terms of Service and Privacy Policy to continue.",
                tosAccepted ? t.dim.withAlpha(0.65f) : t.warning.withAlpha(0.85f), 9.5f, false,
                Align::Leading, false, true);
    }

    void drawProgress() {
        const Theme& t = theme();
        drawBrand(44, 32);
        float left = 48;
        float top = 170;
        float width = (float)ui.width() - 96;
        ui.text({left, top, width, 38}, utf8ToWide(t.s("installing", "INSTALLING")), t.text, 29, true);
        int pct = progress.load();
        Rect bar{left, top + 76, width, 8};
        ui.fill(bar, t.panelDeep, 4);
        ui.fill({bar.x, bar.y, std::max(2.0f, bar.w * (float)pct / 100.0f), bar.h}, t.accent, 4);
        ui.text({left, top + 96, 90, 22}, std::to_wstring(pct) + L"%", t.accent2, 13, true, Align::Leading, true);
        std::wstring stage;
        {
            std::lock_guard<std::mutex> lock(mutex);
            stage = detail;
        }
        if (stage.empty()) stage = utf8ToWide(t.s("downloading", "Downloading application files"));
        ui.text({left, top + 122, width, 24}, stage, t.dim, 12, false, Align::Leading);
        ui.text({left, top + 156, width, 24},
                utf8ToWide(t.s("verifying", "Verifying SHA-256 for every file")),
                t.dim.withAlpha(0.48f), 10,
                false, Align::Leading);
    }

    void drawShortcut() {
        const Theme& t = theme();
        drawBrand(44, 32);
        float left = 48;
        float top = 170;
        float width = (float)ui.width() - 96;
        ui.circle(left + 18, top + 16, 16, t.success.withAlpha(0.15f), true);
        ui.text({left, top, 28, 34}, L"+", t.success, 24, true, Align::Center);
        ui.text({left + 46, top - 4, width - 46, 42},
                utf8ToWide(t.s("complete_title", "ATC24 Radar is installed")), t.text, 28, true,
                Align::Leading, false, true);
        ui.text({left + 46, top + 44, width - 46, 48},
                utf8ToWide(t.s("complete_body", "")), t.dim, 12.5f, false, Align::Leading, false, true);
        ui.text({left, top + 118, width, 28},
                utf8ToWide(t.s("shortcut_question", "Create a shortcut on your Desktop?")),
                t.text, 16, true);
        drawButton({left, top + 170, 220, 44}, t.s("yes", "YES, CREATE SHORTCUT"), "shortcut:yes", true);
        drawButton({left + 236, top + 170, 130, 44}, t.s("no", "NO THANKS"), "shortcut:no", false);
        ui.text({left, top + 238, width, 22},
                utf8ToWide(t.s("installed_at", "Installed in")) + L"  " + installDir,
                t.dim.withAlpha(0.7f), 10, false, Align::Leading);
    }

    void drawDone() {
        const Theme& t = theme();
        drawBrand(44, 32);
        float left = 48;
        float top = 180;
        float width = (float)ui.width() - 96;
        ui.circle(left + 18, top + 16, 16, t.success.withAlpha(0.15f), true);
        ui.text({left, top, 28, 34}, L"+", t.success, 24, true, Align::Center);
        ui.text({left + 46, top - 4, width - 46, 42},
                utf8ToWide(t.s("complete_title", "ATC24 Radar is installed")), t.text, 28, true,
                Align::Leading, false, true);
        ui.text({left + 46, top + 44, width - 46, 48},
                utf8ToWide(t.s("complete_body", "")), t.dim, 12.5f, false, Align::Leading, false, true);
        Rect check{left, top + 116, 20, 20};
        ui.fill(check, t.panelDeep, 5);
        ui.stroke(check, t.border, 1, 5);
        if (launchAfter.load()) {
            ui.fill(check.inset(4), t.accent, 3);
        }
        ui.text({left + 30, top + 112, width - 30, 26},
                utf8ToWide(t.s("launch", "Launch ATC24 Radar after closing setup")), t.text,
                11.5f, false, Align::Leading);
        hits.push_back({check.inset(10), "toggle:launch"});
        drawButton({left, (float)ui.height() - 80, 160, 44}, t.s("finish", "FINISH"), "finish", true);
    }

    void drawError() {
        const Theme& t = theme();
        drawBrand(44, 32);
        float left = 48;
        float top = 170;
        float width = (float)ui.width() - 96;
        ui.text({left, top, width, 42}, utf8ToWide(t.s("error_title", "Setup could not continue")),
                t.text, 27, true);
        std::string key;
        std::string detailText;
        {
            std::lock_guard<std::mutex> lock(mutex);
            key = errorKey;
            detailText = errorDetail;
        }
        std::string message = t.s(key, "Setup could not continue. Please try again.");
        if (key == "admin_error") message = t.s("admin_error", message);
        ui.text({left, top + 56, width, 64}, utf8ToWide(message), t.danger, 12.5f, false,
                Align::Leading, false, true);
        if (!detailText.empty()) {
            ui.text({left, top + 122, width, 48}, utf8ToWide(detailText), t.dim.withAlpha(0.7f),
                    10, false, Align::Leading, false, true);
        }
        drawButton({left, (float)ui.height() - 80, 150, 44}, t.s("retry", "TRY AGAIN"), "retry", true);
        drawButton({left + 166, (float)ui.height() - 80, 120, 44}, t.s("close", "CLOSE"), "cancel", false);
    }

    void draw() {
        if (!ui.begin()) return;
        hits.clear();
        drawBackdrop();
        int page = phase.load();
        if (page == FETCHING) {
            drawFetching();
        } else if (page == WELCOME) {
            drawWelcome();
        } else if (page == INSTALLING) {
            drawProgress();
        } else if (page == SHORTCUT) {
            drawShortcut();
        } else if (page == DONE) {
            drawDone();
        } else {
            drawError();
        }
        // Bottom rule is part of the design even on the fetch screen.
        ui.line(0, (float)ui.height() - 1, (float)ui.width(), (float)ui.height() - 1,
                theme().border, 1);
        ui.end();
    }

    void click(float x, float y) {
        for (auto it = hits.rbegin(); it != hits.rend(); ++it) {
            if (!it->rect.contains(x, y)) continue;
            const std::string& id = it->id;
            if (id == "tos") {
                tosAccepted = !tosAccepted;
                post();
            } else if (id == "tos:terms") {
                ShellExecuteW(nullptr, L"open", L"https://atc24radar.atasoft.xyz/terms", nullptr, nullptr, SW_SHOWNORMAL);
            } else if (id == "tos:privacy") {
                ShellExecuteW(nullptr, L"open", L"https://atc24radar.atasoft.xyz/privacy", nullptr, nullptr, SW_SHOWNORMAL);
            } else if (id == "install") {
                if (tosAccepted) startInstall();
            } else if (id == "retry") {
                if (boot.valid) startInstall();
                else startFetch();
            } else if (id == "shortcut:yes") {
                answerShortcut(true);
            } else if (id == "shortcut:no") {
                answerShortcut(false);
            } else if (id == "toggle:launch") {
                launchAfter = !launchAfter.load();
                post();
            } else if (id == "finish") {
                finish();
            } else if (id == "cancel") {
                if (phase == INSTALLING) {
                    MessageBoxW(hwnd, L"Installation is still running. Please wait for it to finish.",
                                L"ATC24 Radar Setup", MB_ICONINFORMATION);
                } else {
                    DestroyWindow(hwnd);
                }
            }
            return;
        }
    }
};

Installer* g_installer = nullptr;

LRESULT CALLBACK windowProc(HWND hwnd, UINT message, WPARAM wParam, LPARAM lParam) {
    Installer* state = g_installer;
    switch (message) {
    case WM_CREATE:
        if (state) {
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, (LONG_PTR)state);
        }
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
        if (wParam == TIMER_ANIMATE && state) InvalidateRect(hwnd, nullptr, FALSE);
        return 0;
    case WM_SETUP_STATE:
        if (state) {
            InvalidateRect(hwnd, nullptr, FALSE);
        }
        return 0;
    case WM_SETUP_PROGRESS:
        InvalidateRect(hwnd, nullptr, FALSE);
        return 0;
    case WM_CLOSE:
        if (state && state->phase == INSTALLING) {
            if (MessageBoxW(hwnd, L"Installation is still running. Close setup anyway?",
                            L"ATC24 Radar Setup", MB_ICONWARNING | MB_YESNO) != IDYES) {
                return 0;
            }
        }
        DestroyWindow(hwnd);
        return 0;
    case WM_DESTROY:
        if (state) state->shutdown();
        PostQuitMessage(0);
        return 0;
    default:
        return DefWindowProcW(hwnd, message, wParam, lParam);
    }
}

bool parseBootstrapOverride(const std::wstring& argument, std::wstring& url) {
    const std::wstring prefix = L"--bootstrap=";
    if (argument.rfind(prefix, 0) != 0) return false;
    url = argument.substr(prefix.size());
    if (url.empty()) return false;
    // Only the production site or a real loopback development server may
    // supply the bootstrap manifest. "https://evil.example" and the old
    // "127.0.0.1.evil.example" prefix trick are both refused; the signed
    // manifest remains the second line of defence.
    const std::wstring canonical = DEFAULT_ORIGIN;
    if (url.rfind(canonical, 0) == 0) {
        return url.size() == canonical.size() || url[canonical.size()] == L'/' ||
               url[canonical.size()] == L'?';
    }
    const auto loopback = [&url](const std::wstring& host) {
        if (url.rfind(host, 0) != 0) return false;
        const wchar_t next = url.size() == host.size() ? L'\0' : url[host.size()];
        return next == L'\0' || next == L':' || next == L'/' || next == L'?';
    };
    return loopback(L"http://127.0.0.1") || loopback(L"http://localhost");
}
} // namespace

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    SetProcessShutdownParameters(0x3FF, SHUTDOWN_NORETRY);

    Installer state;
    std::wstring bootstrap;
    std::string verifyLocalPath;
    int argc = 0;
    LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    if (argv) {
        for (int i = 1; i < argc; ++i) {
            if (parseBootstrapOverride(argv[i], bootstrap)) state.bootstrapUrl = bootstrap;
            else if (wcscmp(argv[i], L"--verify-local") == 0 && i + 1 < argc) {
                verifyLocalPath = wideToUtf8(argv[++i]);
            }
        }
        LocalFree(argv);
    }
    if (!verifyLocalPath.empty()) {
        Bootstrap local;
        std::string error;
        bool ok = state.loadLocalBootstrap(local, error);
        std::string result = ok ? "OK" : (error.empty() ? "NO_LOCAL_PAYLOAD" : error);
        writeFileAtomic(utf8ToWide(verifyLocalPath), result + "\n");
        CoUninitialize();
        return ok ? 0 : 1;
    }

    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.style = CS_HREDRAW | CS_VREDRAW;
    wc.lpfnWndProc = windowProc;
    wc.hInstance = instance;
    wc.hIcon = LoadIconW(instance, MAKEINTRESOURCEW(1));
    wc.hIconSm = wc.hIcon;
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hbrBackground = CreateSolidBrush(RGB(6, 8, 20));
    wc.lpszClassName = CLASS_NAME;
    if (!RegisterClassExW(&wc)) return 1;

    RECT desired{0, 0, 900, 590};
    AdjustWindowRectEx(&desired, WS_OVERLAPPEDWINDOW, FALSE, 0);
    g_installer = &state;
    HWND hwnd = CreateWindowExW(0, CLASS_NAME, L"ATC24 Radar Setup", WS_OVERLAPPEDWINDOW,
                                CW_USEDEFAULT, CW_USEDEFAULT, desired.right - desired.left,
                                desired.bottom - desired.top, nullptr, nullptr, instance, nullptr);
    if (!hwnd) return 1;
    state.create(hwnd);
    BOOL dark = TRUE;
    DwmSetWindowAttribute(hwnd, 20, &dark, sizeof(dark));
    ShowWindow(hwnd, SW_SHOW);
    UpdateWindow(hwnd);

    MSG message{};
    while (GetMessageW(&message, nullptr, 0, 0) > 0) {
        TranslateMessage(&message);
        DispatchMessageW(&message);
    }
    g_installer = nullptr;
    state.running = false;
    if (state.fetcher.joinable()) state.fetcher.join();
    if (state.installer.joinable()) state.installer.join();
    CoUninitialize();
    return 0;
}
