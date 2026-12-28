from __future__ import annotations

PRIVATE_HOST = "private.mabangerp.com"
PRIVATE_AMZ_HOST = "private-amz.mabangerp.com"
MABANG_MEMCACHE_COOKIE_NAME = "MABANG_ERP_PRO_MEMBERINFO_LOGIN_COOKIE"
COOKIE_EXPIRY_SKEW_SECONDS = 300

# The inventory iframe can omit route and keep member cookies on the main host.
PRIVATE_AMZ_REQUIRED_COOKIE_NAMES = ("PHPSESSID", "signed")


__all__ = [
    "COOKIE_EXPIRY_SKEW_SECONDS",
    "MABANG_MEMCACHE_COOKIE_NAME",
    "PRIVATE_AMZ_HOST",
    "PRIVATE_AMZ_REQUIRED_COOKIE_NAMES",
    "PRIVATE_HOST",
]
