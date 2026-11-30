import pytest


@pytest.fixture(autouse=True)
def isolate_company_server(monkeypatch):
    # CLI tests (including subprocesses) must not send command calls to a live device's server.
    # Tests exercising HTTP configure their own transport and URL.
    monkeypatch.setenv("LXE_DATA_SERVER_URL", "disabled-in-tests")
