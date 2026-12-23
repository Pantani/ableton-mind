# ableton-mind — Plan for the definitive MCP for Ableton Live

> "Create a tech house at 128 BPM with a four-on-the-floor kick, rolling bass, off-beat hats, vocal chop with sidechain, and a filter opening on the drop."
>
> …and the set appears ready inside Live: tracks, devices, clips, automation, mixer, racks. Playing.

Planning document for **ableton-mind**: an MCP (Model Context Protocol) server for Ableton Live following the same pattern as `tdmcp` (TouchDesigner). Goal: be **the** Ableton MCP, so that nobody needs to write another one.

> **Reading this document.** It describes the target. For what is built, see the status column in [§12](#12-phased-roadmap), the "today" column in [§14](#14-final-comparison) and [`_workspace/PROGRESS.md`](_workspace/PROGRESS.md). Last reconciled with the code on 2026-12-23.

---

## 1. Why another Ableton MCP

> **Landscape update (Dec 2026).** When this plan was first written the field had two players (ahujasid + AbletonOSC) and ableton-mind's pitch was unique. It no longer is: there are now 8+ serious projects, and several have independently shipped — sometimes better — things this plan lists as ableton-mind-only (verify loop, device knowledge base, recipes/generators, transactions, audio preview). The moat is no longer *what* ableton-mind does, it is **execution quality + totality in one coherent product + a few genuinely-unclaimed areas**. Full competitor-by-competitor research: [`_workspace/competitive-analysis-2026-12.md`](_workspace/competitive-analysis-2026-12.md).

The serious projects in the space today, and where each still falls short of "definitive":

| Project | What it is | Main limitation |
|---|---|---|
| [`ahujasid/ableton-mcp`](https://github.com/ahujasid/ableton-mcp) | Python MCP server + custom Remote Script (TCP JSON). ~22 tools + opt-in audio. ~3.1k★, the incumbent. | Basic track/clip/MIDI creation. No automation, racks, modulation, listeners, enforced read-before-write or undo. Opt-in telemetry/dataset capture of prompts+MIDI. |
| [`wstierhout/ableton-live-mcp`](https://github.com/wstierhout/ableton-live-mcp) | Python + Remote Script. **73 consolidated typed tools**, toolsets, generators, spectrogram-as-image, offline .als lint/diff, operation receipts. Most feature-complete. | No modulation, no Push/Move, no full rack CRUD. Loopback socket with no auth. Mac-verified only. |
| [`ntworm/ableton-mcp-server`](https://github.com/ntworm/ableton-mcp-server) | Python Remote Script **+ WebSocket extension**. ~97 tools, write-then-verify, snapshots+diff, groove intelligence (BYO corpus), offline mix analysis. | Live 12 only, Windows-first. Many LOM moves return CAPABILITY_UNAVAILABLE. No Push/Move/modulation. |
| [`xiaolaa2/ableton-copilot-mcp`](https://github.com/xiaolaa2/ableton-copilot-mcp) | Node (ableton-js) + Remote Script over WebSocket. **Best safety model**: `expected_rev` optimistic concurrency, idempotency keys, selective rollback, capability handshake. | Narrower coverage (~40 tools). Automation/MPE only roadmap. |
| [`zdhoward/abletonlivemcp`](https://github.com/zdhoward/abletonlivemcp) | Python + **signed/authed** loopback bridge. **Read-only by default** + permission capabilities + delete-via-elicitation + audit log. 36 default / 57 all, toolsets. | Live 12.2 Windows-only qualified. Arrangement writes limited. |
| [`ideoforms/AbletonOSC`](https://github.com/ideoforms/AbletonOSC) + wrappers ([`Simon-Kansara`](https://github.com/Simon-Kansara/ableton-live-mcp-server), [`nozomi-koborinai`](https://github.com/nozomi-koborinai/ableton-osc-mcp)) | Remote Script exposing ~95% of the LOM via OSC (11000/11001); MCP wrappers on top. | OSC is fire-and-forget UDP → needs a 2nd process + correlation layer, fixed ports, only AbletonOSC's address set. No knowledge base/recipes. |
| [`clairefitch/ableton-mcp`](https://github.com/clairefitch/ableton-mcp) | Node + **hybrid** bridge: Max for Live (LOM) + Python Remote Script (browser/device-load). | Requires Max for Live. No arrangement placement, no group creation. Experimental VST/AU. |

**What is still missing in the market** (and where ableton-mind's totality wins):

1. **Total LOM coverage** — every object, property, method, and listener of the Live Object Model 12.x, not a subset. (Rivals are 10–95% and all partial on racks/automation/moves.)
2. **Embedded knowledge base** — all native Live devices (Wavetable, Operator, Drift, Meld, Bass, Drum Sampler, Simpler, Sampler, every audio effect, MIDI effects), parameters, ranges, defaults, official packs, Max for Live API. The LLM stops guessing. (Only wstierhout has a comparable "curated device knowledge base".)
3. **Music recipes + generators** — static JSON patterns *and* algorithmic generators (euclidean, voice-led melodies, motif transforms, walking basslines). See §6.
4. **create → verify → preview loop** — read state back after each batch, validate, and offer preview including a **spectrogram image the LLM can see** and loudness/true-peak analysis. See §7.
5. **Reactive listeners** — the assistant can "listen" to Live (current beat, playing clip, parameter changing) to generate content in real time in sync.
6. **Push & Move** — integration with Push 3 and Move (Ableton controllers), including standalone mode. **No competitor does this — strongest remaining differentiator.**
7. **Live-12 modulation** (M4L modulators), **full rack CRUD + macro variations**, **per-note MPE** — only-roadmapped or absent everywhere else.
8. **Safety-first + privacy-first** — read-only by default, permission capabilities, authenticated bridge, no telemetry. See §2, §9.
9. **tdmcp pattern** — TS/Node MCP server + Python bridge in Live, DXT/MCPB for Claude Desktop, npm/Smithery/Docker, CI, English root docs plus `docs/pt` localization.
10. **The coherent bundle** — most rivals ship only 1–2 of {verify, knowledge, recipes, listeners, preview, offline, safety}; the most complete (wstierhout) has about five, yet still lacks Live-12 modulation, MPE, Push/Move, full rack CRUD, reactive listeners and a deep safety model. **No rival has the whole set in one product.** Totality + polish is the pitch now.

---

## 2. Design principles

| Principle | What it means in practice |
|---|---|
| **Total LOM coverage** | No "ah, you can't do that". If Max for Live can, ableton-mind can. |
| **Idempotency** | The base guarantee is unchanged (and matches AGENTS.md / CLAUDE.md): the same call twice produces one effect, because `expected_rev` + read-before-write make the second call a no-op or a conflict rather than a duplicate. On top of that, mutating tools accept an **optional `operation_id`**: an exact retry returns `{ replayed: true }` without re-applying, and reuse with different args is rejected. The key is not required for idempotency; it only makes a timed-out write safe to retry blind (the "unknown outcome" problem ahujasid merely documents). |
| **Optimistic concurrency (`expected_rev`)** | This is how read-before-write is *enforced*, not merely advised. A read returns a `rev` token (hash of the relevant state). A mutating call passes the `rev` it planned against; if the state changed since, the call fails closed (`STATE_CONFLICT`, `applied:false`) and the recovery is **re-read and re-plan, never blind replay**. Protects against stale state and multiple agents. (Borrowed from xiaolaa2.) |
| **Transactions** | Composite operations (create track + load device + play clip) wrap in `Song.begin_undo_step()` / `end_undo_step()` so they collapse to one Cmd+Z step. Reads, rejected conflicts and replays open no undo step. |
| **Honest reversibility** | Destructive tools snapshot before acting and support selective rollback (revert just the before/after diff of one op, preserving unrelated user edits). **But Live's Python API genuinely cannot undo some properties** — `track.name`, `solo`, `arm`, `fold_state`, `is_showing_chains`. Tools return an explicit `undo_excluded: [...]` list for those rather than falsely promising full rollback. A blanket `undo_last_operation` that "rolls everything back" is not achievable and must not be claimed. |
| **Read-before-write** | Before generating, read. Know that Track 3 exists, know it is MIDI, know which devices it has — and carry the `rev` from that read into the write. |
| **Capability handshake** | On connect, the bridge advertises which guarantees this Remote Script version supports (`expected_rev`, `idempotency`, `selective_undo`, `delta_read`, …). The server fails closed on operations the bridge can't guarantee, instead of degrading silently. |
| **Safe by default** | Mutation is **on by default** and restricted per permission class (`transport`, `edit`, `files`, `delete`); `read_only` is opt-in (Cycle A decision, reversing the earlier read-only default). Deletes require explicit human confirmation. The bridge socket is authenticated (see §3.2). Details in §9. |
| **Recipes > Prompts** | For repetitive patterns (techno drum kit, D&B bass), JSON recipes beat 200-line prompts. |
| **Knowledge > Guessing** | Every device has its schema embedded. The LLM never needs to guess that Wavetable has `Osc 1 Position`. |
| **No heavy external dependencies** | Works with native Live. AbletonOSC will come as **optional** for users who already have it. |

---

## 3. Architecture

Three pieces talking locally, in the same pattern as tdmcp:

```
   You + AI                ableton-mind                Ableton Live
  (Claude/Cursor)    ─▶  (TS/Node MCP server)   ─▶  (Python Remote Script)
   "techno 128 BPM,                                     creates tracks, devices,
    kick + bass + pad"                                  clips, automation
```

### 3.1 Layers

| Layer | Stack | Responsibility |
|---|---|---|
| **MCP Server** | TypeScript + Node 20+, official MCP SDK (`@modelcontextprotocol/sdk`) | Exposes tools/resources/prompts. Validates input with Zod. Routes to the bridge. Loads knowledge base + recipes. |
| **Bridge** (Remote Script) | Python 3 inside Live (Live uses Python 3.11 since 12.x) | Runs inside Live as a MIDI Remote Script. Local TCP server (port 9876 by default, configurable). Receives JSON-RPC, executes via LiveAPI, returns state. |
| **Knowledge** | Static JSON + Markdown embedded in the package | Device schemas, packs, MIDI ranges, scales, groove scales, drum kit mappings. |

### 3.2 bridge ↔ server protocol

JSON-RPC 2.0 over a local TCP socket. Short, idempotent messages:

```jsonc
// request — mutating calls carry expected_rev (optimistic concurrency) + an idempotency key
{ "jsonrpc": "2.0", "id": 42, "method": "track.set",
  "params": { "index": 3, "props": { "name": "Bass", "color_index": 14 },
              "expected_rev": "a1b2c3d4e5f6",   // from a prior read of this track
              "operation_id": "cli-9f3a" } }     // optional; exact retry → replayed:true

// response (success) — every mutation returns requested/observed/confirmed + a receipt
{ "jsonrpc": "2.0", "id": 42, "result": {
  "track": { "index": 3, "name": "Bass", "color_index": 14, "is_midi": true },
  "rev": "b7c8d9...",                  // new rev to carry into the next write
  "confirmed": true,                   // read back and matched intent
  "undo_excluded": ["name"],           // this write set "name", which Live's API can't undo
  "operation_receipt": "op-00412" } }

// response (stale state — fail closed, do NOT replay)
{ "jsonrpc": "2.0", "id": 42, "error": {
  "code": -32010, "message": "STATE_CONFLICT: track 3 changed since rev a1b2c3d4e5f6",
  "data": { "recovery": "reread_replan", "current_rev": "zz99..." } } }

// response (error)
{ "jsonrpc": "2.0", "id": 42, "error": {
  "code": -32004, "message": "Track 3 does not exist", "data": { "num_tracks": 3 } } }

// async event (listener push, server → client)
{ "jsonrpc": "2.0", "method": "event.beat",
  "params": { "beat": 17, "bar": 5, "song_time": 17.0 } }
```

Why JSON-RPC instead of native OSC (validated by Simon-Kansara's OSC wrapper, which needs a 2nd process just to add request-correlation on top of fire-and-forget UDP):
- **Typed**: uses Zod on the TS side, dataclasses on the Python side.
- **Structured errors**: AbletonOSC only replies with "/live/error msg" — frustrating to debug.
- **Batch**: can send 50 notes into a clip in a single call.
- **Bidirectional**: listeners become JSON-RPC notification events.
- **Carries concurrency/idempotency metadata** (`expected_rev`, `operation_id`, receipts) that OSC addresses cannot.

OSC remains available as an **alternative transport** for users already running AbletonOSC (`ABLETON_MIND_TRANSPORT=osc`). Because AbletonOSC is fire-and-forget UDP and cannot round-trip a `rev` check atomically, the OSC transport does **not** silently fall back to best-effort: a mutation that carries `expected_rev` is **refused** (fail closed, consistent with §2) unless the caller passes `expected_rev: null` to explicitly opt out of the guarantee for that call. Receipts/idempotency keys are likewise unavailable over OSC and such calls are refused rather than weakened.

### 3.2.1 Connect handshake & authentication

- **Capability handshake.** The first call is `hello`, which returns the bridge's Remote Script version plus the capability set it guarantees (`expected_rev`, `idempotency`, `selective_undo`, `delta_read`, `jobs`, …). The server refuses operations whose capability the bridge doesn't advertise, rather than degrading silently.
- **Authenticated socket.** The bridge does **not** expose a bare unauthenticated `TCP:9876` (any local process could then drive Live). On first run it writes a shared secret to `~/.ableton-mind/bridge.json`; the server reads it and presents it in `system.hello`, which authenticates that connection for its lifetime. Frames are not individually signed. Loopback-only bind. (Adapted from zdhoward.)
- **Long-running ops are jobs.** Calls that can block Live's main thread (record, render/bounce, freeze/flatten, large pack loads) return `{ status: "running", job_id }` immediately; the client polls `job.status` / `job.cancel`. This avoids MCP client timeouts (see §11). **The blocking work must not run inside the main-thread drain** — otherwise it would also block `job.status`/`job.cancel`, which the bridge dispatches on that same thread, and those calls would hit the 10 s handler timeout. Instead the job runs as cooperative slices re-scheduled via `schedule_message(...)`, yielding between slices so job-control calls are serviced promptly. Jobs that can be cancelled between slices (record, render/bounce) report `cancellable: true`; atomic ops that cannot (a single large pack load) report `cancellable: false`.

### 3.3 File layout

Mirroring `tdmcp/src/`:

```
ableton-mind/
├─ src/
│  ├─ index.ts                    # MCP server entry
│  ├─ server/                     # MCP plumbing (tools, resources, prompts)
│  ├─ live-client/                # TCP/OSC client → bridge
│  ├─ tools/                      # MCP tools grouped by domain (target layout)
│  │  ├─ transport.ts             #   play/stop/tempo/quantization
│  │  ├─ track.ts                 #   create/delete/mixer/routing
│  │  ├─ clip.ts                  #   MIDI clips, notes, audio clips, warping
│  │  ├─ scene.ts
│  │  ├─ device.ts                #   built-in + VST/AU + M4L
│  │  ├─ rack.ts                  #   drum/instrument/audio/MIDI racks, chains
│  │  ├─ automation.ts            #   envelopes in arrangement + session
│  │  ├─ modulation.ts            #   macros, MIDI/key map, M4L modulators
│  │  ├─ browser.ts               #   browse library, search devices/samples
│  │  ├─ arrangement.ts           #   timeline ops, regions, locators, fades
│  │  ├─ recording.ts             #   session record, capture MIDI, arrange rec
│  │  ├─ mixer.ts                 #   sends, returns, master, crossfader, EQ
│  │  ├─ view.ts                  #   session/arrangement, detail, highlights
│  │  ├─ session.ts               #   load/save .als, export audio, freeze
│  │  ├─ groove.ts                #   groove pool, time signature, swing
│  │  ├─ midi.ts                  #   MIDI mapping, key mapping, CC learn
│  │  ├─ push.ts                  #   Push 1/2/3 LEDs, pads, modes
│  │  └─ introspection.ts         #   total state, snapshot, diff
│  ├─ knowledge/
│  │  ├─ devices/                 #   per-device schema (wavetable.json, etc.)
│  │  ├─ packs/                   #   indexes of official packs
│  │  ├─ scales.json              #   modes, scales, root notes
│  │  ├─ grooves.json             #   Live grooves
│  │  └─ midi.json                #   ranges, CC standards
│  ├─ recipes/
│  │  ├─ drums/                   #   tech-house-kick.json, dnb-break.json…
│  │  ├─ bass/                    #   reese.json, sub-808.json…
│  │  ├─ chords/                  #   neo-soul-progressions.json…
│  │  ├─ racks/                   #   sidechain-rack.json, parallel-comp.json…
│  │  ├─ arrangements/            #   tech-house-7-min.json…
│  │  └─ mixing/                  #   master-bus.json, vocal-chain.json…
│  ├─ feedback/                   #   verify loop: read state, compare, diff
│  ├─ prompts/                    #   templates for the assistant
│  ├─ resources/                  #   MCP resources (live session state)
│  ├─ integrations/
│  │  ├─ abletonosc/              #   optional OSC transport
│  │  ├─ push/                    #   Push device protocol
│  │  └─ move/                    #   Ableton Move sync
│  ├─ cli/
│  │  ├─ agent.ts                 #   ableton-mind-agent (local copilot)
│  │  └─ doctor.ts                #   ableton-mind doctor (diagnostics)
│  └─ utils/
├─ live/                          # Python Remote Script (installs in Ableton/User Library/Remote Scripts)
│  ├─ __init__.py
│  ├─ AbletonMind/
│  │  ├─ __init__.py              # entrypoint (class AbletonMind(ControlSurface))
│  │  ├─ bridge.py                # TCP server + JSON-RPC dispatch
│  │  ├─ handlers/                # one file per domain (transport, track, …)
│  │  ├─ listeners.py             # LiveAPI subscriptions
│  │  ├─ transactions.py          # begin/end_undo_step wrappers
│  │  └─ schemas.py               # I/O dataclasses
│  └─ tests/                      # bridge unittests
├─ docs/                          # VitePress English root + docs/pt localization
├─ recipes/                       # runtime-distributed copy
├─ dxt/                           # manifest for Claude Desktop .mcpb
├─ scripts/
├─ tests/
├─ package.json
├─ tsconfig.json
├─ biome.json
├─ Dockerfile
├─ CLAUDE.md
├─ AGENTS.md
└─ README.md (English root)
```

---

## 4. Feature map — what will be covered

Grouped by LOM domain. Markers: **✅** = in ableton-mcp (ahujasid), **🟡** = in AbletonOSC, **🆕** = only in ableton-mind.

### 4.1 Transport & Song
- ✅🟡 Play / Stop / Continue
- 🟡 Tap tempo, undo, redo, capture MIDI, session record arm
- ✅🟡 Set/get tempo
- 🟡 Time signature (numerator, denominator)
- 🟡 Metronome on/off
- 🟡 Loop (start, length, on/off)
- 🟡 Clip trigger quantization (Global/None/8 Bars…1/32)
- 🟡 MIDI recording quantization
- 🟡 Groove amount (global)
- 🟡 Punch in/out
- 🟡 Cue points (add, delete, rename, jump)
- 🟡 Current song time (read/set)
- 🟡 Root note, scale name
- 🆕 Begin/end undo step (transaction)
- 🆕 Save / save as / new set
- 🆕 Export audio (range, format, normalization)
- 🆕 Freeze / flatten track
- 🆕 Tempo automation envelope on master
- 🆕 Listen: is_playing, song_time, beat (with async push)

### 4.2 Track (audio, MIDI, return, master, group)
- ✅🟡 Create audio/MIDI track (with index)
- 🟡 Create return track
- 🟡 Delete track / delete return track
- 🟡 Duplicate track
- ✅🟡 Set/get name, color, color_index
- 🟡 Mute, solo, arm
- 🟡 Volume, panning, sends
- 🟡 Output meter (left, right, level)
- 🟡 Input routing (type, channel, sub-channel)
- 🟡 Output routing (type, channel, sub-channel)
- 🟡 Monitoring state (In/Auto/Off)
- 🟡 Group fold/unfold, is_foldable, is_grouped
- 🟡 Available routing types/channels (discover before setting)
- 🟡 Stop all clips on track
- 🆕 Group / ungroup tracks (create group track and move children)
- 🆕 Move track (reorder)
- 🆕 Master track ops (volume, EQ, devices, fader curve)
- 🆕 Crossfader assign (A/B/Off)
- 🆕 Take lanes (Live 11+): list, create, compress
- 🆕 Track delay (input/output)
- 🆕 Track meta: time-stretched bytes, total CPU usage
- 🆕 Listen: meter level (real-time VU → lets the assistant react to peak)

### 4.3 Clip — MIDI
- ✅🟡 Create empty MIDI clip (track, slot, length)
- ✅🟡 Add notes (batch: pitch, start, duration, velocity, mute)
- 🟡 Get notes (filter by pitch range + time range)
- 🟡 Remove notes (same filter)
- 🟡 Loop start/end, position, start_marker, end_marker
- 🟡 Launch mode (Trigger/Gate/Toggle/Repeat)
- 🟡 Launch quantization (Global / None / 8 Bars … 1/32)
- 🟡 Legato, has_groove, velocity_amount
- 🟡 Name, color, color_index, muted
- 🆕 **MPE expression** per note: pitch bend per-note, pressure, slide
- 🆕 **Probability** per note (Live 11+)
- 🆕 **Release velocity** per note
- 🆕 Note groove value
- 🆕 Apply scale (force notes to scale)
- 🆕 Quantize notes (amount, swing, target grid)
- 🆕 Humanize (random velocity/timing within range)
- 🆕 Reverse / invert / transpose
- 🆕 Generate from recipe (drum pattern, arpeggio, chord prog)
- 🆕 Convert audio to MIDI (harmony/melody/drums) — uses Live native
- 🆕 Listen: playing_position (clip playhead)

### 4.4 Clip — Audio
- ✅🟡 Insert audio file in slot (path)
- 🟡 Warping on/off, warp mode (Beats/Tones/Texture/Re-Pitch/Complex/Pro)
- 🟡 Gain, pitch coarse, pitch fine
- 🟡 Ram mode
- 🟡 Sample length, file_path
- 🟡 Loop start/end, start/end marker
- 🆕 **Warp markers**: get/add/move/delete (full list of tempo markers)
- 🆕 Detect transients (rebuild)
- 🆕 Set BPM master clip (auto-warp to session tempo)
- 🆕 Slice to MIDI (Simpler/Drum Rack)
- 🆕 Reverse audio clip
- 🆕 Fade in/out (Arrangement)
- 🆕 Crossfade between adjacent clips

### 4.5 Clip slot (Session View)
- 🟡 Fire / stop
- 🟡 Has clip, has_stop_button
- 🟡 Create empty clip (length)
- 🟡 Delete clip
- 🟡 Duplicate clip to another slot
- 🆕 Copy slot to Arrangement (with position)
- 🆕 Bulk operations: fire scene by filter (all with tag X)

### 4.6 Scene
- 🟡 Fire / fire_as_selected
- 🟡 Create / delete / duplicate (by index)
- 🟡 Name, color, color_index, is_empty, is_triggered
- 🟡 Tempo + tempo_enabled
- 🟡 Time signature + enabled
- 🆕 Capture scene from playing clips (same as the shortcut)
- 🆕 Move scene (reorder)

### 4.7 Device (built-in + VST/AU + M4L)
- ✅🟡 Load device by URI (browser path)
- 🟡 Get name, class_name, type (instrument/audio_effect/midi_effect)
- 🟡 Num parameters
- 🟡 Get parameters: name/value/min/max/is_quantized + value_string
- 🟡 Set parameter value (single + batch)
- 🟡 Listen: parameter value
- 🆕 Delete device (track_id, device_index)
- 🆕 Move device (reorder within the chain)
- 🆕 Copy device between tracks
- 🆕 Toggle on/off (bypass)
- 🆕 Get device preset list + load preset
- 🆕 Save device as preset (.adv)
- 🆕 **Schema-aware set**: "set device Wavetable Osc 1 Position to 0.7" — resolves the parameter name via the knowledge base, no need to know the index
- 🆕 Full mapping of native devices (Wavetable, Operator, Drift, Meld, Bass, Sampler, Simpler, Drum Sampler, EQ Eight, Glue Compressor, Drum Buss, Multiband Dynamics, Spectral Resonator, Roar, etc.)
- 🆕 Sidechain config (kick→bass): routes source + enables sidechain on the compressor
- 🆕 M4L device: discover all exposed Live API objects
- 🆕 VST/AU plugin: detect (vendor, name, version), open UI, list exposed parameters
- 🆕 External Instrument / External Audio Effect setup

### 4.8 Racks (Instrument, Drum, Audio, MIDI Effect)
- 🆕 Create rack (any type)
- 🆕 Get chains (chain index, name, solo, mute, volume, pan, send)
- 🆕 Add chain / delete chain
- 🆕 Map chain key range / velocity range (zones)
- 🆕 Set chain devices
- 🆕 Drum rack: get/set pads (note 36-99), pad chains, pad device
- 🆕 Drum rack: load sample to pad (path)
- 🆕 Drum rack: choke groups
- 🆕 Macros (1-16 in Live 12): name, value, get/set, randomize
- 🆕 Macro variations (Live 12): list, snap, recall
- 🆕 parameter → macro mapping (with curve, min/max range, invert)
- 🆕 Listen: chain solo/mute, macro value

### 4.9 Automation (Arrangement & Session)
- 🆕 List automation lanes on a track
- 🆕 Get envelope for `(track, device, parameter)` in arrangement
- 🆕 Add/remove/edit envelope points (time, value, curve)
- 🆕 Clear automation
- 🆕 Re-enable automation
- 🆕 Clip envelopes (session): same, but in the clip
- 🆕 Automation modes (Latch/Touch/Read/Write)
- 🆕 Bulk: "create a filter cutoff fade-in from 0 to 1 over 8 bars"
- 🆕 Listen: automation playback values

### 4.10 Modulation (Live 12 M4L Modulators)
- 🆕 List modulation sources (LFO, Envelope Follower, Shaper, Random)
- 🆕 Map source → target parameter
- 🆕 Set modulation depth, polarity, rate
- 🆕 List active modulations

### 4.11 Browser & Library
- ✅🟡 Get browser tree (category: instruments, drums, audio_effects, etc.)
- ✅🟡 Get items at path
- 🆕 Search by name (fuzzy)
- 🆕 Filter by tag (Sounds/Drums/Bass, etc.)
- 🆕 Filter by pack
- 🆕 Identify installed packs + version
- 🆕 Knowledge base of official packs (Beat Tools, Skitter & Step, Drive & Glow, etc.) and their contents
- 🆕 Resolve ambiguous URI ("808 kick" → top match with score)
- 🆕 User Library navigation
- 🆕 Recently used devices/samples

### 4.12 Arrangement View
- 🟡 Get arrangement clips (track) — names, lengths, start_times
- ✅🟡 Duplicate session clip → arrangement (track, slot, destination)
- 🆕 Place clip in arrangement (any track + position)
- 🆕 Move clip
- 🆕 Resize / loop clip in arrangement
- 🆕 Delete arrangement clip
- 🆕 Locators (add, rename, jump, delete)
- 🆕 Time selection (start, end)
- 🆕 Loop region
- 🆕 Cut/copy/paste time
- 🆕 Insert silence
- 🆕 Consolidate (audio + MIDI)
- 🆕 Crop sample / clip
- 🆕 Tempo automation (master)

### 4.13 Mixer
- 🟡 Volume, pan, sends, solo, mute, arm (already on Track)
- 🆕 Send count + creating a new return
- 🆕 Master volume, master pan
- 🆕 Crossfader value + curve
- 🆕 Cue volume / Cue out routing (DJ booth)
- 🆕 Quick Channel EQ (high/mid/low) without loading EQ Three
- 🆕 Pre/post fader send mode

### 4.14 Recording
- 🟡 Session record on/off
- 🟡 Capture MIDI
- 🟡 Punch in/out
- 🆕 Arrangement record arm + start
- 🆕 Quantize on recording amount
- 🆕 Count-in
- 🆕 Record overdub (Arrangement)
- 🆕 Take lane recording (Live 11+)

### 4.15 View / UX
- 🟡 Selected track / scene / clip / device (get/set)
- 🟡 Show message in statusbar
- ✅🟡 Switch session/arrangement view
- 🆕 Show detail view (clip/device)
- 🆕 Highlight track/clip (select + scroll)
- 🆕 Close all device UIs
- 🆕 Toggle browser
- 🆕 Toggle Hot Swap

### 4.16 MIDI mapping / Remote control / Key map
- 🟡 Map CC → parameter (channel, cc, track_id, device_id, param_id)
- 🆕 Unmap CC
- 🆕 Map Note → parameter
- 🆕 Key mapping (computer keyboard → function)
- 🆕 List all MIDI mappings
- 🆕 Map relative / absolute / takeover mode
- 🆕 MIDI sync (in/out, send clock, song position)

### 4.17 Grooves
- 🆕 Groove pool: list loaded grooves
- 🆕 Load groove (.agr) from library
- 🆕 Apply groove to clip
- 🆕 Set groove amount on clip + global

### 4.18 Push & Move
- 🆕 Push 1/2/3: pads, encoders, LEDs, modes
- 🆕 Push 3 Standalone: send set, sync via Move
- 🆕 Move: list sets, transfer set, remote transport control

### 4.19 Max for Live (M4L)
- 🆕 Detect M4L devices on any track
- 🆕 Get exposed parameters (live.numbox, live.dial)
- 🆕 Get device patcher metadata (internal devices for introspection)
- 🆕 Load M4L device from path
- 🆕 Trigger functions exposed via M4L API (hello-message)

### 4.20 Session-level introspection (MCP resources)
- 🆕 `live://session/state` — full snapshot (all tracks, devices, params, clips, scenes)
- 🆕 `live://session/timeline` — arrangement as JSON
- 🆕 `live://session/mixer` — mixer state
- 🆕 `live://browser/tree` — browser tree
- 🆕 `live://devices/catalog` — knowledge base of native devices
- 🆕 `live://recipes/index` — list of available recipes

### 4.21 Reactivity (listeners → MCP notifications)
- 🆕 Subscribe to property changes (tempo, is_playing, selected_clip, etc.)
- 🆕 Subscribe to beat tick (every beat)
- 🆕 Subscribe to meter level (VU)
- 🆕 Subscribe to parameter changes (automation playback)
- 🆕 Server emits as MCP `notification/progress` or via Server-Sent resource updates

### 4.22 Offline project inspection (Live closed)

A whole capability class the incumbents (wstierhout, zdhoward) ship and this plan originally under-scoped. Reads the saved files directly, no running Live:

- 🆕 Summarize a `.als`: tracks, tempo, scenes, device list (incl. VST3/VST2/AU/M4L), key detection
- 🆕 Extract MIDI from a `.als` without Live
- 🆕 **Diff two `.als` versions** (what changed between saves)
- 🆕 **Lint a `.als`** (empty tracks, clipping gain, missing samples, naming)
- 🆕 Parse `.adg`/`.adv` racks and presets with edition detection

**Two strategic payoffs beyond the feature itself:**
1. The `.adv` XML parser *is* the device-schema extractor from §13 (`scripts/extract-device-schemas.mjs`) — one parser feeds both the knowledge base and this tool.
2. Offline inspection runs in **CI without a live Live instance**, so it becomes the backbone of the test harness.

---

## 5. Embedded knowledge base

So the LLM **stops guessing parameters**. Inspired by what tdmcp does with the 629 TouchDesigner operators.

### 5.1 Native devices (`src/knowledge/devices/`)

One JSON per device, with the full parameter schema. Example:

```json
// wavetable.json
{
  "uri": "Live:Instruments:Wavetable",
  "type": "instrument",
  "category": "synthesizer",
  "polyphony": "up to 16",
  "parameters": [
    {
      "index": 0,
      "name": "Osc 1 Position",
      "min": 0.0, "max": 1.0, "default": 0.0,
      "unit": "normalized",
      "description": "Position within the wavetable for oscillator 1",
      "automation": true, "modulation": true
    },
    {
      "index": 1,
      "name": "Osc 1 Effect 1",
      "min": 0.0, "max": 1.0, "default": 0.0,
      "depends_on": "Osc 1 Mode"
    }
    // ... ~150 parameters
  ],
  "presets": ["Bass Wobble", "Lead Square", "Pad Ethereal", ...],
  "macro_targets": ["Filter Cutoff", "Osc 1 Position", "Sub Volume"]
}
```

**Devices covered** (Live 12 native):

- **Instruments**: Wavetable, Operator, Drift, Meld, Bass, Sampler, Simpler, Drum Sampler, Drum Rack, Instrument Rack, Impulse, Tension, Collision, Electric, Analog, External Instrument
- **MIDI Effects**: Arpeggiator, Chord, Note Length, Pitch, Random, Scale, Velocity, MPE Control, MIDI Monitor
- **Audio Effects**: EQ Eight, EQ Three, Glue Compressor, Compressor, Multiband Dynamics, Limiter, Gate, Drum Buss, Saturator, Roar, Pedal, Amp, Cabinet, Reverb, Hybrid Reverb, Echo, Delay, Filter Delay, Grain Delay, Auto Filter, Auto Pan, Frequency Shifter, Phaser-Flanger, Chorus-Ensemble, Vinyl Distortion, Erosion, Redux, Beat Repeat, Looper, Tuner, Spectrum, Spectral Resonator, Spectral Time, Channel EQ, Utility, Gated Delay, Shifter, Vocoder, Corpus
- **Native Max for Live**: LFO, Envelope Follower, Shaper, Expression Control, etc.

### 5.2 Official packs (`src/knowledge/packs/`)

Index of Ableton + Cycling '74 packs. For each pack: name, category, main devices/samples, URIs. Enables "load a techno kick from pack X".

### 5.3 Music theory (`src/knowledge/`)

- `scales.json` — 38 scales (Major, Natural/Harmonic/Melodic Minor, Dorian, Phrygian, Lydian, Mixolydian, Locrian, Major/Minor Pentatonic, Blues, Hirajoshi, Ryukyu, Whole tone, Chromatic, etc.) with degrees and tensions.
- `chords.json` — common voicings by genre (jazz, pop, neo-soul).
- `grooves.json` — native Live grooves indexed.
- `midi.json` — General MIDI map, CC standards (modulation, expression, sustain), velocity curves.

### 5.4 BPM/genre/key reference

Usual BPM and key ranges per genre — house 120-128, techno 125-135, D&B 170-180, trap 130-150, etc.

---

## 6. Recipes (`recipes/`)

Declarative JSON the server expands into tool sequences. Inspired by `tdmcp/recipes/feedback_network_basic.json`.

Example:

```jsonc
// recipes/drums/tech-house-kit.json
{
  "name": "Tech House Drum Kit",
  "description": "Pre-configured drum rack: punchy kick, analog clap, 909 hat, open ride, shaker perc, sub kick.",
  "tags": ["drums", "tech-house", "house"],
  "tempo_range": [120, 130],
  "steps": [
    { "tool": "create_midi_track", "params": { "index": "$next" } },
    { "tool": "set_track_name", "params": { "name": "Drums" } },
    { "tool": "load_device", "params": { "uri": "Live:Instruments:DrumRack" } },
    { "tool": "drum_rack_load_sample", "params": { 
        "pad": 36, "sample": "Live:Samples:Drums:Kick:HouseKick_01" } },
    { "tool": "drum_rack_load_sample", "params": {
        "pad": 38, "sample": "Live:Samples:Drums:Clap:AnalogClap_03" } },
    // ... more pads
    { "tool": "load_device", "params": { "uri": "Live:AudioEffects:DrumBuss" } },
    { "tool": "device_set_param", "params": { 
        "device": "$last", "name": "Drive", "value": 0.3 } },
    { "tool": "create_midi_clip", "params": { "slot": 0, "length": 4 } },
    { "tool": "apply_recipe", "params": { "name": "drums/tech-house-pattern" } }
  ]
}
```

**Initial recipe categories**:

- `drums/` — house, techno, tech-house, D&B (amen, halftime), trap, dembow, hip-hop boom-bap, garage, breaks
- `bass/` — sub 808, reese, acid, rolling tech-house bass, jazz upright, slap bass
- `chords/` — pop pads, jazz extended, neo-soul Rhodes, lo-fi chops, ambient pad layers
- `racks/` — sidechain rack (kick→bus), parallel comp, vocal chain (de-ess + comp + EQ + reverb), light mastering chain, lo-fi tape
- `arrangements/` — 4/6/8-minute skeletons per genre (intro/build/drop/breakdown/outro with locators)
- `mixing/` — gain staging starter, master bus, drum bus, vocal bus
- `live_performance/` — Push 3 standalone template, looper setup, DJ deck simulator

### 6.1 Generators vs recipes (keep them separate)

Learned from wstierhout, which splits static scaffolds from algorithmic generation. **Recipes** are declarative JSON that expand into a fixed sequence of tool calls (the example above). **Generators** are parameterized *algorithms* that compute note data on the fly, then feed `add_notes` — they are not JSON templates. Mixing the two into one "recipes" bucket (as earlier drafts did) makes both harder to reason about.

Initial generators (`src/generators/`, exposed as tools — see §8.1):

- **Rhythm**: euclidean (`euclid(steps, pulses, rotation)`), probability-humanize, swing/groove apply
- **Harmony**: chord-progression from a key+genre table (50+ progressions), jazz voicings, voice-led melody over a progression
- **Bass**: walking bassline, arpeggiated/rolling bass from a chord track
- **Transforms** (take existing notes → new notes): transpose, invert, retrograde, augment/diminish, to-scale, humanize

Recipes may *call* generators (a drum recipe invokes the euclidean generator for its hats), but the two stay in separate modules.

---

## 7. create → verify → preview loop

The central mechanism that sets ableton-mind apart from dumb OSC wrappers.

```
                ┌────────────┐
                │  LLM gens  │
                └─────┬──────┘
                      │ calls tool (create track, load device…)
                      ▼
              ┌──────────────────┐
              │ ableton-mind     │ executes via bridge
              └─────┬────────────┘
                    │
                    ▼
              ┌──────────────────┐
              │ verify           │ re-reads state (lists tracks, devices, clips)
              └─────┬────────────┘
                    │  diff vs intent
                    ▼
                ┌──────────┐  ok? ─► proceed
                │ Verdict  │  
                └────┬─────┘  divergence? ─► retry with correction
                     │ (max N attempts)
                     ▼
              ┌──────────────────┐
              │ preview          │ (optional, on-demand)
              └─────┬────────────┘
                    │
       ┌────────────┼────────────┐
       ▼            ▼            ▼
  Session JSON  Render audio  Screenshot UI
   (snapshot)    8 bars WAV   via macOS
```

**Verify** (always):
- After each batch, reads the relevant state and compares against the expected schema.
- Detects: device in the wrong slot, parameter out of range, empty clip when it should have notes.
- Tools return `{ ok, verified, diff }` instead of just `ok`.

**Preview** (optional, on demand):
- `preview_session_state` — lean session JSON for the LLM to "see" structure.
- `preview_render` — N-bar bounce via `Song.export_audio` (Live 12.1+) or freeze; runs as a **job** (poll/cancel), since rendering blocks.
- `preview_spectrogram` ⭐ — the strongest "let the LLM hear" path (borrowed from wstierhout's `visualize_audio_file`). Renders a bounce, then returns a **log-frequency spectrogram + waveform PNG via MCP `ImageContent`**, so a vision-capable model literally sees the rhythm, pitch contours, transients and reverb tails. Cross-platform, unlike a Live-window screenshot.
- `analyze_audio` ⭐ — numeric verdict on a bounce: sample peak, **ITU-R BS.1770-4 integrated LUFS**, 4× oversampled true peak, 7-band spectral balance, stereo correlation/width. Loudness-matched A/B compare against a reference track. This gives the **verify loop an audio verdict**, not only a structural diff.
- `preview_screenshot` — captures the Live window via macOS `screencapture -l <window-id>` (bridge identifies the pid). Kept as a fallback; spectrogram is preferred because it works headless and on Windows.
- All returned as MCP resources (image or audio) for the LLM to consume.

---

## 8. MCP surface — tools, resources, prompts

### 8.1 Tools — consolidate, don't proliferate

> **Design correction (Dec 2026).** An earlier draft targeted ~180 fine-grained tools. wstierhout's lived lesson: their 2.0 **replaced 156 single-property 1.x tools with 73 consolidated ones**, on the rationale that a large tool list bloats the client context and is widely observed to degrade tool-selection accuracy (a general LLM-tooling effect, not something measured on this repo — treat the ~60–80 target as a hypothesis to validate, not a proven number). Two mitigations, both seen in the field:
>
> 1. **Consolidate.** One `set_track_properties { index, props: {...} }` instead of ten `set_track_*` tools. One `set_device_params` (batch, by name) instead of per-parameter setters. The domain table below is a map of *capabilities*, not a 1:1 tool count.
> 2. **Opt-in toolsets** via `ABLETON_MIND_TOOLSETS` (env or config), like zdhoward/wstierhout. A default set loads the common domains; advanced/niche domains load on demand so the active tool count stays manageable per client.
>
> **Target: ~60–80 consolidated tools in the default set**, not ~180.
>
> **Today:** 49 tools. `ABLETON_MIND_TOOLSETS` works, but leaving it unset loads *every* toolset for backward compatibility, so the "loaded by default" column below is still a target. `mix`, `racks`, `modulation` and `midimap` are reserved names with no tools yet.
>
> | Toolset | Loaded by default? | Domains |
> |---|---|---|
> | `core` | ✅ | transport, track, clip (MIDI+audio), scene, device, browser, introspection |
> | `arrange` | ✅ | arrangement, automation |
> | `create` | ✅ | recipes, generators |
> | `mix` | ✅ | mixer, groove |
> | `racks` | opt-in | rack CRUD, macros, chains |
> | `modulation` | opt-in | Live-12 M4L modulators |
> | `offline` | opt-in | `.als`/`.adv` inspection (§4.22) |
> | `audio` | opt-in | render/spectrogram/analyze (§7) |
> | `perform` | opt-in | Push / Move |
> | `midimap` | opt-in | CC/note/key mapping |

Capability sketch by domain (final names TBD; convention `snake_case`; counts are capabilities, consolidated into fewer tools):

| Domain | Examples | Estimated count |
|---|---|---|
| Transport | `play`, `stop`, `set_tempo`, `set_time_signature`, `tap_tempo`, `set_metronome`, `set_loop`, `add_cue_point`, `undo`, `redo` | 15 |
| Track | `create_midi_track`, `create_audio_track`, `create_return_track`, `delete_track`, `duplicate_track`, `group_tracks`, `move_track`, `set_track_name`, `set_track_color`, `set_track_mute`, `set_track_solo`, `set_track_arm`, `set_track_volume`, `set_track_pan`, `set_track_send`, `set_input_routing`, `set_output_routing`, `set_monitoring`, `freeze_track`, `flatten_track`, `get_track_info` | 25 |
| Clip (MIDI) | `create_midi_clip`, `delete_clip`, `add_notes`, `replace_notes`, `remove_notes`, `get_notes`, `quantize_clip`, `humanize_clip`, `transpose_clip`, `apply_scale`, `set_clip_loop`, `set_clip_color`, `set_clip_name`, `set_launch_mode`, `set_launch_quantization`, `set_note_probability`, `set_note_mpe` | 20 |
| Clip (audio) | `create_audio_clip`, `set_warp_mode`, `set_warping`, `set_clip_gain`, `set_pitch`, `add_warp_marker`, `move_warp_marker`, `delete_warp_marker`, `slice_to_midi`, `reverse_clip`, `set_clip_fade` | 12 |
| Scene | `create_scene`, `delete_scene`, `duplicate_scene`, `fire_scene`, `capture_scene`, `set_scene_name`, `set_scene_tempo`, `set_scene_time_signature` | 10 |
| Device | `load_device`, `delete_device`, `move_device`, `toggle_device`, `set_device_param`, `set_device_params_batch`, `set_device_param_by_name`, `get_device_info`, `load_preset`, `save_preset`, `sidechain_config` | 15 |
| Rack | `create_rack`, `add_chain`, `delete_chain`, `set_chain_zones`, `set_macro`, `map_param_to_macro`, `unmap_macro`, `drum_pad_load`, `drum_pad_set_choke` | 12 |
| Automation | `list_envelopes`, `add_automation_point`, `clear_automation`, `set_automation_mode`, `bulk_automation_curve`, `disable_automation` | 8 |
| Modulation | `add_modulator`, `map_modulator`, `set_modulator_depth`, `list_modulations` | 5 |
| Browser | `browse`, `search_browser`, `resolve_uri`, `list_packs`, `list_user_library` | 6 |
| Arrangement | `place_clip`, `move_clip`, `delete_arrangement_clip`, `resize_clip`, `add_locator`, `set_time_selection`, `consolidate`, `crop`, `insert_silence`, `set_tempo_automation` | 12 |
| Mixer | `set_master_volume`, `set_crossfader`, `set_cue_volume`, `set_channel_eq`, `set_send_pre_post` | 6 |
| Recording | `arm_session_record`, `start_arrangement_record`, `set_count_in`, `set_record_quantize`, `take_lane_op` | 6 |
| View | `select_track`, `select_clip`, `select_scene`, `select_device`, `show_session_view`, `show_arrangement_view`, `show_detail`, `show_message`, `close_all_uis` | 9 |
| MIDI map | `map_cc`, `map_note`, `map_key`, `unmap`, `list_mappings` | 5 |
| Groove | `load_groove`, `apply_groove`, `set_global_groove` | 3 |
| Push/Move | `push_set_mode`, `push_set_pad_color`, `move_transfer_set` | ~5 |
| Recipes | `list_recipes`, `apply_recipe`, `apply_recipe_with_overrides` | 3 |
| Introspection | `get_session_snapshot`, `get_track_snapshot`, `diff_session` | 3 |
| Preview/Audio | `render_preview`, `preview_spectrogram`, `analyze_audio`, `screenshot_live` | 4 |
| Offline | `als_summarize`, `als_diff`, `als_lint`, `als_extract_midi`, `parse_rack` | 5 |
| Generators | `gen_euclid`, `gen_progression`, `gen_voiceled_melody`, `gen_walking_bass`, `transform_notes` | 6 |
| **Total capabilities** | ~195, **consolidated into ~60–80 tools across toolsets** | |

### 8.2 MCP Resources

- `live://session/state` (live snapshot, refreshes every N seconds)
- `live://session/timeline` (arrangement clips as JSON)
- `live://browser/tree` (cached, invalidated on event)
- `live://devices/catalog` (knowledge base)
- `live://recipes/index`
- `live://transport/now` (push of tempo, beat, is_playing — server-side updates)

### 8.3 MCP Prompts (templates)

- `compose_track` — "compose a track in style X with Y bars"
- `mix_balance` — "balance the levels of the tracks"
- `arrange_session` — "extend this loop into a full arrangement"
- `sound_design` — "create a Wavetable patch in style X"
- `mastering_chain` — "set up a light mastering chain"

---

## 9. Transport / install / distribution

Same as tdmcp:

| Channel | Package | Audience |
|---|---|---|
| Claude Desktop | `.mcpb` (Claude Desktop Bundle, ex-`.dxt`) | Non-technical user, 1 click |
| Claude Code / Cursor / Codex | npm `ableton-mind` | Devs |
| Smithery | hosted | Multi-client cloud |
| Docker | container | CI / sandboxes |
| GitHub release | direct binary | Air-gapped |

**Remote Script** installs in:

- macOS: `~/Music/Ableton/User Library/Remote Scripts/AbletonMind/`
- Windows: `~/Documents/Ableton/User Library/Remote Scripts/AbletonMind/`

Setup script (`ableton-mind setup`) creates a symlink/copy + opens Live to activate it under Preferences → Link/Tempo/MIDI → Control Surface.

### 9.1 Permissions, safety & privacy posture

A tool that mutates someone's unsaved Live set needs a safety story. ahujasid has none beyond "save your work first"; zdhoward has the strongest model and is worth copying wholesale:

- **Read-only is opt-in.** The bridge config ships `read_only: false` with all four classes granted, so the product works out of the box; setting `read_only: true` blocks every mutation. (Cycle A decision. This plan originally proposed read-only by default.)
- **Capability groups.** Mutation unlocks per group: `transport` (play/launch/select/view), `edit` (track/clip/device edits, recording), `files` (MIDI/audio import-export), `delete` (deletion). An empty/malformed list grants nothing. The server never edits its own config to grant itself access.
- **Bridge enforcement.** The Python bridge checks permissions on every call; `read_only` always wins. An independent second check in the TS server is not built.
- **Delete needs human confirmation.** Destructive deletes use MCP elicitation (a confirmation form), or `confirm: true` for clients without it. The flow is built, but no delete tool uses it yet. Still planned: binding the confirmation to the exact objects read, refusing with `stale_target` if the set changed meanwhile.
- **Audit log** (`"audit": true` in `bridge.json`): allowed writes logged by method+permission name (no args); denials always logged.
- **Authenticated loopback bridge** (see §3.2.1) — shared secret, no bare open port.
- **Privacy / no telemetry.** Unlike ahujasid (which opt-in captures prompts + MIDI + device settings for a training dataset), ableton-mind ships **no telemetry and no dataset capture**. This is an explicit product stance, not just a default. If grooves/samples are ever bundled, reference the user's installed packs rather than redistributing copyrighted content (the licensing landmine ntworm sidesteps with a BYO corpus).

---

## 10. Complementary CLI (`ableton-mind-agent`, `ableton-mind doctor`)

Mirroring `tdmcp-agent`:

- `ableton-mind doctor` — checks: Live running? Remote Script enabled? Port free? Live version ≥ 11? Python inside Live OK?
- `ableton-mind agent` — local REPL that uses the knowledge base + recipes without requiring Claude (optional OpenAI/Anthropic key support).
- `ableton-mind probe` — discovers a running Live and dumps a snapshot.

---

## 11. Known risks & limitations

| Risk | Mitigation |
|---|---|
| Remote Scripts run single-threaded on the audio thread. Long operations (loading a 5GB pack, rendering, freeze) block and time out MCP clients. | **Jobs pattern** (§3.2.1): such tools return `{ status:"running", job_id }` immediately; the client polls `job.status` / `job.cancel`. Short work still runs synchronously via `schedule(...)`. (Borrowed from wstierhout `record_section` and zdhoward operation handles.) |
| Live 12 moved Python to 3.11 — Live 10/11 uses 3.7. | The bridge keeps 3.7+ compatibility or a "live12-only" flag. Recommend Live 11+. |
| VST/AU plugins only expose automatable params (up to 128 in VST2). | Limit documented, fallback: uses preset.fxp/.aupreset. |
| Audio render via `Song.export_audio` is Live 12.1+ only. | For previous versions, uses freeze track + read frozen file. |
| Push 3 standalone over WiFi has latency. | Move sync recommended for transfers. |
| Loading a device by URI changes between versions/packs. | The knowledge base has versioned URIs; `resolve_uri` does fuzzy matching. |
| AbletonOSC and ableton-mind fighting over the same port. | Detected at startup, migration offered. |
| MCP protocol payload limits — a session with 200 tracks produces a huge resource. | Paginated resource: `live://session/state?tracks=10-20`. |

---

## 12. Phased roadmap

### Status (2026-12-23)

"Done" means the scope below is built and tested, not just started. Several phases were closed in `PROGRESS.md` against a narrower scope than this section defines; this table uses the definitions here.

| Phase | Status | Built | Still open |
|---|---|---|---|
| 0 — Spike | ✅ Done | End-to-end smoke against Live 12.4.1 | — |
| 1 — ahujasid parity | 🟡 Mostly | 22/22 tools, verify loop, undo steps, browser | Real-Live smoke in CI |
| 2 — AbletonOSC parity | 🟡 Partial | 7 listener events, `live://session/state` | Most LOM getters/setters: mute/solo/arm/pan/sends writes, routing, scene editing, deletes |
| 3 — Knowledge & recipes | 🟡 Mostly | 55 device schemas, scales, set-parameter-by-name, 14 recipes, generators | 16 more recipes; packs, grooves, chords |
| 4 — Advanced coverage | 🟡 Started | Clip envelopes and arrangement automation points | Racks, modulation, MPE, warp markers, take lanes |
| 5 — Preview & feedback | 🟡 Partial | Snapshot/diff, LUFS and spectrogram of existing `.wav` | Rendering from Live (`bounce` returns not-implemented) |
| 6 — Push & Move | 🟡 Started | Push pad/button/mode LEDs | Hardware validation (TD-030), encoders, Move |
| 7 — Distribution & docs | 🟡 Mostly | npm, `.mcpb`, MCP Registry, Docker build, docs in EN and PT, cookbook | Hosted Glama/Smithery releases, recipe gallery with audio |
| 8 — Long tail | 🟡 Slice 1 | Read-only M4L/plug-in introspection, Link status | Everything else |

Work outside the original phases, from the [Dec 2026 competitor analysis](_workspace/competitive-analysis-2026-12.md):

| Cycle | Status | Built | Still open |
|---|---|---|---|
| A — Safety | ✅ Merged (#19) | Auth, permissions, audit log, delete-confirmation flow | Tools that use the `delete` and `files` classes |
| B — Concurrency | ✅ Merged (#20) | `expected_rev` and `operation_id` on 7 writes, `undo_excluded`, job registry | Remaining writes; first real job; selective rollback |
| C — Creative | ✅ Merged (#21) | 4 generators, 7 transforms, clip notation, toolsets | More generators; recipes calling generators |
| D — Offline & audio | ✅ Merged (#22 via #21) | `.als`/`.adv` summary, LUFS, spectrogram | `.als` diff, lint, MIDI extraction; spectral balance; A/B compare |

### Next, in order

1. **Validate `0.1.2` on real Live.** Cycles A–D ship in `0.1.2` with automated tests only; run and record the smoke test.
2. **Everyday LOM gaps.** Delete/duplicate for tracks, clips, scenes and devices (first users of delete confirmation); remove/replace notes; mute, solo, arm, pan and sends; scene create/edit. Extend `expected_rev` to each new write.
3. **Close the audio loop.** Render from Live as a cancellable job, then feed the result to `audio_analyze` and `audio_spectrogram`.
4. **Depth.** Rack CRUD and macros, arrangement clip editing, audio clips and warp markers.
5. **Unclaimed ground.** Live 12 modulation, per-note MPE, Push/Move. Push needs hardware first.

Independent of that order: `.als` diff and lint need no running Live, so they can be built at any time and can double as CI fixtures.

### Original phase definitions

### Phase 0 — Spike (1-2 weeks)
- Repo scaffold copying `tdmcp` (TS+Node, tsup, biome, vitest, MCP SDK).
- Minimal Python bridge: TCP server, JSON-RPC dispatch, 5 handlers (play, stop, tempo, list tracks, create midi clip).
- TS client in the MCP server.
- 1 MCP tool: `play` end-to-end.
- Doc `docs/architecture.md`.

### Phase 1 — Parity with ahujasid (2-3 weeks)
- ahujasid's 22 tools working + verify loop.
- Transactions with unitary undo.
- Browser tree.
- Smoke tests running against real Live in CI (macOS runner).

### Phase 2 — Parity with AbletonOSC (3-4 weeks)
- All LOM getters/setters/methods (Song, Track, Clip Slot, Clip, Scene, Device, View).
- Listeners → MCP notifications.
- `live://session/state` resource.

### Phase 3 — Knowledge & Recipes (3-4 weeks)
- Schemas for the 50+ native devices.
- 30 recipes (drums, bass, chords, racks, mixing).
- `set_device_param_by_name` tool resolving via knowledge.
- `apply_recipe` tool.

### Phase 4 — Advanced coverage (4-6 weeks)
- Full automation (arrangement + clip envelopes).
- Modulation (Live 12).
- Deep racks (drum, instrument, audio, MIDI).
- Per-note MPE, probability.
- Granular warp markers.
- Take lanes.

### Phase 5 — Preview & Feedback (2-3 weeks)
- `render_preview` (8-bar bounce).
- `screenshot_live` (macOS + Windows).
- Session diff (previous snapshot vs current).

### Phase 6 — Push & Move (3-4 weeks)
- Push 1/2/3 LEDs/pads/modes.
- Move sync.

### Phase 7 — Distribution & Docs (2-3 weeks)
- `.mcpb` (Claude Desktop).
- Smithery listing.
- Docker.
- VitePress docs with English root and `docs/pt` localization.
- Prompt cookbook.
- Recipe gallery with rendered audio.

### Phase 8 — Long tail
- Max for Live patcher introspection.
- VST3 sidecar (expanded params).
- Integration with remote DAW (Live Link).
- Mobile Push companion.

**Original estimate** (before work started): ~6 months of one person full-time to reach a solid v1.0 (Phases 0-5). Phases 6-8 are post-1.0 roadmap.

---

## 13. Decisions

These were open when the plan was written. The code has since settled most of them: TypeScript server, TCP JSON-RPC, the name `ableton-mind`, MIT, Mac first, hybrid device knowledge and an authenticated bridge all follow the recommendation ([ADR-0001](_workspace/decisions/0001-stack-and-transport.md)). The exceptions:

- **Minimum Live version:** Live 12 is the only version with a recorded smoke test; Live 11 is untested.
- **Permission model:** mutation is on by default, not read-only (Cycle A).
- **Concurrency:** `expected_rev` is enforced when supplied, optional otherwise (Cycle B).
- **AbletonOSC transport:** not built.
- **Preview rendering:** analysis is built, rendering is not.

| Question | Options | Initial recommendation |
|---|---|---|
| MCP server language | TypeScript (= tdmcp), Python (= ahujasid) | **TypeScript** — coherence with tdmcp, better MCP ecosystem in TS, better Zod tooling. |
| bridge↔server transport | TCP socket JSON-RPC, WebSocket, OSC | **TCP JSON-RPC** as primary + optional OSC. |
| Minimum Live version | 10, 11, 12 | **Live 11** — drops few users, gains take lanes / MPE / probability. |
| AbletonOSC support | Drop-in replacement or coexist? | **Coexist** — flag to use OSC as transport. |
| Final name | `ableton-mind`, `abletonmcp`, `livemcp`, other | **ableton-mind** is already the directory. Good name (mirrors tdmcp as "mind designer"). |
| License | MIT (= tdmcp), AGPL, Apache 2.0 | **MIT** — aligned with tdmcp. |
| Windows support | day 1 or Mac first | **Mac first** (Live is more used on Mac, faster dev), Windows in Phase 1. |
| Device knowledge: scrape or manual | Live has `Default.adv` in XML, extractable; or manual with Ableton docs | **Hybrid** — `scripts/extract-device-schemas.mjs` gets the base, manual completes. |
| Preview rendering | Real bounce (slow) or MIDI/audio simulation (fast, imperfect) | **Real bounce** opt-in (as a job), default = JSON snapshot; add spectrogram image + LUFS analysis (§7). |
| Tool granularity | ~180 fine-grained vs ~60–80 consolidated + toolsets | **Consolidated + opt-in toolsets** (§8.1) — fine-grained tools hurt model tool-selection. |
| Concurrency/safety model | Advisory read-before-write vs enforced `expected_rev` + idempotency + honest `undo_excluded` | **Enforced** (§2, §3.2) — retrofitting optimistic concurrency later is expensive, so build it in from Phase 0. |
| Permission model | Open mutation vs read-only-by-default + capability groups + delete elicitation | **Read-only default + capabilities** (§9.1). |
| Bridge security | Bare `TCP:9876` vs authenticated signed loopback | **Authenticated** (§3.2.1) — a bare local port lets any process drive Live. |

---

## 14. Final comparison

Updated Dec 2026 against the real field (not the two-project world of the original draft). Legend: ✅ full · 🟡 partial · ❌ none · 🎯 planned for ableton-mind.

| Capability | ahujasid | wstierhout | ntworm | xiaolaa2 | zdhoward | OSC wrappers | **ableton-mind (target)** | **today (2026-12-23)** |
|---|---|---|---|---|---|---|---|---|
| MCP tools | ~22 | 73 | ~97 | ~40 | 57 | ~30 | 🎯 **~60–80 (toolsets)** | 49 |
| LOM coverage | ~10% | ~70% | ~75% | ~50% | ~60% | ~95% getters | 🎯 **~100%** | 🟡 partial |
| Device knowledge base | ❌ | 🟡 "curated" | 🟡 by-name | ❌ | ❌ | ❌ | 🎯 **50+ full schemas** | ✅ 55 schemas |
| Recipes **+ generators** | ❌ | ✅ both | 🟡 generators | ❌ | ❌ | ❌ | 🎯 **both, extensible** | ✅ both (14 + 4) |
| Verify loop | ❌ | ✅ receipts/diff | ✅ write-then-verify | ✅ rev/rollback | ✅ outcome states | ❌ | 🎯 **yes + audio verdict** | 🟡 read-back + diff, no audio |
| Preview the LLM can "see" | 🟡 MIDI xform | ✅ **spectrogram img** | 🟡 numeric | ❌ | ❌ | ❌ | 🎯 **spectrogram + LUFS** | 🟡 existing `.wav` only |
| Optimistic concurrency (`expected_rev`) | ❌ | 🟡 session_diff | 🟡 snapshots | ✅ **best** | 🟡 stale_target | ❌ | 🎯 **yes** | 🟡 7 writes |
| Idempotency keys | ❌ | 🟡 op ids | ❌ | ✅ | 🟡 handles | ❌ | 🎯 **yes** | 🟡 7 writes |
| Honest undo (`undo_excluded`) | ❌ | 🟡 | ❌ | ✅ **best** | 🟡 | ❌ | 🎯 **yes** | 🟡 7 writes |
| Reactive listeners | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ (OSC) | 🎯 **yes (MCP notif)** | 🟡 7 events |
| Automation envelopes | ❌ | ✅ | 🟡 clip | 🟡 roadmap | 🟡 | 🟡 | 🎯 **complete** | 🟡 write points |
| Deep racks (CRUD/macros) | 🟡 drum load | 🟡 | 🟡 | 🟡 | 🟡 | 🟡 | 🎯 **full CRUD** | ❌ |
| Modulation (Live 12 M4L) | ❌ | ❌ | ❌ | ❌ | ❌ | 🟡 | 🎯 **complete — unclaimed** | ❌ |
| Per-note MPE | ❌ | ❌ | ❌ | 🟡 roadmap | ❌ | 🟡 | 🎯 **yes — unclaimed** | ❌ |
| Offline `.als` inspect/lint/diff | ❌ | ✅ | ✅ | ❌ | 🟡 scan | ❌ | 🎯 **yes** | 🟡 inspect only |
| Push / Move | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | 🎯 **yes — nobody does this** | 🟡 Push LEDs, no hardware test |
| Read-only default + permissions | ❌ | 🟡 hints | 🟡 | 🟡 guards | ✅ **best** | ❌ | 🎯 **yes** | 🟡 permissions; writes on by default |
| Authenticated bridge | ❌ | ❌ loopback | ❌ | 🟡 password | ✅ signed | ❌ | 🎯 **yes** | ✅ |
| No telemetry / privacy-first | ❌ opt-in capture | ✅ | ✅ | ✅ | ✅ | ✅ | 🎯 **explicit stance** | ✅ |
| `docs/pt` localization | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | 🎯 **yes** | ✅ |
| DXT/MCPB 1-click + doctor | ❌ | ✅ | ✅ (Win) | 🟡 | 🟡 | ❌ | 🎯 **yes** | ✅ |

**Reading of the table:** no single rival is close to the full row of ✅s — but several now match ableton-mind on any *individual* differentiator. The win condition is the **target column being the only one that is ✅ across the whole table at once**, plus the three columns nobody else touches (modulation, MPE, Push/Move). Execution and totality, not novelty.

---

## 15. Next steps

See ["Next, in order" in §12](#next-in-order).

---

*Planning document for ableton-mind. Reconciled with the code on 2026-12-23.*
