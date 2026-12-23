"""
TCP NDJSON server + JSON-RPC 2.0 dispatcher.

# Threading

LiveAPI **can only be touched on Live's main thread**. Therefore:

- TCP socket runs on a daemon thread (`_serve` accepts; each connection in a thread).
- Each request read from the socket goes into `_call_queue` (FIFO multi-producer).
- A `schedule_message(50, _drain_queue)` registered by the ControlSurface
  wakes Live's main thread every ~50ms to drain the queue and dispatch
  handlers (which touch LiveAPI safely).
- The socket thread blocks on `result_q.get(timeout=...)` waiting for the
  response processed by the main thread.

**Headless mode (tests/CLI)**: if no ControlSurface is provided, `BridgeServer`
dispatches synchronously on its own thread. Useful for the smoke test in mocks
and for qa-integration.

# Framing

NDJSON: each message is a JSON line terminated by `\n`. Implementation
follows jsonrpc.md §Transport.

# Errors

Exception → contract-code mapping:
- `RpcError`           → uses its own code
- `json.JSONDecodeError` → -32700 Parse error
- `TypeError` constructing input dataclass → -32602 Invalid params
- `KeyError` in REGISTRY → -32601 Method not found
- Any other exception → -32001 Live API call failed (with classname/str)
"""
import hashlib
import json
import ipaddress
import os
import queue
import socket
import threading
import time
from collections import OrderedDict
from typing import Any, Optional, Tuple

from . import config as bridge_config
from .errors import (
    AUTH_FAILED,
    AUTH_REQUIRED,
    DELETE_CONFIRMATION_REQUIRED,
    INTERNAL_ERROR,
    INVALID_PARAMS,
    INVALID_REQUEST,
    LIVE_API_CALL_FAILED,
    METHOD_NOT_FOUND,
    OPERATION_ID_REUSED,
    PARSE_ERROR,
    PERMISSION_DENIED,
    RpcError,
)
from .jobs import JobRegistry
from .log import StructuredLogger

NO_AUTH_ENV = "ABLETON_MIND_NO_AUTH"

# Mutations that participate in optimistic concurrency + idempotency (Cycle B,
# contract §4): state-changing, collision-prone handlers. Transport toggles and
# pure reads are intentionally excluded. `expected_rev`/`operation_id` are
# stripped from params before INPUT parsing for exactly these methods, and only
# these return a fresh `rev` + `undo_excluded` in their result.
GUARDED_METHODS = frozenset(
    {
        "clip.add_notes",
        "clip.set_name",
        "clip.set_loop",
        "track.set_name",
        "track.set_volume",
        "device.set_parameter",
        "transport.set_tempo",
    }
)

# Per-process idempotency receipt ring capacity (contract §2).
RECEIPT_RING_CAPACITY = 256


def _params_hash(params: Any) -> str:
    """Stable hash of a guarded call's params. `operation_id`/`expected_rev`
    are already stripped by `_split_guard_params` before this is called."""
    canonical = json.dumps(params, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _split_guard_params(params: dict) -> Tuple[Optional[str], Optional[str], dict]:
    """Splits `expected_rev` / `operation_id` out of a guarded call's params.
    Returns (expected_rev, operation_id, inner_params). `operation_id` is only
    honoured as an idempotency key when it is a non-empty string."""
    expected_rev = params.get("expected_rev")
    raw_op = params.get("operation_id")
    operation_id = raw_op if isinstance(raw_op, str) and raw_op != "" else None
    inner = {
        k: v for k, v in params.items() if k not in ("expected_rev", "operation_id")
    }
    return expected_rev, operation_id, inner


class _ReceiptRing:
    """Thread-safe LRU of idempotency receipts keyed by `operation_id`.

    In real Live, dispatch is single-threaded (main-thread drain); headless
    tests may dispatch from several socket threads, so access is locked.
    Receipts are per-process: cleared on bridge restart (a missing receipt is
    therefore not proof of non-execution — contract §2)."""

    def __init__(self, capacity: int = RECEIPT_RING_CAPACITY):
        self._capacity = capacity
        self._data: "OrderedDict[str, dict]" = OrderedDict()
        self._lock = threading.Lock()

    def get(self, key: str) -> Optional[dict]:
        with self._lock:
            if key not in self._data:
                return None
            self._data.move_to_end(key)
            return self._data[key]

    def put(self, key: str, value: dict) -> None:
        with self._lock:
            self._data[key] = value
            self._data.move_to_end(key)
            while len(self._data) > self._capacity:
                self._data.popitem(last=False)


class _Connection:
    """Per-connection auth state threaded from the socket thread through the
    call queue to the main-thread dispatcher. One request is in flight per
    connection at a time (the socket thread blocks on the result queue), so a
    plain object without locking is safe."""

    def __init__(self):
        self.authed = False
        self.close_after_reply = False

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 9876
DEFAULT_MAX_FRAME_BYTES = 1_048_576


def _is_loopback_host(host: str) -> bool:
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def _reject_nonfinite(literal: str):
    """`json.loads(parse_constant=...)` hook: reject NaN/Infinity/-Infinity."""
    raise ValueError("non-finite JSON number not allowed: {0}".format(literal))


class BridgeServer:
    def __init__(
        self,
        ctrl=None,
        host: str = DEFAULT_HOST,
        port: int = DEFAULT_PORT,
        *,
        headless: bool = False,
        allow_remote: bool = False,
        max_frame_bytes: int = DEFAULT_MAX_FRAME_BYTES,
        logger: Optional[StructuredLogger] = None,
        config: Optional[dict] = None,
    ):
        """
        ctrl     — ControlSurface (`self.ctrl.song()`, `self.ctrl.schedule_message(...)`).
                   May be None in headless mode.
        headless — when True, dispatches on the socket's own thread. Useful for
                   tests and smoke outside Live.
        config   — explicit safety config dict (merged with defaults). When
                   omitted, headless uses in-memory defaults (no disk touched)
                   and real Live loads/creates `~/.ableton-mind/bridge.json`.
        """
        if not allow_remote and not _is_loopback_host(host):
            raise ValueError(
                "refusing non-loopback bridge bind without explicit allow_remote=True"
            )
        self.ctrl = ctrl
        self.host = host
        self.port = port
        self.headless = headless or ctrl is None
        self.max_frame_bytes = max_frame_bytes
        self.log = logger or StructuredLogger(sink=ctrl)

        # --- Safety posture (Cycle A): auth + permissions + delete + audit ---
        if config is not None:
            cfg = bridge_config.merge_defaults(config)
        elif self.headless:
            # Tests / CLI smoke: in-memory defaults, never touch the user's disk.
            cfg = bridge_config.default_config()
        else:
            cfg = bridge_config.load_or_create()
        self.config = cfg
        self.secret = str(cfg.get("secret") or "")
        self.read_only = bool(cfg.get("read_only", False))
        self.granted_permissions = list(cfg.get("permissions") or [])
        self.audit_enabled = bool(cfg.get("audit", False))
        # Auth is bypassed headless (tests/CLI) or when explicitly disabled.
        self.auth_required = not (
            self.headless or os.environ.get(NO_AUTH_ENV) == "1"
        )

        self._stop = threading.Event()
        self._call_queue: "queue.Queue[tuple[dict, queue.Queue, _Connection]]" = queue.Queue()
        self._server_thread: Optional[threading.Thread] = None
        self._sock: Optional[socket.socket] = None
        self._drain_scheduled = False

        # Live clients for broadcast (TD-014). Lock for multi-thread access.
        self._clients: list = []
        self._clients_lock = threading.Lock()

        # --- Concurrency & integrity (Cycle B) ---
        # Jobs run cooperative slices via the ControlSurface scheduler so
        # job.status/job.cancel stay responsive; headless runs them inline.
        scheduler = None
        if self.ctrl is not None and hasattr(self.ctrl, "schedule_message"):
            scheduler = self.ctrl.schedule_message
        self.jobs = JobRegistry(scheduler=scheduler, headless=self.headless)
        # Per-process idempotency receipt ring (operation_id → receipt).
        self._receipts = _ReceiptRing(RECEIPT_RING_CAPACITY)

        # Import handlers (populates REGISTRY)
        from . import handlers  # noqa: F401

    # ------------------------------------------------------------------ lifecycle

    def start(self) -> None:
        if self._server_thread and self._server_thread.is_alive():
            return  # idempotent
        self._stop.clear()
        self._server_thread = threading.Thread(
            target=self._serve, name="AbletonMindBridge", daemon=True
        )
        self._server_thread.start()
        if not self.headless and self.ctrl is not None and hasattr(self.ctrl, "schedule_message"):
            # Start the drain loop on Live's main thread
            self._drain_scheduled = True
            self.ctrl.schedule_message(0, self._drain_queue)
        self.log.info("bridge_started", host=self.host, port=self.port, headless=self.headless)

    def stop(self) -> None:
        self._stop.set()
        if self._sock is not None:
            try:
                self._sock.close()
            except Exception:
                pass
        self.log.info("bridge_stopped")

    # ------------------------------------------------------------------ socket

    def _serve(self) -> None:
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.bind((self.host, self.port))
            sock.listen(5)
            sock.settimeout(0.5)
            self._sock = sock
        except Exception as exc:
            self.log.error("bind_failed", host=self.host, port=self.port, reason=str(exc))
            return

        while not self._stop.is_set():
            try:
                client, addr = sock.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            self.log.info("client_connected", peer=f"{addr[0]}:{addr[1]}")
            threading.Thread(
                target=self._handle_client, args=(client,), daemon=True
            ).start()

        try:
            sock.close()
        except Exception:
            pass

    def _handle_client(self, client: socket.socket) -> None:
        client.settimeout(1.0)
        buffer = b""
        conn = _Connection()
        with self._clients_lock:
            self._clients.append(client)
        try:
            while not self._stop.is_set():
                chunk = self._recv_client_chunk(client)
                if chunk is None:
                    continue
                if not chunk:
                    break
                buffer += chunk
                buffer, keep_open = self._process_client_buffer(client, buffer, conn)
                if not keep_open:
                    return
        finally:
            with self._clients_lock:
                try:
                    self._clients.remove(client)
                except ValueError:
                    pass
            try:
                client.close()
            except Exception:
                pass

    def _recv_client_chunk(self, client: socket.socket) -> Optional[bytes]:
        try:
            return client.recv(4096)
        except socket.timeout:
            return None

    def _process_client_buffer(
        self, client: socket.socket, buffer: bytes, conn: "_Connection"
    ) -> Tuple[bytes, bool]:
        while b"\n" in buffer:
            line, buffer = buffer.split(b"\n", 1)
            if len(line) > self.max_frame_bytes:
                self._send_frame_too_large(client, len(line))
                return buffer, False
            if line.strip() and not self._send_line_response(client, line, conn):
                return buffer, False
        if len(buffer) > self.max_frame_bytes:
            self._send_frame_too_large(client, len(buffer))
            return buffer, False
        return buffer, True

    def _send_line_response(
        self, client: socket.socket, line: bytes, conn: "_Connection"
    ) -> bool:
        response = self._process_line(line, conn)
        if response is not None:
            try:
                client.sendall((json.dumps(response) + "\n").encode("utf-8"))
            except OSError:
                return False
        # AUTH_FAILED (and any other fatal gate) asks to close after replying.
        return not conn.close_after_reply

    def _send_frame_too_large(self, client: socket.socket, actual_bytes: int) -> None:
        response = _error_envelope(
            None,
            INVALID_REQUEST,
            "frame too large",
            {"max_bytes": self.max_frame_bytes, "actual_bytes": actual_bytes},
        )
        try:
            client.sendall((json.dumps(response) + "\n").encode("utf-8"))
        except OSError:
            pass

    # ------------------------------------------------------------------ broadcast

    def broadcast(self, method: str, params: Optional[dict] = None) -> int:
        """Sends a JSON-RPC notification (no `id`) to all connected clients.
        Sockets that fail are removed from the list.

        Returns the number of clients that received successfully.
        Thread-safe: may be called from the main thread (listener callbacks).
        """
        notification = {"jsonrpc": "2.0", "method": method}
        if params is not None:
            notification["params"] = params
        payload = (json.dumps(notification) + "\n").encode("utf-8")

        delivered = 0
        dead: list = []
        with self._clients_lock:
            snapshot = list(self._clients)
        for c in snapshot:
            try:
                c.sendall(payload)
                delivered += 1
            except OSError:
                dead.append(c)
        if dead:
            with self._clients_lock:
                for c in dead:
                    try:
                        self._clients.remove(c)
                    except ValueError:
                        pass
                    try:
                        c.close()
                    except Exception:
                        pass
        return delivered

    def _process_line(self, line: bytes, conn: "_Connection") -> Optional[dict]:
        # Parse JSON. Reject the non-standard NaN/Infinity/-Infinity literals
        # (default json.loads accepts them) so non-finite numbers never reach a
        # handler — they corrupt automation/parameter writes. See M4.
        try:
            request = json.loads(line.decode("utf-8"), parse_constant=_reject_nonfinite)
        except (UnicodeDecodeError, json.JSONDecodeError, ValueError) as exc:
            return _error_envelope(None, PARSE_ERROR, "parse error", {"reason": str(exc)})

        if not isinstance(request, dict):
            return _error_envelope(None, INVALID_REQUEST, "request must be an object")

        id_ = request.get("id")
        # Notifications: no id — we don't respond (but still enqueue)
        is_notification = "id" not in request

        if self.headless:
            response = self._dispatch(request, conn)
        else:
            result_q: "queue.Queue[dict]" = queue.Queue(maxsize=1)
            self._call_queue.put((request, result_q, conn))
            try:
                response = result_q.get(timeout=10.0)
            except queue.Empty:
                response = _error_envelope(
                    id_, INTERNAL_ERROR, "handler timeout", {"timeout_s": 10}
                )

        if is_notification:
            return None
        return response

    # ------------------------------------------------------------------ main-thread drain

    def _drain_queue(self) -> None:
        """Runs on Live's main thread. Drains the current queue and re-schedules."""
        if self._stop.is_set():
            return
        while True:
            try:
                request, result_q, conn = self._call_queue.get_nowait()
            except queue.Empty:
                break
            try:
                response = self._dispatch(request, conn)
            except Exception as exc:  # safety net — never let _drain die
                response = _error_envelope(
                    request.get("id"),
                    INTERNAL_ERROR,
                    "dispatcher crashed",
                    {"reason": str(exc)},
                )
            try:
                result_q.put_nowait(response)
            except queue.Full:
                pass
        # Re-schedule
        if not self._stop.is_set() and self.ctrl is not None and hasattr(
            self.ctrl, "schedule_message"
        ):
            self.ctrl.schedule_message(50, self._drain_queue)

    # ------------------------------------------------------------------ dispatch

    def _dispatch(self, request: dict, conn: "_Connection") -> dict:
        from .handlers._base import REGISTRY

        id_ = request.get("id")
        method = request.get("method")
        params = request.get("params") or {}

        if not isinstance(method, str) or not method:
            return _error_envelope(id_, INVALID_REQUEST, "missing method")

        # Gate 1: per-connection auth (first call must be a valid system.hello).
        auth_err = self._check_auth(conn, id_, method, params)
        if auth_err is not None:
            return auth_err

        handler_cls = REGISTRY.get(method)
        if handler_cls is None:
            return _error_envelope(
                id_, METHOD_NOT_FOUND, "method not found", {"method": method}
            )

        permission = getattr(handler_cls, "PERMISSION", "read")

        # Gate 2: permission class (read_only mode + ungranted classes).
        perm_err = self._check_permission(method, permission, id_)
        if perm_err is not None:
            return perm_err

        # Gate 3: delete confirmation token (stripped before INPUT parsing).
        if permission == "delete":
            delete_err = self._check_delete(method, params, id_)
            if delete_err is not None:
                return delete_err
            params = {k: v for k, v in params.items() if k != "_confirm_token"}

        # Gate 4: optimistic concurrency + idempotency for guarded mutations.
        return self._run_guarded(handler_cls, method, permission, params, id_)

    # ------------------------------------------------------------------ concurrency gate

    def _run_guarded(self, handler_cls, method, permission, params, id_):
        """For guarded mutations (§4): splits out `expected_rev`/`operation_id`,
        replays or rejects a reused `operation_id`, executes with the rev guard,
        then records the receipt on success. Non-guarded methods pass straight
        through unchanged (today's behavior)."""
        if method not in GUARDED_METHODS:
            return self._run_handler(handler_cls, method, permission, params, id_)

        expected_rev, operation_id, inner = _split_guard_params(params)
        if operation_id is not None:
            replay = self._replay_or_conflict(method, operation_id, inner, id_)
            if replay is not None:
                return replay

        response = self._run_handler(
            handler_cls, method, permission, inner, id_, expected_rev=expected_rev
        )
        if operation_id is not None and "result" in response:
            self._receipts.put(
                operation_id,
                {
                    "method": method,
                    "params_hash": _params_hash(inner),
                    "result": response["result"],
                },
            )
        return response

    def _replay_or_conflict(self, method, operation_id, inner, id_):
        """Returns a replay envelope (same op) or an OPERATION_ID_REUSED error
        (different params under the same id), or None when the id is unseen."""
        receipt = self._receipts.get(operation_id)
        if receipt is None:
            return None
        if receipt["method"] == method and receipt["params_hash"] == _params_hash(inner):
            result = dict(receipt["result"])
            result["replayed"] = True
            return {"jsonrpc": "2.0", "id": id_, "result": result}
        self.log.warn("audit_deny", method=method, reason="operation_id_reused")
        return _error_envelope(
            id_,
            OPERATION_ID_REUSED,
            "operation_id reused with different params",
            {"operation_id": operation_id, "method": method},
        )

    # ------------------------------------------------------------------ safety gates

    def _check_auth(self, conn, id_, method, params):
        """Returns an error envelope if the connection is not (yet) authed, else
        None. Marks the connection authed on a valid `system.hello`."""
        if not self.auth_required or conn.authed:
            return None
        if method == "system.hello":
            token = params.get("auth_token")
            if token is not None and token == self.secret:
                conn.authed = True
                return None
            self.log.warn("audit_deny", method=method, reason="auth_failed")
            conn.close_after_reply = True
            return _error_envelope(
                id_, AUTH_FAILED, "authentication failed",
                {"reason": "missing or invalid auth_token"},
            )
        self.log.warn("audit_deny", method=method, reason="auth_required")
        return _error_envelope(
            id_, AUTH_REQUIRED, "authentication required", {"method": method}
        )

    def _check_permission(self, method, permission, id_):
        """Returns an error envelope if the handler's permission class is not
        allowed by the current posture, else None."""
        if permission == "read":
            return None
        if self.read_only:
            self.log.warn("audit_deny", method=method, reason="read_only")
            return _error_envelope(
                id_, PERMISSION_DENIED, "read_only mode",
                {"method": method, "permission": permission},
            )
        if permission not in self.granted_permissions:
            self.log.warn("audit_deny", method=method, reason="permission_not_granted")
            return _error_envelope(
                id_, PERMISSION_DENIED, "permission not granted",
                {
                    "method": method,
                    "permission": permission,
                    "granted": list(self.granted_permissions),
                },
            )
        return None

    def _check_delete(self, method, params, id_):
        """Delete-class handlers require a non-empty `_confirm_token`."""
        token = params.get("_confirm_token")
        if not isinstance(token, str) or token == "":
            self.log.warn("audit_deny", method=method, reason="delete_confirmation_required")
            return _error_envelope(
                id_, DELETE_CONFIRMATION_REQUIRED, "delete confirmation required",
                {"method": method},
            )
        return None

    def _run_handler(self, handler_cls, method, permission, params, id_, expected_rev=None):
        """Parses params, executes the handler, logs + audits the outcome."""
        input_cls = getattr(handler_cls, "INPUT", None)
        try:
            parsed = input_cls(**params) if input_cls is not None else params
        except TypeError as exc:
            return _error_envelope(
                id_, INVALID_PARAMS, "invalid params", {"method": method, "reason": str(exc)}
            )

        t0 = time.time()
        try:
            handler = handler_cls(self.ctrl)
            # Expose effective safety posture for system.hello (ignored by others).
            handler._read_only = self.read_only
            handler._granted_permissions = self.granted_permissions
            # Cycle B: guarded handlers read `_expected_rev` for the rev guard;
            # job handlers read `_jobs`/`_headless`. Harmless on other handlers.
            handler._expected_rev = expected_rev
            handler._jobs = self.jobs
            handler._headless = self.headless
            result = handler.execute(parsed)
        except RpcError as exc:
            self.log.warn(
                "handler_rpc_error",
                method=method,
                code=exc.code,
                msg=exc.message,
                data=exc.data,
            )
            return _error_envelope(id_, exc.code, exc.message, exc.data)
        except Exception as exc:
            self.log.error(
                "handler_crashed",
                method=method,
                exc_type=type(exc).__name__,
                reason=str(exc),
            )
            return _error_envelope(
                id_,
                LIVE_API_CALL_FAILED,
                "live api call failed",
                {"method": method, "exception": type(exc).__name__, "reason": str(exc)},
            )

        dt_ms = int((time.time() - t0) * 1000)
        self.log.info("handler_ok", method=method, dt_ms=dt_ms)
        # Audit: log allowed mutations only when enabled (no params/values).
        if permission != "read" and self.audit_enabled:
            self.log.info("audit_allow", method=method, permission=permission)
        return {"jsonrpc": "2.0", "id": id_, "result": result}


# ---------------------------------------------------------------------- helpers


def _error_envelope(id_: Any, code: int, message: str, data: Optional[Any] = None) -> dict:
    err: dict = {"code": code, "message": message}
    if data is not None:
        err["data"] = data
    return {"jsonrpc": "2.0", "id": id_, "error": err}
