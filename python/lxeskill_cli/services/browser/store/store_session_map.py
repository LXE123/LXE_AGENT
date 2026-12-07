from __future__ import annotations

import sqlite3

from shared.db import store_sessions_client as shared_state_client
from shared.db.shared_state_dto import ZiniaoStoreSessionState
from shared.logging import get_logger


logger = get_logger(__name__)


class StoreSessionMap:
    def __init__(self, *, host_id: str | None = None):
        self._host_id = str(host_id or "").strip() or None
        self._cache_available = True

    def _use_cache(self, operation, fallback, *args, **kwargs):
        if not self._cache_available:
            return fallback
        try:
            return operation(*args, host_id=self._host_id, **kwargs)
        except (PermissionError, sqlite3.OperationalError) as error:
            if isinstance(error, sqlite3.OperationalError):
                code = getattr(error, "sqlite_errorcode", 0) & 0xff
                if code not in {sqlite3.SQLITE_CANTOPEN, sqlite3.SQLITE_READONLY}:
                    raise
            self._cache_available = False
            logger.warning("[Ziniao] store session cache unavailable during %s: %s", operation.__name__, error)
            return fallback

    def get(self, browser_oauth: str):
        return self._use_cache(
            shared_state_client.load_ziniao_store_session_state,
            None,
            str(browser_oauth or "").strip(),
        )

    def upsert(
        self,
        *,
        browser_oauth: str,
        browser_id: int,
        browser_name: str,
        debugging_port: int,
        download_path: str,
        browser_path: str,
        core_type=None,
        core_version: str = "",
    ):
        live_fields = dict(
            browser_oauth=str(browser_oauth or "").strip(),
            browser_id=int(browser_id or 0),
            browser_name=str(browser_name or "").strip(),
            debugging_port=int(debugging_port or 0),
            download_path=str(download_path or "").strip(),
            browser_path=str(browser_path or "").strip(),
            core_type=core_type,
            core_version=str(core_version or "").strip(),
        )
        cached = self._use_cache(shared_state_client.upsert_ziniao_store_session_state, None, **live_fields)
        if cached is not None:
            return cached
        # The caller has already validated the live connection details. The
        # SQLite cache is optional when a sandbox cannot open or write it.
        return ZiniaoStoreSessionState(
            **live_fields, host_id=shared_state_client.ziniao_store_host_id(self._host_id),
            created_at=None, updated_at=None,
        )

    def delete(self, browser_oauth: str) -> bool:
        return self._use_cache(shared_state_client.delete_ziniao_store_session_state, False, str(browser_oauth or "").strip())

    def list_all(self):
        return self._use_cache(shared_state_client.list_ziniao_store_session_states, [])

    def clear(self) -> int:
        return self._use_cache(shared_state_client.clear_ziniao_store_session_states, 0)


__all__ = ["StoreSessionMap"]
