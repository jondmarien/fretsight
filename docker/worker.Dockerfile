# Audio worker. Build with --build-arg DEVICE=cuda for an NVIDIA image.
FROM ghcr.io/astral-sh/uv:0.11-python3.12-trixie-slim
ARG DEVICE=cpu
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 10001 worker && install -d -o worker -g worker /models
WORKDIR /app/apps/worker
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never HF_HOME=/models/hf TORCH_HOME=/models/torch \
    XDG_CACHE_HOME=/models/cache PYTHONUNBUFFERED=1
COPY apps/worker/pyproject.toml apps/worker/uv.lock apps/worker/.python-version ./
RUN uv sync --frozen --no-dev --no-install-project --extra $DEVICE --extra youtube
COPY apps/worker .
COPY fixtures /app/fixtures
COPY LICENSE /app/LICENSE
RUN uv sync --frozen --no-dev --extra $DEVICE --extra youtube
USER worker
VOLUME /models
CMD [".venv/bin/fretsight-worker"]
