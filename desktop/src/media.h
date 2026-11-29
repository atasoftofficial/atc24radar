#pragma once

#include "common.h"

#include <memory>

namespace atc {

// Airline marks and the aircraft reference photo are network assets in the
// website. The desktop keeps them out of the executable and in the same local
// data directory the rest of its cache uses, downloading each one once.
//
// The class is deliberately read-only from the paint thread: logo()/photo()
// return whatever is on disk now and start a download in the background. A
// failed download is retried after a minute, never on every frame.
class MediaCache : public std::enable_shared_from_this<MediaCache> {
public:
    struct Photo {
        std::wstring path;
        std::string title;
        std::string credit;
    };

    MediaCache();

    // Empty when this ICAO has no configured logo, or while it is downloading.
    std::wstring logo(const std::string& icao);
    bool logoKnown(const std::string& icao) const;
    Photo photo(const std::string& type);
    // The 22 px Discord avatar in the chat account row. Empty until the image
    // is on disk; the panel draws the controller's initial in the meantime.
    std::wstring avatar(const std::string& key, const std::string& url);

private:
    struct LogoEntry {
        bool started = false;
        bool ready = false;
        // The published PNG is embedded in the executable. It is extracted to
        // the cache once, so a logo never waits for (or depends on) the site
        // copy being uploaded; the server copy is still fetched in the
        // background and wins on a later launch when it is available.
        bool bundledChecked = false;
        bool serverStarted = false;
        DWORD retryAt = 0;
        std::wstring path;
    };
    struct PhotoEntry {
        bool started = false;
        bool ready = false;
        DWORD retryAt = 0;
        std::wstring path;
        std::string title;
        std::string credit;
    };
    struct AvatarEntry {
        bool started = false;
        bool ready = false;
        DWORD retryAt = 0;
        std::string url;
        std::wstring path;
    };

    void startLogo(const std::string& icao, const std::string& url);
    void startPhoto(const std::string& type, const std::string& wikiTitle);
    void startAvatar(const std::string& key, const std::string& url);

    mutable std::mutex mutex_;
    std::unordered_map<std::string, LogoEntry> logos_;
    std::unordered_map<std::string, PhotoEntry> photos_;
    std::unordered_map<std::string, AvatarEntry> avatars_;
    std::wstring root_;
};

bool mediaImageBytes(const std::string& body);

} // namespace atc
