from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import re
from typing import Any

import yaml

from shared.logging import get_logger


logger = get_logger(__name__)

_COMMAND_VISIBILITIES = {"business", "browser"}
_FRONTMATTER_PATTERN = re.compile(r"\A---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|\Z)")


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
    skill_files: int
    owner_skills: int
    violations: tuple[SkillContractViolation, ...]

    @property
    def ok(self) -> bool:
        return not self.violations

    def stats_payload(self) -> dict[str, int]:
        return {
            "catalog_commands": self.catalog_commands,
            "business_commands": self.business_commands,
            "skill_files": self.skill_files,
            "owner_skills": self.owner_skills,
        }


def _command_text(entry: dict[str, Any]) -> str:
    return " ".join(str(item) for item in list(entry.get("command_path") or []))


def _relative_path(path: Path, skills_root: Path) -> str:
    try:
        return f"skills/{path.relative_to(skills_root).as_posix()}"
    except ValueError:
        return path.name


def _read_skill_name(
    path: Path,
    skills_root: Path,
) -> tuple[str | None, SkillContractViolation | None]:
    relative_path = _relative_path(path, skills_root)
    try:
        content = path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as exc:
        return None, SkillContractViolation(
            "skill_read_failed",
            relative_path,
            f"Could not read Skill manifest ({type(exc).__name__})",
        )

    match = _FRONTMATTER_PATTERN.match(content)
    if match is None:
        return None, SkillContractViolation(
            "skill_frontmatter_malformed",
            relative_path,
            "Skill manifest is missing valid YAML frontmatter",
        )
    try:
        metadata = yaml.safe_load(match.group(1))
    except yaml.YAMLError as exc:
        problem = getattr(exc, "problem", None)
        message = "Skill YAML frontmatter could not be parsed"
        if isinstance(problem, str) and problem.strip():
            message = f"{message}: {problem.strip()}"
        return None, SkillContractViolation("skill_yaml_invalid", relative_path, message)
    if not isinstance(metadata, dict):
        return None, SkillContractViolation(
            "skill_frontmatter_invalid",
            relative_path,
            "Skill YAML frontmatter must be an object",
        )

    return str(metadata.get("name") or "").strip() or path.parent.name, None


def validate_skill_command_contract(
    catalog: dict[str, dict[str, Any]],
    *,
    skills_root: Path,
) -> SkillContractReport:
    root = skills_root.resolve()
    skill_paths = sorted(root.glob("**/SKILL.md"))
    violations: list[SkillContractViolation] = []
    bundled_paths_by_name: dict[str, Path] = {}
    for skill_path in skill_paths:
        name, violation = _read_skill_name(skill_path, root)
        if violation is not None:
            violations.append(violation)
        elif name is not None:
            bundled_paths_by_name[name] = skill_path

    owner_skills: set[str] = set()
    business_commands = 0
    for entry in catalog.values():
        if str(entry.get("visibility") or "") not in _COMMAND_VISIBILITIES:
            continue
        business_commands += 1
        owners = [str(owner).strip() for owner in list(entry.get("owner_skills") or []) if str(owner).strip()]
        if not owners:
            violations.append(
                SkillContractViolation(
                    "catalog_command_owner_missing",
                    "lxeskill/catalog.json",
                    f"Catalog command has no owner Skill: lxeskill {_command_text(entry)}",
                )
            )
            continue
        owner_skills.update(owners)
        for owner in owners:
            owner_path = root / owner / "SKILL.md"
            if entry.get("owner_skill_source") == "user":
                bundled_path = bundled_paths_by_name.get(owner, owner_path)
                if bundled_path.is_file():
                    violations.append(
                        SkillContractViolation(
                            "catalog_user_skill_bundled",
                            _relative_path(bundled_path, root),
                            f"User-installed owner Skill must not be bundled: {owner}",
                        )
                    )
            elif not owner_path.is_file():
                violations.append(
                    SkillContractViolation(
                        "catalog_owner_skill_missing",
                        _relative_path(owner_path, root),
                        f"Catalog owner Skill does not exist: {owner}",
                    )
                )

    unique_violations = tuple(dict.fromkeys(violations))
    return SkillContractReport(
        catalog_commands=len(catalog),
        business_commands=business_commands,
        skill_files=len(skill_paths),
        owner_skills=len(owner_skills),
        violations=unique_violations,
    )
