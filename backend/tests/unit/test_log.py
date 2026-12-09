import json
import logging

from app.log import JsonFormatter, scrub


def test_scrub_secrets_and_pii():
    s = scrub(
        "token ExponentPushToken[abc123] jwt eyJhbGc.eyJzdWIi.sig upi asha@oksbi mail a.b@vitstudent.ac.in "
        "phone +91 9876543210 bare 9876543210"
    )
    assert "abc123" not in s and "eyJzdWIi" not in s and "oksbi" not in s and "vitstudent" not in s
    assert "9876543210" not in s and s.count("<phone>") == 2


def test_scrub_leaves_ids_and_train_numbers():
    s = "trip 1a73c829-4a1b-411b-9838-9876543210ab train 12608 delay 35"
    assert scrub(s) == s


def test_formatter_scrubs_extra_data():
    rec = logging.LogRecord("x", logging.INFO, __file__, 1, "sent", None, None)
    rec.data = {"to": "ExponentPushToken[secret]"}
    assert "secret" not in json.loads(JsonFormatter().format(rec))["to"]


def test_scrub_api_key_query_params():
    url = "https://api.tomtom.com/routing/1/calculateRoute/1,2:3,4/json?key=AbC123xyz&travelMode=car"
    assert scrub(f"Client error '401' for url '{url}'") == (
        "Client error '401' for url 'https://api.tomtom.com/routing/1/calculateRoute/1,2:3,4/json?key=***&travelMode=car'"
    )
    assert scrub("GET /x?access_key=s3cr3t") == "GET /x?access_key=***"
