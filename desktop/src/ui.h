#pragma once

#include "common.h"
#include <d2d1.h>
#include <dwrite.h>
#include <wincodec.h>

#pragma comment(lib, "d2d1.lib")
#pragma comment(lib, "dwrite.lib")
#pragma comment(lib, "windowscodecs.lib")

namespace atc {

struct Color {
    float r = 0, g = 0, b = 0, a = 1;
    constexpr Color() = default;
    constexpr Color(float rr, float gg, float bb, float aa = 1.0f) : r(rr), g(gg), b(bb), a(aa) {}
    static Color hex(const char* value, float alpha = 1.0f);
    D2D1_COLOR_F d2d() const { return D2D1::ColorF(r, g, b, a); }
    Color withAlpha(float alpha) const { return Color(r, g, b, alpha); }
};

namespace palette {
// The palette is resolved at runtime so Settings -> Appearance can switch
// between the four shipped looks without every draw call knowing about it.
// Values are inline (C++17) and rewritten by apply(); code keeps using the
// familiar palette::ACCENT spelling everywhere.
enum class Theme { Full = 0, Transparent = 1, Cyan = 2, Gold = 3, GoldTransparent = 4 };

extern Color BG;
extern Color ELEVATED;
extern Color PANEL;
extern Color PANEL_ALT;
extern Color PANEL_SOFT;
extern Color HOVER;
extern Color DEEP;
extern Color TOPBAR;
extern Color TOOLBAR;
extern Color CONTROL;
extern Color FIELD;
extern Color CARD;
extern Color AVATAR;
extern Color TEXT_COLOR;
extern Color BODY;
extern Color DIM;
extern Color FAINT;
extern Color BORDER;
extern Color BORDER_STRONG;
extern Color ACCENT;
extern Color ACCENT_HOVER;
extern Color ON_ACCENT;
extern Color GOLD;
extern Color GOLD_SOFT;
extern Color CYAN;
extern Color SUCCESS;
extern Color WARNING;
extern Color DANGER;
extern Color MAP;
extern Color LAND;
extern Color LAND_EDGE;
extern Color COAST;
extern Color RING;
extern Color RING_MAJOR;
extern Color RING_LABEL;
extern Color BOUNDARY;
extern Color BOUNDARY_LABEL;
extern Color MINIMUM;
extern Color HALO;

enum class Surface { Chrome, Chat, Boards, Toasts };
void apply(int mode);
// CSS surface themes only repaint a panel's plate and borders; text, accent
// and type stay on the global theme. applySurface() starts from that theme and
// then swaps only the surface-specific fills.
void applySurface(int mode, Surface surface);
int mode();
bool gold();
const wchar_t* uiFont();
const wchar_t* headingFont();
const wchar_t* brandFont();
} // namespace palette

struct Rect {
    float x = 0, y = 0, w = 0, h = 0;
    float right() const { return x + w; }
    float bottom() const { return y + h; }
    float cx() const { return x + w * 0.5f; }
    float cy() const { return y + h * 0.5f; }
    bool contains(float px, float py) const { return px >= x && py >= y && px < x + w && py < y + h; }
    Rect inset(float amount) const { return {x + amount, y + amount, w - amount * 2, h - amount * 2}; }
    Rect inset(float l, float t, float r, float b) const { return {x + l, y + t, w - l - r, h - t - b}; }
    Rect cutTop(float amount) const { return {x, y, w, amount}; }
    Rect below(float amount) const { return {x, y + amount, w, h - amount}; }
    Rect leftPart(float amount) const { return {x, y, amount, h}; }
    Rect rightPart(float amount) const { return {x + w - amount, y, amount, h}; }
    bool valid() const { return w > 0.5f && h > 0.5f; }
};

enum class Align { Leading, Center, Trailing };
enum class ImageFit { Stretch, Contain, Cover };

class Ui {
public:
    bool init(HWND hwnd);
#ifdef ATC24_QA_BUILD
    // QA build only: offscreen WIC render target used by the QA capture hook
    // and the QA preview renderer. Product builds have no capture surface.
    bool initOffscreen(UINT width, UINT height);
    bool savePng(const std::wstring& file);
#endif
    // Capture the pixels of the live HWND render target (software/GDI
    // compatible target, see ATC24_D2D_SOFTWARE) into a PNG file.
    void shutdown();
    void resize(UINT width, UINT height);
    bool begin();
    void end();

    void clear(Color color);
    void fill(Rect rect, Color color, float radius = 0.0f);
    void stroke(Rect rect, Color color, float width = 1.0f, float radius = 0.0f);
    void line(float x1, float y1, float x2, float y2, Color color, float width = 1.0f);
    void circle(float cx, float cy, float radius, Color color, bool filled = true, float width = 1.0f);
    void triangle(float x1, float y1, float x2, float y2, float x3, float y3, Color color, bool filled = true, float width = 1.0f);
    void gradient(Rect rect, Color top, Color bottom, float radius = 0.0f);
    void text(Rect rect, const std::wstring& value, Color color, float size,
              bool bold = false, Align align = Align::Leading, bool mono = false,
              bool wrap = false, Align vertical = Align::Leading, const wchar_t* family = nullptr,
              int weight = 0);
    float textWidth(const std::wstring& value, float size, bool bold = false, bool mono = false,
                    const wchar_t* family = nullptr, int weight = 0);
    // CSS `text-overflow: ellipsis; white-space: nowrap` for a fixed box.
    // Returns the longest prefix that fits plus U+2026, never splitting a
    // UTF-16 surrogate pair.
    std::wstring ellipsis(const std::wstring& value, float maxWidth, float size,
                          bool bold = false, bool mono = false);
    // CSS auto-height: measured height of the same wrapped text the drawer
    // will paint, so cards can grow instead of clipping their last line.
    float textHeight(const std::wstring& value, float maxWidth, float size,
                     bool bold = false, bool mono = false, bool wrap = true);
    void image(const std::wstring& file, Rect rect, float opacity = 1.0f);
    void imageFit(const std::wstring& file, Rect rect, ImageFit fit, float opacity = 1.0f);
    void map(Rect rect, float opacity = 1.0f);
    // The map's own vector layers (coast, airspace, minimum altitudes). Points
    // are float x/y pairs in world units and are cached as Direct2D geometry,
    // so zooming and panning never rebuilds them.
    void world(float scale, float originX, float originY);
    // World geometry rotated around a screen point. The ground page uses this
    // so a chart's published rotation is drawn without rotating every point in
    // the cached geometry.
    void worldRotated(float scale, float angleDegrees, float worldCenterX, float worldCenterY,
                      float screenCenterX, float screenCenterY);
    void worldEnd();
    // Drop cached geometries in [minKey, maxKey]. Ray: the ground view paints
    // camera-projected screen geometry under worldEnd(), so a camera change
    // must rebuild its cached paths.
    void forgetShapes(int minKey, int maxKey);
    // Batched world shapes (Ray): one path geometry with many figures for
    // radar ground charts, so 1000+ tiny paths become a few draw calls.
    void batchBegin();
    void batchFigure(const void* points, int count, bool closed);
    void batchDraw(int key, Color fill, Color stroke, float strokePx);
    bool hasShape(int key) const;
    void shapeDraw(int key, Color fill, Color stroke, float strokePx);
    void worldShape(int key, const void* points, int count, bool closed,
                    Color fill, Color stroke, float strokePx);
    void glyph(int key, const void* points, int count, float scale, float ox, float oy,
               float angleDegrees, Color fill, Color stroke, float strokePx);
    void textRotated(float x, float y, const std::wstring& value, Color color, float size,
                     float angleDegrees, bool mono = false);
    void textOutlined(Rect rect, const std::wstring& value, Color color, float size,
                      Color halo, bool bold = false, bool mono = false, Align align = Align::Leading,
                      int weight = 0);
    void textOutlinedRotated(float x, float y, const std::wstring& value, Color color, float size,
                             Color halo, float angleDegrees, bool bold = false, bool mono = false);
    void clip(Rect rect);
    void clipPop();

    ID2D1RenderTarget* target() const { return m_target; }
    IDWriteFactory* dwrite() const { return m_dwrite; }
    UINT width() const { return m_width; }
    UINT height() const { return m_height; }
    float scale() const { return m_scale; }

    bool logoLoaded() const { return m_logo != nullptr; }
    void preloadLogo(const std::wstring& file);
    void drawLogo(Rect rect, float opacity = 1.0f);

private:
    ID2D1Factory* m_factory = nullptr;
    ID2D1RenderTarget* m_target = nullptr;
    ID2D1HwndRenderTarget* m_hwndTarget = nullptr;
    IWICBitmap* m_offscreen = nullptr;
    IDWriteFactory* m_dwrite = nullptr;
    IWICImagingFactory* m_wic = nullptr;
    HWND m_hwnd = nullptr;
    UINT m_width = 0, m_height = 0;
    UINT m_pixelWidth = 0, m_pixelHeight = 0;
    float m_scale = 1.0f;
    ID2D1SolidColorBrush* m_brush = nullptr;
    std::unordered_map<uint32_t, ID2D1SolidColorBrush*> m_brushes;
    std::unordered_map<std::wstring, IDWriteTextFormat*> m_formats;
    // 9.1.3: chart labels and aircraft tags are redrawn every frame. Keep the
    // shaped DirectWrite layouts and measured widths instead of rebuilding
    // thousands of layouts per second.
    std::unordered_map<std::wstring, IDWriteTextLayout*> m_layouts;
    std::unordered_map<std::wstring, float> m_textWidths;
    // Turn 24: outlined map labels as cached bitmaps. Every label used to be
    // drawn with 9 DrawTextLayout passes (8 halo + ink) on every frame; the
    // software rasterizer burned most of the frame on those text passes.
    // Keyed by text + font + colours + layout box; the bitmap is redrawn on
    // the next frame with one DrawBitmap.
    struct OutlineBitmap { ID2D1Bitmap* bitmap = nullptr; UINT w = 0, h = 0; };
    std::unordered_map<std::wstring, OutlineBitmap> m_outlines;
    std::unordered_map<std::wstring, ID2D1Bitmap*> m_images;
    ID2D1Bitmap* m_logo = nullptr;
    ID2D1Bitmap* m_map = nullptr;
    std::wstring m_logoPath;
    std::vector<D2D1_RECT_F> m_clips;
    float m_worldScale = 1.0f;
    std::unordered_map<int, ID2D1PathGeometry*> m_shapes;
    ID2D1PathGeometry* m_batchGeometry = nullptr;
    ID2D1GeometrySink* m_batchSink = nullptr;
    ID2D1StrokeStyle* m_roundStroke = nullptr;
    ID2D1StrokeStyle* roundStroke();

    ID2D1SolidColorBrush* brush(Color color);
    IDWriteTextFormat* format(float size, bool bold, bool mono, Align align, Align vertical, bool wrap,
                              const wchar_t* family, int weight = 0);
    std::wstring formatKey(float size, bool bold, bool mono, Align align, Align vertical, bool wrap,
                           const wchar_t* family, int weight = 0) const;
    IDWriteTextLayout* layoutFor(const std::wstring& value, float size, bool bold, bool mono, Align align,
                                 Align vertical, bool wrap, const wchar_t* family,
                                 float maxWidth, float maxHeight, int weight = 0);
    ID2D1Bitmap* loadBitmap(const std::wstring& file);
    ID2D1Bitmap* loadResourceBitmap(int id);
    ID2D1Bitmap* outlineCacheGet(const std::wstring& key, UINT w, UINT h);
    void outlineCachePut(const std::wstring& key, ID2D1Bitmap* bitmap, UINT w, UINT h);
    void clearOutlineCache();
    bool loadLogoResource(int id);
};

} // namespace atc
