"""Shared adapter for the CLI-driving login packages (GithubCopilotLogin, ChatGPTLogin).

Both expose ``ask(prompt, *, model=None, system=None, timeout=...) -> Reply(text, model, ...)``
and a ``find_<cli>()`` helper returning the CLI path or None. Text only (no images).
"""
from __future__ import annotations

import importlib
from typing import Any

from ... import config
from ..provider import Completion, ProviderError, ProviderUnavailable, install_hint, module_installed


class CliLoginProvider:
    supports_images = False

    def __init__(self, name: str, cfg: dict[str, Any], *, module: str, repo: str, finder: str, cli_hint: str) -> None:
        self.name = name
        self.cfg = cfg
        self.module_name = cfg.get("module", module)
        self.repo = repo
        self.finder = finder
        self.cli_hint = cli_hint

    def available(self) -> tuple[bool, str]:
        if not module_installed(self.module_name):
            return False, install_hint(self.repo)
        try:
            mod = importlib.import_module(self.module_name)
            path = getattr(mod, self.finder)() if hasattr(mod, self.finder) else True
        except Exception as exc:
            return False, f"{self.module_name} 載入失敗：{exc}"
        if not path:
            return False, self.cli_hint
        return True, "已安裝（未驗證登入狀態；套件作者標示尚未對真實 CLI 測試）"

    def complete(self, prompt: str, *, images: Any = (), model: str | None = None, system: str | None = None,
                 json_schema: dict[str, Any] | None = None, max_tokens: int | None = None) -> Completion:
        if images:
            raise ProviderError(f"{self.name} 不支援圖片", "no_images")
        if not module_installed(self.module_name):
            raise ProviderUnavailable(f"{self.module_name} 未安裝", install_hint(self.repo))
        mod = importlib.import_module(self.module_name)
        if json_schema:
            prompt += "\n\n只輸出符合這個 JSON Schema 的 JSON：\n" + str(json_schema)
        try:
            r = mod.ask(prompt, model=model, system=system, timeout=config.get().get("ai", {}).get("timeout_s", 240))
        except Exception as exc:
            raise ProviderError(f"{self.name} 呼叫失敗：{exc}", getattr(exc, "kind", type(exc).__name__)) from exc
        return Completion(text=getattr(r, "text", str(r)), model=getattr(r, "model", "") or model or f"{self.name}-default",
                          raw=getattr(r, "raw", None))
