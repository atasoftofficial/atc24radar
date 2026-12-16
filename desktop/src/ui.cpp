#include "ui.h"

#include <objbase.h>
#include <cstring>
#include <cmath>
#include <d2d1helper.h>

namespace atc {

namespace palette {
Color BG(0.024f, 0.031f, 0.078f);
Color ELEVATED(0.043f, 0.055f, 0.118f);
Color PANEL(0.067f, 0.078f, 0.165f);
Color PANEL_ALT(0.090f, 0.106f, 0.212f);
Color PANEL_SOFT(0.055f, 0.065f, 0.150f);
Color HOVER(0.125f, 0.145f, 0.267f);
Color DEEP(0.031f, 0.035f, 0.102f);
Color TOPBAR(0.035f, 0.043f, 0.100f);
Color TOOLBAR(0.027f, 0.034f, 0.082f);
Color CONTROL(0.090f, 0.100f, 0.200f);
Color FIELD(0.035f, 0.045f, 0.100f);
Color CARD(0.055f, 0.065f, 0.150f);
Color AVATAR(0.140f, 0.160f, 0.320f);
Color TEXT_COLOR(0.949f, 0.949f, 0.984f);
Color DIM(0.949f, 0.949f, 0.984f, 0.60f);
Color FAINT(0.949f, 0.949f, 0.984f, 0.36f);
Color BORDER(0.588f, 0.627f, 1.0f, 0.14f);
Color BORDER_STRONG(0.706f, 0.737f, 1.0f, 0.24f);
Color ACCENT(0.545f, 0.490f, 1.0f);
Color ACCENT_HOVER(0.660f, 0.610f, 1.0f);
Color CYAN(0.310f, 0.839f, 1.0f);
Color SUCCESS(0.310f, 0.902f, 0.702f);
Color WARNING(1.0f, 0.706f, 0.329f);
Color DANGER(1.0f, 0.373f, 0.427f);
Color MAP(0.0f, 0.0f, 0.0f);
Color LAND(0.231f, 0.247f, 0.271f);
Color LAND_EDGE(0.545f, 0.569f, 0.600f);
Color COAST(0.545f, 0.569f, 0.600f);
Color RING(0.470f, 0.745f, 1.0f, 0.13f);
Color RING_MAJOR(0.510f, 0.784f, 1.0f, 0.26f);
Color RING_LABEL(0.588f, 0.784f, 1.0f, 0.44f);
Color BOUNDARY(0.184f, 0.290f, 0.502f);
Color BOUNDARY_LABEL(0.518f, 0.651f, 0.878f, 0.74f);
Color MINIMUM(0.945f, 0.965f, 1.0f, 0.90f);
Color HALO(0.012f, 0.024f, 0.055f, 0.92f);

namespace {
int g_mode = (int)Theme::Full; // app calls apply(); installer/updater keep their original face
}

void apply(int value) {
    g_mode = std::clamp(value, 0, 4);
    const Theme theme = (Theme)g_mode;
    const bool transparent = theme == Theme::Transparent || theme == Theme::GoldTransparent;
    const bool cyan = theme == Theme::Cyan;
    const bool isGold = theme == Theme::Gold || theme == Theme::GoldTransparent;

    if (cyan) {
        BG = Color(0.004f, 0.031f, 0.043f);
        ELEVATED = Color(0.008f, 0.055f, 0.074f);
        PANEL = Color(0.012f, 0.082f, 0.106f);
        PANEL_ALT = Color(0.020f, 0.118f, 0.145f);
        PANEL_SOFT = Color(0.008f, 0.066f, 0.086f);
        HOVER = Color(0.028f, 0.153f, 0.184f);
        DEEP = Color(0.004f, 0.038f, 0.052f);
        TOPBAR = Color(0.006f, 0.047f, 0.062f);
        TOOLBAR = Color(0.004f, 0.036f, 0.049f);
        CONTROL = Color(0.016f, 0.096f, 0.118f);
        FIELD = Color(0.006f, 0.055f, 0.070f);
        CARD = Color(0.012f, 0.076f, 0.096f);
        AVATAR = Color(0.020f, 0.130f, 0.158f);
        TEXT_COLOR = Color(0.858f, 0.976f, 0.984f);
        DIM = Color(0.720f, 0.910f, 0.930f, 0.66f);
        FAINT = Color(0.620f, 0.840f, 0.870f, 0.40f);
        BORDER = Color(0.310f, 0.850f, 0.940f, 0.18f);
        BORDER_STRONG = Color(0.400f, 0.900f, 0.970f, 0.34f);
        ACCENT = Color(0.310f, 0.840f, 1.000f);
        ACCENT_HOVER = Color(0.450f, 0.900f, 1.000f);
        CYAN = Color(0.500f, 0.930f, 1.000f);
        SUCCESS = Color(0.310f, 0.902f, 0.702f);
        WARNING = Color(1.000f, 0.760f, 0.400f);
        DANGER = Color(1.000f, 0.400f, 0.450f);
        MAP = Color(0.004f, 0.031f, 0.043f);
        LAND = Color(0.024f, 0.137f, 0.164f);
        LAND_EDGE = Color(0.086f, 0.540f, 0.620f);
        COAST = LAND_EDGE;
        RING = Color(0.320f, 0.880f, 0.950f, 0.14f);
        RING_MAJOR = Color(0.360f, 0.900f, 0.970f, 0.28f);
        RING_LABEL = Color(0.500f, 0.740f, 1.0f, 0.44f);
        BOUNDARY = Color(0.184f, 0.290f, 0.502f);
        BOUNDARY_LABEL = Color(0.518f, 0.651f, 0.878f, 0.74f);
        MINIMUM = Color(0.945f, 0.965f, 1.0f, 0.90f);
        HALO = Color(0.012f, 0.024f, 0.055f, 0.92f);
    } else if (isGold) {
        BG = theme == Theme::Gold ? Color(0.043f, 0.033f, 0.016f) : Color(0.028f, 0.023f, 0.012f);
        ELEVATED = Color(0.070f, 0.055f, 0.027f, transparent ? 0.90f : 1.0f);
        PANEL = Color(0.094f, 0.074f, 0.034f, transparent ? 0.78f : 1.0f);
        PANEL_ALT = Color(0.128f, 0.101f, 0.046f, transparent ? 0.76f : 1.0f);
        PANEL_SOFT = Color(0.074f, 0.059f, 0.028f, transparent ? 0.72f : 1.0f);
        HOVER = Color(0.172f, 0.139f, 0.064f, transparent ? 0.80f : 1.0f);
        DEEP = Color(0.033f, 0.026f, 0.013f, transparent ? 0.86f : 1.0f);
        TOPBAR = Color(0.062f, 0.049f, 0.022f, transparent ? 0.92f : 1.0f);
        TOOLBAR = Color(0.047f, 0.037f, 0.017f, transparent ? 0.90f : 1.0f);
        CONTROL = Color(0.118f, 0.094f, 0.045f, transparent ? 0.82f : 1.0f);
        FIELD = Color(0.056f, 0.045f, 0.021f, transparent ? 0.80f : 1.0f);
        CARD = Color(0.082f, 0.064f, 0.029f, transparent ? 0.80f : 1.0f);
        AVATAR = Color(0.196f, 0.157f, 0.073f, transparent ? 0.88f : 1.0f);
        TEXT_COLOR = Color(0.972f, 0.937f, 0.835f);
        DIM = Color(0.941f, 0.890f, 0.750f, 0.68f);
        FAINT = Color(0.910f, 0.840f, 0.660f, 0.42f);
        BORDER = Color(0.831f, 0.686f, 0.216f, 0.22f);
        BORDER_STRONG = Color(0.950f, 0.820f, 0.420f, 0.40f);
        ACCENT = theme == Theme::Gold ? Color(0.831f, 0.686f, 0.216f) : Color(0.898f, 0.765f, 0.357f);
        ACCENT_HOVER = Color(0.976f, 0.890f, 0.600f);
        CYAN = Color(0.949f, 0.835f, 0.518f);
        SUCCESS = Color(0.596f, 0.890f, 0.620f);
        WARNING = Color(0.976f, 0.780f, 0.380f);
        DANGER = Color(0.976f, 0.427f, 0.400f);
        // Gold + gold-transparent map values exactly as public/style-gold.css.
        MAP = Color(0.0f, 0.0f, 0.0f);
        LAND = theme == Theme::Gold ? Color(0.165f, 0.129f, 0.078f) : Color(0.200f, 0.161f, 0.090f);
        LAND_EDGE = theme == Theme::Gold ? Color(0.722f, 0.604f, 0.325f) : Color(0.816f, 0.690f, 0.392f);
        COAST = LAND_EDGE;
        RING = theme == Theme::Gold ? Color(0.886f, 0.757f, 0.384f, 0.12f) : Color(0.953f, 0.859f, 0.529f, 0.11f);
        RING_MAJOR = theme == Theme::Gold ? Color(0.953f, 0.859f, 0.565f, 0.24f) : Color(0.953f, 0.859f, 0.565f, 0.23f);
        RING_LABEL = theme == Theme::Gold ? Color(0.953f, 0.859f, 0.565f, 0.50f) : Color(0.953f, 0.859f, 0.565f, 0.48f);
        BOUNDARY = theme == Theme::Gold ? Color(0.478f, 0.396f, 0.220f) : Color(0.502f, 0.416f, 0.224f);
        BOUNDARY_LABEL = theme == Theme::Gold ? Color(0.929f, 0.827f, 0.549f, 0.64f) : Color(0.953f, 0.859f, 0.565f, 0.68f);
        MINIMUM = Color(1.0f, 0.957f, 0.839f, 0.92f);
        HALO = theme == Theme::Gold ? Color(0.035f, 0.027f, 0.012f, 0.92f) : Color(0.031f, 0.024f, 0.012f, 0.86f);
    } else if (transparent) {
        // Transparent = true radar black. The sea is black, the land is a dark
        // green plate, the coast and rings are phosphor, and the panels are 1%
        // glass. This is the desktop twin of the website's transparent scope.
        BG = Color(0.0f, 0.0f, 0.0f);
        ELEVATED = Color(0.008f, 0.020f, 0.013f, 0.94f);
        PANEL = Color(0.008f, 0.035f, 0.020f, 0.72f);
        PANEL_ALT = Color(0.012f, 0.055f, 0.032f, 0.66f);
        PANEL_SOFT = Color(0.006f, 0.028f, 0.017f, 0.70f);
        HOVER = Color(0.020f, 0.080f, 0.044f, 0.66f);
        DEEP = Color(0.004f, 0.016f, 0.010f, 0.92f);
        TOPBAR = Color(0.004f, 0.018f, 0.011f, 0.88f);
        TOOLBAR = Color(0.003f, 0.014f, 0.009f, 0.88f);
        CONTROL = Color(0.012f, 0.050f, 0.028f, 0.82f);
        FIELD = Color(0.006f, 0.026f, 0.016f, 0.82f);
        CARD = Color(0.010f, 0.040f, 0.024f, 0.78f);
        AVATAR = Color(0.020f, 0.080f, 0.046f);
        TEXT_COLOR = Color(0.860f, 0.980f, 0.900f);
        DIM = Color(0.720f, 0.920f, 0.780f, 0.66f);
        FAINT = Color(0.620f, 0.820f, 0.680f, 0.40f);
        BORDER = Color(0.486f, 1.0f, 0.698f, 0.18f);
        BORDER_STRONG = Color(0.486f, 1.0f, 0.698f, 0.32f);
        ACCENT = Color(0.486f, 1.0f, 0.698f);
        ACCENT_HOVER = Color(0.600f, 1.0f, 0.780f);
        CYAN = Color(0.600f, 1.0f, 0.820f);
        SUCCESS = Color(0.490f, 0.950f, 0.660f);
        WARNING = Color(1.0f, 0.780f, 0.380f);
        DANGER = Color(1.0f, 0.420f, 0.420f);
        MAP = Color(0.0f, 0.0f, 0.0f);
        LAND = Color(0.039f, 0.082f, 0.063f);
        LAND_EDGE = Color(0.310f, 0.478f, 0.388f);
        COAST = LAND_EDGE;
        RING = Color(0.486f, 1.0f, 0.698f, 0.10f);
        RING_MAJOR = Color(0.486f, 1.0f, 0.698f, 0.20f);
        RING_LABEL = Color(0.486f, 1.0f, 0.698f, 0.55f);
        BOUNDARY = Color(0.176f, 0.290f, 0.239f);
        BOUNDARY_LABEL = Color(0.615f, 0.839f, 0.710f, 0.72f);
        MINIMUM = Color(0.900f, 1.0f, 0.940f, 0.92f);
        HALO = Color(0.0f, 0.031f, 0.020f, 0.90f);
    } else {
        BG = Color(0.024f, 0.031f, 0.078f);
        ELEVATED = Color(0.043f, 0.055f, 0.118f);
        PANEL = Color(0.067f, 0.078f, 0.165f, transparent ? 0.72f : 1.0f);
        PANEL_ALT = Color(0.090f, 0.106f, 0.212f, transparent ? 0.66f : 1.0f);
        PANEL_SOFT = Color(0.055f, 0.065f, 0.150f, transparent ? 0.70f : 1.0f);
        HOVER = Color(0.125f, 0.145f, 0.267f, transparent ? 0.66f : 1.0f);
        DEEP = Color(0.031f, 0.035f, 0.102f);
        TOPBAR = Color(0.035f, 0.043f, 0.100f);
        TOOLBAR = Color(0.027f, 0.034f, 0.082f);
        CONTROL = Color(0.090f, 0.100f, 0.200f);
        FIELD = Color(0.035f, 0.045f, 0.100f);
        CARD = Color(0.055f, 0.065f, 0.150f);
        AVATAR = Color(0.140f, 0.160f, 0.320f);
        TEXT_COLOR = Color(0.949f, 0.949f, 0.984f);
        DIM = Color(0.949f, 0.949f, 0.984f, 0.60f);
        FAINT = Color(0.949f, 0.949f, 0.984f, 0.36f);
        BORDER = Color(0.588f, 0.627f, 1.0f, 0.14f);
        BORDER_STRONG = Color(0.706f, 0.737f, 1.0f, 0.24f);
        ACCENT = Color(0.545f, 0.490f, 1.0f);
        ACCENT_HOVER = Color(0.660f, 0.610f, 1.0f);
        CYAN = Color(0.310f, 0.839f, 1.0f);
        SUCCESS = Color(0.310f, 0.902f, 0.702f);
        WARNING = Color(1.0f, 0.706f, 0.329f);
        DANGER = Color(1.0f, 0.373f, 0.427f);
        MAP = Color(0.0f, 0.0f, 0.0f);
        LAND = Color(0.231f, 0.247f, 0.271f);
        LAND_EDGE = Color(0.545f, 0.569f, 0.600f);
        COAST = LAND_EDGE;
        RING = Color(0.470f, 0.745f, 1.0f, 0.13f);
        RING_MAJOR = Color(0.510f, 0.784f, 1.0f, 0.26f);
        RING_LABEL = Color(0.588f, 0.784f, 1.0f, 0.44f);
        BOUNDARY = Color(0.184f, 0.290f, 0.502f);
        BOUNDARY_LABEL = Color(0.518f, 0.651f, 0.878f, 0.74f);
        MINIMUM = Color(0.945f, 0.965f, 1.0f, 0.90f);
        HALO = Color(0.012f, 0.024f, 0.055f, 0.92f);
    }
}

void applySurface(int value, Surface surface) {
    // Text, accents and type come from the global theme; this call only
    // repaints the surface plate, exactly like a data-surface-* attribute.
    const Theme theme = (Theme)std::clamp(value, 0, 4);
    const bool transparent = theme == Theme::Transparent;
    const bool cyan = theme == Theme::Cyan;
    const bool gold = theme == Theme::Gold;
    const bool goldTransparent = theme == Theme::GoldTransparent;
    const Color clear(0.0f, 0.0f, 0.0f, 0.0f);

    if (surface == Surface::Chat) {
        if (transparent) {
            PANEL = Color(0.0078f, 0.0549f, 0.0353f, 0.01f);
            PANEL_ALT = clear;
            DEEP = Color(0.0118f, 0.0627f, 0.0392f, 0.01f);
            FIELD = DEEP;
            BORDER = Color(1.0f, 1.0f, 1.0f, 0.20f);
            BORDER_STRONG = Color(1.0f, 1.0f, 1.0f, 0.34f);
            HOVER = ACCENT.withAlpha(0.12f);
        } else if (cyan) {
            PANEL = Color(0.0118f, 0.0824f, 0.1059f);
            PANEL_ALT = clear;
            DEEP = Color(0.0157f, 0.1137f, 0.1412f);
            FIELD = DEEP;
            BORDER = Color(0.0431f, 0.2627f, 0.3137f);
            BORDER_STRONG = Color(0.0431f, 0.3373f, 0.3882f);
        } else if (gold) {
            PANEL = Color(0.0902f, 0.0667f, 0.0275f);
            PANEL_ALT = clear;
            DEEP = Color(0.0510f, 0.0353f, 0.0118f);
            FIELD = DEEP;
            BORDER = Color(0.8314f, 0.6863f, 0.2157f, 0.22f);
            BORDER_STRONG = Color(0.8314f, 0.6863f, 0.2157f, 0.42f);
        } else if (goldTransparent) {
            PANEL = Color(0.0784f, 0.0588f, 0.0235f, 0.08f);
            PANEL_ALT = clear;
            DEEP = Color(0.0392f, 0.0275f, 0.0118f, 0.10f);
            FIELD = DEEP;
            BORDER = Color(0.9529f, 0.8588f, 0.5647f, 0.22f);
            BORDER_STRONG = Color(0.9529f, 0.8588f, 0.5647f, 0.40f);
            HOVER = ACCENT.withAlpha(0.14f);
        }
    } else if (surface == Surface::Boards) {
        if (transparent) {
            PANEL = Color(0.0078f, 0.0549f, 0.0353f, 0.01f);
            PANEL_ALT = clear;
            DEEP = clear;
            CARD = clear;
            BORDER = Color(1.0f, 1.0f, 1.0f, 0.20f);
            BORDER_STRONG = Color(1.0f, 1.0f, 1.0f, 0.34f);
        } else if (cyan) {
            PANEL = Color(0.0118f, 0.0824f, 0.1059f);
            PANEL_ALT = clear;
            DEEP = clear;
            CARD = clear;
            BORDER = Color(0.0431f, 0.2627f, 0.3137f);
            BORDER_STRONG = Color(0.0431f, 0.3373f, 0.3882f);
        } else if (gold) {
            PANEL = Color(0.0902f, 0.0667f, 0.0275f);
            PANEL_ALT = clear;
            DEEP = clear;
            CARD = clear;
            BORDER = Color(0.8314f, 0.6863f, 0.2157f, 0.20f);
            BORDER_STRONG = Color(0.8314f, 0.6863f, 0.2157f, 0.42f);
        } else if (goldTransparent) {
            PANEL = Color(0.0784f, 0.0588f, 0.0235f, 0.08f);
            PANEL_ALT = clear;
            DEEP = clear;
            CARD = clear;
            BORDER = Color(0.9529f, 0.8588f, 0.5647f, 0.22f);
            BORDER_STRONG = Color(0.9529f, 0.8588f, 0.5647f, 0.38f);
        }
    } else if (surface == Surface::Toasts) {
        if (theme == Theme::Full) {
            // .scope-toast base: rgba(12,16,24,.92) with a white glass edge.
            CARD = Color(0.0471f, 0.0627f, 0.0941f, 0.92f);
            BORDER = Color(1.0f, 1.0f, 1.0f, 0.16f);
            BORDER_STRONG = BORDER;
        } else if (transparent) {
            CARD = Color(0.0039f, 0.0471f, 0.0275f, 0.01f);
            BORDER = Color(1.0f, 1.0f, 1.0f, 0.24f);
            BORDER_STRONG = BORDER;
        } else if (cyan) {
            CARD = Color(0.0157f, 0.1020f, 0.1255f);
            BORDER = Color(0.0510f, 0.3333f, 0.3843f);
            BORDER_STRONG = BORDER;
        } else if (gold) {
            CARD = Color(0.0902f, 0.0667f, 0.0275f);
            BORDER = Color(0.8314f, 0.6863f, 0.2157f, 0.44f);
            BORDER_STRONG = BORDER;
        } else if (goldTransparent) {
            CARD = Color(0.0667f, 0.0510f, 0.0196f, 0.08f);
            BORDER = Color(0.9529f, 0.8588f, 0.5647f, 0.40f);
            BORDER_STRONG = BORDER;
        }
    }
}

int mode() { return g_mode; }
bool gold() { return g_mode == (int)Theme::Gold || g_mode == (int)Theme::GoldTransparent; }
const wchar_t* uiFont() { return gold() ? L"Georgia" : L"Segoe UI"; }
const wchar_t* headingFont() { return gold() ? L"Georgia" : L"Segoe UI"; }
const wchar_t* brandFont() { return gold() ? L"Segoe Print" : L"Segoe UI"; }
} // namespace palette

Color Color::hex(const char* value, float alpha) {
    if (!value) return Color(1, 1, 1, alpha);
    std::string text(value);
    if (!text.empty() && text[0] == '#') text.erase(text.begin());
    if (text.size() != 6) return Color(1, 1, 1, alpha);
    auto channel = [&](int index) -> float {
        int channelValue = 0;
        for (int i = index; i < index + 2; ++i) {
            const unsigned char c = (unsigned char)text[(size_t)i];
            int digit = -1;
            if (c >= '0' && c <= '9') digit = c - '0';
            else if (c >= 'a' && c <= 'f') digit = c - 'a' + 10;
            else if (c >= 'A' && c <= 'F') digit = c - 'A' + 10;
            if (digit < 0) return 0.0f;
            channelValue = channelValue * 16 + digit;
        }
        return (float)channelValue / 255.0f;
    };
    return Color(channel(0), channel(2), channel(4), alpha);
}

bool Ui::init(HWND hwnd) {
    m_hwnd = hwnd;
    if (FAILED(D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, &m_factory))) return false;
    if (FAILED(DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED, __uuidof(IDWriteFactory),
                                   reinterpret_cast<IUnknown**>(&m_dwrite)))) {
        return false;
    }
    CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER,
                     IID_IWICImagingFactory, reinterpret_cast<void**>(&m_wic));
    RECT client{};
    GetClientRect(hwnd, &client);
    resize((UINT)(client.right - client.left), (UINT)(client.bottom - client.top));
    // The original logo is embedded in every desktop executable as RCDATA 2.
    // Loading it here keeps the mark independent of the working directory.
    loadLogoResource(2);
    return m_target != nullptr;
}

void Ui::shutdown() {
    for (auto& [key, brush] : m_brushes) if (brush) brush->Release();
    m_brushes.clear();
    for (auto& [key, layout] : m_layouts) if (layout) layout->Release();
    m_layouts.clear();
    m_textWidths.clear();
    for (auto& [key, format] : m_formats) if (format) format->Release();
    m_formats.clear();
    // A preloaded logo is owned by m_images; releasing it separately would be
    // a double release. Resource-loaded logos are not in that map.
    if (!m_logoPath.empty()) m_logo = nullptr;
    // loadBitmap caches a null for a file that failed to decode. Releasing
    // that null crashed at shutdown, so guard every cached image.
    for (auto& [key, bitmap] : m_images) if (bitmap) bitmap->Release();
    m_images.clear();
    for (auto& [key, shape] : m_shapes) shape->Release();
    m_shapes.clear();
    if (m_logo) { m_logo->Release(); m_logo = nullptr; }
    if (m_map) { m_map->Release(); m_map = nullptr; }
    if (m_brush) { m_brush->Release(); m_brush = nullptr; }
    if (m_target) { m_target->Release(); m_target = nullptr; }
    if (m_wic) { m_wic->Release(); m_wic = nullptr; }
    if (m_dwrite) { m_dwrite->Release(); m_dwrite = nullptr; }
    if (m_factory) { m_factory->Release(); m_factory = nullptr; }
}

void Ui::resize(UINT width, UINT height) {
    m_pixelWidth = width ? width : 1;
    m_pixelHeight = height ? height : 1;
    float scale = 1.0f;
    if (m_hwnd) {
        UINT dpi = GetDpiForWindow(m_hwnd);
        if (dpi == 0) dpi = 96;
        scale = (float)dpi / 96.0f;
    }
    m_scale = scale > 0.0f ? scale : 1.0f;
    // Layout and type stay in CSS-like DIPs. The render target is sized in
    // physical pixels and carries the monitor DPI, so 11.2 px of settings text
    // stays 11.2 CSS px at 100%, 125% and 150% instead of shrinking as Windows
    // scaling increases.
    m_width = (UINT)std::max(1.0f, std::round((float)m_pixelWidth / m_scale));
    m_height = (UINT)std::max(1.0f, std::round((float)m_pixelHeight / m_scale));
    if (!m_factory) return;
    if (!m_target) {
        D2D1_RENDER_TARGET_PROPERTIES props = D2D1::RenderTargetProperties();
        props.dpiX = 96.0f * m_scale;
        props.dpiY = 96.0f * m_scale;
        D2D1_HWND_RENDER_TARGET_PROPERTIES hwndProps =
            D2D1::HwndRenderTargetProperties(m_hwnd, D2D1::SizeU(m_pixelWidth, m_pixelHeight),
                                             D2D1_PRESENT_OPTIONS_IMMEDIATELY);
        m_factory->CreateHwndRenderTarget(props, hwndProps, &m_target);
    } else {
        m_target->SetDpi(96.0f * m_scale, 96.0f * m_scale);
        m_target->Resize(D2D1::SizeU(m_pixelWidth, m_pixelHeight));
    }
}

bool Ui::begin() {
    if (!m_target) return false;
    m_target->BeginDraw();
    m_target->SetTransform(D2D1::Matrix3x2F::Identity());
    return true;
}

void Ui::end() {
    if (!m_target) return;
    HRESULT hr = m_target->EndDraw();
    if (hr == D2DERR_RECREATE_TARGET) {
        // A lost device invalidates every brush and bitmap created against it.
        // Releasing only the render target left dangling cached resources in
        // the maps, so the first draw after a remote-desktop switch or driver
        // reset reused dead objects. Drop the device-dependent caches, then
        // rebuild the target and reload the embedded logo.
        for (auto& [key, brush] : m_brushes) if (brush) brush->Release();
        m_brushes.clear();
        if (!m_logoPath.empty()) m_logo = nullptr;
        for (auto& [key, bitmap] : m_images) if (bitmap) bitmap->Release();
        m_images.clear();
        if (m_logo) { m_logo->Release(); m_logo = nullptr; }
        if (m_map) { m_map->Release(); m_map = nullptr; }
        if (m_brush) { m_brush->Release(); m_brush = nullptr; }
        m_target->Release();
        m_target = nullptr;
        resize(m_pixelWidth, m_pixelHeight);
        if (!m_logoPath.empty()) preloadLogo(m_logoPath);
        else loadLogoResource(2);
    }
}

void Ui::clear(Color color) {
    if (m_target) m_target->Clear(color.d2d());
}

ID2D1SolidColorBrush* Ui::brush(Color color) {
    if (!m_target) return nullptr;
    uint32_t key = ((uint32_t)(color.a * 255) << 24) | ((uint32_t)(color.r * 255) << 16) |
                   ((uint32_t)(color.g * 255) << 8) | (uint32_t)(color.b * 255);
    auto found = m_brushes.find(key);
    if (found != m_brushes.end()) {
        return found->second;
    }
    ID2D1SolidColorBrush* created = nullptr;
    m_target->CreateSolidColorBrush(color.d2d(), &created);
    if (created) m_brushes[key] = created;
    return created;
}

void Ui::fill(Rect rect, Color color, float radius) {
    auto b = brush(color);
    if (!b || !rect.valid()) return;
    if (radius <= 0.1f) {
        m_target->FillRectangle(D2D1::RectF(rect.x, rect.y, rect.right(), rect.bottom()), b);
    } else {
        float r = std::min({radius, rect.w * 0.5f, rect.h * 0.5f});
        m_target->FillRoundedRectangle(D2D1::RoundedRect(D2D1::RectF(rect.x, rect.y, rect.right(), rect.bottom()), r, r), b);
    }
}

void Ui::stroke(Rect rect, Color color, float width, float radius) {
    auto b = brush(color);
    if (!b || !rect.valid()) return;
    if (radius <= 0.1f) {
        m_target->DrawRectangle(D2D1::RectF(rect.x + 0.5f, rect.y + 0.5f, rect.right() - 0.5f, rect.bottom() - 0.5f), b, width);
    } else {
        float r = std::min({radius, rect.w * 0.5f, rect.h * 0.5f});
        m_target->DrawRoundedRectangle(D2D1::RoundedRect(D2D1::RectF(rect.x + 0.5f, rect.y + 0.5f, rect.right() - 0.5f, rect.bottom() - 0.5f), r, r), b, width);
    }
}

void Ui::line(float x1, float y1, float x2, float y2, Color color, float width) {
    auto b = brush(color);
    if (b) m_target->DrawLine(D2D1::Point2F(x1, y1), D2D1::Point2F(x2, y2), b, width);
}

void Ui::circle(float cx, float cy, float radius, Color color, bool filled, float width) {
    auto b = brush(color);
    if (!b) return;
    auto ellipse = D2D1::Ellipse(D2D1::Point2F(cx, cy), radius, radius);
    if (filled) m_target->FillEllipse(ellipse, b);
    else m_target->DrawEllipse(ellipse, b, width);
}

void Ui::triangle(float x1, float y1, float x2, float y2, float x3, float y3, Color color, bool filled, float width) {
    if (!m_factory) return;
    ID2D1PathGeometry* geometry = nullptr;
    if (FAILED(m_factory->CreatePathGeometry(&geometry)) || !geometry) return;
    ID2D1GeometrySink* sink = nullptr;
    if (FAILED(geometry->Open(&sink))) { geometry->Release(); return; }
    sink->BeginFigure(D2D1::Point2F(x1, y1), D2D1_FIGURE_BEGIN_FILLED);
    sink->AddLine(D2D1::Point2F(x2, y2));
    sink->AddLine(D2D1::Point2F(x3, y3));
    sink->EndFigure(D2D1_FIGURE_END_CLOSED);
    sink->Close();
    auto b = brush(color);
    if (b) {
        if (filled) m_target->FillGeometry(geometry, b);
        else m_target->DrawGeometry(geometry, b, width);
    }
    sink->Release();
    geometry->Release();
}

void Ui::gradient(Rect rect, Color top, Color bottom, float radius) {
    if (!m_target) return;
    D2D1_GRADIENT_STOP stops[2]{};
    stops[0].position = 0.0f;
    stops[0].color = top.d2d();
    stops[1].position = 1.0f;
    stops[1].color = bottom.d2d();
    ID2D1GradientStopCollection* collection = nullptr;
    if (FAILED(m_target->CreateGradientStopCollection(stops, 2, &collection)) || !collection) return;
    ID2D1LinearGradientBrush* gradientBrush = nullptr;
    D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES props{};
    props.startPoint = D2D1::Point2F(rect.x, rect.y);
    props.endPoint = D2D1::Point2F(rect.x, rect.bottom());
    if (SUCCEEDED(m_target->CreateLinearGradientBrush(props, collection, &gradientBrush)) && gradientBrush) {
        if (radius <= 0.1f) {
            m_target->FillRectangle(D2D1::RectF(rect.x, rect.y, rect.right(), rect.bottom()), gradientBrush);
        } else {
            float r = std::min({radius, rect.w * 0.5f, rect.h * 0.5f});
            m_target->FillRoundedRectangle(D2D1::RoundedRect(D2D1::RectF(rect.x, rect.y, rect.right(), rect.bottom()), r, r), gradientBrush);
        }
        gradientBrush->Release();
    }
    collection->Release();
}

std::wstring Ui::formatKey(float size, bool bold, bool mono, Align align, Align vertical, bool wrap,
                           const wchar_t* family) const {
    const wchar_t* chosen = family && *family ? family : palette::uiFont();
    // mono is a contract, not a theme suggestion: every scope data block and
    // readout asks for it. The gold theme used to leave those in Georgia,
    // which is what made aircraft tags and the HDG line hard to read.
    if (mono) chosen = L"Consolas";
    return std::to_wstring((int)(size * 10)) + L"|" + (bold ? L"1" : L"0") +
        (mono ? L"1" : L"0") + std::to_wstring((int)align) + L"|" + std::to_wstring((int)vertical) +
        (wrap ? L"1" : L"0") + L"|" + chosen;
}

IDWriteTextFormat* Ui::format(float size, bool bold, bool mono, Align align, Align vertical, bool wrap,
                              const wchar_t* family) {
    const wchar_t* chosen = family && *family ? family : palette::uiFont();
    if (mono) chosen = L"Consolas";
    const std::wstring key = formatKey(size, bold, mono, align, vertical, wrap, family);
    auto found = m_formats.find(key);
    if (found != m_formats.end()) return found->second;
    IDWriteTextFormat* created = nullptr;
    if (FAILED(m_dwrite->CreateTextFormat(chosen, nullptr,
                                          bold ? DWRITE_FONT_WEIGHT_SEMI_BOLD : DWRITE_FONT_WEIGHT_NORMAL,
                                          DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL,
                                          size, L"en-us", &created))) {
        return nullptr;
    }
    created->SetTextAlignment(align == Align::Center ? DWRITE_TEXT_ALIGNMENT_CENTER
                              : align == Align::Trailing ? DWRITE_TEXT_ALIGNMENT_TRAILING
                                                          : DWRITE_TEXT_ALIGNMENT_LEADING);
    created->SetParagraphAlignment(vertical == Align::Center ? DWRITE_PARAGRAPH_ALIGNMENT_CENTER
                                   : vertical == Align::Trailing ? DWRITE_PARAGRAPH_ALIGNMENT_FAR
                                                                  : DWRITE_PARAGRAPH_ALIGNMENT_NEAR);
    created->SetWordWrapping(wrap ? DWRITE_WORD_WRAPPING_WRAP : DWRITE_WORD_WRAPPING_NO_WRAP);
    m_formats[key] = created;
    return created;
}

IDWriteTextLayout* Ui::layoutFor(const std::wstring& value, float size, bool bold, bool mono, Align align,
                                 Align vertical, bool wrap, const wchar_t* family,
                                 float maxWidth, float maxHeight) {
    if (!m_dwrite || value.empty()) return nullptr;
    const int w10 = std::max(1, (int)std::lround(maxWidth * 10.0f));
    const int h10 = std::max(1, (int)std::lround(maxHeight * 10.0f));
    std::wstring key = formatKey(size, bold, mono, align, vertical, wrap, family) + L"|" +
        std::to_wstring(w10) + L"x" + std::to_wstring(h10) + L"|" + value;
    auto found = m_layouts.find(key);
    if (found != m_layouts.end()) return found->second;
    IDWriteTextFormat* fmt = format(size, bold, mono, align, vertical, wrap, family);
    if (!fmt) return nullptr;
    if (m_layouts.size() >= 6000) {
        for (auto& [oldKey, layout] : m_layouts) if (layout) layout->Release();
        m_layouts.clear();
    }
    IDWriteTextLayout* layout = nullptr;
    if (FAILED(m_dwrite->CreateTextLayout(value.c_str(), (UINT32)value.size(), fmt,
                                          (float)w10 / 10.0f, (float)h10 / 10.0f, &layout))) {
        return nullptr;
    }
    m_layouts[key] = layout;
    return layout;
}

void Ui::text(Rect rect, const std::wstring& value, Color color, float size, bool bold,
              Align align, bool mono, bool wrap, Align vertical, const wchar_t* family) {
    if (!m_target || value.empty() || !rect.valid()) return;
    auto layout = layoutFor(value, size, bold, mono, align, vertical, wrap, family, rect.w, rect.h);
    if (!layout) return;
    auto b = brush(color);
    if (!b) return;
    m_target->DrawTextLayout(D2D1::Point2F(rect.x, rect.y), layout, b, D2D1_DRAW_TEXT_OPTIONS_CLIP);
}

float Ui::textWidth(const std::wstring& value, float size, bool bold, bool mono) {
    if (!m_dwrite || value.empty()) return 0;
    const std::wstring key = formatKey(size, bold, mono, Align::Leading, Align::Leading, false, nullptr) + L"|" + value;
    auto cached = m_textWidths.find(key);
    if (cached != m_textWidths.end()) return cached->second;
    IDWriteTextFormat* fmt = format(size, bold, mono, Align::Leading, Align::Leading, false, nullptr);
    IDWriteTextLayout* layout = nullptr;
    float width = 0.0f;
    if (fmt && SUCCEEDED(m_dwrite->CreateTextLayout(value.c_str(), (UINT32)value.size(), fmt, 4096, 80, &layout)) && layout) {
        DWRITE_TEXT_METRICS metrics{};
        layout->GetMetrics(&metrics);
        width = metrics.widthIncludingTrailingWhitespace;
        layout->Release();
    }
    if (m_textWidths.size() >= 8000) m_textWidths.clear();
    m_textWidths[key] = width;
    return width;
}

std::wstring Ui::ellipsis(const std::wstring& value, float maxWidth, float size,
                          bool bold, bool mono) {
    if (value.empty() || maxWidth <= 0.0f) return {};
    if (textWidth(value, size, bold, mono) <= maxWidth) return value;
    const std::wstring suffix = L"\u2026";
    if (textWidth(suffix, size, bold, mono) > maxWidth) return {};
    size_t low = 0, high = value.size();
    while (low < high) {
        size_t mid = (low + high + 1) / 2;
        // Do not cut between a surrogate pair (Windows wchar_t is UTF-16).
        if (mid > 0 && mid < value.size() &&
            value[mid - 1] >= 0xD800 && value[mid - 1] <= 0xDBFF) {
            --mid;
        }
        std::wstring candidate = value.substr(0, mid) + suffix;
        if (textWidth(candidate, size, bold, mono) <= maxWidth) low = mid;
        else high = mid > 0 ? mid - 1 : 0;
    }
    if (low == 0) return suffix;
    return value.substr(0, low) + suffix;
}

float Ui::textHeight(const std::wstring& value, float maxWidth, float size,
                     bool bold, bool mono, bool wrap) {
    if (!m_dwrite || value.empty()) return 0;
    IDWriteTextFormat* fmt = format(size, bold, mono, Align::Leading, Align::Leading, wrap, nullptr);
    IDWriteTextLayout* layout = nullptr;
    if (!fmt || FAILED(m_dwrite->CreateTextLayout(value.c_str(), (UINT32)value.size(), fmt,
                                                   std::max(1.0f, maxWidth), 4096, &layout))) {
        return 0;
    }
    DWRITE_TEXT_METRICS metrics{};
    layout->GetMetrics(&metrics);
    layout->Release();
    return metrics.height;
}

ID2D1Bitmap* Ui::loadBitmap(const std::wstring& file) {
    if (file.empty() || !m_wic || !m_target) return nullptr;
    auto found = m_images.find(file);
    if (found != m_images.end()) return found->second;
    IWICBitmapDecoder* decoder = nullptr;
    if (FAILED(m_wic->CreateDecoderFromFilename(file.c_str(), nullptr, GENERIC_READ,
                                                WICDecodeMetadataCacheOnDemand, &decoder)) || !decoder) {
        m_images[file] = nullptr;
        return nullptr;
    }
    IWICBitmapFrameDecode* frame = nullptr;
    IWICBitmapFlipRotator* rotator = nullptr;
    IWICFormatConverter* converter = nullptr;
    ID2D1Bitmap* bitmap = nullptr;
    if (SUCCEEDED(decoder->GetFrame(0, &frame)) && frame) {
        // Browsers apply the EXIF orientation of a JPEG; WIC does not. Some
        // airline logos are stored as JPEGs with orientation 6 or 8, which is
        // why a few badges appeared rotated by 90 degrees in the app while the
        // website showed them upright. Rotate the decoded frame to match.
        IWICBitmapSource* source = frame;
        UINT orientation = 1;
        IWICMetadataQueryReader* reader = nullptr;
        if (SUCCEEDED(frame->GetMetadataQueryReader(&reader)) && reader) {
            PROPVARIANT value{};
            if (SUCCEEDED(reader->GetMetadataByName(L"/app1/ifd/{ushort=274}", &value)) &&
                value.vt == VT_UI2) {
                orientation = value.uiVal;
            }
            reader->Release();
        }
        WICBitmapTransformOptions transform = WICBitmapTransformRotate0;
        if (orientation == 3) transform = WICBitmapTransformRotate180;
        else if (orientation == 6) transform = WICBitmapTransformRotate90;
        else if (orientation == 8) transform = WICBitmapTransformRotate270;
        if (transform != WICBitmapTransformRotate0 &&
            SUCCEEDED(m_wic->CreateBitmapFlipRotator(&rotator)) && rotator &&
            SUCCEEDED(rotator->Initialize(frame, transform))) {
            source = rotator;
        }
        if (SUCCEEDED(m_wic->CreateFormatConverter(&converter)) && converter &&
            SUCCEEDED(converter->Initialize(source, GUID_WICPixelFormat32bppPBGRA,
                                            WICBitmapDitherTypeNone, nullptr, 0.0,
                                            WICBitmapPaletteTypeCustom))) {
            m_target->CreateBitmapFromWicBitmap(converter, nullptr, &bitmap);
        }
    }
    if (converter) converter->Release();
    if (rotator) rotator->Release();
    if (frame) frame->Release();
    decoder->Release();
    m_images[file] = bitmap;
    return bitmap;
}

void Ui::preloadLogo(const std::wstring& file) {
    if (m_logoPath != file) {
        // A file-backed logo is owned by m_images and must not be released
        // here: doing so would leave a dangling pointer in that cache and a
        // double release at shutdown. A resource logo (m_logoPath empty) is
        // not in m_images, so it is released directly.
        if (!m_logoPath.empty()) m_logo = nullptr;
        else if (m_logo) { m_logo->Release(); m_logo = nullptr; }
    }
    m_logoPath = file;
    m_logo = loadBitmap(file);
}

ID2D1Bitmap* Ui::loadResourceBitmap(int id) {
    if (!m_wic || !m_target) return nullptr;
    HRSRC resource = FindResourceW(nullptr, MAKEINTRESOURCEW(id), RT_RCDATA);
    if (!resource) return nullptr;
    DWORD size = SizeofResource(nullptr, resource);
    HGLOBAL loaded = LoadResource(nullptr, resource);
    const void* data = loaded ? LockResource(loaded) : nullptr;
    if (!size || !data) return nullptr;

    HGLOBAL memory = GlobalAlloc(GMEM_MOVEABLE, size);
    if (!memory) return nullptr;
    void* target = GlobalLock(memory);
    if (!target) {
        GlobalFree(memory);
        return nullptr;
    }
    memcpy(target, data, size);
    GlobalUnlock(memory);

    IStream* stream = nullptr;
    if (FAILED(CreateStreamOnHGlobal(memory, TRUE, &stream)) || !stream) {
        GlobalFree(memory);
        return nullptr;
    }
    IWICBitmapDecoder* decoder = nullptr;
    IWICBitmapFrameDecode* frame = nullptr;
    IWICFormatConverter* converter = nullptr;
    ID2D1Bitmap* bitmap = nullptr;
    if (SUCCEEDED(m_wic->CreateDecoderFromStream(stream, nullptr,
                                                 WICDecodeMetadataCacheOnDemand, &decoder)) && decoder &&
        SUCCEEDED(decoder->GetFrame(0, &frame)) && frame &&
        SUCCEEDED(m_wic->CreateFormatConverter(&converter)) && converter &&
        SUCCEEDED(converter->Initialize(frame, GUID_WICPixelFormat32bppPBGRA,
                                        WICBitmapDitherTypeNone, nullptr, 0.0,
                                        WICBitmapPaletteTypeCustom))) {
        m_target->CreateBitmapFromWicBitmap(converter, nullptr, &bitmap);
    }
    if (converter) converter->Release();
    if (frame) frame->Release();
    if (decoder) decoder->Release();
    stream->Release();
    return bitmap;
}

bool Ui::loadLogoResource(int id) {
    if (!m_wic || !m_target || m_logo) return m_logo != nullptr;
    m_logo = loadResourceBitmap(id);
    return m_logo != nullptr;
}

void Ui::map(Rect rect, float opacity) {
    if (!m_target) return;
    if (!m_map) m_map = loadResourceBitmap(3);
    if (!m_map) return;
    m_target->DrawBitmap(m_map, D2D1::RectF(rect.x, rect.y, rect.right(), rect.bottom()),
                         opacity, D2D1_BITMAP_INTERPOLATION_MODE_LINEAR);
}

void Ui::world(float scale, float originX, float originY) {
    if (!m_target || scale <= 0) return;
    m_worldScale = scale;
    m_target->SetTransform(D2D1::Matrix3x2F::Scale(scale, scale) *
                           D2D1::Matrix3x2F::Translation(originX, originY));
}

void Ui::worldRotated(float scale, float angleDegrees, float worldCenterX, float worldCenterY,
                      float screenCenterX, float screenCenterY) {
    if (!m_target || scale <= 0) return;
    m_worldScale = scale;
    // world -> translate(-center) -> scale -> rotate -> translate(screen center)
    m_target->SetTransform(
        D2D1::Matrix3x2F::Translation(-worldCenterX, -worldCenterY) *
        D2D1::Matrix3x2F::Scale(scale, scale) *
        D2D1::Matrix3x2F::Rotation(angleDegrees) *
        D2D1::Matrix3x2F::Translation(screenCenterX, screenCenterY));
}

void Ui::worldEnd() {
    m_worldScale = 1.0f;
    if (m_target) m_target->SetTransform(D2D1::Matrix3x2F::Identity());
}

void Ui::worldShape(int key, const void* points, int count, bool closed,
                    Color fill, Color stroke, float strokePx) {
    if (!m_target || !m_factory || !points || count < 2) return;
    ID2D1PathGeometry* geometry = nullptr;
    auto found = m_shapes.find(key);
    if (found != m_shapes.end()) {
        geometry = found->second;
    } else {
        if (FAILED(m_factory->CreatePathGeometry(&geometry)) || !geometry) return;
        ID2D1GeometrySink* sink = nullptr;
        if (FAILED(geometry->Open(&sink)) || !sink) { geometry->Release(); return; }
        // SVG fills use the nonzero rule. Direct2D defaults to alternate, which
        // turns a self-intersecting planform into see-through holes.
        sink->SetFillMode(D2D1_FILL_MODE_WINDING);
        const float* xy = static_cast<const float*>(points);
        sink->BeginFigure(D2D1::Point2F(xy[0], xy[1]), D2D1_FIGURE_BEGIN_FILLED);
        for (int i = 1; i < count; ++i) sink->AddLine(D2D1::Point2F(xy[i * 2], xy[i * 2 + 1]));
        sink->EndFigure(closed ? D2D1_FIGURE_END_CLOSED : D2D1_FIGURE_END_OPEN);
        sink->Close();
        sink->Release();
        m_shapes[key] = geometry;
    }
    if (fill.a > 0.0f) {
        auto b = brush(fill);
        if (b) m_target->FillGeometry(geometry, b);
    }
    if (stroke.a > 0.0f && strokePx > 0.0f) {
        auto b = brush(stroke);
        if (b) m_target->DrawGeometry(geometry, b, strokePx / std::max(0.0001f, m_worldScale));
    }
}

void Ui::glyph(int key, const void* points, int count, float scale, float ox, float oy,
               float angleDegrees, Color fill, Color stroke, float strokePx) {
    if (!m_target || !m_factory || !points || count < 3) return;
    ID2D1PathGeometry* geometry = nullptr;
    auto found = m_shapes.find(key);
    if (found != m_shapes.end()) {
        geometry = found->second;
    } else {
        if (FAILED(m_factory->CreatePathGeometry(&geometry)) || !geometry) return;
        ID2D1GeometrySink* sink = nullptr;
        if (FAILED(geometry->Open(&sink)) || !sink) { geometry->Release(); return; }
        // Match the website's nonzero fill so no part of a planform is a hole.
        sink->SetFillMode(D2D1_FILL_MODE_WINDING);
        const float* xy = static_cast<const float*>(points);
        sink->BeginFigure(D2D1::Point2F(xy[0], xy[1]), D2D1_FIGURE_BEGIN_FILLED);
        for (int i = 1; i < count; ++i) sink->AddLine(D2D1::Point2F(xy[i * 2], xy[i * 2 + 1]));
        sink->EndFigure(D2D1_FIGURE_END_CLOSED);
        sink->Close();
        sink->Release();
        m_shapes[key] = geometry;
    }
    m_target->SetTransform(D2D1::Matrix3x2F::Scale(scale, scale) *
                           D2D1::Matrix3x2F::Rotation(angleDegrees) *
                           D2D1::Matrix3x2F::Translation(ox, oy));
    if (fill.a > 0.0f) {
        auto b = brush(fill);
        if (b) m_target->FillGeometry(geometry, b);
    }
    if (stroke.a > 0.0f && strokePx > 0.0f) {
        auto b = brush(stroke);
        if (b) m_target->DrawGeometry(geometry, b, strokePx / std::max(0.0001f, scale));
    }
    m_target->SetTransform(D2D1::Matrix3x2F::Identity());
}

void Ui::textRotated(float x, float y, const std::wstring& value, Color color, float size,
                     float angleDegrees, bool mono) {
    if (!m_target || value.empty()) return;
    auto layout = layoutFor(value, size, false, mono, Align::Leading, Align::Leading, false, nullptr,
                            420.0f, size * 2.22f);
    if (!layout) return;
    m_target->SetTransform(D2D1::Matrix3x2F::Rotation(angleDegrees) *
                           D2D1::Matrix3x2F::Translation(x, y));
    auto b = brush(color);
    if (b) m_target->DrawTextLayout(D2D1::Point2F(0, -size * 0.82f), layout, b, D2D1_DRAW_TEXT_OPTIONS_CLIP);
    m_target->SetTransform(D2D1::Matrix3x2F::Identity());
}

void Ui::textOutlined(Rect rect, const std::wstring& value, Color color, float size,
                      Color halo, bool bold, bool mono, Align align) {
    if (!m_target || value.empty() || !rect.valid()) return;
    // .aircraft-label has paint-order: stroke fill and stroke-width: 0.15em.
    // SVG centres that stroke on the glyph, so the visible outside halo is
    // half of it; eight offset copies reproduce exactly that outer half.
    // Look the layout up once for all nine draws.
    auto layout = layoutFor(value, size, bold, mono, align, Align::Leading, false, nullptr, rect.w, rect.h);
    if (!layout) return;
    constexpr float kHaloEm = 0.15f;
    const float o = std::max(0.9f, size * kHaloEm * 0.5f);
    auto haloBrush = brush(halo);
    if (haloBrush) {
        for (int i = 0; i < 8; ++i) {
            static const float dx[8] = {-1, 0, 1, -1, 1, -1, 0, 1};
            static const float dy[8] = {-1, -1, -1, 0, 0, 1, 1, 1};
            m_target->DrawTextLayout(D2D1::Point2F(rect.x + dx[i] * o, rect.y + dy[i] * o),
                                     layout, haloBrush, D2D1_DRAW_TEXT_OPTIONS_CLIP);
        }
    }
    auto ink = brush(color);
    if (ink) m_target->DrawTextLayout(D2D1::Point2F(rect.x, rect.y), layout, ink, D2D1_DRAW_TEXT_OPTIONS_CLIP);
}

void Ui::textOutlinedRotated(float x, float y, const std::wstring& value, Color color, float size,
                             Color halo, float angleDegrees, bool bold, bool mono) {
    if (!m_target || value.empty()) return;
    // Map labels rotate in screen space, but the caller's world transform must
    // survive the label. Leaving identity behind drew the selected airspace at
    // raw chart coordinates (the reported "airspace flew to the left").
    auto layout = layoutFor(value, size, bold, mono, Align::Leading, Align::Leading, false, nullptr,
                            420.0f, size * 2.22f);
    if (!layout) return;
    D2D1_MATRIX_3X2_F previous{};
    m_target->GetTransform(&previous);
    m_target->SetTransform(D2D1::Matrix3x2F::Rotation(angleDegrees) *
                           D2D1::Matrix3x2F::Translation(x, y));
    auto haloTone = brush(halo);
    auto ink = brush(color);
    constexpr float kHaloEm = 0.15f;
    const float o = std::max(0.8f, size * kHaloEm * 0.5f);
    static const float dx[8] = {-1, 0, 1, -1, 1, -1, 0, 1};
    static const float dy[8] = {-1, -1, -1, 0, 0, 1, 1, 1};
    if (haloTone) {
        for (int i = 0; i < 8; ++i) {
            m_target->DrawTextLayout(D2D1::Point2F(dx[i] * o, -size * 0.82f + dy[i] * o),
                                     layout, haloTone, D2D1_DRAW_TEXT_OPTIONS_CLIP);
        }
    }
    if (ink) {
        m_target->DrawTextLayout(D2D1::Point2F(0, -size * 0.82f), layout, ink,
                                 D2D1_DRAW_TEXT_OPTIONS_CLIP);
    }
    m_target->SetTransform(previous);
}

void Ui::drawLogo(Rect rect, float opacity) {
    // The original radar + ATC24 | Radar artwork, embedded as RCDATA by
    // build.ps1, so the app, installer and updater all show the real logo and
    // never depend on an adjacent file or a Unicode emoji.
    if (m_logo && m_target) {
        D2D1_SIZE_F source = m_logo->GetSize();
        if (source.width > 0 && source.height > 0) {
            float scale = std::min(rect.w / source.width, rect.h / source.height);
            float w = source.width * scale;
            float h = source.height * scale;
            Rect fit(rect.x + (rect.w - w) * 0.5f, rect.y + (rect.h - h) * 0.5f, w, h);
            m_target->DrawBitmap(m_logo,
                D2D1::RectF(fit.x, fit.y, fit.right(), fit.bottom()),
                opacity, D2D1_BITMAP_INTERPOLATION_MODE_LINEAR);
            return;
        }
    }
    // Resource-free fallback (never the old emoji): a plain ring and wordmark.
    float side = std::min(rect.w, rect.h);
    Rect mark(rect.x, rect.y + (rect.h - side) * 0.5f, side, side);
    circle(mark.cx(), mark.cy(), side * 0.46f, palette::ACCENT.withAlpha(0.14f));
    circle(mark.cx(), mark.cy(), side * 0.46f, palette::ACCENT.withAlpha(0.55f), false, 1.1f);
    if (rect.w > side * 1.8f) {
        text(Rect(mark.right() + 12, rect.y, rect.w - side - 18, rect.h), L"ATC24 Radar",
             palette::TEXT_COLOR.withAlpha(0.95f * opacity), side * 0.40f, false,
             Align::Leading, false, false, Align::Center, palette::brandFont());
    }
}

void Ui::image(const std::wstring& file, Rect rect, float opacity) {
    imageFit(file, rect, ImageFit::Stretch, opacity);
}

// The website uses object-fit for the airline mark (contain) and for the
// reference photo (cover). Drawing the bitmap into a computed destination or
// source rectangle is the Direct2D equivalent; stretching both would distort
// the aircraft in exactly the place the controller identifies it.
void Ui::imageFit(const std::wstring& file, Rect rect, ImageFit fit, float opacity) {
    ID2D1Bitmap* bitmap = loadBitmap(file);
    if (!bitmap || !m_target || !rect.valid()) return;
    const D2D1_SIZE_F size = bitmap->GetSize();
    if (size.width <= 0.0f || size.height <= 0.0f) return;
    const D2D1_RECT_F dest = D2D1::RectF(rect.x, rect.y, rect.right(), rect.bottom());
    if (fit == ImageFit::Stretch) {
        m_target->DrawBitmap(bitmap, dest, opacity, D2D1_BITMAP_INTERPOLATION_MODE_LINEAR);
        return;
    }

    if (fit == ImageFit::Contain) {
        const float scale = std::min(rect.w / size.width, rect.h / size.height);
        const float w = size.width * scale;
        const float h = size.height * scale;
        const D2D1_RECT_F target = D2D1::RectF(rect.x + (rect.w - w) * 0.5f,
                                               rect.y + (rect.h - h) * 0.5f,
                                               rect.x + (rect.w + w) * 0.5f,
                                               rect.y + (rect.h + h) * 0.5f);
        m_target->DrawBitmap(bitmap, target, opacity, D2D1_BITMAP_INTERPOLATION_MODE_LINEAR);
        return;
    }

    const float scale = std::max(rect.w / size.width, rect.h / size.height);
    const float sourceW = rect.w / scale;
    const float sourceH = rect.h / scale;
    const D2D1_RECT_F source = D2D1::RectF((size.width - sourceW) * 0.5f,
                                           (size.height - sourceH) * 0.5f,
                                           (size.width + sourceW) * 0.5f,
                                           (size.height + sourceH) * 0.5f);
    m_target->DrawBitmap(bitmap, &dest, opacity, D2D1_BITMAP_INTERPOLATION_MODE_LINEAR, &source);
}

void Ui::clip(Rect rect) {
    if (!m_target || !rect.valid()) return;
    D2D1_RECT_F r = D2D1::RectF(rect.x, rect.y, rect.right(), rect.bottom());
    m_target->PushAxisAlignedClip(r, D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);
    m_clips.push_back(r);
}

void Ui::clipPop() {
    if (!m_target || m_clips.empty()) return;
    m_target->PopAxisAlignedClip();
    m_clips.pop_back();
}

} // namespace atc
