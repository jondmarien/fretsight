"""Open PyTorch checkpoints without letting them run code."""

# ruff: noqa: PLC0415 - torch takes seconds to import and is absent in fixture mode

from __future__ import annotations

import pickle
import zipfile
from pathlib import Path
from types import ModuleType
from typing import Any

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


def load_checkpoint(path: Path) -> dict[str, Any]:
    """Load a checkpoint onto the CPU. Raises `pickle.UnpicklingError` for anything but tensors."""
    import torch

    if zipfile.is_zipfile(path):
        return torch.load(path, map_location="cpu", weights_only=True)
    # torch's own weights_only mode refuses files from before PyTorch 1.6, so bring an allow-list.
    return torch.load(
        path, map_location="cpu", weights_only=False, pickle_module=_allow_list_pickle()
    )
