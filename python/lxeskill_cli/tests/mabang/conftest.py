import pytest


@pytest.fixture(autouse=True)
def isolate_mabang_state(tmp_path, monkeypatch):
    # Simulated ERP accounts can be identical across concurrent tests. Keep
    # the real export lock shared only by processes belonging to this test.
    monkeypatch.setenv("LXE_DATA_ROOT", str(tmp_path / "state"))
