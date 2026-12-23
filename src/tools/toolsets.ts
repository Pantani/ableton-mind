/**
 * Toolset metadata + resolution — DEPENDENCY-FREE.
 *
 * This module imports no tool modules. It owns the toolset enum and the pure
 * name→toolset membership table, so a tool (e.g. `list_prompts`) can resolve the
 * active selection WITHOUT importing the aggregating registry in
 * `src/tools/index.ts`. Importing the registry from a tool would form the cycle
 *   index.ts → prompts.ts → index.ts
 * that dependency-cruiser's `no-circular` rule rejects at error severity.
 *
 * `src/tools/index.ts` builds the concrete tool-object registry on top of
 * `TOOL_TOOLSETS` and asserts the two stay in sync at load time, so the name
 * table here can never silently drift from the real tool set.
 */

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

/**
 * Authoritative tool-name → toolset membership. The single source of truth for
 * which toolset each tool belongs to; `src/tools/index.ts` pairs the concrete
 * tool objects against this table and fails fast on any mismatch.
 */
export const TOOL_TOOLSETS: Readonly<Record<string, Toolset>> = {
  // meta / always-on: discovery + background-job polling.
  list_prompts: "meta",
  list_resources: "meta",
  job_status: "meta",
  job_cancel: "meta",
  // core: transport
  play: "core",
  stop: "core",
  set_tempo: "core",
  // core: track
  track_list: "core",
  track_get_info: "core",
  track_create: "core",
  track_upsert: "core",
  track_set_name: "core",
  track_set_volume: "core",
  // core: clip
  create_midi_clip: "core",
  clip_add_notes: "core",
  clip_fire: "core",
  clip_stop: "core",
  clip_set_name: "core",
  clip_set_loop: "core",
  clip_set_envelope: "core",
  // core: scene
  scene_fire: "core",
  // core: introspection
  session_get_info: "core",
  session_link_status: "core",
  session_snapshot: "core",
  session_diff: "core",
  render_preview: "core",
  // core: browser
  browser_get_categories: "core",
  browser_load_item: "core",
  // core: device
  device_get_parameters: "core",
  device_set_parameter: "core",
  device_inspect_patcher: "core",
  device_inspect_plugin: "core",
  // arrange: arrangement / automation
  arrangement_add_automation_point: "arrange",
  // create: recipes
  list_recipes: "create",
  apply_recipe: "create",
  // create: generators
  gen_euclid: "create",
  gen_progression: "create",
  gen_voiceled_melody: "create",
  gen_walking_bass: "create",
  transform_notes: "create",
  // create: notation
  clip_write_notation: "create",
  clip_read_notation: "create",
  // offline: .als/.adv inspection (no running Live needed)
  offline_inspect_als: "offline",
  offline_inspect_adv: "offline",
  // audio: loudness (LUFS) + spectrogram preview of an audio file
  audio_analyze: "audio",
  audio_spectrogram: "audio",
  // perform: Push
  push_set_pad_color: "perform",
  push_set_button_led: "perform",
  push_set_mode: "perform",
};

export function isToolset(name: string): name is Toolset {
  return (ALL_TOOLSETS as readonly string[]).includes(name);
}

export interface ActiveToolsets {
  /** The toolsets that are active (selected ∪ always-on), or all when unset. */
  active: Toolset[];
  /** Normalized names that matched no known toolset. */
  unknown: string[];
  /** `all` when the env was unset/empty; `subset` when a selection applied. */
  mode: "all" | "subset";
}

/**
 * Resolve which toolsets are active from an `ABLETON_MIND_TOOLSETS` value.
 * Pure: no logging or I/O — callers log `active`/`unknown`.
 *
 *   - unset / empty → every toolset is active (`mode: "all"`).
 *   - set → only the named toolsets plus the always-on `meta` set
 *     (trimmed/lowercased; unknown names reported in `unknown`).
 */
export function resolveActiveToolsets(
  raw: string | undefined = process.env.ABLETON_MIND_TOOLSETS,
): ActiveToolsets {
  const trimmed = (raw ?? "").trim();
  if (trimmed === "") {
    return { active: [...ALL_TOOLSETS], unknown: [], mode: "all" };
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
  return { active: [...active], unknown, mode: "subset" };
}

/**
 * The tool NAMES enabled under an `ABLETON_MIND_TOOLSETS` value. Dependency-free
 * counterpart to `resolveEnabledTools().tools.map(t => t.name)` (src/tools/index.ts)
 * for callers that must not import the registry.
 */
export function resolveEnabledToolNames(
  raw: string | undefined = process.env.ABLETON_MIND_TOOLSETS,
): string[] {
  const { active, mode } = resolveActiveToolsets(raw);
  if (mode === "all") return Object.keys(TOOL_TOOLSETS);
  const activeSet = new Set(active);
  return Object.keys(TOOL_TOOLSETS).filter((name) => activeSet.has(TOOL_TOOLSETS[name] as Toolset));
}
