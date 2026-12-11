import httpx
import pytest

from app.clients.routes_api import RouteResult
from app.services import estimator

ROUTE = (12.97, 79.16, 13.0, 80.17, "VIT", "MAA", None)


class Routes:
    def __init__(self, error: Exception | None = None):
        self.error, self.calls = error, 0

    async def compute(self, *_args):
        self.calls += 1
        if self.error:
            raise self.error
        return RouteResult(135000, 9900, "line", False)


@pytest.fixture(autouse=True)
def clock(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(estimator.time, "monotonic", lambda: now[0])
    monkeypatch.setattr(estimator, "_cache", {})
    monkeypatch.setattr(estimator, "_down_until", 0.0)
    return now


def http_error(status: int) -> httpx.HTTPStatusError:
    return httpx.HTTPStatusError("x", request=httpx.Request("GET", "https://x"), response=httpx.Response(status))


@pytest.mark.parametrize("error", [httpx.ConnectTimeout("slow"), http_error(429), http_error(503)])
async def test_outage_rests_the_provider_then_tries_again(clock, error):
    routes = Routes(error)
    assert (await estimator.estimate_route(routes, *ROUTE)).approximate
    assert (await estimator.estimate_route(routes, *ROUTE)).approximate
    assert routes.calls == 1
    routes.error = None
    clock[0] += estimator.COOLDOWN_S
    assert not (await estimator.estimate_route(routes, *ROUTE)).approximate


async def test_one_bad_request_does_not_rest_the_provider_for_everyone():
    assert (await estimator.estimate_route(Routes(http_error(400)), *ROUTE)).approximate
    assert not (await estimator.estimate_route(Routes(), *ROUTE)).approximate
