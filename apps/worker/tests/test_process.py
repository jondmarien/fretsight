import os
import subprocess
import sys
import time
from pathlib import Path

import psutil
import pytest

from fretsight_worker import guard
from fretsight_worker.process import ProcessTimeout, run

PYTHON = sys.executable

SPAWN_GRANDCHILD = """
import pathlib, subprocess, sys, time
child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
pathlib.Path(sys.argv[1]).write_text(str(child.pid), encoding="utf-8")
time.sleep(60)
"""


def wait_for(condition, seconds: float = 10) -> bool:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if condition():
            return True
        time.sleep(0.05)
    return False


def is_running(pid: int) -> bool:
    try:
        return psutil.Process(pid).status() != psutil.STATUS_ZOMBIE
    except psutil.NoSuchProcess:
        return False


def read_pid(path: Path) -> int:
    assert wait_for(lambda: path.exists() and path.read_text(encoding="utf-8"))
    return int(path.read_text(encoding="utf-8"))


def test_returns_exit_code_and_both_streams() -> None:
    code = "import sys; print('héllo'); print('oops', file=sys.stderr); sys.exit(3)"
    result = run([PYTHON, "-c", code], timeout=20)
    assert (result.returncode, result.stdout.strip(), result.stderr.strip()) == (3, "héllo", "oops")


def test_arguments_are_never_read_by_a_shell(tmp_path: Path) -> None:
    hostile = "a b\"c'; echo $HOME %PATH% & | > x"
    result = run(
        [PYTHON, "-c", "import sys; print(sys.argv[1])", hostile], timeout=20, cwd=tmp_path
    )
    assert result.stdout.rstrip("\r\n") == hostile
    assert list(tmp_path.iterdir()) == []


def test_reports_a_missing_command() -> None:
    assert run(["no-such-program-here"], timeout=20).returncode == 127


def test_output_is_bounded_to_the_start_of_stdout_and_the_end_of_stderr() -> None:
    code = (
        "import sys\n"
        "sys.stdout.write('first' + 'x' * 5_000_000)\n"
        "sys.stderr.write('y' * 5_000_000 + 'last')"
    )
    result = run([PYTHON, "-c", code], timeout=30, output_limit=1000)
    assert (len(result.stdout), len(result.stderr)) == (1000, 1000)
    assert result.stdout.startswith("first")
    assert result.stderr.endswith("last")


def test_timeout_kills_the_whole_tree(tmp_path: Path) -> None:
    pid_file = tmp_path / "pid"
    with pytest.raises(ProcessTimeout):
        run([PYTHON, "-c", SPAWN_GRANDCHILD, pid_file], timeout=5)
    assert wait_for(lambda: not is_running(read_pid(pid_file)))


def test_check_can_stop_the_command(tmp_path: Path) -> None:
    pid_file = tmp_path / "pid"

    class Stop(Exception):
        pass

    def check() -> None:
        if pid_file.exists():
            raise Stop

    started = time.monotonic()
    with pytest.raises(Stop):
        run([PYTHON, "-c", SPAWN_GRANDCHILD, pid_file], timeout=60, check=check)
    assert time.monotonic() - started < 20
    assert wait_for(lambda: not is_running(read_pid(pid_file)))


def test_the_guard_is_never_killed_while_it_starts_the_command(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """That left the command running with nobody watching it, about once in 70 cancels."""
    killed: list[int] = []
    monkeypatch.setattr(guard, "kill_tree", killed.append)

    class Stop(Exception):
        pass

    def check() -> None:
        raise Stop

    with pytest.raises(Stop):  # before the guard has started anything
        run([PYTHON, "-c", SPAWN_GRANDCHILD, tmp_path / "pid"], timeout=60, check=check)
    assert killed == []


def test_children_die_when_the_worker_is_killed(tmp_path: Path) -> None:
    pid_file = tmp_path / "pid"
    worker_code = (
        "import sys; from fretsight_worker.process import run; "
        "run([sys.executable, '-c', *sys.argv[1:]], timeout=60)"
    )
    worker = subprocess.Popen([PYTHON, "-c", worker_code, SPAWN_GRANDCHILD, str(pid_file)])  # noqa: S603
    grandchild = read_pid(pid_file)
    assert is_running(grandchild)
    worker.kill()
    worker.wait()
    assert wait_for(lambda: not is_running(grandchild))


def test_credentials_are_not_passed_on(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("WORKER_TOKEN", "hidden")
    monkeypatch.setenv("SOME_API_KEY", "hidden")
    monkeypatch.setenv("HTTPS_PROXY", os.environ.get("HTTPS_PROXY", "http://proxy.test"))
    result = run([PYTHON, "-c", "import os; print(sorted(os.environ))"], timeout=20)
    assert "WORKER_TOKEN" not in result.stdout
    assert "SOME_API_KEY" not in result.stdout
    assert "HTTPS_PROXY" in result.stdout


def test_temporary_files_stay_in_the_folder_of_the_job(tmp_path: Path) -> None:
    script = "import tempfile; print(tempfile.gettempdir())"
    result = run([PYTHON, "-I", "-c", script], timeout=30, cwd=tmp_path)
    assert Path(result.stdout.strip()).samefile(tmp_path)
