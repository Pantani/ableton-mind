# Instalação

Os caminhos mais rapidos agora sao **npm global**, o `.mcpb` da GitHub Release ou o marketplace de plugin do Claude Code. Use a instalação via source para desenvolver ou testar mudanças locais.

::: warning Mantenha as duas metades na mesma versão
O servidor e o Remote Script precisam vir da mesma instalação. `0.1.1` e `0.1.2` não conseguem se conectar entre si.
:::

## 1. Instalacao via source

```bash
git clone https://github.com/Pantani/ableton-mind.git
cd ableton-mind
npm ci
npm run build
npm run install:remote-script
```

Depois ative `AbletonMind` no Live:

**Live -> Preferences -> Link, Tempo & MIDI -> Control Surface -> AbletonMind**.

## 2. Config do cliente MCP

Para checkout local, aponte o cliente para `dist/index.js`:

```json
{
  "mcpServers": {
    "ableton-mind": {
      "command": "node",
      "args": ["/absolute/path/to/ableton-mind/dist/index.js"]
    }
  }
}
```

Use o path absoluto da sua maquina.

## 3. Claude Desktop `.mcpb`

Baixe `ableton-mind-0.1.2.mcpb` na [GitHub Release v0.1.2](https://github.com/Pantani/ableton-mind/releases/tag/v0.1.2) e arraste para o Claude Desktop.

O repo tambem consegue montar bundle local:

```bash
npm run build:dxt
```

Arraste o `.mcpb` gerado para o Claude Desktop.

## 4. Claude Code plugin marketplace

```bash
claude plugin marketplace add Pantani/ableton-mind
claude plugin install ableton-mind@ableton-mind
```

O plugin inicia `npx -y ableton-mind@0.1.2`. Instale e ative o Remote Script no Live antes de usar as tools MCP.

## 5. npm global

```bash
npm install -g ableton-mind
ableton-mind
ableton-mind-doctor
```

Estado atual do registry: `ableton-mind@0.1.2` é a versão atual.

## 6. Docker

Build local:

```bash
docker build -t ableton-mind .
```

O container precisa do segredo da bridge: abra o Live uma vez e depois monte o arquivo de configuração. No macOS e no Windows, o Docker Desktop acessa o Live por `host.docker.internal`:

```bash
docker run --rm -i \
  --user "$(id -u):$(id -g)" \
  -v "$HOME/.ableton-mind/bridge.json:/bridge.json:ro" \
  -e ABLETON_MIND_BRIDGE_CONFIG=/bridge.json \
  -e ABLETON_MIND_HOST=host.docker.internal \
  ableton-mind
```

No Linux, troque a linha `ABLETON_MIND_HOST` por `--network host`. No WSL2, monte o arquivo da pasta do usuário do Windows em vez de `$HOME`: veja [Docker no Windows](../distribution#windows). Para uso interativo no desktop, source ou `.mcpb` tendem a ser mais simples.

## 7. Smithery

`smithery.yaml` existe para o caminho de listagem. A indexacao hospedada da Smithery pode atrasar em relacao ao metadata do repo.

## Atualização {#upgrading}

Atualize o servidor e o Remote Script juntos:

1. Atualize o servidor (`git pull && npm ci && npm run build`, ou o pacote npm).
2. Reinstale o Remote Script. O jeito depende de como você instalou:
   - **Source, symlink (padrão):** o Live carrega o script do seu checkout. Atualize esse checkout para a mesma versão do servidor. Atualizar o pacote npm não muda o checkout.
   - **Source, cópia:** rode `node scripts/install-remote-script.mjs --copy --force`.
   - **npm global:** rode `ableton-mind-install-remote-script --copy --force`.
   - **`npx`, `.mcpb` ou plugin:** rode `npx -y -p ableton-mind@0.1.2 ableton-mind-install-remote-script --copy --force`, com a versão do seu servidor.
3. Reinicie o Live.

Setups sem versão fixa, como `npx -y ableton-mind`, atualizam o servidor sozinhos. Se as tools pararem de funcionar depois disso, foi o Remote Script que ficou para trás.

Passar da `0.1.1` para a `0.1.2` também liga a autenticação da bridge. O Live cria `~/.ableton-mind/bridge.json` na próxima vez que abrir e o servidor lê o arquivo sozinho, então não há nada para configurar. Veja em [Segurança](../architecture#_5-seguranca) o modo somente leitura e as permissões.

## Detalhes completos

A página [Distribuição](../distribution) cobre cada canal em profundidade, incluindo CI, release pipeline e gates de publicação.
