/**
 * MCP tools for OFFLINE inspection of Ableton files (PLAN.md §4.22).
 *
 * `offline_inspect_als` and `offline_inspect_adv` read a `.als` / `.adv` file
 * directly from disk — no running Live, no bridge, no network — and return a
 * best-effort structured summary. Both are read-only and idempotent.
 *
 * Safety: the path is resolved and verified to be an existing regular file; the
 * extension must match the tool; the DECOMPRESSED size is capped (see
 * `decode.ts`) to defuse zip bombs. Decode/parse failures surface as a typed
 * `OfflineInspectError`, which the server serializes to `{ ok: false, error }`.
 *
 * Intended toolset: `offline` (the orchestrator registers OFFLINE_TOOLS in
 * src/tools/index.ts — this file does NOT touch the registry).
 */

import { Buffer } from "node:buffer";
import { constants, closeSync, fstatSync, openSync, readSync } from "node:fs";
import { extname, resolve } from "node:path";

import { z } from "zod";

import { type AdvSummary, inspectAdv } from "../offline/adv.js";
import { type AlsSummary, inspectAls } from "../offline/als.js";
import { MAX_DECOMPRESSED_BYTES, OfflineInspectError } from "../offline/decode.js";
import { defineTool } from "../server/define-tool.js";

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true } as const;

const deviceSchema = z.object({
  name: z.string(),
  class: z.string().optional(),
});

const trackSchema = z.object({
  index: z.number().int().nonnegative(),
  name: z.string().optional(),
  kind: z.enum(["midi", "audio", "group", "return", "master"]),
  devices: z.array(deviceSchema),
  clip_count: z.number().int().nonnegative().optional(),
});

const alsOutput = z.object({
  ok: z.literal(true),
  verified: z.literal(true),
  path: z.string(),
  kind: z.literal("als"),
  live_version: z.string().optional(),
  tempo: z.number().optional(),
  time_signature: z.string().optional(),
  tracks: z.array(trackSchema),
  scene_count: z.number().int().nonnegative().optional(),
  warnings: z.array(z.string()),
});

const advParamSchema = z.object({
  name: z.string(),
  value: z.string().optional(),
});

const advOutput = z.object({
  ok: z.literal(true),
  verified: z.literal(true),
  path: z.string(),
  kind: z.literal("adv"),
  device_name: z.string().optional(),
  device_class: z.string().optional(),
  parameters: z.array(advParamSchema),
  warnings: z.array(z.string()),
});

/**
 * Resolve + validate a path for a given extension and return its bytes.
 * Throws `OfflineInspectError` on any safety / IO failure so the output stays
 * a clean typed error, never a raw crash.
 */
function readForExt(rawPath: string, expectedExt: string): { abs: string; buf: Buffer } {
  const abs = resolve(rawPath);

  if (extname(abs).toLowerCase() !== expectedExt) {
    throw new OfflineInspectError("parse_failed", `expected a ${expectedExt} file, got "${abs}"`);
  }

  // Open the file ONCE and read through the descriptor, so a file that grows or
  // is swapped after an initial stat cannot slip past the size bound (TOCTOU).
  // `.als`/`.adv` are gzip and cannot expand on decompression, so any on-disk
  // file larger than the decompressed cap could never pass decode anyway — reuse
  // that same limit here.
  //
  // Open NON-BLOCKING: the regular-file check runs only after the open, so a
  // plain blocking `open(fifo, O_RDONLY)` on a FIFO path with no writer would
  // hang the whole server until a writer appeared. O_NONBLOCK returns a fd
  // immediately; fstat below then rejects the FIFO as a non-regular file. The
  // flag is a POSIX concept (0 on Windows) and is harmless for regular files,
  // whose reads are always ready. O_RDONLY is 0, so OR-ing is safe.
  const NONBLOCK = constants.O_NONBLOCK ?? 0;
  let fd: number;
  try {
    fd = openSync(abs, constants.O_RDONLY | NONBLOCK);
  } catch (err) {
    throw new OfflineInspectError(
      "parse_failed",
      `cannot open file "${abs}": ${(err as Error).message}`,
    );
  }

  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) {
      throw new OfflineInspectError("parse_failed", `not a regular file: "${abs}"`);
    }
    if (stat.size > MAX_DECOMPRESSED_BYTES) {
      throw new OfflineInspectError(
        "too_large",
        `file "${abs}" is ${stat.size} bytes, exceeding the ${MAX_DECOMPRESSED_BYTES}-byte input limit`,
      );
    }

    // Read at most the limit + 1 byte off the descriptor. If that extra byte
    // materializes, the file grew past the cap after fstat — reject it rather
    // than loading an unbounded amount into memory.
    const maxRead = MAX_DECOMPRESSED_BYTES + 1;
    const chunk = Buffer.allocUnsafe(maxRead);
    let total = 0;
    let read = 0;
    do {
      read = readSync(fd, chunk, total, maxRead - total, total);
      total += read;
    } while (read > 0 && total < maxRead);

    if (total > MAX_DECOMPRESSED_BYTES) {
      throw new OfflineInspectError(
        "too_large",
        `file "${abs}" exceeds the ${MAX_DECOMPRESSED_BYTES}-byte input limit (grew after stat)`,
      );
    }

    // Copy out exactly the bytes read; the oversized scratch buffer is released.
    return { abs, buf: Buffer.from(chunk.subarray(0, total)) };
  } catch (err) {
    if (err instanceof OfflineInspectError) throw err;
    throw new OfflineInspectError(
      "parse_failed",
      `cannot read file "${abs}": ${(err as Error).message}`,
    );
  } finally {
    closeSync(fd);
  }
}

export const offlineInspectAlsTool = defineTool({
  name: "offline_inspect_als",
  description:
    "Inspect an Ableton Live Set (.als) file on disk WITHOUT a running Live. Reads the gzipped XML and returns a best-effort summary: Live version, tempo, time signature, tracks (with kind, devices and clip counts) and scene count. Read-only; no network. Fields are best-effort across Live versions and unparsed ones are listed in `warnings`.",
  input: z.object({
    path: z.string().min(1).describe("Absolute or relative path to a .als file."),
  }),
  output: alsOutput,
  annotations: READ_ONLY,
  handler: async (input) => {
    const { abs, buf } = readForExt(input.path, ".als");
    const summary: AlsSummary = inspectAls(buf);
    return {
      ok: true as const,
      verified: true as const,
      path: abs,
      kind: "als" as const,
      ...summary,
    };
  },
});

export const offlineInspectAdvTool = defineTool({
  name: "offline_inspect_adv",
  description:
    "Inspect an Ableton device preset (.adv) file on disk WITHOUT a running Live. Reads the gzipped XML and returns a best-effort summary: device class, optional device name and a flat list of named parameter values. Read-only; no network. Parameter extraction is best-effort across Live versions; limitations are listed in `warnings`.",
  input: z.object({
    path: z.string().min(1).describe("Absolute or relative path to a .adv file."),
  }),
  output: advOutput,
  annotations: READ_ONLY,
  handler: async (input) => {
    const { abs, buf } = readForExt(input.path, ".adv");
    const summary: AdvSummary = inspectAdv(buf);
    return {
      ok: true as const,
      verified: true as const,
      path: abs,
      kind: "adv" as const,
      ...summary,
    };
  },
});

/**
 * Offline-inspection tools. Intended toolset: `offline`.
 * The orchestrator wires these into src/tools/index.ts; this file does not.
 */
export const OFFLINE_TOOLS = [offlineInspectAlsTool, offlineInspectAdvTool] as const;
