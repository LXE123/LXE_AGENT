from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import Mapping


_REQUIRED_FILES = ("package.json", "pyproject.toml")


def _is_repository_root(candidate: Path) -> bool:
    return (candidate / "config").is_dir() and all((candidate / name).is_file() for name in _REQUIRED_FILES)


def find_repository_root(start: str | Path | None = None) -> Path:
    """Locate a source checkout. Published runtimes must use explicit resource paths."""
    origin = Path(start) if start is not None else Path(__file__)
    resolved = origin.expanduser().resolve()
    current = resolved if resolved.is_dir() else resolved.parent
    for candidate in (current, *current.parents):
        if _is_repository_root(candidate):
            return candidate
    raise RuntimeError(f"LXE repository root not found from: {resolved}")


@lru_cache(maxsize=1)
def repository_root() -> Path:
    """Return the source checkout root for development-only fallbacks."""
    return find_repository_root()


def state_root(*, environment: Mapping[str, str] | None = None) -> Path:
    """Return the canonical writable ``var`` root."""
    env = os.environ if environment is None else environment
    configured = str(env.get("LXE_DATA_ROOT") or "").strip()
    if configured:
        return Path(configured).expanduser().resolve()
    try:
        return (repository_root() / "var").resolve()
    except RuntimeError:
        return (Path.cwd() / "var").resolve()


__all__ = ["find_repository_root", "repository_root", "state_root"]
