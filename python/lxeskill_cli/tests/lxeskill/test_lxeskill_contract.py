from __future__ import annotations

import json

import pytest

from lxeskill import business
from lxeskill.contract import validate_catalog_contract


def test_contract_counts_business_and_browser_commands():
    catalog = {
        visibility: {"command_path": ["demo", visibility], "visibility": visibility}
        for visibility in ("business", "browser", "maintenance", "internal")
    }
    report = validate_catalog_contract(catalog)
    assert report.ok
    assert report.stats_payload() == {"catalog_commands": 4, "business_commands": 2}


@pytest.mark.parametrize("entry,field", [
    ({"visibility": "browser"}, "command_path"),
    *[({"visibility": "business", "command_path": path}, "command_path")
      for path in ("demo", [], [""], ["demo", "  "], [1])],
    ({"command_path": ["demo"]}, "visibility"),
    ({"command_path": ["demo"], "visibility": []}, "visibility"),
    ({"command_path": ["demo"], "visibility": "private"}, "visibility"),
])
def test_contract_rejects_malformed_entries(entry, field):
    report = validate_catalog_contract({"demo": entry})
    violation, = report.violations
    assert violation.code == "catalog_entry_invalid"
    assert violation.path == "lxeskill/catalog.json"
    assert "demo" in violation.message and field in violation.message


@pytest.mark.parametrize("field", ["owner_skills", "scopes"])
def test_loader_rejects_removed_fields_even_when_empty(tmp_path, monkeypatch, field):
    monkeypatch.setattr(business, "__file__", str(tmp_path / "business.py"))
    entry = {"name": "demo", "handler": "demo", "session_mode": "none",
             "command_path": ["demo"], "visibility": "internal", field: []}
    (tmp_path / "catalog.json").write_text(json.dumps({"protocol_version": "1", "entries": [entry]}), encoding="utf-8")
    violation, = validate_catalog_contract({"demo": entry}).violations
    assert violation.code == "catalog_entry_invalid"
    with pytest.raises(RuntimeError, match=f"demo: removed field '{field}'"):
        business.load_catalog()
