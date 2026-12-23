# Cycle C contract — Creative: generators + compact clip notation + opt-in toolsets

Stacked on Cycle B (branch `Pantani/impl-cycle-c-creative`, already current with main). Realizes PLAN.md §6.1 (generators split from recipes), §8.1 (toolsets), and the wstierhout compact-notation idea. Binding for both `live/` and `src/`.

Keep everything **additive and backward-compatible**. No new runtime npm deps (pure TS for generation/parsing). py37-safe on the bridge.

## 1. Bridge (`live/AbletonMind/`) — one small addition

- New handler `clip.get_notes` (PERMISSION="read"): given a clip target (match the arg shape `clip.add_notes` already uses — same track/slot addressing), return
  `{ "notes": [ {pitch,start,duration,velocity,mute, probability?} ... ], "rev": <clip rev> }`
  using `revision.clip_rev` for `rev`. Sort notes canonically (by start, then pitch). This fills the read-rev gap for clips and enables transforms + notation round-trip.
- Register it; add a unit test (fake clip with notes → correct payload + stable rev). Keep all existing tests green.
- No new capability string needed (Cycle B's set stands).

## 2. Server generators (`src/generators/`, pure TS) + tools

Pure functions (no I/O), each with unit tests:
- `euclid(steps, pulses, rotation)` → beat positions
- `chordProgression(key, genreOrPattern)` → chord note sets (ship a small, real starter table; reuse `src/knowledge/scales.json`/chords if present)
- `voiceLedMelody(progression, opts)` → melody notes
- `walkingBass(progression, opts)` → bass notes
- `transformNotes(notes, op, opts)` where op ∈ {transpose, invert, retrograde, augment, diminish, to_scale, humanize} — **pure**: takes notes in, returns notes out.

Expose as MCP tools in a new `src/tools/generators.ts`:
- Creator tools (`gen_euclid`, `gen_progression`, `gen_voiceled_melody`, `gen_walking_bass`): compute notes, **write them to a target clip** via the existing `clip.add_notes` bridge path, AND return the generated notes in the result. Annotations: not read-only, not destructive, `idempotentHint:false`. They are `edit`-class (respect Cycle A permissions automatically through the bridge).
- `transform_notes` tool: accepts either an inline `notes` array OR a clip target (reads via the new `clip.get_notes`); applies the transform; **returns** the transformed notes and optionally writes them to a *target* clip/slot the caller names (never mutate-in-place — there is no remove/clear-notes handler, so write-back goes to a caller-specified clip). readOnlyHint when only returning; not destructive.
- Keep generators **separate from recipes** (recipes may later call generators; do not merge the modules).

## 3. Compact clip notation (`src/`, pure TS parser) + tools

- Parser module `src/notation/clip-notation.ts`: a compact text DSL. Minimum grammar (document it in the module): notes as `bar.beat` or `bar|beat` positions with pitch (name+octave like `C3` or MIDI number), optional duration and velocity, e.g. `1|1 C3 1/4 v100; 1|3 E3; 2|1 G3`. Provide `parseNotation(text, opts) -> notes[]` and `renderNotation(notes, opts) -> text`, round-trippable. Unit-test round-trip.
- Tools: `clip_write_notation` (parse → write via `clip.add_notes`), `clip_read_notation` (read via `clip.get_notes` → render string). This is a token-efficient alternative to JSON note arrays, not a replacement — keep `clip_add_notes`.

## 4. Opt-in toolsets (`src/tools/index.ts`)

- Assign every tool to a toolset: `core` (transport, track, clip, scene, device, browser, introspection), `arrange` (arrangement, automation), `create` (recipes, generators, notation), `mix` (mixer/groove if present), `racks`, `modulation`, `offline`, `audio`, `perform` (push), `midimap`, plus `jobs`/`meta` as needed. Put each existing tool in the right set.
- Env `ABLETON_MIND_TOOLSETS` (comma-separated): **unset → load ALL tools (today's behavior, backward-compatible)**; when set → load only tools in the named toolsets (always implicitly include a tiny always-on set: the handshake/health/meta tools). Trim/normalize names; unknown names ignored with a logged warning.
- Expose the resolved toolset selection in a startup log line. Add a unit test: unset = full registry; a subset env = only those tools (+ always-on).

## 5. QA gate

- Bridge (py37): `clip.get_notes` payload + rev; existing green.
- Server (vitest): each generator pure-function (deterministic) + its tool writing via a mocked bridge; `transform_notes` inline + clip-read paths; notation parse/render round-trip + the two notation tools; toolset gating (unset=all, subset=filtered, always-on present); annotations correct. All existing green.
- Full gate: `typecheck`, `lint`, `test`, `lint:py`, `test:bridge`. Update `dxt/manifest.json` to list any NEW tools (keep the manifest↔registry validation test green). No new runtime deps. Do not commit/push/publish.
