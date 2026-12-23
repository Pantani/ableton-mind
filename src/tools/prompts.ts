/**
 * MCP tool `list_prompts` — fallback discovery when the MCP client doesn't
 * expose prompts natively.
 */

import { z } from "zod";

import { allPrompts, selectPrompts } from "../prompts/index.js";
import { defineTool } from "../server/define-tool.js";
import { resolveEnabledToolNames } from "./toolsets.js";

const inputSchema = z.object({});

const promptMetaSchema = z.object({
  name: z.string(),
  description: z.string(),
  arguments: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      required: z.boolean(),
    }),
  ),
});

const outputSchema = z.object({
  ok: z.literal(true),
  verified: z.literal(true),
  prompts: z.array(promptMetaSchema),
  total: z.number().int().nonnegative(),
});

export const listPromptsTool = defineTool({
  name: "list_prompts",
  description:
    "Read-only list of MCP prompts bundled with the server for clients that do not expose prompt discovery natively. Use when the user asks what workflows are available; returns prompt names, descriptions, arguments, and total count.",
  input: inputSchema,
  output: outputSchema,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  handler: async () => {
    // Mirror the native-prompt gating (src/index.ts): only advertise prompts
    // whose required tools are all registered under the active toolset selection
    // (ABLETON_MIND_TOOLSETS). Otherwise this fallback-discovery tool would steer
    // clients toward prompts the server never registered. With the env unset,
    // every tool loads and all prompts are offered (backward-compatible). Uses
    // the dependency-free name resolver so this tool does not import the registry
    // (which would form a tool → registry → tool cycle; see ./toolsets.ts).
    const prompts = selectPrompts(allPrompts, resolveEnabledToolNames());
    return {
      ok: true as const,
      verified: true as const,
      prompts: prompts.map((p) => ({
        name: p.name,
        description: p.description,
        arguments: p.arguments,
      })),
      total: prompts.length,
    };
  },
});
