"""Optional execution of recorded production methods against this candidate.

Set REVELRY_PRODUCTION_CONSUMER_FIXTURE_DIR to a private directory containing
the exact git-show e8b97eca service/router files named below. Their hashes are
checked before selected, unchanged AST methods execute. Production imports,
startup, rate-limit decorators and real Supabase are deliberately excluded.
This qualifies the selected HTTP/callback contracts, not the whole old app.
"""

import __future__
import ast
import asyncio
import hashlib
import hmac
import httpx
import json
import logging
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID

import pytest
from fastapi import BackgroundTasks, FastAPI, HTTPException, Request
from fastapi.testclient import TestClient

import config
import db
import main


FIXTURE_DIR = os.environ.get("REVELRY_PRODUCTION_CONSUMER_FIXTURE_DIR")
pytestmark = pytest.mark.skipif(not FIXTURE_DIR, reason="Requires hash-pinned private e8b97eca source fixture")
SECRET = "recorded-consumer-synthetic-service-secret"
PARTY = "00000000-0000-4000-8000-000000000081"
SOURCE_HASHES = {
    "service": "45d892eb3e9246de381d331edc72b6916ede6702b3e0dd0e7a0f061869c67039",
    "router": "e46cb18237ea55f0fd2e2f8c6d1e5a114b11fb09c7825f07d82f41cbaf739122",
}
METHODS = {
    "fetch_content_metadata", "_normalize_content_metadata", "_service_headers",
    "_json_or_raise", "_friendly_localplay_error", "delete_prepared_setup", "_can_manage_games",
    "process_callback", "_verify_callback_signature", "_canonical_callback_event",
    "_normalize_callback_timestamp", "_claim_callback_event", "_looks_like_unique_violation",
    "_callback_session_updates", "_safe_callback_metadata", "_normalize_status",
}


def _source(kind):
    path = Path(FIXTURE_DIR) / f"revelry-e8b97eca-{kind}.py"
    raw = path.read_bytes()
    assert hashlib.sha256(raw).hexdigest() == SOURCE_HASHES[kind]
    return path, ast.parse(raw, filename=str(path))


def _recorded_consumer():
    path, tree = _source("service")
    recorded = next(node for node in tree.body if isinstance(node, ast.ClassDef) and node.name == "GamesService")
    methods = [node for node in recorded.body if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in METHODS]
    assert {node.name for node in methods} == METHODS
    shell = ast.parse("class RecordedProductionGamesService:\n    pass\n")
    shell.body[0].body = methods
    namespace = {
        "__name__": "recorded_production_consumer", "datetime": datetime, "timezone": timezone,
        "UUID": UUID, "hashlib": hashlib, "hmac": hmac, "json": json, "httpx": httpx,
        "HTTPException": HTTPException, "logger": logging.getLogger("recorded-production-contract"),
        "settings": SimpleNamespace(localplay_integration_secret=SECRET),
    }
    for node in tree.body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            if node.targets[0].id in {"CALLBACK_TERMINAL_EVENTS", "UNSAFE_CALLBACK_KEYS", "_SAFE_LOCALPLAY_DETAILS"}:
                namespace[node.targets[0].id] = ast.literal_eval(node.value)
    exec(compile(ast.fix_missing_locations(shell), str(path), "exec", flags=__future__.annotations.compiler_flag), namespace)
    service = namespace["RecordedProductionGamesService"]()
    service.base_url = "http://candidate.invalid"
    return service, namespace


class CandidateHTTP:
    """Only dispatch through the candidate ASGI TestClient; no network fallback."""

    def __init__(self, client, calls):
        self.client = client
        self.calls = calls

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return None

    def _request(self, method, url, headers):
        parsed = httpx.URL(url)
        assert parsed.host == "candidate.invalid" and not parsed.query
        assert headers == {"Authorization": f"Bearer {SECRET}"}
        self.calls.append((method, parsed.path))
        return self.client.request(method, parsed.path, headers=headers)

    async def get(self, url, *, headers):
        return self._request("GET", url, headers)

    async def delete(self, url, *, headers):
        return self._request("DELETE", url, headers)


@pytest.mark.parametrize("kind", ["quiz", "wmlt"])
def test_actual_old_consumer_fetch_and_delete_use_candidate_stored_owner(monkeypatch, kind):
    monkeypatch.setattr(config, "REVELRY_INTEGRATION_SECRET", SECRET)

    async def no_callback(*_args, **_kwargs):
        return None

    monkeypatch.setattr(main, "_send_revelry_callback", no_callback)
    wallet = main._revelry_party_wallet_id(PARTY)
    if kind == "quiz":
        saved = db.save_quiz_pack(wallet, "Paired quiz", [{"text": "Which?", "options": ["A", "B"], "answer_index": 0}])
        read = db.get_quiz_pack
    else:
        saved = db.save_game_content(wallet, "wmlt", "Paired setup", {"statements": [{"id": 1, "text": "Who is kind?"}]})
        read = db.get_game_content
    old, namespace = _recorded_consumer()
    client = TestClient(main.app)
    calls = []
    namespace["httpx"] = SimpleNamespace(AsyncClient=lambda **_kwargs: CandidateHTTP(client, calls), HTTPError=httpx.HTTPError)
    setup = {"id": "owned-setup", "party_id": PARTY, "localplay_content_id": saved["id"], "status": "ready"}

    def read_setup(setup_id, party_id):
        assert (setup_id, party_id) == (setup["id"], PARTY)
        return dict(setup)

    def update_setup(setup_id, updates):
        assert setup_id == setup["id"]
        setup.update(updates)
        return dict(setup)

    old._get_prepared_setup_for_party = read_setup
    old._update_prepared_setup = update_setup
    metadata = asyncio.run(old.fetch_content_metadata(saved["id"]))
    assert metadata["localplay_content_id"] == saved["id"]
    assert metadata["game_type"] == kind
    assert metadata["status"] == "ready"
    result = asyncio.run(old.delete_prepared_setup(setup["id"], PARTY, role="host"))
    assert result["status"] == "deleted_by_host" and result["deleted_at"]
    assert not result.get("localplay_metadata", {}).get("cleanup_pending")
    assert read(wallet, saved["id"]) is None
    path = f"/integrations/revelry/content/{saved['id']}"
    assert calls == [("GET", path), ("DELETE", path)]


class ClaimLedger:
    """Synthetic durable claim store, with the old unique-event failure shape."""

    def __init__(self):
        self.rows = {}
        self.attempts = 0

    def table(self, name):
        assert name == "localplay_callback_events"
        return self

    def insert(self, row):
        self.pending = dict(row)
        return self

    def execute(self):
        self.attempts += 1
        event_id = self.pending["event_id"]
        if event_id in self.rows:
            raise RuntimeError("synthetic duplicate key 23505")
        self.rows[event_id] = dict(self.pending)
        return SimpleNamespace(data=[dict(self.pending)])


def test_actual_old_callback_route_claims_before_apply_then_acks_retry_as_duplicate(monkeypatch):
    monkeypatch.setattr(config, "REVELRY_INTEGRATION_SECRET", SECRET)
    monkeypatch.setattr(config, "REVELRY_CALLBACK_URL", "http://recorded-consumer.invalid/localplay/callback")
    captured = []

    class CaptureCallback:
        def __init__(self, **_kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def post(self, url, *, content, headers):
            assert url == config.REVELRY_CALLBACK_URL and not captured
            captured.append((content, dict(headers)))
            return httpx.Response(200, json={"ok": True}, request=httpx.Request("POST", url))

    monkeypatch.setattr(main, "httpx", SimpleNamespace(AsyncClient=CaptureCallback))
    session = {"id": "owned-lp-session", "host_app": "revelry", "external_container_type": "party",
               "external_container_id": PARTY, "room_code": "PAIR01", "game_type": "quiz",
               "status": "complete", "joinable": False, "integration_updated_at_us": int(time.time() * 1_000_000)}
    asyncio.run(main._send_revelry_callback("session.completed", {
        "session": session, "result_summary": {"game_type": "quiz", "leaderboard": [{"nickname": "Alice", "score": 97}]},
    }))
    body, headers = captured[0]
    old, namespace = _recorded_consumer()
    ledger = ClaimLedger()
    namespace.update(get_supabase=lambda: ledger, t=lambda name: name)
    mirror = {"id": "owned-revelry-session", "party_id": PARTY, "status": "lobby"}
    attempted_updates = []

    def get_session(localplay_id):
        assert localplay_id == session["id"]
        return dict(mirror)

    def failed_apply(session_id, updates):
        assert session_id == mirror["id"]
        attempted_updates.append(dict(updates))
        raise RuntimeError("synthetic apply failure after durable claim")

    old._get_session_by_localplay = get_session
    old._update_session = failed_apply
    old._resolve_local_revelry_session_id = lambda _value: None
    old._sync_checkin_game_from_callback = lambda *_args: pytest.fail("Failed apply must not sync a mirror")
    path, tree = _source("router")
    route = next(node for node in tree.body if isinstance(node, ast.AsyncFunctionDef) and node.name == "localplay_callback")
    route.decorator_list = []  # Only framework registration/rate-limit wrappers are excluded.

    async def no_broadcast(*_args):
        return None

    route_globals = {"__name__": "recorded_production_router", "service": old, "broadcast": no_broadcast,
                     "Request": Request, "BackgroundTasks": BackgroundTasks}
    module = ast.Module(body=[route], type_ignores=[])
    exec(compile(ast.fix_missing_locations(module), str(path), "exec", flags=__future__.annotations.compiler_flag), route_globals)
    app = FastAPI()
    app.add_api_route("/localplay/callback", route_globals["localplay_callback"], methods=["POST"])
    client = TestClient(app, raise_server_exceptions=False)
    first = client.post("/localplay/callback", content=body, headers=headers)
    assert first.status_code == 500
    assert len(ledger.rows) == 1 and len(attempted_updates) == 1
    assert attempted_updates[0]["status"] == "complete"
    assert attempted_updates[0]["result_summary"]["leaderboard"] == [{"nickname": "Alice", "avatar": None, "score": 97}]

    def recovered_apply(session_id, updates):
        assert session_id == mirror["id"]
        attempted_updates.append(dict(updates))
        mirror.update(updates)
        return dict(mirror)

    old._update_session = recovered_apply  # Storage could now apply the retry, if called.
    retry = client.post("/localplay/callback", content=body, headers=headers)
    assert retry.status_code == 200 and retry.json()["ok"] is True and retry.json()["duplicate"] is True
    assert ledger.attempts == 2 and len(ledger.rows) == 1 and len(attempted_updates) == 1
    assert mirror["status"] == "lobby"  # A successful retry acknowledgment repaired nothing.
