"""Prepare the macOS WebDriver client from Desktop's managed CLI process."""
from __future__ import annotations

import platform
from pathlib import Path

from services.browser.store.ziniao_browser_client import ZiniaoBrowserClient
from shared.process_lock import interprocess_lock


def run(_arguments: dict) -> dict[str, bool]:
    if platform.system() != "Darwin":
        raise RuntimeError("Desktop Ziniao automation startup is only needed on macOS")
    lock = Path.home() / "Library" / "Caches" / "com.lxe.agent" / "ziniao-automation.lock"
    with interprocess_lock(lock, timeout_seconds=580):
        ZiniaoBrowserClient().open_client(allow_cleanup=False)
    return {"ready": True}
