# Tools

A versão `0.1.2` tem **49 tools**. A meta é ficar entre 60 e 80 tools consolidadas; veja no [roadmap](../roadmap) o que falta.

⛨ marca as tools com [detecção de conflito e retry seguro](#deteccao-de-conflito-e-retry-seguro).

## Referência

### `core`

| Tool | O que faz |
|---|---|
| `play` | Inicia a reprodução |
| `stop` | Para a reprodução |
| `set_tempo` | Ajusta o tempo ⛨ |
| `track_list` | Lista todas as tracks |
| `track_get_info` | Inspeciona uma track |
| `track_create` | Cria uma track MIDI ou de áudio |
| `track_upsert` | Acha uma track pelo nome ou cria |
| `track_set_name` | Renomeia uma track ⛨ |
| `track_set_volume` | Ajusta o volume da track ⛨ |
| `create_midi_clip` | Cria um clip MIDI vazio |
| `clip_add_notes` | Adiciona notas a um clip ⛨ |
| `clip_fire` | Dispara um clip |
| `clip_stop` | Para um clip |
| `clip_set_name` | Renomeia um clip ⛨ |
| `clip_set_loop` | Ajusta o loop do clip ⛨ |
| `clip_set_envelope` | Substitui um envelope de clip |
| `scene_fire` | Dispara uma scene |
| `session_get_info` | Lê tempo, escala e contagem de tracks |
| `session_link_status` | Lê o status do Ableton Link |
| `session_snapshot` | Captura o estado da sessão |
| `session_diff` | Compara com um snapshot anterior |
| `render_preview` | Preview da sessão. O bounce de áudio não está implementado |
| `browser_get_categories` | Lista categorias do browser |
| `browser_load_item` | Carrega um item do browser em uma track |
| `device_get_parameters` | Lista parâmetros do device, com unidades da knowledge base |
| `device_set_parameter` | Ajusta um parâmetro por nome ou índice ⛨ |
| `device_inspect_patcher` | Inspeciona um device Max for Live |
| `device_inspect_plugin` | Inspeciona um plug-in VST/AU |

### `arrange`

| Tool | O que faz |
|---|---|
| `arrangement_add_automation_point` | Adiciona um ponto de automação no arranjo |

### `create`

| Tool | O que faz |
|---|---|
| `list_recipes` | Lista as recipes embutidas |
| `apply_recipe` | Executa uma recipe |
| `gen_euclid` | Ritmo euclidiano ⛨ |
| `gen_progression` | Progressão de acordes por tom e gênero ou numerais romanos ⛨ |
| `gen_voiceled_melody` | Melodia que segue uma progressão ⛨ |
| `gen_walking_bass` | Walking bass sobre uma progressão ⛨ |
| `transform_notes` | Transpõe, inverte, reverte, estica, ajusta à escala ou humaniza ⛨ |
| `clip_write_notation` | Escreve notas a partir de texto compacto ⛨ |
| `clip_read_notation` | Lê um clip como texto compacto |

### `offline`

| Tool | O que faz |
|---|---|
| `offline_inspect_als` | Resume um set `.als` sem o Live |
| `offline_inspect_adv` | Resume um preset `.adv` sem o Live |

### `audio`

| Tool | O que faz |
|---|---|
| `audio_analyze` | Loudness (LUFS) e picos de um `.wav` |
| `audio_spectrogram` | Imagem de espectrograma de um `.wav` |

### `perform`

| Tool | O que faz |
|---|---|
| `push_set_pad_color` | Colore um pad do Push |
| `push_set_button_led` | Ajusta o LED de um botão do Push |
| `push_set_mode` | Troca o modo do Push |

### `meta`

| Tool | O que faz |
|---|---|
| `list_prompts` | Lista os prompts MCP |
| `list_resources` | Lista os resources MCP |
| `job_status` | Consulta um job em segundo plano |
| `job_cancel` | Cancela um job em segundo plano |

## Toolsets

Cada tool pertence a um toolset. Por padrão, todos carregam. Uma lista menor ajuda alguns modelos a escolher a tool certa, então dá para selecionar um subconjunto:

```bash
ABLETON_MIND_TOOLSETS=core,create node dist/index.js
```

`meta` sempre carrega. Nomes desconhecidos são ignorados com um aviso. `mix`, `racks`, `modulation` e `midimap` estão reservados para tools planejadas e hoje estão vazios.

## Detecção de conflito e retry seguro

As tools marcadas com ⛨ aceitam dois argumentos opcionais:

- `expectedRev`: o valor `rev` de uma leitura anterior. Se os campos que ele cobre mudaram nesse meio tempo, a escrita é recusada e nada é aplicado. A tool devolve `isError: true` com uma mensagem que começa com `state conflict`, sem código numérico. Leia de novo e então decida. O `rev` cobre os campos principais, não todas as propriedades: em um clip, são nome, cor, posições de loop e marcadores, mute e notas, mas não se o loop está ligado.
- `operationId`: qualquer string única e não vazia. Repetir a mesma chamada com o mesmo ID devolve o primeiro resultado com `replayed: true`, em vez de aplicar duas vezes. Reusar o ID com argumentos diferentes é recusado.

Sem os dois, as tools funcionam como antes. A bridge guarda os últimos 256 IDs e os esquece ao reiniciar.

Os resultados também trazem `undo_excluded`: as propriedades daquela escrita que o undo do Live não consegue reverter, como o nome da track.

## Notação de clip

`clip_write_notation` e `clip_read_notation` usam um texto compacto no lugar de listas de notas em JSON:

```text
1|1 C3 1/4 v100; 1|3 E3; 2|1 G3 1/2
```

Cada nota é `compasso|tempo`, altura e, opcionalmente, duração e velocity. `C3` é a nota MIDI 60, e um `x` no final deixa a nota mutada. Durações são frações de uma semibreve, então `1/4` é um tempo em 4/4. Sem elas, a nota dura uma semínima com velocity 100.

Geradores e notação **adicionam** notas ao clip. Rodar duas vezes duplica as notas.
