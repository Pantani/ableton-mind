# Roadmap

Where ableton-mind is and what comes next. The full spec lives in [PLAN.md](https://github.com/Pantani/ableton-mind/blob/main/PLAN.md). Order can change; there are no dates here on purpose.

*Last updated: 2026-12-23.*

## What 0.1.2 added

| | `v0.1.1` | `v0.1.2` |
|---|---|---|
| MCP tools | 36 | 49 |
| Bridge protocol | 0.1, no authentication | 0.2, authenticated |
| Local copilot | Yes | Yes |
| Permissions, read-only mode, audit log | No | Yes |
| Conflict detection and safe retries | No | On 7 writes |
| Generators and clip notation | No | Yes |
| Offline `.als` / `.adv` summary | No | Yes |
| Loudness and spectrogram of `.wav` files | No | Yes |

## Next

1. **Validate `0.1.2` on real Live.** It has automated tests, but it still needs a recorded [smoke test](./smoke-test).
2. **Everyday gaps.** Delete and duplicate tracks, clips, scenes and devices, with confirmation. Remove and replace notes. Mute, solo, arm, pan and sends. Scene editing.
3. **Let the assistant hear its work.** Render audio from Live in the background, then analyze it with the loudness and spectrogram tools that already exist.
4. **Depth.** Racks and macros, arrangement clip editing, audio clips and warp markers.
5. **Unclaimed ground.** Live 12 modulation, per-note MPE, Push and Move.

Comparing and linting `.als` files does not need Live running, so it can land at any point.

## Status by area

| Area | Works today | Not yet |
|---|---|---|
| Transport | Play, stop, tempo | Loop, metronome, time signature, cue points |
| Tracks | List, inspect, create, rename, volume | Delete, duplicate, mute/solo/arm, pan, sends, routing |
| MIDI clips | Create, write and read notes, loop, name, launch | Delete, edit or remove existing notes, MPE |
| Audio clips | — | Import, warp, slice |
| Scenes | Launch | Create, edit, delete |
| Devices | Load, read and set parameters by name, inspect M4L and plug-ins | Delete, move, presets, rack editing |
| Automation | Clip envelopes, arrangement points | Reading back lanes, clearing, modes |
| Knowledge | 55 device schemas, scales | Packs, grooves, chords |
| Recipes | 14, across 7 categories | 30, plus a gallery with audio |
| Generators | Euclidean, progression, melody, walking bass, 7 transforms | Swing, arpeggios, jazz voicings |
| Preview | Session snapshot and diff, `.wav` analysis | Rendering from Live |
| Push | Pad, button and mode LEDs, untested on hardware | Encoders, Move |

## Tested on real Live

Core transport, session and track flows passed on Ableton Live 12.4.1 on macOS in June 2026. Everything added since relies on automated tests with a simulated Live. Push is blocked until hardware is available. If you run the [smoke test](./smoke-test) on your setup, please [open an issue](https://github.com/Pantani/ableton-mind/issues) with the result.
