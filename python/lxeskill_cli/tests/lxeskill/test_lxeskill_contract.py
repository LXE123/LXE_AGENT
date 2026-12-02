from __future__ import annotations

import json

import pytest

from lxeskill import business
from lxeskill.contract import validate_catalog_contract


def _entry(command: str, visibility: str, scopes: object) -> dict:
    return {"command_path": command.split(), "visibility": visibility, "scopes": scopes}


def test_contract_counts_commands_and_distinct_scopes():
    catalog = {
        "one": _entry("demo one", "business", ["one", "two2"]),
        "two": _entry("demo two", "browser", ["two2", "a" * 64]),
        "maintenance": _entry("demo maintenance", "maintenance", []),
        "internal": _entry("demo internal", "internal", []),
    }
    report = validate_catalog_contract(catalog)
    assert report.ok
    assert report.stats_payload() == {"catalog_commands": 4, "business_commands": 2, "scopes": 3}


def test_contract_reports_each_business_and_browser_command_missing_scopes():
    report = validate_catalog_contract({
        "one": {"command_path": ["one"], "visibility": "business"},
        "two": _entry("two", "browser", []),
    })
    assert [violation.to_payload() for violation in report.violations] == [
        {"code": "catalog_command_scope_missing", "path": "lxeskill/catalog.json",
         "message": f"lxeskill {command}: no scopes declared"} for command in ["one", "two"]
    ]


@pytest.mark.parametrize("scopes", ["one", [1], [""], ["One"], ["1two"], ["a-b"], ["*"],
                                    ["a" * 65], ["one", "one"]])
def test_contract_rejects_invalid_scope_declarations(scopes):
    report = validate_catalog_contract({"one": _entry("demo one", "business", scopes)})
    violation, = report.violations
    assert violation.code == "catalog_command_scope_invalid"
    assert "lxeskill demo one" in violation.message


def test_loader_strips_scope_names_before_validating(tmp_path, monkeypatch):
    monkeypatch.setattr(business, "__file__", str(tmp_path / "business.py"))
    entry = dict(_entry("demo", "business", [" amazon_fba "]), name="demo", handler="demo", session_mode="none")
    path = tmp_path / "catalog.json"
    def write_catalog():
        path.write_text(json.dumps({"protocol_version": "1", "entries": [entry]}), encoding="utf-8")

    write_catalog()
    assert business.load_catalog()["demo"]["scopes"] == ["amazon_fba"]

    entry["scopes"].append("amazon_fba")
    write_catalog()
    with pytest.raises(RuntimeError, match="duplicate scope 'amazon_fba'"):
        business.load_catalog()
