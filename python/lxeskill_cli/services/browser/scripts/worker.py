"""Own the store lock, attached driver and Node controller for one invocation."""

from __future__ import annotations

import json
import subprocess
import sys
import time
from contextlib import contextmanager
from pathlib import Path
from threading import Timer
from uuid import uuid4

from services.browser.browser.selenium_runner import SeleniumRunner
from services.browser.core.driver_binary import driver_folder_path
from services.browser.feikua.client import FeikuaError
from services.browser.feikua.progress import Progress
from services.browser.store.store_driver_session import store_lock
from services.browser.store.ziniao_browser_client import ZiniaoBrowserClient
from services.browser.tools.driver_session import detach_driver, select_first_normal_tab
from shared.bounded_worker import enter_worker
from shared.process_lock import InterProcessLockTimeout

from .command import PROGRESS_PREFIX, ScriptFailure
from .page import BrowserOperations


def running_info(client, store_id: str) -> dict:
    # Query the control API directly. The lifecycle client's discovery methods
    # can start a client or a store, which would replace the script's page.
    catalog = next((row for row in client.get_browser_list() if row.get("browserOauth") == store_id), None)
    if catalog is None:
        raise ValueError(f"Unknown browser store: {store_id}")
    matches = []
    for row in client.get_running_info():
        if row.get("browserOauth"):
            match = row["browserOauth"] == store_id
        else:
            match = bool(row.get("browserId")) and str(row["browserId"]) == str(catalog.get("browserId"))
        if match:
            matches.append(row)
    if len(matches) != 1:
        raise RuntimeError(f"Expected one running browser for {store_id}, found {len(matches)}")
    info = matches[0]
    for key in ("debuggingPort", "browserPath", "downloadPath"):
        if not info.get(key):
            raise RuntimeError(f"getRunningInfo is missing {key}")
    return info


@contextmanager
def running_browser(store_id: str):
    with store_lock(store_id, timeout_seconds=0):
        info = running_info(ZiniaoBrowserClient().client, store_id)
        driver = SeleniumRunner(driver_folder_path()).get_driver(info)
        try:
            select_first_normal_tab(driver)
            yield driver, Path(info["downloadPath"])
        finally:
            detach_driver(driver)


def run_control(node: str, script: str, params: dict, operations: BrowserOperations, progress: Progress = Progress()):
    token = uuid4().hex
    marker = f"\x1e{token}\x1e"
    command = [node, str(Path(__file__).with_name("control.mjs")), token]
    with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          encoding="utf-8", errors="strict") as process:
        def send(data):
            process.stdin.write(json.dumps(data, allow_nan=False) + "\n")
            process.stdin.flush()

        watchdog = Timer(max(0, operations.deadline - time.monotonic()), process.kill)
        try:
            watchdog.start()
            operations.remaining()
            send({"script": script, "params": params})
            progress("script_running", "已将脚本交给 Node.js 执行。", script_dispatched=True)
            for line in process.stdout:
                log, separator, record = line.partition(marker)
                if log:
                    sys.stderr.write(log)
                if not separator:
                    continue
                frame = json.loads(record)
                if frame.get("done") is True:
                    if "error" in frame:
                        raise RuntimeError(frame["error"])
                    return frame["result"]
                try:
                    value = operations.execute(frame["method"], frame["args"])
                    response = {"result": value}
                except Exception as exc:
                    response = {"error": f"{type(exc).__name__}: {exc}"}
                send(response)
            raise RuntimeError(f"Node exited with code {process.wait()} without a result")
        finally:
            watchdog.cancel()
            if process.poll() is None:
                process.kill()


def _emit(event: dict) -> None:
    print(PROGRESS_PREFIX + json.dumps(event), flush=True)


def main(request: dict) -> dict:
    deadline = request.get("deadline", time.monotonic() + request["timeout"])
    output = Path(request["output"])
    provider = request.get("provider", "ziniao")
    progress = Progress(_emit if provider == "feikua" and request.get("progress") else None)
    if provider == "feikua":
        from services.browser.feikua.script import running_browser as feikua_browser

        connection = feikua_browser(request["selector"], request["tab_host"], output, progress)
    elif provider == "ziniao":
        connection = running_browser(request["store_id"])
    else:
        raise ValueError(f"Unknown browser provider: {provider}")
    with connection as (driver, downloads):
        operations = BrowserOperations(driver, downloads=downloads, output=output, deadline=deadline)
        try:
            progress("starting_script", "已选中目标标签页，正在启动控制脚本。", tab_selected=True)
            result = run_control(request["node"], request["script"], request["params"], operations, progress)
            progress("script_finished", "脚本已返回，正在清理并复核店铺。", script_returned=True)
            operations.remaining()
        except Exception as exc:
            if time.monotonic() >= deadline:
                raise ScriptFailure("script_timeout", f"Script exceeded {request['timeout']}s: {exc}") from exc
            raise
        finally:
            operations.end_download()
        return {"ok": True, "result": result, "downloads": operations.downloaded_files,
                "screenshots": operations.screenshots}


if __name__ == "__main__":
    enter_worker()
    try:
        reply = main(json.loads(sys.stdin.buffer.read()))
    except (FeikuaError, ScriptFailure) as error:
        reply = {"ok": False, "code": error.code, "error": str(error)}
    except Exception as error:
        code = "store_busy" if isinstance(error, InterProcessLockTimeout) else "script_failed"
        reply = {"ok": False, "code": code, "error": f"{type(error).__name__}: {error}"}
    print(json.dumps(reply, allow_nan=False))
    raise SystemExit(0 if reply["ok"] else 1)
