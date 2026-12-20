"""Explicit shipment-to-file bindings used by FBA purchase commands."""

from pathlib import Path
from typing import Any, Mapping

from shared.workspace import resolve_workspace_input


def parse_delivery_inputs(arguments: Mapping[str, Any], *, single: bool = False) -> list[tuple[str, str]]:
    raw = arguments.get("delivery_csv")
    if "delivery_no" in arguments:
        raise ValueError("请使用 --delivery-csv SP号=<CSV路径> 指定发货单")
    if single:
        if not isinstance(raw, str):
            raise ValueError("单 SP 备货单只接受一项 --delivery-csv SP号=<CSV路径>")
        raw = [raw]
    if not isinstance(raw, list) or not raw:
        raise ValueError("至少需要一项 --delivery-csv SP号=<CSV路径>")
    entries: dict[str, str] = {}
    sources: dict[Path, str] = {}
    for item in raw:
        sp, sep, path = item.partition("=") if isinstance(item, str) else ("", "", "")
        sp, path = sp.strip().upper(), path.strip()
        if not sep or not sp.startswith("SP") or any(ch.isspace() for ch in sp) or not path:
            raise ValueError(f"发货单参数格式应为 SP号=<CSV路径>，收到 {item!r}")
        if sp in entries:
            raise ValueError(f"重复的发货单号 {sp}")
        try:
            resolved = resolve_workspace_input(path)
        except (OSError, RuntimeError, ValueError):
            # Per-SP execution reports a resolution failure against the original input.
            entries[sp] = path
            continue
        if resolved in sources:
            raise ValueError(f"{sources[resolved]} 和 {sp} 重复指定同一份发货单 CSV: {resolved}")
        sources[resolved] = sp
        entries[sp] = str(resolved)
    return list(entries.items())


def delivery_path(raw_path: str | Path) -> Path:
    path = resolve_workspace_input(raw_path)
    if path.suffix.lower() != ".csv":
        raise ValueError(f"指定的发货单需要是 CSV 文件: {path}")
    if not path.is_file():
        raise FileNotFoundError(f"找不到发货单 CSV: {path}")
    return path
