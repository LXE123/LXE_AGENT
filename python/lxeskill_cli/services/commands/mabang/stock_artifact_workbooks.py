"""Render stock-only PB files from the original allocations and source contract terms."""

from __future__ import annotations

from collections import defaultdict
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Mapping, NamedTuple

from services.commands.mabang import erp_purchase_batch as erp
from services.commands.mabang import generate_fba_restock_workbook as restock
from services.commands.mabang import generate_purchase_batch_workbooks as snapshot_fields
from services.commands.mabang import generate_restock_workbook as summary


class Source(NamedTuple):
    supplier: str
    model: str
    contract: str
    price: Decimal
    unit: str
    name: str
    rate: str
    multiplier: Decimal | None
    warning: str


def _invalid(message: str) -> erp.PurchaseBatchClientError:
    return erp.PurchaseBatchClientError("purchase_batch_artifact_snapshot_invalid", message)


def _source(line, detail, metadata) -> Source:
    supplier = snapshot_fields._snapshot_text(line.get("supplier_name"), field="supplier_name")
    model = erp._inventory_document_model(detail, snapshot_fields._snapshot_text(line.get("model"), field="model"))
    contract = snapshot_fields._snapshot_text(detail.get("source_contract_no"), field="source_contract_no")
    price = snapshot_fields._snapshot_decimal(
        detail.get("historical_tax_unit_price"), field="historical_tax_unit_price"
    )
    terms = metadata.get(str(detail.get("carryover_entry_id"))) or {}
    issues = []
    if terms.get("model_match") != "matched":
        issues.append(
            {"missing": "未找到来源合同型号明细", "ambiguous": "来源合同型号明细不唯一"}.get(
                terms.get("model_match"), "ERP 未提供来源合同资料"
            )
        )
    unit, name, rate = (
        str(terms.get(k) or "").strip() for k in ("unit", "contract_product_name", "tax_rate")
    )
    missing = [label for label, value in (("单位", unit), ("合同品名", name), ("税率", rate)) if not value]
    if missing:
        issues.append("缺少" + "、".join(missing))
    multiplier = None
    if rate:
        try:
            multiplier = restock._tax_multiplier_from_rate(rate, manufacturer=supplier, model=model)
        except (RuntimeError, ArithmeticError):
            issues.append("税率无效：" + rate)
            rate = ""
    return Source(supplier, model, contract, price, unit, name, rate, multiplier, "；".join(issues))


def _row(source, details, names, columns, margin, today):
    quantity = sum((Decimal(str(detail["quantity"])) for detail in details), Decimal(0))
    cost = source.price * quantity
    values = {
        "日期": today.isoformat(),
        "厂家": source.supplier,
        "型号": source.model,
        "原价": source.price,
        "总价": cost,
        "总价（原价）": cost,
        "单位": source.unit,
        "合同产品名称": source.name,
        "采购订单号": source.contract,
        summary.HISTORICAL_INVENTORY_CONTRACT_HEADER: source.contract,
        "税率": source.rate,
        "毛利率": margin,
        "资料提示": source.warning,
    }
    erp._set_purchase_source_fields(values, details=details, product_names=names, allow_empty_name=True)
    if source.multiplier is not None:
        sale = (source.price / source.multiplier / (1 - margin)).quantize(
            Decimal("0.01"), rounding=ROUND_HALF_UP
        )
        values["售价"] = sale
        values["总价（售价）"] = (sale * quantity).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return erp._formal_row_values(
        values, planned=quantity, purchased=Decimal(0), carryover=quantity, columns=columns
    )


def generate(snapshot: Mapping[str, Any], *, gross_margin: Any, today: date) -> dict:
    margin = restock._parse_gross_margin(gross_margin)
    if snapshot.get("contracts"):
        raise _invalid("纯库存批次包含新合同")
    countries = {}
    names = {}
    planned = {}
    models = {}
    for sp in snapshot["sps"]:
        number = sp["sp_no"].strip().upper()
        if number in countries or sp.get("unmatched_lines"):
            raise _invalid(f"{number} 重复或存在未匹配的纯库存计划行")
        countries[number] = sp.get("country") or ""
        for item in sp["planned_lines"]:
            key = (number, item["stock_sku"].strip().upper())
            if key in planned:
                raise _invalid(f"{number} 库存 SKU {key[1]} 重复")
            planned[key] = snapshot_fields._snapshot_decimal(
                item.get("planned_shipment_quantity"), field="planned_shipment_quantity"
            )
            models[key] = item["model"].strip().casefold()
            names[key] = str(item.get("product_name") or "").strip()

    groups = defaultdict(list)
    allocated = defaultdict(Decimal)
    warnings = {}
    metadata = snapshot.get("stock_artifact_sources") or {}
    for line in snapshot["purchase_lines"]:
        quantity = Decimal(0)
        for detail in line["allocation_details"]:
            if detail.get("source_kind") != "carryover":
                raise _invalid("纯库存批次包含非留存分配")
            key = (detail["sp_no"].strip().upper(), detail["stock_sku"].strip().upper())
            qty = snapshot_fields._snapshot_decimal(
                detail.get("quantity"), field="allocation_details.quantity"
            )
            if qty <= 0 or key not in planned or models[key] != line["model"].strip().casefold():
                raise _invalid(f"库存分配与计划不符：{key}")
            source = _source(line, detail, metadata)
            groups[source].append(detail)
            allocated[key] += qty
            quantity += qty
            if source.warning:
                warnings[
                    f"{snapshot['batch_no']} / {key[0]} / {source.supplier} / {source.model} / "
                    f"{source.contract}：{source.warning}"
                ] = None
        if (
            snapshot_fields._snapshot_decimal(line.get("purchase_quantity"), field="purchase_quantity") != 0
            or quantity
            != snapshot_fields._snapshot_decimal(
                line.get("planned_shipment_quantity"), field="planned_shipment_quantity"
            )
            or quantity
            != snapshot_fields._snapshot_decimal(
                line.get("carryover_applied_quantity"), field="carryover_applied_quantity"
            )
        ):
            raise _invalid("纯库存型号行的计划量、抵扣量或采购量与分配不符")
    if not planned or planned != allocated:
        raise _invalid("纯库存 SP/SKU 的实际分配与计划数量不符")

    def columns(original):
        return (*erp._replace_quantity_header(list(original)), "资料提示")

    summary_columns = columns(summary.MANUFACTURER_COLUMNS)
    restock_columns = columns(restock.RESTOCK_COLUMNS)
    all_rows, manufacturers, sp_rows = [], defaultdict(list), defaultdict(list)
    for source, details in groups.items():
        row = _row(source, details, names, summary_columns, margin, today)
        all_rows.append(row)
        manufacturers[source.supplier].append(row)
        by_sp = defaultdict(list)
        for detail in details:
            by_sp[detail["sp_no"].strip().upper()].append(detail)
        for number, sp_details in by_sp.items():
            sp_rows[number].append(_row(source, sp_details, names, restock_columns, margin, today))

    result = {"delivery_nos": list(countries), "restock_xlsx_paths": [], "warnings": list(warnings)}
    result["purchase_summary_xlsx"] = str(
        summary.write_restock_workbook(
            all_rows,
            manufacturers,
            [],
            delivery_nos=list(countries),
            columns=summary_columns,
            inventory_only=True,
        )
    )
    try:
        for number, country in countries.items():
            path = restock.write_restock_rows(
                sp_rows[number],
                [],
                delivery_no=number,
                country=country,
                today=today,
                columns=restock_columns,
                inventory_only=True,
            )
            result["restock_xlsx_paths"].append(str(path))
    except Exception as exc:
        exc.formal_artifacts = result
        raise
    return result
