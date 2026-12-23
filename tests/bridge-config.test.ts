/**
 * Cycle A — bridge config reader tests.
 * No real filesystem: `exists`/`read` are injected seams.
 */

import { describe, expect, it, vi } from "vitest";

import {
  BridgeConfigMissingError,
  loadBridgeConfig,
  resolveBridgeConfigPath,
} from "../src/live-client/bridge-config.js";

const CONFIG_JSON = JSON.stringify({
  version: 1,
  secret: "a".repeat(64),
  read_only: false,
  permissions: ["transport", "edit", "files", "delete"],
  audit: false,
});

describe("resolveBridgeConfigPath", () => {
  it("honors the env override", () => {
    expect(resolveBridgeConfigPath({ ABLETON_MIND_BRIDGE_CONFIG: "/tmp/custom.json" })).toBe(
      "/tmp/custom.json",
    );
  });

  it("falls back to ~/.ableton-mind/bridge.json", () => {
    const p = resolveBridgeConfigPath({});
    expect(p.endsWith("/.ableton-mind/bridge.json")).toBe(true);
  });
});

describe("loadBridgeConfig", () => {
  it("reads secret, read_only and permissions from the file", async () => {
    const existsImpl = vi.fn(async () => true);
    const readFileImpl = vi.fn(async () => CONFIG_JSON);

    const config = await loadBridgeConfig({
      env: {},
      path: "/fake/bridge.json",
      existsImpl,
      readFileImpl,
    });

    expect(config.secret).toBe("a".repeat(64));
    expect(config.readOnly).toBe(false);
    expect(config.permissions).toEqual(["transport", "edit", "files", "delete"]);
    expect(readFileImpl).toHaveBeenCalledWith("/fake/bridge.json");
  });

  it("reflects read_only=true from the file", async () => {
    const config = await loadBridgeConfig({
      env: {},
      path: "/fake/bridge.json",
      existsImpl: async () => true,
      readFileImpl: async () => JSON.stringify({ read_only: true, permissions: [], secret: "s" }),
    });
    expect(config.readOnly).toBe(true);
  });

  it("NO_AUTH bypass: never returns a secret even when the file has one", async () => {
    const config = await loadBridgeConfig({
      env: { ABLETON_MIND_NO_AUTH: "1" },
      path: "/fake/bridge.json",
      existsImpl: async () => true,
      readFileImpl: async () => CONFIG_JSON,
    });
    expect(config.secret).toBeUndefined();
    // Non-secret fields still read through.
    expect(config.permissions).toEqual(["transport", "edit", "files", "delete"]);
  });

  it("NO_AUTH bypass: missing file returns permissive defaults (no throw)", async () => {
    const config = await loadBridgeConfig({
      env: { ABLETON_MIND_NO_AUTH: "1" },
      path: "/missing/bridge.json",
      existsImpl: async () => false,
      readFileImpl: async () => {
        throw new Error("should not read");
      },
    });
    expect(config).toEqual({ secret: undefined, readOnly: false, permissions: [] });
  });

  it("polls then throws an actionable error when the file is absent and auth is required", async () => {
    const existsImpl = vi.fn(async () => false);
    const sleepImpl = vi.fn(async () => {});

    await expect(
      loadBridgeConfig({
        env: {},
        path: "/missing/bridge.json",
        existsImpl,
        sleepImpl,
        pollAttempts: 3,
        pollIntervalMs: 5,
      }),
    ).rejects.toBeInstanceOf(BridgeConfigMissingError);

    expect(existsImpl).toHaveBeenCalledTimes(3);
    expect(sleepImpl).toHaveBeenCalledTimes(2); // no sleep after the final attempt
  });

  it("succeeds on a later poll once the bridge writes the file", async () => {
    let attempts = 0;
    const existsImpl = vi.fn(async () => {
      attempts += 1;
      return attempts >= 2;
    });

    const config = await loadBridgeConfig({
      env: {},
      path: "/fake/bridge.json",
      existsImpl,
      readFileImpl: async () => CONFIG_JSON,
      sleepImpl: async () => {},
      pollAttempts: 4,
      pollIntervalMs: 0,
    });

    expect(config.secret).toBe("a".repeat(64));
    expect(existsImpl).toHaveBeenCalledTimes(2);
  });
});
