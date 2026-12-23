/**
 * Cycle A — delete confirmation + tool annotations.
 *
 * Covers the `confirmDeletion` helper (elicitation accept/decline, confirm:true
 * fallback, no-capability error) and the `registerTool` integration that wires
 * it for destructive tools, using a fake MCP server (no real SDK transport).
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  DeleteConfirmationDeclinedError,
  DeleteConfirmationRequiredError,
  type ElicitParams,
  type ElicitResult,
  type ElicitationCapability,
  confirmDeletion,
  describeDeletionTarget,
} from "../src/server/confirm-deletion.js";
import { createToolContext } from "../src/server/context.js";
import { defineTool } from "../src/server/define-tool.js";
import { registerTool } from "../src/server/index.js";
import { allTools } from "../src/tools/index.js";

// ---------------------------------------------------------------------------
// confirmDeletion unit
// ---------------------------------------------------------------------------

function cap(
  supported: boolean,
  elicit: (p: ElicitParams) => Promise<ElicitResult>,
): ElicitationCapability {
  return { supported, elicit };
}

describe("confirmDeletion", () => {
  it("elicitation accept → mints a token (happy path)", async () => {
    const elicit = vi.fn(async () => ({ action: "accept" as const, content: { confirm: true } }));
    const token = await confirmDeletion({
      cap: cap(true, elicit),
      toolName: "track_delete",
      summary: "track_delete (index=1)",
      generateToken: () => "tok-1",
    });
    expect(token).toBe("tok-1");
    expect(elicit).toHaveBeenCalledOnce();
    // Names what will be deleted in the prompt.
    expect(elicit.mock.calls[0][0].message).toContain("track_delete (index=1)");
  });

  it("elicitation decline → throws DeleteConfirmationDeclinedError", async () => {
    await expect(
      confirmDeletion({
        cap: cap(true, async () => ({ action: "decline" })),
        toolName: "track_delete",
        summary: "track_delete (index=1)",
      }),
    ).rejects.toBeInstanceOf(DeleteConfirmationDeclinedError);
  });

  it("elicitation accept with confirm:false → declined", async () => {
    await expect(
      confirmDeletion({
        cap: cap(true, async () => ({ action: "accept", content: { confirm: false } })),
        toolName: "track_delete",
        summary: "track_delete (index=1)",
      }),
    ).rejects.toBeInstanceOf(DeleteConfirmationDeclinedError);
  });

  it("no elicitation + confirm:true → mints a token (fallback)", async () => {
    const token = await confirmDeletion({
      cap: null,
      toolName: "track_delete",
      summary: "track_delete (index=1)",
      confirmArg: true,
      generateToken: () => "tok-2",
    });
    expect(token).toBe("tok-2");
  });

  it("no elicitation + no confirm → DeleteConfirmationRequiredError", async () => {
    await expect(
      confirmDeletion({
        cap: cap(false, async () => ({ action: "accept" })),
        toolName: "track_delete",
        summary: "track_delete (index=1)",
      }),
    ).rejects.toBeInstanceOf(DeleteConfirmationRequiredError);
  });
});

describe("describeDeletionTarget", () => {
  it("names identifying args", () => {
    expect(describeDeletionTarget("track_delete", { index: 3, extra: "x" })).toBe(
      "track_delete (index=3)",
    );
  });
  it("falls back when no identifying args are present", () => {
    expect(describeDeletionTarget("clear_all", {})).toBe("clear_all (the requested target)");
  });
});

// ---------------------------------------------------------------------------
// registerTool integration (fake MCP server)
// ---------------------------------------------------------------------------

interface CapturedTool {
  name: string;
  description: string;
  shape: Record<string, unknown>;
  annotations: unknown;
  callback: (rawInput: unknown) => Promise<{ isError?: boolean; content: Array<{ text: string }> }>;
}

function fakeServer(options: {
  elicitation?: boolean;
  elicit?: (p: ElicitParams) => Promise<ElicitResult>;
}): { server: McpServer; captured: CapturedTool[]; elicit: ReturnType<typeof vi.fn> } {
  const captured: CapturedTool[] = [];
  const elicit = vi.fn(options.elicit ?? (async () => ({ action: "accept" as const })));
  const underlying = {
    getClientCapabilities: () => (options.elicitation ? { elicitation: {} } : {}),
    elicitInput: elicit,
  };
  const server = {
    server: underlying,
    tool: (
      name: string,
      description: string,
      shape: Record<string, unknown>,
      annotations: unknown,
      callback: CapturedTool["callback"],
    ) => {
      captured.push({ name, description, shape, annotations, callback });
    },
  } as unknown as McpServer;
  return { server, captured, elicit };
}

const deleteTool = defineTool({
  name: "track_delete",
  description: "Delete a track by index.",
  input: z.object({
    index: z.number().int().nonnegative(),
    _confirm_token: z.string().optional(),
  }),
  output: z.object({ ok: z.literal(true), deleted: z.literal(true) }),
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  handler: async (input, ctx) => {
    await ctx.bridge.call("track.delete", {
      index: input.index,
      _confirm_token: input._confirm_token,
    });
    return { ok: true as const, deleted: true as const };
  },
});

function bridgeSpy(): { ctx: ReturnType<typeof createToolContext>; calls: unknown[] } {
  const calls: unknown[] = [];
  const ctx = createToolContext({
    call: async (_method: string, params?: unknown) => {
      calls.push(params);
      return {};
    },
  });
  return { ctx, calls };
}

describe("registerTool annotations + delete flow", () => {
  it("forwards annotations and augments the shape with `confirm` for destructive tools", () => {
    const { server, captured } = fakeServer({ elicitation: false });
    const { ctx } = bridgeSpy();
    registerTool(server, deleteTool, ctx);

    expect(captured).toHaveLength(1);
    expect(captured[0].annotations).toMatchObject({ destructiveHint: true });
    expect(Object.keys(captured[0].shape)).toContain("confirm");
    expect(Object.keys(captured[0].shape)).toContain("index");
  });

  it("does not add `confirm` to non-destructive tools", () => {
    const readTool = defineTool({
      name: "track_list",
      description: "list",
      input: z.object({ x: z.number().optional() }),
      output: z.object({ ok: z.literal(true) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      handler: async () => ({ ok: true as const }),
    });
    const { server, captured } = fakeServer({ elicitation: false });
    const { ctx } = bridgeSpy();
    registerTool(server, readTool, ctx);
    expect(Object.keys(captured[0].shape)).not.toContain("confirm");
  });

  it("elicitation happy path: confirms and passes a _confirm_token to the bridge", async () => {
    const { server, captured, elicit } = fakeServer({
      elicitation: true,
      elicit: async () => ({ action: "accept", content: { confirm: true } }),
    });
    const { ctx, calls } = bridgeSpy();
    registerTool(server, deleteTool, ctx);

    const res = await captured[0].callback({ index: 2 });
    expect(res.isError).toBeFalsy();
    expect(elicit).toHaveBeenCalledOnce();
    expect(calls).toHaveLength(1);
    const params = calls[0] as { index: number; _confirm_token: string };
    expect(params.index).toBe(2);
    expect(typeof params._confirm_token).toBe("string");
    expect(params._confirm_token.length).toBeGreaterThan(0);
  });

  it("fallback: confirm:true succeeds when the client lacks elicitation", async () => {
    const { server, captured } = fakeServer({ elicitation: false });
    const { ctx, calls } = bridgeSpy();
    registerTool(server, deleteTool, ctx);

    const res = await captured[0].callback({ index: 5, confirm: true });
    expect(res.isError).toBeFalsy();
    const params = calls[0] as { index: number; _confirm_token: string };
    expect(params.index).toBe(5);
    expect(typeof params._confirm_token).toBe("string");
  });

  it("no capability + no confirm → error telling the user to pass confirm:true", async () => {
    const { server, captured } = fakeServer({ elicitation: false });
    const { ctx, calls } = bridgeSpy();
    registerTool(server, deleteTool, ctx);

    const res = await captured[0].callback({ index: 7 });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain("confirm: true");
    expect(calls).toHaveLength(0); // bridge never called
  });

  it("elicitation decline → error, bridge never called", async () => {
    const { server, captured } = fakeServer({
      elicitation: true,
      elicit: async () => ({ action: "decline" }),
    });
    const { ctx, calls } = bridgeSpy();
    registerTool(server, deleteTool, ctx);

    const res = await captured[0].callback({ index: 9 });
    expect(res.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Annotations present on every registered tool
// ---------------------------------------------------------------------------

describe("tool annotations coverage", () => {
  it("every tool declares the three annotation hints", () => {
    for (const tool of allTools) {
      expect(tool.annotations, `missing annotations: ${tool.name}`).toBeDefined();
      const a = tool.annotations as Record<string, unknown>;
      expect(typeof a.readOnlyHint, tool.name).toBe("boolean");
      expect(typeof a.destructiveHint, tool.name).toBe("boolean");
      expect(typeof a.idempotentHint, tool.name).toBe("boolean");
    }
  });

  it("read-only tools set readOnlyHint:true and are not destructive", () => {
    const reads = [
      "track_list",
      "track_get_info",
      "session_get_info",
      "session_link_status",
      "browser_get_categories",
      "device_get_parameters",
      "device_inspect_patcher",
      "device_inspect_plugin",
      "session_snapshot",
      "session_diff",
      "render_preview",
      "list_recipes",
      "list_prompts",
      "list_resources",
    ];
    const byName = new Map(allTools.map((t) => [t.name, t.annotations]));
    for (const name of reads) {
      expect(byName.get(name), name).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    }
  });

  it("mutating tools set readOnlyHint:false", () => {
    const mutating = ["play", "set_tempo", "track_create", "create_midi_clip", "apply_recipe"];
    const byName = new Map(allTools.map((t) => [t.name, t.annotations]));
    for (const name of mutating) {
      expect(byName.get(name), name).toMatchObject({ readOnlyHint: false });
    }
  });

  it("no current tool is destructive (no delete tools shipped yet)", () => {
    const destructive = allTools.filter(
      (t) => (t.annotations as { destructiveHint?: boolean } | undefined)?.destructiveHint,
    );
    expect(destructive.map((t) => t.name)).toEqual([]);
  });
});
