# Usability Flow Audit 2

**Date:** 2026-12-22
**Mode:** read-only audit (second pass). Worktree HEAD e4902c6, package 0.1.1.
**Scope:** install/first-run flow, doctor + CLI ergonomics, MCP tool ergonomics, docs accuracy, developer command surface, onboarding.

## Executive Summary

1. **CLI gates fixed since pass 1:** `node dist/index.js --help/--version` exit 0 with usage; unknown subcommand prints usage and exits 1; doctor is actionable (clear remediation hints, exit 1 on failure). These report-1 MAJORs are resolved.
2. **NEW developer-flow bug:** `npm run complexity:py` calls bare `ruff` (not `uvx ruff` like `lint:py`), so it dies with `ruff: command not found` on a stock uvx-based setup — a documented maintainability command broken out-of-the-box. Not run in CI either, so nothing catches it.
3. **MAJOR still open (now self-contradictory):** `play`/`stop` return `verified: true` (via `UNVERIFIABLE.ok`) while their own descriptions tell the LLM the result is "marked unverified". The human prose and the machine field now disagree.
4. **NEW cross-platform bug:** `install-remote-script.mjs` uses `new URL(import.meta.url).pathname` and `cp -R`, both broken on Windows — the documented Windows install path (`npm run install:remote-script`) cannot work there.
5. **Stale docs persist (report-1 MINORs, still open):** `live/AbletonMind/README.md` is still titled/scoped "Phase 0" with a 7-method table and "Not run in this cycle"; `docs/tools/index.md` still claims every tool is idempotent/transactional/reversible; stale `0.0.x` version examples remain in architecture/smoke docs. No `CONTRIBUTING`.

## Flow pass/fail

| Flow | Result |
|---|---|
| `node dist/index.js --help` / `--version` | PASS — usage printed, exit 0 (report-1 MAJOR fixed) |
| `node dist/index.js bogus` | PASS — usage to stderr, exit 1 (report-1 MAJOR fixed) |
| `node dist/cli/doctor.js` (bridge offline) | PASS — detects missing Remote Script + offline bridge, actionable `→` hints, exit 1 |
| `node scripts/install-remote-script.mjs --check` | PASS on macOS; prints source/target/status, exit 0 |
| `npm run lint:py` | PASS (`uvx ruff`, "All checks passed!") |
| `npm run complexity:py` | **FAIL** — `ruff: command not found` |
| `npm run complexity` (TS) | PASS, exit 0 |
| `npm run build` | PASS |
| bridge unittests (`-t .` and `-t live`) | PASS, 116 tests (2 skipped) both ways |

---

## Findings by severity

### MAJOR (new) — `npm run complexity:py` is broken out-of-the-box

- **Evidence:** `package.json` → `"complexity:py": "ruff check --select C901 --statistics live/AbletonMind"` (bare `ruff`), whereas `"lint:py": "uvx ruff check live/AbletonMind"`. On this machine `which ruff` → not found, `uvx` → `/Users/pantani/.local/bin/uvx`. `npm run complexity:py` emits `sh: ruff: command not found`; `npm run lint:py` prints "All checks passed!".
- **Risk/impact:** A fresh contributor who follows the repo's own ruff convention (uvx, no global install) cannot run the Python maintainability gate. The command silently looks "available" in `package.json` but fails. CI (`.github/workflows/ci.yml`) runs neither `lint:py` nor `complexity:py`, so this breakage is never caught — the Python complexity gate is effectively dead.
- **Suggested fix:** Change to `uvx ruff check --select C901 --statistics live/AbletonMind` (and `lint:py:fix` is already `uvx`). Consider adding `lint:py` + `complexity:py` to a `python-bridge` lint step in CI so drift is caught.
- **Verification:** `npm run complexity:py` exits 0 with the C901 statistics table on a uvx-only machine.
- **Status:** new.

### MAJOR (still open, now self-contradictory) — async transport tools report `verified: true` while telling the model they are unverified

- **Evidence:** `src/feedback/verify.ts:81` `export const UNVERIFIABLE: VerifyResult = { ok: true, diff: null };`. `src/tools/transport.ts:57-60` (`play`) and `:101-106` (`stop`) set `verified: UNVERIFIABLE.ok` → `true`. Yet `transport.ts:48` description: "...transport state is async, so the result is marked unverified..." and `:94`: "...and is marked unverified." The returned `verified` boolean is `true`; the prose says unverified.
- **Risk/impact:** An LLM (or a client gating on `verified`) reads `verified: true` and treats the async op as confirmed, directly contradicting the description it was given. Overstates confidence in exactly the ops that cannot be read-back-verified. This is report-1's "Unverifiable operations report `verified: true`" — the description text was softened in a later wave but the field value was not changed, so the two now conflict.
- **Suggested fix:** Return `verified: false` for genuinely unverifiable results, or add an explicit tri-state (e.g. `verified: "unverifiable"` / a `verification: "async"` reason) and make the description match the field.
- **Verification:** tests for `play`/`stop`/`clip_fire`/`scene_fire` assert the field agrees with the "unverified" prose (no `verified: true` without read-back).
- **Status:** open (carried from report-1 / usability-1).

### MAJOR (new) — `install-remote-script.mjs` is broken on Windows, which it claims to support

- **Evidence:** `scripts/install-remote-script.mjs:25` `const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..")`. On Windows, `URL.pathname` is `/C:/Users/...`, which `path.resolve` mangles — `fileURLToPath` is required. Line 92 copy mode shells out to `cp -R "${SRC}" "${target}"`, and `cp` does not exist in a stock Windows shell. The script has an explicit `win32` branch (`:38`) and the README lists it as the install path for all platforms (`README.md:62-67`).
- **Risk/impact:** `npm run install:remote-script` (and `--copy`) fail on Windows, the exact first-run step. Windows users are silently pushed to the manual PowerShell Junction in `live/AbletonMind/README.md`, which is not referenced from the root README quickstart. (Project is Mac-first — `README.md:48` "Windows (Phase 1 final)" — so impact is bounded, but the script advertises Windows support.)
- **Suggested fix:** Use `fileURLToPath(import.meta.url)` for `REPO_ROOT`; replace `cp -R` with `fs.cpSync(SRC, target, { recursive: true })` (Node 16.7+). 
- **Verification:** dry-run the path resolution on win32 (unit test `resolveRepoRoot`), and a copy-mode test that uses `fs.cpSync`.
- **Status:** new.

### MINOR (still open) — packaged Remote Script README is stuck at "Phase 0"

- **Evidence:** `live/AbletonMind/README.md:1` "# AbletonMind — Remote Script (Phase 0)"; `:12` "Live 12 / Python 3.11 is the Phase 0 priority"; `:72` "## Phase 0 Methods" table listing only 7 methods (`system.hello`…`clip.create_midi`) while the bridge now dispatches ~36 methods across push/clip/device/etc.; `:99` "Not run in this cycle; left for Cycle 2." This file ships inside the Remote Script folder users copy into Live.
- **Risk/impact:** Packaged users read an outdated status, a 7-of-~36 method table, and a "not smoke-tested" line that contradicts the real Live 12.4.1 smoke pass.
- **Suggested fix:** Retitle to current state, replace the 7-row table with a pointer to the live tool/contract list, drop the "Not run in this cycle" line. (The startup-log line `:51` "AbletonMind started on 127.0.0.1:9876" is correct — it matches `live/AbletonMind/__init__.py:41`.)
- **Verification:** `rg 'Phase 0|Not run in this cycle' live/AbletonMind/README.md` is empty or historical-only.
- **Status:** open (carried from usability-1).

### MINOR (still open) — docs claim universal tool invariants that read-only / async tools do not satisfy

- **Evidence:** `docs/tools/index.md:3` "Each tool is **idempotent**, **transactional**, **reversible**, **schema-aware**, and returns `{ ok, verified, diff }`." Read-only tools (`track_list`, `session_snapshot`, `session_get_info`, discovery) are not transactional/reversible, and the `verified` field is not trustworthy for async ops (see MAJOR above).
- **Risk/impact:** Users/LLMs assume every call is safely repeatable/reversible and that `verified` is reliable; neither holds universally.
- **Suggested fix:** Scope the claim to mutating tools ("mutating tools aim to be idempotent/transactional/reversible; read-only tools return state") and note the async-verification exception.
- **Verification:** docs review + `npm run docs:build` (currently green).
- **Status:** open (carried from usability-1).

### MINOR (new) — stale version strings in example payloads

- **Evidence:** `docs/architecture.md:48` handshake example `"version": "0.0.21"`; `docs/pt/architecture.md:71,73` `"version": "0.0.1"`; `docs/pt/smoke-test.md:63` example response `"version":"0.0.1"`,`"live_version":"12.0.10"`. Package is `0.1.1`.
- **Risk/impact:** Users validating handshake/smoke output against the docs compare to versions that never ship with the current build.
- **Suggested fix:** Use `0.1.1`/current Live version in illustrative payloads (or a `<version>` placeholder). The `"version":"0.0.0"` in `system.hello` request examples is a client placeholder and is acceptable but could also be normalized.
- **Verification:** `rg '0\.0\.[0-9]' docs/` returns only intentional placeholders.
- **Status:** new (related to report-1's stale-docs MINOR).

### MINOR (new) — CI does not enforce the Python lint/complexity gates

- **Evidence:** `.github/workflows/ci.yml` runs typecheck/lint/test/build/mcpb and the Python *unittests*, but never `npm run lint:py` or `npm run complexity:py`. (`release.yml:94` runs `test:bridge` only.)
- **Risk/impact:** Python style/complexity regressions — and the broken `complexity:py` script itself — pass CI unnoticed.
- **Suggested fix:** Add a ruff step (`uvx ruff check` + `--select C901`) to the `python-bridge` job.
- **Verification:** CI run shows a ruff step; a deliberate C901 violation fails CI.
- **Status:** new.

### MINOR (new) — installer is not friendly for the "already correctly installed" case and `--check` does not flag wrong-checkout

- **Evidence:** `install-remote-script.mjs:72-77` errors `✗ ... already exists. Use --force to overwrite.` even when the target is already a symlink to the same `SRC`. `--check` (`:64-69`) prints `symlink → <target>` but never compares it to `SRC`, so a symlink pointing at a *different* checkout reads as a normal success (the exact drift report-1 flagged; now only `doctor` catches it).
- **Risk/impact:** Re-running the dev install on a healthy setup looks like a failure; `--check` alone can't tell a developer their Live is running another checkout's bridge.
- **Suggested fix:** If target already resolves to `SRC`, print "already installed (up to date)" and exit 0; in `--check`, compare `realpath(target)` to `SRC` and warn on mismatch (mirror doctor's logic).
- **Verification:** re-run on a correct symlink exits 0 with an "up to date" message; `--check` against a foreign-checkout symlink warns.
- **Status:** new.

### NICE — MCP tool naming is mostly `{domain}_{verb}` but a few break the pattern

- **Evidence:** Consistent: `track_create`, `clip_fire`, `session_snapshot`, `device_set_parameter`. Outliers: transport tools are bare `play`/`stop`/`set_tempo` (no `transport_`), and `create_midi_clip` / `apply_recipe` / `render_preview` are `{verb}_{noun}` while the rest of the clip domain is `clip_*`.
- **Risk/impact:** Minor LLM/user discoverability friction (e.g. guessing `clip_create` vs `create_midi_clip`). LLMs cope, but it is an inconsistency.
- **Suggested fix:** Document the naming exceptions, or add aliases, if churn is acceptable. Not worth a breaking rename alone.
- **Status:** new (nit).

### NICE — onboarding gaps

- **Evidence:** No `CONTRIBUTING.md`. The "reopen the Control Surface after editing the symlinked script" gotcha appears only in `docs/distribution.md:30`, not in `docs/guide/troubleshooting.md` where a stuck developer looks, and the precise reload gesture (deselect→reselect the Control Surface, or restart Live) is not spelled out. README "Setup" uses `npm install` while the canonical gate (CLAUDE.md, `README.md:131`) uses `npm ci`.
- **Risk/impact:** Contributors lack a single "how to run the full gate matrix" doc; developers editing the bridge hit a stale-script confusion with no troubleshooting entry.
- **Suggested fix:** Add a short `CONTRIBUTING.md` listing the gate commands (incl. `lint:py`, `test:bridge`, both complexity scripts once fixed); add a "My edits to the Remote Script aren't taking effect → reopen the Control Surface / restart Live" section to troubleshooting.md; align README setup on `npm ci`.
- **Status:** new (nit).

### NICE — doctor ignores `--help`; skipped check renders as a green pass

- **Evidence:** `node dist/cli/doctor.js --help` runs the full diagnostic instead of printing usage (exit 0). In the diagnostic output, "Bridge version — skip (bridge offline)" shows a green `✓`, visually identical to a real pass.
- **Risk/impact:** Low. `--help` surprise; a skipped check could read as verified.
- **Suggested fix:** Handle `-h/--help` in doctor; render skips with a neutral marker (e.g. `–`) rather than `✓`.
- **Status:** new (nit).

## Confirmed fixed since pass 1

- `--help`/`--version`/unknown-subcommand routing on the main bin (report-1 + usability-1 MAJOR).
- Doctor detects missing Remote Script and offline bridge with actionable hints and exit 1; version sync check present (pkg ↔ DXT 0.1.1).
- DXT/MCP primitive counts aligned (doctor reports 36 tools / 5 prompts / 3 resources).
- Bridge safety env (`ABLETON_MIND_ALLOW_REMOTE`, max frame/pending) documented in README and Remote Script README.
