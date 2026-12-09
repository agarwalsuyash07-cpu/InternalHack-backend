import uuid
from datetime import date

from app.api.parse_trip import build_draft
from app.services.trip_parser import TripExtract, rule_parse

PLACES = [
    {"id": uuid.uuid4(), "cluster_key": c, "label": lab, "kind": k}
    for c, lab, k in [("VIT", "VIT Vellore (Main Gate)", "campus"), ("KPD", "Katpadi Junction", "station"),
                      ("MAA", "Chennai Airport", "airport"), ("MAS", "Chennai Central", "station")]
]  # fmt: skip
TODAY = date(2026, 12, 9)


def test_rule_parse_flight_request():
    x = rule_parse("Need a cab from VIT to Chennai airport tomorrow, flight 6E 5123 at 6:30pm, 2 bags", TODAY, PLACES)
    assert (x.origin, x.destination, x.date, x.time) == ("VIT", "MAA", date(2026, 12, 10), "18:30")
    assert (x.travel_type, x.travel_no, x.bags) == ("flight", "6E 5123", 2)


def test_rule_parse_train_and_people():
    x = rule_parse("katpadi to campus today 21:15 train 12608, 3 of us", TODAY, PLACES)
    assert (x.origin, x.destination, x.travel_no, x.seats, x.time) == ("KPD", "VIT", "12608", 3, "21:15")


def test_rule_parse_longest_name_wins_and_12am():
    x = rule_parse("chennai central to vit at 12 am", TODAY, PLACES)
    assert (x.origin, x.destination, x.time) == ("MAS", "VIT", "00:00")


def test_build_draft_rejects_unknown_and_bad_values():
    d, missing = build_draft(TripExtract(origin="XYZ", destination="vit", time="25:00", seats=9, travel_type="train"), PLACES)
    assert d.origin_place_id is None and d.dest_label == "VIT Vellore (Main Gate)" and d.time is None
    assert d.seats is None and d.travel_type == "none"  # train without a number is no train
    assert set(missing) == {"origin_place_id", "travel_date", "time"}


def test_build_draft_needs_campus_end_for_direction():
    _, missing = build_draft(TripExtract(origin="MAS", destination="MAA", date=TODAY, time="10:00"), PLACES)
    assert missing == ["direction"]
