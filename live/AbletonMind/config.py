"""
Bridge configuration file (Cycle A — safety).

Authoritative, bridge-owned config stored at ``~/.ableton-mind/bridge.json``
(path overridable by the ``ABLETON_MIND_BRIDGE_CONFIG`` env var).

On startup the bridge calls :func:`load_or_create`:

- If the file is missing it is created, ``0600``, with :func:`default_config`.
- If it exists it is loaded and any missing key is filled from the defaults.
  The on-disk ``secret`` is always preserved; a fresh secret is only generated
  (and persisted) when the stored one is missing or blank, so the TS server can
  read the exact same value.

The secret is 64 hex chars (``os.urandom(32).hex()``). Python 3.7 compatible:
no walrus, no f-string ``=``, no PEP 585 builtin generics in annotations.
"""
import json
import os

CONFIG_ENV = "ABLETON_MIND_BRIDGE_CONFIG"
DEFAULT_DIR = "~/.ableton-mind"
DEFAULT_FILENAME = "bridge.json"

# Mutation ON by default (chosen product posture): read_only false, all four
# permission classes granted. `delete` is granted but still gated by a
# confirmation token at dispatch time.
DEFAULT_PERMISSIONS = ["transport", "edit", "files", "delete"]


def default_config():
    """Returns a fresh default config dict with a newly generated secret."""
    return {
        "version": 1,
        "secret": os.urandom(32).hex(),
        "read_only": False,
        "permissions": list(DEFAULT_PERMISSIONS),
        "audit": False,
    }


def config_path(path=None):
    """Resolves the effective config path (env override wins)."""
    if path:
        return os.path.abspath(os.path.expanduser(path))
    override = os.environ.get(CONFIG_ENV)
    if override:
        return os.path.abspath(os.path.expanduser(override))
    return os.path.abspath(
        os.path.expanduser(os.path.join(DEFAULT_DIR, DEFAULT_FILENAME))
    )


def merge_defaults(cfg):
    """Returns a config dict where loaded values win and missing keys are
    filled from the defaults. A new secret is generated only if absent/blank."""
    base = default_config()
    out = dict(base)
    if isinstance(cfg, dict):
        for key, value in cfg.items():
            out[key] = value
    for key, value in base.items():
        if out.get(key) is None:
            out[key] = value
    if not out.get("secret"):
        out["secret"] = base["secret"]
    return out


def _write(path, cfg):
    """Writes the config atomically-ish with 0600 perms (dir 0700)."""
    directory = os.path.dirname(path)
    if directory and not os.path.isdir(directory):
        os.makedirs(directory, 0o700)
        try:
            os.chmod(directory, 0o700)
        except OSError:
            pass
    data = (json.dumps(cfg, indent=2, sort_keys=True) + "\n").encode("utf-8")
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC
    fd = os.open(path, flags, 0o600)
    try:
        os.write(fd, data)
    finally:
        os.close(fd)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def load_or_create(path=None):
    """Loads the config file, creating it with defaults if it does not exist.

    Returns the effective config dict (always a full set of keys).
    """
    resolved = config_path(path)
    if os.path.exists(resolved):
        try:
            with open(resolved, "r", encoding="utf-8") as handle:
                raw = json.load(handle)
        except Exception:
            raw = {}
        cfg = merge_defaults(raw)
        stored_secret = raw.get("secret") if isinstance(raw, dict) else None
        if not stored_secret:
            # Fill in the generated secret so the TS client reads the same value.
            try:
                _write(resolved, cfg)
            except OSError:
                pass
        return cfg
    cfg = default_config()
    _write(resolved, cfg)
    return cfg
