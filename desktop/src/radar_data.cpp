#include "radar_internal.h"

namespace atc {
using namespace radar_detail;

namespace radar_detail {

const AirportPoint AIRPORTS[] = {
    {"IRFD", "Rockford", -40.284f, 192.385f, 118.100f, 120.400f, 124.850f, 22.0f},
    {"IPPH", "Perth", 149.800f, -188.145f, 127.400f, 121.700f, 135.250f, 22.0f},
    {"ITKO", "Tokyo", -102.527f, -347.135f, 118.800f, 118.225f, 132.300f, 22.0f},
    {"IBTH", "Saint Barthélemy", 53.037f, -49.047f, 118.700f, -1.0f, 128.600f, 45.0f},

    {"IBLT", "Boltic", -116.757f, 171.214f, 120.250f, -1.0f, -1.0f, 45.0f},
    {"IGAR", "Garry", -172.201f, 228.842f, 125.600f, -1.0f, -1.0f, 27.350080f},
    {"IGRV", "Grindavik", -439.279f, -35.305f, 118.300f, 121.900f, 126.750f, 30.716573f},
    {"ISAU", "Sauthamptona", -467.809f, 270.469f, 118.200f, 130.880f, 127.825f, 34.140996f},
    {"IMLR", "Mellor", -203.568f, 139.236f, 133.850f, -1.0f, -1.0f, 25.788913f},
    {"ILAR", "Larnaca", 202.706f, 316.396f, 121.200f, 119.400f, 126.300f, 22.0f},
    {"IPAP", "Paphos", 305.925f, 332.054f, 119.900f, 120.800f, -1.0f, 22.0f},
    {"IIAB", "McConnell", 215.125f, 387.844f, 127.250f, 118.000f, -1.0f, 22.0f},
    {"IHEN", "Henstridge", 167.116f, 408.350f, 130.250f, -1.0f, -1.0f, 45.0f},
    {"IZOL", "Izolirani", 432.147f, 23.684f, 118.700f, 121.900f, 124.650f, 22.0f},
    {"IJAF", "Al Najaf", 454.502f, -4.410f, 119.100f, 121.700f, -1.0f, 35.257068f},
    {"ISCM", "RAF Scampton", 354.007f, -56.652f, 121.300f, -1.0f, -1.0f, 35.062663f},
    {"IDCS", "Saba", -51.602f, -451.768f, 118.250f, -1.0f, -1.0f, 45.0f},
    {"ILKL", "Lukla", 221.503f, -169.288f, 120.150f, -1.0f, -1.0f, 45.0f},
    {"ISKP", "Skopelos", 252.873f, 130.219f, 123.250f, -1.0f, -1.0f, 45.0f},
    {"ITRC", "Trac", -24.186f, 299.137f, -1.0f, -1.0f, -1.0f, 45.0f},
};

const size_t AIRPORT_COUNT = sizeof(AIRPORTS) / sizeof(AIRPORTS[0]);

} // namespace radar_detail

const AirportPoint* airportTable(size_t& count) {
    count = radar_detail::AIRPORT_COUNT;
    return radar_detail::AIRPORTS;
}

const AirportPoint* findAirport(const std::string& code) {
    for (const auto& airport : radar_detail::AIRPORTS) {
        if (code == airport.code) return &airport;
    }
    return nullptr;
}

} // namespace atc
