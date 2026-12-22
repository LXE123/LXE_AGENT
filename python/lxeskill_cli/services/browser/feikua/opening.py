"""Open a Feikua store from its built-in detection page, at most once."""

from __future__ import annotations

from collections.abc import Callable
import time
from urllib.parse import urlsplit

from selenium.common.exceptions import WebDriverException

from .client import FeikuaError, diagnostic
from .progress import Progress

# Observed built-in detection extensions on macOS and Windows. A web page with
# the same title, labels or styling must never receive the click.
_DETECTION_PAGES = (
    "chrome-extension://oealkonjnonpkabnjbjdhbjplolgemgj/index.html",
    "chrome-extension://pmpgabbifgjgoefihngfbgppglodojjf/index.html",
)
_CHECKS = {"环境安全", "线路优化", "网络安全"}

# Sample a single document. Windows hides the result text behind an icon;
# the status class and textContent exist on both versions. The disabled anchor
# still reports is_enabled() and passes Selenium's element_to_be_clickable.
_READ = r"""
const [shop, pages] = arguments;
if (!pages.includes(location.origin + location.pathname) || document.title !== '飞跨检测页')
    return null;
const visible = el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible';
const lines = (document.body?.innerText || '').split(/\r?\n/).map(t => t.trim());
const ips = lines.filter(t => t !== shop).join(' ').match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) || [];
const rows = [...document.querySelectorAll('.status-item,.detect-status-box')].filter(visible);
const checks = rows.map(row => {
    const label = row.querySelector('.status-text,.detect-box-title')?.textContent.trim().replace(/检测$/, '');
    const results = row.querySelectorAll('.status-result');
    const result = results.length === 1 ? results[0] : null;
    const text = result?.textContent.trim();
    const failed = result?.classList.contains('status-fail') || ['失败','未通过'].includes(text);
    const passed = result?.classList.contains('status-success') && ['成功','通过'].includes(text);
    return [label, failed ? 'failed' : passed ? 'passed' : 'pending'];
});
const links = [...document.querySelectorAll('a.store-btn')].filter(visible);
const link = links.length === 1 && links[0].innerText.trim() === '打开店铺' ? links[0] : null;
let enabled = false;
if (link) {
    const css = getComputedStyle(link);
    const r = link.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2);
    enabled = !/disabl|forbid/i.test(link.className) && !link.closest('[disabled],[aria-disabled="true"],[inert]')
        && css.cursor === 'pointer' && css.pointerEvents !== 'none' && css.opacity !== '0' && link.contains(hit);
}
const options = [...document.querySelectorAll('label.check_part input[type=checkbox]')];
return {checks, link, enabled, matches: lines.filter(s => s === shop).length === 1,
        warning: lines.some(s => s !== shop && /请谨慎操作|失败|未通过|网络异常/.test(s)),
        pending: lines.some(s => s !== shop && /检测中|选择中|请稍候/.test(s)),
        ip: ips.length === 2 ? (ips[0] === ips[1] ? 'matched' : 'mismatch') : 'unknown',
        auto: options.length === 2 ? options.some(x => x.checked) : null};
"""


def _tabs(browser):
    """Inspect metadata only. Leave an existing selection unchanged."""
    original = browser.current_window_handle
    handles = browser.window_handles
    pages = []
    try:
        for handle in handles:
            if browser.current_window_handle != handle:
                browser.switch_to.window(handle)
            url = urlsplit(browser.current_url)
            if url.scheme in ("http", "https") and url.hostname:
                pages.append((handle, url.hostname, url.path))
    finally:
        if browser.current_window_handle != original and original in browser.window_handles:
            browser.switch_to.window(original)
    if len(pages) > 1:
        raise FeikuaError("store_page_ambiguous", f"店铺已有 {len(pages)} 个普通网页，未选择目标。")
    return handles, pages[0] if pages else None


def _inspect(browser, name: str) -> tuple[dict, object | None]:
    url = urlsplit(browser.current_url)
    if url._replace(query="", fragment="").geturl() not in _DETECTION_PAGES:
        return {"state": "waiting", "reason": "未识别到飞跨检测页"}, None
    sample = browser.execute_script(_READ, name, _DETECTION_PAGES)
    if not sample:
        return {"state": "waiting", "reason": "检测页尚未就绪"}, None
    checks = dict(sample["checks"])
    if len(sample["checks"]) != 3 or set(checks) != _CHECKS:
        return {"state": "waiting", "reason": "未识别到唯一的三项检测结果"}, None
    if not sample["matches"]:
        if "pending" in checks.values():
            return {"state": "waiting", "reason": "等待飞跨加载店名和检测结果"}, None
        raise FeikuaError("store_changed", "检测页上未找到唯一匹配的完整店名，未点击。")
    link = sample["link"]
    state = {"checks": checks, "warning": sample["warning"], "ip": sample["ip"],
             "button_enabled": sample["enabled"], "auto_open": sample["auto"]}
    pending = "pending" in checks.values() or sample["pending"]
    if "failed" in checks.values() or sample["warning"] or (not pending and sample["ip"] == "mismatch"):
        return {**state, "state": "failed"}, None
    if (pending or sample["ip"] != "matched"
            or sample["auto"] is not False or not sample["enabled"] or not link):
        return {**state, "state": "waiting"}, None
    return {**state, "state": "passed"}, link


def open_store(browser, name: str, progress: Progress, verify: Callable) -> dict:
    """Require two consistent observations around a fresh store identity check."""
    try:
        return _open(browser, name, progress, verify)
    except WebDriverException as exc:
        raise FeikuaError("store_page_error", diagnostic(exc)) from exc


def _open(browser, name, progress, verify):
    progress("checking_page", "正在检查店铺网页和飞跨检测结果。")
    deadline = time.monotonic() + 45
    previous = None
    clicked = False
    destination = None
    while True:
        handles, page = _tabs(browser)
        if page:
            handle, host, path = page
            if destination == (handle, host):
                if any(part in path.lower().split("/") for part in ("verify", "captcha", "login", "signin")):
                    raise FeikuaError("verification_required", f"{host} 的地址显示需要登录或验证，请人工处理。")
                if clicked and browser.current_window_handle != handle:
                    browser.switch_to.window(handle)
                state = "opened" if clicked else "existing"
                progress("page_ready", f"已确认店铺窗口中的网页 {host}。", page_host=host)
                return {"state": state, "host": host, "clicked": clicked,
                        "detection": previous}
            destination = (handle, host)
        elif clicked:
            destination = None
        else:
            destination = None
            if len(handles) != 1:
                raise FeikuaError("store_page_ambiguous", f"发现 {len(handles)} 个标签，无法唯一确认检测页。")
            result, link = _inspect(browser, name)
            if result != previous:
                progress("checking_page", "已读取飞跨检测页，正在确认能否打开店铺。", detection=result)
                previous = result
            if result["state"] == "failed":
                failures = [key for key, value in result["checks"].items() if value == "failed"]
                if result["warning"] and not failures:
                    failures.append("页面有失败或风险提示")
                if result["ip"] == "mismatch":
                    failures.append("检测 IP 与绑定 IP 不一致")
                raise FeikuaError("store_check_failed", f"飞跨检测失败，未点击打开店铺。{'、'.join(failures)}")
            if link:
                time.sleep(0.5)
                verify()
                # Feikua may already have opened the destination during verification.
                again, control = _inspect(browser, name) if browser.window_handles == handles else (None, None)
                if (again == result and control == link and control.is_displayed() and control.is_enabled()
                        and browser.window_handles == handles and time.monotonic() < deadline):
                    progress("opening_page", "检测通过，正在点击打开店铺。", click_attempted=True)
                    control.click()
                    clicked = True
                    progress("waiting_page", "已点击打开店铺，正在确认网页。", clicked=True)
                    deadline = time.monotonic() + 25
        if time.monotonic() >= deadline:
            if clicked:
                raise FeikuaError("store_page_timeout", "已点击一次，25 秒内未确认稳定的 HTTP(S) 网页。")
            raise FeikuaError("store_check_timeout", f"45 秒内未确认可打开的店铺网页。最近检测结果 {previous}")
        time.sleep(0.5)
