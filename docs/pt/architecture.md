# Arquitetura

Esta página descreve a divisão técnica entre o servidor MCP, o Remote Script do Live e a camada embutida de knowledge e recipes.

## 1. Três camadas

```
LLM / IDE
  -> MCP stdio (JSON-RPC sobre stdin/stdout)
servidor ableton-mind
  -> TCP NDJSON JSON-RPC 2.0 em 127.0.0.1:9876
Remote Script AbletonMind
  -> Live Object Model dentro do Ableton Live
```

| Camada | Onde roda | Linguagem | Stack principal |
|---|---|---|---|
| Servidor MCP | Processo separado, aberto pelo cliente MCP | TypeScript | `@modelcontextprotocol/sdk`, `zod`, `tsup`, `vitest`, `biome` |
| Bridge / Remote Script | Dentro do Live, como Control Surface | Python 3.7/3.11 | stdlib + LiveAPI |
| Knowledge + recipes | Dados estáticos no pacote | JSON | Loaders validados com Zod |

## 2. Por que esta divisão

1. TypeScript dá ao servidor validação forte com Zod e o SDK MCP mais maduro.
2. Python é obrigatório na bridge: Remote Scripts e LiveAPI só rodam dentro do Live.
3. TCP isola falhas: um bug no servidor não deve derrubar o Live. JSON-RPC traz requests, respostas, notificações e erros estruturados.

## 3. Protocolo da bridge

O contrato base é o [`jsonrpc.md`](https://github.com/Pantani/ableton-mind/blob/main/_workspace/contracts/jsonrpc.md). O protocolo 0.2 acrescenta [segurança](https://github.com/Pantani/ableton-mind/blob/main/_workspace/contracts/cycle-a-safety.md) e [concorrência](https://github.com/Pantani/ableton-mind/blob/main/_workspace/contracts/cycle-b-concurrency.md).

- Transporte: TCP NDJSON. Cada mensagem é uma linha JSON em UTF-8 terminada em `\n`.
- Envelope: request, response ou notification JSON-RPC 2.0.
- Nomes de método: `{domínio}.{verbo}`, por exemplo `transport.play` e `track.list`.
- Erros próprios: `-32000..-32099`, com contexto útil em `error.data`.
- Mutações devolvem o estado relido, como `{ changed, before, after }`. As que definem um valor são idempotentes, mas as que adicionam algo não: repetir `track.create` cria outra track. Use `track.upsert`, ou um [ID de operação](./tools/#deteccao-de-conflito-e-retry-seguro) onde houver suporte.
- Mutações compostas usam undo steps do Live, para que um Cmd+Z desfaça tudo.

## 4. Handshake

O servidor envia `system.hello` logo depois de conectar:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "system.hello",
  "params": { "client": "ableton-mind/ts", "version": "0.1.2", "auth_token": "<secret>" }
}
```

A bridge responde com a própria versão, as versões do Live, do Python e do protocolo (`0.2`), suas `capabilities` e os valores efetivos de `read_only` e `permissions`.

## 5. Segurança

Na primeira vez que roda dentro do Live, a bridge cria `~/.ableton-mind/bridge.json`, legível só pelo seu usuário:

```json
{
  "version": 1,
  "secret": "<64 caracteres hex>",
  "read_only": false,
  "permissions": ["transport", "edit", "files", "delete"],
  "audit": false
}
```

- **Autenticação.** O servidor lê `secret` e o envia como `auth_token`. Token errado ou ausente recebe `AUTH_FAILED` e a conexão fecha. Qualquer outra chamada antes de `system.hello` recebe `AUTH_REQUIRED`.
- **Permissões.** Cada método da bridge tem uma classe: `read`, `transport`, `edit`, `files` ou `delete`. Tire uma classe de `permissions` para bloqueá-la. `read` é sempre permitida, mesmo fora da lista. `read_only: true` bloqueia tudo que não for `read`.
- **Audit log.** Chamadas recusadas são sempre registradas. Com `audit` em `true`, as escritas permitidas também são. Entradas de audit nunca incluem argumentos. Os registros de erro são separados e sempre ativos, e podem incluir valores da chamada que falhou, como um caminho do browser não encontrado.
- **Deleções** vão exigir confirmação do usuário. Nenhuma tool atual deleta nada.

Reinicie o Live depois de editar o arquivo. Use `ABLETON_MIND_BRIDGE_CONFIG` para mudar o caminho. `ABLETON_MIND_NO_AUTH=1` desliga a autenticação, mas precisa valer para o Live e para o servidor, e permite que qualquer programa local controle o Live.

A bridge só escuta em loopback, a menos que `ABLETON_MIND_ALLOW_REMOTE=1` esteja definido.

## 6. Conflitos e retries

Sete escritas aceitam `expected_rev` e `operation_id`. A bridge compara `expected_rev` com um hash do estado atual e recusa escritas desatualizadas com `STATE_CONFLICT` (`-32010`). Ela guarda os últimos 256 resultados por `operation_id`, então repetir a mesma chamada devolve o resultado salvo em vez de aplicar duas vezes. Veja [Tools](./tools/#deteccao-de-conflito-e-retry-seguro).

## 7. Fluxo de uma chamada

Para `play`:

1. O cliente MCP chama a tool `play`.
2. O servidor valida a entrada com Zod.
3. O servidor chama o método `transport.play` da bridge.
4. A bridge agenda o trabalho na main thread do Live.
5. A bridge lê o estado, inicia a reprodução só se precisar e lê o estado de novo.
6. O servidor devolve `{ ok, verified, changed, is_playing, current_song_time, diff }`.

## 8. Organização dos arquivos

```text
ableton-mind/
├─ src/                         # servidor MCP em TypeScript
│  ├─ index.ts                  # entrada stdio
│  ├─ server/                   # infraestrutura MCP
│  ├─ live-client/              # TCP NDJSON + handshake
│  ├─ tools/                    # tools MCP + toolsets
│  ├─ generators/               # ritmo, harmonia, baixo, transformações
│  ├─ notation/                 # notação compacta de clip
│  ├─ offline/                  # leitores de .als / .adv
│  ├─ audio/                    # WAV, LUFS, espectrograma
│  ├─ feedback/                 # verificação e releitura
│  ├─ llm/                      # copilot local
│  ├─ resources/                # resources MCP
│  ├─ prompts/                  # prompts MCP
│  ├─ knowledge/                # devices e escalas
│  └─ recipes/                  # loader/runner de recipes
├─ live/AbletonMind/            # Remote Script em Python
│  ├─ bridge.py                 # servidor TCP + dispatcher
│  ├─ handlers/                 # transport, track, clip, system, ...
│  ├─ listeners.py              # assinaturas da LiveAPI
│  ├─ config.py                 # bridge.json: secret + permissões
│  ├─ revision.py               # hashes de estado para expected_rev
│  ├─ jobs.py                   # jobs cooperativos
│  ├─ transactions.py           # undo steps
│  └─ tests/                    # testes sem o Live
├─ docs/                        # VitePress em inglês
├─ docs/pt/                     # páginas em português
├─ recipes/                     # recipes JSON distribuídas
├─ dxt/                         # manifesto MCPB/DXT
└─ _workspace/                  # estado do harness, contratos, ADRs e QA
```

## 9. Onde instalar o Remote Script

- macOS: `~/Music/Ableton/User Library/Remote Scripts/AbletonMind/`
- Windows: `~/Documents/Ableton/User Library/Remote Scripts/AbletonMind/`

Depois de copiar ou criar o symlink, ative `AbletonMind` no Live em Preferences -> Link, Tempo & MIDI -> Control Surface.

## 10. Threading

A LiveAPI precisa rodar na main thread do Live. O servidor TCP roda em uma thread daemon, enfileira o trabalho no scheduler da ControlSurface e devolve o resultado à thread do socket.

Operações longas devem rodar como jobs: fatias pequenas reagendadas na main thread, para que `job.status` e `job.cancel` continuem respondendo. O registry existe, mas nenhuma operação distribuída o usa ainda.

## 11. Invariantes de design

Estes são os critérios de aceite do PLAN.md para tools:

1. Idempotente. As exceções avisam na descrição: geradores e notação acrescentam notas.
2. Transacional quando altera vários objetos do Live.
3. Reversível em operações destrutivas.
4. Lê antes de escrever.
5. Usa o schema para parâmetros de device.
6. Devolve `{ ok, verified, diff }`, não só `ok`.
