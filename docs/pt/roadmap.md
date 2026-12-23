# Roadmap

Onde o ableton-mind está e o que vem a seguir. A spec completa fica no [PLAN.md](https://github.com/Pantani/ableton-mind/blob/main/PLAN.md) (em inglês). A ordem pode mudar, e não há datas aqui de propósito.

*Última atualização: 2026-12-23.*

## O que a 0.1.2 trouxe

| | `v0.1.1` | `v0.1.2` |
|---|---|---|
| Tools MCP | 36 | 49 |
| Protocolo da bridge | 0.1, sem autenticação | 0.2, autenticado |
| Copilot local | Sim | Sim |
| Permissões, modo somente leitura, audit log | Não | Sim |
| Detecção de conflito e retry seguro | Não | Em 7 escritas |
| Geradores e notação de clip | Não | Sim |
| Resumo offline de `.als` / `.adv` | Não | Sim |
| Loudness e espectrograma de `.wav` | Não | Sim |

## Próximos passos

1. **Validar a `0.1.2` no Live real.** Ela tem testes automatizados, mas ainda falta um [smoke test](./smoke-test) registrado.
2. **Lacunas do dia a dia.** Deletar e duplicar tracks, clips, scenes e devices, com confirmação. Remover e substituir notas. Mute, solo, arm, pan e sends. Edição de scenes.
3. **Deixar o assistente ouvir o próprio trabalho.** Renderizar áudio do Live em segundo plano e analisar com as tools de loudness e espectrograma que já existem.
4. **Profundidade.** Racks e macros, edição de clips no arranjo, clips de áudio e warp markers.
5. **Terreno que ninguém ocupou.** Modulação do Live 12, MPE por nota, Push e Move.

Comparar e validar arquivos `.als` não depende do Live aberto, então pode entrar a qualquer momento.

## Status por área

| Área | Funciona hoje | Ainda não |
|---|---|---|
| Transport | Play, stop, tempo | Loop, metrônomo, compasso, cue points |
| Tracks | Listar, inspecionar, criar, renomear, volume | Deletar, duplicar, mute/solo/arm, pan, sends, routing |
| Clips MIDI | Criar, escrever e ler notas, loop, nome, disparo | Deletar, editar ou remover notas existentes, MPE |
| Clips de áudio | — | Importar, warp, slice |
| Scenes | Disparar | Criar, editar, deletar |
| Devices | Carregar, ler e ajustar parâmetros por nome, inspecionar M4L e plug-ins | Deletar, mover, presets, edição de racks |
| Automação | Envelopes de clip, pontos no arranjo | Ler lanes de volta, limpar, modos |
| Knowledge | 55 schemas de devices, escalas | Packs, grooves, acordes |
| Recipes | 14, em 7 categorias | 30, e uma galeria com áudio |
| Geradores | Euclidiano, progressão, melodia, walking bass, 7 transformações | Swing, arpejos, voicings de jazz |
| Preview | Snapshot e diff da sessão, análise de `.wav` | Renderizar a partir do Live |
| Push | LEDs de pad, botão e modo, sem teste em hardware | Encoders, Move |

## Testado no Live real

Os fluxos centrais de transport, sessão e tracks passaram no Ableton Live 12.4.1 no macOS em junho de 2026. O que entrou depois depende de testes automatizados com um Live simulado. O Push está bloqueado até haver hardware disponível. Se você rodar o [smoke test](./smoke-test) no seu setup, [abra uma issue](https://github.com/Pantani/ableton-mind/issues) com o resultado.
