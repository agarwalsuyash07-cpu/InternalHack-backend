from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)  # no `with`: lifespan (DB pool) is not started; preflights never reach a route


def preflight(origin: str):
    return client.options(
        "/search",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type",
        },
    )


def test_web_harness_origin_allowed():
    r = preflight("http://localhost:8081")
    assert r.status_code == 200
    assert r.headers["access-control-allow-origin"] == "http://localhost:8081"


def test_other_origin_refused():
    assert "access-control-allow-origin" not in preflight("https://evil.example").headers
