"""Authorize Photo Clue attachment without trusting a socket's wallet or URL."""

from collections import OrderedDict
from dataclasses import dataclass, replace
import hmac
import secrets
import time

import jwt

import config
import tokens as token_module


ISSUER = "localplay.media"
AUDIENCE = "photo_clue"
SCOPE = "photo_clue_submission"


def issue_attachment_token(asset_id: str, owner_wallet_id: str, *, now: float | None = None) -> str:
    if not config.MEDIA_UPLOAD_SECRET or not asset_id or not owner_wallet_id:
        raise ValueError("Photo upload attachment is unavailable")
    issued_at = int(time.time() if now is None else now)
    return jwt.encode(
        {
            "iss": ISSUER,
            "aud": AUDIENCE,
            "scope": SCOPE,
            "asset_id": asset_id,
            "owner_wallet_id": owner_wallet_id,
            "iat": issued_at,
            "exp": issued_at + config.MEDIA_UPLOAD_TOKEN_TTL_SECONDS,
        },
        config.MEDIA_UPLOAD_SECRET,
        algorithm="HS256",
    )


def resolve_attachment(asset_id: str, attachment_token: str) -> dict:
    """Resolve only the signed owner's ready asset; remote bytes are not verified here."""
    if not config.MEDIA_UPLOAD_SECRET or not isinstance(attachment_token, str) or not attachment_token:
        raise ValueError("Photo upload attachment token is required")
    try:
        claims = jwt.decode(
            attachment_token,
            config.MEDIA_UPLOAD_SECRET,
            algorithms=["HS256"],
            issuer=ISSUER,
            audience=AUDIENCE,
            options={
                "require": ["iss", "aud", "scope", "asset_id", "owner_wallet_id", "iat", "exp"],
                "strict_aud": True,
            },
        )
    except (jwt.PyJWTError, TypeError, ValueError, OverflowError) as exc:
        raise ValueError("Photo upload attachment is invalid or expired; upload it again") from exc
    owner_wallet_id = claims.get("owner_wallet_id")
    if (
        claims.get("scope") != SCOPE
        or not isinstance(asset_id, str)
        or not asset_id
        or claims.get("asset_id") != asset_id
        or not isinstance(owner_wallet_id, str)
        or not owner_wallet_id
        or type(claims.get("iat")) is not int
        or type(claims.get("exp")) is not int
        or claims["exp"] <= claims["iat"]
    ):
        raise ValueError("Photo upload attachment does not match this asset")
    asset = token_module.db.get_media_asset(owner_wallet_id, asset_id)
    if not asset:
        raise ValueError("Photo upload was not found for its owner")
    if asset.get("status") != "ready":
        raise ValueError("Photo upload is not ready yet")
    if not isinstance(asset.get("public_url"), str) or not asset["public_url"].strip():
        raise ValueError("Photo upload has no image URL")
    return asset

# Old clients echo finalize.asset.public_url verbatim instead of forwarding
# attachment_token. Keep the JWT private and exchange a random fragment for
# it only on the single room worker. Never persist or broadcast that fragment.
@dataclass(frozen=True)
class _PendingPhoto:
    owner: str
    token: str
    handle: str
    deadline: float
    delivered: bool = False


_MAX_PENDING = 2048
_pending: OrderedDict[str, _PendingPhoto] = OrderedDict()


def begin_photo_upload(asset_id: str, owner: str) -> str:
    token = issue_attachment_token(asset_id, owner)
    now = time.monotonic()
    while _pending and (len(_pending) >= _MAX_PENDING or next(iter(_pending.values())).deadline <= now):
        _pending.popitem(last=False)
    _pending[asset_id] = _PendingPhoto(
        owner, token, secrets.token_urlsafe(32), now + config.MEDIA_UPLOAD_TOKEN_TTL_SECONDS,
    )
    return token


def finalized_photo_response(asset: dict, owner: str) -> dict:
    pending = _pending.get(asset["id"])
    if (pending and not pending.delivered and pending.owner == owner and pending.deadline > time.monotonic()
            and asset.get("status") == "ready" and asset.get("public_url")):
        _pending[asset["id"]] = replace(pending, delivered=True)
        return {**asset, "public_url": asset["public_url"] + "#lp-photo=" + pending.handle}
    return asset


def resolve_photo_message(asset_id: str, message: dict) -> dict:
    # An explicitly invalid new-format proof must never downgrade.
    if "attachment_token" in message:
        return resolve_attachment(asset_id, message["attachment_token"])
    echoed = message.get("image_url")
    pending = _pending.get(asset_id)
    if not pending or not pending.delivered or pending.deadline <= time.monotonic() or not isinstance(echoed, str):
        raise ValueError("Photo upload attachment token is required")
    url, _, handle = echoed.partition("#lp-photo=")
    if not handle.isascii() or not hmac.compare_digest(handle, pending.handle):
        raise ValueError("Photo upload attachment token is required")
    asset = resolve_attachment(asset_id, pending.token)
    if url != asset["public_url"]:
        raise ValueError("Photo upload attachment does not match this asset")
    return asset


def finish_photo_upload(asset_id: str) -> None:
    _pending.pop(asset_id, None)
