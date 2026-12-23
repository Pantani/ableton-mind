# PROGRESS — ableton-mind

**Status:** The four competitor-analysis cycles (A safety · B concurrency · C creative · D offline+preview) are merged and **prepared for release as `0.1.2`** (not tagged or published as of this update). The tree has **49 MCP tools / 37 public bridge methods**. No run of cycles A–D against real Live is recorded. TD-030 (Push hardware) is still open.
**Last update:** 2026-12-23

## Competitor-analysis implementation cycles (Dec 2026)

Driven by [competitive-analysis-2026-12.md](competitive-analysis-2026-12.md) and the revised [PLAN.md](../PLAN.md). One PR per theme; contracts in [contracts/](contracts/).

| Cycle | Theme | PR | State |
|---|---|---|---|
| **A — Safety** | bridge auth gate, permission classes (read/transport/edit/files/delete), delete `_confirm_token`, audit log, `hello` capabilities + `read_only` | #19 | ✅ merged to `main` |
| **B — Concurrency & integrity** | optimistic `expected_rev` (`STATE_CONFLICT`), idempotency keys w/ replay (`OPERATION_ID_REUSED`), `undo_excluded`, cooperative `jobs` (`job.status`/`job.cancel`) | #20 | ✅ merged to `main` |
| **C — Creative** | generators (euclid, progression, voice-led melody, walking bass, transforms), compact `bar\|beat` clip notation, opt-in toolsets (`ABLETON_MIND_TOOLSETS`), `clip.get_notes` | #21 | ✅ merged to `main` |
| **D — Offline + preview** | offline `.als`/`.adv` inspection (no running Live), WAV LUFS (ITU-R BS.1770-4) + hand-rolled spectrogram PNG as MCP ImageContent | #22 → merged into #21 | ✅ merged to `main` |

**Built but not yet used:** no handler declares the `delete` or `files` permission class, so delete confirmation has no caller; no shipped operation runs as a job; `expected_rev` / `operation_id` cover 7 methods (`GUARDED_METHODS` in `bridge.py`).

**Compatibility:** bridge auth means a `0.1.1` server and a `0.1.2` Remote Script (or the reverse) cannot connect. Release both together.

Design invariants preserved: guards are **optional per call, enforced fail-closed when supplied**, so existing behavior is unchanged; `clip.get_notes` uses a strict extractor kept separate from the `clip_rev` fingerprint so Cycle B revision values stay stable. Note-write tools verify by before/after read-back (`{ ok, verified, diff }`). One runtime dep added: `fast-xml-parser` (offline parsing only).

CodeRabbit on #21 ran through round 6. Round 1 (11 findings — music-theory correctness, fractional spans, notation precision, annotations, generation caps, source≠target, read-back verify, prompt/toolset gating), round 2 (notation exponential/`1/3` round-trip, delta-based read-back), rounds 3–5 (resource bounds, decode fidelity, prompt import cycle) and round 6 (non-blocking open for FIFO paths).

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
- ℹ️ Correction (2026-12-23): the local copilot (`chat`/`ask`) and Phase 8 slice 1 **are** in the published `0.1.1` source; an earlier version of this line said otherwise.
- ⚠️ **TD-030 still open:** Push 2/3 hardware smoke remains hardware-blocked.
- ✅ `v0.1.1` was published on 2026-06-11: GitHub Release, npm and MCP Registry. Glama and Smithery hosted releases are separate manual flows.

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
| JSON-RPC methods in bridge | **37** public + 1 test-only (`system._demo_job`) + 7 listener events |
| Toolsets | **opt-in** via `ABLETON_MIND_TOOLSETS` (unset ⇒ all) |
| Verify loop | mutation/preview tools + generators/notation **verify by before/after read-back** |
| Consolidated ADRs | **12** + 3 cycle contracts (`contracts/cycle-{a,b,c}-*.md`; Cycle D has none) |
| Cycles | **24** + 4 competitor-analysis cycles (A–D) |
| TS + Python tests | **607 cases**: 396 TS (4 skipped) + 211 bridge (2 skipped), run 2026-12-23. Real-Live smoke: Cycle 21 only (June 2026) |
| Runtime deps | `@modelcontextprotocol/sdk`, `zod`, `fast-xml-parser` (offline parsing) |
| TDs open | **1** (TD-030 Push hardware) + minor items in [quality-audit/backlog-2.md](quality-audit/backlog-2.md) |

## Phases

Status per phase, measured against the scope in PLAN.md, is in [PLAN.md §12](../PLAN.md#12-phased-roadmap). Earlier versions of this file marked phases 1–7 complete against a narrower scope.

## Next step

`0.1.2` is versioned and its changelog is closed. The number was the owner's choice; ADR-0009 would call for `0.2.0` because bridge auth is breaking, so the changelog flags it.

1. Run [docs/smoke-test.md](../docs/smoke-test.md) on real Live and record the result here.
2. After explicit confirmation: merge, create the `v0.1.2` GitHub Release (its tag triggers `release.yml`: `.mcpb` + ghcr.io), then `npm publish`, then `mcp-publisher publish`.

TD-030 stays hardware-blocked and does not gate the release unless release policy changes.
