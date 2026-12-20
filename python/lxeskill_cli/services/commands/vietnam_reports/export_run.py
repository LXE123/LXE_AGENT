"""Collect VN8806 and VN1 sources and generate the two Vietnam reports."""

from services.commands.philippines_reports.export_run import run_for_warehouse
from services.philippines_reports.workflow import VIETNAM


def run(arguments):
    return run_with_events(arguments, lambda _event: None)


def run_with_events(arguments, on_event):
    return run_for_warehouse(VIETNAM, arguments, on_event)
