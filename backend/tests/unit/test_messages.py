from datetime import UTC, datetime

from app.templates.messages import ALERT_TYPES, TEMPLATES, ist_hhmm, render


def test_every_alert_type_renders_without_params():
    for t in ALERT_TYPES:
        title, body = render(t, {})
        assert title and body


def test_schedule_change_text():
    t, b = render("schedule_change", {"reason": "Train 12608 delayed 35 min", "old": "18:30", "new": "19:10"})
    assert t == "Pickup moved to 19:10"
    assert b == "Train 12608 delayed 35 min → pickup moved 18:30 → 19:10."


def test_variants():
    assert render("regroup", {"variant": "no_match", "reason": "x", "route": "MAS → VIT"})[0] == "Your trip can't wait"
    assert render("payment", {"state": "confirmed", "amount": 500})[1] == "The host confirmed your ₹500 payment."
    assert render("join_request", {"auto_approved": True, "name": "Asha", "route": "VIT → MAA"})[0] == "Asha joined VIT → MAA"
    assert "Per head is now ₹700–800." in render("member_left", {"per_head_low": 700, "per_head_high": 800})[1]
    assert render("settle_up", {"variant": "tick", "route": "VIT → MAA"})[0] == "Trip done: settle up"


def test_unknown_variant_falls_back():
    assert render("approved", {"variant": "nope"})[0] == "You're in!"


def test_ist_formatting():
    assert ist_hhmm(datetime(2026, 12, 10, 13, 0, tzinfo=UTC)) == "18:30"
    assert ist_hhmm("2026-12-10T13:40:00Z") == "19:10"
    assert ist_hhmm(None) == ""


def test_templates_cover_alert_types():
    assert {k.split(".")[0] for k in TEMPLATES} == set(ALERT_TYPES)


def test_removed_variant():
    assert render("declined", {"variant": "removed", "route": "VIT → MAA"}) == (
        "Removed from trip",
        "The host removed you from the VIT → MAA trip.",
    )
