"""Reconcile filtered wheel manifests and exercise the staged Windows Python."""
from __future__ import annotations

import csv
from importlib.util import source_from_cache
from io import BytesIO
from pathlib import Path
import subprocess
import sys
import tempfile


MANAGER = "selenium/webdriver/common"
FILTERED_PACKAGES = ("numpy", "pandas", "selenium")
OMITTED_MANAGERS = {f"{MANAGER}/{os_name}/selenium-manager" for os_name in ("linux", "macos")}


def require_cache_source(cache: Path) -> None:
    try:
        source = Path(source_from_cache(str(cache)))
    except ValueError as error:
        raise ValueError(f"Unrecognized Python cache {cache}: {error}") from error
    if not source.is_file():
        raise FileNotFoundError(f"Missing Python source {source} for cache {cache}")


def check_cache_sources(root: Path) -> None:
    if not root.is_dir():
        raise NotADirectoryError(root)
    # Match the builder filter exactly. Standalone .pyc modules are not caches.
    for cache in root.rglob("__pycache__/*.pyc"):
        require_cache_source(cache)


def filtered(package: str, name: str) -> bool:
    if package == "selenium":
        return name in OMITTED_MANAGERS
    parts = name.split("/")
    return package in ("numpy", "pandas") and parts[0] == package and "tests" in parts[1:-1]


def validate_path(name: str, record: Path) -> None:
    # uv also records entry points relative to Lib/site-packages.
    relative = name.removeprefix("../../Scripts/")
    if ":" in relative or "\\" in relative or {"", ".", ".."}.intersection(relative.split("/")):
        raise ValueError(f"Invalid wheel path {name!r} in {record}")


def read_manifest(site: Path, record: Path, package: str) -> tuple[Path, list[list[str]], int]:
    retained = []
    seen = set()
    with record.open(encoding="utf-8", newline="") as stream:
        reader = csv.reader(stream, strict=True)
        try:
            for row in reader:
                if len(row) != 3 or not row[0] or row[0] in seen:
                    raise ValueError(f"Invalid or duplicate entry in {record} at line {reader.line_num}")
                name = row[0]
                validate_path(name, record)
                seen.add(name)
                path = site / name
                cache = path.parent.name == "__pycache__" and path.suffix == ".pyc"
                excluded = filtered(package, name)
                if excluded or cache:
                    if path.exists():
                        raise ValueError(f"Excluded file still packaged: {path}")
                    # Tests are filtered together with their sources.
                    if not excluded:
                        require_cache_source(path)
                else:
                    # Other wheels (notably pip) can list launchers absent from
                    # the interpreter distribution. Only reconcile their caches.
                    if package in FILTERED_PACKAGES and not path.is_file():
                        raise FileNotFoundError(f"Missing file listed in {record}: {name}")
                    retained.append(row)
        except csv.Error as error:
            raise ValueError(f"Invalid CSV in {record} at line {reader.line_num}: {error}") from error
    if record.relative_to(site).as_posix() not in seen or (
        package in FILTERED_PACKAGES and f"{package}/__init__.py" not in seen
    ):
        raise ValueError(f"Incomplete wheel RECORD: {record}")
    return record, retained, len(seen) - len(retained)


def reconcile_manifests(site: Path) -> dict[str, int]:
    records = {}
    for record in site.glob("*.dist-info/RECORD"):
        name = record.parent.name.removesuffix(".dist-info").rsplit("-", 1)[0]
        if name not in FILTERED_PACKAGES and b"__pycache__/" not in record.read_bytes():
            continue
        if name in records:
            raise ValueError(f"Duplicate {name} RECORD: {records[name]} and {record}")
        records[name] = record
    for name in FILTERED_PACKAGES:
        if name not in records:
            raise ValueError(f"Missing {name} RECORD in {site}")
    manifests = {name: read_manifest(site, record, name) for name, record in records.items()}
    for record, rows, removed in manifests.values():
        if not removed:
            continue
        # Replace the staged file, never write through a hard link to the build cache.
        with tempfile.TemporaryDirectory(dir=record.parent) as directory:
            replacement = Path(directory) / "RECORD"
            with replacement.open("w", encoding="utf-8", newline="") as stream:
                csv.writer(stream, lineterminator="\n").writerows(rows)
            replacement.replace(record)
    return {name: removed for name, (_, _, removed) in manifests.items()}


def verify_runtime(site: Path) -> None:
    import numpy as np
    import numpy._core._multiarray_tests
    import pandas as pd
    import pandas._testing
    import selenium

    for module in (np, pd, selenium):
        if not Path(module.__file__).is_relative_to(site):
            raise RuntimeError(f"Imported {module.__name__} outside the package: {module.__file__}")

    np.testing.assert_array_equal(np.arange(3) + 1, [1, 2, 3])
    frame = pd.DataFrame({"仓库": ["PH", "VN"], "库存": [10, 20]})
    workbook = BytesIO()
    frame.to_excel(workbook, engine="openpyxl", index=False)
    workbook.seek(0)
    pd.testing.assert_frame_equal(pd.read_excel(workbook, engine="openpyxl"), frame)

    manager = site / MANAGER / "windows/selenium-manager.exe"
    if not manager.is_file():
        raise FileNotFoundError(manager)
    result = subprocess.run([manager, "--version"], capture_output=True, text=True, timeout=15)
    if result.returncode or "selenium-manager" not in result.stdout.lower():
        raise RuntimeError(f"{manager} --version exited {result.returncode}: {result.stdout} {result.stderr}")
    print(f"NumPy {np.__version__}, pandas {pd.__version__}, Excel round trip, {result.stdout.strip()}")


if __name__ == "__main__":
    if sys.argv[1] == "--check-cache-sources":
        python_root, overlay = sys.argv[2:]
        check_cache_sources(Path(python_root))
        check_cache_sources(Path(overlay))
        sys.exit(0)
    root = Path(sys.argv[1]).resolve()
    if (
        sys.platform != "win32"
        or root.parts[-2:] != ("resources", "runtime")
        or Path(sys.executable).resolve() != root / "python/python.exe"
    ):
        raise RuntimeError(f"Expected the packaged Windows interpreter under {root}, got {sys.executable}")
    packages = root / "python/Lib/site-packages"
    print(f"Excluded wheel files: {reconcile_manifests(packages)}")
    verify_runtime(packages)
