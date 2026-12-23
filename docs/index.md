---
layout: home

hero:
  name: ableton-mind
  text: The definitive MCP for Ableton Live
  tagline: "\"Make me a 128 BPM tech house with a punchy kick, rolling bassline, swung hi-hats.\" — the assistant builds it in Live, reads it back, and tells you what changed."
  actions:
    - theme: brand
      text: I'm an artist
      link: /guide/what-is-ableton-mind
    - theme: alt
      text: Prompt cookbook
      link: /guide/prompt-cookbook
    - theme: alt
      text: Developer reference
      link: /architecture

features:
  - icon: 🎛️
    title: Live tools, not guesses
    details: 49 MCP tools for transport, tracks, clips, scenes, devices, automation, browser and Push, with an optional toolset filter.
  - icon: 🧠
    title: Embedded knowledge base
    details: 55 Live 12 native devices with parameter schemas (name, range, default, unit). The LLM never guesses "Osc 1 Position".
  - icon: 🍳
    title: Recipes and generators
    details: 14 recipes for drums, bass, chords, racks, arrangements, mixing and live performance, plus generators for rhythm, harmony, melody and bass.
  - icon: 🔁
    title: Verify loop
    details: Writes read the state back and report what changed, so the assistant does not have to assume it worked.
  - icon: 📡
    title: Reactive listeners
    details: Tempo, playback, track and clip changes in Live become MCP notifications.
  - icon: 🔒
    title: You stay in control
    details: Authenticated local bridge, permission classes, a read-only mode, conflict detection and no telemetry.
---

## Two ways in

**I make music.** Start with [What is ableton-mind?](./guide/what-is-ableton-mind), then [install from source](./guide/installation), make [your first Live set](./guide/first-live-set), and keep the [prompt cookbook](./guide/prompt-cookbook) open.

**I'm a developer.** Jump to the [architecture](./architecture), [tools reference](./tools/), [knowledge base](./knowledge/), [recipes](./recipes/) and [distribution notes](./distribution).

## Current status

ableton-mind is **alpha**. The current version is `0.1.2`, with 49 tools. Coming from `0.1.1`? [Upgrade the server and the Remote Script together](./guide/installation#upgrading).

Core flows were tested on Ableton Live 12.4.1 on macOS. Features new in `0.1.2` have automated tests but no recorded run on real Live yet.

See the [roadmap](./roadmap) for what works, what is missing and what comes next.
