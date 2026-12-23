/**
 * live-client barrel. Everything the rest of the codebase needs to talk
 * to the bridge comes from here.
 */

export {
  ABLETON_MIND_ERRORS,
  JSON_RPC_RESERVED_ERRORS,
  JsonRpcRemoteError,
  JsonRpcTransportError,
} from "./jsonrpc.js";
export type {
  JsonRpcErrorObject,
  JsonRpcId,
  JsonRpcIncoming,
  JsonRpcNotification,
  JsonRpcRequest,
  JsonRpcResponse,
} from "./jsonrpc.js";

export { TcpJsonRpcClient } from "./tcp-client.js";
export type { TcpClientOptions, TcpClientState } from "./tcp-client.js";

export {
  EXPECTED_PROTOCOL_VERSION,
  ProtocolMismatchError,
  TS_CLIENT_VERSION,
  performHandshake,
} from "./handshake.js";
export type { HandshakeOptions, HelloParams, HelloResult } from "./handshake.js";

export {
  BRIDGE_CONFIG_PATH_ENV,
  BridgeConfigMissingError,
  NO_AUTH_ENV,
  isNoAuth,
  loadBridgeConfig,
  resolveBridgeConfigPath,
} from "./bridge-config.js";
export type { BridgeConfig, LoadBridgeConfigOptions } from "./bridge-config.js";
