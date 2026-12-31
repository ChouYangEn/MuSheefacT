"""Layered configuration: config.default.json <- config.local.json <- env MST_* <- overrides.

Env var names: ``MST_`` + dotted key path upper-cased with ``.`` replaced by ``__``
(e.g. ``MST_SERVER__PORT=5003``, ``MST_AI__PROVIDER=echo``). Values are parsed as JSON
when possible, otherwise kept as strings. ``MST_ROOT`` overrides the project root and
``MST_CONFIG_LOCAL`` the local config file path, ``MST_DOCUMENTS_DIR`` the user's Documents folder
(tests; normally found via the Windows shell-folder API / registry, else ``~/Documents``).

Path values may start with ``{documents}`` (the user's Documents folder), ``{local}`` (the per-user program data
folder, see :func:`local_dir`) or ``~`` (home); other relative paths are relative to the project root. The default
library lives in ``{documents}/MuSheefacT/library`` so that updating the program (git pull / a new build) never
touches user data.

Two modes:

- **dev** (default: a repo checkout, ``run.bat`` / ``python app.py``): ``config.local.json`` and ``.cache/`` stay in
  the repo, exactly as before.
- **installed** (``MUSHEEFACT_MODE=installed``, set by the Windows installer's ``launcher.pyw``): the program folder
  (``%LOCALAPPDATA%\\Programs\\MuSheefacT\\app``) is replaced on every upgrade, so ``config.local.json`` lives in
  :func:`local_dir` (``%LOCALAPPDATA%\\MuSheefacT``, or ``MUSHEEFACT_LOCAL``) and the ``installed`` section of
  config.default.json is layered over the defaults (cache / exports under ``{local}``, vendor libraries from the
  local copies the installer ships). The library stays in Documents.
"""
from __future__ import annotations

import copy
import json
import os
from pathlib import Path
from typing import Any

ROOT = Path(os.environ.get("MST_ROOT") or Path(__file__).resolve().parent.parent)
DEFAULT_FILE = ROOT / "config.default.json"
ENV_PREFIX = "MST_"
_RESERVED_ENV = {"MST_ROOT", "MST_CONFIG_LOCAL", "MST_DOCUMENTS_DIR"}
DOCUMENTS_TOKEN = "{documents}"
LOCAL_TOKEN = "{local}"
APP_FOLDER = "MuSheefacT"  # folder name under Documents and %LOCALAPPDATA% (exact spelling)
LEGACY_LIBRARY = "data/library"  # library location before 0.3.0 (inside the program folder)
ENV_MODE = "MUSHEEFACT_MODE"    # "installed" -> installed mode (the installer's launcher sets it)
ENV_LOCAL = "MUSHEEFACT_LOCAL"  # replaces %LOCALAPPDATA%\MuSheefacT (tests, smoke test)
BUNDLED_AI = ROOT / "ai-bundled"  # only in the installed program folder
INSTALLED_SECTION = "installed"  # key of config.default.json layered over the defaults in installed mode


def is_installed(environ: Any = None) -> bool:
    """True when running from the Windows installer (``MUSHEEFACT_MODE=installed``)."""
    environ = os.environ if environ is None else environ
    return (environ.get(ENV_MODE) or "").strip().lower() == "installed"


def local_dir(environ: Any = None) -> Path:
    """Per-user program data of the installed version: ``MUSHEEFACT_LOCAL``, else ``%LOCALAPPDATA%\\MuSheefacT``
    (``$XDG_DATA_HOME`` or ``~/.local/share`` + ``/MuSheefacT`` elsewhere). Holds config.local.json, cache, exports,
    logs and run (the launcher's state). Never inside the program folder, which an upgrade replaces."""
    environ = os.environ if environ is None else environ
    v = (environ.get(ENV_LOCAL) or "").strip()
    if v:
        return Path(os.path.expandvars(os.path.expanduser(v)))
    if os.name == "nt":
        base = environ.get("LOCALAPPDATA")
        return (Path(base) if base else Path.home() / "AppData" / "Local") / APP_FOLDER
    return Path(environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / APP_FOLDER


def ai_package_dirs() -> list[Path]:
    """Folders with AI provider packages of the installed version, first wins: the user's own
    ``<local_dir>/ai-packages``, then ``BUNDLED_AI`` (ClaudeLogin, put there by packaging/build.ps1)."""
    return [d for d in (local_dir() / "ai-packages", BUNDLED_AI) if d.is_dir()]


def local_config_file(environ: Any = None) -> Path:
    """``MST_CONFIG_LOCAL``, else ``<local_dir>/config.local.json`` (installed) or ``<repo>/config.local.json`` (dev)."""
    environ = os.environ if environ is None else environ
    if environ.get("MST_CONFIG_LOCAL"):
        return Path(environ["MST_CONFIG_LOCAL"])
    return local_dir(environ) / "config.local.json" if is_installed(environ) else ROOT / "config.local.json"


LOCAL_FILE = local_config_file()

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


def defaults(environ: Any = None) -> dict[str, Any]:
    """config.default.json without its ``installed`` section, which is merged over it in installed mode."""
    cfg = _read_json(DEFAULT_FILE)
    layer = cfg.pop(INSTALLED_SECTION, None)
    if is_installed(environ) and isinstance(layer, dict):
        cfg = deep_merge(cfg, layer)
    return cfg


def load(overrides: dict[str, Any] | None = None, *, environ: dict[str, str] | None = None) -> dict[str, Any]:
    """Load the full layered config (fresh, uncached).

    config.default.json <- its ``installed`` section (installed mode only) <- config.local.json <- MST_* <- overrides.
    """
    cfg = defaults(environ)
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


def _windows_documents() -> Path | None:
    """The real Documents folder on Windows (it may be redirected, e.g. to OneDrive)."""
    try:
        import ctypes
        from ctypes import wintypes

        class GUID(ctypes.Structure):
            _fields_ = [("Data1", wintypes.DWORD), ("Data2", wintypes.WORD), ("Data3", wintypes.WORD),
                        ("Data4", ctypes.c_ubyte * 8)]

        # FOLDERID_Documents {FDD39AD0-238F-46AF-ADB4-6C85480369C7}
        fid = GUID(0xFDD39AD0, 0x238F, 0x46AF, (ctypes.c_ubyte * 8)(0xAD, 0xB4, 0x6C, 0x85, 0x48, 0x03, 0x69, 0xC7))
        out = ctypes.c_wchar_p()
        shell32 = ctypes.windll.shell32  # type: ignore[attr-defined]
        if shell32.SHGetKnownFolderPath(ctypes.byref(fid), 0, None, ctypes.byref(out)) == 0 and out.value:
            p = Path(out.value)
            ctypes.windll.ole32.CoTaskMemFree(out)  # type: ignore[attr-defined]
            return p
    except Exception:  # noqa: BLE001 - any failure falls through to the registry
        pass
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,
                            r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders") as k:
            val, _ = winreg.QueryValueEx(k, "Personal")
        return Path(os.path.expandvars(val)) if val else None
    except Exception:  # noqa: BLE001
        return None


def documents_dir() -> Path:
    """The user's Documents folder (``MST_DOCUMENTS_DIR`` overrides; tests always set it)."""
    env = os.environ.get("MST_DOCUMENTS_DIR")
    if env:
        return Path(env)
    if os.name == "nt":
        p = _windows_documents()
        if p:
            return p
    return Path.home() / "Documents"


def resolve_path(value: str) -> Path:
    """``{documents}/x`` → Documents/x; ``{local}/x`` → local_dir()/x; ``~/x`` → home/x; absolute kept;
    other relative → project root."""
    v = str(value)
    if v.startswith(DOCUMENTS_TOKEN):
        return documents_dir() / v[len(DOCUMENTS_TOKEN):].lstrip("/\\")
    if v.startswith(LOCAL_TOKEN):
        return local_dir() / v[len(LOCAL_TOKEN):].lstrip("/\\")
    p = Path(v).expanduser()
    return p if p.is_absolute() else ROOT / p


def path(name: str, cfg: dict[str, Any] | None = None) -> Path:
    """Resolve ``paths.<name>`` (see :func:`resolve_path`)."""
    cfg = cfg or get()
    return resolve_path(cfg["paths"][name])


def library_is_default(cfg: dict[str, Any] | None = None) -> bool:
    """True when ``paths.library`` is the shipped default (nobody configured a custom location)."""
    cfg = cfg or get()
    default = defaults().get("paths", {}).get("library")
    return cfg.get("paths", {}).get("library") == default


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
        "export": {"png": cfg.get("export", {}).get("png", {})},
        "update": {"check": bool(cfg.get("update", {}).get("check", True)), "repo": cfg.get("update", {}).get("repo", "")},
        "ai": {"provider": ai.get("provider"), "model": ai.get("model", {}), "ocr": {"mode": ai.get("ocr", {}).get("mode"),
                                                                           "concurrency": ai.get("ocr", {}).get("concurrency", 2)}},
    }
