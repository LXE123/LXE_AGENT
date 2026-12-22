"""Local controller API. Only return store fields needed by the CLI."""

from __future__ import annotations

from dataclasses import dataclass
import re
from urllib.parse import urlsplit

from requests import RequestException

from shared.infra.net import local_service_requests_session as http


class FeikuaError(RuntimeError):
    def __init__(self, code: str, message: str):
        self.code = code
        super().__init__(message)


def diagnostic(exc: object) -> str:
    text = str(exc)
    text = re.sub(r"(?i)(?:https?|wss?|chrome-extension)://\S+|/devtools/browser/\S+", "<url>", text)
    text = re.sub(r"(?i)\b(token|password|cookie|authorization|sessionid)\b['\"]?\s*[:=]\s*[^\n,;]+",
                  r"\1=<redacted>", text)
    return text if len(text) <= 500 else text[:500] + " [truncated]"


@dataclass(frozen=True)
class Shop:
    shop_id: str
    shop_name: str
    status: str

    def summary(self) -> dict:
        return {"shop_id": self.shop_id, "name": self.shop_name, "reported_status": self.status}


def resolve(shops: list[Shop], *, shop_id: str = "", name: str = "") -> Shop:
    matches = [s for s in shops if (s.shop_id == shop_id if shop_id else s.shop_name == name)]
    if not matches:
        raise FeikuaError("store_not_found", "当前飞跨账号下没有匹配的店铺，请用 store list 核对。")
    if len(matches) != 1:
        raise FeikuaError("store_ambiguous", f"匹配到 {len(matches)} 家店铺，请核对 --shop-id。")
    return matches[0]


class Client:
    def __init__(self, port: int):
        self.base = f"http://127.0.0.1:{port}/api/external/webdriver/stores"

    def request(self, action: str = "", shop_id: str = "") -> dict:
        try:
            if action:
                response = http.post(f"{self.base}/{action}", json={"shop_id": shop_id},
                                     allow_redirects=False, timeout=(3, 125 if action == "start" else 45))
            else:
                response = http.get(self.base, allow_redirects=False, timeout=(3, 12))
        except RequestException as exc:
            raise FeikuaError("feikua_connection_failed", f"stores/{action} {diagnostic(exc)}") from exc
        try:
            body = response.json()
        except ValueError as exc:
            raise FeikuaError("invalid_response", f"HTTP {response.status_code} {exc}") from exc
        if not isinstance(body, dict):
            raise FeikuaError("invalid_response", f"stores/{action} returned {type(body).__name__}")
        data = body.get("data")
        if response.status_code != 200 or body.get("code") != 0:
            reason = data.get("reason") if isinstance(data, dict) else None
            error = "store_conflict" if response.status_code == 409 else "feikua_api_error"
            detail = f"{body.get('msg') or body.get('message') or ''} {reason or body.get('error') or ''}"
            raise FeikuaError(error, f"stores/{action} HTTP {response.status_code} code={body.get('code')} "
                                      f"{diagnostic(detail).strip()}")
        if not isinstance(data, dict) or (action and str(data.get("shop_id")) != shop_id):
            raise FeikuaError("invalid_response", f"stores/{action} 缺少 data 或返回的 shop_id 不一致。")
        return data

    def stores(self) -> list[Shop]:
        rows = self.request().get("stores")
        if not isinstance(rows, list):
            raise FeikuaError("invalid_response", "stores 缺少 data.stores 数组。")
        result = []
        for row in rows:
            if not isinstance(row, dict) or not all(isinstance(row.get(k), str) and row[k].strip()
                                                    for k in ("shop_id", "shop_name", "status")):
                raise FeikuaError("invalid_response", "stores 的 shop_id、shop_name 或 status 缺失或无效。")
            result.append(Shop(row["shop_id"], row["shop_name"], row["status"]))
        return result


@dataclass(frozen=True)
class Endpoint:
    version: str
    instance: str


def endpoint(port: int) -> Endpoint:
    """Read only version metadata, never send page operations over the debug protocol."""
    try:
        response = http.get(f"http://127.0.0.1:{port}/json/version", allow_redirects=False, timeout=(2, 4))
        if response.status_code != 200:
            raise FeikuaError("invalid_endpoint", f"/json/version HTTP {response.status_code}")
        info = response.json()
        if not isinstance(info, dict):
            raise FeikuaError("invalid_endpoint", "/json/version 不是 JSON 对象。")
        ws = urlsplit(str(info.get("webSocketDebuggerUrl", "")))
        if (ws.scheme != "ws" or ws.hostname not in ("127.0.0.1", "localhost") or ws.port != port
                or not re.fullmatch(r"/devtools/browser/[^/]+", ws.path)):
            raise FeikuaError("invalid_endpoint", "调试端点与实际监听地址不匹配。")
        match = re.fullmatch(r"(?:Chrome|Chromium)/(\d+\.\d+\.\d+\.\d+)", str(info.get("Browser", "")))
        if not match:
            raise FeikuaError("invalid_endpoint", "无法从 /json/version 确认 Chromium 版本。")
        return Endpoint(match[1], ws.path)
    except (RequestException, ValueError) as exc:
        raise FeikuaError("endpoint_unavailable", diagnostic(exc)) from exc
