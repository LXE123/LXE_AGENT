from __future__ import annotations

import os
from pathlib import Path
from threading import RLock

from shared.filesystem import atomic_write_text, display_path, ensure_dir, path_exists, resolve_display_path
from shared.logging import get_logger
from shared.repository import state_root


logger = get_logger(__name__)
_LOCK = RLock()
_workspace_root = resolve_display_path(os.getenv("LXE_WORKSPACE_ROOT") or Path.cwd())
_internal_root = display_path(state_root()) / "lxeskill"
_artifact_root = resolve_display_path(_workspace_root / ".lxeagent" / "artifacts")
_input_root = display_path(state_root()) / "inputs"


def activate_project_workspace() -> Path:
    """Use the selected business workspace with app-managed state under ``var``."""
    global _workspace_root, _internal_root, _artifact_root, _input_root
    with _LOCK:
        configured_workspace = str(os.getenv("LXE_WORKSPACE_ROOT") or "").strip()
        _workspace_root = resolve_display_path(configured_workspace or Path.cwd())
        writable_root = display_path(state_root())
        _internal_root = writable_root / "lxeskill"
        _artifact_root = resolve_display_path(_workspace_root / ".lxeagent" / "artifacts")
        _input_root = writable_root / "inputs"
        ensure_dir(_internal_root)
        ensure_dir(_artifact_root)
        ensure_dir(_input_root)
    return _workspace_root


def activate_external_workspace(cwd: str | os.PathLike[str] | None = None) -> Path:
    """Use a private .lxeskill directory without changing the caller's Git config."""
    global _workspace_root, _internal_root, _artifact_root, _input_root
    caller_root = resolve_display_path(cwd or Path.cwd())
    internal_root = caller_root / ".lxeskill"
    ensure_dir(internal_root)
    gitignore = internal_root / ".gitignore"
    if not path_exists(gitignore):
        atomic_write_text(gitignore, "*\n")
    with _LOCK:
        _workspace_root = caller_root
        _internal_root = internal_root
        _artifact_root = resolve_display_path(caller_root / ".lxeagent" / "artifacts")
        _input_root = internal_root / "inputs"
    logger.debug("Activated external lxeskill workspace: %s", internal_root)
    return internal_root


def workspace_root() -> Path:
    return _workspace_root


def internal_root() -> Path:
    return _internal_root


def artifact_root() -> Path:
    return _artifact_root


def artifact_path(*parts: str | os.PathLike[str]) -> Path:
    return display_path(_artifact_root.joinpath(*parts))


def input_root() -> Path:
    """Root for long-lived user-supplied assets, kept apart from disposable output."""
    return _input_root


def resolve_workspace_input(raw_path: str | os.PathLike[str]) -> Path:
    path = Path(raw_path).expanduser()
    return resolve_display_path(_workspace_root / path)


__all__ = [
    "activate_external_workspace",
    "activate_project_workspace",
    "artifact_path",
    "artifact_root",
    "input_root",
    "internal_root",
    "resolve_workspace_input",
    "workspace_root",
]
