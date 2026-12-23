# Cycle B — Server (TS) summary

Implemented the server half of `cycle-b-concurrency.md`, additive and backward-compatible (omitting `expectedRev`/`operationId` behaves exactly as before).

**New:** `src/server/guarded.ts` (guard arg shape, `withGuardParams`, `callGuarded`, `StateConflictError`/-32010, `OperationIdReuseError`/-32011, `mapGuardedError`, `pickConcurrency`, `runningJobSchema`/`asRunningJob`); `src/tools/jobs.ts` (`job_status`, `job_cancel`, readOnlyHint:true).

**Guarded mutations** (optional `expected_rev`/`operation_id`; surface `rev`/`undo_excluded`/`replayed`; running-shape passthrough union): `track_set_name`, `track_set_volume`, `device_set_parameter`, `set_tempo`, `clip_add_notes`, `clip_set_name`, `clip_set_loop`, `clip_set_envelope`.

**Reads surfacing `rev`:** `track_get_info` (track), `device_get_parameters` (device), `session_get_info` (song).

Added error codes to `jsonrpc.ts`; log-only capability check in `handshake.ts`; registered job tools in `tools/index.ts`; added job tools to `dxt/manifest.json`.

**Gate:** typecheck ✓, lint ✓, test 255 passed / 4 skipped (new file: 21 tests).
