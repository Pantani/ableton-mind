# Tools

Version `0.1.2` has **49 tools**. The target is roughly 60–80 consolidated tools; see the [roadmap](../roadmap) for what is missing.

⛨ marks tools that support [conflict detection and safe retries](#conflict-detection-and-safe-retries).

## Reference

### `core`

| Tool | What it does |
|---|---|
| `play` | Start playback |
| `stop` | Stop playback |
| `set_tempo` | Set the tempo ⛨ |
| `track_list` | List every track |
| `track_get_info` | Inspect one track |
| `track_create` | Create a MIDI or audio track |
| `track_upsert` | Find a track by name, or create it |
| `track_set_name` | Rename a track ⛨ |
| `track_set_volume` | Set track volume ⛨ |
| `create_midi_clip` | Create an empty MIDI clip |
| `clip_add_notes` | Add notes to a clip ⛨ |
| `clip_fire` | Launch a clip |
| `clip_stop` | Stop a clip |
| `clip_set_name` | Rename a clip ⛨ |
| `clip_set_loop` | Set clip loop points ⛨ |
| `clip_set_envelope` | Replace a clip envelope |
| `scene_fire` | Launch a scene |
| `session_get_info` | Read tempo, scale and track counts |
| `session_link_status` | Read Ableton Link status |
| `session_snapshot` | Capture the session state |
| `session_diff` | Compare against an earlier snapshot |
| `render_preview` | Session preview. Audio bounce is not implemented |
| `browser_get_categories` | List browser categories |
| `browser_load_item` | Load a browser item onto a track |
| `device_get_parameters` | List device parameters, with units from the knowledge base |
| `device_set_parameter` | Set a parameter by name or index ⛨ |
| `device_inspect_patcher` | Inspect a Max for Live device |
| `device_inspect_plugin` | Inspect a VST/AU plug-in |

### `arrange`

| Tool | What it does |
|---|---|
| `arrangement_add_automation_point` | Add an arrangement automation point |

### `create`

| Tool | What it does |
|---|---|
| `list_recipes` | List embedded recipes |
| `apply_recipe` | Run a recipe |
| `gen_euclid` | Euclidean rhythm ⛨ |
| `gen_progression` | Chord progression from a key and genre or roman numerals ⛨ |
| `gen_voiceled_melody` | Melody that follows a progression ⛨ |
| `gen_walking_bass` | Walking bassline over a progression ⛨ |
| `transform_notes` | Transpose, invert, reverse, stretch, fit to scale or humanize ⛨ |
| `clip_write_notation` | Write notes from compact text ⛨ |
| `clip_read_notation` | Read a clip as compact text |

### `offline`

| Tool | What it does |
|---|---|
| `offline_inspect_als` | Summarize a `.als` set without Live |
| `offline_inspect_adv` | Summarize a `.adv` preset without Live |

### `audio`

| Tool | What it does |
|---|---|
| `audio_analyze` | Loudness (LUFS) and peaks of a `.wav` |
| `audio_spectrogram` | Spectrogram image of a `.wav` |

### `perform`

| Tool | What it does |
|---|---|
| `push_set_pad_color` | Color a Push pad |
| `push_set_button_led` | Set a Push button LED |
| `push_set_mode` | Switch the Push mode |

### `meta`

| Tool | What it does |
|---|---|
| `list_prompts` | List MCP prompts |
| `list_resources` | List MCP resources |
| `job_status` | Check a background job |
| `job_cancel` | Cancel a background job |

## Toolsets

Every tool belongs to one toolset. By default all of them load. A shorter list helps some models choose the right tool, so you can select a subset:

```bash
ABLETON_MIND_TOOLSETS=core,create node dist/index.js
```

`meta` always loads. Unknown names are ignored with a warning. `mix`, `racks`, `modulation` and `midimap` are reserved for planned tools and are empty today.

## Conflict detection and safe retries

Tools marked ⛨ take two optional arguments:

- `expectedRev`: the `rev` value from an earlier read. If the fields it covers changed in the meantime, the write is refused and nothing is applied. The tool returns `isError: true` with a message that starts with `state conflict`, not a numeric code. Read again, then decide. `rev` covers the main fields, not every property: for a clip that is name, color, loop and marker positions, mute and notes, but not whether looping is on.
- `operationId`: any unique, non-empty string. Repeating the same call with the same ID returns the first result with `replayed: true` instead of applying it twice. Reusing the ID with different arguments is refused.

Leave both out and the tools behave as before. The bridge remembers the last 256 operation IDs and forgets them when it restarts.

Results also include `undo_excluded`, the properties in that write that Live's undo cannot revert, such as a track name.

## Clip notation

`clip_write_notation` and `clip_read_notation` use a compact text form instead of JSON note lists:

```text
1|1 C3 1/4 v100; 1|3 E3; 2|1 G3 1/2
```

Each note is `bar|beat`, pitch, then optional length and velocity. `C3` is MIDI note 60, and `x` at the end mutes a note. Lengths are fractions of a whole note, so `1/4` is one beat in 4/4. Without them, a note lasts a quarter note at velocity 100.

Generator and notation writes **add** notes to the clip. Running one twice doubles the notes.
