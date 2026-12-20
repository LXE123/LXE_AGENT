"""Read native AXWindow titles only. No keystrokes, page inspection or permission prompts."""

import ctypes as c
from contextlib import contextmanager

from .client import FeikuaError


_ax = c.CDLL("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices")
_cf = c.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
_ptr = c.c_void_p
_utf8 = 0x08000100


def _bind(lib, symbol, result, *args):
    func = getattr(lib, symbol)
    func.restype, func.argtypes = result, args
    return func


trusted = _bind(_ax, "AXIsProcessTrusted", c.c_bool)
_application = _bind(_ax, "AXUIElementCreateApplication", _ptr, c.c_int)
_copy = _bind(_ax, "AXUIElementCopyAttributeValue", c.c_int, _ptr, _ptr, c.POINTER(_ptr))
_release = _bind(_cf, "CFRelease", None, _ptr)
_key = _bind(_cf, "CFStringCreateWithCString", _ptr, _ptr, c.c_char_p, c.c_uint32)
_type = _bind(_cf, "CFGetTypeID", c.c_ulong, _ptr)
_string_type = _bind(_cf, "CFStringGetTypeID", c.c_ulong)
_array_type = _bind(_cf, "CFArrayGetTypeID", c.c_ulong)
_count = _bind(_cf, "CFArrayGetCount", c.c_long, _ptr)
_item = _bind(_cf, "CFArrayGetValueAtIndex", _ptr, _ptr, c.c_long)
_text = _bind(_cf, "CFStringGetCString", c.c_bool, _ptr, c.c_char_p, c.c_long, c.c_uint32)


@contextmanager
def _attribute(node, attr: bytes, expected_type):
    key = _key(None, attr, _utf8)
    value = _ptr()
    try:
        status = _copy(node, key, c.byref(value))
        if status or not value or _type(value) != expected_type:
            raise FeikuaError("window_unavailable", f"{attr.decode()} AXError={status}")
        yield value
    finally:
        if value:
            _release(value)
        _release(key)


def _string(node, attr: bytes) -> str:
    with _attribute(node, attr, _string_type()) as value:
        buf = c.create_string_buffer(8192)
        if not _text(value, buf, len(buf), _utf8):
            raise FeikuaError("window_unavailable", f"CFStringGetCString failed for {attr.decode()}")
        return buf.value.decode("utf-8")


def titles(pid: int) -> list[str]:
    if not trusted():
        raise FeikuaError("accessibility_required", "请在 macOS 辅助功能中授权运行 LXE 的应用。")
    app = _application(pid)
    if not app:
        raise FeikuaError("window_unavailable", "AXUIElementCreateApplication failed")
    result = []
    try:
        with _attribute(app, b"AXWindows", _array_type()) as windows:
            for i in range(_count(windows)):
                node = _item(windows, i)
                # Feikua also lists hover tooltips, which have no AXSubrole.
                if _string(node, b"AXRole") == "AXHelpTag":
                    continue
                # Chromium also lists transient download bubbles as AXUnknown.
                if _string(node, b"AXSubrole") == "AXStandardWindow":
                    result.append(_string(node, b"AXTitle"))
        return result
    finally:
        _release(app)
