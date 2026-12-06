from __future__ import annotations

from dataclasses import dataclass
from typing import Any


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
    violations: tuple[SkillContractViolation, ...]

    @property
    def ok(self) -> bool:
        return not self.violations

    def stats_payload(self) -> dict[str, int]:
        return {
            "catalog_commands": self.catalog_commands,
            "business_commands": self.business_commands,
        }


def validate_catalog_contract(catalog: dict[str, dict[str, Any]]) -> SkillContractReport:
    violations: list[SkillContractViolation] = []
    command_paths: set[tuple[str, ...]] = set()
    business_commands = 0
    for name, entry in catalog.items():
        errors: list[str] = []
        path = entry.get("command_path")
        if not isinstance(path, list) or not path or not all(isinstance(part, str) and part.strip() for part in path):
            errors.append(f"command_path must be a non-empty list of non-empty strings, got {path!r}")
        else:
            command_path = tuple(part.strip() for part in path)
            if command_path in command_paths:
                errors.append(f"duplicate lxeskill command path: {' '.join(command_path)}")
            command_paths.add(command_path)

        visibility = entry.get("visibility")
        if visibility in ("business", "browser"):
            business_commands += 1
        elif visibility not in ("maintenance", "internal"):
            errors.append(f"invalid visibility {visibility!r}")
        for field in ("owner_skills", "scopes"):
            if field in entry:
                errors.append(f"removed field {field!r}")
        violations.extend(
            SkillContractViolation("catalog_entry_invalid", "lxeskill/catalog.json", f"{name}: {error}")
            for error in errors
        )

    return SkillContractReport(len(catalog), business_commands, tuple(violations))
