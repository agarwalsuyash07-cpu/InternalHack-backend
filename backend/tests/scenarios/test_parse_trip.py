"""/parse-trip over ASGI with the local DB's places; the mock LLM is the rule parser."""

import httpx
import pytest

from app import ratelimit
from app.api import parse_trip
from app.auth import User, current_user
from app.clients import llm
from app.main import app

pytestmark = pytest.mark.db


@pytest.fixture
async def api(db_pool, monkeypatch):
    monkeypatch.setattr(parse_trip, "get_pool", lambda: db_pool)
    monkeypatch.setattr(llm, "_client", llm.MockLLM())
    ratelimit._calls.clear()
    app.dependency_overrides[current_user] = lambda: User("00000000-0000-0000-0000-000000000001", None)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
        yield c
    app.dependency_overrides.clear()


async def test_complete_text_gives_draft(api):
    r = await api.post("/parse-trip", json={"text": "VIT to Chennai airport tomorrow, flight 6E 5123 at 6:30 pm, 2 bags"})
    assert r.status_code == 200, r.text
    d = r.json()["draft"]
    assert (d["direction"], d["origin_label"], d["dest_label"]) == ("to_hub", "VIT Vellore (Main Gate)", "Chennai Airport")
    assert (d["travel_type"], d["travel_no"], d["time"], d["bags"]) == ("flight", "6E 5123", "18:30", 2)
    assert d["scheduled_time"].endswith("18:30:00+05:30")


async def test_incomplete_text_gives_422_with_partial(api):
    r = await api.post("/parse-trip", json={"text": "katpadi to campus, train 12608"})
    assert r.status_code == 422
    body = r.json()
    d = body["draft"]
    assert (d["direction"], d["travel_no"], d["scheduled_time"]) == ("from_hub", "12608", None)  # no date/time yet
    assert set(body["missing"]) == {"travel_date", "time"}


async def test_llm_failure_falls_back_to_rule_partial(api, monkeypatch):
    class Broken:
        async def parse_trip(self, *a):
            return None

    monkeypatch.setattr(llm, "_client", Broken())
    monkeypatch.setattr(parse_trip, "get_llm", lambda: Broken())
    r = await api.post("/parse-trip", json={"text": "VIT to MAA today 9:00"})
    assert r.status_code == 422 and r.json()["draft"]["origin_label"].startswith("VIT")


async def test_rate_limit(api):
    codes = [(await api.post("/parse-trip", json={"text": "vit to maa"})).status_code for _ in range(11)]
    assert codes[:10] == [422] * 10 and codes[10] == 429
