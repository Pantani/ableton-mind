# Architecture

This page describes the technical split between the MCP server, the Live Remote Script and the embedded knowledge/recipe layer.

## 1. Three Layers

```
LLM / IDE
  -> MCP stdio (JSON-RPC over stdin/stdout)
ableton-mind server
  -> TCP NDJSON JSON-RPC 2.0 on 127.0.0.1:9876
AbletonMind Remote Script
  -> Live Object Model inside Ableton Live
```

| Layer | Runs where | Language | Main stack |
|---|---|---|---|
| MCP server | Separate process launched by the MCP client | TypeScript | `@modelcontextprotocol/sdk`, `zod`, `tsup`, `vitest`, `biome` |
| Bridge / Remote Script | Inside Live as a Control Surface | Python 3.7/3.11 | stdlib + LiveAPI |
| Knowledge + recipes | Embedded static package data | JSON | Zod-validated loaders |

## 2. Why This Split

1. TypeScript gives the server strong Zod validation and the most mature MCP SDK path.
2. Python is required for the bridge because Remote Scripts and LiveAPI run inside Live.
3. TCP isolates failures: a server bug should not crash Live. JSON-RPC gives structured requests, responses, notifications and errors.

## 3. Bridge Protocol

The base contract is [`jsonrpc.md`](https://github.com/Pantani/ableton-mind/blob/main/_workspace/contracts/jsonrpc.md). Protocol 0.2 adds [safety](https://github.com/Pantani/ableton-mind/blob/main/_workspace/contracts/cycle-a-safety.md) and [concurrency](https://github.com/Pantani/ableton-mind/blob/main/_workspace/contracts/cycle-b-concurrency.md).

- Transport: TCP NDJSON. Each message is one UTF-8 JSON line ending in `\n`.
- Envelope: JSON-RPC 2.0 request, response or notification.
- Method names: `{domain}.{verb}`, for example `transport.play` and `track.list`.
- Custom errors: `-32000..-32099`, with actionable `error.data`.
- Mutations return read-back data such as `{ changed, before, after }`. Setters are idempotent, but calls that add something are not: repeating `track.create` creates another track. Use `track.upsert`, or an [operation ID](./tools/#conflict-detection-and-safe-retries) where supported.
- Composite mutations use Live undo steps so Cmd+Z is unitary.

## 4. Handshake

The server sends `system.hello` immediately after connecting:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "system.hello",
  "params": { "client": "ableton-mind/ts", "version": "0.1.2", "auth_token": "<secret>" }
}
```

The bridge responds with bridge version, Live version, Python version, protocol version (`0.2`), its `capabilities`, and the effective `read_only` and `permissions` settings.

## 5. Safety

On first start inside Live, the bridge creates `~/.ableton-mind/bridge.json`, readable only by your user:

```json
{
  "version": 1,
  "secret": "<64 hex characters>",
  "read_only": false,
  "permissions": ["transport", "edit", "files", "delete"],
  "audit": false
}
```

- **Authentication.** The server reads `secret` and sends it as `auth_token`. A wrong or missing token gets `AUTH_FAILED` and the connection closes. Any other call before `system.hello` gets `AUTH_REQUIRED`.
- **Permissions.** Each bridge method has a class: `read`, `transport`, `edit`, `files` or `delete`. Remove a class from `permissions` to block it. `read` is always allowed, even if it is not listed. `read_only: true` blocks everything except `read`.
- **Audit log.** Refused calls are always logged. Set `audit` to `true` to log allowed writes too. Audit entries never include arguments. Error entries are separate and always on, and they can include values from the failed call, such as a browser path that was not found.
- **Deletes** will require confirmation from the user. No current tool deletes anything.

Restart Live after editing the file. Set `ABLETON_MIND_BRIDGE_CONFIG` to move it. `ABLETON_MIND_NO_AUTH=1` turns authentication off, but it must be set for both Live and the server, and it lets any local program control Live.

The bridge listens on loopback only unless `ABLETON_MIND_ALLOW_REMOTE=1` is set.

## 6. Conflicts and Retries

Seven writes accept `expected_rev` and `operation_id`. The bridge compares `expected_rev` with a hash of the current state and refuses stale writes with `STATE_CONFLICT` (`-32010`). It keeps the last 256 `operation_id` results so an exact retry is replayed, not applied twice. See [Tools](./tools/#conflict-detection-and-safe-retries).

## 7. Tool Call Flow

For `play`:

1. The MCP client calls the `play` tool.
2. The server validates input with Zod.
3. The server calls the bridge method `transport.play`.
4. The bridge schedules LiveAPI work on Live's main thread.
5. The bridge reads state, starts playback only if needed, then reads back state.
6. The server returns `{ ok, verified, changed, is_playing, current_song_time, diff }`.

## 8. File Layout

```text
ableton-mind/
├─ src/                         # TypeScript MCP server
│  ├─ index.ts                  # stdio entrypoint
│  ├─ server/                   # MCP plumbing
│  ├─ live-client/              # TCP NDJSON + handshake
│  ├─ tools/                    # MCP tools + toolsets
│  ├─ generators/               # rhythm, harmony, bass, transforms
│  ├─ notation/                 # compact clip notation
│  ├─ offline/                  # .als / .adv readers
│  ├─ audio/                    # WAV decode, LUFS, spectrogram
│  ├─ feedback/                 # verify and read-back helpers
│  ├─ llm/                      # local copilot
│  ├─ resources/                # MCP resources
│  ├─ prompts/                  # MCP prompts
│  ├─ knowledge/                # embedded device/scales data
│  └─ recipes/                  # recipe loader/runner
├─ live/AbletonMind/            # Python Remote Script
│  ├─ bridge.py                 # TCP server + dispatcher
│  ├─ handlers/                 # transport, track, clip, system, ...
│  ├─ listeners.py              # LiveAPI subscriptions
│  ├─ config.py                 # bridge.json: secret + permissions
│  ├─ revision.py               # state hashes for expected_rev
│  ├─ jobs.py                   # cooperative background jobs
│  ├─ transactions.py           # undo-step helpers
│  └─ tests/                    # offline unittest coverage
├─ docs/                        # VitePress English root
├─ docs/pt/                     # localized VitePress pages
├─ recipes/                     # runtime-distributed recipe JSON
├─ dxt/                         # MCPB/DXT manifest
└─ _workspace/                  # harness state, contracts, ADRs and QA
```

## 9. Remote Script Install Paths

- macOS: `~/Music/Ableton/User Library/Remote Scripts/AbletonMind/`
- Windows: `~/Documents/Ableton/User Library/Remote Scripts/AbletonMind/`

After copying or symlinking the folder, enable `AbletonMind` in Live under Preferences -> Link, Tempo & MIDI -> Control Surface.

## 10. Threading

LiveAPI must run on Live's main thread. The TCP server runs on a daemon thread, queues JSON-RPC work into the ControlSurface scheduler and sends the result back to the socket thread when complete.

Long operations are meant to run as jobs: small slices rescheduled on the main thread, so `job.status` and `job.cancel` keep responding. The registry exists, but no shipped operation uses it yet.

## 11. Design Invariants

These are the PLAN.md acceptance criteria for tools:

1. Idempotent. Exceptions say so in their description: generators and notation writes append notes.
2. Transactional when it mutates multiple Live objects.
3. Reversible for destructive operations.
4. Read-before-write.
5. Schema-aware for device parameters.
6. Returns `{ ok, verified, diff }`, not just `ok`.
