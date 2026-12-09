"""All agent branching lives here. Steps never decide what runs next."""

from app.agent.state import TripState

LINEAR = {
    "refresh_estimates": "recompute_schedule",
    "recompute_schedule": "check_feasibility",
    "rematch_members": "recompute_fares",
    "recompute_fares": "compose_messages",
    "compose_messages": "apply_changes",
    "close_trip": "apply_changes",
    "apply_changes": "notify",
    "notify": "log_and_persist",
    "log_and_persist": None,
}


def next_step(s: TripState, last: str) -> str | None:
    if last == "load_state":
        if s.done or s.replay:
            return "log_and_persist"
        return "close_trip" if s.trigger == "trip_tick" else "refresh_estimates"
    if last == "check_feasibility":
        return "try_reschedule" if s.infeasible_members else "recompute_fares"
    if last == "try_reschedule":
        host = s.host
        movable = [i for i in s.infeasible_members if not host or i != host.id]
        return "rematch_members" if movable else "recompute_fares"
    return LINEAR[last]
