"""
Regression tests for automation-payload validation (Quality Audit 2 / M4).

Covers two layers of defense against non-finite / out-of-range automation data:

1. Protocol layer: `BridgeServer._process_line` must reject JSON that contains
   the non-standard `NaN` / `Infinity` literals, for ANY method, with a
   PARSE_ERROR envelope (default `json.loads` silently accepts them).
2. Handler layer: `arrangement.add_automation_point` must reject non-finite
   `time`/`value`, negative `time`, and unsupported `curve_type` with
   INVALID_PARAMS, instead of forwarding them to `envelope.insert_step`.
"""
import math
import unittest

from ..bridge import BridgeServer, _Connection
from ..errors import INVALID_PARAMS, PARSE_ERROR, RpcError
from ..handlers.arrangement import ArrangementAddAutomationPointHandler
from ..schemas import ArrangementAddAutomationPointInput
from ._fakes.live_api import FakeCtrl, FakeSong, FakeTrack


class FakeEnvelope:
    def __init__(self):
        self.steps = []

    def insert_step(self, time, length, value):
        self.steps.append((time, length, value))


def _seed_song():
    song = FakeSong()
    song.tracks.append(FakeTrack(name="T1", is_midi=True))
    song.tracks[0].create_or_get_automation_envelope = lambda p: FakeEnvelope()
    return song


class TestBridgeRejectsNonFiniteJson(unittest.TestCase):
    def setUp(self):
        self.server = BridgeServer(
            ctrl=FakeCtrl(song=_seed_song()),
            host="127.0.0.1",
            port=0,
            headless=True,
        )

    def _process(self, raw: bytes):
        # Cycle A made _process_line take a per-connection object; headless mode
        # bypasses auth, so a bare authed connection is enough for these parse tests.
        return self.server._process_line(raw, _Connection())

    def test_rejects_nan_literal(self):
        resp = self._process(
            b'{"jsonrpc":"2.0","id":1,"method":"system.ping","params":{"x":NaN}}'
        )
        self.assertIsNotNone(resp)
        self.assertEqual(resp["error"]["code"], PARSE_ERROR)

    def test_rejects_infinity_literal(self):
        resp = self._process(
            b'{"jsonrpc":"2.0","id":2,"method":"system.ping","params":{"x":Infinity}}'
        )
        self.assertIsNotNone(resp)
        self.assertEqual(resp["error"]["code"], PARSE_ERROR)

    def test_accepts_normal_finite_payload(self):
        resp = self._process(
            b'{"jsonrpc":"2.0","id":3,"method":"system.ping","params":{"x":1.5}}'
        )
        # Finite payloads must NOT be rejected as parse errors.
        self.assertTrue(resp is None or "error" not in resp or resp["error"]["code"] != PARSE_ERROR)


class TestArrangementAutomationValidation(unittest.TestCase):
    def setUp(self):
        self.song = _seed_song()
        self.ctrl = FakeCtrl(self.song)

    def _handler(self):
        return ArrangementAddAutomationPointHandler(self.ctrl)

    def _call(self, **kw):
        base = dict(
            track_index=0,
            parameter_locator={"kind": "mixer_volume"},
            time=0.0,
            value=0.0,
            curve_type="linear",
        )
        base.update(kw)
        return self._handler().execute(ArrangementAddAutomationPointInput(**base))

    def test_rejects_nan_time(self):
        with self.assertRaises(RpcError) as exc:
            self._call(time=float("nan"))
        self.assertEqual(exc.exception.code, INVALID_PARAMS)

    def test_rejects_infinite_value(self):
        with self.assertRaises(RpcError) as exc:
            self._call(value=math.inf)
        self.assertEqual(exc.exception.code, INVALID_PARAMS)

    def test_rejects_negative_time(self):
        with self.assertRaises(RpcError) as exc:
            self._call(time=-1.0)
        self.assertEqual(exc.exception.code, INVALID_PARAMS)

    def test_rejects_unknown_curve_type(self):
        with self.assertRaises(RpcError) as exc:
            self._call(curve_type="bogus")
        self.assertEqual(exc.exception.code, INVALID_PARAMS)

    def test_rejects_non_numeric_value(self):
        # Dataclasses do not coerce types, so a non-numeric value reaches the
        # float() guard and must be rejected (covers the TypeError/ValueError
        # branch).
        with self.assertRaises(RpcError) as exc:
            self._call(value="not-a-number")
        self.assertEqual(exc.exception.code, INVALID_PARAMS)

    def test_rejects_non_numeric_time(self):
        with self.assertRaises(RpcError) as exc:
            self._call(time=None)
        self.assertEqual(exc.exception.code, INVALID_PARAMS)

    def test_accepts_valid_point(self):
        r = self._call(time=4.0, value=0.5, curve_type="linear")
        self.assertTrue(r["added"])
        self.assertEqual(r["value"], 0.5)


if __name__ == "__main__":
    unittest.main()
