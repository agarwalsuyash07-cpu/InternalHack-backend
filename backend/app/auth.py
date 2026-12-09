"""Supabase access-token verification: asymmetric keys via JWKS, or legacy HS256 secret if configured."""

import hmac
import time
from dataclasses import dataclass

import jwt
from fastapi import Depends, Header, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.config import Settings, get_settings

_bearer = HTTPBearer(auto_error=False)
_jwks: jwt.PyJWKClient | None = None
_jwks_at = 0.0
JWKS_TTL_S = 600  # Supabase edge caches JWKS 10 min; don't hold keys longer


@dataclass(frozen=True)
class User:
    id: str
    email: str | None


def _jwks_client(s: Settings) -> jwt.PyJWKClient:
    global _jwks, _jwks_at
    if _jwks is None or time.monotonic() - _jwks_at > JWKS_TTL_S:
        _jwks = jwt.PyJWKClient(f"{s.supabase_url}/auth/v1/.well-known/jwks.json", cache_keys=True, timeout=5)
        _jwks_at = time.monotonic()
    return _jwks


def verify_token(token: str, s: Settings) -> dict:
    issuer = f"{s.supabase_url}/auth/v1"
    alg = jwt.get_unverified_header(token).get("alg")
    opts = {"require": ["exp", "sub"]}
    if alg == "HS256":
        if not s.supabase_jwt_secret:
            raise jwt.InvalidTokenError("HS256 tokens not accepted")
        return jwt.decode(
            token, s.supabase_jwt_secret, algorithms=["HS256"], audience=s.supabase_jwt_audience, issuer=issuer, options=opts
        )
    key = _jwks_client(s).get_signing_key_from_jwt(token)
    return jwt.decode(token, key, algorithms=["ES256", "RS256"], audience=s.supabase_jwt_audience, issuer=issuer, options=opts)


def current_user(creds: HTTPAuthorizationCredentials | None = Depends(_bearer), s: Settings = Depends(get_settings)) -> User:
    if creds is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Missing bearer token")
    try:
        claims = verify_token(creds.credentials, s)
    except (jwt.PyJWTError, jwt.PyJWKClientError) as e:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid token") from e
    if claims.get("role") != "authenticated":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid token")
    return User(id=claims["sub"], email=claims.get("email"))


def require_admin(x_admin_secret: str | None = Header(None), s: Settings = Depends(get_settings)) -> None:
    if not s.admin_secret or not x_admin_secret or not hmac.compare_digest(x_admin_secret, s.admin_secret):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Admin only")
