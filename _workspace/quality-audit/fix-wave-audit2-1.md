# Quality Audit 2 — Fix Wave 1

**Date:** 2026-12-22 · Source: report-2.md / backlog-2.md · Branch: Pantani/project-audit-e8bdea

Fixed the BLOCKER and all MAJOR findings except M1 (which is a product/contract
decision requiring the owner). Each behavior change was covered by a test first.

## Final verification matrix (all green)

| Gate | Result |
|---|---|
| typecheck | ✅ PASS |
| lint (biome) | ✅ PASS (130 files) |
| complexity (TS eslint) | ✅ PASS |
| test (TS vitest) | ✅ 202 pass / 4 skip |
| build (tsup) | ✅ PASS |
| test:bridge (python) | ✅ 144 pass / 2 skip (was 116) |
| **complexity:py** | ✅ **PASS (was broken)** |
| lint:py | ✅ PASS |
| deps:validate | ✅ PASS |
| docs:build | ✅ PASS |
| dxt:check | ✅ PASS |
| **npm audit --omit=dev** | ✅ **0 vulnerabilities (was 10)** |

## Finding statuses

| ID | Severity | Status | What changed |
|---|---|---|---|
| B1 | BLOCKER | ✅ FIXED | Bumped `@modelcontextprotocol/sdk ^1.0.4→^1.32.3` and `zod ^3→^4.6.7`; `npm audit fix` pinned patched transitive deps. Runtime audit now 0 vulns. Migrated 3 `z.record(x)`→`z.record(z.string(), x)` for zod 4. |
| M2 | MAJOR | ✅ FIXED | `complexity:py` now `uvx ruff ...`; added a `python-lint` CI job running ruff lint + C901 complexity. |
| M3 | MAJOR | ✅ FIXED | Async-unverifiable tools (`play`/`stop`/`clip.fire`/`clip.stop`/`scene.fire`) now return `verified:false` instead of mapping `UNVERIFIABLE.ok` (=true). Clarified the sentinel's doc; `verifyAll` chain usage unchanged. Tests updated. |
| M4 | MAJOR | ✅ FIXED | `bridge.py` rejects NaN/Infinity JSON literals (`parse_constant`) for all handlers; `arrangement.add_automation_point` validates finite/non-negative time + value and curve_type∈{linear,ramp,hold}. New `test_automation_validation.py` (8 tests). |
| M5 | MAJOR | ✅ FIXED | New `test_handlers_push.py` (13) + `test_handlers_session_phase5.py` (15): pad/button/mode Sysex + OUT_OF_RANGE/no-Push paths; snapshot/diff/render.preview incl. INVALID_PARAMS/NOT_IMPLEMENTED. |
| M6 | MAJOR | ✅ FIXED | Installer: `fileURLToPath` (not `.pathname`) + `fs.cpSync` (not `cp -R`) → works on Windows. |
| M7 | MAJOR | ✅ FIXED | `release.yml`: SHA-pinned checkout@v6, setup-node@v6, docker/login-action@v3, docker/build-push-action@v5 (with version comments). |
| M8 | MAJOR | ✅ FIXED | Dockerfile: `npm ci` in both stages (runtime now copies lockfile) + non-root `USER node`. |
| M1 | MAJOR | ⏸ DEFERRED | Local copilot ship-vs-isolate is a product/contract decision for the owner/architect. Not touched. |

## Not regressed / confirmed
- No source maps policy change yet (m1 minor, open). Docs/version staleness (m6) open. Dedup/refactor minors (m12–m14) open. These remain in backlog-2.md.
- `npm audit` full (dev tree) still reports vite/vitepress dev-only advisories; the release gate uses `--omit=dev` (clean). Dev audit remains a documented non-blocker (add Dependabot — n1, open).

## Files changed
TS: src/recipes/index.ts, src/tools/{recipe,clip,scene,transport}.ts, src/feedback/verify.ts, tests/{tools-locator-and-phase4,tools-transport}.test.ts, package.json, package-lock.json.
Python: live/AbletonMind/bridge.py, handlers/arrangement.py, tests/{test_automation_validation,test_handlers_push,test_handlers_session_phase5}.py.
Infra: .github/workflows/{ci,release}.yml, Dockerfile, scripts/install-remote-script.mjs.

## Not run (policy/hardware)
Docker image not rebuilt (no daemon invoked this pass); real Live/Push smoke blocked; no publish/push performed.
