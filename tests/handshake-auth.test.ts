/**
 * Cycle A — handshake auth + additive hello fields.
 * Uses a fake client with a `call` stub — no real network.
 */

import { describe, expect, it, vi } from "vitest";

import type { BridgeConfig } from "../src/live-client/bridge-config.js";
import {
  EXPECTED_PROTOCOL_VERSION,
  type HelloParams,
  performHandshake,
} from "../src/live-client/handshake.js";
import type { TcpJsonRpcClient } from "../src/live-client/tcp-client.js";

const FULL_RESULT = {
  bridge: "ableton-mind/python",
  version: "0.1.1",
  live_version: "12.0",
  python_version: "3.11.0",
  protocol_version: "0.2",
  capabilities: ["auth", "permissions", "delete_confirmation"],
  read_only: false,
  permissions: ["transport", "edit", "files", "delete"],
};

function fakeClient(onCall: (method: string, params: unknown) => unknown): {
  client: TcpJsonRpcClient;
  calls: Array<{ method: string; params: unknown }>;
} {
  const calls: Array<{ method: string; params: unknown }> = [];
  const client = {
    call: async (method: string, params?: unknown) => {
      calls.push({ method, params });
      return onCall(method, params);
    },
  } as unknown as TcpJsonRpcClient;
  return { client, calls };
}

const config = (secret?: string): BridgeConfig => ({
  secret,
  readOnly: false,
  permissions: ["transport", "edit", "files", "delete"],
});

describe("performHandshake auth", () => {
  it("sends auth_token from the loaded config", async () => {
    const { client, calls } = fakeClient(() => FULL_RESULT);

    const result = await performHandshake(client, undefined, {
      config: config("secret-123"),
      env: {},
    });

    expect(calls).toHaveLength(1);
    const params = calls[0].params as HelloParams;
    expect(params.auth_token).toBe("secret-123");
    expect(params.client).toBe("ableton-mind/ts");
    expect(result.protocol_version).toBe(EXPECTED_PROTOCOL_VERSION);
  });

  it("uses the injected loadConfig when no config is passed", async () => {
    const { client, calls } = fakeClient(() => FULL_RESULT);
    const loadConfig = vi.fn(async () => config("from-loader"));

    await performHandshake(client, undefined, { loadConfig, env: {} });

    expect(loadConfig).toHaveBeenCalledOnce();
    expect((calls[0].params as HelloParams).auth_token).toBe("from-loader");
  });

  it("sends no token under NO_AUTH and does not load config", async () => {
    const { client, calls } = fakeClient(() => FULL_RESULT);
    const loadConfig = vi.fn(async () => config("should-not-be-used"));

    await performHandshake(client, undefined, {
      loadConfig,
      env: { ABLETON_MIND_NO_AUTH: "1" },
    });

    expect(loadConfig).not.toHaveBeenCalled();
    expect((calls[0].params as HelloParams).auth_token).toBeUndefined();
  });

  it("omits auth_token when the config has no secret", async () => {
    const { client, calls } = fakeClient(() => FULL_RESULT);
    await performHandshake(client, undefined, { config: config(undefined), env: {} });
    expect((calls[0].params as HelloParams).auth_token).toBeUndefined();
  });
});

describe("performHandshake result parsing", () => {
  it("parses the additive capabilities/read_only/permissions fields", async () => {
    const { client } = fakeClient(() => FULL_RESULT);
    const result = await performHandshake(client, undefined, {
      config: config("s"),
      env: {},
    });
    expect(result.capabilities).toEqual(["auth", "permissions", "delete_confirmation"]);
    expect(result.read_only).toBe(false);
    expect(result.permissions).toEqual(["transport", "edit", "files", "delete"]);
  });

  it("defaults the additive fields for a 0.1-style result (forward compat)", async () => {
    const legacy = {
      bridge: "ableton-mind/python",
      version: "0.1.0",
      live_version: "11.0",
      python_version: "3.7.0",
      protocol_version: "0.1",
    };
    const { client } = fakeClient(() => legacy);

    const result = await performHandshake(client, undefined, { noAuth: true, env: {} });

    expect(result.capabilities).toEqual([]);
    expect(result.read_only).toBe(false);
    expect(result.permissions).toEqual([]);
    // Mismatch stays a warning, not a throw.
    expect(result.protocol_version).toBe("0.1");
  });

  it("rejects a malformed hello result", async () => {
    const { client } = fakeClient(() => ({ bridge: "x" }));
    await expect(performHandshake(client, undefined, { noAuth: true, env: {} })).rejects.toThrow(
      /invalid system.hello response/,
    );
  });
});
