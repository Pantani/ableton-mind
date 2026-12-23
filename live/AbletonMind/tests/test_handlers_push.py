"""
Tests for `push.py` (Push 2/3 Sysex handlers) — previously untested (Quality
Audit 2 / M5). No hardware required: a fake ControlSurface captures the Sysex
bytes sent via `_send_midi`, and Push detection is simulated with a fake
`application().control_surfaces`.
"""
import unittest

from ..errors import LIVE_NOT_RUNNING, OBJECT_NOT_FOUND, OUT_OF_RANGE, RpcError
from ..handlers.push import (
    PushSetButtonLedHandler,
    PushSetModeHandler,
    PushSetPadColorHandler,
)
from ..schemas import PushSetButtonLedInput, PushSetModeInput, PushSetPadColorInput

_SYSEX_PREFIX = bytes([0xF0, 0x00, 0x21, 0x1D, 0x01, 0x01])
_SYSEX_END = 0xF7


class _Surface:
    def __init__(self, name):
        self.name = name


class _App:
    def __init__(self, surfaces):
        self.control_surfaces = surfaces


class _Ctrl:
    """Minimal ControlSurface stub: optional Push surface + Sysex capture."""

    def __init__(self, has_push=True):
        surfaces = [_Surface("Push 2")] if has_push else [_Surface("Launchpad")]
        self.application = _App(surfaces)
        self.sent = []

    def _send_midi(self, msg):
        self.sent.append(tuple(msg))


class TestPushSetPadColor(unittest.TestCase):
    def test_sends_sysex_for_valid_pad(self):
        ctrl = _Ctrl(has_push=True)
        r = PushSetPadColorHandler(ctrl).execute(PushSetPadColorInput(pad=10, color=20))
        self.assertTrue(r["sent"])
        self.assertEqual(len(ctrl.sent), 1)
        msg = ctrl.sent[0]
        self.assertEqual(bytes(msg[:6]), _SYSEX_PREFIX)
        self.assertEqual(msg[6], 0x04)  # _CMD_SET_PAD_COLOR
        self.assertEqual(msg[7], 10)
        self.assertEqual(msg[8], 20)
        self.assertEqual(msg[-1], _SYSEX_END)

    def test_no_push_raises_live_not_running(self):
        ctrl = _Ctrl(has_push=False)
        with self.assertRaises(RpcError) as e:
            PushSetPadColorHandler(ctrl).execute(PushSetPadColorInput(pad=0, color=0))
        self.assertEqual(e.exception.code, LIVE_NOT_RUNNING)
        self.assertEqual(ctrl.sent, [])

    def test_pad_out_of_range(self):
        ctrl = _Ctrl(has_push=True)
        for bad in (-1, 64):
            with self.assertRaises(RpcError) as e:
                PushSetPadColorHandler(ctrl).execute(PushSetPadColorInput(pad=bad, color=0))
            self.assertEqual(e.exception.code, OUT_OF_RANGE)
        self.assertEqual(ctrl.sent, [])

    def test_color_out_of_range(self):
        ctrl = _Ctrl(has_push=True)
        with self.assertRaises(RpcError) as e:
            PushSetPadColorHandler(ctrl).execute(PushSetPadColorInput(pad=0, color=128))
        self.assertEqual(e.exception.code, OUT_OF_RANGE)


class TestPushSetButtonLed(unittest.TestCase):
    def test_sends_sysex_for_valid_button(self):
        ctrl = _Ctrl(has_push=True)
        r = PushSetButtonLedHandler(ctrl).execute(
            PushSetButtonLedInput(button="Play", color=5, mode="blink")
        )
        self.assertTrue(r["sent"])
        msg = ctrl.sent[0]
        self.assertEqual(msg[6], 0x05)  # _CMD_SET_BUTTON_LED
        self.assertEqual(msg[7], 85)    # Play CC
        self.assertEqual(msg[8], 5)     # color
        self.assertEqual(msg[9], 1)     # blink mode

    def test_unknown_button(self):
        ctrl = _Ctrl(has_push=True)
        with self.assertRaises(RpcError) as e:
            PushSetButtonLedHandler(ctrl).execute(PushSetButtonLedInput(button="Nope", color=0))
        self.assertEqual(e.exception.code, OBJECT_NOT_FOUND)

    def test_unknown_mode(self):
        ctrl = _Ctrl(has_push=True)
        with self.assertRaises(RpcError) as e:
            PushSetButtonLedHandler(ctrl).execute(
                PushSetButtonLedInput(button="Play", color=0, mode="strobe")
            )
        self.assertEqual(e.exception.code, OBJECT_NOT_FOUND)

    def test_color_out_of_range(self):
        ctrl = _Ctrl(has_push=True)
        with self.assertRaises(RpcError) as e:
            PushSetButtonLedHandler(ctrl).execute(PushSetButtonLedInput(button="Play", color=200))
        self.assertEqual(e.exception.code, OUT_OF_RANGE)


class TestPushSetMode(unittest.TestCase):
    def test_sends_sysex_for_valid_mode(self):
        ctrl = _Ctrl(has_push=True)
        r = PushSetModeHandler(ctrl).execute(PushSetModeInput(mode="session"))
        self.assertTrue(r["sent"])
        msg = ctrl.sent[0]
        self.assertEqual(msg[6], 0x0A)  # _CMD_SET_MODE
        self.assertEqual(msg[7], 1)     # session

    def test_unknown_mode(self):
        ctrl = _Ctrl(has_push=True)
        with self.assertRaises(RpcError) as e:
            PushSetModeHandler(ctrl).execute(PushSetModeInput(mode="galaxy"))
        self.assertEqual(e.exception.code, OBJECT_NOT_FOUND)

    def test_no_push_raises(self):
        ctrl = _Ctrl(has_push=False)
        with self.assertRaises(RpcError) as e:
            PushSetModeHandler(ctrl).execute(PushSetModeInput(mode="note"))
        self.assertEqual(e.exception.code, LIVE_NOT_RUNNING)


if __name__ == "__main__":
    unittest.main()
