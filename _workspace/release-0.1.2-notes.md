> **Breaking despite the patch number: upgrade both halves together.** The bridge now requires an auth token that `0.1.1` does not know about. A `0.1.1` server cannot talk to this Remote Script, and this server cannot talk to a `0.1.1` Remote Script. If you run an unpinned `npx ableton-mind` or a `^0.1.1` range, the server updates on its own: reinstall the Remote Script and restart Live. See [Upgrading](https://pantani.github.io/ableton-mind/guide/installation#upgrading).
>
> The features below have automated tests, but no recorded run against real Ableton Live yet.

### Added

- **Bridge authentication:** the bridge creates `~/.ableton-mind/bridge.json` (mode `0600`) with a random secret, and each connection must present it in `system.hello`. `ABLETON_MIND_NO_AUTH=1` and `ABLETON_MIND_BRIDGE_CONFIG` override the behavior. (#19)
- **Permission classes** (`read`, `transport`, `edit`, `files`, `delete`), an opt-in `read_only` mode and an opt-in audit log, enforced by the bridge. Mutation stays on by default. (#19)
- **Delete confirmation** through MCP elicitation or `confirm: true`. This is groundwork: no shipped tool deletes anything yet. (#19)
- MCP annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`) on every tool. (#19)
- **Optimistic concurrency and idempotency keys:** optional `expectedRev` and `operationId` on seven guarded writes, which also return `rev` and `undo_excluded`. Stale writes fail with `STATE_CONFLICT`. (#20)
- **Job control:** `job_status` and `job_cancel`, backed by a cooperative job registry. Groundwork: no shipped operation runs as a job yet. (#20)
- **Generators:** `gen_euclid`, `gen_progression`, `gen_voiceled_melody`, `gen_walking_bass` and `transform_notes`. (#21)
- **Compact clip notation:** `clip_write_notation` and `clip_read_notation`, plus the `clip.get_notes` bridge method. (#21)
- **Toolsets:** `ABLETON_MIND_TOOLSETS` limits which tools and prompts load. Unset loads everything. (#21)
- **Offline inspection:** `offline_inspect_als` and `offline_inspect_adv` read Ableton files without Live running. (#22)
- **Audio analysis:** `audio_analyze` (LUFS and peaks) and `audio_spectrogram` (PNG returned as MCP image content) for existing `.wav` files. (#22)
- Claude Code plugin marketplace catalog plus an `ableton-mind` plugin wrapper that starts the published npm MCP server through `npx`. (#13)
- Codecov coverage reporting for the TypeScript server and Python bridge; Python lint and complexity gates in CI.
- Public [roadmap page](https://pantani.github.io/ableton-mind/roadmap) in English and Portuguese.

### Changed

- Bridge protocol version is now `0.2`. `system.hello` also returns `capabilities`, `read_only` and `permissions`.
- `play` and `stop` no longer report `verified: true` when the resulting state could not be confirmed. (#18)
- Runtime dependencies: `@modelcontextprotocol/sdk` 1.32, `zod` 4, and the new `fast-xml-parser` (offline file parsing).
- Docker image installs from the lockfile and runs as a non-root user. (#18)
- Extended the version-sync release helper to keep Claude Code marketplace/plugin manifests pinned to the package version.
- Docs and package descriptions no longer describe planned coverage as shipped.

### Fixed

- The server reconnects to Live on demand instead of staying in offline mode after a failed or dropped connection. (#14)
- Automation points reject non-finite and non-numeric values. (#18)
- Runtime dependency vulnerabilities found by the second quality audit. (#18)
- Smoke-test instructions now authenticate; the previous `nc` commands fail against the current bridge.
