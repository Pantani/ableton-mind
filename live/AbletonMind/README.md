# AbletonMind — Remote Script

NDJSON JSON-RPC 2.0 TCP server that runs inside Ableton Live as a
`Control Surface`. It exposes the Live API to the TypeScript MCP server.

- Default port: `127.0.0.1:9876` (override via `ABLETON_MIND_HOST` /
  `ABLETON_MIND_PORT`).
- Non-loopback binds are rejected by default. Set `ABLETON_MIND_ALLOW_REMOTE=1`
  only when the OS/network layer restricts access to trusted clients.
- Incoming NDJSON frames are capped at 1 MiB by default.
- Stdlib only; no pip dependencies.
- Live 12 / Python 3.11 is the tested target. The code stays Python 3.7
  compatible for Live 11, which has no recorded smoke test.

## Installation

Copy the `live/AbletonMind/` folder to Live's Remote Scripts directory:

### macOS

```
~/Music/Ableton/User Library/Remote Scripts/AbletonMind/
```

Example from the repo root:

```bash
ln -s "$(pwd)/live/AbletonMind" \
  "$HOME/Music/Ableton/User Library/Remote Scripts/AbletonMind"
```

### Windows

```
%USERPROFILE%\Documents\Ableton\User Library\Remote Scripts\AbletonMind\
```

PowerShell:

```powershell
New-Item -ItemType Junction `
  -Path "$env:USERPROFILE\Documents\Ableton\User Library\Remote Scripts\AbletonMind" `
  -Target "$(Resolve-Path .\live\AbletonMind)"
```

## Activation in Live

1. Live -> Settings (or Preferences) -> **Link, Tempo & MIDI**.
2. Under **Control Surface**, choose `AbletonMind`.
3. Leave Input / Output as `None`.
4. Live's Log.txt should show `AbletonMind started on 127.0.0.1:9876`.

## Bridge Safety

On first start inside Live, the bridge creates `~/.ableton-mind/bridge.json`
(mode `0600`) with a random `secret`. Every connection must send it as
`auth_token` in `system.hello`. The same file holds `read_only`, `permissions`
and `audit`. Restart Live after editing it.

- `ABLETON_MIND_BRIDGE_CONFIG` overrides the path.
- `ABLETON_MIND_NO_AUTH=1` disables authentication. Headless mode
  (`python3 -m AbletonMind`, tests) never requires it.

See `_workspace/contracts/cycle-a-safety.md` for the full contract.

The Remote Script controls Live, so the TCP bridge is loopback-only by default.
For a remote or Docker-hosted MCP server, expose the bridge only on a trusted
network and set:

```bash
ABLETON_MIND_HOST=0.0.0.0
ABLETON_MIND_ALLOW_REMOTE=1
```

The TypeScript client also limits pending requests and incoming frame size with
`ABLETON_MIND_MAX_PENDING_REQUESTS` and `ABLETON_MIND_MAX_FRAME_BYTES`.

`Log.txt` locations:

- macOS: `~/Library/Preferences/Ableton/Live <version>/Log.txt`
- Windows: `%USERPROFILE%\AppData\Roaming\Ableton\Live <version>\Preferences\Log.txt`

## Methods

Protocol version `0.2`, 37 public methods. "Guarded" methods accept
`expected_rev` and `operation_id` (see
`_workspace/contracts/cycle-b-concurrency.md`).

| Method | Permission | Guarded |
|---|---|---|
| `arrangement.add_automation_point` | edit |  |
| `browser.get_categories` | read |  |
| `browser.load_item` | edit |  |
| `clip.add_notes` | edit | yes |
| `clip.create_midi` | edit |  |
| `clip.envelope_set_points` | edit |  |
| `clip.fire` | transport |  |
| `clip.get_notes` | read |  |
| `clip.set_loop` | edit | yes |
| `clip.set_name` | edit | yes |
| `clip.stop` | transport |  |
| `device.get_parameters` | read |  |
| `device.inspect_patcher` | read |  |
| `device.inspect_plugin` | read |  |
| `device.set_parameter` | edit | yes |
| `job.cancel` | read |  |
| `job.status` | read |  |
| `push.set_button_led` | edit |  |
| `push.set_mode` | edit |  |
| `push.set_pad_color` | edit |  |
| `render.preview` | read |  |
| `scene.fire` | transport |  |
| `session.diff` | read |  |
| `session.get_info` | read |  |
| `session.link_status` | read |  |
| `session.snapshot` | read |  |
| `system.hello` | read |  |
| `system.ping` | read |  |
| `track.create` | edit |  |
| `track.get_info` | read |  |
| `track.list` | read |  |
| `track.set_name` | edit | yes |
| `track.set_volume` | edit | yes |
| `track.upsert` | edit |  |
| `transport.play` | transport |  |
| `transport.set_tempo` | transport | yes |
| `transport.stop` | transport |  |

## Offline Tests

From the repo root:

```bash
npm run test:bridge
```

The LiveAPI fakes live in `live/AbletonMind/tests/_fakes/live_api.py`.
No test depends on Live being open.

## Smoke Against Real Live

Last recorded pass: Live 12.4.1 on macOS, June 2026, before protocol `0.2`.
Follow `docs/smoke-test.md` to repeat it.
