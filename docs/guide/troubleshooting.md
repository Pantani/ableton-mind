# Troubleshooting

Start with the smallest check that proves where the problem is: MCP client, Node server, TCP bridge or Live Remote Script.

## Live is not reachable

Ask the assistant:

> "Check ableton-mind connectivity without changing the set. Try `session_get_info`, then explain whether the MCP server, TCP bridge or Live Remote Script is failing."

Manual checks:

```bash
npm run build
node dist/cli/doctor.js
```

Then confirm Live has `AbletonMind` selected under Preferences -> Link, Tempo & MIDI -> Control Surface.

## Authentication or bridge config errors

- **`bridge config not found`**: the server cannot read the path shown in the error. If you set `ABLETON_MIND_BRIDGE_CONFIG` or use Docker, check that path or mount first. Otherwise, open Live with the `AbletonMind` control surface active so it creates the file. If Live is already open and the file is still missing, the installed Remote Script is probably older than the server: [upgrade both](./installation#upgrading).
- **`authentication failed`**: the server and Live have different secrets. Check that `ABLETON_MIND_BRIDGE_CONFIG`, or the Docker mount, points to the file Live uses. Then restart Live: it reads the secret only at startup, so it keeps the old one if the file changed.
- **`authentication required`**: the server is older than the Remote Script. Upgrade it.

## The assistant can read but not change anything

`permission not granted` or `read_only mode` comes from `~/.ableton-mind/bridge.json`. Check `read_only` and `permissions`, then restart Live. See [Safety](../architecture#_5-safety).

## `state conflict`

The set changed after the assistant read it, so the write was refused and nothing was applied. Ask it to read the state again and redo the plan.

## Notes are doubled

Generators and clip notation add notes to what is already in the clip. Write into an empty clip instead.

## Remote Script is not installed

From the repo:

```bash
npm run install:remote-script
```

Or copy `live/AbletonMind/` to:

- macOS: `~/Music/Ableton/User Library/Remote Scripts/AbletonMind/`
- Windows: `~/Documents/Ableton/User Library/Remote Scripts/AbletonMind/`

Restart Live after copying.

## npm or .mcpb install does not work

If the published npm package or release bundle does not work in your environment, build from source to isolate whether the issue is packaging or local Ableton bridge setup:

```bash
npm ci
npm run build
node dist/index.js
```

## A prompt changed too much

Use repair prompts instead of continuing blindly:

> "Snapshot the current set, compare it with the previous snapshot if available, and summarize only the real changes. Do not delete anything."

For destructive cleanup, ask the assistant to report the plan before it mutates Live.

## Device parameter errors

Ask the assistant to read the device schema first:

> "Call `device_get_parameters` for this device, then only set parameters that are present by exact name."

The knowledge base exists so the assistant does not guess parameter names.
