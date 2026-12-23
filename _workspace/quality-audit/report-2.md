# Quality Audit Report 2

**Date:** 2026-12-22 · **Mode:** full audit (audit-only; no source changed) · **HEAD:** e4902c6 · **Branch:** Pantani/project-audit-e8bdea (clean)

Second full-repo pass, ~6 months after report-1 (2026-06-10). Tracks: command-surface + runtime-release (lead, self-run); security, maintainability, test-coverage, usability (parallel specialist agents). Per-track detail in `*-2.md`.

## Executive summary

The repo's **baseline is strong and several report-1 MAJORs are genuinely fixed** (CLI `--help`/`--version`/unknown-subcommand routing, doctor drift detection + exit codes, DXT↔runtime tool parity, centralized version metadata, TS complexity gate, bridge loopback/frame/pending-request hardening). Gates that pass today: typecheck, biome lint (130 files), `npm test` (202 pass / 4 skip), `test:bridge` (116 pass / 2 skip), complexity (TS), lint:py, deps:validate (no violations), docs:build, dxt:check, version sync 0.1.1 across all 6 manifests.

**One release BLOCKER and a cluster of MAJORs have appeared or persisted:**

1. **BLOCKER** — `npm audit --omit=dev` now fails with **10 runtime vulnerabilities (2 critical, 5 high, 3 moderate)**, all transitive through `@modelcontextprotocol/sdk@1.29.0` (+ direct `zod@3`). Publish is correctly blocked by the repo's own gate. Reachability is *low* (stdio-only server; the vulnerable HTTP transport is dead code), but it must be remediated before any release.
2. **MAJOR** — the local copilot (`src/llm/*` + `chat`/`ask`) is **shipped in `dist/index.js` and reachable** via the published bin, yet `PROGRESS.md:29` says it is "not present in this checkout." It has near-zero test coverage (server.ts 1.4%). This is a contract/state-accuracy decision: ship-and-support, or isolate/exclude.
3. **MAJOR** — `npm run complexity:py` is broken out-of-the-box (bare `ruff`, not on PATH); CI runs neither `lint:py` nor `complexity:py`, so Python lint/complexity is unenforced.
4. **MAJOR** — `verified: true` is still returned for unverifiable ops (`play`/`stop`) and now *contradicts* its own tool descriptions.
5. **MAJOR** — automation payload validation still accepts `NaN`/`Infinity` (`bridge.py` default `json.loads`, `arrangement.py:68`); `curve_type` is accepted and echoed but never applied.
6. **MAJOR** — `push.py` and `session_phase5.py` Python handlers have **zero tests**; installer broken on Windows; `release.yml` actions tag-pinned (not SHA); Dockerfile uses `npm install` + runs as root.

Overall TS line coverage **61.1%** (branch 46.8%); `src/tools` is excellent (99.7%) but `src/llm` (26.5%), `src/cli` (18.8%) and `handshake.ts` (23.5%) drag it down.

## Command gate status (verified this pass)

| Gate | Status |
|---|---|
| typecheck / lint / build | ✅ PASS |
| `npm test` | ✅ 202 pass / 4 skip |
| `test:bridge` | ✅ 116 pass / 2 skip |
| complexity (TS) / lint:py / deps:validate / docs:build / dxt:check | ✅ PASS |
| `complexity:py` | ❌ FAIL (`ruff: command not found`) |
| `npm audit --omit=dev` | 🔴 10 vulns (2 crit / 5 high / 3 mod) |
| npm pack dry-run | ✅ 280 kB / 182 files (ships 2 `.map`) |
| Docker build | ⏸ not rebuilt this pass (report-1 PASS); `npm install`, root user |
| publish / tag / release / registry / ghcr | ⛔ BLOCKED by policy |
| Real Live mutation / Push hardware (TD-030) | ⛔ BLOCKED (hardware/live) |

## Findings by severity

### BLOCKER

**B1 — 10 runtime npm-audit vulnerabilities block release.** *(security, runtime-release, command-surface)*
- Evidence: `npm audit --omit=dev` → 2 critical (`cross-spawn`, `proxy-addr`), 5 high (`@modelcontextprotocol/sdk`, `body-parser`, `fast-uri`, `ip-address`, `zod`), 3 moderate (`@hono/node-server`, `hono`, `qs`). `npm ls --omit=dev` confirms all are transitive via `@modelcontextprotocol/sdk@1.29.0` except direct `zod@3`. Both `package.json:82 prepublishOnly` and `release.yml` gate on this audit → exit 1.
- Root cause: no new deps added; the advisory DB grew since June. No Dependabot/scheduled audit caught it (n1).
- Reachability: LOW. Server is stdio-only (`src/index.ts:20,78`); HTTP/SSE/OAuth transport code (hono/express/proxy-addr/qs/body-parser/fast-uri/ip-address/cross-spawn) is never executed — 9/10 are dead paths. Only `zod` is live, fed by the trusted local MCP client. The `chat` server uses `node:http`, not hono.
- Fix: `npm audit fix` / bump `@modelcontextprotocol/sdk` to `^1.32.3` (verified available; resolves the 9 transitive). `zod` high needs breaking major `4.x` **or** a time-boxed documented waiver with the low-reachability rationale. Add Dependabot + scheduled `npm audit` in CI.
- Verify: `npm audit --omit=dev` exits 0; `npm test`; `npm run build`.

### MAJOR

**M1 — Local copilot shipped & reachable but documented as absent + near-zero coverage.** *(maintainability, runtime-release, test-coverage, usability)*
- Evidence: `src/index.ts:41-51` dynamically imports `./cli/chat.js` for `chat`/`ask`; `src/cli/entrypoint.ts:55,58` route them and advertise them in `--help`; `tsup` (single entry, `splitting:false`) bundles them into `dist/index.js` (175 KB), which `files:["dist"]` ships. Contradicts `PROGRESS.md:29`. Coverage: `llm/server.ts` 1.4%, `llm/agent.ts` 4.6%, `cli/chat.ts` 12.4%, `llm/client.ts` 26.9%.
- Risk: an untested, undocumented HTTP-server feature (with its own loopback/tier/SSE security surface) ships in the public bin; release state is misrepresented.
- Fix (architect decision): **(a) keep-and-ship** — document the `chat`/`ask` bin surface, add tests (F2), update PROGRESS; **or (b) isolate** — remove `chat`/`ask` from entrypoint/index and exclude `src/llm`+`chat.ts` from the build.
- Verify: `node dist/index.js chat --help`; whichever path chosen, PROGRESS + docs match reality.

**M2 — `complexity:py` broken; Python lint/complexity unenforced in CI.** *(command, maintainability, usability)*
- Evidence: `package.json:65` `ruff check --select C901 … live/AbletonMind` → `sh: ruff: command not found` (repo convention is `uvx ruff`, see `lint:py:75`). `ci.yml` runs neither `lint:py` nor `complexity:py`.
- Fix: prefix with `uvx` (mirror `lint:py`); add `lint:py` + `complexity:py` to CI. Verify: `npm run complexity:py` exits 0.

**M3 — `verified: true` for unverifiable ops contradicts tool descriptions.** *(report-1 open; usability, test-coverage, maintainability)*
- Evidence: `src/feedback/verify.ts:81` `UNVERIFIABLE = {ok:true, diff:null}`; `src/tools/transport.ts:57-60,101-106` set `verified: UNVERIFIABLE.ok` (=true) while descriptions at `:48,:94` tell the LLM the result is "marked unverified". Machine field and prose disagree.
- Fix: model unverifiable explicitly (`verified:false` or a `"unverifiable"` status). Add a test pinning it (F11). → ts-server-engineer.

**M4 — Automation payload validation still permissive; `curve_type` ignored.** *(security, test-coverage)*
- Evidence: `bridge.py:273` default `json.loads` accepts `NaN`/`Infinity` (repro confirmed); `arrangement.py:68 add_automation_point` forwards `float(time)`/`float(value)` to `envelope.insert_step` with no finite/range check (`device.py:416-424` WAS hardened; this path was not). `arrangement.py:28` returns `curve_type` in the result but `insert_step` never applies it (verified-overstatement smell).
- Fix: `parse_constant` guard in bridge + `math.isfinite`/range checks in the handler; either apply or stop echoing `curve_type`. Negative tests. → python-bridge-engineer + test-coverage.

**M5 — `push.py` (161 LOC) and `session_phase5.py` (157 LOC) have zero tests.** *(test-coverage; push = report-1 open)*
- Fix: `test_handlers_push.py` (FakeControlSurface capturing `_send_midi`: pad/color OUT_OF_RANGE, mode, sysex, no-Push branches); `test_handlers_session_phase5.py` (seeded fake song: snapshot/_diff_dicts/INVALID_PARAMS/NOT_IMPLEMENTED). Verify: `python3 -m unittest … -v`.

**M6 — Installer broken on Windows (claimed supported).** *(usability)*
- Evidence: `scripts/install-remote-script.mjs:25` `new URL(import.meta.url).pathname` (yields `/C:/…`; needs `fileURLToPath`); `:92` shells `cp -R` (absent on win32). Mac-first → bounded impact.
- Fix: `fileURLToPath` + `fs.cpSync`. → distribution-docs / ts-server.

**M7 — CI actions tag-pinned, not SHA-pinned, in privileged `release.yml`.** *(security)*
- Evidence: `checkout@v6`, `setup-node@v6`, `codecov@v5`, `docker/*` by tag; only `setup-python` is SHA-pinned.
- Fix: SHA-pin all actions in the publish workflow. → distribution-docs.

**M8 — Dockerfile not lockfile-strict; runs as root.** *(security, runtime-release; report-1 MINOR escalated)*
- Evidence: `npm install --no-audit` in both builder (`:20`) and runtime (`:40`); runtime stage has no `package-lock.json`; no non-root user; base image tag-pinned not digest-pinned.
- Fix: `npm ci` / `npm ci --omit=dev`, add non-root user, digest-pin base. Verify: `docker build -t ableton-mind:audit .`.

### MINOR

- **m1 — Source maps shipped** (`dist/*.map` in pack; report-1 open). Strip for publish or document. *(runtime-release)*
- **m2 — Recipe loader silently drops invalid JSON** (`recipes/index.ts:103-106`); test floor `>=5` though 14 recipes/7 categories exist → add enumerate+count+negative test. *(test-coverage, maintainability)*
- **m3 — Device loader no parity test** (`knowledge/index.ts:220`); floor `>=28` though 55 files → assert file-set===KNOWN_DEVICES and count===55. *(test-coverage)*
- **m4 — `performHandshake` untested offline** (`handshake.ts:52-78`, 23.5%): valid/invalid/protocol-mismatch branches only run under skipped wire-smoke. *(test-coverage)*
- **m5 — `doctor.ts` check fns + `main()` exit aggregation 0%** (`:33-269`); only helpers (doctor-core 79%) tested → spawn-based or export-for-test. *(test-coverage)*
- **m6 — Stale docs/versions:** `docs/architecture.md:48` `0.0.21`; `docs/pt/architecture.md:71,73` + `docs/pt/smoke-test.md:63` `0.0.1`; `live/AbletonMind/README.md` still "Phase 0"; `docs/tools/index.md:3` claims every tool is idempotent/transactional/reversible (read-only/async don't qualify). *(usability)*
- **m7 — Installer UX:** errors "already exists, use --force" even when the symlink already points at SRC; `--check` prints target but never compares to SRC. *(usability)*
- **m8 — 2 fixable skipped tests:** `live-client.test.ts:121` (only coverage of remote-error→JsonRpcRemoteError, `jsonrpc.ts:134`; fix mock onLine race/wall-clock) and `test_cycle7_phase4.py:265` (FakeClip `__class__` is NoneType; move to module scope). wire-smoke + py37-compat skips are intentional. *(test-coverage)*
- **m9 — Bridge `_call_queue` no `maxsize`/max-client cap** (loopback-only, frame cap enforced). *(security)*
- **m10 — `execSync("cp -R")`** → `fs.cpSync` (`install-remote-script.mjs:92`). *(security; same line as M6)*
- **m11 — `uvx ruff` unpinned** (`package.json:75-76`) → pin a ruff version. *(security)*
- **m12 — LLM `parameters` JSON-Schema hand-duplicated from Zod** (`llm/tools.ts:88-160`), no parity test → drift (carries the `bounce` mismatch). *(maintainability)*
- **m13 — 38 duplicated `LIVE_NOT_RUNNING` guards** across 10 Python handlers; add `require_song()` in `_base.py`. Plus duplicated `{ok,verified,diff}` Zod boilerplate (~15 copies) → add `mutationOutput()`/`diffSchema` in `verify.ts`. *(maintainability)*
- **m14 — `render_preview` exposes `mode:"bounce"`** (`preview.ts`, `llm/tools.ts:159`) but Python raises INVALID_PARAMS (`session_phase5.py:146-149`) → narrow the enum or implement. *(maintainability, test-coverage)*
- **m15 — Packaging scripts (build-dxt/copy-assets/sync-manifest-version) structural-only tests** → temp-dir smoke. *(test-coverage)*

### NICE

- **n1 — No Dependabot/scheduled audit** (root cause of the B1 surprise). *(security)*
- **n2 — Tool naming outliers** `play`/`stop`/`set_tempo` (no `transport_` prefix); naming overlap `src/tools/{prompts,resources}.ts` vs `src/{prompts,resources}/`. *(maintainability, usability)*
- **n3 — Onboarding:** no CONTRIBUTING; Control-Surface-reload-after-edit only in distribution.md not troubleshooting.md; README uses `npm install` vs canonical `npm ci`; `doctor --help` runs the diagnostic instead of printing help; skipped doctor checks render as green ✓. *(usability)*
- **n4 — `_base.py:26-33 register()`** has an identical if/else branch (collapse). *(maintainability)*

## Blocked checks (not run; exact prerequisites)

- `npm publish --provenance`, git tag/push, GitHub Release, MCP Registry submit, Smithery/Glama publish, ghcr/Docker push — require explicit user confirmation.
- Docker image not rebuilt this pass — run `docker build -t ableton-mind:audit .` to confirm M8.
- Real Ableton Live mutation smoke — requires a running, reloaded Control Surface and user confirmation.
- Push 2/3 hardware smoke (TD-030) — blocked by physical hardware.

## Recommended fix order

1. **B1** — bump SDK to `^1.32.3`, decide zod (major vs waiver), add Dependabot + CI audit. Unblocks release.
2. **M1** — architect decides ship-vs-isolate for the local copilot; align PROGRESS/docs/tests either way.
3. **M2** — fix `complexity:py` (`uvx`) and add Python lint/complexity to CI.
4. **M4** — harden automation validation (NaN/Infinity/finite/range) + resolve `curve_type`.
5. **M3** — model unverifiable ops honestly + pin with a test.
6. **M5** — add push.py / session_phase5.py tests (+ F3 handshake, m2/m3 loaders).
7. **M6/M7/M8** — installer Windows fix, SHA-pin release actions, Dockerfile `npm ci` + non-root.
8. MINOR cleanup wave (m1, m6 docs, m12–m14 dedup, skipped tests) + NICE.
