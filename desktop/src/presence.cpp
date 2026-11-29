#include "presence.h"

#include <chrono>
#include <ctime>
#include <sstream>
#include <thread>

namespace atc {

namespace {
// Discord invokes these callbacks on its own worker thread while the UI may
// be starting or stopping the client. An atomic pointer keeps the hand-off
// race-free without taking a lock in the callback path.
std::atomic<RpcClient*> g_instance{nullptr};

void onReady(const DiscordUser*) {
    if (auto* instance = g_instance.load()) instance->notifyReady();
}

void onDisconnected(int, const char*) {
    if (auto* instance = g_instance.load()) instance->notifyDisconnected();
}

void onErrored(int, const char*) {
    if (auto* instance = g_instance.load()) instance->notifyError();
}
} // namespace

// Headless verification of the exact production path (client id, Discord IPC,
// READY callback, SET_ACTIVITY). It is intentionally short and clears the
// presence before returning, so a self-test never leaves a card behind.
int runRpcSelfTest() {
    std::ostringstream log;
    const auto start = std::chrono::steady_clock::now();
    auto elapsed = [&]() {
        return std::chrono::duration_cast<std::chrono::milliseconds>(
                   std::chrono::steady_clock::now() - start).count();
    };
    const std::string clientId = desktopDiscordClientId();
    log << "ATC24 Radar Discord RPC self-test\n";
    log << "client_id=" << clientId << "\n";
    RpcClient rpc;
    if (!rpc.start(clientId)) {
        log << "RESULT=FAIL start() refused the client id\n";
        writeFileAtomic(appDataFile(L"rpc-selftest.log"), log.str());
        return 2;
    }
    bool sent = false;
    bool sawReady = false;
    for (int i = 0; i < 120; ++i) { // 12 s ceiling
        rpc.tick();
        const std::string state = rpc.status();
        if (rpc.ready()) sawReady = true;
        log << "t=" << elapsed() << "ms status=" << state << " ready=" << (rpc.ready() ? 1 : 0) << "\n";
        if (rpc.ready() && !sent) {
            rpc.update("ATC24 Radar · RPC self-test", "Verifying Discord Rich Presence");
            sent = true;
            log << "SET_ACTIVITY sent at t=" << elapsed() << "ms\n";
        }
        if (sent && rpc.status() == "live") break;
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
    // Hold the card for a moment so Discord has time to accept the frame.
    for (int i = 0; i < 10; ++i) {
        rpc.tick();
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
    const bool pass = sawReady && sent && rpc.status() == "live";
    log << "final_status=" << rpc.status() << " ready_seen=" << (sawReady ? 1 : 0)
        << " sent=" << (sent ? 1 : 0) << "\n";
    log << "RESULT=" << (pass ? "PASS" : "FAIL") << "\n";
    rpc.clear();
    rpc.stop();
    writeFileAtomic(appDataFile(L"rpc-selftest.log"), log.str());
    return pass ? 0 : 1;
}

std::string desktopDiscordClientId() {
    // The installer writes the public Discord application id into install.json
    // from /api/v24/installer.php. It is not a secret. A development override
    // can be placed in %LOCALAPPDATA%\ATC24 Radar\client_id.txt.
    std::string overrideId;
    if (readFile(appDataFile(L"client_id.txt"), overrideId)) {
        overrideId = trim(overrideId);
        if (!overrideId.empty() && overrideId.size() < 40) return overrideId;
    }
    std::string manifest;
    if (readFile(joinPath(appDir(), L"install.json"), manifest)) {
        J data = J::parse(manifest);
        std::string id = data["discord_client_id"].str();
        if (!id.empty()) return id;
    }
    std::string manifest2;
    if (readFile(joinPath(appDir(), L"release.json"), manifest2)) {
        J data = J::parse(manifest2);
        std::string id = data["discord_client_id"].str();
        if (!id.empty()) return id;
    }
    // Installs made before install.json carried the field (and portable copies
    // launched straight from a build folder) still need Rich Presence. This is
    // the public Discord application id, not a secret - it ships in the open
    // repository and in the website's own login button.
    return "1568904929224036404";
}

bool RpcClient::start(const std::string& clientId) {
    if (m_started) return true;
    if (clientId.empty()) {
        m_link.store(static_cast<int>(Link::Off));
        return false;
    }
    g_instance.store(this);
    m_clientId = clientId;
    m_ready = false;
    m_resend = true;
    m_lastDetails.clear();
    m_lastState.clear();
    m_link.store(static_cast<int>(Link::Connecting));
    DiscordEventHandlers handlers{};
    handlers.ready = onReady;
    handlers.disconnected = onDisconnected;
    handlers.errored = onErrored;
    // autoRegister = 0: the installer already owns the protocol; RPC should
    // never open a browser or change the user's registry.
    Discord_Initialize(clientId.c_str(), &handlers, 0, nullptr);
    m_started = true;
    m_startedAt = (int64_t)std::chrono::duration_cast<std::chrono::seconds>(
                      std::chrono::system_clock::now().time_since_epoch()).count();
    return true;
}

void RpcClient::stop() {
    RpcClient* expected = this;
    g_instance.compare_exchange_strong(expected, nullptr);
    if (m_started) {
        Discord_ClearPresence();
        Discord_Shutdown();
        m_started = false;
    }
    m_ready = false;
    m_lastDetails.clear();
    m_lastState.clear();
    m_link.store(static_cast<int>(Link::Off));
}

std::string RpcClient::status() const {
    switch (static_cast<Link>(m_link.load())) {
        case Link::Connecting: return "connecting";
        case Link::Ready: return "ready";
        case Link::Live: return "live";
        case Link::Disconnected: return "disconnected";
        case Link::Error: return "error";
        case Link::Off: default: return "off";
    }
}

void RpcClient::tick() {
    if (m_started) Discord_RunCallbacks();
}

void RpcClient::clear() {
    if (m_started) Discord_ClearPresence();
    m_lastDetails.clear();
    m_lastState.clear();
    m_resend = true;
    if (m_link.load() == static_cast<int>(Link::Live) || m_link.load() == static_cast<int>(Link::Ready)) {
        m_link.store(static_cast<int>(Link::Ready));
    }
}

void RpcClient::notifyReady() {
    // READY is the only proof the named-pipe handshake completed. Presence is
    // sent from the UI thread after this, never optimistically on startup.
    m_ready = true;
    m_resend = true;
    m_link.store(static_cast<int>(Link::Ready));
}

void RpcClient::notifyDisconnected() {
    m_ready = false;
    m_resend = true;
    m_link.store(static_cast<int>(Link::Disconnected));
}

void RpcClient::notifyError() {
    m_ready = false;
    m_resend = true;
    m_link.store(static_cast<int>(Link::Error));
}

void RpcClient::update(const std::string& details, const std::string& state) {
    if (!m_started || details.empty() || state.empty()) return;
    if (!m_ready.load()) {
        // Discord is not connected yet; the next READY callback sets resend and
        // the UI thread will call update() again two seconds later.
        return;
    }
    const bool forced = m_resend.exchange(false);
    if (!forced && details == m_lastDetails && state == m_lastState) {
        if (m_link.load() != static_cast<int>(Link::Live)) {
            m_link.store(static_cast<int>(Link::Live));
        }
        return;
    }

    DiscordRichPresence presence{};
    presence.details = details.c_str();
    presence.state = state.c_str();
    presence.startTimestamp = m_startedAt;
    // Discord uses the application's verified ATC24 wordmark as the large
    // image. Sending an un-uploaded asset key would be silently stripped, so
    // the default application icon is the reliable branded fallback.
    presence.buttonLabel[0] = "DOWNLOAD ATC24 APP";
    presence.buttonUrl[0] = "https://atc24radar.atasoft.xyz/download/latest-version";
    Discord_UpdatePresence(&presence);
    m_lastDetails = details;
    m_lastState = state;
    m_link.store(static_cast<int>(Link::Live));
}

} // namespace atc
