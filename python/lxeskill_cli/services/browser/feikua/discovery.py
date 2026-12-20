"""Discover only local Feikua processes. Never probe arbitrary TCP ports."""

from __future__ import annotations

from dataclasses import dataclass, field
import json
import os
import platform
import re
import subprocess

from .client import FeikuaError, Shop, diagnostic


class MissingCommandLine(FeikuaError):
    """A Windows process is visible but its identity cannot yet be checked."""

    def __init__(self, pid: int):
        super().__init__("discovery_failed", f"无法读取飞跨进程的启动参数 (PID={pid}, CommandLine 为空)。")


@dataclass(frozen=True)
class Process:
    pid: int
    birth: str
    ports: tuple[int, ...]
    command: str = field(repr=False, compare=False)
    service: bool = False
    session: int = 0

    @property
    def identity(self) -> tuple[int, str]:
        return self.pid, self.birth

    @property
    def debug(self) -> int:
        match = re.search(r'(?:^|\s)"?--remote-debugging-port[= ]+(\d+)\b', self.command)
        return int(match[1]) if match else 0

    @property
    def bound(self) -> bool:
        return self.debug >= 1024 and self.debug in self.ports


def _output(args, *, allow_empty=False) -> str:
    result = subprocess.run(args, capture_output=True, encoding="utf-8", errors="replace", timeout=20)
    if result.returncode and not (allow_empty and result.returncode == 1 and not result.stderr):
        raise FeikuaError("discovery_failed", f"{args[0]} exit {result.returncode}: {diagnostic(result.stderr)}")
    return result.stdout


def _darwin() -> list[Process]:
    result = []
    for line in _output(["/bin/ps", "-axo", "pid=,lstart=,comm="]).splitlines():
        if not line.endswith("/FeikuaBrowser.app/Contents/MacOS/FeikuaBrowser"):
            continue
        pid, *date = line.split(None, 6)[:6]
        args = _output(["/bin/ps", "-ww", "-p", pid, "-o", "command="], allow_empty=True)
        if not args or " --type=" in args:
            continue
        output = _output(["/usr/sbin/lsof", "-nP", "-a", "-p", pid, "-iTCP", "-sTCP:LISTEN", "-Fn"],
                         allow_empty=True)
        ports = tuple(int(p) for p in re.findall(r"(?m)^n127\.0\.0\.1:(\d+)$", output))
        result.append(Process(int(pid), " ".join(date), ports, args))
    return result


# No user input is interpolated. Keep process command lines in memory, never in CLI output.
_WINDOWS = r"""
[Console]::OutputEncoding=[System.Text.Encoding]::UTF8
$ErrorActionPreference='Stop'
$procs=Get-CimInstance Win32_Process -Filter "Name='feikua.exe' OR Name='Feikua_Service.exe'"
$tcp=Get-NetTCPConnection -State Listen | Where-Object { $_.LocalAddress -eq '127.0.0.1' }
$rows=@(foreach($p in $procs) {
    if ($p.CommandLine -match '--type=') {continue}
    $ports=@($tcp | Where-Object { $_.OwningProcess -eq $p.ProcessId } | ForEach-Object { $_.LocalPort })
    [pscustomobject]@{
        pid=$p.ProcessId; birth=$p.CreationDate.ToString('o'); session=$p.SessionId
        command=$p.CommandLine; service=($p.Name -eq 'Feikua_Service.exe'); ports=$ports
    }
})
ConvertTo-Json -InputObject $rows -Compress -Depth 4
"""


def _windows() -> list[Process]:
    rows = json.loads(_output(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", _WINDOWS]))
    return [Process(r["pid"], r["birth"], tuple(r["ports"]), r["command"] or "", r["service"], r["session"])
            for r in rows]


@dataclass(frozen=True)
class Snapshot:
    controller: Process
    port: int
    browsers: list[Process]
    system: str

    def find(self, shop: Shop, shops: list[Shop]) -> Process | None:
        if self.system == "Darwin":
            from .macos import titles

            if sum(s.shop_name == shop.shop_name for s in shops) != 1:
                raise FeikuaError("store_ambiguous", "Mac 上有同名店铺，无法通过窗口标题确认身份。")
            matches = []
            for process in self.browsers:
                labels = titles(process.pid)
                if not labels:
                    raise FeikuaError("window_unavailable", "飞跨浏览器没有可识别的窗口。")
                if len(set(labels)) != 1:
                    raise FeikuaError("store_ambiguous", "同一个飞跨进程的窗口标题不一致。")
                label = labels[0]
                if not any(label == s.shop_name + " - Chromium" for s in shops):
                    raise FeikuaError("window_unavailable", "飞跨原生窗口标题未匹配到完整店名。")
                if label == shop.shop_name + " - Chromium":
                    matches.append(process)
        else:
            matches = []
            for process in self.browsers:
                if not process.command:
                    raise MissingCommandLine(process.pid)
                store_id = _windows_shop_id(process.command)
                if not store_id and process.debug:
                    raise FeikuaError("store_ambiguous", "无法确认飞跨调试实例所属店铺。")
                if store_id == shop.shop_id:
                    matches.append(process)
        if len(matches) > 1:
            raise FeikuaError("store_ambiguous", "同一店铺匹配到多个飞跨浏览器进程。")
        return matches[0] if matches else None


def _windows_shop_id(command: str) -> str | None:
    # Match only Feikua's store field, never an ID in a URL or arbitrary command argument.
    fields = re.findall(r'(?:^|\s)"?--shop-user-data(?:=|\s+)"?([^"\s]+)', command)
    if not fields:
        return None
    if len(fields) != 1 or not re.fullmatch(r"[^_]+_.+_[^_]+", fields[0]):
        raise FeikuaError("store_ambiguous", "无法识别飞跨 --shop-user-data 店铺字段。")
    return fields[0].split("_", 1)[1].rsplit("_", 1)[0]


def snapshot() -> Snapshot:
    system = platform.system()
    if system not in ("Darwin", "Windows"):
        raise FeikuaError("platform_unsupported", f"飞跨仅支持 Windows 和 macOS，当前为 {system}。")
    processes = _darwin() if system == "Darwin" else _windows()
    configured = os.environ.get("FEIKUA_CONTROL_PORT", "").strip()
    if configured and (not configured.isdecimal() or not 1024 <= int(configured) <= 65535):
        raise FeikuaError("invalid_arguments", "FEIKUA_CONTROL_PORT 超出 1024–65535。")
    candidates = [int(configured)] if configured else range(10039, 65536, 13)

    # On macOS manually launched stores can inherit the controller's listening
    # socket. Keep them in browsers so an idle API response cannot hide a window.
    def controller_candidate(p: Process) -> bool:
        if system == "Windows":
            return p.service
        return not re.search(r'(?:^|\s)"?--(?:token|feikua-icon|store-unique|rpa)(?:[=\s"]|$)', p.command)

    controls = [(p, port) for p in processes if controller_candidate(p) and not p.debug
                for port in p.ports if port in candidates]
    if len(controls) != 1:
        raise FeikuaError("controller_unavailable", f"找到 {len(controls)} 个飞跨主控监听端点。"
                          "请检查客户端登录状态或指定 FEIKUA_CONTROL_PORT。")
    controller, port = controls[0]
    browsers = [p for p in processes if not p.service and p.pid != controller.pid and p.session == controller.session]
    return Snapshot(controller, port, browsers, system)
