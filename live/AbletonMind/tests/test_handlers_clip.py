import unittest

from ..errors import (
    INVALID_STATE,
    LIVE_API_CALL_FAILED,
    OBJECT_NOT_FOUND,
    OUT_OF_RANGE,
    TYPE_MISMATCH,
    RpcError,
)
from ..handlers.clip import ClipGetNotesHandler, CreateMidiClipHandler
from ..schemas import ClipGetNotesInput, CreateMidiClipInput
from ..revision import clip_rev
from ._fakes.live_api import FakeCtrl, FakeSong, FakeTrack


def _song_with_midi_and_audio() -> FakeSong:
    song = FakeSong()
    song.tracks = [
        FakeTrack(name="Drums", is_midi=True, num_slots=8),
        FakeTrack(name="Vocals", is_audio=True, num_slots=8),
    ]
    return song


class TestCreateMidiClip(unittest.TestCase):
    def test_creates_clip_with_name_and_length(self):
        song = _song_with_midi_and_audio()
        ctrl = FakeCtrl(song=song)
        r = CreateMidiClipHandler(ctrl).execute(
            CreateMidiClipInput(
                track_index=0, clip_slot_index=2, length_beats=8.0, name="loop"
            )
        )
        self.assertTrue(r["changed"])
        self.assertEqual(r["clip"]["track_index"], 0)
        self.assertEqual(r["clip"]["clip_slot_index"], 2)
        self.assertEqual(r["clip"]["name"], "loop")
        self.assertEqual(r["clip"]["length_beats"], 8.0)

        slot = song.tracks[0].clip_slots[2]
        self.assertIsNotNone(slot.clip)
        self.assertEqual(slot.clip.name, "loop")

    def test_wraps_in_undo_step(self):
        song = _song_with_midi_and_audio()
        ctrl = FakeCtrl(song=song)
        CreateMidiClipHandler(ctrl).execute(
            CreateMidiClipInput(track_index=0, clip_slot_index=0, length_beats=4.0)
        )
        self.assertEqual(song.undo_steps, ["begin", "end"])
        self.assertEqual(song._undo_depth, 0)

    def test_track_not_found(self):
        song = _song_with_midi_and_audio()
        ctrl = FakeCtrl(song=song)
        with self.assertRaises(RpcError) as cm:
            CreateMidiClipHandler(ctrl).execute(
                CreateMidiClipInput(track_index=99, clip_slot_index=0, length_beats=4.0)
            )
        self.assertEqual(cm.exception.code, OBJECT_NOT_FOUND)
        self.assertEqual(cm.exception.data["num_tracks"], 2)
        self.assertEqual(cm.exception.data["got"], 99)

    def test_audio_track_rejected(self):
        song = _song_with_midi_and_audio()
        ctrl = FakeCtrl(song=song)
        with self.assertRaises(RpcError) as cm:
            CreateMidiClipHandler(ctrl).execute(
                CreateMidiClipInput(track_index=1, clip_slot_index=0, length_beats=4.0)
            )
        self.assertEqual(cm.exception.code, TYPE_MISMATCH)
        self.assertEqual(cm.exception.data["expected"], "midi")
        self.assertEqual(cm.exception.data["actual"], "audio")

    def test_clip_slot_out_of_range(self):
        song = _song_with_midi_and_audio()
        ctrl = FakeCtrl(song=song)
        with self.assertRaises(RpcError) as cm:
            CreateMidiClipHandler(ctrl).execute(
                CreateMidiClipInput(track_index=0, clip_slot_index=99, length_beats=4.0)
            )
        self.assertEqual(cm.exception.code, OUT_OF_RANGE)
        self.assertEqual(cm.exception.data["max"], 7)
        self.assertEqual(cm.exception.data["got"], 99)

    def test_zero_length_rejected(self):
        song = _song_with_midi_and_audio()
        ctrl = FakeCtrl(song=song)
        with self.assertRaises(RpcError) as cm:
            CreateMidiClipHandler(ctrl).execute(
                CreateMidiClipInput(track_index=0, clip_slot_index=0, length_beats=0.0)
            )
        self.assertEqual(cm.exception.code, OUT_OF_RANGE)

    def test_slot_already_has_clip(self):
        song = _song_with_midi_and_audio()
        song.tracks[0].clip_slots[3].create_clip(2.0)  # pre-populate
        ctrl = FakeCtrl(song=song)
        with self.assertRaises(RpcError) as cm:
            CreateMidiClipHandler(ctrl).execute(
                CreateMidiClipInput(track_index=0, clip_slot_index=3, length_beats=4.0)
            )
        self.assertEqual(cm.exception.code, INVALID_STATE)
        # Should not have opened an undo step
        self.assertEqual(song.undo_steps, [])


def _song_with_clip(notes=None) -> FakeSong:
    """One MIDI track with a clip in slot 0, optionally seeded with notes.
    Notes are written through the same path `clip.add_notes` uses so the
    get_notes round-trip is faithful."""
    song = FakeSong()
    song.tracks = [FakeTrack(name="Drums", is_midi=True, num_slots=8)]
    slot = song.tracks[0].clip_slots[0]
    slot.create_clip(4.0)
    if notes:
        slot.clip.add_new_notes({"notes": notes})
    return song


class TestClipGetNotes(unittest.TestCase):
    def test_returns_sorted_notes_and_stable_rev(self):
        # Seeded out of (start, pitch) order to prove canonical sorting.
        seeded = [
            {"pitch": 67, "start_time": 1.0, "duration": 0.5, "velocity": 90, "mute": False},
            {"pitch": 60, "start_time": 0.0, "duration": 0.25, "velocity": 100, "mute": False},
            {"pitch": 64, "start_time": 0.0, "duration": 0.25, "velocity": 80, "mute": True},
        ]
        song = _song_with_clip(seeded)
        ctrl = FakeCtrl(song=song)
        handler = ClipGetNotesHandler(ctrl)

        r = handler.execute(ClipGetNotesInput(track_index=0, clip_slot_index=0))

        # Canonical order: (start, pitch) → (0.0,60), (0.0,64), (1.0,67)
        self.assertEqual([n["pitch"] for n in r["notes"]], [60, 64, 67])
        self.assertEqual([n["start"] for n in r["notes"]], [0.0, 0.0, 1.0])
        first = r["notes"][0]
        self.assertEqual(
            first,
            {"pitch": 60, "start": 0.0, "duration": 0.25, "velocity": 100, "mute": False},
        )
        self.assertTrue(r["notes"][1]["mute"])
        # probability omitted when the note carries none
        self.assertNotIn("probability", first)

        # rev matches the clip fingerprint and is stable across reads.
        clip = song.tracks[0].clip_slots[0].clip
        self.assertEqual(r["rev"], clip_rev(clip))
        r2 = handler.execute(ClipGetNotesInput(track_index=0, clip_slot_index=0))
        self.assertEqual(r2["rev"], r["rev"])
        self.assertEqual(r["track_index"], 0)
        self.assertEqual(r["clip_slot_index"], 0)

    def test_includes_probability_when_present(self):
        seeded = [
            {"pitch": 60, "start_time": 0.0, "duration": 1.0, "velocity": 100,
             "mute": False, "probability": 0.5},
        ]
        song = _song_with_clip(seeded)
        ctrl = FakeCtrl(song=song)
        r = ClipGetNotesHandler(ctrl).execute(
            ClipGetNotesInput(track_index=0, clip_slot_index=0)
        )
        self.assertEqual(r["notes"][0]["probability"], 0.5)

    def test_empty_clip_returns_empty_list_and_rev(self):
        song = _song_with_clip(notes=None)
        ctrl = FakeCtrl(song=song)
        r = ClipGetNotesHandler(ctrl).execute(
            ClipGetNotesInput(track_index=0, clip_slot_index=0)
        )
        self.assertEqual(r["notes"], [])
        clip = song.tracks[0].clip_slots[0].clip
        self.assertEqual(r["rev"], clip_rev(clip))

    def test_empty_slot_raises(self):
        song = FakeSong()
        song.tracks = [FakeTrack(name="Drums", is_midi=True, num_slots=8)]
        ctrl = FakeCtrl(song=song)
        with self.assertRaises(RpcError) as cm:
            ClipGetNotesHandler(ctrl).execute(
                ClipGetNotesInput(track_index=0, clip_slot_index=0)
            )
        self.assertEqual(cm.exception.code, OBJECT_NOT_FOUND)


class _GetterClip:
    """Clip that serves notes ONLY through `get_notes_extended`, honoring the
    query window `[from_time, from_time + time_span)` exactly like real Live.

    Deliberately exposes no `.notes` list, so `_extract_notes_strict` exercises
    the getter branch (not the fake-only list shortcut). Set `raises=True` to
    simulate a LiveAPI read failure.
    """

    def __init__(
        self,
        seeded,
        loop_start=0.0,
        loop_end=4.0,
        end_marker=None,
        length=4.0,
        raises=False,
    ):
        self._seeded = list(seeded)
        self._raises = raises
        self.name = ""
        self.color_index = 0
        self.loop_start = float(loop_start)
        self.loop_end = float(loop_end)
        self.start_marker = 0.0
        self.end_marker = float(loop_end if end_marker is None else end_marker)
        self.muted = False
        self.length = float(length)
        self.is_midi_clip = True
        self.is_playing = False

    def get_notes_extended(self, from_pitch, pitch_span, from_time, time_span):
        if self._raises:
            raise RuntimeError("Live API note read failed")
        lo = from_time
        hi = from_time + time_span
        out = []
        for n in self._seeded:
            start = n.get("start_time", n.get("start", 0.0))
            pitch = n.get("pitch", 0)
            if lo <= start < hi and from_pitch <= pitch < from_pitch + pitch_span:
                out.append(dict(n))
        return out


def _song_with_getter_clip(clip) -> FakeSong:
    song = FakeSong()
    song.tracks = [FakeTrack(name="Drums", is_midi=True, num_slots=8)]
    song.tracks[0].clip_slots[0].clip = clip
    return song


class TestClipGetNotesStrict(unittest.TestCase):
    """Covers CodeRabbit PR #21 Major findings on `clip.get_notes`:
    (1) notes past the loop window must still be returned; (2) a failed read
    must surface a structured error, not an empty-notes success."""

    def test_returns_note_past_loop_window(self):
        # loop_start=4, loop_end=8, length=4. Old code queried time_span=length
        # (window [0,4)) and dropped this note at absolute start 5.0.
        note = {
            "pitch": 72, "start_time": 5.0, "duration": 0.5,
            "velocity": 100, "mute": False,
        }
        clip = _GetterClip([note], loop_start=4.0, loop_end=8.0, end_marker=8.0, length=4.0)
        ctrl = FakeCtrl(song=_song_with_getter_clip(clip))
        r = ClipGetNotesHandler(ctrl).execute(
            ClipGetNotesInput(track_index=0, clip_slot_index=0)
        )
        self.assertEqual([n["start"] for n in r["notes"]], [5.0])
        self.assertEqual(r["notes"][0]["pitch"], 72)
        self.assertIn("rev", r)

    def test_failed_read_raises_structured_error(self):
        clip = _GetterClip([], raises=True)
        ctrl = FakeCtrl(song=_song_with_getter_clip(clip))
        with self.assertRaises(RpcError) as cm:
            ClipGetNotesHandler(ctrl).execute(
                ClipGetNotesInput(track_index=0, clip_slot_index=0)
            )
        self.assertEqual(cm.exception.code, LIVE_API_CALL_FAILED)
        self.assertEqual(cm.exception.data["getter"], "get_notes_extended")

    def test_empty_getter_clip_still_succeeds(self):
        clip = _GetterClip([])  # no notes, no failure → real empty result
        ctrl = FakeCtrl(song=_song_with_getter_clip(clip))
        r = ClipGetNotesHandler(ctrl).execute(
            ClipGetNotesInput(track_index=0, clip_slot_index=0)
        )
        self.assertEqual(r["notes"], [])
        self.assertIn("rev", r)


if __name__ == "__main__":
    unittest.main()
