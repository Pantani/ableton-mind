"""
Cycle B tests — concurrency & integrity.

Covers (contract §8, bridge side):
- rev determinism + per-scope change detection (track/clip/device/scene/song)
- STATE_CONFLICT on stale expected_rev; proceed when omitted; new rev returned
- idempotency replay (`replayed: true`, no re-execute) + OPERATION_ID_REUSED
- params_hash excludes operation_id/expected_rev
- undo_excluded population
- JobRegistry status/cancel + cooperative-slice non-blocking (simulated
  scheduler) + headless synchronous run
- hello advertises the new capabilities

Dispatcher-level cases go through `BridgeServer._dispatch` (headless, which
bypasses auth and runs jobs synchronously), exactly like the Cycle A suite.
"""
import unittest

from ..bridge import BridgeServer, _Connection
from ..errors import (
    OBJECT_NOT_FOUND,
    OPERATION_ID_REUSED,
    STATE_CONFLICT,
)
from ..jobs import JobRegistry, demo_slices
from ..revision import (
    clip_rev,
    device_rev,
    require_rev,
    scene_rev,
    song_rev,
    track_rev,
    undo_excluded_for,
)
from ..errors import RpcError
from ..handlers.system import CAPABILITIES
from ._fakes.live_api import (
    FakeCtrl,
    FakeDeviceParameter,
    FakeScene,
    FakeSong,
    FakeTrack,
)


class _FakeDevice:
    def __init__(self, name="Wavetable", is_active=True):
        self.name = name
        self.is_active = is_active
        self.parameters = [
            FakeDeviceParameter(value=0.5, name="Osc 1 Position"),
            FakeDeviceParameter(value=0.2, name="Filter Freq"),
        ]


def _request(method, params=None, id_=1):
    return {"jsonrpc": "2.0", "id": id_, "method": method, "params": params or {}}


def _song():
    song = FakeSong()
    track = FakeTrack(name="Drums", is_midi=True)
    track.devices = [_FakeDevice()]
    # Put a MIDI clip in slot 0 for clip-scope tests.
    track.clip_slots[0].create_clip(4.0)
    track.clip_slots[0].clip.name = "Loop A"
    song.tracks = [track]
    song.scenes = [FakeScene(name="Scene 1")]
    return song


def _server():
    song = _song()
    ctrl = FakeCtrl(song=song)
    srv = BridgeServer(ctrl=ctrl, host="127.0.0.1", port=0, headless=True)
    return srv, song


def _result(srv, method, params):
    resp = srv._dispatch(_request(method, params), _Connection())
    return resp


# ---------------------------------------------------------------------------
# rev determinism + change detection
# ---------------------------------------------------------------------------
class TestRevScopes(unittest.TestCase):
    def test_rev_shape_is_12_hex(self):
        rev = song_rev(FakeSong())
        self.assertEqual(len(rev), 12)
        int(rev, 16)  # must be valid hex

    def test_track_rev_deterministic_and_changes(self):
        t = FakeTrack(name="Bass")
        r1 = track_rev(t)
        self.assertEqual(r1, track_rev(t))  # deterministic
        t.name = "Lead"
        self.assertNotEqual(r1, track_rev(t))
        # volatile-ish mixer change also moves the rev
        r2 = track_rev(t)
        t.mixer_device.volume.value = 0.1
        self.assertNotEqual(r2, track_rev(t))

    def test_clip_rev_deterministic_and_changes_on_notes(self):
        song = _song()
        clip = song.tracks[0].clip_slots[0].clip
        r1 = clip_rev(clip)
        self.assertEqual(r1, clip_rev(clip))
        clip.add_new_notes({"notes": [{"pitch": 60, "start_time": 0.0, "duration": 1.0, "velocity": 100, "mute": False}]})
        self.assertNotEqual(r1, clip_rev(clip))

    def test_clip_rev_note_order_independent(self):
        song = _song()
        clip = song.tracks[0].clip_slots[0].clip
        clip.add_new_notes({"notes": [
            {"pitch": 60, "start_time": 0.0, "duration": 1.0, "velocity": 100, "mute": False},
            {"pitch": 64, "start_time": 1.0, "duration": 1.0, "velocity": 90, "mute": False},
        ]})
        r1 = clip_rev(clip)
        clip2 = _song().tracks[0].clip_slots[0].clip
        clip2.add_new_notes({"notes": [
            {"pitch": 64, "start_time": 1.0, "duration": 1.0, "velocity": 90, "mute": False},
            {"pitch": 60, "start_time": 0.0, "duration": 1.0, "velocity": 100, "mute": False},
        ]})
        self.assertEqual(r1, clip_rev(clip2))

    def test_device_rev_changes_on_param(self):
        dev = _FakeDevice()
        r1 = device_rev(dev)
        self.assertEqual(r1, device_rev(dev))
        dev.parameters[0].value = 0.9
        self.assertNotEqual(r1, device_rev(dev))

    def test_scene_rev_changes_on_name(self):
        s = FakeScene(name="A")
        r1 = scene_rev(s)
        s.name = "B"
        self.assertNotEqual(r1, scene_rev(s))

    def test_song_rev_changes_on_tempo_and_tracks(self):
        song = FakeSong()
        r1 = song_rev(song)
        song.tempo = 130.0
        self.assertNotEqual(r1, song_rev(song))
        r2 = song_rev(song)
        song.tracks = [FakeTrack(name="New")]
        self.assertNotEqual(r2, song_rev(song))


# ---------------------------------------------------------------------------
# require_rev / undo_excluded_for helpers
# ---------------------------------------------------------------------------
class TestRevHelpers(unittest.TestCase):
    def test_require_rev_waived_when_none_or_empty(self):
        require_rev(None, "abc")   # no raise
        require_rev("", "abc")     # no raise
        require_rev("abc", "abc")  # match: no raise

    def test_require_rev_conflict(self):
        with self.assertRaises(RpcError) as cm:
            require_rev("stale", "fresh")
        self.assertEqual(cm.exception.code, STATE_CONFLICT)
        self.assertEqual(cm.exception.data["current_rev"], "fresh")
        self.assertEqual(cm.exception.data["recovery"], "reread_replan")

    def test_undo_excluded_for(self):
        self.assertEqual(undo_excluded_for(["name"]), ["name"])
        self.assertEqual(undo_excluded_for(["volume", "panning"]), [])
        self.assertEqual(undo_excluded_for(["name", "name"]), ["name"])
        self.assertEqual(
            undo_excluded_for(["solo", "arm", "volume"]), ["solo", "arm"]
        )


# ---------------------------------------------------------------------------
# reads surface rev
# ---------------------------------------------------------------------------
class TestReadsSurfaceRev(unittest.TestCase):
    def test_track_get_info_has_rev(self):
        srv, song = _server()
        r = _result(srv, "track.get_info", {"index": 0})["result"]
        self.assertEqual(r["rev"], track_rev(song.tracks[0]))

    def test_device_get_parameters_has_rev(self):
        srv, song = _server()
        r = _result(srv, "device.get_parameters", {"track_index": 0, "device_index": 0})["result"]
        self.assertEqual(r["rev"], device_rev(song.tracks[0].devices[0]))

    def test_session_get_info_has_rev(self):
        srv, song = _server()
        r = _result(srv, "session.get_info", {})["result"]
        self.assertEqual(r["rev"], song_rev(song))


# ---------------------------------------------------------------------------
# expected_rev guard (fail-closed)
# ---------------------------------------------------------------------------
class TestExpectedRevGuard(unittest.TestCase):
    def test_stale_rev_conflicts_no_mutation(self):
        srv, song = _server()
        before = str(song.tracks[0].name)
        resp = _result(srv, "track.set_name", {"index": 0, "name": "X", "expected_rev": "deadbeefdead"})
        self.assertEqual(resp["error"]["code"], STATE_CONFLICT)
        self.assertEqual(resp["error"]["data"]["recovery"], "reread_replan")
        # no mutation
        self.assertEqual(song.tracks[0].name, before)

    def test_matching_rev_proceeds_and_returns_new_rev(self):
        srv, song = _server()
        current = _result(srv, "track.get_info", {"index": 0})["result"]["rev"]
        resp = _result(srv, "track.set_name", {"index": 0, "name": "Renamed", "expected_rev": current})
        r = resp["result"]
        self.assertTrue(r["changed"])
        self.assertEqual(song.tracks[0].name, "Renamed")
        # new rev reflects the change (differs from the pre-mutation rev)
        self.assertNotEqual(r["rev"], current)
        self.assertEqual(r["rev"], track_rev(song.tracks[0]))

    def test_omitted_rev_proceeds(self):
        srv, song = _server()
        resp = _result(srv, "track.set_name", {"index": 0, "name": "NoGuard"})
        self.assertTrue(resp["result"]["changed"])
        self.assertIn("rev", resp["result"])

    def test_song_scope_conflict_via_set_tempo(self):
        srv, song = _server()
        resp = _result(srv, "transport.set_tempo", {"bpm": 140.0, "expected_rev": "000000000000"})
        self.assertEqual(resp["error"]["code"], STATE_CONFLICT)
        self.assertEqual(song.tempo, 120.0)  # unchanged

    def test_clip_scope_guard(self):
        srv, song = _server()
        clip = song.tracks[0].clip_slots[0].clip
        resp = _result(srv, "clip.set_name", {"track_index": 0, "clip_slot_index": 0, "name": "Z", "expected_rev": "ffffffffffff"})
        self.assertEqual(resp["error"]["code"], STATE_CONFLICT)
        self.assertEqual(clip.name, "Loop A")

    def test_device_scope_guard_and_new_rev(self):
        srv, song = _server()
        dev = song.tracks[0].devices[0]
        current = device_rev(dev)
        resp = _result(srv, "device.set_parameter", {"track_index": 0, "device_index": 0, "parameter_index": 0, "value": 0.9, "expected_rev": current})
        self.assertTrue(resp["result"]["changed"])
        self.assertNotEqual(resp["result"]["rev"], current)


# ---------------------------------------------------------------------------
# idempotency
# ---------------------------------------------------------------------------
class TestIdempotency(unittest.TestCase):
    def test_replay_returns_stored_result_without_reexecute(self):
        srv, song = _server()
        first = _result(srv, "track.set_volume", {"index": 0, "volume": 0.5, "operation_id": "op1"})["result"]
        self.assertTrue(first["changed"])
        self.assertNotIn("replayed", first)
        # second identical call: replay. Had it re-executed, changed would be
        # False (volume already 0.5); the stored result has changed=True.
        second = _result(srv, "track.set_volume", {"index": 0, "volume": 0.5, "operation_id": "op1"})["result"]
        self.assertTrue(second["replayed"])
        self.assertTrue(second["changed"])
        self.assertEqual(second["before"], first["before"])

    def test_operation_id_reused_with_different_params(self):
        srv, song = _server()
        _result(srv, "track.set_volume", {"index": 0, "volume": 0.5, "operation_id": "op2"})
        resp = _result(srv, "track.set_volume", {"index": 0, "volume": 0.7, "operation_id": "op2"})
        self.assertEqual(resp["error"]["code"], OPERATION_ID_REUSED)
        self.assertEqual(resp["error"]["data"]["operation_id"], "op2")

    def test_params_hash_excludes_operation_id_and_expected_rev(self):
        srv, song = _server()
        current = _result(srv, "track.get_info", {"index": 0})["result"]["rev"]
        first = _result(srv, "track.set_volume", {"index": 0, "volume": 0.5, "operation_id": "op3", "expected_rev": current})["result"]
        self.assertTrue(first["changed"])
        # Same inner params, different expected_rev → still a replay (not reuse,
        # not conflict), because params_hash ignores expected_rev/operation_id.
        second = _result(srv, "track.set_volume", {"index": 0, "volume": 0.5, "operation_id": "op3", "expected_rev": "somethingelse"})["result"]
        self.assertTrue(second["replayed"])

    def test_no_operation_id_executes_normally(self):
        srv, song = _server()
        r = _result(srv, "track.set_volume", {"index": 0, "volume": 0.5})["result"]
        self.assertTrue(r["changed"])
        self.assertNotIn("replayed", r)


# ---------------------------------------------------------------------------
# undo_excluded population
# ---------------------------------------------------------------------------
class TestUndoExcluded(unittest.TestCase):
    def test_set_name_reports_name_non_undoable(self):
        srv, song = _server()
        r = _result(srv, "track.set_name", {"index": 0, "name": "New"})["result"]
        self.assertEqual(r["undo_excluded"], ["name"])

    def test_set_volume_reports_empty(self):
        srv, song = _server()
        r = _result(srv, "track.set_volume", {"index": 0, "volume": 0.4})["result"]
        self.assertEqual(r["undo_excluded"], [])

    def test_clip_set_name_reports_name(self):
        srv, song = _server()
        r = _result(srv, "clip.set_name", {"track_index": 0, "clip_slot_index": 0, "name": "New Clip"})["result"]
        self.assertEqual(r["undo_excluded"], ["name"])


# ---------------------------------------------------------------------------
# jobs
# ---------------------------------------------------------------------------
class _FakeScheduler:
    """Collects scheduled callbacks instead of running them, so a test can
    'tick' the main-thread drain deterministically."""

    def __init__(self):
        self.queue = []

    def __call__(self, delay_ms, fn):
        self.queue.append(fn)

    def tick(self):
        if not self.queue:
            return False
        fn = self.queue.pop(0)
        fn()
        return True


class TestJobRegistry(unittest.TestCase):
    def test_headless_runs_synchronously_to_done(self):
        reg = JobRegistry(scheduler=None, headless=True)
        job = reg.start("demo", lambda: demo_slices(3))
        rec = reg.get(job.job_id).to_dict()
        self.assertEqual(rec["status"], "done")
        self.assertEqual(rec["result"], {"counted": 3, "steps": 3})

    def test_cooperative_slices_non_blocking(self):
        sched = _FakeScheduler()
        reg = JobRegistry(scheduler=sched, headless=False)
        job = reg.start("demo", lambda: demo_slices(5))
        # start ran exactly one slice; the rest are queued — the registry is
        # not blocked, so status is queryable while the job is mid-flight.
        self.assertEqual(reg.get(job.job_id).status, "running")
        # drain the remaining slices
        ticks = 0
        while reg.get(job.job_id).status == "running" and ticks < 50:
            sched.tick()
            ticks += 1
        self.assertEqual(reg.get(job.job_id).status, "done")
        self.assertEqual(reg.get(job.job_id).result, {"counted": 5, "steps": 5})

    def test_cancel_between_slices(self):
        sched = _FakeScheduler()
        reg = JobRegistry(scheduler=sched, headless=False)
        job = reg.start("demo", lambda: demo_slices(10))
        self.assertEqual(reg.get(job.job_id).status, "running")
        cancelled = reg.cancel(job.job_id)
        self.assertEqual(cancelled.status, "cancelled")
        # next scheduled slice observes the flag and stops without finishing
        sched.tick()
        self.assertEqual(reg.get(job.job_id).status, "cancelled")
        self.assertIsNone(reg.get(job.job_id).result)

    def test_cancel_noncancellable_stays_running(self):
        sched = _FakeScheduler()
        reg = JobRegistry(scheduler=sched, headless=False)
        job = reg.start("demo", lambda: demo_slices(5), cancellable=False)
        reg.cancel(job.job_id)
        self.assertEqual(reg.get(job.job_id).status, "running")

    def test_unknown_job_returns_none(self):
        reg = JobRegistry(headless=True)
        self.assertIsNone(reg.get("nope"))
        self.assertIsNone(reg.cancel("nope"))

    def test_job_error_captured(self):
        def boom():
            yield
            raise ValueError("kaboom")

        reg = JobRegistry(headless=True)
        job = reg.start("boom", boom)
        rec = reg.get(job.job_id).to_dict()
        self.assertEqual(rec["status"], "error")
        self.assertEqual(rec["error"]["type"], "ValueError")
        self.assertEqual(rec["error"]["reason"], "kaboom")


class TestJobHandlers(unittest.TestCase):
    def test_demo_job_headless_then_status(self):
        srv, song = _server()
        started = _result(srv, "system._demo_job", {"steps": 4})["result"]
        self.assertEqual(started["status"], "done")
        self.assertEqual(started["result"], {"counted": 4, "steps": 4})
        status = _result(srv, "job.status", {"job_id": started["job_id"]})["result"]
        self.assertEqual(status["status"], "done")

    def test_job_status_unknown(self):
        srv, song = _server()
        resp = _result(srv, "job.status", {"job_id": "missing"})
        self.assertEqual(resp["error"]["code"], OBJECT_NOT_FOUND)

    def test_job_cancel_unknown(self):
        srv, song = _server()
        resp = _result(srv, "job.cancel", {"job_id": "missing"})
        self.assertEqual(resp["error"]["code"], OBJECT_NOT_FOUND)

    def test_demo_job_refused_outside_headless(self):
        # Simulate a Live (non-headless) dispatch: build a headless server but
        # flip the handler-visible flag the dispatcher injects.
        srv, song = _server()
        srv.headless = False  # affects _run_handler's injected handler._headless
        resp = _result(srv, "system._demo_job", {"steps": 2})
        self.assertIn("error", resp)

    def test_job_control_is_read_class(self):
        from ..handlers._base import REGISTRY
        self.assertEqual(REGISTRY["job.status"].PERMISSION, "read")
        self.assertEqual(REGISTRY["job.cancel"].PERMISSION, "read")


# ---------------------------------------------------------------------------
# hello capabilities
# ---------------------------------------------------------------------------
class TestHelloCapabilities(unittest.TestCase):
    def test_new_capabilities_present(self):
        srv, song = _server()
        caps = _result(srv, "system.hello", {})["result"]["capabilities"]
        self.assertEqual(caps, list(CAPABILITIES))
        for new in ("expected_rev", "idempotency", "jobs", "undo_excluded"):
            self.assertIn(new, caps)
        # Cycle A's three remain the immutable leading prefix.
        self.assertEqual(caps[:3], ["auth", "permissions", "delete_confirmation"])


if __name__ == "__main__":
    unittest.main()
