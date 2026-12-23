/**
 * Bridge config reader (Cycle A — Safety, contract §1/§7).
 *
 * The Python bridge owns `~/.ableton-mind/bridge.json` and creates it on first
 * launch with a random `secret` plus the effective `read_only` / `permissions`
 * posture. The TS server only READS this file: it needs the `secret` to send
 * `auth_token` in `system.hello` (contract §2), and surfaces `read_only` /
 * `permissions` for diagnostics.
 *
 * The path is overridable via `ABLETON_MIND_BRIDGE_CONFIG`. When
 * `ABLETON_MIND_NO_AUTH=1` the bridge runs with auth bypassed, so we never
 * return a secret and never require the file to exist.
 */

import { constants as fsConstants } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** What the server needs from the bridge config file. */
export interface BridgeConfig {
  /** Shared secret for per-connection auth. Omitted when NO_AUTH is set. */
  secret?: string;
  /** Effective read-only posture advertised by the bridge. */
  readOnly: boolean;
  /** Granted permission classes advertised by the bridge. */
  permissions: string[];
}

export const BRIDGE_CONFIG_PATH_ENV = "ABLETON_MIND_BRIDGE_CONFIG";
export const NO_AUTH_ENV = "ABLETON_MIND_NO_AUTH";

const DEFAULT_POLL_ATTEMPTS = 5;
const DEFAULT_POLL_INTERVAL_MS = 200;

/** Resolves the config file path: env override, else `~/.ableton-mind/bridge.json`. */
export function resolveBridgeConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  const override = env[BRIDGE_CONFIG_PATH_ENV];
  if (override && override.trim() !== "") return override;
  return join(homedir(), ".ableton-mind", "bridge.json");
}

/** True when the operator asked to bypass auth entirely. */
export function isNoAuth(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[NO_AUTH_ENV] === "1";
}

/** Raised when auth is required but the config file is absent (actionable, contract §2). */
export class BridgeConfigMissingError extends Error {
  public readonly path: string;

  constructor(path: string) {
    super(
      `ableton-mind bridge config not found at ${path}. Start Ableton Live with the AbletonMind control surface so the bridge can create its config, or set ${NO_AUTH_ENV}=1 to connect without authentication.`,
    );
    this.name = "BridgeConfigMissingError";
    this.path = path;
  }
}

export interface LoadBridgeConfigOptions {
  env?: NodeJS.ProcessEnv;
  /** Explicit path override (otherwise resolved from env/default). */
  path?: string;
  /** How many times to check for the file before failing. Default 5. */
  pollAttempts?: number;
  /** Delay between existence checks, in ms. Default 200. */
  pollIntervalMs?: number;
  // ---- test seams ----
  readFileImpl?: (path: string) => Promise<string>;
  existsImpl?: (path: string) => Promise<boolean>;
  sleepImpl?: (ms: number) => Promise<void>;
}

function defaultExists(path: string): Promise<boolean> {
  return access(path, fsConstants.R_OK).then(
    () => true,
    () => false,
  );
}

function defaultReadFile(path: string): Promise<string> {
  return readFile(path, "utf8");
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseBridgeConfig(text: string, noAuth: boolean): BridgeConfig {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = undefined;
  }
  const obj = data && typeof data === "object" ? (data as Record<string, unknown>) : {};

  const secretRaw = obj.secret;
  const secret = typeof secretRaw === "string" && secretRaw.length > 0 ? secretRaw : undefined;
  const readOnly = obj.read_only === true;
  const permissions = Array.isArray(obj.permissions)
    ? obj.permissions.filter((p): p is string => typeof p === "string")
    : [];

  return { secret: noAuth ? undefined : secret, readOnly, permissions };
}

/**
 * Reads the bridge config. Polls briefly for the file (the bridge writes it on
 * startup, which may lag the first TCP connect). When auth is bypassed, a
 * missing file is fine and permissive defaults are returned; otherwise a
 * missing file raises {@link BridgeConfigMissingError}.
 */
export async function loadBridgeConfig(
  options: LoadBridgeConfigOptions = {},
): Promise<BridgeConfig> {
  const env = options.env ?? process.env;
  const path = options.path ?? resolveBridgeConfigPath(env);
  const noAuth = isNoAuth(env);
  const exists = options.existsImpl ?? defaultExists;
  const read = options.readFileImpl ?? defaultReadFile;
  const sleep = options.sleepImpl ?? defaultSleep;
  const attempts = Math.max(1, options.pollAttempts ?? (noAuth ? 1 : DEFAULT_POLL_ATTEMPTS));
  const intervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await exists(path)) {
      return parseBridgeConfig(await read(path), noAuth);
    }
    if (attempt < attempts - 1) await sleep(intervalMs);
  }

  if (noAuth) {
    return { secret: undefined, readOnly: false, permissions: [] };
  }
  throw new BridgeConfigMissingError(path);
}
