"""
Arrangement-domain handlers (Phase 4 start).

`arrangement.add_automation_point` — appends a point to an automation envelope
on the arrangement view. NOT idempotent (duplicate calls add multiple points).

LiveAPI:
  - `track.automation_envelopes` is a list of existing envelopes.
  - `track.create_or_get_automation_envelope(parameter)` creates if missing.
  - `envelope.insert_step(time, length, value)` inserts a point.

`parameter_locator` resolution is done here via the shared helper
(`_resolve_locator`). The same helper is used by `clip.envelope_set_points`.
"""
import math

from ..errors import (
    INVALID_PARAMS,
    KNOWLEDGE_LOOKUP_FAILED,
    LIVE_NOT_RUNNING,
    OBJECT_NOT_FOUND,
    RpcError,
)

_VALID_CURVE_TYPES = ("linear", "ramp", "hold")
from ..schemas import ArrangementAddAutomationPointInput
from ..transactions import undo_step
from ._base import Handler, register
from .clip import _resolve_parameter_locator  # shared


@register("arrangement.add_automation_point")
class ArrangementAddAutomationPointHandler(Handler):
    INPUT = ArrangementAddAutomationPointInput
    PERMISSION = "edit"

    def execute(self, params: ArrangementAddAutomationPointInput) -> dict:
        song = self.song
        if song is None:
            raise RpcError(LIVE_NOT_RUNNING, "Live song is not available")
        tracks = list(song.tracks)
        if params.track_index < 0 or params.track_index >= len(tracks):
            raise RpcError(
                OBJECT_NOT_FOUND,
                "track not found",
                {"num_tracks": len(tracks), "got": params.track_index},
            )
        track = tracks[params.track_index]

        # Validate the automation payload before any mutation (M4): reject
        # non-finite time/value, negative time, and unsupported curve types so
        # bad data never reaches `envelope.insert_step`.
        try:
            time_f = float(params.time)
            value_f = float(params.value)
        except (TypeError, ValueError) as exc:
            raise RpcError(
                INVALID_PARAMS,
                "time and value must be numbers",
                {"time": params.time, "value": params.value},
            ) from exc
        if not math.isfinite(time_f) or not math.isfinite(value_f):
            raise RpcError(
                INVALID_PARAMS,
                "time and value must be finite numbers",
                {"time": params.time, "value": params.value},
            )
        if time_f < 0:
            raise RpcError(INVALID_PARAMS, "time must be >= 0", {"got": params.time})
        curve = str(params.curve_type).lower()
        if curve not in _VALID_CURVE_TYPES:
            raise RpcError(
                INVALID_PARAMS,
                "unsupported curve_type",
                {"got": params.curve_type, "allowed": list(_VALID_CURVE_TYPES)},
            )

        try:
            parameter = _resolve_parameter_locator(track, params.parameter_locator)
        except RpcError:
            raise
        except Exception as exc:
            raise RpcError(
                KNOWLEDGE_LOOKUP_FAILED,
                "failed to resolve parameter_locator",
                {"reason": str(exc), "locator": params.parameter_locator},
            ) from exc

        # Live: use create_or_get_automation_envelope
        getter = getattr(track, "create_or_get_automation_envelope", None)
        if getter is None:
            raise RpcError(
                INVALID_PARAMS,
                "track has no create_or_get_automation_envelope (Live version too old?)",
                {"track_index": params.track_index},
            )
        envelope = getter(parameter)

        with undo_step("arrangement.add_automation_point", song):
            # length=0 = single point. Live accepts this.
            envelope.insert_step(time_f, 0.0, value_f)

        return {
            "added": True,
            "track_index": params.track_index,
            "time": time_f,
            "value": value_f,
            "curve_type": curve,
        }
