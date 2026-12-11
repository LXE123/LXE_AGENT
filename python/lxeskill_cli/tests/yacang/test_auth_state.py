from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import subprocess
import sys

import pytest

from services.yacang.auth_state import YacangAuthState
from services.yacang.contracts import Credentials
from services.yacang.errors import YacangError
from shared.workspace import activate_project_workspace
from shared.filesystem import filesystem_path, path_exists, read_bytes


@pytest.fixture
def env(tmp_path, monkeypatch):
    with monkeypatch.context() as environment:
        environment.setenv('LXE_DATA_ROOT', str(tmp_path / 'state'))
        environment.setenv('LXE_WORKSPACE_ROOT', str(tmp_path / 'workspace'))
        environment.setenv('LXE_YACANG_MOBILE', 'test-mobile')
        environment.setenv('LXE_YACANG_PASSWORD', 'test-password')
        activate_project_workspace()
        yield
    activate_project_workspace()


def test_session_is_private_persistent_and_clearable_across_processes(env):
    auth = YacangAuthState(Credentials.from_environment())
    auth.save_session('private-token')
    assert auth.session() == 'private-token'
    script = "from services.yacang.auth_state import YacangAuthState; from services.yacang.contracts import Credentials; assert YacangAuthState(Credentials.from_environment()).session() == 'private-token'"
    child = subprocess.run([sys.executable, '-c', script], capture_output=True, text=True)
    assert child.returncode == 0, child.stderr
    if os.name != 'nt':
        assert auth.session_path.stat().st_mode & 0o777 == 0o600
    old = YacangAuthState(Credentials('test-mobile', 'old-password'))
    assert old.status()['status'] == 'missing'
    assert auth.session() == 'private-token'
    challenge = auth.prepare('private-key', b'test-image')
    auth.clear()
    assert auth.status()['status'] == 'missing'
    assert not path_exists(challenge['image_path'])
    with pytest.raises(YacangError) as caught:
        auth.consume(challenge['challenge_id'])
    assert caught.value.code == 'challenge_unavailable'


def test_failed_publication_preserves_destination_and_cleans_temporary_files(env):
    auth = YacangAuthState(Credentials.from_environment())
    auth.save_session('old-token')
    session = filesystem_path(auth.session_path)
    session.unlink()
    session.mkdir()
    root = filesystem_path(auth.root)
    before = set(root.iterdir())
    with pytest.raises(OSError):
        auth.save_session('new-token')
    assert session.is_dir()
    assert set(root.iterdir()) == before


def test_concurrent_challenge_consumers_only_one_succeeds(env):
    auth = YacangAuthState(Credentials.from_environment())
    challenge = auth.prepare('private-key', b'test-image')

    def consume():
        try:
            return auth.consume(challenge['challenge_id'])[0]
        except YacangError as exc:
            return exc.code

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(lambda _: consume(), range(2))) == ['challenge_unavailable', 'private-key']


def test_long_path_session_and_challenge_lifecycle(env, long_dir, monkeypatch):
    from shared import workspace

    monkeypatch.setenv("LXE_DATA_ROOT", str(long_dir))
    monkeypatch.setattr(workspace, "_artifact_root", filesystem_path(long_dir / "artifacts"))
    auth = YacangAuthState(Credentials.from_environment())
    auth.save_session("private-token")
    assert auth.session() == "private-token"
    challenge = auth.prepare("private-key", b"test-image")
    path = challenge["image_path"]
    assert path.startswith(str(long_dir)) and read_bytes(path) == b"test-image"
    if os.name != "nt":
        assert filesystem_path(path).stat().st_mode & 0o777 == 0o600
        assert filesystem_path(auth.root).stat().st_mode & 0o777 == 0o700
    assert auth.consume(challenge["challenge_id"]) == ("private-key", "")
    assert not path_exists(path)
    auth.clear()
    assert auth.status()["status"] == "missing"


def test_write_and_cleanup_failures_preserve_global_error(env, monkeypatch):
    auth = YacangAuthState(Credentials.from_environment())
    auth.save_session("previous-token")
    write_error = OSError("publication denied")
    unlink = Path.unlink

    def fail_replace(*args):
        raise write_error

    def fail_cleanup(path, **kwargs):
        if path.suffix == ".tmp":
            raise PermissionError("temporary file is locked")
        return unlink(path, **kwargs)

    with monkeypatch.context() as fault:
        fault.setattr(os, "replace", fail_replace)
        fault.setattr(Path, "unlink", fail_cleanup)
        with pytest.raises(YacangError) as caught:
            auth.save_session("new-token")
    assert caught.value.code == "auth_state_unavailable" and caught.value.scope == "global"
    assert caught.value.__cause__ is write_error
    assert "OSError: publication denied" in str(caught.value)
    assert "PermissionError: temporary file is locked" in str(caught.value)
    assert auth.session() == "previous-token"
