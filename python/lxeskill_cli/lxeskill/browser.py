from __future__ import annotations

from types import SimpleNamespace
from typing import Any

from lxeskill.business import allowed_output_file


class BrowserCliError(RuntimeError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


async def execute_browser_command(
    entry: dict[str, Any],
    arguments: dict[str, Any],
    session_id: str,
    *, on_event=None,
) -> tuple[dict[str, Any], list[str]]:
    safe_session_id = str(session_id or "").strip()
    if not safe_session_id:
        raise BrowserCliError("session_required", "browser command requires LXE_AGENT_SESSION_ID")
    if entry["name"] in {"ziniao_script_run", "feikua_script_run"}:
        from services.browser.scripts.command import ScriptFailure, run_script

        try:
            provider = "feikua" if entry["name"] == "feikua_script_run" else "ziniao"
            data, paths = run_script(arguments, safe_session_id, provider=provider, on_event=on_event)
        except ScriptFailure as exc:
            raise BrowserCliError(exc.code, str(exc)) from exc
        except (ValueError, OSError, TypeError) as exc:
            raise BrowserCliError("invalid_arguments", str(exc)) from exc
        return data, [str(allowed_output_file(path)) for path in paths]

    from services.browser.tools import client as browser_client

    session = SimpleNamespace(session_id=safe_session_id)
    try:
        result = await browser_client.execute_browser_tool(
            str(entry.get("name") or ""),
            arguments,
            session,
        )
    except ValueError as exc:
        raise BrowserCliError("invalid_arguments", str(exc)) from exc
    if not result.success:
        raise BrowserCliError(
            str(result.error_code or "browser_tool_failed"),
            str(result.error_message or "browser command failed"),
        )
    content = [dict(item or {}) for item in list(result.content or [])]
    validated_files = [str(allowed_output_file(str(path))) for path in result.files or []]
    return {"content": content}, validated_files


__all__ = ["BrowserCliError", "execute_browser_command"]
