"""Verify Vietnam workbook formula results using the real Office runtime."""

from __future__ import annotations

from dataclasses import replace
from decimal import Decimal
from importlib.resources import files
import os
from pathlib import Path

from openpyxl import load_workbook
import pytest

from services.vietnam_replenishment.full_workbook import UNCHANGED
from services.vietnam_replenishment.workbook import RecommendationConfig
from services.vietnam_replenishment.yacang_sources import VietnamSources
from shared import workspace

pytestmark = pytest.mark.xdist_group("office")


def _sources() -> VietnamSources:
    """Use the same single-VN8806 source shape as the workflow's Office test."""
    sku = "VN-A"
    return VietnamSources(
        skus=(sku,),
        sales={sku: {
            "SKU": sku, "仓库": "VN8806", "7天销量": 0,
            "15天销量": 0, "30天销量": 0, "在途": 99,
        }},
        inventory={sku: {
            "SKU": sku, "仓库": "VN8806", "库存数量": 7,
            "占用数量": 2, "在途数量": 3, "可用库存": 5,
        }},
        products={sku: {
            "SKU": sku, "中文标题": "合成产品 A", "创建时间": "2026-09-23 10:00",
        }},
        missing_sales=(), missing_inventory=(), missing_products=(),
        in_transit={sku: Decimal("3")}, missing_in_transit=(),
        in_transit_mismatch=(sku,), artifacts={},
    )


def _template(path: Path, *, rows: list[tuple] | None = None) -> Path:
    resource = files("services.vietnam_replenishment").joinpath("resources/skeleton.xlsx")
    with resource.open("rb") as handle:
        book = load_workbook(handle)
    try:
        main = book["越南备货清单"]
        rows = rows if rows is not None else [("VN-A", 2, 12, 22, 16)]
        for row_number, (sku, hot, cost, cross, discount) in enumerate(rows, 2):
            for column, value in (("B", hot), ("E", sku), ("G", cost), ("AE", cross), ("AJ", discount)):
                main[f"{column}{row_number}"] = value
        for index, name in enumerate(UNCHANGED, 1):
            sheet = book.create_sheet(name, index)
            sheet["A1"] = f"保留 {name}"
            sheet["B2"] = "=越南备货清单!H2"
        book.save(path)
    finally:
        book.close()
    return path


@pytest.fixture()
def isolated_state(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    state = tmp_path / "state"
    original = {
        name: getattr(workspace, name)
        for name in ("_workspace_root", "_internal_root", "_artifact_root", "_input_root")
    }
    monkeypatch.setenv("LXE_DATA_ROOT", str(state))
    monkeypatch.setenv("LXE_WORKSPACE_ROOT", str(tmp_path / "workspace"))
    workspace.activate_project_workspace()
    yield state
    for name, value in original.items():
        setattr(workspace, name, value)


@pytest.mark.skipif(
    not (os.environ.get("LXE_OFFICE_NODE") and os.environ.get("LXE_OFFICE_CLI")),
    reason="Host Office Kit paths are not configured",
)
def test_default_formula_parity_and_configurable_weights_and_exchange(
    tmp_path, isolated_state, monkeypatch,
):
    from services.vietnam_replenishment import workbook, recalculation
    from services.vietnam_replenishment.asset_contract import load_template_sku_parameters
    source = _sources()
    source = replace(source, sales={"VN-A": {**source.sales["VN-A"], "7天销量": 70, "15天销量": 90, "30天销量": 120}},
        products={"VN-A": {**source.products["VN-A"], "创建时间": "2025-01-01 10:00"}})
    template = _template(tmp_path / "template.xlsx", rows=[("VN-A", 2, 10, 20, 15)])
    parameters = load_template_sku_parameters(template, {"VN-A"})
    default = RecommendationConfig()
    def generate(name, config):
        output = tmp_path / f"{name}.xlsx"
        recalculation.generate_vietnam_workbook(output, sources=source, config=config, template=template, parameters=parameters)
        with output.open("rb") as stream:
            book = load_workbook(stream, data_only=True)
            try:
                return [cell.value for cell in book["越南备货清单"][2]], book["数据更改"]["G2"].value
            finally:
                book.close()
    original_load = workbook._load_skeleton
    def old_fixed_weights():
        book = original_load()
        book["越南备货清单"]["S2"] = "=K2*0.1/(30+AV2)+L2*0.3/(15+AW2)+M2*0.6/(7+AX2)"
        return book
    with monkeypatch.context() as legacy:
        legacy.setattr(workbook, "_load_skeleton", old_fixed_weights)
        legacy.setattr(recalculation, "_load_skeleton", old_fixed_weights)
        reference, _ = generate("reference", default)
    actual, cached_weight = generate("default", default)
    assert actual == reference
    assert cached_weight == 0.6
    recent, cached_weight = generate("recent", replace(default, sales_weight_7d=Decimal(1), sales_weight_15d=Decimal(0), sales_weight_30d=Decimal(0)))
    assert cached_weight == 1
    assert recent[18] == 10  # S: only the seven-day daily sales.
    assert recent[7] != actual[7]  # H: final replenishment quantity.
    fx, _ = generate("exchange", replace(default, exchange_rate=Decimal(4200)))
    assert fx[7] == actual[7]  # Price conversion never changes units to replenish.
    assert fx[31:39] != actual[31:39]  # Price/profit results reflect the new exchange rate.
