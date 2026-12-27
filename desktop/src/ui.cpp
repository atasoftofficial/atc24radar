#include "ui.h"

#include <objbase.h>
#include <cstring>
#include <cmath>
#include <cstdlib>
#include <cstdio>
#include <d2d1helper.h>

namespace atc {

// Render diagnostics land in %TEMP%\atc24-render.log when a target cannot be
// created or EndDraw fails. The file stays local and never blocks startup.
static void renderDiag(const char* line) {
    const char* temp = std::getenv("TEMP");
    if (!temp || !*temp) temp = ".";
    std::string path = std::string(temp) + "\\atc24-render.log";
    FILE* file = nullptr;
    if (fopen_s(&file, path.c_str(), "a") == 0 && file) {
        std::fprintf(file, "%s\n", line);
        std::fclose(file);
    }
}

namespace palette {
Color BG(0.0235f, 0.0314f, 0.0784f);
Color ELEVATED(0.0392f, 0.0627f, 0.0902f);
Color PANEL(0.0392f, 0.0627f, 0.0902f);
Color PANEL_ALT(0.0549f, 0.0863f, 0.1255f);
Color PANEL_SOFT(0.0392f, 0.0627f, 0.0902f, 0.90f);
Color HOVER(0.0745f, 0.1137f, 0.1569f);
Color DEEP(0.0275f, 0.0471f, 0.0706f);
Color TOPBAR(0.0235f, 0.0392f, 0.0627f);
Color TOOLBAR(0.0235f, 0.0392f, 0.0627f);
Color CONTROL(0.0431f, 0.0745f, 0.1098f);
Color FIELD(0.0314f, 0.0510f, 0.0784f);
Color CARD(0.0392f, 0.0627f, 0.0902f);
Color AVATAR(0.0745f, 0.1137f, 0.1569f);
Color TEXT_COLOR(0.910f, 0.933f, 0.961f);
Color BODY(0.765f, 0.808f, 0.859f);
Color DIM(0.545f, 0.608f, 0.678f);
Color FAINT(0.357f, 0.416f, 0.482f);
Color BORDER(0.110f, 0.153f, 0.200f, 1.0f);
Color BORDER_STRONG(0.169f, 0.227f, 0.290f, 1.0f);
Color ACCENT(0.898f, 0.663f, 0.235f);
Color ACCENT_HOVER(1.0f, 0.824f, 0.478f);
Color ON_ACCENT(0.039f, 0.031f, 0.012f);
Color GOLD(0.898f, 0.663f, 0.235f);
Color GOLD_SOFT(1.0f, 0.824f, 0.478f);
Color CYAN(0.345f, 0.780f, 0.910f);
Color SUCCESS(0.310f, 0.820f, 0.631f);
Color WARNING(0.949f, 0.776f, 0.420f);
Color DANGER(1.0f, 0.420f, 0.420f);
Color MAP(0.0235f, 0.0314f, 0.0784f);
Color LAND(0.039f, 0.082f, 0.063f);
Color LAND_EDGE(0.310f, 0.478f, 0.388f);
Color COAST(0.310f, 0.478f, 0.388f);
Color RING(0.486f, 1.0f, 0.698f, 0.10f);
Color RING_MAJOR(0.486f, 1.0f, 0.698f, 0.20f);
Color RING_LABEL(0.486f, 1.0f, 0.698f, 0.55f);
Color BOUNDARY(0.176f, 0.290f, 0.239f);
Color BOUNDARY_LABEL(0.615f, 0.839f, 0.710f, 0.72f);
Color MINIMUM(0.9490f, 0.9647f, 1.0f, 0.92f);
Color HALO(0.0235f, 0.0431f, 0.0784f, 0.92f);

namespace {
int g_mode = (int)Theme::Full;
}

void apply(int value) {
    g_mode = std::clamp(value, 0, 4);
    // v10 removes the old gold/brown and black/green chrome themes. Settings ->
    // Appearance still records the user's choice, but every surface resolves
    // to the single shared v10 navy + gold + Segoe UI language so the desktop
    // matches the website in every mode.
    BG = Color(0.0235f, 0.0314f, 0.0784f);
    ELEVATED = Color(0.0392f, 0.0627f, 0.0902f);
    PANEL = Color(0.0392f, 0.0627f, 0.0902f);
    PANEL_ALT = Color(0.0549f, 0.0863f, 0.1255f);
    PANEL_SOFT = Color(0.0392f, 0.0627f, 0.0902f, 0.90f);
    HOVER = Color(0.0745f, 0.1137f, 0.1569f);
    DEEP = Color(0.0275f, 0.0471f, 0.0706f);
    TOPBAR = Color(0.0235f, 0.0392f, 0.0627f);
    TOOLBAR = Color(0.0235f, 0.0392f, 0.0627f);
    CONTROL = Color(0.0431f, 0.0745f, 0.1098f);
    FIELD = Color(0.0314f, 0.0510f, 0.0784f);
    CARD = Color(0.0392f, 0.0627f, 0.0902f);
    AVATAR = Color(0.0745f, 0.1137f, 0.1569f);
    TEXT_COLOR = Color(0.910f, 0.933f, 0.961f);
    BODY = Color(0.765f, 0.808f, 0.859f);
    DIM = Color(0.545f, 0.608f, 0.678f);
    FAINT = Color(0.357f, 0.416f, 0.482f);
    BORDER = Color(0.110f, 0.153f, 0.200f, 1.0f);
    BORDER_STRONG = Color(0.169f, 0.227f, 0.290f, 1.0f);
    ACCENT = Color(0.898f, 0.663f, 0.235f);
    ACCENT_HOVER = Color(1.0f, 0.824f, 0.478f);
    ON_ACCENT = Color(0.039f, 0.031f, 0.012f);
    GOLD = Color(0.898f, 0.663f, 0.235f);
    GOLD_SOFT = Color(1.0f, 0.824f, 0.478f);
    CYAN = Color(0.345f, 0.780f, 0.910f);
    SUCCESS = Color(0.310f, 0.820f, 0.631f);
    WARNING = Color(0.949f, 0.776f, 0.420f);
    DANGER = Color(1.0f, 0.420f, 0.420f);
    MAP = Color(0.0235f, 0.0431f, 0.0784f);
    LAND = Color(0.039f, 0.082f, 0.063f);
    LAND_EDGE = Color(0.310f, 0.478f, 0.388f);
    COAST = LAND_EDGE;
    RING = Color(0.486f, 1.0f, 0.698f, 0.10f);
    RING_MAJOR = Color(0.486f, 1.0f, 0.698f, 0.20f);
    RING_LABEL = Color(0.486f, 1.0f, 0.698f, 0.55f);
    BOUNDARY = Color(0.176f, 0.290f, 0.239f);
    BOUNDARY_LABEL = Color(0.615f, 0.839f, 0.710f, 0.72f);
    MINIMUM = Color(0.9490f, 0.9647f, 1.0f, 0.92f);
    HALO = Color(0.0235f, 0.0314f, 0.0784f, 0.92f);
}

void applySurfaceLegacy(int value, Surface surface) {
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

void applySurface(int value, Surface surface) {
    apply(value);
    if (surface == Surface::Chat) {
        PANEL = Color(0.0392f, 0.0627f, 0.0902f, 0.96f);
        PANEL_ALT = Color(0.0549f, 0.0863f, 0.1255f, 0.96f);
        FIELD = Color(0.0314f, 0.0510f, 0.0784f);
        HOVER = Color(0.0745f, 0.1137f, 0.1569f);
    } else if (surface == Surface::Boards) {
        PANEL = Color(0.0392f, 0.0627f, 0.0902f);
        CARD = Color(0.0392f, 0.0627f, 0.0902f);
    } else if (surface == Surface::Toasts) {
        CARD = Color(0.0392f, 0.0627f, 0.0902f, 0.94f);
    }
}

int mode() { return g_mode; }
bool gold() { return false; }
// Web --v10-font-ui: "Segoe UI", system-ui, ...; one family, three weights.
const wchar_t* uiFont() { return L"Segoe UI"; }
const wchar_t* headingFont() { return L"Segoe UI"; }
const wchar_t* brandFont() { return L"Segoe UI"; }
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

#ifdef ATC24_QA_BUILD
bool Ui::initOffscreen(UINT width, UINT height) {
    m_hwnd = nullptr;
    m_pixelWidth = width ? width : 1;
    m_pixelHeight = height ? height : 1;
    m_scale = 1.0f;
    m_width = m_pixelWidth;
    m_height = m_pixelHeight;
    if (FAILED(D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, &m_factory))) return false;
    if (FAILED(DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED, __uuidof(IDWriteFactory),
                                   reinterpret_cast<IUnknown**>(&m_dwrite)))) {
        return false;
    }
    CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER,
                     IID_IWICImagingFactory, reinterpret_cast<void**>(&m_wic));
    if (!m_wic || !m_factory) return false;
    if (FAILED(m_wic->CreateBitmap(m_pixelWidth, m_pixelHeight, GUID_WICPixelFormat32bppPBGRA,
                                   WICBitmapCacheOnLoad, &m_offscreen)) || !m_offscreen) {
        return false;
    }
    D2D1_RENDER_TARGET_PROPERTIES props = D2D1::RenderTargetProperties(
        D2D1_RENDER_TARGET_TYPE_DEFAULT,
        D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED),
        96.0f, 96.0f);
    if (FAILED(m_factory->CreateWicBitmapRenderTarget(
            m_offscreen, props, reinterpret_cast<ID2D1RenderTarget**>(&m_target)))) {
        m_target = nullptr;
        return false;
    }
    loadLogoResource(2);
    return m_target != nullptr;
}

bool Ui::savePng(const std::wstring& file) {
    if (!m_wic || !m_offscreen) return false;
    IWICStream* stream = nullptr;
    IWICBitmapEncoder* encoder = nullptr;
    IWICBitmapFrameEncode* frame = nullptr;
    bool ok = false;
    if (SUCCEEDED(m_wic->CreateStream(&stream)) && stream &&
        SUCCEEDED(stream->InitializeFromFilename(file.c_str(), GENERIC_WRITE)) &&
        SUCCEEDED(m_wic->CreateEncoder(GUID_ContainerFormatPng, nullptr, &encoder)) && encoder &&
        SUCCEEDED(encoder->Initialize(stream, WICBitmapEncoderNoCache)) &&
        SUCCEEDED(encoder->CreateNewFrame(&frame, nullptr)) && frame &&
        SUCCEEDED(frame->Initialize(nullptr)) &&
        SUCCEEDED(frame->SetSize(m_pixelWidth, m_pixelHeight))) {
        WICPixelFormatGUID format = GUID_WICPixelFormat32bppPBGRA;
        if (SUCCEEDED(frame->SetPixelFormat(&format)) &&
            SUCCEEDED(frame->WriteSource(m_offscreen, nullptr))) {
            ok = SUCCEEDED(frame->Commit()) && SUCCEEDED(encoder->Commit());
        }
    }
    if (frame) frame->Release();
    if (encoder) encoder->Release();
    if (stream) stream->Release();
    return ok;
}

#endif
void Ui::shutdown() {
    clearOutlineCache();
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
    m_hwndTarget = nullptr;
    if (m_offscreen) { m_offscreen->Release(); m_offscreen = nullptr; }
    if (m_wic) { m_wic->Release(); m_wic = nullptr; }
    if (m_dwrite) { m_dwrite->Release(); m_dwrite = nullptr; }
    if (m_roundStroke) { m_roundStroke->Release(); m_roundStroke = nullptr; }
    if (m_factory) { m_factory->Release(); m_factory = nullptr; }
}

void Ui::resize(UINT width, UINT height) {
    // Compatible bitmaps belong to the render target; drop them when the
    // window size (and possibly the target) changes.
    clearOutlineCache();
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
    // Offscreen / WIC targets keep their fixed pixel size.
    if (m_offscreen) return;
    {
        static int resizeLogs = 0;
        if (resizeLogs < 4) {
            resizeLogs++;
#ifdef ATC24_QA_BUILD
            const char* sw = std::getenv("ATC24_D2D_SOFTWARE");
#else
            const char* sw = nullptr;
#endif
            char line[160] = {};
            std::snprintf(line, sizeof(line), "resize %ux%u scale=%.2f sw=%s", m_pixelWidth, m_pixelHeight,
                          m_scale, sw ? sw : "unset");
            renderDiag(line);
        }
    }
    if (!m_hwndTarget) {
        D2D1_RENDER_TARGET_PROPERTIES props = D2D1::RenderTargetProperties();
        props.dpiX = 96.0f * m_scale;
        props.dpiY = 96.0f * m_scale;
#ifdef ATC24_QA_BUILD
        const char* forceSoftware = std::getenv("ATC24_D2D_SOFTWARE");
        const bool software = forceSoftware && *forceSoftware && std::strcmp(forceSoftware, "0") != 0;
#else
        const bool software = false;
#endif
        if (software) {
            props.type = D2D1_RENDER_TARGET_TYPE_SOFTWARE;
            props.usage = D2D1_RENDER_TARGET_USAGE_GDI_COMPATIBLE;
        }
        D2D1_HWND_RENDER_TARGET_PROPERTIES hwndProps =
            D2D1::HwndRenderTargetProperties(m_hwnd, D2D1::SizeU(m_pixelWidth, m_pixelHeight),
                                             software ? D2D1_PRESENT_OPTIONS_RETAIN_CONTENTS
                                                      : D2D1_PRESENT_OPTIONS_IMMEDIATELY);
        HRESULT hr = m_factory->CreateHwndRenderTarget(props, hwndProps, &m_hwndTarget);
        if (FAILED(hr) || !m_hwndTarget) {
            // Hardware target creation can fail on a disconnected desktop, a
            // locked session or after a driver reset. Fall back to the WARP
            // software target so the window still paints instead of staying
            // white forever.
            char line[160] = {};
            std::snprintf(line, sizeof(line), "hwnd target failed hr=0x%08lx; retry software", (unsigned long)hr);
            renderDiag(line);
            props.type = D2D1_RENDER_TARGET_TYPE_SOFTWARE;
            props.usage = D2D1_RENDER_TARGET_USAGE_GDI_COMPATIBLE;
            hwndProps.presentOptions = D2D1_PRESENT_OPTIONS_RETAIN_CONTENTS;
            hr = m_factory->CreateHwndRenderTarget(props, hwndProps, &m_hwndTarget);
            if (FAILED(hr) || !m_hwndTarget) {
                std::snprintf(line, sizeof(line), "software target failed hr=0x%08lx", (unsigned long)hr);
                renderDiag(line);
                m_hwndTarget = nullptr;
            }
        }
        m_target = m_hwndTarget;
    } else {
        m_hwndTarget->SetDpi(96.0f * m_scale, 96.0f * m_scale);
        m_hwndTarget->Resize(D2D1::SizeU(m_pixelWidth, m_pixelHeight));
        m_target = m_hwndTarget;
    }
}

bool Ui::begin() {
    if (!m_target) return false;
    m_target->BeginDraw();
    m_target->SetAntialiasMode(D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);
    m_target->SetTransform(D2D1::Matrix3x2F::Identity());
    return true;
}

void Ui::end() {
    if (!m_target) return;
    if (!m_clips.empty()) {
        char line[96] = {};
        std::snprintf(line, sizeof(line), "clips left at end: %zu hwnd=%d", m_clips.size(), m_hwndTarget ? 1 : 0);
        renderDiag(line);
    }
    HRESULT hr = m_target->EndDraw();
    {
        static int drawLogs = 0;
        if (drawLogs < 3) {
            drawLogs++;
            char line[120] = {};
            std::snprintf(line, sizeof(line), "EndDraw hr=0x%08lx hwnd=%d", (unsigned long)hr, m_hwndTarget ? 1 : 0);
            renderDiag(line);
        }
    }
    if (FAILED(hr)) {
        char line[160] = {};
        std::snprintf(line, sizeof(line), "EndDraw hr=0x%08lx sw=%d", (unsigned long)hr, m_hwndTarget ? 1 : 0);
        renderDiag(line);
    }
    if (hr == D2DERR_RECREATE_TARGET && m_hwndTarget) {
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
        m_hwndTarget = nullptr;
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

// Turn 26: the web mono stack resolves to Cascadia Mono in Chromium
// (advance 0.5859 em, measured 2026-12; Consolas is 0.5498 em). Every C++
// mono readout uses the same installed family so glyph widths match the web;
// Consolas stays as the fallback on machines without Cascadia Mono.
static const wchar_t* monoFamily() {
    static const wchar_t* cached = []() -> const wchar_t* {
        IDWriteFactory* dw = nullptr;
        if (SUCCEEDED(DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED, __uuidof(IDWriteFactory),
                                          reinterpret_cast<IUnknown**>(&dw))) && dw) {
            IDWriteFontCollection* coll = nullptr;
            const wchar_t* pick = L"Consolas";
            if (SUCCEEDED(dw->GetSystemFontCollection(&coll, FALSE)) && coll) {
                UINT32 index = 0;
                BOOL exists = FALSE;
                if (SUCCEEDED(coll->FindFamilyName(L"Cascadia Mono", &index, &exists)) && exists)
                    pick = L"Cascadia Mono";
                coll->Release();
            }
            dw->Release();
            return pick;
        }
        return L"Consolas";
    }();
    return cached;
}

std::wstring Ui::formatKey(float size, bool bold, bool mono, Align align, Align vertical, bool wrap,
                           const wchar_t* family, int weight) const {
    const wchar_t* chosen = family && *family ? family : palette::uiFont();
    // mono is a contract, not a theme suggestion: every scope data block and
    // readout asks for it.
    if (mono) chosen = monoFamily();
    const int resolved = weight > 0 ? weight : (bold ? 700 : 400);
    return std::to_wstring((int)(size * 10)) + L"|" + std::to_wstring(resolved) +
        (mono ? L"1" : L"0") + std::to_wstring((int)align) + L"|" + std::to_wstring((int)vertical) +
        (wrap ? L"1" : L"0") + L"|" + chosen;
}

IDWriteTextFormat* Ui::format(float size, bool bold, bool mono, Align align, Align vertical, bool wrap,
                              const wchar_t* family, int weight) {
    const wchar_t* chosen = family && *family ? family : palette::uiFont();
    if (mono) chosen = monoFamily();
    const std::wstring key = formatKey(size, bold, mono, align, vertical, wrap, family, weight);
    auto found = m_formats.find(key);
    if (found != m_formats.end()) return found->second;
    IDWriteTextFormat* created = nullptr;
    const int resolved = weight > 0 ? weight : (bold ? 700 : 400);
    const DWRITE_FONT_WEIGHT dwWeight = resolved >= 800 ? DWRITE_FONT_WEIGHT_EXTRA_BOLD
                                      : (resolved >= 700 ? DWRITE_FONT_WEIGHT_BOLD
                                      : (resolved >= 600 ? DWRITE_FONT_WEIGHT_SEMI_BOLD
                                                         : DWRITE_FONT_WEIGHT_NORMAL));
    if (FAILED(m_dwrite->CreateTextFormat(chosen, nullptr, dwWeight,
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
                                 float maxWidth, float maxHeight, int weight) {
    if (!m_dwrite || value.empty()) return nullptr;
    const int w10 = std::max(1, (int)std::lround(maxWidth * 10.0f));
    const int h10 = std::max(1, (int)std::lround(maxHeight * 10.0f));
    std::wstring key = formatKey(size, bold, mono, align, vertical, wrap, family, weight) + L"|" +
        std::to_wstring(w10) + L"x" + std::to_wstring(h10) + L"|" + value;
    auto found = m_layouts.find(key);
    if (found != m_layouts.end()) return found->second;
    IDWriteTextFormat* fmt = format(size, bold, mono, align, vertical, wrap, family, weight);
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
              Align align, bool mono, bool wrap, Align vertical, const wchar_t* family, int weight) {
    if (!m_target || value.empty() || !rect.valid()) return;
    auto layout = layoutFor(value, size, bold, mono, align, vertical, wrap, family, rect.w, rect.h, weight);
    if (!layout) return;
    auto b = brush(color);
    if (!b) return;
    m_target->DrawTextLayout(D2D1::Point2F(rect.x, rect.y), layout, b, D2D1_DRAW_TEXT_OPTIONS_CLIP);
}

float Ui::textWidth(const std::wstring& value, float size, bool bold, bool mono,
                    const wchar_t* family, int weight) {
    if (!m_dwrite || value.empty()) return 0;
    const std::wstring key = formatKey(size, bold, mono, Align::Leading, Align::Leading, false, family, weight) + L"|" + value;
    auto cached = m_textWidths.find(key);
    if (cached != m_textWidths.end()) return cached->second;
    IDWriteTextFormat* fmt = format(size, bold, mono, Align::Leading, Align::Leading, false, family, weight);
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

void Ui::forgetShapes(int minKey, int maxKey) {
    for (auto it = m_shapes.begin(); it != m_shapes.end();) {
        if (it->first >= minKey && it->first <= maxKey) {
            if (it->second) it->second->Release();
            it = m_shapes.erase(it);
        } else {
            ++it;
        }
    }
}

void Ui::batchBegin() {
    if (m_batchSink) { m_batchSink->Release(); m_batchSink = nullptr; }
    if (m_batchGeometry) { m_batchGeometry->Release(); m_batchGeometry = nullptr; }
    if (!m_target || !m_factory) return;
    if (FAILED(m_factory->CreatePathGeometry(&m_batchGeometry)) || !m_batchGeometry) {
        m_batchGeometry = nullptr;
        return;
    }
    if (FAILED(m_batchGeometry->Open(&m_batchSink)) || !m_batchSink) {
        m_batchGeometry->Release();
        m_batchGeometry = nullptr;
        return;
    }
    m_batchSink->SetFillMode(D2D1_FILL_MODE_WINDING);
}

void Ui::batchFigure(const void* points, int count, bool closed) {
    if (!m_batchSink || !points || count < 2) return;
    const float* xy = static_cast<const float*>(points);
    m_batchSink->BeginFigure(D2D1::Point2F(xy[0], xy[1]), D2D1_FIGURE_BEGIN_FILLED);
    for (int i = 1; i < count; ++i) m_batchSink->AddLine(D2D1::Point2F(xy[i * 2], xy[i * 2 + 1]));
    m_batchSink->EndFigure(closed ? D2D1_FIGURE_END_CLOSED : D2D1_FIGURE_END_OPEN);
}

void Ui::batchDraw(int key, Color fill, Color stroke, float strokePx) {
    if (!m_batchSink || !m_batchGeometry) return;
    m_batchSink->Close();
    m_batchSink->Release();
    m_batchSink = nullptr;
    auto found = m_shapes.find(key);
    if (found != m_shapes.end() && found->second) found->second->Release();
    m_shapes[key] = m_batchGeometry;
    m_batchGeometry = nullptr;
    shapeDraw(key, fill, stroke, strokePx);
}

bool Ui::hasShape(int key) const {
    auto found = m_shapes.find(key);
    return found != m_shapes.end() && found->second != nullptr;
}

ID2D1StrokeStyle* Ui::roundStroke() {
    if (!m_roundStroke && m_factory) {
        const D2D1_STROKE_STYLE_PROPERTIES props = D2D1::StrokeStyleProperties(
            D2D1_CAP_STYLE_ROUND, D2D1_CAP_STYLE_ROUND, D2D1_CAP_STYLE_ROUND,
            D2D1_LINE_JOIN_ROUND, 10.0f, D2D1_DASH_STYLE_SOLID, 0.0f);
        if (FAILED(m_factory->CreateStrokeStyle(props, nullptr, 0, &m_roundStroke))) m_roundStroke = nullptr;
    }
    return m_roundStroke;
}

void Ui::shapeDraw(int key, Color fill, Color stroke, float strokePx) {
    if (!m_target) return;
    auto found = m_shapes.find(key);
    if (found == m_shapes.end() || !found->second) return;
    ID2D1PathGeometry* geometry = found->second;
    if (fill.a > 0.0f) {
        auto b = brush(fill);
        if (b) m_target->FillGeometry(geometry, b);
    }
    if (stroke.a > 0.0f && strokePx > 0.0f) {
        auto b = brush(stroke);
        if (b) m_target->DrawGeometry(geometry, b, strokePx / std::max(0.0001f, m_worldScale), roundStroke());
    }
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
        if (b) m_target->DrawGeometry(geometry, b, strokePx / std::max(0.0001f, m_worldScale), roundStroke());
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

namespace {
std::wstring outlineColorKey(Color c) {
    auto q = [](float v) { return (int)std::lround(v * 255.0f); };
    return std::to_wstring(q(c.r)) + L"," + std::to_wstring(q(c.g)) + L"," + std::to_wstring(q(c.b)) + L"," + std::to_wstring(q(c.a));
}
} // namespace

void Ui::clearOutlineCache() {
    for (auto& [key, entry] : m_outlines) if (entry.bitmap) entry.bitmap->Release();
    m_outlines.clear();
}

ID2D1Bitmap* Ui::outlineCacheGet(const std::wstring& key, UINT w, UINT h) {
    auto found = m_outlines.find(key);
    if (found == m_outlines.end()) return nullptr;
    if (!found->second.bitmap || found->second.w != w || found->second.h != h) return nullptr;
    return found->second.bitmap;
}

void Ui::outlineCachePut(const std::wstring& key, ID2D1Bitmap* bitmap, UINT w, UINT h) {
    if (!bitmap) return;
    if (m_outlines.size() >= 3000) clearOutlineCache();
    auto old = m_outlines.find(key);
    if (old != m_outlines.end() && old->second.bitmap) old->second.bitmap->Release();
    m_outlines[key] = {bitmap, w, h};
}

// Render one outlined label (8 halo copies + ink) into a compatible bitmap.
// The layout is drawn at the same offsets and with the same CLIP option as the
// direct path, so the pixels equal the old nine-pass draw.
static ID2D1Bitmap* renderOutlineBitmap(ID2D1RenderTarget* target, IDWriteTextLayout* layout,
                                        float originX, float originY, float haloRadius,
                                        Color halo, Color ink, UINT w, UINT h) {
    ID2D1BitmapRenderTarget* rt = nullptr;
    // DIPs only: the compatible target inherits the parent DPI (96 * scale),
    // so its pixel size must be derived from the DIP size, not passed as
    // (w, h) pixels (that mismatched at 120/144 DPI).
    const D2D1_SIZE_F sizeDip = D2D1::SizeF((float)w, (float)h);
    if (FAILED(target->CreateCompatibleRenderTarget(&sizeDip, nullptr, nullptr,
                                                    D2D1_COMPATIBLE_RENDER_TARGET_OPTIONS_NONE, &rt)) || !rt) {
        return nullptr;
    }
    ID2D1Bitmap* bitmap = nullptr;
    rt->BeginDraw();
    rt->Clear(D2D1::ColorF(0, 0, 0, 0));
    ID2D1SolidColorBrush* haloBrush = nullptr;
    ID2D1SolidColorBrush* inkBrush = nullptr;
    rt->CreateSolidColorBrush(halo.d2d(), &haloBrush);
    rt->CreateSolidColorBrush(ink.d2d(), &inkBrush);
    if (haloBrush) {
        for (int i = 0; i < 8; ++i) {
            static const float ox[8] = {-1, 0, 1, -1, 1, -1, 0, 1};
            static const float oy[8] = {-1, -1, -1, 0, 0, 1, 1, 1};
            rt->DrawTextLayout(D2D1::Point2F(originX + ox[i] * haloRadius, originY + oy[i] * haloRadius),
                               layout, haloBrush, D2D1_DRAW_TEXT_OPTIONS_CLIP);
        }
    }
    if (inkBrush) rt->DrawTextLayout(D2D1::Point2F(originX, originY), layout, inkBrush, D2D1_DRAW_TEXT_OPTIONS_CLIP);
    const HRESULT hr = rt->EndDraw();
    if (SUCCEEDED(hr)) rt->GetBitmap(&bitmap);
    if (haloBrush) haloBrush->Release();
    if (inkBrush) inkBrush->Release();
    rt->Release();
    return bitmap;
}

void Ui::textOutlined(Rect rect, const std::wstring& value, Color color, float size,
                      Color halo, bool bold, bool mono, Align align, int weight) {
    if (!m_target || value.empty() || !rect.valid()) return;
    // .aircraft-label has paint-order: stroke fill and stroke-width: 0.15em.
    // SVG centres that stroke on the glyph, so the visible outside halo is
    // half of it; eight offset copies reproduce exactly that outer half.
    // Turn 24: the nine passes are rendered once into a cached bitmap; each
    // later frame costs one DrawBitmap instead of nine text layouts.
    auto layout = layoutFor(value, size, bold, mono, align, Align::Leading, false, nullptr, rect.w, rect.h, weight);
    if (!layout) return;
    constexpr float kHaloEm = 0.15f;
    const float o = std::max(0.9f, size * kHaloEm * 0.5f);
    const float pad = o + 1.0f;
    const UINT bw = (UINT)std::ceil(rect.w + pad * 2.0f);
    const UINT bh = (UINT)std::ceil(rect.h + pad * 2.0f);
    if (bw > 0 && bh > 0 && bw <= 2048 && bh <= 512) {
        const std::wstring key = L"O|" + outlineColorKey(color) + L"|" + outlineColorKey(halo) + L"|" +
            std::to_wstring((int)std::lround(size * 10.0f)) + (bold ? L"b" : L"n") + (mono ? L"m" : L"u") +
            (weight > 0 ? std::to_wstring(weight) : std::wstring(L"-")) + L"|" +
            std::to_wstring((int)align) + L"|" +
            std::to_wstring((int)std::lround(rect.w * 10.0f)) + L"x" + std::to_wstring((int)std::lround(rect.h * 10.0f)) +
            L"|" + value;
        ID2D1Bitmap* bitmap = outlineCacheGet(key, bw, bh);
        if (!bitmap) {
            bitmap = renderOutlineBitmap(m_target, layout, pad, pad, o, halo, color, bw, bh);
            if (bitmap) outlineCachePut(key, bitmap, bw, bh);
        }
        if (bitmap) {
            m_target->DrawBitmap(bitmap, D2D1::RectF(rect.x - pad, rect.y - pad,
                                                     rect.x - pad + (float)bw, rect.y - pad + (float)bh),
                                 1.0f, D2D1_BITMAP_INTERPOLATION_MODE_LINEAR);
            return;
        }
    }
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
    constexpr float kHaloEm = 0.15f;
    const float o = std::max(0.8f, size * kHaloEm * 0.5f);
    const float pad = o + 1.0f;
    const float boxH = size * 2.22f;
    DWRITE_TEXT_METRICS metrics{};
    layout->GetMetrics(&metrics);
    const float textW = std::clamp(metrics.widthIncludingTrailingWhitespace, 1.0f, 420.0f);
    const UINT bw = (UINT)std::ceil(textW + pad * 2.0f);
    const UINT bh = (UINT)std::ceil(boxH + pad * 2.0f);
    D2D1_MATRIX_3X2_F previous{};
    m_target->GetTransform(&previous);
    m_target->SetTransform(D2D1::Matrix3x2F::Rotation(angleDegrees) *
                           D2D1::Matrix3x2F::Translation(x, y));
    if (bw > 0 && bh > 0 && bw <= 2048 && bh <= 512) {
        // Rotated labels always use Align::Leading (fixed in layoutFor above),
        // so the key needs no align field.
        const std::wstring key = L"R|" + outlineColorKey(color) + L"|" + outlineColorKey(halo) + L"|" +
            std::to_wstring((int)std::lround(size * 10.0f)) + (bold ? L"b" : L"n") + (mono ? L"m" : L"u") +
            L"|" + value;
        ID2D1Bitmap* bitmap = outlineCacheGet(key, bw, bh);
        if (!bitmap) {
            bitmap = renderOutlineBitmap(m_target, layout, pad, pad - size * 0.82f, o, halo, color, bw, bh);
            if (bitmap) outlineCachePut(key, bitmap, bw, bh);
        }
        if (bitmap) {
            const float top = -size * 0.82f - pad;
            m_target->DrawBitmap(bitmap, D2D1::RectF(-pad, top, -pad + (float)bw, top + (float)bh),
                                 1.0f, D2D1_BITMAP_INTERPOLATION_MODE_LINEAR);
            m_target->SetTransform(previous);
            return;
        }
    }
    auto haloTone = brush(halo);
    auto ink = brush(color);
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
