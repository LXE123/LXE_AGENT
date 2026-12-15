import pytest

from shared.filesystem import filesystem_path


@pytest.fixture
def long_dir(tmp_path):
    """Create a display path beyond MAX_PATH with individually short components."""
    path = tmp_path
    while len(str(path)) <= 260:
        path /= "long-directory-with-spaces and 字符"
    filesystem_path(path).mkdir(parents=True, exist_ok=True)
    return path


@pytest.fixture(autouse=True)
def isolate_company_server(monkeypatch):
    # CLI tests must never record or upload command calls. Many tests set LXE_DATA_SERVER_URL
    # themselves, so the URL alone cannot keep calls away from the company server.
    # Subprocesses inherit the switch; tests that build their own environment must keep it.
    monkeypatch.setenv("LXESKILL_COMMAND_USAGE", "off")
    monkeypatch.setenv("LXE_DATA_SERVER_URL", "disabled-in-tests")
