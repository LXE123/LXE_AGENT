from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from shared.bounded_worker import run_worker
from shared.datasets import dataset_dir


PROGRESS_PREFIX = "progress\t"


class ScriptFailure(RuntimeError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def diagnostic(message: str, store_id: str, *, provider: str = "ziniao") -> str:
    for key, value in os.environ.items():
        if value and re.search(r"password|secret|token|cookie|api.?key|authorization", key, re.I):
            message = message.replace(value, "[REDACTED]")
    if store_id:
        message = message.replace(store_id, "[store]")
    if provider == "feikua":
        from services.browser.feikua.client import diagnostic as feikua_diagnostic

        return feikua_diagnostic(message)
    return message if len(message) <= 8192 else message[:8192] + " … [truncated]"


def _target(arguments: dict[str, Any], provider: str) -> tuple[dict, str, str]:
    common = {"script_file", "params_file", "timeout_sec"}
    if provider not in {"ziniao", "feikua"}:
        raise ValueError(f"Unknown browser provider: {provider}")
    keys = {"shop_id", "name", "tab_host"} if provider == "feikua" else {"store_id"}
    extra = arguments.keys() - common - keys
    if extra:
        raise ValueError(f"Unknown script options: {', '.join(sorted(extra))}")
    if provider == "feikua":
        selector = {k: arguments[k] for k in ("shop_id", "name") if k in arguments}
        if len(selector) != 1 or not all(isinstance(v, str) and v.strip() for v in selector.values()):
            raise ValueError("请提供 --shop-id 或 --name，且只提供一个。")
        host = arguments.get("tab_host")
        if "tab_host" in arguments and (not isinstance(host, str) or not re.fullmatch(r"[\w.-]+", host)):
            raise ValueError("--tab-host 只接受主机名，不含协议、端口或路径。")
        return {"selector": selector, "tab_host": host}, "feikua_store_agent", next(iter(selector.values()))
    store_id = arguments.get("store_id")
    if not isinstance(store_id, str) or not store_id.strip():
        raise ValueError("store_id is required")
    return {"store_id": store_id.strip()}, "browser_store_agent", store_id


def _run_with_progress(request: dict, timeout: int, on_event) -> subprocess.CompletedProcess:
    # communicate() retains stdin, stderr, timeouts and process-tree cleanup.
    # Drain a separate stdout pipe concurrently, including on supervisor timeout.
    def drain(stream):
        output = []
        for line in stream:
            if line.startswith(PROGRESS_PREFIX):
                on_event(json.loads(line.removeprefix(PROGRESS_PREFIX)))
            else:
                output.append(line)
        return "".join(output)

    request["progress"] = True
    reader, writer = os.pipe()
    with os.fdopen(reader, encoding="utf-8") as stream, ThreadPoolExecutor(max_workers=1) as pool:
        with os.fdopen(writer, "wb") as pipe:
            reply = pool.submit(drain, stream)
            process = run_worker("services.browser.scripts.worker", [], stdout_target=pipe,
                                 input_text=json.dumps(request, allow_nan=False), timeout_seconds=timeout)
        process.stdout = reply.result()
        return process


def run_script(arguments: dict[str, Any], session_id: str, *, provider: str = "ziniao",
               on_event=None) -> tuple[dict, list[str]]:
    target, dataset, store_id = _target(arguments, provider)
    timeout = arguments.get("timeout_sec", 360 if provider == "feikua" else 180)
    if type(timeout) is not int or not 1 <= timeout <= 600:
        raise ValueError("timeout_sec must be an integer from 1 to 600")
    if not isinstance(arguments.get("script_file"), str) or not arguments["script_file"].strip():
        raise ValueError("script_file is required")
    script = Path(arguments["script_file"]).expanduser().resolve(strict=True)
    if not script.is_file() or script.suffix.lower() != ".js":
        raise ValueError(f"Expected a .js file: {script}")
    params = {}
    if "params_file" in arguments:
        params = json.loads(Path(arguments["params_file"]).expanduser().read_text(encoding="utf-8-sig"))
        if not isinstance(params, dict):
            raise ValueError("params_file must contain a JSON object")
    node = shutil.which("node")
    if not node:
        raise FileNotFoundError("node executable not found on PATH")

    root = dataset_dir(dataset, hashlib.sha256(session_id.encode()).hexdigest()[:24])
    root.mkdir(parents=True, exist_ok=True)
    output = Path(tempfile.mkdtemp(dir=root))
    keep = False
    try:
        request = dict(provider=provider, **target, script=str(script), params=params,
                       timeout=timeout, output=str(output), node=node)
        # Feikua needs a chance to reset the browser download setting even if
        # the Node trigger stalls. The hard supervisor still bounds cleanup.
        if provider == "feikua":
            request["deadline"] = time.monotonic() + timeout
        hard_timeout = timeout + (2 if provider == "feikua" else 0)
        if provider == "feikua" and on_event:
            on_event({"stage": "starting_worker", "message": "正在启动飞跨脚本进程。", "timeout_sec": timeout})
            process = _run_with_progress(request, hard_timeout, on_event)
        else:
            process = run_worker("services.browser.scripts.worker", [],
                                 input_text=json.dumps(request, allow_nan=False), timeout_seconds=hard_timeout)
        detail = diagnostic(process.stderr.strip(), store_id, provider=provider)
        if detail:
            print(detail, file=sys.stderr)
        if not process.stdout.strip():
            raise ScriptFailure("script_failed", detail or f"Script worker exited with code {process.returncode}")
        reply = json.loads(process.stdout)
        if not reply["ok"]:
            raise ScriptFailure(reply["code"], diagnostic(reply["error"], store_id, provider=provider))
        if process.returncode:
            raise ScriptFailure("script_failed", detail or f"Script worker exited with code {process.returncode}")
        files = [*reply["downloads"], *reply["screenshots"]]
        for name in files:
            path = Path(name).resolve(strict=True)
            if not path.is_relative_to(output.resolve()) or not path.is_file():
                raise ValueError(f"Invalid script artifact: {name}")
        keep = bool(files)
        return {"result": reply["result"], "downloads": reply["downloads"],
                "screenshots": reply["screenshots"]}, files
    except subprocess.TimeoutExpired as exc:
        detail = diagnostic(str(exc.stderr or "").strip(), store_id, provider=provider)
        raise ScriptFailure("script_timeout", f"Script exceeded {timeout}s" + (f"\n{detail}" if detail else "")) from exc
    finally:
        if not keep:
            shutil.rmtree(output)
