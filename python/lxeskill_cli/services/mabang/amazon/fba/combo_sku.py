from __future__ import annotations

import asyncio
import json
import hashlib
import re
import sys
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Any

from services.mabang.official_api import RequestMetrics, diagnostic, invalid, post_json

OFFICIAL_LOOKUP_TIMEOUT_SECONDS = 25 * 60
COMBO_WORKERS = 4
COMBO_BATCH_SIZE = 20


def clean_text(value: Any) -> str:
    text = str(value or "").strip()
    return "" if text.lower() == "nan" else text


def normalize_sku_key(value: Any) -> str:
    return re.sub(r"\s+", "", clean_text(value))


@dataclass(frozen=True)
class ComboComponent:
    stock_sku: str
    quantity: Decimal


@dataclass(frozen=True)
class ComboSku:
    combo_sku: str
    components: tuple[ComboComponent, ...]


def _integer(value: Any, context: str, payload: Any, *, minimum: int = 0) -> int:
    if isinstance(value, bool) or not re.fullmatch(r"\d+", str(value)) or int(value) < minimum:
        invalid(context, f"无效整数: {value!r}", payload)
    return int(value)


def _progress(message: str) -> None:
    print(diagnostic(message), file=sys.stderr, flush=True)


def _parse_combo(row: dict[str, Any], context: str) -> ComboSku:
    details = row.get("comboProductDetail")
    if not isinstance(details, list) or not details:
        invalid(context, "组合组件为空或格式无效", row)
    components: list[ComboComponent] = []
    seen: set[str] = set()
    for item in details:
        if not isinstance(item, dict):
            invalid(context, "组合组件不是对象", row)
        sku = clean_text(item.get("stockSku"))
        key = normalize_sku_key(sku)
        try:
            quantity = Decimal(str(item.get("quantity")))
        except InvalidOperation:
            invalid(context, "无效捆绑数量", item)
        if not key or key in seen or not quantity.is_finite() or quantity <= 0:
            invalid(context, "子SKU缺失/重复或捆绑数量无效", item)
        seen.add(key)
        components.append(ComboComponent(sku, quantity))
    return ComboSku(clean_text(row["comboSku"]), tuple(components))


async def _fetch_combo_batch(skus: list[str], *, allow_missing: bool) -> dict[str, ComboSku]:
    expected = {normalize_sku_key(sku) for sku in skus}
    found: dict[str, ComboSku] = {}
    count = 0
    total: int | None = None
    page = 1
    seen: set[str] = set()
    while True:
        context = f"组合SKU批量={skus!r} page={page}"
        payload = await post_json("combo-skus/search", {
            "comboSkuList": skus, "page": page, "rowsPerPage": 20, "showCost": 0,
        }, context=context)
        data = payload.get("data")
        if not isinstance(data, dict) or not isinstance(data.get("data"), list):
            invalid(context, "缺少 data.data", payload)
        current_total = _integer(data.get("total"), context, payload)
        if total is None:
            total = current_total
        if (_integer(data.get("page"), context, payload, minimum=1) != page
                or _integer(data.get("rowsPerPage"), context, payload, minimum=1) != 20
                or current_total != total):
            invalid(context, "分页矛盾或查询期间发生变化", payload)
        records = data["data"]
        if len(records) != min(20, total-count):
            invalid(context, "分页记录数与 total 不一致", payload)
        fingerprint = hashlib.sha256(json.dumps(records, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        if fingerprint in seen:
            invalid(context, "重复分页", payload)
        seen.add(fingerprint)
        for row in records:
            if not isinstance(row, dict) or not clean_text(row.get("comboSku")):
                invalid(context, "组合记录缺少 comboSku", row)
            key = normalize_sku_key(row["comboSku"])
            if key not in expected:
                continue
            combo = _parse_combo(row, context)
            if key in found and found[key] != combo:
                invalid(context, "同名组合定义冲突", row)
            found[key] = combo
        count += len(records)
        if count == total:
            if not allow_missing and len(found) != len(expected):
                missing = [sku for sku in skus if normalize_sku_key(sku) not in found]
                invalid(context, f"Listing 已标记为组合 SKU，但未找到精确匹配的组合明细: {missing}", payload)
            return found
        page += 1


async def fetch_combo_sku_map(
    combo_skus: list[str], *, allow_missing: bool = False, metrics: RequestMetrics | None = None,
) -> dict[str, ComboSku]:
    unique = {normalize_sku_key(sku): clean_text(sku) for sku in combo_skus if normalize_sku_key(sku)}
    skus = list(unique.values())
    offsets = range(0, len(skus), COMBO_BATCH_SIZE)
    pending = iter(offsets)
    results: dict[str, ComboSku] = {}
    checked = 0

    async def worker() -> None:
        nonlocal checked
        for offset in pending:
            batch = skus[offset:offset + COMBO_BATCH_SIZE]
            if metrics is not None:
                metrics.batch_count += 1
            results.update(await _fetch_combo_batch(batch, allow_missing=allow_missing))
            checked += len(batch)
            _progress(f"组合 SKU 核验 {checked}/{len(skus)}")

    tasks = [asyncio.create_task(worker()) for _ in range(min(COMBO_WORKERS, len(offsets)))]
    try:
        await asyncio.gather(*tasks)
    finally:
        for task in tasks:
            if not task.done():
                task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
    return {key: results[key] for key in unique if key in results}
