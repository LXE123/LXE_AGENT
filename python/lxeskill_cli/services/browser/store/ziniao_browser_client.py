from __future__ import annotations

import os
import platform
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any

from browser_auth_service.binding import page_host_connection
from shared.diagnostics import diagnostic
from shared.infra.cloud_client import redact
from shared.infra.net import local_service_requests_session
from shared.logging import get_logger

from . import ziniao_config as ziniao_settings
from .ziniao_client import ZiniaoClient, ZiniaoClientError
from .ziniao_lifecycle import ZiniaoLifecycleManager
from .ziniao_process import download_driver, kill_process, normalize_browser_version

logger = get_logger(__name__)

_CLIENT_STARTUP_TIMEOUT_SEC = 20
_CLIENT_STARTUP_POLL_SEC = 1
_CORE_UPDATE_TIMEOUT_SEC = 300
_CORE_UPDATE_POLL_SEC = 2


def _user_info() -> dict[str, str]:
    return {
        "company": str(ziniao_settings.ZINIAO_COMPANY or "").strip(),
        "username": str(ziniao_settings.ZINIAO_USERNAME or "").strip(),
        "password": str(ziniao_settings.ZINIAO_PASSWORD or "").strip(),
    }


def _client_path() -> str:
    return str(ziniao_settings.ZINIAO_CLIENT_PATH or "").strip()


def _control_port() -> int:
    safe_port = int(ziniao_settings.ZINIAO_SOCKET_PORT or 0)
    if safe_port <= 0:
        raise RuntimeError("紫鸟客户端控制端口无效")
    return safe_port


def _client_args(control_port: int) -> list[str]:
    return [
        "--run_type=web_driver",
        "--ipc_type=http",
        f"--port={int(control_port)}",
    ]


def _resolve_macos_open_target(client_path: str) -> str:
    if client_path == "ziniao":
        return client_path

    path = Path(client_path).expanduser()
    for candidate in [path, *path.parents]:
        if candidate.suffix.lower() == ".app":
            return str(candidate)
    return str(path)


def _build_windows_client_command(client_path: str, control_port: int) -> list[str]:
    if not os.path.exists(client_path):
        raise RuntimeError(f"ZINIAO_CLIENT_PATH 不存在: {client_path}")
    if not os.path.isfile(client_path):
        raise RuntimeError(f"ZINIAO_CLIENT_PATH 不是可执行文件: {client_path}")
    if not client_path.lower().endswith(".exe"):
        raise RuntimeError(f"ZINIAO_CLIENT_PATH 不是 Windows exe 文件: {client_path}")
    return [client_path, *_client_args(control_port)]


def _build_macos_client_command(client_path: str, control_port: int) -> list[str]:
    if client_path != "ziniao":
        path = Path(client_path).expanduser()
        if not path.exists():
            raise RuntimeError(f"ZINIAO_CLIENT_PATH 不存在: {path}")
        if not (path.is_file() or (path.suffix.lower() == ".app" and path.is_dir())):
            raise RuntimeError(f"ZINIAO_CLIENT_PATH 不是 macOS app 或可执行文件: {path}")
    # LaunchServices may otherwise activate an existing ordinary-mode process
    # without applying --args. Cleanup still precedes this fresh launch.
    return ["open", "-n", "-a", _resolve_macos_open_target(client_path), "--args", *_client_args(control_port)]


def _build_linux_client_command(client_path: str, control_port: int) -> list[str]:
    if not os.path.exists(client_path):
        raise RuntimeError(f"ZINIAO_CLIENT_PATH 不存在: {client_path}")
    if not os.path.isfile(client_path):
        raise RuntimeError(f"ZINIAO_CLIENT_PATH 不是可执行文件: {client_path}")
    return [client_path, "--no-sandbox", *_client_args(control_port)]


def _build_client_command(control_port: int) -> list[str]:
    client_path = _client_path()
    if not client_path:
        raise RuntimeError("ZINIAO_CLIENT_PATH 未配置")

    system_name = str(platform.system() or "").strip()
    if system_name == "Windows":
        return _build_windows_client_command(client_path, control_port)
    if system_name == "Darwin":
        return _build_macos_client_command(client_path, control_port)
    if system_name == "Linux":
        return _build_linux_client_command(client_path, control_port)
    raise RuntimeError(f"Unsupported system for Ziniao client startup: {system_name or 'unknown'}")


class ZiniaoBrowserClient:
    def __init__(self) -> None:
        self.control_port = _control_port()
        self.client_path = _client_path()
        self.user_info = _user_info()
        self._client = ZiniaoClient(self.control_port, self.user_info)
        self._client_pid = 0
        self._client_ready = False
        self._core_ready = False

    @property
    def client(self) -> ZiniaoClient:
        return self._client

    def _prepare_client_startup(self, *, allow_cleanup: bool) -> None:
        raw_version = ziniao_settings.ZINIAO_BROWSER_VERSION or os.getenv("ZINIAO_BROWSER_VERSION", "v6")
        browser_version = normalize_browser_version(
            str(raw_version)
        )
        if not allow_cleanup:
            existing = subprocess.run(["/usr/bin/pgrep", "-x", "ziniao"], capture_output=True, text=True, timeout=5)
            if existing.returncode == 0:
                pids = ", ".join(existing.stdout.split())
                raise RuntimeError(f"紫鸟进程仍在运行（PID {pids}），但控制端口 {self.control_port} 尚不可用。请在紫鸟应用中退出后重试。")
            if existing.returncode != 1 or existing.stderr.strip():
                raise RuntimeError(f"检查紫鸟进程失败，pgrep 退出码 {existing.returncode}: {existing.stderr.strip()}")
        download_driver(str(ziniao_settings.ZINIAO_WEBDRIVER_PATH or "").strip())
        if allow_cleanup:
            kill_process(browser_version)
        self._client_ready = False
        self._core_ready = False

    def _mark_client_ready(self, *, client_pid: int = 0) -> None:
        resolved_pid = ZiniaoLifecycleManager.resolve_client_pid(
            self.control_port,
            preferred_pid=client_pid or self._client_pid,
        )
        if resolved_pid > 0:
            self._client_pid = resolved_pid
        elif client_pid > 0:
            self._client_pid = client_pid
        self._client_ready = True

    def _probe_client(self) -> bool:
        try:
            self._client.get_running_info()
            self._mark_client_ready()
            return True
        except Exception:
            self._client_ready = False
            return False

    def _ensure_core_ready(self) -> None:
        if self._core_ready:
            return

        deadline = time.monotonic() + _CORE_UPDATE_TIMEOUT_SEC
        last_result: dict[str, Any] = {}
        while True:
            result = dict(self._client.update_core() or {})
            last_result = result
            status_code = str(result.get("statusCode"))
            if status_code == "0":
                self._core_ready = True
                return
            if status_code != "-10000":
                raise RuntimeError(f"紫鸟内核更新失败: {result}")
            if time.monotonic() >= deadline:
                raise RuntimeError(f"紫鸟内核更新超时: {last_result}")
            time.sleep(_CORE_UPDATE_POLL_SEC)

    def open_client(self, *, allow_start: bool = True, allow_cleanup: bool = True) -> bool:
        if self._client_ready:
            return True
        if self._probe_client():
            return True
        if not allow_start:
            return False

        host = page_host_connection() if platform.system() == "Darwin" else None
        if host is not None:
            url, token = host
            with local_service_requests_session.post(
                f"{url}/v1/browser",
                json={"operation": "ensure_ziniao_automation", "arguments": {}},
                headers={"Authorization": f"Bearer {token}"},
                timeout=600,
                allow_redirects=False,
            ) as response:
                result = response.json()
                if response.status_code != 200 or result.get("ok") is not True:
                    raise RuntimeError((result.get("error") or {}).get("message") or
                                       f"紫鸟启动宿主返回 HTTP {response.status_code}: {diagnostic(result)}")
            self._client.get_running_info()
            self._mark_client_ready()
            return True

        command = _build_client_command(self.control_port)
        self._prepare_client_startup(allow_cleanup=allow_cleanup)

        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
        # A file avoids blocking a verbose client on an unread PIPE. Capture the
        # launcher too: macOS open exits before the automation API is ready.
        with tempfile.TemporaryFile() as output:
            process = subprocess.Popen(
                command,
                stdout=output,
                stderr=subprocess.STDOUT,
                creationflags=creationflags,
            )
            launched_pid = int(process.pid or 0)
            deadline = time.monotonic() + _CLIENT_STARTUP_TIMEOUT_SEC
            last_error = ""
            while time.monotonic() < deadline:
                try:
                    self._client.get_running_info()
                    self._mark_client_ready(client_pid=launched_pid)
                    return True
                except Exception as exc:
                    last_error = f"{type(exc).__name__}: {exc}"
                # open returning zero only confirms launch dispatch. Continue
                # probing the real API; a nonzero launcher exit is actionable.
                if process.poll() not in (None, 0):
                    break
                time.sleep(_CLIENT_STARTUP_POLL_SEC)
            output.seek(0)
            captured = output.read(8193)
            details = {
                "command": command,
                "launcher_exit": process.poll(),
                "control_error": last_error,
                "launcher_output": diagnostic(
                    redact(captured[:8192].decode("utf-8", errors="replace"),
                           secrets=tuple(self.user_info.values())),
                    truncated=len(captured) > 8192,
                ),
            }
        raise RuntimeError(diagnostic(redact(details, secrets=tuple(self.user_info.values()))))

    def close_client(self) -> None:
        if not self.open_client(allow_start=False):
            logger.info("[Ziniao] close_client skipped: local client API unavailable")
            return
        try:
            self._client.exit_client()
        except ZiniaoClientError as exc:
            logger.info("[Ziniao] close_client skipped: local client API unavailable: %s", exc)
            self._client_ready = False

    def start_browser(self, browser_oauth: str) -> dict[str, Any]:
        self.open_client()
        self._ensure_core_ready()
        result = self._client.start_browser(str(browser_oauth or "").strip())
        return dict(result or {})

    def stop_browser(self, browser_oauth: str) -> None:
        safe_browser_oauth = str(browser_oauth or "").strip()
        if not safe_browser_oauth:
            raise RuntimeError("browser_oauth required")
        if not self.open_client(allow_start=False):
            logger.info("[Ziniao] stop_browser skipped: local client API unavailable: %s", safe_browser_oauth)
            return
        try:
            self._client.stop_browser(safe_browser_oauth)
        except ZiniaoClientError as exc:
            logger.info("[Ziniao] stop_browser skipped: local client API unavailable: %s", exc)
            self._client_ready = False

    def get_browser_list(
        self, *, allow_start: bool = True, allow_update: bool = False,
    ) -> list[dict[str, Any]]:
        # Reuse-only reads call the API directly: connection/authentication
        # errors stay intact and cannot trigger startup or core downloads.
        if allow_start:
            self.open_client()
        if allow_update:
            self._ensure_core_ready()
        return [dict(item or {}) for item in list(self._client.get_browser_list() or [])]

    def get_running_info(self, *, allow_start: bool = True) -> list[dict[str, Any]]:
        if allow_start:
            self.open_client()
        return [dict(item or {}) for item in list(self._client.get_running_info() or [])]


__all__ = ["ZiniaoBrowserClient"]
