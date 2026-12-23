# Smoke Test

Manual checklist for validating the TypeScript server, Python bridge and Ableton Live end to end. It needs the Live GUI, so it cannot run in CI. Run it before each release.

## Prerequisites

- macOS primary path; Windows follows the same flow with adjusted paths.
- Ableton Live 12.x installed and activated.
- Node 20+ on PATH.
- Repo cloned locally.
- `npm ci` or `npm install` completed at the repo root.

## 1. Install the Python Bridge

```bash
node scripts/install-remote-script.mjs --check
node scripts/install-remote-script.mjs
```

Expected output shows the repo source, the Live Remote Scripts target and a created symlink or copy.

## 2. Activate in Live

1. Open or restart Ableton Live 12.
2. Open Preferences -> Link, Tempo & MIDI.
3. In an empty Control Surface slot, choose `AbletonMind`.
4. Open Help -> Show Log File if needed and search for `AbletonMind`.

The bridge should listen on port 9876:

```bash
lsof -nP -iTCP:9876 -sTCP:LISTEN
```

## 3. Build the Server

```bash
npm run build
```

Expected: `dist/index.js` exists and TypeScript build succeeds.

## 4. Manual Handshake

Before using an MCP client, validate the bridge directly. Every connection must authenticate first, with the secret from the config file Live uses. That is `~/.ableton-mind/bridge.json`, unless Live runs with `ABLETON_MIND_BRIDGE_CONFIG`; in that case, set the same value in this terminal:

```bash
CONFIG="${ABLETON_MIND_BRIDGE_CONFIG:-$HOME/.ableton-mind/bridge.json}"
TOKEN=$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).secret" "$CONFIG")
HELLO="{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"system.hello\",\"params\":{\"client\":\"manual\",\"version\":\"0.0.0\",\"auth_token\":\"$TOKEN\"}}"
printf '%s\n' "$HELLO" | nc -w 10 127.0.0.1 9876
```

Expected: one JSON-RPC response with `"protocol_version": "0.2"`, `capabilities`, `read_only` and `permissions`.

Live can take about 5 seconds to answer each request, and `nc` stays open for 10 seconds after the last reply.

If no reply arrives or this returns connection refused, the Remote Script was not loaded or the Control Surface slot was not activated. If the file does not exist, check the path first. If the path is right, Live is probably running an older Remote Script.

## 5. Ping, Play and Stop by Netcat

In the same terminal, so `$HELLO` is still set:

```bash
printf '%s\n%s\n%s\n%s\n' "$HELLO" \
  '{"jsonrpc":"2.0","id":2,"method":"system.ping"}' \
  '{"jsonrpc":"2.0","id":3,"method":"transport.play","params":{"from_beginning":false}}' \
  '{"jsonrpc":"2.0","id":4,"method":"transport.stop"}' \
  | nc -w 10 127.0.0.1 9876
```

Expected: four responses. Live starts playing for request 3 and stops for request 4.

## 6. Smoke Through an MCP Client

Point Claude Desktop, Cursor or another MCP client at `dist/index.js`. Example Claude Desktop config:

```json
{
  "mcpServers": {
    "ableton-mind": {
      "command": "node",
      "args": ["/absolute/path/to/ableton-mind/dist/index.js"],
      "env": {
        "ABLETON_MIND_LOG_LEVEL": "debug"
      }
    }
  }
}
```

Restart the client and ask it to call the `play` tool. Expected response includes `{ ok: true, verified: true, is_playing: true }` and Live starts playback.

Then test in this order:

1. `track_list` lists regular, return and master tracks.
2. `set_tempo` with `bpm=140` updates Live.
3. `track_create` with `type=midi` creates a MIDI track.
4. `create_midi_clip` creates an empty clip in a target session slot.

## 7. Features New in 0.1.2

These have no recorded run on real Live yet. Use an empty set.

1. `track_get_info`, then change that track's volume by hand, then `track_set_volume` with the old `rev` as `expectedRev`. Expected: a `state conflict` error, volume unchanged.
2. `track_set_volume` twice with the same `operationId`. Expected: the second result has `replayed: true`.
3. `gen_euclid` with 16 steps and 5 pulses into an empty clip. Expected: 5 notes in Live.
4. `clip_read_notation` on that clip, then `clip_write_notation` with the text into another empty clip. Expected: both clips match.
5. Set `"read_only": true` in the config file from Step 4 and restart Live. Expected: `track_list` works and `set_tempo` is refused. Restore the value and restart.
6. `offline_inspect_als` on a saved set and `audio_spectrogram` on an exported `.wav`. Expected: a matching track list and a visible image.

## 8. PASS Criteria

| Criterion | How to verify |
|---|---|
| Handshake returns protocol version `0.2` | Step 4 |
| Play/stop reflect in Live transport | Step 5 |
| MCP `play` works through the client | Step 6 |
| Live undo reverses `track_create` in one step | Manual Cmd+Z after Step 6 |
| Conflicts, retries, generators, notation, read-only and file tools behave as described | Step 7 |
| `play` is idempotent | Calling twice returns changed true, then changed false |

Record date, Live version and evidence in `_workspace/PROGRESS.md` and the matching QA report.

## 9. Common Failures

- `authentication failed` or `authentication required`: the token is missing or stale. Read it again from the config file Live uses, and restart Live if the file changed.
- `connection refused` on port 9876: Remote Script did not load. Check Live's Log File for Python exceptions.
- `protocol_version mismatch`: server and bridge versions are out of sync.
- Live freezes on a tool call: a handler likely touched LiveAPI off the main thread.

## 10. Revert

```bash
rm ~/Music/Ableton/User\ Library/Remote\ Scripts/AbletonMind
```

Restart Live and clear the AbletonMind Control Surface slot.
