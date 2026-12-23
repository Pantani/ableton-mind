# Runtime & Release Readiness — Audit 2

**Date:** 2026-12-22 · **Owner:** quality-audit-lead (self-run) · HEAD e4902c6

## Evidence

- **Version sync:** ✅ consistent `0.1.1` across package.json, dxt/manifest.json, server.json, safeskill.manifest.json, .claude-plugin/marketplace.json, plugins/ableton-mind/.claude-plugin/plugin.json.
- **npm pack:** 280.4 kB tarball, 182 files, 1.6 MB unpacked. Ships `dist/` (incl. `dist/index.js` 175 KB), `recipes/`, `live/AbletonMind/*.py`, knowledge devices+scales, manifests. ⚠️ Ships **2 source maps** (`dist/index.js.map`, `dist/cli/doctor.js.map`).
- **DXT/MCPB:** ✅ `build:dxt:check` green (v0.1.1, dist present).
- **Docs build:** ✅ vitepress build complete.
- **Docker:** NOT rebuilt this pass. Dockerfile `npm install --no-audit` in BOTH builder (line 20) and runtime (line 40) stages — not `npm ci`; image dep drift risk (report-1 MINOR, still open).

## Findings

### MAJOR (NEW) — Shipped artifact contains the "absent" local copilot
- Evidence: `dist/index.js` bundles chat/llm (`grep runChat|llm/agent dist/index.js` = 9); `src/cli/entrypoint.ts:55,58` route `chat`/`ask` subcommands; npm `files:["dist",...]` ships it. But `_workspace/PROGRESS.md:29` states the copilot "is not present in this checkout and is not exposed as a stable 0.1.1 bin/export."
- Risk: release notes / state docs misrepresent what ships. Copilot (and its dependency surface, incl. the undeclared/transitive `hono` flagged by npm audit) rides into the published package without being declared a supported 0.1.1 surface, untested as a shipping feature, and with no bin entry in `package.json` (reachable only via `ableton-mind chat`, not documented). Either ship-and-support it or exclude it from the bundle.
- Verification: `node dist/index.js chat --help` after build.

### MAJOR (NEW/regression) — Runtime npm audit fails → publish gate blocks
- `prepublishOnly` ends with `npm audit --omit=dev`, which now reports 10 vulns (2 critical). Publish is correctly blocked by the repo's own gate, but the dep tree must be remediated first. Owner: security track.

### MINOR (open) — Source maps shipped
- Decide policy: externalize/strip maps (`tsup --sourcemap=false` for publish) or document inclusion. Verification: `npm pack --dry-run | grep -c '\.map'` → expect 0.

### MINOR (open) — Dockerfile not lockfile-strict
- Switch both stages to `npm ci` / `npm ci --omit=dev`. Verification: `docker build -t ableton-mind:audit .`.

## Blocked (policy/hardware)
- npm publish, git tag/push, GitHub Release, MCP Registry submit, Smithery/Glama publish, ghcr/Docker push: ⛔ require explicit user confirmation.
- Real Ableton Live mutation smoke + Push 2/3 hardware smoke (TD-030): ⛔ hardware/live-gated.
