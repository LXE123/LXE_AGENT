"""Long-lived user-supplied assets (templates and reference tables).

These files outlive a single command: a customs template changes every few
weeks, the export-tax master table every few days. Before this registry every
command required the user to re-upload them, so the same asset accumulated
under ``artifacts/feishu/inbound/<message-id>/`` once per run.

Each slot keeps exactly two generations — ``current`` and ``previous``. Only
``current`` is ever handed to a command; ``previous`` exists so a bad upload can
be undone by hand, and is deliberately invisible to the model so that version
selection never becomes something it has to reason about.

Both generations are directories holding a single file, which preserves the
original filename for reporting ("采购合同模板汇总-最新.xlsx，07-06 上传").
"""

from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
import os
from functools import lru_cache
from pathlib import Path
import re
import shutil
from tempfile import mkdtemp
from typing import NamedTuple

from shared.filesystem import (
    copy_file, display_path, display_path_errors, ensure_dir, filesystem_path,
    open_file, path_exists, read_text, replace_path, resolve_display_path,
)
from shared.workspace import input_root
from shared.logging import get_logger


logger = get_logger(__name__)

_SLOT_ID = re.compile(r"^[a-z][a-z0-9_]*$")
_SLOT_DIR = re.compile(r"^[a-z][a-z0-9_]*(?:/[a-z][a-z0-9_]*)*$")
_CURRENT = "current"
_PREVIOUS = "previous"


class InputAssetError(RuntimeError):
    pass


class InputAsset(NamedTuple):
    id: str
    display_name: str
    used_by: tuple[str, ...]
    dir: str
    holds: str
    management: str


class AssetVersion(NamedTuple):
    path: Path
    file_name: str
    updated_at: str


def _catalog_path() -> Path:
    return resolve_display_path(__file__).parent.parent / "lxeskill" / "catalog.json"


@lru_cache(maxsize=1)
def load_input_assets() -> dict[str, InputAsset]:
    document = json.loads(read_text(_catalog_path()))
    raw = document.get("input_assets")
    if not isinstance(raw, dict) or not raw:
        raise InputAssetError("catalog.json has no input_assets registry")
    assets: dict[str, InputAsset] = {}
    seen_dirs: dict[str, str] = {}
    for slot_id, value in raw.items():
        if not _SLOT_ID.fullmatch(str(slot_id)):
            raise InputAssetError(f"invalid input asset id: {slot_id}")
        item = dict(value or {})
        display_name = str(item.get("display_name") or "").strip()
        raw_used_by = item.get("used_by")
        if not isinstance(raw_used_by, list):
            raise InputAssetError(f"input asset usages must be a list: {slot_id}")
        used_by = tuple(
            str(usage).strip()
            for usage in raw_used_by
            if str(usage).strip()
        )
        directory = str(item.get("dir") or "").strip()
        holds = str(item.get("holds") or "").strip()
        management = item.get("management", "command")
        if not display_name:
            raise InputAssetError(f"input asset has no display name: {slot_id}")
        if not used_by:
            raise InputAssetError(f"input asset has no usage descriptions: {slot_id}")
        if not _SLOT_DIR.fullmatch(directory) or "/" not in directory:
            raise InputAssetError(f"invalid input asset dir for {slot_id}: {directory}")
        if not holds:
            raise InputAssetError(f"input asset has no holds description: {slot_id}")
        if management not in ("command", "desktop"):
            raise InputAssetError(f"invalid input asset management for {slot_id}: {management}")
        if directory in seen_dirs:
            raise InputAssetError(
                f"duplicate input asset dir {directory}: {seen_dirs[directory]} and {slot_id}"
            )
        seen_dirs[directory] = slot_id
        assets[slot_id] = InputAsset(
            id=slot_id,
            display_name=display_name,
            used_by=used_by,
            dir=directory,
            holds=holds,
            management=management,
        )
    return assets


def asset(slot_id: str) -> InputAsset:
    try:
        return load_input_assets()[slot_id]
    except KeyError as exc:
        raise InputAssetError(f"unknown input asset slot: {slot_id}") from exc


def slot_dir(slot_id: str) -> Path:
    return display_path(input_root()) / asset(slot_id).dir


@display_path_errors()
def _generation_file(slot_id: str, generation: str) -> Path | None:
    directory = filesystem_path(slot_dir(slot_id) / generation)
    if not directory.is_dir():
        return None
    files = sorted(item for item in directory.iterdir() if item.is_file())
    return display_path(files[0]) if files else None


@display_path_errors()
def _describe(path: Path) -> AssetVersion:
    stamp = datetime.fromtimestamp(filesystem_path(path).stat().st_mtime, tz=timezone.utc).astimezone()
    return AssetVersion(path=display_path(path), file_name=path.name, updated_at=stamp.strftime("%Y-%m-%d"))


def current_asset(slot_id: str) -> AssetVersion | None:
    """The version a command should use when the caller supplied no path."""
    asset(slot_id)
    path = _generation_file(slot_id, _CURRENT)
    return _describe(path) if path else None


def previous_asset(slot_id: str) -> AssetVersion | None:
    """The retained rollback copy. Never handed to a command or shown to the model."""
    asset(slot_id)
    path = _generation_file(slot_id, _PREVIOUS)
    return _describe(path) if path else None


def _digest(path: Path) -> str:
    with open_file(path) as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


@display_path_errors()
def promote_asset(slot_id: str, source: str | os.PathLike[str]) -> AssetVersion:
    """Make ``source`` the slot's current version, demoting the old one.

    Re-promoting identical content is a no-op, so retrying a command or sending
    the same file twice does not burn the single rollback slot.
    Copies are staged and verified before version changes; failed renames roll
    both generations back without publishing an incomplete file.
    """
    if asset(slot_id).management != "command":
        raise InputAssetError(f"desktop-managed input asset cannot be promoted by command: {slot_id}")

    incoming = display_path(Path(source).expanduser())
    if not filesystem_path(incoming).is_file():
        raise InputAssetError(f"input asset is not a file: {incoming}")

    root = slot_dir(slot_id)
    current_dir = root / _CURRENT
    previous_dir = root / _PREVIOUS
    existing = _generation_file(slot_id, _CURRENT)

    incoming_digest = _digest(incoming)
    if existing is not None and _digest(existing) == incoming_digest:
        return _describe(existing)

    ensure_dir(root)
    staging = display_path(mkdtemp(prefix=".promote-", dir=filesystem_path(root)))
    cleanup = True
    try:
        staged_current = staging / "incoming"
        ensure_dir(staged_current, parents=False, exist_ok=False)
        copied = staged_current / incoming.name
        copy_file(incoming, copied, preserve_metadata=True)
        if _digest(copied) != incoming_digest:
            raise InputAssetError(f"input asset changed while staging: {incoming}")
        promoted = _describe(copied)._replace(path=current_dir / incoming.name)

        # Stage the complete generation on the destination filesystem before
        # touching either live version. Directory renames retain original names.
        old_current = staging / _CURRENT
        old_previous = staging / _PREVIOUS
        current_moved = previous_moved = demoted = False
        try:
            if path_exists(current_dir):
                replace_path(current_dir, old_current)
                current_moved = True
            if existing is not None:
                if path_exists(previous_dir):
                    replace_path(previous_dir, old_previous)
                    previous_moved = True
                replace_path(old_current, previous_dir)
                demoted = True
            replace_path(staged_current, current_dir)
        except BaseException as error:
            try:
                if demoted:
                    replace_path(previous_dir, current_dir)
                elif current_moved:
                    replace_path(old_current, current_dir)
                if previous_moved:
                    replace_path(old_previous, previous_dir)
            except BaseException as rollback_error:
                # A second filesystem failure must not delete the last good copies.
                cleanup = False
                error.add_note(f"input asset rollback failed; retained copies in {staging}")
                raise error from rollback_error
            raise
        return promoted
    finally:
        if cleanup:
            try:
                with display_path_errors():
                    shutil.rmtree(filesystem_path(staging))
            except OSError as exc:
                # Cleanup must not mask an upload error or reject a committed upload.
                logger.warning("Input asset staging cleanup failed: path=%s; %s: %s", staging, type(exc).__name__, exc)


__all__ = [
    "AssetVersion",
    "InputAsset",
    "InputAssetError",
    "asset",
    "current_asset",
    "load_input_assets",
    "previous_asset",
    "promote_asset",
    "slot_dir",
]
