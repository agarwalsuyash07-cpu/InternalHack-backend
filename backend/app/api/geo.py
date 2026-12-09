"""Location input shared by /search and /estimate: a known place id or lat/lng near a known place."""

from dataclasses import dataclass
from uuid import UUID

import asyncpg
from fastapi import HTTPException
from pydantic import BaseModel, Field, model_validator


class Loc(BaseModel):
    place_id: UUID | None = None
    lat: float | None = Field(None, ge=-90, le=90)
    lng: float | None = Field(None, ge=-180, le=180)

    @model_validator(mode="after")
    def _one_of(self):
        if self.place_id is None and (self.lat is None or self.lng is None):
            raise ValueError("give place_id or lat+lng")
        return self


@dataclass(frozen=True)
class Resolved:
    lat: float
    lng: float
    cluster: str | None
    kind: str | None


async def resolve(conn: asyncpg.Connection, loc: Loc, field: str) -> Resolved:
    if loc.place_id:
        r = await conn.fetchrow("select lat, lng, cluster_key, kind from public.places where id = $1", loc.place_id)
        if r is None:
            raise HTTPException(422, f"{field}: unknown place")
        return Resolved(r["lat"], r["lng"], r["cluster_key"], r["kind"])
    r = await conn.fetchrow(
        "select p.cluster_key, p.kind from public.places p where p.cluster_key = private.cluster_for($1, $2) limit 1",
        loc.lat,
        loc.lng,
    )
    return Resolved(loc.lat, loc.lng, r["cluster_key"] if r else None, r["kind"] if r else None)
