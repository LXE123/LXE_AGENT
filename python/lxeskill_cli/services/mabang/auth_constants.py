from __future__ import annotations

PRIVATE_HOST = "private.mabangerp.com"
PRIVATE_AMZ_HOST = "private-amz.mabangerp.com"
MABANG_MEMCACHE_COOKIE_NAME = "MABANG_ERP_PRO_MEMBERINFO_LOGIN_COOKIE"

# A working inventory iframe can have member cookies on the main host only.
PRIVATE_AMZ_REQUIRED_COOKIE_NAMES = ("PHPSESSID", "signed", "route")


__all__ = [
    "MABANG_MEMCACHE_COOKIE_NAME",
    "PRIVATE_AMZ_HOST",
    "PRIVATE_AMZ_REQUIRED_COOKIE_NAMES",
    "PRIVATE_HOST",
]
