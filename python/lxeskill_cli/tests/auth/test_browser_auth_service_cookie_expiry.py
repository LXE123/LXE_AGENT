from __future__ import annotations

import pytest

import browser_auth_service.service as service

NOW_TS = 1_781_000_000.0


def _cookie(name: str, expires: object, value: str = "value") -> dict[str, object]:
    return {
        "name": name,
        "value": value,
        "domain": service.PRIVATE_AMZ_HOST,
        "path": "/",
        "expires": expires,
    }


def _private_amz_payload(*cookies: dict[str, object]) -> dict[str, object]:
    return {"cookies": list(cookies)}


def _valid_private_amz_cookies() -> list[dict[str, object]]:
    return [
        _cookie("PHPSESSID", NOW_TS + 600),
        _cookie("signed", NOW_TS + 600),
        _cookie("route", -1),
    ]


def test_private_amz_required_cookies_are_valid_when_fresh(monkeypatch) -> None:
    monkeypatch.setattr(service.time, "time", lambda: NOW_TS)
    payload = _private_amz_payload(*_valid_private_amz_cookies())

    assert service._invalid_cookie_status_labels_for_host(
        payload,
        service.PRIVATE_AMZ_HOST,
        service.PRIVATE_AMZ_REQUIRED_COOKIE_NAMES,
    ) == []


@pytest.mark.parametrize("missing", ["PHPSESSID", "signed", "route"])
def test_private_amz_required_cookies_report_missing_cookie(monkeypatch, missing) -> None:
    monkeypatch.setattr(service.time, "time", lambda: NOW_TS)
    cookies = [
        item
        for item in _valid_private_amz_cookies()
        if item["name"] != missing
    ]
    payload = _private_amz_payload(*cookies)

    assert service._invalid_cookie_status_labels_for_host(
        payload,
        service.PRIVATE_AMZ_HOST,
        service.PRIVATE_AMZ_REQUIRED_COOKIE_NAMES,
    ) == [f"{missing}(missing)"]


def test_expired_optional_member_cookies_do_not_invalidate_private_amz_session(monkeypatch) -> None:
    monkeypatch.setattr(service.time, "time", lambda: NOW_TS)
    payload = _private_amz_payload(
        *_valid_private_amz_cookies(),
        _cookie("MABANG_ERP_PRO_MEMBERINFO_LOGIN_COOKIE", NOW_TS - 1),
        _cookie("MABANG_ERP_PRO_MEMBERINFO_LOGIN_PLUS", NOW_TS - 1),
    )
    assert service._invalid_cookie_status_labels_for_host(
        payload, service.PRIVATE_AMZ_HOST, service.PRIVATE_AMZ_REQUIRED_COOKIE_NAMES,
    ) == []


def test_private_amz_required_cookies_report_expired_cookie(monkeypatch) -> None:
    monkeypatch.setattr(service.time, "time", lambda: NOW_TS)
    cookies = _valid_private_amz_cookies()
    cookies[1] = _cookie("signed", NOW_TS - 1)
    payload = _private_amz_payload(*cookies)

    assert service._invalid_cookie_status_labels_for_host(
        payload,
        service.PRIVATE_AMZ_HOST,
        service.PRIVATE_AMZ_REQUIRED_COOKIE_NAMES,
    ) == ["signed(expired)"]


def test_private_amz_required_cookies_report_cookie_expiring_within_skew(monkeypatch) -> None:
    monkeypatch.setattr(service.time, "time", lambda: NOW_TS)
    cookies = _valid_private_amz_cookies()
    cookies[1] = _cookie("signed", NOW_TS + 299)
    payload = _private_amz_payload(*cookies)

    assert service._invalid_cookie_status_labels_for_host(
        payload,
        service.PRIVATE_AMZ_HOST,
        service.PRIVATE_AMZ_REQUIRED_COOKIE_NAMES,
    ) == ["signed(expires_soon)"]


def test_private_amz_required_cookies_accept_session_cookie_with_value(monkeypatch) -> None:
    monkeypatch.setattr(service.time, "time", lambda: NOW_TS)
    payload = _private_amz_payload(*_valid_private_amz_cookies())

    assert service._invalid_cookie_status_labels_for_host(
        payload,
        service.PRIVATE_AMZ_HOST,
        service.PRIVATE_AMZ_REQUIRED_COOKIE_NAMES,
    ) == []


def test_private_amz_required_cookies_reject_empty_session_cookie_value(monkeypatch) -> None:
    monkeypatch.setattr(service.time, "time", lambda: NOW_TS)
    cookies = _valid_private_amz_cookies()
    cookies[2] = _cookie("route", -1, value="")
    payload = _private_amz_payload(*cookies)

    assert service._invalid_cookie_status_labels_for_host(
        payload,
        service.PRIVATE_AMZ_HOST,
        service.PRIVATE_AMZ_REQUIRED_COOKIE_NAMES,
    ) == ["route(value_missing)"]
