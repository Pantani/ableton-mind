# Security Supply Chain Audit 2

**Date:** 2026-12-22
**Branch/HEAD:** Pantani/project-audit-e8bdea @ e4902c6
**Mode:** read-only audit (no source modified)
**Scope:** verify open findings from `security-1.md`, investigate the 10 new runtime `npm audit` vulns, review PR #14 reconnect, bridge, scripts, workflows, Docker, local LLM server.

## Executive summary

1. The 10 runtime `npm audit` vulns are **100% transitive through `@modelcontextprotocol/sdk@1.29.0`** (plus direct `zod@3`); nothing new was added to `package.json`. report-1's "runtime PASSED" was correct in June — the advisory DB grew (CVE-2026-* entries), it did not.
2. Reachability is **low**: ableton-mind ships a **stdio-only** MCP server, so the vulnerable HTTP/SSE/OAuth transport code (hono, express, body-parser, proxy-addr, qs, fast-uri, ip-address, cross-spawn) is never executed; only `zod` is on a live path, and its input arrives from the local trusted MCP client.
3. But the vulns are a **hard release BLOCKER**: both `prepublishOnly` and `release.yml` gate on `npm audit --omit=dev`, which now exits 1 — nothing can be published until the SDK (→1.32.3) and zod are bumped.
4. Bridge hardening from Fix Wave 2 is **verified present** (loopback default + `allow_remote` gate, 1 MiB max frame both sides, `maxPendingRequests=128`, Host+Origin DNS-rebind check on the opt-in chat server). PR #14 reconnect adds no new DoS/leak.
5. Still open: bridge accepts `NaN`/`Infinity` in automation values, Actions are tag-pinned not SHA-pinned, Dockerfile uses `npm install` (no lockfile in runtime stage) and runs as root.

---

## BLOCKER

### B1 — 10 runtime dependency vulnerabilities block the release gate (NEW since report-1)

- **Evidence:** `npm audit --omit=dev` → `10 vulnerabilities (3 moderate, 5 high, 2 critical)`, exit code 1 (verified `exit=1`). Dependency origin traced with `npm ls --omit=dev`:
  - `@modelcontextprotocol/sdk@1.29.0` (resolved from `package.json:85` `^1.0.4`) pulls `@hono/node-server@1.19.14`, `hono@4.12.25`, `cross-spawn@7.0.6`, `express@5.2.1` → `body-parser@2.2.2` → `qs@6.15.2`, `proxy-addr@2.0.7`, `ajv@8.20.0` → `fast-uri@3.1.2`, `express-rate-limit@8.5.2` → `ip-address@10.2.0`.
  - `zod@3` (direct, `package.json:86` `^3.23.8`) is the only non-SDK vuln.
- **Root cause:** report-1's claim that `hono` is "an undeclared runtime dependency imported in `src/server/index.ts`" is **false** — the only `hono` grep hit in `src` is the word "honor" in a comment (`src/server/index.ts:124`). `package.json` `dependencies` is honest (only the SDK + zod); hono/express/etc. are transitive SDK deps. report-1's audit did not "miss" them — the advisories (incl. "Incomplete fix for CVE-2026-39408") were published **after** the June pass against the same tree.
- **Per-advisory reachability in the shipped product** (stdio-only: `src/index.ts:20,78` uses `StdioServerTransport`; no HTTP/SSE transport is ever instantiated; default `ableton-mind` with no args starts only the MCP server — `src/cli/entrypoint.ts:37`):

  | Package | Sev | Advisory class | Reachable in npm/DXT/Docker? | Fix |
  |---|---|---|---|---|
  | cross-spawn 7.0.6 | CRITICAL | Windows cmd/arg injection when spawning child procs | **No** — SDK uses it only in `StdioClientTransport`; this project is a server, spawns no children via SDK | SDK bump pulls patched range |
  | proxy-addr 2.0.7 | CRITICAL | IP spoofing via IPv4-mapped IPv6 trust subnet | **No** — express only, HTTP transport unused | `npm audit fix` |
  | @modelcontextprotocol/sdk 1.29.0 | HIGH | HTTP body-size/batch limits, bearer-token confusion, OAuth cross-origin redirect | **No** — all 6 are HTTP/OAuth transport; stdio path unaffected | **upgrade to ≥1.32.3** (`npm view` shows latest 1.32.3; advisory range ≤1.31.0) |
  | body-parser 2.2.2 | HIGH | DoS via invalid limit / trailing bytes | **No** — express only | `npm audit fix` |
  | fast-uri 3.1.2 | HIGH | SSRF / host confusion in URI parse | **No** — via ajv schema `uri` format; schemas here don't use it on attacker URIs | `npm audit fix` |
  | ip-address 10.2.0 | HIGH | SSRF / trust-boundary bypass | **No** — via express-rate-limit, HTTP transport unused | `npm audit fix` |
  | zod <4.6.6 | HIGH | Memory exhaustion validating oversized constrained collections | **Low-yes** — zod validates MCP tool inputs on the live stdio path, but input comes from the local trusted MCP client, not the network | `zod@4.6.7` — **breaking major** (`npm audit fix --force`) |
  | @hono/node-server 1.19.14 | MOD | serve-static path traversal / double-decode | **No** — HTTP transport unused | `npm audit fix` |
  | hono 4.12.25 | MOD | JSX/SSR XSS, ReDoS, serveStatic, toSSG escape | **No** — HTTP transport unused | `npm audit fix` |
  | qs 6.15.2 | MOD | array-limit bypass / DoS | **No** — express only | `npm audit fix` |
- **Risk:** low runtime exploitability today, but (a) no release can ship while the gate is red, and (b) the dead-but-present HTTP stack becomes live the moment anyone adds an HTTP transport, at which point 9 of these are immediately reachable.
- **Suggested fix:** bump `@modelcontextprotocol/sdk` to `^1.32.3` in `package.json` and re-run `npm install` (resolves the 9 transitive advisories via patched sub-deps — `npm audit fix` covers them). Decide on `zod@4` separately: it is a breaking major, so either upgrade and run the full TS suite, or accept a time-boxed, documented waiver for the single local-only zod advisory and keep `npm audit --omit=dev` as the gate for everything else.
- **Verification:** `npm audit --omit=dev` (expect 0, or 1 residual zod if waived); `npm run typecheck && npm run test && npm run build`.
- **Status:** NEW (open). Escalated to quality-audit-lead.

---

## MAJOR

### M1 — Bridge accepts NaN/Infinity and unbounded automation values (partially open from report-1 "automation payload validation too permissive")

- **Evidence:** `live/AbletonMind/bridge.py:273` parses with default `json.loads(line.decode("utf-8"))`. Python's default decoder accepts the non-standard literals `NaN`, `Infinity`, `-Infinity` — verified: `python3 -c "import json; json.loads('{\"value\": NaN, \"time\": Infinity}')"` → `{'value': nan, 'time': inf}`. `live/AbletonMind/handlers/arrangement.py:68` then does `envelope.insert_step(float(params.time), 0.0, float(params.value))` with **no finite/range/non-negative check**.
- **Note on partial fix:** `device.py` set-parameter **was** hardened (`handlers/device.py:416-424` clamps to `min`/`max` and raises `OUT_OF_RANGE`). The automation path was not, and the systemic cause — `json.loads` with no `parse_constant` guard at the single ingress point — affects every numeric field in every handler.
- **Risk:** a loopback client (or a buggy/compromised MCP tool call) can write `NaN`/`Inf`/negative-time automation points into the user's Live project, corrupting the envelope or wedging the control-surface thread. "Localhost is not magic": the bridge is its own trust boundary and must validate.
- **Suggested fix:** pass `parse_constant=_reject` to `json.loads` in `bridge.py` so `NaN`/`Infinity` are rejected as `PARSE_ERROR` for all handlers; additionally in `arrangement.add_automation_point` validate `math.isfinite(time) and time >= 0 and math.isfinite(value)` and raise `INVALID_PARAMS` otherwise.
- **Verification:** `npm run test:bridge` with new cases sending `{"value": NaN}`, `{"time": -1}`, `{"value": 1e400}` expecting `-32700`/`-32602`.
- **Status:** OPEN (partially fixed in device handler only).

### M2 — GitHub Actions pinned by mutable tag, not SHA (open from report-1, partially improved)

- **Evidence:** `.github/workflows/ci.yml` and `release.yml` use `actions/checkout@v6`, `actions/setup-node@v6`, `codecov/codecov-action@v5`, `docker/setup-buildx-action@v3`, `docker/build-push-action@v5`, `docker/login-action@v3`; `docs.yml` uses `actions/configure-pages@v6`, `upload-pages-artifact@v5`, `deploy-pages@v5`. Only `actions/setup-python@8d9ed9ac…` is SHA-pinned.
- **Risk:** `release.yml` runs with `contents: write`, `packages: write`, `id-token: write` and a `CODECOV_TOKEN`/`NPM_TOKEN`; a hijacked mutable tag on any of these actions runs in that privileged context (secret exfiltration, poisoned Docker/npm artifact).
- **Mitigations already present (good):** top-level `permissions: contents: read` with per-job elevation (`release.yml:28`), no `pull_request_target` anywhere, `pull_request` CI with `fail_ci_if_error: false` so fork PRs without the token don't break.
- **Suggested fix:** pin every third-party action to a full commit SHA with a `# vX` comment; add Dependabot `github-actions` ecosystem to keep them current.
- **Verification:** `rg 'uses: .*@(v[0-9]|main|master)' .github/workflows` returns no unwaived results.
- **Status:** OPEN (setup-python now SHA-pinned; rest still tagged).

### M3 — Docker image is not lockfile-strict and runs as root (open from report-1)

- **Evidence:** `Dockerfile` builder stage `RUN npm install --no-audit --no-fund` (not `npm ci`); runtime stage copies `package.json` but **not** `package-lock.json`, then `RUN npm install --omit=dev --no-audit --no-fund` — so runtime deps resolve fresh from the `^` ranges, not the audited lockfile. No `USER` directive → the process runs as root.
- **Risk:** the published image can drift from the tree that passed `npm audit` in `release.yml` (it may pull a *different* SDK than the one CI vetted — better or worse, non-deterministic); root + `--network host` (the documented run mode) widens blast radius if the Node process is compromised.
- **Suggested fix:** `COPY package.json package-lock.json ./` then `npm ci` (builder) and `npm ci --omit=dev` (runtime); add a non-root `USER node`; pin the base image by digest (`node:20-alpine@sha256:…`).
- **Verification:** `docker build -t ableton-mind:audit .`; `docker run --rm ableton-mind:audit id` shows non-root.
- **Status:** OPEN.

---

## MINOR

### m1 — Bridge connection/queue caps are incomplete (partially open from report-1 "no size limits")

- **Evidence:** `bridge.py:97` `self._call_queue = queue.Queue()` has no `maxsize`; `_serve` (`bridge.py:148-158`) spawns an unbounded daemon thread per `accept()` with no max-client cap. Max *frame* size (1 MiB) and per-connection synchronous processing **are** enforced (`bridge.py:201-208`), and each connection blocks on one in-flight request, so a single client cannot flood the queue.
- **Risk:** many simultaneous loopback connections → many threads and unbounded `_call_queue` growth (the 50 ms main-thread drain can lag) → memory/thread DoS. Loopback-only, so local attacker or runaway client only.
- **Suggested fix:** cap concurrent clients (reject/close beyond N), bound `_call_queue` with `maxsize` and reply `INTERNAL_ERROR` "server busy" when full.
- **Verification:** `npm run test:bridge` with N+1 connections and a flood of pipelined requests.
- **Status:** OPEN (frame cap done; client/queue caps not).

### m2 — Installer shells out with a `cp -R` string (open from report-1)

- **Evidence:** `scripts/install-remote-script.mjs:92` `execSync(`cp -R "${SRC}" "${target}"`, …)`. `SRC`/`target` derive from `import.meta.url` and `os.homedir()` (not external input), so injection risk is low, but quoting still breaks on paths containing `"`.
- **Suggested fix:** `fs.cpSync(SRC, target, { recursive: true })` (Node 20 native) — removes the shell entirely.
- **Verification:** installer run against a temp target path containing a quote.
- **Status:** OPEN.

### m3 — `uvx ruff` lint gate is unpinned (open from report-1)

- **Evidence:** `package.json:75-76` `uvx ruff check live/AbletonMind` with no version.
- **Risk:** lint results drift as ruff releases; a rule change can silently pass/fail CI differently over time.
- **Suggested fix:** `uvx --from ruff==<pinned> ruff check …`.
- **Status:** OPEN.

---

## NICE

### n1 — No dependency/advisory automation (open from report-1) — this is the root cause of the B1 surprise

- **Evidence:** no `.github/dependabot.yml`, no scheduled `npm audit`/SBOM job. The runtime tree silently went from 0 to 10 advisories between June and December with nothing to surface it until a manual audit.
- **Suggested fix:** Dependabot for `npm`, `github-actions`, and `docker`; a weekly CI job running `npm audit --omit=dev` (non-blocking, reports) in addition to the release-time hard gate; optional SBOM/provenance attestation on the Docker push.
- **Status:** OPEN.

---

## Confirmed good (verified present this pass — do not re-flag)

- **Bridge loopback default + remote gate:** `bridge.py:85-88` raises `ValueError` unless `allow_remote=True` for a non-loopback host; `_is_loopback_host` validates via `ipaddress` (`bridge.py:58-64`). report-1 M "no auth if bound remotely" is mitigated by default-deny.
- **Max frame bytes on both sides:** bridge `DEFAULT_MAX_FRAME_BYTES = 1_048_576` enforced in `_process_client_buffer`; TS client `DEFAULT_MAX_FRAME_BYTES` + `failConnection` (`src/live-client/tcp-client.ts:355-357,337-352`).
- **TS client caps:** `maxPendingRequests` default 128 with rejection (`tcp-client.ts:277-281`); reconnect backoff capped at 5 s (`tcp-client.ts:439-442`) — no overflow (`Math.min` guards `2 ** attempt`); `close()` aborts in-flight connect and rejects all pending. **PR #14 adds no new DoS/leak.**
- **Local LLM chat server is opt-in and loopback-hardened:** started only by `ableton-mind chat` (`entrypoint.ts:52`), binds `127.0.0.1` (`src/llm/server.ts:308`), rejects non-loopback via Host **and** Origin checks (`isLoopbackRequest`, `server.ts:54-63`, anti-DNS-rebind), body limit 5 MB (`readJsonBody`). `openBrowser`/`ollama` spawns use argv arrays (no shell), fixed command literals (`src/cli/chat.ts:19-35,55`).
- **No install-time code execution:** no `preinstall`/`postinstall`/`prepare` hooks; `prepublishOnly` is a gated check chain (`package.json:82`).
- **No `eval`/`exec`/`pickle`/`os.system`/`subprocess`/`__import__` anywhere in the Python bridge** (grep clean). `browser.py:_walk_path` walks the LiveAPI browser object tree by name — not filesystem paths. `system.py` opens a fixed `package.json` path, not user input.
- **Workflow least privilege + provenance:** `release.yml` top-level `contents: read`, per-job elevation only; npm publish uses `--provenance` with `id-token: write`; npm publish is manual-by-default and prerelease tags skipped; `npm audit --omit=dev` is a release gate.

## Not verified (blocked)

- Docker image not actually built/run (no `docker build` executed) — M3 is from static Dockerfile review.
- `npm audit fix` / SDK+zod bump not applied (read-only audit) — B1 fix path validated via `npm view` (SDK 1.32.3 available, zod latest 4.6.7) but not executed.
- Remote-bind rejection and automation NaN handling verified by reading code + a standalone `json.loads` repro; not exercised against a live Ableton instance or the full bridge test suite.
