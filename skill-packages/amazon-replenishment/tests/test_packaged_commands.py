import pytest

from replenishment_cases import cli


@pytest.mark.parametrize(
    "path, options, attachment",
    [
        ("mabang store msku export", {"store_id", "id_type", "store_name"}, "xlsx_path"),
        ("mabang store shenzhen-inventory export", {"store_name", "msku_source_xlsx_path"},
         "shenzhen_warehouse_inventory_report_xlsx_path"),
        ("mabang store unlinked-shipments export", {"store_name", "output_dir"}, "snapshot.snapshot_xlsx_path"),
    ],
)
def test_export_commands_are_owned_by_the_package(path, options, attachment, monkeypatch):
    monkeypatch.setenv("LXESKILL_SKILL_SCOPE", "amazon-replenishment")
    described = cli("describe", *path.split())["data"]
    assert described["owner_skills"] == ["amazon-replenishment"]
    assert described["input_modes"] == ["flags"]
    assert options <= described["input_schema"]["properties"].keys()
    assert {"role": "deliverable", "field": attachment} in described["artifact_paths"]
    assert cli(*path.split(), "--stdin-json", expected=2)["error"]["code"] == "invalid_arguments"


def test_legacy_alias_resolves_to_the_packaged_command(monkeypatch):
    monkeypatch.setenv("LXESKILL_SKILL_SCOPE", "amazon-replenishment")
    result = cli("describe", "mabang_resolve_fba_store")
    assert result["data"]["command"] == "replenish store resolve"


def test_packaged_exports_require_the_amazon_skill_scope(monkeypatch):
    monkeypatch.setenv("LXESKILL_SKILL_SCOPE", "vietnam-replenishment")
    denied = cli("describe", "mabang", "store", "msku", "export", expected=3)
    assert denied["error"]["code"] == "skill_not_in_scope"
