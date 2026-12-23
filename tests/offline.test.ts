/**
 * Cycle D — offline inspection of Ableton `.als` / `.adv` files (PLAN.md §4.22).
 *
 * Fixtures are built AT RUNTIME: a small crafted XML string is gzipped with
 * `zlib.gzipSync` and written to the OS temp dir. No binary is committed.
 * Covers the pure parsers (`inspectAls` / `inspectAdv`), the decode guards
 * (zip-bomb size cap, non-gzip corruption), and both tools (extension guard,
 * missing file, happy path).
 */

import { execFileSync } from "node:child_process";
import {
  closeSync,
  ftruncateSync,
  mkdtempSync,
  openSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { inspectAdv } from "../src/offline/adv.js";
import { inspectAls } from "../src/offline/als.js";
import { MAX_DECOMPRESSED_BYTES, OfflineInspectError } from "../src/offline/decode.js";
import { createToolContext } from "../src/server/context.js";
import type { BridgeClient } from "../src/server/context.js";
import {
  OFFLINE_TOOLS,
  offlineInspectAdvTool,
  offlineInspectAlsTool,
} from "../src/tools/offline.js";

const ALS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<Ableton Creator="Ableton Live 12.1 Release" MajorVersion="5" MinorVersion="12.0">
  <LiveSet>
    <Tracks>
      <MidiTrack Id="7">
        <Name><EffectiveName Value="Bass"/><UserName Value=""/></Name>
        <DeviceChain>
          <DeviceChain><Devices>
            <Operator Id="0"><UserName Value=""/></Operator>
            <Eq8 Id="1"><UserName Value="My EQ"/></Eq8>
          </Devices></DeviceChain>
          <MainSequencer><ClipSlotList>
            <ClipSlot Id="0"><ClipSlot><Value><MidiClip Id="0"/></Value></ClipSlot></ClipSlot>
            <ClipSlot Id="1"><ClipSlot><Value><MidiClip Id="1"/></Value></ClipSlot></ClipSlot>
          </ClipSlotList></MainSequencer>
        </DeviceChain>
      </MidiTrack>
      <AudioTrack Id="8">
        <Name><EffectiveName Value="Drums"/></Name>
        <DeviceChain><DeviceChain><Devices>
          <Compressor2 Id="0"/>
        </Devices></DeviceChain></DeviceChain>
      </AudioTrack>
      <ReturnTrack Id="9">
        <Name><EffectiveName Value="Reverb Return"/></Name>
        <DeviceChain><DeviceChain><Devices><Reverb Id="0"/></Devices></DeviceChain></DeviceChain>
      </ReturnTrack>
    </Tracks>
    <MasterTrack>
      <Name><EffectiveName Value="Master"/></Name>
      <DeviceChain><Mixer>
        <Tempo><Manual Value="128"/></Tempo>
        <TimeSignature><TimeSignatures><RemoteableTimeSignature>
          <Numerator Value="3"/><Denominator Value="4"/>
        </RemoteableTimeSignature></TimeSignatures></TimeSignature>
      </Mixer></DeviceChain>
    </MasterTrack>
    <Scenes>
      <Scene Id="0"/>
      <Scene Id="1"/>
      <Scene Id="2"/>
    </Scenes>
  </LiveSet>
</Ableton>`;

const ADV_XML = `<?xml version="1.0" encoding="UTF-8"?>
<Ableton Creator="Ableton Live 12.1 Release" MajorVersion="5" MinorVersion="12.0">
  <GroupDevicePreset>
    <Device>
      <Eq8 Id="0">
        <UserName Value="Bright EQ"/>
        <Gain><Manual Value="0.75"/></Gain>
        <Frequency><Manual Value="1000"/></Frequency>
      </Eq8>
    </Device>
  </GroupDevicePreset>
</Ableton>`;

let dir: string;
let alsPath: string;
let advPath: string;
let corruptAlsPath: string;
let wrongExtPath: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "ableton-mind-offline-"));
  alsPath = join(dir, "set.als");
  advPath = join(dir, "preset.adv");
  corruptAlsPath = join(dir, "corrupt.als");
  wrongExtPath = join(dir, "notes.txt");
  writeFileSync(alsPath, gzipSync(Buffer.from(ALS_XML, "utf8")));
  writeFileSync(advPath, gzipSync(Buffer.from(ADV_XML, "utf8")));
  writeFileSync(corruptAlsPath, Buffer.from("this is not gzip", "utf8"));
  writeFileSync(wrongExtPath, gzipSync(Buffer.from(ALS_XML, "utf8")));
});

afterAll(() => {
  // temp dir is left to the OS; nothing durable to clean.
});

function ctx() {
  const call: BridgeClient["call"] = async () => {
    throw new Error("offline tools must not call the bridge");
  };
  return createToolContext({ call });
}

describe("inspectAls (pure)", () => {
  it("extracts version, tempo, time signature, tracks and scenes", () => {
    const s = inspectAls(gzipSync(Buffer.from(ALS_XML, "utf8")));
    expect(s.live_version).toBe("Ableton Live 12.1 Release");
    expect(s.tempo).toBe(128);
    expect(s.time_signature).toBe("3/4");
    expect(s.scene_count).toBe(3);

    // 3 real tracks + synthetic master.
    expect(s.tracks).toHaveLength(4);
    const [bass, drums, ret, master] = s.tracks;
    expect(bass).toMatchObject({ index: 0, name: "Bass", kind: "midi", clip_count: 2 });
    expect(bass.devices).toEqual([
      { name: "Operator", class: "Operator" },
      { name: "My EQ", class: "Eq8" },
    ]);
    expect(drums).toMatchObject({ index: 1, name: "Drums", kind: "audio", clip_count: 0 });
    expect(ret).toMatchObject({ index: 2, name: "Reverb Return", kind: "return" });
    expect(master).toMatchObject({ index: 3, kind: "master" });
  });

  it("returns warnings but never throws on a minimal/empty set", () => {
    const minimal = `<?xml version="1.0"?><Ableton><LiveSet></LiveSet></Ableton>`;
    const s = inspectAls(gzipSync(Buffer.from(minimal, "utf8")));
    expect(s.tracks).toEqual([]);
    expect(s.tempo).toBeUndefined();
    expect(s.warnings.length).toBeGreaterThan(0);
  });
});

describe("inspectAdv (pure)", () => {
  it("extracts device class, name and parameters", () => {
    const s = inspectAdv(gzipSync(Buffer.from(ADV_XML, "utf8")));
    expect(s.device_class).toBe("Eq8");
    expect(s.device_name).toBe("Bright EQ");
    expect(s.parameters).toEqual([
      { name: "Gain", value: "0.75" },
      { name: "Frequency", value: "1000" },
    ]);
    expect(s.warnings).toEqual([]);
  });

  it("decodes numeric and named character references in a preset name", () => {
    // fast-xml-parser 5.x stopped decoding numeric refs (&#38; &#39;) by default.
    // A preset name mixing numeric and named refs must reach device_name fully
    // decoded, while a numeric-looking value stays a string (parseAttributeValue
    // is off).
    const xml = `<?xml version="1.0"?><Ableton><Device><Eq8 Id="0"><UserName Value="A&#38;B &#39;x&#39; &amp;q &lt;z"/><Gain><Manual Value="001"/></Gain></Eq8></Device></Ableton>`;
    const s = inspectAdv(gzipSync(Buffer.from(xml, "utf8")));
    expect(s.device_name).toBe("A&B 'x' &q <z");
    expect(s.parameters).toEqual([{ name: "Gain", value: "001" }]);
  });

  it("does not report a preset wrapper as the device class", () => {
    // An empty <GroupDevicePreset/> has no device-bearing node: the class must
    // be undefined (with a warning), NOT the wrapper tag.
    const xml = `<?xml version="1.0"?><Ableton><GroupDevicePreset/></Ableton>`;
    const s = inspectAdv(gzipSync(Buffer.from(xml, "utf8")));
    expect(s.device_class).toBeUndefined();
    expect(s.warnings).toContain("could not determine device class");
  });

  it("does not report bare metadata (no device node) as the device class", () => {
    // A node with only metadata and no device (no `@_Id`-bearing child) must not
    // have its first tag reported as the class.
    const xml = `<?xml version="1.0"?><Ableton><UserName Value="test"/></Ableton>`;
    const s = inspectAdv(gzipSync(Buffer.from(xml, "utf8")));
    expect(s.device_class).toBeUndefined();
    expect(s.warnings).toContain("could not determine device class");
  });
});

describe("decode guards", () => {
  it("refuses a non-gzip (corrupt) buffer with a typed error", () => {
    expect(() => inspectAls(Buffer.from("plain text, not gzip", "utf8"))).toThrow(
      OfflineInspectError,
    );
    try {
      inspectAls(Buffer.from("plain text", "utf8"));
    } catch (err) {
      expect((err as OfflineInspectError).code).toBe("not_gzip");
    }
  });

  it("refuses an empty buffer", () => {
    try {
      inspectAls(Buffer.alloc(0));
      throw new Error("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(OfflineInspectError);
      expect((err as OfflineInspectError).code).toBe("empty");
    }
  });

  it("enforces the decompressed-size cap (zip-bomb guard)", () => {
    // ~70 MiB of a single byte compresses to a few KB but inflates past 64 MiB.
    const bomb = gzipSync(Buffer.alloc(70 * 1024 * 1024, 0x41));
    expect(bomb.length).toBeLessThan(1_000_000);
    try {
      inspectAls(bomb);
      throw new Error("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(OfflineInspectError);
      expect((err as OfflineInspectError).code).toBe("too_large");
    }
  });

  it("rejects malformed (non-XML) content with a typed parse error", () => {
    try {
      inspectAls(gzipSync(Buffer.from("not xml at all", "utf8")));
      throw new Error("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(OfflineInspectError);
      expect((err as OfflineInspectError).code).toBe("parse_failed");
    }
  });

  it("rejects an unclosed document with a typed parse error", () => {
    const unclosed = `<?xml version="1.0"?><Ableton><LiveSet>`;
    try {
      inspectAls(gzipSync(Buffer.from(unclosed, "utf8")));
      throw new Error("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(OfflineInspectError);
      expect((err as OfflineInspectError).code).toBe("parse_failed");
    }
  });
});

describe("offline tools", () => {
  it("exports OFFLINE_TOOLS with both read-only tools", () => {
    expect(OFFLINE_TOOLS).toHaveLength(2);
    expect(OFFLINE_TOOLS.map((t) => t.name)).toEqual([
      "offline_inspect_als",
      "offline_inspect_adv",
    ]);
    for (const t of OFFLINE_TOOLS) {
      expect(t.annotations).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      });
    }
  });

  it("offline_inspect_als parses a real file on disk", async () => {
    const r = await offlineInspectAlsTool.handler({ path: alsPath }, ctx());
    expect(r.ok).toBe(true);
    expect(r.kind).toBe("als");
    expect(r.path).toBe(alsPath);
    expect(r.tempo).toBe(128);
    expect(r.tracks).toHaveLength(4);
    // Output must satisfy the declared zod schema.
    expect(() => offlineInspectAlsTool.output.parse(r)).not.toThrow();
  });

  it("offline_inspect_adv parses a real file on disk", async () => {
    const r = await offlineInspectAdvTool.handler({ path: advPath }, ctx());
    expect(r.ok).toBe(true);
    expect(r.kind).toBe("adv");
    expect(r.device_class).toBe("Eq8");
    expect(r.parameters).toHaveLength(2);
    expect(() => offlineInspectAdvTool.output.parse(r)).not.toThrow();
  });

  it("rejects an extension mismatch", async () => {
    await expect(offlineInspectAlsTool.handler({ path: wrongExtPath }, ctx())).rejects.toThrow(
      OfflineInspectError,
    );
    await expect(offlineInspectAdvTool.handler({ path: alsPath }, ctx())).rejects.toThrow(
      /expected a \.adv file/,
    );
  });

  it("rejects a missing file", async () => {
    await expect(
      offlineInspectAlsTool.handler({ path: join(dir, "nope.als") }, ctx()),
    ).rejects.toThrow(OfflineInspectError);
  });

  it("surfaces a corrupt (non-gzip) file as a typed error", async () => {
    await expect(offlineInspectAlsTool.handler({ path: corruptAlsPath }, ctx())).rejects.toThrow(
      OfflineInspectError,
    );
  });

  it("rejects an oversized on-disk file before reading it into memory", async () => {
    // Sparse file just over the on-disk cap: ftruncate is instant and consumes
    // no real disk/memory. The handler must reject on stat, not after reading.
    const bigPath = join(dir, "huge.als");
    const fd = openSync(bigPath, "w");
    try {
      ftruncateSync(fd, MAX_DECOMPRESSED_BYTES + 1);
    } finally {
      closeSync(fd);
    }
    await expect(offlineInspectAlsTool.handler({ path: bigPath }, ctx())).rejects.toThrow(
      OfflineInspectError,
    );
    try {
      await offlineInspectAlsTool.handler({ path: bigPath }, ctx());
      throw new Error("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(OfflineInspectError);
      expect((err as OfflineInspectError).code).toBe("too_large");
    }
  });

  // POSIX only: a FIFO with no writer would hang a BLOCKING open forever. The
  // non-blocking open must return and reject it as a non-regular file. The short
  // per-test timeout turns any regression (a blocking open) into a failure
  // instead of a hung suite.
  it.skipIf(process.platform === "win32")(
    "does not block on a FIFO path (non-blocking open)",
    async () => {
      const fifoPath = join(dir, "pipe.als");
      execFileSync("mkfifo", [fifoPath]);
      try {
        await expect(offlineInspectAlsTool.handler({ path: fifoPath }, ctx())).rejects.toThrow(
          /not a regular file/,
        );
      } finally {
        unlinkSync(fifoPath);
      }
    },
    5000,
  );
});
