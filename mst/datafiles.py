"""The only place that reads data/*.json (cached). Paths come from config ``paths.data``."""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

from . import config

DATA_NAMES = ("theory", "chords", "patterns", "subst_rules", "progressions")


def data_dir() -> Path:
    return config.path("data")


@lru_cache(maxsize=64)
def _load(path_str: str) -> Any:
    with open(path_str, encoding="utf-8") as fh:
        return json.load(fh)


def load_json(rel: str) -> Any:
    """Load ``data/<rel>`` (rel may include sub folders, e.g. ``examples/index.json``)."""
    p = (data_dir() / rel).resolve()
    if data_dir().resolve() not in p.parents and p != data_dir().resolve():
        raise ValueError(f"path escapes data dir: {rel}")
    return _load(str(p))


def get(name: str) -> Any:
    """``get('theory')`` -> parsed data/theory.json."""
    if name not in DATA_NAMES:
        raise KeyError(f"unknown data file: {name}")
    return load_json(f"{name}.json")


def read_text(rel: str) -> str:
    p = (data_dir() / rel).resolve()
    if data_dir().resolve() not in p.parents:
        raise ValueError(f"path escapes data dir: {rel}")
    return p.read_text(encoding="utf-8")


def examples_index() -> list[dict[str, Any]]:
    return load_json("examples/index.json")


def save_json(name: str, obj: Any) -> Path:
    """Write data/<name>.json (used by ``mst data add-chord``); clears the cache."""
    if name not in DATA_NAMES:
        raise KeyError(f"unknown data file: {name}")
    p = data_dir() / f"{name}.json"
    p.write_text(json.dumps(obj, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    clear_cache()
    return p


def clear_cache() -> None:
    _load.cache_clear()
