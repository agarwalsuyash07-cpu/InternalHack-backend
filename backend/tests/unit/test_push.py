import httpx

from app.clients import expo_push


async def test_every_batch_waits_for_its_turn(monkeypatch):
    log: list = []

    class Pace:
        async def wait(self, n):
            log.append(n)

    def handler(r: httpx.Request) -> httpx.Response:
        log.append("sent")
        return httpx.Response(200, json={"data": []})

    monkeypatch.setattr(expo_push, "PACE", Pace())
    client = expo_push.ExpoPushClient(http=httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    await client.send([{"to": str(i)} for i in range(130)])
    assert log == [100, "sent", 30, "sent"]
