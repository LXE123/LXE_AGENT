from base64 import b64decode
from io import BytesIO
from pathlib import Path

from PIL import Image


REPOSITORY_ROOT = Path(__file__).resolve().parents[4]
DESKTOP_BUILD_ROOT = REPOSITORY_ROOT / "apps" / "desktop" / "build"
ORANGE = (253, 93, 1, 255)
WHITE = (255, 255, 255, 255)


def assert_lr_mark(image: Image.Image) -> None:
    assert image.mode == "RGBA"
    assert image.getpixel((0, 0))[3] == 0
    left, top, right, bottom = image.getbbox()
    assert abs(left + right - image.width) <= 1
    assert abs(top + bottom - image.height) <= 1

    def sample(x: float, y: float):
        return image.getpixel((int(left + x * (right - left)), int(top + y * (bottom - top))))

    assert sample(0.5, 0.1) == ORANGE
    assert sample(0.30, 0.5) == WHITE  # L
    assert sample(0.53, 0.5) == WHITE  # R
    assert sample(0.62, 0.4) == ORANGE  # R counter
    assert sample(0.59, 0.87) == WHITE  # wave


def test_desktop_icons_keep_platform_insets_and_a_transparent_background() -> None:
    for platform, inset in (("mac", 100), ("win", 40)):
        with Image.open(DESKTOP_BUILD_ROOT / f"icon-{platform}.png") as icon:
            assert icon.size == (1024, 1024)
            assert icon.getbbox()[1] == inset
            assert_lr_mark(icon)


def test_oauth_callback_embeds_the_lr_mark() -> None:
    path = REPOSITORY_ROOT / "apps" / "agent-cli" / "src" / "assets" / "lxe-agent-logo.data-url.txt"
    prefix, data = path.read_text(encoding="ascii").strip().split(",", 1)
    assert prefix == "data:image/png;base64"
    with Image.open(BytesIO(b64decode(data, validate=True))) as icon:
        assert icon.size == (96, 96)
        assert_lr_mark(icon)


def test_windows_application_uses_lr_at_every_icon_size() -> None:
    with Image.open(DESKTOP_BUILD_ROOT / "icon-win.ico") as app, Image.open(
        DESKTOP_BUILD_ROOT / "tray-win.ico"
    ) as tray:
        large = {(64, 64), (96, 96), (128, 128), (256, 256)}
        assert app.ico.sizes() == tray.ico.sizes() | large
        for size in tray.ico.sizes():
            assert app.ico.getimage(size).tobytes() == tray.ico.getimage(size).tobytes()
        for size in large:
            assert_lr_mark(app.ico.getimage(size))


def test_windows_tray_frames_preserve_color_and_antialiasing() -> None:
    with Image.open(DESKTOP_BUILD_ROOT / "tray-win.ico") as icon:
        assert icon.ico.sizes() == {(16, 16), (20, 20), (24, 24), (32, 32), (40, 40), (48, 48)}
        for size in icon.ico.sizes():
            frame = icon.ico.getimage(size)
            assert frame.size == size
            assert frame.getpixel((size[0] // 2, 1)) == ORANGE
            assert len(frame.getchannel("A").getcolors()) > 2
            assert max(frame.getchannel("B").getextrema()) > 230


def test_menu_bar_templates_cut_letters_and_wave_out_of_the_silhouette() -> None:
    for suffix, size in (("", 16), ("@2x", 32)):
        with Image.open(DESKTOP_BUILD_ROOT / f"tray-macTemplate{suffix}.png") as template:
            assert template.size == (size, size)
            assert template.convert("RGB").getextrema() == ((0, 0), (0, 0), (0, 0))
            alpha = template.getchannel("A")
            assert alpha.getpixel((size // 2, 1)) == 255
            assert alpha.getpixel((int(size * 0.30), size // 2)) < 128
            assert alpha.getpixel((int(size * 0.59), int(size * 0.87))) < 128
