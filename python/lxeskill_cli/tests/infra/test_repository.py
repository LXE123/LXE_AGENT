from __future__ import annotations

from pathlib import Path

from shared.repository import find_repository_root, repository_root, state_root


def _write_repository_markers(root: Path) -> None:
    (root / "config").mkdir(parents=True)
    (root / "package.json").write_text("{}\n", encoding="utf-8")
    (root / "pyproject.toml").write_text("[project]\n", encoding="utf-8")


def test_finds_repository_from_source_markers(tmp_path: Path) -> None:
    root = tmp_path / "安装目录 中文"
    _write_repository_markers(root)

    assert find_repository_root(root) == root


def test_state_root_separates_writable_desktop_data_from_assets(tmp_path: Path) -> None:
    writable = tmp_path / "桌面数据"

    assert state_root(environment={"LXE_DATA_ROOT": str(writable)}) == writable.resolve()
    assert state_root(environment={}) == (repository_root() / "var").resolve()
