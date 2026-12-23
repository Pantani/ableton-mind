/**
 * Shared decode + traversal helpers for offline Ableton file inspection
 * (PLAN.md §4.22).
 *
 * `.als` (Live Set) and `.adv` (device preset) files are gzip-compressed XML.
 * This module centralizes:
 *  - gzip detection + bounded decompression (zip-bomb guard),
 *  - lenient XML parsing (`fast-xml-parser`),
 *  - a small defensive traversal toolkit so callers never throw on a missing
 *    node — the on-disk schema varies across Live versions, so every field is
 *    best-effort.
 *
 * Everything here is pure and offline: no network, no filesystem, no bridge.
 */

import { gunzipSync } from "node:zlib";

import { XMLParser, XMLValidator } from "fast-xml-parser";

/** Hard cap on the DECOMPRESSED size, to defuse gzip/zip bombs. */
export const MAX_DECOMPRESSED_BYTES = 64 * 1024 * 1024; // 64 MiB

/** Stable, typed error codes for offline inspection failures. */
export type OfflineErrorCode = "empty" | "not_gzip" | "too_large" | "parse_failed";

/**
 * Typed error for every offline-inspection failure. The server bootstrap
 * serializes thrown errors as `{ ok: false, error }`, so handlers simply throw
 * this; tests assert on `.code` / message.
 */
export class OfflineInspectError extends Error {
  readonly code: OfflineErrorCode;
  constructor(code: OfflineErrorCode, message: string) {
    super(message);
    this.name = "OfflineInspectError";
    this.code = code;
  }
}

/** A parsed XML node. Attribute keys are prefixed with `@_`. */
export type XmlNode = Record<string, unknown>;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  parseAttributeValue: false, // keep raw strings; callers coerce explicitly
  allowBooleanAttributes: true,
  // fast-xml-parser 5.x stopped decoding NUMERIC character references
  // (`&#38;` → `&`, `&#39;` → `'`) by default, unlike 4.x. Ableton writes those
  // into user-visible names, so without this a preset name like "A&#38;B" would
  // reach device_name (adv.ts) as escaped text. `htmlEntities` restores numeric
  // + named decoding; `parseAttributeValue` stays false so values like "001"
  // remain strings.
  htmlEntities: true,
  // Ableton XML is deep but not namespaced; defaults are fine otherwise.
});

/**
 * Detect gzip, enforce the decompressed-size cap, and parse the XML.
 * Never throws anything other than {@link OfflineInspectError}.
 */
export function decodeAbletonXml(buf: Buffer): XmlNode {
  if (!buf || buf.length === 0) {
    throw new OfflineInspectError("empty", "file is empty");
  }
  // gzip magic bytes: 0x1f 0x8b.
  if (buf.length < 2 || buf[0] !== 0x1f || buf[1] !== 0x8b) {
    throw new OfflineInspectError(
      "not_gzip",
      "not a gzip-compressed file (Ableton .als/.adv are gzipped XML)",
    );
  }

  let xml: Buffer;
  try {
    xml = gunzipSync(buf, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    // Node throws ERR_BUFFER_TOO_LARGE (a RangeError) when the inflated output
    // would exceed maxOutputLength.
    if (e?.code === "ERR_BUFFER_TOO_LARGE" || err instanceof RangeError) {
      throw new OfflineInspectError(
        "too_large",
        `decompressed size exceeds the ${MAX_DECOMPRESSED_BYTES}-byte limit`,
      );
    }
    throw new OfflineInspectError("parse_failed", `failed to gunzip: ${(err as Error).message}`);
  }

  const text = xml.toString("utf8");

  // `XMLParser.parse` does NOT validate: it returns `{}` for "not xml" and a
  // partial object for an unclosed document, which would otherwise be accepted
  // as a successful (but empty) parse. Validate well-formedness first so
  // malformed/unclosed input surfaces as a typed parse error rather than a
  // silent `ok:true, verified:true`.
  const validation = XMLValidator.validate(text, { allowBooleanAttributes: true });
  if (validation !== true) {
    const { msg, line, col } = validation.err;
    throw new OfflineInspectError(
      "parse_failed",
      `malformed XML: ${msg} (line ${line}, col ${col})`,
    );
  }

  try {
    const parsed = parser.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object") {
      throw new OfflineInspectError("parse_failed", "XML did not parse to an object");
    }
    return parsed as XmlNode;
  } catch (err) {
    if (err instanceof OfflineInspectError) throw err;
    throw new OfflineInspectError("parse_failed", `failed to parse XML: ${(err as Error).message}`);
  }
}

// ---------- defensive traversal --------------------------------------------

function isObj(x: unknown): x is XmlNode {
  return !!x && typeof x === "object" && !Array.isArray(x);
}

/** Normalize a node, an array of nodes, or undefined into an array. */
export function asArray<T = unknown>(x: unknown): T[] {
  if (x === undefined || x === null) return [];
  return (Array.isArray(x) ? x : [x]) as T[];
}

/** Read an attribute string (`@_<name>`) off a node, if present. */
export function attrStr(node: unknown, name: string): string | undefined {
  if (!isObj(node)) return undefined;
  const v = node[`@_${name}`];
  if (v === undefined || v === null) return undefined;
  return String(v);
}

/** Read an attribute coerced to a finite number, if present and numeric. */
export function attrNum(node: unknown, name: string): number | undefined {
  const s = attrStr(node, name);
  if (s === undefined) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Depth-first search for the first descendant node stored under key `name`.
 * Current-level keys are checked before descending. Returns the node object
 * (first element when the key holds an array), or undefined.
 */
export function findFirst(node: unknown, name: string): XmlNode | undefined {
  if (!isObj(node)) return undefined;
  const direct = node[name];
  if (direct !== undefined) {
    const first = Array.isArray(direct) ? direct[0] : direct;
    if (isObj(first)) return first;
  }
  for (const value of Object.values(node)) {
    for (const item of asArray(value)) {
      if (isObj(item)) {
        const found = findFirst(item, name);
        if (found) return found;
      }
    }
  }
  return undefined;
}

/**
 * Count how many descendant nodes are stored under any of the given keys.
 * Used for clip tallies where the exact nesting varies by Live version.
 */
export function countNodes(node: unknown, names: readonly string[]): number {
  if (!isObj(node)) return 0;
  let total = 0;
  for (const [key, value] of Object.entries(node)) {
    const items = asArray(value);
    if (names.includes(key)) total += items.filter(isObj).length;
    for (const item of items) {
      if (isObj(item)) total += countNodes(item, names);
    }
  }
  return total;
}
