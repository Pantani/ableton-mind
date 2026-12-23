"""
Cycle A safety tests — auth gate, permission classes, delete confirmation,
audit log, hello capability fields, headless/NO_AUTH bypass, config file.

These exercise the dispatcher directly with a synthetic `_Connection`, which
avoids the main-thread drain loop (FakeCtrl.schedule_message is a no-op) while
still covering the full gate order: auth -> permission -> delete -> execute.
"""
import json
import os
import stat
import tempfile
import unittest

from .. import config as bridge_config
from ..bridge import BridgeServer, _Connection
from ..errors import (
    AUTH_FAILED,
    AUTH_REQUIRED,
    DELETE_CONFIRMATION_REQUIRED,
    PERMISSION_DENIED,
)
from ..handlers._base import REGISTRY, Handler
from ..handlers.system import CAPABILITIES
from ._fakes.live_api import FakeCtrl, FakeSong, FakeTrack


def _request(method, params=None, id_=1):
    return {"jsonrpc": "2.0", "id": id_, "method": method, "params": params or {}}


def _song_with_tracks():
    song = FakeSong()
    song.tracks = [FakeTrack(name="Drums", is_midi=True)]
    return song


# ---------------------------------------------------------------------------
# config file module
# ---------------------------------------------------------------------------
class TestConfigModule(unittest.TestCase):
    def test_creates_file_with_defaults_and_0600(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "sub", "bridge.json")
            cfg = bridge_config.load_or_create(path)
            self.assertTrue(os.path.exists(path))
            self.assertEqual(cfg["version"], 1)
            self.assertEqual(cfg["read_only"], False)
            self.assertEqual(cfg["permissions"], ["transport", "edit", "files", "delete"])
            self.assertEqual(cfg["audit"], False)
            self.assertEqual(len(cfg["secret"]), 64)
            int(cfg["secret"], 16)  # must be valid hex
            mode = stat.S_IMODE(os.stat(path).st_mode)
            self.assertEqual(mode, 0o600)

    def test_second_load_preserves_secret(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "bridge.json")
            first = bridge_config.load_or_create(path)
            second = bridge_config.load_or_create(path)
            self.assertEqual(first["secret"], second["secret"])

    def test_merge_fills_missing_keys_and_keeps_provided(self):
        merged = bridge_config.merge_defaults({"read_only": True, "secret": "abc"})
        self.assertTrue(merged["read_only"])
        self.assertEqual(merged["secret"], "abc")
        self.assertEqual(merged["permissions"], ["transport", "edit", "files", "delete"])
        self.assertIn("audit", merged)

    def test_env_override_path(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "custom.json")
            os.environ["ABLETON_MIND_BRIDGE_CONFIG"] = path
            self.addCleanup(os.environ.pop, "ABLETON_MIND_BRIDGE_CONFIG", None)
            self.assertEqual(bridge_config.config_path(), os.path.abspath(path))

    def test_existing_file_without_secret_gets_one_persisted(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "bridge.json")
            with open(path, "w", encoding="utf-8") as f:
                json.dump({"version": 1, "read_only": False}, f)
            cfg = bridge_config.load_or_create(path)
            self.assertEqual(len(cfg["secret"]), 64)
            with open(path, "r", encoding="utf-8") as f:
                on_disk = json.load(f)
            self.assertEqual(on_disk["secret"], cfg["secret"])


# ---------------------------------------------------------------------------
# auth gate
# ---------------------------------------------------------------------------
class TestAuthGate(unittest.TestCase):
    SECRET = "s" * 64

    def _server(self):
        # ctrl present + headless False + NO_AUTH unset => auth required.
        self.addCleanup(os.environ.pop, "ABLETON_MIND_NO_AUTH", None)
        os.environ.pop("ABLETON_MIND_NO_AUTH", None)
        ctrl = FakeCtrl(song=_song_with_tracks())
        return BridgeServer(
            ctrl=ctrl, host="127.0.0.1", port=0, headless=False,
            config={"secret": self.SECRET},
        )

    def test_auth_required_before_hello(self):
        srv = self._server()
        self.assertTrue(srv.auth_required)
        conn = _Connection()
        resp = srv._dispatch(_request("system.ping"), conn)
        self.assertEqual(resp["error"]["code"], AUTH_REQUIRED)
        self.assertFalse(conn.authed)

    def test_hello_wrong_token_fails_and_closes(self):
        srv = self._server()
        conn = _Connection()
        resp = srv._dispatch(_request("system.hello", {"auth_token": "nope"}), conn)
        self.assertEqual(resp["error"]["code"], AUTH_FAILED)
        self.assertTrue(conn.close_after_reply)
        self.assertFalse(conn.authed)

    def test_hello_missing_token_fails(self):
        srv = self._server()
        conn = _Connection()
        resp = srv._dispatch(_request("system.hello", {}), conn)
        self.assertEqual(resp["error"]["code"], AUTH_FAILED)

    def test_hello_valid_token_then_authed(self):
        srv = self._server()
        conn = _Connection()
        resp = srv._dispatch(_request("system.hello", {"auth_token": self.SECRET}), conn)
        self.assertIn("result", resp)
        self.assertTrue(conn.authed)
        # subsequent non-hello call now succeeds
        resp2 = srv._dispatch(_request("system.ping"), conn)
        self.assertTrue(resp2["result"]["pong"])


# ---------------------------------------------------------------------------
# permission classes
# ---------------------------------------------------------------------------
class TestPermissionGate(unittest.TestCase):
    def _server(self, **cfg):
        ctrl = FakeCtrl(song=_song_with_tracks())
        return BridgeServer(ctrl=ctrl, host="127.0.0.1", port=0, headless=True, config=cfg)

    def test_read_only_denies_mutation_but_allows_read(self):
        srv = self._server(read_only=True)
        conn = _Connection()
        denied = srv._dispatch(_request("transport.set_tempo", {"bpm": 128.0}), conn)
        self.assertEqual(denied["error"]["code"], PERMISSION_DENIED)
        self.assertEqual(denied["error"]["message"], "read_only mode")
        # read-class still works
        ok = srv._dispatch(_request("track.list", {}), conn)
        self.assertIn("result", ok)

    def test_ungranted_permission_denied(self):
        srv = self._server(read_only=False, permissions=["transport"])
        conn = _Connection()
        # transport is granted
        ok = srv._dispatch(_request("transport.set_tempo", {"bpm": 130.0}), conn)
        self.assertIn("result", ok)
        # edit is NOT granted
        denied = srv._dispatch(_request("track.create", {"type": "midi"}), conn)
        self.assertEqual(denied["error"]["code"], PERMISSION_DENIED)
        self.assertEqual(denied["error"]["data"]["permission"], "edit")
        self.assertEqual(denied["error"]["data"]["granted"], ["transport"])


# ---------------------------------------------------------------------------
# delete confirmation
# ---------------------------------------------------------------------------
class _FakeDeleteHandler(Handler):
    PERMISSION = "delete"
    INPUT = None

    def execute(self, params):
        return {"deleted": True, "params": params}


class TestDeleteConfirmation(unittest.TestCase):
    METHOD = "test.delete_thing"

    def setUp(self):
        REGISTRY[self.METHOD] = _FakeDeleteHandler
        ctrl = FakeCtrl(song=_song_with_tracks())
        self.srv = BridgeServer(ctrl=ctrl, host="127.0.0.1", port=0, headless=True)

    def tearDown(self):
        REGISTRY.pop(self.METHOD, None)

    def test_missing_token_denied(self):
        resp = self.srv._dispatch(_request(self.METHOD, {}), _Connection())
        self.assertEqual(resp["error"]["code"], DELETE_CONFIRMATION_REQUIRED)

    def test_empty_token_denied(self):
        resp = self.srv._dispatch(_request(self.METHOD, {"_confirm_token": ""}), _Connection())
        self.assertEqual(resp["error"]["code"], DELETE_CONFIRMATION_REQUIRED)

    def test_token_present_runs_and_strips_token(self):
        resp = self.srv._dispatch(
            _request(self.METHOD, {"_confirm_token": "uuid-123", "foo": "bar"}),
            _Connection(),
        )
        self.assertTrue(resp["result"]["deleted"])
        # _confirm_token stripped before reaching the handler; other params kept.
        self.assertNotIn("_confirm_token", resp["result"]["params"])
        self.assertEqual(resp["result"]["params"]["foo"], "bar")


# ---------------------------------------------------------------------------
# audit log
# ---------------------------------------------------------------------------
class TestAudit(unittest.TestCase):
    def _audit_lines(self, ctrl, event):
        out = []
        for line in ctrl.log_lines:
            try:
                payload = json.loads(line)
            except ValueError:
                continue
            if payload.get("event") == event:
                out.append(payload)
        return out

    def test_audit_allow_logged_when_enabled(self):
        ctrl = FakeCtrl(song=_song_with_tracks())
        srv = BridgeServer(ctrl=ctrl, host="127.0.0.1", port=0, headless=True, config={"audit": True})
        srv._dispatch(_request("transport.set_tempo", {"bpm": 131.0}), _Connection())
        allows = self._audit_lines(ctrl, "audit_allow")
        self.assertEqual(len(allows), 1)
        self.assertEqual(allows[0]["method"], "transport.set_tempo")
        self.assertEqual(allows[0]["permission"], "transport")
        self.assertNotIn("params", allows[0])
        self.assertNotIn("bpm", allows[0])

    def test_no_audit_allow_when_disabled(self):
        ctrl = FakeCtrl(song=_song_with_tracks())
        srv = BridgeServer(ctrl=ctrl, host="127.0.0.1", port=0, headless=True, config={"audit": False})
        srv._dispatch(_request("transport.set_tempo", {"bpm": 132.0}), _Connection())
        self.assertEqual(self._audit_lines(ctrl, "audit_allow"), [])

    def test_audit_deny_logged_regardless_of_flag(self):
        ctrl = FakeCtrl(song=_song_with_tracks())
        srv = BridgeServer(
            ctrl=ctrl, host="127.0.0.1", port=0, headless=True,
            config={"audit": False, "read_only": True},
        )
        srv._dispatch(_request("transport.set_tempo", {"bpm": 133.0}), _Connection())
        denies = self._audit_lines(ctrl, "audit_deny")
        self.assertEqual(len(denies), 1)
        self.assertEqual(denies[0]["method"], "transport.set_tempo")
        self.assertEqual(denies[0]["reason"], "read_only")
        self.assertNotIn("params", denies[0])


# ---------------------------------------------------------------------------
# hello capability fields
# ---------------------------------------------------------------------------
class TestHelloFields(unittest.TestCase):
    def test_hello_reports_capabilities_read_only_permissions(self):
        ctrl = FakeCtrl(song=_song_with_tracks())
        srv = BridgeServer(
            ctrl=ctrl, host="127.0.0.1", port=0, headless=True,
            config={"read_only": True, "permissions": ["transport", "edit"]},
        )
        resp = srv._dispatch(_request("system.hello", {}), _Connection())
        result = resp["result"]
        self.assertEqual(result["protocol_version"], "0.2")
        # Cycle A's three capabilities remain the immutable leading prefix;
        # Cycle B appends more (expected_rev/idempotency/jobs/undo_excluded).
        self.assertEqual(
            result["capabilities"][:3], ["auth", "permissions", "delete_confirmation"]
        )
        self.assertEqual(result["capabilities"], list(CAPABILITIES))
        self.assertEqual(result["read_only"], True)
        self.assertEqual(result["permissions"], ["transport", "edit"])


# ---------------------------------------------------------------------------
# headless / NO_AUTH bypass
# ---------------------------------------------------------------------------
class TestAuthBypass(unittest.TestCase):
    def test_headless_bypasses_auth(self):
        ctrl = FakeCtrl(song=_song_with_tracks())
        srv = BridgeServer(ctrl=ctrl, host="127.0.0.1", port=0, headless=True)
        self.assertFalse(srv.auth_required)
        # mutation works as the very first call, no hello needed
        resp = srv._dispatch(_request("transport.set_tempo", {"bpm": 140.0}), _Connection())
        self.assertIn("result", resp)

    def test_no_auth_env_bypasses_auth(self):
        os.environ["ABLETON_MIND_NO_AUTH"] = "1"
        self.addCleanup(os.environ.pop, "ABLETON_MIND_NO_AUTH", None)
        ctrl = FakeCtrl(song=_song_with_tracks())
        srv = BridgeServer(
            ctrl=ctrl, host="127.0.0.1", port=0, headless=False,
            config={"secret": "x" * 64},
        )
        self.assertFalse(srv.auth_required)
        resp = srv._dispatch(_request("system.ping"), _Connection())
        self.assertTrue(resp["result"]["pong"])


if __name__ == "__main__":
    unittest.main()
