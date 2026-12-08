"""Standalone device context discovery. No business runtime or permission gate."""
from __future__ import annotations

from ipaddress import ip_address
import os
import re

from shared.infra.cloud_client import TIMEOUT_SECONDS, CloudClient, CloudConnectionError, diagnostic, normalize_server_url, redact

CONTEXT_PATH = "/api/v1/device-context"
NAME = re.compile(r"^[a-z][a-z0-9_]{0,63}$")
# A full catalog can include 256 long descriptions and JSON-escaped Unicode names.
MAX_DEVICE_CONTEXT_BYTES = 8 * 1024 * 1024
MAX_GRANTS = 64
MAX_SKILL_TYPES = 256
MAX_SKILL_TYPE_NAME_LENGTH = 128
PROFILE = re.compile(r"^[a-z][a-z0-9_]{0,31}$")


def server_url(arguments, command):
    if not arguments:
        value = os.getenv("LXE_DATA_SERVER_URL", "").strip()
    elif len(arguments) == 2 and arguments[0] == "--server":
        value = arguments[1].strip()
    else:
        raise ValueError(f"Usage: lxeskill {command} [--server <http(s)://host:port>]")
    return normalize_server_url(value)


def validate_device_context(value):
    """Validate the wire contract, without mapping profile names to grants."""
    def require(condition, message):
        if not condition:
            raise ValueError(message)
    def integer(value, minimum=0):
        return type(value) is int and minimum <= value <= 9007199254740991
    require(isinstance(value, dict) and value.get("response_schema") == "lxe.device-context.v1", "Unsupported device context schema")
    device, permission = value.get("device"), value.get("permission")
    require(isinstance(device, dict) and isinstance(permission, dict), "Missing device or permission object")
    account = device.get("kind") in ("feishu_user", "account_user")
    require(account or device.get("kind") in ("managed_device", "system_administrator"), "Invalid device kind")
    for key in ("id", "display_name"):
        require(isinstance(device.get(key), str) and bool(device[key].strip()), f"Invalid device {key}")
    if account:
        require(device.get("wireguard_ip") == "", "Invalid account wireguard_ip")
    else:
        require(isinstance(device.get("wireguard_ip"), str), "Invalid device wireguard_ip")
        ip_address(device["wireguard_ip"])
    if permission.get("assignment_version") is not None:
        require(integer(permission["assignment_version"], 0), "Invalid permission assignment version")
    catalog = permission.get("skill_type_catalog")
    if catalog is not None:
        require(isinstance(catalog, list) and len(catalog) <= MAX_SKILL_TYPES, "Invalid skill_type_catalog list")
        ids = set()
        for entry in catalog:
            require(isinstance(entry, dict), "Invalid skill_type_catalog entry")
            type_id = entry.get("id")
            require(isinstance(type_id, str) and NAME.fullmatch(type_id), "Invalid skill_type_catalog id")
            require(type_id not in ids, f"Duplicate skill_type_catalog id {type_id}")
            ids.add(type_id)
            for key in ("name_zh", "name_en"):
                name = entry.get(key)
                require(isinstance(name, str) and 0 < len(name.strip()) <= MAX_SKILL_TYPE_NAME_LENGTH,
                        f"Invalid skill_type_catalog {key}")
            require(isinstance(entry.get("description"), str), "Invalid skill_type_catalog description")
            require(integer(entry.get("sort_order"), -9007199254740991), "Invalid skill_type_catalog sort_order")
    grants = permission.get("grants")
    require(isinstance(grants, dict), "Missing permission grants")
    for key in ("skill_types", "desktop_features", "server_capabilities", "erp_actions"):
        names = grants.get(key)
        limit = MAX_SKILL_TYPES if key == "skill_types" else MAX_GRANTS
        require(isinstance(names, list) and len(names) <= limit, f"{key} must be an array with at most {limit} entries")
        require(all(isinstance(n, str) and (n == "*" or NAME.fullmatch(n)) for n in names), f"Invalid grant name in {key}")
        require(len(names) == len(set(names)) and ("*" not in names or len(names) == 1), f"Invalid grant list {key}")
    require("profile" in permission, "Missing permission profile")
    profile = permission["profile"]
    if profile is not None:
        require(isinstance(profile, dict) and isinstance(profile.get("id"), str) and PROFILE.fullmatch(profile["id"]), "Invalid profile id")
        if profile.get("revision") is not None:
            require(integer(profile["revision"], 0), "Invalid profile revision")
        labels = profile.get("labels")
        require(isinstance(labels, dict), "Invalid profile labels")
        for locale in ("zh-CN", "en-US"):
            label = labels.get(locale)
            require(isinstance(label, str) and 0 < len(label.strip()) <= 64, "Invalid profile label")
    return value


def query_device_context(server, *, timeout=TIMEOUT_SECONDS):
    # HTTP/transport errors remain distinguishable for each command's output contract.
    client = CloudClient(server, timeout=timeout, max_response_bytes=MAX_DEVICE_CONTEXT_BYTES)
    return client.request_json("GET", CONTEXT_PATH)


def run_cloud_context(arguments):
    result = {"type": "result", "command": "cloud-context", "ok": False, "data": {}, "files": []}
    if arguments in (["--help"], ["-h"]):
        result.update(ok=True, data={"usage": "lxeskill cloud-context [--server <http(s)://host:port>]",
            "description": "Query this device's current skill grants without business credentials.", "server_default": "LXE_DATA_SERVER_URL"})
        return result, 0
    try:
        server = server_url(arguments, "cloud-context")
    except ValueError as exc:
        result["error"] = {"code": "invalid_arguments", "message": diagnostic(str(exc))}
        return result, 2
    try:
        response = query_device_context(server, timeout=10)
    except CloudConnectionError as exc:
        result["error"] = {"code": "cloud_connection_failed", "message": str(exc)}
        if exc.http_status is not None:
            result["error"]["http_status"] = exc.http_status
        return result, 3
    if not 200 <= response.status_code < 300:
        detail = response.payload.get("detail") if isinstance(response.payload, dict) else None
        code = detail.get("code") if isinstance(detail, dict) else None
        result["error"] = {"code": diagnostic(code) if isinstance(code, str) else "cloud_http_error",
            "http_status": response.status_code, "message": diagnostic(response.payload, response.truncated)}
        return result, 4
    try:
        if response.truncated:
            raise ValueError("Device context response exceeded the read limit")
        validate_device_context(response.payload)
    except (ValueError, TypeError) as exc:
        result["error"] = {"code": "cloud_invalid_response", "http_status": response.status_code,
            "message": diagnostic(f"{exc}: " + diagnostic(response.payload, response.truncated))}
        return result, 4
    result.update(ok=True, data={"device_context": redact(response.payload)})
    return result, 0
