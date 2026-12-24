from __future__ import annotations

import errno

import pytest

from fretsight_worker.models.loading import Lazy, downloading, loading
from fretsight_worker.types import JobCancelled, StageError


def windows_error(number: int) -> OSError:
    error = OSError(errno.EINVAL, "[WinError] in C:\\Users\\someone\\torch\\lib\\c10.dll")
    error.winerror = number
    return error


def explain(error: BaseException, *, in_download: bool = False) -> StageError:
    with pytest.raises(StageError) as caught, loading("the beat model"):
        if in_download:
            with downloading():
                raise error
        raise error
    assert caught.value.code == "analysis_failed"
    assert "the beat model" in caught.value.message
    return caught.value


@pytest.mark.parametrize(
    "error", [ConnectionError("https://example.invalid/?token=abc"), ValueError(), RuntimeError()]
)
def test_a_failed_download_blames_the_connection_and_is_retried(error: Exception) -> None:
    result = explain(error, in_download=True)
    assert "internet connection" in result.message
    assert "token" not in result.message
    assert result.retryable


def test_a_full_disk_is_named() -> None:
    result = explain(OSError(errno.ENOSPC, "No space left on device"), in_download=True)
    assert "disk space" in result.message
    assert not result.retryable


def test_missing_packages_are_named_even_when_the_downloader_is_the_missing_one() -> None:
    error = ModuleNotFoundError("No module named 'huggingface_hub'")
    for in_download in (True, False):
        result = explain(error, in_download=in_download)
        assert "Install its model packages" in result.message
        assert not result.retryable


@pytest.mark.parametrize(
    "error",
    [
        ImportError("libcudnn.so.9: cannot open shared object file: No such file or directory"),
        OSError("sndfile library not found using ctypes.util.find_library"),
        windows_error(126),
        windows_error(1114),
    ],
)
def test_a_missing_shared_library_is_not_a_download_problem(error: Exception) -> None:
    result = explain(error)
    assert "system library" in result.message
    assert "internet" not in result.message
    assert "someone" not in result.message
    assert not result.retryable


@pytest.mark.parametrize(
    "error",
    [
        ValueError("model.onnx cannot be loaded"),
        KeyError("state_dict"),
        PermissionError(errno.EACCES, "Permission denied", "/home/someone/model"),
    ],
)
def test_weights_that_do_not_open_are_not_a_download_problem(error: Exception) -> None:
    result = explain(error)
    assert "could not open" in result.message
    assert "someone" not in result.message
    assert not result.retryable


def test_running_out_of_memory_is_named() -> None:
    for error in (MemoryError(), RuntimeError("DefaultCPUAllocator: can't allocate memory")):
        assert "ran out of memory" in explain(error).message


def test_cancelling_a_download_stays_a_cancellation() -> None:
    with pytest.raises(JobCancelled), loading("the beat model"), downloading():
        raise JobCancelled


def test_forgetting_loads_a_fresh_copy() -> None:
    copies = iter(range(9))
    lazy = Lazy(lambda: next(copies), "numbers")
    assert (lazy.get(), lazy.get()) == (0, 0)
    lazy.forget()
    assert lazy.get() == 1
