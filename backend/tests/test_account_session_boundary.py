"""Account credentials cannot silently become a different device wallet."""
import time
from types import SimpleNamespace

import jwt
import pytest
from fastapi.testclient import TestClient
from starlette.requests import Request

import auth
import config
import main
import tokens

REAL_GET_WALLET_ID = tokens.get_wallet_id
DEVICE = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
OLD_KEY = "synthetic-old-account-key-" + "a" * 40
NEW_KEY = "synthetic-new-account-key-" + "b" * 40


class NoDatabase:
    def __getattr__(self, name):
        raise AssertionError("Unexpected database access: " + name)


def request(token=None):
    headers = [(b"x-device-id", DEVICE.encode())]
    if token is not None:
        headers.append((b"x-session-token", token.encode()))
    return Request({"type": "http", "method": "GET", "path": "/", "headers": headers})


@pytest.fixture
def boundary(monkeypatch):
    monkeypatch.setattr(config, "JWT_SECRET", NEW_KEY)
    monkeypatch.setattr(tokens, "get_wallet_id", REAL_GET_WALLET_ID)
    no_db = NoDatabase()
    monkeypatch.setattr(auth, "db", no_db)
    monkeypatch.setattr(main, "db", no_db)
    monkeypatch.setattr(tokens, "db", no_db)
    return TestClient(main.app)  # No lifespan/provider startup; ASGI only.


@pytest.mark.parametrize("token", ["not.a.jwt", " ", "Bearer invalid", "a,b"])
@pytest.mark.parametrize("method,path,body", [
    ("GET", "/tokens/balance", None),
    ("GET", "/quiz-packs", None),
    ("GET", "/checkout/token", None),
    ("GET", "/entitlements/current", None),
    ("POST", "/purchases/restore", None),
    ("POST", "/media/upload-url", {"filename": "x.png", "mime_type": "image/png", "bytes": 1}),
])
def test_invalid_session_401_before_any_database_or_device_wallet(boundary, token, method, path, body):
    response = boundary.request(method, path, headers={"X-Device-Id": DEVICE, "X-Session-Token": token}, json=body)
    assert response.status_code == 401
    assert response.json() == {"detail": "Your session has expired. Please sign in again."}
    assert response.headers[auth.SESSION_ERROR_HEADER] == auth.SESSION_EXPIRED_CODE


def test_old_key_rejected_and_new_key_accepted_without_wallet_fallback(boundary, monkeypatch):
    payload = {"user_id": "account", "device_id": DEVICE, "type": "session", "iat": int(time.time()), "exp": int(time.time()) + 60}
    old_token = jwt.encode(payload, OLD_KEY, algorithm="HS256")
    new_token = jwt.encode(payload, NEW_KEY, algorithm="HS256")
    with pytest.raises(main.HTTPException) as error:
        REAL_GET_WALLET_ID(request(old_token))
    assert error.value.status_code == 401
    monkeypatch.setattr(auth, "db", SimpleNamespace(is_account_deleted=lambda user_id: False))
    assert REAL_GET_WALLET_ID(request(new_token)) == "account"


def test_absent_or_empty_session_preserves_device_behavior(boundary):
    assert REAL_GET_WALLET_ID(request()) == DEVICE
    assert REAL_GET_WALLET_ID(request("")) == DEVICE


@pytest.mark.parametrize("signed_in", [False, True])
def test_balance_route_preserves_guest_and_valid_account_wallets(boundary, monkeypatch, signed_in):
    selected = []
    monkeypatch.setattr(auth, "db", SimpleNamespace(is_account_deleted=lambda user_id: False))
    monkeypatch.setattr(tokens, "get_token_status", lambda wallet: selected.append(wallet) or {"balance": 17})
    monkeypatch.setattr(tokens, "party_grace_status", lambda wallet: {})
    headers = {"X-Device-Id": DEVICE}
    if signed_in:
        headers["X-Session-Token"] = auth.create_session_token("account", DEVICE)
    response = boundary.get("/tokens/balance", headers=headers)
    assert response.status_code == 200
    assert response.json()["balance"] == 17
    assert selected == ["account" if signed_in else DEVICE]


@pytest.mark.parametrize("path,body", [
    ("/quiz/generate", {"prompt": "test", "difficulty": "easy", "num_questions": 5}),
    ("/mlt/generate", {"prompt": "test", "difficulty": "easy", "num_rounds": 5}),
    ("/drawing/generate", {"prompt": "test", "difficulty": "easy", "num_prompts": 5}),
    ("/who-am-i/generate", {"prompt": "test", "difficulty": "easy", "num_rounds": 5}),
    ("/chit-pull/generate", {"prompt": "test", "difficulty": "easy", "num_chits": 5}),
    ("/party-quests/generate", {"prompt": "test", "difficulty": "easy", "num_quests": 5}),
    ("/bingo/generate", {"prompt": "test", "num_items": 24}),
])
def test_invalid_account_cannot_bypass_auth_through_device_replay(boundary, monkeypatch, path, body):
    monkeypatch.setattr(config, "BINGO_ENABLED", True)
    response = boundary.post(path, headers={
        "X-Device-Id": DEVICE, "X-Session-Token": "retired",
        "X-Idempotency-Key": "11111111-1111-4111-8111-111111111111",
    }, json=body)
    assert response.status_code == 401
    assert response.headers[auth.SESSION_ERROR_HEADER] == auth.SESSION_EXPIRED_CODE


def test_deleted_account_never_falls_back_or_reaches_financial_state(boundary, monkeypatch):
    token = auth.create_session_token("deleted-account", DEVICE)
    monkeypatch.setattr(auth, "db", SimpleNamespace(is_account_deleted=lambda user_id: user_id == "deleted-account"))
    response = boundary.post("/purchases/restore", headers={"X-Device-Id": DEVICE, "X-Session-Token": token})
    assert response.status_code == 401
    assert response.headers[auth.SESSION_ERROR_HEADER] == auth.SESSION_EXPIRED_CODE


def test_expiration_marker_is_exposed_to_allowed_browser_origin(boundary):
    response = boundary.get("/tokens/balance", headers={"Origin": main.origins[0], "X-Session-Token": "invalid", "X-Device-Id": DEVICE})
    assert response.status_code == 401
    assert auth.SESSION_ERROR_HEADER.lower() in response.headers["access-control-expose-headers"].lower()


def test_provider_signin_does_not_require_old_app_session(boundary, monkeypatch):
    monkeypatch.setattr(auth, "signin", lambda provider, id_token, device_id: {
        "user": {"id": "account", "provider": provider}, "session_token": "new-synthetic-token",
    })
    response = boundary.post("/auth/signin", headers={"X-Device-Id": DEVICE, "X-Session-Token": "retired"}, json={
        "provider": "google", "id_token": "synthetic-provider-proof", "device_id": DEVICE,
    })
    assert response.status_code == 200
    assert response.json()["session_token"] == "new-synthetic-token"
