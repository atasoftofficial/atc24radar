#include "media.h"

#include "aircraft_photo_data.h"
#include "airline_logo_blobs.h"
#include "airline_logo_data.h"

#include <chrono>

namespace atc {
namespace {

std::wstring mediaRoot() {
    return joinPath(dataDir(), L"media");
}

std::wstring safeName(const std::string& value) {
    std::wstring out;
    for (unsigned char c : value) {
        if (std::isalnum(c)) out.push_back((wchar_t)std::toupper(c));
        else if (c == '-' || c == '_') out.push_back(L'_');
    }
    if (out.empty()) out = L"unknown";
    if (out.size() > 48) out.resize(48);
    return out;
}

bool ensureDir(const std::wstring& path) {
    int result = SHCreateDirectoryExW(nullptr, path.c_str(), nullptr);
    return result == ERROR_SUCCESS || result == ERROR_ALREADY_EXISTS ||
           result == ERROR_FILE_EXISTS;
}

void startThread(std::shared_ptr<MediaCache> self, std::function<void()> work) {
    std::thread([self, work = std::move(work)]() mutable { work(); }).detach();
}

std::string jsonString(const J& value, const char* key) {
    return value.has(key) ? value[key].str() : std::string();
}

int base64Value(unsigned char c) {
    if (c >= 'A' && c <= 'Z') return c - 'A';
    if (c >= 'a' && c <= 'z') return c - 'a' + 26;
    if (c >= '0' && c <= '9') return c - '0' + 52;
    if (c == '+') return 62;
    if (c == '/') return 63;
    return -1;
}

bool decodeBase64(const char* text, std::string& out) {
    out.clear();
    if (!text || !*text) return false;
    uint32_t buffer = 0;
    int bits = 0;
    for (const unsigned char* p = (const unsigned char*)text; *p; ++p) {
        if (*p == '=') break;
        if (*p == '\r' || *p == '\n' || *p == ' ' || *p == '\t') continue;
        const int value = base64Value(*p);
        if (value < 0) return false;
        buffer = (buffer << 6) | (uint32_t)value;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out.push_back((char)((buffer >> bits) & 0xFFu));
        }
    }
    return !out.empty();
}

} // namespace

bool mediaImageBytes(const std::string& body) {
    if (body.size() < 12) return false;
    const unsigned char* p = (const unsigned char*)body.data();
    if (p[0] == 0x89 && p[1] == 'P' && p[2] == 'N' && p[3] == 'G') return true;
    if (p[0] == 0xFF && p[1] == 0xD8 && p[2] == 0xFF) return true;
    if (p[0] == 'G' && p[1] == 'I' && p[2] == 'F') return true;
    if (p[0] == 'B' && p[1] == 'M') return true;
    return false;
}

MediaCache::MediaCache() {
    root_ = mediaRoot();
    ensureDir(root_);
    ensureDir(joinPath(root_, L"logos"));
    ensureDir(joinPath(root_, L"photos"));
    ensureDir(joinPath(root_, L"avatars"));
}

bool MediaCache::logoKnown(const std::string& icao) const {
    return airlinedata::logoUrl(icao) != nullptr;
}

std::wstring MediaCache::logo(const std::string& icao) {
    const char* configured = airlinedata::logoUrl(icao);
    if (!configured || !*configured) return {};
    // The site-hosted library replaces the old Imgur hot-link. A cached
    // -site.img may be an old Imgur copy or a truncated download, so validate
    // both the header and the actual file before trusting it; if it is bad,
    // delete it and fall through to the embedded PNG. A valid cache still gets
    // a background refresh from the server (retried after a failure), so a new
    // server logo is never blocked by the cache.
    const std::wstring siteFile = joinPath(joinPath(root_, L"logos"), safeName(icao) + L"-site.img");
    const std::wstring bundledFile = joinPath(joinPath(root_, L"logos"), safeName(icao) + L"-bundled.img");

    bool start = false;
    std::wstring readyPath;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        auto& entry = logos_[icao];
        entry.started = true;
        if (entry.ready && !entry.path.empty() && fileExists(entry.path)) {
            readyPath = entry.path;
            if (entry.retryAt != 0 && GetTickCount() >= entry.retryAt) {
                entry.serverStarted = true;
                entry.retryAt = GetTickCount() + 60000;
                start = true;
            }
        } else {
            entry.ready = false;

            if (fileExists(siteFile)) {
                std::string cached;
                if (readFile(siteFile, cached) && mediaImageBytes(cached)) {
                    entry.path = siteFile;
                    entry.ready = true;
                } else {
                    // WIC cannot decode a corrupt file, so retaining it would
                    // keep a blank badge forever. Remove it and use the bundled
                    // copy now.
                    DeleteFileW(siteFile.c_str());
                }
            }
            if (!entry.ready && fileExists(bundledFile)) {
                entry.path = bundledFile;
                entry.ready = true;
            }
            if (!entry.ready && !entry.bundledChecked) {
                entry.bundledChecked = true;
                if (const airlinedata::LogoBlob* blob = airlinedata::logoBlob(icao)) {
                    std::string bytes;
                    if (decodeBase64(blob->base64, bytes) && writeFileAtomic(bundledFile, bytes) &&
                        fileExists(bundledFile)) {
                        entry.path = bundledFile;
                        entry.ready = true;
                    }
                }
            }
            if (entry.ready) {
                readyPath = entry.path;
                // Show the local copy now. One background request still checks
                // the site; a successful copy is preferred from the next launch.
                if (!entry.serverStarted ||
                    (entry.retryAt != 0 && GetTickCount() >= entry.retryAt)) {
                    entry.serverStarted = true;
                    entry.retryAt = GetTickCount() + 60000;
                    start = true;
                }
            } else if (!entry.serverStarted || GetTickCount() >= entry.retryAt) {
                entry.serverStarted = true;
                entry.retryAt = GetTickCount() + 60000;
                start = true;
            }
        }
    }
    if (start) startLogo(icao, configured);
    return readyPath;
}

void MediaCache::startLogo(const std::string& icao, const std::string& url) {
    auto self = shared_from_this();
    startThread(self, [self, icao, url]() {
        const std::wstring file = joinPath(joinPath(self->root_, L"logos"), safeName(icao) + L"-site.img");
        const std::wstring bundled = joinPath(joinPath(self->root_, L"logos"), safeName(icao) + L"-bundled.img");
        HttpResponse response;
        if (isAllowedMediaUrl(utf8ToWide(url))) {
            response = httpGet(utf8ToWide(url), {}, 15000);
        }
        bool ready = false;
        if (response.ok() && mediaImageBytes(response.body) && response.body.size() < (8u << 20)) {
            ready = writeFileAtomic(file, response.body) && fileExists(file);
        }
        std::lock_guard<std::mutex> lock(self->mutex_);
        auto& entry = self->logos_[icao];
        const bool bundledReady = fileExists(bundled);
        entry.ready = ready || bundledReady;
        if (ready) entry.path = file;
        else if (bundledReady) entry.path = bundled;
        entry.retryAt = ready ? 0 : GetTickCount() + 60000;
    });
}

MediaCache::Photo MediaCache::photo(const std::string& type) {
    const char* title = aircraftphoto::wikiTitle(type);
    if (!title || !*title) return {};
    const std::wstring file = joinPath(joinPath(root_, L"photos"), safeName(type) + L".img");

    bool start = false;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        auto& entry = photos_[type];
        entry.path = file;
        entry.title = title;
        if (!entry.started) {
            entry.started = true;
            if (fileExists(file)) {
                entry.ready = true;
                entry.credit = std::string(title) + " - Wikimedia Commons via Wikipedia";
                return {file, entry.title, entry.credit};
            }
            start = true;
        } else if (entry.ready) {
            return {file, entry.title, entry.credit};
        } else if (!entry.ready && GetTickCount() >= entry.retryAt) {
            start = true;
            entry.retryAt = GetTickCount() + 60000;
        }
    }
    if (start) startPhoto(type, title);
    return {};
}

void MediaCache::startPhoto(const std::string& type, const std::string& wikiTitle) {
    auto self = shared_from_this();
    startThread(self, [self, type, wikiTitle]() {
        const std::wstring file = joinPath(joinPath(self->root_, L"photos"), safeName(type) + L".img");
        std::string source;
        std::string display = wikiTitle;
        HttpResponse summary = httpGet(
            utf8ToWide("https://en.wikipedia.org/api/rest_v1/page/summary/" +
                       urlEncode(wikiTitle) + "?redirect=true"), {}, 15000);
        if (summary.ok()) {
            J root = summary.json();
            if (root.isObject()) {
                if (root.has("title")) display = root["title"].str(display);
                const J& original = root["originalimage"];
                const J& thumb = root["thumbnail"];
                if (original.isObject() && original.has("source")) source = original["source"].str();
                if (source.empty() && thumb.isObject() && thumb.has("source")) source = thumb["source"].str();
            }
        }
        bool ready = false;
        if (!source.empty() && isAllowedMediaUrl(utf8ToWide(source))) {
            HttpResponse image = httpGet(utf8ToWide(source), {}, 20000);
            if (image.ok() && mediaImageBytes(image.body) && image.body.size() < (16u << 20)) {
                ready = writeFileAtomic(file, image.body) && fileExists(file);
            }
        }
        std::lock_guard<std::mutex> lock(self->mutex_);
        auto& entry = self->photos_[type];
        entry.ready = ready;
        entry.path = file;
        entry.title = display;
        entry.credit = display + " - Wikimedia Commons via Wikipedia";
        entry.retryAt = ready ? 0 : GetTickCount() + 60000;
    });
}

std::wstring MediaCache::avatar(const std::string& key, const std::string& url) {
    if (url.empty()) return {};
    const std::wstring file = joinPath(joinPath(root_, L"avatars"), safeName(key) + L".img");
    bool start = false;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        auto& entry = avatars_[key];
        entry.path = file;
        if (!entry.started || entry.url != url) {
            entry.started = true;
            entry.url = url;
            entry.ready = false;
            if (fileExists(file)) {
                entry.ready = true;
                return file;
            }
            start = true;
        } else if (entry.ready) {
            return file;
        } else if (GetTickCount() >= entry.retryAt) {
            start = true;
            entry.retryAt = GetTickCount() + 60000;
        }
    }
    if (start) startAvatar(key, url);
    return {};
}

void MediaCache::startAvatar(const std::string& key, const std::string& url) {
    auto self = shared_from_this();
    startThread(self, [self, key, url]() {
        const std::wstring file = joinPath(joinPath(self->root_, L"avatars"), safeName(key) + L".img");
        HttpResponse response;
        if (isAllowedMediaUrl(utf8ToWide(url))) {
            response = httpGet(utf8ToWide(url), {}, 12000);
        }
        bool ready = false;
        if (response.ok() && mediaImageBytes(response.body) && response.body.size() < (4u << 20)) {
            ready = writeFileAtomic(file, response.body) && fileExists(file);
        }
        std::lock_guard<std::mutex> lock(self->mutex_);
        auto& entry = self->avatars_[key];
        entry.ready = ready;
        entry.path = file;
        entry.retryAt = ready ? 0 : GetTickCount() + 60000;
    });
}

} // namespace atc
