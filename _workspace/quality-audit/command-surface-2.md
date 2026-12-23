# Command Surface — Audit 2

**Date:** 2026-12-22 · **Owner:** quality-audit-lead (self-run) · HEAD e4902c6

Verified by running the matrix on the clean worktree (node_modules present). Classification per Command Safety Policy.

## Inventory & results

| Command | Class | Result |
|---|---|---|
| `npm run typecheck` | safe | ✅ PASS (tsc --noEmit) |
| `npm run lint` | safe | ✅ PASS (biome, 130 files) |
| `npm test` | safe | ✅ PASS — **202 passed / 4 skipped** (20 files) |
| `npm run build` | safe | ✅ PASS (tsup + copy-assets) — emits `.map` files |
| `npm run test:bridge` | safe | ✅ PASS — **116 passed / 2 skipped** |
| `npm run complexity` | safe | ✅ PASS (eslint complexity gate) |
| `npm run complexity:py` | safe | ❌ **FAIL — `ruff: command not found`.** Script calls bare `ruff`; the repo only provides ruff via `uvx` (see `lint:py`). Broken for every contributor who follows the repo's own ruff convention. **NEW finding.** |
| `npm run lint:py` | safe | ✅ PASS (uvx ruff) |
| `npm run deps:validate` | safe | ✅ PASS (78 modules, 153 deps, no violations) |
| `npm run docs:build` | safe | ✅ PASS (vitepress 1.6.4) |
| `npm run build:dxt:check` | safe | ✅ PASS (manifest + dist OK, v0.1.1) |
| `npm pack --dry-run` | external-read | ✅ 280.4 kB, 182 files, unpacked 1.6 MB; **includes 2 `dist/*.map`** |
| `npm audit --omit=dev` | external-read | ⚠️ **10 vulns: 2 critical, 5 high, 3 moderate** (runtime tree) — was PASS in report-1 → **regression**. Handed to security track. |
| `npm run build` source maps | — | `.map` shipped despite report-1 MINOR still open |
| `npm run extract:devices` | local-mutating | NOT RUN (regenerates knowledge JSON; needs review) |
| `npm run install:remote-script` | local-mutating | NOT RUN (writes to User Library) |
| `npm run deps:graph` | local-mutating | NOT RUN (needs graphviz `dot`) |
| `docker build` | safe-ish/heavy | NOT RUN this pass (report-1 PASS); Dockerfile uses `npm install` not `npm ci` (both stages) — MINOR still open |
| `npm publish` / tag / GH release / registry / ghcr push | publish/write | ⛔ BLOCKED by policy — not run |
| Real Ableton Live / Push smoke | hardware/live | ⛔ BLOCKED (TD-030 Push; no live mutation smoke this pass) |

## Stale / broken command findings

1. **`complexity:py` broken** (MAJOR-for-devs): `package.json:65` → `ruff check ...` should be `uvx ruff check ...` to match `lint:py`. Verification: `npm run complexity:py`.
2. **`prepublishOnly` runs `npm audit --omit=dev`** (`package.json:82`) which now FAILS (10 runtime vulns) → **publish is currently blocked by the gate itself**. Good that the gate exists; the dep tree must be fixed before any publish. Verification: `npm run prepublishOnly` would exit non-zero at the audit step.
3. Source maps shipped despite `.npmignore` intent (report-1 MINOR, still open).
