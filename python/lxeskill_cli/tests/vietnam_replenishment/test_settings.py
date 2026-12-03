from pathlib import Path

import pytest

from services.vietnam_replenishment.settings import snapshot_template


def test_copies_current_template(tmp_path: Path) -> None:
    source = tmp_path / "本轮模板.xlsx"
    source.write_bytes(b"uploaded template")
    snapshot = tmp_path / "snapshot.xlsx"

    assert snapshot_template(str(source), snapshot) == (
        source.resolve(),
        {"from": "upload", "file_name": source.name},
    )
    assert snapshot.read_bytes() == source.read_bytes()


def test_missing_template_does_not_load_saved_data(tmp_path: Path) -> None:
    snapshot = tmp_path / "snapshot.xlsx"
    assert snapshot_template(None, snapshot) is None
    assert not snapshot.exists()
    with pytest.raises(FileNotFoundError):
        snapshot_template(str(tmp_path / "missing.xlsx"), snapshot)
