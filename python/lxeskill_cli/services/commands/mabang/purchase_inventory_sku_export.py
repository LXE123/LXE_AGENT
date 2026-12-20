from __future__ import annotations

import asyncio
from pathlib import Path
from tempfile import mkdtemp
from typing import Any

from services.commands._shared.json_cli import exception_text
from services.mabang.stock_sku_export import (
    StockSkuExportOptions,
    export_stock_sku_names,
    normalize_sku_key,
)
from shared.datasets import dataset_dir
from shared.filesystem import display_path, filesystem_path
from shared.workspace import resolve_workspace_input


WAREHOUSE = "深圳仓库"
PURCHASE_EXPORT_OPTIONS = StockSkuExportOptions(
    warehouse_id="1014318",
    field_mappings=(
        ("库存SKU", "uq101"),
        ("库存SKU中文名称", "uq103"),
        ("销量(7/28/42)", "uq122"),
        ("仓库名称", "uq222"),
        ("销量(7/28/42)", "uq209"),
        ("仓库库存量", "uq202"),
        ("采购在途量", "uq214"),
        ("仓库总未发货量", "uq210"),
    ),
    # The site's checkbox sequence differs from its Excel column mapping.
    field_labels=("uq101", "uq103", "uq122", "uq222", "uq214", "uq202", "uq209", "uq210"),
    hidden_page="1",
)


def read_sku_file(path: Path) -> list[str]:
    if path.suffix.lower() != ".txt":
        raise ValueError(f"SKU 清单必须是每行一个库存 SKU 的 .txt 文件: {path}")
    skus: list[str] = []
    seen: set[str] = set()
    for line_number, line in enumerate(filesystem_path(path).read_text(encoding="utf-8-sig").splitlines(), 1):
        sku = line.strip()
        if not sku:
            continue
        key = normalize_sku_key(sku)
        if not key:
            raise ValueError(f"SKU 清单第 {line_number} 行无有效库存 SKU: {sku!r}")
        if key in seen:
            raise ValueError(f"SKU 清单第 {line_number} 行重复: {sku}")
        seen.add(key)
        skus.append(sku)
    if not skus:
        raise ValueError(f"SKU 清单为空: {path}")
    return skus


def run(arguments: dict[str, Any]) -> dict[str, Any]:
    try:
        sku_file = str(arguments.get("sku_file") or "").strip()
        if not sku_file:
            raise ValueError("sku_file 不能为空")
        skus = read_sku_file(resolve_workspace_input(sku_file))

        root = filesystem_path(dataset_dir("mabang_purchase_stock_sku"))
        root.mkdir(parents=True, exist_ok=True)
        output_dir = Path(mkdtemp(prefix="run-", dir=root))
        requested_skus = output_dir / "requested-skus.txt"
        requested_skus.write_text("\n".join(skus) + "\n", encoding="utf-8")
        result = asyncio.run(export_stock_sku_names(
            skus, delivery_no="purchase-stock-sku", output_dir=output_dir, options=PURCHASE_EXPORT_OPTIONS,
        ))
        return {
            "success": True,
            "warehouse": WAREHOUSE,
            "sku_count": len(skus),
            "requested_skus_path": str(display_path(requested_skus)),
            "xlsx_paths": [str(display_path(path)) for path in result.xlsx_paths],
        }
    except Exception as error:
        return {"success": False, "exception": exception_text(error)}
