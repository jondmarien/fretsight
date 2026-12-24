import os
import subprocess
import sys
from pathlib import Path

import pytest

from fretsight_worker.workspace import Workspace


def test_job_folder_is_removed_even_after_a_crash(tmp_path: Path) -> None:
    workspace = Workspace(tmp_path)
    with pytest.raises(RuntimeError), workspace.job_folder() as folder:
        (folder / "deep").mkdir()
        (folder / "deep" / "file").write_bytes(b"x")
        raise RuntimeError
    assert not folder.exists()
    workspace.close()
    assert list(tmp_path.iterdir()) == []


def test_leftovers_of_dead_workers_are_removed_and_live_ones_kept(tmp_path: Path) -> None:
    code = (
        "import sys, pathlib; from fretsight_worker.workspace import Workspace; "
        "Workspace(pathlib.Path(sys.argv[1])); print('ready', flush=True); sys.stdin.read()"
    )
    other = subprocess.Popen(  # noqa: S603
        [sys.executable, "-c", code, str(tmp_path)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
    )
    assert other.stdout
    assert other.stdin
    assert other.stdout.readline().strip() == b"ready"
    theirs = next(tmp_path.iterdir())

    # Same process id as us but another start time: a reused id must not protect the folder.
    reused = tmp_path / f"worker-{os.getpid()}-1000"
    reused.mkdir()
    unrelated = tmp_path / "something-else"
    unrelated.mkdir()
    Workspace(tmp_path)
    assert theirs.exists()
    assert unrelated.exists()
    assert not reused.exists()

    other.stdin.close()
    other.wait(10)
    other.stdout.close()
    Workspace(tmp_path)
    assert not theirs.exists()
