"""Free text -> trip draft. TripExtract is what the LLM fills; rule_parse is the deterministic mock/fallback."""

import datetime as dt
import re
from datetime import date, timedelta
from typing import Literal

from pydantic import BaseModel, Field

ALIASES = {"campus": "VIT", "vellore": "VIT", "katpadi": "KPD", "chennai airport": "MAA", "central": "MAS",
           "bangalore airport": "BLR", "bengaluru airport": "BLR", "kempegowda": "BLR", "majestic": "SBC"}  # fmt: skip
FLIGHT_RE = re.compile(r"\b(6e|ai|uk|sg|qp|ix|i5)\s?-?(\d{2,4})\b")
TIME_RE = re.compile(r"\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\b(\d{1,2}):(\d{2})\b")


class TripExtract(BaseModel):
    origin: str | None = Field(None, description="Place code where the ride starts, from the known places list")
    destination: str | None = Field(None, description="Place code where the ride ends, from the known places list")
    date: dt.date | None = Field(None, description="Travel date (YYYY-MM-DD), resolved against today's date")
    time: str | None = Field(None, description="HH:MM 24h IST: train/flight time if given, else when they want to leave")
    travel_type: Literal["train", "flight", "none"] | None = None
    travel_no: str | None = Field(None, description="Train number (5 digits) or flight number like 6E 5123")
    seats: int | None = None
    bags: int | None = None
    vehicle: Literal["auto", "hatchback", "sedan", "suv", "innova"] | None = None
    gender_pref: Literal["any", "same"] | None = Field(None, description="'same' only if they ask for same-gender riders")


def system_prompt(today: date, places: list[dict]) -> str:
    known = "\n".join(f"- {p['cluster_key']}: {p['label']} ({p['kind']})" for p in places)
    return (
        "Extract a cab-share trip request from a VIT Vellore student's message. "
        f"Today is {today.isoformat()} ({today:%A}), timezone IST. Known places (use the code):\n{known}\n"
        "Use null for anything not stated or not inferable. Never invent train or flight numbers."
    )


def _mentions(text: str, places: list[dict]) -> list[str]:
    """Place codes in order of first mention; the longest name wins where names overlap."""
    names = {p["label"].lower(): p["cluster_key"] for p in places} | {p["cluster_key"].lower(): p["cluster_key"] for p in places}
    names |= {k: v for k, v in ALIASES.items() if v in names.values()}
    hits = sorted((m.start(), -len(n), c) for n, c in names.items() for m in re.finditer(rf"\b{re.escape(n)}\b", text))
    out: list[str] = []
    end = -1
    for start, neg_len, code in hits:
        if start < end:
            continue
        end = start - neg_len
        if not out or out[-1] != code:
            out.append(code)
    return out


def rule_parse(text: str, today: date, places: list[dict]) -> TripExtract:
    t = text.lower()
    x = TripExtract()
    x.origin, x.destination = ([*_mentions(t, places), None, None])[:2]
    if "day after tomorrow" in t:
        x.date = today + timedelta(days=2)
    elif "tomorrow" in t:
        x.date = today + timedelta(days=1)
    elif "today" in t or "tonight" in t:
        x.date = today
    elif m := re.search(r"\b(\d{4}-\d{2}-\d{2})\b", t):
        x.date = date.fromisoformat(m.group(1))
    if m := TIME_RE.search(t):
        if m.group(1):
            h, mi, ap = int(m.group(1)), int(m.group(2) or 0), m.group(3)
            h = h % 12 + (12 if ap == "pm" else 0)
        else:
            h, mi = int(m.group(4)), int(m.group(5))
        if h < 24 and mi < 60:
            x.time = f"{h:02d}:{mi:02d}"
    if m := FLIGHT_RE.search(t):
        x.travel_type, x.travel_no = "flight", f"{m.group(1).upper()} {m.group(2)}"
    elif m := re.search(r"\b(\d{5})\b", t):
        x.travel_type, x.travel_no = "train", m.group(1)
    if m := re.search(r"\b(\d)\s*(?:seats?|people|persons|of us)\b", t):
        x.seats = int(m.group(1))
    if m := re.search(r"\b(\d)\s*(?:bags?|suitcases?)\b", t):
        x.bags = int(m.group(1))
    if any(k in t for k in ("girls only", "only girls", "boys only", "only boys", "same gender")):
        x.gender_pref = "same"
    return x
