/**
 * Entry point for the ableton-mind MCP server.
 *
 * Flow:
 *  1. Reads env vars (host, port).
 *  2. Creates a bridge runtime and tries to connect to Live once; if Live is
 *     unavailable the runtime reconnects on demand at the next tool call.
 *  3. Runs `system.hello` to validate protocol version on every (re)connection.
 *  4. Creates `McpServer`, registers tools.
 *  5. Connects the stdio transport.
 *  6. Keeps the process alive until SIGTERM/SIGINT.
 *
 * Fatal errors:
 *  - Failure to connect to the bridge → logs and keeps serving MCP metadata;
 *    tool calls fail fast with "bridge offline" until Live is reachable, then
 *    reconnect automatically.
 *  - SIGTERM/SIGINT → graceful close.
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { resolveEntrypointAction } from "./cli/entrypoint.js";
import { allPrompts, selectPrompts } from "./prompts/index.js";
import { allResources } from "./resources/index.js";
import { createBridgeRuntime } from "./server/bridge-runtime.js";
import { createServer } from "./server/index.js";
import { attachNotificationForwarder, createMcpNotifier } from "./server/notifications.js";
import { resolveEnabledTools } from "./tools/index.js";
import { logger } from "./utils/logger.js";
import { PACKAGE_VERSION } from "./version.js";

async function main(): Promise<void> {
  const action = resolveEntrypointAction(process.argv.slice(2));
  if (action.kind === "print") {
    if (action.stdout) process.stdout.write(action.stdout);
    if (action.stderr) process.stderr.write(action.stderr);
    process.exitCode = action.exitCode;
    return;
  }

  if (action.kind === "chat") {
    const { runChat } = await import("./cli/chat.js");
    await runChat(action.args);
    return;
  }

  if (action.kind === "ask") {
    const { runAsk } = await import("./cli/chat.js");
    await runAsk(action.args);
    return;
  }

  logger.info("ableton-mind starting", {
    version: PACKAGE_VERSION,
    node: process.versions.node,
  });

  const bridgeRuntime = await createBridgeRuntime();
  if (bridgeRuntime.connected) {
    logger.info("Ableton bridge connected");
  } else {
    logger.warn("Ableton bridge unavailable; will reconnect on the next tool call", {
      error: bridgeRuntime.detail,
    });
  }

  const toolsets = resolveEnabledTools();
  for (const name of toolsets.unknown) {
    logger.warn("unknown toolset ignored", { toolset: name });
  }
  logger.info("toolsets resolved", {
    mode: toolsets.mode,
    active: toolsets.active,
    source: process.env.ABLETON_MIND_TOOLSETS ?? "(unset)",
    tools: toolsets.tools.length,
  });

  // Only offer prompts whose required tools are all registered under the active
  // toolset selection (ADR-0010 + Cycle C toolsets): a prompt that steers the
  // client to tools that aren't loaded would be a dead end.
  const enabledToolNames = toolsets.tools.map((t) => t.name);
  const prompts = selectPrompts(allPrompts, enabledToolNames);
  const suppressedPrompts = allPrompts.length - prompts.length;
  if (suppressedPrompts > 0) {
    logger.info("prompts gated by toolset selection", {
      offered: prompts.map((p) => p.name),
      suppressed: suppressedPrompts,
    });
  }

  const { server, registered, registeredPrompts, registeredResources } = createServer({
    bridge: bridgeRuntime.bridge,
    tools: toolsets.tools,
    prompts,
    resources: allResources,
    name: "ableton-mind",
    version: PACKAGE_VERSION,
  });
  logger.info("prompts registered", { count: registeredPrompts.length });
  logger.info("resources registered", { count: registeredResources.length });

  const transport = new StdioServerTransport();
  await server.connect(transport);

  // TD-015: repassa notifications do bridge → MCP client
  const notifier = createMcpNotifier(server);
  // Re-attaches automatically whenever the runtime reconnects to a new client.
  const detachForwarder = bridgeRuntime.onClient((client) =>
    attachNotificationForwarder(client, notifier),
  );

  logger.info("MCP server listening on stdio", { tools: registered });

  // graceful shutdown
  const shutdown = async (signal: string): Promise<void> => {
    logger.info("shutting down", { signal });
    try {
      detachForwarder();
    } catch (err) {
      logger.warn("error detaching notification forwarder", { error: (err as Error).message });
    }
    try {
      await server.close();
    } catch (err) {
      logger.warn("error closing MCP server", { error: (err as Error).message });
    }
    try {
      await bridgeRuntime.close();
    } catch (err) {
      logger.warn("error closing bridge client", { error: (err as Error).message });
    }
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err) => {
  logger.error("fatal error in main", {
    error: (err as Error).message,
    stack: (err as Error).stack,
  });
  process.exit(1);
});
