"""Build the LXE X, chevron and spark from the same cubic paths at every size.

Run uv run --frozen python scripts/generate-brand-assets.py from the repository root.
"""

from __future__ import annotations

import math
from base64 import b64encode
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw


REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
BRAND_ROOT = REPOSITORY_ROOT / "apps" / "dashboard" / "src" / "assets" / "brand"
DESKTOP_BUILD_ROOT = REPOSITORY_ROOT / "apps" / "desktop" / "build"
CALLBACK_LOGO_PATH = REPOSITORY_ROOT / "apps/agent-cli/src/assets/lxe-agent-logo.data-url.txt"
INTERFACE_GEOMETRY_PATH = REPOSITORY_ROOT / "apps/dashboard/src/shared/ui/brand-mark-geometry.ts"
WINDOWS_TRAY_SIZES = (16, 20, 24, 32, 40, 48)
BODY_COLOR = (0xFF, 0x51, 0x1C)
EYE_COLOR = (0xFF, 0xFE, 0xF9)
TIGHT_VIEW = (-54, -54, 108)
APP_ICON_VIEW = (-61, -61, 122)
TILT = 5.6
FACE = (0, -1, 1.08, -8)

# Start point, then cubic segments (two controls and endpoint) or straight lines.
Contour = tuple[tuple[float, ...], ...]
BODY: Contour = (
    (-1, -27), (10, -41, 17, -48, 28, -47), (42, -46, 52, -33, 47, -19),
    (45, -12, 38, -6, 32, 0), (40, 7, 48, 16, 47, 26),
    (46, 41, 32, 50, 19, 46), (11, 44, 4, 37, -2, 30),
    (-10, 40, -18, 47, -28, 46), (-43, 45, -52, 32, -47, 17),
    (-44, 10, -38, 4, -32, -2), (-40, -9, -48, -18, -47, -28),
    (-45, -43, -31, -50, -19, -46), (-12, -44, -5, -36, -1, -27),
)
CHEVRON: Contour = (
    (-3, -10), (7, -2.6), (9, -1, 9, 1, 7, 2.6),
    (-3, 10), (-6.6, 12.6, -10.2, 7.4, -6.8, 4.9), (-0.3, 0),
    (-6.8, -4.9), (-10.2, -7.4, -6.6, -12.6, -3, -10),
)
SPARK: Contour = (
    (0, -14), (1.82, -14, 1.96, -7.84, 5.32, -5.04), (8.68, -1.82, 14, -1.82, 14, 0),
    (14, 1.82, 7.84, 1.96, 5.04, 5.32), (1.82, 8.68, 1.82, 14, 0, 14),
    (-1.82, 14, -1.96, 7.84, -5.32, 5.04), (-8.68, 1.82, -14, 1.82, -14, 0),
    (-14, -1.82, -7.84, -1.96, -5.04, -5.32), (-1.82, -8.68, -1.82, -14, 0, -14),
)
EYES = (CHEVRON, SPARK)


def eye_scale_for(pixels: int) -> float:
    # Preserve the open gap between the eyes at tray and favicon sizes.
    return 1.22 if pixels <= 20 else 1.14 if pixels <= 32 else 1.06 if pixels <= 48 else 1.0


def path_data(contour: Contour) -> str:
    return "".join(
        ("M" if not index else "L" if len(segment) == 2 else "C")
        + " ".join(str(v) for v in segment)
        for index, segment in enumerate(contour)
    ) + "Z"


def outline(contour: Contour):
    """Sample only the raster version. The renderer and favicon keep exact curves."""
    x, y = contour[0]
    yield x, y
    for segment in contour[1:]:
        if len(segment) == 2:
            x, y = segment
            yield x, y
            continue
        a, b, c, d, e, f = segment
        for i in range(1, 65):
            t = i / 64
            u = 1 - t
            yield (u**3*x + 3*u*u*t*a + 3*u*t*t*c + t**3*e,
                   u**3*y + 3*u*u*t*b + 3*u*t*t*d + t**3*f)
        x, y = e, f


Matrix = tuple[float, float, float, float, float, float]  # SVG a b c d e f


def multiply(m: Matrix, n: Matrix) -> Matrix:
    a, b, c, d, e, f = m
    a2, b2, c2, d2, e2, f2 = n
    return (a * a2 + c * b2, b * a2 + d * b2, a * c2 + c * d2, b * c2 + d * d2,
            a * e2 + c * f2 + e, b * e2 + d * f2 + f)


def rotation(degrees: float) -> Matrix:
    r = math.radians(degrees)
    return (math.cos(r), math.sin(r), -math.sin(r), math.cos(r), 0.0, 0.0)


def eye_matrices(eye_scale: float) -> list[Matrix]:
    x, y, size, angle = FACE
    face = multiply((size, 0, 0, size, x, y), rotation(angle))
    spread = 13 * (1 + (eye_scale - 1) * 0.6)
    return [multiply(face, (eye_scale, 0, 0, eye_scale, offset, 0)) for offset in (-spread, spread)]


def apply(matrix: Matrix, point: tuple[float, float]) -> tuple[float, float]:
    a, b, c, d, e, f = matrix
    x, y = point
    return (a * x + c * y + e, b * x + d * y + f)


def masks(pixels: int, view: tuple[float, float, float], eye_scale: float) -> tuple[Image.Image, Image.Image]:
    """Return anti-aliased (body, eyes) coverage masks at the requested size."""
    supersample = max(4, min(32, 4096 // pixels))
    size = pixels * supersample
    x0, y0, extent = view
    unit = size / extent

    def to_canvas(point):
        return ((point[0] - x0) * unit, (point[1] - y0) * unit)

    def draw_shape(mask: Image.Image, shape: Contour, transform: Matrix):
        ImageDraw.Draw(mask).polygon([to_canvas(apply(transform, p)) for p in outline(shape)], fill=255)

    body = Image.new("L", (size, size), 0)
    eyes = Image.new("L", (size, size), 0)
    draw_shape(body, BODY, rotation(TILT))
    for shape, matrix in zip(EYES, eye_matrices(eye_scale)):
        draw_shape(eyes, shape, multiply(rotation(TILT), matrix))

    shrink = lambda image: image.resize((pixels, pixels), Image.Resampling.BOX)
    return shrink(body), shrink(eyes)


def color_mark(pixels: int, view: tuple[float, float, float], eye_scale: float) -> Image.Image:
    body, eyes = masks(pixels, view, eye_scale)
    image = Image.composite(Image.new("RGB", body.size, EYE_COLOR), Image.new("RGB", body.size, BODY_COLOR), eyes)
    image.putalpha(body)
    return image


def template_mark(pixels: int, eye_scale: float) -> Image.Image:
    """macOS menu-bar Template Image: black silhouette with the eyes cut out."""
    body, eyes = masks(pixels, TIGHT_VIEW, eye_scale)
    image = Image.new("RGBA", body.size, (0, 0, 0, 0))
    image.putalpha(ImageChops.subtract(body, eyes))
    return image


def hex_color(rgb: tuple[int, int, int]) -> str:
    return "#" + "".join(f"{c:02X}" for c in rgb)


def svg_matrix(matrix: Matrix) -> str:
    return "matrix(" + " ".join(f"{v:.4f}" for v in matrix) + ")"


def svg_mark(eye_scale: float) -> str:
    x0, y0, extent = TIGHT_VIEW
    eyes = "".join(
        f'<path d="{path_data(shape)}" transform="{svg_matrix(m)}" fill="{hex_color(EYE_COLOR)}"/>'
        for shape, m in zip(EYES, eye_matrices(eye_scale))
    )
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" '
        f'viewBox="{x0} {y0} {extent} {extent}"><g transform="rotate({TILT})">'
        f'<path d="{path_data(BODY)}" fill="{hex_color(BODY_COLOR)}"/>{eyes}</g></svg>\n'
    )


def interface_geometry_module() -> str:
    x, y, extent = TIGHT_VIEW
    return (
        "// Generated by scripts/generate-brand-assets.py. Do not edit by hand.\n"
        f'export const BRAND_MARK_VIEW_BOX = "{x} {y} {extent} {extent}";\n'
        f'export const BRAND_MARK_BODY_PATH = "{path_data(BODY)}";\n'
        f'export const BRAND_MARK_BODY_COLOR = "{hex_color(BODY_COLOR)}";\n'
        f'export const BRAND_MARK_EYE_PATHS = ["{path_data(CHEVRON)}", "{path_data(SPARK)}"] as const;\n'
        f'export const BRAND_MARK_EYE_COLOR = "{hex_color(EYE_COLOR)}";\n'
        f'export const BRAND_MARK_TILT = {TILT};\n'
        f'export const BRAND_MARK_FACE = [{", ".join(map(str, FACE))}] as const;\n'
    )


def save_png(image: Image.Image, destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    image.save(destination, format="PNG", optimize=True)


def generate_brand_assets() -> None:
    # Renderer marks: BrandMark draws the 30-54 px interface mark inline from this
    # module; browser tabs get a 16 px favicon.
    INTERFACE_GEOMETRY_PATH.write_text(interface_geometry_module(), encoding="ascii")
    (BRAND_ROOT / "lxe-agent-favicon.svg").write_text(svg_mark(eye_scale_for(16)), encoding="ascii")

    # Application icon: the bare mark on a transparent canvas, about 83% wide.
    app_icon = color_mark(1024, APP_ICON_VIEW, 1.0)
    save_png(app_icon, DESKTOP_BUILD_ROOT / "icon-win.png")
    save_png(app_icon, DESKTOP_BUILD_ROOT / "icon-mac.png")

    # The loopback server closes after the callback, so the page embeds its logo
    # (shown at 40 CSS px; 96 px covers high-density screens).
    callback_png = BytesIO()
    color_mark(96, TIGHT_VIEW, eye_scale_for(40)).save(callback_png, format="PNG", optimize=True)
    CALLBACK_LOGO_PATH.parent.mkdir(parents=True, exist_ok=True)
    CALLBACK_LOGO_PATH.write_text(
        "data:image/png;base64," + b64encode(callback_png.getvalue()).decode("ascii") + "\n",
        encoding="ascii",
    )

    # Windows tray: every ICO frame is drawn at its own size, not scaled down.
    frames = [color_mark(size, TIGHT_VIEW, eye_scale_for(size)) for size in WINDOWS_TRAY_SIZES]
    frames[-1].save(
        DESKTOP_BUILD_ROOT / "tray-win.ico",
        format="ICO",
        sizes=[(size, size) for size in WINDOWS_TRAY_SIZES],
        append_images=frames[:-1],
    )

    # macOS tray is 16 pt; the @2x file is the same 16 pt mark at double density.
    save_png(template_mark(16, eye_scale_for(16)), DESKTOP_BUILD_ROOT / "tray-macTemplate.png")
    save_png(template_mark(32, eye_scale_for(16)), DESKTOP_BUILD_ROOT / "tray-macTemplate@2x.png")


if __name__ == "__main__":
    generate_brand_assets()
