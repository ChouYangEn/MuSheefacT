"""Provider registry: ``get(name)`` picks the implementation (default config ``ai.provider``)."""
from __future__ import annotations

import importlib
from typing import Any

from .. import config
from .provider import Provider, ProviderUnavailable


def provider_names() -> list[str]:
    return list(config.get().get("ai", {}).get("providers", {}).keys())


def provider_config(name: str) -> dict[str, Any]:
    return dict(config.get().get("ai", {}).get("providers", {}).get(name) or {})


def _load(name: str) -> Provider:
    if name not in provider_names():
        raise ProviderUnavailable(f"未知的 provider：{name}", "可用：" + ", ".join(provider_names()))
    try:
        mod = importlib.import_module(f"mst.ai.providers.{name}")
    except ImportError as exc:  # pragma: no cover - our own modules always import
        raise ProviderUnavailable(f"provider {name} 載入失敗：{exc}") from exc
    return mod.make(provider_config(name))


def get(name: str | None = None, *, require_available: bool = True) -> Provider:
    name = name or config.get().get("ai", {}).get("provider")
    if not name:
        raise ProviderUnavailable("ai.provider 未設定", "在 config.local.json 設 ai.provider，或用 --provider／--set ai.provider=NAME")
    prov = _load(name)
    if require_available:
        ok, hint = prov.available()
        if not ok:
            raise ProviderUnavailable(f"provider {name} 目前無法使用", hint)
    return prov


def list_providers() -> list[dict[str, Any]]:
    default = config.get().get("ai", {}).get("provider")
    out = []
    for name in provider_names():
        try:
            prov = _load(name)
            ok, hint = prov.available()
            out.append({"name": name, "available": ok, "supports_images": bool(prov.supports_images), "hint": hint,
                        "default": name == default})
        except Exception as exc:  # never crash listing
            out.append({"name": name, "available": False, "supports_images": False, "hint": str(exc), "default": name == default})
    return out
