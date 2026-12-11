"""Expo push (Real + Mock). https://docs.expo.dev/push-notifications/sending-notifications/"""

from typing import Protocol

import httpx

from app.config import get_settings
from app.ratelimit import Pace

BASE = "https://exp.host/--/api/v2/push"
BATCH = 100
PACE = Pace(500)  # notifications; Expo refuses more than 600 a second


class PushClient(Protocol):
    async def send(self, messages: list[dict]) -> list[dict]: ...  # one ticket per message, same order

    async def receipts(self, ids: list[str]) -> dict[str, dict]: ...


class ExpoPushClient:
    def __init__(self, access_token: str = "", http: httpx.AsyncClient | None = None):
        self.http = http or httpx.AsyncClient(timeout=15)
        self.headers = {"Accept": "application/json", "Content-Type": "application/json"}
        if access_token:  # only needed when "enhanced push security" is on
            self.headers["Authorization"] = f"Bearer {access_token}"

    async def send(self, messages: list[dict]) -> list[dict]:
        tickets: list[dict] = []
        for i in range(0, len(messages), BATCH):
            batch = messages[i : i + BATCH]
            await PACE.wait(len(batch))
            r = await self.http.post(f"{BASE}/send", json=batch, headers=self.headers)
            r.raise_for_status()
            tickets.extend(r.json().get("data") or [])
        return tickets

    async def receipts(self, ids: list[str]) -> dict[str, dict]:
        out: dict[str, dict] = {}
        for i in range(0, len(ids), 1000):
            r = await self.http.post(f"{BASE}/getReceipts", json={"ids": ids[i : i + 1000]}, headers=self.headers)
            r.raise_for_status()
            out.update(r.json().get("data") or {})
        return out


class MockPushClient:
    """Records messages; tokens containing 'dead' come back DeviceNotRegistered."""

    def __init__(self):
        self.sent: list[dict] = []

    async def send(self, messages: list[dict]) -> list[dict]:
        self.sent.extend(messages)
        return [
            {"status": "error", "details": {"error": "DeviceNotRegistered"}}
            if "dead" in m["to"]
            else {"status": "ok", "id": f"t{len(self.sent)}-{i}"}
            for i, m in enumerate(messages)
        ]

    async def receipts(self, ids: list[str]) -> dict[str, dict]:
        return {i: {"status": "ok"} for i in ids}


_client: PushClient | None = None


def get_push_client() -> PushClient:
    global _client
    if _client is None:
        s = get_settings()
        _client = ExpoPushClient(s.expo_access_token) if s.push_provider == "real" else MockPushClient()
    return _client
