"""Explicit network-none Docker fixture, no hosted DB or DSN support."""
import json
import os
from pathlib import Path
import re
import subprocess
import uuid

import pytest

import supabase_db

ROOT = Path(__file__).resolve().parents[2]
CONTAINER = os.environ.get("LOCALPLAY_PRIVATE_CALLBACK_CONTAINER", "")
pytestmark = pytest.mark.skipif(not CONTAINER, reason="requires explicit owned network-none Docker fixture")
PARTY_OWNER = "revelry:party:11111111-1111-4111-8111-111111111111"
MARKER = "-- Owner-bound deleted-content metadata for Revelry reconciliation."


def lit(value):
    return "'" + str(value).replace("'", "''") + "'"


class SQL:
    def __init__(self, name): self.name = name
    def run(self, query, check=True):
        result = subprocess.run(["docker", "exec", "-i", CONTAINER, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", self.name],
                                input="SET statement_timeout='20s'; SET lock_timeout='2s';\n" + query, text=True, capture_output=True, timeout=25)
        if check:
            assert result.returncode == 0, result.stderr
        return result
    def json(self, query): return json.loads(self.run(query).stdout)


@pytest.fixture(params=["games_", "games_gamma_"])
def pg(request):
    assert re.fullmatch(r"localplay-private-callback-[A-Za-z0-9-]+", CONTAINER)
    info = json.loads(subprocess.check_output(["docker", "inspect", CONTAINER], text=True))[0]
    assert info["Config"]["Labels"].get("codex.task") == CONTAINER
    assert info["HostConfig"]["NetworkMode"] == "none"
    assert not info["HostConfig"].get("PortBindings")
    assert not any(mount["Type"] == "bind" for mount in info["Mounts"])
    admin = SQL("postgres")
    name = "private_callback_" + uuid.uuid4().hex
    admin.run(f'CREATE DATABASE "{name}";')
    fixture = SQL(name)
    fixture.prefix = request.param
    try:
        for role in ("anon", "authenticated", "service_role"):
            fixture.run(f"DO $$ BEGIN CREATE ROLE {role} NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;")
        for filename in ("games-schema.sql", "games-gamma-schema.sql"):
            fixture.run((ROOT / "sql" / filename).read_text().split(MARKER)[0])
        fixture.run("CREATE TABLE other_app_sentinel(id INT PRIMARY KEY, value TEXT); INSERT INTO other_app_sentinel VALUES(1,'untouched');")
        yield fixture
    finally:
        admin.run(f'DROP DATABASE "{name}";')


def migrate(pg):
    suffix = "_gamma" if pg.prefix == "games_gamma_" else ""
    pg.run((ROOT / "sql" / "migrations" / f"20261013T010000_integration_deleted_content_ownership{suffix}.sql").read_text())


def insert_game(pg, owner=PARTY_OWNER, identifier="content"):
    return pg.json(f"INSERT INTO {pg.prefix}generated_content(id,wallet_id,content_type,title,payload,created_at,updated_at) "
                   f"VALUES({lit(identifier)},{lit(owner)},'drawing','Private title','{{\"private\":true}}',1,1) RETURNING to_jsonb({pg.prefix}generated_content);")


def tomb(pg, identifier="content"):
    return pg.json(f"SELECT to_jsonb(t) FROM {pg.prefix}integration_content_tombstones t WHERE content_id={lit(identifier)};")


def other_catalog(pg):
    other = "games_" if pg.prefix == "games_gamma_" else "games_gamma_"
    return pg.json(f"SELECT jsonb_build_object('function',pg_get_functiondef({lit('public.' + other + 'record_content_deletion_clock()')}::regprocedure),'columns',"
                  f"(SELECT jsonb_agg(to_jsonb(c) ORDER BY ordinal_position) FROM information_schema.columns c WHERE table_schema='public' AND table_name={lit(other + 'integration_content_tombstones')}));")


def test_additive_idempotent_migration_preserves_old_data_other_app_and_acl(pg):
    original = insert_game(pg)
    pg.run(f"DELETE FROM {pg.prefix}generated_content WHERE id='content';")
    before = tomb(pg)
    unrelated = other_catalog(pg)
    migrate(pg)
    once = tomb(pg)
    migrate(pg)
    assert tomb(pg) == once == {**before, "external_owner_scope": None}
    assert once["occurred_at_us"] > original["integration_updated_at_us"]
    assert other_catalog(pg) == unrelated
    assert pg.run("SELECT value FROM other_app_sentinel WHERE id=1;").stdout.strip() == "untouched"
    for role in ("anon", "authenticated"):
        assert pg.run(f"SELECT has_table_privilege('{role}','{pg.prefix}integration_content_tombstones','SELECT');").stdout.strip() == "f"
    assert pg.run(f"SELECT has_function_privilege('service_role','{pg.prefix}record_content_deletion_clock()','EXECUTE');").stdout.strip() == "f"
    assert pg.run(f"SELECT has_table_privilege('service_role','{pg.prefix}integration_content_tombstones','DELETE');").stdout.strip() == "f"


@pytest.mark.parametrize("kind", ["quiz", "game"])
def test_old_writer_physical_delete_captures_old_owner_and_later_clock(pg, kind):
    migrate(pg)
    if kind == "quiz":
        created = pg.json(f"SELECT {pg.prefix}save_quiz_pack({lit(PARTY_OWNER)},'content','Private title','[]');")["pack"]
        table = "quiz_packs"
    else:
        created = insert_game(pg)
        table = "generated_content"
    # Each psql invocation is a fresh connection; caller supplies no new column.
    pg.run(f"BEGIN; DELETE FROM {pg.prefix}{table} WHERE id='content'; ROLLBACK;")
    assert pg.run(f"SELECT count(*) FROM {pg.prefix}integration_content_tombstones WHERE content_id='content';").stdout.strip() == "0"
    pg.run(f"DELETE FROM {pg.prefix}{table} WHERE id='content';")
    deleted = tomb(pg)
    assert deleted["external_owner_scope"] == PARTY_OWNER
    assert deleted["occurred_at_us"] > created["integration_updated_at_us"]
    assert set(deleted) == {"content_type", "content_id", "occurred_at_us", "external_owner_scope"}
    assert "Private" not in json.dumps(deleted)
    assert tomb(pg) == deleted  # Reading does not advance the stored resource clock.


@pytest.mark.parametrize("owner", ["personal-wallet", "otherapp:party:opaque", "revelry:party:"])
def test_non_party_owners_never_persist_in_tombstone(pg, owner):
    migrate(pg)
    insert_game(pg, owner)
    pg.run(f"DELETE FROM {pg.prefix}generated_content WHERE id='content';")
    assert tomb(pg)["external_owner_scope"] is None
    assert owner not in json.dumps(tomb(pg))


def test_snapshot_and_owner_filtered_adapter_match_actual_deleted_clock(pg, monkeypatch):
    migrate(pg)
    created = insert_game(pg)
    # The DELETE snapshot/trigger are one transaction. Caller owner is only a
    # predicate; OLD.wallet_id, not caller-provided input, binds the tombstone.
    assert pg.json(f"SELECT COALESCE({pg.prefix}delete_integration_content('revelry:party:wrong','content','game'),'null'::jsonb);") is None
    assert pg.run(f"SELECT count(*) FROM {pg.prefix}integration_content_tombstones;").stdout.strip() == "0"
    snapshot = pg.json(f"SELECT {pg.prefix}delete_integration_content({lit(PARTY_OWNER)},'content','game');")
    deleted = tomb(pg)
    assert snapshot["integration_updated_at_us"] == deleted["occurred_at_us"] > created["integration_updated_at_us"]
    class Adapter:
        def select(self, table, *, select="*", filters=None, order="", limit=None):
            assert table in {"quiz_packs", "integration_content_tombstones"}
            assert re.fullmatch(r"[a-z_,]+", select)
            conditions = []
            for key, value in filters.items():
                assert key in {"id", "owner_wallet_id", "deleted_at", "content_id", "external_owner_scope"}
                conditions.append(f"{key} IS NOT NULL" if value == "not.is.null" else f"{key}={lit(value.removeprefix('eq.'))}")
            query = f"SELECT {select} FROM {pg.prefix}{table} WHERE {' AND '.join(conditions)}"
            if order:
                assert order == "occurred_at_us.desc"
                query += " ORDER BY occurred_at_us DESC"
            query += " LIMIT 1"
            return pg.json(f"SELECT COALESCE(jsonb_agg(to_jsonb(row)),'[]'::jsonb) FROM ({query}) row;")
    monkeypatch.setattr(supabase_db, "_sb", Adapter)
    assert supabase_db.get_deleted_integration_content(PARTY_OWNER, "content") == {"id": "content", "integration_updated_at_us": deleted["occurred_at_us"]}
    assert supabase_db.get_deleted_integration_content("revelry:party:wrong", "content") is None


def test_recreate_and_redelete_moves_clock_and_owner_atomically(pg):
    migrate(pg)
    insert_game(pg)
    pg.run(f"DELETE FROM {pg.prefix}generated_content WHERE id='content';")
    first = tomb(pg)
    second = insert_game(pg, "revelry:party:second")
    assert second["integration_updated_at_us"] > first["occurred_at_us"]
    pg.run(f"DELETE FROM {pg.prefix}generated_content WHERE id='content';")
    assert tomb(pg)["external_owner_scope"] == "revelry:party:second"
    assert tomb(pg)["occurred_at_us"] > second["integration_updated_at_us"]
