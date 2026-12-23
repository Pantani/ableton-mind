/**
 * MCP tools registry + opt-in toolsets (Cycle C §4).
 *
 * Every tool is assigned a **toolset**. The env var `ABLETON_MIND_TOOLSETS`
 * (comma-separated) selects which toolsets load:
 *   - unset (or empty) → load ALL tools (today's behavior, backward-compatible).
 *   - set → load only the named toolsets, plus the always-on `meta` set
 *     (discovery + job polling). Names are trimmed/lowercased; unknown names
 *     are ignored (reported in `unknown`).
 *
 * `allTools` remains the full registry so the DXT manifest↔registry validation
 * and existing imports keep working.
 */

import type { ToolDefinition } from "../server/define-tool.js";

import { TOOL_TOOLSETS, type Toolset, resolveActiveToolsets } from "./toolsets.js";

import { arrangementAddAutomationPointTool } from "./arrangement.js";
import { audioAnalyzeTool, audioSpectrogramTool } from "./audio.js";
import { browserGetCategoriesTool, browserLoadItemTool } from "./browser.js";
import {
  clipAddNotesTool,
  clipFireTool,
  clipSetEnvelopeTool,
  clipSetLoopTool,
  clipSetNameTool,
  clipStopTool,
  createMidiClipTool,
} from "./clip.js";
import {
  deviceGetParametersTool,
  deviceInspectPatcherTool,
  deviceInspectPluginTool,
  deviceSetParameterTool,
} from "./device.js";
import {
  genEuclidTool,
  genProgressionTool,
  genVoiceledMelodyTool,
  genWalkingBassTool,
  transformNotesTool,
} from "./generators.js";
import { jobCancelTool, jobStatusTool } from "./jobs.js";
import { clipReadNotationTool, clipWriteNotationTool } from "./notation.js";
import { offlineInspectAdvTool, offlineInspectAlsTool } from "./offline.js";
import { renderPreviewTool, sessionDiffTool, sessionSnapshotTool } from "./preview.js";
import { listPromptsTool } from "./prompts.js";
import { pushSetButtonLedTool, pushSetModeTool, pushSetPadColorTool } from "./push.js";
import { applyRecipeTool, listRecipesTool } from "./recipe.js";
import { listResourcesTool } from "./resources.js";
import { sceneFireTool } from "./scene.js";
import { sessionLinkStatusTool } from "./session-link.js";
import { sessionGetInfoTool } from "./session.js";
import {
  trackCreateTool,
  trackGetInfoTool,
  trackListTool,
  trackSetNameTool,
  trackSetVolumeTool,
  trackUpsertTool,
} from "./track.js";
import { playTool, setTempoTool, stopTool } from "./transport.js";

export {
  applyRecipeTool,
  arrangementAddAutomationPointTool,
  audioAnalyzeTool,
  audioSpectrogramTool,
  offlineInspectAdvTool,
  offlineInspectAlsTool,
  listRecipesTool,
  listPromptsTool,
  listResourcesTool,
  pushSetButtonLedTool,
  pushSetModeTool,
  pushSetPadColorTool,
  renderPreviewTool,
  sessionDiffTool,
  sessionSnapshotTool,
  browserGetCategoriesTool,
  browserLoadItemTool,
  clipAddNotesTool,
  clipFireTool,
  clipSetEnvelopeTool,
  clipSetLoopTool,
  clipSetNameTool,
  clipStopTool,
  createMidiClipTool,
  deviceGetParametersTool,
  deviceInspectPatcherTool,
  deviceInspectPluginTool,
  deviceSetParameterTool,
  genEuclidTool,
  genProgressionTool,
  genVoiceledMelodyTool,
  genWalkingBassTool,
  transformNotesTool,
  clipReadNotationTool,
  clipWriteNotationTool,
  jobCancelTool,
  jobStatusTool,
  playTool,
  sceneFireTool,
  sessionGetInfoTool,
  sessionLinkStatusTool,
  setTempoTool,
  stopTool,
  trackCreateTool,
  trackGetInfoTool,
  trackListTool,
  trackSetNameTool,
  trackSetVolumeTool,
  trackUpsertTool,
};

// ---------- toolsets ---------------------------------------------------------

// Toolset names, the always-on set and the membership table live in the
// dependency-free `./toolsets.js` so a tool (e.g. list_prompts) can resolve the
// active selection without importing this registry (which would form a
// tool → registry → tool cycle). Re-exported here for backward-compatible
// importers.
export { ALL_TOOLSETS, ALWAYS_ON_TOOLSETS } from "./toolsets.js";
export type { Toolset } from "./toolsets.js";

export interface ToolsetEntry {
  tool: ToolDefinition;
  toolset: Toolset;
}

// Every registered tool object. The toolset of each is looked up by name from
// `TOOL_TOOLSETS` (the dependency-free source of truth), and the two are
// cross-checked below so neither can silently drift from the other.
// `unknown` sidesteps the generic-variance clash between concrete
// `ToolDefinition<Zod…>` values; the array is widened once in `allTools`.
const ALL_TOOL_OBJECTS: unknown[] = [
  // meta / always-on: discovery + background-job polling.
  listPromptsTool,
  listResourcesTool,
  jobStatusTool,
  jobCancelTool,
  // core: transport
  playTool,
  stopTool,
  setTempoTool,
  // core: track
  trackListTool,
  trackGetInfoTool,
  trackCreateTool,
  trackUpsertTool,
  trackSetNameTool,
  trackSetVolumeTool,
  // core: clip
  createMidiClipTool,
  clipAddNotesTool,
  clipFireTool,
  clipStopTool,
  clipSetNameTool,
  clipSetLoopTool,
  clipSetEnvelopeTool,
  // core: scene
  sceneFireTool,
  // core: introspection
  sessionGetInfoTool,
  sessionLinkStatusTool,
  sessionSnapshotTool,
  sessionDiffTool,
  renderPreviewTool,
  // core: browser
  browserGetCategoriesTool,
  browserLoadItemTool,
  // core: device
  deviceGetParametersTool,
  deviceSetParameterTool,
  deviceInspectPatcherTool,
  deviceInspectPluginTool,
  // arrange: arrangement / automation
  arrangementAddAutomationPointTool,
  // create: recipes
  listRecipesTool,
  applyRecipeTool,
  // create: generators
  genEuclidTool,
  genProgressionTool,
  genVoiceledMelodyTool,
  genWalkingBassTool,
  transformNotesTool,
  // create: notation
  clipWriteNotationTool,
  clipReadNotationTool,
  // offline: .als/.adv inspection (no running Live needed)
  offlineInspectAlsTool,
  offlineInspectAdvTool,
  // audio: loudness (LUFS) + spectrogram preview of an audio file
  audioAnalyzeTool,
  audioSpectrogramTool,
  // perform: Push
  pushSetPadColorTool,
  pushSetButtonLedTool,
  pushSetModeTool,
];

/**
 * Full registry pairing each tool object with its toolset. Built from
 * `TOOL_TOOLSETS`, with a two-way drift guard: every registered tool must have
 * a toolset entry, and every entry must name a registered tool. A mismatch
 * throws at module load so it surfaces in tests, never at request time.
 */
export const TOOL_REGISTRY: ToolsetEntry[] = (() => {
  const tools = ALL_TOOL_OBJECTS as ToolDefinition[];
  const seen = new Set<string>();
  const entries = tools.map((tool) => {
    const toolset = TOOL_TOOLSETS[tool.name];
    if (toolset === undefined) {
      throw new Error(`tool "${tool.name}" has no toolset entry in TOOL_TOOLSETS`);
    }
    seen.add(tool.name);
    return { tool, toolset };
  });
  const orphans = Object.keys(TOOL_TOOLSETS).filter((name) => !seen.has(name));
  if (orphans.length > 0) {
    throw new Error(`TOOL_TOOLSETS names unregistered tools: ${orphans.join(", ")}`);
  }
  return entries;
})();

/** The full tool list (every toolset). Backward-compatible export. */
export const allTools: ToolDefinition[] = TOOL_REGISTRY.map((e) => e.tool);

export interface ToolsetResolution {
  /** Tools to register. */
  tools: ToolDefinition[];
  /** The toolsets that are active (selected ∪ always-on), or all when unset. */
  active: Toolset[];
  /** Normalized names that matched no known toolset. */
  unknown: string[];
  /** `all` when the env was unset/empty; `subset` when a selection applied. */
  mode: "all" | "subset";
}

/**
 * Resolves which tool OBJECTS to load from an `ABLETON_MIND_TOOLSETS` value.
 * Delegates the pure toolset math to `resolveActiveToolsets` and filters the
 * registry; the caller logs `active`/`unknown`.
 */
export function resolveEnabledTools(
  raw: string | undefined = process.env.ABLETON_MIND_TOOLSETS,
): ToolsetResolution {
  const { active, unknown, mode } = resolveActiveToolsets(raw);
  if (mode === "all") {
    return { tools: allTools, active, unknown, mode };
  }
  const activeSet = new Set<Toolset>(active);
  const tools = TOOL_REGISTRY.filter((e) => activeSet.has(e.toolset)).map((e) => e.tool);
  return { tools, active, unknown, mode };
}
