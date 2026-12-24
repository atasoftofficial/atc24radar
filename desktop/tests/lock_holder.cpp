#include <windows.h>

#include <string>
#include <vector>

namespace {

int g_mode = 2;
DWORD g_tick = 0;
DWORD g_limit = 0;

LRESULT CALLBACK holderProc(HWND window, UINT message, WPARAM wParam, LPARAM lParam) {
    if (message == WM_CLOSE) {
        if (g_mode == 0) PostQuitMessage(0);
        return 0;
    }
    if (message == WM_COMMAND && LOWORD(wParam) == 4) {
        if (g_mode == 1) PostQuitMessage(0);
        return 0;
    }
    if (message == WM_DESTROY) {
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(window, message, wParam, lParam);
}

}

int wmain(int argc, wchar_t** argv) {
    std::wstring windowClass;
    std::wstring title = L"lock holder";
    std::wstring holdPath;
    std::wstring loadPath;
    std::wstring findClass;
    g_mode = 2;
    for (int i = 1; i < argc; ++i) {
        std::wstring arg = argv[i];
        if (arg == L"--class" && i + 1 < argc) windowClass = argv[++i];
        else if (arg == L"--title" && i + 1 < argc) title = argv[++i];
        else if (arg == L"--hold" && i + 1 < argc) holdPath = argv[++i];
        else if (arg == L"--load" && i + 1 < argc) loadPath = argv[++i];
        else if (arg == L"--find" && i + 1 < argc) findClass = argv[++i];
        else if (arg == L"--mode" && i + 1 < argc) {
            std::wstring mode = argv[++i];
            if (mode == L"close") g_mode = 0;
            else if (mode == L"command") g_mode = 1;
            else g_mode = 2;
        } else if (arg == L"--ms" && i + 1 < argc) {
            g_limit = (DWORD)_wtoi(argv[++i]);
        }
    }
    if (!findClass.empty()) {
        HWND found = FindWindowW(findClass.c_str(), nullptr);
        wprintf(L"find %ls -> %p\n", findClass.c_str(), (void*)found);
        return found ? 0 : 1;
    }
    HANDLE hold = INVALID_HANDLE_VALUE;
    if (!holdPath.empty()) {
        hold = CreateFileW(holdPath.c_str(), GENERIC_READ | GENERIC_WRITE, 0, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        if (hold == INVALID_HANDLE_VALUE) {
            wprintf(L"hold failed %lu\n", GetLastError());
            return 3;
        }
    }
    HMODULE loaded = nullptr;
    if (!loadPath.empty()) {
        loaded = LoadLibraryW(loadPath.c_str());
        if (!loaded) {
            wprintf(L"load failed %lu\n", GetLastError());
            return 4;
        }
    }
    HWND window = nullptr;
    if (!windowClass.empty()) {
        WNDCLASSEXW wc{};
        wc.cbSize = sizeof(wc);
        wc.lpfnWndProc = holderProc;
        wc.hInstance = GetModuleHandleW(nullptr);
        wc.lpszClassName = windowClass.c_str();
        if (!RegisterClassExW(&wc)) {
            wprintf(L"register failed %lu\n", GetLastError());
            return 5;
        }
        window = CreateWindowExW(0, windowClass.c_str(), title.c_str(), WS_OVERLAPPEDWINDOW,
                                 0, 0, 240, 120, nullptr, nullptr, wc.hInstance, nullptr);
        if (!window) {
            wprintf(L"window failed %lu\n", GetLastError());
            return 6;
        }
    }
    wprintf(L"lock_holder pid=%lu class=%ls mode=%d hold=%d load=%d\n",
            (unsigned long)GetCurrentProcessId(), windowClass.c_str(), g_mode,
            hold == INVALID_HANDLE_VALUE ? 0 : 1, loaded ? 1 : 0);
    fflush(stdout);
    g_tick = GetTickCount();
    MSG message{};
    for (;;) {
        while (PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE)) {
            if (message.message == WM_QUIT) {
                if (hold != INVALID_HANDLE_VALUE) CloseHandle(hold);
                return 0;
            }
            TranslateMessage(&message);
            DispatchMessageW(&message);
        }
        if (g_limit && GetTickCount() - g_tick >= g_limit) break;
        Sleep(20);
    }
    if (hold != INVALID_HANDLE_VALUE) CloseHandle(hold);
    return 0;
}
