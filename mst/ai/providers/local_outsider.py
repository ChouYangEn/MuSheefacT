"""OpenAI-compatible endpoint: the user's LocalLLMOutsiderProvider (``llmop serve``, /v1 API) or a local Ollama.

LocalLLMOutsiderProvider is a server, not a client library, so this adapter speaks the OpenAI
chat-completions protocol directly with urllib (no package needed). ``base_url`` comes from config;
an API key (``Authorization: Bearer sk-llop-...``) is read from the env var named by ``env_key``.
"""
from __future__ import annotations

import base64
import os
from typing import Any

from ... import config
from ..http import is_loopback, port_open, post_json
from ..provider import Completion, ProviderError


class LocalOutsiderProvider:
    name = "local_outsider"
    supports_images = True  # forwarded as image_url parts; depends on the backend model

    def __init__(self, cfg: dict[str, Any]) -> None:
        self.cfg = cfg
        self.base = (cfg.get("base_url") or "").rstrip("/")

    def _url(self) -> str:
        return self.base + ("/chat/completions" if self.base.endswith("/v1") else "/v1/chat/completions")

    def available(self) -> tuple[bool, str]:
        if not self.base:
            return False, "請在 config.local.json 設定 ai.providers.local_outsider.base_url"
        if is_loopback(self.base):
            if not port_open(self.base, float(self.cfg.get("probe_timeout_s", 0.3))):
                return False, f"{self.base} 沒有回應（llmop serve 或 ollama 是否已啟動？）"
            return True, f"{self.base} 可連線"
        return True, f"{self.base}（遠端，未測試連線）"

    def complete(self, prompt: str, *, images: Any = (), model: str | None = None, system: str | None = None,
                 json_schema: dict[str, Any] | None = None, max_tokens: int | None = None) -> Completion:
        content: Any = prompt
        if images:
            content = [{"type": "text", "text": prompt}] + [
                {"type": "image_url", "image_url": {"url": "data:image/png;base64," + base64.b64encode(b).decode("ascii")}}
                for b in images]
        messages = ([{"role": "system", "content": system}] if system else []) + [{"role": "user", "content": content}]
        body: dict[str, Any] = {"model": model or self.cfg.get("default_model") or "", "messages": messages, "stream": False}
        if max_tokens:
            body["max_tokens"] = max_tokens
        if json_schema:
            body["response_format"] = {"type": "json_schema", "json_schema": {"name": "out", "schema": json_schema}}
        headers = {}
        key = os.environ.get(self.cfg.get("env_key") or "", "")
        if key:
            headers["authorization"] = f"Bearer {key}"
        data = post_json(self._url(), body, headers, float(config.get().get("ai", {}).get("timeout_s", 240)))
        try:
            text = data["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise ProviderError(f"回應格式不符：{str(data)[:300]}", "response") from exc
        return Completion(text=text or "", model=data.get("model") or body["model"], raw=data)


def make(cfg: dict[str, Any]) -> LocalOutsiderProvider:
    return LocalOutsiderProvider(cfg)
