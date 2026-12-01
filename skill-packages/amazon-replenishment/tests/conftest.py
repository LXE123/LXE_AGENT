from pathlib import Path
import sys

import pytest


PACKAGE = Path(__file__).resolve().parents[1]
REPOSITORY = PACKAGE.parents[1]
if not any(Path(directory, "amazon_replenishment").is_dir() for directory in sys.path):
    sys.path.insert(0, str(PACKAGE / "scripts"))
sys.path.insert(0, str(REPOSITORY / "python/lxeskill_cli/tests/mabang"))


@pytest.fixture(autouse=True)
def isolate_company_server(monkeypatch):
    monkeypatch.setenv("LXESKILL_COMMAND_USAGE", "off")
    monkeypatch.setenv("LXE_DATA_SERVER_URL", "disabled-in-tests")
