"""Copy the uploaded template for the current Vietnam replenishment run."""

from __future__ import annotations

from pathlib import Path

from shared.filesystem import copy_file
from shared.workspace import resolve_workspace_input


def snapshot_template(template: str | None, destination: Path) -> tuple[Path, dict[str, str]] | None:
    if not isinstance(template, str) or not template.strip():
        return None
    source = resolve_workspace_input(template)
    copy_file(source, destination)
    return source, {"from": "upload", "file_name": source.name}
