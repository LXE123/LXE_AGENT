"""Feikua store lifecycle. Only an explicit close may issue stores/stop."""

from __future__ import annotations

from contextlib import contextmanager
import hashlib
import subprocess
import time

from shared.process_lock import InterProcessLockTimeout, interprocess_lock
from shared.repository import state_root

from . import driver, opening
from .client import Client, Endpoint, FeikuaError, Shop, diagnostic, endpoint, resolve
from .discovery import MissingCommandLine, Process, Snapshot, snapshot
from .progress import Progress


def _result(shop: Shop, process: Process | None, attached: bool, **details) -> dict:
    return {**shop.summary(), "browser": {"running": process is not None, "attachable": attached}, **details}


class StoreSession:
    def __init__(self, initial: Snapshot, client: Client, shop: Shop, progress: Progress):
        self.initial = initial
        self.client = client
        self.target = shop
        self.progress = progress

    def current(self) -> tuple[Shop, Process | None]:
        # Never skip an unidentified process. During startup/teardown the outer
        # polling loop owns the deadline. Else permit two more read-only snapshots.
        for attempt in (1, 2):
            try:
                return self._read()
            except MissingCommandLine as exc:
                self.progress("discovering", f"{exc} 正在重新读取。", retry=attempt)
                time.sleep(0.5)
        return self._read()

    def _read(self, stopping: Process | None = None) -> tuple[Shop, Process | None]:
        live = snapshot()
        if live.controller.identity != self.initial.controller.identity or live.port != self.initial.port:
            raise FeikuaError("controller_changed", "操作期间飞跨主控发生变化。")
        shops = self.client.stores()
        shop = resolve(shops, shop_id=self.target.shop_id)
        if shop.shop_name != self.target.shop_name:
            raise FeikuaError("store_changed", "操作期间店铺名称发生变化。")
        if stopping is not None:
            # Do not report success while the original process still exists,
            # even if its command line or window title has already disappeared.
            if any(p.identity == stopping.identity for p in live.browsers):
                return shop, stopping
        return shop, live.find(shop, shops)

    def verify(self, expected: Process, instance: Endpoint) -> Shop:
        shop, actual = self.current()
        if (shop.status != "running" or not actual or actual.identity != expected.identity
                or not actual.bound or actual.debug != expected.debug or endpoint(actual.debug) != instance):
            raise FeikuaError("store_changed", "飞跨店铺进程、状态或调试端点发生变化。")
        return shop

    @contextmanager
    def connection(self, process: Process):
        instance = endpoint(process.debug)
        self.progress("driver_resolving", "正在匹配 ChromeDriver，等待驱动缓存锁。", chromium_version=instance.version)
        binary = driver.resolve_driver(instance.version, self.progress)
        self.progress("driver_ready", "已验证 ChromeDriver，正在复核店铺身份。",
                      driver_version=binary.version, driver_cached=binary.cached)
        shop = self.verify(process, instance)
        self.progress("attaching", "正在连接 Selenium。")
        with driver.attached(binary, process.debug) as browser:
            if endpoint(process.debug) != instance:
                raise FeikuaError("store_changed", "连接期间飞跨调试端点发生变化。")
            self.progress("selecting_tab", "Selenium 已连接，正在核对目标标签页。", selenium_connected=True)
            yield browser, shop, instance, binary
        self.verify(process, instance)

    def open_page(self, process: Process, action: str) -> dict:
        self.progress("store_ready", "已找到店铺窗口，正在准备检查网页。", action=action)
        with self.connection(process) as (browser, shop, instance, binary):
            page = opening.open_store(browser, shop.shop_name, self.progress,
                                      lambda: self.verify(process, instance))
        return _result(shop, process, True, action=action, chromium_version=instance.version,
                       driver_cached=binary.cached, driver_version=binary.version, page=page)

    def open_idle(self) -> dict:
        try:
            self.progress("starting_store", "正在请求飞跨启动店铺。")
            reply = self.client.request("start", self.target.shop_id)
        except FeikuaError as exc:
            if exc.code == "store_conflict":
                shop, process = self.current()
                if shop.status == "running" and process and process.bound:
                    return self.open_page(process, "reused")
            raise
        self.progress("verifying_store", "飞跨已接受启动请求，正在核对店铺进程和端口。", start_accepted=True)
        try:
            pid, port = int(reply["pid"]), int(reply["debugger_port"])
        except (KeyError, TypeError, ValueError) as exc:
            raise FeikuaError("invalid_response", f"stores/start pid/debugger_port: {exc}") from exc
        if pid <= 0 or not 1024 <= port <= 65535:
            raise FeikuaError("invalid_response", "stores/start 返回无效的 PID 或端口。")

        deadline = time.monotonic() + 30
        while True:
            try:
                shop, process = self._read()
                if process and (process.pid != pid or process.debug not in (0, port)):
                    raise FeikuaError("store_changed", "实际店铺与 stores/start 返回的 PID 或端口不符。")
                last = f"status={shop.status}, found={bool(process)}, bound={bool(process and process.bound)}"
                if process and process.bound and shop.status == "running":
                    break
            except FeikuaError as exc:
                if not isinstance(exc, MissingCommandLine) and exc.code not in {"window_unavailable", "endpoint_unavailable"}:
                    raise
                last = str(exc)
            if time.monotonic() >= deadline:
                raise FeikuaError("start_unverified", f"stores/start 后未能确认可连接的店铺，未重启。{last}")
            self.progress("verifying_store", f"等待进程和端口就绪。{last}")
            time.sleep(0.6)
        # Page operations are never retried by the startup polling loop.
        return self.open_page(process, "opened")

    def close(self, process: Process) -> dict:
        self.verify(process, endpoint(process.debug))
        self.progress("stopping_store", "正在请求飞跨关闭已核实的店铺。")
        self.client.request("stop", self.target.shop_id)
        self.progress("verifying_stop", "飞跨已接受关闭请求，正在等待进程退出。", stop_accepted=True)
        deadline = time.monotonic() + 20
        while True:
            try:
                shop, current = self._read(stopping=process)
            except FeikuaError as exc:
                # Windows CIM can lose the command line of an exiting child
                # before its process record disappears. Only repeat reads.
                if exc.code not in {"discovery_failed", "window_unavailable"} or time.monotonic() >= deadline:
                    raise
                time.sleep(0.5)
                continue
            if current is None and shop.status == "idle":
                return _result(shop, None, False, action="closed")
            if current and current.identity != process.identity:
                raise FeikuaError("store_changed", "停止时店铺进程已更换，未再次发送停止指令。")
            if time.monotonic() >= deadline:
                raise FeikuaError("stop_unverified", f"stores/stop 后 status={shop.status}, found={bool(current)}")
            time.sleep(0.5)

    def run(self, action: str) -> dict:
        shop, process = self.current()
        if not process and shop.status == "idle":
            if action == "open":
                return self.open_idle()
            return _result(shop, None, False, action="already_closed" if action == "close" else "status")
        if shop.status != "running" or not process or not process.bound:
            reason = (f"status={shop.status}, found={bool(process)}, "
                      f"debug_port_bound={bool(process and process.bound)}")
            if action == "status":
                return _result(shop, process, False, action="status", reason=reason)
            raise FeikuaError("store_unattachable", f"无法确认可接管的店铺，保留现有窗口。{reason}")
        if action == "close":
            return self.close(process)
        if action == "open":
            return self.open_page(process, "reused")
        instance = endpoint(process.debug)
        return _result(self.verify(process, instance), process, True, action="status",
                       chromium_version=instance.version)


@contextmanager
def locked_store(selector: dict[str, str], progress: Progress = Progress()):
    """Resolve names before locking so --name and --shop-id serialize together."""
    progress("discovering", "正在查找飞跨主控和店铺。")
    initial = snapshot()
    client = Client(initial.port)
    shop = resolve(client.stores(), **selector)
    progress("checking_store", "已匹配店铺，正在检查进程和端口。",
             shop_id=shop.shop_id, name=shop.shop_name, initial_status=shop.status)
    if initial.system == "Darwin":
        from .macos import trusted

        if not trusted():
            raise FeikuaError("accessibility_required", "请在 macOS 辅助功能中授权运行 LXE 的应用。")
    key = hashlib.sha256(shop.shop_id.encode()).hexdigest()[:24]
    lock = state_root() / "tmp" / "lxeskill" / f"feikua-{key}.lock"
    try:
        with interprocess_lock(lock, timeout_seconds=0):
            yield StoreSession(initial, client, shop, progress)
    except InterProcessLockTimeout as exc:
        raise FeikuaError("store_busy", diagnostic(exc)) from exc


def execute(action: str, arguments: dict, *, on_event=None) -> dict:
    fields = {"doctor": (), "list": ("keyword",), "open": ("name", "shop_id"),
              "close": ("name", "shop_id"), "status": ("name", "shop_id")}
    if action not in fields or any(key not in fields[action] or not isinstance(value, str) or not value.strip()
                                   for key, value in arguments.items()):
        raise FeikuaError("invalid_arguments", f"feikua {action} 参数无效，请检查 --help。")
    if action not in ("list", "doctor") and len(arguments) != 1:
        raise FeikuaError("invalid_arguments", "请提供 --shop-id 或 --name，且只提供一个。")
    try:
        if action not in ("list", "doctor"):
            with locked_store(arguments, Progress(on_event)) as session:
                return session.run(action)
        initial = snapshot()
        client = Client(initial.port)
        shops = client.stores()
        if action == "doctor":
            accessibility = None
            if initial.system == "Darwin":
                from .macos import trusted

                accessibility = trusted()
            info = driver.doctor()
            return {"platform": initial.system, "api_available": True, "store_count": len(shops),
                    "accessibility_trusted": accessibility, "driver": info,
                    "ready": accessibility is not False}
        keyword = arguments.get("keyword", "").casefold()
        stores = [s.summary() for s in shops if keyword in s.shop_name.casefold()]
        return {"total": len(stores), "stores": stores}
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        raise FeikuaError("feikua_environment", f"{type(exc).__name__}: {diagnostic(exc)}") from exc
