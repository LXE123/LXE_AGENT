from __future__ import annotations

import hashlib
import os
import re
import unicodedata
import uuid
from contextlib import ExitStack
from datetime import datetime

from shared.datasets import dataset_dir
from shared.filesystem import ensure_dir, path_exists, replace_path, resolve_display_path
from shared.process_lock import InterProcessLockTimeout, interprocess_lock
from shared.repository import state_root
from .client import FIELDS, FILTERS, TmsClient, TmsError, diagnostic
from .workbooks import atomic_bytes, coverage, merge_inventory_export, read_workbook, write_merged


# Confirmed by the user's PH1/VN1 list and export requests (2026-10-16).
WAREHOUSE_IDS = {"PH1": 12107, "VN1": 12831}
ACCOUNT_WAIT_SECONDS = 120


def _lock_account(locks, account_id, on_event):
    path = state_root() / "db" / "lxeskill" / "mabang_tms" / f"{account_id}.lock"
    try:
        locks.enter_context(interprocess_lock(path, timeout_seconds=0))
        return
    except InterProcessLockTimeout:
        on_event({"stage": "waiting_for_account",
                  "message": f"马帮 TMS：正在等待同一账号的导出完成，最多等待 {ACCOUNT_WAIT_SECONDS} 秒"})
    try:
        locks.enter_context(interprocess_lock(path, timeout_seconds=ACCOUNT_WAIT_SECONDS))
    except InterProcessLockTimeout as exc:
        raise TmsError("tms_export_busy", f"马帮 TMS 同账号导出等待超时。{exc}") from exc


def warehouse_selection(arguments):
    if not isinstance(arguments, dict) or set(arguments) - {"warehouse"}:
        raise TmsError("invalid_arguments", "仅接受 --warehouse PH1、VN1 或 all")
    if "warehouse" not in arguments and os.getenv("LXE_AGENT_SESSION_ID", "").strip():
        raise TmsError("warehouse_required", "Agent 必须先确认仓库，再显式传入 --warehouse PH1、VN1 或 all")
    warehouse = arguments.get("warehouse", "all")
    if not isinstance(warehouse, str) or warehouse not in (*WAREHOUSE_IDS, "all"):
        raise TmsError("invalid_arguments", "--warehouse 只能为 PH1、VN1 或 all")
    return warehouse, WAREHOUSE_IDS.get(warehouse)


def check_warehouse(records, warehouse_id):
    if warehouse_id is None:
        return
    for record in records:
        # stock.warehouseId describes a product association, not this inventory row.
        actual = record.get("warehouseId")
        if isinstance(actual, bool) or not isinstance(actual, (str, int)) or str(actual) != str(warehouse_id):
            raise TmsError("warehouse_scope_mismatch",
                           f"列表记录 {record['id']!r} 顶层 warehouseId={actual!r}，预期 {warehouse_id}")


def page_data(body, requested_page):
    payload = next((p for p in (body, body.get("data"), body.get("pop"))
                    if isinstance(p, dict) and "datas" in p and "totalNum" in p), None)
    if payload is None:
        payload = next((p for p in (body, body.get("data")) if isinstance(p, dict) and "datas" in p), None)
        metadata = next((p for p in ((payload.get("pop") if payload else None), body.get("pop"))
                         if isinstance(p, dict) and "totalNum" in p), None)
        if payload is None or metadata is None:
            raise TmsError("invalid_page", f"列表响应缺少 datas/totalNum: {body}")
        total = metadata["totalNum"]
    else:
        total = payload["totalNum"]
    if isinstance(total, bool) or not str(total).isdigit():
        raise TmsError("invalid_total", f"无效 totalNum: {total!r}")
    # Observed VN1 pop.totalPage echoes the current page, not a reliable page count.
    # Ignore its value/shape; completion uses unique IDs vs totalNum and actual budgets.
    for p in (payload, body, body.get("pop"), payload.get("pop")):
        if not isinstance(p, dict):
            continue
        for key in ("page", "pageNo", "pageNum", "currentPage"):
            if key in p and str(p[key]) != str(requested_page):
                raise TmsError("page_mismatch", f"请求页 {requested_page}，实际 {key}={p[key]!r}")
    rows = payload["datas"]
    if not isinstance(rows, list) or len(rows) > 1000:
        raise TmsError("invalid_page", f"datas 不是最多 1000 条的数组: {rows}")
    ids = []
    for row in rows:
        value = row.get("id") if isinstance(row, dict) else None
        if isinstance(value, bool) or not isinstance(value, (str, int)) or not str(value).strip():
            raise TmsError("invalid_id", f"列表记录缺少有效 id: {row}")
        ids.append(str(value))
    return int(total), rows, ids


def run(arguments):
    return run_with_events(arguments, lambda event: None)


def _warehouse_filename(name, used_names):
    safe = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).strip(" .") or "仓库"
    if safe != name or len(safe) > 100:
        safe = f"{safe[:100]}-{hashlib.sha256(name.encode()).hexdigest()[:8]}"
    candidate, suffix = safe, 1

    def names(value):
        return {unicodedata.normalize("NFC", part).casefold() for part in (value, f"{value}-部分导出")}

    while names(candidate) & used_names:
        candidate = f"{safe}-{suffix}"
        suffix += 1
    used_names.update(names(candidate))
    return candidate


def run_with_events(arguments, on_event):
    account, password = os.getenv("LXE_MABANG_TMS_ACCOUNT", "").strip(), os.getenv("LXE_MABANG_TMS_PASSWORD", "")
    client, folder, headers = None, None, None
    rows, movement_records, published_rows, batches, artifacts = [], [], [], [], []
    partial_paths = []
    seen, exported = set(), set()
    total, failure, failure_page = None, None, None
    warehouse, warehouse_id = None, None
    locks = ExitStack()
    try:
        warehouse, warehouse_id = warehouse_selection(arguments)
        if not account or not password:
            raise TmsError("credentials_missing", "请在桌面马帮 TMS 设置中配置账号和密码")
        # Start the 15-minute budget before waiting. Login requires both locks.
        client = TmsClient(account, password)
        account_id = hashlib.sha256(account.encode()).hexdigest()
        _lock_account(locks, account_id, on_event)
        # Older CLIs only take the workspace-local lock.
        root = ensure_dir(dataset_dir("mabang_tms_exports", account_id))
        locks.enter_context(interprocess_lock(root / ".export.lock", timeout_seconds=0))
        # Shorten only new output paths. Older CLIs still lock the full account digest.
        output_root = ensure_dir(dataset_dir("mabang_tms_exports", account_id[:12]))
        folder = output_root / uuid.uuid4().hex[:12]
        ensure_dir(folder, parents=False, exist_ok=False)
        client.login()
        on_event({"stage": "authenticated", "message": "马帮 TMS：登录成功"})
        for page in range(1, 101):
            failure_page = page
            client.check_budget()
            current_total, records, ids = page_data(client.list_page(page, warehouse_id=warehouse_id), page)
            check_warehouse(records, warehouse_id)
            if current_total > 100_000:
                raise TmsError("record_limit", f"接口总数 {current_total} 超过 100000 条上限")
            if total is None:
                total = current_total
            elif total != current_total:
                raise TmsError("total_changed", f"接口总数从 {total} 变为 {current_total}")
            if len(set(ids)) != len(ids) or seen.intersection(ids):
                raise TmsError("duplicate_id", f"第 {page} 页出现重复接口记录 ID")
            if not ids and len(seen) != total:
                raise TmsError("early_empty_page", f"第 {page} 页提前为空，已读取 {len(seen)}/{total}")
            if len(seen) + len(ids) > total:
                raise TmsError("total_exceeded", f"累计记录数超过接口总数 {total}")
            seen.update(ids)
            if not ids:
                break
            content = client.download(client.export([r["id"] for r in records], warehouse_id=warehouse_id))
            batch_headers, batch_rows, extension = read_workbook(content)
            if headers is not None and batch_headers != headers:
                raise TmsError("header_mismatch", f"第 {page} 批表头变化: {batch_headers}; 之前为 {headers}")
            # Top-level IDs establish scope; pair/count coverage rejects foreign
            # warehouses and record-count shortfalls before publication.
            coverage(records, batch_headers, batch_rows)
            raw = folder / f"原始-第{page:03d}批.{extension}"
            atomic_bytes(raw, content)
            headers = batch_headers
            rows.extend(batch_rows)
            # Use the robot's list records: a platform export ID may expand to
            # multiple XLS rows and must not multiply its inventory quantity.
            movement_records.extend(records)
            exported.update(ids)
            batches.append({"page": page, "record_count": len(ids), "row_count": len(batch_rows), "raw_path": str(resolve_display_path(raw))})
            on_event({"stage": "downloaded", "message": f"马帮 TMS：第 {page} 批已校验，累计 {len(exported)}/{total} 条接口记录"})
            client.check_budget()
            if len(seen) == total:
                break
        else:
            raise TmsError("page_limit", f"达到 100 页上限，已读取 {len(seen)}/{total}")
    except Exception as exc:
        failure = {"code": getattr(exc, "code", "export_failed"), "message":
                   client.safe(f"{type(exc).__name__}: {exc}") if client else diagnostic(f"{type(exc).__name__}: {exc}", (account, password))}
    finally:
        # Publication remains protected by the account lock.
        try:
            if headers is not None:
                label = "部分导出" if failure else "合并"
                merged_rows = merge_inventory_export(headers, rows, movement_records)
                warehouse_index = headers.index("仓库")
                groups = {}
                for row in merged_rows:
                    groups.setdefault(row[warehouse_index], []).append(row)
                if warehouse != "all" and len(groups) > 1:
                    raise TmsError("warehouse_scope_mismatch", f"选定仓库对应多个仓库名称: {sorted(groups)}")
                partial = "-部分导出" if failure else ""
                timestamp = datetime.now().strftime("%Y%m%d-%H%M%S")
                used_names = set()
                for actual_warehouse, group_rows in groups.items():
                    warehouse_name = ({"PH1": "菲律宾PH1仓", "VN1": "越南VN1仓"}[warehouse]
                                      if warehouse != "all" else _warehouse_filename(actual_warehouse, used_names))
                    path = folder / f"马帮TMS-商品-{warehouse_name}{partial}-{timestamp}.xlsx"
                    write_merged(path, headers, group_rows)
                    published_rows.extend(group_rows)
                    artifacts.append({"path": str(resolve_display_path(path)), "warehouse": actual_warehouse,
                                      "row_count": len(group_rows), "sheet_names": ["商品"], "kind": label})
                    partial_paths.append(folder / f"马帮TMS-商品-{warehouse_name}-部分导出-{timestamp}.xlsx")
        except Exception as exc:
            message = client.safe(f"{type(exc).__name__}: {exc}") if client else diagnostic(f"{type(exc).__name__}: {exc}", (account, password))
            if failure:
                failure["publication_error"] = message
            else:
                failure = {"code": "publication_failed", "message": message}
            retained = []
            for artifact, partial_path in zip(artifacts, partial_paths):
                if artifact["kind"] == "合并":
                    try:
                        if path_exists(partial_path):
                            raise FileExistsError(f"部分导出目标已存在: {partial_path}")
                        replace_path(artifact["path"], partial_path)
                    except OSError as mark_error:
                        failure["partial_marking_error"] = client.safe(f"{type(mark_error).__name__}: {mark_error}") if client else diagnostic(f"{type(mark_error).__name__}: {mark_error}", (account, password))
                        continue
                    artifact.update(path=str(resolve_display_path(partial_path)), kind="部分导出")
                retained.append(artifact)
            artifacts = retained
            if partial_paths:
                delivered = {artifact["warehouse"] for artifact in artifacts}
                published_rows = [row for row in published_rows if row[warehouse_index] in delivered]
        finally:
            try:
                if client:
                    client.close()
            finally:
                locks.close()
    sku_index = headers.index("库存SKU") if headers else None
    warehouse_index = headers.index("仓库") if headers else None
    result = {"success": failure is None, "status": "partial_success" if failure and artifacts else "failed" if failure else "completed",
              "filters": {**FILTERS, **({"warehouseId": warehouse_id} if warehouse_id is not None else {})},
              "warehouse_scope": "selected_warehouse" if warehouse_id is not None else "current_account_all",
              "warehouse": warehouse, "warehouse_id": warehouse_id, "requested_fields": FIELDS,
              "headers": list(headers or []), "reported_total": total, "read_unique_ids": len(seen),
              "exported_unique_ids": len(exported), "remaining_records": total - len(exported) if total is not None else None,
              "completed_batches": len(batches), "batches": batches, "row_count": len(published_rows),
              "source_row_count": len(rows),
              "distinct_skus": len({r[sku_index] for r in published_rows}) if headers else 0,
              "warehouses": sorted({r[warehouse_index] for r in rows}) if headers else [],
              "artifacts": artifacts, "auth_refresh_required": False}
    if failure:
        result.update(error=failure, failed_page=failure_page)
    return result
