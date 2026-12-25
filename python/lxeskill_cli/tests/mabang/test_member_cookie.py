import asyncio
import time
from unittest.mock import AsyncMock

import pytest

from services.mabang import auth, cookies, stock_sku_export
from services.mabang.amazon.fba import msku_detail, store_msku, store_resolver
from services.mabang.auth_constants import MABANG_MEMCACHE_COOKIE_NAME as MEMBER
from services.mabang.auth_constants import PRIVATE_AMZ_HOST as AMZ, PRIVATE_HOST as MAIN
from services.mabang.brazil_overseas.client import BrazilClient
from services.mabang.errors import MabangAuthUnavailableError

NOW = 1_800_000_000


def member(value, expires=-1):
    return {"name": MEMBER, "value": value, "expires": expires}


def context(items):
    return auth.MabangAuthContext("test", "file", items, "", "")


@pytest.mark.parametrize("reverse", [False, True])
@pytest.mark.parametrize("expiry", [NOW - 1, NOW + 600])
def test_member_source_is_consistent_across_all_consumers(monkeypatch, reverse, expiry):
    monkeypatch.setattr(time, "time", lambda: NOW)
    domains = {
        AMZ: [member("sibling", expiry)] + [
            {"name": name, "value": "ok", "expires": -1} for name in ("PHPSESSID", "signed", "route")
        ],
        ".mabangerp.com": [member("parent")],
        MAIN: [member("main", NOW + 301)],
    }
    ctx = context(dict(reversed(domains.items())) if reverse else domains)
    read = AsyncMock(return_value=ctx)
    for module in (msku_detail, store_msku, store_resolver, stock_sku_export):
        monkeypatch.setattr(module, "get_auth_context", read)
    assert asyncio.run(msku_detail.resolve_msku_detail_auth()).memcache_key == "main"
    assert asyncio.run(store_msku.resolve_store_msku_auth()).memcache_key == "main"
    assert asyncio.run(store_resolver.resolve_fba_store_auth()).c_m_key == "main"
    header, key = asyncio.run(stock_sku_export._resolve_private_auth())
    assert all(call.kwargs.get("require_member_cookie") for call in read.await_args_list)
    client = BrazilClient(ctx)
    assert key == client.memcache == "main"
    assert all(f"{MEMBER}=main" in h for h in (header, client.private_cookie))
    assert ("sibling" in client.cookie) == (expiry > NOW)
    assert "main" not in client.cookie


@pytest.mark.parametrize("invalid", [member("old", t) for t in (NOW - 1, NOW + 300, 0, None, "bad", "nan")] + [member(" ")])
def test_valid_parent_replaces_unusable_main_cookie_in_header_and_key(monkeypatch, invalid):
    monkeypatch.setattr(time, "time", lambda: NOW)
    client = BrazilClient(context({MAIN: [invalid], ".mabangerp.com": [member("parent")]}))
    assert client.memcache == "parent"
    assert client.private_cookie == f"{MEMBER}=parent; exportv2=2"


@pytest.mark.parametrize("bad", [[], [member("stale", NOW - 1)], [member("soon", NOW + 299)]])
def test_member_recovery_is_conditional_and_bounded(monkeypatch, bad):
    monkeypatch.setattr(time, "time", lambda: NOW)
    cached = context({MAIN: bad, AMZ: [member("other")]})
    read = AsyncMock(return_value=cached)
    ensure = AsyncMock()
    monkeypatch.setattr(auth, "_read_auth_context", read)
    monkeypatch.setattr(auth, "ensure_auth", ensure)
    assert asyncio.run(auth.get_auth_context("test")) is cached
    ensure.assert_not_awaited()
    with pytest.raises(MabangAuthUnavailableError, match=MEMBER):
        asyncio.run(auth.get_auth_context("test", require_member_cookie=True))
    ensure.assert_awaited_once_with(account="test", require_member_cookie=True)
    assert read.await_count == 3


def test_expired_cookies_do_not_enter_headers_or_required_names(monkeypatch):
    monkeypatch.setattr(time, "time", lambda: NOW)
    data = {AMZ: [{"name": "expired", "value": "old", "expires": NOW},
                  {"name": "live", "value": "yes", "expires": NOW + 10}]}
    assert cookies.build_cookie_header(data, AMZ) == "live=yes"
    assert cookies.list_cookie_names(data, AMZ) == ["live"]
