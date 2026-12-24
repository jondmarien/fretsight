"""Optional GPU separation on Modal. Deploy with `modal deploy modal_app.py` from this folder.

The worker finds it by name when its separator is set to `modal`. Audio arrives and leaves as FLAC
bytes in memory, and nothing is logged or stored.
"""

import modal  # ty: ignore[import-not-found] - an optional extra

from fretsight_worker.models.modal_separator import APP_NAME


def download_weights() -> None:
    from fretsight_worker.models.demucs import load_htdemucs  # noqa: PLC0415 - exists in the image

    load_htdemucs()


image = (
    modal.Image.debian_slim(python_version="3.12")
    .uv_pip_install(
        "demucs==4.1.0",
        "huggingface-hub",
        "numpy",
        "pydantic",
        "safetensors",
        "soundfile",
        "torch==2.16.0",
    )
    .add_local_python_source("fretsight_worker", copy=True)
    .run_function(download_weights)
    # The weights are in the image now, so a cold start never waits for Hugging Face.
    .env({"HF_HUB_OFFLINE": "1"})
)

app = modal.App(APP_NAME, image=image)


@app.cls(
    gpu="L4",
    timeout=600,
    scaledown_window=10,
    max_containers=2,
    # Plain bytes only, so neither side ever unpickles what the other sends.
    allow_pickle=False,
)
class GuitarSeparator:
    @modal.enter()
    def load(self) -> None:
        from fretsight_worker.models.demucs import load_htdemucs  # noqa: PLC0415

        self.model = load_htdemucs()
        self.model.move_to("cuda")

    @modal.method()
    def separate(self, flac: bytes) -> dict[str, bytes]:
        from fretsight_worker.models.demucs import separate_mix  # noqa: PLC0415
        from fretsight_worker.models.modal_separator import (  # noqa: PLC0415
            MAX_FRAMES,
            decode_flac,
            encode_flac,
        )

        stems = separate_mix(self.model, decode_flac(flac, MAX_FRAMES), lambda _: None)
        return {name: encode_flac(samples) for name, samples in stems.items()}
