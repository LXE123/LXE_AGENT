"""Validate Skill files without importing or executing their scripts."""

import argparse
import json
import math
import re
import stat
import sys
from datetime import date
from pathlib import Path

import yaml


class SkillLoader(yaml.SafeLoader):
    """Use YAML 1.2 string/boolean rules and reject duplicate mapping keys."""

    yaml_implicit_resolvers = {
        key: [(tag, pattern) for tag, pattern in values
              if tag not in {"tag:yaml.org,2002:bool", "tag:yaml.org,2002:timestamp"}]
        for key, values in yaml.SafeLoader.yaml_implicit_resolvers.items()
    }

    def construct_mapping(self, node, deep=False):
        keys = set()
        for key_node, _ in node.value:
            key = self.construct_object(key_node, deep=deep)
            if not isinstance(key, (str, int, float, bool, type(None))):
                raise ValueError("skill YAML mapping keys must be scalar")
            if key in keys:
                raise ValueError(f"duplicate YAML key: {key}")
            keys.add(key)
        return super().construct_mapping(node, deep=deep)


SkillLoader.add_implicit_resolver(
    "tag:yaml.org,2002:bool", re.compile(r"^(?:true|True|TRUE|false|False|FALSE)$"), list("tTfF")
)


class TaskLoader(SkillLoader):
    """Read form numbers with the YAML 1.2 core schema used by agentcli."""

    yaml_implicit_resolvers = {
        key: [(tag, pattern) for tag, pattern in values
              if tag not in {"tag:yaml.org,2002:int", "tag:yaml.org,2002:float", "tag:yaml.org,2002:merge"}]
        for key, values in SkillLoader.yaml_implicit_resolvers.items()
    }


TaskLoader.add_implicit_resolver(
    "tag:yaml.org,2002:int", re.compile(r"^(?:0o[0-7]+|0x[0-9a-fA-F]+|[-+]?[0-9]+)$"), list("-+0123456789")
)
TaskLoader.add_implicit_resolver(
    "tag:yaml.org,2002:float",
    re.compile(r"^(?:[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$"),
    list("-+.0123456789"),
)


def task_integer(loader, node):
    value = loader.construct_scalar(node)
    if value.startswith(("0x", "0o")):
        try:
            return float(int(value, 0))
        except OverflowError:
            return math.inf
    return float(value)


TaskLoader.add_constructor("tag:yaml.org,2002:int", task_integer)

TASK_KEYS = {"id", "title", "summary", "icon", "full_access", "fields"}
COMMON_KEYS = {"id", "label", "type", "required", "default", "help", "advanced"}
FIELD_KEYS = {
    "text": {"pattern", "placeholder", "max_length", "multiple", "multiline", "split", "min_items", "max_items"},
    "number": {"min", "max", "integer"},
    "choice": {"options"},
    "multi-choice": {"options"},
    "switch": set(),
    "file": {"multiple", "extensions"},
    "date": {"min", "max"},
    "date-range": {"min", "max", "max_days"},
}
# ECMAScript String.trim() counts the BOM as whitespace, but keeps U+0085.
JS_WHITESPACE = " \t\n\v\f\r\xa0\u1680\u2028\u2029\u202f\u205f\u3000\ufeff" + "".join(
    chr(code) for code in range(0x2000, 0x200b)
)


def mapping(value, path):
    if not isinstance(value, dict):
        raise ValueError(f"{path}: must be a mapping" if path else "must be a mapping")
    return value


def known_keys(raw, allowed, path):
    for key in raw:
        if key not in allowed:
            location = f"{path}.{key}" if path else str(key)
            raise ValueError(f"{location}: unknown key")


def items(value, path, limit):
    if not isinstance(value, list):
        raise ValueError(f"{path}: must be a list")
    if len(value) > limit:
        raise ValueError(f"{path}: at most {limit} items")
    return value


def text_value(value, path, limit):
    if not isinstance(value, str) or not (trimmed := value.strip(JS_WHITESPACE)):
        raise ValueError(f"{path}: must be non-empty text")
    if len(trimmed) > limit:
        raise ValueError(f"{path}: at most {limit} characters")
    return trimmed


def flag(value, path):
    if value is not None and not isinstance(value, bool):
        raise ValueError(f"{path}: must be true or false")
    return value is True


def finite(value, path):
    if value is not None and (type(value) not in (int, float) or not math.isfinite(value)):
        raise ValueError(f"{path}: must be a number")
    return value


def check_unique_ids(ids, path):
    seen = set()
    for index, identifier in enumerate(ids):
        if identifier in seen:
            raise ValueError(f'{path}[{index}].id: duplicate id "{identifier}"')
        seen.add(identifier)


def option_values(raw, path):
    if raw is None:
        raise ValueError(f"{path}: required for choice fields")
    options = items(raw, path, 100)
    if not options:
        raise ValueError(f"{path}: must list at least one option")
    seen = set()
    for index, option in enumerate(options):
        location = f"{path}[{index}]"
        if isinstance(option, str):
            value = text_value(option, location, 200)
        else:
            option = mapping(option, location)
            known_keys(option, {"value", "label"}, location)
            value = text_value(option.get("value"), f"{location}.value", 200)
            if option.get("label") is not None:
                text_value(option["label"], f"{location}.label", 200)
        if value in seen:
            raise ValueError(f'{location}.value: duplicate value "{value}"')
        seen.add(value)
    return seen


def compile_pattern(value, path):
    if value is None:
        return None
    source = text_value(value, path, 200)
    try:
        return re.compile(source, re.ASCII)
    except (re.error, OverflowError) as error:
        raise ValueError(f"{path}: invalid regular expression: {error}") from error


def check_text(raw, path):
    pattern = compile_pattern(raw.get("pattern"), f"{path}.pattern")
    limit = finite(raw.get("max_length"), f"{path}.max_length")
    if limit is not None and (limit < 1 or not float(limit).is_integer()):
        raise ValueError(f"{path}.max_length: must be a positive integer")
    multiple = flag(raw.get("multiple"), f"{path}.multiple")
    if flag(raw.get("multiline"), f"{path}.multiline") and multiple:
        raise ValueError(f"{path}.multiline: cannot combine with multiple")
    if "split" in raw and (not multiple or raw["split"] != "tokens"):
        raise ValueError(f"{path}.split: expected tokens with multiple: true")
    for key in ("min_items", "max_items"):
        if key in raw:
            n = finite(raw[key], f"{path}.{key}")
            if not multiple or n is None or not float(n).is_integer() or not 1 <= n <= 2**53 - 1:
                raise ValueError(f"{path}.{key}: expected a positive integer with multiple: true")
    if raw.get("min_items", 1) > raw.get("max_items", math.inf):
        raise ValueError(f"{path}.min_items: must not exceed max_items")
    if raw.get("placeholder") is not None:
        text_value(raw["placeholder"], f"{path}.placeholder", 200)
    default = raw.get("default")
    if default is None:
        return
    if not isinstance(default, str):
        raise ValueError(f"{path}.default: must be text")
    lines = default.split("\n") if multiple else [default]
    if "split" in raw:
        lines = re.split(f"[{re.escape(JS_WHITESPACE)},，;；]+", default)
    if multiple:
        count = len({item.strip(JS_WHITESPACE) for item in lines} - {""})
        if count and count < raw.get("min_items", 1):
            raise ValueError(f"{path}.default: violates min_items: {int(raw['min_items'])}")
        if count > raw.get("max_items", math.inf):
            raise ValueError(f"{path}.default: violates max_items: {int(raw['max_items'])}")
    for line in lines:
        value = line.strip(JS_WHITESPACE)
        if value and limit is not None and len(value) > limit:
            raise ValueError(f"{path}.default: longer than {int(limit)} characters")
        if value and pattern and not pattern.search(value):
            raise ValueError(f"{path}.default: does not match {pattern.pattern}")


def check_number(raw, path):
    minimum = finite(raw.get("min"), f"{path}.min")
    maximum = finite(raw.get("max"), f"{path}.max")
    if minimum is not None and maximum is not None and minimum > maximum:
        raise ValueError(f"{path}.min: must not be greater than max")
    integer = flag(raw.get("integer"), f"{path}.integer")
    value = finite(raw.get("default"), f"{path}.default")
    if value is not None:
        if integer and not float(value).is_integer():
            raise ValueError(f"{path}.default: must be an integer")
        if (minimum is not None and value < minimum) or (maximum is not None and value > maximum):
            raise ValueError(f"{path}.default: out of range")


def date_literal(value, path):
    """Return a calendar date or a day offset from today."""
    if type(value) is date:
        return value
    if isinstance(value, str):
        if re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
            try:
                return date.fromisoformat(value)
            except ValueError:
                pass
        if value == "today":
            return 0
        if re.fullmatch(r"today[+-][1-9][0-9]{0,3}", value):
            offset = int(value[5:])
            if abs(offset) <= 3660:
                return offset
    raise ValueError(f"{path}: must be a calendar date or today with an optional offset of 1 to 3660 days")


def check_date(raw, path):
    minimum = date_literal(raw["min"], f"{path}.min") if "min" in raw else None
    maximum = date_literal(raw["max"], f"{path}.max") if "max" in raw else None
    if isinstance(minimum, date) and isinstance(maximum, date) and minimum > maximum:
        raise ValueError(f"{path}.min: must not be greater than max")

    def bounded_default(value, location):
        literal = date_literal(value, location)
        if isinstance(literal, date) and (
            (isinstance(minimum, date) and literal < minimum) or (isinstance(maximum, date) and literal > maximum)
        ):
            raise ValueError(f"{location}: out of range")
        return literal

    location = f"{path}.default"
    if raw["type"] == "date":
        if "default" in raw:
            bounded_default(raw["default"], location)
        return
    days = raw.get("max_days")
    if "max_days" in raw and (type(days) not in (int, float) or not 1 <= days <= 3660 or not float(days).is_integer()):
        raise ValueError(f"{path}.max_days: must be an integer from 1 to 3660")
    if "default" in raw:
        default = mapping(raw["default"], location)
        known_keys(default, {"start", "end"}, location)
        start = bounded_default(default.get("start"), f"{location}.start")
        end = bounded_default(default.get("end"), f"{location}.end")
        if type(start) is type(end):
            difference = (end - start).days if isinstance(start, date) else end - start
            if difference < 0:
                raise ValueError(f"{location}: start must not be after end")
            if days is not None and difference + 1 > days:
                raise ValueError(f"{location}: range exceeds max_days")


def check_choice(raw, path):
    options = option_values(raw.get("options"), f"{path}.options")
    default = raw.get("default")
    if default is None:
        return
    if raw["type"] == "choice":
        if not isinstance(default, str) or default not in options:
            raise ValueError(f"{path}.default: must be one of the option values")
    elif default != "all":
        for index, item in enumerate(items(default, f"{path}.default", 100)):
            if not isinstance(item, str) or item not in options:
                raise ValueError(f"{path}.default[{index}]: must be one of the option values")


def check_field(raw, path):
    raw = mapping(raw, path)
    identifier = raw.get("id")
    if not isinstance(identifier, str) or not re.fullmatch(r"[a-z][a-z0-9_]*", identifier):
        raise ValueError(f"{path}.id: must use lowercase letters, digits and underscores, starting with a letter")
    kind = raw.get("type")
    if not isinstance(kind, str) or kind not in FIELD_KEYS:
        raise ValueError(f"{path}.type: must be text, number, choice, multi-choice, switch, file, date or date-range")
    known_keys(raw, COMMON_KEYS | FIELD_KEYS[kind], path)
    text_value(raw.get("label"), f"{path}.label", 40)
    flag(raw.get("required"), f"{path}.required")
    flag(raw.get("advanced"), f"{path}.advanced")
    if raw.get("help") is not None:
        text_value(raw["help"], f"{path}.help", 200)
    if kind == "text":
        check_text(raw, path)
    elif kind == "number":
        check_number(raw, path)
    elif kind in ("date", "date-range"):
        check_date(raw, path)
    elif kind == "switch":
        flag(raw.get("default"), f"{path}.default")
    elif kind == "file":
        if "default" in raw:
            raise ValueError(f"{path}.default: file fields cannot have a default")
        flag(raw.get("multiple"), f"{path}.multiple")
        if "extensions" in raw:
            for index, ext in enumerate(items(raw["extensions"], f"{path}.extensions", 20)):
                if not isinstance(ext, str) or not re.fullmatch(r"[a-z0-9]+", ext):
                    raise ValueError(f"{path}.extensions[{index}]: must use lowercase letters and digits only")
    else:
        check_choice(raw, path)
    return identifier


def check_task(raw, path):
    raw = mapping(raw, path)
    known_keys(raw, TASK_KEYS, path)
    identifier = raw.get("id")
    if not isinstance(identifier, str) or not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", identifier):
        raise ValueError(f"{path}.id: must use lowercase letters, digits and hyphens")
    icon = raw.get("icon")
    if icon is not None and (not isinstance(icon, str) or not re.fullmatch(r"[a-z][a-z0-9-]*", icon)):
        raise ValueError(f"{path}.icon: must be an icon name such as package")
    if raw.get("full_access") not in (None, "offer"):
        raise ValueError(f"{path}.full_access: must be offer when present")
    if raw.get("fields") is not None:
        fields = items(raw["fields"], f"{path}.fields", 30)
        ids = [check_field(field, f"{path}.fields[{i}]") for i, field in enumerate(fields)]
        check_unique_ids(ids, f"{path}.fields")
    text_value(raw.get("title"), f"{path}.title", 16)
    text_value(raw.get("summary"), f"{path}.summary", 40)
    return identifier


def read_tasks(root):
    path = root / "agents/lxe.yaml"
    try:
        try:
            info = path.stat()
        except FileNotFoundError:
            return None
        if not stat.S_ISREG(info.st_mode):
            raise ValueError("is not a file")
        if info.st_size > 65536:
            raise ValueError("is larger than 65536 bytes")
        raw = mapping(yaml.load(path.read_text(encoding="utf-8"), Loader=TaskLoader), "")
        known_keys(raw, {"version", "tasks"}, "")
        version = raw.get("version")
        if isinstance(version, bool) or version != 1:
            raise ValueError("version: must be 1")
        tasks = items(raw.get("tasks"), "tasks", 20)
        ids = [check_task(task, f"tasks[{i}]") for i, task in enumerate(tasks)]
        check_unique_ids(ids, "tasks")
        return ids
    except (OSError, ValueError, RecursionError, yaml.YAMLError) as error:
        raise ValueError(f"agents/lxe.yaml: {error}") from error


def validate(root: Path, *, compatibility: bool = False) -> dict:
    manifest = root / "SKILL.md"
    if manifest.stat().st_size > 1024 * 1024:
        raise ValueError(f"skill manifest exceeds 1048576 bytes: {manifest}")
    content = manifest.read_text(encoding="utf-8")
    match = re.match(r"^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)", content)
    if not match:
        raise ValueError(f"skill is missing YAML frontmatter: {manifest}")
    metadata = yaml.load(match[1], Loader=SkillLoader)
    if not isinstance(metadata, dict):
        raise ValueError(f"skill frontmatter must be an object: {manifest}")
    name = metadata.get("name")
    if not isinstance(name, str) or not name.strip():
        raise ValueError(f"skill name is required: {manifest}")
    if not compatibility:
        if len(name) > 64 or not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", name):
            raise ValueError("name must use lowercase letters, numbers and single hyphens, at most 64 characters")
        if root.name != name:
            raise ValueError("skill folder must match name")
        description = metadata.get("description")
        if not isinstance(description, str) or not description.strip():
            raise ValueError(f"skill description is required: {manifest}")
        if len(description) > 1024:
            raise ValueError("description must not exceed 1024 characters")
        if not content[match.end():].strip():
            raise ValueError("skill instructions must not be empty")
    result = {"valid": True, "name": name, "path": str(manifest.resolve())}
    tasks = read_tasks(root)
    if tasks is not None:
        result["tasks"] = tasks
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--compatibility", action="store_true")
    arguments = parser.parse_args()
    try:
        print(json.dumps(validate(arguments.directory, compatibility=arguments.compatibility), ensure_ascii=False))
        return 0
    except (OSError, ValueError, yaml.YAMLError) as error:
        print(json.dumps({"valid": False, "error": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
