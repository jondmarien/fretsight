"""Open PyTorch checkpoints without letting them run code."""

# ruff: noqa: PLC0415 - torch takes seconds to import and is absent in fixture mode

from __future__ import annotations

import codecs
import pickle
import zipfile
from pathlib import Path
from types import ModuleType
from typing import Any

import numpy as np

# Exactly what a plain state dict needs. Storage classes are resolved by torch itself, by name.
_ALLOWED = {
    ("collections", "OrderedDict"),
    ("torch._utils", "_rebuild_tensor_v2"),
}


class _AllowListUnpickler(pickle.Unpickler):
    def find_class(self, module: str, name: str) -> Any:
        if (module, name) not in _ALLOWED:
            raise pickle.UnpicklingError(f"Checkpoint asks for {module}.{name}, which is blocked")
        return super().find_class(module, name)


def _allow_list_pickle() -> ModuleType:
    """The parts of the `pickle` module that `torch.load` uses, bound to the strict unpickler."""
    module = ModuleType("fretsight_allow_list_pickle")
    vars(module).update(
        Unpickler=_AllowListUnpickler,
        UnpicklingError=pickle.UnpicklingError,
        load=lambda file, **options: _AllowListUnpickler(file, **options).load(),
    )
    return module


def _array_types() -> list[Any]:
    """What a pickled array of numbers is made of. None of it can run code from the file."""
    # Older numpy wrote its private module under another name.
    rebuild = np.array(0).__reduce__()[0]
    return [
        (rebuild, "numpy.core.multiarray._reconstruct"),
        (rebuild, "numpy._core.multiarray._reconstruct"),
        np.ndarray,
        np.dtype,
        codecs.encode,
        *(type(np.dtype(name)) for name in ("float32", "float64", "int32", "int64")),
    ]


def load_checkpoint(path: Path, *, arrays: bool = False) -> dict[str, Any]:
    """Load a checkpoint onto the CPU. Raises `pickle.UnpicklingError` for anything but tensors.

    `arrays` also allows plain numpy arrays, which some training code leaves next to the weights.
    """
    import torch

    if zipfile.is_zipfile(path):
        with torch.serialization.safe_globals(_array_types() if arrays else []):
            return torch.load(path, map_location="cpu", weights_only=True)
    # torch's own weights_only mode refuses files from before PyTorch 1.6, so bring an allow-list.
    return torch.load(
        path, map_location="cpu", weights_only=False, pickle_module=_allow_list_pickle()
    )
