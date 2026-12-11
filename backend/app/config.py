from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql://postgres:postgres@127.0.0.1:44322/postgres"
    db_pool_max: int = 5

    supabase_url: str = "http://127.0.0.1:44321"
    # Set only for legacy HS256 projects; asymmetric projects verify via JWKS.
    supabase_jwt_secret: str = ""
    supabase_jwt_audience: str = "authenticated"

    tomtom_api_key: str = ""
    railradar_api_key: str = ""
    aviationstack_key: str = ""

    push_provider: Literal["real", "mock"] = "mock"
    expo_access_token: str = ""
    admin_secret: str = ""

    travel_provider: Literal["real", "mock"] = "mock"
    routes_provider: Literal["tomtom", "mock"] = "mock"

    log_level: str = "INFO"
    job_poll_seconds: float = 2.0
    job_batch_size: int = 10
    run_background: bool = True


@lru_cache
def get_settings() -> Settings:
    return Settings()
