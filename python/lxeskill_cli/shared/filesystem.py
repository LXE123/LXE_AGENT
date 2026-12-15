"""Keep Windows extended paths at the filesystem boundary, not in tool output."""
from __future__ import annotations

from collections.abc import Callable
from contextlib import contextmanager
import errno
import json
import os
from pathlib import Path
import re
import shutil
import stat
from typing import Any
import uuid


def filesystem_path(path: str | os.PathLike[str]) -> Path:
    path = Path(path).expanduser()
    if os.name != "nt":
        return path
    # Normalize relative components before opting out of Win32 path normalization.
    absolute = os.path.abspath(path)
    if absolute.startswith("\\\\?\\"):
        return Path(absolute)
    if absolute.startswith("\\\\"):
        return Path("\\\\?\\UNC\\" + absolute[2:])
    return Path("\\\\?\\" + absolute)


def display_path(path: str | os.PathLike[str]) -> Path:
    value = os.fspath(path)
    if os.name == "nt":
        if value[:8].lower() == "\\\\?\\unc\\":
            value = "\\\\" + value[8:]
        elif value.startswith("\\\\?\\") and len(value) > 6 and value[5:7] == ":\\":
            value = value[4:]
    return Path(value)


# OSError quotes filenames with repr(), so a wrapper may contain doubled
# backslashes. Match the same separator width throughout either prefix.
_EXTENDED_PATH_PREFIX = re.compile(
    r"(?P<sep>\\{1,2})(?P=sep)\?(?P=sep)"
    r"(?:(?P<unc>UNC)(?P=sep)|(?=[A-Z]:(?P=sep)))",
    re.IGNORECASE | re.ASCII,
)


def _display_path_message(message: str) -> str:
    return _EXTENDED_PATH_PREFIX.sub(
        lambda match: match["sep"] * 2 if match["unc"] else "", message
    )


def _display_group(group: BaseExceptionGroup, members: tuple[BaseException, ...]) -> BaseExceptionGroup:
    message = _display_path_message(group.message)
    if message == group.message and all(a is b for a, b in zip(members, group.exceptions)):
        return group
    # A group's message and members are read-only. Keep the concrete group
    # type (e.g. AtomicCleanupError), notes and original traceback.
    result = BaseExceptionGroup.__new__(type(group), message, members)
    result.__dict__.update(group.__dict__)
    result.__traceback__ = group.__traceback__
    return result


def _display_exception(exc: BaseException) -> BaseException:
    pending = [exc]
    cleaned: dict[int, BaseException] = {}
    linked = []
    while pending:
        current = pending.pop()
        if id(current) in cleaned:
            continue
        result = current
        if isinstance(current, BaseExceptionGroup):
            # Normalize members before rebuilding their parent.
            if any(id(child) not in cleaned for child in current.exceptions):
                pending.append(current)
                pending.extend(current.exceptions)
                continue
            result = _display_group(current, tuple(cleaned[id(child)] for child in current.exceptions))
        else:
            if isinstance(current, OSError):
                for field in ("filename", "filename2"):
                    name = getattr(current, field, None)
                    if isinstance(name, str) and name.startswith("\\\\?\\"):
                        setattr(current, field, str(display_path(name)))
                # OSError formats strerror independently of args.
                if isinstance(current.strerror, str):
                    current.strerror = _display_path_message(current.strerror)
            args = tuple(_display_path_message(arg) if isinstance(arg, str) else arg
                         for arg in current.args)
            if args != current.args:
                current.args = args

        cleaned[id(current)] = result
        if result is not current or current.__cause__ is not None or current.__context__ is not None:
            linked.append((current, result))
            pending.extend(link for link in (current.__cause__, current.__context__) if link is not None)

    # Causes and contexts can form cycles, including links back to a rebuilt group.
    for source, result in linked:
        suppress = source.__suppress_context__
        if source.__cause__ is not None:
            result.__cause__ = cleaned[id(source.__cause__)]
        result.__suppress_context__ = suppress
        if source.__context__ is not None:
            result.__context__ = cleaned[id(source.__context__)]
    return cleaned[id(exc)]


@contextmanager
def display_path_errors():
    """Keep native error codes and tracebacks while exposing ordinary Windows filenames."""
    try:
        yield
    except BaseException as exc:
        if os.name != "nt":
            raise
        cleaned = _display_exception(exc)
        if cleaned is exc:
            raise
        # Raising inside __exit__ implicitly attaches the original group.
        context = cleaned.__context__
        try:
            raise cleaned
        finally:
            cleaned.__context__ = context


PathLike = str | os.PathLike[str]


@display_path_errors()
def ensure_dir(path: PathLike, *, parents: bool = True, exist_ok: bool = True,
               mode: int | None = None) -> Path:
    """Create the directory and enforce the requested POSIX permissions."""
    fs_path = filesystem_path(path)
    create_mode = mode if mode is not None and os.name != "nt" else 0o777
    fs_path.mkdir(mode=create_mode, parents=parents, exist_ok=exist_ok)
    if mode is not None and os.name != "nt":
        os.chmod(fs_path, mode)
    return display_path(path)


@display_path_errors()
def path_exists(path: PathLike) -> bool:
    """Check whether the filesystem entry exists."""
    return filesystem_path(path).exists()


@display_path_errors()
def resolve_display_path(path: PathLike) -> Path:
    """Resolve a path for reporting or passing to an external program."""
    return display_path(filesystem_path(path).resolve())


@display_path_errors()
def replace_path(src: PathLike, dst: PathLike) -> Path:
    """Atomically rename a file or directory on the same filesystem."""
    os.replace(filesystem_path(src), filesystem_path(dst))
    return display_path(dst)


@display_path_errors()
def remove_file(path: PathLike, *, missing_ok: bool = True) -> None:
    """Unlink one file, optionally requiring it to exist."""
    filesystem_path(path).unlink(missing_ok=missing_ok)


@display_path_errors()
def open_file(path: PathLike, mode: str = "rb", *, encoding: str | None = None,
              newline: str | None = None):
    """Open a file for the caller to close."""
    return filesystem_path(path).open(mode, encoding=encoding, newline=newline)


def read_bytes(path: PathLike) -> bytes:
    """Read a complete binary file."""
    with open_file(path) as stream:
        return stream.read()


def read_text(path: PathLike, *, encoding: str = "utf-8") -> str:
    """Read a complete text file."""
    with open_file(path, "r", encoding=encoding) as stream:
        return stream.read()


class AtomicCleanupError(ExceptionGroup):
    """Secondary close/unlink errors chained to the original write failure."""


def _cleanup_failed_write(original: BaseException, close: Callable[[], None] | None,
                          unlink: Callable[[], None]) -> None:
    errors = []
    for action in (close, unlink):
        if action is not None:
            try:
                with display_path_errors():
                    action()
            except Exception as error:
                errors.append(error)
    if errors:
        if isinstance(original.__cause__, AtomicCleanupError):
            errors = [*original.__cause__.exceptions, *errors]
        detail = "; ".join(f"{type(error).__name__}: {error}" for error in errors)
        raise original from AtomicCleanupError(detail, errors)


def _remove_staged(tmp: Path) -> None:
    try:
        remove_file(tmp)
    except PermissionError:
        # copystat may have applied the source's Windows read-only attribute.
        with display_path_errors():
            if os.name != "nt" or tmp.stat().st_mode & stat.S_IWRITE:
                raise
            os.chmod(tmp, stat.S_IWRITE)
        remove_file(tmp)


@contextmanager
def _staged_file(target: Path, mode: str, *, encoding=None, newline=None, private=False):
    """Own a short, same-volume sibling until the caller closes and publishes it."""
    ensure_dir(target.parent)
    tmp = target.parent / f".lxe-{uuid.uuid4().hex[:12]}.tmp"
    created = False
    stream = None

    def create_sibling(name, flags):
        # Text stream initialization can fail after exclusive creation (e.g. an
        # invalid encoding). Only unlink if this call actually created the file.
        nonlocal created
        descriptor = os.open(name, flags, 0o600 if private and os.name != "nt" else 0o666)
        created = True
        return descriptor

    try:
        with display_path_errors():
            stream = open(tmp, mode, encoding=encoding, newline=newline, opener=create_sibling)
            yield tmp, stream
    except BaseException as original:
        if created:
            close = stream.close if stream is not None and not stream.closed else None
            _cleanup_failed_write(original, close, lambda: _remove_staged(tmp))
        raise


def _sync_and_close(stream, *, file_mode: int | None = None) -> None:
    stream.flush()
    if file_mode is not None and os.name != "nt":
        os.fchmod(stream.fileno(), file_mode)
    os.fsync(stream.fileno())
    stream.close()


_HARDLINK_UNSUPPORTED_ERRNOS = frozenset(
    code for name in ("EOPNOTSUPP", "ENOTSUP", "ENOSYS", "EPERM")
    if (code := getattr(errno, name, None)) is not None
)


def _publish_exclusive_copy(tmp: Path, target: Path, *, file_mode: int | None) -> None:
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
    destination = None
    fd = os.open(target, flags, 0o600 if file_mode is not None else 0o666)
    try:
        destination = os.fdopen(fd, "wb")
        # A write-only final mode or restrictive umask can make our sibling unreadable.
        if not tmp.stat().st_mode & stat.S_IRUSR:
            tmp.chmod(stat.S_IRUSR)
        with open_file(tmp) as source:
            shutil.copyfileobj(source, destination)
        _sync_and_close(destination, file_mode=file_mode)
    except BaseException as original:
        close = destination.close if destination is not None else lambda: os.close(fd)
        _cleanup_failed_write(original, close, lambda: remove_file(target))
        raise


@contextmanager
def atomic_open(path: PathLike, mode: str = "wb", *, encoding: str | None = None,
                newline: str | None = None, file_mode: int | None = None, overwrite: bool = True):
    """Stage writes in a synced sibling. Set overwrite=False to require a new target.

    On POSIX filesystems without hard links, readers can see the new target during the copy.
    """
    if mode not in {"wb", "w"}:
        raise ValueError(f"unsupported atomic write mode: {mode!r}")
    target = filesystem_path(path)
    create_mode = "xb" if mode == "wb" else "x"
    with _staged_file(target, create_mode, encoding=encoding, newline=newline,
                      private=file_mode is not None) as (tmp, stream):
        yield stream
        _sync_and_close(stream, file_mode=file_mode)
        if overwrite:
            os.replace(tmp, target)
        elif os.name == "nt":
            os.rename(tmp, target)  # On Windows rename refuses an existing destination.
        else:
            try:
                os.link(tmp, target)
            except OSError as exc:
                if exc.errno not in _HARDLINK_UNSUPPORTED_ERRNOS:
                    raise
                _publish_exclusive_copy(tmp, target, file_mode=file_mode)
    if not overwrite and os.name != "nt":
        remove_file(tmp, missing_ok=False)


def atomic_write_bytes(path: PathLike, content: bytes, *, file_mode: int | None = None) -> Path:
    """Publish a complete byte string."""
    target = filesystem_path(path)
    with atomic_open(target, file_mode=file_mode) as stream:
        stream.write(content)
    return display_path(target)


def atomic_write_text(path: PathLike, content: str, *, encoding: str = "utf-8",
                      newline: str | None = None, file_mode: int | None = None) -> Path:
    """Publish text with the requested encoding and newline convention."""
    target = filesystem_path(path)
    with atomic_open(target, "w", encoding=encoding, newline=newline, file_mode=file_mode) as stream:
        stream.write(content)
    return display_path(target)


def atomic_write_json(path: PathLike, payload: Any, *, indent: int | None = 2,
                      ensure_ascii: bool = False, allow_nan: bool = False,
                      trailing_newline: bool = True, file_mode: int | None = None) -> Path:
    """Serialize and publish a UTF-8 JSON document."""
    target = filesystem_path(path)
    with atomic_open(target, "w", encoding="utf-8", file_mode=file_mode) as stream:
        json.dump(payload, stream, indent=indent, ensure_ascii=ensure_ascii, allow_nan=allow_nan)
        if trailing_newline:
            stream.write("\n")
    return display_path(target)


@display_path_errors()
def copy_file(src: PathLike, dst: PathLike, *, atomic: bool = True,
              preserve_metadata: bool = False, file_mode: int | None = None) -> Path:
    """Copy bytes, optionally preserving metadata. An explicit POSIX mode takes precedence."""
    fs_src, fs_dst = filesystem_path(src), filesystem_path(dst)
    if atomic:
        with _staged_file(fs_dst, "xb", private=preserve_metadata or file_mode is not None) as (tmp, output):
            with open_file(fs_src) as source:
                shutil.copyfileobj(source, output)
            # Sync while writable, then apply metadata even for a read-only source.
            _sync_and_close(output)
            if file_mode is not None and os.name != "nt":
                os.chmod(tmp, file_mode)
            elif preserve_metadata:
                shutil.copystat(fs_src, tmp)
            os.replace(tmp, fs_dst)
    else:
        ensure_dir(fs_dst.parent)
        shutil.copyfile(fs_src, fs_dst)
        if preserve_metadata:
            shutil.copystat(fs_src, fs_dst)
        if file_mode is not None and os.name != "nt":
            os.chmod(fs_dst, file_mode)
    return display_path(fs_dst)
