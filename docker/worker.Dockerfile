# Audio worker. Build with --build-arg DEVICE=cuda for an NVIDIA image. The ready-made images are built
# with YOUTUBE= (empty): yt-dlp brings a package under the GPL, and downloads are off anyway.
FROM ghcr.io/astral-sh/uv:0.11-python3.12-trixie-slim
ARG DEVICE=cpu
ARG YOUTUBE=youtube
LABEL org.opencontainers.image.source=https://github.com/jondmarien/Plucksight \
      org.opencontainers.image.description="Plucksight, the worker that turns a recording into a tab" \
      org.opencontainers.image.licenses=PolyForm-Noncommercial-1.0.0
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/* \
 && { echo "Programs from Debian in this image, some of them under the GPL, with the exact version of their"; \
      echo "source code. Get it from https://snapshot.debian.org/package/NAME/VERSION/"; echo; \
      dpkg-query -W -f '${source:Package} ${source:Version}\n' | sort -u; } > /usr/share/doc/SOURCES.txt \
 && useradd --create-home --uid 10001 worker && install -d -o worker -g worker /models
WORKDIR /app/apps/worker
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never HF_HOME=/models/hf TORCH_HOME=/models/torch \
    XDG_CACHE_HOME=/models/cache PYTHONUNBUFFERED=1
COPY apps/worker/pyproject.toml apps/worker/uv.lock apps/worker/.python-version ./
RUN uv sync --frozen --no-dev --no-install-project --extra $DEVICE ${YOUTUBE:+--extra $YOUTUBE}
COPY apps/worker .
COPY fixtures /app/fixtures
COPY LICENSE /app/LICENSE
RUN uv sync --frozen --no-dev --extra $DEVICE ${YOUTUBE:+--extra $YOUTUBE}
USER worker
VOLUME /models
CMD [".venv/bin/fretsight-worker"]
