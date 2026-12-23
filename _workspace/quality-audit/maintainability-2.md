# Maintainability Audit 2

**Date:** 2026-12-22
**Mode:** read-only audit (second pass). HEAD e4902c6. No source modified.
**Scope:** TS (`src/`, 53 files), Python bridge (`live/AbletonMind/`, 35 files), build/manifests.

## Executive summary

1. **The `src/llm/*` + `src/cli/chat.ts` "not present" claim is false.** The code is wired (`index.ts` routes `chat`/`ask`), advertised in `--help`, linted, complexity-gated, governed by two dep-cruiser rules, and bundled into the shipped `dist/index.js`. PROGRESS.md line 29 contradicts the actual checkout. This is a state-accuracy + ship-surface finding. (The lead's hono hypothesis is **refuted**: no `hono` anywhere; `llm/server.ts` uses `node:http`.)
2. **The Python complexity gate is silently broken.** `npm run complexity:py` calls bare `ruff` (not on PATH → `command not found`); only `uvx ruff` works. Python cyclomatic complexity is effectively unmeasured.
3. **Prior MAJORs are resolved:** TS complexity gate now PASSES (threshold 10); runtime versions are centralized through `src/version.ts` (no more hard-coded `0.0.1`/`0.0.19`).
4. **New duplication debt:** 38 copy-pasted `LIVE_NOT_RUNNING` guards across 10 Python handlers; repeated mutation-output Zod boilerplate across ~23 TS tools; hand-written JSON-Schema in the LLM catalog that can drift from each tool's Zod `input`.
5. **Boundaries are healthy:** dep-cruiser has 14 forbidden rules (no violations), no TODO/FIXME/HACK markers, no orphan modules. Residual risk is concentrated in the llm ship-surface ambiguity and the two stale/broken gates above.

---

## Findings (by severity)

### MAJOR — `src/llm` + `src/cli/chat.ts`: shipped & reachable, but PROGRESS says "not present" [NEW]
- **Evidence:**
  - `src/index.ts:41-51` routes `chat`/`ask` to `await import("./cli/chat.js")` → `runChat`/`runAsk`.
  - `src/cli/entrypoint.ts` advertises `chat` and `ask` in `HELP_TEXT` and maps them to actions.
  - `src/cli/chat.ts:5-14` imports `../llm/{agent,client,config,server,tools}.js`.
  - `.dependency-cruiser.cjs` R5 + R11 treat `src/llm/` as a first-class orchestration layer (the config states it "freezes the real graph observed in src/").
  - `package.json` `lint` = `biome check src tests` and `complexity` globs `src/**/*.ts` → llm is linted & complexity-gated.
  - `tsup.config.ts` entry is only `src/index.ts`+`src/cli/doctor.ts` with `splitting:false`, so the dynamic `import("./cli/chat.js")` is **bundled into `dist/index.js`**; `files:["dist"]` ships it → the published `ableton-mind` bin exposes `chat`/`ask` at runtime.
  - **Contradiction:** `_workspace/PROGRESS.md:29` — "Local LLM/copilot/chat is not present in this checkout and is not exposed as a stable 0.1.1 bin/export."
  - **hono refuted:** `grep hono` across `src/tests/scripts/package.json` = 0 hits; `src/llm/server.ts:1` uses `node:http createServer`. No undeclared dependency.
- **Risk:** An untested, undocumented feature ships in the public bin. Local-copilot calls a local HTTP/LLM endpoint and the full mutating tool catalog (`src/llm/tools.ts`) — a real surface users can hit while docs/state say it doesn't exist. Reviewers may delete it as "dead" (it is not) or ignore it (it ships).
- **Suggested fix (pick one, lead decision):**
  - **(a) Keep-and-ship:** document `chat`/`ask`, add a smoke/parity test, declare it in scope in PROGRESS. OR
  - **(b) Isolate/remove:** drop `chat`/`ask` from `entrypoint.ts` + `index.ts` and exclude `src/llm` + `src/cli/chat.ts` from the build until it's a committed feature. Either way, reconcile PROGRESS.md:29.
- **Verification:** `node dist/index.js --help` (shows chat/ask), `node dist/index.js ask "x"` behavior; `npm run deps:validate`; `npm test -- tests/llm-local-copilot.test.ts`.
- **Status:** NEW.

### MAJOR — `complexity:py` gate is broken (bare `ruff` not on PATH) [NEW]
- **Evidence:** `package.json` `"complexity:py": "ruff check --select C901 --statistics live/AbletonMind"`; `which ruff` → not found. The working `lint:py` uses `uvx ruff check live/AbletonMind`. maintainability-1 reported `complexity:py` PASS — that is no longer reproducible; the command errors `command not found`.
- **Risk:** Python cyclomatic complexity is unmeasured; `clip.py` (567 lines) and `device.py` (445) can grow unbounded with no gate. Inconsistency between the two py scripts is a latent CI trap.
- **Suggested fix:** `"complexity:py": "uvx ruff check --select C901 --statistics live/AbletonMind"` (mirror `lint:py`).
- **Verification:** `npm run complexity:py` exits 0 and prints C901 stats.
- **Status:** NEW.

### MAJOR — 38 duplicated `LIVE_NOT_RUNNING` song guards across Python handlers [NEW]
- **Evidence:** `grep LIVE_NOT_RUNNING live/AbletonMind/handlers/*.py` = 38 hits across 10 files (arrangement, browser, clip, device, push, scene, session, session_phase5, track, transport), typically `raise RpcError(LIVE_NOT_RUNNING, "Live song is not available")`. `handlers/_base.py` exposes `self.song` but no availability guard.
- **Risk:** Inconsistent messages/codes creep in; every new handler re-implements the check; a contract change (error shape) means 38 edits.
- **Suggested fix:** Add `require_song()` to `Handler` in `_base.py` that returns `self.song` or raises the canonical `RpcError`; replace the 38 sites incrementally.
- **Effort:** ~M (mechanical). **Risk:** low — covered by `test:bridge` handler tests (`test_handlers_*`).
- **Verification:** `npm run test:bridge`; grep shows guards reduced to one definition.
- **Status:** NEW.

### MAJOR→MINOR (partial) — LLM catalog `parameters` JSON-Schema is hand-duplicated from Zod `input` [was maintainability-1 #2]
- **Evidence:** `src/llm/tools.ts:77-86` `wrap()` now correctly reuses `definition.{name,description,input,handler}` (good — runner/name/schema no longer re-declared). BUT the `parameters` JSON-Schema is hand-built per tool via `obj/str/int/num/bool` (lines 88-160+) and passed separately. No test asserts `parameters` matches the tool's Zod `input`.
- **Risk:** The hand-written JSON Schema can drift from the Zod source of truth (type, enum, min/max, required). Concretely, `renderPreviewTool` `parameters` at `src/llm/tools.ts:159` lists `mode enum ["snapshot","bounce"]`, inheriting the bounce mismatch below.
- **Suggested fix:** Derive `parameters` from the Zod `input` (e.g. `zod-to-json-schema`) or add a parity test comparing each entry's `parameters` against its `definition.input`.
- **Verification:** `npm test -- tests/llm-local-copilot.test.ts` with a new parity assertion.
- **Status:** PARTIAL (reduced from MAJOR).

### MINOR — `render_preview` exposes `mode:"bounce"` but the bridge rejects it [OPEN, was maintainability-1 #4]
- **Evidence:** `src/tools/preview.ts:125,131,137` — input/output `z.enum(["snapshot","bounce"])`, description "mode 'bounce' is reserved for future audio export". `live/AbletonMind/handlers/session_phase5.py:146-149` raises `RpcError(INVALID_PARAMS, "bounce mode not implemented yet (planned for Cycle 10)")`. Also surfaced in the LLM catalog (`src/llm/tools.ts:159`).
- **Risk:** A public MCP option advertised as valid fails at runtime.
- **Suggested fix:** Drop `"bounce"` from the TS/LLM enums until implemented (narrow to `z.enum(["snapshot"])`), or implement+test end-to-end.
- **Verification:** `npm test -- tests/phase5-6-recipes.test.ts`, `npm run test:bridge`.
- **Status:** OPEN (unchanged since pass 1).

### MINOR — Repeated mutation-output Zod boilerplate across TS tools [NEW]
- **Evidence:** The `{ ok: z.literal(true), verified, diff: z.object({field,intent,actual,tolerance}).nullable() }` shape is re-declared per tool; `grep "field: z.string()" src/tools/*.ts` = 15 inline copies of the diff object, and `ok: z.literal(true)` appears in 14 tool files (~30 tools). `src/feedback/verify.ts` already centralizes the *logic* but not the *schema*.
- **Risk:** Schema drift (one tool forgets `tolerance`, another nests `diff` differently); noisy diffs; harder to evolve the `{ok,verified,diff}` contract (a PLAN §2 invariant).
- **Suggested fix:** Export `diffSchema` and a `mutationOutput(extra: ZodRawShape)` factory from `src/feedback/verify.ts` (or `define-tool.ts`); migrate tools incrementally.
- **Effort:** ~M. **Risk:** low — each tool has a dedicated test (`tools-*.test.ts`).
- **Verification:** `npm run typecheck`, `npm test`.
- **Status:** NEW.

### MINOR — `register()` decorator has a redundant identical if/else branch [NEW]
- **Evidence:** `live/AbletonMind/handlers/_base.py:26-33` — both the `if method in REGISTRY` and `else` branches execute `REGISTRY[method] = cls`. The branch is dead/no-op.
- **Risk:** Misleading (implies different reload semantics that don't exist); invites a future bug when someone "fixes" one branch.
- **Suggested fix:** Collapse to `REGISTRY[method] = cls; cls.METHOD = method`.
- **Verification:** `npm run test:bridge`.
- **Status:** NEW.

### MINOR — Large files approaching review-fatigue thresholds [NEW]
- **Evidence:** `clip.py` 567, `device.py` 445, `track.py` 399, `bridge.py` 397; TS: `tcp-client.ts` 464, `llm/tools.ts` 423, `cli/chat.ts` 393, `tools/clip.ts` 385. All pass the per-function complexity gate (TS threshold 10), so this is file-size, not function-complexity.
- **Risk:** Multiple registered handlers per file; harder isolated review/diff.
- **Suggested fix:** Optional domain splits (e.g. `clip.py` → notes vs loop/env vs playback); not urgent. Fixing `complexity:py` (above) first gives data to prioritize.
- **Status:** NEW (informational).

### MINOR — Version sync fragility across 6 files [NEW, fragility note]
- **Evidence:** `scripts/sync-manifest-version.mjs` rewrites `dxt/manifest.json`, `server.json` (+`packages[0].version`), `safeskill.manifest.json`, `.claude-plugin/marketplace.json`, `plugins/ableton-mind/.claude-plugin/plugin.json` (incl. string-munging `ableton-mind@${version}` args). It runs **only** via the `npm version` lifecycle. All 6 are consistent at `0.1.1` today. `glama.json`/`smithery.yaml` carry no version field (not synced — correct).
- **Risk:** A manual `package.json` version bump (not via `npm version`) silently drifts 5 satellite manifests. The string-munge of plugin `args` is brittle to arg-format changes.
- **Suggested fix:** Keep the script, but rely on `tests/distribution-validation.test.ts` to assert all 6 equal `package.json` on every `npm test` (verify this assertion exists/covers plugin.json+marketplace.json); otherwise add it.
- **Verification:** `npm test -- tests/distribution-validation.test.ts`.
- **Status:** NEW (low; guarded if the test covers it).

### NICE — Naming overlap: `src/tools/{prompts,resources}.ts` vs `src/{prompts,resources}/` [NEW]
- **Evidence:** `src/tools/prompts.ts` + `src/tools/resources.ts` are MCP-*tool* wrappers that expose the `src/prompts/` and `src/resources/` *primitives*. Same words, different layer.
- **Risk:** Onboarding confusion; easy to edit the wrong file.
- **Suggested fix:** Rename the tool wrappers (e.g. `list-prompts-tool.ts`, `list-resources-tool.ts`) or add a header note. Cosmetic.
- **Status:** NEW.

---

## Status of maintainability-1 findings

| # (pass 1) | Finding | Status now |
|---|---|---|
| MAJOR | `complexity` fails in llm/chat | **RESOLVED** — TS complexity gate PASS (eslint `complexity:["error",10]`, lead-confirmed). |
| MAJOR | LLM catalog duplicates MCP registry | **PARTIAL** — runner/name/description/schema now reused; `parameters` JSON-Schema still hand-duplicated, no parity test (see MAJOR→MINOR above). |
| MAJOR | Runtime versions hard-coded/stale | **RESOLVED** — `src/version.ts` reads `package.json`; `handshake.ts:30 TS_CLIENT_VERSION = PACKAGE_VERSION`; `index.ts:54` logs `PACKAGE_VERSION`. |
| MINOR | `render_preview` bounce rejected | **OPEN** — unchanged (see MINOR above). |
| MINOR | Skipped tests hide paths | **DEFER** to test-coverage track (not re-verified here). |
| MINOR | Python validation distributed per handler | **OPEN / related** — see the 38 duplicated guards (MAJOR). |
| NICE | Add TS/Python/recipe parity gate | **OPEN** — still no automated cross-boundary parity gate. |

## Refactor candidates (ranked, bounded, test-guarded)

| Candidate | File(s) | Effort | Risk | Guarding tests |
|---|---|---|---|---|
| Fix `complexity:py` script | `package.json` | XS | none | run the script |
| `require_song()` helper, migrate 38 guards | `live/AbletonMind/handlers/_base.py` + 10 handlers | M | low | `test_handlers_*`, `test:bridge` |
| `mutationOutput()`/`diffSchema` factory | `src/feedback/verify.ts` + ~23 tools | M | low | `tools-*.test.ts`, typecheck |
| Derive LLM `parameters` from Zod (or parity test) | `src/llm/tools.ts` | S–M | low | `llm-local-copilot.test.ts` |
| Collapse redundant `register()` branch | `live/AbletonMind/handlers/_base.py` | XS | none | `test:bridge` |
| Narrow `bounce` out of enums (until impl) | `src/tools/preview.ts`, `src/llm/tools.ts` | XS | low | `phase5-6-recipes.test.ts` |

## Coordination notes
- **architect / quality-audit-lead:** decide keep-ship vs isolate for `src/llm`+`chat` (MAJOR #1) — it changes the public bin surface, so it is a contract/state decision, not a pure refactor. Reconcile PROGRESS.md:29 either way.
- **test-coverage-engineer:** the LLM `parameters`↔Zod parity test and the version-sync assertion are coverage items; confirm `distribution-validation.test.ts` already pins all 6 manifests.
- **runtime-release-auditor:** the `complexity:py` fix and the bundled-but-undocumented `chat`/`ask` bin surface are release-readiness items.
