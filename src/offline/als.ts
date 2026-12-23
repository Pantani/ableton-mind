/**
 * Offline `.als` (Ableton Live Set) inspection (PLAN.md §4.22).
 *
 * `inspectAls(buf)` decodes the gzipped XML and extracts a best-effort summary
 * (version, tempo, time signature, tracks, devices, clip counts, scene count).
 * The on-disk schema differs across Live 10/11/12, so every field is optional
 * and extraction is defensive: a missing node yields `undefined` + a warning,
 * never a throw. (Decode-level failures DO throw `OfflineInspectError`.)
 */

import {
  type XmlNode,
  asArray,
  attrNum,
  attrStr,
  countNodes,
  decodeAbletonXml,
  findFirst,
} from "./decode.js";

export type TrackKind = "midi" | "audio" | "group" | "return" | "master";

export interface AlsDevice {
  name: string;
  class?: string;
}

export interface AlsTrack {
  index: number;
  name?: string;
  kind: TrackKind;
  devices: AlsDevice[];
  clip_count?: number;
}

export interface AlsSummary {
  live_version?: string;
  tempo?: number;
  time_signature?: string;
  tracks: AlsTrack[];
  scene_count?: number;
  warnings: string[];
}

const CLIP_NODE_NAMES = ["MidiClip", "AudioClip"] as const;

/** Track container key -> kind. Order defines a stable track `index`. */
const TRACK_KEYS: ReadonlyArray<[string, TrackKind]> = [
  ["MidiTrack", "midi"],
  ["AudioTrack", "audio"],
  ["GroupTrack", "group"],
  ["ReturnTrack", "return"],
];

function readTrackName(trackNode: XmlNode): string | undefined {
  const nameNode = findFirst(trackNode, "Name");
  if (!nameNode) return undefined;
  const effective = attrStr(nameNode.EffectiveName, "Value");
  const user = attrStr(nameNode.UserName, "Value");
  const chosen = (effective && effective.length > 0 ? effective : undefined) ?? (user || undefined);
  return chosen;
}

/**
 * Collect devices from a track's device chain. In the Live schema a device's
 * XML tag name IS its class (e.g. `Eq8`, `Compressor2`, `PluginDevice`); a
 * user rename lives in `UserName`. We scan the first `Devices` container.
 */
function readDevices(trackNode: XmlNode, warnings: string[]): AlsDevice[] {
  const devicesNode = findFirst(trackNode, "Devices");
  if (!devicesNode) return [];
  const out: AlsDevice[] = [];
  for (const [key, value] of Object.entries(devicesNode)) {
    if (key.startsWith("@_")) continue; // attribute, not a device
    for (const dev of asArray<XmlNode>(value)) {
      if (!dev || typeof dev !== "object") continue;
      const userName = attrStr(findFirst(dev, "UserName"), "Value");
      const name = userName && userName.length > 0 ? userName : key;
      out.push({ name, class: key });
    }
  }
  if (out.length === 0) warnings.push("no devices parsed for a track");
  return out;
}

function readTimeSignature(scope: XmlNode | undefined): string | undefined {
  if (!scope) return undefined;
  // Live stores time signature a few ways; search for Numerator/Denominator
  // value attributes within the master-track scope.
  const num = attrNum(findFirst(scope, "Numerator"), "Value");
  const den = attrNum(findFirst(scope, "Denominator"), "Value");
  if (num === undefined && den === undefined) return undefined;
  return `${num ?? "?"}/${den ?? "?"}`;
}

/**
 * Parse a `.als` buffer into a best-effort summary. Throws
 * `OfflineInspectError` only on decode failure; parsing of a decoded document
 * never throws.
 */
export function inspectAls(buf: Buffer): AlsSummary {
  const root = decodeAbletonXml(buf);
  const warnings: string[] = [];

  const ableton = findFirst(root, "Ableton") ?? root;
  const live_version =
    attrStr(ableton, "Creator") ??
    attrStr(ableton, "MajorVersion") ??
    attrStr(ableton, "MinorVersion");
  if (!live_version) warnings.push("could not determine Live version");

  const liveSet = findFirst(ableton, "LiveSet") ?? ableton;

  // Tempo + time signature live on the master track.
  const masterNode = findFirst(liveSet, "MasterTrack");
  const tempoNode = findFirst(masterNode ?? liveSet, "Tempo");
  const tempo = attrNum(tempoNode?.Manual, "Value") ?? attrNum(tempoNode, "Value");
  if (tempo === undefined) warnings.push("could not determine tempo");

  const time_signature = readTimeSignature(masterNode ?? liveSet);
  if (!time_signature) warnings.push("could not determine time signature");

  // Tracks.
  const tracksContainer = findFirst(liveSet, "Tracks");
  const tracks: AlsTrack[] = [];
  let index = 0;
  if (tracksContainer) {
    for (const [key, kind] of TRACK_KEYS) {
      for (const trackNode of asArray<XmlNode>(tracksContainer[key])) {
        if (!trackNode || typeof trackNode !== "object") continue;
        tracks.push({
          index: index++,
          name: readTrackName(trackNode),
          kind,
          devices: readDevices(trackNode, warnings),
          clip_count: countNodes(trackNode, CLIP_NODE_NAMES),
        });
      }
    }
  } else {
    warnings.push("no Tracks container found");
  }

  // Master track as a synthetic last entry, when present.
  if (masterNode) {
    tracks.push({
      index: index++,
      name: readTrackName(masterNode) ?? "Master",
      kind: "master",
      devices: readDevices(masterNode, warnings),
    });
  }

  // Scenes.
  const scenesContainer = findFirst(liveSet, "Scenes");
  const scene_count = scenesContainer
    ? asArray(scenesContainer.Scene).filter((s) => s && typeof s === "object").length
    : undefined;
  if (scene_count === undefined) warnings.push("could not determine scene count");

  return {
    ...(live_version !== undefined ? { live_version } : {}),
    ...(tempo !== undefined ? { tempo } : {}),
    ...(time_signature !== undefined ? { time_signature } : {}),
    tracks,
    ...(scene_count !== undefined ? { scene_count } : {}),
    warnings,
  };
}
