"""Existing seats require their retained capability before any state transfer."""
import copy

import pytest
from starlette.websockets import WebSocketState

from socket_manager import Room, SocketManager


TOKEN = "owned-synthetic-seat-capability"


class Socket:
    def __init__(self):
        self.messages = []
        self.closed = False
        self.client_state = WebSocketState.CONNECTED
        self.application_state = WebSocketState.CONNECTED

    async def send_json(self, value):
        self.messages.append(copy.deepcopy(value))

    async def close(self):
        self.closed = True
        self.client_state = WebSocketState.DISCONNECTED
        self.application_state = WebSocketState.DISCONNECTED


def seat(branch, expected=TOKEN):
    room = Room("SAFE01", {"questions": [{"question": "Synthetic", "options": ["A", "B"], "answer_index": 0}]},
                organizer_token="owned-synthetic-organizer")
    room.connections = {"old": Socket(), "new": Socket()}
    row = {"nickname": "Alice", "score": 97, "prev_rank": 2, "streak": 3,
           "avatar": "A", "connection_status": "connected"}
    if branch == "disconnected":
        room.disconnected_players = {"Alice": {**row, "_answered_client_id": "old"}}
    else:
        room.players = {"old": row}
    room.answered_players = {"old"}
    if expected is not None:
        room.player_tokens["Alice"] = expected
    return room


def protected(room):
    return copy.deepcopy((room.players, room.disconnected_players, room.player_tokens,
                          room.answered_players, room.power_ups, room.teams))


@pytest.mark.asyncio
@pytest.mark.parametrize("branch", ["connected", "disconnected"])
@pytest.mark.parametrize("expected", [None, "", False, 0, [], {}, b"bytes", "\u00e9", "\ud800"],
                         ids=["missing", "empty", "bool", "integer", "list", "dict", "bytes", "unicode", "surrogate"])
async def test_missing_or_malformed_retained_capability_never_transfers_seat(branch, expected):
    room = seat(branch, expected)
    before = protected(room)
    old = room.connections["old"]
    await SocketManager().handle_message(room, "new", {"type": "JOIN", "nickname": "Alice", "session_token": TOKEN}, False)
    assert protected(room) == before
    assert room.connections["new"].closed and not old.closed
    assert room.connections["new"].messages == [{"type": "ERROR", "message": "Nickname is taken"}]


@pytest.mark.asyncio
@pytest.mark.parametrize("branch", ["connected", "disconnected"])
@pytest.mark.parametrize("provided", [None, "", "wrong", False, 0, [], {}, b"bytes", "\u00e9", "\ud800", TOKEN + " "],
                         ids=["missing", "empty", "wrong", "bool", "integer", "list", "dict", "bytes", "unicode", "surrogate", "no-strip"])
async def test_absent_wrong_or_malformed_proof_keeps_original_socket_score_and_answers(branch, provided):
    room = seat(branch)
    before = protected(room)
    old = room.connections["old"]
    message = {"type": "JOIN", "nickname": "Alice"}
    if provided is not None:
        message["session_token"] = provided
    await SocketManager().handle_message(room, "new", message, False)
    assert protected(room) == before
    assert room.connections["new"].closed and not old.closed
    assert room.connections["new"].messages == [{"type": "ERROR", "message": "Nickname is taken"}]


@pytest.mark.asyncio
@pytest.mark.parametrize("branch", ["connected", "disconnected"])
async def test_valid_existing_token_reclaims_same_seat_without_remint_or_score_loss(branch):
    room = seat(branch)
    await SocketManager().handle_message(room, "new", {"type": "JOIN", "nickname": "Alice", "session_token": TOKEN}, False)
    assert room.players["new"]["score"] == 97
    assert room.players["new"]["streak"] == 3
    assert room.players["new"]["nickname"] == "Alice"
    assert room.player_tokens["Alice"] == TOKEN
    assert "new" in room.answered_players and "old" not in room.answered_players
    assert not room.connections["new"].closed
    assert any(message["type"] == "RECONNECTED" for message in room.connections["new"].messages)


@pytest.mark.asyncio
async def test_fresh_distinct_guest_can_still_join_without_a_previous_capability():
    room = seat("connected")
    await SocketManager().handle_message(room, "new", {"type": "JOIN", "nickname": "Bob"}, False)
    assert room.players["old"]["score"] == 97
    assert room.player_tokens["Alice"] == TOKEN
    assert room.player_tokens["Bob"] and room.player_tokens["Bob"] != TOKEN
    assert not room.connections["new"].closed
    assert any(message["type"] == "JOINED_ROOM" for message in room.connections["new"].messages)
