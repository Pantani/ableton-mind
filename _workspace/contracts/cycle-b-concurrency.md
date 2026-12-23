# Cycle B contract — Concurrency & integrity: expected_rev + idempotency + undo_excluded + jobs

Builds on Cycle A (branch `Pantani/impl-cycle-a-safety`). Realizes PLAN.md §2/§3.2 (xiaolaa2's model). Binding for both `live/` and `src/`. Error codes and field names are exact.

Guiding principle (product decision): **low-friction, enforced-when-used.** `expected_rev` and `operation_id` are **optional** per call. When present they are enforced **fail-closed**. Omitting them keeps today's behavior (so existing tests and casual use keep working). This is the coherent reading of PLAN.md §2 given "mutation ON by default".

## 1. `rev` tokens (optimistic concurrency)

- New module `live/AbletonMind/revision.py`: per-scope canonical fingerprint → `rev = sha256(canonical_json).hexdigest()[:12]`. Fingerprints are **scoped and stable** (exclude volatile fields — meters, playing position, song time):
  - `track`: name, color_index, mute, solo, arm, volume, panning, sends, routing
  - `clip`: name, color_index, loop_start, loop_end, start_marker, end_marker, muted, **notes** (pitch,start,duration,velocity,mute,probability sorted canonically)
  - `device`: name, is_active, ordered (name,value) of all parameters
  - `scene`: name, color_index, tempo, tempo_enabled, time_sig
  - `song`: tempo, time_sig, scale, track count/order
- **Reads** of these scopes add a `rev` field to their result (e.g. `clip.get_notes`, `track.get_info`, `device.get_info`, `session.get_info`). Pick the scope matching what the read covers.
- **Guarded mutations** (see §4 for the list) accept optional `expected_rev: str|null`. Before mutating, recompute the target scope's current rev; if `expected_rev` is a non-empty string and differs → **STATE_CONFLICT (-32010)**, `data: { current_rev, recovery: "reread_replan" }`, **no mutation**. If omitted/null → proceed (guard waived for this call).
- Mutation results of guarded methods return the **new** `rev` after the change.

## 2. Idempotency keys

- Bridge keeps a per-process LRU receipt ring (capacity 256) keyed by `operation_id`: stores `{ method, params_hash, result }`.
- Guarded mutations accept optional `operation_id: str`. On dispatch, before executing:
  - if `operation_id` seen with the **same** `(method, params_hash)` → return the stored `result` with `replayed: true`, do **not** re-execute.
  - if seen with a **different** `(method, params_hash)` → **OPERATION_ID_REUSED (-32011)**, no execute.
  - else execute, then store the receipt.
- `params_hash` excludes `operation_id` and `expected_rev`. Receipts are per-process (cleared on bridge restart); a missing receipt is not proof of non-execution (document, don't error).

## 3. `undo_excluded`

- `revision.py` (or `transactions.py`) exposes `NON_UNDOABLE = {"name","solo","arm","fold_state","is_showing_chains"}` and a helper `undo_excluded_for(props_written: Iterable[str]) -> list[str]`.
- Every mutation result includes `undo_excluded: list[str]` = the subset of properties this call actually wrote that are non-undoable (empty list when none). Handlers that set such props populate it; others return `[]`.

## 4. Scope of guarded mutations (expected_rev + operation_id + new rev in result)

Apply to the state-changing, collision-prone handlers:
- clip: add_notes, remove_notes, replace_notes (and any note edit), set clip props, delete clip
- track: set props (name/vol/pan/mute/solo/arm/sends/routing), delete track
- device: set_param(s), delete device
- scene: set props, delete scene
- session/song: set tempo / time_sig / scale
Transport toggles (play/stop/metronome/select/view) and pure reads are **out of scope** (no rev needed). List the exact in-scope methods in the summary.

## 5. Jobs (infrastructure + control)

- New `live/AbletonMind/jobs.py`: a `JobRegistry` holding `{ job_id, method, status: "running"|"done"|"error"|"cancelled", result?, error?, cancellable: bool }`. Jobs run as **cooperative slices re-scheduled via `ctrl.schedule_message(...)`** so they never block the main-thread drain (so `job.status`/`job.cancel` stay responsive — this is the CodeRabbit §3.2.1 point).
- New methods: `job.status { job_id }` → the record; `job.cancel { job_id }` → marks cancelled between slices (only if `cancellable`), returns the record.
- A long op starts by returning `{ status: "running", job_id, cancellable }` immediately.
- Convert any **existing** blocking op to a job if one exists (e.g. recording capture, freeze/flatten). If none clearly blocks today, ship the registry + methods + a tiny internal demo/test job (`system._demo_job` guarded behind headless/tests only) so the infra is proven. State what you did.
- headless mode: jobs run synchronously to completion (no scheduler), still reporting via job.status.

## 6. hello capabilities

Append to the bridge `CAPABILITIES` const (keep Cycle A's three, never remove): add `"expected_rev"`, `"idempotency"`, `"jobs"`, `"undo_excluded"`. (PROTOCOL_VERSION stays "0.2"; this is additive within 0.2.)

## 7. Server (TS)

- Read tools in scope surface `rev` in their returned payload.
- Guarded mutation tools gain optional args `expectedRev?: string` and `operationId?: string`, forwarded as `expected_rev` / `operation_id`. Mutation results surface `rev`, `undo_excluded`, and `replayed` when present.
- Error mapping: STATE_CONFLICT (-32010) and OPERATION_ID_REUSED (-32011) → clear, typed client errors with the recovery hint; STATE_CONFLICT message tells the caller to re-read and retry.
- Job tools: `job_status`, `job_cancel`. Any tool whose bridge call can return `{status:"running",job_id}` must surface that shape (don't block). Keep existing non-job tools unchanged.
- handshake: no version change; optionally assert the new capabilities are present (log only).

## 8. QA gate

- Bridge (py37-safe, `live/AbletonMind/tests/`): rev determinism + change-detection per scope; STATE_CONFLICT on stale rev; proceed when omitted; new rev returned; idempotency replay + OPERATION_ID_REUSED; undo_excluded population; job registry status/cancel + cooperative-slice non-blocking (simulate scheduler); hello new capabilities; headless paths. Keep ALL existing tests green.
- Server (vitest): expectedRev/operationId forwarding; STATE_CONFLICT/OPERATION_ID_REUSED surfaced; rev/undo_excluded/replayed surfaced; job_status/job_cancel; running-shape passthrough. Keep existing green.
- Full gate: `typecheck`, `lint`, `test`, `lint:py`, `test:bridge` all green. No new runtime deps. Preserve unrelated code. Do not commit/push/publish.
