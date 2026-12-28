from __future__ import annotations

import os
import time
from contextlib import contextmanager
from pathlib import Path
from typing import BinaryIO, Iterator

from shared.filesystem import display_path, display_path_errors, ensure_dir, filesystem_path, resolve_display_path


class InterProcessLockTimeout(TimeoutError):
    pass


def _try_lock(stream: BinaryIO) -> bool:
    stream.seek(0)
    if os.name == "nt":
        import msvcrt

        try:
            msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            return True
        except OSError:
            return False

    import fcntl

    try:
        fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        return True
    except BlockingIOError:
        return False


def _unlock(stream: BinaryIO) -> None:
    stream.seek(0)
    if os.name == "nt":
        import msvcrt

        msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
        return

    import fcntl

    fcntl.flock(stream.fileno(), fcntl.LOCK_UN)


def _lock_path(path: str | Path) -> Path:
    path = display_path(path).expanduser()
    if os.name == "nt" and ".." in path.parts:
        # Windows realpath normalizes ".." before it follows directory symlinks.
        prefix = Path()
        for part in path.parts:
            prefix = resolve_display_path(prefix).parent if part == ".." else prefix / part
        path = prefix
    return filesystem_path(path.resolve())


@contextmanager
def interprocess_lock(
    path: str | Path,
    *,
    timeout_seconds: float = 180.0,
    poll_seconds: float = 0.1,
    file_mode: int | None = None,
) -> Iterator[None]:
    fs_lock_path = _lock_path(path)
    ensure_dir(fs_lock_path.parent)
    deadline = time.monotonic() + max(0.0, float(timeout_seconds))
    with display_path_errors(), fs_lock_path.open("a+b") as stream:
        if file_mode is not None and os.name != "nt":
            os.fchmod(stream.fileno(), file_mode)
        while not _try_lock(stream):
            if time.monotonic() >= deadline:
                raise InterProcessLockTimeout(f"timed out waiting for lock: {display_path(fs_lock_path)}")
            time.sleep(max(0.01, float(poll_seconds)))
        try:
            # Windows can lock byte zero past EOF. A competing writer can get
            # PermissionError if it tries to initialize that byte before locking.
            if stream.seek(0, os.SEEK_END) == 0:
                stream.write(b"0")
                stream.flush()
            yield
        finally:
            _unlock(stream)


__all__ = ["InterProcessLockTimeout", "interprocess_lock"]
