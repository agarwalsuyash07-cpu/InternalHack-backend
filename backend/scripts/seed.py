"""Demo seed: 40 VIT profiles, ~30 trips over the next 3 days, tariffs, ~60 fare reports, mock travel status.

Run: uv run python -m scripts.seed   (uses DATABASE_URL). Re-running restores the same seed state.
"""

import asyncio
import random
import uuid
from datetime import date, datetime, time, timedelta, timezone

import asyncpg

from app.db import create_pool

IST = timezone(timedelta(hours=5, minutes=30), "IST")  # IST has no DST, fixed offset is exact
NS = uuid.UUID("6f1c2a52-9a39-4c47-8a8e-5b0d6c1e7a01")

FIRST = [
    "Aarav",
    "Diya",
    "Rohan",
    "Ananya",
    "Karthik",
    "Sneha",
    "Vikram",
    "Priya",
    "Arjun",
    "Meera",
    "Rahul",
    "Kavya",
    "Aditya",
    "Ishita",
    "Siddharth",
    "Pooja",
    "Nikhil",
    "Riya",
    "Harsh",
    "Tanvi",
    "Varun",
    "Neha",
    "Abhinav",
    "Shruti",
    "Pranav",
    "Aditi",
    "Yash",
    "Nandini",
    "Manish",
    "Lakshmi",
    "Gaurav",
    "Divya",
    "Akash",
    "Swathi",
    "Kunal",
    "Bhavana",
    "Sameer",
    "Keerthi",
    "Dev",
    "Sanjana",
]
LAST = ["Sharma", "Iyer", "Reddy", "Nair", "Gupta", "Menon", "Rao", "Patel", "Krishnan", "Singh"]
FEMALE = {
    "Diya",
    "Ananya",
    "Sneha",
    "Priya",
    "Meera",
    "Kavya",
    "Ishita",
    "Pooja",
    "Riya",
    "Tanvi",
    "Neha",
    "Shruti",
    "Aditi",
    "Nandini",
    "Lakshmi",
    "Divya",
    "Swathi",
    "Bhavana",
    "Keerthi",
    "Sanjana",
}

# route_key, direction, origin cluster, dest cluster, travel_type, (number, local time) anchors, distance m, duration s, count
ROUTES = [
    (
        "VIT->MAA",
        "to_hub",
        "VIT",
        "MAA",
        "flight",
        [("6E2341", time(9, 30)), ("AI540", time(13, 15)), ("6E6011", time(18, 40)), ("UK829", time(21, 5))],
        135000,
        9900,
        9,
    ),
    (
        "VIT->KPD",
        "to_hub",
        "VIT",
        "KPD",
        "train",
        [("12608", time(7, 40)), ("12028", time(11, 55)), ("12640", time(16, 5)), ("22625", time(19, 20))],
        5500,
        900,
        6,
    ),
    (
        "KPD->VIT",
        "from_hub",
        "KPD",
        "VIT",
        "train",
        [("12607", time(10, 20)), ("12639", time(15, 10)), ("12027", time(19, 5))],
        5500,
        900,
        5,
    ),
    (
        "MAA->VIT",
        "from_hub",
        "MAA",
        "VIT",
        "flight",
        [("6E5302", time(8, 50)), ("AI561", time(14, 30)), ("6E2105", time(20, 15))],
        135000,
        9900,
        6,
    ),
    ("VIT->BLR", "to_hub", "VIT", "BLR", "flight", [("6E433", time(12, 10)), ("6E2208", time(19, 45))], 210000, 14400, 4),
]
CAPACITY = {"auto": (3, 2), "hatchback": (4, 2), "sedan": (4, 3), "suv": (6, 4), "innova": (7, 5)}

# Demo values, not quoted tariffs; replace with verified operator rates before relying on them.
TARIFFS = [
    ("maya", "hatchback", "VIT->MAA", None, None, 2600, 140),
    ("maya", "sedan", "VIT->MAA", None, None, 2900, 140),
    ("maya", "suv", "VIT->MAA", None, None, 3900, 140),
    ("red_taxi", "sedan", "VIT->MAA", None, None, 3100, 140),
    ("maya", "sedan", "MAA->VIT", None, None, 3000, 140),
    ("red_taxi", "innova", "MAA->VIT", None, None, 4600, 140),
    ("makemytrip", "sedan", "VIT->BLR", None, None, 4300, 215),
    ("makemytrip", "suv", "VIT->BLR", None, None, 5600, 215),
    ("other", "auto", "VIT->KPD", None, None, 150, None),
    ("other", "auto", "KPD->VIT", None, None, 150, None),
    ("maya", "hatchback", "VIT->KPD", 120, 18, None, None),
    ("maya", "hatchback", "KPD->VIT", 120, 18, None, None),
    ("red_taxi", "sedan", "VIT->KPD", 150, 20, None, None),
    ("red_taxi", "sedan", "KPD->VIT", 150, 20, None, None),
]
# route_key, vehicle, provider, mean, spread, count
FARE_SAMPLES = [
    ("VIT->MAA", "sedan", "uber", 3000, 350, 25),
    ("VIT->MAA", "hatchback", "ola", 2600, 250, 8),
    ("MAA->VIT", "sedan", "uber", 3200, 400, 10),
    ("VIT->BLR", "suv", "other", 5400, 500, 6),
    ("VIT->KPD", "hatchback", "rapido", 230, 40, 6),
    ("KPD->VIT", "hatchback", "rapido", 240, 40, 5),
]


def seed_user_id(i: int) -> uuid.UUID:
    return uuid.uuid5(NS, f"user-{i}")


def _users() -> list[dict]:
    out = []
    for i, first in enumerate(FIRST):
        last = LAST[i % len(LAST)]
        gender = "female" if first in FEMALE else "male"
        if i in (17, 33):
            gender = "undisclosed"
        out.append(
            {
                "id": seed_user_id(i),
                "name": f"{first} {last}",
                "gender": gender,
                "email": f"{first.lower()}.{last.lower()}{2022 + i % 4}@vitstudent.ac.in",
                "phone": f"+9190000{i:05d}",
                "upi": f"demo.{first.lower()}{i}@oksbi",
                "pref": "same" if i % 9 == 4 and gender != "undisclosed" else "any",
            }
        )
    return out


def _build_trips(users: list[dict], today: date, rng: random.Random) -> list[dict]:
    trips = []
    pool = users[:]
    rng.shuffle(pool)
    cursor = 0
    for route_key, direction, oc, dc, ttype, anchors, dist, dur, count in ROUTES:
        for j in range(count):
            day = today + timedelta(days=1 + j % 3)
            number, local = anchors[j % len(anchors)]
            sched = datetime.combine(day, local, IST)
            vehicle = rng.choice(["hatchback", "sedan", "sedan", "suv", "innova"] if dist > 10000 else ["hatchback", "sedan"])
            seats_total, bags_total = CAPACITY[vehicle]
            if direction == "to_hub":
                buffer = 120 if ttype == "flight" else 30
                leave_at = sched - timedelta(minutes=buffer + 15, seconds=dur)
                ws, we = leave_at - timedelta(minutes=45), leave_at + timedelta(minutes=30)
            else:
                leave_at = sched + timedelta(minutes=30 if ttype == "flight" else 15)
                ws, we = leave_at - timedelta(minutes=30), leave_at + timedelta(minutes=60)
            host = pool[cursor % len(pool)]
            cursor += 1
            pref = "same" if (j % 5 == 2 and host["gender"] != "undisclosed") else "any"
            n_members = rng.randint(0, min(3, seats_total - 1))
            members = []
            while len(members) < n_members:
                cand = pool[cursor % len(pool)]
                cursor += 1
                if cand["id"] == host["id"] or (pref == "same" and cand["gender"] != host["gender"]):
                    continue
                same_travel = rng.random() < 0.7
                members.append({"user": cand, "travel_no": number if same_travel else None})
            trips.append(
                {
                    "id": uuid.uuid5(NS, f"trip-{route_key}-{j}"),
                    "route_key": route_key,
                    "direction": direction,
                    "oc": oc,
                    "dc": dc,
                    "ttype": ttype,
                    "number": number,
                    "sched": sched,
                    "day": day,
                    "vehicle": vehicle,
                    "seats_total": seats_total,
                    "bags_total": bags_total,
                    "pref": pref,
                    "auto_approve": j % 4 == 0,
                    "leave_at": leave_at,
                    "ws": ws,
                    "we": we,
                    "dist": dist,
                    "dur": dur,
                    "host": host,
                    "members": members,
                    "status": "full" if 1 + n_members >= seats_total else "open",
                }
            )
    return trips


async def reset_and_seed(conn: asyncpg.Connection, today: date | None = None) -> dict:
    today = today or datetime.now(IST).date()
    rng = random.Random(7)
    users = _users()
    ids = [u["id"] for u in users]
    async with conn.transaction():
        # Clear previous seed state (api_usage is real provider spend and is kept).
        await conn.execute("delete from public.trip_members where user_id = any($1::uuid[])", ids)
        await conn.execute("delete from public.trips where host_id = any($1::uuid[])", ids)
        await conn.execute("delete from public.alerts where user_id = any($1::uuid[])", ids)
        await conn.execute("delete from public.fare_reports where source = 'seed'")
        await conn.execute("delete from public.tariffs")
        await conn.execute("delete from public.mock_travel_status")
        await conn.execute("delete from public.status_events")
        await conn.execute("delete from public.jobs where status <> 'running'")

        for u in users:
            await conn.execute(
                """insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                       raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
                   values ('00000000-0000-0000-0000-000000000000', $1, 'authenticated', 'authenticated', $2, '', now(),
                       '{"provider":"google","providers":["google"]}', jsonb_build_object('full_name', $3::text), now(), now())
                   on conflict (id) do nothing""",
                u["id"],
                u["email"],
                u["name"],
            )
            await conn.execute(
                "update public.profiles set full_name=$2, gender=$3, phone=$4, upi_id=$5, gender_pref=$6 where id=$1",
                u["id"],
                u["name"],
                u["gender"],
                u["phone"],
                u["upi"],
                u["pref"],
            )

        places = {
            r["cluster_key"]: r
            for r in await conn.fetch(
                "select distinct on (cluster_key) id, cluster_key, lat, lng from public.places order by cluster_key, label"
            )
        }
        trips = _build_trips(users, today, rng)
        travel_items: set[tuple[str, str, date]] = set()
        for t in trips:
            o, d = places[t["oc"]], places[t["dc"]]
            await conn.execute(
                """insert into public.trips (id, host_id, origin_place_id, dest_place_id, origin_lat, origin_lng, dest_lat,
                       dest_lng, route_key, direction, date, window_start, window_end, vehicle, seats_total, bags_total,
                       gender_pref, auto_approve, status, est_distance_m, est_duration_s, leave_at)
                   values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)""",
                t["id"],
                t["host"]["id"],
                o["id"],
                d["id"],
                o["lat"],
                o["lng"],
                d["lat"],
                d["lng"],
                t["route_key"],
                t["direction"],
                t["day"],
                t["ws"],
                t["we"],
                t["vehicle"],
                t["seats_total"],
                t["bags_total"],
                t["pref"],
                t["auto_approve"],
                t["status"],
                t["dist"],
                t["dur"],
                t["leave_at"],
            )
            rows = [(t["host"], t["number"], "host")] + [(m["user"], m["travel_no"], "member") for m in t["members"]]
            for user, number, role in rows:
                travel_type = t["ttype"] if number else "none"
                if number:
                    travel_items.add((t["ttype"], number, t["day"]))
                await conn.execute(
                    """insert into public.trip_members (trip_id, user_id, role, status, seats, bags, travel_type, travel_no,
                           travel_date, scheduled_time, window_start, window_end)
                       values ($1,$2,$3,'approved',1,$4,$5,$6,$7,$8,$9,$10)""",
                    t["id"],
                    user["id"],
                    role,
                    1 if t["dist"] > 10000 else 0,
                    travel_type,
                    number,
                    t["day"] if number else None,
                    t["sched"] if number else None,
                    t["ws"],
                    t["we"],
                )

        await conn.executemany(
            "insert into public.mock_travel_status (travel_type, travel_no, travel_date, delay_min, status_text) "
            "values ($1, $2, $3, 0, 'scheduled')",
            sorted(travel_items),
        )
        await conn.executemany(
            "insert into public.tariffs (provider, vehicle, route_key, base_fare, per_km, package_price, included_km, "
            "source_note) values ($1,$2,$3,$4,$5,$6,$7,'demo seed value, not a quoted tariff')",
            TARIFFS,
        )
        n_fares = 0
        for route_key, vehicle, provider, mean, spread, count in FARE_SAMPLES:
            for k in range(count):
                at = datetime.combine(
                    today - timedelta(days=rng.randint(3, 90)), time(rng.choice([6, 9, 14, 18, 22]), rng.choice([0, 30])), IST
                )
                amount = max(50, int(rng.gauss(mean, spread) // 10 * 10))
                await conn.execute(
                    """insert into public.fare_reports (route_key, provider, vehicle, amount, travelled_at, daypart, daytype,
                           source, created_by)
                       values ($1,$2,$3,$4,$5, private.daypart($5), private.daytype($5), 'seed', $6)""",
                    route_key,
                    provider,
                    vehicle,
                    amount,
                    at,
                    users[(k * 7) % len(users)]["id"],
                )
                n_fares += 1
    return {
        "profiles": len(users),
        "trips": len(trips),
        "travel_items": len(travel_items),
        "tariffs": len(TARIFFS),
        "fare_reports": n_fares,
    }


async def main() -> None:
    pool = await create_pool()
    async with pool.acquire() as conn:
        print(await reset_and_seed(conn))
    await pool.close()


if __name__ == "__main__":
    asyncio.run(main())
