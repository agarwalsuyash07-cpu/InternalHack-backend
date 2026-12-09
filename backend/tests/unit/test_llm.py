import json
from datetime import date

import httpx

from app.clients.llm import GeminiLLM, gemini_schema
from app.services.trip_parser import TripExtract

PLACES = [
    {"cluster_key": "VIT", "label": "VIT Vellore", "kind": "campus"},
    {"cluster_key": "MAA", "label": "Chennai Airport", "kind": "airport"},
]


def done(text: str) -> dict:
    """Shape of a completed Interactions API reply, as returned live on 2026-12-09."""
    return {"status": "completed", "steps": [{"type": "thought", "signature": "x"},
            {"type": "model_output", "content": [{"type": "text", "text": text}]}]}  # fmt: skip


def gemini(handler) -> tuple[GeminiLLM, list]:
    seen = []

    def h(req: httpx.Request):
        seen.append(req)
        return handler(req)

    return GeminiLLM("key", "gemini-3.5-flash-lite", httpx.AsyncClient(transport=httpx.MockTransport(h))), seen


async def test_parse_trip_sends_schema_and_validates_reply():
    reply = {"origin": "VIT", "destination": "MAA", "date": "2026-12-10", "time": "18:30", "travel_type": None}
    llm, seen = gemini(lambda r: httpx.Response(200, json=done(json.dumps(reply))))
    x = await llm.parse_trip("vit to airport tomorrow 6:30pm", date(2026, 12, 9), PLACES)
    assert (x.origin, x.destination, x.date, x.time) == ("VIT", "MAA", date(2026, 12, 10), "18:30")
    body = json.loads(seen[0].content)
    assert seen[0].headers["x-goog-api-key"] == "key" and body["model"] == "gemini-3.5-flash-lite"
    assert body["response_format"]["mime_type"] == "application/json" and "VIT: VIT Vellore" in body["input"]


async def test_failures_return_none():
    for resp in (
        httpx.Response(429, json={}),
        httpx.Response(200, json=done("not json")),
        httpx.Response(200, json={}),
        httpx.Response(200, json={**done("{}"), "status": "failed"}),
    ):
        llm, _ = gemini(lambda r, resp=resp: resp)
        assert await llm.parse_trip("x", date(2026, 12, 9), PLACES) is None


async def test_rewrite_keeps_template_when_too_long():
    llm, _ = gemini(lambda r: httpx.Response(200, json=done("x" * 141)))
    assert await llm.rewrite("t", "b") is None
    llm, _ = gemini(lambda r: httpx.Response(200, json=done(" Pickup now 19:10. ")))
    assert await llm.rewrite("t", "b") == "Pickup now 19:10."


def test_schema_is_gemini_subset():
    s = json.dumps(gemini_schema(TripExtract.model_json_schema()))
    assert "anyOf" not in s and '"title"' not in s
    assert gemini_schema(TripExtract.model_json_schema())["properties"]["vehicle"]["enum"][-1] is None
