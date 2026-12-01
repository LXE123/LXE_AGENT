import pytest


@pytest.fixture(autouse=True)
def isolate_company_server(monkeypatch):
    # CLI tests must never record or upload command calls. Many tests set LXE_DATA_SERVER_URL
    # themselves, so the URL alone cannot keep calls away from the company server.
    # Subprocesses inherit the switch; tests that build their own environment must keep it.
    monkeypatch.setenv("LXESKILL_COMMAND_USAGE", "off")
    monkeypatch.setenv("LXE_DATA_SERVER_URL", "disabled-in-tests")
