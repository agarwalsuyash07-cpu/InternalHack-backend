"""LLM uses (Gemini free tier, Anthropic, Mock): optional alert rewrite and /parse-trip extraction. Failure -> None."""

import json
import logging
from datetime import date
from typing import Protocol

import anthropic
import httpx

from app.config import get_settings
from app.services.trip_parser import TripExtract, rule_parse, system_prompt

log = logging.getLogger("llm")
MAX_CHARS = 140
TIMEOUT_S = 8.0
PARSE_TIMEOUT_S = 20.0
SYSTEM = (
    "Rewrite the push notification body for a student cab-sharing app in a friendly, plain tone. "
    f"Keep every fact, time, number and name unchanged. At most {MAX_CHARS} characters. Reply with the text only."
)


class LLMClient(Protocol):
    async def rewrite(self, title: str, body: str) -> str | None: ...

    async def parse_trip(self, text: str, today: date, places: list[dict]) -> TripExtract | None: ...


class AnthropicLLM:
    def __init__(self, api_key: str, model: str):
        self.client = anthropic.AsyncAnthropic(api_key=api_key)
        self.model = model

    async def rewrite(self, title: str, body: str) -> str | None:
        try:
            msg = await self.client.with_options(timeout=TIMEOUT_S, max_retries=0).messages.create(
                model=self.model,
                max_tokens=1024,
                system=SYSTEM,
                output_config={"effort": "low"},
                messages=[{"role": "user", "content": f"Title: {title}\nBody: {body}"}],
            )
        except anthropic.APIError as e:  # timeouts, connection errors, 4xx/5xx
            log.warning("llm rewrite failed", extra={"data": {"error": type(e).__name__}})
            return None
        if msg.stop_reason != "end_turn":  # refusal / max_tokens: keep the template
            return None
        text = " ".join(b.text for b in msg.content if b.type == "text").strip()
        return text if 0 < len(text) <= MAX_CHARS else None

    async def parse_trip(self, text: str, today: date, places: list[dict]) -> TripExtract | None:
        try:
            msg = await self.client.with_options(timeout=PARSE_TIMEOUT_S, max_retries=0).messages.parse(
                model=self.model,
                max_tokens=4096,
                system=system_prompt(today, places),
                output_config={"effort": "low"},
                messages=[{"role": "user", "content": text}],
                output_format=TripExtract,
            )
        except Exception as e:  # noqa: BLE001 - API errors and schema validation errors both mean "fall back to the form"
            log.warning("llm parse failed", extra={"data": {"error": type(e).__name__}})
            return None
        return msg.parsed_output if msg.stop_reason == "end_turn" else None


def gemini_schema(node):
    """Pydantic JSON schema -> the subset Gemini documents: nullable via a type array, no anyOf/title/default."""
    if isinstance(node, list):
        return [gemini_schema(n) for n in node]
    if not isinstance(node, dict):
        return node
    node = {k: gemini_schema(v) for k, v in node.items() if k not in ("title", "default")}
    if (opts := node.pop("anyOf", None)) is not None:
        real = [o for o in opts if o.get("type") != "null"]
        if len(real) == 1 and len(opts) == 2:
            out = {**node, **real[0], "type": [real[0]["type"], "null"]}
            if "enum" in out:
                out["enum"] = [*out["enum"], None]
            return out
        node["anyOf"] = opts
    return node


def interaction_text(body: dict) -> str | None:
    """Text of the model_output steps of a completed interaction (thought steps carry no text)."""
    if body.get("status") != "completed":
        return None
    parts = [c.get("text", "") for s in body.get("steps") or [] if s.get("type") == "model_output"
             for c in s.get("content") or [] if c.get("type") == "text"]  # fmt: skip
    return "".join(parts) or None


class GeminiLLM:
    """Gemini Interactions API over plain HTTP: https://ai.google.dev/gemini-api/docs/structured-output
    Free tier: Google may use prompts to improve its products, so only trip text and alert text are sent."""

    # Request and reply shape checked live on 2026-12-09 (Api-Revision 2026-05-20).
    URL = "https://generativelanguage.googleapis.com/v1beta/interactions"

    def __init__(self, api_key: str, model: str, http: httpx.AsyncClient | None = None):
        self.model, self.http = model, http or httpx.AsyncClient()
        self.headers = {"x-goog-api-key": api_key, "Api-Revision": "2026-05-20", "Content-Type": "application/json"}

    async def _call(self, prompt: str, limit_s: float, schema: dict | None = None) -> str | None:
        body: dict = {"model": self.model, "input": prompt}
        if schema:
            body["response_format"] = {"type": "text", "mime_type": "application/json", "schema": schema}
        try:
            r = await self.http.post(self.URL, json=body, headers=self.headers, timeout=limit_s)
            r.raise_for_status()
            text = interaction_text(r.json())
        except (httpx.HTTPError, ValueError) as e:  # timeouts, 4xx/5xx (429 = free quota used up), bad JSON
            log.warning("gemini call failed", extra={"data": {"error": type(e).__name__}})
            return None
        return text.strip() if isinstance(text, str) and text.strip() else None

    async def rewrite(self, title: str, body: str) -> str | None:
        text = await self._call(f"{SYSTEM}\n\nTitle: {title}\nBody: {body}", TIMEOUT_S)
        return text if text and len(text) <= MAX_CHARS else None

    async def parse_trip(self, text: str, today: date, places: list[dict]) -> TripExtract | None:
        prompt = f"{system_prompt(today, places)}\nReply with JSON only.\n\nMessage: {json.dumps(text)}"
        out = await self._call(prompt, PARSE_TIMEOUT_S, gemini_schema(TripExtract.model_json_schema()))
        try:
            return TripExtract.model_validate_json(out) if out else None
        except ValueError:
            log.warning("gemini parse invalid", extra={"data": {"error": "schema"}})
            return None


class MockLLM:
    async def rewrite(self, title: str, body: str) -> str | None:
        return None

    async def parse_trip(self, text: str, today: date, places: list[dict]) -> TripExtract | None:
        return rule_parse(text, today, places)


_client: LLMClient | None = None


def get_llm() -> LLMClient:
    global _client
    if _client is None:
        s = get_settings()
        if not s.llm_api_key or s.llm_provider == "mock":
            _client = MockLLM()
        else:
            _client = (GeminiLLM if s.llm_provider == "gemini" else AnthropicLLM)(s.llm_api_key, s.llm_model)
    return _client
