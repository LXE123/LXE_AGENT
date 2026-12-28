import errno
import os
from pathlib import Path
import re
import stat
from types import SimpleNamespace
from unittest.mock import Mock
from uuid import UUID

import pytest

from lxeskill import business
from shared import filesystem as fs
from shared import process_lock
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


@pytest.mark.parametrize(("raw", "expected"), [
    (r"\\?\C:\foo\broken.xlsx", r"C:\foo\broken.xlsx"),
    (r"\\?\UNC\server\share\broken.xlsx", r"\\server\share\broken.xlsx"),
    (r"\\?\unc\server\share\broken.xlsx", r"\\server\share\broken.xlsx"),
])
def test_reader_value_error_displays_workbook_path(monkeypatch, raw, expected):
    monkeypatch.setattr(fs, "os", SimpleNamespace(name="nt", fspath=os.fspath))
    detail = "Unable to read workbook: could not read workbook from "
    with pytest.raises(ValueError) as caught, fs.display_path_errors():
        raise ValueError(f"{detail}{raw}.")
    assert str(caught.value) == f"{detail}{expected}."


@pytest.mark.parametrize("explicit_cause", [True, False], ids=["cause", "context"])
def test_reader_error_chain_preserves_detail(monkeypatch, explicit_cause):
    monkeypatch.setattr(fs, "os", SimpleNamespace(name="nt", fspath=os.fspath))
    reader = ValueError(r"bad worksheet in \\?\uNc\server\share\book.xlsx", 17)
    wrapper = RuntimeError(r"opening \\?\d:\input failed; keep \\?\label")
    with pytest.raises(RuntimeError) as caught, fs.display_path_errors():
        try:
            raise reader
        except ValueError as error:
            reader_traceback = error.__traceback__
            if not explicit_cause:
                raise wrapper
        raise wrapper from reader
    assert caught.value is wrapper
    assert str(wrapper) == r"opening d:\input failed; keep \\?\label"
    assert wrapper.__cause__ is (reader if explicit_cause else None)
    assert wrapper.__context__ is (None if explicit_cause else reader)
    assert reader.__traceback__ is reader_traceback
    assert reader.args == (r"bad worksheet in \\server\share\book.xlsx", 17)


def test_grouped_native_path_error_with_cyclic_cause(monkeypatch):
    monkeypatch.setattr(fs, "os", SimpleNamespace(name="nt", fspath=os.fspath))
    native = OSError(errno.EACCES, r"cannot move \\?\C:\input", r"\\?\C:\input",
                     None, r"\\?\unc\server\share\output")
    group = BaseExceptionGroup("cleanup failed", [KeyboardInterrupt(), native])
    native.__cause__ = group
    with pytest.raises(BaseExceptionGroup) as caught, fs.display_path_errors():
        raise group
    assert caught.value is group
    assert native.__cause__ is group
    assert native.errno == errno.EACCES
    assert native.args == (errno.EACCES, r"cannot move C:\input")
    assert native.strerror == native.args[1]
    assert native.filename == r"C:\input"
    assert native.filename2 == r"\\server\share\output"


def test_cleanup_group_sanitizes_its_own_message_and_keeps_exception_links(monkeypatch):
    monkeypatch.setattr(fs, "os", SimpleNamespace(name="nt", fspath=os.fspath))
    native = PermissionError(errno.EACCES, "locked", r"\\?\C:\report.xlsx")
    cleanup = fs.AtomicCleanupError(r"unlink \\?\C:\report.xlsx failed", [native])
    cleanup.add_note("during cleanup")
    outer = ExceptionGroup("could not publish", [cleanup])
    native.__context__ = outer
    original = RuntimeError("write failed")
    with pytest.raises(ExceptionGroup) as caught, fs.display_path_errors():
        raise outer from original
    group = caught.value
    child, = group.exceptions
    assert isinstance(child, fs.AtomicCleanupError)
    assert child.message == child.args[0] == r"unlink C:\report.xlsx failed"
    assert child.__notes__ == ["during cleanup"]
    assert child.exceptions == (native,)
    assert native.filename == r"C:\report.xlsx"
    assert native.__context__ is group
    assert group.__cause__ is original and group.__suppress_context__
    assert group.__context__ is None


def test_group_as_cause_displays_ordinary_unc_path(monkeypatch):
    monkeypatch.setattr(fs, "os", SimpleNamespace(name="nt", fspath=os.fspath))
    cause = BaseExceptionGroup(r"cleanup \\?\UNC\server\share", [KeyboardInterrupt()])
    primary = RuntimeError("write failed")
    with pytest.raises(RuntimeError) as caught, fs.display_path_errors():
        raise primary from cause
    assert caught.value is primary
    assert str(primary.__cause__) == r"cleanup \\server\share (1 sub-exception)"
    assert primary.__cause__.exceptions == cause.exceptions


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


@pytest.mark.skipif(os.name == "nt", reason="POSIX exclusive publish uses hard links")
@pytest.mark.parametrize("errno_name", ["EOPNOTSUPP", "ENOTSUP", "ENOSYS", "EPERM"])
def test_exclusive_publish_without_hard_links(tmp_path, monkeypatch, errno_name):
    target = tmp_path / "private.bin"
    monkeypatch.setattr(os, "link", Mock(side_effect=OSError(getattr(errno, errno_name), "unsupported")))
    with fs.atomic_open(target, overwrite=False, file_mode=0o600) as stream:
        stream.write(b"\x00private\xff")
    assert target.read_bytes() == b"\x00private\xff"
    assert stat.S_IMODE(target.stat().st_mode) == 0o600
    assert not list(tmp_path.glob(".lxe-*.tmp"))


@pytest.mark.skipif(os.name == "nt", reason="POSIX exclusive publish uses hard links")
def test_exclusive_copy_preserves_existing_target(tmp_path, monkeypatch):
    target = tmp_path / "existing"
    target.write_bytes(b"original")
    monkeypatch.setattr(os, "link", Mock(side_effect=OSError(errno.ENOTSUP, "unsupported")))
    with pytest.raises(FileExistsError):
        with fs.atomic_open(target, overwrite=False) as stream:
            stream.write(b"replacement")
    assert target.read_bytes() == b"original"
    assert not list(tmp_path.glob(".lxe-*.tmp"))


@pytest.mark.skipif(os.name == "nt", reason="POSIX exclusive publish uses hard links")
def test_failed_exclusive_copy_removes_partial_target_and_temp(tmp_path, monkeypatch):
    def fail_copy(source, destination):
        destination.write(source.read(1))
        raise OSError("copy interrupted")

    target = tmp_path / "target"
    monkeypatch.setattr(os, "link", Mock(side_effect=OSError(errno.ENOTSUP, "unsupported")))
    monkeypatch.setattr(fs.shutil, "copyfileobj", fail_copy)
    with pytest.raises(OSError, match="copy interrupted"):
        with fs.atomic_open(target, overwrite=False) as stream:
            stream.write(b"contents")
    assert not target.exists()
    assert not list(tmp_path.glob(".lxe-*.tmp"))


@pytest.mark.skipif(os.name == "nt", reason="POSIX exclusive publish uses hard links")
def test_exclusive_copy_closes_fd_when_fdopen_fails(tmp_path, monkeypatch):
    target = tmp_path / "target"
    monkeypatch.setattr(os, "link", Mock(side_effect=OSError(errno.ENOTSUP, "unsupported")))
    fdopen = Mock(side_effect=OSError("cannot open destination stream"))
    monkeypatch.setattr(os, "fdopen", fdopen)
    with pytest.raises(OSError, match="cannot open destination stream"):
        with fs.atomic_open(target, overwrite=False) as stream:
            stream.write(b"contents")
    with pytest.raises(OSError) as closed:
        os.fstat(fdopen.call_args.args[0])
    assert closed.value.errno == errno.EBADF
    assert not target.exists()
    assert not list(tmp_path.glob(".lxe-*.tmp"))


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


def test_lock_through_symlink_parent_contends_with_real_path(tmp_path):
    real = tmp_path / "real"
    alias = tmp_path / "alias"
    (real / "sub").mkdir(parents=True)
    alias.mkdir()
    link = alias / "link"
    try:
        link.symlink_to(real / "sub", target_is_directory=True)
    except OSError as exc:
        if os.name == "nt" and exc.winerror == 1314:  # ERROR_PRIVILEGE_NOT_HELD
            pytest.skip(str(exc))
        raise

    with interprocess_lock(real / "app.lock"):
        with pytest.raises(InterProcessLockTimeout):
            with interprocess_lock(link / ".." / "app.lock", timeout_seconds=0):
                pytest.fail("contending lock was acquired")


def test_contender_waits_without_writing_to_a_locked_empty_file(tmp_path):
    lock = tmp_path / "state.lock"
    # Hold the real OS lock before the owner has written the first byte.
    with lock.open("a+b") as owner:
        assert process_lock._try_lock(owner)
        try:
            with pytest.raises(InterProcessLockTimeout):
                with interprocess_lock(lock, timeout_seconds=0):
                    pytest.fail("contending lock was acquired")
            assert lock.stat().st_size == 0
        finally:
            process_lock._unlock(owner)


def test_long_lock_reports_display_path_and_releases(long_dir):
    lock = long_dir / "nested" / ".export.lock"
    with interprocess_lock(lock):
        with pytest.raises(InterProcessLockTimeout) as error:
            with interprocess_lock(filesystem_path(lock), timeout_seconds=0):
                pytest.fail("contending lock was acquired")
        assert str(error.value).endswith(str(lock)) and "\\\\?\\" not in str(error.value)
    with interprocess_lock(lock, timeout_seconds=0):
        assert fs.path_exists(lock)
    assert fs.read_bytes(lock) == b"0"
