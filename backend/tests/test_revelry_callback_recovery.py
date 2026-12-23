"""Provider-free retry authentication and ownership-proven deleted snapshots."""
import asyncio
import hashlib
import hmac
import json
import sqlite3
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient

import config
import db
import main
import supabase_db
from integration_clock import resource_updated_at
from socket_manager import socket_manager

PARTY = "11111111-1111-4111-8111-111111111111"
OWNER = f"revelry:party:{PARTY}"
SECRET = "synthetic-retry-test-secret"
QUESTIONS = [{"text": "Private question", "options": ["A", "B"], "answer_index": 0}]


@pytest.mark.parametrize("runtime", [False, True])
@pytest.mark.parametrize("failure", [429, 503, "transport"])
def test_retry_resigns_current_attempt_without_changing_event(monkeypatch, runtime, failure):
    clock = [1791630000]
    calls = []
    monkeypatch.setattr(config, "REVELRY_CALLBACK_URL", "https://callback.invalid")
    monkeypatch.setattr(config, "REVELRY_INTEGRATION_SECRET", SECRET)
    monkeypatch.setattr(main.time, "time", lambda: clock[0])
    def post(url, *, content, headers):
        calls.append({"raw": content, "headers": dict(headers), "now": clock[0]})
        request = httpx.Request("POST", url)
        if len(calls) < 3:
            if failure == "transport":
                raise httpx.ConnectError("synthetic", request=request)
            return httpx.Response(failure, request=request)
        return httpx.Response(200, request=request)
    class AsyncClient:
        def __init__(self, **kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *args): pass
        async def post(self, *args, **kwargs): return post(*args, **kwargs)
    class SyncClient:
        def __init__(self, **kwargs): pass
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def post(self, *args, **kwargs): return post(*args, **kwargs)
    def advance(_delay): clock[0] += 400  # Authentication window elapsed; no actual sleep.
    async def advance_async(delay): advance(delay)
    monkeypatch.setattr(main.httpx, "AsyncClient", AsyncClient)
    monkeypatch.setattr(main.httpx, "Client", SyncClient)
    monkeypatch.setattr(main.asyncio, "sleep", advance_async)
    monkeypatch.setattr(main.time, "sleep", advance)
    snapshot = {"id": "owned-session", "host_app": "revelry", "external_container_type": "party",
                "external_container_id": PARTY, "status": "complete", "game_type": "quiz",
                "integration_updated_at_us": 1791629999123456}
    if runtime:
        socket_manager._send_integration_callback("game.completed", snapshot)
    else:
        asyncio.run(main._send_revelry_callback("game.completed", {"session": snapshot}))
    assert len(calls) == 3
    assert len({call["raw"] for call in calls}) == 1
    assert len({call["headers"]["X-LocalPlay-Event-Id"] for call in calls}) == 1
    body = json.loads(calls[0]["raw"])
    assert body["occurred_at"] == resource_updated_at(snapshot)
    assert body["idempotency_key"] == "game.completed:owned-session:v1"
    assert len({call["headers"]["X-LocalPlay-Signature"] for call in calls}) == 3
    for call in calls:
        timestamp = call["headers"]["X-LocalPlay-Timestamp"]
        assert timestamp == str(call["now"])
        expected = hmac.new(SECRET.encode(), f"{timestamp}.".encode() + call["raw"], hashlib.sha256).hexdigest()
        assert call["headers"]["X-LocalPlay-Signature"] == f"sha256={expected}"


def save(kind, owner=OWNER, content_id="owned-content"):
    if kind == "quiz":
        return db.save_quiz_pack(owner, "Private title", QUESTIONS, content_id)
    return db.save_game_content(owner, "drawing", "Private title", {"game": {"prompts": ["Private prompt"]}}, content_id)


@pytest.mark.parametrize("kind", ["quiz", "game"])
@pytest.mark.parametrize("physical", [False, True])
def test_deleted_get_returns_owner_bound_exact_clock_no_payload(monkeypatch, kind, physical):
    monkeypatch.setattr(config, "REVELRY_INTEGRATION_SECRET", SECRET)
    monkeypatch.setattr(config, "REVELRY_CALLBACK_URL", "")
    created = save(kind)
    if physical:
        # Genuine old connection with no custom UDFs; trigger must capture scope.
        conn = sqlite3.connect(db.DB_PATH)
        table = "custom_quiz_packs" if kind == "quiz" else "generated_content"
        conn.execute(f"DELETE FROM {table} WHERE id=?", (created["id"],))
        conn.commit()
        conn.close()
        snapshot = db.get_deleted_integration_content(OWNER, created["id"])
    else:
        delete = db.delete_quiz_pack if kind == "quiz" else db.delete_game_content
        snapshot = delete(OWNER, created["id"], return_snapshot=True)
    assert snapshot["integration_updated_at_us"] > created["integration_updated_at_us"]
    with TestClient(main.app) as client:
        params = {"external_container_id": PARTY, "include_payload": "true"}
        response = client.get(f"/integrations/revelry/content/{created['id']}", params=params, headers={"Authorization": f"Bearer {SECRET}"})
        assert response.status_code == 200, response.text
        summary = response.json()
        expected = {"localplay_content_id": created["id"], "host_app": "revelry", "external_container_type": "party",
                    "external_container_id": PARTY, "status": "deleted_by_host", "updated_at": resource_updated_at(snapshot)}
        assert summary == {**expected, "content": expected}
        again = client.get(f"/integrations/revelry/content/{created['id']}", params=params, headers={"Authorization": f"Bearer {SECRET}"})
        assert again.json() == summary
        params["external_container_type"] = "workspace"
        wrong_type = client.get(f"/integrations/revelry/content/{created['id']}", params=params, headers={"Authorization": f"Bearer {SECRET}"})
        assert wrong_type.status_code == 403
        params["external_container_type"] = "party"
        params["external_container_id"] = "wrong-party"
        denied = client.get(f"/integrations/revelry/content/{created['id']}", params=params, headers={"Authorization": f"Bearer {SECRET}"})
        assert denied.status_code == 404
        assert client.get(f"/integrations/revelry/content/{created['id']}", params=params).status_code == 401


def test_historical_ownerless_tombstone_is_not_backfilled_or_adopted():
    connection = db._get_conn()
    connection.execute("INSERT INTO integration_content_tombstones(content_type,content_id,occurred_at_us) VALUES('game','historical',1791630000000000)")
    connection.commit()
    before = dict(connection.execute("SELECT * FROM integration_content_tombstones").fetchone())
    db._migrate_integration_resource_clocks()
    assert dict(connection.execute("SELECT * FROM integration_content_tombstones").fetchone()) == before
    assert db.get_deleted_integration_content(OWNER, "historical") is None


def test_upgrade_from_original_clock_schema_keeps_history_and_upgrades_old_writer():
    conn = db._get_conn()
    for table in ("custom_quiz_packs", "generated_content"):
        conn.execute(f"DROP TRIGGER integration_clock_{table}_delete")
    conn.execute("ALTER TABLE integration_content_tombstones DROP COLUMN external_owner_scope")
    conn.execute("INSERT INTO integration_content_tombstones(content_type,content_id,occurred_at_us) VALUES('game','historical',1791630000000000)")
    conn.commit()
    db._migrate_integration_resource_clocks()
    db._migrate_integration_resource_clocks()
    history = dict(conn.execute("SELECT * FROM integration_content_tombstones WHERE content_id='historical'").fetchone())
    assert history["occurred_at_us"] == 1791630000000000 and history["external_owner_scope"] is None
    created = save("game")
    legacy = sqlite3.connect(db.DB_PATH)
    legacy.execute("DELETE FROM generated_content WHERE id=?", (created["id"],))
    legacy.commit()
    legacy.close()
    assert db.get_deleted_integration_content(OWNER, created["id"])["integration_updated_at_us"] > created["integration_updated_at_us"]


@pytest.mark.parametrize("host,kind", [("other-app", "party"), ("revelry", "workspace")])
def test_content_metadata_rejects_foreign_context_before_db(monkeypatch, host, kind):
    from fastapi import HTTPException
    context = SimpleNamespace(host_app=host, external_container_type=kind, external_container_id=PARTY)
    monkeypatch.setattr(main, "_require_authoring_or_service", lambda *args: (context, None, None))
    monkeypatch.setattr(db, "get_quiz_pack", lambda *args: pytest.fail("wrong host/type must not read DB"))
    with pytest.raises(HTTPException) as error:
        asyncio.run(main.get_revelry_content("owned-content", None, external_container_id=PARTY))
    assert error.value.status_code == 403


def test_browser_authoring_retains_deleted_content_not_found_contract(monkeypatch):
    from fastapi import HTTPException
    created = save("quiz")
    db.delete_quiz_pack(OWNER, created["id"])
    context = SimpleNamespace(host_app="revelry", external_container_type="party", external_container_id=PARTY)
    monkeypatch.setattr(main, "_require_authoring_or_service", lambda *args: (context, None, {"content_id": created["id"]}))
    monkeypatch.setattr(db, "get_deleted_integration_content", lambda *args: pytest.fail("browser must not get service recovery snapshot"))
    with pytest.raises(HTTPException) as error:
        asyncio.run(main.get_revelry_content(created["id"], None, include_payload=True, external_container_id=PARTY))
    assert error.value.status_code == 404


@pytest.mark.parametrize("prefix,suffix", [("games_", ""), ("games_gamma_", "_gamma")])
def test_bootstrap_and_targeted_followup_are_identical_and_env_scoped(prefix, suffix):
    root = Path(__file__).resolve().parents[2]
    template = (root / "sql/templates/games-schema.template.sql").read_text()
    rendered = (root / f"sql/games{'-gamma' if suffix else ''}-schema.sql").read_text()
    assert rendered == template.replace("__PREFIX__", prefix)
    marker = "-- Owner-bound deleted-content metadata for Revelry reconciliation."
    target = (root / f"sql/migrations/20261013T010000_integration_deleted_content_ownership{suffix}.sql").read_text()
    assert target[target.index(marker):].removesuffix("COMMIT;\n") == rendered[rendered.index(marker):]
    assert "SET LOCAL lock_timeout='2s';" in target and "SET LOCAL statement_timeout='30s';" in target
    assert "DROP " not in target and "UPDATE public." not in target
    other = "games_" if suffix else "games_gamma_"
    if suffix:
        assert "public.games_" not in target.replace("public.games_gamma_", "")
    else:
        assert other not in target


@pytest.mark.parametrize("owner", ["personal-wallet", "otherapp:party:opaque", "revelry:party:"])
def test_physical_deletion_never_retains_personal_or_other_app_owner(owner):
    created = save("game", owner=owner)
    db.delete_game_content(owner, created["id"])
    tomb = dict(db._get_conn().execute("SELECT * FROM integration_content_tombstones").fetchone())
    assert tomb["external_owner_scope"] is None
    assert owner not in json.dumps(tomb)
    assert db.get_deleted_integration_content(owner, created["id"]) is None


def test_recreation_overrides_stale_tombstone_then_redelete_rebinds_owner(monkeypatch):
    first = save("game")
    deleted = db.delete_game_content(OWNER, first["id"], return_snapshot=True)
    second_owner = "revelry:party:second"
    second = save("game", owner=second_owner)
    assert second["integration_updated_at_us"] > deleted["integration_updated_at_us"]
    later = db.delete_game_content(second_owner, second["id"], return_snapshot=True)
    assert later["integration_updated_at_us"] > second["integration_updated_at_us"]
    assert db.get_deleted_integration_content(OWNER, first["id"]) is None
    assert db.get_deleted_integration_content(second_owner, second["id"])["integration_updated_at_us"] == later["integration_updated_at_us"]


@pytest.mark.parametrize("quiz", [False, True])
def test_supabase_adapter_uses_owner_filtered_safe_columns(monkeypatch, quiz):
    calls = []
    class Adapter:
        def select(self, table, **kwargs):
            calls.append((table, kwargs))
            assert kwargs["filters"]["id" if table == "quiz_packs" else "content_id"] == "eq.deleted"
            assert kwargs["filters"]["owner_wallet_id" if table == "quiz_packs" else "external_owner_scope"] == f"eq.{OWNER}"
            if table == "quiz_packs":
                assert kwargs["filters"]["deleted_at"] == "not.is.null"
                assert kwargs["select"] == "id,integration_updated_at_us,updated_at"
                return [{"id": "deleted", "integration_updated_at_us": 123456, "updated_at": 1}] if quiz else []
            assert kwargs["select"] == "content_id,occurred_at_us"
            return [{"content_id": "deleted", "occurred_at_us": 123456}]
    monkeypatch.setattr(supabase_db, "_sb", Adapter)
    assert supabase_db.get_deleted_integration_content(OWNER, "deleted")["integration_updated_at_us"] == 123456
    assert len(calls) == (1 if quiz else 2)


def test_missing_owner_migration_is_not_disguised_as_not_found(monkeypatch):
    class Adapter:
        def select(self, table, **kwargs):
            if table == "quiz_packs": return []
            raise supabase_db.SupabaseDBError("Missing reviewed ownership column")
    monkeypatch.setattr(supabase_db, "_sb", Adapter)
    with pytest.raises(supabase_db.SupabaseDBError, match="Missing reviewed"):
        supabase_db.get_deleted_integration_content(OWNER, "deleted")
