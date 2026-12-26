import os
import platform
import sys

import pytest

from shared.filesystem import filesystem_path


def pytest_configure(config):
    """Use the prepared checkout for direct pytest runs, before Office skip conditions are evaluated."""
    if "LXE_OFFICE_NODE" in os.environ or "LXE_OFFICE_CLI" in os.environ:
        return
    arch = {"amd64": "x64", "x86_64": "x64", "arm64": "arm64"}.get(platform.machine().lower())
    if not arch or sys.platform not in {"darwin", "win32"}:
        return
    runtime = config.rootpath / "build" / "desktop-runtime" / f"{sys.platform}-{arch}"
    node = runtime / "node" / ("node.exe" if sys.platform == "win32" else "node")
    cli = runtime / "office/node_modules/@deepseek-ai/libreoffice-kit/lib/cli.js"
    if node.is_file() and cli.is_file():
        env = pytest.MonkeyPatch()
        config.add_cleanup(env.undo)
        env.setenv("LXE_OFFICE_NODE", str(node))
        env.setenv("LXE_OFFICE_CLI", str(cli))


@pytest.fixture
def long_dir(tmp_path):
    """Create a display path beyond MAX_PATH with individually short components."""
    path = tmp_path
    while len(str(path)) <= 260:
        path /= "long-directory-with-spaces and 字符"
    filesystem_path(path).mkdir(parents=True, exist_ok=True)
    return path


@pytest.fixture(autouse=True)
def isolate_company_server(monkeypatch):
    # CLI tests must never record or upload command calls. Many tests set LXE_DATA_SERVER_URL
    # themselves, so the URL alone cannot keep calls away from the company server.
    # Subprocesses inherit the switch; tests that build their own environment must keep it.
    monkeypatch.setenv("LXESKILL_COMMAND_USAGE", "off")
    monkeypatch.setenv("LXE_DATA_SERVER_URL", "disabled-in-tests")
