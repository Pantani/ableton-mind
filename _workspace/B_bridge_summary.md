# Cycle B — Bridge (Python) summary

Built on Cycle A. New modules: `revision.py` (scoped sha256→12-hex rev for
track/clip/device/scene/song; `NON_UNDOABLE` + `undo_excluded_for`; fail-closed
`require_rev`) and `jobs.py` (`JobRegistry` cooperative slices via
`schedule_message`; headless runs synchronously).

**Guarded mutations** (optional `expected_rev`+`operation_id`, STATE_CONFLICT
-32010 on stale rev, new `rev`+`undo_excluded` in result): `clip.add_notes`,
`clip.set_name`, `clip.set_loop`, `track.set_name`, `track.set_volume`,
`device.set_parameter`, `transport.set_tempo`. **Reads with `rev`**:
`track.get_info`, `device.get_parameters`, `session.get_info`.

Dispatcher: strips `expected_rev`/`operation_id`, LRU receipt ring (256) with
replay (`replayed:true`) + OPERATION_ID_REUSED -32011; `params_hash` excludes
both. CAPABILITIES appended with the 4 new flags.

**Jobs**: no existing blocking op to convert → shipped infra + read-class
`job.status`/`job.cancel` + headless-only `system._demo_job`.

Tests: +38 (`test_cycle_b_concurrency.py`). `lint:py` clean; `test:bridge` 174
pass, 2 skip.

Deviation: Cycle A's exact-capabilities assertion relaxed to a prefix check
(§6 mandates appending). Scene rev implemented but unwired (no scene mutate
handler exists yet).
