# Knowledge base

Static JSON shipped with the package. Goal: **the LLM never guesses parameter name, range, default, or unit**.

## What is indexed

- **55 native Live 12 devices**: instruments, audio effects and MIDI effects.
- **Scales** with their intervals.

Packs, grooves, chord voicings and MIDI standards are [planned](../roadmap).

> Spec: [PLAN.md §5](https://github.com/Pantani/ableton-mind/blob/main/PLAN.md).

## Device schema (example)

```jsonc
{
  "id": "ableton.wavetable",
  "name": "Wavetable",
  "category": "instrument",
  "parameters": [
    { "index": 0, "name": "Osc 1 Position", "min": 0, "max": 100, "default": 0, "unit": "%" }
  ]
}
```

## How it is used

`device_get_parameters` reads the live device and adds the unit and description from the matching schema. `device_set_parameter` then finds the parameter by name on the live device, sets it and reads it back.

The range Live reports always wins. A schema describes what you see in the device, such as 0–100 %, while Live may expose the same parameter as 0–1. Set values in the range `device_get_parameters` returned.
