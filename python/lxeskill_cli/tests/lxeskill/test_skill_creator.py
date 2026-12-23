import importlib.util
import json
import re
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[4]
SCRIPTS = ROOT / "skills/skill-creator/scripts"
CASES = json.loads((ROOT / "packages/agent/runtime/test/tooling/skill-manifests.fixtures.json").read_text(encoding="utf-8"))
TASK_CASES = json.loads((ROOT / "packages/foundation/desktop-protocol/test/skill-tasks.fixtures.json").read_text(encoding="utf-8"))


@pytest.fixture(autouse=True)
def script_imports(monkeypatch):
    # Match Python's import path when the CLI scripts are run directly.
    monkeypatch.syspath_prepend(str(SCRIPTS))


def load_script(name):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.parametrize("case", CASES, ids=lambda case: case["title"])
@pytest.mark.parametrize("compatibility", [False, True])
def test_shared_manifest_fixtures(tmp_path, case, compatibility):
    root = tmp_path / "sample"
    root.mkdir()
    (root / "SKILL.md").write_text(case["content"], encoding="utf-8")
    for file, content in case.get("files", {}).items():
        target = root / file
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
    validate = load_script("quick_validate").validate
    if case["compatible" if compatibility else "strict"]:
        assert validate(root, compatibility=compatibility)["valid"]
    else:
        with pytest.raises(Exception):
            validate(root, compatibility=compatibility)


@pytest.fixture
def skill_with_agents_dir(tmp_path):
    root = tmp_path / "sample"
    (root / "agents").mkdir(parents=True)
    (root / "SKILL.md").write_text("---\nname: sample\ndescription: Test skill\n---\nRun the task.\n", encoding="utf-8")
    return root


@pytest.mark.parametrize("case", TASK_CASES, ids=lambda case: case["title"])
def test_shared_task_fixtures(skill_with_agents_dir, case):
    root = skill_with_agents_dir
    (root / "agents/lxe.yaml").write_text(case["yaml"], encoding="utf-8")
    validate = load_script("quick_validate").validate
    if "error" in case and case["error"] is None:
        result = validate(root)
        assert result["valid"]
        if "tasks" in case:
            assert result["tasks"] == case["tasks"]
    else:
        with pytest.raises(ValueError) as caught:
            validate(root)
        if "error_prefix" in case:
            assert str(caught.value).startswith("agents/lxe.yaml: " + case["error_prefix"])
        else:
            assert str(caught.value) == "agents/lxe.yaml: " + case["error"]


def test_safe_load_date_objects_follow_the_same_bounds_as_strings():
    field = yaml.safe_load("id: p\nlabel: P\ntype: date-range\nmin: 2024-02-29\ndefault: {start: '2024-02-29', end: 2024-03-01}")
    check = load_script("quick_validate").check_field
    assert check(field, "field") == "p"
    field["min"] = "2024-03-02"
    with pytest.raises(ValueError, match=r"field.default.start: out of range"):
        check(field, "field")


def test_task_file_type_and_byte_limit(skill_with_agents_dir):
    root = skill_with_agents_dir
    validate = load_script("quick_validate").validate
    assert "tasks" not in validate(root)
    path = root / "agents/lxe.yaml"
    path.mkdir()
    with pytest.raises(ValueError, match=r"^agents/lxe\.yaml: is not a file$"):
        validate(root)
    path.rmdir()
    content = "version: 1\ntasks: []\n# 📦".encode()
    path.write_bytes(content.ljust(65536))
    assert validate(root)["tasks"] == []
    path.write_bytes(path.read_bytes() + b"\n")
    with pytest.raises(ValueError, match=r"^agents/lxe\.yaml: is larger than 65536 bytes$"):
        validate(root)


@pytest.mark.parametrize(("contents", "reason"), [
    ("version: 1\ntasks: [\n", "expected"),
    ("version: 1\ntasks: []\ntasks: []\n", "duplicate YAML key: tasks"),
])
def test_task_yaml_errors(skill_with_agents_dir, contents, reason):
    (skill_with_agents_dir / "agents/lxe.yaml").write_text(contents, encoding="utf-8")
    with pytest.raises(ValueError, match=r"^agents/lxe\.yaml: ") as caught:
        load_script("quick_validate").validate(skill_with_agents_dir)
    assert reason in str(caught.value)


def test_cli_preserves_regex_diagnostic(skill_with_agents_dir):
    (skill_with_agents_dir / "agents/lxe.yaml").write_text(
        "version: 1\ntasks:\n  - id: sample\n    title: Test\n    summary: Run\n"
        "    fields: [{id: code, label: Code, type: text, pattern: '('}]\n", encoding="utf-8",
    )
    result = subprocess.run([sys.executable, str(SCRIPTS / "quick_validate.py"), str(skill_with_agents_dir)],
                            capture_output=True, text=True)
    assert result.returncode == 1
    with pytest.raises(re.error) as original:
        re.compile("(")
    assert json.loads(result.stderr) == {
        "valid": False,
        "error": f"agents/lxe.yaml: tasks[0].fields[0].pattern: invalid regular expression: {original.value}",
    }


def test_builtin_skills_with_tasks_validate():
    files = sorted((ROOT / "skills").glob("*/agents/lxe.yaml"))
    assert files
    validate = load_script("quick_validate").validate
    for path in files:
        result = validate(path.parents[1])
        assert result["valid"] and "tasks" in result, path


@pytest.mark.parametrize("name", ["商品精修", "多件装主图生成-skill-v1-1", "图" * 64])
def test_creator_and_validator_support_chinese_skill_names(tmp_path, name):
    root = load_script("init_skill").initialize(name, tmp_path, [])
    (root / "SKILL.md").write_text(f"---\nname: {name}\ndescription: 示例\n---\n生成主图。\n", encoding="utf-8")
    assert load_script("quick_validate").validate(root)["name"] == name


@pytest.mark.parametrize("name", ["ABC", "ab_cd", "abc def", "主图.v1", "旧--版", "-旧", "旧-", "图" * 65])
def test_creator_rejects_names_that_cannot_be_invoked_but_does_not_block_legacy_reads(tmp_path, name):
    with pytest.raises(ValueError, match="name"):
        load_script("init_skill").initialize(name, tmp_path, [])
    root = tmp_path / name
    root.mkdir()
    (root / "SKILL.md").write_text(f"---\nname: {name}\ndescription: 示例\n---\n说明\n", encoding="utf-8")
    validate = load_script("quick_validate").validate
    with pytest.raises(ValueError, match="name"):
        validate(root)
    assert validate(root, compatibility=True)["name"] == name


def test_initializer_does_not_publish_placeholder_or_overwrite_existing_skill(tmp_path):
    initialize = load_script("init_skill").initialize
    parent = tmp_path / "中文 (space)"
    root = initialize("weekly-report", parent, ["references", "scripts", "assets"])
    assert sorted(path.name for path in root.iterdir()) == ["assets", "references", "scripts"]
    (root / "SKILL.md").write_text("user instructions", encoding="utf-8")
    with pytest.raises(FileExistsError):
        initialize("weekly-report", parent, [])
    assert (root / "SKILL.md").read_text(encoding="utf-8") == "user instructions"
    with pytest.raises(ValueError):
        initialize("../escape", parent, [])


def test_cli_preserves_errors_and_never_executes_skill_scripts(tmp_path):
    root = tmp_path / "sample"
    root.mkdir()
    (root / "SKILL.md").write_text(CASES[0]["content"], encoding="utf-8")
    (root / "scripts").mkdir()
    marker = tmp_path / "executed"
    (root / "scripts" / "unsafe.py").write_text(f"from pathlib import Path\nPath({str(marker)!r}).touch()\n", encoding="utf-8")
    result = subprocess.run([sys.executable, str(SCRIPTS / "quick_validate.py"), str(root)], capture_output=True, text=True)
    assert result.returncode == 0
    assert json.loads(result.stdout)["valid"]
    assert not marker.exists()
    (root / "SKILL.md").write_text("---\nname: [\n---\n", encoding="utf-8")
    result = subprocess.run([sys.executable, str(SCRIPTS / "quick_validate.py"), str(root)], capture_output=True, text=True)
    assert result.returncode == 1
    assert "expected" in json.loads(result.stderr)["error"]
