from __future__ import annotations

from collections import Counter
from pathlib import Path

from lxeskill.contract import validate_skill_command_contract


def _entry(command: str, owners: list[str], visibility: str = "business") -> dict[str, object]:
    return {
        "command_path": command.split(),
        "visibility": visibility,
        "owner_skills": owners,
    }


def _write_skill(root: Path, name: str, frontmatter: str) -> Path:
    path = root / "skills" / name / "SKILL.md"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f"---\n{frontmatter}\n---\n# {name}\n", encoding="utf-8")
    return path


def test_contract_collects_all_violations_and_reads_each_skill_once(tmp_path, monkeypatch) -> None:
    paths = [
        _write_skill(tmp_path, "alpha", "name: alpha"),
        _write_skill(tmp_path, "group/broken", "name: ["),
    ]
    catalog = {
        "one": _entry("demo one", ["alpha", "missing-owner"]),
        "two": _entry("demo two", ["alpha"]),
        "ownerless": _entry("demo ownerless", [], "browser"),
        "maintenance": _entry("demo maintenance", [], "maintenance"),
    }

    real_read_text = Path.read_text
    reads: Counter[Path] = Counter()

    def counted_read_text(path: Path, *args, **kwargs) -> str:
        reads[path] += 1
        return real_read_text(path, *args, **kwargs)

    monkeypatch.setattr(Path, "read_text", counted_read_text)
    report = validate_skill_command_contract(catalog, skills_root=tmp_path / "skills")

    assert report.ok is False
    assert report.stats_payload() == {
        "catalog_commands": 4,
        "business_commands": 3,
        "skill_files": 2,
        "owner_skills": 2,
    }
    assert {(violation.code, violation.path) for violation in report.violations} == {
        ("skill_yaml_invalid", "skills/group/broken/SKILL.md"),
        ("catalog_owner_skill_missing", "skills/missing-owner/SKILL.md"),
        ("catalog_command_owner_missing", "lxeskill/catalog.json"),
    }
    assert reads == Counter(paths)


def test_contract_ignores_legacy_command_and_commands_frontmatter(tmp_path) -> None:
    _write_skill(tmp_path, "alpha", "name: alpha\ncommand: lxeskill unknown")
    _write_skill(tmp_path, "unrelated", "name: unrelated\ncommands: [lxeskill unknown, lxeskill unknown]")

    report = validate_skill_command_contract(
        {"one": _entry("demo one", ["alpha"])},
        skills_root=tmp_path / "skills",
    )

    assert report.ok is True


def test_contract_read_failure_does_not_expose_an_absolute_path(tmp_path, monkeypatch) -> None:
    skill_path = _write_skill(tmp_path, "alpha", "name: alpha")
    real_read_text = Path.read_text

    def failed_read_text(path: Path, *args, **kwargs) -> str:
        if path == skill_path:
            raise PermissionError(f"denied: {path}")
        return real_read_text(path, *args, **kwargs)

    monkeypatch.setattr(Path, "read_text", failed_read_text)
    report = validate_skill_command_contract(
        {"one": _entry("demo one", ["alpha"])},
        skills_root=tmp_path / "skills",
    )

    assert report.violations[0].to_payload() == {
        "code": "skill_read_failed",
        "path": "skills/alpha/SKILL.md",
        "message": "Could not read Skill manifest (PermissionError)",
    }
    assert str(tmp_path) not in report.violations[0].message


def test_contract_supports_project_paths_with_chinese_and_spaces(tmp_path) -> None:
    project_root = tmp_path / "中文 project root"
    _write_skill(project_root, "alpha", "name: alpha")

    report = validate_skill_command_contract(
        {"one": _entry("demo one", ["alpha"])},
        skills_root=project_root / "skills",
    )

    assert report.ok is True
    assert report.skill_files == 1


def test_contract_accepts_multiple_owners_without_command_declarations(tmp_path) -> None:
    _write_skill(tmp_path, "alpha", "name: alpha")
    _write_skill(tmp_path, "beta", "name: beta")

    report = validate_skill_command_contract(
        {"one": _entry("demo one", ["alpha", "beta"]), "two": _entry("demo two", ["beta"])},
        skills_root=tmp_path / "skills",
    )

    assert report.ok
    assert report.owner_skills == 2


def test_contract_requires_delimited_yaml_object_frontmatter(tmp_path) -> None:
    _write_skill(tmp_path, "list", "[]")
    plain = _write_skill(tmp_path, "plain", "name: plain")
    plain.write_text("# Instructions\n", encoding="utf-8")

    report = validate_skill_command_contract({}, skills_root=tmp_path / "skills")

    assert {(item.code, item.path) for item in report.violations} == {
        ("skill_frontmatter_invalid", "skills/list/SKILL.md"),
        ("skill_frontmatter_malformed", "skills/plain/SKILL.md"),
    }
