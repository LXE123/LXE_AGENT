"""Resolve ChromeDriver by the running Chromium build, never Feikua's release number."""

from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass
import io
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

from shared.infra.net import external_requests_session
from shared.process_lock import InterProcessLockTimeout, interprocess_lock
from shared.repository import state_root
from services.browser.tools.driver_session import detach_driver

from .client import FeikuaError, diagnostic
from .progress import Progress


@dataclass(frozen=True)
class Driver:
    path: Path
    version: str
    cached: bool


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
    return {"platform": _platform(), "cache": str(cache_root()),
            "cached_versions": [p.parent.name for p in _candidates()]}


def _google_download(build: str, progress: Progress) -> Path:
    """Use the running build's official Chrome for Testing release directly."""
    progress("driver_lookup", f"缓存未命中，正在向 Google 查询 {build} 对应的驱动。", driver_cached=False)
    release = "https://googlechromelabs.github.io/chrome-for-testing/LATEST_RELEASE_" + build
    with external_requests_session.get(release, timeout=(5, 15), allow_redirects=False) as response:
        version = response.text.strip()
        if response.status_code != 200 or not re.fullmatch(re.escape(build) + r"\.\d+", version):
            raise FeikuaError("driver_download_failed", f"LATEST_RELEASE_{build} HTTP {response.status_code}: "
                              f"{diagnostic(version)}")
    target = _platform()
    name = "chromedriver.exe" if os.name == "nt" else "chromedriver"
    url = f"https://storage.googleapis.com/chrome-for-testing-public/{version}/{target}/chromedriver-{target}.zip"
    progress("driver_downloading", f"正在从 Google 下载 ChromeDriver {version}。",
             download_version=version, downloaded_bytes=0)
    data = io.BytesIO()
    started = time.monotonic()
    last = 0.0
    limit = 64 * 1024 * 1024
    # Bound stalled reads here. The script supervisor enforces the overall
    # deadline, including time spent waiting for the lock and downloading.
    with external_requests_session.get(url, stream=True, timeout=(8, 45), allow_redirects=False) as response:
        if response.status_code != 200:
            raise FeikuaError("driver_download_failed", f"ChromeDriver {version} HTTP {response.status_code}")
        length = response.headers.get("Content-Length", "")
        total = int(length) if length.isdecimal() else 0
        if total > limit:
            raise FeikuaError("driver_download_failed", f"Content-Length {total} 超过 64 MiB。")
        try:
            for chunk in response.iter_content(128 * 1024):
                if data.tell() + len(chunk) > limit:
                    raise FeikuaError("driver_download_failed", f"ChromeDriver {version} 下载超过 64 MiB。")
                data.write(chunk)
                now = time.monotonic()
                size = data.tell()
                if not last or now - last >= 2 or size == total:
                    fields = {"total_bytes": total, "percent": size * 100 // total} if total else {}
                    progress("driver_downloading", f"正在下载 ChromeDriver {version}。", downloaded_bytes=size,
                             elapsed_sec=round(now - started, 1), **fields)
                    last = now
        except RequestException as exc:
            raise FeikuaError("driver_download_failed",
                              f"ChromeDriver {version} 已收到 {data.tell()} 字节，"
                              f"{type(exc).__name__}: {diagnostic(exc)}") from exc
        if total and data.tell() != total:
            raise FeikuaError("driver_download_failed", f"ChromeDriver {version} 仅收到 {data.tell()}/{total} 字节。")
    progress("driver_extracting", "下载完成，正在校验并解压驱动。", downloaded_bytes=data.tell())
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


def _resolve_locked(version: str, progress: Progress) -> Driver:
    build = version.rsplit(".", 1)[0]
    path = next((p for p in _candidates() if p.parent.name.startswith(build + ".")), None)
    cached = path is not None
    if path is None:
        try:
            path = _google_download(build, progress)
        except (RequestException, BadZipFile, KeyError, OSError, ValueError) as exc:
            raise FeikuaError("driver_download_failed", f"Google ChromeDriver {build} "
                              f"{type(exc).__name__}: {diagnostic(exc)}") from exc
    if path not in _candidates() or not path.resolve().is_relative_to(cache_root().resolve()):
        raise FeikuaError("driver_invalid", f"ChromeDriver 返回的文件路径与缓存目录或平台不匹配: {path}")
    result = subprocess.run([str(path), "--version"], capture_output=True, encoding="utf-8",
                            errors="replace", timeout=10)
    match = re.match(r"ChromeDriver (\d+\.\d+\.\d+\.\d+)\b", result.stdout)
    if result.returncode or not match or match[1].rsplit(".", 1)[0] != build:
        raise FeikuaError("driver_mismatch", f"Chromium {version}, --version exit {result.returncode}: "
                          f"{diagnostic(result.stdout or result.stderr)}")
    return Driver(path, match[1], cached)


def resolve_driver(version: str, progress: Progress = Progress()) -> Driver:
    # Serialize downloads, even across different shops.
    try:
        with interprocess_lock(cache_root() / ".download.lock", timeout_seconds=330):
            return _resolve_locked(version, progress)
    except InterProcessLockTimeout as exc:
        raise FeikuaError("driver_busy", diagnostic(exc)) from exc
    except (OSError, subprocess.SubprocessError) as exc:
        raise FeikuaError("driver_invalid", f"{type(exc).__name__}: {diagnostic(exc)}") from exc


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
