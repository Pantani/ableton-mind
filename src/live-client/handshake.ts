/**
 * `system.hello` handshake — first message on the connection.
 *
 * Contract in `_workspace/contracts/phase0-methods.md` §1 and
 * `_workspace/contracts/cycle-a-safety.md` §2/§6/§7.
 * The bridge does not respond to any other method until it receives hello, and
 * (Cycle A) requires a valid `auth_token` unless auth is bypassed.
 */

import { z } from "zod";

import { logger } from "../utils/logger.js";
import { PACKAGE_VERSION } from "../version.js";
import { type BridgeConfig, isNoAuth, loadBridgeConfig } from "./bridge-config.js";
import type { TcpJsonRpcClient } from "./tcp-client.js";

export const helloParamsSchema = z.object({
  client: z.string(),
  version: z.string(),
  /** Cycle A: shared secret proving this connection may mutate the set. */
  auth_token: z.string().optional(),
});
export type HelloParams = z.infer<typeof helloParamsSchema>;

export const helloResultSchema = z.object({
  bridge: z.string(),
  version: z.string(),
  live_version: z.string(),
  python_version: z.string(),
  protocol_version: z.string(),
  // Cycle A additive fields. Treated as optional-with-defaults for
  // forward/backward compatibility with 0.1 bridges (contract §7).
  capabilities: z.array(z.string()).default([]),
  read_only: z.boolean().default(false),
  permissions: z.array(z.string()).default([]),
});
export type HelloResult = z.infer<typeof helloResultSchema>;

/** TS client version published in the handshake. Stays in sync with package.json. */
export const TS_CLIENT_VERSION = PACKAGE_VERSION;

/** Expected protocol version (Cycle A bumped 0.1 → 0.2). */
export const EXPECTED_PROTOCOL_VERSION = "0.2";

/**
 * Capabilities Cycle B expects the bridge to advertise (additive within 0.2).
 * Used for a log-only sanity check — never throws (contract §7: "optionally
 * assert the new capabilities are present (log only)").
 */
export const EXPECTED_CAPABILITIES = [
  "expected_rev",
  "idempotency",
  "jobs",
  "undo_excluded",
] as const;

export class ProtocolMismatchError extends Error {
  public readonly expected: string;
  public readonly received: string;

  constructor(expected: string, received: string) {
    super(`bridge protocol_version mismatch: expected ${expected}, got ${received}`);
    this.name = "ProtocolMismatchError";
    this.expected = expected;
    this.received = received;
  }
}

export interface HandshakeOptions {
  /** Skip loading the config / sending a token (headless bridge, NO_AUTH). */
  noAuth?: boolean;
  /** Pre-loaded config (tests). Takes precedence over `loadConfig`. */
  config?: BridgeConfig;
  /** Config loader override (tests). */
  loadConfig?: (options?: { env?: NodeJS.ProcessEnv }) => Promise<BridgeConfig>;
  /** Env override (tests). */
  env?: NodeJS.ProcessEnv;
}

/**
 * Runs the handshake. Reads the bridge config to attach `auth_token` (unless
 * bypassed), validates the result with Zod, logs a banner with versions and
 * the advertised safety posture. Does NOT fail on protocol_version mismatch
 * (warn only), as before.
 */
export async function performHandshake(
  client: TcpJsonRpcClient,
  params: HelloParams = { client: "ableton-mind/ts", version: TS_CLIENT_VERSION },
  options: HandshakeOptions = {},
): Promise<HelloResult> {
  const env = options.env ?? process.env;
  const skipAuth = options.noAuth ?? isNoAuth(env);

  let authToken = params.auth_token;
  if (authToken === undefined && !skipAuth) {
    const config = options.config ?? (await (options.loadConfig ?? loadBridgeConfig)({ env }));
    authToken = config.secret;
  }

  const effectiveParams = authToken !== undefined ? { ...params, auth_token: authToken } : params;

  const raw = await client.call("system.hello", effectiveParams);
  const parseResult = helloResultSchema.safeParse(raw);
  if (!parseResult.success) {
    throw new Error(`invalid system.hello response: ${parseResult.error.message}`);
  }
  const result = parseResult.data;

  logger.info("handshake ok", {
    bridge: result.bridge,
    bridge_version: result.version,
    live_version: result.live_version,
    python_version: result.python_version,
    protocol_version: result.protocol_version,
    capabilities: result.capabilities,
    read_only: result.read_only,
    permissions: result.permissions,
  });

  if (result.protocol_version !== EXPECTED_PROTOCOL_VERSION) {
    logger.warn("protocol_version mismatch", {
      expected: EXPECTED_PROTOCOL_VERSION,
      received: result.protocol_version,
    });
  }

  // Cycle B: log-only check that the concurrency/integrity capabilities are
  // advertised. Missing ones just mean the guard/idempotency/job features are
  // unavailable; omitting expectedRev/operationId still works against any bridge.
  const missing = EXPECTED_CAPABILITIES.filter((c) => !result.capabilities.includes(c));
  if (missing.length > 0) {
    logger.warn("bridge missing Cycle B capabilities", { missing });
  }

  return result;
}
