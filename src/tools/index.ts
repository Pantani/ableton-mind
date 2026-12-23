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

/** All valid toolset names. */
export const ALL_TOOLSETS = [
  "core",
  "arrange",
  "create",
  "mix",
  "racks",
  "modulation",
  "offline",
  "audio",
  "perform",
  "midimap",
  "meta",
] as const;

export type Toolset = (typeof ALL_TOOLSETS)[number];

/** Toolsets that always load, even when a subset is selected. */
export const ALWAYS_ON_TOOLSETS: readonly Toolset[] = ["meta"];

export interface ToolsetEntry {
  tool: ToolDefinition;
  toolset: Toolset;
}

// `tool` is typed `unknown` here so concrete `ToolDefinition<Zod…>` values
// assign without the generic-variance clash; `toolset` stays checked against
// `Toolset` to catch typos. The whole array is then widened once below.
const registry: { tool: unknown; toolset: Toolset }[] = [
  // meta / always-on: discovery + background-job polling.
  { tool: listPromptsTool, toolset: "meta" },
  { tool: listResourcesTool, toolset: "meta" },
  { tool: jobStatusTool, toolset: "meta" },
  { tool: jobCancelTool, toolset: "meta" },
  // core: transport
  { tool: playTool, toolset: "core" },
  { tool: stopTool, toolset: "core" },
  { tool: setTempoTool, toolset: "core" },
  // core: track
  { tool: trackListTool, toolset: "core" },
  { tool: trackGetInfoTool, toolset: "core" },
  { tool: trackCreateTool, toolset: "core" },
  { tool: trackUpsertTool, toolset: "core" },
  { tool: trackSetNameTool, toolset: "core" },
  { tool: trackSetVolumeTool, toolset: "core" },
  // core: clip
  { tool: createMidiClipTool, toolset: "core" },
  { tool: clipAddNotesTool, toolset: "core" },
  { tool: clipFireTool, toolset: "core" },
  { tool: clipStopTool, toolset: "core" },
  { tool: clipSetNameTool, toolset: "core" },
  { tool: clipSetLoopTool, toolset: "core" },
  { tool: clipSetEnvelopeTool, toolset: "core" },
  // core: scene
  { tool: sceneFireTool, toolset: "core" },
  // core: introspection
  { tool: sessionGetInfoTool, toolset: "core" },
  { tool: sessionLinkStatusTool, toolset: "core" },
  { tool: sessionSnapshotTool, toolset: "core" },
  { tool: sessionDiffTool, toolset: "core" },
  { tool: renderPreviewTool, toolset: "core" },
  // core: browser
  { tool: browserGetCategoriesTool, toolset: "core" },
  { tool: browserLoadItemTool, toolset: "core" },
  // core: device
  { tool: deviceGetParametersTool, toolset: "core" },
  { tool: deviceSetParameterTool, toolset: "core" },
  { tool: deviceInspectPatcherTool, toolset: "core" },
  { tool: deviceInspectPluginTool, toolset: "core" },
  // arrange: arrangement / automation
  { tool: arrangementAddAutomationPointTool, toolset: "arrange" },
  // create: recipes
  { tool: listRecipesTool, toolset: "create" },
  { tool: applyRecipeTool, toolset: "create" },
  // create: generators
  { tool: genEuclidTool, toolset: "create" },
  { tool: genProgressionTool, toolset: "create" },
  { tool: genVoiceledMelodyTool, toolset: "create" },
  { tool: genWalkingBassTool, toolset: "create" },
  { tool: transformNotesTool, toolset: "create" },
  // create: notation
  { tool: clipWriteNotationTool, toolset: "create" },
  { tool: clipReadNotationTool, toolset: "create" },
  // offline: .als/.adv inspection (no running Live needed)
  { tool: offlineInspectAlsTool, toolset: "offline" },
  { tool: offlineInspectAdvTool, toolset: "offline" },
  // audio: loudness (LUFS) + spectrogram preview of an audio file
  { tool: audioAnalyzeTool, toolset: "audio" },
  { tool: audioSpectrogramTool, toolset: "audio" },
  // perform: Push
  { tool: pushSetPadColorTool, toolset: "perform" },
  { tool: pushSetButtonLedTool, toolset: "perform" },
  { tool: pushSetModeTool, toolset: "perform" },
];

/** Full registry with each tool's toolset. */
export const TOOL_REGISTRY = registry as unknown as ToolsetEntry[];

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

function isToolset(name: string): name is Toolset {
  return (ALL_TOOLSETS as readonly string[]).includes(name);
}

/**
 * Resolves which tools to load from an `ABLETON_MIND_TOOLSETS` value.
 * Pure: performs no logging or I/O — the caller logs `active`/`unknown`.
 */
export function resolveEnabledTools(
  raw: string | undefined = process.env.ABLETON_MIND_TOOLSETS,
): ToolsetResolution {
  const trimmed = (raw ?? "").trim();
  if (trimmed === "") {
    return { tools: allTools, active: [...ALL_TOOLSETS], unknown: [], mode: "all" };
  }

  const names = trimmed
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);

  const selected = new Set<Toolset>();
  const unknown: string[] = [];
  for (const name of names) {
    if (isToolset(name)) selected.add(name);
    else unknown.push(name);
  }

  const active = new Set<Toolset>([...selected, ...ALWAYS_ON_TOOLSETS]);
  const tools = TOOL_REGISTRY.filter((e) => active.has(e.toolset)).map((e) => e.tool);
  return { tools, active: [...active], unknown, mode: "subset" };
}
