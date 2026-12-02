from __future__ import annotations

from dataclasses import dataclass
import re
from typing import Any

_COMMAND_VISIBILITIES = {"business", "browser"}
_SCOPE_NAME = re.compile(r"[a-z][a-z0-9_]{0,63}")


@dataclass(frozen=True)
class SkillContractViolation:
    code: str
    path: str
    message: str

    def to_payload(self) -> dict[str, str]:
        return {"code": self.code, "path": self.path, "message": self.message}


@dataclass(frozen=True)
class SkillContractReport:
    catalog_commands: int
    business_commands: int
    scopes: int
    violations: tuple[SkillContractViolation, ...]

    @property
    def ok(self) -> bool:
        return not self.violations

    def stats_payload(self) -> dict[str, int]:
        return {
            "catalog_commands": self.catalog_commands,
            "business_commands": self.business_commands,
            "scopes": self.scopes,
        }


def validate_catalog_contract(catalog: dict[str, dict[str, Any]]) -> SkillContractReport:
    violations: list[SkillContractViolation] = []
    declared_scopes: set[str] = set()
    business_commands = 0
    for entry in catalog.values():
        command = "lxeskill " + " ".join(str(part) for part in entry["command_path"])
        scopes = entry.get("scopes", [])
        requires_scope = entry.get("visibility") in _COMMAND_VISIBILITIES
        if requires_scope:
            business_commands += 1
        if not isinstance(scopes, list):
            violations.append(SkillContractViolation(
                "catalog_command_scope_invalid", "lxeskill/catalog.json",
                f"{command}: scopes must be a list, got {scopes!r}",
            ))
            continue
        if requires_scope and not scopes:
            violations.append(SkillContractViolation(
                "catalog_command_scope_missing", "lxeskill/catalog.json", f"{command}: no scopes declared",
            ))
        seen: set[str] = set()
        for scope in scopes:
            if not isinstance(scope, str) or not _SCOPE_NAME.fullmatch(scope):
                violations.append(SkillContractViolation(
                    "catalog_command_scope_invalid", "lxeskill/catalog.json", f"{command}: invalid scope {scope!r}",
                ))
            elif scope in seen:
                violations.append(SkillContractViolation(
                    "catalog_command_scope_invalid", "lxeskill/catalog.json", f"{command}: duplicate scope {scope!r}",
                ))
            else:
                seen.add(scope)
        declared_scopes.update(seen)

    return SkillContractReport(len(catalog), business_commands, len(declared_scopes), tuple(violations))
