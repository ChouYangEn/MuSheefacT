"""AI provider abstraction (docs/PLAN.md §6). Each backend lives in mst/ai/providers/<name>.py."""
from __future__ import annotations

import importlib.util
from dataclasses import dataclass, field
from typing import Any, Protocol, runtime_checkable


@dataclass
class Completion:
    text: str
    model: str
    raw: Any = None
    cost_usd: float | None = None
    extra: dict[str, Any] = field(default_factory=dict)


class ProviderError(RuntimeError):
    """A provider call failed (auth, quota, timeout, bad response...)."""

    def __init__(self, msg: str, kind: str = "error", hint: str = "") -> None:
        super().__init__(msg)
        self.kind = kind
        self.hint = hint  # what the user can do about it (shown under the error in the UI)


class ProviderUnavailable(ProviderError):
    """The backend package / CLI / key is not installed or configured."""

    def __init__(self, msg: str, hint: str = "") -> None:
        super().__init__(msg, "unavailable")
        self.hint = hint


@runtime_checkable
class Provider(Protocol):
    name: str
    supports_images: bool

    def available(self) -> tuple[bool, str]:
        """(ok, hint) — must be cheap and never touch the network."""
        ...

    def complete(self, prompt: str, *, images: list[bytes] | tuple[bytes, ...] = (), model: str | None = None,
                 system: str | None = None, json_schema: dict[str, Any] | None = None,
                 max_tokens: int | None = None) -> Completion:
        ...


def module_installed(name: str) -> bool:
    try:
        return importlib.util.find_spec(name) is not None
    except (ImportError, ValueError):
        return False


def install_hint(repo: str) -> str:
    from .. import config
    if config.is_installed():  # Windows installer: no pip / venv for the user; see docs/packaging.md「讀圖（AI）」
        return (f"找不到 {repo} 套件：重新執行最新的 MuSheefacT 安裝檔（已內附 ClaudeLogin），或把 {repo} 裝進 "
                f"{config.local_dir() / 'ai-packages'}（見 docs/packaging.md「讀圖（AI）」）")
    return f"pip install git+https://github.com/ChouYangEn/{repo}（見 requirements-ai.txt）"
