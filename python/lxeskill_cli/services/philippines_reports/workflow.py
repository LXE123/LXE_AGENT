"""Collect a country's warehouse sources and publish one complete workbook pair."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
import hashlib
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Callable
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from services.mabang_tms import workflow as tms_workflow
from services.yacang import workflow as yacang_workflow
from services.yacang.errors import safe_remote_detail
from shared.datasets import dataset_dir
from shared.filesystem import (
    atomic_write_json, display_path, display_path_errors, ensure_dir, filesystem_path,
    open_file, path_exists, read_text, remove_file, resolve_display_path,
)
from shared.workspace import resolve_workspace_input

from .errors import PhilippinesReportError
from .workbooks import build_reports


@dataclass(frozen=True)
class ReportScope:
    country: str
    dataset: str
    yacang: str
    tms: str


PHILIPPINES = ReportScope("菲律宾", "philippines_reports", "PH8805", "PH1")
VIETNAM = ReportScope("越南", "vietnam_reports", "VN8806", "VN1")
_SECRETS = ("LXE_YACANG_MOBILE", "LXE_YACANG_PASSWORD", "LXE_MABANG_TMS_ACCOUNT", "LXE_MABANG_TMS_PASSWORD")


def _today() -> date:
    return datetime.now(ZoneInfo("Asia/Shanghai")).date()


def _safe(value: object) -> str:
    return safe_remote_detail(value, secrets=tuple(os.getenv(name, "") for name in _SECRETS))


def _safe_error(value: object) -> object:
    if isinstance(value, dict):
        return {key: _safe_error(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_safe_error(item) for item in value]
    return _safe(value) if isinstance(value, str) else value


def _failure(scope: ReportScope, stage: str, exc: Exception, source_exports: list[dict]) -> dict:
    return {
        "success": False, "status": "failed", "stage": stage, "artifacts": [],
        "source_exports": source_exports,
        "error": {"code": getattr(exc, "code", f"{scope.dataset}_failed"),
                  "message": _safe(f"{type(exc).__name__}: {exc}")},
    }


def _source(scope: ReportScope, key: str, raw_path: str) -> tuple[Path, dict]:
    path = resolve_workspace_input(raw_path)
    with open_file(path) as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    source, report, warehouse = {
        "sales": ("yacang", "inventory-sales", scope.yacang),
        "inventory": ("yacang", "inventory", scope.yacang),
        "tms": ("mabang-tms", "inventory-sales", scope.tms),
    }[key]
    return path, {"source": source, "report": report, "warehouse": warehouse,
                  "path": str(path), "sha256": digest}


@display_path_errors()
def _merge_files(
    *, scope: ReportScope, sales_file: str, inventory_file: str, tms_file: str | None,
    report_date: date, tms_warehouse_name: str, expected_counts: dict[str, int],
) -> dict:
    root = ensure_dir(dataset_dir(scope.dataset))
    with TemporaryDirectory(prefix=".building-", dir=filesystem_path(root)) as temporary:
        temporary = display_path(temporary)
        outputs = temporary / "outputs"
        ensure_dir(outputs, parents=False, exist_ok=False)
        paths, sources = {}, []
        for key, raw in (("sales", sales_file), ("inventory", inventory_file), ("tms", tms_file)):
            if key == "tms" and raw is None:
                paths[key] = None
                continue
            paths[key], manifest = _source(scope, key, raw)
            sources.append(manifest)
        built = build_reports(
            sales_path=paths["sales"], inventory_path=paths["inventory"], tms_path=paths["tms"],
            output_dir=outputs, report_date=report_date, tms_warehouse_name=tms_warehouse_name,
            country_name=scope.country, yacang_warehouse=scope.yacang,
        )
        for field, count in expected_counts.items():
            actual = built["statistics"].get(field)
            if actual != count:
                raise PhilippinesReportError("source_count_mismatch", f"来源元数据 {field}={count}，文件实际为 {actual}")
        artifacts = built["artifacts"]
        destination = root / uuid4().hex[:12]
        published = []
        for item in artifacts:
            path = display_path(item["path"])
            published.append({**item, "path": str(resolve_display_path(destination / path.name))})
        result = {
            **built, "success": True, "status": "completed",
            "report_date": report_date.isoformat(), "timezone": "Asia/Shanghai",
            "warehouses": {"yacang": scope.yacang, "mabang-tms": scope.tms},
            "artifacts": published, "source_files": sources,
            "tms_empty": tms_file is None,
            "source_scope": "雅仓与 TMS 来源均已完成导出，按返回文件校验并合并。",
        }
        # Publish the pair together after all data, counts and output checks pass.
        filesystem_path(outputs).rename(filesystem_path(destination))
        return result


def _source_summary(source: str, result: dict) -> dict:
    fields = ("success", "status", "warehouse", "warehouse_id", "reported_total", "row_count",
              "source_row_count", "remaining_records", "failed_page", "artifacts", "tasks", "error")
    return {"source": source, **{field: _safe_error(result[field]) for field in fields if field in result}}


def _complete(result: dict, source: str) -> None:
    if result.get("success") is True and result.get("status") == "completed":
        return
    error = result.get("error")
    if isinstance(error, dict) and error.get("message"):
        raise PhilippinesReportError(str(error.get("code") or "source_export_failed"), _safe(error["message"]))
    raise PhilippinesReportError("source_export_incomplete", f"{source} 未完整导出: {_safe(result)}")


def _count(value: object, field: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise PhilippinesReportError("source_metadata_invalid", f"{field} 缺少有效非负整数: {value!r}")
    return value


def _yacang_files(result: dict, warehouse: str) -> tuple[dict[str, str], dict[str, int]]:
    artifacts = result.get("artifacts")
    if not isinstance(artifacts, list) or len(artifacts) != 2:
        raise PhilippinesReportError("source_metadata_invalid", f"雅仓应完整提供 {warehouse} 动销、当前库存两份文件")
    files, counts = {}, {}
    mapping = {"inventory-sales": ("sales_file", "yacang_sales_rows"),
               "inventory-current-snapshot": ("inventory_file", "yacang_inventory_rows")}
    for item in artifacts:
        if (not isinstance(item, dict) or item.get("report") not in mapping or item.get("warehouse") != warehouse
                or item.get("created_date") is not None or item.get("source") != "yacang"):
            raise PhilippinesReportError("source_metadata_invalid", f"雅仓来源必须为未加创建日期筛选的 {warehouse} 两份报表")
        key, count_key = mapping[item["report"]]
        path = item.get("path")
        if key in files or not isinstance(path, str) or not path.strip():
            raise PhilippinesReportError("source_metadata_invalid", "雅仓来源报表重复或缺少文件路径")
        files[key] = path
        counts[count_key] = _count(item.get("row_count"), f"雅仓 {item['report']} row_count")
    return files, counts


def _tms_file(result: dict, scope: ReportScope) -> tuple[str | None, str, int]:
    warehouse_id = tms_workflow.WAREHOUSE_IDS[scope.tms]
    if (result.get("warehouse") != scope.tms or result.get("warehouse_id") != warehouse_id
            or result.get("warehouse_scope") != "selected_warehouse"):
        raise PhilippinesReportError("source_metadata_invalid", f"TMS 来源必须为单仓 {scope.tms}（{warehouse_id}）")
    total = _count(result.get("reported_total"), "TMS reported_total")
    row_count = _count(result.get("row_count"), "TMS row_count")
    source_count = _count(result.get("source_row_count"), "TMS source_row_count")
    distinct = _count(result.get("distinct_skus"), "TMS distinct_skus")
    artifacts = result.get("artifacts")
    if total == 0 and row_count == source_count == distinct == 0 and artifacts == []:
        return None, "", 0
    if (total == 0 or row_count == 0 or row_count != distinct or source_count < row_count
            or not isinstance(artifacts, list) or len(artifacts) != 1):
        raise PhilippinesReportError("source_metadata_invalid", f"TMS {scope.tms} 必须提供完整的每 SKU 一行汇总文件")
    item = artifacts[0]
    if (not isinstance(item, dict) or not isinstance(item.get("path"), str) or not item["path"].strip()
            or not isinstance(item.get("warehouse"), str) or not item["warehouse"].strip()
            or _count(item.get("row_count"), "TMS artifact row_count") != row_count):
        raise PhilippinesReportError("source_metadata_invalid", "TMS 汇总文件缺少有效路径、仓库或行数")
    return item["path"], item["warehouse"], row_count


def _save_progress(root: Path, resume_id: str | None, report_date: date, artifacts: list[dict], submitted: bool) -> tuple[str, Path]:
    resume_id = resume_id or uuid4().hex
    path = root / ".continuations" / f"{UUID(resume_id).hex}.json"
    atomic_write_json(path, {"report_date": report_date.isoformat(), "artifacts": artifacts,
                             "submitted_in_run": submitted}, indent=None, trailing_newline=False)
    return resume_id, path


def export_reports(
    on_event: Callable[[dict], None] = lambda _event: None,
    *, resume_id: str | None = None, scope: ReportScope = PHILIPPINES,
) -> dict:
    """Export the two fixed warehouses once and merge the validated files."""
    stage, source_exports, continuation = "yacang_export", [], None
    try:
        root = display_path(dataset_dir(scope.dataset))
        reports = ["inventory-sales", "inventory-current-snapshot"]
        completed = []
        submitted = False
        if resume_id:
            continuation = root / ".continuations" / f"{UUID(resume_id).hex}.json"
            progress = json.loads(read_text(continuation))
            report_date = date.fromisoformat(progress["report_date"])
            completed = progress["artifacts"]
            reports = [report for report in reports if report not in {item["report"] for item in completed}]
            submitted = progress["submitted_in_run"]
        else:
            report_date = _today()
        on_event({"stage": stage, "message": f"{scope.country}报表：取得雅仓 {scope.yacang} 库存动销和当前库存"})
        yacang = yacang_workflow.run({"params": {
            "reports": reports, "warehouses": [scope.yacang],
        }}, require_fresh=not submitted) if reports else {"success": True, "status": "completed", "artifacts": []}
        yacang["artifacts"] = completed + yacang.get("artifacts", [])
        source_exports.append(_source_summary("yacang", yacang))
        if not yacang.get("success") and yacang["artifacts"]:
            submitted = submitted or any(task.get("submitted_in_run") for task in yacang.get("tasks", []))
            resume_id, continuation = _save_progress(root, resume_id, report_date, yacang["artifacts"], submitted)
        _complete(yacang, "雅仓")
        files, counts = _yacang_files(yacang, scope.yacang)
        resume_id, continuation = _save_progress(root, resume_id, report_date, yacang["artifacts"], False)
        stage = "tms_export"
        on_event({"stage": stage, "message": f"{scope.country}报表：取得马帮 TMS {scope.tms} SKU 汇总"})
        tms = tms_workflow.run_with_events({"warehouse": scope.tms}, on_event)
        source_exports.append(_source_summary("mabang-tms", tms))
        _complete(tms, "马帮 TMS")
        tms_file, warehouse_name, tms_count = _tms_file(tms, scope)
        stage = "merge"
        on_event({"stage": stage, "message": f"{scope.country}报表：按 SKU 合并并校验两份工作簿"})
        result = _merge_files(scope=scope, **files, tms_file=tms_file, report_date=report_date,
                              tms_warehouse_name=warehouse_name, expected_counts={**counts, "tms_rows": tms_count})
        remove_file(continuation, missing_ok=False)
        return {**result, "source_exports": source_exports}
    except Exception as exc:
        result = _failure(scope, stage, exc, source_exports)
        if stage != "merge" and continuation and path_exists(continuation):
            result["resume_id"] = resume_id
        return result
