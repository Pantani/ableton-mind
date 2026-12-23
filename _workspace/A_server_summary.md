# Cycle A — Server (Track A) summary

Implemented the TypeScript safety layer per `_workspace/contracts/cycle-a-safety.md`.

- **`src/live-client/bridge-config.ts`** (new): reads `~/.ableton-mind/bridge.json` (`ABLETON_MIND_BRIDGE_CONFIG` override), exposes `{ secret?, readOnly, permissions }`. Polls briefly for a missing file, then throws an actionable `BridgeConfigMissingError`. `ABLETON_MIND_NO_AUTH=1` → no secret, no throw.
- **`handshake.ts`**: `helloParamsSchema` gains optional `auth_token`; `performHandshake` loads config and sends the token (options seam for tests/noAuth). `helloResultSchema` gains `capabilities`/`read_only`/`permissions` as optional-with-defaults. `EXPECTED_PROTOCOL_VERSION` → `"0.2"` (mismatch stays a warning). Banner logs the new fields.
- **Delete flow** (`confirm-deletion.ts` + `registerTool`): destructive tools (`annotations.destructiveHint`) run MCP elicitation, fall back to `confirm:true`, else error; a fresh `_confirm_token` is injected for the handler. No delete tools ship yet, so nothing is destructive today.
- **Annotations** on all 36 tools (`readOnlyHint`/`destructiveHint`/`idempotentHint`) via `server.tool(..., annotations, cb)`.
- **Tests**: `bridge-config`, `handshake-auth`, `delete-confirm` (+32 cases); updated opt-in `wire-smoke` to 0.2/noAuth.

Gates: `typecheck` ✓, `lint` ✓, `test` 234 passed / 4 skipped ✓.
