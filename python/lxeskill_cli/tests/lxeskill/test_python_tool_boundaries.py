from __future__ import annotations

import asyncio
import json
import sys

import pytest
from types import ModuleType
from types import SimpleNamespace

from lxeskill.cli import EXIT_ENVIRONMENT, run_packaged_commands
from lxeskill.business import load_catalog
from lxeskill.business import execute_module_json
from services.browser.tools import client
from services.browser.tools.models import ExecuteToolResult, ToolExecutionResult


def test_browser_client_exposes_async_tool_boundary(monkeypatch) -> None:
    session = SimpleNamespace(session_id="session-1")

    def fake_execute(runtime, *, tool_name: str, arguments: dict):
        assert runtime is session
        assert tool_name == "ziniao_browser"
        assert arguments == {"action": "get_status"}
        return ExecuteToolResult(
            tool_name=tool_name,
            success=True,
            summary="browser ready",
            payload={"action": "get_status", "data": {"client_running": True}},
        )

    monkeypatch.setattr(client.browser_executor, "execute_browser_tool", fake_execute)

    result = asyncio.run(
        client.execute_browser_tool(
            "ziniao_browser",
            {"action": "get_status"},
            session,
        )
    )

    assert isinstance(result, ToolExecutionResult)
    assert result.success is True
    assert result.content == [
        {"type": "text", "text": 'browser ready\nStatus JSON: {"client_running": true}'}
    ]
    assert result.files == []


def test_catalog_covers_active_business_skills() -> None:
    catalog = load_catalog()
    assert catalog["mabang_download_fba_delivery_csv"]["owner_skills"]
    assert catalog["mabang_auth_refresh"]["exposed"] is False


def test_packaged_command_uses_its_own_catalog_and_checks_scope(tmp_path, monkeypatch, capsys) -> None:
    name = "example_pack.commands.echo"
    module = ModuleType(name)
    module.run = lambda arguments: {"success": True, "label": arguments["label"]}  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, name, module)
    monkeypatch.setattr("lxeskill.cli.activate_project_workspace", lambda: None)
    monkeypatch.setattr("lxeskill.cli.setup_logging", lambda: None)
    catalog = tmp_path / "catalog.json"
    catalog.write_text(json.dumps({
        "protocol_version": "1",
        "entries": [{
            "name": "example_echo", "module": name, "command_path": ["example", "echo"],
            "visibility": "business", "session_mode": "none", "owner_skills": ["example-pack"],
            "input_schema": {"type": "object", "properties": {"label": {"type": "string"}}, "required": ["label"]},
        }],
        "datasets": {"example_outputs": {"dir": "example/outputs", "holds": "Fixture output"}},
    }), encoding="utf-8")
    options = {
        "module_namespace": "example_pack.commands", "program": "example-pack",
        "argv": ["example", "echo", "--label", "test value"],
    }

    monkeypatch.setenv("LXESKILL_SKILL_SCOPE", "example-pack")
    assert run_packaged_commands(catalog, **options) == 0
    assert json.loads(capsys.readouterr().out)["data"]["label"] == "test value"

    monkeypatch.setenv("LXESKILL_SKILL_SCOPE", "another-pack")
    assert run_packaged_commands(catalog, **options) == EXIT_ENVIRONMENT
    assert json.loads(capsys.readouterr().out)["error"]["code"] == "skill_not_in_scope"


def test_business_adapter_requires_the_run_contract(monkeypatch) -> None:
    module_name = "tests.fake_run_contract_business_cli"
    module = ModuleType(module_name)

    def run(arguments: dict) -> dict:
        assert arguments == {"store_name": "Demo"}
        return {"success": True, "message": "ok"}

    module.run = run  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, module_name, module)
    ok, content, files, error = execute_module_json(
        {"module": module_name},
        {"store_name": "Demo"},
        {"session_id": "session"},
    )
    assert ok is True
    assert content == [{"type": "text", "text": '{"success":true,"message":"ok"}'}]
    assert files == []
    assert error is None

    legacy = ModuleType("tests.fake_legacy_main_cli")
    legacy.main = lambda: 0  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "tests.fake_legacy_main_cli", legacy)
    with pytest.raises(RuntimeError, match="no callable run"):
        execute_module_json({"module": "tests.fake_legacy_main_cli"}, {}, {"session_id": "session"})


def test_business_adapter_can_deliver_declared_artifacts_on_failure(monkeypatch) -> None:
    module_name = "tests.fake_partial_artifact_business_cli"
    module = ModuleType(module_name)
    module.run = lambda _arguments: {  # type: ignore[attr-defined]
        "success": False,
        "purchase_summary_xlsx": "/safe/purchase.xlsx",
        "exception": "contract generation failed",
    }
    monkeypatch.setitem(sys.modules, module_name, module)
    monkeypatch.setattr(
        "lxeskill.business.collect_declared_artifacts",
        lambda _entry, _payload: ["/safe/purchase.xlsx"],
    )

    ok, _content, files, error = execute_module_json(
        {
            "module": module_name,
            "deliver_artifacts_on_failure": True,
            "artifact_paths": [
                {"field": "purchase_summary_xlsx", "role": "deliverable"}
            ],
        },
        {},
        {"session_id": "session"},
    )

    assert ok is False
    assert files == ["/safe/purchase.xlsx"]
    assert error == {
        "code": "business_cli_failed",
        "message": "contract generation failed",
    }
