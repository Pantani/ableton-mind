# Cycle A — Bridge (Python) summary

Implemented the safety contract (`_workspace/contracts/cycle-a-safety.md`) on the bridge only.

**Files**
- `config.py` (new): loads/creates `~/.ableton-mind/bridge.json` (0600, dir 0700), env override `ABLETON_MIND_BRIDGE_CONFIG`, 64-hex secret via `os.urandom(32).hex()`, merge-defaults.
- `errors.py`: +4 codes (−32020..−32023).
- `bridge.py`: `_Connection` auth state threaded socket→queue→main thread; dispatcher gates auth → permission → delete-confirm → execute; audit allow/deny via StructuredLogger; headless/`ABLETON_MIND_NO_AUTH=1` bypass; config param.
- `handlers/_base.py`: `PERMISSION="read"` default; every handler (34) annotated.
- `handlers/system.py`: PROTOCOL_VERSION→`0.2`, `CAPABILITIES`, hello adds capabilities/read_only/permissions.
- `schemas.py`: `HelloInput.auth_token`.
- `tests/test_cycle_a_safety.py` (new); `test_bridge.py` 0.1→0.2.

**Tests:** `npm run test:bridge` → 136 passed, 2 skipped, 0 failed (+20 new). `npm run lint:py` clean (includes C901 ≤10).

**Decisions:** (1) `auth_token` added to `HelloInput` (mirrors TS §7) so hello params validate; gate reads raw params. (2) Headless uses in-memory defaults (no disk) so existing tests stay side-effect-free; only real Live creates the config file.
