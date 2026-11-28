"""Exact mutation snapshots over real PostgREST, on the opt-in local harness."""
import os
import uuid

import httpx
import jwt
import pytest

import config
import main
from integration_clock import resource_updated_at
from postgrest_harness import DSN, HARNESS_READY, SKIP_REASON, _proxy_base_url, postgrest_stack, sdb, truncate_all
from postgres_target_safety import connect_local_postgres

pytestmark = pytest.mark.skipif(not HARNESS_READY, reason=SKIP_REASON)
QUESTIONS = [{"text":"Question?","options":["A","B"],"answer_index":0}]


@pytest.fixture(params=["games_", "games_gamma_"])
def adapter(sdb, monkeypatch, request):
    monkeypatch.setattr(config, "TABLE_PREFIX", request.param)
    monkeypatch.setattr(sdb, "_client", None)
    return sdb


@pytest.mark.parametrize("prefix", ["games_", "games_gamma_"])
def test_fixture_preserves_runtime_and_restricted_clock_privileges(postgrest_stack, prefix):
    with connect_local_postgres(DSN, autocommit=True) as conn:
        for table in ("quiz_packs", "generated_content", "game_sessions"):
            for privilege in ("SELECT", "INSERT", "UPDATE", "DELETE"):
                assert conn.execute("SELECT has_table_privilege('service_role', %s, %s)",
                                    (f"public.{prefix}{table}", privilege)).fetchone()[0] is True
        # Compare the actual ACL, including PUBLIC, rather than granting broad
        # test access that would hide a regression in the rendered schema.
        acl = conn.execute(
            "SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END, a.privilege_type "
            "FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a WHERE c.oid = %s::regclass",
            (f"public.{prefix}integration_content_tombstones",),
        ).fetchall()
        assert {(role, privilege) for role, privilege in acl if role != 'postgres'} == {
            ('service_role', 'SELECT'), ('service_role', 'INSERT'), ('service_role', 'UPDATE'),
        }
        for role in ("anon", "authenticated", "service_role"):
            for helper in ("stamp_integration_clock", "record_content_deletion_clock", "validate_inserted_integration_clock"):
                assert conn.execute("SELECT has_function_privilege(%s, %s, 'EXECUTE')",
                                    (role, f"public.{prefix}{helper}()")).fetchone()[0] is False
            for rpc in ("save_quiz_pack(text,text,text,jsonb)", "delete_integration_content(text,text,text)", "delete_account(text)"):
                assert conn.execute("SELECT has_function_privilege(%s, %s, 'EXECUTE')",
                                    (role, f"public.{prefix}{rpc}")).fetchone()[0] is (role == "service_role")


def test_fixture_resets_both_prefixes_and_tombstones(postgrest_stack):
    identity = "fixture_reset_" + uuid.uuid4().hex
    with connect_local_postgres(DSN, autocommit=True) as conn:
        for prefix in ("games_", "games_gamma_"):
            conn.execute(f"INSERT INTO {prefix}wallets(id,balance,created_at,updated_at) VALUES (%s,1,1,1)", (identity,))
            conn.execute(f"INSERT INTO {prefix}integration_content_tombstones(content_type,content_id,occurred_at_us) "
                         "VALUES ('game',%s,1)", (identity,))
        truncate_all(postgrest_stack)
        for prefix in ("games_", "games_gamma_"):
            assert conn.execute(f"SELECT 1 FROM {prefix}wallets WHERE id=%s", (identity,)).fetchone() is None
            assert conn.execute(f"SELECT 1 FROM {prefix}integration_content_tombstones WHERE content_id=%s", (identity,)).fetchone() is None


def test_real_rest_content_save_delete_return_exact_payload_and_clock(adapter):
    owner = "clock_" + uuid.uuid4().hex
    quiz = adapter.save_quiz_pack(owner, "First", QUESTIONS)
    changed = adapter.save_quiz_pack(owner, "Second", QUESTIONS, quiz["id"])
    assert quiz["title"] == "First" and changed["title"] == "Second"
    assert resource_updated_at(quiz) < resource_updated_at(changed)
    assert adapter.delete_quiz_pack("stranger", quiz["id"], return_snapshot=True) is None
    deleted = adapter.delete_quiz_pack(owner, quiz["id"], return_snapshot=True)
    assert deleted["title"] == "Second" and resource_updated_at(deleted) > resource_updated_at(changed)
    assert adapter.get_quiz_pack(owner, quiz["id"]) is None
    content = adapter.save_game_content(owner, "drawing", "Original", {"game":{"prompts":["cat"]}})
    updated = adapter.save_game_content(owner, "drawing", "Edited", {"game":{"prompts":["dog"]}}, content["id"])
    assert resource_updated_at(content) < resource_updated_at(updated)
    assert content["payload"]["game"]["prompts"] == ["cat"]
    assert adapter.delete_game_content("stranger", content["id"], return_snapshot=True) is None
    removed = adapter.delete_game_content(owner, content["id"], return_snapshot=True)
    assert removed["title"] == "Edited" and removed["payload"]["game"]["prompts"] == ["dog"]
    assert resource_updated_at(removed) > resource_updated_at(updated)
    assert adapter.get_game_content(owner, content["id"]) is None


def test_real_rest_rejects_tombstone_delete_and_client_access(adapter):
    owner = "clock_acl_" + uuid.uuid4().hex
    content = adapter.save_game_content(owner, "drawing", "Retained clock", {"game":{"prompts":["cat"]}})
    deleted = adapter.delete_game_content(owner, content["id"], return_snapshot=True)
    client = adapter._sb()
    filters = {"content_type":"eq.game", "content_id":f"eq.{content['id']}"}
    before = client.select("integration_content_tombstones", filters=filters)
    assert len(before) == 1 and before[0]["occurred_at_us"] == deleted["integration_updated_at_us"]
    with pytest.raises(adapter.SupabaseDBError) as denied:
        client.delete("integration_content_tombstones", filters=filters)
    assert denied.value.code == "42501"
    assert client.select("integration_content_tombstones", filters=filters) == before
    # Sign only local fixture actors with the same synthetic secret as the
    # loopback-only stack. Neither client role can read retained clocks or call
    # the service-only deletion RPC despite Supabase-like default privileges.
    secret = os.getenv("PARITY_JWT_SECRET", "parity-postgrest-jwt-secret-at-least-32-chars-long")
    for role in ("anon", "authenticated"):
        headers = {"Authorization":f"Bearer {jwt.encode({'role':role}, secret, algorithm='HS256')}"}
        response = httpx.get(f"{config.SUPABASE_URL}/rest/v1/{config.TABLE_PREFIX}integration_content_tombstones",
                             params=filters, headers=headers, timeout=5)
        assert response.status_code in (401, 403) and response.json()["code"] == "42501"
        response = httpx.post(f"{config.SUPABASE_URL}/rest/v1/rpc/{config.TABLE_PREFIX}delete_integration_content",
                              json={"p_owner_wallet_id":owner,"p_content_id":content["id"],"p_content_type":"game"},
                              headers=headers, timeout=5)
        assert response.status_code in (401, 403) and response.json()["code"] == "42501"
    assert client.select("integration_content_tombstones", filters=filters) == before


@pytest.mark.parametrize("terminal", ["cancelled","expired","superseded","complete"])
def test_real_rest_terminal_poll_uses_exact_saved_transition_clock(adapter, terminal):
    identity = uuid.uuid4().hex
    initial = adapter.create_game_session({"id":identity,"host_app":"revelry","external_container_id":identity,"external_container_type":"party","game_type":"quiz","room_code":identity[:6]})
    started = adapter.update_game_session(identity,{"status":"active","started_at":initial["created_at"]})
    closed = adapter.update_game_session(identity,{"status":terminal,"joinable":False})
    assert resource_updated_at(initial) < resource_updated_at(started) < resource_updated_at(closed)
    assert main._format_session(closed)["updated_at"] == resource_updated_at(closed)
    assert main._format_session(adapter.get_game_session(identity))["updated_at"] == resource_updated_at(closed)
    assert main._format_session(closed)["status"] == terminal and main._format_session(closed)["joinable"] is False


def test_real_rest_rejects_caller_clock_authority(adapter):
    identity = uuid.uuid4().hex
    client = adapter._sb()
    original = client.insert("generated_content",{"id":identity,"wallet_id":"owner","content_type":"drawing","title":"Original","payload":{},"created_at":1,"updated_at":1,"integration_updated_at_us":999999999999999999})[0]
    assert original["integration_updated_at_us"] < 10**16
    current = original
    for attempted in (1,999999999999999999):
        updated = client.update("generated_content",{"integration_updated_at_us":attempted},filters={"id":f"eq.{identity}"})[0]
        assert updated["title"] == "Original" and updated["updated_at"] == 1
        assert current["integration_updated_at_us"] < updated["integration_updated_at_us"] < 10**16
        current = updated
