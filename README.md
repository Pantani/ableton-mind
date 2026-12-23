# ableton-mind

[![ableton-mind MCP server](https://glama.ai/mcp/servers/Pantani/ableton-mind/badges/score.svg)](https://glama.ai/mcp/servers/Pantani/ableton-mind)
[![codecov](https://codecov.io/gh/Pantani/ableton-mind/branch/main/graph/badge.svg)](https://codecov.io/gh/Pantani/ableton-mind)

Definitive MCP (Model Context Protocol) server for **Ableton Live**. Gives LLMs (Claude, Cursor, etc.) typed tools over the **Live Object Model**, with an embedded native device knowledge base, music recipes and generators, an integrated verify loop, and reactive listeners. Full LOM coverage is the goal, not the current state: see the [roadmap](docs/roadmap.md).

> Status: **alpha, API unstable. Don't use in production yet.**
>
> - **Current version:** `v0.1.2`, with 49 tools. It adds bridge authentication, permissions, conflict detection, generators, clip notation, offline `.als`/`.adv` inspection and audio analysis.
> - **Upgrading from `0.1.1`?** The two versions cannot connect to each other. Update the server **and** the Remote Script, then restart Live. See [Upgrading](docs/guide/installation.md#upgrading).
> - **Tested on real hardware:** core transport, session and track flows passed against Ableton Live 12.4.1 on macOS in June 2026. Features new in `0.1.2` have automated tests but no recorded run against real Live yet.

📚 **Full documentation:** [pantani.github.io/ableton-mind/](https://pantani.github.io/ableton-mind/)

## Architecture (3 layers)

```
Claude/Cursor ──MCP/stdio──▶ ableton-mind (TS, Node 20+) ──TCP NDJSON JSON-RPC──▶ Remote Script (Python, inside Live)
```

- **`src/`** — TypeScript MCP server. Tools, resources, prompts, TCP client, recipe runner, knowledge loader.
- **`live/AbletonMind/`** — Python Remote Script. TCP server on port `9876`, dispatches JSON-RPC to LiveAPI.
- **`recipes/`**, **`src/knowledge/`** — embedded JSON (drum kits, basslines, racks, device schemas).

Full spec in [`PLAN.md`](PLAN.md). Frozen contracts in [`_workspace/contracts/`](_workspace/contracts/).

## What works today

"Planned" items are tracked in the [roadmap](docs/roadmap.md); a comparison with other Ableton MCP servers is in [`PLAN.md §14`](PLAN.md).

| Area | Today | Planned |
|---|---|---|
| MCP surface | 49 tools, 5 prompts, 3 resources | ~60–80 consolidated tools |
| LOM coverage | Partial: transport, tracks, clips, scenes, devices, browser | Full LOM: racks, audio clips, routing, arrangement editing |
| Knowledge base | 55 device schemas, scales | Packs, grooves, chords |
| Recipes and generators | 14 recipes, 4 generators, 7 note transforms | 30 recipes, more generators |
| Verify loop | Read-back on writes, `session_snapshot` / `session_diff` | Audio verdict |
| Listeners | 7 Live events as MCP notifications | Beat, meters, parameters |
| Safety | Authenticated bridge, permissions, read-only mode, audit log | Wider conflict detection |
| Audio | LUFS, peaks and spectrogram of existing `.wav` files | Rendering from Live |
| Offline files | `.als` / `.adv` summary | Diff, lint, MIDI extraction |
| Push | Pad, button and mode LEDs (not yet tested on hardware) | Encoders, Move |

ableton-mind collects no telemetry.

## Requirements

- Node 20+
- Ableton Live 12 (priority; Live 11 supported)
- macOS (primary). Windows is supported by the installer but has no recorded Live smoke test

## Setup (source install)

```bash
npm install
npm run typecheck
npm run lint
npm run test
npm run build
```

## Install Remote Script (Python bridge)

Dev mode (symlink):
```bash
node scripts/install-remote-script.mjs           # creates symlink
node scripts/install-remote-script.mjs --check   # status only
node scripts/install-remote-script.mjs --copy    # full copy (CI / snapshot)
```

Manual:
- **macOS:** copy `live/AbletonMind/` to `~/Music/Ableton/User Library/Remote Scripts/AbletonMind/`
- **Windows:** copy to `~/Documents/Ableton/User Library/Remote Scripts/AbletonMind/`

Then **Live → Preferences → Link/Tempo/MIDI → Control Surface → AbletonMind**.

Smoke test: [`docs/smoke-test.md`](docs/smoke-test.md).

## Run the MCP server

```bash
npm run build
node dist/index.js
```

Env vars:

| Var | Default | |
|---|---|---|
| `ABLETON_MIND_HOST` | `127.0.0.1` | Python bridge host |
| `ABLETON_MIND_PORT` | `9876` | Bridge TCP port |
| `ABLETON_MIND_TIMEOUT_MS` | `5000` | Per-request timeout |
| `ABLETON_MIND_MAX_FRAME_BYTES` | `1048576` | Max incoming JSON-RPC frame |
| `ABLETON_MIND_MAX_PENDING_REQUESTS` | `128` | Max in-flight JSON-RPC calls |
| `ABLETON_MIND_LOG_LEVEL` | `info` | `debug` \| `info` \| `warn` \| `error` |
| `ABLETON_MIND_TOOLSETS` | all | Comma-separated [toolsets](docs/tools/index.md#toolsets) to load |
| `ABLETON_MIND_BRIDGE_CONFIG` | `~/.ableton-mind/bridge.json` | Bridge secret and permissions file |
| `ABLETON_MIND_NO_AUTH` | unset | `1` disables bridge auth. Must be set for both Live and the server |

## Safety

On first start inside Live, the bridge creates `~/.ableton-mind/bridge.json` with a random secret that the server must present. The same file controls what the assistant may do:

```json
{ "read_only": false, "permissions": ["transport", "edit", "files", "delete"], "audit": false }
```

Writes are **on** by default. Set `read_only` to `true` to allow inspection only, then restart Live. Details in [Architecture](docs/architecture.md#5-safety).

## Local copilot

Run a local LLM against a curated subset of the same Ableton tools:

```bash
ollama pull qwen2.5:3b      # optional; the UI can pull too
node dist/index.js chat     # opens http://127.0.0.1:4142
node dist/index.js ask "What is in this set?"
```

The default tier is read-only (`safe`). Use `--write` for simple changes or `--creative` for recipes/browser load.

| Var | Default | |
|---|---|---|
| `ABLETON_MIND_LLM_BASE_URL` | `http://127.0.0.1:11434/v1` | OpenAI-compatible endpoint |
| `ABLETON_MIND_LLM_MODEL` | `qwen2.5:3b` | Local model id |
| `ABLETON_MIND_LLM_TIER` | `safe` | `safe` \| `standard` \| `creative` |
| `ABLETON_MIND_CHAT_PORT` | `4142` | Browser UI port |

See [Local copilot](docs/guide/local-copilot.md).

## Doctor CLI

```bash
npx ableton-mind-doctor
```

Checks Node version, Remote Script install, bridge port, knowledge base integrity, recipes.

## Distribution

- **npm:** `npm install -g ableton-mind`.
- **Claude Code plugin marketplace:** `claude plugin marketplace add Pantani/ableton-mind`, then `claude plugin install ableton-mind@ableton-mind`.
- **Claude Desktop one-click:** download `ableton-mind-0.1.2.mcpb` from the [v0.1.2 GitHub Release](https://github.com/Pantani/ableton-mind/releases/tag/v0.1.2).
- **MCP Registry:** `io.github.Pantani/ableton-mind` is active in the official registry.
- **Glama:** Glama has a listing at [glama.ai/mcp/servers/Pantani/ableton-mind](https://glama.ai/mcp/servers/Pantani/ableton-mind); the hosted release is separate from the GitHub Release and still requires the Glama admin deploy + Make Release flow.
- **Source:** `npm ci && npm run build && npm run install:remote-script`.
- **Docker:** `docker build -t ableton-mind .`, then mount the bridge config as shown in [Distribution](docs/distribution.md#docker-and-ghcrio).
- **Smithery:** [`smithery.yaml`](smithery.yaml) is ready for listing/indexing.

## Roadmap

1. **Validate `0.1.2` on real Live** with the [smoke test](docs/smoke-test.md).
2. **Close everyday gaps:** delete and duplicate, note editing, mute/solo/arm/pan/sends, scene editing.
3. **Render audio from Live** so the assistant can check its own result.
4. **Go deep:** racks, arrangement editing, audio clips and warping.
5. **Go where others don't:** Live 12 modulation, per-note MPE, Push and Move.

Phase-by-phase status is in the [roadmap](docs/roadmap.md); the full spec is [`PLAN.md`](PLAN.md).

## License

[MIT](LICENSE).
