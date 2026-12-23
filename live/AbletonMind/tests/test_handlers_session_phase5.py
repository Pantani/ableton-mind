"""
Tests for `session_phase5.py` (snapshot / diff / render.preview) — previously
untested (Quality Audit 2 / M5). Uses the shared fakes with a seeded song.
"""
import unittest

from ..errors import INVALID_PARAMS, RpcError
from ..handlers.session_phase5 import (
    RenderPreviewHandler,
    SessionDiffHandler,
    SessionSnapshotHandler,
    _diff_dicts,
)
from ..schemas import RenderPreviewInput, SessionDiffInput, SessionSnapshotInput
from ._fakes.live_api import FakeCtrl, FakeSong, FakeTrack


def _seed_ctrl():
    song = FakeSong()
    song.tracks.append(FakeTrack(name="Drums", is_midi=True))
    song.tracks.append(FakeTrack(name="Bass", is_midi=True))
    return FakeCtrl(song)


class TestSessionSnapshot(unittest.TestCase):
    def test_snapshot_shape(self):
        snap = SessionSnapshotHandler(_seed_ctrl()).execute(SessionSnapshotInput())
        self.assertEqual(snap["total_tracks"], 2)
        self.assertEqual(len(snap["tracks"]), 2)
        self.assertEqual(snap["tracks"][0]["name"], "Drums")
        for key in ("ts", "tempo", "is_playing", "song_time", "tracks"):
            self.assertIn(key, snap)

    def test_exclude_clips_and_devices(self):
        snap = SessionSnapshotHandler(_seed_ctrl()).execute(
            SessionSnapshotInput(include_clips=False, include_devices=False)
        )
        self.assertNotIn("clips", snap["tracks"][0])
        self.assertNotIn("devices", snap["tracks"][0])


class TestDiffDicts(unittest.TestCase):
    def test_detects_changed_added_removed(self):
        prev = {"a": 1, "b": 2, "nested": {"x": 1}}
        curr = {"a": 1, "b": 3, "nested": {"x": 2}, "c": 9}
        changes = _diff_dicts(prev, curr)
        kinds = {c["path"]: c["kind"] for c in changes}
        self.assertEqual(kinds["b"], "changed")
        self.assertEqual(kinds["nested.x"], "changed")
        self.assertEqual(kinds["c"], "added")

    def test_no_changes(self):
        self.assertEqual(_diff_dicts({"a": 1}, {"a": 1}), [])


class TestSessionDiff(unittest.TestCase):
    def test_rejects_non_dict_previous(self):
        with self.assertRaises(RpcError) as e:
            SessionDiffHandler(_seed_ctrl()).execute(SessionDiffInput(previous="nope"))
        self.assertEqual(e.exception.code, INVALID_PARAMS)

    def test_diff_ignores_ts_and_counts_changes(self):
        ctrl = _seed_ctrl()
        snap = SessionSnapshotHandler(ctrl).execute(SessionSnapshotInput())
        # Rename a track so the current snapshot differs from `snap`.
        ctrl.song().tracks[0].name = "Drums 2"
        r = SessionDiffHandler(ctrl).execute(SessionDiffInput(previous=snap))
        self.assertGreaterEqual(r["count"], 1)
        # `_diff_dicts` treats lists as opaque, so a track rename surfaces as a
        # change on the whole `tracks` list rather than a granular path. Pin the
        # actual (coarse) behavior.
        self.assertTrue(any(c["path"] == "tracks" for c in r["changes"]))
        # `ts` differs every call but must never appear as a change.
        self.assertFalse(any(c["path"] == "ts" for c in r["changes"]))


class TestRenderPreview(unittest.TestCase):
    def test_snapshot_mode(self):
        r = RenderPreviewHandler(_seed_ctrl()).execute(RenderPreviewInput(mode="snapshot", bars=4))
        self.assertEqual(r["mode"], "snapshot")
        self.assertEqual(r["bars"], 4)
        self.assertIn("snapshot", r)

    def test_bounce_mode_not_implemented(self):
        with self.assertRaises(RpcError) as e:
            RenderPreviewHandler(_seed_ctrl()).execute(RenderPreviewInput(mode="bounce"))
        self.assertEqual(e.exception.code, INVALID_PARAMS)

    def test_unknown_mode(self):
        with self.assertRaises(RpcError) as e:
            RenderPreviewHandler(_seed_ctrl()).execute(RenderPreviewInput(mode="xyz"))
        self.assertEqual(e.exception.code, INVALID_PARAMS)


if __name__ == "__main__":
    unittest.main()
