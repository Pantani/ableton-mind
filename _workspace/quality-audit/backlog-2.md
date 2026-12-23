# Quality Audit Backlog 2

**Date:** 2026-12-22 · Source: report-2.md.

**Fix Wave 1 applied (see fix-wave-audit2-1.md):** B1, M2, M3, M4, M5, M6, M7, M8 → ✅ FIXED and verified (full matrix green; runtime audit 0 vulns). **M1 (local copilot ship-vs-isolate) → ⏸ DEFERRED — owner decision.** All MINOR/NICE items below remain `open`.

## Immediate (BLOCKER / release-gating)

1. **B1 — Runtime dependency vulnerabilities (10)** · owner: security + distribution-docs
   - Bump `@modelcontextprotocol/sdk` → `^1.32.3` (`npm audit fix` resolves 9 transitive). Decide `zod`: breaking major `4.x` or time-boxed documented waiver (low reachability: stdio-only, HTTP transport dead). Add Dependabot + scheduled `npm audit` in CI.
   - Verify: `npm audit --omit=dev` (exit 0) · `npm test` · `npm run build` · `npm run docs:build`.

## Next wave (MAJOR)

2. **M1 — Local copilot ship-vs-isolate decision** · owner: architect (+ local-copilot, ts-server)
   - Decide and align: (a) document `chat`/`ask` bin, add tests (item 7), update PROGRESS.md:29; or (b) drop from entrypoint/index + exclude `src/llm`+`chat.ts` from build.
   - Verify: `node dist/index.js chat --help`; PROGRESS/docs match the shipped surface.
3. **M2 — Fix `complexity:py` + enforce Python gates in CI** · owner: distribution-docs
   - `package.json:65` → `uvx ruff check --select C901 --statistics live/AbletonMind`; add `lint:py` + `complexity:py` to `ci.yml`. Verify: `npm run complexity:py` (exit 0); CI run.
4. **M4 — Harden automation validation** · owner: python-bridge (+ test-coverage)
   - `parse_constant` guard in `bridge.py` (reject NaN/Infinity); `math.isfinite`/range/count checks in `arrangement.py add_automation_point`; apply `curve_type` or stop echoing it. Verify: new negative `test_handlers_arrangement` + `test:bridge`.
5. **M3 — Model unverifiable ops honestly** · owner: ts-server
   - Stop mapping `UNVERIFIABLE.ok`→`verified:true` (`verify.ts:81`, `transport.ts:57-60,101-106`); align with descriptions. Verify: test asserts `play`/`stop` not `verified:true` (F11).
6. **M6/M7/M8 — Packaging/CI/Docker hardening** · owner: distribution-docs
   - Installer: `fileURLToPath` + `fs.cpSync` (win32). SHA-pin all `release.yml` actions. Dockerfile → `npm ci`/`npm ci --omit=dev`, non-root user, digest-pin base. Verify: installer on win path; `docker build -t ableton-mind:audit .`.

## Test wave (MAJOR→MEDIUM coverage)

7. **Zero/low-coverage surfaces** · owner: test-coverage + python-bridge
   - `test_handlers_push.py` (M5) · `test_handlers_session_phase5.py` (M5) · `tests/handshake.test.ts` (m4) · `tests/llm-{server,agent}.test.ts` + `tests/cli-chat.test.ts` (F2, only if M1=keep) · recipe enumerate+negative (m2) · device-schema parity (m3) · doctor-cli (m5) · installer behavioral (M6) · packaging-script smoke (m15).
   - Re-enable 2 fixable skips (m8): `live-client.test.ts:121`, `test_cycle7_phase4.py:265`.
   - Verify: `npm test`, `npm run test:coverage` (raise overall line > 61%), `python3 -m unittest discover -s live/AbletonMind/tests -t live -v`.

## Later (MINOR / cleanup)

- m1 strip/document source maps · m6 docs version/Phase-0/invariant fixes · m7 installer symlink-correct UX · m9 `_call_queue` maxsize + max-client · m11 pin ruff · m12 derive LLM `parameters` from Zod or parity test · m13 `require_song()` + `mutationOutput()`/`diffSchema` dedup · m14 narrow/implement `bounce` · n4 collapse `register()` branch.

## NICE

- n1 Dependabot (folded into B1) · n2 tool naming/overlap · n3 CONTRIBUTING + troubleshooting reload note + `doctor --help` + README `npm ci`.

## Blocked / requires confirmation

- Publish/write gates (npm publish, tag/push, GH Release, registry, ghcr/Docker push): explicit user confirmation.
- `docker build` not run this pass; real Live mutation smoke (reloaded Control Surface + confirmation); Push 2/3 hardware smoke (TD-030, hardware).
