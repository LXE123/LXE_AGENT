import os
from pathlib import Path
import re
import stat
from types import SimpleNamespace
from uuid import UUID

import pytest

from lxeskill import business
from shared import filesystem as fs
from shared.filesystem import display_path, filesystem_path
from shared.process_lock import InterProcessLockTimeout, interprocess_lock


def test_long_file_delivery_keeps_display_path_and_root_boundary(tmp_path, long_dir, monkeypatch):
    root = long_dir
    inside = root / "报告.xlsx"
    outside = tmp_path / "outside.xlsx"
    filesystem_path(inside).write_bytes(b"report")
    outside.write_bytes(b"outside")
    assert len(str(inside)) > 260
    monkeypatch.setattr(business, "artifact_root", lambda: root)
    resolved = business.allowed_output_file(str(inside))
    assert not str(resolved).startswith("\\\\?\\")
    assert filesystem_path(resolved).read_bytes() == b"report"
    assert business.allowed_output_file(str(filesystem_path(inside))) == resolved
    with pytest.raises(business.ArtifactPathError, match="outside the artifact root"):
        business.allowed_output_file(str(filesystem_path(outside)))
    with pytest.raises(business.ArtifactPathError, match="missing file"):
        business.allowed_output_file(str(root / "missing.xlsx"))


@pytest.mark.skipif(os.name != "nt", reason="Windows extended path syntax")
@pytest.mark.parametrize("raw", [
    "C:\\导出 目录\\report.xlsx",
    "\\\\server\\share\\导出 目录\\report.xlsx",
])
def test_windows_drive_and_unc_paths_round_trip(raw):
    path = filesystem_path(raw)
    assert str(path).startswith("\\\\?\\")
    assert filesystem_path(path) == path
    assert display_path(path) == Path(raw)


def test_reader_wrapping_native_path_error_keeps_actual_detail(monkeypatch):
    # Exercise the error formatting on every host, without adapting OS file access.
    monkeypatch.setattr(fs, "os", SimpleNamespace(name="nt", fspath=os.fspath))
    native = PermissionError(13, "read refused", r"\\?\UNC\server\share\report.xlsx")
    with pytest.raises(ValueError) as caught:
        with fs.display_path_errors():
            try:
                raise native
            except PermissionError as error:
                raise ValueError(f"workbook read failed: {error}") from error
    assert caught.value.__cause__ is native
    assert native.filename == r"\\server\share\report.xlsx"
    assert str(caught.value) == f"workbook read failed: {native}"
    assert "read refused" in str(caught.value)


def test_relative_path_normalized_before_filesystem_access(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    (tmp_path / "inner").mkdir()
    (tmp_path / "report.xlsx").write_bytes(b"report")
    path = filesystem_path(Path("inner") / ".." / "report.xlsx")
    assert path.read_bytes() == b"report"


def test_directory_read_write_and_path_operations(long_dir):
    directory = long_dir / "nested" / "private"
    assert fs.ensure_dir(filesystem_path(directory), mode=0o700) == directory
    with pytest.raises(FileExistsError):
        fs.ensure_dir(directory, exist_ok=False)
    if os.name != "nt":
        assert stat.S_IMODE(filesystem_path(directory).stat().st_mode) == 0o700
    path = directory / "内容.txt"
    assert fs.atomic_write_text(path, "第一行\n", encoding="utf-16", newline="\r\n") == path
    with fs.open_file(path, "r", encoding="utf-16", newline="") as source:
        assert source.read() == "第一行\r\n"
    assert fs.read_text(path, encoding="utf-16") == "第一行\n"
    assert fs.atomic_write_bytes(path, b"updated", file_mode=0o600) == path
    if os.name != "nt":
        assert stat.S_IMODE(filesystem_path(path).stat().st_mode) == 0o600
    moved = directory / "moved"
    assert fs.replace_path(path, filesystem_path(moved)) == moved
    assert fs.read_bytes(moved) == b"updated"
    assert fs.path_exists(moved) and not fs.path_exists(path)
    assert fs.resolve_display_path(filesystem_path(moved)) == moved
    assert not str(moved).startswith("\\\\?\\")
    fs.remove_file(moved)
    fs.remove_file(moved)
    with pytest.raises(FileNotFoundError) as error:
        fs.remove_file(moved, missing_ok=False)
    assert error.value.filename == str(moved)


def test_atomic_json_options_and_serialization_failure(long_dir):
    target = long_dir / "state.json"
    assert fs.atomic_write_json(target, {"名": 1}) == target
    assert fs.read_text(target) == '{\n  "名": 1\n}\n'
    fs.atomic_write_json(target, {"名": 1}, indent=None, ensure_ascii=True, trailing_newline=False)
    before = fs.read_bytes(target)
    assert before == b'{"\\u540d": 1}'
    with pytest.raises(ValueError):
        fs.atomic_write_json(target, {"bad": float("nan")})
    assert fs.read_bytes(target) == before
    assert not list(filesystem_path(long_dir).glob(".lxe-*.tmp"))


def test_exclusive_creation_never_removes_an_unowned_sibling(long_dir, monkeypatch):
    identifier = UUID(int=42)
    sibling = long_dir / f".lxe-{identifier.hex[:12]}.tmp"
    filesystem_path(sibling).write_bytes(b"another writer")
    monkeypatch.setattr(fs.uuid, "uuid4", lambda: identifier)
    with pytest.raises(FileExistsError):
        fs.atomic_write_bytes(long_dir / "target", b"new")
    assert fs.read_bytes(sibling) == b"another writer"


def test_invalid_encoding_removes_its_own_temporary_file(long_dir):
    target = long_dir / "target"
    with pytest.raises(LookupError, match="unknown encoding"):
        fs.atomic_write_text(target, "text", encoding="no-such-encoding")
    assert not fs.path_exists(target)
    assert not list(filesystem_path(long_dir).glob(".lxe-*.tmp"))


def test_atomic_open_publishes_only_complete_data(long_dir):
    # A destination-derived temporary name would exceed the per-component limit.
    target = long_dir / ("a" * 250 + ".bin")
    with fs.atomic_open(target) as stream:
        assert re.fullmatch(r"\.lxe-[0-9a-f]{12}\.tmp", Path(stream.name).name)
        assert not fs.path_exists(target)
        stream.write(b"published")
    assert stream.closed
    with pytest.raises(RuntimeError, match="write interrupted"):
        with fs.atomic_open(target, "w", encoding="utf-8") as stream:
            stream.write("incomplete")
            raise RuntimeError("write interrupted")
    assert stream.closed and fs.read_bytes(target) == b"published"
    with pytest.raises(ValueError):
        with fs.atomic_open(target, "a"):
            pytest.fail("invalid mode was accepted")
    assert not list(filesystem_path(long_dir).glob(".lxe-*.tmp"))


@pytest.mark.parametrize("atomic", [True, False])
def test_copy_file_preserves_read_only_metadata(long_dir, atomic):
    source, target = long_dir / "source.bin", long_dir / "nested" / "copy.bin"
    fs.atomic_write_bytes(source, b"template")
    filesystem_path(source).chmod(0o444)
    try:
        assert fs.copy_file(source, target, atomic=atomic, preserve_metadata=True) == target
        assert fs.read_bytes(target) == b"template"
        assert filesystem_path(target).stat().st_mtime_ns == filesystem_path(source).stat().st_mtime_ns
        assert not filesystem_path(target).stat().st_mode & stat.S_IWRITE
    finally:
        for path in (source, target):
            if fs.path_exists(path):
                filesystem_path(path).chmod(0o600)


def test_failed_copy_preserves_destination_and_removes_read_only_temp(long_dir, monkeypatch):
    source, target = long_dir / "source", long_dir / "target"
    fs.atomic_write_bytes(source, b"new")
    fs.atomic_write_bytes(target, b"old")
    filesystem_path(source).chmod(0o444)
    failure = PermissionError("replacement denied")

    def fail_replace(staged, destination):
        assert not staged.stat().st_mode & stat.S_IWRITE
        raise failure

    monkeypatch.setattr(os, "replace", fail_replace)
    try:
        with pytest.raises(PermissionError) as error:
            fs.copy_file(source, target, preserve_metadata=True)
        assert error.value is failure
        assert fs.read_bytes(target) == b"old"
        assert not list(filesystem_path(long_dir).glob(".lxe-*.tmp"))
    finally:
        filesystem_path(source).chmod(0o600)


def test_long_lock_reports_display_path_and_releases(long_dir):
    lock = long_dir / "nested" / "process.lock"
    with interprocess_lock(lock):
        with pytest.raises(InterProcessLockTimeout) as error:
            with interprocess_lock(filesystem_path(lock), timeout_seconds=0):
                pytest.fail("contending lock was acquired")
        assert str(error.value).endswith(str(lock)) and "\\\\?\\" not in str(error.value)
    with interprocess_lock(lock, timeout_seconds=0):
        assert fs.path_exists(lock)
    assert fs.read_bytes(lock) == b"0"
