from __future__ import annotations

import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from mst import config  # noqa: E402

# original test songs (tests/fixtures/songs/*.mst) — the public repo ships no copyrighted songs
SONGS_DIR = ROOT / "tests" / "fixtures" / "songs"
EXAMPLES = ["morning-path-staff", "little-river-jianpu", "vineyard-guitar", "counting-stars"]


def song_path(name: str) -> str:
    return str(SONGS_DIR / f"{name}.mst")


def example_text(name: str) -> str:
    return (SONGS_DIR / f"{name}.mst").read_text(encoding="utf-8")


def fixture_text(name: str) -> str:
    return (ROOT / "tests" / "fixtures" / name).read_text(encoding="utf-8")


@pytest.fixture(autouse=True)
def _isolated_config(tmp_path, monkeypatch):
    """Every test gets the echo provider and temp library/exports/cache dirs."""
    for k in list(__import__("os").environ):
        if (k.startswith("MST_") and k not in ("MST_ROOT",)) or k.startswith("MUSHEEFACT_"):
            monkeypatch.delenv(k, raising=False)  # MUSHEEFACT_MODE / _LOCAL: tests start in dev mode
    # never touch the real Documents folder (the default library lives there)
    monkeypatch.setenv("MST_DOCUMENTS_DIR", str(tmp_path / "Documents"))
    # nor the owner's config.local.json / in-program data/library (the adjuster would migrate them)
    monkeypatch.setattr(config, "LOCAL_FILE", tmp_path / "config.local.json")
    from mst import migrate
    monkeypatch.setattr(migrate, "legacy_library_dir", lambda: tmp_path / "legacy-data-library")
    config.reset({
        "ai": {"provider": "echo"},
        "server": {"open_browser": False},
        "paths": {"library": str(tmp_path / "library"), "exports": str(tmp_path / "exports"), "cache": str(tmp_path / "cache")},
    })
    yield
    config.reset()
