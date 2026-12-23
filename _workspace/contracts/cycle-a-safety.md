# Cycle A contract — Safety: auth + permissions + delete-confirm + audit

Derived from the Dec-2026 competitor analysis (zdhoward's safety model) and the new PLAN.md §2/§9.1/§13 decisions. Product decision: **mutation ON by default**, delete needs confirmation, read-only is opt-in. Project is unpublished (v0.1.1), so contract changes are free.

This contract is binding for both the bridge (`live/`) and the server (`src/`). Error codes and field names must match exactly.

## 1. Bridge config file

Authoritative file, bridge-owned: `~/.ableton-mind/bridge.json` (path overridable by env `ABLETON_MIND_BRIDGE_CONFIG`).

On bridge startup:
- If missing: create it, `0600`, with defaults:
  ```json
  { "version": 1, "secret": "<64 hex chars, os.urandom(32)>",
    "read_only": false,
    "permissions": ["transport", "edit", "files", "delete"],
    "audit": false }
  ```
- If present: load and merge defaults for any missing key.

`read_only:false` + all four permissions = mutation works out of the box (the chosen product posture). `delete` is granted but still gated by a confirmation token (§4).

## 2. Connection auth gate

NDJSON framing unchanged. Auth is per-connection:

- The **first** call on a connection MUST be `system.hello` with `params.auth_token` == `secret`.
- Until a valid hello is seen on that connection:
  - `system.hello` with missing/wrong token → error **AUTH_FAILED (-32021)**, then close the connection after replying.
  - any other method → error **AUTH_REQUIRED (-32020)** (do not execute).
- After a valid hello, the connection is authed for its lifetime.
- **Bypass** (no token required) when `headless=True` (no ControlSurface — tests/CLI) OR env `ABLETON_MIND_NO_AUTH=1`. Existing tests run headless and must keep passing untouched.

Server side: read `secret` from the config file and send it as `auth_token`. If the file is absent, poll briefly then fail with an actionable message ("start Ableton Live with the AbletonMind control surface so the bridge can create its config, or set ABLETON_MIND_NO_AUTH=1"). Honor `ABLETON_MIND_NO_AUTH=1` (send no token) and `ABLETON_MIND_BRIDGE_CONFIG`.

## 3. Permission classes (bridge-enforced)

Each handler declares a class attribute `PERMISSION` ∈ {`"read"`,`"transport"`,`"edit"`,`"files"`,`"delete"`}. Base `Handler.PERMISSION = "read"` (safe default). Annotate every existing handler:
- reads/gets/lists/inspect/snapshot/diff → `read`
- transport play/stop/tempo/loop/metronome/cue/scene-fire/clip-fire/select/view → `transport`
- create/set/add/move/duplicate/load/automation/push LED writes/recording → `edit`
- audio/MIDI import-export, save → `files`
- any delete/remove/clear-notes → `delete`

Dispatcher order per call: parse → auth check (§2) → **permission check** → execute.
- `read_only==true` and `PERMISSION!="read"` → **PERMISSION_DENIED (-32022)**, message "read_only mode".
- `PERMISSION!="read"` and `PERMISSION not in granted permissions` → **PERMISSION_DENIED (-32022)**.

## 4. Delete confirmation

For `PERMISSION=="delete"`: the params MUST carry a non-empty string `_confirm_token`. Missing/empty → **DELETE_CONFIRMATION_REQUIRED (-32023)**. The bridge does not validate the token's value (it is proof the server ran the human confirmation); it strips `_confirm_token` from params **before** constructing the INPUT dataclass so parsing is unaffected.

## 5. Audit log

Via the existing `StructuredLogger`:
- Every **denial** (auth/permission/confirmation) is logged regardless of the `audit` flag: `{event:"audit_deny", method, reason}` (no params).
- When `audit==true`, every allowed mutation (`PERMISSION!="read"`) is logged: `{event:"audit_allow", method, permission}` (no params, no values).

## 6. `system.hello` result — additive fields

Extend the result dict with:
- `capabilities`: `list[str]` — bridge-owned module constant. Cycle A value: `["auth","permissions","delete_confirmation"]`. Later cycles append (`expected_rev`, `idempotency`, `jobs`, `undo_excluded`, …). Never remove.
- `read_only`: `bool` (effective)
- `permissions`: `list[str]` (granted)

Bump `PROTOCOL_VERSION` → `"0.2"`. TS `EXPECTED_PROTOCOL_VERSION` → `"0.2"`. Keep the mismatch a warning (not hard error) as today.

## 7. Server (TS) obligations

- `src/live-client/bridge-config.ts` (new): read `~/.ableton-mind/bridge.json` (overridable), expose `{ secret?, readOnly, permissions }`. No token when `ABLETON_MIND_NO_AUTH`.
- `handshake.ts`: `helloParamsSchema` gains optional `auth_token`; `performHandshake` sends it. `helloResultSchema` gains `capabilities: string[]`, `read_only: boolean`, `permissions: string[]` (treat as optional for forward-compat, default `[]`/`false`). Bump `EXPECTED_PROTOCOL_VERSION` to `"0.2"`.
- Delete tools: before calling the bridge, run MCP **elicitation** to confirm (list what will be deleted). On confirm, pass `_confirm_token` = a fresh uuid. If the client lacks elicitation capability, accept an explicit `confirm: true` tool arg and synthesize the token; if neither is present, return a clear error telling the user to pass `confirm: true`.
- Tool **annotations**: set `{ readOnlyHint, destructiveHint, idempotentHint }` on every tool registration matching its permission class (read → readOnlyHint:true; delete → destructiveHint:true).

## 8. QA gate

- Bridge (Python, 3.7-compatible, `live/AbletonMind/tests/`): auth required/failed/ok; permission denied (read_only + ungranted); delete without/with token; audit allow/deny entries; hello new fields; headless bypass; existing suite green.
- Server (TS, vitest): bridge-config read + NO_AUTH; hello sends token & parses new fields; delete elicitation + fallback path (mock client); annotations present on registrations.
- Full gate must pass: `npm run typecheck`, `npm run lint`, `npm test`, `npm run lint:py`, `npm run test:bridge`.
- No new runtime npm dependencies. No network. Preserve unrelated code.
