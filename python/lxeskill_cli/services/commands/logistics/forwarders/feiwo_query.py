"""Anonymous Feiwo tracking with up-front input and response identity checks."""
from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any

from shared.diagnostics import diagnostic, exception_text, safe_output
from shared.fba_identifiers import validate_fba

from .public_http import read_json
from .validation import clean_arguments, validate_warehouse

HOST = "feichi.nextsls.com"
ORIGIN = f"http://{HOST}"
PATH = "/tracking/app"
SHIPMENT_FIELDS = (
    "shipment_id", "client_reference", "ext_number", "outer_carrier_code",
    "outer_carrier_tracking_number", "status", "country", "postcode",
    "parcel_count", "self_reference",
)


def parse_result(payload: Any, arguments: dict[str, str], http_status: int = 200) -> dict[str, Any]:
    result = dict(success=False, request_succeeded=False, found=False, matched_count=0, matches=[], complete=False,
                  http_status=http_status)
    def fail(code, message):
        result["error"] = dict(code=code, message=diagnostic(message))
        return result
    if not 200 <= http_status < 300:
        return fail("http_error", {"http_status": http_status, "response": payload})
    if not isinstance(payload, dict):
        return fail("invalid_response", "Expected response object: " + diagnostic(payload))
    status = payload.get("status")
    result.update(business_status=status, info=diagnostic(payload.get("info", "")),
                  provider_request_time=payload.get("request_time"))
    if type(status) is not int or status != 1:
        return fail("provider_error", {"status": status, "info": payload.get("info")})
    data = payload.get("data")
    shipment = data.get("shipment") if isinstance(data, dict) else None
    if not isinstance(shipment, dict):
        return fail("invalid_shipment", "Expected data.shipment object; observed " + diagnostic(shipment))
    for key in SHIPMENT_FIELDS:
        value = shipment.get(key)
        if key != "parcel_count" and value is not None and not isinstance(value, str):
            return fail("invalid_shipment", f"Invalid shipment field {key}: " + diagnostic(value))
    count = shipment.get("parcel_count")
    if count is not None and (type(count) is not int or count < 0):
        return fail("invalid_shipment", "Invalid parcel_count: " + diagnostic(count))
    traces = shipment.get("traces")
    if isinstance(traces, list) and len(traces) > 200:
        return fail("truncated_response", "Shipment trace count exceeded 200 [truncated]")
    if not isinstance(traces, list) or any(
        not isinstance(trace, dict) or not isinstance(trace.get("time"), str)
        or not isinstance(trace.get("info"), str) for trace in traces
    ):
        return fail("invalid_traces", "Expected shipment.traces array of time/info strings; observed " + diagnostic(traces))
    traces = [{key: trace[key] for key in ("time", "info")} for trace in traces]
    evidence = [shipment.get(key) for key in SHIPMENT_FIELDS]
    if any(isinstance(value, str) and len(value) > 8000 for value in evidence + [value for trace in traces for value in trace.values()]):
        return fail("truncated_response", "Shipment or trace field exceeded 8000 characters [truncated]")
    fba = shipment.get("ext_number")
    if not isinstance(fba, str) or not re.fullmatch(r"FBA[A-Z0-9]{7,}", fba):
        return fail("invalid_shipment", "Missing/invalid full FBA in ext_number: " + diagnostic(fba))
    result["request_succeeded"] = True
    if fba != arguments["fba"]:
        return fail("identity_mismatch", f"Requested {arguments['fba']}; response ext_number={fba}")
    carrier = shipment.get("outer_carrier_code") or ""
    raw_tracking = shipment.get("outer_carrier_tracking_number") or ""
    tracking = raw_tracking.strip()
    if carrier and tracking.upper().startswith(carrier.upper() + " "):
        tracking = tracking[len(carrier):].strip()
    numbers = [tracking] if carrier and re.fullmatch(r"(?=[A-Za-z0-9]*[0-9])[A-Za-z0-9]{6,}", tracking) else []
    missing = [key for key, value in (
        ("shipment_number", shipment.get("shipment_id")), ("carrier", carrier),
        ("tracking_numbers", numbers), ("warehouse", None),
    ) if not value]
    warnings = ["warehouse_unavailable; postcode/city are not warehouse codes",
                "eta_unavailable; port/clearance dates are not final-delivery estimates",
                "trace_timezone_unspecified; preserve provider time text",
                "provider_traces; not an independent carrier verification"]
    if raw_tracking and not numbers:
        warnings.append("carrier_tracking_layout_unrecognized")
    if count is not None and count > 1:
        warnings.append("multiple_parcels; one tracking field does not prove complete parcel coverage")
    if arguments.get("expected_warehouse"):
        warnings.append("expected_warehouse_not_verified")
    match = {
        "fba_numbers": [fba], "shipment_number": shipment.get("shipment_id") or "",
        "carrier": carrier, "tracking_numbers": numbers,
        "shipment_status": shipment.get("status") or "", "parcel_count": count,
        "country": shipment.get("country") or "", "postcode": shipment.get("postcode") or "",
        "warehouse": None, "warehouse_matches": None, "eta": None,
        "traces": traces, "trace_timezone": None,
        "source_fields": {key: shipment[key] for key in SHIPMENT_FIELDS if key in shipment},
        "missing_fields": missing, "warnings": warnings,
    }
    result.update(success=True, found=True, matched_count=1, matches=[match],
                  status="matched", complete=True, trace_count=len(traces), warnings=warnings)
    return result


def run(arguments: dict[str, Any]) -> dict[str, Any]:
    result = dict(provider="feiwo", success=False, request_attempted=False, request_succeeded=False,
                  found=False, matches=[], complete=False, auth_refresh_required=False)
    try:
        args = clean_arguments(arguments, allowed={"fba", "expected_warehouse"}, required={"fba"})
        validate_fba(args["fba"])
        validate_warehouse(args.get("expected_warehouse", ""))
        query = {"inajax": "1", "tracking_number": args["fba"]}
        result.update(args, queried_at=datetime.now(timezone.utc).isoformat(), request_attempted=True,
                      source={"url": ORIGIN + PATH, "method": "GET", "query": query, "authentication": "anonymous"})
        meta, body = read_json("GET", ORIGIN + PATH, params=query)
        result.update(meta)
        if "error" not in meta:
            result.update(parse_result(body, args, meta["http_status"]))
    except Exception as exc:
        result["error"] = {"code": "query_failed", "message": diagnostic(exception_text(exc))}
    return safe_output(result)
