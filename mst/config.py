"""Layered configuration: config.default.json <- config.local.json <- env MST_* <- overrides.

Env var names: ``MST_`` + dotted key path upper-cased with ``.`` replaced by ``__``
(e.g. ``MST_SERVER__PORT=5003``, ``MST_AI__PROVIDER=echo``). Values are parsed as JSON
when possible, otherwise kept as strings. ``MST_ROOT`` overrides the project root and
``MST_CONFIG_LOCAL`` the local config file path.
"""
from __future__ import annotations

import copy
import json
import os
from pathlib import Path
from typing import Any

ROOT = Path(os.environ.get("MST_ROOT") or Path(__file__).resolve().parent.parent)
DEFAULT_FILE = ROOT / "config.default.json"
LOCAL_FILE = Path(os.environ.get("MST_CONFIG_LOCAL") or ROOT / "config.local.json")
ENV_PREFIX = "MST_"
_RESERVED_ENV = {"MST_ROOT", "MST_CONFIG_LOCAL"}

_cache: dict[str, Any] | None = None
_overrides: dict[str, Any] = {}


def _read_json(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    with path.open(encoding="utf-8") as fh:
        return json.load(fh)


def deep_merge(base: dict[str, Any], over: dict[str, Any]) -> dict[str, Any]:
    """Recursively merge ``over`` into a copy of ``base``."""
    out = copy.deepcopy(base)
    for k, v in (over or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = deep_merge(out[k], v)
        else:
            out[k] = copy.deepcopy(v)
    return out


def _parse_env_value(raw: str) -> Any:
    try:
        return json.loads(raw)
    except (ValueError, TypeError):
        return raw


def env_overrides(environ: dict[str, str] | None = None) -> dict[str, Any]:
    """Build a nested dict from ``MST_*`` environment variables."""
    environ = os.environ if environ is None else environ
    out: dict[str, Any] = {}
    for name, raw in environ.items():
        if not name.startswith(ENV_PREFIX) or name in _RESERVED_ENV:
            continue
        parts = [p.lower() for p in name[len(ENV_PREFIX):].split("__") if p]
        if not parts:
            continue
        node = out
        for p in parts[:-1]:
            node = node.setdefault(p, {})
            if not isinstance(node, dict):
                break
        else:
            node[parts[-1]] = _parse_env_value(raw)
    return out


def set_dotted(cfg: dict[str, Any], dotted: str, value: Any) -> None:
    """Set ``a.b.c`` in a nested dict (used for CLI ``--set a.b=c`` overrides).

    A non-dict value on the way (``--set ai=1 --set ai.provider=echo``) is replaced by a dict (later wins).
    """
    node = cfg
    keys = dotted.split(".")
    for k in keys[:-1]:
        if not isinstance(node.get(k), dict):
            node[k] = {}
        node = node[k]
    node[keys[-1]] = value


def get_dotted(cfg: dict[str, Any], dotted: str, default: Any = None) -> Any:
    node: Any = cfg
    for k in dotted.split("."):
        if not isinstance(node, dict) or k not in node:
            return default
        node = node[k]
    return node


def load(overrides: dict[str, Any] | None = None, *, environ: dict[str, str] | None = None) -> dict[str, Any]:
    """Load the full layered config (fresh, uncached)."""
    cfg = _read_json(DEFAULT_FILE)
    cfg = deep_merge(cfg, _read_json(LOCAL_FILE))
    cfg = deep_merge(cfg, env_overrides(environ))
    cfg = deep_merge(cfg, overrides or {})
    return cfg


def get() -> dict[str, Any]:
    """Cached config for the process (call :func:`reset` after changing env/overrides)."""
    global _cache
    if _cache is None:
        _cache = load()
    return _cache


def reset(overrides: dict[str, Any] | None = None) -> dict[str, Any]:
    """Reload the cached config, optionally applying overrides (tests, CLI flags)."""
    global _cache, _overrides
    _overrides = overrides or {}
    _cache = load(overrides)
    from . import datafiles  # local import: datafiles depends on config

    datafiles.clear_cache()
    return _cache


def current_overrides() -> dict[str, Any]:
    """Overrides applied by the last :func:`reset` (CLI ``--set`` / tests)."""
    return copy.deepcopy(_overrides)


def path(name: str, cfg: dict[str, Any] | None = None) -> Path:
    """Resolve ``paths.<name>`` against the project root (absolute paths kept)."""
    cfg = cfg or get()
    p = Path(cfg["paths"][name])
    return p if p.is_absolute() else ROOT / p


def ensure_dirs(cfg: dict[str, Any] | None = None) -> None:
    for name in ("library", "exports", "cache"):
        try:
            path(name, cfg).mkdir(parents=True, exist_ok=True)
        except OSError:
            pass


def public_subset(cfg: dict[str, Any] | None = None) -> dict[str, Any]:
    """The part of the config the browser may see (no paths, no keys)."""
    cfg = cfg or get()
    ai = cfg.get("ai", {})
    return {
        "server": {k: v for k, v in cfg.get("server", {}).items() if k != "host"},
        "render": cfg.get("render", {}),
        "vendor": cfg.get("vendor", {}),
        "practice": cfg.get("practice", {}),
        "ai": {"provider": ai.get("provider"), "model": ai.get("model", {}), "ocr": {"mode": ai.get("ocr", {}).get("mode"),
                                                                           "concurrency": ai.get("ocr", {}).get("concurrency", 2)}},
    }
