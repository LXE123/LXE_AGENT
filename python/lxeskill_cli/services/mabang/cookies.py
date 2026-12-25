from __future__ import annotations

import math
import time

from .auth_constants import COOKIE_EXPIRY_SKEW_SECONDS, MABANG_MEMCACHE_COOKIE_NAME, PRIVATE_HOST


def _normalize_domain(value: str) -> str:
    return str(value or "").strip().lstrip(".").lower()


def _domain_matches_host(host: str, domain: str) -> bool:
    if not host or not domain:
        return False
    if host == domain:
        return True
    return host.endswith(f".{domain}")


def _specificity_score(host: str, domain: str) -> tuple[int, int]:
    return (
        1 if host == domain else 0,
        len(domain),
    )


def _usable_cookie(cookie: dict, name: str, now: float) -> bool:
    # Browser sessions use -1 for session cookies. Older in-memory callers omit expires.
    try:
        expires = float(cookie.get("expires", -1))
    except (TypeError, ValueError, OverflowError):
        return False
    skew = COOKIE_EXPIRY_SKEW_SECONDS if name == MABANG_MEMCACHE_COOKIE_NAME else 0
    return expires == -1 or (math.isfinite(expires) and expires > now + skew)


def _selected_cookies(
    cookies_by_domain: dict[str, list] | None,
    request_host: str | None,
) -> dict[str, str]:
    host = _normalize_domain(request_host or "")
    now = time.time()
    selected: dict[str, str] = {}
    scores: dict[str, tuple[int, int]] = {}
    for domain_key, items in (cookies_by_domain or {}).items():
        for cookie in items or []:
            if not isinstance(cookie, dict):
                continue
            name = str(cookie.get("name") or "").strip()
            value = cookie.get("value")
            if not name or value is None or not str(value).strip() or not _usable_cookie(cookie, name, now):
                continue
            domain = _normalize_domain(cookie.get("domain") or domain_key)
            if host and not _domain_matches_host(host, domain):
                continue
            score = _specificity_score(host, domain) if host else (0, 0)
            if name in scores and score <= scores[name]:
                continue
            scores[name] = score
            # Preserve the order of the winning cookies in the browser snapshot.
            selected.pop(name, None)
            selected[name] = str(value)
    return selected


def _request_cookies(cookies_by_domain, request_host, extra_cookies) -> dict[str, str]:
    selected = _selected_cookies(cookies_by_domain, request_host)
    for name, value in (extra_cookies or {}).items():
        name = str(name or "").strip()
        if name:
            selected[name] = str(value or "")
    return selected


def build_cookie_header(
    cookies_by_domain: dict[str, list] | None,
    request_host: str | None = None,
    extra_cookies: dict[str, str] | None = None,
) -> str:
    selected = _request_cookies(cookies_by_domain, request_host, extra_cookies)
    return "; ".join(f"{name}={value}" for name, value in selected.items())


def list_cookie_names(
    cookies_by_domain: dict[str, list] | None,
    request_host: str | None = None,
    extra_cookies: dict[str, str] | None = None,
) -> list[str]:
    return list(_request_cookies(cookies_by_domain, request_host, extra_cookies))


def extract_named_cookies(
    cookies_by_domain: dict[str, list] | None,
    names: tuple[str, ...] | list[str],
    *,
    request_host: str | None = None,
) -> dict[str, str]:
    wanted = {str(name or "").strip() for name in names if str(name or "").strip()}
    selected = _selected_cookies(cookies_by_domain, request_host)
    return {name: value.strip() for name, value in selected.items() if name in wanted}


def member_cookie_value(
    cookies_by_domain: dict[str, list] | None,
    name: str = MABANG_MEMCACHE_COOKIE_NAME,
) -> str:
    """Both memcacheKey and cMKey come from the ERP main host."""
    return extract_named_cookies(cookies_by_domain, (name,), request_host=PRIVATE_HOST).get(name, "")
