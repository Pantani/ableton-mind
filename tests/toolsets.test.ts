/**
 * Cycle C — opt-in toolset gating via ABLETON_MIND_TOOLSETS.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  ALL_TOOLSETS,
  ALWAYS_ON_TOOLSETS,
  TOOL_REGISTRY,
  allTools,
  resolveEnabledTools,
} from "../src/tools/index.js";

function names(tools: { name: string }[]): string[] {
  return tools.map((t) => t.name);
}

describe("toolset registry", () => {
  it("assigns every tool exactly one known toolset", () => {
    expect(TOOL_REGISTRY).toHaveLength(allTools.length);
    for (const entry of TOOL_REGISTRY) {
      expect(ALL_TOOLSETS).toContain(entry.toolset);
      expect(typeof entry.tool.name).toBe("string");
    }
    // Tool names are unique across the registry.
    const all = names(allTools);
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("resolveEnabledTools", () => {
  // `resolveEnabledTools(undefined)` falls back to `process.env.ABLETON_MIND_TOOLSETS`
  // via its default parameter. Stub that var ABSENT so the "unset" test does not
  // depend on the developer's shell exporting a selection.
  const ENV_KEY = "ABLETON_MIND_TOOLSETS";
  let savedEnv: string | undefined;
  beforeEach(() => {
    savedEnv = process.env[ENV_KEY];
    delete process.env[ENV_KEY];
  });
  afterEach(() => {
    if (savedEnv === undefined) delete process.env[ENV_KEY];
    else process.env[ENV_KEY] = savedEnv;
  });

  it("loads ALL tools when unset", () => {
    const r = resolveEnabledTools(undefined);
    expect(r.mode).toBe("all");
    expect(r.tools).toHaveLength(allTools.length);
    expect(names(r.tools).sort()).toEqual(names(allTools).sort());
  });

  it("treats empty/whitespace as unset (backward-compatible)", () => {
    expect(resolveEnabledTools("").mode).toBe("all");
    expect(resolveEnabledTools("   ").tools).toHaveLength(allTools.length);
  });

  it("loads only the named toolset plus always-on meta", () => {
    const r = resolveEnabledTools("create");
    expect(r.mode).toBe("subset");
    const got = names(r.tools);
    // create members present
    expect(got).toContain("gen_euclid");
    expect(got).toContain("clip_write_notation");
    expect(got).toContain("transform_notes");
    // always-on meta present
    expect(got).toContain("list_prompts");
    expect(got).toContain("job_status");
    // core excluded
    expect(got).not.toContain("play");
    expect(got).not.toContain("create_midi_clip");
    expect(r.active).toContain("create");
    for (const on of ALWAYS_ON_TOOLSETS) expect(r.active).toContain(on);
  });

  it("normalizes/trims names and reports unknowns", () => {
    const r = resolveEnabledTools("  Create , bogus ,PERFORM");
    expect(r.unknown).toEqual(["bogus"]);
    const got = names(r.tools);
    expect(got).toContain("gen_euclid"); // create
    expect(got).toContain("push_set_mode"); // perform
    expect(got).not.toContain("play"); // core excluded
  });

  it("falls back to only always-on when all names are unknown", () => {
    const r = resolveEnabledTools("nope,zzz");
    expect(r.mode).toBe("subset");
    expect(r.unknown).toEqual(["nope", "zzz"]);
    const got = names(r.tools);
    expect(got).toContain("list_prompts");
    expect(got).toContain("job_cancel");
    expect(got).not.toContain("play");
    expect(got).not.toContain("gen_euclid");
  });
});
