FROM python:3.12.12-slim

COPY --from=ghcr.io/astral-sh/uv:0.11.4 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_NO_DEV=1 PYTHONUNBUFFERED=1
WORKDIR /app

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-install-project

COPY app ./app
COPY scripts ./scripts
RUN useradd -r -u 10001 worker
USER worker

ENV PATH="/app/.venv/bin:$PATH" PORT=8000
# Railway sends SIGTERM; uvicorn runs lifespan shutdown so in-flight jobs finish.
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT} --timeout-graceful-shutdown 25 --no-access-log"]
