"""Deterministic alert/push templates. Missing params render as blanks, never raise."""

from datetime import datetime, timedelta, timezone

from app.services.fares import rupee_range

IST = timezone(timedelta(hours=5, minutes=30))
# Mirrors the alerts.type check constraint.
ALERT_TYPES = (
    "delay",
    "regroup",
    "schedule_change",
    "join_request",
    "approved",
    "declined",
    "settle_up",
    "payment",
    "cancelled",
    "member_left",
    "merge_suggested",
    "merged",
    "route_match",
)


class _Safe(dict):
    def __missing__(self, key):
        return ""


def ist_hhmm(ts: datetime | str | None) -> str:
    if ts is None:
        return ""
    if isinstance(ts, str):
        ts = datetime.fromisoformat(ts.replace("Z", "+00:00"))
    return ts.astimezone(IST).strftime("%H:%M")


TEMPLATES: dict[str, tuple[str, str]] = {
    "delay": ("Delay on {route}", "{travel_no} is running {delay_min} min late."),
    "schedule_change": ("{kind_title} moved to {new}", "{reason} → {kind} moved {old} → {new}."),
    "regroup.moved": (
        "Moved to another trip",
        "{reason}, so this trip can't wait. We've asked to seat you on a {route} trip at {new}.",
    ),
    "regroup.no_match": ("Your trip can't wait", "{reason} and no other trip fits. Host a new {route} trip instead?"),
    "regroup.host": ("{name} can't make it", "{name} can't make the {time} {kind} ({reason}). {outcome}"),
    "join_request": ("New request on {route}", "{name} wants to join your trip."),
    "join_request.auto": ("{name} joined {route}", "{name} joined your trip."),
    "join_request.regroup": ("Regroup request on {route}", "{name} needs a seat after a delay on their trip."),
    "approved": ("You're in!", "Your seat on the {route} trip is confirmed."),
    "declined": ("Request declined", "Your request for the {route} trip was declined."),
    "declined.removed": ("Removed from trip", "The host removed you from the {route} trip."),
    "member_left": ("{name} left {route}", "{name} left the trip.{fare_line}"),
    "cancelled": ("Trip cancelled", "The {route} trip was cancelled."),
    "settle_up": ("Settle up", "You owe ₹{amount} for the {route} trip."),
    "settle_up.tick": ("Trip done: settle up", "Enter the fare for the {route} trip to split it."),
    "payment": ("Payment update", "₹{amount} payment updated."),
    "payment.marked_paid": ("Payment marked", "{name} marked ₹{amount} as paid."),
    "payment.confirmed": ("Payment confirmed", "The host confirmed your ₹{amount} payment."),
    "regroup": ("Trip regrouped", "Your trip was regrouped. {reason}"),
    "member_left.host": ("{name} left {route}", "{name} left the trip. {new_host_name} is the host now."),
    "declined.merged": ("Trip merged", "The {route} trip merged into another one. Search again to find a seat."),
    "merge_suggested": (
        "Share a cab with {name}?",
        "{name} is also going {route} around the same time. Merge into one cab? Both hosts must accept.",
    ),
    "merge_suggested.declined": ("Merge declined", "{name} declined merging your {route} trips."),
    "merge_suggested.invalid": ("Merge cancelled", "The {route} trips changed and no longer fit in one cab."),
    "merged": ("Trips merged", "Two {route} trips are now one cab. Check the pickup time and fare."),
    "route_match": (
        "New trip on {route}",
        "A {route} trip around {time} matches your search. Request a seat before it fills.",
    ),
}


def template_key(type_: str, p: dict) -> str:
    variant = p.get("variant") or p.get("state")
    if type_ == "join_request":
        variant = "regroup" if p.get("regroup") else "auto" if p.get("auto_approved") else None
    key = f"{type_}.{variant}" if variant else type_
    return key if key in TEMPLATES else type_


def render(type_: str, params: dict) -> tuple[str, str]:
    p = _Safe(params)
    if p.get("per_head_low") and p.get("per_head_high"):
        p["fare_line"] = f" Per head is now {rupee_range(p['per_head_low'], p['per_head_high'])}."
    p.setdefault("kind", "pickup")
    p["kind_title"] = str(p["kind"]).capitalize()
    title, body = TEMPLATES[template_key(type_, p)]
    return " ".join(title.format_map(p).split()), " ".join(body.format_map(p).split())
