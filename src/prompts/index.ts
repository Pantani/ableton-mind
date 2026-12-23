/**
 * MCP Prompts registry (ADR-0010).
 *
 * Prompts are pre-canned templates that the MCP client (Claude Desktop, Cursor, etc.)
 * exposes to the user via a menu. Each prompt accepts typed arguments and renders
 * a first message that guides the LLM to use the server's tools.
 */

import type { z } from "zod";

import { arrangementPrompt } from "./arrangement.js";
import { genreTrackPrompt } from "./genre-track.js";
import { mixChainPrompt } from "./mix-chain.js";
import { soundDesignPrompt } from "./sound-design.js";
import { vocalChainPrompt } from "./vocal-chain.js";

export interface PromptArgument {
  name: string;
  description: string;
  required: boolean;
}

export interface PromptMessage {
  role: "user" | "assistant";
  content: { type: "text"; text: string };
}

export interface PromptResult {
  messages: PromptMessage[];
}

export interface PromptDefinition {
  name: string;
  description: string;
  arguments: PromptArgument[];
  /** Zod schema mirroring arguments — used for validation in the MCP handler. */
  argsSchema: z.ZodTypeAny;
  handler: (args: Record<string, string | undefined>) => PromptResult;
}

export { arrangementPrompt, genreTrackPrompt, mixChainPrompt, soundDesignPrompt, vocalChainPrompt };

export const allPrompts: PromptDefinition[] = [
  genreTrackPrompt,
  mixChainPrompt,
  arrangementPrompt,
  soundDesignPrompt,
  vocalChainPrompt,
];

/**
 * Static map of the tools each prompt's guidance directs the client to call.
 * Used to gate prompts against the active toolset selection: a prompt whose
 * required tools are not all registered would steer the client toward tools
 * that don't exist, so it is not offered. Keys are prompt names; values are
 * tool `name`s (see `src/tools/index.ts`).
 */
export const PROMPT_REQUIRED_TOOLS: Record<string, readonly string[]> = {
  create_genre_track: [
    "set_tempo",
    "list_recipes",
    "apply_recipe",
    "session_snapshot",
    "session_diff",
    "device_get_parameters",
  ],
  build_mix_chain: [
    "list_recipes",
    "apply_recipe",
    "device_get_parameters",
    "device_set_parameter",
  ],
  build_arrangement: ["set_tempo", "create_midi_clip", "apply_recipe", "clip_set_envelope"],
  sound_design_session: [
    "browser_load_item",
    "device_get_parameters",
    "device_set_parameter",
    "create_midi_clip",
    "clip_add_notes",
    "clip_fire",
    "session_snapshot",
    "session_diff",
  ],
  process_vocal_take: [
    "apply_recipe",
    "track_set_volume",
    "track_get_info",
    "session_snapshot",
    "session_diff",
  ],
};

/**
 * Selects the prompts whose required tools are ALL present in `enabledToolNames`
 * (the tools registered under the active toolset selection). A prompt with no
 * declared dependencies is always kept. Returns a new array, order preserved.
 */
export function selectPrompts(
  prompts: readonly PromptDefinition[],
  enabledToolNames: Iterable<string>,
): PromptDefinition[] {
  const enabled = new Set(enabledToolNames);
  return prompts.filter((p) => {
    const required = PROMPT_REQUIRED_TOOLS[p.name] ?? [];
    return required.every((t) => enabled.has(t));
  });
}

/** Lookup by name — used by the `list_prompts` tool. */
export function loadPrompt(name: string): PromptDefinition | null {
  return allPrompts.find((p) => p.name === name) ?? null;
}
