"""Keep new Skill names compatible with LXE's slash references."""

from unicodedata import category


def validate_skill_name(name: str) -> None:
    # Match the Unicode character categories in @lxe/protocol/skill-references.
    if (not 1 <= len(name) <= 64 or name.startswith("-") or name.endswith("-") or "--" in name
            or any(ch != "-" and category(ch) not in {"Ll", "Lo", "Lm", "Nd", "Nl", "No"} for ch in name)):
        raise ValueError("name must use 1–64 lowercase or uncased letters (including Chinese), numbers and single hyphens between words")
