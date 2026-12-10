"""Prepare the configured account in a temporary Desktop browser."""
from __future__ import annotations

import os

from services.browser.scripts.temporary import temporary_browser
from shared.diagnostics import diagnostic, exception_text, safe_output, safe_url
from .profiles import selected_profile


def ensure_login(profile: dict, revision: int) -> dict:
    session_id = os.environ.get("LXE_AGENT_SESSION_ID", "").strip()
    if not session_id:
        raise ValueError("LXE_AGENT_SESSION_ID is required; run in the LXE_Agent execution session")
    with temporary_browser(session_id, script=True, provider=profile["provider_id"],
                           profile_id=profile["profile_id"], revision=revision) as (page, environment):
        result = page.call("ensure_logistics_login", timeout=40_000)
        if not isinstance(result, dict) or result.get("authenticated") is not True:
            raise ValueError(f"Unexpected Desktop login result: {diagnostic(result)}")
        return safe_output({**result, "success": True, "source_environment": environment,
                            "page_url": safe_url(page.current_url)})


def run(arguments):
    try:
        if not isinstance(arguments, dict) or set(arguments) != {"profile_id"}:
            raise ValueError("Only profile_id is accepted")
        profile, revision = selected_profile(arguments.get("profile_id"))
        if profile["provider_id"] not in {"wesa", "tiantai", "yuntuo"}:
            raise ValueError("This provider uses public tracking and does not require login")
        result = ensure_login(profile, revision)
        return {**result, "profile_id": profile["profile_id"], "provider": profile["provider_id"],
                "settings_revision": revision, "auth_refresh_required": False}
    except Exception as exc:
        return {"success": False, "auth_refresh_required": False,
                "error": {"code": "logistics_login_failed", "message": diagnostic(exception_text(exc))}}
