"""Adapter for the user's GithubCopilotLogin package (drives the ``copilot`` CLI; text only)."""
from __future__ import annotations

from typing import Any

from ._cli_login import CliLoginProvider


def make(cfg: dict[str, Any]) -> CliLoginProvider:
    return CliLoginProvider("copilot_login", cfg, module="github_copilot_login", repo="GithubCopilotLogin",
                            finder="find_copilot", cli_hint="找不到 copilot CLI：安裝 GitHub Copilot CLI 後執行 copilot 並 /login")
