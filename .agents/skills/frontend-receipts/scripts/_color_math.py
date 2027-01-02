"""Pure-Python stdlib color conversion, WCAG 2.2 AA contrast, and APCA 0.0.98G-4g math.

Supports:
- #RGB, #RGBA, #RRGGBB, #RRGGBBAA
- rgb()/rgba() (comma or CSS Color 4 space/slash syntax, % alpha)
- hsl()/hsla() (comma or space/slash syntax, deg/rad/turn/grad)
- oklch(L C H [/ alpha]) (numeric or % L/C, 'none' hue, deg/rad/turn/grad)
- Porter-Duff alpha compositing (fg over bg)
- WCAG 2.2 relative luminance (0.04045 threshold)
- APCA W3 0.0.98G-4g perceptual lightness contrast (Lc)
"""

from __future__ import annotations

import math
import re

NUM = r"(?:\d+(?:\.\d+)?|\.\d+)"
SIGNED_NUM = r"[+-]?(?:\d+(?:\.\d+)?|\.\d+)"
HEX_RE = re.compile(r"^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$")
RGB_RE = re.compile(
    rf"^rgba?\(\s*({NUM}%?)\s*[,\s]\s*({NUM}%?)\s*[,\s]\s*({NUM}%?)(?:\s*[,/]\s*({NUM}%?))?\s*\)$",
    re.I,
)
HSL_RE = re.compile(
    rf"^hsla?\(\s*({SIGNED_NUM}|none)(deg|rad|turn|grad)?\s*[,\s]\s*({NUM})%\s*[,\s]\s*({NUM})%(?:\s*[,/]\s*({NUM}%?))?\s*\)$",
    re.I,
)
OKLCH_RE = re.compile(
    rf"^oklch\(\s*({NUM})(%?)\s+({NUM})(%?)\s+({SIGNED_NUM}|none)(deg|rad|turn|grad)?(?:\s*/\s*({NUM}%?))?\s*\)$",
    re.I,
)


def _clamp01(x: float) -> float:
    return 0.0 if x < 0.0 else (1.0 if x > 1.0 else x)


def _cbrt(x: float) -> float:
    return -((-x) ** (1.0 / 3.0)) if x < 0.0 else (x ** (1.0 / 3.0))


def _parse_alpha(tok: str | None) -> float:
    if tok is None:
        return 1.0
    if tok.endswith("%"):
        return _clamp01(float(tok[:-1]) / 100.0)
    return _clamp01(float(tok))


def _parse_angle_deg(tok: str, unit: str | None) -> float:
    if tok.lower() == "none":
        return 0.0
    val = float(tok)
    u = (unit or "deg").lower()
    if u == "rad":
        return val * 180.0 / math.pi
    if u == "turn":
        return val * 360.0
    if u == "grad":
        return val * 0.9
    return val


def srgb_to_linear(c: float) -> float:
    c = _clamp01(c)
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def linear_to_srgb(c: float) -> float:
    c = _clamp01(c)
    return 12.92 * c if c <= 0.0031308 else 1.055 * (c ** (1.0 / 2.4)) - 0.055


def oklch_to_srgb(L: float, C: float, H_deg: float) -> tuple[float, float, float]:
    h_rad = math.radians(H_deg)
    a = C * math.cos(h_rad)
    b = C * math.sin(h_rad)
    l_ = L + 0.3963377774 * a + 0.2158037573 * b
    m_ = L - 0.1055613458 * a - 0.0638541728 * b
    s_ = L - 0.0894841775 * a - 1.2914855480 * b
    l = l_ * l_ * l_
    m = m_ * m_ * m_
    s = s_ * s_ * s_
    r_lin = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
    g_lin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
    b_lin = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
    return (linear_to_srgb(r_lin), linear_to_srgb(g_lin), linear_to_srgb(b_lin))


def srgb_to_oklch(r: float, g: float, b: float) -> tuple[float, float, float]:
    rl, gl, bl = srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b)
    l = _cbrt(max(0.0, 0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl))
    m = _cbrt(max(0.0, 0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl))
    s = _cbrt(max(0.0, 0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl))
    L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s
    a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s
    bv = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
    C = math.hypot(a, bv)
    H = math.degrees(math.atan2(bv, a)) % 360.0
    return (L, C, H)


def hsl_to_srgb(h: float, s: float, l: float) -> tuple[float, float, float]:
    h = (h % 360.0) / 360.0
    s = _clamp01(s)
    l = _clamp01(l)
    if s == 0.0:
        return (l, l, l)
    q = l * (1.0 + s) if l < 0.5 else l + s - l * s
    p = 2.0 * l - q

    def hue2rgb(t: float) -> float:
        t = t % 1.0
        if t < 1.0 / 6.0:
            return p + (q - p) * 6.0 * t
        if t < 0.5:
            return q
        if t < 2.0 / 3.0:
            return p + (q - p) * (2.0 / 3.0 - t) * 6.0
        return p

    return (hue2rgb(h + 1.0 / 3.0), hue2rgb(h), hue2rgb(h - 1.0 / 3.0))


def parse_css_color(value: str) -> tuple[float, float, float, float] | None:
    """Parse hex, rgb(a), hsl(a), oklch, or basic keywords into (r, g, b, a) in 0..1."""
    s = value.strip()
    low = s.lower()
    if low == "transparent":
        return (0.0, 0.0, 0.0, 0.0)
    if low == "black":
        return (0.0, 0.0, 0.0, 1.0)
    if low == "white":
        return (1.0, 1.0, 1.0, 1.0)

    try:
        m = HEX_RE.match(s)
        if m:
            h = m.group(1)
            if len(h) in (3, 4):
                r = int(h[0] * 2, 16) / 255.0
                g = int(h[1] * 2, 16) / 255.0
                b = int(h[2] * 2, 16) / 255.0
                a = int(h[3] * 2, 16) / 255.0 if len(h) == 4 else 1.0
                return (r, g, b, a)
            r = int(h[0:2], 16) / 255.0
            g = int(h[2:4], 16) / 255.0
            b = int(h[4:6], 16) / 255.0
            a = int(h[6:8], 16) / 255.0 if len(h) == 8 else 1.0
            return (r, g, b, a)

        m = RGB_RE.match(s)
        if m:
            def ch(tok: str) -> float:
                return _clamp01(float(tok[:-1]) / 100.0) if tok.endswith("%") else _clamp01(float(tok) / 255.0)
            return (ch(m.group(1)), ch(m.group(2)), ch(m.group(3)), _parse_alpha(m.group(4)))

        m = HSL_RE.match(s)
        if m:
            h_deg = _parse_angle_deg(m.group(1), m.group(2))
            r, g, b = hsl_to_srgb(h_deg, float(m.group(3)) / 100.0, float(m.group(4)) / 100.0)
            return (r, g, b, _parse_alpha(m.group(5)))

        m = OKLCH_RE.match(s)
        if m:
            L = float(m.group(1)) / (100.0 if m.group(2) == "%" else 1.0)
            C = float(m.group(3)) * (0.004 if m.group(4) == "%" else 1.0)
            H = _parse_angle_deg(m.group(5), m.group(6))
            r, g, b = oklch_to_srgb(L, C, H)
            return (r, g, b, _parse_alpha(m.group(7)))
    except ValueError:
        return None
    return None


def composite_over(
    fg: tuple[float, float, float, float],
    bg: tuple[float, float, float, float],
) -> tuple[float, float, float, float]:
    af, ab = fg[3], bg[3]
    out_a = af + ab * (1.0 - af)
    if out_a <= 1e-9:
        return (0.0, 0.0, 0.0, 0.0)
    return (
        (fg[0] * af + bg[0] * ab * (1.0 - af)) / out_a,
        (fg[1] * af + bg[1] * ab * (1.0 - af)) / out_a,
        (fg[2] * af + bg[2] * ab * (1.0 - af)) / out_a,
        out_a,
    )


def _opaque_bg(
    bg: tuple[float, float, float, float],
    canvas: tuple[float, float, float, float] = (1.0, 1.0, 1.0, 1.0),
) -> tuple[float, float, float, float]:
    return bg if bg[3] >= 0.999 else composite_over(bg, canvas)


def wcag_contrast_rgba(
    fg: tuple[float, float, float, float],
    bg: tuple[float, float, float, float],
    canvas: tuple[float, float, float, float] = (1.0, 1.0, 1.0, 1.0),
) -> float:
    bg_eff = _opaque_bg(bg, canvas)
    fg_eff = composite_over(fg, bg_eff) if fg[3] < 0.999 else fg
    yf = 0.2126 * srgb_to_linear(fg_eff[0]) + 0.7152 * srgb_to_linear(fg_eff[1]) + 0.0722 * srgb_to_linear(fg_eff[2])
    yb = 0.2126 * srgb_to_linear(bg_eff[0]) + 0.7152 * srgb_to_linear(bg_eff[1]) + 0.0722 * srgb_to_linear(bg_eff[2])
    hi, lo = (yf, yb) if yf >= yb else (yb, yf)
    return (hi + 0.05) / (lo + 0.05)


def apca_lc_rgba(
    fg: tuple[float, float, float, float],
    bg: tuple[float, float, float, float],
    canvas: tuple[float, float, float, float] = (1.0, 1.0, 1.0, 1.0),
) -> float:
    """APCA W3 0.0.98G-4g signed lightness contrast Lc."""
    bg_eff = _opaque_bg(bg, canvas)
    fg_eff = composite_over(fg, bg_eff) if fg[3] < 0.999 else fg

    def y_apca(c: tuple[float, float, float, float]) -> float:
        y = 0.2126729 * (_clamp01(c[0]) ** 2.4) + 0.7151522 * (_clamp01(c[1]) ** 2.4) + 0.0721750 * (_clamp01(c[2]) ** 2.4)
        return y + ((0.022 - y) ** 1.414) if y < 0.022 else y

    yt = y_apca(fg_eff)
    yb = y_apca(bg_eff)
    if abs(yb - yt) < 0.0005:
        return 0.0
    if yb > yt:
        sapc = ((yb ** 0.56) - (yt ** 0.57)) * 1.14
        return 0.0 if sapc < 0.1 else (sapc - 0.027) * 100.0
    sapc = ((yb ** 0.65) - (yt ** 0.62)) * 1.14
    return 0.0 if sapc > -0.1 else (sapc + 0.027) * 100.0
