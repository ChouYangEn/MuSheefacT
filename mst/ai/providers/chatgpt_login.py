"""Adapter for the user's ChatGPTLogin package (drives the ``codex`` CLI; text only)."""
from __future__ import annotations

from typing import Any

from ._cli_login import CliLoginProvider


def make(cfg: dict[str, Any]) -> CliLoginProvider:
    return CliLoginProvider("chatgpt_login", cfg, module="chatgpt_login", repo="ChatGPTLogin",
                            finder="find_codex", cli_hint="找不到 codex CLI：安裝後執行 codex login（Sign in with ChatGPT）")
