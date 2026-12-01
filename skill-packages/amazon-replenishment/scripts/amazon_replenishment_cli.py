"""Run the installed Amazon replenishment commands with LXE managed Python."""
from pathlib import Path
import sys

from lxeskill.cli import run_packaged_commands


if __name__ == "__main__":
    script = Path(__file__).resolve()
    # Python -I ignores the script directory. Import just this installed package.
    sys.path.insert(0, str(script.parent))
    program = f'& "{sys.executable}" -I -B "{script}"' if sys.platform == "win32" else f'"{sys.executable}" -I -B "{script}"'
    raise SystemExit(run_packaged_commands(
        script.parent / "amazon_replenishment" / "catalog.json",
        module_namespace="amazon_replenishment.commands",
        program=program,
    ))
