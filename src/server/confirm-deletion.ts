/**
 * Delete confirmation (Cycle A — Safety, contract §4/§7).
 *
 * Destructive tools must obtain a human confirmation before touching the
 * bridge. The preferred path is MCP **elicitation**: we ask the connected
 * client to confirm, naming what will be deleted. Clients that do not advertise
 * elicitation fall back to an explicit `confirm: true` tool argument. On
 * confirmation we mint a fresh `_confirm_token` (opaque proof the server ran
 * the confirmation); the bridge strips it from params before parsing.
 *
 * This module is transport-agnostic and fully unit-testable: the MCP SDK access
 * is wrapped behind {@link ElicitationCapability} (built in `_mcp-internals`).
 */

import { randomUUID } from "node:crypto";

/** JSON-schema-ish payload the elicitation form requests from the client. */
export interface ElicitRequestedSchema {
  type: "object";
  properties: Record<string, unknown>;
  required?: string[];
}

export interface ElicitParams {
  message: string;
  requestedSchema: ElicitRequestedSchema;
}

export interface ElicitResult {
  action: "accept" | "decline" | "cancel";
  content?: Record<string, unknown>;
}

/** Abstraction over the MCP server's elicitation surface. */
export interface ElicitationCapability {
  /** True when the connected MCP client advertised elicitation support. */
  supported: boolean;
  elicit: (params: ElicitParams) => Promise<ElicitResult>;
}

/** No elicitation support and no `confirm: true` — the caller must opt in. */
export class DeleteConfirmationRequiredError extends Error {
  public readonly code = "DELETE_CONFIRMATION_REQUIRED";

  constructor(message: string) {
    super(message);
    this.name = "DeleteConfirmationRequiredError";
  }
}

/** The user saw the confirmation prompt and declined/cancelled it. */
export class DeleteConfirmationDeclinedError extends Error {
  public readonly code = "DELETE_CONFIRMATION_DECLINED";

  constructor(message: string) {
    super(message);
    this.name = "DeleteConfirmationDeclinedError";
  }
}

export interface ConfirmDeletionArgs {
  /** Elicitation surface, or `null` when no MCP server is available. */
  cap: ElicitationCapability | null;
  /** Tool name, for error messages. */
  toolName: string;
  /** Human-readable description of what will be deleted. */
  summary: string;
  /** Fallback explicit confirmation when elicitation is unavailable. */
  confirmArg?: boolean;
  /** Token factory (test seam). */
  generateToken?: () => string;
}

/**
 * Resolves a delete confirmation into a fresh `_confirm_token`, or throws.
 *
 * - Elicitation supported → prompt; `accept` (with `confirm !== false`) mints a
 *   token, anything else throws {@link DeleteConfirmationDeclinedError}.
 * - Not supported → `confirm: true` mints a token; otherwise
 *   {@link DeleteConfirmationRequiredError}.
 */
export async function confirmDeletion(args: ConfirmDeletionArgs): Promise<string> {
  const mint = args.generateToken ?? randomUUID;

  if (args.cap?.supported) {
    const result = await args.cap.elicit({
      message: `Confirm deletion: ${args.summary}. This removes it from the current Live set (reversible only via Ableton's own undo).`,
      requestedSchema: {
        type: "object",
        properties: {
          confirm: {
            type: "boolean",
            title: "Confirm deletion",
            description: `Delete ${args.summary}?`,
          },
        },
        required: ["confirm"],
      },
    });

    if (result.action === "accept" && result.content?.confirm !== false) {
      return mint();
    }
    throw new DeleteConfirmationDeclinedError(
      `Deletion not confirmed for ${args.toolName} (${args.summary}); client responded "${result.action}".`,
    );
  }

  if (args.confirmArg === true) {
    return mint();
  }
  throw new DeleteConfirmationRequiredError(
    `${args.toolName} deletes ${args.summary}. This MCP client cannot show a confirmation dialog; re-run with confirm: true to proceed.`,
  );
}

/** Builds a short human summary of a delete target from its arguments. */
export function describeDeletionTarget(toolName: string, args: Record<string, unknown>): string {
  const interestingKeys = [
    "name",
    "scene_index",
    "track_index",
    "clip_slot_index",
    "device_index",
    "index",
  ];
  const parts = interestingKeys
    .filter((key) => args[key] !== undefined)
    .map((key) => `${key}=${String(args[key])}`);
  const target = parts.length > 0 ? parts.join(", ") : "the requested target";
  return `${toolName} (${target})`;
}
