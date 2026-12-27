#include "v101_features.h"

#include <algorithm>
#include <cmath>

namespace atc::v101 {

namespace {

Profile* slotProfile(ProfileStore& store, const std::string& slot) {
    if (slot == "GND") return &store.gnd;
    if (slot == "TWR") return &store.twr;
    return &store.ctr;
}

const Profile* slotProfile(const ProfileStore& store, const std::string& slot) {
    if (slot == "GND") return &store.gnd;
    if (slot == "TWR") return &store.twr;
    return &store.ctr;
}

}

void saveControllerProfile(ProfileStore& store, const std::string& slot, double range, long long now) {
    Profile* profile = slotProfile(store, slot);
    profile->valid = true;
    profile->range = std::round(std::max(1.0, std::min(400.0, range)) * 10.0) / 10.0;
    profile->savedAt = now;
}

double loadControllerProfile(const ProfileStore& store, const std::string& slot, bool& ok) {
    const Profile* profile = slotProfile(store, slot);
    ok = profile->valid;
    return profile->valid ? profile->range : 20.0;
}

}
