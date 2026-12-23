# Installation

The fastest install paths are now **npm global**, the GitHub Release `.mcpb`, or the Claude Code plugin marketplace. Use source install to develop or test local changes.

::: warning Keep both halves on the same version
The server and the Remote Script must come from the same install. `0.1.1` and `0.1.2` cannot connect to each other.
:::

## 1. Source install

```bash
git clone https://github.com/Pantani/ableton-mind.git
cd ableton-mind
npm ci
npm run build
npm run install:remote-script
```

Then enable `AbletonMind` in Live:

**Live -> Preferences -> Link, Tempo & MIDI -> Control Surface -> AbletonMind**.

## 2. MCP client config

For a local source checkout, point the client at `dist/index.js`:

```json
{
  "mcpServers": {
    "ableton-mind": {
      "command": "node",
      "args": ["/absolute/path/to/ableton-mind/dist/index.js"]
    }
  }
}
```

Use the absolute path from your machine.

## 3. Claude Desktop `.mcpb`

Download `ableton-mind-0.1.2.mcpb` from the [v0.1.2 GitHub Release](https://github.com/Pantani/ableton-mind/releases/tag/v0.1.2), then drag it into Claude Desktop.

The repo can also build a bundle locally:

```bash
npm run build:dxt
```

Drag the generated `.mcpb` into Claude Desktop.

## 4. Claude Code plugin marketplace

```bash
claude plugin marketplace add Pantani/ableton-mind
claude plugin install ableton-mind@ableton-mind
```

The plugin starts `npx -y ableton-mind@0.1.2`. Install and activate the Remote Script in Live before using the MCP tools.

## 5. npm global

```bash
npm install -g ableton-mind
ableton-mind
ableton-mind-doctor
```

Current registry status: `ableton-mind@0.1.2` is the current version.

## 6. Docker

Build locally:

```bash
docker build -t ableton-mind .
```

The container needs the bridge secret, so start Live once first, then mount the config file. On macOS and Windows, Docker Desktop reaches Live through `host.docker.internal`:

```bash
docker run --rm -i \
  --user "$(id -u):$(id -g)" \
  -v "$HOME/.ableton-mind/bridge.json:/bridge.json:ro" \
  -e ABLETON_MIND_BRIDGE_CONFIG=/bridge.json \
  -e ABLETON_MIND_HOST=host.docker.internal \
  ableton-mind
```

On Linux, replace the `ABLETON_MIND_HOST` line with `--network host`. In WSL2, mount the file from your Windows home instead of `$HOME`: see [Docker on Windows](../distribution#windows).

## 7. Smithery

`smithery.yaml` is present for the listing path. Hosted Smithery indexing can lag the repository metadata.

## Upgrading

Upgrade the server and the Remote Script together:

1. Update the server (`git pull && npm ci && npm run build`, or the npm package).
2. Reinstall the Remote Script. How depends on how you installed it:
   - **Source, symlink (default):** Live loads the script from your checkout. Update that checkout to the same version as the server. Updating the npm package does not change it.
   - **Source, copy:** run `node scripts/install-remote-script.mjs --copy --force`.
   - **npm global:** run `ableton-mind-install-remote-script --copy --force`.
   - **`npx`, `.mcpb` or plugin:** run `npx -y -p ableton-mind@0.1.2 ableton-mind-install-remote-script --copy --force`, using your server's version.
3. Restart Live.

Unpinned setups, such as `npx -y ableton-mind`, update the server on their own. If tools stop working after that, the Remote Script is the half left behind.

Moving from `0.1.1` to `0.1.2` also turns on bridge authentication. Live creates `~/.ableton-mind/bridge.json` on its next start and the server reads it automatically, so there is nothing to configure. See [Safety](../architecture#_5-safety) for read-only mode and permissions.

Full details in [Distribution](../distribution).
