"""Characterize the deployed e8b97eca consumer against the production candidate.

That consumer's service GET/DELETE omit party query parameters. Compatibility
must preserve the scoped authoring and explicit-party paths. All rows,
credentials and callbacks below are local synthetic test fixtures.
"""

import pytest
from fastapi.testclient import TestClient

import config
import db
import main
import jwt
import time
import supabase_db


PARTY_ID = "production-compat-owned-party"
OTHER_PARTY_ID = "production-compat-other-party"
SERVICE_SECRET = "production-compat-synthetic-service-secret"


def _save_content(owner_wallet_id, kind, content_id=None):
    if kind == "quiz":
        return db.save_quiz_pack(owner_wallet_id, "Owned compatibility quiz", [{
            "text": "Which value?", "options": ["A", "B"], "answer_index": 0,
        }], pack_id=content_id)
    return db.save_game_content(
        owner_wallet_id, "wmlt", "Owned compatibility setup", {"prompts": ["Who is kind?"]},
        content_id=content_id,
    )


def _author_headers(party_id, content_id="", capabilities=None):
    token, _expires, _context = main._create_authoring_token(
        main.RevelryExternalContext(external_container_id=party_id),
        main.RevelryActor(capabilities=capabilities if capabilities is not None else ["author_content"]),
        "quiz", "edit", content_id=content_id,
    )
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def content_fixture(monkeypatch, request):
    monkeypatch.setattr(config, "REVELRY_INTEGRATION_SECRET", SERVICE_SECRET)

    async def no_external_callback(*_args, **_kwargs):
        return None

    monkeypatch.setattr(main, "_send_revelry_callback", no_external_callback)
    wallet_id = main._revelry_party_wallet_id(PARTY_ID)
    content = _save_content(wallet_id, request.param)
    read = db.get_quiz_pack if request.param == "quiz" else db.get_game_content
    return TestClient(main.app), content["id"], lambda: read(wallet_id, content["id"])


@pytest.mark.parametrize("content_fixture", ["quiz", "wmlt"], indirect=True)
def test_deployed_consumer_bearer_only_content_requests_use_stored_party(content_fixture):
    """Exact old producer request shape: valid bearer, no party query string."""
    client, content_id, read_owned = content_fixture
    headers = {"Authorization": f"Bearer {SERVICE_SECRET}"}
    url = f"/integrations/revelry/content/{content_id}"

    response = client.get(url, headers=headers)
    assert response.status_code == 200
    assert response.json()["localplay_content_id"] == content_id
    assert read_owned() is not None
    response = client.delete(url, headers=headers)
    assert response.status_code == 200
    assert response.json()["status"] == "deleted_by_host"
    assert read_owned() is None


@pytest.mark.parametrize("content_fixture", ["quiz", "wmlt"], indirect=True)
def test_party_bound_service_content_requests_preserve_ownership(content_fixture):
    client, content_id, read_owned = content_fixture
    headers = {"Authorization": f"Bearer {SERVICE_SECRET}"}
    url = f"/integrations/revelry/content/{content_id}"

    for method in ("GET", "DELETE"):
        response = client.request(method, url, headers=headers, params={
            "external_container_id": OTHER_PARTY_ID, "external_container_type": "party",
        })
        assert response.status_code == 404
        assert read_owned() is not None

    response = client.get(url, headers=headers, params={
        "external_container_id": PARTY_ID, "external_container_type": "party",
    })
    assert response.status_code == 200
    assert response.json()["localplay_content_id"] == content_id

    response = client.delete(url, headers=headers, params={
        "external_container_id": PARTY_ID, "external_container_type": "party",
    })
    assert response.status_code == 200
    assert response.json()["status"] == "deleted_by_host"
    assert read_owned() is None


@pytest.mark.parametrize("content_fixture", ["quiz", "wmlt"], indirect=True)
@pytest.mark.parametrize("credential", ["missing", "invalid", "expired_authoring"])
def test_bearer_only_owner_lookup_requires_authentication_first(content_fixture, monkeypatch, credential):
    client, content_id, _read_owned = content_fixture
    headers = {}
    if credential == "invalid":
        headers["Authorization"] = "Bearer invalid-synthetic-credential"
    elif credential == "expired_authoring":
        token = jwt.encode({
            "iss": "localplay", "type": "revelry_authoring", "iat": int(time.time()) - 60,
            "exp": int(time.time()) - 1, "jti": "expired-synthetic-jti",
            "launch_context": {"host_app": "revelry", "external_container_id": PARTY_ID},
        }, SERVICE_SECRET, algorithm="HS256")
        headers["Authorization"] = f"Bearer {token}"

    def forbidden_database_access():
        raise AssertionError("Unauthenticated content lookup reached the database")

    monkeypatch.setattr(db, "_get_conn", forbidden_database_access)
    for method in ("GET", "DELETE"):
        response = client.request(method, f"/integrations/revelry/content/{content_id}", headers=headers)
        assert response.status_code == 401


@pytest.mark.parametrize("content_fixture", ["quiz", "wmlt"], indirect=True)
def test_authoring_jwt_keeps_signed_party_and_content_scope(content_fixture):
    client, content_id, read_owned = content_fixture
    url = f"/integrations/revelry/content/{content_id}"
    assert client.get(url, headers=_author_headers(PARTY_ID, content_id)).status_code == 200
    for method in ("GET", "DELETE"):
        assert client.request(method, url, headers=_author_headers(OTHER_PARTY_ID, content_id)).status_code == 404
        assert client.request(method, url, headers=_author_headers(PARTY_ID, "another-content-id")).status_code == 403
        assert read_owned() is not None
    assert client.delete(url, headers=_author_headers(PARTY_ID, content_id, capabilities=["play_game"])).status_code == 403
    assert read_owned() is not None


@pytest.mark.parametrize("content_fixture", ["quiz", "wmlt"], indirect=True)
@pytest.mark.parametrize("public_kind", ["quiz", "wmlt"])
def test_bearer_only_fallback_never_adopts_public_wallet_content(content_fixture, public_kind):
    client, _owned_id, _read_owned = content_fixture
    content = _save_content("public-user-wallet", public_kind)
    read = db.get_quiz_pack if public_kind == "quiz" else db.get_game_content
    url = f"/integrations/revelry/content/{content['id']}"
    for method in ("GET", "DELETE"):
        response = client.request(method, url, headers={"Authorization": f"Bearer {SERVICE_SECRET}"})
        assert response.status_code == 404
        assert read("public-user-wallet", content["id"]) is not None


@pytest.mark.parametrize("content_fixture", ["quiz"], indirect=True)
@pytest.mark.parametrize("second_owner", [PARTY_ID, OTHER_PARTY_ID, "public-user-wallet"])
def test_bearer_only_fallback_refuses_ambiguous_cross_table_content_ids(content_fixture, second_owner):
    client, content_id, read_owned = content_fixture
    second_wallet = main._revelry_party_wallet_id(second_owner) if second_owner != "public-user-wallet" else second_owner
    _save_content(second_wallet, "wmlt", content_id)
    url = f"/integrations/revelry/content/{content_id}"
    for method in ("GET", "DELETE"):
        response = client.request(method, url, headers={"Authorization": f"Bearer {SERVICE_SECRET}"})
        assert response.status_code == 404
        assert read_owned() is not None
        assert db.get_game_content(second_wallet, content_id) is not None


@pytest.mark.parametrize("content_fixture", ["quiz", "wmlt"], indirect=True)
def test_bearer_only_fallback_rejects_nonparty_context(content_fixture, monkeypatch):
    client, content_id, _read_owned = content_fixture

    def forbidden_database_access():
        raise AssertionError("Unsupported context reached the database")

    monkeypatch.setattr(db, "_get_conn", forbidden_database_access)
    for method in ("GET", "DELETE"):
        response = client.request(
            method, f"/integrations/revelry/content/{content_id}",
            headers={"Authorization": f"Bearer {SERVICE_SECRET}"},
            params={"external_container_type": "another-container-type"},
        )
        assert response.status_code == 403


@pytest.mark.parametrize("content_fixture", ["quiz", "wmlt"], indirect=True)
def test_bearer_only_missing_content_fails_closed(content_fixture):
    client, _content_id, _read_owned = content_fixture
    for method in ("GET", "DELETE"):
        response = client.request(
            method, "/integrations/revelry/content/missing-synthetic-content",
            headers={"Authorization": f"Bearer {SERVICE_SECRET}"},
        )
        assert response.status_code == 404


@pytest.mark.parametrize("content_fixture", ["quiz", "wmlt"], indirect=True)
def test_bearer_only_deleted_content_metadata_requires_durable_owner_proof(content_fixture):
    client, content_id, read_owned = content_fixture
    url = f"/integrations/revelry/content/{content_id}"
    service_headers = {"Authorization": f"Bearer {SERVICE_SECRET}"}
    assert client.delete(url, headers=service_headers, params={
        "external_container_id": PARTY_ID,
    }).status_code == 200
    assert read_owned() is None
    response = client.get(url, headers=service_headers)
    assert response.status_code == 200
    payload = response.json()
    assert payload["localplay_content_id"] == content_id
    assert payload["status"] == "deleted_by_host"
    assert payload["updated_at"]
    assert "quiz" not in payload and "content_payload" not in payload
    assert client.get(url, headers=_author_headers(PARTY_ID, content_id)).status_code == 404
    assert client.get(url, headers=service_headers, params={
        "external_container_id": OTHER_PARTY_ID,
    }).status_code == 404
    assert client.delete(url, headers=service_headers).status_code == 404


@pytest.mark.parametrize("content_fixture", ["wmlt"], indirect=True)
def test_bearer_only_historical_ownerless_deletion_cannot_guess_party(content_fixture):
    client, content_id, _read_owned = content_fixture
    wallet_id = main._revelry_party_wallet_id(PARTY_ID)
    assert db.delete_game_content(wallet_id, content_id)
    conn = db._get_conn()
    conn.execute(
        "UPDATE integration_content_tombstones SET external_owner_scope = NULL "
        "WHERE content_type = 'game' AND content_id = ?", (content_id,),
    )
    conn.commit()
    for method in ("GET", "DELETE"):
        response = client.request(
            method, f"/integrations/revelry/content/{content_id}",
            headers={"Authorization": f"Bearer {SERVICE_SECRET}"},
        )
        assert response.status_code == 404


@pytest.mark.parametrize("content_fixture", ["wmlt"], indirect=True)
@pytest.mark.parametrize("owner", ["revelry:party:", "revelry:party: space ", "revelry:party:bad\x01party"])
def test_bearer_only_fallback_refuses_malformed_stored_party_scope(content_fixture, owner):
    client, _content_id, _read_owned = content_fixture
    content = _save_content(owner, "wmlt")
    for method in ("GET", "DELETE"):
        response = client.request(
            method, f"/integrations/revelry/content/{content['id']}",
            headers={"Authorization": f"Bearer {SERVICE_SECRET}"},
        )
        assert response.status_code == 404
        assert db.get_game_content(owner, content["id"]) is not None


class OwnerLookupClient:
    """No network: enforce the private lookup's minimal projections and ID filters."""

    def __init__(self, packs=(), games=(), tombstones=(), error=None):
        self.rows = {"quiz_packs": list(packs), "generated_content": list(games),
                     "integration_content_tombstones": list(tombstones)}
        self.calls = []
        self.error = error

    def select(self, table, *, select, filters, limit):
        assert select == {
            "quiz_packs": "id,owner_wallet_id,deleted_at",
            "generated_content": "id,wallet_id",
            "integration_content_tombstones": "external_owner_scope",
        }[table]
        assert filters == {"content_id" if table == "integration_content_tombstones" else "id": "eq.owned-id"}
        assert limit == 2
        self.calls.append(table)
        if self.error:
            raise self.error
        return self.rows[table]


SCOPE = "revelry:party:stored-party"


@pytest.mark.parametrize("packs,games,tombstones,include_deleted,expected", [
    ([{"owner_wallet_id": SCOPE, "deleted_at": None}], [], [], False, "stored-party"),
    ([], [{"wallet_id": SCOPE}], [], False, "stored-party"),
    ([{"owner_wallet_id": SCOPE, "deleted_at": 1}], [], [], False, None),
    ([{"owner_wallet_id": SCOPE, "deleted_at": 1}], [], [], True, "stored-party"),
    ([{"owner_wallet_id": SCOPE}], [{"wallet_id": SCOPE}], [], True, None),
    ([{"owner_wallet_id": SCOPE}], [{"wallet_id": "revelry:party:foreign"}], [], False, None),
    ([{"owner_wallet_id": SCOPE}], [{"wallet_id": "public-wallet"}], [], False, None),
    ([{"owner_wallet_id": "public-wallet"}], [], [], False, None),
    ([], [{"wallet_id": "revelry:party:"}], [], False, None),
    ([], [{"wallet_id": "revelry:party: space "}], [], False, None),
    ([], [{"wallet_id": "revelry:party:bad\x01party"}], [], False, None),
    ([], [], [{"external_owner_scope": SCOPE}], False, None),
    ([], [], [{"external_owner_scope": SCOPE}], True, "stored-party"),
    ([], [], [{"external_owner_scope": None}], True, None),
    ([], [], [{"external_owner_scope": SCOPE}, {"external_owner_scope": SCOPE}], True, None),
    ([], [], [], True, None),
], ids=["live-quiz", "live-generated", "delete-excludes-soft-deleted", "get-soft-deleted",
        "cross-kind-same-owner", "cross-kind-foreign-owner", "cross-kind-public-owner",
        "public-owner", "empty-party", "whitespace-party", "control-party",
        "delete-never-uses-tombstone", "owner-proven-tombstone", "historical-ownerless-tombstone",
        "ambiguous-tombstones", "missing"])
def test_supabase_legacy_owner_lookup_is_private_and_fail_closed(
    monkeypatch, packs, games, tombstones, include_deleted, expected,
):
    fake = OwnerLookupClient(packs, games, tombstones)
    monkeypatch.setattr(supabase_db, "_sb", lambda: fake)
    assert supabase_db.get_revelry_content_party_id("owned-id", include_deleted=include_deleted) == expected
    assert fake.calls[:2] == ["quiz_packs", "generated_content"]
    assert ("integration_content_tombstones" in fake.calls) == (not packs and not games and include_deleted)


def test_supabase_legacy_owner_lookup_propagates_database_failure(monkeypatch):
    failure = RuntimeError("synthetic isolated database failure")
    fake = OwnerLookupClient(error=failure)
    monkeypatch.setattr(supabase_db, "_sb", lambda: fake)
    with pytest.raises(RuntimeError) as error:
        supabase_db.get_revelry_content_party_id("owned-id", include_deleted=True)
    assert error.value is failure
    assert fake.calls == ["quiz_packs"]
