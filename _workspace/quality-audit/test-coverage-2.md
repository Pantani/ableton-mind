# Test Coverage Audit 2

**Date:** 2026-12-22
**Mode:** read-only (inventory + proposed tests; no files added, no source changed)
**Baseline:** TS `npm test` = 202 passed / 4 skipped (20 files); Python `npm run test:bridge` = 116 passed / 2 skipped.

## Executive summary

1. Core TS tool handlers (`src/tools` 99.7% stmt) and the PR #14 reconnect/close-race/connect-timeout paths in `src/live-client/tcp-client.ts` are now well covered by dedicated tests — the reconnect concern from the brief is largely resolved.
2. The biggest remaining hole is the **local-copilot runtime**, which is shipped (`ableton-mind chat`/`ask` route through `src/index.ts` → `src/cli/chat.ts`) yet near-zero: `llm/server.ts` 1.4%, `llm/agent.ts` 4.6%, `cli/chat.ts` 12.4%, `llm/client.ts` 26.9%.
3. `performHandshake` (`src/live-client/handshake.ts` 23.5%) runs for real only in the skipped wire-smoke; its Zod validation, invalid-response throw, and protocol-mismatch warn are untested offline because `bridge-runtime` injects a fake.
4. Two Python handlers still have **zero tests** — `push.py` (report-1 MAJOR, still open) and `session_phase5.py` (NEW) — and the recipe/device loaders silently drop malformed files with no guard test.
5. Prior gaps now CLOSED: DXT manifest ↔ `allTools` parity (distribution-validation), CLI `--help/--version` (entrypoint 87.5%). Still OPEN: installer behavioral tests, packaging-script behavioral tests, doctor CLI checks, two deliberately skipped tests.

## Per-directory coverage (from `npm run test:coverage`)

| Path | % Stmt | % Branch | % Line | Notes |
|---|---|---|---|---|
| **All files** | 61.1 | 46.84 | 63.1 | 982/1607 stmt, 364/777 branch |
| src/tools | 99.68 | 88.33 | 100 | strong; clip.ts branch 66% (lines 64, 369-378) |
| src/prompts | 100 | 93.93 | 100 | — |
| src/resources | 91.66 | 75 | 90.47 | — |
| src/recipes | 90.78 | 80 | 92.95 | runner.ts 37,52-53 uncovered |
| src/knowledge/index.ts | 89.18 | 75 | 88.23 | device-dir drift untested (see F5) |
| src/live-client | 83.39 | 63.8 | 84.68 | — |
| &nbsp;&nbsp;jsonrpc.ts | 96.29 | 85.71 | 96.29 | — |
| &nbsp;&nbsp;tcp-client.ts | 86.6 | 65.59 | 88.48 | reconnect covered; error branches 65% |
| &nbsp;&nbsp;**handshake.ts** | **23.52** | 0 | 23.52 | lines 40-78 (F3) |
| src/server | 66.46 | 61.97 | 66.66 | — |
| &nbsp;&nbsp;bridge-runtime.ts | 92.3 | 86.04 | 94.04 | — |
| &nbsp;&nbsp;notifications.ts | 93.75 | 75 | 93.75 | — |
| &nbsp;&nbsp;context.ts | 33.33 | 100 | 33.33 | 38-39 |
| &nbsp;&nbsp;index.ts | 0 | 0 | 0 | main entrypoint, side effects (accept) |
| src/cli | 18.75 | 20.32 | 19.43 | — |
| &nbsp;&nbsp;doctor-core.ts | 79.16 | 61.9 | 79.16 | helpers tested |
| &nbsp;&nbsp;**doctor.ts** | **0** | 0 | 0 | 33-269 (F6) |
| &nbsp;&nbsp;entrypoint.ts | 87.5 | 80 | 87.5 | — |
| &nbsp;&nbsp;**chat.ts** | **12.41** | 14.28 | 12.19 | 67-315,326-387 (F2) |
| src/llm | 26.47 | 26.35 | 26.31 | — |
| &nbsp;&nbsp;**server.ts** | **1.4** | 0 | 1.66 | 36-313 (F2) |
| &nbsp;&nbsp;**agent.ts** | **4.61** | 0 | 5.35 | 44-197 (F2) |
| &nbsp;&nbsp;client.ts | 26.85 | 26.86 | 27.27 | 64-72,128-247 (F2) |
| &nbsp;&nbsp;config.ts | 95.23 | 90 | 100 | tested |
| &nbsp;&nbsp;tools.ts | 92.3 | 84.37 | 92.3 | tested |
| src/utils/logger.ts | 85.71 | 75 | 85 | — |

Lowest-covered, highest-risk (shipped + mutating/user-facing): `src/llm/server.ts`, `src/llm/agent.ts`, `src/cli/chat.ts`, `src/live-client/handshake.ts`, `live/AbletonMind/handlers/push.py`, `live/AbletonMind/handlers/session_phase5.py`.

## Prior-gap status (vs test-coverage-1 / report-1)

| Prior gap | Status now |
|---|---|
| DXT manifest vs `allTools` parity | **CLOSED** — `distribution-validation.test.ts:57-61` asserts `manifestTools === runtimeTools` |
| CLI `--help/--version`/unknown subcommand | **CLOSED** — `entrypoint.ts` 87.5%, `cli-entrypoint.test.ts` |
| Doctor CLI exit-code/diagnostics | **PARTIAL** — pure helpers extracted to `doctor-core.ts` (79%) + `doctor-core.test.ts`; the `check*` fns + `main()` exit aggregation in `doctor.ts` still 0% (F6) |
| Push Python handler | **OPEN** — still 0 tests (F1) |
| Invalid recipe silently ignored | **OPEN** — loader still `catch {}`-swallows; test floor only `>=5` (F4) |
| Installer behavioral tests | **OPEN** — only `.npmignore` existence checked (F8) |
| Packaging scripts behavioral | **OPEN** — structural only (F9) |
| Local-copilot HTTP routes thin | **WORSE/CONFIRMED** — server/agent/client/chat near-zero (F2) |
| Unverifiable ops report `verified:true` | **OPEN** — no pinning test (F11) |

---

## Findings (ordered by severity/risk)

### F1 — HIGH: `push.py` handler has zero tests
- **File/behavior:** `live/AbletonMind/handlers/push.py` (161 lines) — `PushSetPadColorHandler.execute` (:82), `PushSetButtonLedHandler.execute` (:110), `PushSetModeHandler.execute` (:150), plus `_has_push` (:53) and `_send_sysex` (:66). Six+ `RpcError` branches: no-Push (`LIVE_NOT_RUNNING`), pad/color `OUT_OF_RANGE`, invalid mode. Zero test files reference it (TS wrapper is covered in `tools-phase8-long-tail`, but Python side is not).
- **Risk if it regresses:** pad/color/button range checks or mode validation break silently; wrong sysex payload shipped. No CI signal without hardware.
- **Proposed test:** `live/AbletonMind/tests/test_handlers_push.py`. Fakes: a `FakeControlSurface` exposing `_send_midi`/sysex capture and `application().control_surfaces`. Assert: valid pad/color returns `{sent: true}` and the captured sysex bytes; out-of-range pad and color each raise `RpcError(OUT_OF_RANGE)`; missing Push raises `RpcError(LIVE_NOT_RUNNING, detected=False)`; unknown mode raises. Reuse `_fakes` style already in `live/AbletonMind/tests/_fakes`.
- **Verification:** `python3 -m unittest live.AbletonMind.tests.test_handlers_push -v`

### F2 — HIGH: local-copilot runtime (chat CLI + HTTP server + agent + client) near-untested
- **Files/behavior:**
  - `src/cli/chat.ts` 12.4% — `runChat`/`runAsk` are **shipped** (dynamically imported from `src/index.ts:42,48` on the `chat`/`ask` subcommands). Lines 67-315, 326-387 uncovered.
  - `src/llm/server.ts` 1.4% — loopback guard, `/health`, settings, tier-lock, SSE, 403/404 routes (lines 36-313) essentially unexecuted.
  - `src/llm/agent.ts` 4.6% — the tool-calling agent loop (lines 44-197).
  - `src/llm/client.ts` 26.9% — LLM HTTP client request/stream parsing (128-247).
  - (`config.ts` 95% and `tools.ts` 92% are fine — the gap is server/agent/client/chat.)
- **Risk if it regresses:** a shipped user command (`ableton-mind chat`/`ask`) breaks with no test; loopback/CORS tier-lock safety regressions in `server.ts` would be a security-relevant hole (coordinate with security track); agent tool-loop can infinite-loop or mis-dispatch.
- **Proposed tests:**
  - `tests/llm-server.test.ts` — start `server.ts` on an ephemeral port with a **fake LLM endpoint** (local `http.Server` returning canned chat/stream chunks). Assert: non-loopback origin → 403; `/health` 200; locked tier rejects mutating tool; unknown route 404; SSE emits framed events. (Extends existing `llm-local-copilot.test.ts`.)
  - `tests/llm-agent.test.ts` — drive `agent.ts` with a fake client that returns a tool call then a final message; assert the loop dispatches the tool via the registry, honors a max-iteration cap, and stops. Offline fake = in-memory client + stub tool registry.
  - `tests/cli-chat.test.ts` — call `runAsk` with injected fake client + fake bridge ctx; assert it prints/returns the model answer and exits without opening a real socket.
- **Verification:** `npm test -- tests/llm-server.test.ts tests/llm-agent.test.ts tests/cli-chat.test.ts`
- **Note:** confirm shipping intent with local-copilot-engineer. It IS wired into `index.ts`, so treat as shipped, not dead code.

### F3 — HIGH: `performHandshake` only runs under the skipped wire-smoke
- **File/behavior:** `src/live-client/handshake.ts:52-78` (23.5%). `bridge-runtime.ts:56` uses `opts.handshake ?? performHandshake` and every offline test injects a fake handshake, so the real function — `helloResultSchema.safeParse` success/failure, the `throw new Error("invalid system.hello response…")` branch, and the `protocol_version !== EXPECTED_PROTOCOL_VERSION` warn branch — never executes offline. It runs for real only in `wire-smoke.test.ts:114`, gated behind `RUN_WIRE_SMOKE`.
- **Risk if it regresses:** a malformed/missing-field bridge hello would be accepted (or throw the wrong error); protocol-version drift warning silently stops firing. This is the first message on every connection.
- **Proposed test:** `tests/handshake.test.ts` — call `performHandshake` against a minimal fake `TcpJsonRpcClient` whose `.call("system.hello")` returns (a) a valid `HelloResult` → resolves and returns parsed object; (b) an object missing `live_version` → rejects with "invalid system.hello response"; (c) a valid result with `protocol_version: "9.9"` → resolves but a spy on `logger.warn` records the mismatch. Pure, no sockets.
- **Verification:** `npm test -- tests/handshake.test.ts`

### F4 — MEDIUM: recipe loader silently swallows invalid JSON; no count/parity/negative guard
- **File/behavior:** `src/recipes/index.ts:103-106` — `walk()` wraps `readJsonRecipe` in `try/catch {}` and skips invalid recipes silently. `tests/phase5-6-recipes.test.ts:165` asserts only `listRecipes().length >= 5`, but 14 recipe JSONs exist across 7 categories (`recipes/{arrangements,bass,chords,drums,live_performance,mixing,racks}`).
- **Risk if it regresses:** a malformed or schema-violating recipe disappears from the index with no error; dropping half the catalog still passes the `>=5` floor.
- **Proposed test:** in `tests/phase5-6-recipes.test.ts` (or new `tests/recipes-integrity.test.ts`): enumerate `recipes/**/*.json` excluding `recipe-schema.json`, assert `listRecipes().length === <fileCount>` (currently 14) and that the 7 category dirs are all represented; plus a negative test that writes a deliberately invalid recipe into a temp dir pointed at by the loader (or calls `recipeSchema.parse` on a bad object) and asserts a visible failure rather than silent skip.
- **Verification:** `npm test -- tests/phase5-6-recipes.test.ts`

### F5 — MEDIUM: device-schema loader has no directory-vs-`KNOWN_DEVICES` parity test; count floor too low
- **File/behavior:** `src/knowledge/index.ts:220` `loadAllDevices()` maps over a hardcoded `KNOWN_DEVICES` array and parses each with `deviceSchema`. `tests/phase5-6-recipes.test.ts:257` asserts only `devices.length >= 28` while 55 schema files exist in `src/knowledge/devices/`. No test enumerates the `devices/` directory, so a device JSON that is on disk but absent from `KNOWN_DEVICES` (or malformed and not in the list) is never loaded or validated.
- **Risk if it regresses:** an orphaned/malformed device schema ships unvalidated; dropping ~half the device list still passes `>=28`.
- **Proposed test:** `tests/device-schemas.test.ts` — `readdir` `src/knowledge/devices/`, filter `*.json` (excluding any `_index.json`), assert each file parses against `deviceSchema`, assert the on-disk file set equals `KNOWN_DEVICES` (fail on drift in either direction), and assert total `=== 55`.
- **Verification:** `npm test -- tests/device-schemas.test.ts`

### F6 — MEDIUM: doctor CLI `check*` functions and exit-code aggregation untested
- **File/behavior:** `src/cli/doctor.ts` 0% (lines 33-269). Module-private `checkNode`, `checkRemoteScript` (:56, symlink/copy detect), `checkBridgePort` (:76), `checkBridgeVersion` (:107), `checkKnowledge` (:136), `checkVersionSync` (:162), `checkMcpPrimitives` (:206), `checkRecipes` (:219), and `main()` (:240, aggregates `failed`, `process.exit(0|1|2)`). Only the two helpers extracted to `doctor-core.ts` are tested.
- **Risk if it regresses:** the offline checks (`checkKnowledge`, `checkRecipes`, `checkMcpPrimitives`, `checkVersionSync`) can report false green/red; a failing check may not flip the exit code.
- **Proposed test:** `tests/doctor-cli.test.ts`. Preferred: spawn `node dist/cli/doctor.js` with a temp `HOME` (no bridge running) and assert exit code `1` plus that each line is printed; a success-ish variant with a fake Remote Script symlink. Alternative (cheaper, needs a small refactor to export checks): import and call the offline `check*` fns directly and assert `{ status }`. Flag the export need to ts-server-engineer.
- **Verification:** `npm run build && npm test -- tests/doctor-cli.test.ts`

### F7 — MEDIUM: `session_phase5.py` (snapshot / diff / render_preview) has zero tests
- **File/behavior:** `live/AbletonMind/handlers/session_phase5.py` (157 lines) — `SessionSnapshotHandler` (:65), `_diff_dicts` (:88, recursive), `SessionDiffHandler` (:116, raises `INVALID_PARAMS` when `previous` not a dict), `RenderPreviewHandler` (:141, raises `NOT_IMPLEMENTED` for `mode: bounce`). Zero test references. `_snapshot_track`/`_diff_dicts` are pure and trivially fakeable.
- **Risk if it regresses:** snapshot/diff feed the create→verify→preview loop (PLAN §7); a wrong diff silently corrupts verification output.
- **Proposed test:** `live/AbletonMind/tests/test_handlers_session_phase5.py` — seed a fake song (reuse `_seed_song_with_track` pattern), assert snapshot shape and `include_clips/include_devices` toggles; feed two dicts to a `SessionDiffHandler` and assert added/removed/changed entries; assert `previous=<non-dict>` → `RpcError(INVALID_PARAMS)` and `render_preview mode=bounce` → `RpcError(NOT_IMPLEMENTED)`.
- **Verification:** `python3 -m unittest live.AbletonMind.tests.test_handlers_session_phase5 -v`

### F8 — MEDIUM: Remote Script installer still lacks behavioral temp-dir tests
- **File/behavior:** `scripts/install-remote-script.mjs` (shipped as the `ableton-mind-install-remote-script` bin) mutates symlink/copy targets and shells out for copy mode. Only its presence in `.npmignore` is asserted (`distribution-validation.test.ts:82`).
- **Risk if it regresses:** installer overwrites the wrong path, misreports `--check`, or clobbers an existing install without `--force`.
- **Proposed test:** `tests/install-remote-script.test.ts` — run with a temp `HOME`: `--check` on absent/present/stale targets; existing target without `--force` refuses; `--copy --force` copies; symlink mode links; unsupported-platform message. Spawn the `.mjs` with injected `HOME`/`process.platform` via env where feasible.
- **Verification:** `npm test -- tests/install-remote-script.test.ts`

### F9 — LOW/MEDIUM: packaging scripts have structural coverage only
- **File/behavior:** `scripts/build-dxt.mjs`, `scripts/copy-assets.mjs`, `scripts/sync-manifest-version.mjs`, `scripts/extract-device-schemas.mjs` are checked for existence/version-sync but not run behaviorally.
- **Risk if it regresses:** bundle ships missing `recipes/`/`knowledge/` assets, invalid zip, or drifted manifest version.
- **Proposed test:** temp-dir smoke — run `copy-assets` into a temp `dist` and assert `recipes/` + `knowledge/devices/` land; run `build-dxt --out <tmp>` and inspect zip entries include `manifest.json` + `dist/index.js`; run `sync-manifest-version` and assert `dxt/manifest.json.version === package.json.version`.
- **Verification:** `npm run build && npm test -- tests/distribution-validation.test.ts`

### F10 — LOW: the two deliberate skips are real coverage holes and look fixable
- **`tests/live-client.test.ts:121`** `it.skip("maps error response to JsonRpcRemoteError with code + data")` — skipped due to a mock-socket `onLine` wiring race. This is the **only** test of the remote-error → `JsonRpcRemoteError(code,data)` mapping path (`jsonrpc.ts:134` is among the uncovered lines). Proposed fix: make the fake deterministic — have the mock register `onLine` synchronously before `connect()` resolves (or respond on the next microtask, not a timer), removing the wall-clock dependency, then un-skip.
- **`live/AbletonMind/tests/test_cycle7_phase4.py:265`** `@unittest.skip TestListenerManagerExpansion` — `FakeClip().__class__ is NoneType` in `setUp`. This is the only coverage of listener add/remove teardown for name/mute/solo/volume/clip. Proposed fix: give `FakeClip` a real class identity (define it at module scope instead of an inline/None-typed stub) so `isinstance`/`__class__` checks work, then un-skip.
- (The 2 `wire-smoke` TS skips and `test_python37_compat` gating are intentional environment gates — leave as is.)
- **Verification:** `npm test -- tests/live-client.test.ts`; `python3 -m unittest live.AbletonMind.tests.test_cycle7_phase4 -v`

### F11 — LOW: no test pins the "verified for unverifiable ops" contract (report-1 still open)
- **Behavior:** report-1 flagged that `UNVERIFIABLE.ok` maps to `verified: true` in async tools, overstating confidence. No current test asserts the intended `verified: false`/explicit-status for unverifiable operations.
- **Related correctness smell found this pass:** `arrangement.add_automation_point` (`arrangement.py:28`) returns `"curve_type": params.curve_type` in its result, but `envelope.insert_step(time, 0.0, value)` never applies a curve — the returned field implies an effect that did not happen. No test asserts the curve is applied (because it isn't).
- **Risk:** the create→verify→preview loop trusts `verified`; an overstated value lets a no-op or unverifiable op read as confirmed.
- **Proposed test:** once the contract is settled with ts-server-engineer/qa-integration, add assertions in the async-tool tests that unverifiable ops return `verified: false` (or a distinct status enum), and a Python test asserting `add_automation_point` does not claim an un-applied `curve_type`. Flag the curve_type discrepancy to the bridge owner.
- **Verification:** `npm test` + `npm run test:bridge` (targeted).

## Notes / non-gaps (don't re-open)
- PR #14 reconnect is covered: `tcp-client.ts` tests include single-reconnect-after-oversized-frame, retry-after-failed-attempt, stop-after-close-mid-connect, no-socket-leak-mid-connect, and connect-timeout fast-fail. Branch coverage 65.6% leaves some error branches, but the listed race/cleanup paths are exercised. Treat as adequate.
- `src/server/index.ts` 0% and `context.ts` 33% are the process entrypoint / wiring with import-time side effects — low value to unit-test; acceptable.
- `src/llm/config.ts` (95%) and `src/llm/tools.ts` (92%) are fine; the local-copilot gap (F2) is specifically server/agent/client/chat.
