# Troubleshooting

Comece pelo menor check que prova onde esta o problema: cliente MCP, servidor Node, bridge TCP ou Remote Script no Live.

## Live nao esta acessivel

Peca ao assistente:

> "Verifique conectividade do ableton-mind sem alterar o set. Tente `session_get_info`, depois explique se a falha esta no servidor MCP, na bridge TCP ou no Remote Script do Live."

Checks manuais:

```bash
npm run build
node dist/cli/doctor.js
```

Depois confirme que o Live tem `AbletonMind` selecionado em Preferences -> Link, Tempo & MIDI -> Control Surface.

## Erros de autenticação ou de configuração da bridge

- **`bridge config not found`**: o servidor não consegue ler o caminho mostrado no erro. Se você definiu `ABLETON_MIND_BRIDGE_CONFIG` ou usa Docker, confira primeiro esse caminho ou o mount. Caso contrário, abra o Live com a control surface `AbletonMind` ativa para ele criar o arquivo. Se o Live já estiver aberto e o arquivo continuar faltando, o Remote Script instalado provavelmente é mais antigo que o servidor: [atualize os dois](./installation#upgrading).
- **`authentication failed`**: o servidor e o Live têm segredos diferentes. Confira se `ABLETON_MIND_BRIDGE_CONFIG`, ou o mount do Docker, aponta para o arquivo que o Live usa. Depois reinicie o Live: ele só lê o segredo ao abrir, então mantém o antigo se o arquivo mudou.
- **`authentication required`**: o servidor é mais antigo que o Remote Script. Atualize-o.

## O assistente lê mas não muda nada

`permission not granted` ou `read_only mode` vem de `~/.ableton-mind/bridge.json`. Confira `read_only` e `permissions` e reinicie o Live. Veja [Segurança](../architecture#_5-seguranca).

## `state conflict`

O set mudou depois que o assistente leu, então a escrita foi recusada e nada foi aplicado. Peça para ele ler o estado de novo e refazer o plano.

## Notas duplicadas

Geradores e notação de clip somam notas ao que já existe no clip. Escreva em um clip vazio.

## Remote Script nao esta instalado

A partir do repo:

```bash
npm run install:remote-script
```

Ou copie `live/AbletonMind/` para:

- macOS: `~/Music/Ableton/User Library/Remote Scripts/AbletonMind/`
- Windows: `~/Documents/Ableton/User Library/Remote Scripts/AbletonMind/`

Reinicie o Live depois de copiar.

## npm ou .mcpb nao funciona

Se o pacote npm publicado ou o release bundle nao funcionar no seu ambiente, gere via source para isolar se o problema e empacotamento ou setup local da bridge Ableton:

```bash
npm ci
npm run build
node dist/index.js
```

## Um prompt mudou coisa demais

Use prompts de reparo em vez de continuar no escuro:

> "Tire snapshot do set atual, compare com o snapshot anterior se existir e resuma apenas as mudancas reais. Nao delete nada."

Para limpeza destrutiva, peca ao assistente para relatar o plano antes de mutar o Live.

## Erros de parametro de device

Peca ao assistente para ler o schema do device primeiro:

> "Chame `device_get_parameters` para este device, depois altere apenas parametros que existem por nome exato."

A knowledge base existe para o assistente nao chutar nomes de parametros.
