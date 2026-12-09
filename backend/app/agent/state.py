"""TripState: everything one agent run knows, checkpointed to public.trip_state after every step."""

from datetime import datetime
from typing import Any

from pydantic import BaseModel


class Member(BaseModel):
    id: str
    user_id: str
    role: str
    name: str
    gender: str
    gender_pref: str
    seats: int
    bags: int
    travel_type: str
    travel_no: str | None
    scheduled_time: datetime | None
    delay_min: int
    travel_status: str
    window_start: datetime
    window_end: datetime


class Message(BaseModel):
    user_ids: list[str]
    trip_id: str
    type: str
    params: dict[str, Any] = {}
    key: str


class Regroup(BaseModel):
    member_id: str
    user_id: str
    reason: str
    target_trip_id: str | None = None
    target_host_id: str | None = None
    target_route: str | None = None
    target_time: datetime | None = None
    auto: bool = False


class TripState(BaseModel):
    run_id: str
    trigger: str
    trip_id: str
    payload: dict[str, Any] = {}
    done: bool = False
    event: str | None = None
    replay: bool = False  # this event already ran to completion: recompute nothing, send nothing
    processed: list[str] = []
    trip: dict[str, Any] = {}
    members: list[Member] = []
    latest_statuses: dict[str, Any] = {}
    duration_s: int | None = None
    distance_m: int | None = None
    current_schedule: datetime | None = None
    proposed_schedule: datetime | None = None
    infeasible_members: list[str] = []
    regroups: list[Regroup] = []
    fare: dict[str, Any] | None = None
    new_status: str | None = None
    actions_taken: list[str] = []
    messages_to_send: list[Message] = []

    def member(self, member_id: str | None) -> Member | None:
        return next((m for m in self.members if m.id == member_id), None)

    @property
    def host(self) -> Member | None:
        return next((m for m in self.members if m.role == "host"), None)

    @property
    def staying(self) -> list[Member]:
        return [m for m in self.members if m.id not in self.infeasible_members]
