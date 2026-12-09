from dataclasses import replace
from datetime import UTC, date, datetime, timedelta

from app.services.matcher import Person, SearchQuery, TripCandidate, gender_compatible, haversine_m, is_candidate, match, score

D = date(2026, 12, 10)
T0 = datetime(2026, 12, 10, 4, 0, tzinfo=UTC)
VIT = (12.9692, 79.1559)
M, F = Person("male"), Person("female")


def trip(tid="t1", **over) -> TripCandidate:
    base = dict(
        trip_id=tid,
        date=D,
        status="open",
        origin_lat=VIT[0],
        origin_lng=VIT[1],
        origin_cluster="VIT",
        dest_cluster="MAA",
        window_start=T0 - timedelta(minutes=30),
        window_end=T0 + timedelta(minutes=60),
        leave_at=T0,
        seats_total=4,
        bags_total=3,
        seats_used=1,
        bags_used=1,
        gender_pref="any",
        host=M,
        members=[M],
    )
    base.update(over)
    return TripCandidate(**base)


def query(**over) -> SearchQuery:
    base = dict(
        origin_lat=VIT[0],
        origin_lng=VIT[1],
        origin_cluster="VIT",
        dest_cluster="MAA",
        date=D,
        time=T0,
        flex_minutes=30,
        seats=1,
        bags=1,
        requester=M,
    )
    base.update(over)
    return SearchQuery(**base)


def test_haversine_vit_to_katpadi_about_2km():
    assert 1900 < haversine_m(*VIT, 12.9714, 79.1376) < 2100


def test_basic_candidate_and_score_zero():
    assert is_candidate(query(), trip())
    assert score(query(), trip()) == 0


def test_rejections():
    q = query()
    assert not is_candidate(q, trip(status="full"))
    assert not is_candidate(q, trip(date=D + timedelta(days=1)))
    assert not is_candidate(q, trip(dest_cluster="BLR"))
    assert not is_candidate(q, trip(seats_used=4))
    assert not is_candidate(q, trip(bags_used=3))
    assert not is_candidate(query(seats=4), trip())
    # Windows don't overlap even with flex.
    assert not is_candidate(query(time=T0 + timedelta(hours=3)), trip())


def test_flex_extends_overlap():
    late = T0 + timedelta(minutes=80)  # 20 min after window_end
    assert not is_candidate(query(time=late, flex_minutes=10), trip())
    assert is_candidate(query(time=late, flex_minutes=30), trip())


def test_origin_radius_or_same_cluster():
    far = dict(origin_lat=12.9900, origin_lng=79.1559)  # ~2.3 km north
    assert not is_candidate(query(origin_cluster=None, **far), trip())
    assert is_candidate(query(origin_cluster="VIT", **far), trip())
    assert is_candidate(query(origin_cluster=None, **far), trip(), origin_radius_m=3000)


def test_gender_rules_both_ways():
    assert not gender_compatible(M, "same", F, [F])
    assert gender_compatible(F, "same", F, [F])
    assert not gender_compatible(Person("undisclosed"), "same", F, [F])
    assert not gender_compatible(Person("female", "same"), "any", M, [M])
    assert not gender_compatible(M, "any", F, [Person("female", "same")])
    assert gender_compatible(Person("undisclosed"), "any", M, [M])


def test_score_counts_time_and_distance():
    q = query(time=T0 + timedelta(minutes=10), origin_lat=VIT[0] + 0.009)  # ~1 km north
    s = score(q, trip())
    assert 14.5 < s < 15.5  # 10 min + 0.5 * ~10


def test_score_falls_back_to_window_midpoint():
    t = trip(leave_at=None)
    assert score(query(time=T0 + timedelta(minutes=15)), t) == 0


def test_match_ranks_and_limits():
    trips = [trip(f"t{i:02d}", leave_at=T0 + timedelta(minutes=i)) for i in range(30)]
    trips.append(trip("bad", status="cancelled"))
    out = match(query(), trips)
    assert len(out) == 20
    assert [t.trip_id for _, t in out[:3]] == ["t00", "t01", "t02"]
    assert all(t.trip_id != "bad" for _, t in out)


def test_match_deterministic_tiebreak():
    a, b = trip("b"), replace(trip("a"))
    assert [t.trip_id for _, t in match(query(), [a, b])] == ["a", "b"]
