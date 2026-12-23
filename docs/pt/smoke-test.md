# Smoke Test — ableton-mind end-to-end

Roteiro manual para validar que server TS + bridge Python + Live conversam. Precisa da GUI do Live aberta, então não roda em CI. Rode antes de cada release.

## Pré-requisitos

- macOS (primário; Windows segue mesmo passo a passo trocando os paths).
- Ableton Live 12.x instalado e ativado.
- Node 20+ no PATH (`node --version`).
- Repositório clonado em `~/Desktop/projects/art/ableton-mind` (ou ajuste caminhos).
- `npm install` rodado com sucesso na raiz.

## 1. Instalar a bridge Python

```bash
cd ~/Desktop/projects/art/ableton-mind
node scripts/install-remote-script.mjs --check   # mostra estado atual
node scripts/install-remote-script.mjs           # cria symlink
```

Esperado:
```
source: .../ableton-mind/live/AbletonMind
target: ~/Music/Ableton/User Library/Remote Scripts/AbletonMind
status atual: AUSENTE
✓ symlink criado.
```

## 2. Ativar no Live

1. Abra (ou reinicie) o Ableton Live 12.
2. **Live → Preferences → Link, Tempo & MIDI**.
3. Na seção **Control Surface**, escolha **AbletonMind** num slot vazio.
4. Live carrega o Remote Script. Em caso de erro, abra **Help → Show Log File** e procure por "AbletonMind" — o bridge loga `bridge_started host=127.0.0.1 port=9876`.

Verificação rápida: a porta 9876 deve estar em LISTEN:

```bash
lsof -nP -iTCP:9876 -sTCP:LISTEN
```

Esperado: linha mostrando `Live` ou `Python` segurando a porta.

## 3. Build do server TS

```bash
cd ~/Desktop/projects/art/ableton-mind
npm run build
```

Esperado: `dist/index.js` criado, sem erros de TS.

## 4. Conectar manualmente (sem cliente MCP)

Antes de usar um cliente MCP, valide a bridge direto. Toda conexão precisa se autenticar primeiro, com o segredo do arquivo de configuração que o Live usa. É o `~/.ableton-mind/bridge.json`, a menos que o Live rode com `ABLETON_MIND_BRIDGE_CONFIG`; nesse caso, defina o mesmo valor neste terminal:

```bash
CONFIG="${ABLETON_MIND_BRIDGE_CONFIG:-$HOME/.ableton-mind/bridge.json}"
TOKEN=$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).secret" "$CONFIG")
HELLO="{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"system.hello\",\"params\":{\"client\":\"manual\",\"version\":\"0.0.0\",\"auth_token\":\"$TOKEN\"}}"
printf '%s\n' "$HELLO" | nc -w 10 127.0.0.1 9876
```

Esperado: uma resposta JSON-RPC com `"protocol_version": "0.2"`, `capabilities`, `read_only` e `permissions`.

O Live pode levar cerca de 5 segundos para responder cada request, e o `nc` fica aberto por 10 segundos depois da última resposta.

Se nenhuma resposta chegar ou der `connection refused`, o Remote Script não foi carregado ou o slot de Control Surface não foi confirmado. Se o arquivo não existir, confira primeiro o caminho. Se ele estiver certo, o Live provavelmente está rodando um Remote Script antigo.

## 5. Ping, play e stop via netcat

No mesmo terminal, para `$HELLO` continuar definido:

```bash
printf '%s\n%s\n%s\n%s\n' "$HELLO" \
  '{"jsonrpc":"2.0","id":2,"method":"system.ping"}' \
  '{"jsonrpc":"2.0","id":3,"method":"transport.play","params":{"from_beginning":false}}' \
  '{"jsonrpc":"2.0","id":4,"method":"transport.stop"}' \
  | nc -w 10 127.0.0.1 9876
```

Esperado: 4 respostas. O Live começa a tocar no request 3 e para no 4.

## 6. Smoke via servidor MCP

Conecte o Claude Desktop (ou Cursor) ao server:

`~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "ableton-mind": {
      "command": "node",
      "args": ["/Users/SEU_USER/Desktop/projects/art/ableton-mind/dist/index.js"],
      "env": {
        "ABLETON_MIND_LOG_LEVEL": "debug"
      }
    }
  }
}
```

Reinicie o Claude Desktop e peça:

> "Use a tool play do servidor ableton-mind para começar a tocar."

Esperado: tool call disparada, Live começa a tocar, resposta volta com `{ ok: true, verified: true, changed: true, is_playing: true, current_song_time: 0 }`.

Outras tools para testar nesta ordem:
1. `track_list` — deve listar tracks do set aberto.
2. `set_tempo` com bpm=140 — Live atualiza.
3. `track_create` com `type=midi` — track nova aparece.
4. `create_midi_clip` com `track_index=0, clip_slot_index=0, length_beats=4` — clip vazio de 1 bar criado.

## 7. Funções novas da 0.1.2

Ainda não há teste registrado delas no Live real. Use um set vazio.

1. `track_get_info`, depois mude o volume da track à mão, depois `track_set_volume` com o `rev` antigo em `expectedRev`. Esperado: erro `state conflict` e volume inalterado.
2. `track_set_volume` duas vezes com o mesmo `operationId`. Esperado: o segundo resultado traz `replayed: true`.
3. `gen_euclid` com 16 steps e 5 pulses em um clip vazio. Esperado: 5 notas no Live.
4. `clip_read_notation` nesse clip, depois `clip_write_notation` com o texto em outro clip vazio. Esperado: os dois clips iguais.
5. Coloque `"read_only": true` no arquivo de configuração do passo 4 e reinicie o Live. Esperado: `track_list` funciona e `set_tempo` é recusado. Volte o valor e reinicie.
6. `offline_inspect_als` em um set salvo e `audio_spectrogram` em um `.wav` exportado. Esperado: lista de tracks correta e imagem visível.

## 8. Critérios de PASS

| Critério | Como verificar |
|---|---|
| Handshake responde com `protocol_version: "0.2"` | passo 4 |
| Play/stop refletem no transport do Live | passo 5 |
| Tool MCP `play` funciona end-to-end via Claude Desktop | passo 6 |
| Undo do Live (Cmd+Z) desfaz `track_create` em UMA undo step | manual após passo 6 |
| Conflitos, retries, geradores, notação, somente leitura e arquivos funcionam como descrito | passo 7 |
| Idempotência: chamar `play` 2x retorna `changed: true` então `changed: false` | manual |

Registre data, versão do Live e evidências no `_workspace/PROGRESS.md` e no relatório de QA correspondente.

## 9. Falhas comuns

- `authentication failed` ou `authentication required` → token ausente ou antigo. Leia de novo do arquivo que o Live usa e reinicie o Live se ele mudou.
- `connection refused` na porta 9876 → Remote Script não carregou. Cheque o Log File do Live por exceções Python.
- `protocol_version mismatch` → bridge nova, server velho (ou vice-versa). Confira `git log` em `live/AbletonMind/handlers/system.py` e `src/live-client/handshake.ts`.
- Live trava ao chamar uma tool → algum handler tocou LiveAPI fora do main thread. Cheque que `BridgeServer.__init__` recebeu `ctrl` (não `headless=True`).

## 10. Reverter

```bash
rm ~/Music/Ableton/User\ Library/Remote\ Scripts/AbletonMind  # remove o symlink
```

Reinicie o Live, desmarque AbletonMind no Control Surface.
