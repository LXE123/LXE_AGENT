"""Lifecycle-independent checks for the Feikua detection → page handoff."""

from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from selenium.common.exceptions import WebDriverException

from services.browser.feikua import opening
from services.browser.feikua.client import FeikuaError
from services.browser.feikua.progress import Progress

SELLER = "https://seller.example.com/home?token=secret"


class Browser:
    def __init__(self):
        self.current_window_handle = "initial"
        self.pages = {"initial": opening._DETECTION_PAGES[0] + "?id=1#start"}
        self.switch_to = SimpleNamespace(window=lambda h: setattr(self, "current_window_handle", h))
        self.link = Mock()
        self.link.click.side_effect = lambda: self.pages.update(new=SELLER)
        self.sample = dict(matches=True, checks=[[k, "passed"] for k in opening._CHECKS],
                           warning=False, pending=False, ip="matched", auto=False,
                           link=self.link, enabled=True)
        self.execute_script = Mock(return_value=self.sample)
        self.events = []
        self.verify = Mock()

    @property
    def current_url(self):
        return self.pages[self.current_window_handle]

    @property
    def window_handles(self):
        return list(self.pages)

    def run(self):
        return opening.open_store(self, "测试店", Progress(self.events.append), self.verify)


@pytest.fixture
def browser(monkeypatch):
    clock = SimpleNamespace(now=0)
    clock.monotonic = lambda: clock.now
    clock.sleep = lambda seconds: setattr(clock, "now", clock.now + seconds)
    monkeypatch.setattr(opening, "time", clock)
    return Browser()


@pytest.mark.parametrize("url", opening._DETECTION_PAGES)
def test_wait_then_click_once_and_reuse(browser, url):
    browser.pages["initial"] = url
    browser.execute_script.side_effect = [None, dict(browser.sample, pending=True),
                                          browser.sample, browser.sample]
    page = browser.run()
    assert page["state"] == "opened" and page["host"] == "seller.example.com"
    assert page["detection"]["state"] == "passed" and page["clicked"]
    assert browser.current_window_handle == "new"
    assert browser.run()["state"] == "existing"
    browser.verify.assert_called_once()
    browser.link.click.assert_called_once()
    assert "secret" not in str(browser.events)


@pytest.mark.parametrize("change", [
    {"warning": True}, {"ip": "mismatch"},
    {"checks": [["环境安全", "passed"], ["网络安全", "failed"], ["线路优化", "failed"]]},
])
def test_failure_overrides_clickable_link(browser, change):
    browser.sample.update(change)
    with pytest.raises(FeikuaError) as error:
        browser.run()
    assert error.value.code == "store_check_failed"
    assert browser.events[-1]["detection"]["state"] == "failed"
    browser.link.click.assert_not_called()


@pytest.mark.parametrize("change", [
    {"enabled": False}, {"checks": []}, {"ip": "unknown"}, {"pending": True},
    {"auto": True}, {"auto": None}, {"link": None},
])
def test_uncertain_or_disabled_never_clicked(browser, change):
    browser.sample.update(change)
    with pytest.raises(FeikuaError) as error:
        browser.run()
    assert error.value.code == "store_check_timeout"
    browser.link.click.assert_not_called()


def test_only_recognized_detection_extensions(browser):
    browser.pages["initial"] = "chrome-extension://other/index.html"
    with pytest.raises(FeikuaError, match="未识别"):
        browser.run()
    browser.execute_script.assert_not_called()


def test_shop_mismatch_or_identity_change(browser):
    browser.sample["matches"] = False
    with pytest.raises(FeikuaError, match="店名"):
        browser.run()
    browser.sample["matches"] = True
    browser.verify.side_effect = FeikuaError("store_changed", "进程变化")
    with pytest.raises(FeikuaError, match="进程变化"):
        browser.run()
    browser.link.click.assert_not_called()


def test_failure_between_checks_prevents_click(browser):
    browser.verify.side_effect = lambda: browser.sample.update(warning=True)
    with pytest.raises(FeikuaError, match="风险"):
        browser.run()
    browser.link.click.assert_not_called()


def test_automatic_open_during_verification(browser):
    browser.verify.side_effect = lambda: browser.pages.update(new=SELLER)
    assert browser.run()["state"] == "existing"
    browser.link.click.assert_not_called()


def test_ambiguous_pages_preserve_original_tab(browser):
    browser.pages.update(first=SELLER, second=SELLER)
    with pytest.raises(FeikuaError) as error:
        browser.run()
    assert error.value.code == "store_page_ambiguous"
    assert browser.current_window_handle == "initial"
    browser.link.click.assert_not_called()


def test_same_tab_and_verification(browser):
    browser.link.click.side_effect = lambda: browser.pages.update(initial=SELLER)
    assert browser.run()["state"] == "opened"
    browser.pages["initial"] = "https://seller.example.com/verify/captcha?token=private"
    with pytest.raises(FeikuaError) as error:
        browser.run()
    assert error.value.code == "verification_required" and "private" not in str(error.value)
    browser.link.click.assert_called_once()


def test_timeout_after_click_never_retries(browser):
    browser.link.click.side_effect = None
    with pytest.raises(FeikuaError) as error:
        browser.run()
    assert error.value.code == "store_page_timeout"
    browser.link.click.assert_called_once()
    assert browser.events[-1]["clicked"]


def test_click_error_retains_diagnostic_and_does_not_retry(browser):
    browser.link.click.side_effect = WebDriverException("click intercepted chrome-extension://id/?private token=secret")
    with pytest.raises(FeikuaError, match="click intercepted") as error:
        browser.run()
    assert "secret" not in str(error.value) and "private" not in str(error.value)
    assert browser.events[-1]["click_attempted"]
    browser.link.click.assert_called_once()
