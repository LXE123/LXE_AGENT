"""Resolve ChromeDriver by the running Chromium build, never Feikua's release number."""

from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass
import io
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import tempfile
import time
from zipfile import BadZipFile, ZipFile

from requests import RequestException
from selenium import webdriver
from selenium.common.exceptions import WebDriverException
from selenium.webdriver.chrome.service import Service
from selenium.webdriver.common.selenium_manager import SeleniumManager

from shared.infra.net import build_child_env, external_requests_session
from shared.process_lock import InterProcessLockTimeout, interprocess_lock
from shared.repository import state_root
from services.browser.tools.driver_session import detach_driver

from .client import FeikuaError, diagnostic


@dataclass(frozen=True)
class Driver:
    path: Path
    version: str
    cached: bool
    manager_error: str = ""


def cache_root() -> Path:
    return state_root() / "feikua" / "webdriver"


def _platform() -> str:
    if os.name == "nt":
        return "win64" if platform.machine().endswith("64") else "win32"
    return "mac-arm64" if platform.machine() == "arm64" else "mac-x64"


def _candidates() -> list[Path]:
    folder = cache_root() / "chromedriver" / _platform()
    name = "chromedriver.exe" if os.name == "nt" else "chromedriver"
    paths = [p for p in folder.glob(f"*/{name}") if p.is_file()
             and re.fullmatch(r"\d+\.\d+\.\d+\.\d+", p.parent.name)]
    return sorted(paths, key=lambda p: tuple(map(int, p.parent.name.split("."))), reverse=True)


def doctor() -> dict:
    return {"manager_available": SeleniumManager._get_binary().is_file(),
            "platform": _platform(), "cache": str(cache_root()),
            "cached_versions": [p.parent.name for p in _candidates()]}


def _manager_download(version: str) -> Path:
    # Only the bundled manager's default Chrome for Testing source. Do not inherit
    # a host proxy, mirror, automatic browser download or custom PATH binaries.
    env = {k: v for k, v in build_child_env().items() if not k.upper().startswith("SE_")}
    if (cache_root() / "se-config.toml").exists():
        raise FeikuaError("driver_config_conflict", "飞跨驱动目录中存在额外的 se-config.toml。")
    proc = subprocess.run([
        str(SeleniumManager._get_binary()), "--driver", "chromedriver", "--browser", "chrome",
        "--browser-version", version, "--cache-path", str(cache_root()), "--output", "json",
        "--skip-browser-in-path", "--skip-driver-in-path", "--avoid-browser-download",
        "--avoid-stats", "--timeout", "35" if os.name == "nt" else "120",
    ], capture_output=True, encoding="utf-8", errors="replace", env=env, timeout=150)
    try:
        result = json.loads(proc.stdout)["result"]
        if proc.returncode or result.get("code") != 0 or not result.get("driver_path"):
            raise FeikuaError("driver_download_failed",
                              f"Selenium Manager exit {proc.returncode}: {diagnostic(result.get('message') or proc.stderr)}")
        return Path(result["driver_path"])
    except (ValueError, KeyError, TypeError) as exc:
        raise FeikuaError("driver_download_failed", f"{exc}: {diagnostic(proc.stderr or proc.stdout)}") from exc


def _google_download(build: str) -> Path:
    """Direct fallback for Manager transport failures. Only extract the expected binary."""
    release = "https://googlechromelabs.github.io/chrome-for-testing/LATEST_RELEASE_" + build
    with external_requests_session.get(release, timeout=(5, 15), allow_redirects=False) as response:
        version = response.text.strip()
        if response.status_code != 200 or not re.fullmatch(re.escape(build) + r"\.\d+", version):
            raise FeikuaError("driver_download_failed", f"LATEST_RELEASE_{build} HTTP {response.status_code}: "
                              f"{diagnostic(version)}")
    target = _platform()
    name = "chromedriver.exe" if os.name == "nt" else "chromedriver"
    url = f"https://storage.googleapis.com/chrome-for-testing-public/{version}/{target}/chromedriver-{target}.zip"
    deadline = time.monotonic() + 120
    data = io.BytesIO()
    with external_requests_session.get(url, stream=True, timeout=(8, 45), allow_redirects=False) as response:
        if response.status_code != 200:
            raise FeikuaError("driver_download_failed", f"ChromeDriver {version} HTTP {response.status_code}")
        for chunk in response.iter_content(128 * 1024):
            if time.monotonic() > deadline or data.tell() + len(chunk) > 64 * 1024 * 1024:
                raise FeikuaError("driver_download_failed", f"ChromeDriver {version} 下载超过 120 秒或 64 MiB。")
            data.write(chunk)
    path = cache_root() / "chromedriver" / target / version / name
    with ZipFile(data) as archive:
        entry = archive.getinfo(f"chromedriver-{target}/{name}")
        if not 0 < entry.file_size <= 128 * 1024 * 1024:
            raise FeikuaError("driver_download_failed", f"Invalid driver size: {entry.file_size}")
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
            binary = Path(tmp) / name
            binary.write_bytes(archive.read(entry))  # Checks ZIP CRC before publishing.
            binary.chmod(0o700)
            os.replace(binary, path)
    return path


def _download(version: str) -> tuple[Path, str]:
    try:
        return _manager_download(version), ""
    except (FeikuaError, subprocess.TimeoutExpired) as manager:
        if isinstance(manager, FeikuaError) and manager.code != "driver_download_failed":
            raise
        message = diagnostic(manager)
        try:
            return _google_download(version.rsplit(".", 1)[0]), message
        except (FeikuaError, RequestException, BadZipFile, KeyError, OSError) as exc:
            raise FeikuaError("driver_download_failed", f"{message} | Google: {diagnostic(exc)}") from exc


def _resolve_locked(version: str) -> Driver:
    build = version.rsplit(".", 1)[0]
    path = next((p for p in _candidates() if p.parent.name.startswith(build + ".")), None)
    cached = path is not None
    manager_error = ""
    if path is None:
        path, manager_error = _download(version)
    if path not in _candidates() or not path.resolve().is_relative_to(cache_root().resolve()):
        raise FeikuaError("driver_invalid", f"ChromeDriver 返回的文件路径与缓存目录或平台不匹配: {path}")
    result = subprocess.run([str(path), "--version"], capture_output=True, encoding="utf-8",
                            errors="replace", timeout=10)
    match = re.match(r"ChromeDriver (\d+\.\d+\.\d+\.\d+)\b", result.stdout)
    if result.returncode or not match or match[1].rsplit(".", 1)[0] != build:
        raise FeikuaError("driver_mismatch", f"Chromium {version}, --version exit {result.returncode}: "
                          f"{diagnostic(result.stdout or result.stderr)}")
    return Driver(path, match[1], cached, manager_error)


def resolve_driver(version: str) -> Driver:
    # Serialize downloads and manager metadata writes, even across different shops.
    try:
        with interprocess_lock(cache_root() / ".download.lock", timeout_seconds=330):
            return _resolve_locked(version)
    except InterProcessLockTimeout as exc:
        raise FeikuaError("driver_busy", diagnostic(exc)) from exc


@contextmanager
def attached(binary: Driver, port: int):
    options = webdriver.ChromeOptions()
    options.debugger_address = f"127.0.0.1:{port}"
    options.add_experimental_option("enableExtensionTargets", True)
    service = Service(executable_path=str(binary.path))
    if Path(service.path) != binary.path or service.env_path() not in (None, "", str(binary.path)):
        raise FeikuaError("driver_config_conflict", "SE_CHROMEDRIVER 覆盖了已验证的驱动路径。")
    driver = None
    try:
        driver = webdriver.Chrome(service=service, options=options)
        yield driver
    except WebDriverException as exc:
        raise FeikuaError("attach_failed", diagnostic(exc)) from exc
    finally:
        if driver is not None:
            detach_driver(driver)
        else:
            service.stop()
