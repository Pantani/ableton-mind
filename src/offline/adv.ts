/**
 * Offline `.adv` (Ableton device preset) inspection (PLAN.md §4.22).
 *
 * `inspectAdv(buf)` decodes the gzipped XML and extracts the device class and a
 * best-effort flat list of named parameter values. Live stores a preset's
 * parameters as nested nodes, most carrying a `<Manual Value="…"/>` child; we
 * harvest those. Schema varies across versions, so every field is optional and
 * extraction never throws on a missing node (decode failures DO throw).
 */

import { type XmlNode, attrStr, decodeAbletonXml, findFirst } from "./decode.js";

export interface AdvParameter {
  name: string;
  value?: string;
}

export interface AdvSummary {
  device_name?: string;
  device_class?: string;
  parameters: AdvParameter[];
  warnings: string[];
}

function isObj(x: unknown): x is XmlNode {
  return !!x && typeof x === "object" && !Array.isArray(x);
}

/**
 * Preset/container wrapper tags that are NOT device classes. Live nests a
 * device under one or more of these (`<GroupDevicePreset>`, `<Device>`, …);
 * returning a wrapper as the device class would be wrong and would suppress the
 * "could not determine device class" warning.
 */
const PRESET_WRAPPER_TAGS = new Set([
  "GroupDevicePreset",
  "AbletonDevicePreset",
  "Device",
  "DevicePresets",
  "BranchPresets",
  "BranchDevicePreset",
]);

/**
 * A device-bearing node carries an `@_Id` attribute — Live assigns one to every
 * device in a chain. Preset metadata tags (`UserName`, `LomId`, …) do not, so
 * requiring `@_Id` keeps the fallback from mistaking metadata for a device.
 */
function isDeviceNode(value: unknown): boolean {
  for (const item of Array.isArray(value) ? value : [value]) {
    if (isObj(item) && "@_Id" in item) return true;
  }
  return false;
}

/**
 * The device class is the XML tag directly under the preset's `Device`
 * wrapper (e.g. `Eq8`, `Compressor2`, `PluginDevice`). We first resolve the
 * device-bearing node (`Device` when present, else the preset root), then
 * return its first child that is an actual device — skipping attributes, the
 * known preset-wrapper tags, AND any non-device node (one without an `@_Id`, so
 * bare metadata like `<UserName/>` is never returned). If none is found (e.g. an
 * empty `<GroupDevicePreset/>` or a preset with only metadata), return
 * `undefined` so the caller reports the limitation rather than a wrong class.
 */
function readDeviceClass(root: XmlNode): string | undefined {
  const deviceWrapper = findFirst(root, "Device");
  const candidate = deviceWrapper ?? root;
  for (const key of Object.keys(candidate)) {
    if (key.startsWith("@_")) continue;
    if (PRESET_WRAPPER_TAGS.has(key)) continue;
    if (!isDeviceNode(candidate[key])) continue;
    return key;
  }
  return undefined;
}

/**
 * Recursively collect parameter-like nodes: any node that has a `Manual`
 * child carrying a `@_Value` attribute. The node's key is the parameter name.
 * Bounded by `max` to keep output sane on huge presets.
 */
function collectParameters(node: unknown, out: AdvParameter[], max: number): void {
  if (out.length >= max || !isObj(node)) return;
  for (const [key, value] of Object.entries(node)) {
    if (key.startsWith("@_")) continue;
    const children = Array.isArray(value) ? value : [value];
    for (const child of children) {
      if (!isObj(child)) continue;
      const manualVal = attrStr(child.Manual, "Value");
      if (manualVal !== undefined) {
        out.push({ name: key, value: manualVal });
        if (out.length >= max) return;
      }
      collectParameters(child, out, max);
      if (out.length >= max) return;
    }
  }
}

const MAX_PARAMETERS = 2000;

/**
 * Parse a `.adv` buffer into a best-effort device-preset summary. Throws
 * `OfflineInspectError` only on decode failure.
 */
export function inspectAdv(buf: Buffer): AdvSummary {
  const root = decodeAbletonXml(buf);
  const warnings: string[] = [];

  const ableton = findFirst(root, "Ableton") ?? root;

  const device_class = readDeviceClass(ableton);
  if (!device_class) warnings.push("could not determine device class");

  // A preset may carry a user-visible name in UserName.
  const device_name = attrStr(findFirst(ableton, "UserName"), "Value") || undefined;

  const parameters: AdvParameter[] = [];
  collectParameters(ableton, parameters, MAX_PARAMETERS);
  if (parameters.length === 0) warnings.push("no parameters parsed");
  if (parameters.length >= MAX_PARAMETERS) {
    warnings.push(`parameter list truncated at ${MAX_PARAMETERS}`);
  }

  return {
    ...(device_name !== undefined ? { device_name } : {}),
    ...(device_class !== undefined ? { device_class } : {}),
    parameters,
    warnings,
  };
}
