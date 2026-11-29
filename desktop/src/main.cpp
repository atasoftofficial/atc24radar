#include "app.h"
#include "presence.h"

#include <windows.h>
#include <shellapi.h>

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int) {
    std::string deepLink;
    bool rpcTest = false;
    int argc = 0;
    LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    if (argv) {
        for (int i = 1; i < argc; ++i) {
            std::wstring arg = argv[i];
            if (arg == L"--rpc-test") rpcTest = true;
            if (arg.rfind(L"atc24radar://", 0) == 0) deepLink = atc::wideToUtf8(arg);
        }
        LocalFree(argv);
    }

    // A headless diagnostic must work even while the main window is open; it
    // owns its own Discord IPC connection and exits without touching the UI.
    if (rpcTest) return atc::runRpcSelfTest();

    HANDLE mutex = CreateMutexW(nullptr, TRUE, L"Local\\ATC24RadarDesktop");
    bool alreadyRunning = GetLastError() == ERROR_ALREADY_EXISTS;

    if (alreadyRunning) {
        HWND existing = FindWindowW(L"ATC24RadarMainWindow", nullptr);
        if (existing) {
            if (!deepLink.empty()) {
                COPYDATASTRUCT data{};
                data.dwData = 1;
                data.cbData = (DWORD)deepLink.size();
                data.lpData = (void*)deepLink.data();
                SendMessageW(existing, WM_COPYDATA, 0, (LPARAM)&data);
            }
            ShowWindow(existing, SW_RESTORE);
            SetForegroundWindow(existing);
        }
        if (mutex) CloseHandle(mutex);
        return 0;
    }

    int result = atc::runApp(instance, deepLink);
    if (mutex) CloseHandle(mutex);
    return result;
}
