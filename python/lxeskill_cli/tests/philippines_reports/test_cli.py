import json

import pytest

from lxeskill import cli
from services.commands.philippines_reports import export_run


pytestmark = pytest.mark.usefixtures("ph_workspace")
COMMAND = ["philippines", "reports"]


def _records(capfd):
    return [json.loads(line) for line in capfd.readouterr().out.splitlines() if line.strip()]


@pytest.mark.parametrize("arguments", [
    ["export", "--warehouse", "all"], ["export", "--stdin-json"],
])
def test_cli_rejects_invalid_input(arguments, ph_files, ph_online, capfd):
    platform = ph_online(ph_files())
    assert cli.main([*COMMAND, *arguments]) == cli.EXIT_USAGE
    record, = _records(capfd)
    assert record["ok"] is False and record["files"] == []
    assert platform["calls"] == []


def test_export_adapter_rejects_invalid_direct_input():
    result = export_run.run({"warehouse": "VN1"})
    assert result["success"] is False and result["error"]["code"] == "invalid_arguments"
    assert result["artifacts"] == []
