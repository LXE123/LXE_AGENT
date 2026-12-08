"""Account configuration metadata; installed Skills own query protocols."""
from dataclasses import dataclass


@dataclass(frozen=True)
class ProviderSpec:
    provider_id: str
    label: str
    transport: str
    # Query-time company verification from the live page, not a login setting.
    requires_account_name: bool


PROVIDERS = tuple(
    ProviderSpec(identifier, label, "account_browser" if identifier in ("wesa", "yuntuo", "tiantai") else "public_http",
                 identifier in ("wesa", "tiantai"))
    for identifier, label in (("wesa", "威飒"), ("feiwo", "飞沃"), ("yuntuo", "云驼"),
                              ("tiantai", "天泰供应链"), ("jiufang", "九方通逊"))
)
PROVIDER_BY_ID = {spec.provider_id: spec for spec in PROVIDERS}

# The remaining built-in Jiufang query retains its existing identifier policy.
SHIPMENT_QUERY_PROVIDERS = frozenset(("jiufang",))
