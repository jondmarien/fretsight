from __future__ import annotations

import collections
import pickle
from pathlib import Path

import pytest

from fretsight_worker.models.safe_load import _allow_list_pickle


class Exploit:
    def __init__(self, marker: Path) -> None:
        self.marker = marker

    def __reduce__(self):
        return Path.touch, (self.marker,)


def test_checkpoints_cannot_run_code(tmp_path: Path) -> None:
    marker, path = tmp_path / "ran", tmp_path / "bad.sdict"
    path.write_bytes(pickle.dumps({"net": Exploit(marker)}))
    with path.open("rb") as file, pytest.raises(pickle.UnpicklingError, match="blocked"):
        _allow_list_pickle().load(file)
    assert not marker.exists()


def test_plain_containers_load(tmp_path: Path) -> None:
    value = collections.OrderedDict(counter=3, net={"weight": [1.0, 2.0]})
    path = tmp_path / "good.sdict"
    path.write_bytes(pickle.dumps(value))
    with path.open("rb") as file:
        assert _allow_list_pickle().load(file) == value
