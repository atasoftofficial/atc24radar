#include "ui.h"
#include "process_lock.h"

#include <dwmapi.h>
#include <shellapi.h>
#include <shlobj.h>
#include <windowsx.h>

#include <atomic>
#include <cmath>
#include <mutex>
#include <thread>
#include <vector>

#pragma comment(lib, "dwmapi.lib")

namespace {

using namespace atc;

constexpr wchar_t CLASS_NAME[] = L"ATC24RadarUninstallerWindow";
constexpr wchar_t APP_CLASS[] = L"ATC24RadarMainWindow";
constexpr wchar_t UPDATER_CLASS[] = L"ATC24RadarUpdaterWindow";
constexpr UINT WM_UNINSTALLER_STATE = WM_APP + 1;
constexpr wchar_t UNINSTALL_KEY[] =
    L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\ATC24 Radar";

enum Page {
    CONFIRM = 0,
    WORKING = 1,
    DONE = 2,
    FAILED = 3,
};

struct Hit {
    Rect rect;
    std::string id;
};

std::wstring baseName(const std::wstring& path) {
    size_t slash = path.find_last_of(L"\\/");
    return slash == std::wstring::npos ? path : path.substr(slash + 1);
}

std::wstring normalizedPath(const std::wstring& path) {
    wchar_t full[32768]{};
    DWORD length = GetFullPathNameW(path.c_str(), (DWORD)std::size(full), full, nullptr);
    if (length == 0 || length >= std::size(full)) return path;
    std::wstring out(full, length);
    while (out.size() > 3 && (out.back() == L'\\' || out.back() == L'/')) out.pop_back();
    return out;
}

// The uninstaller is destructive by definition, so the folder it deletes has
// to prove that it is this product: either the app image is present, or the
// registry points at a folder literally named ATC24 Radar. A bare path from a
// damaged registry can never turn into "delete C:\".
bool looksLikeInstall(const std::wstring& path) {
    if (path.empty() || PathIsRootW(path.c_str())) return false;
    if (fileExists(joinPath(path, L"ATC24Radar.exe"))) return true;
    return _wcsicmp(baseName(path).c_str(), L"ATC24 Radar") == 0;
}

std::wstring uninstallTarget() {
    std::wstring value = regGetString(HKEY_LOCAL_MACHINE, UNINSTALL_KEY, L"InstallLocation");
    if (!value.empty() && value.front() == L'"' && value.back() == L'"') {
        value = value.substr(1, value.size() - 2);
    }
    if (!value.empty() && value.find(L'%') != std::wstring::npos) {
        wchar_t expanded[32768]{};
        DWORD length = ExpandEnvironmentStringsW(value.c_str(), expanded, (DWORD)std::size(expanded));
        if (length > 0 && length < std::size(expanded)) value.assign(expanded, length - 1);
    }
    value = normalizedPath(value);
    if (looksLikeInstall(value)) return value;

    // Portable copy or a registry that predates InstallLocation: fall back to
    // the folder this executable was started from.
    std::wstring local = normalizedPath(appDir());
    if (looksLikeInstall(local)) return local;
    return {};
}

void deleteShortcut(const std::wstring& folder) {
    if (folder.empty()) return;
    DeleteFileW(joinPath(folder, L"ATC24 Radar.lnk").c_str());
}

void removeRegistration() {
    regDeleteTree(HKEY_LOCAL_MACHINE, UNINSTALL_KEY);
    regDeleteTree(HKEY_CURRENT_USER, UNINSTALL_KEY);
    regDeleteTree(HKEY_LOCAL_MACHINE, L"Software\\Classes\\atc24radar");
    regDeleteTree(HKEY_CURRENT_USER, L"Software\\Classes\\atc24radar");

    const std::wstring runKey = L"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
    HKEY run = nullptr;
    if (RegOpenKeyExW(HKEY_LOCAL_MACHINE, runKey.c_str(), 0, KEY_SET_VALUE, &run) == ERROR_SUCCESS) {
        RegDeleteValueW(run, L"ATC24RadarUpdater");
        RegCloseKey(run);
    }
    if (RegOpenKeyExW(HKEY_CURRENT_USER, runKey.c_str(), 0, KEY_SET_VALUE, &run) == ERROR_SUCCESS) {
        RegDeleteValueW(run, L"ATC24RadarUpdater");
        RegCloseKey(run);
    }

    deleteShortcut(knownFolder(FOLDERID_Desktop));
    deleteShortcut(knownFolder(FOLDERID_CommonPrograms));
    deleteShortcut(knownFolder(FOLDERID_Programs));
    deleteShortcut(knownFolder(FOLDERID_PublicDesktop));
    SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, nullptr, nullptr);
}

struct RemovalReport {
    int blocking = 0;
    bool reboot = false;
    std::vector<std::wstring> closed;
    std::vector<std::wstring> forced;
    std::vector<std::wstring> scheduled;
    std::vector<std::wstring> lockers;
};

std::wstring g_uninstallLog;

void uninstallLog(const std::string& line) {
    atc_lock::appendLogLine(g_uninstallLog, line);
}

std::wstring defaultUninstallLog() {
    std::wstring base = dataDir();
    CreateDirectoryW(base.c_str(), nullptr);
    std::wstring logs = joinPath(base, L"logs");
    CreateDirectoryW(logs.c_str(), nullptr);
    return joinPath(logs, L"uninstall.log");
}

void stopTargetProcesses(const std::wstring& target, RemovalReport& report) {
    for (int pass = 0; pass < 2; ++pass) {
        auto running = atc_lock::processesInDir(target, L"ATC24Uninstaller.exe");
        if (running.empty()) break;
        if (pass == 0) {
            uninstallLog("running from target: " + wideToUtf8(atc_lock::joinLabels(running)));
            atc_lock::requestClose(running);
            auto left = atc_lock::waitForExit(running, 7000);
            for (const auto& entry : running) {
                bool alive = false;
                for (const auto& other : left) if (other.pid == entry.pid) alive = true;
                if (!alive) report.closed.push_back(atc_lock::label(entry));
            }
            running = left;
        }
        if (running.empty()) break;
        auto ended = atc_lock::terminateProcesses(running);
        auto left = atc_lock::waitForExit(running, 5000);
        for (const auto& entry : ended) report.forced.push_back(atc_lock::label(entry));
        if (left.empty()) break;
        std::wstring remaining = atc_lock::joinLabels(left);
        uninstallLog("still running: " + wideToUtf8(remaining));
        report.lockers.push_back(L"Process still running: " + remaining);
    }
}

void removePath(const std::wstring& path, const std::wstring& runningExe, RemovalReport& report) {
    if (_wcsicmp(path.c_str(), runningExe.c_str()) == 0) return;
    if (_wcsicmp(baseName(path).c_str(), L"ATC24Uninstaller.exe") == 0) return;
    DWORD attrs = GetFileAttributesW(path.c_str());
    if (attrs == INVALID_FILE_ATTRIBUTES) return;
    if (attrs & FILE_ATTRIBUTE_DIRECTORY) {
        WIN32_FIND_DATAW data{};
        HANDLE find = FindFirstFileW(joinPath(path, L"*").c_str(), &data);
        if (find != INVALID_HANDLE_VALUE) {
            do {
                if (wcscmp(data.cFileName, L".") == 0 || wcscmp(data.cFileName, L"..") == 0) continue;
                removePath(joinPath(path, data.cFileName), runningExe, report);
            } while (FindNextFileW(find, &data));
            FindClose(find);
        }
        SetFileAttributesW(path.c_str(), FILE_ATTRIBUTE_NORMAL);
        for (int i = 0; i < 4; ++i) {
            if (RemoveDirectoryW(path.c_str())) return;
            Sleep(120);
        }
        if (looksLikeInstall(path)) return;
        if (atc_lock::scheduleDeleteOnReboot(path)) {
            report.reboot = true;
            report.scheduled.push_back(path);
            return;
        }
        bool onlySelf = true;
        WIN32_FIND_DATAW remaining{};
        HANDLE scan = FindFirstFileW(joinPath(path, L"*").c_str(), &remaining);
        if (scan != INVALID_HANDLE_VALUE) {
            do {
                if (wcscmp(remaining.cFileName, L".") == 0 || wcscmp(remaining.cFileName, L"..") == 0) continue;
                if (_wcsicmp(remaining.cFileName, L"ATC24Uninstaller.exe") == 0) continue;
                if (_wcsicmp(remaining.cFileName, baseName(runningExe).c_str()) == 0) continue;
                onlySelf = false;
            } while (FindNextFileW(scan, &remaining));
            FindClose(scan);
        }
        if (onlySelf) return;
        report.blocking++;
        report.lockers.push_back(path + L"  <-  could not be removed");
        return;
    }
    SetFileAttributesW(path.c_str(), FILE_ATTRIBUTE_NORMAL);
    for (int i = 0; i < 4; ++i) {
        if (DeleteFileW(path.c_str())) return;
        Sleep(120);
    }
    std::wstring aside = path + L".old";
    DeleteFileW(aside.c_str());
    if (MoveFileExW(path.c_str(), aside.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
        if (DeleteFileW(aside.c_str())) return;
        if (atc_lock::scheduleDeleteOnReboot(aside)) {
            report.reboot = true;
            report.scheduled.push_back(baseName(path));
            return;
        }
        report.blocking++;
        report.lockers.push_back(aside + L"  <-  could not be deleted");
        return;
    }
    auto lockers = atc_lock::fileLockers(path);
    report.blocking++;
    if (lockers.empty()) {
        report.lockers.push_back(path + L"  <-  in use or write-protected");
    } else {
        for (const auto& locker : lockers) {
            report.lockers.push_back(path + L"  <-  " + atc_lock::label(locker));
        }
    }
}

std::wstring buildFailureDetail(const RemovalReport& report) {
    std::wstring text;
    size_t shown = 0;
    for (const auto& line : report.lockers) {
        if (shown >= 4) break;
        if (!text.empty()) text += L"\n";
        text += line;
        ++shown;
    }
    if (report.lockers.size() > shown) {
        text += L"\n+ " + std::to_wstring(report.lockers.size() - shown) + L" more";
    }
    if (!text.empty()) text += L"\n\n";
    text += L"Close the program listed above, then click TRY AGAIN. If it does not close, restart Windows and run the uninstaller again; the remaining files are deleted automatically.";
    return text;
}

bool runHidden(const std::wstring& command, const std::wstring* cwd = nullptr) {
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    startup.dwFlags = STARTF_USESHOWWINDOW;
    startup.wShowWindow = SW_HIDE;
    PROCESS_INFORMATION process{};
    std::wstring mutableCommand = command;
    if (!CreateProcessW(nullptr, mutableCommand.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW,
                        nullptr, cwd ? cwd->c_str() : nullptr, &startup, &process)) {
        return false;
    }
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);
    return true;
}

// The uninstaller cannot delete its own image, and Windows keeps an EXE locked
// while it runs. A detached helper waits for this process to exit and then
// removes whatever is left, including the install folder itself.
bool scheduleCleanup(const std::wstring& target) {
    wchar_t tempPath[MAX_PATH]{};
    DWORD tempLength = GetTempPathW(MAX_PATH, tempPath);
    if (tempLength == 0) return false;
    std::wstring tempDir(tempPath, tempLength);
    std::wstring scriptPath;

    SetEnvironmentVariableW(L"ATC24RADAR_UNINSTALL_DIR", target.c_str());
    SetEnvironmentVariableW(L"ATC24RADAR_UNINSTALL_PID",
                            std::to_wstring((unsigned long)GetCurrentProcessId()).c_str());

    std::string script;
    script += "Set-Location -LiteralPath $env:TEMP -ErrorAction SilentlyContinue\r\n";
    script += "Wait-Process -Id $env:ATC24RADAR_UNINSTALL_PID -ErrorAction SilentlyContinue\r\n";
    script += "Start-Sleep -Milliseconds 300\r\n";
    script += "for ($i = 0; $i -lt 24; $i++) {\r\n";
    script += "  Remove-Item -LiteralPath $env:ATC24RADAR_UNINSTALL_DIR -Recurse -Force -ErrorAction SilentlyContinue\r\n";
    script += "  if (-not (Test-Path -LiteralPath $env:ATC24RADAR_UNINSTALL_DIR)) { break }\r\n";
    script += "  Start-Sleep -Milliseconds 250\r\n";
    script += "}\r\n";
    script += "Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue\r\n";
    // UTF-8 BOM so Windows PowerShell 5.1 reads the file as UTF-8. Turn 29:
    // random name + CREATE_NEW via writePrivateTempScript (never pre-created).
    if (!writePrivateTempScript(tempDir, L"atc24-uninstall-", L".ps1", "\xEF\xBB\xBF" + script, scriptPath)) return false;

    wchar_t windowsDir[MAX_PATH]{};
    UINT windowsLength = GetWindowsDirectoryW(windowsDir, MAX_PATH);
    if (windowsLength > 0 && windowsLength < MAX_PATH) {
        std::wstring powershell = joinPath(
            joinPath(joinPath(joinPath(std::wstring(windowsDir, windowsLength), L"System32"),
                              L"WindowsPowerShell"),
                     L"v1.0"),
            L"powershell.exe");
        if (fileExists(powershell)) {
            std::wstring command = L"\"" + powershell +
                L"\" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File \"" +
                scriptPath + L"\"";
            if (runHidden(command, &tempDir)) return true;
        }
    }

    // PowerShell is present on every supported Windows build; this plain cmd
    // fallback exists only for a host where it was removed or blocked.
    std::wstring cmdPath;
    std::string fallback;
    fallback += "@echo off\r\n";
    fallback += "timeout /t 8 /nobreak >nul\r\n";
    fallback += "rmdir /s /q \"" + wideToUtf8(target) + "\" 2>nul\r\n";
    fallback += "del \"%~f0\" >nul 2>nul\r\n";
    if (!writePrivateTempScript(tempDir, L"atc24-uninstall-", L".cmd", fallback, cmdPath)) return false;
    wchar_t comspec[MAX_PATH]{};
    DWORD comspecLength = GetEnvironmentVariableW(L"ComSpec", comspec, MAX_PATH);
    std::wstring shell = comspecLength > 0 && comspecLength < MAX_PATH
        ? std::wstring(comspec, comspecLength)
        : L"C:\\Windows\\System32\\cmd.exe";
    return runHidden(L"\"" + shell + L"\" /d /c \"" + cmdPath + L"\"", &tempDir);
}

int removeInstallation(const std::wstring& target,
                       const std::function<void(int, const std::wstring&)>& status,
                       RemovalReport& report) {
    uninstallLog("uninstall start target=" + wideToUtf8(target));
    status(6, L"Closing ATC24 Radar, the background updater and other running copies");
    stopTargetProcesses(target, report);
    for (const auto& entry : report.closed) uninstallLog("closed gracefully: " + wideToUtf8(entry));
    for (const auto& entry : report.forced) uninstallLog("terminated: " + wideToUtf8(entry));

    status(30, L"Removing shortcuts and Windows registration");
#ifndef ATC24_QA_BUILD
    removeRegistration();
#else
    uninstallLog("qa build: shortcuts and Windows registration untouched");
#endif

    status(54, L"Removing program files");
    removePath(target, exePath(), report);
    for (const auto& entry : report.scheduled) uninstallLog("scheduled for deletion after restart: " + wideToUtf8(entry));
    for (const auto& entry : report.lockers) uninstallLog("leftover: " + wideToUtf8(entry));
    scheduleCleanup(target);

    status(94, L"Finishing");
    uninstallLog("result=" + std::string(report.blocking > 0 ? "blocked" : "ok") +
                 " blocking=" + std::to_string(report.blocking) +
                 " scheduled=" + std::to_string(report.scheduled.size()));
    return report.blocking > 0 ? 2 : 0;
}

enum class ButtonKind {
    Primary,
    Secondary,
    Danger,
};

struct Uninstaller {
    HWND hwnd = nullptr;
    Ui ui;
    std::atomic<bool> running{true};
    std::atomic<int> page{CONFIRM};
    std::atomic<int> progress{0};
    std::mutex mutex;
    std::wstring detail;
    std::wstring error;
    std::wstring errorDetail;
    bool rebootPending = false;
    std::wstring target;
    std::thread worker;
    std::vector<Hit> hits;
    float mouseX = -1, mouseY = -1;

    void create(HWND window, const std::wstring& requested) {
        hwnd = window;
        if (!ui.init(window)) {
            MessageBoxW(window, L"Direct2D could not be initialized.", L"ATC24 Radar Uninstall",
                        MB_ICONERROR);
            return;
        }
        palette::apply((int)palette::Theme::GoldTransparent);
        target = requested.empty() ? uninstallTarget() : normalizedPath(requested);
        if (!target.empty() && !looksLikeInstall(target)) target.clear();
        if (target.empty()) {
            error = L"ATC24 Radar was not found in Program Files (x86) or in the folder this "
                    L"uninstaller was started from.";
            page = FAILED;
        }
    }

    void shutdown() {
        running = false;
        if (worker.joinable()) worker.join();
        ui.shutdown();
    }

    void post() {
        if (hwnd) PostMessageW(hwnd, WM_UNINSTALLER_STATE, 0, 0);
    }

    void startWork() {
        if (page == WORKING) return;
        if (target.empty()) target = uninstallTarget();
        if (target.empty()) {
            std::lock_guard<std::mutex> lock(mutex);
            error = L"ATC24 Radar was not found in Program Files (x86) or in the folder this "
                    L"uninstaller was started from.";
            page = FAILED;
            post();
            return;
        }
        if (worker.joinable()) worker.join();
        {
            std::lock_guard<std::mutex> lock(mutex);
            error.clear();
            detail = L"Closing ATC24 Radar and the background updater";
        }
        progress = 0;
        page = WORKING;
        post();
        worker = std::thread([this] {
            RemovalReport report;
            int result = removeInstallation(target, [this](int pct, const std::wstring& text) {
                if (!running) return;
                progress = pct;
                {
                    std::lock_guard<std::mutex> lock(mutex);
                    detail = text;
                }
                post();
            }, report);
            if (!running) return;
            progress = 100;
            if (result == 0) {
                {
                    std::lock_guard<std::mutex> lock(mutex);
                    error.clear();
                    errorDetail.clear();
                }
                rebootPending = report.reboot || !report.scheduled.empty();
                page = DONE;
            } else {
                {
                    std::lock_guard<std::mutex> lock(mutex);
                    error = L"Some files are still in use, so ATC24 Radar could not be fully removed.";
                    errorDetail = buildFailureDetail(report);
                }
                rebootPending = report.reboot;
                page = FAILED;
            }
            post();
        });
    }

    void drawButton(Rect rect, const std::wstring& label, const std::string& id, ButtonKind kind,
                    bool disabled = false) {
        bool hot = !disabled && rect.contains(mouseX, mouseY);
        Color fill = kind == ButtonKind::Primary ? palette::ACCENT
            : kind == ButtonKind::Danger ? palette::DANGER
            : palette::PANEL_ALT;
        Color text = kind == ButtonKind::Danger ? palette::BG : palette::TEXT_COLOR;
        if (disabled) {
            fill = palette::PANEL_ALT.withAlpha(0.55f);
            text = palette::DIM.withAlpha(0.5f);
        } else if (hot) {
            fill = fill.withAlpha(kind == ButtonKind::Secondary ? 0.98f : 0.88f);
        }
        ui.fill(rect, fill, 8);
        if (kind == ButtonKind::Secondary) {
            ui.stroke(rect, hot ? palette::BORDER_STRONG : palette::BORDER, 1, 8);
        }
        ui.text(rect, label, text, 11, true, Align::Center, true, false, Align::Center);
        if (!disabled) hits.push_back({rect, id});
    }

    void drawConfirm(float left, float width) {
        float top = 96;
        ui.text({left, top, width, 34}, L"Uninstall ATC24 Radar", palette::TEXT_COLOR, 25, true);
        ui.text({left, top + 46, width, 48},
                L"This removes the application, its shortcuts, the atc24radar:// protocol and the "
                L"Windows startup entry. ATC24 Radar and its background updater are closed first.",
                palette::DIM, 11.5f, false, Align::Leading, false, true);

        Rect card{left, top + 106, width, 82};
        ui.fill(card, palette::PANEL.withAlpha(0.92f), 10);
        ui.stroke(card, palette::BORDER, 1, 10);
        ui.text({card.x + 16, card.y + 14, 220, 14}, L"INSTALL LOCATION", palette::DIM, 9, true,
                Align::Leading, true);
        ui.text({card.x + 16, card.y + 32, card.w - 32, 36},
                target.empty() ? L"Not found" : target,
                palette::TEXT_COLOR.withAlpha(0.9f), 11, false, Align::Leading, false, true);

        ui.text({left, top + 204, width, 40},
                L"Your settings, saved session and local data stay in "
                L"%LOCALAPPDATA%\\ATC24 Radar, so installing again keeps your sign-in.",
                palette::DIM.withAlpha(0.75f), 10.5f, false, Align::Leading, false, true);
        ui.text({left, top + 252, width, 22},
                L"ATC24 Radar and the background updater will be closed.",
                palette::WARNING, 10.5f, false, Align::Leading, false, true);

        drawButton({left, (float)ui.height() - 72, 244, 44}, L"UNINSTALL ATC24 RADAR", "uninstall",
                   ButtonKind::Danger, target.empty());
        drawButton({left + 260, (float)ui.height() - 72, 112, 44}, L"CANCEL", "cancel",
                   ButtonKind::Secondary);
    }

    void drawWorking(float left, float width) {
        float top = 116;
        ui.text({left, top, width, 34}, L"Removing ATC24 Radar", palette::TEXT_COLOR, 25, true);
        int pct = progress.load();
        Rect bar{left, top + 62, width, 8};
        ui.fill(bar, palette::DEEP, 4);
        ui.fill({bar.x, bar.y, std::max(2.0f, bar.w * (float)pct / 100.0f), bar.h},
                palette::ACCENT, 4);
        ui.text({left, top + 82, 90, 22}, std::to_wstring(pct) + L"%", palette::CYAN, 12, true,
                Align::Leading, true);
        std::wstring stage;
        {
            std::lock_guard<std::mutex> lock(mutex);
            stage = detail;
        }
        ui.text({left, top + 112, width, 22}, stage, palette::DIM, 11.5f);
        ui.text({left, top + 150, width, 22},
                L"This window closes automatically after the program folder is removed.",
                palette::DIM.withAlpha(0.55f), 9.5f);
    }

    void drawDone(float left, float width) {
        float top = 140;
        ui.circle(left + 18, top + 16, 16, palette::SUCCESS.withAlpha(0.15f), true);
        ui.text({left, top, 28, 34}, L"\u2713", palette::SUCCESS, 20, true, Align::Center);
        ui.text({left + 46, top - 4, width - 46, 42}, L"ATC24 Radar has been removed",
                palette::TEXT_COLOR, 26, true, Align::Leading, false, true);
        ui.text({left + 46, top + 46, width - 46, 26},
                L"The program, shortcuts, protocol and Windows registration are gone.",
                palette::DIM, 11.5f, false, Align::Leading);
        ui.text({left + 46, top + 74, width - 46, 44},
                L"Your settings and saved session stay in %LOCALAPPDATA%\\ATC24 Radar.",
                palette::DIM.withAlpha(0.75f), 10.5f, false, Align::Leading, false, true);
        if (rebootPending) {
            ui.text({left + 46, top + 112, width - 46, 22},
                    L"Restart Windows to finish removing the old program files.",
                    palette::WARNING, 10.5f, false, Align::Leading);
        }
        drawButton({left, (float)ui.height() - 76, 120, 42}, L"CLOSE", "close", ButtonKind::Primary);
    }

    void drawFailed(float left, float width) {
        float top = 116;
        ui.text({left, top, width, 34}, L"Uninstall could not finish", palette::TEXT_COLOR, 25, true);
        std::wstring message;
        std::wstring detail;
        {
            std::lock_guard<std::mutex> lock(mutex);
            message = error;
            detail = errorDetail;
        }
        if (message.empty()) message = L"ATC24 Radar could not be removed. Please try again.";
        ui.text({left, top + 44, width, 40}, message, palette::DANGER, 12, false,
                Align::Leading, false, true);
        if (!detail.empty()) {
            ui.text({left, top + 88, width, 138}, detail, palette::DIM, 10, false,
                    Align::Leading, false, true);
        }
        drawButton({left, (float)ui.height() - 72, 150, 42}, L"TRY AGAIN", "retry",
                   ButtonKind::Primary);
        drawButton({left + 166, (float)ui.height() - 72, 120, 42}, L"CLOSE", "close",
                   ButtonKind::Secondary);
    }

    void draw() {
        if (!ui.begin()) return;
        hits.clear();
        float left = 34;
        float width = (float)ui.width() - 68;
        ui.clear(palette::BG);
        ui.gradient({0, 0, (float)ui.width(), 220}, palette::ACCENT.withAlpha(0.06f),
                    palette::BG.withAlpha(0.0f));
        ui.drawLogo({26, 22, 108, 36});
        ui.text({150, 34, 400, 16}, L"DESKTOP UNINSTALLER  /  ATASOFT",
                palette::DIM.withAlpha(0.65f), 8.5f, true, Align::Leading, true);
        ui.text({(float)ui.width() - 180, 30, 140, 18}, L"v" + std::wstring(APP_VERSION),
                palette::DIM, 10, true, Align::Trailing, true);

        int current = page.load();
        if (current == CONFIRM) {
            drawConfirm(left, width);
        } else if (current == WORKING) {
            drawWorking(left, width);
        } else if (current == DONE) {
            drawDone(left, width);
        } else {
            drawFailed(left, width);
        }

        ui.line(0, (float)ui.height() - 1, (float)ui.width(), (float)ui.height() - 1,
                palette::BORDER, 1);
        ui.end();
    }

    void click(float x, float y) {
        for (auto it = hits.rbegin(); it != hits.rend(); ++it) {
            if (!it->rect.contains(x, y)) continue;
            const std::string& id = it->id;
            if (id == "uninstall" || id == "retry") {
                startWork();
            } else if (id == "cancel" || id == "close") {
                DestroyWindow(hwnd);
            }
            return;
        }
    }
};

Uninstaller* g_uninstaller = nullptr;

LRESULT CALLBACK windowProc(HWND hwnd, UINT message, WPARAM wParam, LPARAM lParam) {
    Uninstaller* state = g_uninstaller;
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
    case WM_UNINSTALLER_STATE:
        InvalidateRect(hwnd, nullptr, FALSE);
        return 0;
    case WM_CLOSE:
        if (state && state->page == WORKING) {
            MessageBoxW(hwnd, L"The uninstall is still running. Please wait for it to finish.",
                        L"ATC24 Radar Uninstall", MB_ICONINFORMATION);
            return 0;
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

} // namespace

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    wchar_t cwdTemp[MAX_PATH]{};
    DWORD cwdLength = GetTempPathW(MAX_PATH, cwdTemp);
    if (cwdLength > 0 && cwdLength < MAX_PATH) SetCurrentDirectoryW(cwdTemp);

    bool quiet = false;
    std::wstring requestedTarget;
    std::wstring requestedLog;
#ifdef ATC24_QA_BUILD
    std::string renderPreviewPath;
    std::string previewPage;
#endif
    int argc = 0;
    LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    if (argv) {
        for (int i = 1; i < argc; ++i) {
            std::wstring arg = argv[i];
            if (arg == L"--quiet") {
                quiet = true;
            } else if (arg == L"--target" && i + 1 < argc) {
                requestedTarget = argv[++i];
            } else if (arg == L"--log" && i + 1 < argc) {
                requestedLog = argv[++i];
#ifdef ATC24_QA_BUILD
            } else if (arg == L"--render-preview" && i + 1 < argc) {
                renderPreviewPath = wideToUtf8(argv[++i]);
            } else if (arg == L"--page" && i + 1 < argc) {
                previewPage = wideToUtf8(argv[++i]);
#endif
            }
        }
        LocalFree(argv);
    }
    g_uninstallLog = requestedLog.empty() ? defaultUninstallLog() : requestedLog;

#ifdef ATC24_QA_BUILD
    if (!renderPreviewPath.empty()) {
        Uninstaller preview;
        preview.target = L"C:\\Program Files (x86)\\ATC24 Radar";
        const std::string want = previewPage.empty() ? "failed" : previewPage;
        if (want == "done") {
            preview.page = DONE;
            preview.rebootPending = true;
        } else if (want == "working") {
            preview.page = WORKING;
            preview.progress = 54;
            preview.detail = L"Removing program files";
        } else if (want == "confirm") {
            preview.page = CONFIRM;
        } else {
            preview.page = FAILED;
            preview.error = L"Some files are still in use, so ATC24 Radar could not be fully removed.";
            preview.errorDetail = L"C:\\Program Files (x86)\\ATC24 Radar\\ATC24Radar.exe  <-  ATC24Radar.exe (PID 4216)\nC:\\Program Files (x86)\\ATC24 Radar\\ATC24RadarUpdater.exe  <-  ATC24RadarUpdater.exe (PID 1180)\n\nClose the program listed above, then click TRY AGAIN. If it does not close, restart Windows and run the uninstaller again; the remaining files are deleted automatically.";
        }
        bool ok = preview.ui.initOffscreen(680, 440);
        atc::palette::apply((int)atc::palette::Theme::GoldTransparent);
        if (ok) preview.draw();
        if (ok) ok = preview.ui.savePng(utf8ToWide(renderPreviewPath));
        preview.ui.shutdown();
        CoUninitialize();
        return ok ? 0 : 2;
    }
#endif

    if (quiet) {
        std::wstring target = requestedTarget.empty() ? uninstallTarget() : normalizedPath(requestedTarget);
        if (target.empty() || !looksLikeInstall(target)) {
            uninstallLog("uninstall refused: target is not an ATC24 Radar install");
            CoUninitialize();
            return 1;
        }
        RemovalReport report;
        int result = removeInstallation(target, [](int, const std::wstring&) {}, report);
        CoUninitialize();
        return result == 0 ? 0 : 1;
    }

    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.style = CS_HREDRAW | CS_VREDRAW;
    wc.lpfnWndProc = windowProc;
    wc.hInstance = instance;
    wc.hIcon = LoadIconW(instance, MAKEINTRESOURCEW(1));
    wc.hIconSm = wc.hIcon;
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hbrBackground = CreateSolidBrush(RGB(6, 11, 20));
    wc.lpszClassName = CLASS_NAME;
    if (!RegisterClassExW(&wc)) return 1;

    RECT desired{0, 0, 680, 460};
    AdjustWindowRectEx(&desired, WS_OVERLAPPEDWINDOW, FALSE, 0);
    Uninstaller state;
    g_uninstaller = &state;
    HWND hwnd = CreateWindowExW(0, CLASS_NAME, L"ATC24 Radar Uninstall", WS_OVERLAPPEDWINDOW,
                                CW_USEDEFAULT, CW_USEDEFAULT, desired.right - desired.left,
                                desired.bottom - desired.top, nullptr, nullptr, instance, nullptr);
    if (!hwnd) return 1;
    state.hwnd = hwnd;
    state.create(hwnd, requestedTarget);
    BOOL dark = TRUE;
    DwmSetWindowAttribute(hwnd, 20, &dark, sizeof(dark));
    ShowWindow(hwnd, SW_SHOW);
    UpdateWindow(hwnd);

    MSG message{};
    while (GetMessageW(&message, nullptr, 0, 0) > 0) {
        TranslateMessage(&message);
        DispatchMessageW(&message);
    }
    g_uninstaller = nullptr;
    state.running = false;
    if (state.worker.joinable()) state.worker.join();
    CoUninitialize();
    return 0;
}
