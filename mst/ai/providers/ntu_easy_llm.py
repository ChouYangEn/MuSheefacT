"""Adapter for the user's ntu_easy_llm package (``ntu_easy_llm.agent.chat``, urllib based, supports images).

The backend (``anthropic`` / ``openai`` / ``gemini`` / ``openai_compatible``) and the env var holding its
API key come from config ``ai.providers.ntu_easy_llm``.
"""
from __future__ import annotations

import importlib
import os
from typing import Any

from ... import config
from ..provider import Completion, ProviderError, ProviderUnavailable, install_hint, module_installed

REPO = "ntu_easy_llm"


class NtuEasyLlmProvider:
    name = "ntu_easy_llm"
    supports_images = True

    def __init__(self, cfg: dict[str, Any]) -> None:
        self.cfg = cfg
        self.module_name = cfg.get("module", "ntu_easy_llm")

    def _key(self) -> str:
        return os.environ.get(self.cfg.get("env_key") or "", "")

    def available(self) -> tuple[bool, str]:
        if not module_installed(self.module_name):
            return False, install_hint(REPO)
        if not self._key():
            return False, f"已安裝；請設定環境變數 {self.cfg.get('env_key')}（backend={self.cfg.get('backend')}）"
        return True, f"已安裝，backend={self.cfg.get('backend')}"

    def complete(self, prompt: str, *, images: Any = (), model: str | None = None, system: str | None = None,
                 json_schema: dict[str, Any] | None = None, max_tokens: int | None = None) -> Completion:
        if not module_installed(self.module_name):
            raise ProviderUnavailable("ntu_easy_llm 未安裝", install_hint(REPO))
        agent = importlib.import_module(f"{self.module_name}.agent")
        types = importlib.import_module(f"{self.module_name}.types")
        ai = config.get().get("ai", {})
        model = model or ai.get("model", {}).get("compose")
        if json_schema:
            prompt += "\n\n只輸出符合這個 JSON Schema 的 JSON：\n" + str(json_schema)
        user = types.Message("user", prompt, images=[types.ImagePart("image/png", b) for b in images or ()])
        msgs: list[Any] = ([{"role": "system", "content": system}] if system else []) + [user]
        try:
            r = agent.chat(self.cfg.get("backend", "anthropic"), model, msgs, api_key=self._key(),
                           max_tokens=int(max_tokens or 4096), timeout=float(ai.get("timeout_s", 240)))
        except Exception as exc:
            raise ProviderError(f"ntu_easy_llm 呼叫失敗：{exc}", getattr(exc, "kind", type(exc).__name__)) from exc
        raw = getattr(r, "raw", None)
        used = raw.get("model") if isinstance(raw, dict) else None
        return Completion(text=getattr(r, "text", ""), model=used or model, raw=raw)


def make(cfg: dict[str, Any]) -> NtuEasyLlmProvider:
    return NtuEasyLlmProvider(cfg)
