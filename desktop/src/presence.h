#pragma once

#include "common.h"
#include <discord_rpc.h>

#include <atomic>

namespace atc {

class RpcClient {
public:
    bool start(const std::string& clientId);
    void stop();
    void tick();
    // details is the first Discord line, state the second. Both are built by
    // the app from its own privacy setting; this class never reads the app.
    void update(const std::string& details, const std::string& state);
    void clear();
    void notifyReady();
    void notifyDisconnected();
    void notifyError();
    bool ready() const { return m_ready.load(); }
    std::string status() const;
    int64_t startedAt() const { return m_startedAt; }

private:
    std::string m_clientId;
    bool m_started = false;
    std::atomic<bool> m_ready{false};
    std::atomic<bool> m_resend{true};
    // Set only by the Discord callback thread, read by the UI thread. The
    // numeric state keeps status() lock-free and race-free.
    enum class Link : int { Off = 0, Connecting, Ready, Live, Disconnected, Error };
    std::atomic<int> m_link{static_cast<int>(Link::Off)};
    int64_t m_startedAt = 0;
    std::string m_lastDetails;
    std::string m_lastState;
};

std::string desktopDiscordClientId();

// Same RPC client the window uses, run headless for `ATC24Radar.exe --rpc-test`.
// Writes rpc-selftest.log next to the app's data and returns 0 on PASS.
int runRpcSelfTest();

} // namespace atc
