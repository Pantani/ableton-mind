/**
 * `defineTool` — typed factory for an ableton-mind MCP tool.
 *
 * Centralizes:
 * - Zod input and output schemas.
 * - Async handler with injected `ctx` (bridge client + logger).
 * - Metadata (name, description, enabled).
 *
 * The server bootstrap (`src/server/index.ts`) consumes ToolDefinition[] and
 * registers each one with `@modelcontextprotocol/sdk`.
 */

import type { z } from "zod";

import type { ToolContext } from "./context.js";

/**
 * MCP tool annotations (hints) advertised to clients, aligned with the bridge
 * permission classes (contract §3/§7):
 * - reads → `readOnlyHint: true`
 * - deletes → `destructiveHint: true` (also triggers the delete-confirm flow)
 * - idempotent mutations → `idempotentHint: true`
 */
export interface ToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
}

/**
 * MCP content block a tool may emit *in addition* to its structured JSON
 * output. Mirrors the subset of the SDK `ContentBlock` union we support:
 * text and 8-bit image payloads (base64, e.g. `image/png`).
 */
export type ToolContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

/** Brand key that marks a {@link ToolResult} wrapper. */
const TOOL_RESULT_BRAND = "__abletonMindToolResult" as const;

/**
 * Optional wrapper a handler may return instead of the bare structured output.
 * Lets a tool attach binary MCP content (an image) that should NOT be inlined
 * into the structured JSON (keeping large base64 payloads out of the text
 * block). The server validates `.output` against the tool's `output` schema and
 * appends `.content` after the JSON text block.
 */
export interface ToolResult<TOutput> {
  readonly [TOOL_RESULT_BRAND]: true;
  /** Structured value validated against the tool's `output` schema. */
  output: TOutput;
  /** Extra MCP content blocks appended after the JSON text block. */
  content: ToolContentBlock[];
}

/** Build a {@link ToolResult} that carries extra MCP content (e.g. an image). */
export function withContent<TOutput>(
  output: TOutput,
  content: ToolContentBlock[],
): ToolResult<TOutput> {
  return { [TOOL_RESULT_BRAND]: true, output, content };
}

/** Type guard: is a handler return value a {@link ToolResult} wrapper? */
export function isToolResult(value: unknown): value is ToolResult<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Record<string, unknown>)[TOOL_RESULT_BRAND] === true
  );
}

/**
 * Minimum schema accepted as input/output: any ZodTypeAny.
 * We force `output` to be an object (z.object) to match the
 * `{ ok, verified, ... }` convention. But we accept ZodTypeAny in the type for flexibility.
 */
export interface ToolDefinition<
  TInput extends z.ZodTypeAny = z.ZodTypeAny,
  TOutput extends z.ZodTypeAny = z.ZodTypeAny,
> {
  /** MCP name visible to the LLM (snake_case). */
  name: string;
  /** Clear description so the LLM knows when to invoke. */
  description: string;
  /** Zod input schema. */
  input: TInput;
  /** Zod output schema. */
  output: TOutput;
  /**
   * Async handler. Receives Zod-validated input and a context with bridge
   * client. Return either the structured value (validated against `output`) or
   * a {@link ToolResult} wrapper that also carries extra MCP content (an image).
   */
  handler: (
    input: z.infer<TInput>,
    ctx: ToolContext,
  ) => Promise<z.infer<TOutput> | ToolResult<z.infer<TOutput>>>;
  /**
   * If `false`, tool is registered but marked as `disabled` in the manifest.
   * Phase 0: tools other than `play` may stay disabled.
   * Default: `true`.
   */
  enabled?: boolean;
  /**
   * MCP annotation hints. When `destructiveHint` is true the server enforces
   * the delete-confirmation flow (elicitation / `confirm: true`) before the
   * handler runs (contract §4/§7).
   */
  annotations?: ToolAnnotations;
}

/**
 * Identity function. Exists only to give autocomplete + type checking at the
 * call site without losing inference of `TInput` / `TOutput`.
 */
export function defineTool<TInput extends z.ZodTypeAny, TOutput extends z.ZodTypeAny>(
  def: ToolDefinition<TInput, TOutput>,
): ToolDefinition<TInput, TOutput> {
  return def;
}
