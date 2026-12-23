# PROGRESS — ableton-mind

**Status:** Four competitor-analysis implementation cycles (A safety · B concurrency · C creative · D offline+preview) are built. Cycles A and B are merged to `main`; C and D are consolidated in PR #21 (base `main`), green, with two rounds of CodeRabbit review addressed. Surface grew to **49 MCP tools / 39 bridge methods / 574 tests**. The earlier `v0.1.1` release prep and Phase 8 state below remain as historical context; TD-030 (Push hardware) is still open.
**Last update:** 2026-12-23

## Competitor-analysis implementation cycles (Dec 2026)

Driven by [competitive-analysis-2026-12.md](competitive-analysis-2026-12.md) and the revised [PLAN.md](../PLAN.md). One PR per theme; contracts in [contracts/](contracts/).

| Cycle | Theme | PR | State |
|---|---|---|---|
| **A — Safety** | bridge auth gate, permission classes (read/transport/edit/files/delete), delete `_confirm_token`, audit log, `hello` capabilities + `read_only` | #19 | ✅ merged to `main` |
| **B — Concurrency & integrity** | optimistic `expected_rev` (`STATE_CONFLICT`), idempotency keys w/ replay (`OPERATION_ID_REUSED`), `undo_excluded`, cooperative `jobs` (`job.status`/`job.cancel`) | #20 | ✅ merged to `main` |
| **C — Creative** | generators (euclid, progression, voice-led melody, walking bass, transforms), compact `bar\|beat` clip notation, opt-in toolsets (`ABLETON_MIND_TOOLSETS`), `clip.get_notes` | #21 | 🔵 open (base `main`), green |
| **D — Offline + preview** | offline `.als`/`.adv` inspection (no running Live), WAV LUFS (ITU-R BS.1770-4) + hand-rolled spectrogram PNG as MCP ImageContent | #22 → merged into #21 | 🔵 in #21 |

Design invariants preserved: guards are **optional per call, enforced fail-closed when supplied**, so existing behavior is unchanged; `clip.get_notes` uses a strict extractor kept separate from the `clip_rev` fingerprint so Cycle B revision values stay stable. Note-write tools verify by before/after read-back (`{ ok, verified, diff }`). One runtime dep added: `fast-xml-parser` (offline parsing only).

CodeRabbit on #21: round 1 (11 findings — music-theory correctness, fractional spans, notation precision, annotations, generation caps, source≠target, read-back verify, prompt/toolset gating) and round 2 (notation exponential/`1/3` round-trip, delta-based read-back) — all addressed, every thread resolved.

## Cycle 24 - Phase 8 long tail slice 1

- ✅ **M4L patcher discovery:** `device.inspect_patcher` bridge method + `device_inspect_patcher` MCP tool.
- ✅ **Plug-in discovery:** `device.inspect_plugin` bridge method + `device_inspect_plugin` MCP tool for VST/AU-like metadata and exposed parameters.
- ✅ **Link/remote status discovery:** `session.link_status` bridge method + `session_link_status` MCP tool.
- ✅ **Discovery metadata:** compact static vocabulary in `src/knowledge/discovery.json`, copied to `dist/discovery.json`.
- ✅ Focused TS/Python/knowledge coverage landed.
- ⚠️ Real Ableton Live smoke against an actual Max for Live device, third-party plug-in, or active Link session was not run in this pass.
- ⚠️ No Phase 8 recipe was added because this slice is read-only discovery, not musical mutation.

Details:
- [qa/cycle-24-report.md](qa/cycle-24-report.md)
- [cycle-briefing-24.md](cycle-briefing-24.md)
- [24_knowledge_summary.md](24_knowledge_summary.md)
- [24_recipes_summary.md](24_recipes_summary.md)

## Release prep - v0.1.1

- ✅ **TD-048 closed:** package validation is green on the final tree.
- ✅ Version sync is `0.1.1` across `package.json`, `package-lock.json`, `dxt/manifest.json`, `server.json`, `server.json::packages[0].version`, and `safeskill.manifest.json`.
- ✅ npm package includes the compiled server, runtime knowledge/recipes, `live/AbletonMind/` Remote Script runtime, metadata manifests, and `ableton-mind-install-remote-script`.
- ✅ `.mcpb` build includes the server, runtime assets, Remote Script files, installer script, and release metadata. The manifest validates with `@anthropic-ai/mcpb`.
- ✅ Python bridge gate is normalized to `python3 -m unittest discover -s live/AbletonMind/tests -t live -v`.
- ✅ Local LLM/copilot/chat is not present in this checkout and is not exposed as a stable `0.1.1` bin/export.
- ⚠️ **TD-030 still open:** Push 2/3 hardware smoke remains hardware-blocked.
- ⛔ No tag, push, npm publish, GitHub Release, MCP Registry submission, Smithery/Glama publish, or Docker/ghcr push has been performed.

Historical `v0.1.0` release-closure evidence:
- [qa/release-0.1.0-report.md](qa/release-0.1.0-report.md)
- [cycle-briefing-release-0.1.0.md](cycle-briefing-release-0.1.0.md)
- [release-0.1.0-ts-summary.md](release-0.1.0-ts-summary.md)
- [release-0.1.0-python-summary.md](release-0.1.0-python-summary.md)
- [release-0.1.0-distribution-summary.md](release-0.1.0-distribution-summary.md)
- [release-0.1.0-knowledge-recipes-summary.md](release-0.1.0-knowledge-recipes-summary.md)
- [release-0.1.0-architect-summary.md](release-0.1.0-architect-summary.md)

## Cycle 23 - environment debts

- ✅ **TD-005 closed:** npm install environment verified on the real machine (`npm ci --dry-run` PASS; `npm ci` PASS in a temporary clean copy).
- ⚠️ **TD-030 still open:** no Push 2/3 visible over USB/CoreMIDI, so no real Push Sysex hardware smoke ran.
- ✅ **TD-048 superseded by release closure:** package validation is now green for the prepared release surface.

Details:
- [qa/cycle-23-report.md](qa/cycle-23-report.md)
- [23_td005_summary.md](23_td005_summary.md)
- [23_td030_summary.md](23_td030_summary.md)

## 🎉 Real smoke PASS — Cycle 21

8 RPC calls + 6 notifications executed against Ableton Live 12.4.1 macOS running:
- ✅ `system.hello` handshake (protocol_version 0.1, python 3.11.6)
- ✅ `system.ping` round-trip
- ✅ `session.get_info` (4 tracks, 2 returns, master, 120 BPM, C Major scale)
- ✅ `transport.play` + listener notification
- ✅ `transport.stop` + listener notification
- ✅ `transport.set_tempo` (120→126→120) verify + 2 notifications
- ✅ `track.list` exact ADR-0002 shape (4 + 2 + master = 7 total)
- ✅ `track.set_name` rename roundtrip + verify diff + 2 notifications

Details in [qa/cycle-21-smoke-pass.md](qa/cycle-21-smoke-pass.md).

## MCP primitives — 3/3 ✅

- **Tools**: 49 (36 baseline + 2 jobs [B] + 7 generators/notation [C] + 4 offline/audio [D])
- **Prompts**: 5 (genre, mix, arrangement, sound design, vocal) — now gated by the active toolset
- **Resources**: 3 (session/state, knowledge/devices, recipes/index)

## Final metrics

| Category | Value |
|---|---|
| MCP tools | **49** (36 baseline + cycles A–D) |
| MCP prompts | **5** (toolset-gated) |
| MCP resources | **3** |
| Devices in knowledge | **55** (110% PLAN §5) |
| Embedded recipes | **14** (7/7 categories) |
| JSON-RPC methods in bridge | **39** + 7 listener events |
| Toolsets | **opt-in** via `ABLETON_MIND_TOOLSETS` (unset ⇒ all) |
| Verify loop | mutation/preview tools + generators/notation **verify by before/after read-back** |
| Consolidated ADRs | **11** + 4 cycle contracts (`contracts/cycle-{a,b,c,d}-*.md`) |
| Cycles | **24** + 4 competitor-analysis cycles (A–D) |
| TS + Python tests | **574 cases** (363 TS + 211 bridge) + wire smoke + **real smoke PASS** |
| Runtime deps | `@modelcontextprotocol/sdk`, `zod`, `fast-xml-parser` (offline parsing) |
| TDs open | **1** (TD-030 Push hardware) |

## Phases — final

| Phase | Status |
|---|---|
| 0 — Spike | ✅ **SMOKE PASS** (Cycle 21) |
| 1 — ahujasid parity | ✅ 22/22 |
| 2 — Listeners → MCP notifications | ✅ **confirmed live in Cycle 21** |
| 3 — Knowledge base | ✅ 55 devices |
| 4 — Automation envelopes | ✅ linear / hold |
| 5 — Preview / verify | ✅ snapshot+diff |
| 6 — Push | ✅ pad/button/mode LEDs (hardware test pending TD-030) |
| 7 — Distribution | ✅ DXT/Docker/Smithery/CI/release ready |
| 8 — Long tail | 🔵 Slice 1 delivered: read-only M4L/plug-in introspection + Link status; deeper M4L/VST3/remote DAW/mobile pending |

## Next step

```bash
# Final manual publish gate only after explicit confirmation:
npm publish --access public --provenance
```

TD-030 can remain documented as hardware-blocked unless the release policy requires Push validation before publishing.
