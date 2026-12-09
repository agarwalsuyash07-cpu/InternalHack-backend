"""Structured JSON logs with request_id / job_id / run_id from context vars. Never log tokens, phones or UPI IDs."""

import json
import logging
import re
import sys
from contextvars import ContextVar
from datetime import UTC, datetime

request_id: ContextVar[str | None] = ContextVar("request_id", default=None)
job_id: ContextVar[int | None] = ContextVar("job_id", default=None)
run_id: ContextVar[str | None] = ContextVar("run_id", default=None)


# Last line of defence: whatever slips into a log line, these never leave the process.
SCRUB = [
    (re.compile(r"ExponentPushToken\[[^\]]*\]"), "ExponentPushToken[***]"),
    # API keys sent as query params (TomTom, AviationStack) appear in httpx error messages.
    (re.compile(r"([?&](?:key|apikey|api_key|access_key)=)[^&\s'\"]+"), r"\1***"),
    (re.compile(r"eyJ[\w-]+\.[\w-]+\.[\w-]+"), "<jwt>"),
    (re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)*"), "<email/upi>"),
    (re.compile(r"(?<![\w-])(?:\+?91[\s-]?)?[6-9]\d{9}(?![\w-])"), "<phone>"),
]


def scrub(s: str) -> str:
    for pat, rep in SCRUB:
        s = pat.sub(rep, s)
    return s


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        out = {
            "ts": datetime.now(UTC).isoformat(timespec="milliseconds"),
            "level": record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
        }
        for k, var in (("request_id", request_id), ("job_id", job_id), ("run_id", run_id)):
            if (v := var.get()) is not None:
                out[k] = v
        if isinstance(extra := getattr(record, "data", None), dict):
            out.update(extra)
        if record.exc_info:
            out["exc"] = self.formatException(record.exc_info)
        return scrub(json.dumps(out, default=str))


def setup_logging(level: str = "INFO") -> None:
    h = logging.StreamHandler(sys.stdout)
    h.setFormatter(JsonFormatter())
    root = logging.getLogger()
    root.handlers[:] = [h]
    root.setLevel(level)
    logging.getLogger("httpx").setLevel("WARNING")  # httpx logs full URLs (may carry keys)
