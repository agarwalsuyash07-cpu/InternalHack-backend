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
    assert "Per head is now ₹820." in render("member_left", {"per_head_low": 820, "per_head_high": 820})[1]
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


def test_merge_watch_and_handover_texts():
    p = {"name": "Bala", "route": "VIT → MAA"}
    assert render("merge_suggested", p) == (
        "Share a cab with Bala?",
        "Bala is also going VIT → MAA around the same time. Merge into one cab? Both hosts must accept.",
    )
    assert render("merge_suggested", {**p, "variant": "declined"})[1] == "Bala declined merging your VIT → MAA trips."
    assert render("merge_suggested", {**p, "variant": "invalid"})[0] == "Merge cancelled"
    assert render("merged", p)[0] == "Trips merged"
    assert render("route_match", {**p, "time": "18:30"})[1] == (
        "A VIT → MAA trip around 18:30 matches your search. Request a seat before it fills."
    )
    assert render("member_left", {**p, "variant": "host", "new_host_name": "Chitra"})[1] == (
        "Bala left the trip. Chitra is the host now."
    )
    assert render("declined", {**p, "variant": "merged"})[0] == "Trip merged"
