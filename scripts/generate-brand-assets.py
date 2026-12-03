"""Generate every LXE Agent logo asset from one geometric definition.

The mark is an orange "bitten" circle with two cream half-loaf eyes. The eyes
sit on a sphere and the head is turned slightly to the left (away from the
bite), using the same projection as the animated mascot. Small renders enlarge
the eyes so they stay readable.

Run `uv run --frozen python scripts/generate-brand-assets.py` after changing a
constant below; it rewrites the SVGs, PNGs, ICO and the OAuth page data URL.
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
# The interface mark is drawn at 30-54 px, so its eyes are enlarged a little.
INTERFACE_EYE_SCALE = 1.1
WINDOWS_TRAY_SIZES = (16, 20, 24, 32, 40, 48)

BODY_COLOR = (0xEE, 0x71, 0x30)
EYE_COLOR = (0xFF, 0xF4, 0xE8)

# Geometry in a 120-unit canvas.
BODY_CENTER = (60.0, 60.0)
BODY_RADIUS = 48.0
# The bite is a circle of radius 13 through these two points on the body edge.
BITE_EDGE = ((85.8, 19.47), (101.86, 36.43))
BITE_RADIUS = 13.0
BODY_PATH = "M85.8 19.47A48 48 0 1 0 101.86 36.43A13 13 0 0 1 85.8 19.47Z"

EYE_RADIUS = 12.0
EYE_SPACING = 43.0
EYE_SHAPE_SCALE = (1.05, 1.15)
EYE_PATH = "M-1 .65C-1 -.4 -.55 -.8 0 -.8C.55 -.8 1 -.4 1 .65Q1 .8 .85 .8L-.85 .8Q-1 .8 -1 .65Z"
# Head turn: negative yaw looks left, negative pitch looks slightly up.
HEAD_YAW = -0.3
HEAD_PITCH = -0.08
# Glance poses for the animated interface mark, in the same look units. Each keeps
# the eyes at least two units inside the rim (checked by the brand asset test).
EYE_POSES = {
    "rest": (HEAD_YAW, HEAD_PITCH),
    "left": (-0.6, -0.05),
    "right": (0.35, -0.12),
    "up": (-0.25, -0.5),
}

# Visible area: tight for UI and tray marks; padded for application icons.
TIGHT_VIEW = (10.0, 10.0, 100.0)
APP_ICON_VIEW = (2.0, 2.0, 116.0)


def eye_scale_for(pixels: int) -> float:
    """Enlarge the eyes as the rendered mark gets smaller."""
    if pixels <= 16:
        return 1.45
    if pixels <= 24:
        return 1.25
    if pixels <= 32:
        return 1.15
    if pixels <= 48:
        return 1.08
    return 1.0


Matrix = tuple[float, float, float, float, float, float]  # SVG a b c d e f


def multiply(m: Matrix, n: Matrix) -> Matrix:
    a, b, c, d, e, f = m
    a2, b2, c2, d2, e2, f2 = n
    return (a * a2 + c * b2, b * a2 + d * b2, a * c2 + c * d2, b * c2 + d * d2,
            a * e2 + c * f2 + e, b * e2 + d * f2 + f)


def rotation(degrees: float) -> Matrix:
    r = math.radians(degrees)
    return (math.cos(r), math.sin(r), -math.sin(r), math.cos(r), 0.0, 0.0)


def eye_matrices(eye_scale: float, lx: float = HEAD_YAW, ly: float = HEAD_PITCH) -> list[Matrix]:
    """Project both eyes onto the sphere and squash them radially by depth."""
    sphere = BODY_RADIUS
    lat = math.asin(-4 / sphere)
    lon = math.asin(EYE_SPACING / 2 / (sphere * math.cos(lat)))
    yaw, pitch = lx * 0.6, ly * 0.55
    matrices = []
    for side in (-1, 1):
        x = math.cos(lat) * math.sin(side * lon)
        y = math.sin(lat)
        z = math.cos(lat) * math.cos(side * lon)
        x1 = x * math.cos(yaw) + z * math.sin(yaw)
        z1 = -x * math.sin(yaw) + z * math.cos(yaw)
        y2 = y * math.cos(pitch) + z1 * math.sin(pitch)
        z2 = -y * math.sin(pitch) + z1 * math.cos(pitch)
        angle = math.degrees(math.atan2(y2, x1))
        position = (1.0, 0.0, 0.0, 1.0, BODY_CENTER[0] + sphere * x1, BODY_CENTER[1] + sphere * y2)
        squash = (z2 * eye_scale, 0.0, 0.0, eye_scale, 0.0, 0.0)
        shape = (EYE_RADIUS * EYE_SHAPE_SCALE[0], 0.0, 0.0, EYE_RADIUS * EYE_SHAPE_SCALE[1], 0.0, 0.0)
        matrix = position
        for step in (rotation(angle), squash, rotation(-angle), shape):
            matrix = multiply(matrix, step)
        matrices.append(matrix)
    return matrices


def eye_outline() -> list[tuple[float, float]]:
    """Sample EYE_PATH (unit half-loaf) into a closed polygon."""
    def cubic(p0, p1, p2, p3, steps=48):
        return [tuple((1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t ** 2 * c + t ** 3 * d
                      for a, b, c, d in zip(p0, p1, p2, p3))
                for t in (i / steps for i in range(1, steps + 1))]

    def quadratic(p0, p1, p2, steps=12):
        return [tuple((1 - t) ** 2 * a + 2 * (1 - t) * t * b + t ** 2 * c for a, b, c in zip(p0, p1, p2))
                for t in (i / steps for i in range(1, steps + 1))]

    points = [(-1.0, 0.65)]
    points += cubic((-1, 0.65), (-1, -0.4), (-0.55, -0.8), (0, -0.8))
    points += cubic((0, -0.8), (0.55, -0.8), (1, -0.4), (1, 0.65))
    points += quadratic((1, 0.65), (1, 0.8), (0.85, 0.8))
    points.append((-0.85, 0.8))
    points += quadratic((-0.85, 0.8), (-1, 0.8), (-1, 0.65))
    return points


def bite_center() -> tuple[float, float]:
    (x1, y1), (x2, y2) = BITE_EDGE
    mx, my = (x1 + x2) / 2, (y1 + y2) / 2
    chord = math.hypot(x2 - x1, y2 - y1)
    offset = math.sqrt(BITE_RADIUS ** 2 - (chord / 2) ** 2)
    nx, ny = (y2 - y1) / chord, -(x2 - x1) / chord
    candidates = [(mx + nx * offset, my + ny * offset), (mx - nx * offset, my - ny * offset)]
    # The bite circle's centre lies outside the body, so the notch stays shallow.
    return max(candidates, key=lambda p: math.hypot(p[0] - BODY_CENTER[0], p[1] - BODY_CENTER[1]))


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

    def circle(draw, center, radius, fill):
        cx, cy = to_canvas(center)
        r = radius * unit
        draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=fill)

    body = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(body)
    circle(draw, BODY_CENTER, BODY_RADIUS, 255)
    circle(draw, bite_center(), BITE_RADIUS, 0)

    eyes = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(eyes)
    outline = eye_outline()
    for matrix in eye_matrices(eye_scale):
        draw.polygon([to_canvas(apply(matrix, p)) for p in outline], fill=255)
    eyes = ImageChops.darker(eyes, body)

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
        f'<path d="{EYE_PATH}" transform="{svg_matrix(m)}" fill="{hex_color(EYE_COLOR)}"/>'
        for m in eye_matrices(eye_scale)
    )
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{extent:g}" height="{extent:g}" '
        f'viewBox="{x0:g} {y0:g} {extent:g} {extent:g}">'
        f'<path d="{BODY_PATH}" fill="{hex_color(BODY_COLOR)}"/>{eyes}</svg>\n'
    )


def interface_geometry_module() -> str:
    """The interface mark as TypeScript, so BrandMark can draw it inline and animate the eyes."""
    x0, y0, extent = TIGHT_VIEW
    poses = []
    for name, look in EYE_POSES.items():
        eyes = eye_matrices(INTERFACE_EYE_SCALE, *look)
        matrices = ["[" + ", ".join(f"{v:.4f}" for v in matrix) + "]" for matrix in eyes]
        poses.append(f"  {name}: [{', '.join(matrices)}],\n")
    return (
        "// Generated by scripts/generate-brand-assets.py. Do not edit by hand.\n"
        f'export const BRAND_MARK_VIEW_BOX = "{x0:g} {y0:g} {extent:g} {extent:g}";\n'
        f'export const BRAND_MARK_BODY_PATH = "{BODY_PATH}";\n'
        f'export const BRAND_MARK_BODY_COLOR = "{hex_color(BODY_COLOR)}";\n'
        f'export const BRAND_MARK_EYE_PATH = "{EYE_PATH}";\n'
        f'export const BRAND_MARK_EYE_COLOR = "{hex_color(EYE_COLOR)}";\n'
        "/** Left eye, then right eye. Each places the unit eye path on the turned head. */\n"
        "export const BRAND_MARK_EYE_POSES = {\n"
        f"{''.join(poses)}"
        "} as const;\n"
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
