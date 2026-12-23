# Knowledge base

JSON estático embarcado no pacote. Objetivo: **o LLM nunca chuta nome, range, default ou unidade de parâmetro**.

## O que está indexado

- **55 devices nativos** do Live 12: instrumentos, efeitos de áudio e efeitos MIDI.
- **Escalas** com seus intervalos.

Packs, grooves, voicings de acordes e padrões MIDI estão [planejados](../roadmap).

> Spec: [PLAN.md §5](https://github.com/Pantani/ableton-mind/blob/main/PLAN.md).

## Schema de device (exemplo)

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

## Como é usada

`device_get_parameters` lê o device no Live e acrescenta unidade e descrição do schema correspondente. `device_set_parameter` acha o parâmetro pelo nome no device real, ajusta e lê de volta.

O range informado pelo Live sempre vale. O schema descreve o que aparece no device, como 0–100 %, mas o Live pode expor o mesmo parâmetro como 0–1. Use valores no range que `device_get_parameters` devolveu.

## Extração

Pipeline em `scripts/extract-device-schemas.mjs` combina:

- Introspecção via bridge (`device_get_parameters`).
- Parsing de `Default.adv`.
- Curadoria manual.

Detalhes da skill `device-schema-extraction` no harness.
