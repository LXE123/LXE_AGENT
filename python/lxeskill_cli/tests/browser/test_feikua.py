from contextlib import contextmanager, nullcontext
from dataclasses import replace
import hashlib
import io
import json
import sys
from types import SimpleNamespace
from unittest.mock import Mock
from zipfile import ZipFile

import pytest

from lxeskill import cli
from services.browser.feikua import client, commands, discovery, driver, script
from services.browser.feikua.client import Client, Endpoint, FeikuaError, Shop
from services.browser.feikua.discovery import Process, Snapshot
from shared.process_lock import interprocess_lock


A = Shop("f12345", "测试 25店", "running")
B = Shop("f123456", "测试 26店", "running")
CTRL = Process(1, "control", (10039,), "", True, 1)
P = Process(2, "a", (13301,), "--shop-user-data=account_f12345_suffix --remote-debugging-port=13301", session=1)
Q = Process(3, "b", (13302,), "--shop-user-data=account_f123456_suffix --remote-debugging-port=13302", session=1)
LIVE = Snapshot(CTRL, 10039, [P, Q], "Windows")
IDLE = replace(LIVE, browsers=[Q])
VERSION = Endpoint("140.0.7339.208", "/devtools/browser/id")


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setenv("LXE_DATA_ROOT", str(tmp_path))
    monkeypatch.delenv("LXE_AGENT_SESSION_ID", raising=False)
    monkeypatch.delenv("FEIKUA_CONTROL_PORT", raising=False)
    runtime = SimpleNamespace(state=LIVE, shops=[A, B], calls=[], connections=[])
    monkeypatch.setattr(commands, "snapshot", lambda: runtime.state)
    monkeypatch.setattr(Client, "stores", lambda self: runtime.shops)
    monkeypatch.setattr(commands, "endpoint", lambda port: VERSION)
    monkeypatch.setattr(driver, "resolve_driver", lambda version, progress: driver.Driver(tmp_path, "140.0.7339.207", True))

    def request(self, action, shop_id):
        assert shop_id == A.shop_id
        runtime.calls.append(action)
        runtime.state = LIVE if action == "start" else IDLE
        runtime.shops = [A if action == "start" else replace(A, status="idle"), B]
        return {"pid": P.pid, "debugger_port": P.debug, "shop_id": shop_id, "core_version": "0.17.11"}

    @contextmanager
    def attach(binary, port):
        runtime.connections.append(port)
        yield SimpleNamespace(current_url="https://seller.example.com/", current_window_handle="test",
                              window_handles=["test"])

    monkeypatch.setattr(Client, "request", request)
    monkeypatch.setattr(driver, "attached", attach)
    return runtime


def test_catalog_and_session_gate(api, capsys):
    assert cli.main(["list"]) == 0
    names = [entry["command"] for entry in json.loads(capsys.readouterr().out)["data"]["commands"]]
    assert {n for n in names if n.startswith("feikua ")} == {
        "feikua doctor", "feikua store list", "feikua store status", "feikua store open", "feikua store close",
        "feikua script run"}
    assert cli.main(["feikua", "store", "list", "--keyword", "25"]) == 0
    assert json.loads(capsys.readouterr().out)["data"] == {"total": 1, "stores": [A.summary()]}
    for verb in ("open", "close"):
        assert cli.main(["feikua", "store", verb, "--name", A.shop_name]) == cli.EXIT_ENVIRONMENT
        assert json.loads(capsys.readouterr().out)["error"]["code"] == "session_required"
    assert cli.main(["feikua", "store", "open", "--shop-id", A.shop_id, "--session-id", "test"]) == 0
    records = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert all(r["type"] == "progress" for r in records[:-1]) and records[-1]["type"] == "result"
    assert any(r.get("selenium_connected") for r in records)
    assert records[-1]["data"]["page"]["state"] == "existing"
    assert records[-1]["data"]["action"] == "reused"
    assert not api.calls


@pytest.mark.parametrize("args", [{}, {"name": " "}, {"shop_id": 1}, {"port": "1111"},
                                  {"shop_id": A.shop_id, "name": A.shop_name}])
def test_exact_selector_required(api, args):
    with pytest.raises(FeikuaError, match="参数|只提供一个"):
        commands.execute("close", args)
    assert not api.calls


def test_ambiguous_name_or_partial_name_never_selects_first(api):
    api.shops.append(replace(B, shop_name=A.shop_name))
    for name, code in [(A.shop_name, "store_ambiguous"), ("测试", "store_not_found")]:
        with pytest.raises(FeikuaError) as error:
            commands.execute("open", {"name": name})
        assert error.value.code == code
    assert not api.calls and not api.connections


def test_two_stores_survive_new_sessions_in_reverse_order(api, monkeypatch):
    resolve_driver = Mock(wraps=driver.resolve_driver)
    monkeypatch.setattr(driver, "resolve_driver", resolve_driver)
    api.state = IDLE
    api.shops = [replace(A, status="idle"), B]
    args = {"shop_id": A.shop_id}
    assert not commands.execute("status", args)["browser"]["running"]
    assert commands.execute("open", args)["action"] == "opened"
    api.state = replace(LIVE, browsers=[Q, P])
    status = commands.execute("status", {"name": B.shop_name})
    assert status["chromium_version"] == VERSION.version and status["shop_id"] == B.shop_id
    assert "page" not in status and "driver_cached" not in status
    assert commands.execute("open", args)["action"] == "reused"
    assert commands.execute("close", args)["action"] == "closed"
    assert commands.execute("close", args)["action"] == "already_closed"
    assert commands.execute("status", {"shop_id": B.shop_id})["browser"]["attachable"]
    assert api.connections == [P.debug, P.debug]
    assert resolve_driver.call_count == 2
    assert api.calls == ["start", "stop"]


@pytest.mark.parametrize("state", ["idle", "running", "opening"])
def test_manual_store_and_stale_status_never_restart_or_stop(api, state):
    api.state = replace(LIVE, browsers=[replace(P, ports=()), Q])
    api.shops = [replace(A, status=state), B]
    args = {"name": A.shop_name}
    assert commands.execute("status", args)["browser"] == {"running": True, "attachable": False}
    for action in ("open", "close"):
        with pytest.raises(FeikuaError) as exc:
            commands.execute(action, args)
        assert exc.value.code == "store_unattachable"
    assert not api.calls and not api.connections


def test_409_or_not_yet_ready_does_not_repeat_start(api, monkeypatch):
    api.state, api.shops = IDLE, [replace(A, status="idle"), B]
    start = Mock(side_effect=FeikuaError("store_conflict", "HTTP 409 already running or opening"))
    monkeypatch.setattr(Client, "request", start)
    with pytest.raises(FeikuaError, match="HTTP 409"):
        commands.execute("open", {"shop_id": A.shop_id})
    start.assert_called_once_with("start", A.shop_id)


@pytest.mark.parametrize("mode", ["pid_reused", "endpoint_changed", "controller_changed"])
def test_identity_revalidated_after_download(api, monkeypatch, mode, tmp_path):
    def download(version, progress):
        if mode == "pid_reused":
            api.state = replace(LIVE, browsers=[replace(P, birth="new")])
        elif mode == "controller_changed":
            api.state = replace(LIVE, controller=replace(CTRL, birth="new"))
        else:
            monkeypatch.setattr(commands, "endpoint", lambda port: replace(VERSION, instance="new"))
        return driver.Driver(None, "140.0.7339.207", False)

    monkeypatch.setattr(driver, "resolve_driver", download)
    with pytest.raises(FeikuaError, match="变化"):
        with script.running_browser({"shop_id": A.shop_id}, None, tmp_path):
            pytest.fail("identity changed during download")
    assert not api.calls and not api.connections


def test_mac_blank_title_exact_identity_and_name_collision(api, monkeypatch):
    native = SimpleNamespace(trusted=lambda: True, titles=lambda pid: [("测试 25店" if pid == 2 else "测试 26店")
                                                                      + " - Chromium"])
    monkeypatch.setitem(sys.modules, "services.browser.feikua.macos", native)
    api.state = replace(LIVE, system="Darwin", browsers=[Q, P])
    assert commands.execute("status", {"name": A.shop_name})["browser"]["attachable"]
    assert not api.connections
    native.titles = lambda pid: ["登录 测试 25店 - Chromium"]
    with pytest.raises(FeikuaError, match="窗口标题"):
        commands.execute("open", {"shop_id": A.shop_id})
    api.shops.append(replace(B, shop_name=A.shop_name))
    with pytest.raises(FeikuaError, match="同名"):
        commands.execute("close", {"shop_id": A.shop_id})
    native.trusted = lambda: False
    with pytest.raises(FeikuaError, match="辅助功能"):
        commands.execute("open", {"shop_id": A.shop_id})
    assert not api.calls


def test_mac_inherited_controller_socket_keeps_manual_store_visible(api, monkeypatch):
    manual = replace(P, ports=CTRL.ports, command="FeikuaBrowser --token=private --feikua-icon=icon")
    native = SimpleNamespace(trusted=lambda: True, titles=lambda pid: [A.shop_name + " - Chromium"])
    monkeypatch.setitem(sys.modules, "services.browser.feikua.macos", native)
    monkeypatch.setattr(discovery.platform, "system", lambda: "Darwin")
    monkeypatch.setattr(discovery, "_darwin", lambda: [manual, CTRL])
    api.state = discovery.snapshot()
    assert api.state.controller == CTRL and api.state.browsers == [manual]
    api.shops = [replace(A, status="idle")]
    with pytest.raises(FeikuaError, match="保留现有窗口"):
        commands.execute("open", {"name": A.shop_name})
    assert not api.calls and not api.connections
    monkeypatch.setattr(discovery, "_darwin", lambda: [CTRL, replace(CTRL, pid=42)])
    with pytest.raises(FeikuaError, match="2 个飞跨主控"):
        discovery.snapshot()


def test_windows_owner_session_and_command_field(api, monkeypatch):
    other = replace(P, session=9)
    unrelated = replace(P, command="feikua.exe https://example.test/?id=f12345")
    monkeypatch.setattr(discovery.platform, "system", lambda: "Windows")
    monkeypatch.setattr(discovery, "_windows", lambda: [CTRL, other, unrelated, Q])
    live = discovery.snapshot()
    assert live.find(A, [A, B]) is None
    assert live.find(B, [A, B]) == Q
    with pytest.raises(FeikuaError, match="多个飞跨浏览器"):
        replace(live, browsers=[P, replace(P, pid=8)]).find(A, [A, B])


@pytest.mark.skipif(sys.platform != "darwin", reason="uses macOS accessibility bindings")
def test_mac_tooltips_and_download_bubbles_are_not_store_windows(monkeypatch):
    from services.browser.feikua import macos

    windows = [("AXHelpTag", None), ("AXUnknown", "Recent Download History"), ("AXUnknown", ""),
               ("AXStandardWindow", "店铺 A - Chromium"), ("AXStandardWindow", "店铺 B - Chromium")]
    monkeypatch.setattr(macos, "trusted", lambda: True)
    monkeypatch.setattr(macos, "_application", lambda pid: pid)
    monkeypatch.setattr(macos, "_release", lambda ptr: None)
    monkeypatch.setattr(macos, "_attribute", lambda *_: nullcontext(windows))
    monkeypatch.setattr(macos, "_count", len)
    monkeypatch.setattr(macos, "_item", lambda items, i: items[i])
    def read_window(node, attr):
        if attr == b"AXRole":
            return "AXHelpTag" if node[0] == "AXHelpTag" else "AXWindow"
        assert node[0] != "AXHelpTag"  # AXSubrole on the tooltip raises AXError=-25205.
        return node[0 if attr == b"AXSubrole" else 1]

    monkeypatch.setattr(macos, "_string", read_window)
    assert macos.titles(P.pid) == ["店铺 A - Chromium", "店铺 B - Chromium"]
    with pytest.raises(FeikuaError, match="标题不一致"):
        replace(LIVE, system="Darwin").find(A, [A, B])


@pytest.mark.parametrize("state,code", [
    ("idle", "store_not_running"), ("manual", "store_unattachable"), ("opening", "store_unattachable"),
])
def test_scripts_never_change_store_lifecycle(api, state, code, tmp_path):
    if state == "manual":
        api.state = replace(LIVE, browsers=[replace(P, ports=()), Q])
    else:
        api.state = IDLE
        api.shops = [replace(A, status=state), B]
    with pytest.raises(FeikuaError) as exc:
        with script.running_browser({"name": A.shop_name}, None, tmp_path):
            pytest.fail("Unexpected script connection")
    assert exc.value.code == code
    assert not api.calls and not api.connections


def test_script_uses_same_lock_as_close_and_rechecks_driver_identity(api, monkeypatch, tmp_path):
    with commands.locked_store({"shop_id": A.shop_id}):
        with pytest.raises(FeikuaError) as busy:
            with script.running_browser({"name": A.shop_name}, None, tmp_path):
                pytest.fail("Locked shop attached")
    assert busy.value.code == "store_busy" and not api.connections
    changed = replace(VERSION, instance="replacement")
    monkeypatch.setattr(commands, "endpoint", Mock(side_effect=[VERSION, VERSION, changed]))
    with pytest.raises(FeikuaError) as exc:
        with script.running_browser({"name": A.shop_name}, None, tmp_path):
            pytest.fail("Changed endpoint attached")
    assert exc.value.code == "store_changed"
    assert not api.calls and api.connections == [P.debug]


def test_endpoint_checks_loopback_browser_identity(monkeypatch):
    info = {"Browser": "Chrome/140.0.7339.208", "webSocketDebuggerUrl": "ws://localhost:13301/devtools/browser/id"}
    monkeypatch.setattr(client.http, "get", lambda *a, **kw: SimpleNamespace(status_code=200, json=lambda: info))
    assert client.endpoint(13301) == VERSION
    for url in ["ws://example.test:13301/devtools/browser/id", "ws://localhost:13302/devtools/browser/id"]:
        info["webSocketDebuggerUrl"] = url
        with pytest.raises(FeikuaError, match="端点"):
            client.endpoint(13301)


def test_client_no_redirects_and_actual_sanitized_errors(monkeypatch):
    fake = Mock(return_value=SimpleNamespace(status_code=409, json=lambda: {
        "code": 9, "msg": "shop is already running or opening", "data": {"reason": "token=abc"}}))
    monkeypatch.setattr(client.http, "post", fake)
    with pytest.raises(FeikuaError) as exc:
        Client(10039).request("start", A.shop_id)
    assert exc.value.code == "store_conflict"
    assert "HTTP 409" in str(exc.value) and "already running" in str(exc.value) and "abc" not in str(exc.value)
    assert fake.call_args.kwargs["allow_redirects"] is False
    assert fake.call_args.kwargs["json"] == {"shop_id": A.shop_id}


def test_driver_download_once_then_offline_reuse(tmp_path, monkeypatch):
    monkeypatch.setenv("LXE_DATA_ROOT", str(tmp_path))
    monkeypatch.setenv("HTTPS_PROXY", "http://localhost:8080")
    monkeypatch.setenv("SE_DRIVER_MIRROR_URL", "https://example.test")
    name = "chromedriver.exe" if sys.platform == "win32" else "chromedriver"
    binary = driver.cache_root() / "chromedriver" / driver._platform() / "140.0.7339.207" / name
    def download(build, progress):
        assert build == "140.0.7339"
        binary.parent.mkdir(parents=True)
        binary.touch()
        return binary

    fetch = Mock(side_effect=download)
    monkeypatch.setattr(driver, "_google_download", fetch)
    monkeypatch.setattr(driver.subprocess, "run", lambda *a, **kw: SimpleNamespace(
        returncode=0, stdout="ChromeDriver 140.0.7339.207", stderr=""))
    assert not driver.external_requests_session.trust_env
    assert not driver.resolve_driver(VERSION.version).cached
    assert driver.resolve_driver(VERSION.version).cached
    assert fetch.call_count == 1
    monkeypatch.setattr(driver.subprocess, "run", lambda *a, **kw: SimpleNamespace(
        returncode=0, stdout="ChromeDriver 140.0.8000.001", stderr=""))
    with pytest.raises(FeikuaError, match="140.0.8000"):
        driver.resolve_driver(VERSION.version)


def test_attachment_detaches_without_browser_quit(monkeypatch, tmp_path):
    service = Mock(path=str(tmp_path))
    service.env_path.return_value = None
    chrome = Mock(service=service)
    monkeypatch.setattr(driver, "Service", lambda **kwargs: service)
    monkeypatch.setattr(driver.webdriver, "Chrome", lambda **kwargs: chrome)
    with pytest.raises(ValueError):
        with driver.attached(driver.Driver(tmp_path, "1", True), P.debug):
            raise ValueError("test")
    chrome.quit.assert_not_called()
    chrome.command_executor.close.assert_called_once()
    service.stop.assert_called_once()


def test_store_lock_rejects_same_store_only(api, tmp_path):
    key = hashlib.sha256(A.shop_id.encode()).hexdigest()[:24]
    with interprocess_lock(tmp_path / "tmp" / "lxeskill" / f"feikua-{key}.lock"):
        with pytest.raises(FeikuaError) as error:
            commands.execute("open", {"shop_id": A.shop_id})
        assert error.value.code == "store_busy"
        assert commands.execute("status", {"shop_id": B.shop_id})["browser"]["attachable"]
    assert not api.connections


def test_doctor_no_driver_or_shop_launch(api, monkeypatch):
    monkeypatch.setattr(driver, "doctor", lambda: {"cached_versions": []})
    monkeypatch.setattr(driver, "resolve_driver", lambda *_: pytest.fail("must not download"))
    assert commands.execute("doctor", {})["ready"]
    assert not api.calls and not api.connections


def test_stop_waits_for_pid_and_transient_cim_without_repeating_post(api, monkeypatch):
    snapshots = iter([LIVE, LIVE, LIVE, replace(LIVE, browsers=[replace(P, command=""), Q]),
                      replace(IDLE, browsers=[replace(P, pid=99, command=""), Q]), IDLE])
    monkeypatch.setattr(commands, "snapshot", lambda: next(snapshots))
    monkeypatch.setattr(commands.time, "sleep", lambda _: None)
    assert commands.execute("close", {"name": A.shop_name})["action"] == "closed"
    assert api.calls == ["stop"]
    assert next(snapshots, None) is None


def test_success_without_matching_live_process_is_not_open(api, monkeypatch):
    api.state, api.shops = IDLE, [replace(A, status="idle"), B]
    monkeypatch.setattr(commands, "snapshot", lambda: IDLE)
    monkeypatch.setattr(commands, "time", SimpleNamespace(monotonic=Mock(side_effect=[0, 31])))
    with pytest.raises(FeikuaError) as exc:
        commands.execute("open", {"name": A.shop_name})
    assert exc.value.code == "start_unverified"
    assert api.calls == ["start"] and not api.connections


def test_windows_empty_command_line_retries_read_only_and_reports_progress(api, monkeypatch, capsys):
    api.state, api.shops = IDLE, [replace(A, status="idle"), B]
    partial = replace(LIVE, browsers=[P, replace(Q, command="")])
    snapshots = iter([IDLE, IDLE, partial, LIVE, LIVE, LIVE])
    monkeypatch.setattr(commands, "snapshot", lambda: next(snapshots))
    monkeypatch.setattr(commands.time, "sleep", lambda _: None)
    assert cli.main(["feikua", "store", "open", "--shop-id", A.shop_id, "--session-id", "test"]) == 0
    output = capsys.readouterr().out
    events = [json.loads(line) for line in output.splitlines()]
    assert events[-1]["data"]["action"] == "opened"
    assert any(e.get("start_accepted") for e in events)
    assert "CommandLine" in output and "PID=3" in output and "shop-user-data" not in output
    assert api.calls == ["start"] and api.connections == [P.debug]


def test_start_timeout_preserves_start_response_and_actual_missing_pid(api, monkeypatch, capsys):
    api.shops = [replace(A, status="idle"), B]
    partial = replace(LIVE, browsers=[replace(P, command=""), Q])
    monkeypatch.setattr(commands, "snapshot", Mock(side_effect=[IDLE, IDLE, partial, partial]))
    monkeypatch.setattr(commands, "time", SimpleNamespace(monotonic=Mock(side_effect=[0, 1, 31]), sleep=Mock()))
    assert cli.main(["feikua", "store", "open", "--name", A.shop_name, "--session-id", "test"]) == cli.EXIT_BUSINESS
    result = json.loads(capsys.readouterr().out.splitlines()[-1])
    assert not result["ok"] and result["error"]["code"] == "start_unverified"
    assert "PID=2" in result["error"]["message"]
    assert result["data"]["start_accepted"] and result["data"]["shop_id"] == A.shop_id
    assert result["data"]["stage"] == "verifying_store" and "browser" not in result["data"]
    assert api.calls == ["start"] and not api.connections


def test_persistent_missing_command_blocks_before_start(api, monkeypatch):
    api.state = replace(IDLE, browsers=[replace(Q, command="")])
    api.shops = [replace(A, status="idle"), B]
    sleep = Mock()
    monkeypatch.setattr(commands.time, "sleep", sleep)
    with pytest.raises(discovery.MissingCommandLine, match="PID=3"):
        commands.execute("open", {"name": A.shop_name})
    assert sleep.call_count == 2 and not api.calls


def test_pid_mismatch_never_retried(api, monkeypatch):
    api.shops = [replace(A, status="idle"), B]
    mismatch = replace(LIVE, browsers=[replace(P, pid=99), Q])
    monkeypatch.setattr(commands, "snapshot", Mock(side_effect=[IDLE, IDLE, mismatch]))
    with pytest.raises(FeikuaError, match="PID 或端口不符"):
        commands.execute("open", {"name": A.shop_name})
    assert api.calls == ["start"] and not api.connections


def test_read_timeout_reports_actual_error_and_bytes_without_fabricated_percent(tmp_path, monkeypatch):
    monkeypatch.setenv("LXE_DATA_ROOT", str(tmp_path))
    events = []

    def read(size):
        yield b"partial"
        raise driver.RequestException("Read timed out. token=private")

    @contextmanager
    def get(url, **kwargs):
        yield SimpleNamespace(status_code=200, text="140.0.7339.207", headers={}, iter_content=read)

    monkeypatch.setattr(driver.external_requests_session, "get", get)
    with pytest.raises(FeikuaError, match="7 字节.*Read timed out") as exc:
        driver.resolve_driver(VERSION.version, driver.Progress(events.append))
    assert exc.value.code == "driver_download_failed" and "private" not in str(exc.value)
    assert events[-1]["downloaded_bytes"] == 7 and "percent" not in events[-1]
    assert not driver._candidates()


def test_direct_google_download_reports_bytes_and_never_extracts_other_members(tmp_path, monkeypatch):
    monkeypatch.setenv("LXE_DATA_ROOT", str(tmp_path))
    platform = driver._platform()
    name = "chromedriver.exe" if sys.platform == "win32" else "chromedriver"
    stream = io.BytesIO()
    with ZipFile(stream, "w") as archive:
        archive.writestr(f"chromedriver-{platform}/{name}", b"driver")
        archive.writestr("../unexpected", b"ignore")
    events = []
    urls = []

    @contextmanager
    def get(url, **kwargs):
        urls.append(url)
        assert not kwargs["allow_redirects"]
        yield SimpleNamespace(status_code=200, text=url.rsplit("_", 1)[-1] + ".207",
                              headers={"Content-Length": str(len(stream.getvalue()))},
                              iter_content=lambda _: [stream.getvalue()[:50], stream.getvalue()[50:]])

    monkeypatch.setattr(driver.external_requests_session, "get", get)
    path = driver._google_download("140.0.7339", driver.Progress(events.append))
    assert path.read_bytes() == b"driver"
    counts = [e for e in events if "percent" in e]
    assert [e["downloaded_bytes"] for e in counts] == [50, len(stream.getvalue())]
    assert counts[0]["percent"] == 5000 // len(stream.getvalue())
    assert counts[-1]["percent"] == 100
    assert not list(tmp_path.rglob("unexpected"))
    assert urls == [
        "https://googlechromelabs.github.io/chrome-for-testing/LATEST_RELEASE_140.0.7339",
        f"https://storage.googleapis.com/chrome-for-testing-public/140.0.7339.207/{platform}/chromedriver-{platform}.zip",
    ]
    stream.seek(0)
    stream.truncate()
    with pytest.raises(FeikuaError, match="BadZipFile.*not a zip"):
        driver.resolve_driver("140.0.7338.1")
    assert path.read_bytes() == b"driver"
