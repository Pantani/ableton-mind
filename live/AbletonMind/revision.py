"""
Scoped optimistic-concurrency revisions (Cycle B — concurrency & integrity).

A ``rev`` is a short, stable fingerprint of one LOM scope:

    rev = sha256(canonical_json(fingerprint)).hexdigest()[:12]

Fingerprints are **scoped and stable**: they intentionally exclude volatile
fields (meters, playing position, song time) so that re-reading an unchanged
scope yields the same ``rev``. Reads of a scope surface ``rev``; guarded
mutations accept an optional ``expected_rev`` and, before mutating, compare it
to the freshly recomputed current rev — a mismatch is a STATE_CONFLICT with no
mutation (fail-closed). Omitting ``expected_rev`` waives the guard for that call.

``NON_UNDOABLE`` / :func:`undo_excluded_for` let handlers report which of the
properties they wrote are *not* captured by Live's undo history, so callers
know what an undo will (and will not) revert.

Python 3.7 compatible: no PEP 585 builtin generics in annotations (use
``typing.*``), no walrus, no f-string ``=``.
"""
import hashlib
import json
from typing import Iterable, List, Optional

from .errors import LIVE_API_CALL_FAILED, STATE_CONFLICT, RpcError

# Properties Live's undo history does NOT capture. A handler that writes any of
# these reports them via `undo_excluded` so the caller knows an undo won't
# revert them. (Source: contract §3 / xiaolaa2's model.)
NON_UNDOABLE = {"name", "solo", "arm", "fold_state", "is_showing_chains"}

_MISSING = object()


def undo_excluded_for(props_written):
    # type: (Iterable[str]) -> List[str]
    """Returns the subset of `props_written` that are non-undoable, order-
    preserving and de-duplicated. Empty list when none apply."""
    out = []  # type: List[str]
    for prop in props_written:
        if prop in NON_UNDOABLE and prop not in out:
            out.append(prop)
    return out


def require_rev(expected_rev, current_rev):
    # type: (Optional[str], str) -> None
    """Fail-closed optimistic-concurrency guard. Raises STATE_CONFLICT when
    `expected_rev` is a non-empty string that differs from `current_rev`.
    A None/empty/absent `expected_rev` waives the guard (no-op)."""
    if isinstance(expected_rev, str) and expected_rev != "" and expected_rev != current_rev:
        raise RpcError(
            STATE_CONFLICT,
            "state conflict: expected_rev is stale",
            {"current_rev": current_rev, "recovery": "reread_replan"},
        )


# --------------------------------------------------------------------------- safe reads


def _get(obj, name, default=_MISSING):
    if obj is None:
        return default
    try:
        return getattr(obj, name)
    except Exception:
        return default


def _str(value, default=""):
    if value is _MISSING or value is None:
        return default
    try:
        return str(value)
    except Exception:
        return default


def _int(value, default=0):
    if value is _MISSING or value is None:
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _bool(value, default=False):
    if value is _MISSING or value is None:
        return default
    try:
        return bool(value)
    except Exception:
        return default


def _round(value, default=None):
    if value is _MISSING or value is None:
        return default
    try:
        return round(float(value), 6)
    except (TypeError, ValueError):
        return default


def _param_value(mixer, name):
    param = _get(mixer, name, None)
    return _round(_get(param, "value", None))


def _digest(fingerprint):
    # type: (dict) -> str
    canonical = json.dumps(
        fingerprint, sort_keys=True, separators=(",", ":"), default=str
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:12]


# --------------------------------------------------------------------------- notes


def _note_field(note, names, default):
    if isinstance(names, str):
        names = (names,)
    for name in names:
        if isinstance(note, dict):
            if name in note and note[name] is not None:
                return note[name]
        else:
            value = _get(note, name, _MISSING)
            if value is not _MISSING and value is not None:
                return value
    return default


def _extract_notes(clip):
    raw = _get(clip, "notes", None)
    if isinstance(raw, (list, tuple)):
        return list(raw)
    getter = _get(clip, "get_notes_extended", None)  # pragma: no cover - real Live
    if callable(getter):  # pragma: no cover - real Live
        try:
            return list(getter(0, 128, 0.0, _round(_get(clip, "length", 0.0)) or 0.0))
        except Exception:
            return []
    legacy = _get(clip, "get_notes", None)  # pragma: no cover - real Live
    if callable(legacy):  # pragma: no cover - real Live
        try:
            return list(legacy(0, 0.0, 128, 1e9))
        except Exception:
            return []
    return []


# Large sentinel end bound for a full-clip note query — mirrors the legacy
# ``get_notes`` fallback bound. Used only when a clip exposes no readable extent.
_NOTE_QUERY_SENTINEL = 1e9


def _note_query_end(clip):
    # type: (object) -> float
    """Absolute end time (in beats) to bound a FULL-clip note read.

    ``_extract_notes`` queries ``time_span = length`` — the loop *length* — so a
    clip with ``loop_start > 0`` (loop_start=4, loop_end=8, length=4) has a note
    at absolute start 5.0 fall outside the ``[0, 4)`` window and get dropped.
    Here we take the clip's largest *absolute* extent (``loop_end`` /
    ``end_marker`` / ``length``) so the query window spans the whole clip. When
    none is readable (all non-positive) we fall back to ``_NOTE_QUERY_SENTINEL``,
    so no in-clip note is ever dropped. This function is for ``clip.get_notes``
    only — ``clip_rev`` keeps the stable ``_extract_notes`` window untouched.
    """
    end = 0.0
    for name in ("loop_end", "end_marker", "length"):
        value = _round(_get(clip, name, None))
        if value is not None and value > end:
            end = value
    if end <= 0.0:
        return _NOTE_QUERY_SENTINEL
    return end


def _extract_notes_strict(clip):
    # type: (object) -> list
    """Strict, full-clip note read for the ``clip.get_notes`` handler.

    Differs from :func:`_extract_notes` (which feeds ``clip_rev``) in two ways,
    both required so ``clip.get_notes`` returns truthful note data:

    * **Range** — queries the clip's full absolute extent (see
      :func:`_note_query_end`), never the loop *length*, so notes living past
      ``loop_start`` are returned rather than silently dropped.
    * **Failure** — a getter exception RAISES ``LIVE_API_CALL_FAILED`` instead of
      returning ``[]``. Masking a failed read as an empty list would make
      ``clip.get_notes`` report ``verified`` with ``count: 0`` on a broken read
      (and a write-back transform silently send an empty batch). A genuinely
      empty clip still returns ``[]`` here, which is a real, successful result.

    ``clip_rev`` must NOT route through this path — it would change every clip
    ``rev`` (a Cycle B contract value).
    """
    end = _note_query_end(clip)
    getter = _get(clip, "get_notes_extended", None)
    if callable(getter):
        try:
            return list(getter(0, 128, 0.0, end))
        except Exception as exc:
            raise RpcError(
                LIVE_API_CALL_FAILED,
                "clip note read failed",
                {"getter": "get_notes_extended", "reason": str(exc)},
            )
    legacy = _get(clip, "get_notes", None)  # pragma: no cover - real Live
    if callable(legacy):  # pragma: no cover - real Live
        try:
            return list(legacy(0, 0.0, 128, end))
        except Exception as exc:
            raise RpcError(
                LIVE_API_CALL_FAILED,
                "clip note read failed",
                {"getter": "get_notes", "reason": str(exc)},
            )
    raw = _get(clip, "notes", None)
    if isinstance(raw, (list, tuple)):
        return list(raw)
    return []


def _clip_notes(clip):
    # type: (object) -> List[list]
    out = []  # type: List[list]
    for note in _extract_notes(clip):
        out.append(
            [
                _int(_note_field(note, "pitch", 0)),
                _round(_note_field(note, ("start", "start_time"), 0.0)),
                _round(_note_field(note, "duration", 0.0)),
                _int(_note_field(note, "velocity", 0)),
                _bool(_note_field(note, "mute", False)),
                _round(_note_field(note, "probability", 1.0)),
            ]
        )
    out.sort(key=lambda n: (n[0], n[1], n[2], n[3], n[4], n[5]))
    return out


def _routing(track):
    out = {}
    for name in ("current_input_routing", "current_output_routing"):
        value = _get(track, name, None)
        if value is not None:
            out[name] = _str(value)
    return out


# --------------------------------------------------------------------------- fingerprints


def _track_fingerprint(track):
    mixer = _get(track, "mixer_device", None)
    sends = _get(mixer, "sends", None)
    send_values = []
    if isinstance(sends, (list, tuple)):
        send_values = [_round(_get(s, "value", None)) for s in sends]
    return {
        "name": _str(_get(track, "name")),
        "color_index": _int(_get(track, "color_index")),
        "mute": _bool(_get(track, "mute")),
        "solo": _bool(_get(track, "solo")),
        "arm": _bool(_get(track, "arm")),
        "volume": _param_value(mixer, "volume"),
        "panning": _param_value(mixer, "panning"),
        "sends": send_values,
        "routing": _routing(track),
    }


def _clip_fingerprint(clip):
    return {
        "name": _str(_get(clip, "name")),
        "color_index": _int(_get(clip, "color_index")),
        "loop_start": _round(_get(clip, "loop_start")),
        "loop_end": _round(_get(clip, "loop_end")),
        "start_marker": _round(_get(clip, "start_marker")),
        "end_marker": _round(_get(clip, "end_marker")),
        "muted": _bool(_get(clip, "muted")),
        "notes": _clip_notes(clip),
    }


def _device_fingerprint(device):
    params = _get(device, "parameters", None)
    param_pairs = []
    if isinstance(params, (list, tuple)):
        param_pairs = [
            [_str(_get(p, "name")), _round(_get(p, "value"))] for p in params
        ]
    return {
        "name": _str(_get(device, "name")),
        "is_active": _bool(_get(device, "is_active")),
        "parameters": param_pairs,
    }


def _time_sig(obj):
    return [
        _int(_get(obj, "signature_numerator"), 4),
        _int(_get(obj, "signature_denominator"), 4),
    ]


def _scene_fingerprint(scene):
    return {
        "name": _str(_get(scene, "name")),
        "color_index": _int(_get(scene, "color_index")),
        "tempo": _round(_get(scene, "tempo")),
        "tempo_enabled": _bool(_get(scene, "tempo_enabled")),
        "time_sig": _time_sig(scene),
    }


def _song_fingerprint(song):
    tracks = _get(song, "tracks", None)
    track_names = []
    if isinstance(tracks, (list, tuple)):
        track_names = [_str(_get(t, "name")) for t in tracks]
    return {
        "tempo": _round(_get(song, "tempo")),
        "time_sig": _time_sig(song),
        "scale": [_str(_get(song, "scale_name")), _int(_get(song, "root_note"))],
        "track_count": len(track_names),
        "track_order": track_names,
    }


# --------------------------------------------------------------------------- public API


def track_rev(track):
    # type: (object) -> str
    return _digest(_track_fingerprint(track))


def clip_rev(clip):
    # type: (object) -> str
    return _digest(_clip_fingerprint(clip))


def device_rev(device):
    # type: (object) -> str
    return _digest(_device_fingerprint(device))


def scene_rev(scene):
    # type: (object) -> str
    return _digest(_scene_fingerprint(scene))


def song_rev(song):
    # type: (object) -> str
    return _digest(_song_fingerprint(song))
