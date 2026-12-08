"""Bounded one-shot requests for fixed public freight tracking endpoints."""
from __future__ import annotations

import json
import time

import requests
from shared.diagnostics import diagnostic, exception_text


def read_json(method: str, url: str, **kwargs) -> tuple[dict, object]:
    with requests.Session() as client:
        client.trust_env = False
        deadline = time.monotonic() + 40
        with client.request(method, url, stream=True, allow_redirects=False, timeout=(10, 30), **kwargs) as response:
            meta = {"http_status": response.status_code, "content_type": diagnostic(response.headers.get("Content-Type", ""))}
            if retry_after := response.headers.get("Retry-After"):
                meta["retry_after"] = diagnostic(retry_after)
            try:
                content = bytearray()
                for chunk in response.iter_content(chunk_size=65536):
                    if len(content) + len(chunk) > 2 * 1024 * 1024:
                        raise ValueError("Response exceeded 2 MiB [truncated]")
                    if time.monotonic() > deadline:
                        raise TimeoutError("Public query response exceeded 40 seconds")
                    content.extend(chunk)
            except (ValueError, TimeoutError, requests.RequestException) as exc:
                return {**meta, "error": {"code": "response_read_failed", "message": diagnostic(exception_text(exc))}}, None
            try:
                return meta, json.loads(content)
            except (ValueError, UnicodeError) as exc:
                preview = diagnostic(content.decode("utf-8", errors="replace"))
                error = {"code": "invalid_json", "message": diagnostic(f"HTTP {response.status_code}: {exception_text(exc)}; {preview}")}
                return {**meta, "error": error}, None
