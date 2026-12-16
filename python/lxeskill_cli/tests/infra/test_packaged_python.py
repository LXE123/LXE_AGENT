import csv
import importlib.util
from pathlib import Path

import pytest


script = Path(__file__).resolve().parents[4] / "scripts/verify-packaged-python.py"
spec = importlib.util.spec_from_file_location("verify_packaged_python", script)
packaged = importlib.util.module_from_spec(spec)
spec.loader.exec_module(packaged)

MANAGER = "selenium/webdriver/common"
OMITTED = {
    "numpy": ["numpy/tests/test_core.py", "numpy/testing/tests/data/sample.csv"],
    "pandas": ["pandas/tests/frame/test_api.py", "pandas/__pycache__/testing.cpython-312.pyc"],
    "selenium": [f"{MANAGER}/{platform}/selenium-manager" for platform in ("linux", "macos")],
}
KEPT = {
    "numpy": [
        "numpy/testing/__init__.py", "numpy/_core/_multiarray_tests.cp312-win_amd64.pyd",
        "numpy.libs/blas.dll", "numpy/data,a.csv", "../../Scripts/f2py.exe",
    ],
    "pandas": ["pandas/_testing/__init__.py", "pandas/testing.py", "pandas/tests.py", "pandas/vendor.pyc"],
    "selenium": [f"{MANAGER}/windows/selenium-manager.exe", f"{MANAGER}/linux/helper", "selenium/tests/test.py"],
}


def manifest(site: Path, name: str) -> Path:
    return site / f"{name}-1.dist-info/RECORD"


@pytest.fixture
def site(tmp_path):
    site = tmp_path / "python/Lib/site-packages"
    for package, names in KEPT.items():
        record = manifest(site, package)
        paths = [f"{package}/__init__.py", f"{package}-1.dist-info/LICENSE", *names]
        for name in paths:
            path = site / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"x")
        with record.open("w", encoding="utf-8", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerows([name, "sha256=test", "1"] for name in paths + OMITTED[package])
            writer.writerow([record.relative_to(site).as_posix(), "", ""])
    return site


def test_only_filtered_rows_are_removed_from_staged_records(site, tmp_path):
    source = tmp_path / "source-record"
    source.hardlink_to(manifest(site, "numpy"))
    original = source.read_bytes()
    assert packaged.reconcile_manifests(site) == {"numpy": 2, "pandas": 2, "selenium": 2}
    assert source.read_bytes() == original
    for package, names in KEPT.items():
        with manifest(site, package).open(encoding="utf-8", newline="") as stream:
            rows = list(csv.reader(stream))
        assert rows[:-1] == [[name, "sha256=test", "1"] for name in [
            f"{package}/__init__.py", f"{package}-1.dist-info/LICENSE", *names,
        ]]
        assert rows[-1] == [f"{package}-1.dist-info/RECORD", "", ""]
    assert not any(packaged.reconcile_manifests(site).values())


def test_cache_check_is_read_only_and_requires_the_original_source(tmp_path):
    root = tmp_path / "环境"
    cache = root / "Lib/pkg/__pycache__/example.cpython-312.opt-1.pyc"
    cache.parent.mkdir(parents=True)
    cache.write_bytes(b"cached")
    (root / "standalone.pyc").touch()
    source = root / "Lib/pkg/example.py"
    source.touch()
    packaged.check_cache_sources(root)
    assert cache.read_bytes() == b"cached"
    source.unlink()
    with pytest.raises(FileNotFoundError, match="example.py"):
        packaged.check_cache_sources(root)
    cache.rename(cache.with_name("unknown.pyc"))
    with pytest.raises(ValueError, match="unknown.pyc"):
        packaged.check_cache_sources(root)


def test_pip_keeps_existing_launcher_rows_and_only_loses_cached_bytecode(site, tmp_path):
    record = manifest(site, "pip")
    record.parent.mkdir()
    (site / "pip").mkdir()
    (site / "pip/__init__.py").touch()
    rows = ["../../Scripts/pip.exe,,", "pip/__init__.py,,", "pip-1.dist-info/RECORD,,"]
    cache = "pip/__pycache__/__init__.cpython-312.pyc,,"
    original = tmp_path / "pip-record"
    original.write_text("\n".join([*rows, cache]) + "\n", encoding="utf-8")
    record.hardlink_to(original)
    assert packaged.reconcile_manifests(site)["pip"] == 1
    assert record.read_text(encoding="utf-8").splitlines() == rows
    assert cache in original.read_text(encoding="utf-8")
    assert not any(packaged.reconcile_manifests(site).values())


def test_missing_source_for_excluded_bytecode_fails_before_writes(site):
    original = manifest(site, "numpy").read_bytes()
    with manifest(site, "pandas").open("a", encoding="utf-8") as stream:
        stream.write("pandas/__pycache__/missing.cpython-312.pyc,,\n")
    with pytest.raises(FileNotFoundError, match="missing.py"):
        packaged.reconcile_manifests(site)
    assert manifest(site, "numpy").read_bytes() == original


@pytest.mark.parametrize("row", ["", "broken,row\n", '"unterminated', "../other/file,,\n", "selenium/__init__.py,,\n"])
def test_invalid_or_incomplete_manifest_fails_before_writes(site, row):
    record = manifest(site, "selenium")
    with record.open("a" if row else "w", encoding="utf-8", newline="") as stream:
        stream.write(row)
    original = manifest(site, "numpy").read_bytes()
    with pytest.raises(ValueError, match="RECORD"):
        packaged.reconcile_manifests(site)
    assert manifest(site, "numpy").read_bytes() == original


def test_missing_manifest_fails(site):
    manifest(site, "pandas").unlink()
    with pytest.raises(ValueError, match="pandas RECORD"):
        packaged.reconcile_manifests(site)


def test_duplicate_manifest_fails(site):
    second = site / "pandas-2.dist-info/RECORD"
    second.parent.mkdir()
    second.touch()
    with pytest.raises(ValueError, match="Duplicate pandas RECORD"):
        packaged.reconcile_manifests(site)


def test_missing_retained_file_fails(site):
    (site / MANAGER / "windows/selenium-manager.exe").unlink()
    with pytest.raises(FileNotFoundError, match="selenium-manager.exe"):
        packaged.reconcile_manifests(site)


@pytest.mark.parametrize("name", ["numpy/tests/test_core.py", "pandas/__pycache__/testing.cpython-312.pyc"])
def test_filter_regression_fails_instead_of_hiding_files_from_manifest(site, name):
    leftover = site / name
    leftover.parent.mkdir()
    leftover.touch()
    with pytest.raises(ValueError, match="Excluded file still packaged"):
        packaged.reconcile_manifests(site)
