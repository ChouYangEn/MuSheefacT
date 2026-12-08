"""Optional direct Anthropic Messages API backend (API key from the env var named by ``env_key``).

Uses stdlib urllib (no SDK). Base URL / API version / default max_tokens come from config.
"""
from __future__ import annotations

import base64
import json
import os
from typing import Any

from ... import config
from ..http import post_json
from ..provider import Completion, ProviderError, ProviderUnavailable


def _media_type(b: bytes) -> str:
    if b[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if b[:4] == b"RIFF" and b[8:12] == b"WEBP":
        return "image/webp"
    if b[:3] == b"GIF":
        return "image/gif"
    return "image/png"


class AnthropicApiProvider:
    name = "anthropic_api"
    supports_images = True

    def __init__(self, cfg: dict[str, Any]) -> None:
        self.cfg = cfg

    def _key(self) -> str:
        return os.environ.get(self.cfg.get("env_key") or "", "")

    def available(self) -> tuple[bool, str]:
        if not self._key():
            return False, f"設定環境變數 {self.cfg.get('env_key')} 後可用"
        return True, "已設定 API key"

    def complete(self, prompt: str, *, images: Any = (), model: str | None = None, system: str | None = None,
                 json_schema: dict[str, Any] | None = None, max_tokens: int | None = None) -> Completion:
        key = self._key()
        if not key:
            raise ProviderUnavailable("沒有 API key", f"設定環境變數 {self.cfg.get('env_key')}")
        ai = config.get().get("ai", {})
        model = model or ai.get("model", {}).get("compose")
        content: list[dict[str, Any]] = [
            {"type": "image", "source": {"type": "base64", "media_type": _media_type(b), "data": base64.b64encode(b).decode("ascii")}}
            for b in images or ()]
        if json_schema:
            prompt += "\n\n只輸出符合這個 JSON Schema 的 JSON：\n" + json.dumps(json_schema, ensure_ascii=False)
        content.append({"type": "text", "text": prompt})
        body: dict[str, Any] = {"model": model, "max_tokens": int(max_tokens or self.cfg.get("max_tokens", 8192)),
                                "messages": [{"role": "user", "content": content}]}
        if system:
            body["system"] = system
        headers = {"x-api-key": key, "anthropic-version": self.cfg.get("api_version", "2023-06-01")}
        url = (self.cfg.get("base_url") or "").rstrip("/") + "/v1/messages"
        data = post_json(url, body, headers, float(ai.get("timeout_s", 240)))
        try:
            text = "".join(b.get("text", "") for b in data["content"] if b.get("type") == "text")
        except (KeyError, TypeError) as exc:
            raise ProviderError(f"回應格式不符：{str(data)[:300]}", "response") from exc
        return Completion(text=text, model=data.get("model") or model, raw=data)


def make(cfg: dict[str, Any]) -> AnthropicApiProvider:
    return AnthropicApiProvider(cfg)
