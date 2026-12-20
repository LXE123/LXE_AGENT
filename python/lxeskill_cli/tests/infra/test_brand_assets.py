import importlib.util
from pathlib import Path

from PIL import Image, ImageChops


REPOSITORY_ROOT = Path(__file__).resolve().parents[4]
DASHBOARD_BRAND_ROOT = (
    REPOSITORY_ROOT / "apps" / "dashboard" / "src" / "assets" / "brand"
)
DESKTOP_BUILD_ROOT = REPOSITORY_ROOT / "apps" / "desktop" / "build"
BODY = (0xFF, 0x51, 0x1C)
EYE = (0xFF, 0xFE, 0xF9)


def load_generator():
    spec = importlib.util.spec_from_file_location(
        "generate_brand_assets", REPOSITORY_ROOT / "scripts" / "generate-brand-assets.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_application_icon_is_the_bare_mark_on_a_transparent_canvas() -> None:
    icon = Image.open(DESKTOP_BUILD_ROOT / "icon-mac.png").convert("RGBA")

    assert icon.size == (1024, 1024)
    assert Image.open(DESKTOP_BUILD_ROOT / "icon-win.png").tobytes() == icon.tobytes()
    corners = ((0, 0), (1023, 0), (0, 1023), (1023, 1023))
    assert all(icon.getpixel(point)[3] == 0 for point in corners)
    # About 83% of the canvas, centred, with no tile behind the mark.
    left, top, right, bottom = icon.getbbox()
    assert 820 <= right - left <= 880 and 820 <= bottom - top <= 880
    assert icon.getpixel((512, 800)) == (*BODY, 255)
    # Opaque pixels are body or eye colour, apart from the anti-aliased eye edges.
    opaque = [pixel[:3] for pixel in icon.get_flattened_data() if pixel[3] == 255]
    exact = sum(color in (BODY, EYE) for color in opaque)
    assert exact / len(opaque) > 0.98
    assert EYE in opaque


def test_chevron_and_spark_stay_separate_and_inside_the_x_at_every_scale() -> None:
    generator = load_generator()
    for size in (*generator.WINDOWS_TRAY_SIZES, 1024):
        scale = generator.eye_scale_for(size)
        left, right = [
            [generator.apply(matrix, point) for point in generator.outline(shape)]
            for shape, matrix in zip(generator.EYES, generator.eye_matrices(scale), strict=True)
        ]
        assert max(x for x, _ in left) < min(x for x, _ in right)
        chevron_height = max(y for _, y in left) - min(y for _, y in left)
        spark_height = max(y for _, y in right) - min(y for _, y in right)
        assert spark_height > chevron_height
        body, eyes = generator.masks(256, generator.TIGHT_VIEW, scale)
        assert ImageChops.subtract(eyes, body).getbbox() is None


def test_checked_in_assets_match_the_generator() -> None:
    generator = load_generator()
    geometry = REPOSITORY_ROOT / "apps" / "dashboard" / "src" / "shared" / "ui" / "brand-mark-geometry.ts"
    assert geometry.read_text(encoding="ascii") == generator.interface_geometry_module()
    assert (DASHBOARD_BRAND_ROOT / "lxe-agent-favicon.svg").read_text(encoding="ascii") == generator.svg_mark(generator.eye_scale_for(16))
    expected = generator.color_mark(1024, generator.APP_ICON_VIEW, 1.0)
    assert Image.open(DESKTOP_BUILD_ROOT / "icon-mac.png").convert("RGBA").tobytes() == expected.tobytes()


def test_tray_assets_have_expected_sizes_and_template_pixels() -> None:
    with Image.open(DESKTOP_BUILD_ROOT / "tray-win.ico") as windows_icon:
        assert windows_icon.ico.sizes() == {(16, 16), (20, 20), (24, 24), (32, 32), (40, 40), (48, 48)}

    for filename, size in (("tray-macTemplate.png", 16), ("tray-macTemplate@2x.png", 32)):
        template = Image.open(DESKTOP_BUILD_ROOT / filename).convert("RGBA")
        assert template.size == (size, size)
        assert template.getbbox() is not None
        assert template.convert("RGB").getextrema() == ((0, 0), (0, 0), (0, 0))
        # The eyes are cut out of the silhouette, so some interior pixels are clear.
        centre_row = [template.getpixel((x, size // 2 - 1))[3] for x in range(size // 4, size * 3 // 4)]
        assert min(centre_row) < 128 < max(centre_row)
