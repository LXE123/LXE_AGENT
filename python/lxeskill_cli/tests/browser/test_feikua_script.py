"""Feikua-specific page selection and the shared CLI → worker → Node bridge."""

import json
import os
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

from lxeskill import cli
from services.browser.feikua.client import FeikuaError
from services.browser.feikua.script import select_tab
from services.browser.scripts import command


class Tabs:
    def __init__(self, *pages):
        self.pages = {"initial": "chrome-extension://fixture/detection", **dict(enumerate(pages))}
        self.window_handles = list(self.pages)
        self.current_window_handle = "initial"
        self.switch_to = SimpleNamespace(window=lambda h: setattr(self, "current_window_handle", h))

    @property
    def current_url(self):
        return self.pages[self.current_window_handle]


def test_select_one_normal_page_before_blank_or_match_exact_host():
    browser = Tabs("about:blank")
    select_tab(browser, None)
    assert browser.current_window_handle == 0
    browser = Tabs("about:blank", "https://a.invalid/")
    select_tab(browser, None)
    assert browser.current_window_handle == 1
    browser = Tabs("https://a.invalid.evil/", "https://a.invalid/", "http://b.invalid/")
    select_tab(browser, "A.INVALID")
    assert browser.current_window_handle == 1


@pytest.mark.parametrize("pages,host,code", [
    ([], None, "script_tab_missing"),
    (["about:blank", "https://a.invalid.evil/"], "a.invalid", "script_tab_missing"),
    (["about:blank", "about:blank"], None, "script_tab_ambiguous"),
    (["https://a.invalid/", "https://b.invalid/"], None, "script_tab_ambiguous"),
    (["https://a.invalid/", "https://a.invalid/2"], "a.invalid", "script_tab_ambiguous"),
    (["https://a.invalid/verify/captcha?token=private"], None, "verification_required"),
])
def test_reject_unsafe_tabs_restore_original_and_do_not_disclose_urls(pages, host, code):
    browser = Tabs(*pages)
    with pytest.raises(FeikuaError) as exc:
        select_tab(browser, host)
    assert exc.value.code == code and "private" not in str(exc.value)
    assert browser.current_window_handle == "initial"


def test_tab_changed_during_selection():
    browser = Tabs("https://a.invalid/")
    switch = browser.switch_to.window

    def change(handle):
        if browser.current_window_handle == handle == 0:
            browser.pages[handle] = "chrome-extension://fixture/detection"
        switch(handle)

    browser.switch_to.window = change
    with pytest.raises(FeikuaError) as exc:
        select_tab(browser, None)
    assert exc.value.code == "script_tab_changed" and browser.current_window_handle == "initial"


@pytest.mark.parametrize("args", [
    {}, {"name": " "}, {"store_id": "wrong"}, {"shop_id": "id", "name": "both"},
    {"name": "shop", "tab_host": "https://a.invalid/"}, {"shop_id": "id", "provider": "ziniao"},
    {"name": "shop", "timeout_sec": 601},
])
def test_invalid_arguments_rejected_before_accessing_script_or_browser(args):
    with pytest.raises(ValueError):
        command.run_script({"script_file": "absent.js", **args}, "test", provider="feikua")


def test_script_session_required(monkeypatch, capsys):
    monkeypatch.delenv("LXE_AGENT_SESSION_ID", raising=False)
    args = ["feikua", "script", "run", "--shop-id", "test", "--script-file", "absent.js"]
    assert cli.main(args) == cli.EXIT_ENVIRONMENT
    assert json.loads(capsys.readouterr().out)["error"]["code"] == "session_required"


def test_worker_timeout_preserves_live_download_progress_before_script(tmp_path, monkeypatch, capsys):
    import threading

    monkeypatch.setenv("LXE_AGENT_SESSION_ID", "test")
    monkeypatch.setenv("LXE_DATA_ROOT", str(tmp_path))
    monkeypatch.setenv("LXE_WORKSPACE_ROOT", str(tmp_path))
    monkeypatch.setenv("LXESKILL_COMMAND_USAGE", "off")
    script = tmp_path / "never.js"
    script.write_text("return 1;", encoding="utf-8")
    flushed = threading.Event()
    emit = cli._emit

    def observe(event):
        emit(event)
        if event.get("downloaded_bytes") == 1024:
            flushed.set()

    def stalled_worker(module, args, *, stdout_target, input_text, timeout_seconds):
        assert json.loads(input_text)["timeout"] == 360
        event = {"stage": "driver_downloading", "downloaded_bytes": 1024, "total_bytes": 2048}
        stdout_target.write((command.PROGRESS_PREFIX + json.dumps(event) + "\n").encode())
        stdout_target.flush()
        assert flushed.wait(3), "progress must reach the CLI before the worker returns"
        raise subprocess.TimeoutExpired(module, timeout_seconds, stderr="read stalled")

    monkeypatch.setattr(cli, "_emit", observe)
    monkeypatch.setattr(command, "run_worker", stalled_worker)
    assert cli.main(["feikua", "script", "run", "--shop-id", "f123", "--script-file", str(script)]) == cli.EXIT_BUSINESS
    events = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert [e["type"] for e in events] == ["progress", "progress", "result"]
    result = events[-1]
    assert result["error"]["code"] == "script_timeout" and "read stalled" in result["error"]["message"]
    assert result["data"]["stage"] == "driver_downloading" and result["data"]["downloaded_bytes"] == 1024
    assert "script_dispatched" not in result["data"] and not result["files"]


def test_cli_worker_routes_by_name_and_id_and_resets_downloads(tmp_path):
    # Only replace the native processes, external Feikua service and WebDriver.
    (tmp_path / "sitecustomize.py").write_text("""
import sys
if "services.browser.scripts.worker" in sys.orig_argv:
    from contextlib import nullcontext
    from pathlib import Path
    from types import SimpleNamespace as Obj
    from services.browser.feikua import commands, driver
    from services.browser.feikua.client import Client, Endpoint, Shop
    from services.browser.feikua.discovery import Process, Snapshot
    ctrl = Process(1, "ctrl", (10039,), "", True)
    proc = Process(2, "born", (13301,), "--shop-user-data=account_f1234_suffix --remote-debugging-port=13301")
    commands.snapshot = lambda: Snapshot(ctrl, 10039, [proc], "Windows")
    Client.stores = lambda self: [Shop("f1234", "mock shop", "running")]
    commands.endpoint = lambda port: Endpoint("140.0.7339.1", "/devtools/browser/id")
    driver.resolve_driver = lambda version, progress: driver.Driver(Path("fake"), version, True)
    def setting(method, params):
        assert method == "Browser.setDownloadBehavior"
        with open("settings", "a") as log:
            print(params["behavior"], file=log)
        if params["behavior"] == "allow":
            Path("destination").write_text(params["downloadPath"], encoding="utf-8")
    browser = Obj(window_handles=["p"], current_window_handle="p", current_url="https://a.invalid/",
                  switch_to=Obj(window=lambda handle: None), execute_cdp_cmd=setting)
    driver.attached = lambda binary, port: nullcontext(browser)
""", encoding="utf-8")
    script = tmp_path / "local.js"
    script.write_text("""
const fs = await import("node:fs");
const path = await import("node:path");
return await browser.download(async () => {
  const dir = fs.readFileSync("destination", "utf8");
  fs.writeFileSync(path.join(dir, "test.csv"), params.text);
});
""", encoding="utf-8")
    (tmp_path / "params.json").write_text(json.dumps({"text": "测试"}), encoding="utf-8")
    env = {**os.environ, "PYTHONPATH": str(tmp_path), "LXE_AGENT_SESSION_ID": "test",
           "LXE_DATA_ROOT": str(tmp_path), "LXE_WORKSPACE_ROOT": str(tmp_path),
           "LXESKILL_COMMAND_USAGE": "off", "PYTHONIOENCODING": "utf-8"}

    def invoke(*args):
        run = subprocess.run([sys.executable, "-m", "lxeskill.cli", "feikua", "script", "run",
                              "--script-file", script.name, "--params-file", "params.json", *args],
                             cwd=tmp_path, env=env, capture_output=True, encoding="utf-8", timeout=20)
        events = [json.loads(line) for line in run.stdout.splitlines()]
        assert [e["type"] for e in events] == ["progress"] * (len(events) - 1) + ["result"]
        assert [e["stage"] for e in events[:3]] == ["starting_worker", "discovering", "checking_store"]
        record = events[-1]
        assert record["ok"] == (run.returncode == 0), (record, run.stderr)
        return record

    settings = tmp_path / "settings"
    wrong = invoke("--shop-id", "f1234", "--tab-host", "b.invalid")
    assert wrong["error"]["code"] == "script_tab_missing" and not settings.exists()
    assert wrong["data"]["stage"] == "selecting_tab" and wrong["data"]["selenium_connected"]
    assert wrong["data"]["driver_cached"] and "tab_selected" not in wrong["data"]
    record = invoke("--name", "mock shop", "--tab-host", "a.invalid")
    assert record["ok"], record
    path = Path(record["data"]["result"])
    assert record["files"] == record["data"]["downloads"] == [str(path)]
    assert "feikua_store_agent" in path.parts and path.read_text(encoding="utf-8") == "测试"
    assert settings.read_text().splitlines() == ["allow", "default"]
    script.write_text("await browser.download(async () => { process.exit(4); });", encoding="utf-8")
    failed = invoke("--shop-id", "f1234")
    assert failed["error"]["code"] == "script_failed" and "code 4" in failed["error"]["message"]
    assert settings.read_text().splitlines() == ["allow", "default"] * 2
    script.write_text("throw new Error('mock failure token=secret-value');", encoding="utf-8")
    failure = invoke("--shop-id", "f1234")
    assert failure["data"]["script_dispatched"] and failure["error"]["code"] == "script_failed"
    assert "mock failure" in failure["error"]["message"] and "secret-value" not in json.dumps(failure)
    script.write_text("await browser.download(() => new Promise(() => {}));", encoding="utf-8")
    timeout = invoke("--name", "mock shop", "--timeout-sec", "3")
    assert timeout["error"]["code"] == "script_timeout"
    assert timeout["data"]["stage"] == "script_running" and timeout["data"]["tab_selected"]
    assert timeout["data"]["script_dispatched"] and "script_returned" not in timeout["data"]
    assert settings.read_text().splitlines() == ["allow", "default"] * 3
    assert not list(tmp_path.rglob(".download-*"))
    assert path.is_file()
