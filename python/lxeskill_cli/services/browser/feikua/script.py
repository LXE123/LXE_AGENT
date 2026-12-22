"""Attach-only adapter for the shared browser script worker."""

from contextlib import contextmanager
from functools import partial
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from .client import FeikuaError
from .commands import locked_store
from .progress import Progress


def select_tab(browser, host: str | None) -> None:
    """Never guess between two shops' pages, use extension pages or navigate to create a target."""
    original = browser.current_window_handle
    pages, blanks = [], []
    try:
        for handle in browser.window_handles:
            browser.switch_to.window(handle)
            url = browser.current_url
            parsed = urlsplit(url)
            if parsed.scheme in ("http", "https") and parsed.hostname:
                if not host or parsed.hostname.casefold() == host.casefold():
                    pages.append((handle, parsed.hostname))
            elif not host and url == "about:blank":
                blanks.append((handle, None))
        candidates = pages or blanks
        if not candidates:
            raise FeikuaError("script_tab_missing", "未找到匹配的普通网页或空白页。请先在飞跨店铺中打开目标页。")
        if len(candidates) != 1:
            raise FeikuaError("script_tab_ambiguous", f"匹配到 {len(candidates)} 个标签页，请指定 --tab-host 或只保留一个目标页。")
        handle, hostname = candidates[0]
        browser.switch_to.window(handle)
        url = browser.current_url
        current = urlsplit(url)
        same_page = (current.scheme in ("http", "https") and current.hostname == hostname
                     if hostname else url == "about:blank")
        if browser.current_window_handle != handle or not same_page:
            raise FeikuaError("script_tab_changed", "选取期间目标标签页或主机名已变化。")
        if "/verify/captcha" in current.path:
            raise FeikuaError("verification_required", "目标页需要人工验证，未执行脚本。")
    except Exception:
        if original in browser.window_handles:
            browser.switch_to.window(original)
        raise


@contextmanager
def download_directory(browser, output: Path):
    # Feikua has no per-store downloadPath. Scope this Chromium browser setting
    # to the trigger, leaving all page operations on the standard WebDriver API.
    with TemporaryDirectory(dir=output, prefix=".download-") as folder:
        try:
            browser.execute_cdp_cmd("Browser.setDownloadBehavior", {"behavior": "allow", "downloadPath": folder})
            yield Path(folder)
        finally:
            browser.execute_cdp_cmd("Browser.setDownloadBehavior", {"behavior": "default"})


@contextmanager
def running_browser(selector: dict, tab_host: str | None, output: Path, progress: Progress = Progress()):
    with locked_store(selector, progress) as session:
        shop, process = session.current()
        if not process and shop.status == "idle":
            raise FeikuaError("store_not_running", "店铺未运行，请先执行 lxeskill feikua store open。")
        if shop.status != "running" or not process or not process.bound:
            raise FeikuaError("store_unattachable", f"无法接管店铺，未启动或重启。status={shop.status}, "
                              f"found={bool(process)}, debug_port_bound={bool(process and process.bound)}")
        with session.connection(process) as (browser, *_):
            select_tab(browser, tab_host)
            yield browser, partial(download_directory, browser, output)
